import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createTestDb} from './test-db.mjs';
import {operationsRead,operationsAction,arrivalDelay} from './operations.mjs';
import {formalRulingAct} from './formal-rulings.mjs';
import {documentSave,documentAct} from './documents.mjs';

const mfs=[];
after(async()=>{await Promise.all(mfs.map(m=>m.dispose()));});
async function operationTestDb(){
 if(!process.argv.includes('--d1'))return createTestDb();
 const {createRequire}=await import('node:module'),req=createRequire(import.meta.url),{Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
 const mf=new Miniflare({workers:[{config:{name:'operations-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("isolated test")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000003'}}}}]});mfs.push(mf);
 const db=await mf.getD1Database('DB'),folder=new URL('./migrations/',import.meta.url),files=[new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort().map(f=>new URL(f,folder))];
 for(const f of files){const sql=await readFile(f,'utf8');for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await db.prepare(part).run();}
 return db;
}
async function fixture(){
 const db=await operationTestDb();
 const env={DB:db,OA_FORMAL_ENABLED:'0',OA_OPERATIONS_ENABLED:'0'},at=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
 const run=(sql,...args)=>db.prepare(sql).bind(...args).run(),first=(sql,...args)=>db.prepare(sql).bind(...args).first(),u={};
 for(const t of ['a','b','c'])await run('INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?)',t,'Team '+t,at,at);
 const people=[['chair','chair',null],['ref','admin',null],['director','admin',null],['other','admin',null],['review2','admin',null],['c1','captain','c']];
 for(const team of ['a','b'])for(let i=1;i<=6;i++)people.push([team+i,i===1?'captain':'member',team]);
 let i=0;for(const [id,role,team_id] of people){i++;const key=i.toString(16).padStart(64,'0'),sh=(100+i).toString(16).padStart(64,'0');await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?)',id,id,role,team_id,key,at,at);await run('INSERT INTO sessions(hash,person_id,epoch,expires_at,created_at) VALUES(?,?,1,?,?)',sh,id,future,at);u[id]={id,alias:id,role,team_id,enabled:1,version:1,epoch:1,session_hash:sh};}
 await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,director_id,commentator_id,referee_epoch,director_epoch,commentator_epoch,published,version,created_at,updated_at) VALUES('m','M1',1,'Round1','a','b',3,?,'ref','director',NULL,1,1,NULL,1,1,?,?)`,future,at,at);
 let version=undefined;const act=async(actor,action,fields={})=>{const x=await operationsAction({match_id:'m',version,action,...(action==='initialize'?{match_version:(await first('SELECT version FROM matches WHERE id=?','m')).version}:{}),...fields},env,u[actor]);version=x.version;return x;};const read=actor=>operationsRead('m',env,u[actor]);
 const enable=async()=>{env.OA_FORMAL_ENABLED='1';env.OA_OPERATIONS_ENABLED='1';await run('UPDATE release_control SET internal_enabled=1');await run('UPDATE oa_phase2_control SET operations_enabled=1');};
 const audit=async()=>Number((await first('SELECT count(*) n FROM audit')).n);
 return {db,env,u,act,read,enable,run,first,audit,getVersion:()=>version};
}
const firstFive=side=>Array.from({length:5},(_,i)=>side+(i+1));
const checklist=['schedule','lineup','room','identity','rules','conduct','pause','result'];
async function ready(f){await f.act('chair','initialize');for(const s of ['a','b']){await f.act('ref','arrival',{side:s,confirmed:true});for(let i=1;i<=6;i++)await f.act('ref','verify',{person_id:s+i,eligibility:'pass',identity:'pass'});await f.act('ref','lineup',{side:s,players:firstFive(s)});}await f.act('ref','set_room',{room:'Room A'});await assert.rejects(f.act('ref','briefing',{checked:checklist}));const rev=(await f.read('ref')).operation.state.lineup_revision;await f.act('a1','sign_lineup',{confirmed:true,lineup_revision:rev});await f.act('b1','sign_lineup',{confirmed:true,lineup_revision:rev});await f.act('ref','briefing',{checked:checklist});}

test('release, immutable roster, scoped identity records, CAS and signatures',async()=>{
 const f=await fixture();await assert.rejects(f.act('chair','initialize'));await f.enable();await assert.rejects(f.act('ref','initialize'));await f.act('chair','initialize');await assert.rejects(f.act('chair','initialize'));await assert.rejects(f.read('other'));await assert.rejects(f.read('c1'));await assert.rejects(f.act('director','verify',{person_id:'a1',eligibility:'pass',identity:'pass'}));await assert.rejects(f.act('ref','lineup',{side:'a',players:firstFive('a')}));
 const before=await f.audit(),v=f.getVersion();const race=await Promise.allSettled([f.act('ref','arrival',{side:'a',confirmed:true,version:v}),f.act('ref','arrival',{side:'b',confirmed:true,version:v})]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(await f.audit(),before+1);
 const cap=(await f.read('a1')).operation;assert.equal(cap.roster.b.length,0);assert.ok(cap.roster.a.length>=5);const member=(await f.read('a2')).operation;assert.equal(member.roster.b.length,0);assert.ok(member.roster.a.length<=1);
 await f.run("UPDATE people SET epoch=epoch+1,version=version+1 WHERE id='b6'");const n=await f.audit();await assert.rejects(f.act('ref','set_room',{room:'R1'}));assert.equal(await f.audit(),n);assert.equal((await f.read('chair')).operation.frozen,true);
});

test('lineup re-sign, own captain confirmation, paused provisional score only',async()=>{
 const f=await fixture();await f.enable();await ready(f);const r1=(await f.read('ref')).operation.state.lineup_revision;await f.act('ref','lineup',{side:'a',players:['a1','a2','a3','a4','a6']});assert.equal((await f.read('ref')).operation.state.signed.a,false);await assert.rejects(f.act('a1','sign_lineup',{confirmed:true,lineup_revision:r1}));await assert.rejects(f.act('a2','sign_lineup',{confirmed:true,lineup_revision:r1+1}));await assert.rejects(f.act('a1','sign_lineup',{confirmed:false,lineup_revision:r1+1}));await assert.rejects(f.act('ref','start_match'));await f.act('a1','sign_lineup',{confirmed:true,lineup_revision:r1+1});await f.act('b1','sign_lineup',{confirmed:true,lineup_revision:r1+1});assert.deepEqual((await f.read('ref')).operation.state.briefing,[]);await assert.rejects(f.act('ref','start_match'));await f.act('ref','briefing',{checked:checklist});await f.act('ref','start_match');await f.act('ref','start_game');await assert.rejects(f.act('ref','start_game'));await f.act('ref','pause_start',{side:'a'});await assert.rejects(f.act('ref','finish_game',{winner_side:'a'}));await f.act('ref','pause_end');await f.act('ref','interrupt',{category:'technical'});await assert.rejects(f.act('ref','finish_game',{winner_side:'a'}));await f.act('ref','continue',{confirmed:true});await f.act('ref','finish_game',{winner_side:'a'});await f.act('ref','start_game');await f.act('ref','finish_game',{winner_side:'a'});const s=(await f.read('ref')).operation.state;assert.equal(s.phase,'complete');assert.deepEqual(s.score,{a:2,b:0});await assert.rejects(f.act('ref','start_game'));assert.equal((await f.first('SELECT version FROM matches WHERE id=?','m')).version,1);
});

test('locked roster excludes non-roster and freezes additions, independent flags and role revalidation',async()=>{
 const f=await fixture();await f.enable();await f.act('chair','initialize');await assert.rejects(f.act('ref','verify',{person_id:'c1',eligibility:'pass',identity:'pass'}));await assert.rejects(f.act('ref','verify',{person_id:'a1',eligibility:'pass',identity:'pass',uid:'1234567890'}));await f.run('UPDATE oa_phase2_control SET operations_enabled=0');await assert.rejects(f.act('ref','arrival',{side:'a',confirmed:true}));await f.run('UPDATE oa_phase2_control SET operations_enabled=1');await f.run("UPDATE people SET role='admin',team_id=NULL,epoch=epoch+1,version=version+1 WHERE id='a6'");await assert.rejects(f.act('ref','arrival',{side:'a',confirmed:true}));
});

test('exact late-arrival boundaries are review candidates, not applied penalties',()=>{
 const t='2026-12-26T10:00:00.000Z',plus=ms=>new Date(Date.parse(t)+ms).toISOString();
 assert.equal(arrivalDelay(t,plus(299999)).candidate,null);
 assert.equal(arrivalDelay(t,plus(300000)).candidate,'ordinary_reschedule_closed_review');
 assert.equal(arrivalDelay(t,plus(900000)).candidate,'first_game_five_ban_review');
 assert.equal(arrivalDelay(t,plus(1800000)).candidate,'forfeit_review');
 assert.equal(arrivalDelay(t,plus(300000)).nonofficial,true);assert.equal(arrivalDelay(null,plus(1)),null);
});

test('pause exceedance is a deduplicated review flag, not punitive; exact start event is immutable',async()=>{
 const f=await fixture();await f.enable();await ready(f);await f.act('ref','start_match');const start=(await f.read('ref')).operation.started_at;assert.ok(start);await assert.rejects(f.act('chair','retire',{confirmed:true,reason:'不得作废已开赛场次'}));const logged=await f.first("SELECT at FROM oa_match_operation_events WHERE match_id='m' AND action='start_match'");assert.equal(logged.at,start);
 await f.act('ref','start_game');await f.act('ref','pause_start',{side:'a',pause_kind:'bp_reset'});await f.act('ref','pause_end');assert.equal((await f.read('ref')).operation.state.game.pause_counts.a,0);assert.equal((await f.read('ref')).operation.state.game.pause_seconds.a,0);assert.deepEqual((await f.read('ref')).operation.state.game.flags,[]);for(let n=0;n<4;n++){await f.act('ref','pause_start',{side:'a'});await f.act('ref','pause_end');}
 const st=(await f.read('ref')).operation.state;assert.equal(st.game.pause_counts.a,4);assert.equal(st.game.flags.filter(x=>x.type==='pause_count_exceeded').length,1);assert.equal(st.phase,'playing');assert.deepEqual(st.score,{a:0,b:0});
 await f.act('ref','finish_game',{winner_side:'b'});assert.deepEqual((await f.read('ref')).operation.state.score,{a:0,b:1});assert.equal((await f.read('ref')).operation.started_at,start);assert.equal(await f.first("SELECT count(*) n FROM oa_match_operation_events WHERE action='start_match' ").then(x=>Number(x.n)),1);
});

test('added roster account and stale counterpart crew freeze without mutating operation/event/audit',async()=>{
 const f=await fixture();await f.enable();await f.run("UPDATE people SET enabled=0,epoch=epoch+1,version=version+1 WHERE id='a6'");await f.act('chair','initialize');assert.equal((await f.read('chair')).operation.roster.a.length,5);const before=await f.audit();await f.run("UPDATE people SET enabled=1,epoch=epoch+1,version=version+1 WHERE id='a6'");await assert.rejects(f.act('ref','arrival',{side:'a',confirmed:true}));assert.equal(await f.audit(),before);assert.equal(Number((await f.first('SELECT count(*) n FROM oa_match_operation_events')).n),1);assert.equal((await f.read('chair')).operation.frozen,true);
});

test('retire frozen prestart snapshot with explicit confirmation, preserve history, version prevents ABA replay',async()=>{
 const f=await fixture();await f.enable();await assert.rejects(f.act('chair','initialize',{match_version:99}));const old=await f.act('chair','initialize');await f.act('ref','arrival',{side:'a',confirmed:true});const oldVersion=f.getVersion();await f.run("UPDATE matches SET version=version+1 WHERE id='m'");await assert.rejects(f.act('ref','retire',{reason:'排期更改',confirmed:true}));await assert.rejects(f.act('chair','retire',{reason:'排期更改',confirmed:false}));const retired=await f.act('chair','retire',{reason:'排期更改',confirmed:true});assert.equal(retired.version,oldVersion+1);const view=await f.read('chair');assert.equal(view.operation,null);assert.equal(view.initialize_version,retired.version);assert.equal(view.retired_operations[0].id,old.id);await assert.rejects(f.run('UPDATE oa_match_operations SET version=version+1 WHERE id=?',old.id));await assert.rejects(f.act('chair','initialize',{version:0}));await assert.rejects(f.act('chair','initialize',{match_version:1}));const fresh=await f.act('chair','initialize');assert.notEqual(fresh.id,old.id);assert.equal(fresh.version,retired.version+1);await assert.rejects(f.act('ref','arrival',{side:'b',confirmed:true,version:oldVersion}));assert.equal((await f.read('chair')).operation.state.arrived.a,false);assert.equal(Number((await f.first('SELECT count(*) n FROM oa_match_operations')).n),2);assert.equal(Number((await f.first('SELECT count(*) n FROM oa_match_operations WHERE retired_at IS NOT NULL')).n),1);assert.deepEqual((await f.read('a1')).retired_operations,undefined);
});

test('formal continuation retains original events, re-signs lineups, resumes next real game',async()=>{
 const f=await fixture();await f.enable();await ready(f);await f.act('ref','start_match');await f.act('ref','start_game');await f.act('ref','finish_game',{winner_side:'a'});await f.act('ref','start_game');await f.act('ref','finish_game',{winner_side:'a'});
 const before=(await f.read('ref')).operation;
 assert.equal(before.state.phase,'complete');assert.deepEqual(before.state.score,{a:2,b:0});
 f.env.OA_ADJUDICATION_ENABLED='1';f.env.OA_FORMAL_RULINGS_ENABLED='1';await f.run('UPDATE oa_phase2_control SET adjudication_enabled=1');
 let d=await documentSave(f.env,f.u.ref,{kind:'decision',title:'Formal corrected game result',match_id:'m',match_version:1,team_id:'a',body:{summary:'Corrected winner',fields:{case_reference:'CASE-1',facts_basis:'Recorded replay',proposed_outcome:'Correct game 2 to B, resume game 3'}}});
 const docAct=async(who,action,extras={})=>{d=await documentAct(f.env,f.u[who],{id:d.id,version:d.version,action,confirmed:true,...extras});};
 await docAct('ref','submit');await docAct('chair','assign_review',{reviewer_id:'other'});await docAct('other','review_accept');await docAct('chair','approve');await docAct('chair','send');
 const doFormal=(who,action,x)=>formalRulingAct(f.env,f.u[who],{match_id:'m',match_version:1,action,confirmed:true,...x});
 const request={source_kind:'document',source_id:d.id,source_version:d.version,basis:'7.6.2',reason:'Corrected winner after independent evidence',conflict_free:true,effect:{type:'continuation',operation_id:before.id,operation_version:before.version,games:[{number:1,winner_side:'a'},{number:2,winner_side:'b'}]}};
 await assert.rejects(doFormal('chair','formal_issue',{...request,effect:{...request.effect,games:[...request.effect.games,{number:3,winner_side:'b'}]}}));
 const exactRuling='abcdef00-1234-4abc-9123-123456789012',originalUUID=crypto.randomUUID.bind(crypto);let generated=0,r;
 // A real v4 internal ruling can contain a 12-digit trailing segment.
 crypto.randomUUID=()=>generated++===0?exactRuling:originalUUID();try{r=await doFormal('chair','formal_issue',request);}finally{crypto.randomUUID=originalUUID;}assert.equal(r.id,exactRuling);assert.deepEqual(r.effect.score,{a:1,b:1});assert.equal(r.effect.type,'continuation');
 for(const target of ['a','b'])await doFormal('chair','formal_deliver',{ruling_id:r.id,recipient:target,delivered_at:new Date().toISOString(),delivery_reference:'Actual written document '+target});
 await doFormal('chair','formal_effective',{ruling_id:r.id,conflict_free:true});assert.deepEqual((await f.read('ref')).actions,['apply_continuation']);
 await assert.rejects(f.act('ref','start_game'));await f.act('ref','apply_continuation',{ruling_id:r.id,schedule_reference:'Committee replay window document',confirmed:true});
 const after=(await f.read('ref')).operation;
 assert.equal(after.state.phase,'between_games');assert.deepEqual(after.state.score,{a:1,b:1});assert.equal(after.state.completed_games[1].original_winner_side,'a');assert.equal(after.state.completed_games[1].winner_side,'b');
 const original=await f.first("SELECT details_json FROM oa_match_operation_events WHERE action='finish_game' AND json_extract(details_json,'$.game')=2");assert.equal(JSON.parse(original.details_json).winner_side,'a');
 await assert.rejects(f.act('ref','apply_continuation',{ruling_id:r.id,schedule_reference:'Duplicate',confirmed:true}));
 const rev=after.state.lineup_revision;await f.act('a1','sign_lineup',{lineup_revision:rev,confirmed:true});await f.act('b1','sign_lineup',{lineup_revision:rev,confirmed:true});await f.act('ref','start_game');assert.equal((await f.read('ref')).operation.state.game.number,3);
 await f.act('ref','finish_game',{winner_side:'b'});assert.deepEqual((await f.read('ref')).operation.state.score,{a:1,b:2});
 await doFormal('a1','formal_appeal',{ruling_id:r.id,reason:'Review request',basis:'8.4'});
 const disposition={kind:'decision',title:'Appeal disposition',match_id:'m',match_version:1,team_id:'a',body:{summary:'Review original ruling',fields:{case_reference:r.id,facts_basis:'Independent review',proposed_outcome:'Uphold original decision'}}};
 for(const bad of ['1234567890','abcdef00-1234-4abc-9123-000000000000','UID: '+r.id])await assert.rejects(documentSave(f.env,f.u.ref,{...disposition,body:{...disposition.body,fields:{...disposition.body.fields,case_reference:bad}}}));
 for(const bad of ['1234567890',r.id])await assert.rejects(documentSave(f.env,f.u.ref,{...disposition,body:{...disposition.body,summary:bad}}),{status:400});
 d=await documentSave(f.env,f.u.ref,disposition);
 const edited=await documentSave(f.env,f.u.ref,{...disposition,id:d.id,version:d.version});assert.equal(edited.version,d.version+1);d=edited;
 await assert.rejects(documentSave(f.env,f.u.ref,{...disposition,id:d.id,version:d.version,body:{...disposition.body,fields:{...disposition.body.fields,case_reference:'abcdef00-1234-4abc-9123-000000000000'}}}));
 await docAct('ref','submit');await docAct('chair','assign_review',{reviewer_id:'review2'});await docAct('review2','review_accept');await docAct('chair','approve');await docAct('chair','send');
 const appeal=await doFormal('chair','formal_issue',{source_kind:'document',source_id:d.id,source_version:d.version,basis:'8.4',reason:'Independent review upheld',conflict_free:true,effect:{type:'appeal_resolution',resolution_of_id:r.id,decision:'upheld'}});
 for(const recipient of ['a','b'])await doFormal('chair','formal_deliver',{ruling_id:appeal.id,recipient,delivered_at:new Date().toISOString(),delivery_reference:'Appeal disposition document '+recipient});
 await doFormal('chair','formal_effective',{ruling_id:appeal.id,conflict_free:true});
 await doFormal('chair','formal_appeal_resolved',{ruling_id:r.id,resolution_ruling_id:appeal.id});
 assert.equal((await f.first("SELECT action FROM oa_formal_ruling_events WHERE ruling_id=? AND action='appeal_resolved'",r.id)).action,'appeal_resolved');
 assert.equal((await f.first('SELECT supersedes_id FROM oa_formal_rulings WHERE id=?',appeal.id)).supersedes_id,null);
 assert.deepEqual((await f.read('ref')).operation.state.score,{a:1,b:2});
});
