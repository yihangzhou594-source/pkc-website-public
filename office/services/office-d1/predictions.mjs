import {matchOpenSql,startedSql} from './participation-match.mjs';
import {all,anonymousGuard,assertRole,batch,digest,err,guard,one,stmt,validUuid,uuidSql} from './common.mjs';
import {admitted,eventAuthority} from './event.mjs';
import {enrolled,eventMatchesJoin,validRelease} from './event-matches.mjs';
import {verifiedIdentity} from './main-auth.mjs';
import {pointsAwardsEnabled,awardStatements,deliverPredictionPoints,retryPredictionPoints,holdPredictionCorrection,releaseRejectedHold,retryReconciliation} from './prediction-points.mjs';

const season='2027-spring';
// Same approved current-season namespace as the event authority. Prior release
// versions remain privately visible even after withdrawal; other-season match
// UUIDs cannot enter this route until the full authority adapter is enabled.
const predictionMatchScope=m=>['a','b'].map(side=>`(substr(${m}.team_${side},1,9)='spring27:' AND ${uuidSql(`substr(${m}.team_${side},10)`)})`).join(' AND ');
const dbClock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const identity='m.id=? AND m.version=? AND x.release_revision=?';
const eligible=`${enrolled} AND ${validRelease}`;
const sameVersion=(alias)=>`${alias}.match_id=m.id AND ${alias}.match_version=m.version AND ${alias}.release_revision=x.release_revision`;
const liveShape='b.series_id,b.match_key,b.left_id,b.right_id,k.cancelled_at';
const bindings=`LEFT JOIN oa_prediction_bindings b ON ${sameVersion('b')}`;
const results=`LEFT JOIN oa_prediction_effective_results r ON ${sameVersion('r')}`;
const cancellations=`LEFT JOIN oa_prediction_cancellations k ON ${sameVersion('k')}`;
const withBinding=`${eventMatchesJoin} ${bindings} ${cancellations}`;
// Never leave voting open after real on-site kickoff, even if the scheduled
// time is later. Actual kickoff is durable and belongs to the exact fixture.
const actualStart=`(SELECT o.started_at FROM oa_match_operations o WHERE o.match_id=m.id AND o.match_version=m.version AND o.retired_at IS NULL AND o.started_at IS NOT NULL)`;
const kickoff=`min(m.scheduled_at,COALESCE(${actualStart},m.scheduled_at))`;
const versionFields=['match_id','match_version','release_revision'];
const liveFields=['series_id','match_key','left_id','right_id'];
const resultScope='match_id=? AND match_version=? AND release_revision=?';
const segment=(v)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);
const matchKey=(v)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(v);
// Imported current-season team IDs are the original UUIDs, not guessed names.
const sameTeams="b.series_id='2027-spring' AND m.team_a=('spring27:'||b.left_id) AND m.team_b=('spring27:'||b.right_id)";
const positive=v=>Number.isSafeInteger(v)&&v>0;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

