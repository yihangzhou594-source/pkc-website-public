import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createTestDb} from './test-db.mjs';
import {readPolicy,savePolicy,groupDraft} from './schedule-policy.mjs';
import {saveMatch,listMatches} from './matches.mjs';
import {release,releaseList,publicMatches,availability} from './event-matches.mjs';
import {eventRead,eventWrite} from './event.mjs';
const mfs=[];after(()=>Promise.all(mfs.map(m=>m.dispose())));
async function database(){
 if(!process.argv.includes('--d1'))return createTestDb();
 const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');
 const mf=new Miniflare({workers:[{config:{name:'schedule-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("test")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000019'}}}}]});mfs.push(mf);
 const db=await mf.getD1Database('DB'),folder=new URL('./migrations/',import.meta.url),files=[new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort().map(f=>new URL(f,folder))];
 for(const f of files){const sql=await readFile(f,'utf8');for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await db.prepare(part).run();}
 return db;
}
const ids=['1','2','3','4'].map(n=>'spring27:'+n.repeat(8)+'-0000-4000-8000-000000000000');
const [a,b,c,d]=ids;
const admitted=new Set(ids);
async function fixture(){
 const DB=await database(),env={DB,OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1'};
 const at=new Date().toISOString(),run=(sql,...args)=>DB.prepare(sql).bind(...args).run();
 for(const [i,t] of ids.entries())await run('INSERT INTO teams VALUES(?,?,1,?,?)',t,'Team'+i,at,at);
 const actors={};
 for(const [name,role,team] of [['chair','chair'],['ref','admin'],['director','admin'],['cast','admin'],['other','admin'],['alt','admin'],['a1','captain',a],['b1','captain',b],['c1','captain',c],['d1','captain',d]]){
  const hash=name.padEnd(64,'x'),team_id=team??null;
  await run('INSERT INTO people VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',name,name,role,team_id,hash,'hkul-main',crypto.randomUUID(),at,at);
  await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,name,'2035-01-01T00:00:00.000Z',at);
  await run('INSERT INTO audit VALUES(?,NULL,?,?,?,1)',crypto.randomUUID(),'registration_login',name,at);
  actors[name]={id:name,role,team_id,version:1,epoch:1,session_hash:hash};
 }
 const payload={code:'M1',round:1,stage:'Draft',team_a:a,team_b:b,best_of:3,scheduled_at:'2027-03-03T18:00+08:00',referee_id:'ref',director_id:'director',commentator_id:'cast'};
 return {DB,env,actors,payload,save:extra=>saveMatch(env,actors.chair,{...payload,...extra})};
}
const denied=p=>assert.rejects(p,e=>[400,403,409].includes(e.status));
test('configuration is chair-only, validated and optimistic; defaults are planning estimates not a hard April end',async()=>{
 const {env,actors}=await fixture(),base=await readPolicy(env);
 assert.equal(base.start_day,'2027-01-25');assert.equal(base.end_day,null);assert.deepEqual(base.breaks,[{start:'2027-02-06',end:'2027-02-14'}]);assert.equal(base.format,'unconfirmed');
 const p={...base,confirmed:true,format:'groups',bo3_minutes:90};
 await denied(savePolicy(env,actors.ref,p));await denied(savePolicy(env,actors.chair,{...p,start_day:'2027-02-30'}));
 await denied(savePolicy(env,actors.chair,{...p,breaks:[{start:'2027-02-01',end:'2027-02-03'},{start:'2027-02-03',end:'2027-02-04'}]}));
 const saved=await savePolicy(env,actors.chair,p);assert.equal(saved.revision,2);await denied(savePolicy(env,actors.chair,p));
 const read=await eventRead('/api/event/schedule-policy',env,actors.chair);assert.equal(read.teams.length,4);
 await denied(eventRead('/api/event/schedule-policy',env,actors.ref));
});
test('save reserves full interval, blocks start/end and inclusive breaks, staff cross-role collision, allows endpoint-touch and independent matches',async()=>{
 const {env,actors,save,DB}=await fixture();
 for(const scheduled_at of ['2027-01-24T18:00+08:00','2027-02-06T00:00+08:00','2027-02-05T23:30+08:00','2027-02-14T23:59+08:00','2027-02-30T18:00+08:00'])await denied(save({scheduled_at}));
 const m=await save({duration_minutes:120});
 await denied(save({code:'M2',scheduled_at:'2027-03-03T19:59+08:00',team_b:c,referee_id:'other',director_id:null,commentator_id:null}));
 await denied(save({code:'M3',scheduled_at:'2027-03-03T17:30+08:00',team_a:c,team_b:d,referee_id:'other',director_id:'ref',commentator_id:null}));
 const overlap=await save({code:'M4',scheduled_at:'2027-03-03T18:30+08:00',team_a:c,team_b:d,referee_id:'other',director_id:'alt',commentator_id:null,duration_minutes:90});
 await denied(save({code:'M5-ms',scheduled_at:'2027-03-03T19:59:59.999+08:00'}));
 const endpoint=await save({code:'M5',scheduled_at:'2027-03-03T20:00+08:00'});
 assert.equal((await listMatches(env,actors.chair)).find(x=>x.id===m.id).duration_minutes,120);
 assert.equal((await listMatches(env,actors.chair)).find(x=>x.id===overlap.id).duration_minutes,90);
 assert.ok(endpoint.id);
 const policy=await readPolicy(env);await savePolicy(env,actors.chair,{...policy,confirmed:true,bo3_minutes:60,bo5_minutes:120,bo7_minutes:180,end_day:'2027-03-04'});
 assert.equal((await listMatches(env,actors.chair)).find(x=>x.id===m.id).duration_minutes,120);
 await denied(save({code:'LATE',scheduled_at:'2027-03-04T23:30+08:00'}));await denied(save({code:'LATE-ms',scheduled_at:'2027-03-04T23:00:00.001+08:00'}));
 const newMatch=await save({code:'NEW',scheduled_at:'2027-03-04T18:00+08:00'});
 assert.equal((await listMatches(env,actors.chair)).find(x=>x.id===newMatch.id).duration_minutes,60);
 assert.equal((await DB.prepare('SELECT count(*) n FROM matches').first()).n,4);
});
test('publication and availability enforce policy and conflicts but existing published versions stay intact until explicit withdrawal',async()=>{
 const {env,actors,save,payload}=await fixture();
 const m=await save({duration_minutes:120});
 const rel={match_id:m.id,match_version:1,release_revision:0,confirmed:true,action:'publish'};
 const poll={...rel,action:'open',poll_revision:0,deadline:'2027-02-01T18:00+08:00',slots:['2027-02-06T01:00+08:00']};
 await denied(availability(env,actors.chair,poll,admitted));
 const good={...poll,slots:['2027-02-15T18:00+08:00']};assert.equal((await availability(env,actors.chair,good,admitted)).poll_revision,1);
 assert.equal((await releaseList(env,actors.chair,admitted))[0].can_publish,true);
 await release(env,actors.chair,rel,admitted);
 const original=await publicMatches(env,admitted);
 assert.equal(original.length,1);assert.equal(original[0].scheduled_at,'2027-03-03T10:00:00.000Z');
 await denied(save({...payload,id:m.id,version:1,scheduled_at:'2027-03-04T18:00+08:00'}));
 const policy=await readPolicy(env);await savePolicy(env,actors.chair,{...policy,confirmed:true,end_day:'2027-03-02'});
 assert.deepEqual(await publicMatches(env,admitted),original,'existing snapshot unchanged by policy');
 await release(env,actors.chair,{...rel,action:'withdraw',release_revision:1},admitted);
 assert.deepEqual(await publicMatches(env,admitted),[]);
 await denied(release(env,actors.chair,{...rel,release_revision:2},admitted));
 const adjusted=await save({id:m.id,version:1,scheduled_at:'2027-03-02T18:00+08:00'});
 assert.equal(adjusted.version,2);
});
test('explicit group labels and single round-robin, byes do not create matches, no duplication or implicit seeding',async()=>{
 const {env,actors,DB}=await fixture();
 const p=await readPolicy(env),groups=[{group:3,team_ids:[a,b,c]}];
 await denied(eventWrite('/api/event/schedule-policy',env,actors.chair,{action:'draft',confirmed:true,revision:p.revision,groups}));
 const config=await savePolicy(env,actors.chair,{...p,confirmed:true,format:'groups'});
 const result=await eventWrite('/api/event/schedule-policy',env,actors.chair,{action:'draft',confirmed:true,revision:config.revision,groups});
 assert.equal(result.fixtures.length,3);
 assert.equal(new Set(result.fixtures.map(x=>[x.team_a,x.team_b].sort().join(':'))).size,3);
 assert(result.fixtures.every(x=>x.group===3&&x.best_of===3));
 assert.equal((await DB.prepare('SELECT count(*) n FROM matches').first()).n,0);
 assert.throws(()=>groupDraft([{group:1,team_ids:[a,b]},{group:2,team_ids:[a,c]}],admitted));
 assert.throws(()=>groupDraft([{group:1,team_ids:[a,'unverified']}],admitted));
 await denied(eventWrite('/api/event/schedule-policy',env,actors.ref,{action:'draft',confirmed:true,revision:config.revision,groups}));
});
