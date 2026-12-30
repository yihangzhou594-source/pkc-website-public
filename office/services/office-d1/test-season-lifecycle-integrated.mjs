import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {fixture,A,B,at} from './current-season-business-fixture.mjs';
import {lifecycleRead,lifecycleWrite} from './season-lifecycle.mjs';
const file=process.env.PKC_OFFICIAL_RESULTS_MODULE?pathToFileURL(process.env.PKC_OFFICIAL_RESULTS_MODULE):new URL('./official-results.mjs',import.meta.url);
const {officialArchiveSnapshot,officialRead,approveOfficial,saveOfficialStage,confirmAdvancement}=await import(file);
const past='2026-12-01T00:00:00.000Z',season='2027-spring';
test('actual final result and stage seal feed archive, not fake or provisional result; old match and wallet remain',async t=>{
 const f=await fixture(t),{env,DB,run,actors}=f;
 // Used only for isolated parallel development before the actual integrated
 // migration inventory is present. In integrated CI no override is necessary.
 for(const [table,override] of [['oa_official_results','PKC_OFFICIAL_RESULTS_MIGRATION'],['oa_formal_rulings','PKC_FORMAL_RULINGS_MIGRATION']]){
  if(!await DB.prepare("SELECT 1 n FROM sqlite_master WHERE type='table' AND name=?").bind(table).first()){
   assert(process.env[override],'Integrated candidate must include '+table);
   DB.native.exec(await readFile(process.env[override],'utf8'));
  }
 }
 env.OA_SEASON_LIFECYCLE_ENABLED='1';env.OA_OFFICIAL_RESULTS_ENABLED='1';env.OA_FORMAL_RULINGS_ENABLED='1';
 await run('INSERT INTO oa_accepted_roster_snapshots VALUES(?,?,?,?,?,?,?)',season,at,1,'a'.repeat(64),2,11,at);
 await run("UPDATE oa_schedule_policy SET start_day='2026-11-01',format='knockout' WHERE season=?",season);
 await run("UPDATE matches SET stage='Final',scheduled_at=?,published=1 WHERE id='m'",past);
 await run("INSERT INTO oa_event_releases VALUES('m',1,1,'publish',?,'chair',1,?)",JSON.stringify({code:'R1-M1'}),past);
 await run("INSERT INTO oa_prediction_bindings VALUES('m',1,1,?,?,?,?)",season,'fixture-m','left','right');
 await run("INSERT INTO oa_prediction_results VALUES('m',1,1,2,1,?)",past);
 await run("INSERT INTO oa_prediction_point_releases VALUES(?,'m',1,1,1,2,1,3,1,'live',?)",season,past);
 const now=new Date().toISOString();await run("INSERT INTO oa_card_scope VALUES(1,?,?,?,?)",season,past,'pics','card');
 await run("INSERT INTO oa_card_operations_health VALUES(1,0,NULL,?,?,0,NULL,'not_needed')",now,now);
 const authority=async()=>({season,revision:1,archived:false,registration_closed:true,team_ids:[A.slice(9),B.slice(9)],wallet_ready:true,wallet_holds:0,wallet_releases:[['m',1,1,1]],shop_state:'not_installed',pending_orders:0});
 const dependencies={authority,officialArchiveSnapshot};
 const before=await lifecycleRead(env,actors.chair,dependencies);assert(!before.ready);assert(before.blockers.some(x=>x.code==='official'));
 const candidate=(await officialRead(env,actors.chair)).matches.find(m=>m.id==='m').candidate;
 await approveOfficial(env,actors.chair,{action:'approve',match_id:'m',match_version:1,release_revision:1,official_revision:0,source_kind:candidate.source_kind,source_revision:candidate.source_revision,source_ref:candidate.source_ref,reason:'Synthetic confirmed',confirmed:true});
 assert.equal((await lifecycleRead(env,actors.chair,dependencies)).ready,false);
 await saveOfficialStage(env,actors.chair,{action:'stage',revision:0,config:{stage:'Final',format:'knockout',pools:[{name:'Final',teams:[A,B],qualify:0}],rounds:1,criteria:['points'],win_points:3,loss_points:0,terminal:true},confirmed:true});
 const stage=(await officialRead(env,actors.chair)).stages.find(s=>s.config.stage==='Final');
 await confirmAdvancement(env,actors.chair,{action:'advance',stage:'Final',stage_revision:stage.revision,advancement_revision:stage.advancement_revision,evidence_hash:stage.evidence_hash,ties:[],pairs:[],next_stage:null,next_round:null,best_of:null,confirmed:true});
 const preview=await lifecycleRead(env,actors.chair,dependencies);assert.equal(preview.ready,true,JSON.stringify(preview.blockers));
 assert.equal(preview.snapshot.matches[0].scheduled_at,past);assert.equal(preview.snapshot.matches[0].best_of,3);assert.equal(preview.snapshot.matches[0].score_a,2);
 assert.equal(preview.snapshot.stages[0].terminal,true);
 const saved=await lifecycleWrite(env,actors.chair,{action:'archive',confirmed:true,revision:0,fingerprint:preview.fingerprint},dependencies);
 assert.equal(saved.snapshot.matches.length,1);assert.equal(saved.snapshot.stages.length,1);
 assert.equal((await DB.prepare("SELECT count(*) n FROM matches WHERE id='old'").first()).n,1);
 assert.equal((await DB.prepare("SELECT count(*) n FROM oa_prediction_point_releases").first()).n,1);
 assert.equal((await DB.prepare("SELECT count(*) n FROM oa_prediction_point_outbox").first()).n,0);
});