function payloadOnly(payload,allowed){
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!allowed.includes(key)))throw err('请求字段无效。');
}
function version(payload){
 const {match_id,match_version,release_revision}=payload;
 if(!validUuid(match_id)||!positive(match_version)||!positive(release_revision))throw err('场次版本无效。');
 return [match_id,match_version,release_revision];
}
function pair(payload){
 const values=liveFields.map(key=>payload[key]);
 if(!segment(values[0])||!matchKey(values[1])||!validUuid(values[2])||!validUuid(values[3])||values[2]===values[3])throw err('直播场次或双方标识无效。');
 return values;
}
function scoreOkay(a,b,bo){
 if(![3,5,7].includes(bo))return false;
 const need=(bo+1)/2;
 return Number.isInteger(a)&&Number.isInteger(b)&&Math.min(a,b)>=0&&Math.min(a,b)<need&&Math.max(a,b)===need;
}
function authToken(request){
 const value=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.get('Authorization')||'')?.[1];
 if(!value||value.length>12000)throw err('请先登录主站。',401);
 return value;
}
async function viewer(request,env){
 return verifiedIdentity({accessToken:authToken(request)},env,{requireSiteAccount:false});
}
function liveAuth(request,env){
 const expected=env.PKC_PREDICTIONS_LIVE_KEY;
 const actual=authToken(request);
 if(!hex(expected)||!hex(actual))throw err('缺少直播推送授权。',403);
 let mismatch=0;
 for(let i=0;i<actual.length;i++)mismatch|=actual.charCodeAt(i)^expected.charCodeAt(i);
 if(mismatch)throw err('缺少直播推送授权。',403);
}
async function authority(env){
 const state=await eventAuthority(env,'read');
 const ids=state.schedule_public&&!state.archived?JSON.stringify([...admitted(state)]):'[]';
 return {id:season,schedule_public:state.schedule_public===true,archived:state.archived===true,ids};
}
async function rows(env,ids,admin=false){
 const awardEnabled=pointsAwardsEnabled(env);
 const awardColumns=awardEnabled?`s.exact_points,s.winner_points,1 AS award_enabled,w.result_revision AS award_revision,
   (SELECT count(*) FROM oa_prediction_point_outbox o WHERE o.match_id=m.id AND o.delivered_at IS NULL) AS award_pending`:'3 AS exact_points,1 AS winner_points,0 AS award_enabled,NULL AS award_revision,0 AS award_pending';
 const awardJoin=awardEnabled?`JOIN oa_prediction_scoring s ON ${sameVersion('s')} LEFT JOIN oa_prediction_point_releases w ON w.match_id=m.id`:'';
 return all(env.DB,`SELECT m.id match_id,m.version match_version,x.release_revision,x.snapshot,${liveShape},${kickoff} AS kickoff,${actualStart} IS NOT NULL AS actual_started,NOT (${matchOpenSql(env)}) AS participation_frozen,
  r.score_a,r.score_b,r.result_revision,${awardColumns},${dbClock} server_time,
  EXISTS(SELECT 1 FROM oa_prediction_corrections c WHERE ${sameVersion('c')}
   AND c.status='pending' AND c.base_revision=r.result_revision) correction_pending,
  ${admin?`(SELECT json_group_array(json_object('correction_id',q.correction_id,
   'a',q.score_a,'b',q.score_b,'base_revision',q.base_revision,'status',q.status,'reported_at',q.reported_at,
   'game_id',q.game_id,'chart_revision',q.chart_revision,'hold_pending',${awardEnabled?"EXISTS(SELECT 1 FROM oa_prediction_reconciliation h WHERE h.correction_id=q.correction_id AND h.hold_released_at IS NULL)":'0'}))
   FROM (SELECT c.* FROM oa_prediction_corrections c WHERE ${sameVersion('c')} AND c.status<>'unchanged'
    ORDER BY c.status='pending' DESC,c.reported_at DESC,c.correction_id LIMIT 20) q)`:'NULL'} corrections,
  (SELECT json_object('game_id',c.game_id,'revision',c.revision,'sha',c.sha) FROM oa_prediction_charts c
   WHERE ${sameVersion('c')} AND NOT EXISTS(
    SELECT 1 FROM oa_prediction_charts newer WHERE ${sameVersion('newer')}
    AND newer.game_id=c.game_id AND newer.revision>c.revision)
   ORDER BY c.published_at DESC,c.received_at DESC,c.revision DESC,c.game_id LIMIT 1) chart,
  (SELECT json_group_array(json_object('game_id',q.game_id,'revision',q.revision,'sha',q.sha)) FROM (
    SELECT c.game_id,c.revision,c.sha FROM oa_prediction_charts c WHERE ${sameVersion('c')}
    AND NOT EXISTS(SELECT 1 FROM oa_prediction_charts newer WHERE ${sameVersion('newer')} AND newer.game_id=c.game_id AND newer.revision>c.revision)
    ORDER BY (SELECT min(f.published_at) FROM oa_prediction_charts f WHERE f.match_id=c.match_id AND f.match_version=c.match_version AND f.release_revision=c.release_revision AND f.game_id=c.game_id),c.game_id LIMIT 7
  ) q) charts
  ${withBinding} ${results} ${awardJoin} WHERE ${eligible} ORDER BY m.scheduled_at,m.code`,ids);
}
function project(row,admin=false){
 const {code,round,best_of,scheduled_at,team_a_name,team_b_name}=JSON.parse(row.snapshot);
 const {match_id,match_version,release_revision,series_id,match_key,left_id,right_id,cancelled_at,score_a,score_b}=row;
 const result=score_a===null?null:{a:score_a,b:score_b};
 const chart=row.chart?JSON.parse(row.chart):null;
 const status=cancelled_at?'cancelled':result?'settled':row.participation_frozen?'closed':!row.actual_started&&row.server_time<row.kickoff?'open':chart?'waiting':'closed';
 return {match_id,match_version,release_revision,code,round,best_of,scheduled_at,team_a_name,team_b_name,status,result,
  ...(row.participation_frozen&&!result?{participation_frozen:true}:{}),result_revision:row.result_revision,correction_pending:row.correction_pending===1,
  scoring:{exact:row.exact_points,winner:row.winner_points},
  ...(admin&&row.award_enabled===1&&{points_release:{released:row.award_revision!==null,pending:row.award_pending}}),
  chart:chart&&!cancelled_at?{game_id:chart.game_id,revision:chart.revision,url:'https://oa.pkc.example.invalid/api/predictions/chart?match_id='+match_id}:null,
  charts:cancelled_at?[]:JSON.parse(row.charts||'[]').map(c=>({game_id:c.game_id,revision:c.revision,url:'https://oa.pkc.example.invalid/api/predictions/chart?'+new URLSearchParams({match_id,game_id:c.game_id,revision:String(c.revision)})})),
  ...(admin&&{corrections:JSON.parse(row.corrections||'[]'),binding:series_id?{series_id,match_key,left_id,right_id}:null,can_bind:!series_id&&status==='open',can_cancel:!cancelled_at&&!result})};
}

