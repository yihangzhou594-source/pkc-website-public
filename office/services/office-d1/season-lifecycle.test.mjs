import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTestDb} from './test-db.mjs';
import {lifecycleRead,lifecycleWrite,lifecycleAuthority,validateInitialization,seasonLifecycleRoute} from './season-lifecycle.mjs';
import {digest} from './common.mjs';

const season='2027-spring',teamA='11111111-1111-4111-8111-111111111111',teamB='22222222-2222-4222-8222-222222222222';
const match='33333333-3333-4333-8333-333333333333';
const date='2026-12-01T00:00:00.000Z', at=()=>new Date().toISOString();
const actor={id:'chair',role:'chair',team_id:null,enabled:1,version:1,epoch:1,session_hash:'1'.repeat(64)};
const publicOfficial={season,results:[{match_id:match,match_version:1,release_revision:1,revision:1,stage:'Group A',code:'A01',round:1,team_a_name:'Red',team_b_name:'Blue',outcome:'a_win',score_a:2,score_b:1,referee_id:'SECRET'}],stages:[{stage:'Group A',format:'groups',terminal:true,standings:[{name:'A',rows:[{team_id:'spring27:'+teamA,name:'Red',wins:1,rank:1,private_note:'SECRET'},{team_id:'spring27:'+teamB,name:'Blue',wins:0,rank:2}]}],qualified:[],pairs:[]}]};
const authorityDefault={season,revision:2,archived:false,registration_closed:true,team_ids:[teamA,teamB],wallet_ready:true,wallet_holds:0,wallet_releases:[[match,1,1,1]],shop_state:'installed',pending_orders:0};
const fixtures=async({complete=true,withMatch=true}={})=>{
 const DB=await createTestDb(),db=DB.native;
 const env={DB,OA_SEASON_LIFECYCLE_ENABLED:'1',OA_PUBLIC_ORIGIN:'https://oa.pkc.example.invalid'};
 const run=(sql,...p)=>db.prepare(sql).run(...p);
 run("INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES('chair','Chair','chair',NULL,1,1,1,?,?,?)",'a'.repeat(64),date,date);
 run("INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES('ref','Ref','admin',NULL,1,1,1,?,?,?)",'b'.repeat(64),date,date);
 run("INSERT INTO sessions VALUES(?,?,?,?,?)",actor.session_hash,actor.id,1,'2100-01-01T00:00:00.000Z',date);
 for(const [id,name,slot] of [[teamA,'Red',1],[teamB,'Blue',2]]){
  run("INSERT INTO teams VALUES(?,?,1,?,?)",'spring27:'+id,name,date,date);
  run("INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)",season,id,name,slot);
 }
 run("INSERT INTO oa_accepted_roster_snapshots VALUES(?,?,2,?,2,10,?)",season,date,'a'.repeat(64),date);
 run("UPDATE oa_schedule_policy SET start_day='2026-12-01',format='groups' WHERE season=?",season);
 if(withMatch){
 run("INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES(?, 'A01',1,'Group A',?,?,3,?,'ref',1,1,1,?,?)",match,'spring27:'+teamA,'spring27:'+teamB,date,date,date);
 run("INSERT INTO oa_event_releases VALUES(?,1,1,'publish','{}','chair',1,?)",match,date);
 run("INSERT INTO oa_prediction_point_releases VALUES(?,?,1,1,1,2,1,3,1,'live',?)",season,match,date);
 }
 run("INSERT INTO oa_card_scope VALUES(1,?,?,?,?)",season,date,'pics','card');
 run("INSERT INTO oa_card_operations_health VALUES(1,0,NULL,?,?,0,NULL,'not_needed')",at(),at());
 if(complete){
  // Contract stubs only for isolated task testing. Integrate with the actual 016/017 schemas in the combined branch.
  db.exec("CREATE TABLE IF NOT EXISTS oa_official_results(season,match_id,match_version,release_revision,revision,outcome,score_a,score_b);CREATE TABLE IF NOT EXISTS oa_official_stage_revisions(season,stage_id,revision,config_json);CREATE TABLE IF NOT EXISTS oa_official_advancements(stage_id,revision,stage_revision,evidence_hash);CREATE TABLE IF NOT EXISTS oa_formal_rulings(id,source_kind,source_id,source_version);CREATE TABLE IF NOT EXISTS oa_formal_ruling_events(ruling_id,action);");
  // When actual adjacent migration files exist, this fixture constructs valid data using its own dedicated isolated contract tables.
  if(withMatch&&db.prepare("PRAGMA table_info(oa_official_results)").all().length===8){
   run("INSERT INTO oa_official_results VALUES(?,?,1,1,1,'a_win',2,1)",season,match);
   run("INSERT INTO oa_official_stage_revisions VALUES(?,'s',1,'{}')",season);
   run("INSERT INTO oa_official_advancements VALUES('s',1,1,?)",'a'.repeat(64));
  }
 }
 let authority={...authorityDefault},official=structuredClone(publicOfficial);
 const deps={authority:async()=>authority,officialArchiveSnapshot:async()=>official};
 return {env,DB,run,deps,setAuthority:v=>authority=v,setOfficial:v=>official=v};
};
test('closed and reconciled event yields public-only immutable archive; repeats and stale previews cannot write',async()=>{
 const {env,DB,run,deps}=await fixtures();
 const before=await lifecycleRead(env,actor,deps);
 assert.equal(before.ready,true,JSON.stringify(before.blockers));assert.equal(before.checks.documents,0);
 assert.doesNotMatch(JSON.stringify(before.snapshot),/SECRET|11111111|33333333|referee_id|private_note/);
 const p={action:'archive',confirmed:true,revision:0,fingerprint:before.fingerprint};
 await assert.rejects(lifecycleWrite(env,{...actor,role:'admin'},p,deps),e=>e.status===403);
 run("INSERT INTO oa_prediction_point_outbox VALUES(?,?,3,?,NULL)",match,'opaque',date);
 await assert.rejects(lifecycleWrite(env,actor,p,deps),e=>e.status===409);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_archives').get().n,0);
 run("UPDATE oa_prediction_point_outbox SET delivered_at=? WHERE match_id=?",at(),match);
 const pre=await lifecycleRead(env,actor,deps);
 const receipt=await lifecycleWrite(env,actor,{...p,fingerprint:pre.fingerprint},deps);
 assert.equal(receipt.revision,1);assert.equal(receipt.snapshot.matches[0].score_a,2);
 assert.deepEqual(await lifecycleWrite(env,actor,{...p,fingerprint:pre.fingerprint},deps),receipt);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_archives').get().n,1);
 const same=await lifecycleRead(env,actor,deps);assert.equal(same.fingerprint,receipt.fingerprint);assert.deepEqual(await lifecycleWrite(env,actor,{...p,revision:same.archive_revision,fingerprint:same.fingerprint},deps),receipt);
 assert.throws(()=>run("DELETE FROM oa_season_archives"),/immutable/);
 assert.throws(()=>run("UPDATE oa_season_archives SET snapshot_json='{}'"),/immutable/);
 assert.equal(DB.native.prepare("SELECT count(*) n FROM matches").get().n,1);
});
test('authority, orders, roster, cards, pending result and dependency failures block archive',async()=>{
 const {env,DB,run,deps,setAuthority,setOfficial}=await fixtures();
 for(const [patch,code] of [[{registration_closed:false},'registration_open'],[{wallet_ready:false},'wallet_not_ready'],[{pending_orders:3},'unresolved_orders'],[{wallet_holds:1},'wallet_holds'],[{wallet_releases:[]},'wallet_releases'],[{team_ids:[]},'roster']]){
  setAuthority({...authorityDefault,...patch});const p=await lifecycleRead(env,actor,deps);assert.equal(p.ready,false);assert(p.blockers.some(b=>b.code===code),code);
 }
 setAuthority(authorityDefault);run("UPDATE oa_card_operations_health SET pending=1");assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='card_verified'));
 run("UPDATE oa_card_operations_health SET pending=0");setOfficial(null);assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='official'));
 assert((await lifecycleRead(env,actor,{...deps,authority:async()=>{throw Error('offline')}})).blockers.some(b=>b.code==='authority'));
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_archives').get().n,0);
});
test('versioned initialization draft validates dates and never changes authoritative season, accounts or matches',async()=>{
 const {env,DB,deps}=await fixtures();
 const draft={season:'2027-autumn',registration_opens_at:'2027-09-01T10:00+08:00',registration_closes_at:'2027-09-20T12:00+08:00',start_day:'2027-09-21',end_day:'2027-12-05',card_delete_by:'2027-12-05T23:59+08:00',capacity:20,format:'unconfirmed',breaks:[{start:'2027-10-01',end:'2027-10-03'}],bo3_minutes:120,bo5_minutes:180,bo7_minutes:240};
 assert.throws(()=>validateInitialization({...draft,registration_closes_at:'2027-02-30T12:00+08:00'}));
 assert.throws(()=>validateInitialization({...draft,end_day:'2027-09-01'}));assert.throws(()=>validateInitialization({...draft,card_delete_by:'2027-09-20T10:00+08:00'}));
 assert.throws(()=>validateInitialization({...draft,season:'2027-spring'}));
 assert.throws(()=>validateInitialization({...draft,breaks:[{start:'2027-10-01',end:'2027-10-03'},{start:'2027-10-03',end:'2027-10-05'}]}));
 const req={action:'draft',confirmed:true,revision:0,draft};
 const result=await lifecycleWrite(env,actor,req,deps);assert.equal(result.active,false);assert.equal(result.revision,1);
 await assert.rejects(lifecycleWrite(env,actor,{...req,draft:{...draft,capacity:19}},deps),e=>e.status===409);
 assert.deepEqual(await lifecycleWrite(env,actor,req,deps),result);
 const updated=await lifecycleWrite(env,actor,{...req,revision:1,draft:{...draft,capacity:19}},deps);assert.equal(updated.revision,2);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_schedule_policy').get().n,1);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM matches').get().n,1);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM people').get().n,2);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_initialization_drafts').get().n,2);
});
test('route gate rejects missing feature, origin, non-chair and stale identity',async()=>{
 const {env}=await fixtures();
 const dependencies={authenticate:async()=>actor,body:async()=>({}),json:(v,status=200)=>Response.json(v,{status})};
 const request=(o='https://oa.pkc.example.invalid')=>new Request(o+'/api/season-lifecycle',{headers:{Origin:o}});
 await assert.rejects(seasonLifecycleRoute(request(),{...env,OA_SEASON_LIFECYCLE_ENABLED:'0'},dependencies),e=>e.status===404);
 await assert.rejects(seasonLifecycleRoute(request('https://other.test'),env,dependencies),e=>e.status===403);
 await assert.rejects(seasonLifecycleRoute(request(),env,{...dependencies,authenticate:async()=>({...actor,role:'member'})}),e=>e.status===403);
});
test('authority credential is separate and redirects or unexpected result are never accepted',async()=>{
 const old=globalThis.fetch;
 try{
  const env={OA_MAIN_PUBLIC_KEY:'public-example',OA_SEASON_LIFECYCLE_READ_SECRET:'a'.repeat(64)};
  globalThis.fetch=async(url,o)=>{assert.equal(o.redirect,'manual');assert.equal(o.headers['x-pkc-season-lifecycle'],'a'.repeat(64));assert.equal(o.headers['x-pkc-control'],undefined);assert.equal(new URL(url).pathname,'/rest/v1/rpc/pkc_season_lifecycle_status_v1');return new Response(null,{status:302,headers:{Location:'https://attacker.test'}})};
  await assert.rejects(lifecycleAuthority(env),e=>e.status===503);
  globalThis.fetch=async()=>Response.json({...authorityDefault,secret:'unexpected'});
  await assert.rejects(lifecycleAuthority(env),e=>e.status===503);
  globalThis.fetch=async()=>Response.json(authorityDefault);
  assert.deepEqual(await lifecycleAuthority(env),authorityDefault);
 }finally{globalThis.fetch=old;}
});


