import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import {syncRoster,rosterRead,autoSyncRoster} from './accepted-roster.mjs';
import {listTeams} from './matches.mjs';
import worker from './worker.mjs';
import rosterWorker from './roster-operations-worker.mjs';
import {digest,activePredicate,guard,batch,stmt} from './common.mjs';
import {authenticate,authAction} from './auth.mjs';
import {mainAuthAction} from './main-auth.mjs';
import {documentSave} from './documents.mjs';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
const at='2026-12-29T00:00:00.000Z',season='2027-spring',uid=n=>n.toString(16).padStart(8,'0')+'-0000-4000-8000-000000000000';
const team=(n,name='Team '+n)=>({team_id:uid(n),team_name:name,slot:n,roster_size:5,members:Array.from({length:5},(_,i)=>({subject:uid(n*100+i),alias:'Alias '+n+'-'+i,role:i?'member':'captain'}))});
const stamp=()=>new Date().toISOString();
const source=(teams,opts={})=>({season,archived:false,revision:1,as_of:stamp(),team_count:teams.length,member_count:teams.reduce((n,t)=>n+t.members.length,0),teams,...opts});
const privateSource=v=>({season,archived:v.archived,revision:v.revision,as_of:stamp(),team_count:v.team_count,member_count:v.member_count,rows:v.teams.flatMap(t=>t.members.map(m=>({group:null,slot:t.slot,team_name:t.team_name,role:m.role,name_as_registered:'Verified Student',hku_uid:'1'+String(parseInt(m.subject.slice(0,8),16)).padStart(9,'0'),full_name_english:'Verified Student',english_name_verified:true,game_alias:m.alias,game_alias_english:null}))).map((r,i)=>({...r,export_no:i+1}))});
async function setup(){
 const DB=await createTestDb(),run=(q,...args)=>DB.native.prepare(q).run(...args),read=(q,...args)=>DB.native.prepare(q).all(...args);
 const env={DB,OA_ROSTER_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'a'.repeat(64),OA_ROSTER_READ_SECRET:'f'.repeat(64),OA_PUBLIC_ORIGIN:'https://oa.pkc.example.invalid'};
 const actors={};for(const role of ['chair','admin']){const hash=await digest((role==='chair'?'d':'e').repeat(64));run('INSERT INTO people(id,alias,role,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,1,1,1,?,?,?)',role,role,role,(role==='chair'?'b':'c').repeat(64),at,at);run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,role,'2090-01-01T00:00:00.000Z',at);actors[role]={id:role,role,team_id:null,version:1,epoch:1,session_hash:hash};}
 return {DB,env,run,read,actors};
}
function fixtureFetch(value,privateValue=null,extra=null){
 const real=globalThis.fetch;globalThis.fetch=async (url,opts)=>{
   if(url.endsWith('pkc_oa_accepted_roster_auto_v1')){assert.equal(opts.headers['x-pkc-roster-read'],'f'.repeat(64));assert(!Object.hasOwn(opts.headers,'x-pkc-control'));}else{assert.equal(opts.headers['x-pkc-control'],'a'.repeat(64));assert(!Object.hasOwn(opts.headers,'x-pkc-roster-read'));}assert.equal(opts.redirect,'manual');
   if(extra)await extra(url);
   if(url.endsWith('pkc_oa_accepted_roster_v1')||url.endsWith('pkc_oa_accepted_roster_auto_v1'))return Response.json(value);
   if(url.endsWith('pkc_oa_ccso_roster_v1'))return Response.json(privateValue??privateSource(value));
   if(url.endsWith('pkc_event_control_v1'))return Response.json({id:season,archived:value.archived,team_ids:value.teams.map(t=>t.team_id)});
   throw Error('unexpected route');
 };return ()=>{globalThis.fetch=real;};
}
test('idempotent sync materializes missing teams with no accounts and preserves history/name conflict',async()=>{
 const {env,run,read,actors}=await setup();const v=source([team(1),team(2,'Historical collision')]);const restore=fixtureFetch(v);
 try{
  run('INSERT INTO teams VALUES(?,?,1,?,?)','historical','Historical collision',at,at);
  const before=read('SELECT * FROM people'); const first=await syncRoster(env,actors.chair,{confirmed:true});
  assert.equal(first.team_count,2);assert.equal(first.member_count,10);assert.equal(first.schedule_conflicts,1);
  assert.equal((await syncRoster(env,actors.chair,{confirmed:true})).member_count,10);
  assert.deepEqual(read('SELECT * FROM people'),before);assert.equal(read('SELECT * FROM teams').length,2);
  assert.equal((await listTeams(env,actors.chair)).length,1);
  const live=JSON.parse((await rosterRead('/api/roster/live-export',env,actors.chair)).body);
  assert.equal(live.schema,'pkc-accepted-roster-v1');assert.equal(live.teams.length,2);assert.match(live.teams[0].members[0].id,/^[0-9a-f]{64}$/);
  for(const t of v.teams)for(const m of t.members)assert(!JSON.stringify(live).includes(m.subject));
  assert.equal(read('SELECT count(*) count FROM oa_accepted_roster_members')[0].count,10);
  assert.equal(read('SELECT count(*) count FROM audit WHERE action=?','accepted_roster.sync')[0].count,2);
 }finally{restore();}
});
test('append-only, reject stale, changed and invalid authority; no partial writes and archived cannot export',async()=>{
 const {env,run,read,actors}=await setup();let restore=fixtureFetch(source([team(1)]));try{await syncRoster(env,actors.chair,{confirmed:true});}finally{restore()}
 const variants=[source([]),source([team(1,'Wrong name')]),source([team(1)],{as_of:'2026-01-01T00:00:00Z'}),source([team(1)],{archived:true}),source([team(1)],{member_count:99})];
 for(const value of variants){restore=fixtureFetch(value);try{await assert.rejects(syncRoster(env,actors.chair,{confirmed:true}),e=>[409,503].includes(e.status));}finally{restore()}}
 assert.equal(read('SELECT count(*) count FROM oa_accepted_roster_members')[0].count,5);
 const now=stamp();restore=fixtureFetch(source([team(1),team(2)],{as_of:now}));try{
  await assert.rejects(rosterRead('/api/roster/export',env,actors.chair),e=>e.status===409);
  await syncRoster(env,actors.chair,{confirmed:true});assert.equal(read('SELECT count(*) count FROM oa_accepted_roster_members')[0].count,10);
 }finally{restore();}
 restore=fixtureFetch(source([team(1),team(2),team(3)]),null,()=>run("DELETE FROM sessions WHERE person_id='chair'"));try{
  await assert.rejects(syncRoster(env,actors.chair,{confirmed:true}),e=>e.status===409);
 }finally{restore();}
 assert.equal(read('SELECT count(*) count FROM oa_accepted_roster_members')[0].count,10);
 assert.equal(read("SELECT count(*) count FROM teams WHERE name='Team 3'")[0].count,0);
});
test('chair-only confidential CSV uses verified exact snapshot, safe formula and no private persistence',async()=>{
 const {env,read,actors}=await setup();const t=team(1,'=Formula');const v=source([t]),priv=privateSource(v);let restore=fixtureFetch(v,priv);
 try{
  await assert.rejects(syncRoster(env,actors.admin,{confirmed:true}),e=>e.status===403);
  await syncRoster(env,actors.chair,{confirmed:true});
  await assert.rejects(rosterRead('/api/roster/export',env,actors.admin),e=>e.status===403);
  await assert.rejects(rosterRead('/api/roster/export',{...env,OA_ROSTER_SYNC_ENABLED:'0'},actors.chair),e=>e.status===404);
  const result=await rosterRead('/api/roster/export',env,actors.chair);assert.match(result.body,/"'=Formula"/);assert.match(result.body,/Verified Student/);assert.match(result.body,/1000000100/);
  const dump=JSON.stringify([read('SELECT * FROM oa_accepted_roster_members'),read('SELECT * FROM oa_accepted_roster_teams'),read('SELECT * FROM audit')]);assert(!dump.includes('Verified Student'));assert(!dump.includes('1000000100'));
  assert(!JSON.stringify(await rosterRead('/api/roster/status',env,actors.chair)).includes('Verified Student'));
 }finally{restore();}
 const wrong=privateSource(v);wrong.rows[0].slot=2;restore=fixtureFetch(v,wrong);try{await assert.rejects(rosterRead('/api/roster/export',env,actors.chair),e=>e.status===409);}finally{restore();}
});

