import {matchOpenSql,historicalMatchSql} from './participation-match.mjs';
import {matchDuration,scheduleWindowSql,matchConflictsSql} from './schedule-policy.mjs';
import {activePredicate,all,assertRole,batch,err,guard,int,now,registeredTeam,registrationMode,stmt,text,uuidSql,adminForMatch,seasonMatchSql} from './common.mjs';

// The caller supplies a fresh, private HKUL enrollment response. A missing,
// unexpected or oversized response must never fall back to the local teams table.
function admitted(env,teamIds){
 if(!registrationMode(env)||env.OA_MAIN_AUTH_ENABLED!=='1'||!(teamIds instanceof Set)||
    teamIds.size>20||![...teamIds].every(registeredTeam))return '[]';
 return JSON.stringify([...teamIds]);
}
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const enrolled='(SELECT count(*) FROM json_each(?) WHERE value IN(m.team_a,m.team_b))=2';
export const eventMatchesJoin=`FROM matches m
 JOIN teams ta ON ta.id=m.team_a JOIN teams tb ON tb.id=m.team_b
 LEFT JOIN people r ON r.id=m.referee_id LEFT JOIN people d ON d.id=m.director_id LEFT JOIN people c ON c.id=m.commentator_id
 LEFT JOIN oa_event_releases x ON x.match_id=m.id AND x.release_revision=(
   SELECT MAX(xx.release_revision) FROM oa_event_releases xx WHERE xx.match_id=m.id)`;
const crew=`(${adminForMatch('r','m')} AND r.epoch=m.referee_epoch) AND (m.director_id IS NULL OR (${adminForMatch('d','m')} AND d.epoch=m.director_epoch)) AND (m.commentator_id IS NULL OR (${adminForMatch('c','m')} AND c.epoch=m.commentator_epoch))`;
// The current-season public release is also the OA publication. A historical
// OA-only published row can be released before kickoff; there is never an
// automatic republication of a superseded snapshot. Polls remain draft-only.
const unstarted=`m.scheduled_at>${clock}
 AND NOT EXISTS(SELECT 1 FROM oa_match_operations op WHERE op.match_id=m.id AND op.retired_at IS NULL)`;
const ready=`${unstarted} AND ${crew} AND x.action IS NOT 'publish'`;
const available=`m.published=0 AND ${ready}`;
const releaseReady=`${ready} AND ${matchConflictsSql()} AND ${scheduleWindowSql('m.scheduled_at',matchDuration('m'))}`;
const summary=`m.id AS match_id,m.version AS match_version,m.code,m.round,ta.name AS team_a_name,tb.name AS team_b_name,
 COALESCE(x.release_revision,0) AS release_revision`;
const viewFields=`m.best_of,m.scheduled_at,r.alias AS referee_name,d.alias AS director_name,c.alias AS commentator_name`;
// This explicit allow-list is the complete public schema. Comparing the serialized
// snapshot also invalidates an unreviewed nickname or team rename.
const snapshot=`json_object('code',m.code,'round',m.round,'best_of',m.best_of,'scheduled_at',m.scheduled_at,
 'team_a_name',ta.name,'team_b_name',tb.name,'referee_name',r.alias,'director_name',d.alias,'commentator_name',c.alias)`;
export const validRelease=`x.action='publish' AND x.match_version=m.version AND x.snapshot=${snapshot} AND ${crew}`;
const revision=(v,min=0)=>int(v,min,Number.MAX_SAFE_INTEGER-1);
function checkPayload(p,fields){
 if(!p||typeof p!=='object'||Array.isArray(p)||
    Object.keys(p).some(k=>!['action','match_id','match_version','release_revision',...fields].includes(k)))
   throw err('请按页面提示填写，不要添加其他字段。');
 return [text(p.match_id,80),revision(p.match_version,1),revision(p.release_revision)];
}
const exact='m.id=? AND m.version=? AND COALESCE(x.release_revision,0)=?';