test('archive proof contains participation decisions even if no fixture involved; pending, mismatch, and unhealthy state block; confirmed terminal reconciles',async()=>{
 const {env,DB,run,deps,setAuthority,setOfficial}=await fixtures({withMatch:false});
 const event='55555555-5555-4555-8555-555555555555';
 // Team A has an accepted historical roster but no actual match entry in this fixture.
 setOfficial({season,results:[],stages:[]});
 const remote={...authorityDefault,wallet_releases:[],participation_terminal:[]};setAuthority(remote);
 env.OA_REGISTRATION_AUTH_ENABLED='1';env.OA_PARTICIPATION_FREEZE_ENABLED='1';
 assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='participation_health'));
 for(const team of [teamA,teamB])run("INSERT INTO oa_team_participation_authority VALUES(?,?,'active',0,?)",season,team,at());
 run('INSERT INTO oa_team_participation_sync_state VALUES(?,1,?,2)',season,at());
 const prior=await lifecycleRead(env,actor,deps);assert(prior.ready,JSON.stringify(prior.blockers));
 run('INSERT INTO oa_team_participation_decisions VALUES(?,?,?,?,?,?,?,?,?)',event,season,teamA,'withdrawn','REF-01','Synthetic','chair',1,at());
 let view=await lifecycleRead(env,actor,deps);assert(view.blockers.some(b=>b.code==='participation_pending'));assert.equal(view.fingerprint,null);
 await assert.rejects(lifecycleWrite(env,actor,{action:'archive',confirmed:true,revision:0,fingerprint:prior.fingerprint},deps),e=>e.status===409);
 run("INSERT INTO oa_team_participation_decision_events(decision_id,action,actor_id,actor_epoch,at,reference) VALUES(?,'reviewed','ref',1,?,'REV-01')",event,at());
 assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='participation_pending'));
 run("INSERT INTO oa_team_participation_decision_events(decision_id,action,actor_id,actor_epoch,at,reference) VALUES(?,'effective','chair',1,?,'DELIVERY')",event,at());
 run("INSERT INTO oa_team_participation_freezes VALUES(?,?,?,'withdrawn','pending','REF-01','Synthetic','chair',?,NULL)",season,teamA,event,at());
 view=await lifecycleRead(env,actor,deps);assert(view.blockers.some(b=>b.code==='participation_pending_freezes'));
 run("UPDATE oa_team_participation_freezes SET state='confirmed',confirmed_at=? WHERE event_id=?",at(),event);
 assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='participation_mismatch'));
 setAuthority({...remote,revision:3,participation_terminal:[[teamA,event,'withdrawn',1]]});
 run("UPDATE oa_team_participation_authority SET status='withdrawn',status_revision=1,as_of=? WHERE team_id=?",at(),teamA);
 run('UPDATE oa_team_participation_sync_state SET revision=3,as_of=?,healthy=0',at());
 assert((await lifecycleRead(env,actor,deps)).blockers.some(b=>b.code==='participation_health'));
 run('UPDATE oa_team_participation_sync_state SET healthy=1');
 view=await lifecycleRead(env,actor,deps);assert(view.ready,JSON.stringify(view.blockers));assert.notEqual(view.fingerprint,prior.fingerprint);
 await assert.rejects(lifecycleWrite(env,actor,{action:'archive',confirmed:true,revision:0,fingerprint:prior.fingerprint},deps),e=>e.status===409);
 const receipt=await lifecycleWrite(env,actor,{action:'archive',confirmed:true,revision:0,fingerprint:view.fingerprint},deps);assert.equal(receipt.revision,1);
 // Terminal status is immutable historical evidence, not an active warning after authoritative archive.
 setAuthority({...remote,revision:4,archived:true,participation_terminal:[[teamA,event,'withdrawn',1]]});
 run('UPDATE oa_team_participation_sync_state SET healthy=0');
 assert((await lifecycleRead(env,actor,deps)).ready);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_team_participation_freezes').get().n,1);
});