test('worker only releases confidential attachments to still-authenticated same-origin chair',async()=>{
 const {env,run,actors}=await setup(),v=source([team(1)]);let restore=fixtureFetch(v),req=(role,fetchSite='same-origin')=>new Request('https://oa.pkc.example.invalid/api/roster/export',{headers:{Cookie:'__Host-pkc_oa='+((role==='chair'?'d':'e').repeat(64)),'Sec-Fetch-Site':fetchSite}});
 try{
  await syncRoster(env,actors.chair,{confirmed:true});
  let r=await worker.fetch(req('chair'),env);assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/^text\/csv/);assert.match(r.headers.get('Cache-Control'),/no-store/);assert.match(r.headers.get('Content-Disposition'),/attachment/);assert.match(await r.text(),/Verified Student/);
  r=await worker.fetch(req('admin'),env);assert.equal(r.status,403);
  r=await worker.fetch(req('chair','cross-site'),env);assert.equal(r.status,403);
 }finally{restore();}
 restore=fixtureFetch(v,null,url=>{if(url.endsWith('pkc_oa_ccso_roster_v1'))run("DELETE FROM sessions WHERE person_id='chair'");});
 try{const r=await worker.fetch(req('chair'),env);assert.equal(r.status,401);assert(!((await r.text()).includes('Verified Student')));}finally{restore();}
});
test('automatic worker has no routes, is disabled by every gate, and never fetches confidential export',async()=>{
 const {env,read}=await setup(),real=globalThis.fetch;let calls=0;const v=source([team(1)]);
 globalThis.fetch=async(url,opts)=>{calls++;assert(url.endsWith('pkc_oa_accepted_roster_auto_v1'));assert.equal(opts.headers['x-pkc-roster-read'],'f'.repeat(64));assert(!Object.hasOwn(opts.headers,'x-pkc-control'));assert.equal(opts.body,'{}');return Response.json(v);};
 const enabled={...env,OA_EVENT_CONTROL:undefined,OA_ROSTER_AUTO_SYNC_ENABLED:'1'},cron={cron:'*/5 * * * *'};
 try{
  for(const flag of ['OA_ROSTER_AUTO_SYNC_ENABLED','OA_ROSTER_SYNC_ENABLED','OA_REGISTRATION_AUTH_ENABLED','OA_MAIN_AUTH_ENABLED'])assert.deepEqual(await rosterWorker.scheduled(cron,{...enabled,[flag]:'0'}),{state:'disabled'});
  assert.deepEqual(await rosterWorker.scheduled({cron:'* * * * *'},enabled),{state:'disabled'});
  for(const method of ['GET','POST','PUT']){const r=await rosterWorker.fetch(new Request('https://unrouted.invalid/api/roster/sync',{method}),enabled);assert.equal(r.status,404);}
  assert.equal(calls,0);
  await assert.rejects(autoSyncRoster({...enabled,OA_ROSTER_READ_SECRET:undefined}),e=>e.status===503);
  await assert.rejects(autoSyncRoster({...enabled,OA_ROSTER_READ_SECRET:'malformed'}),e=>e.status===503);
  assert.equal(calls,0);const before=read('SELECT * FROM people'),session=read('SELECT * FROM sessions');
  const result=await rosterWorker.scheduled(cron,enabled);assert.equal(result.state,'synced');assert.equal(result.member_count,5);assert(!JSON.stringify(result).includes('Alias'));
  await rosterWorker.scheduled(cron,enabled);assert.equal(calls,2);
  assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_members')[0].n,5);assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_auto_audit')[0].n,2);assert.deepEqual(read('SELECT * FROM people'),before);assert.deepEqual(read('SELECT * FROM sessions'),session);
  assert.equal(read('SELECT count(*) n FROM audit WHERE action=?','accepted_roster.sync')[0].n,0);
  assert.throws(()=>env.DB.native.exec('UPDATE oa_accepted_roster_auto_audit SET proof=1'));
 }finally{globalThis.fetch=real;}
});

