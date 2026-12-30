import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import {adjudicationList,adjudicationAct} from './adjudication.mjs';
import {operationsAction} from './operations.mjs';
let mf;
async function makeDb(){
 if(!process.argv.includes('--d1'))return createTestDb({phase2:true});
 const {createRequire}=await import('node:module'),{readFile,readdir}=await import('node:fs/promises');const req=createRequire(import.meta.url),{Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
 mf=new Miniflare({workers:[{config:{name:'adjudication-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("isolated test")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000004'}}}}]});
 const db=await mf.getD1Database('DB'),folder=new URL('./migrations/',import.meta.url),files=[new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort().map(f=>new URL(f,folder))];
 for(const f of files){const sql=await readFile(f,'utf8');for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await db.prepare(part).run();}
 return db;
}
try{
const db=await makeDb();
const env={DB:db,OA_FORMAL_ENABLED:'1',OA_ADJUDICATION_ENABLED:'0'};
const t=new Date().toISOString(), future=new Date(Date.now()+3600000).toISOString(), past=new Date(Date.now()-3600000).toISOString();
const run=async(sql,...args)=>db.prepare(sql).bind(...args).run();
const one=async(sql,...args)=>db.prepare(sql).bind(...args).first();
const users={};let n=1;
for(const team of ['ta','tb','tc'])await run('INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?)',team,team,t,t);
for(const [uid,role,team] of [['chair','chair',null],['ref','admin',null],['invest','admin',null],['capA','captain','ta'],['capB','captain','tb'],['outside','captain','tc']]){const epoch=1,hash=(n++).toString(16).padStart(64,'0'),sess=(n++).toString(16).padStart(64,'0');await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,1,1,?,?,?,?)',uid,uid,role,team,epoch,hash,t,t);await run('INSERT INTO sessions(hash,person_id,epoch,expires_at,created_at) VALUES(?,?,1,?,?)',sess,uid,future,t);users[uid]={id:uid,role,team_id:team,epoch,version:1,session_hash:sess};}
await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES('m','m1',1,'Swiss','ta','tb',5,?,'ref',1,1,1,?,?)`,future,t,t);
const act=(who,action,extra={})=>adjudicationAct(env,users[who],{match_id:'m',match_version:1,action,...extra});
const view=who=>adjudicationList(env,users[who],'m');
await assert.rejects(act('capA','forfeit_request',{reason:'internal candidate',confirmed:true}),e=>e.status===403);
await run('UPDATE release_control SET internal_enabled=1 WHERE singleton=1');await run('UPDATE oa_phase2_control SET adjudication_enabled=1 WHERE singleton=1');env.OA_ADJUDICATION_ENABLED='1';
await assert.rejects(act('outside','forfeit_request',{reason:'internal candidate',confirmed:true}));
await assert.rejects(act('capA','forfeit_request',{match_version:2,reason:'stale',confirmed:true}),e=>e.status===409);
let f=await act('capA','forfeit_request',{reason:'internal candidate',confirmed:true});assert.equal(f.version,1);
assert.equal((await view('capA')).cases[0].own_request.side,'a');assert.equal((await view('capB')).cases[0].own_request,null);await assert.rejects(view('outside'),e=>e.status===403);
assert.equal((await view('capA')).cases[0].requests,undefined);
await assert.rejects(act('capA','forfeit_request',{case_id:f.id,version:1,reason:'duplicate',confirmed:true}));
f=await act('capB','forfeit_request',{case_id:f.id,version:1,reason:'second independently',confirmed:true});
assert.equal((await view('chair')).cases[0].requests.length,2);
await assert.rejects(act('chair','assign_investigator',{case_id:f.id,version:f.version,investigator_id:'ref',stage_format:'swiss',format_basis:'explicit',confirmed:true}));
f=await act('chair','assign_investigator',{case_id:f.id,version:f.version,investigator_id:'invest',stage_format:'swiss',format_basis:'explicit',confirmed:true});
// Without authoritative match operation start record, no direct dual outcome.
await assert.rejects(act('invest','recommend',{case_id:f.id,version:f.version,decision:'both',reason:'unverified',confirmed:true,conflict_free:true}));
f=await act('invest','recommend',{case_id:f.id,version:f.version,decision:'manual_review',reason:'no trusted lock',confirmed:true,conflict_free:true});
f=await act('chair','chair_approve',{case_id:f.id,version:f.version,confirmed:true});assert.equal((await view('chair')).cases.find(c=>c.id===f.id).state,'approved');
let p=await act('ref','penalty_open',{target_side:'a',game_no:1,deductions:[{count:2,reason:'one'},{count:5,reason:'two'}],reason:'internal candidate',confirmed:true});
assert.equal((await view('chair')).cases.find(c=>c.id===p.id).maximum_ban,5);
await assert.rejects(act('capA','penalty_consent',{case_id:p.id,version:p.version,consent:true,confirmed:true}));
p=await act('capB','penalty_consent',{case_id:p.id,version:p.version,consent:true,confirmed:true});
p=await act('chair','assign_investigator',{case_id:p.id,version:p.version,investigator_id:'invest',confirmed:true});
p=await act('invest','recommend',{case_id:p.id,version:p.version,decision:'remission',reason:'opposing captain consent',confirmed:true,conflict_free:true});
assert.equal((await view('chair')).cases.find(c=>c.id===p.id).recommendation.effective_ban,0);
p=await act('chair','chair_approve',{case_id:p.id,version:p.version,confirmed:true});
assert.equal((await view('chair')).cases.find(c=>c.id===p.id).state,'approved');
let q=await act('ref','penalty_open',{target_side:'b',game_no:2,deductions:[{count:1,reason:'one'},{count:3,reason:'another'}],reason:'second',confirmed:true});q=await act('chair','assign_investigator',{case_id:q.id,version:q.version,investigator_id:'invest',confirmed:true});
await assert.rejects(act('invest','recommend',{case_id:q.id,version:q.version,decision:'remission',reason:'no consent',confirmed:true,conflict_free:true}));
q=await act('invest','recommend',{case_id:q.id,version:q.version,decision:'max_ban',reason:'independent review',confirmed:true,conflict_free:true});assert.equal((await view('chair')).cases.find(c=>c.id===q.id).recommendation.effective_ban,3);
q=await act('chair','chair_approve',{case_id:q.id,version:q.version,confirmed:true});
let zero=await act('ref','penalty_open',{target_side:'a',game_no:3,deductions:[{count:0,reason:'no punishment proposed'}],reason:'no punishment candidate',confirmed:true});zero=await act('chair','assign_investigator',{case_id:zero.id,version:zero.version,investigator_id:'invest',confirmed:true});
zero=await act('invest','recommend',{case_id:zero.id,version:zero.version,decision:'no_punishment',reason:'independent reason',confirmed:true,conflict_free:true});assert.equal((await view('chair')).cases.find(c=>c.id===zero.id).recommendation.effective_ban,0);
zero=await act('chair','chair_approve',{case_id:zero.id,version:zero.version,confirmed:true});
q=await act('ref','penalty_open',{target_side:'b',game_no:4,deductions:[{count:1,reason:'one'}],reason:'role freeze candidate',confirmed:true});q=await act('chair','assign_investigator',{case_id:q.id,version:q.version,investigator_id:'invest',confirmed:true});
// Use the actual operations initialization (not a synthetic fabricated start event)
// for the positive dual prestart case. These are isolated fixtures only.
for(const team of ['ta','tb'])for(let i=1;i<=4;i++){const uid=team+'m'+i,h=(n++).toString(16).padStart(64,'0');await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,\'member\',?,1,1,1,?,?,?)',uid,uid,team,h,t,t);}
await run('UPDATE oa_phase2_control SET operations_enabled=1 WHERE singleton=1');env.OA_OPERATIONS_ENABLED='1';
for(const [mid,format] of [['m2','swiss'],['m3','knockout']]){
 await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES(?,?,1,?,'ta','tb',5,?,'ref',1,1,1,?,?)`,mid,mid,format,future,t,t);
 await operationsAction({match_id:mid,match_version:1,action:'initialize'},env,users.chair);
 const fire=(who,action,extra)=>adjudicationAct(env,users[who],{match_id:mid,match_version:1,action,...extra});
 const races=await Promise.allSettled([fire('capA','forfeit_request',{reason:'first captain request',confirmed:true}),fire('capB','forfeit_request',{reason:'second captain request',confirmed:true})]);
 assert.equal(races.filter(r=>r.status==='fulfilled').length,1);const wonIndex=races[0].status==='fulfilled'?0:1;let both=races[wonIndex].value;
 both=await fire(wonIndex===0?'capB':'capA','forfeit_request',{case_id:both.id,version:both.version,reason:'other captain independently retries after CAS conflict',confirmed:true});
 const timing=(await adjudicationList(env,users.chair,mid)).cases[0].requests;assert(timing.every(x=>x.timing==='oa_prestart'));
 both=await fire('chair','assign_investigator',{case_id:both.id,version:both.version,investigator_id:'invest',stage_format:format,format_basis:'chair selected known format',confirmed:true});
 both=await fire('invest','recommend',{case_id:both.id,version:both.version,decision:'both',reason:'candidate only',confirmed:true,conflict_free:true});
 both=await fire('chair','chair_approve',{case_id:both.id,version:both.version,confirmed:true});const rec=(await adjudicationList(env,users.chair,mid)).cases[0].recommendation;
 assert.deepEqual(rec.candidate_score,{a:0,b:0});assert.equal(rec.candidate_effect,format==='swiss'?'both_loss':'both_eliminated');
 env.OA_FORMAL_RULINGS_ENABLED='1';
 const issue={source_kind:'adjudication',source_id:both.id,source_version:both.version,basis:'Regulation 4.5.6 and official stage notice',reason:'Both captain requests verified and formal lock evidence checked',conflict_free:true,confirmed:true};
 await assert.rejects(fire('invest','formal_issue',issue),e=>e.status===403);
 const official=await fire('chair','formal_issue',issue);assert.equal(official.effect.type,'double_forfeit');assert.deepEqual(official.effect.score,{a:0,b:0});assert.equal(official.effect.standings_effect,format==='swiss'?'both_loss':'both_eliminated');
 await assert.rejects(fire('chair','formal_issue',issue));
 const formView=async who=>(await adjudicationList(env,users[who],mid)).formal.rulings;
 assert.equal((await formView('capA')).length,0);assert.equal((await formView('chair'))[0].state,'issued');
 const eff={ruling_id:official.id,confirmed:true,conflict_free:true};
 await assert.rejects(fire('chair','formal_effective',eff));
 await assert.rejects(fire('invest','formal_deliver',{ruling_id:official.id,recipient:'a',delivered_at:new Date().toISOString(),delivery_reference:'Doc receipt A',confirmed:true}));
 const signedAt=(await one('SELECT created_at FROM oa_formal_rulings WHERE id=?',official.id)).created_at;
 const roundedSignatureSecond=Math.floor(Date.parse(signedAt)/1000)*1000;
 await assert.rejects(fire('chair','formal_deliver',{ruling_id:official.id,recipient:'a',delivered_at:new Date(roundedSignatureSecond-1000).toISOString(),delivery_reference:'Earlier than signing',confirmed:true}),e=>e.status===400);
 await fire('chair','formal_deliver',{ruling_id:official.id,recipient:'a',delivered_at:new Date(roundedSignatureSecond).toISOString(),delivery_reference:'Doc receipt A',confirmed:true});
 assert.equal((await formView('capA')).length,1);assert.equal((await formView('capB')).length,0);
 await fire('capA','formal_ack',{ruling_id:official.id,confirmed:true});
 await assert.rejects(fire('capB','formal_ack',{ruling_id:official.id,confirmed:true}));
 await assert.rejects(fire('chair','formal_effective',eff));
 await fire('chair','formal_deliver',{ruling_id:official.id,recipient:'b',delivered_at:new Date().toISOString(),delivery_reference:'Doc receipt B',confirmed:true});
 await fire('chair','formal_effective',eff);
 assert.equal((await formView('capB'))[0].state,'effective');
 await assert.rejects(fire('chair','formal_effective',eff));
 await fire('capA','formal_appeal',{ruling_id:official.id,reason:'Procedural review request',basis:'8.1',confirmed:true});
 await assert.rejects(fire('chair','formal_appeal_resolved',{ruling_id:official.id,resolution_ruling_id:'missing',confirmed:true}));
 await assert.rejects(run('UPDATE oa_formal_rulings SET reason=? WHERE id=?','replaced',official.id));
 await assert.rejects(run('DELETE FROM oa_formal_ruling_events WHERE ruling_id=?',official.id));
 await assert.rejects(operationsAction({match_id:mid,version:1,action:'arrival',side:'a',confirmed:true},env,users.ref));
 env.OA_FORMAL_RULINGS_ENABLED='0';

 assert.equal((await one('SELECT version FROM matches WHERE id=?',mid)).version,1);
 await assert.rejects(run('UPDATE oa_adjudication_events SET action=? WHERE case_id=?','fake',both.id));
}
// A roster role/epoch change can freeze a still same-version operation. The prior
// observation cannot be combined with a later request as a coded outcome.
await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES('m4','m4',1,'Swiss','ta','tb',5,?,'ref',1,1,1,?,?)`,future,t,t);
await operationsAction({match_id:'m4',match_version:1,action:'initialize'},env,users.chair);
const f4=(who,action,extra)=>adjudicationAct(env,users[who],{match_id:'m4',match_version:1,action,...extra});
let stale=await f4('capA','forfeit_request',{reason:'before roster epoch change',confirmed:true});await run('UPDATE people SET epoch=2,version=2 WHERE id=?','tam1');
stale=await f4('capB','forfeit_request',{case_id:stale.id,version:stale.version,reason:'after roster epoch change',confirmed:true});
const staleRequests=(await adjudicationList(env,users.chair,'m4')).cases[0].requests;
assert.equal(staleRequests.find(r=>r.side==='a').timing,'oa_prestart');assert.equal(staleRequests.find(r=>r.side==='b').timing,'manual_review');
stale=await f4('chair','assign_investigator',{case_id:stale.id,version:stale.version,investigator_id:'invest',stage_format:'swiss',format_basis:'explicit',confirmed:true});
await assert.rejects(f4('invest','recommend',{case_id:stale.id,version:stale.version,decision:'both',reason:'stale roster',confirmed:true,conflict_free:true}));
// Retirement/reinitialization leaves historical evidence intact but invalidates the
// former operation as a source for a coded decision. New observation may be valid.
await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES('m5','m5',1,'Swiss','ta','tb',5,?,'ref',1,1,1,?,?)`,future,t,t);
let op=await operationsAction({match_id:'m5',match_version:1,action:'initialize'},env,users.chair);
const f5=(who,action,extra)=>adjudicationAct(env,users[who],{match_id:'m5',match_version:1,action,...extra});
let retired=await f5('capA','forfeit_request',{reason:'record before retirement',confirmed:true});
const retiredOp=await operationsAction({match_id:'m5',version:op.version,action:'retire',reason:'synthetic review of roster',confirmed:true},env,users.chair);
op=await operationsAction({match_id:'m5',match_version:1,version:retiredOp.version,action:'initialize'},env,users.chair);
retired=await f5('capB','forfeit_request',{case_id:retired.id,version:retired.version,reason:'record after fresh snapshot',confirmed:true});
assert((await adjudicationList(env,users.chair,'m5')).cases[0].requests.every(r=>r.timing==='oa_prestart'));
retired=await f5('chair','assign_investigator',{case_id:retired.id,version:retired.version,investigator_id:'invest',stage_format:'swiss',format_basis:'explicit',confirmed:true});
await assert.rejects(f5('invest','recommend',{case_id:retired.id,version:retired.version,decision:'both',reason:'mixed old/current operation',confirmed:true,conflict_free:true}));
// Simulate match read just before a concurrent version replacement. The case read
// and database predicates see the new BO5; an old BO3 snapshot must not drive its score.
const m6Kickoff=new Date(Date.now()+3000).toISOString();
await run(`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES('m6','m6',1,'Swiss','ta','tb',5,?,'ref',1,1,2,?,?)`,m6Kickoff,t,t);
await operationsAction({match_id:'m6',match_version:2,action:'initialize'},env,users.chair);
const f6=(who,action,extra)=>adjudicationAct(env,users[who],{match_id:'m6',match_version:2,action,...extra});
let newer=await f6('capA','forfeit_request',{reason:'new match request',confirmed:true});
newer=await f6('chair','assign_investigator',{case_id:newer.id,version:newer.version,investigator_id:'invest',stage_format:'swiss',format_basis:'explicit',confirmed:true});
assert.equal((await adjudicationList(env,users.chair,'m6')).cases[0].requests[0].timing,'oa_prestart');
await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(m6Kickoff)-Date.now()+30)));
const staleDb={prepare(sql){const prepared=db.prepare(sql);if(!sql.startsWith('SELECT m.*,CASE WHEN'))return prepared;return {bind(...args){const bound=prepared.bind(...args);return {async first(){const row=await bound.first();return {...row,version:1,best_of:3};}}}};},batch:db.batch.bind(db)};
const recommendation={match_id:'m6',action:'recommend',case_id:newer.id,version:newer.version,decision:'single_a',reason:'last read was from prior match version',confirmed:true,conflict_free:true};
await assert.rejects(adjudicationAct({...env,DB:staleDb},users.invest,recommendation),e=>e.status===409);
assert.equal((await one('SELECT state FROM oa_adjudications WHERE id=?',newer.id)).state,'assigned');
await f6('invest','recommend',recommendation);assert.deepEqual((await adjudicationList(env,users.chair,'m6')).cases[0].recommendation.candidate_score,{a:0,b:3});
const oldAudit=(await one('SELECT COUNT(*) as n FROM audit')).n;await run('UPDATE people SET epoch=2,version=2 WHERE id=?','capA');
await assert.rejects(act('invest','recommend',{case_id:q.id,version:q.version,decision:'max_ban',reason:'stale match captain',confirmed:true,conflict_free:true}));assert.equal((await one('SELECT COUNT(*) as n FROM audit')).n,oldAudit);
console.log('Adjudication: scope, independent requests, manual timing, max BAN, explicit opponent remission, stale-role atomic guard pass');

}finally{if(mf)await mf.dispose();}
