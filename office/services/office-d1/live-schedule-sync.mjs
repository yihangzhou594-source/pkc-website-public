import {matchOpenSql} from './participation-match.mjs';
import {participationEnabled} from './common.mjs';
// Private sender, driven by the existing authoritative roster cron. No user data or control credentials forwarded.
import {all,batch,stmt,err,digest,seasonMatchSql} from './common.mjs';
import {eventMatchesJoin,validRelease} from './event-matches.mjs';
import {readLocalRoster,rosterAutoEnabled} from './accepted-roster.mjs';
const endpoint='https://live.pkc.example.invalid/api/internal/oa-live-sync',season='2027-spring';
const failure=()=>err('Live schedule release sync unavailable.',503);
export function buildLiveEnvelope({state,teams,participation_checked_at},rows){
 if(!state||!Array.isArray(teams)||teams.length!==state.team_count||Date.now()-Date.parse(state.as_of)>10*60000)throw failure();
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const stableId=value=>typeof value==='string'&&value.startsWith('spring27:')&&uuid.test(value.slice(9))?value.slice(9):null;
 const identityConflict=()=>err('Published fixture identity requires explicit review before Live sync.',409);
 const byId=new Map(),seenNames=new Set();
 for(const t of teams){
  if(!t||typeof t.id!=='string'||!uuid.test(t.id)||typeof t.name!=='string'||!t.name||byId.has(t.id)||seenNames.has(t.name.toLowerCase()))throw identityConflict();
  byId.set(t.id,t.name);seenNames.add(t.name.toLowerCase());
 }
 const fixtures=rows.map(r=>{
  if(r.action==='publish'&&!r.valid)throw err('A release requires explicit review before Live sync.',409);
  const p=JSON.parse(r.snapshot),left_id=stableId(r.team_a),right_id=stableId(r.team_b);
  if(!left_id||!right_id||left_id===right_id||!byId.has(left_id)||!byId.has(right_id)||byId.get(left_id)!==p.team_a_name||byId.get(right_id)!==p.team_b_name)throw identityConflict();
  return {match_id:r.match_id,match_version:r.match_version,release_revision:r.release_revision,action:r.action,code:p.code,round:p.round,best_of:p.best_of,scheduled_at:p.scheduled_at,left_id,right_id,...(participation_checked_at?{frozen:r.action==='publish'&&!!r.frozen}:{})};
 });
 return {schema:'pkc-oa-live-sync-v1',roster:{schema:'pkc-accepted-roster-v1',season,as_of:state.as_of,team_count:state.team_count,member_count:state.member_count,teams},fixtures,...(participation_checked_at?{participation_checked_at}:{})};
}
function releaseProjectionSql(env){
 // Only releases of current accepted teams, including explicit withdraw tombstones.
 return `SELECT m.id AS match_id,x.match_version,x.release_revision,x.action,m.team_a,m.team_b,(${validRelease}) AS valid,${participationEnabled(env)?`NOT (${matchOpenSql(env)}) AS frozen,`:''}
 COALESCE(x.snapshot,(SELECT old.snapshot FROM oa_event_releases old WHERE old.match_id=m.id AND old.action='publish' AND old.release_revision<x.release_revision ORDER BY old.release_revision DESC LIMIT 1)) AS snapshot
 ${eventMatchesJoin} WHERE x.action IS NOT NULL AND (${seasonMatchSql(env)}) ORDER BY m.id`;
}
export async function readReleasedFixtures(env){return all(env.DB,releaseProjectionSql(env));}
export async function bindConfirmedFixtures(env,fixtures){
 if(env.OA_LIVE_AUTO_BIND_ENABLED!=='1'||env.OA_PREDICTIONS_ENABLED!=='1')return {bound:0,unmapped:fixtures.filter(f=>f.action==='publish'&&!f.frozen).length};
 const db=env.DB,published=fixtures.filter(f=>f.action==='publish'&&!f.frozen),clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
 if(!published.length)return {bound:0,unmapped:0};
 // Only a fresh successfully acknowledged service projection can reach this function.
 // Recheck every official release and team in the D1 transaction; old/manual bindings are left intact.
 const select=`SELECT m.id,m.version,x.release_revision,'2027-spring',?,substr(m.team_a,10),substr(m.team_b,10) ${eventMatchesJoin} WHERE ${validRelease} AND (${seasonMatchSql(env)}) AND ${matchOpenSql(env)} AND m.id=? AND m.version=? AND x.release_revision=? AND m.team_a=? AND m.team_b=? AND m.scheduled_at>${clock} AND NOT EXISTS(SELECT 1 FROM oa_prediction_bindings b WHERE b.series_id='2027-spring' AND b.match_key=? AND b.match_id<>m.id) AND NOT EXISTS(SELECT 1 FROM oa_prediction_cancellations c WHERE c.match_id=m.id AND c.match_version=m.version AND c.release_revision=x.release_revision)`;
 const statements=published.map(f=>stmt(db,`INSERT OR IGNORE INTO oa_prediction_bindings(match_id,match_version,release_revision,series_id,match_key,left_id,right_id) ${select}`,'oa:'+f.match_id,f.match_id,f.match_version,f.release_revision,'spring27:'+f.left_id,'spring27:'+f.right_id,'oa:'+f.match_id));
 await batch(db,statements);
 const records=await all(db,`SELECT b.match_id,b.match_version,b.release_revision,b.match_key,b.left_id,b.right_id ${eventMatchesJoin} JOIN oa_prediction_bindings b ON b.match_id=m.id AND b.match_version=m.version AND b.release_revision=x.release_revision WHERE ${validRelease} AND ${matchOpenSql(env)} AND b.series_id='2027-spring' AND b.match_key LIKE 'oa:%' AND NOT EXISTS(SELECT 1 FROM oa_prediction_cancellations c WHERE c.match_id=m.id AND c.match_version=m.version AND c.release_revision=x.release_revision)`);
 const bound=published.filter(f=>records.some(b=>b.match_id===f.match_id&&b.match_version===f.match_version&&b.release_revision===f.release_revision&&b.match_key==='oa:'+f.match_id&&b.left_id===f.left_id&&b.right_id===f.right_id)).length;
 return {bound,unmapped:published.length-bound};
}
export async function pushLiveSchedule(env,{snapshot,rows,post=fetch,bind=fixtures=>bindConfirmedFixtures(env,fixtures)}={}){
 if(env.OA_LIVE_SYNC_ENABLED!=='1'||!rosterAutoEnabled(env))return {state:'disabled'};
 const key=env.OA_LIVE_SYNC_SECRET;if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw failure();
 const local=snapshot?await snapshot():await readLocalRoster(env,[stmt(env.DB,releaseProjectionSql(env)),...(participationEnabled(env)?[stmt(env.DB,'SELECT healthy,as_of FROM oa_team_participation_sync_state WHERE season=?',season)]:[])]);if(!local.state)throw failure();if(local.teams.length===0)return {state:'empty'};
 if(participationEnabled(env)){const status=local.extraResults?.[1]?.results?.[0];const checked=local.participation_checked_at??(status&&[0,1].includes(status.healthy)?status.as_of:null);if(typeof checked!=='string'||!Number.isFinite(Date.parse(checked))||Date.parse(checked)<Date.now()-10*60000||Date.parse(checked)>Date.now()+60000)throw failure();local.participation_checked_at=checked;}
 const body=buildLiveEnvelope(local,rows?await rows():local.extraResults[0].results);
 const response=await post(endpoint,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000)});
 if(!response.ok||response.redirected)throw failure();
 const result=await response.json();
 if(result?.ok!==true||result.projection_hash!==await digest(JSON.stringify(body))||result.season!==season||![result.added,result.published,result.withdrawn,result.revision].every(n=>Number.isSafeInteger(n)&&n>=0)||result.published!==body.fixtures.filter(f=>f.action==='publish').length||result.withdrawn!==body.fixtures.filter(f=>f.action==='withdraw').length)throw failure();
 const binding=await bind(body.fixtures);
 return {state:'synced',published:result.published,withdrawn:result.withdrawn,added:result.added,...binding};
}