function voteScore(vote,result){
 const exact=Number.isInteger(vote.score_a)&&Number.isInteger(vote.score_b)&&vote.score_a===result.a&&vote.score_b===result.b;
 const correct=vote.winner===(result.a>result.b?'a':'b');
 return {exact,correct,points:exact?result.exact_points:correct?result.winner_points:0};
}
// Season-local ranking is automatic; the independent permanent wallet is credited only by a final release.
async function standings(env,ids){
 const current=await rows(env,ids);
 const settled=new Map();
 for(const row of current){
  if(!row.cancelled_at&&Number.isInteger(row.score_a)&&Number.isInteger(row.score_b))
   settled.set(row.match_id+'|'+row.match_version+'|'+row.release_revision,{a:row.score_a,b:row.score_b,exact_points:row.exact_points,winner_points:row.winner_points});
 }
 if(!settled.size)return [];
 const votes=await all(env.DB,'SELECT match_id,match_version,release_revision,subject,winner,score_a,score_b,saved_at FROM oa_prediction_votes');
 const people=new Map();
 for(const vote of votes){
  const result=settled.get(vote.match_id+'|'+vote.match_version+'|'+vote.release_revision);
  if(!result)continue;
  const score=voteScore(vote,result);
  let row=people.get(vote.subject);
  if(!row){row={subject:vote.subject,points:0,exact:0,correct:0,missed:0,settled:0,first:vote.saved_at};people.set(vote.subject,row);}
  row.points+=score.points;row.settled+=1;
  if(score.exact)row.exact+=1;else if(score.correct)row.correct+=1;else row.missed+=1;
  if(vote.saved_at<row.first)row.first=vote.saved_at;
 }
 // Derive opaque codes from an existing server-only credential; public account
 // UUIDs alone cannot reproduce the code. Key rotation also rotates these codes.
 const secret=env.PKC_PREDICTIONS_LIVE_KEY;
 if(!hex(secret))throw err('竞猜榜单暂不可用。',503);
 const encoder=new TextEncoder();
 const rankingKey=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const coded=await Promise.all([...people.values()].map(async row=>{
  const signature=new Uint8Array(await crypto.subtle.sign('HMAC',rankingKey,encoder.encode('pkc-predictions-rank|'+season+'|'+row.subject)));
  return {...row,code:Array.from(signature.slice(0,5),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()};
 }));
 coded.sort((a,b)=>b.points-a.points||b.exact-a.exact||b.correct-a.correct||(a.first<b.first?-1:a.first>b.first?1:0)||a.code.localeCompare(b.code));
 return coded.map(({subject,first,...rest},index)=>({subject,entry:{rank:index+1,...rest}}));
}

async function submit(actor,env,p,ids){
 payloadOnly(p,[...versionFields,'request_id','winner','score_a','score_b']);
 const keys=version(p);
 const {request_id,winner,score_a,score_b}=p;
 if(!validUuid(request_id)||!['a','b'].includes(winner)||!(score_a===null&&score_b===null||Number.isInteger(score_a)&&Number.isInteger(score_b)&&
  (winner==='a'?score_a>score_b:score_b>score_a)))throw err('请选择有效的胜负或比分。');
 const db=env.DB,hash=await digest(JSON.stringify([...keys,winner,score_a,score_b]));
 if(!await one(db,`SELECT 1 FROM matches m WHERE m.id=? AND ${predictionMatchScope('m')}`,keys[0]))throw err('场次已更新或撤回，请刷新。',409);
 async function prior(){
  const saved=await one(db,'SELECT payload_hash,receipt FROM oa_prediction_requests WHERE subject=? AND request_id=?',actor.subject,request_id);
  if(!saved)return null;
  if(saved.payload_hash!==hash)throw err('请求编号已用于其他选择。',409);
  return JSON.parse(saved.receipt);
 }
 const repeated=await prior();
 if(repeated)return repeated;
 const row=await one(db,`SELECT m.best_of ${withBinding} WHERE ${eligible} AND ${identity}`,ids,...keys);
 if(!row)throw err('场次已更新或撤回，请刷新。',409);
 if(score_a!==null&&!scoreOkay(score_a,score_b,row.best_of))throw err('比分不符合本场赛制。');
 const check=`EXISTS(SELECT 1 ${withBinding} WHERE ${eligible} AND ${identity} AND k.cancelled_at IS NULL AND ${matchOpenSql(env)} AND ${actualStart} IS NULL AND ${kickoff}>${dbClock}
  AND NOT EXISTS(SELECT 1 FROM oa_prediction_effective_results r WHERE ${sameVersion('r')})
  AND unixepoch('now')<?)`;
 const receipt={prediction:{match_id:keys[0],match_version:keys[1],release_revision:keys[2],winner,score_a,score_b}};
 try{
  await batch(db,[
   anonymousGuard(db,'prediction_vote',keys[0],check,[ids,...keys,actor.expiry]),
   stmt(db,'INSERT INTO oa_prediction_requests VALUES(?,?,?,?)',actor.subject,request_id,hash,JSON.stringify(receipt)),
   stmt(db,`INSERT INTO oa_prediction_votes VALUES(?,?,?,?,?,?,?,${dbClock})
    ON CONFLICT(match_id,match_version,release_revision,subject) DO UPDATE SET winner=excluded.winner,score_a=excluded.score_a,score_b=excluded.score_b,saved_at=excluded.saved_at`,
    ...keys,actor.subject,winner,score_a,score_b)
  ]);
 }catch(error){const duplicate=await prior();if(duplicate)return duplicate;throw error;}
 return receipt;
}

async function manage(env,actor,p,ids){
 assertRole(actor,'chair');
 if(!p)return {matches:(await rows(env,ids,true)).map(row=>project(row,true))};
 payloadOnly(p,[...versionFields,'action','confirmed',
  ...(p.action==='bind'?liveFields:p.action==='correction'?['correction_id','result_revision','decision']:p.action==='retry_points'?['result_revision']:p.action==='retry_reconciliation'?['correction_id']:['reason'])]);
 const keys=version(p),db=env.DB;
 if(p.confirmed!==true||!['bind','cancel','correction','retry_points','retry_reconciliation'].includes(p.action))throw err('请确认本次管理操作。');
 if(p.action==='retry_points')return retryPredictionPoints(env,actor,p,keys);
 if(p.action==='retry_reconciliation')return retryReconciliation(env,actor,p,keys);
 if(p.action==='bind'){
  const source=pair(p);
  if(source[0]!==season)throw err('只能绑定本届春季赛直播系列。',409);
  const available=`EXISTS(SELECT 1 ${withBinding} WHERE ${eligible} AND ${identity} AND b.match_id IS NULL AND k.cancelled_at IS NULL AND ${matchOpenSql(env)} AND ${actualStart} IS NULL AND ${kickoff}>${dbClock} AND m.team_a=('spring27:'||?) AND m.team_b=('spring27:'||?))
   AND NOT EXISTS(SELECT 1 FROM oa_prediction_bindings WHERE series_id=? AND match_key=? AND match_id<>?)`;
  await batch(db,[guard(db,actor,'prediction_bind',keys[0],available,[ids,...keys,...source.slice(2),...source.slice(0,2),keys[0]]),
   stmt(db,`INSERT INTO oa_prediction_bindings(match_id,match_version,release_revision,series_id,match_key,left_id,right_id) VALUES(?,?,?,?,?,?,?)`,...keys,...source)]);
 }else if(p.action==='correction'){
  const {correction_id,result_revision,decision}=p;
  if(decision==='accepted'&&pointsAwardsEnabled(env)&&await one(db,'SELECT 1 FROM oa_prediction_point_releases WHERE match_id=?',keys[0]))throw err('本场积分已发布，更正需人工对账。',409);
  if(!hex(correction_id)||!positive(result_revision)||!['accepted','rejected'].includes(decision))
   throw err('更正决定或赛果版本无效。');
  const check=`EXISTS(SELECT 1 ${withBinding} ${results}
   JOIN oa_prediction_corrections c ON ${sameVersion('c')}
   WHERE ${eligible} AND ${identity} AND k.cancelled_at IS NULL AND r.result_revision=?
   AND c.correction_id=? AND c.status='pending' AND c.base_revision=r.result_revision)`;
  const operations=[
   guard(db,actor,'prediction_correction_'+decision,correction_id,check,[ids,...keys,result_revision,correction_id]),
   stmt(db,`UPDATE oa_prediction_corrections SET status=?,decided_by=?,decided_at=${dbClock} WHERE correction_id=?`,
    decision,actor.id,correction_id)
  ];
  if(decision==='accepted')operations.push(stmt(db,`UPDATE oa_prediction_corrections
   SET status='superseded',decided_by=?,decided_at=${dbClock}
   WHERE ${resultScope} AND base_revision=? AND status='pending'`,actor.id,...keys,result_revision));
  await batch(db,operations);
  const hold_pending=decision==='rejected'&&pointsAwardsEnabled(env)?!await releaseRejectedHold(env,correction_id):false;
  return {saved:true,correction:decision,correction_id,result_revision:result_revision+(decision==='accepted'?1:0),hold_pending};
 }else{
  if(typeof p.reason!=='string'||!['双弃权','场次取消','赛果需复核'].includes(p.reason))throw err('请选择取消原因。');
  const check=`EXISTS(SELECT 1 ${withBinding} ${results} WHERE ${eligible} AND ${identity}
   AND k.cancelled_at IS NULL AND r.match_id IS NULL)`;
  await batch(db,[guard(db,actor,'prediction_cancel:'+p.reason,keys[0],check,[ids,...keys]),
   stmt(db,`INSERT INTO oa_prediction_cancellations VALUES(?,?,?,${dbClock},?)`,...keys,p.reason)]);
 }
 return {saved:true};
}
async function live(env,p,ids,lookup){
 const db=env.DB;
 if(lookup){
  payloadOnly(p,['series_id','match_key','write_check']);
  if(p.write_check!==undefined&&(p.write_check!==true||env.OA_PARTICIPATION_FREEZE_ENABLED!=='1'))throw err('参与状态校验尚未启用。',409);
  if(!segment(p.series_id)||!matchKey(p.match_key))throw err('直播场次标识无效。');
  const row=await one(db,`SELECT m.id match_id,m.version match_version,x.release_revision,m.best_of,m.scheduled_at,b.series_id,b.match_key,b.left_id,b.right_id
   ${withBinding} WHERE ${eligible} AND k.cancelled_at IS NULL AND ${p.write_check?matchOpenSql(env):`(${matchOpenSql(env)} OR ${startedSql()} OR EXISTS(SELECT 1 FROM oa_prediction_results previous WHERE ${sameVersion('previous')}))`} AND ${sameTeams} AND b.series_id=? AND b.match_key=?`,ids,p.series_id,p.match_key);
  if(!row)throw err('该直播场次尚未绑定有效赛程。',404);
  return {season,...row,...(p.write_check?{write_allowed:true}:{})};
 }
 payloadOnly(p,['season',...versionFields,...liveFields,'game_id','chart_revision','chart_hash','chart_published_at','final']);
 const keys=version(p),source=pair(p);
 const {game_id,chart_revision,chart_hash,chart_published_at,final}=p;
 if(p.season!==season||!segment(game_id)||!positive(chart_revision)||!hex(chart_hash))throw err('图表版本无效。');
 if(final!==null)payloadOnly(final,['left','right']);
 const sameSource='b.series_id=? AND b.match_key=? AND b.left_id=? AND b.right_id=?';
 if(typeof chart_published_at!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(chart_published_at)||
  !Number.isFinite(Date.parse(chart_published_at))||new Date(chart_published_at).toISOString()!==chart_published_at)throw err('图表发布时间无效。');
 const active=`SELECT m.best_of ${withBinding} WHERE ${eligible} AND ${identity} AND ${sameSource} AND ${sameTeams}
  AND k.cancelled_at IS NULL AND ${kickoff}<=${dbClock} AND ${kickoff}<=?
  AND x.at<=? AND unixepoch(?)<=unixepoch('now')+5`;
 // First settlement may mint durable points. A conflicting/incomplete OA
 // operation must not become the initial result; subsequent Live corrections
 // retain the existing hold/reconciliation path. Match the source atomically.
 const outcomeRules=`u.match_id=m.id AND u.match_version=m.version AND u.source_kind IN('adjudication','document') AND json_extract(u.effect_json,'$.type') IN ('double_forfeit','single_forfeit','correction','continuation','void') AND EXISTS(SELECT 1 FROM oa_formal_ruling_events ue WHERE ue.ruling_id=u.id AND ue.action='effective') AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events ze ON ze.ruling_id=z.id AND ze.action='effective' WHERE z.supersedes_id=u.id)`;
 const formal=env.OA_FORMAL_RULINGS_ENABLED==='1';
 const opAgrees=`NOT EXISTS(SELECT 1 FROM oa_match_operations op WHERE op.match_id=m.id AND op.match_version=m.version AND op.retired_at IS NULL AND NOT COALESCE(json_extract(op.state_json,'$.phase')='complete' AND json_extract(op.state_json,'$.game') IS NULL AND json_extract(op.state_json,'$.score.a')=? AND json_extract(op.state_json,'$.score.b')=?,0))`;
 const formalAgreement=formal?`((NOT EXISTS(SELECT 1 FROM oa_formal_rulings u WHERE ${outcomeRules}) AND ${opAgrees}) OR ((SELECT COUNT(*) FROM oa_formal_rulings u WHERE ${outcomeRules})=1 AND EXISTS(SELECT 1 FROM oa_formal_rulings u WHERE ${outcomeRules} AND (json_extract(u.effect_json,'$.type')='correction' AND json_extract(u.effect_json,'$.score.a')=? AND json_extract(u.effect_json,'$.score.b')=? OR json_extract(u.effect_json,'$.type')='continuation' AND EXISTS(SELECT 1 FROM oa_match_operations op JOIN oa_match_operation_events oe ON oe.operation_id=op.id AND oe.action='apply_continuation' AND json_extract(oe.details_json,'$.ruling_id')=u.id WHERE op.match_id=m.id AND op.match_version=m.version AND op.retired_at IS NULL AND op.id=json_extract(u.effect_json,'$.operation_id')) AND ${opAgrees}))))`:opAgrees;
 const awardEnabled=pointsAwardsEnabled(env);
 // A raw result recorded while points were disabled is not proof of an earlier
 // wallet release. Revalidate evidence at the first spendable release too. An
 // already released wallet retains the original correction/hold workflow.
 const priorAuthority=awardEnabled?`EXISTS(SELECT 1 FROM oa_prediction_point_releases prior WHERE ${sameVersion('prior')})`:`EXISTS(SELECT 1 FROM oa_prediction_results prior WHERE ${sameVersion('prior')})`;
 const rawAwardSafe=awardEnabled?` AND (NOT EXISTS(SELECT 1 FROM oa_prediction_results prior WHERE ${sameVersion('prior')}) OR (EXISTS(SELECT 1 FROM oa_prediction_effective_results current WHERE ${sameVersion('current')} AND current.result_revision=1 AND current.score_a=? AND current.score_b=?) AND NOT EXISTS(SELECT 1 FROM oa_prediction_corrections pending WHERE ${sameVersion('pending')} AND pending.status='pending')))`:'';
 const initialResultGate=final?` AND (${priorAuthority} OR (${formalAgreement}${rawAwardSafe}))`:'';
 const initialResultParams=final?Array((formal?3:1)+(awardEnabled?1:0)).fill([final.left,final.right]).flat():[];
 const params=[ids,...keys,...source,chart_published_at,chart_published_at,chart_published_at];
 const current=await one(db,active,...params);
 if(!current)throw err('该场次未开赛、已失效或不对应此直播来源。',409);
 if(final!==null&&!scoreOkay(final.left,final.right,current.best_of))throw err('最终比分不符合该场赛制。');
 const chartKey=[...keys,game_id,chart_revision];
 const chartConflict=`NOT EXISTS(SELECT 1 FROM oa_prediction_charts WHERE ${resultScope}
  AND game_id=? AND revision=? AND (sha<>? OR published_at<>?))`;
 const reportId=final&&await digest(JSON.stringify([...chartKey,chart_hash,chart_published_at,final.left,final.right]));
 const prior=reportId&&await one(db,'SELECT status FROM oa_prediction_corrections WHERE correction_id=?',reportId);
 if(prior&&(!awardEnabled||prior.status!=='unchanged'||await one(db,'SELECT 1 FROM oa_prediction_point_releases WHERE '+resultScope,...keys))){
  if(awardEnabled)await deliverPredictionPoints(env,keys[0]);
  return {received:true,settled:true,correction:prior.status==='unchanged'?null:prior.status,correction_id:prior.status==='unchanged'?null:reportId};
 }
 let held=false;
 if(awardEnabled&&final){
  const old=await one(db,'SELECT score_a,score_b FROM oa_prediction_effective_results WHERE '+resultScope,...keys);
  if(old&&(old.score_a!==final.left||old.score_b!==final.right)){
   if(!await one(db,'SELECT 1 FROM oa_prediction_point_releases WHERE match_id=?',keys[0]))throw err('旧赛果积分需先核对。',409);
   if(!await one(db,'SELECT 1 WHERE '+chartConflict,...chartKey,chart_hash,chart_published_at))throw err('图表版本冲突。',409);
   await holdPredictionCorrection(env,season,keys[0],reportId);held=true;
  }
 }
 const inserts=[stmt(db,`INSERT INTO oa_prediction_charts VALUES(?,?,?,?,?,?,?,${dbClock})
  ON CONFLICT DO NOTHING`,...chartKey,chart_hash,chart_published_at)];
 if(final){
  inserts.push(stmt(db,`INSERT INTO oa_prediction_results VALUES(?,?,?,?,?,${dbClock}) ON CONFLICT DO NOTHING`,
   ...keys,final.left,final.right));
  inserts.push(stmt(db,`INSERT INTO oa_prediction_corrections
   (correction_id,match_id,match_version,release_revision,game_id,chart_revision,score_a,score_b,base_revision,status,reported_at)
   SELECT ?,?,?,?,?,?,?,?,result_revision,CASE WHEN score_a=? AND score_b=? THEN 'unchanged' ELSE 'pending' END,${dbClock}
   FROM oa_prediction_effective_results WHERE ${resultScope} ON CONFLICT DO NOTHING`,
   reportId,...chartKey,final.left,final.right,final.left,final.right,...keys));
 }
 if(awardEnabled&&final){
  if(held)inserts.push(stmt(db,`INSERT OR IGNORE INTO oa_prediction_reconciliation(correction_id,match_id,created_at)
   SELECT correction_id,match_id,${dbClock} FROM oa_prediction_corrections WHERE correction_id=? AND status='pending'`,reportId));
  else inserts.push(...awardStatements(db,keys,season,final));
 }
 // A competing different final result must retry and establish its hold first.
 const raceGuard=awardEnabled&&final&&!held?` AND NOT EXISTS(SELECT 1 FROM oa_prediction_effective_results WHERE ${resultScope} AND (score_a<>? OR score_b<>?))`:'';
 // Workerd limits SQL expression trees to depth 100. Keep the additional
 // participation fence in its own assertion in the same atomic D1 batch.
 const participationGate=final
  ? `(${matchOpenSql(env)} OR ${priorAuthority}${formal?` OR EXISTS(SELECT 1 FROM oa_formal_rulings u WHERE ${outcomeRules} AND json_extract(u.effect_json,'$.type')='correction')`:''})`
  : `(${matchOpenSql(env)} OR ${startedSql()} OR EXISTS(SELECT 1 FROM oa_prediction_results previous WHERE ${sameVersion('previous')}))`;
 const participationGuard=anonymousGuard(db,'prediction_participation',keys[0],`EXISTS(SELECT 1 ${withBinding} WHERE ${eligible} AND ${identity} AND ${participationGate})`,[ids,...keys]);
 await batch(db,[participationGuard,anonymousGuard(db,'prediction_live',keys[0],`EXISTS(${active}${initialResultGate}) AND ${chartConflict}${raceGuard}`,
  [...params,...initialResultParams,...chartKey,chart_hash,chart_published_at,...(raceGuard?[...keys,final.left,final.right]:[])]),...inserts]);
 if(awardEnabled&&final)await deliverPredictionPoints(env,keys[0]);
 const report=reportId&&await one(db,'SELECT status FROM oa_prediction_corrections WHERE correction_id=?',reportId);
 const correction=report&&report.status!=='unchanged'?report.status:null;
 return {received:true,settled:!!await one(db,'SELECT 1 FROM oa_prediction_results WHERE '+resultScope,...keys),
  correction,correction_id:correction?reportId:null};
}
async function chart(env,url,ids,origin,request){
 const match=url.searchParams.get('match_id'),game=url.searchParams.get('game_id'),revision=url.searchParams.get('revision');
 const keys=[...url.searchParams.keys()];
 if(keys.length!==1&&keys.length!==3||new Set(keys).size!==keys.length||keys.some(k=>!['match_id','game_id','revision'].includes(k))||((game!==null||revision!==null)&&(!segment(game)||!/^\d+$/.test(revision||'')||!positive(Number(revision)))))throw err('图表暂不可用。',404);
 if(!validUuid(match)||!hex(env.PKC_PREDICTIONS_CHART_READ_KEY))throw err('图表暂不可用。',404);
 const row=(await rows(env,ids)).find(value=>value.match_id===match&&value.chart&&!value.cancelled_at);
 if(!row)throw err('未找到已发布的图表。',404);
 const info=game===null?JSON.parse(row.chart):JSON.parse(row.charts||'[]').find(c=>c.game_id===game&&c.revision===Number(revision));
 if(!info)throw err('未找到当前版本图表。',404);
 const etag='"sha256-'+info.sha+'"';
 if(request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers:{ETag:etag,'Cache-Control':'public,max-age=15',Vary:'Origin',...(origin==='https://pkc.example.invalid'&&{'Access-Control-Allow-Origin':origin})}});
 const remote='https://live.pkc.example.invalid/api/v2/series/'+encodeURIComponent(row.series_id)+'/games/'+encodeURIComponent(info.game_id)+'/charts/overview.png';
 const response=await fetch(remote,{headers:{Authorization:'Bearer '+env.PKC_PREDICTIONS_CHART_READ_KEY},redirect:'manual',signal:AbortSignal.timeout(6500)});
 if(response.redirected||response.status<200||response.status>=300||!response.ok||!response.body||response.headers.get('ETag')!=='"sha256-'+info.sha+'"'||
  response.headers.get('Content-Type')?.split(';')[0]!=='image/png')throw err('图表正在更新，请稍后再试。',409);
 // Match Live's maximum chart size; do not trust an upstream Content-Length
 // or ETag alone. Never send bytes that differ from the authenticated manifest.
 const limit=12*1024*1024,reader=response.body.getReader(),chunks=[];
 let size=0;
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw err('图表暂不可用。',409);}chunks.push(value);}
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(checksum!==info.sha)throw err('图表正在更新，请稍后再试。',409);
 return new Response(bytes,{headers:{'Content-Type':'image/png','X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=15',ETag:etag,Vary:'Origin',...(origin==='https://pkc.example.invalid'&&{'Access-Control-Allow-Origin':origin})}});
}