export async function publicMatches(env,teamIds){
 const ids=admitted(env,teamIds);
 if(ids==='[]')return [];
 const rows=await all(env.DB,`SELECT x.match_id,x.match_version,x.release_revision,x.snapshot,NOT (${matchOpenSql(env)}) AND NOT (${historicalMatchSql(env)}) AS participation_frozen ${eventMatchesJoin} WHERE ${enrolled} AND ${validRelease}
   ORDER BY m.scheduled_at,m.round,m.code`,ids);
 return rows.map(({match_id,match_version,release_revision,snapshot:published,participation_frozen})=>({
  ...JSON.parse(published),match_id,match_version,release_revision,...(participation_frozen?{participation_frozen:true}:{})
 }));
}
export async function releaseList(env,actor,teamIds){
 assertRole(actor,'chair');
 const active=activePredicate(actor),ids=admitted(env,teamIds);
 const rows=await all(env.DB,`SELECT ${summary},${viewFields},(${enrolled}) AS eligible,
   (${releaseReady} AND (${seasonMatchSql(env)}) AND ${matchOpenSql(env)}) AS ready,NOT (${matchOpenSql(env)}) AS participation_frozen,(${validRelease}) AS current,x.action AS last_action
   ${eventMatchesJoin} WHERE ${active.sql} ORDER BY m.scheduled_at,m.code`,ids,...active.params);
 return rows.filter(row=>row.eligible||row.last_action==='publish')
  .map(({ready,current,eligible,last_action,...row})=>({...row,
   can_publish:!!(ready&&eligible),can_withdraw:last_action==='publish',released:!!(current&&eligible)}));
}
export async function release(env,actor,payload,teamIds){
 assertRole(actor,'chair');
 const keys=checkPayload(payload,['confirmed']),[matchId,version,rev]=keys;
 if(!['publish','withdraw'].includes(payload.action)||payload.confirmed!==true)throw err('请先确认本次赛程操作。');
 const db=env.DB,at=now(),publishing=payload.action==='publish';
 // Even when HKUL cannot be reached the chair must be able to withdraw. A
 // withdrawn snapshot is never restored by a later change in staff or team state.
 const check=publishing?`${enrolled} AND ${releaseReady} AND (${seasonMatchSql(env)}) AND ${matchOpenSql(env)}`:"x.action='publish'";
 const params=publishing?[...keys,admitted(env,teamIds)]:keys;
 const statements=[guard(db,actor,'event_'+payload.action,matchId,
  `EXISTS(SELECT 1 ${eventMatchesJoin} WHERE ${exact} AND ${check})`,params,at),
  stmt(db,`INSERT INTO oa_event_releases(match_id,release_revision,match_version,action,snapshot,actor_id,actor_epoch,at)
   SELECT m.id,?,m.version,?,${publishing?snapshot:'NULL'},?,?,? ${eventMatchesJoin} WHERE m.id=?`,
   rev+1,payload.action,actor.id,actor.epoch,at,matchId)];
 // Keep the fixture version identical to the public release snapshot. A
 // published team can immediately use its OA documents/operations. Withdrawing
 // a future, unlocked match reopens the draft; locked or elapsed matches retain
 // their internal evidence and access until explicitly retired/reviewed.
 if(publishing)statements.push(stmt(db,'UPDATE matches SET published=1,updated_at=? WHERE id=? AND version=?',at,matchId,version),stmt(db,`UPDATE oa_event_polls SET closed_at=?
   WHERE match_id=? AND match_version=? AND closed_at IS NULL`,at,matchId,version));
 else statements.push(stmt(db,`UPDATE matches SET published=0,updated_at=? WHERE id=? AND version=? AND scheduled_at>${clock}
   AND NOT EXISTS(SELECT 1 FROM oa_match_operations op WHERE op.match_id=matches.id AND op.retired_at IS NULL)`,at,matchId,version));
 await batch(db,statements);
 return {release_revision:rev+1,action:payload.action};
}

const pollJoin=`${eventMatchesJoin}
 LEFT JOIN oa_event_polls q ON q.match_id=m.id AND q.poll_revision=(
  SELECT MAX(qq.poll_revision) FROM oa_event_polls qq WHERE qq.match_id=m.id)`;
