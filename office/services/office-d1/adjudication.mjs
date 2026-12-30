// Internal adjudication candidates only; never modifies matches, standings, official delivery, or sanctions.
import {all,one,stmt,batch,guard,err,now,id,text,privateText,int,internalEnabled,activePredicate,adminForMatch,seasonMatchSql} from './common.mjs';
import {operationSnapshotPredicate} from './operations.mjs';
import {formalRulingAct,formalRulingList} from './formal-rulings.mjs';
const DB_NOW="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const releaseSQL="EXISTS(SELECT 1 FROM release_control WHERE singleton=1 AND internal_enabled=1) AND EXISTS(SELECT 1 FROM oa_phase2_control WHERE singleton=1 AND adjudication_enabled=1)";
const cap=(side,field)=>`(SELECT p.${field} FROM people p WHERE p.team_id=m.team_${side} AND p.role='captain' AND p.enabled=1)`;
const crew=`EXISTS(SELECT 1 FROM people p WHERE p.id=m.referee_id AND p.epoch=m.referee_epoch AND ${adminForMatch('p','m')}) AND (m.director_id IS NULL OR EXISTS(SELECT 1 FROM people p WHERE p.id=m.director_id AND p.epoch=m.director_epoch AND ${adminForMatch('p','m')})) AND (m.commentator_id IS NULL OR EXISTS(SELECT 1 FROM people p WHERE p.id=m.commentator_id AND p.epoch=m.commentator_epoch AND ${adminForMatch('p','m')}))`;
const captains=`${cap('a','id')} IS NOT NULL AND ${cap('b','id')} IS NOT NULL AND ${cap('a','id')}<>${cap('b','id')}`;
const liveCase=`m.version=c.match_version AND m.published=1 AND (${crew}) AND c.cap_a=${cap('a','id')} AND c.cap_a_epoch=${cap('a','epoch')} AND c.cap_b=${cap('b','id')} AND c.cap_b_epoch=${cap('b','epoch')} AND EXISTS(SELECT 1 FROM people au WHERE au.id=c.author_id AND au.epoch=c.author_epoch AND au.enabled=1)`;
const independent=`p.enabled=1 AND ${adminForMatch('p','m')} AND p.id<>c.author_id AND p.id IS NOT m.referee_id AND p.id IS NOT m.director_id AND p.id IS NOT m.commentator_id`;
const currentInvestigator=`EXISTS(SELECT 1 FROM people p WHERE p.id=c.investigator_id AND p.epoch=c.investigator_epoch AND ${independent})`;
const activeCaptainSide=(a,m)=>a.role==='captain'&&a.team_id===m.team_a?'a':a.role==='captain'&&a.team_id===m.team_b?'b':null;
const assignedRef=(a,m)=>a.role==='admin'&&a.id===m.referee_id&&a.epoch===m.referee_epoch&&a.team_id===null&&(a.own_team_id==null||![m.team_a,m.team_b].includes(a.own_team_id));
const confirmed=p=>{if(p.confirmed!==true)throw err('请明确勾选本人确认。');};
const denied=()=>{throw err('您无权办理本场裁决候选。',403);};
const conflict=(msg='状态、权限或版本已变更，请刷新后再试。')=>{throw err(msg,409);};
const safe=(v,max,required=true)=>{const s=privateText(v,max,required);if(/\d{10,}|\b[A-Z]{1,2}\d{6}\s*\(?[0-9A]\)?\b|(?:学号|學號|身份证号|微信号|手机号|证件号|\bUID\b)\s*[:：=]/iu.test(s))throw err('请勿填写证件、学号或联系方式。');return s;};
const actionsFields={forfeit_request:['reason','confirmed'],penalty_open:['target_side','game_no','deductions','reason','confirmed'],penalty_consent:['consent','confirmed'],assign_investigator:['investigator_id','stage_format','format_basis','confirmed'],recommend:['decision','reason','confirmed','conflict_free'],chair_approve:['confirmed']};
const valid=(p)=>{if(!p||typeof p!=='object'||Array.isArray(p)||!Object.hasOwn(actionsFields,p.action))throw err('未知裁决候选操作。');const keys=new Set(['action','match_id','match_version','case_id','version',...actionsFields[p.action]]);if(Object.keys(p).some(x=>!keys.has(x)))throw err('提交内容包含未授权字段。');};
async function enabled(env){return String(env.OA_ADJUDICATION_ENABLED)==='1'&&await internalEnabled(env)&&(await one(env.DB,'SELECT adjudication_enabled FROM oa_phase2_control WHERE singleton=1'))?.adjudication_enabled===1;}
async function getMatch(env,actor,mid){const db=env.DB,a=activePredicate(actor);const m=await one(db,`SELECT m.*,CASE WHEN (${crew}) AND (${captains}) THEN 1 ELSE 0 END valid_crew FROM matches m WHERE m.id=? AND ${a.sql} AND (${seasonMatchSql(env)}) AND (?='chair' OR (?='admin' AND (? IS NULL OR ? NOT IN (m.team_a,m.team_b))) OR (m.published=1 AND ?='captain' AND ? IN(m.team_a,m.team_b)))`,mid,...a.params,actor.role,actor.role,actor.own_team_id??null,actor.own_team_id??null,actor.role,actor.team_id);if(!m)denied();return m;}
const joined='oa_adjudications c JOIN matches m ON m.id=c.match_id';
function access(actor,m){return actor.role==='chair'||assignedRef(actor,m)||activeCaptainSide(actor,m);}
const judge=(a,c)=>a.role==='admin'&&a.team_id===null&&a.id===c.investigator_id&&a.epoch===c.investigator_epoch;
async function loadCase(db,actor,mid,cid){const a=activePredicate(actor);return one(db,`SELECT c.*,CASE WHEN ${liveCase} THEN 1 ELSE 0 END current_case,CASE WHEN ${currentInvestigator} THEN 1 ELSE 0 END current_investigator FROM ${joined} WHERE c.id=? AND c.match_id=? AND ${a.sql}`,cid,mid,...a.params);}
const event=(db,cid,version,actor,action,at,detail)=>stmt(db,'INSERT INTO oa_adjudication_events(case_id,version,actor_id,action,at,details_json) VALUES(?,?,?,?,?,?)',cid,version,actor.id,action,at,JSON.stringify(detail));
function createGate(mid,version,key){return {sql:`${releaseSQL} AND EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND m.version=? AND m.published=1 AND ${crew} AND ${captains} AND NOT EXISTS(SELECT 1 FROM oa_adjudications c WHERE c.match_id=m.id AND c.match_version=m.version AND c.case_key=?))`,params:[mid,version,key]};}
function caseGate(c,condition='1',params=[]){return {sql:`${releaseSQL} AND EXISTS(SELECT 1 FROM ${joined} WHERE c.id=? AND c.version=? AND c.state=? AND (${liveCase}) AND (${condition}))`,params:[c.id,c.version,c.state,...params]};}
function insertCase(db,mid,cid,key,kind,actor,side,game,deductions,max,description,at){return stmt(db,`INSERT INTO oa_adjudications(id,match_id,match_version,case_key,kind,author_id,author_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,target_side,game_no,deductions_json,maximum_ban,description,state,version,created_at,updated_at) SELECT ?,m.id,m.version,?,?,?,?,${cap('a','id')},${cap('a','epoch')},${cap('b','id')},${cap('b','epoch')},?,?,?,?,?,'collecting',1,?,? FROM matches m WHERE m.id=?`,cid,key,kind,actor.id,actor.epoch,side,game,JSON.stringify(deductions),max,description,at,at,mid);}
// OA published timestamp is NOT official lock/communication proof. Record an internal
// timing candidate only when the current operation was initialized before the request,
// it has not started and the published OA schedule is still in the future.
const sourcePrestart=`m.published=1 AND m.scheduled_at>${DB_NOW} AND o.id IS NOT NULL AND o.retired_at IS NULL AND o.match_version=m.version AND (${operationSnapshotPredicate('o.snapshot_json','o.match_id')}) AND o.created_at<=${DB_NOW} AND o.started_at IS NULL AND EXISTS(SELECT 1 FROM oa_match_operation_events i WHERE i.operation_id=o.id AND i.match_id=m.id AND i.action='initialize' AND i.at=o.created_at) AND NOT EXISTS(SELECT 1 FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.match_id=m.id AND e.action='start_match')`;
function insertRequest(db,cid,side,actor,reason){return stmt(db,`INSERT INTO oa_forfeit_requests(case_id,side,actor_id,actor_epoch,requested_at,timing,operation_id,reason) SELECT c.id,?,?,?,${DB_NOW},CASE WHEN ${sourcePrestart} THEN 'oa_prestart' ELSE 'manual_review' END,CASE WHEN ${sourcePrestart} THEN o.id ELSE NULL END,? FROM ${joined} LEFT JOIN oa_match_operations o ON o.match_id=m.id AND o.match_version=m.version AND o.retired_at IS NULL WHERE c.id=?`,side,actor.id,actor.epoch,reason,cid);}
// In-transaction proof that a request's recorded operation identity is still valid
// and no actual start predates it. Uncertain/manual timings cannot yield a coded result.
// The D1 expression-depth cap is intentionally respected with separate audit
// proofs in the SAME atomic batch. One exact proof per required captain side;
// the main case guard checks request cardinality and version before these proofs.
const requestTimingValid=`r.timing='oa_prestart' AND r.requested_at<m.scheduled_at AND o.match_version=m.version AND o.retired_at IS NULL AND o.created_at<=r.requested_at AND EXISTS(SELECT 1 FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.match_id=m.id AND e.action='initialize' AND e.at=o.created_at) AND ((o.started_at IS NULL AND NOT EXISTS(SELECT 1 FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.match_id=m.id AND e.action='start_match')) OR (o.started_at>r.requested_at AND EXISTS(SELECT 1 FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.match_id=m.id AND e.action='start_match' AND e.at=o.started_at)))`;
function forfeitCondition(decision){if(decision==='manual_review')return {sql:'1',params:[]};const side=decision==='single_a'?'a':decision==='single_b'?'b':null,count=side?1:2;return {sql:`c.stage_format IN('swiss','knockout') AND m.published=1 AND (SELECT count(*) FROM oa_forfeit_requests r WHERE r.case_id=c.id)=?${side?` AND m.scheduled_at<=${DB_NOW} AND EXISTS(SELECT 1 FROM oa_forfeit_requests r WHERE r.case_id=c.id AND r.side=?)`:''}`,params:[count,...(side?[side]:[])]};}
function timingProofs(db,actor,c,decision,at){if(decision==='manual_review')return [];const sides=decision==='both'?['a','b']:[decision==='single_a'?'a':'b'];return sides.flatMap(side=>[guard(db,actor,'adjudication.timing_check_'+side,c.id,`EXISTS(SELECT 1 FROM oa_forfeit_requests r JOIN oa_adjudications c ON c.id=r.case_id JOIN matches m ON m.id=c.match_id JOIN oa_match_operations o ON o.id=r.operation_id AND o.match_id=m.id WHERE r.case_id=? AND r.side=? AND c.version=? AND (${requestTimingValid}))`,[c.id,side,c.version],at),guard(db,actor,'adjudication.roster_check_'+side,c.id,`EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.id=(SELECT r.operation_id FROM oa_forfeit_requests r WHERE r.case_id=? AND r.side=?) AND o.retired_at IS NULL AND ${operationSnapshotPredicate('o.snapshot_json','o.match_id')})`,[c.id,side],at)]);}
const publicRecommendation=r=>r?Object.fromEntries(Object.entries(r).filter(([k])=>k!=='reason')):null;
export async function adjudicationList(env,actor,matchId){
 const db=env.DB,mid=text(matchId,80),m=await getMatch(env,actor,mid),a=activePredicate(actor),can=await enabled(env);
 const rows=await all(db,`SELECT c.*,CASE WHEN ${liveCase} THEN 1 ELSE 0 END current_case,CASE WHEN ${currentInvestigator} THEN 1 ELSE 0 END current_investigator FROM ${joined} WHERE c.match_id=? AND ${a.sql} AND (?='chair' OR (m.published=1 AND m.version=c.match_version AND ((?='admin' AND ((m.referee_id=? AND m.referee_epoch=?) OR (c.investigator_id=? AND c.investigator_epoch=? AND ${currentInvestigator}))) OR (?='captain' AND ((m.team_a=? AND c.cap_a=? AND c.cap_a_epoch=?) OR (m.team_b=? AND c.cap_b=? AND c.cap_b_epoch=?)))))) ORDER BY c.created_at,c.id`,mid,...a.params,actor.role,actor.role,actor.id,actor.epoch,actor.id,actor.epoch,actor.role,actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.epoch);
 if(!access(actor,m)&&rows.length===0)denied(); const side=activeCaptainSide(actor,m),staff=actor.role==='chair'||assignedRef(actor,m);const cases=[];
 for(const c of rows){const judgeView=judge(actor,c)&&c.current_investigator===1,full=staff||judgeView;
  // ACL is enforced by the case query above; live session rechecked for every read.
  const reqs=await all(db,`SELECT side,actor_id,requested_at,timing,reason FROM oa_forfeit_requests WHERE case_id=? AND ${a.sql} AND EXISTS(SELECT 1 FROM oa_adjudications z JOIN matches mz ON mz.id=z.match_id WHERE z.id=? AND z.version=? AND (?='chair' OR (mz.version=z.match_version AND mz.published=1 AND ((?='admin' AND ((mz.referee_id=? AND mz.referee_epoch=?) OR (z.investigator_id=? AND z.investigator_epoch=?))) OR (?='captain' AND ((mz.team_a=? AND z.cap_a=? AND z.cap_a_epoch=?) OR (mz.team_b=? AND z.cap_b=? AND z.cap_b_epoch=?)))))))${full?'':' AND actor_id=?'}`,...[c.id,...a.params,c.id,c.version,actor.role,actor.role,actor.id,actor.epoch,actor.id,actor.epoch,actor.role,actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.epoch,...(full?[]:[actor.id])]);
  const own_request=side?reqs.find(x=>x.side===side)||null:null,rec=c.recommendation_json?JSON.parse(c.recommendation_json):null;
  let actions=[];if(can&&c.current_case===1){
   if(c.kind==='forfeit'&&side&&!own_request)actions.push('forfeit_request');
   if(c.kind==='penalty'&&side&&side!==c.target_side&&c.opponent_consent===null&&['collecting','assigned'].includes(c.state))actions.push('penalty_consent');
   if(actor.role==='chair'&&c.state==='collecting')actions.push('assign_investigator');
   if(judgeView&&c.state==='assigned')actions.push('recommend');
   if(actor.role==='chair'&&c.state==='recommended'&&c.current_investigator===1)actions.push('chair_approve');
  }
  const out={id:c.id,match_id:c.match_id,match_version:c.match_version,version:c.version,kind:c.kind,state:c.state,target_side:c.target_side,game_no:c.game_no,...(full?{author_id:c.author_id,investigator_id:c.investigator_id}:{}),stage_format:c.stage_format,maximum_ban:c.maximum_ban,opponent_consent:c.opponent_consent===null?null:!!c.opponent_consent,recommendation:full?rec:c.state==='approved'?publicRecommendation(rec):null,own_request,frozen:c.current_case!==1,actions};
  if(full){out.requests=reqs;out.deductions=JSON.parse(c.deductions_json);out.description=c.description;out.format_basis=c.format_basis;}
  cases.push(out);
 }
 const actions=can&&m.published===1&&m.valid_crew===1?[(side&&!cases.some(c=>c.kind==='forfeit'&&c.match_version===m.version))?'forfeit_request':null,assignedRef(actor,m)?'penalty_open':null].filter(Boolean):[];
 const formal=await formalRulingList(env,actor,mid,'adjudication');return {enabled:can,cases,actions,nonformal:true,formal};
}
async function newForfeit(env,actor,m,p,side,at){const db=env.DB,key='forfeit',cid=id(),reason=safe(p.reason,500);confirmed(p);const g=createGate(m.id,m.version,key);g.sql+=` AND EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND ${cap(side,'id')}=? AND ${cap(side,'epoch')}=?)`;g.params.push(m.id,actor.id,actor.epoch);
 await batch(db,[guard(db,actor,'adjudication.forfeit_request',cid,g.sql,g.params,at),insertCase(db,m.id,cid,key,'forfeit',actor,null,null,[],0,'',at),insertRequest(db,cid,side,actor,reason),event(db,cid,1,actor,'forfeit_request',at,{side})]);return {id:cid,version:1};}