test('automatic sync refuses stale or archived source and atomically rolls back partial failure',async()=>{
 const {env,read,run}=await setup(),enabled={...env,OA_ROSTER_AUTO_SYNC_ENABLED:'1'};let restore=fixtureFetch(source([team(1)]));
 try{await autoSyncRoster(enabled);}finally{restore();}
 const old=read('SELECT * FROM oa_accepted_roster_snapshots');
 for(const v of [source([]),source([team(1)],{archived:true}),source([team(1)],{as_of:new Date(Date.now()-310000).toISOString()})]){
  restore=fixtureFetch(v);try{await assert.rejects(autoSyncRoster(enabled));}finally{restore();}
 }
 run("CREATE TRIGGER synthetic_roster_fail BEFORE INSERT ON oa_accepted_roster_members WHEN NEW.alias='Alias 2-4' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
 restore=fixtureFetch(source([team(1),team(2)]));try{await assert.rejects(rosterWorker.scheduled({cron:'*/5 * * * *'},enabled),e=>e.message==='Accepted roster automatic sync unavailable');}finally{restore();}
 assert.deepEqual(read('SELECT * FROM oa_accepted_roster_snapshots'),old);assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_members')[0].n,5);assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_auto_audit')[0].n,1);assert.equal(read("SELECT count(*) n FROM teams WHERE name='Team 2'")[0].n,0);
});