const pollCurrent=`q.match_version=m.version AND q.release_revision=COALESCE(x.release_revision,0)`;
const pollLive=`${pollCurrent} AND q.closed_at IS NULL AND q.deadline>${clock}`;
// Revocation of the primary registration can increment version without
// incrementing epoch. Check both, plus the latest upstream login verdict.
const linked=`v.enabled=1 AND v.external_provider='hkul-main' AND ${uuidSql('v.external_subject')}
 AND v.role IN('captain','member') AND v.team_id IN(m.team_a,m.team_b)
 AND (SELECT a.action FROM audit a WHERE a.target=v.id AND
   (a.action IN ('registration_login','main_login') OR a.action GLOB 'registration_revoke_*')
   ORDER BY a.rowid DESC LIMIT 1) IN ('registration_login','main_login')`;
const invited=`EXISTS(SELECT 1 FROM people v WHERE v.id=? AND ${linked})`;
const replyMatch=`y.match_id=m.id AND y.poll_revision=q.poll_revision
 AND y.person_id=v.id AND y.person_epoch=v.epoch AND y.person_version=v.version
 AND y.team_id=v.team_id AND y.role=v.role`;
const ownReply=`LEFT JOIN people v ON v.id=? LEFT JOIN oa_event_replies y ON ${replyMatch}`;
const totals=`(SELECT json_group_array(json_object('side',CASE WHEN y.team_id=m.team_a THEN 'a' ELSE 'b' END,'choices',json(y.choices)))
 FROM oa_event_replies y JOIN people v ON v.id=y.person_id WHERE ${replyMatch} AND ${linked})`;
