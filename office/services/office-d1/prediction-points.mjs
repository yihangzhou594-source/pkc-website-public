import {all,batch,err,guard,one,stmt} from './common.mjs';
const dbClock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const SUPABASE='https://example-project.supabase.invalid';
export const pointsAwardsEnabled=env=>env.OA_POINTS_AWARDS_ENABLED==='1';
function isLegacyAnonKey(key){
 if(typeof key!=='string'||key.split('.').length!==3)return false;
 try{return JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon';}catch{return false;}
}
const validPublicKey=key=>typeof key==='string'&&(key.startsWith('sb_publishable_')||isLegacyAnonKey(key));

// Included in the SAME authenticated Live result transaction. Replays and exact
// result duplicates leave the original release and outbox unchanged.
export function awardStatements(db,keys,season,final){
 return [
  stmt(db,`INSERT OR IGNORE INTO oa_prediction_point_releases
   SELECT ?,r.match_id,r.match_version,r.release_revision,1,r.score_a,r.score_b,s.exact_points,s.winner_points,'live',${dbClock}
   FROM oa_prediction_results r JOIN oa_prediction_scoring s USING(match_id,match_version,release_revision)
   WHERE r.match_id=? AND r.match_version=? AND r.release_revision=? AND r.score_a=? AND r.score_b=?`,season,...keys,final.left,final.right),
  stmt(db,`INSERT OR IGNORE INTO oa_prediction_point_outbox(match_id,subject,points,created_at)
   SELECT match_id,subject,points,${dbClock} FROM(
    SELECT a.match_id,v.subject,CASE
     WHEN v.score_a=a.score_a AND v.score_b=a.score_b THEN a.exact_points
     WHEN v.winner=CASE WHEN a.score_a>a.score_b THEN 'a' ELSE 'b' END THEN a.winner_points ELSE 0 END points
    FROM oa_prediction_point_releases a JOIN oa_prediction_votes v
     ON v.match_id=a.match_id AND v.match_version=a.match_version AND v.release_revision=a.release_revision
    WHERE a.match_id=? AND a.match_version=? AND a.release_revision=? AND a.score_a=? AND a.score_b=?
   ) WHERE points>0`,...keys,final.left,final.right)
 ];
}

async function rpc(env,name,payload){
 const key=env.OA_MAIN_PUBLIC_KEY,secret=env.PKC_POINTS_AWARD_SECRET;
 if(!validPublicKey(key)||typeof secret!=='string'||! /^[a-f0-9]{64}$/.test(secret))return null;
 try{
  const response=await fetch(SUPABASE+'/rest/v1/rpc/'+name,{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
   headers:{apikey:key,...(isLegacyAnonKey(key)?{Authorization:'Bearer '+key}:{}),'x-pkc-points-award':secret,'Content-Type':'application/json'},
   body:JSON.stringify(payload)
  });
  if(!response.redirected&&response.status>=200&&response.status<300&&response.ok)return await response.json();
 }catch{}
 return null;
}
export async function deliverPredictionPoints(env,matchId){
 if(!pointsAwardsEnabled(env))return {delivered:0,pending:0};
 const db=env.DB,release=await one(db,'SELECT * FROM oa_prediction_point_releases WHERE match_id=?',matchId);
 if(!release)return {delivered:0,pending:0};
 const rows=await all(db,`SELECT subject,points FROM oa_prediction_point_outbox
  WHERE match_id=? AND delivered_at IS NULL ORDER BY subject LIMIT 100`,matchId);
 if(!rows.length)return {delivered:0,pending:0};
 const ack=await rpc(env,'pkc_points_award_bridge_v1',{p_season:release.season,p_match_id:matchId,
  p_match_version:release.match_version,p_release_revision:release.release_revision,
  p_result_revision:release.result_revision,p_awards:rows});
 if(ack?.ok===true&&ack.count===rows.length){
  await batch(db,rows.map(row=>stmt(db,`UPDATE oa_prediction_point_outbox SET delivered_at=${dbClock}
    WHERE match_id=? AND subject=? AND points=? AND delivered_at IS NULL`,matchId,row.subject,row.points)));
 }
 const count=await one(db,'SELECT count(*) pending FROM oa_prediction_point_outbox WHERE match_id=? AND delivered_at IS NULL',matchId);
 return {delivered:ack?.ok===true&&ack.count===rows.length?rows.length:0,pending:count.pending};
}

export async function retryPredictionPoints(env,actor,p,keys){
 if(!pointsAwardsEnabled(env))throw err('竞猜积分入账尚未启用。',404);
 const db=env.DB,[matchId]=keys,resultRevision=p.result_revision;
 if(!Number.isSafeInteger(resultRevision)||resultRevision<1)throw err('赛果版本无效。');
 await batch(db,[guard(db,actor,'prediction_points_retry',matchId,
   'EXISTS(SELECT 1 FROM oa_prediction_point_releases WHERE match_id=? AND match_version=? AND release_revision=? AND result_revision=?)',
   [...keys,resultRevision])]);
 return {saved:true,points_released:true,...await deliverPredictionPoints(env,matchId)};
}

// Hold must exist in the authoritative wallet DB before accepting a conflicting
// Live correction. If it cannot be established, Live must retry the report.
export async function holdPredictionCorrection(env,season,matchId,correctionId){
 const ack=await rpc(env,'pkc_points_hold_bridge_v1',{p_season:season,p_match_id:matchId,p_correction_id:correctionId,p_action:'hold'});
 if(ack?.ok!==true||ack.active!==true)throw err('无法暂停兑换，请稍后重试赛果更正。',503);
}

// Only a previously audited rejection of THIS immutable correction can clear
// its hold. Any other hold (including a newer report) remains active.
export async function releaseRejectedHold(env,correctionId){
 if(!pointsAwardsEnabled(env))return false;
 const db=env.DB,row=await one(db,`SELECT h.*,p.season FROM oa_prediction_reconciliation h
  JOIN oa_prediction_corrections c USING(correction_id)
  JOIN oa_prediction_point_releases p ON p.match_id=h.match_id
  WHERE h.correction_id=? AND c.status='rejected'`,correctionId);
 if(!row||row.hold_released_at)return true;
 const ack=await rpc(env,'pkc_points_hold_bridge_v1',{p_season:row.season,p_match_id:row.match_id,
  p_correction_id:correctionId,p_action:'release'});
 if(ack?.ok!==true||ack.active!==false)return false;
 await batch(db,[stmt(db,`UPDATE oa_prediction_reconciliation SET hold_released_at=${dbClock}
  WHERE correction_id=? AND hold_released_at IS NULL`,correctionId)]);
 return true;
}
export async function retryReconciliation(env,actor,p,keys){
 if(!pointsAwardsEnabled(env))throw err('竞猜积分入账尚未启用。',404);
 const db=env.DB,correctionId=p.correction_id;
 if(!/^[a-f0-9]{64}$/.test(correctionId||''))throw err('更正编号无效。');
 await batch(db,[guard(db,actor,'prediction_reconciliation_retry',correctionId,
  `EXISTS(SELECT 1 FROM oa_prediction_reconciliation h JOIN oa_prediction_corrections c USING(correction_id)
    WHERE c.match_id=? AND c.match_version=? AND c.release_revision=? AND c.correction_id=? AND c.status='rejected')`,[...keys,correctionId])]);
 return {saved:true,hold_pending:!await releaseRejectedHold(env,correctionId)};
}
// Dedicated schedule-only worker repeats the durable outbox after restart even
// if there is no new Live report or administrator visit.
export async function drainPointsAwards(env){
 if(!pointsAwardsEnabled(env))return;
 if(!env.DB||!validPublicKey(env.OA_MAIN_PUBLIC_KEY)||typeof env.PKC_POINTS_AWARD_SECRET!=='string'||! /^[a-f0-9]{64}$/.test(env.PKC_POINTS_AWARD_SECRET))throw Error('Points operations configuration is incomplete');
 let failures=0;
 const pending=await all(env.DB,`SELECT match_id FROM oa_prediction_point_outbox WHERE delivered_at IS NULL
  GROUP BY match_id ORDER BY min(created_at) LIMIT 8`);
 for(const row of pending){
  try{const result=await deliverPredictionPoints(env,row.match_id);if(result.pending>0&&result.delivered===0)failures++;}catch{failures++;}
 }
 const rejected=await all(env.DB,`SELECT h.correction_id FROM oa_prediction_reconciliation h JOIN oa_prediction_corrections c USING(correction_id)
  WHERE c.status='rejected' AND h.hold_released_at IS NULL ORDER BY h.created_at LIMIT 8`);
 for(const row of rejected){try{if(!await releaseRejectedHold(env,row.correction_id))failures++;}catch{failures++;}}
 // Surface failed retry runs in Workers observability without user IDs, keys,
 // report contents, or upstream exception details. The outbox stays durable.
 if(failures>0)throw Error('Points operations retry pending');
}
