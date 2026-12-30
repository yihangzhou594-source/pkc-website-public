import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {lifecycleRead,lifecycleWrite} from './season-lifecycle.mjs';
const require=createRequire(import.meta.url),{Miniflare}=require(process.env.PKC_MINIFLARE_MODULE||'miniflare');
const mf=new Miniflare({workers:[{config:{name:'season-lifecycle-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("local-only")}}'}},},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000019'}}}}]});
try{
 const db=await mf.getD1Database('DB');
 const apply=async url=>{
  const sql=await readFile(url,'utf8');
  for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await db.prepare(part).run();
 };
 await apply(new URL('./schema.sql',import.meta.url));
 const folder=new URL('./migrations/',import.meta.url);for(const f of (await readdir(folder)).filter(f=>/^0(?:0[2-9]|1[0-9])-.*\.sql$/.test(f)).sort())await apply(new URL(f,folder));
 const run=(q,...p)=>p.length?db.prepare(q).bind(...p).run():db.prepare(q).run();
 const season='2027-spring',date='2026-12-01T00:00:00.000Z',checked=new Date().toISOString();
 const a={id:'chair',role:'chair',team_id:null,enabled:1,version:1,epoch:1,session_hash:'1'.repeat(64)};
 await run("INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES('chair','Chair','chair',NULL,1,1,1,?,?,?)",'a'.repeat(64),date,date);
 await run("INSERT INTO sessions VALUES(?,?,?,?,?)",a.session_hash,a.id,1,'2100-01-01T00:00:00.000Z',date);
 await run("INSERT INTO oa_card_scope VALUES(1,?,?,?,?)",season,date,'pics','card');
 await run("INSERT INTO oa_card_operations_health VALUES(1,0,NULL,?,?,0,NULL,'not_needed')",checked,checked);
 await run("INSERT INTO oa_accepted_roster_snapshots VALUES(?,?,2,?,0,0,?)",season,date,'a'.repeat(64),date);
 await run("UPDATE oa_schedule_policy SET start_day='2026-12-01' WHERE season=?",season);
 // If adjacent integrated migrations already present, keep their actual D1 definitions.
 for(const q of [
 "CREATE TABLE IF NOT EXISTS oa_official_results(season,match_id,match_version,release_revision,revision,outcome,score_a,score_b)",
 "CREATE TABLE IF NOT EXISTS oa_official_stage_revisions(season,stage_id,revision,config_json)",
 "CREATE TABLE IF NOT EXISTS oa_official_advancements(stage_id,revision,stage_revision,evidence_hash)",
 "CREATE TABLE IF NOT EXISTS oa_formal_rulings(id,source_kind,source_id,source_version)",
 "CREATE TABLE IF NOT EXISTS oa_formal_ruling_events(ruling_id,action)"])await run(q);
 const env={DB:db,OA_SEASON_LIFECYCLE_ENABLED:'1'};
 const deps={authority:async()=>({season,revision:2,archived:false,registration_closed:true,team_ids:[],wallet_ready:true,wallet_holds:0,wallet_releases:[],shop_state:'not_installed',pending_orders:0}),officialArchiveSnapshot:async()=>({season,results:[],stages:[]})};
 const preview=await lifecycleRead(env,a,deps);assert.equal(preview.ready,true,JSON.stringify(preview.blockers));
 const p={action:'archive',confirmed:true,revision:0,fingerprint:preview.fingerprint};
 // Simulate a competing authority-relevant update after the read but before
 // the D1 transaction. The guard check and archive insert must roll back.
 const original=db.batch.bind(db);
 let raced=false;const wrapped={prepare:db.prepare.bind(db),batch:async s=>{
  if(!raced){raced=true;await run("UPDATE oa_card_operations_health SET pending=1");}return original(s);
 }};
 await assert.rejects(lifecycleWrite({...env,DB:wrapped},a,p,deps),e=>e.status===409);
 assert.equal((await db.prepare('SELECT count(*) n FROM oa_season_archives').first()).n,0);
 await run("UPDATE oa_card_operations_health SET pending=0");
 const refreshed=await lifecycleRead(env,a,deps);
 const saved=await lifecycleWrite(env,a,{...p,fingerprint:refreshed.fingerprint},deps);assert.equal(saved.revision,1);
 assert.equal((await db.prepare('SELECT count(*) n FROM oa_season_archives').first()).n,1);
 assert.equal((await db.prepare('SELECT count(*) n FROM audit').first()).n,1);
 assert.equal((await db.prepare('SELECT count(*) n FROM matches').first()).n,0);
 console.log('Real Workerd/Miniflare D1: full readiness SQL, concurrent guard rollback, immutable archive and audit pass.');
}finally{await mf.dispose();}