const manager=a=>a.role==='chair'||a.role==='admin';
function staffScope(a){
 assertRole(a,'chair','admin');
 return a.role==='chair'?{sql:'1',params:[]}:{sql:'m.referee_id=? AND m.referee_epoch=?',params:[a.id,a.epoch]};
}
function statsFor(replies,n){
 const side=()=>({total:0,counts:Array(n).fill(0)}),stats={a:side(),b:side()};
 for(const reply of JSON.parse(replies)){
  const tally=stats[reply.side];tally.total++;
  for(const index of reply.choices)tally.counts[index]++;
 }
 return stats;
}
async function pollList(env,actor,ids){
 if(ids==='[]')return [];
 const staff=manager(actor),active=activePredicate(actor);
 const scope=staff?staffScope(actor):{sql:`${pollLive} AND ${invited}`,params:[actor.id]};
 const columns=staff?`(${pollCurrent}) AS current,(${pollLive}) AS collecting,(q.closed_at IS NOT NULL) AS closed,${totals} AS replies`:
  'COALESCE(y.reply_revision,0) AS reply_revision,y.choices';
 const rows=await all(env.DB,`SELECT ${summary},COALESCE(q.poll_revision,0) AS poll_revision,
   q.deadline,q.slots,${columns} ${pollJoin} ${staff?'':ownReply}
   WHERE ${active.sql} AND ${enrolled} AND ${available} AND (${seasonMatchSql(env)}) AND ${matchOpenSql(env)} AND ${scope.sql}
   ORDER BY q.deadline,m.round,m.code`,...(staff?[]:[actor.id]),...active.params,ids,...scope.params);
 return rows.map(({slots,choices,collecting,current,closed,replies,deadline,...row})=>{
  if(staff&&!current)return {...row,slots:[],deadline:null,collecting:false,closed:false,stats:null};
  const values=JSON.parse(slots);
  return {...row,slots:values,deadline,...(staff?{collecting:!!collecting,closed:!!closed,stats:statsFor(replies,values.length)}:
    {choices:choices?JSON.parse(choices):[]})};
 });
}
function hkt(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d\+08:00$/.test(value))throw err('请填写香港时间。');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms+8*3600000).toISOString().slice(0,16)!==value.slice(0,16))
  throw err('日期或时间无效。');
 return new Date(ms).toISOString();
}
function pollTimes(payload){
 if(!Array.isArray(payload.slots)||payload.slots.length<1||payload.slots.length>12)throw err('请提供 1 至 12 个候选时段。');
 const deadline=hkt(payload.deadline);
 const slots=payload.slots.map(value=>{
  const time=hkt(value);
  if(time<=deadline)throw err('反馈截止时间必须早于所有候选时段。');
  return time;
 }).sort();
 if(new Set(slots).size!==slots.length)throw err('候选时段不能重复。');
 return [deadline,JSON.stringify(slots)];
}
export async function availability(env,actor,payload,teamIds){
 assertRole(actor,'chair','admin','captain','member');
 const ids=admitted(env,teamIds);
 if(payload===null)return pollList(env,actor,ids);
 const open=payload?.action==='open',close=payload?.action==='close';
 if(!open&&!close&&payload?.action!=='reply')throw err('请选择征集、结束或回复。');
 const keys=checkPayload(payload,['poll_revision',...(open?['deadline','slots','confirmed']:close?['confirmed']:['reply_revision','choices'])]);
 const db=env.DB,at=now(),[matchId,version,releaseRev]=keys,pollRev=revision(payload.poll_revision,open?0:1);
 const gate=`${exact} AND ${enrolled} AND ${available} AND (${seasonMatchSql(env)}) AND ${matchOpenSql(env)} AND COALESCE(q.poll_revision,0)=?`;
 const params=[...keys,ids,pollRev];
 if(open){
  const scope=staffScope(actor),[deadline,slots]=pollTimes(payload);
  if(pollRev>0&&payload.confirmed!==true)throw err('请确认开始新一轮收集。');
  await batch(db,[
   guard(db,actor,'event_poll_open',matchId,
    `EXISTS(SELECT 1 ${pollJoin} WHERE ${gate} AND ${scope.sql} AND NOT COALESCE((${pollLive}),0) AND ?>${clock} AND ?<m.scheduled_at AND NOT EXISTS(SELECT 1 FROM json_each(?) candidate WHERE NOT (${scheduleWindowSql('candidate.value',matchDuration('m'))} AND ${matchConflictsSql('m','occupied','candidate.value',matchDuration('m'))})))`,
    [...params,...scope.params,deadline,deadline,slots],at),
   stmt(db,'UPDATE oa_event_polls SET closed_at=? WHERE match_id=? AND poll_revision=? AND closed_at IS NULL',at,matchId,pollRev),
   stmt(db,`INSERT INTO oa_event_polls(match_id,poll_revision,match_version,release_revision,deadline,slots,actor_id,actor_epoch,at)
    VALUES(?,?,?,?,?,?,?,?,?)`,matchId,pollRev+1,version,releaseRev,deadline,slots,actor.id,actor.epoch,at)
  ]);
  return {poll_revision:pollRev+1};
 }
 if(close){
  const scope=staffScope(actor);
  if(payload.confirmed!==true)throw err('请确认结束本场约时。');
  await batch(db,[guard(db,actor,'event_poll_close',matchId,`EXISTS(SELECT 1 ${pollJoin} WHERE ${gate} AND ${scope.sql} AND ${pollLive})`,[...params,...scope.params],at),
   stmt(db,'UPDATE oa_event_polls SET closed_at=? WHERE match_id=? AND poll_revision=? AND closed_at IS NULL',at,matchId,pollRev)]);
  return {poll_revision:pollRev,closed:true};
 }
 assertRole(actor,'captain','member');
 const rev=revision(payload.reply_revision),choices=payload.choices;
 if(!Array.isArray(choices)||choices.length>12||new Set(choices).size!==choices.length||
    choices.some(n=>!Number.isInteger(n)||n<0||n>11))throw err('请核对所选时段。');
 const selected=JSON.stringify([...choices].sort((a,b)=>a-b));
 await batch(db,[
  guard(db,actor,'event_poll_reply',matchId,`EXISTS(SELECT 1 ${pollJoin} ${ownReply}
   WHERE ${gate} AND ${pollLive} AND ${linked} AND COALESCE(y.reply_revision,0)=?
   AND json_array_length(q.slots)>?)`,[actor.id,...params,rev,Math.max(-1,...choices)],at),
  stmt(db,`INSERT INTO oa_event_replies(match_id,poll_revision,person_id,person_epoch,person_version,team_id,role,reply_revision,at,choices)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(match_id,poll_revision,person_id,person_epoch,person_version)
    DO UPDATE SET reply_revision=excluded.reply_revision,at=excluded.at,choices=excluded.choices`,
   matchId,pollRev,actor.id,actor.epoch,actor.version,actor.team_id,actor.role,rev+1,at,selected)
 ]);
 return {reply_revision:rev+1};
}