test('automatic sync loses CAS race to newer manual sync without overwriting accepted records',async()=>{
 const {DB,env,read,actors}=await setup(),enabled={...env,OA_ROSTER_AUTO_SYNC_ENABLED:'1'};
 // Distinct snapshots must pass the stale-source guard before reaching the CAS barrier.
 const now=Date.now();
 let restore=fixtureFetch(source([team(1)],{as_of:new Date(now-2000).toISOString()}));try{await autoSyncRoster(enabled);}finally{restore();}
 const earlier=source([team(1),team(2)],{as_of:new Date(now-1000).toISOString()}),later=source([team(1),team(2),team(3)],{as_of:new Date(now-999).toISOString()});
 const original=DB.batch.bind(DB);let contested=false;
 DB.batch=async stmts=>{
  if(stmts.length===5&&!contested){contested=true;const cleanup=fixtureFetch(later);try{await syncRoster(env,actors.chair,{confirmed:true});}finally{cleanup();}}
  return original(stmts);
 };
 restore=fixtureFetch(earlier);try{await assert.rejects(autoSyncRoster(enabled),e=>e.status===409);}finally{restore();DB.batch=original;}
 assert(contested);assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_members')[0].n,15);assert.equal(read('SELECT count(*) n FROM oa_accepted_roster_auto_audit')[0].n,1);assert.equal(read('SELECT as_of FROM oa_accepted_roster_snapshots')[0].as_of,later.as_of);
 });

