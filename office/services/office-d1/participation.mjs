import {all,one,stmt,batch,guard,err,id,now,privateText,validUuid,activePredicate,assertRole,adminGrantSQL,participationEnabled,participationActiveSql,internalEnabled} from './common.mjs';
const SEASON='2027-spring',ORIGIN='https://example-project.supabase.invalid';
const ref=(v,size=120)=>{const r=privateText(v,size);if(/https?:|\d{10,}|(?:学号|微信|手机号|UID)\s*[:：=]/iu.test(r))throw err('只填写去标识的正式文书编号及简要事实。');return r;};
const formalRef=v=>{
 if(typeof v!=='string'||!(/^[A-Za-z0-9:_./-]{1,128}$/).test(v))throw err('正式决定编号只允许1–128个英文字母、数字及 : _ . / -，不得留空格。');
 return ref(v,128);
};
const exact=(v,keys)=>v&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const terminal="NOT EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action IN('rejected','cancelled','effective'))";
const fresh='NOT EXISTS(SELECT 1 FROM oa_season_archives ar WHERE ar.season=\'2027-spring\') AND EXISTS(SELECT 1 FROM release_control WHERE singleton=1 AND internal_enabled=1)';
const available=expr=>participationActiveSql("'spring27:'||"+expr);
const actorFence=a=>activePredicate(a);
const uuid=v=>typeof v==='string'&&v===v.toLowerCase()&&validUuid(v);
const check=(ok,msg='当前记录状态或办理权限已经变化。')=>{if(!ok)throw err(msg,409);};
const decisionEvents=(db,d,a,action,at,reference)=>stmt(db,'INSERT INTO oa_team_participation_decision_events(decision_id,action,actor_id,actor_epoch,at,reference,roster_conflict_key) VALUES(?,?,?,?,?,?,?)',d.id,action,a.id,a.epoch,at,reference,a.roster_conflict_key??null);
const independent=(p,team)=>`${p}.enabled=1 AND ((${p}.role='admin' AND ${p}.team_id IS NULL) OR (${p}.role IN('captain','member') AND ${adminGrantSQL(p)} AND ${p}.team_id<>'spring27:'||${team}))`;
async function board(env,a){
 assertRole(a,'chair','admin');const db=env.DB,proof=actorFence(a),chair=a.role==='chair';
 const teams=chair?await all(db,`SELECT t.team_id,t.name,s.status AS authority_status,s.as_of,f.state,f.kind,f.event_id,CASE WHEN ${available('t.team_id')} THEN 1 ELSE 0 END AS active FROM oa_accepted_roster_teams t LEFT JOIN oa_team_participation_authority s ON s.season=t.season AND s.team_id=t.team_id LEFT JOIN oa_team_participation_freezes f ON f.season=t.season AND f.team_id=t.team_id WHERE t.season=? AND ${proof.sql} ORDER BY t.slot`,SEASON,...proof.params):[];
 const decisions=await all(db,`SELECT d.id,d.team_id,t.name AS team_name,d.kind,d.decision_ref,d.reason,d.created_at,f.state AS freeze_state,f.confirmed_at,
 EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action='reviewed') AS reviewed,
 EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action='rejected') AS rejected,
 EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action='cancelled') AS cancelled,
 EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action='effective') AS effective
 FROM oa_team_participation_decisions d JOIN oa_accepted_roster_teams t ON t.season=d.season AND t.team_id=d.team_id LEFT JOIN oa_team_participation_freezes f ON f.event_id=d.id WHERE d.season=? AND ${proof.sql}
 ${chair?'':"AND (? IS NULL OR 'spring27:'||d.team_id<>?)"} ORDER BY d.created_at DESC,d.id`,SEASON,...proof.params,...(!chair?[a.own_team_id,a.own_team_id]:[]));
 // For the chair only, show affected existing fixtures. A time or live operation
 // does not prove a result; nothing in this flow writes a fixture or award.
 const affected=chair?await all(db,`SELECT DISTINCT m.id,m.code,m.scheduled_at,m.published,CASE WHEN julianday(m.scheduled_at)<=julianday('now') OR EXISTS(SELECT 1 FROM oa_match_operations op WHERE op.match_id=m.id AND op.retired_at IS NULL) THEN 'manual_history_review' ELSE 'manual_future_review' END AS disposition FROM matches m JOIN oa_team_participation_freezes f ON f.season=? AND ('spring27:'||f.team_id=m.team_a OR 'spring27:'||f.team_id=m.team_b) WHERE ${proof.sql} ORDER BY m.scheduled_at`,SEASON,...proof.params):[];
 return {season:SEASON,teams,decisions,affected};
}
async function remoteFreeze(env,f){
 const secret=env.OA_EVENT_CONTROL,key=env.OA_MAIN_PUBLIC_KEY;
 if(!/^[a-f0-9]{64}$/.test(secret||'')||typeof key!=='string'||!key)return false;
 try{
  const response=await fetch(ORIGIN+'/rest/v1/rpc/pkc_oa_accepted_team_status_v1',{method:'POST',headers:{'Content-Type':'application/json',apikey:key,...(key.split('.').length===3?{Authorization:'Bearer '+key}:{}),'x-pkc-control':secret},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(6500),body:JSON.stringify({p_team_id:f.team_id,p_event_id:f.event_id,p_expected_revision:0,p_status:f.kind,p_decision_ref:f.decision_ref,p_actor:f.actor_id})});
  if(!response.ok||response.redirected)return false;
  const reader=response.body?.getReader();if(!reader)return false;const chunks=[];let n=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;if((n+=value.length)>4096){await reader.cancel();return false;}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let i=0;for(const chunk of chunks){bytes.set(chunk,i);i+=chunk.length;}
  const r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  return exact(r,['season','team_id','event_id','status','revision'])&&r.season===SEASON&&r.team_id===f.team_id&&r.event_id===f.event_id&&r.status===f.kind&&r.revision===1;
 }catch{return false;}
}
async function confirmRemote(env,a,decision){
 const db=env.DB,f=await one(db,'SELECT * FROM oa_team_participation_freezes WHERE event_id=?',decision.id);check(f);
 if(f.state==='confirmed')return {state:'confirmed',event_id:f.event_id};
 if(!await remoteFreeze(env,f))return {state:'pending',event_id:f.event_id};
 const at=now();
 try{await batch(db,[guard(db,a,'participation.confirm_remote',f.event_id,"EXISTS(SELECT 1 FROM oa_team_participation_freezes WHERE event_id=? AND state='pending')",[f.event_id],at),
 stmt(db,"UPDATE oa_team_participation_freezes SET state='confirmed',confirmed_at=? WHERE event_id=? AND state='pending'",at,f.event_id)]);}catch(e){
  if((await one(db,'SELECT state FROM oa_team_participation_freezes WHERE event_id=?',f.event_id))?.state!=='confirmed')throw e;
 }
 return {state:'confirmed',event_id:f.event_id};
}
export async function participationRead(env,a){if(!participationEnabled(env)||!await internalEnabled(env))throw err('正式参赛资格办理尚未启用。',404);return board(env,a);}
export async function participationAct(env,a,p){
 if(!participationEnabled(env)||!await internalEnabled(env))throw err('正式参赛资格办理尚未启用。',404);
 assertRole(a,'chair','admin');
 const db=env.DB,at=now();
 if(p.action==='propose'){
  assertRole(a,'chair');if(!exact(p,['action','confirmed','team_id','kind','decision_ref','reason'])||p.confirmed!==true||!uuid(p.team_id)||!['withdrawn','disqualified'].includes(p.kind))throw err('请选择队伍、正式决定及类型。');
  const decision_ref=formalRef(p.decision_ref),reason=ref(p.reason,500),d=id();
  const proof=`${fresh} AND ${available('?')} AND NOT EXISTS(SELECT 1 FROM oa_team_participation_decisions d WHERE d.season=? AND d.team_id=? AND ${terminal}) AND NOT EXISTS(SELECT 1 FROM oa_team_participation_decisions used WHERE used.season=? AND used.decision_ref=?)`;
  await batch(db,[guard(db,a,'participation.propose',d,proof,[p.team_id,SEASON,p.team_id,SEASON,decision_ref],at),stmt(db,'INSERT INTO oa_team_participation_decisions(id,season,team_id,kind,decision_ref,reason,actor_id,actor_epoch,created_at) VALUES(?,?,?,?,?,?,?,?,?)',d,SEASON,p.team_id,p.kind,decision_ref,reason,a.id,a.epoch,at)]);
  return {state:'proposed',event_id:d};
 }
 const keys={review:['action','confirmed','decision_id','reference'],reject:['action','confirmed','decision_id','reference'],cancel:['action','confirmed','decision_id','reference'],effective:['action','confirmed','decision_id','delivery_reference','impact_confirmed'],retry:['action','confirmed','decision_id']};
 if(!Object.hasOwn(keys,p.action)||!exact(p,keys[p.action])||p.confirmed!==true||!uuid(p.decision_id))throw err('请明确确认办理事项。');
 const d=await one(db,'SELECT * FROM oa_team_participation_decisions WHERE season=? AND id=?',SEASON,p.decision_id);check(d);
 if(p.action==='review'||p.action==='reject'){
  assertRole(a,'admin');if(a.id===d.actor_id||a.own_team_id==='spring27:'+d.team_id)throw err('不可复核本队或本人办理事项。',403);
  const reference=ref(p.reference,250);
  const proof=`${fresh} AND EXISTS(SELECT 1 FROM oa_team_participation_decisions d JOIN people p ON p.id=? WHERE d.id=? AND d.actor_id<>p.id AND ${independent('p','d.team_id')} AND ${terminal} AND NOT EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action='reviewed'))`;
  await batch(db,[guard(db,a,'participation.'+p.action,d.id,proof,[a.id,d.id],at),decisionEvents(db,d,a,p.action==='review'?'reviewed':'rejected',at,reference)]);
  return {state:p.action==='review'?'reviewed':'rejected',event_id:d.id};
 }
 assertRole(a,'chair');if(p.action!=='retry')check(d.actor_id===a.id&&d.actor_epoch===a.epoch);
 if(p.action==='cancel'){
  const proof=`${fresh} AND EXISTS(SELECT 1 FROM oa_team_participation_decisions d WHERE d.id=? AND ${terminal})`;
  await batch(db,[guard(db,a,'participation.cancel',d.id,proof,[d.id],at),decisionEvents(db,d,a,'cancelled',at,ref(p.reference,250))]);return {state:'cancelled',event_id:d.id};
 }
 if(p.action==='retry'){
  await batch(db,[guard(db,a,'participation.retry',d.id,"EXISTS(SELECT 1 FROM oa_team_participation_freezes WHERE event_id=? AND state IN('pending','confirmed'))",[d.id],at)]);
  return confirmRemote(env,a,d);
 }
 if(p.impact_confirmed!==true)throw err('请确认冻结影响及实际送达记录。');
 const delivery=ref(p.delivery_reference,250);formalRef(d.decision_ref);
 const proof=`${fresh} AND ${available('?')} AND EXISTS(SELECT 1 FROM oa_team_participation_decisions d JOIN oa_team_participation_decision_events e ON e.decision_id=d.id AND e.action='reviewed' JOIN people p ON p.id=e.actor_id WHERE d.id=? AND d.actor_id<>e.actor_id AND p.epoch=e.actor_epoch AND (e.roster_conflict_key IS NULL OR NOT EXISTS(SELECT 1 FROM oa_accepted_roster_members m WHERE m.season=d.season AND m.subject_key=e.roster_conflict_key)) AND ${independent('p','d.team_id')} AND ${terminal} AND NOT EXISTS(SELECT 1 FROM oa_team_participation_freezes used WHERE used.season=d.season AND used.decision_ref=d.decision_ref))`;
 await batch(db,[guard(db,a,'participation.effective',d.id,proof,[d.team_id,d.id],at),decisionEvents(db,d,a,'effective',at,delivery),
 stmt(db,"INSERT INTO oa_team_participation_freezes(season,team_id,event_id,kind,state,decision_ref,reason,actor_id,created_at) VALUES(?,?,?,?,'pending',?,?,?,?)",d.season,d.team_id,d.id,d.kind,d.decision_ref,d.reason,d.actor_id,at)]);
 return confirmRemote(env,a,d);
}