async function openPenalty(env,actor,m,p,at){const db=env.DB;confirmed(p);if(!assignedRef(actor,m))denied();if(p.case_id!==undefined||p.version!==undefined)throw err('新建候选不可指定旧案版本。');if(!['a','b'].includes(p.target_side))throw err('请选择目标队伍。');const game=int(p.game_no,1,m.best_of),reason=safe(p.reason,500);if(!Array.isArray(p.deductions)||p.deductions.length<1||p.deductions.length>10)throw err('请逐项记录扣 Ban 依据。');const deductions=p.deductions.map(d=>{if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!['count','reason'].includes(k)))throw err('扣 Ban 项目格式不正确。');return {count:int(d.count,0,5),reason:safe(d.reason,180)};});const max=Math.max(...deductions.map(d=>d.count)),key=`penalty:${p.target_side}:${game}`,cid=id(),g=createGate(m.id,m.version,key);g.sql+=' AND EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND m.referee_id=? AND m.referee_epoch=? AND m.best_of>=?)';g.params.push(m.id,actor.id,actor.epoch,game);
 await batch(db,[guard(db,actor,'adjudication.penalty_open',cid,g.sql,g.params,at),insertCase(db,m.id,cid,key,'penalty',actor,p.target_side,game,deductions,max,reason,at),event(db,cid,1,actor,'penalty_open',at,{side:p.target_side,game_no:game,maximum_ban:max})]);return {id:cid,version:1};}