test('stale pure-admin authorization cannot cross accepted roster commit; ordinary and adopted dual roles remain valid',async t=>{
 let DB;
 if(process.env.PKC_ROSTER_FENCE_REAL_D1==='1'){
  const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');
  const mf=new Miniflare({workers:[{config:{name:'roster-fence-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("synthetic")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000071'}}}}]});
  t.after(()=>mf.dispose());DB=await mf.getD1Database('DB');const folder=new URL('./migrations/',import.meta.url);
  for(const file of [new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort().map(f=>new URL(f,folder))])for(const part of (await readFile(file,'utf8')).split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(x=>x.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await DB.prepare(part).run();
 }else DB=await createTestDb();
 const env={DB,OA_ROSTER_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_EVENT_CONTROL:'a'.repeat(64),OA_PUBLIC_ORIGIN:'https://oa.pkc.example.invalid'};
 const run=(sql,...args)=>DB.prepare(sql).bind(...args).run(),first=(sql,...args)=>DB.prepare(sql).bind(...args).first();
 const roster=source([team(1),team(2)]),accepted=roster.teams[0].members[1].subject,unrelated=uid(999);
 const cookies={};
 for(const [i,person,role,subject] of [[1,'chair','chair',null],[2,'stale-admin','admin',accepted],[3,'ordinary-admin','admin',unrelated]]){
  const raw=String(i).repeat(64),hash=await digest(raw);cookies[person]='__Host-pkc_oa='+raw;
  await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,NULL,1,1,1,?,?,?,?,?)',person,person,role,await digest('key'+i),subject?'hkul-main':null,subject,at,at);
  await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,person,new Date(Date.now()+600000).toISOString(),stamp());
 }
 const req=who=>new Request(env.OA_PUBLIC_ORIGIN+'/api/session',{headers:{cookie:cookies[who]}});
 const chair=await authenticate(req('chair'),env),oldAdmin=await authenticate(req('stale-admin'),env),ordinary=await authenticate(req('ordinary-admin'),env);
 assert.match(oldAdmin.roster_conflict_key,/^[a-f0-9]{64}$/);assert.match(ordinary.roster_conflict_key,/^[a-f0-9]{64}$/);assert.equal(chair.roster_conflict_key,undefined);
 const visible=async actor=>{const active=activePredicate(actor);return !!await first('SELECT 1 AS valid WHERE '+active.sql,...active.params)};
 assert.equal(await visible(oldAdmin),true);
 const restore=fixtureFetch(roster);
 try{
  // Deterministic auth/commit/mutate interleaving. No sleeps or scheduler timing.
  await syncRoster(env,chair,{confirmed:true});
  assert.equal(await visible(oldAdmin),false);
  assert.equal(await visible(ordinary),true);assert.equal(await visible(chair),true);
  await assert.rejects(authenticate(req('stale-admin'),env),e=>e.status===401);
  const audits=Number((await first('SELECT count(*) n FROM audit')).n);
  await assert.rejects(batch(DB,[guard(DB,oldAdmin,'synthetic.privileged_mutation','blocked'),stmt(DB,"UPDATE people SET alias='must-not-write' WHERE id='ordinary-admin'")]),e=>e.status===409);
  assert.equal((await first("SELECT alias FROM people WHERE id='ordinary-admin'")).alias,'ordinary-admin');
  assert.equal(Number((await first('SELECT count(*) n FROM audit')).n),audits);
  const mid='stale-admin-match',future=new Date(Date.now()+86400000).toISOString();
  await run("INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES(?,?,1,'Fixture',?,?,3,?,'stale-admin',1,1,1,?,?)",mid,'Race','spring27:'+roster.teams[0].team_id,'spring27:'+roster.teams[1].team_id,future,at,at);
  await assert.rejects(documentSave(env,oldAdmin,{kind:'notice',title:'Should not be created',match_id:mid,match_version:1,body:{summary:'Stale admin action'}}),e=>[403,404,409].includes(e.status));
  assert.equal(Number((await first('SELECT count(*) n FROM documents')).n),0);
  await batch(DB,[guard(DB,ordinary,'synthetic.valid_admin','ordinary-admin')]);
  await batch(DB,[guard(DB,chair,'synthetic.valid_chair','chair')]);
 }finally{restore();}
 const real=globalThis.fetch,main='https://example-project.supabase.invalid';
 const tokenFor=s=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:s,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
 globalThis.fetch=async(url,opts)=>{const path=new URL(url).pathname,sub=JSON.parse(Buffer.from(opts.headers.Authorization.split('.')[1],'base64url')).sub;assert.equal(sub,accepted);if(path==='/auth/v1/user')return Response.json({id:sub});if(path==='/rest/v1/rpc/pkc_oa_registration_identity_v1')return Response.json({season,team_id:roster.teams[0].team_id,team_name:roster.teams[0].team_name,role:'member',alias:'Accepted player'});throw Error('unexpected identity request');};
 try{
  const adopted=await mainAuthAction('/api/auth/main/login',{accessToken:tokenFor(accepted)},env,null);assert.equal(adopted.body.user.id,oldAdmin.id);assert.equal(adopted.body.user.dual,true);assert.equal(adopted.body.user.role,'member');
  const request=new Request(env.OA_PUBLIC_ORIGIN+'/api/auth/identity',{headers:{cookie:adopted.cookie.split(';')[0]}});
  const player=await authenticate(request,env);assert.equal(player.roster_conflict_key,undefined);
  const switched=await authAction('/api/auth/identity',{identity:'admin'},request,env,player);
  const dual=await authenticate(new Request(env.OA_PUBLIC_ORIGIN+'/api/session',{headers:{cookie:switched.cookie.split(';')[0]}}),env);
  assert.equal(dual.active_role,'admin');assert.equal(dual.own_team_id,'spring27:'+roster.teams[0].team_id);assert.equal(dual.roster_conflict_key,undefined);
  assert.equal(await visible(dual),true);await batch(DB,[guard(DB,dual,'synthetic.valid_dual_admin','stale-admin')]);
 }finally{globalThis.fetch=real;}
});