test('initializer rejects descending BO durations before drafts, one future reservation or authority; equal and ascending are valid',async()=>{
 const {env,DB,deps}=await fixtures();env.OA_SEASON_INITIALIZATION_ENABLED='1';
 DB.native.prepare("UPDATE oa_schedule_policy SET end_day='2027-04-10' WHERE season='2027-spring'").run();
 const draft={season:'2027-autumn',registration_opens_at:'2027-09-01T10:00+08:00',registration_closes_at:'2027-09-20T12:00+08:00',start_day:'2027-09-21',end_day:'2027-12-01',card_delete_by:'2027-12-02T00:00+08:00',capacity:20,format:'groups',breaks:[],bo3_minutes:120,bo5_minutes:180,bo7_minutes:240};
 const approval={rules_reference:'Synthetic approved rule',attendance_wording:'Synthetic attendance acknowledgement for valid future season',pics_version:'synthetic-pics',card_version:'synthetic-card',eligibility_window:{start:'2027-09-01',end:'2027-12-02'}};
 const descending=[{bo3_minutes:240,bo5_minutes:120},{bo5_minutes:240,bo7_minutes:120}];let calls=0;
 for(const patch of descending){
  const d={...draft,...patch};assert.throws(()=>validateInitialization(d),/预留时长/);
  await assert.rejects(lifecycleWrite(env,actor,{action:'draft',confirmed:true,revision:0,draft:d},deps),/预留时长/);
  await assert.rejects(lifecycleWrite(env,actor,{action:'initialize',confirmed:true,revision:0,draft:d,approval},{...deps,initializationAuthority:async()=>{calls++;throw Error('must not call authority')}}),/预留时长/);
 }
 assert.equal(calls,0);assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_initializations').get().n,0);assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_season_initialization_drafts').get().n,0);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_schedule_policy').get().n,1);assert.equal(DB.native.prepare('SELECT season FROM oa_season_active_context').get().season,season);
 for(const d of [draft,{...draft,bo3_minutes:120,bo5_minutes:120,bo7_minutes:120}]){assert.deepEqual(validateInitialization(d),d);}
 const receipt=await lifecycleWrite(env,actor,{action:'draft',confirmed:true,revision:0,draft},deps);assert.equal(receipt.active,false);assert.equal(receipt.revision,1);
});