async function change(db,actor,c,action,condition,params,set,values,detail,at,extra=[],preChecks=[]){const g=caseGate(c,condition,params),v=c.version+1;await batch(db,[guard(db,actor,'adjudication.'+action,c.id,g.sql,g.params,at),...preChecks,stmt(db,`UPDATE oa_adjudications SET ${set},version=version+1,updated_at=? WHERE id=? AND version=?`,...values,at,c.id,c.version),...extra,event(db,c.id,v,actor,action,at,detail)]);return {id:c.id,version:v};}
export async function adjudicationAct(env,actor,payload){
 if(typeof payload?.action==='string'&&payload.action.startsWith('formal_'))return formalRulingAct(env,actor,payload);
 valid(payload);if(!await enabled(env))throw err('裁决候选功能尚未开放。',403);const db=env.DB,at=now(),mid=text(payload.match_id,80),m=await getMatch(env,actor,mid);if(m.published!==1)conflict('必须是已发布的内部赛程。');const side=activeCaptainSide(actor,m),action=payload.action;
 if(action==='penalty_open'){if(m.version!==int(payload.match_version,1,2147483646))conflict('赛程版本已变更，请核对新排期。');return openPenalty(env,actor,m,payload,at);}
 if(action==='forfeit_request'&&!payload.case_id){if(!side)denied();if(m.version!==int(payload.match_version,1,2147483646))conflict('赛程版本已变更，请核对新排期。');if(payload.version!==undefined&&payload.version!==null)throw err('新建候选不可指定旧版本。');return newForfeit(env,actor,m,payload,side,at);}
 const c=await loadCase(db,actor,mid,text(payload.case_id,80));if(!c||(!access(actor,m)&&!judge(actor,c)))denied();if(c.current_case!==1||c.match_version!==m.version||c.version!==int(payload.version,1,2147483646)||(payload.match_version!==undefined&&int(payload.match_version,1,2147483646)!==m.version))conflict();
 if(action==='forfeit_request'){
  if(!side||c.kind!=='forfeit')denied();if(env.OA_FORMAL_RULINGS_ENABLED==='1'&&await one(db,"SELECT 1 FROM oa_formal_rulings WHERE source_kind='adjudication' AND source_id=?",c.id))conflict('已签署正式裁决；后续异议须走正式申诉，不可重开原候选。');confirmed(payload);const reason=safe(payload.reason,500);const condition=`c.kind='forfeit' AND c.cap_${side}=? AND c.cap_${side}_epoch=? AND NOT EXISTS(SELECT 1 FROM oa_forfeit_requests r WHERE r.case_id=c.id AND r.side=?)`;
  // A second actual captain request reopens any candidate decision; old recommendation
  // remains immutable in events. No irreversible official result exists here.
  return change(db,actor,c,action,condition,[actor.id,actor.epoch,side],"state='collecting',investigator_id=NULL,investigator_epoch=NULL,stage_format=NULL,format_basis=NULL,recommendation_json=NULL",[],{side},at,[insertRequest(db,c.id,side,actor,reason)]);
 }
 if(action==='penalty_consent'){
  if(c.kind!=='penalty'||!side||side===c.target_side||!['collecting','assigned'].includes(c.state))denied();confirmed(payload);if(typeof payload.consent!=='boolean')throw err('请明确同意或不同意免罚。');const condition=`c.kind='penalty' AND c.target_side<>? AND c.cap_${side}=? AND c.cap_${side}_epoch=? AND c.opponent_consent IS NULL`;
  return change(db,actor,c,action,condition,[side,actor.id,actor.epoch],`opponent_consent=?,consent_by=?,consent_at=${DB_NOW}`,[payload.consent?1:0,actor.id],{consent:payload.consent},at);
 }
 if(action==='assign_investigator'){
  if(actor.role!=='chair'||actor.id===c.author_id||c.state!=='collecting')denied();confirmed(payload);const investigator=text(payload.investigator_id,80),format=c.kind==='forfeit'?payload.stage_format:null,basis=c.kind==='forfeit'?safe(payload.format_basis,180):null;
  if(c.kind==='forfeit'&&!['swiss','knockout'].includes(format))throw err('须明确记录赛段赛制，不从名称猜测。');
  const p=await one(db,`SELECT id,epoch FROM people WHERE id=? AND enabled=1 AND (role='admin' AND team_id IS NULL OR (role IN ('captain','member') AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=people.id) AND team_id IS NOT NULL AND team_id NOT IN (?,?)))`,investigator,m.team_a,m.team_b);if(!p)conflict('调查员不可用。');
  return change(db,actor,c,action,`EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.epoch=? AND ${independent})`,[p.id,p.epoch],"state='assigned',investigator_id=?,investigator_epoch=?,stage_format=?,format_basis=?",[p.id,p.epoch,format,basis],{investigator_id:p.id,stage_format:format,format_basis:basis},at);
 }
 if(action==='recommend'){
  if(c.state!=='assigned'||!judge(actor,c)||c.current_investigator!==1)denied();confirmed(payload);if(payload.conflict_free!==true)throw err('调查员须本人确认无利益冲突且未参与原处理。');const decision=payload.decision,reason=safe(payload.reason,500);let recommendation={decision,reason,nonformal:true},condition=currentInvestigator,params=[];
  if(c.kind==='forfeit'){
   if(!['manual_review','single_a','single_b','both'].includes(decision))throw err('弃权候选决定无效。');const g=forfeitCondition(decision);condition+=` AND (${g.sql})`;params.push(...g.params);
   if(decision==='both'){recommendation.candidate_score={a:0,b:0};recommendation.candidate_effect=c.stage_format==='swiss'?'both_loss':'both_eliminated';}
   else if(decision==='single_a'||decision==='single_b'){const win=Math.ceil(m.best_of/2);recommendation.candidate_score=decision==='single_a'?{a:0,b:win}:{a:win,b:0};recommendation.candidate_effect='single_forfeit';}
   else recommendation.candidate_effect='manual_review';
   recommendation.timing_note='仅 OA 内部时间证据，官方锁定与正式执行仍须另行确认。';
  }else{
   if(!['manual_review','no_punishment','max_ban','remission'].includes(decision))throw err('处罚候选决定无效。');
   if(decision==='remission')condition+=' AND c.opponent_consent=1 AND c.consent_by=CASE WHEN c.target_side=\'a\' THEN c.cap_b ELSE c.cap_a END';
   if(decision==='max_ban')recommendation.effective_ban=c.maximum_ban;else if(decision!=='manual_review')recommendation.effective_ban=0;
  }
  return change(db,actor,c,action,condition,params,"state='recommended',recommendation_json=?",[JSON.stringify(recommendation)],{recommendation,conflict_free:true},at,[],c.kind==='forfeit'?timingProofs(db,actor,c,decision,at):[]);
 }
 if(action==='chair_approve'){
  if(actor.role!=='chair'||actor.id===c.author_id||actor.id===c.investigator_id||c.state!=='recommended'||c.current_investigator!==1)denied();confirmed(payload);const recommendation=JSON.parse(c.recommendation_json);let condition=currentInvestigator,params=[];if(c.kind==='forfeit'){const g=forfeitCondition(recommendation.decision);condition+=` AND (${g.sql})`;params.push(...g.params);}else if(recommendation.decision==='remission')condition+=' AND c.opponent_consent=1 AND c.consent_by=CASE WHEN c.target_side=\'a\' THEN c.cap_b ELSE c.cap_a END';
  return change(db,actor,c,action,condition,params,"state='approved'",[],{recommendation},at,[],c.kind==='forfeit'?timingProofs(db,actor,c,recommendation.decision,at):[]);
 }
 throw err('未知裁决候选操作。');
}