export async function predictionRoute(request,env,{body,authenticate,json}){
 const url=new URL(request.url),origin=request.headers.get('Origin');
 const action=url.pathname.slice('/api/predictions/'.length);
 const isViewer=['public','mine','vote','leaderboard'].includes(action);
 const cors=isViewer&&origin==='https://pkc.example.invalid'?{'Access-Control-Allow-Origin':origin,Vary:'Origin'}:{};
 const response=(data,status=200)=>Response.json(data,{status,headers:{...cors,'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'}});
 try{
  if(env.OA_PREDICTIONS_ENABLED!=='1')throw err('春赛竞猜尚未开放。',404);
  if(url.origin!==(env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid'))throw err('不处理此环境的竞猜请求。',403);
  if(isViewer&&origin&&origin!=='https://pkc.example.invalid')throw err('请求来源不符。',403);
  if(isViewer&&request.method==='OPTIONS'&&origin==='https://pkc.example.invalid')
   return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'no-store'}});
  if(action==='mine'||action==='vote'){
   if(origin!=='https://pkc.example.invalid'||request.method!=='POST')throw err('请求不受支持。',403);
   const data=await body(request);
   if(action==='mine'){
    payloadOnly(data,[]);
    const actor=await viewer(request,env);
    const predictions=await all(env.DB,`SELECT v.match_id,v.match_version,v.release_revision,v.winner,v.score_a,v.score_b,v.saved_at,
       CASE WHEN k.cancelled_at IS NOT NULL THEN 'cancelled' WHEN r.match_id IS NULL THEN NULL
            WHEN v.score_a=r.score_a AND v.score_b=r.score_b THEN 'exact'
            WHEN v.winner=CASE WHEN r.score_a>r.score_b THEN 'a' ELSE 'b' END THEN 'winner' ELSE 'missed' END AS outcome
     FROM oa_prediction_votes v
     JOIN matches m ON m.id=v.match_id
     LEFT JOIN oa_prediction_effective_results r USING(match_id,match_version,release_revision)
     LEFT JOIN oa_prediction_cancellations k USING(match_id,match_version,release_revision)
     WHERE v.subject=? AND ${predictionMatchScope('m')} ORDER BY v.saved_at DESC LIMIT 300`,actor.subject);
    let summary=null;
    try{
     const {ids}=await authority(env);
     summary=(await standings(env,ids)).find(row=>row.subject===actor.subject)?.entry??null;
    }catch{summary=null;}
    return response({predictions,summary});
   }
   const actor=await viewer(request,env);
   return response(await submit(actor,env,data,(await authority(env)).ids));
  }
  if(action==='manage'){
   if(!['POST','GET'].includes(request.method)||request.method==='POST'&&origin!==url.origin)throw err('请求来源不符。',403);
   const actor=await authenticate(request,env);
   assertRole(actor,'chair');
   const answer=await manage(env,actor,request.method==='POST'?await body(request):null,(await authority(env)).ids);
   if(request.method==='GET'){
    const current=await authenticate(request,env);
    if(current.id!==actor.id||current.version!==actor.version||current.epoch!==actor.epoch)throw err('授权已变化。',403);
   }
   return json(answer);
  }
  if(action==='live'||action==='live/lookup'){
   if(request.method!=='POST')throw err('请求不受支持。',405);
   liveAuth(request,env);
   return response(await live(env,await body(request),(await authority(env)).ids,action.endsWith('/lookup')));
  }
  if(request.method!=='GET')throw err('请求不受支持。',405);
  if(action==='chart'){
   if(origin&&origin!=='https://pkc.example.invalid')throw err('请求来源不符。',403);
   return await chart(env,url,(await authority(env)).ids,origin,request);
  }
  if(action==='public'){
   const {ids,...state}=await authority(env);
   return response({...state,server_time:new Date().toISOString(),matches:(await rows(env,ids)).map(row=>project(row))});
  }
  if(action==='leaderboard'){
   const {ids,schedule_public,archived}=await authority(env);
   const ranked=schedule_public&&!archived?await standings(env,ids):[];
   return response({id:season,entries:ranked.map(row=>row.entry)});
  }
  throw err('接口不存在。',404);
 }catch(error){
  const status=[400,401,403,404,405,409,413,415].includes(error?.status)?error.status:503;
  return response({message:status===503?'竞猜服务暂不可用。':error.message},status);
 }
}

