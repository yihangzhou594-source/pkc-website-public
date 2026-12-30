import {all,one,stmt,batch,guard,err,id,now,text,privateText,int,activePredicate,adminForMatch,seasonMatchSql,internalEnabled} from './common.mjs';

import {operationSnapshotPredicate} from './operations.mjs';

const reject=(msg='状态、权限或证据已变更，请重新核对。',status=409)=>{throw err(msg,status);};
const proofText=(v,max=500)=>{const s=privateText(v,max);if(/\d{10,}|https?:|(?:学号|微信号|身份证号|手机号|证件号|UID)\s*[:：=]/iu.test(s))throw err('仅填写去标识化事实与非敏感证据编号。');return s;};
const cfg="EXISTS(SELECT 1 FROM release_control WHERE singleton=1 AND internal_enabled=1)";
const current=(env)=>`m.published=1 AND (${seasonMatchSql(env)})`;
const phase=kind=>`EXISTS(SELECT 1 FROM oa_phase2_control WHERE singleton=1 AND ${kind==='staff'?'staff_cases_enabled':'adjudication_enabled'}=1)`;
const staffIndependent=(a='p')=>`${adminForMatch(a,'m')} AND ${a}.id<>s.reporter_id AND ${a}.id<>s.subject_id AND ${a}.id IS NOT m.referee_id AND ${a}.id IS NOT m.director_id AND ${a}.id IS NOT m.commentator_id`;
const matchIndependent=(a='p')=>`${adminForMatch(a,'m')} AND ${a}.id<>c.author_id AND ${a}.id IS NOT m.referee_id AND ${a}.id IS NOT m.director_id AND ${a}.id IS NOT m.commentator_id`;
const cap=(side,field)=>`(SELECT p.${field} FROM people p WHERE p.team_id=m.team_${side} AND p.role='captain' AND p.enabled=1)`;
const frozenCaps=`r.cap_a IS ${cap('a','id')} AND r.cap_a_epoch IS ${cap('a','epoch')} AND r.cap_b IS ${cap('b','id')} AND r.cap_b_epoch IS ${cap('b','epoch')}`;
const currentAuth=(env)=>`(${current(env)}) AND m.version=r.match_version AND (${cfg}) AND EXISTS(SELECT 1 FROM people p WHERE p.id=r.authority_id AND p.epoch=r.authority_epoch AND p.enabled=1 AND (p.role='chair' OR ${adminForMatch('p','m')})) AND EXISTS(SELECT 1 FROM people p WHERE p.id=r.reviewer_id AND p.epoch=r.reviewer_epoch AND ${adminForMatch('p','m')}) AND ((r.source_kind='staff' AND EXISTS(SELECT 1 FROM people p WHERE p.id=r.subject_id AND p.epoch=r.subject_epoch AND p.enabled=1)) OR (r.source_kind<>'staff' AND ${frozenCaps}))`;
const has=(action)=>`EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='${action}')`;
const latest=`NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events e ON e.ruling_id=z.id AND e.action='effective' WHERE z.supersedes_id=r.id)`;
const isResult=e=>['double_forfeit','single_forfeit','correction','continuation'].includes(e.type);
// Candidate approval records time proof; the same current roster/operation identity
// must still hold at signing and effect. Separate guards keep D1 expression depth
// below its limit, within the same atomic transaction as the decision.
const forfeitProofs=(db,actor,rid,sourceId,effect,at)=>!['single_forfeit','double_forfeit'].includes(effect.type)?[]:(effect.type==='double_forfeit'?['a','b']:[effect.winner_side==='a'?'b':'a']).map(side=>guard(db,actor,'formal_ruling.forfeit_snapshot_'+side,rid,`EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.id=(SELECT r.operation_id FROM oa_forfeit_requests r WHERE r.case_id=? AND r.side=? AND r.timing='oa_prestart') AND o.retired_at IS NULL AND ${operationSnapshotPredicate('o.snapshot_json','o.match_id')})`,[sourceId,side],at));

const allowed={formal_issue:['source_kind','source_id','source_version','basis','reason','conflict_free','effect','supersedes_id'],formal_deliver:['ruling_id','recipient','delivery_reference','delivered_at'],formal_effective:['ruling_id','conflict_free'],formal_ack:['ruling_id'],formal_appeal:['ruling_id','reason','basis'],formal_appeal_resolved:['ruling_id','resolution_ruling_id']};
function validate(p){if(!p||!Object.hasOwn(allowed,p.action)||p.confirmed!==true||Object.keys(p).some(k=>!['action','match_id','match_version','confirmed',...allowed[p.action]].includes(k)))throw err('请确认办理事项及允许的字段。');}
async function enabled(env,kind){if(env.OA_FORMAL_RULINGS_ENABLED!=='1'||env[kind==='staff'?'OA_STAFF_CASES_ENABLED':'OA_ADJUDICATION_ENABLED']!=='1'||!await internalEnabled(env))return false;try{return !!await one(env.DB,`SELECT 1 WHERE ${phase(kind)} AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_formal_rulings') AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_formal_ruling_events')`);}catch{return false;}}
const ev=(db,r,a,action,at,details={})=>stmt(db,'INSERT INTO oa_formal_ruling_events(ruling_id,action,actor_id,at,details_json) VALUES(?,?,?,?,?)',r,action,a.id,at,JSON.stringify(details));
function sourceEffect(c,m){const rec=JSON.parse(c.recommendation_json||'{}');if(rec.decision==='manual_review')reject('时间或规程依据尚不足；须走正式文书人工裁决，不可推算比分。');
 if(c.kind==='forfeit'){
  if(rec.decision==='both')return {type:'double_forfeit',score:{a:0,b:0},winner_side:null,standings_effect:c.stage_format==='swiss'?'both_loss':'both_eliminated',stage_format:c.stage_format};
  if(['single_a','single_b'].includes(rec.decision)){const w=rec.decision==='single_a'?'b':'a',win=Math.ceil(m.best_of/2);return {type:'single_forfeit',score:{a:w==='a'?win:0,b:w==='b'?win:0},winner_side:w,standings_effect:'single_forfeit',stage_format:c.stage_format};}
 }else if(['max_ban','remission','no_punishment'].includes(rec.decision)){
  const n=rec.decision==='max_ban'?c.maximum_ban:0;
  // The rules only authorize 0/3/5. Unspecified counts do not become official.
  if(![0,3,5].includes(n))reject('扣 Ban 档位须依据正式条款人工核对。');
  return {type:'ban',target_side:c.target_side,game_no:c.game_no,effective_ban:n,deductions:JSON.parse(c.deductions_json),decision:rec.decision};
 }
 reject('不支持无结构化依据的正式裁决。');
}
function correctionEffect(raw,op,m){
 if(!raw||typeof raw!=='object'||!['correction','continuation'].includes(raw.type)||Object.keys(raw).some(k=>!['type','operation_id','operation_version','games'].includes(k)))throw err('更正仅接受指定现场记录、版本和逐局胜方。');
 if(!op||op.id!==raw.operation_id||op.version!==raw.operation_version||op.match_version!==m.version||op.retired_at)reject('现场记录已变更。');
 const state=JSON.parse(op.state_json);if(state.phase!=='complete'&&state.phase!=='between_games')reject('尚在进行或记录不完整；先暂停并完成事实核验。');
 const prior=state.completed_games||[];if(!Array.isArray(raw.games)||raw.games.length!==prior.length||!prior.length)reject('只可更正已经发生的小局，不得删减、添加或虚构小局。');
 let score={a:0,b:0};const games=raw.games.map((g,i)=>{if(!g||Object.keys(g).some(k=>!['number','winner_side'].includes(k))||g.number!==prior[i].number||!['a','b'].includes(g.winner_side))throw err('小局编号及胜方必须与既有记录逐项对应。');score[g.winner_side]++;return {number:g.number,winner_side:g.winner_side};});
 const needed=Math.ceil(m.best_of/2);if(games.length>m.best_of||score.a>needed||score.b>needed)reject('比分不符合已公布 BO。');
 for(let i=0,a=0,b=0;i<games.length;i++){games[i].winner_side==='a'?a++:b++;if(i<games.length-1&&(a===needed||b===needed))reject('更正后提前达到胜局数；须人工复核后续小局效力。');}
 const winner=score.a===needed?'a':score.b===needed?'b':null;
 if((raw.type==='continuation')!==(winner===null))reject('双方均未达到胜局要求才可进入续赛。');
 if(games.every((g,i)=>g.winner_side===prior[i].winner_side))reject('未发生小局比分更正。');
 return {type:raw.type,operation_id:op.id,operation_version:op.version,games,score,winner_side:winner,original_games:prior.map(g=>({number:g.number,winner_side:g.winner_side})),standings_effect:winner?'corrected_result':'suspend_until_final'};
}
function recipient(r,a){if(a.role==='captain'&&a.id===r.cap_a&&a.epoch===r.cap_a_epoch)return 'a';if(a.role==='captain'&&a.id===r.cap_b&&a.epoch===r.cap_b_epoch)return 'b';if(r.source_kind==='staff'&&a.id===r.subject_id&&a.epoch===r.subject_epoch)return 'subject';return null;}
const authority=(r,a)=>a.id===r.authority_id&&a.epoch===r.authority_epoch&&['chair','admin'].includes(a.role);
const reviewable=(r,a)=>a.id===r.reviewer_id&&a.epoch===r.reviewer_epoch&&a.role==='admin';
async function matchRead(env,a,mid){const p=activePredicate(a);return one(env.DB,`SELECT m.* FROM matches m WHERE m.id=? AND (${current(env)}) AND ${p.sql}`,mid,...p.params);}
async function issue(env,a,p,m){const db=env.DB,kind=p.source_kind,v=int(p.source_version,1,2147483646),sid=text(p.source_id,80),rules=proofText(p.basis,240),reason=proofText(p.reason),at=now(),rid=id();
 if(!['adjudication','staff','document'].includes(kind)||!await enabled(env,kind)||p.conflict_free!==true)reject('需开启功能并本人确认无利益冲突。',403);
 let check,params,reviewer,reviewEpoch,ca=null,cb=null,cae=null,cbe=null,sub=null,se=null,effect,parent=null;
 if(kind==='adjudication'){
  if(a.role!=='chair'||p.effect!==undefined||p.supersedes_id!==undefined)reject('仅主席可将已批准候选转入正式文书。',403);
  const c=await one(db,'SELECT * FROM oa_adjudications WHERE id=? AND match_id=? AND match_version=? AND version=? AND state=\'approved\'',sid,m.id,m.version,v);
  if(!c||a.id===c.author_id||a.id===c.investigator_id||!c.investigator_id)reject();
  reviewer=c.investigator_id;reviewEpoch=c.investigator_epoch;ca=c.cap_a;cae=c.cap_a_epoch;cb=c.cap_b;cbe=c.cap_b_epoch;effect=sourceEffect(c,m);
  check=`EXISTS(SELECT 1 FROM oa_adjudications c JOIN matches m ON m.id=c.match_id JOIN people p ON p.id=c.investigator_id WHERE c.id=? AND c.version=? AND c.match_version=m.version AND m.id=? AND c.state='approved' AND (${current(env)}) AND p.epoch=c.investigator_epoch AND (${matchIndependent()}) AND c.cap_a IS ${cap('a','id')} AND c.cap_a_epoch IS ${cap('a','epoch')} AND c.cap_b IS ${cap('b','id')} AND c.cap_b_epoch IS ${cap('b','epoch')} AND c.author_id<>? AND c.investigator_id<>? AND EXISTS(SELECT 1 FROM people au WHERE au.id=c.author_id AND au.enabled=1 AND au.epoch=c.author_epoch) AND EXISTS(SELECT 1 FROM oa_adjudication_events e WHERE e.case_id=c.id AND e.version=c.version AND e.action='chair_approve' AND e.actor_id=?))`;
  params=[sid,v,m.id,a.id,a.id,a.id];
  if(effect.type==='ban'){
   const op=await one(db,'SELECT id,version,state_json FROM oa_match_operations WHERE match_id=? AND match_version=? AND retired_at IS NULL',m.id,m.version);
   if(op){const state=JSON.parse(op.state_json);if(state.completed_games.some(g=>g.number===effect.game_no)||state.game?.number===effect.game_no)reject('该小局已经开始或结束；不得倒算已执行扣 Ban。');}
   check+=` AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=? AND o.match_version=? AND o.retired_at IS NULL AND (json_extract(o.state_json,'$.game.number')=? OR EXISTS(SELECT 1 FROM json_each(o.state_json,'$.completed_games') g WHERE json_extract(g.value,'$.number')=?)))`;params.push(m.id,m.version,effect.game_no,effect.game_no);
  }
 }else if(kind==='staff'){
  const s=await one(db,'SELECT * FROM oa_staff_cases WHERE id=? AND match_id=? AND match_version=? AND version=? AND state=\'recommended\'',sid,m.id,m.version,v);
  if(!s||!s.investigator_id||a.id===s.subject_id||a.id===s.reporter_id||p.effect!==undefined||p.supersedes_id!==undefined)reject();
  if(s.chair_involved?(a.role!=='admin'||a.id!==s.investigator_id||a.epoch!==s.investigator_epoch):(a.role!=='chair'||a.id===s.investigator_id))reject('涉主席案件仅独立调查员可决定，主席不可批准本人案件。',403);
  if(!['no_action','warning_candidate','role_suspension_candidate','committee_removal_candidate'].includes(s.recommendation))reject('无明确处理建议，维持人工审查。');
  reviewer=s.investigator_id;reviewEpoch=s.investigator_epoch;sub=s.subject_id;se=s.subject_epoch;effect={type:'staff_disposition',decision:s.recommendation.replace('_candidate',''),manual_execution:s.recommendation!=='no_action',scope:'staff'};
  check=`EXISTS(SELECT 1 FROM oa_staff_cases s JOIN matches m ON m.id=s.match_id JOIN people p ON p.id=s.investigator_id JOIN people q ON q.id=s.subject_id WHERE s.id=? AND s.version=? AND s.match_version=m.version AND m.id=? AND s.state='recommended' AND (${current(env)}) AND p.epoch=s.investigator_epoch AND (${staffIndependent()}) AND q.enabled=1 AND q.epoch=s.subject_epoch AND s.reporter_id<>? AND s.subject_id<>? AND ((s.chair_involved=1 AND s.investigator_id=?) OR (s.chair_involved=0 AND ?='chair')))`;
  params=[sid,v,m.id,a.id,a.id,a.id,a.role];
 }else{
  if(a.role!=='chair'||!p.effect)reject('更正须由主席基于独立审核、已送达的裁决文书登记。',403);
  const d=await one(db,`SELECT d.* FROM documents d JOIN document_extensions x ON x.document_id=d.id WHERE d.id=? AND d.match_id=? AND d.match_version=? AND d.version=? AND d.state='sent' AND x.original_kind='decision'`,sid,m.id,m.version,v);
  if(!d||d.author_id===a.id||d.reviewer_id===a.id||!d.reviewer_id)reject('缺少已经独立审核、批准和送达的裁决文书。');reviewer=d.reviewer_id;reviewEpoch=d.reviewer_epoch;ca=d.cap_a;cae=d.cap_a_epoch;cb=d.cap_b;cbe=d.cap_b_epoch;
  const op=await one(db,'SELECT * FROM oa_match_operations WHERE match_id=? AND match_version=? AND retired_at IS NULL',m.id,m.version);
  if(p.effect.type==='double_forfeit'){
   const x=p.effect;if(Object.keys(x).some(k=>!['type','stage_format','timing_basis','stage_basis'].includes(k))||!['swiss','knockout','other_points'].includes(x.stage_format)||p.supersedes_id)throw err('请选择正式公布赛制和双弃权事实，不得更正正式弃权。');
   const timing_basis=proofText(x.timing_basis,500),stage_basis=proofText(x.stage_basis,240);
   if(op&&JSON.parse(op.state_json).completed_games.length)reject('已有实际小局；须人工核对规程，不得将其抹除为双弃权。');
   effect={type:'double_forfeit',score:{a:0,b:0},winner_side:null,stage_format:x.stage_format,standings_effect:x.stage_format==='swiss'?'both_loss':x.stage_format==='knockout'?'both_eliminated':'no_win_points',timing_basis,stage_basis};
  }else if(p.effect.type==='appeal_resolution'){
   const x=p.effect;if(Object.keys(x).some(k=>!['type','resolution_of_id','decision'].includes(k))||!['upheld','dismissed'].includes(x.decision)||p.supersedes_id)throw err('只可记录不改变原裁决的申诉决定，请使用独立审核文书。');
   const resolution_of_id=text(x.resolution_of_id,80),prior=await one(db,`SELECT r.* FROM oa_formal_rulings r WHERE r.id=? AND r.match_id=? AND r.match_version=? AND r.source_kind<>'staff' AND ${has('effective')} AND (${has('appeal_a')} OR ${has('appeal_b')}) AND NOT ${has('appeal_resolved')}`,resolution_of_id,m.id,m.version);
   if(!prior||prior.reviewer_id===reviewer||prior.authority_id===reviewer||JSON.parse(d.body)?.fields?.case_reference!==resolution_of_id)reject('须另行指定未参与原裁决的独立审核员，文书引用原裁决编号。');
   effect={type:'appeal_resolution',resolution_of_id,decision:x.decision};
  }else effect=correctionEffect(p.effect,op,m);
  if(p.supersedes_id){parent=text(p.supersedes_id,80);const r=await one(db,`SELECT r.* FROM oa_formal_rulings r WHERE r.id=? AND r.match_id=? AND r.match_version=? AND ${has('effective')} AND (${latest})`,parent,m.id,m.version);if(!r||!['correction','continuation'].includes(JSON.parse(r.effect_json).type))reject('正式弃权不得通过一般更正撤销；更正仅追加当前有效比分更正记录。');}
  if(parent&&JSON.parse(d.body)?.fields?.case_reference!==parent)reject('更正文书需引用被更正的正式裁决编号。');
  check=`EXISTS(SELECT 1 FROM documents d JOIN document_extensions x ON x.document_id=d.id JOIN matches m ON m.id=d.match_id JOIN people p ON p.id=d.reviewer_id WHERE d.id=? AND d.version=? AND d.match_version=m.version AND m.id=? AND d.state='sent' AND x.original_kind='decision' AND (${current(env)}) AND p.epoch=d.reviewer_epoch AND ${adminForMatch('p','m')} AND p.id<>d.author_id AND p.id IS NOT m.referee_id AND p.id IS NOT m.director_id AND p.id IS NOT m.commentator_id AND d.author_id<>? AND d.reviewer_id<>? AND d.cap_a IS ${cap('a','id')} AND d.cap_a_epoch IS ${cap('a','epoch')} AND d.cap_b IS ${cap('b','id')} AND d.cap_b_epoch IS ${cap('b','epoch')} AND EXISTS(SELECT 1 FROM receipts q WHERE q.doc_id=d.id AND q.doc_version=d.version))`;
  params=[sid,v,m.id,a.id,a.id];
  if(['correction','continuation'].includes(effect.type)){check+=" AND EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.id=? AND o.match_id=? AND o.match_version=? AND o.version=? AND o.retired_at IS NULL)";params.push(op.id,m.id,m.version,op.version);}else if(effect.type==='double_forfeit'){check+=" AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=? AND o.match_version=? AND o.retired_at IS NULL AND (json_array_length(o.state_json,'$.completed_games')>0 OR json_extract(o.state_json,'$.game.number') IS NOT NULL))";params.push(m.id,m.version);}
  if(effect.type==='appeal_resolution'){check+=` AND EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.id=? AND r.match_id=? AND r.match_version=? AND r.source_kind<>'staff' AND r.reviewer_id<>? AND r.authority_id<>? AND ${has('effective')} AND (${has('appeal_a')} OR ${has('appeal_b')}) AND NOT ${has('appeal_resolved')}) AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z WHERE json_extract(z.effect_json,'$.type')='appeal_resolution' AND json_extract(z.effect_json,'$.resolution_of_id')=?)`;params.push(effect.resolution_of_id,m.id,m.version,reviewer,reviewer,effect.resolution_of_id);}
 }
 // No competing outcome for the same current match. Penalty and staff dispositions are independent.
 if(['double_forfeit','single_forfeit'].includes(effect.type)){check+=" AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=? AND o.match_version=? AND o.retired_at IS NULL AND (json_array_length(o.state_json,'$.completed_games')>0 OR json_extract(o.state_json,'$.game.number') IS NOT NULL))";params.push(m.id,m.version);}
 if(isResult(effect)){check+=` AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.match_id=? AND r.match_version=? AND json_extract(r.effect_json,'$.type') IN('double_forfeit','single_forfeit','correction','continuation') AND (${latest}) AND r.id IS NOT ?)`;params.push(m.id,m.version,parent);}
 if(parent){check+=` AND EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.id=? AND ${has('effective')} AND (${latest})) AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z WHERE z.supersedes_id=?)`;params.push(parent,parent);}
 await batch(db,[guard(db,a,'formal_ruling.issue',rid,`${cfg} AND ${phase(kind)} AND (${check})`,params,at),...(kind==='adjudication'?forfeitProofs(db,a,rid,sid,effect,at):[]),
 stmt(db,'INSERT INTO oa_formal_rulings(id,match_id,match_version,source_kind,source_id,source_version,supersedes_id,effect_json,authority_id,authority_epoch,reviewer_id,reviewer_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,subject_id,subject_epoch,basis,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',rid,m.id,m.version,kind,sid,v,parent,JSON.stringify(effect),a.id,a.epoch,reviewer,reviewEpoch,ca,cae,cb,cbe,sub,se,rules,reason,at),ev(db,rid,a,'issued',at,{source_kind:kind,source_id:sid,source_version:v})]);return {id:rid,effect};
}
export async function formalRulingAct(env,a,p){validate(p);const mid=text(p.match_id,80),m=await matchRead(env,a,mid);if(!m)reject('无权访问或本届场次不可用。',403);if(m.version!==int(p.match_version,1,2147483646))reject();if(p.action==='formal_issue')return issue(env,a,p,m);
 const db=env.DB,r=await one(db,`SELECT r.*,CASE WHEN ${currentAuth(env)} THEN 1 ELSE 0 END current FROM oa_formal_rulings r JOIN matches m ON m.id=r.match_id WHERE r.id=? AND m.id=?`,text(p.ruling_id,80),mid);if(!r||!await enabled(env,r.source_kind)||!r.current)reject();
 const events=await all(db,'SELECT action FROM oa_formal_ruling_events WHERE ruling_id=?',r.id),done=new Set(events.map(e=>e.action)),who=recipient(r,a),at=now();let action,detail={},extra='1',args=[];
 if(p.action==='formal_deliver'){if(!authority(r,a))reject('仅正式裁决签署人记录实际送达。',403);const target=p.recipient;if(!(r.source_kind==='staff'?['subject']:['a','b']).includes(target))throw err('送达对象无效。');action='delivered_'+target;const timestamp=text(p.delivered_at,32);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(timestamp)||!Number.isFinite(Date.parse(timestamp))||Date.parse(timestamp)>Date.parse(at)||Math.floor(Date.parse(timestamp)/1000)<Math.floor(Date.parse(r.created_at)/1000))throw err('实际送达时间须在正式签署之后且不晚于当前。');detail={delivery_reference:proofText(p.delivery_reference,240),delivered_at:new Date(timestamp).toISOString(),delivered_precision:'second',delivery_status:'recorded_actual_delivery_not_external_send'};}
 else if(p.action==='formal_effective'){if(!authority(r,a)||p.conflict_free!==true)reject('仅签署人再确认无利益冲突后生效。',403);action='effective';extra=r.source_kind==='staff'?has('delivered_subject'):`${has('delivered_a')} AND ${has('delivered_b')}`;if(isResult(JSON.parse(r.effect_json)))extra+=` AND (${latest})`;detail={authority_confirmed:true};}
 else if(p.action==='formal_ack'||p.action==='formal_appeal'){if(!who||!done.has('delivered_'+who))reject('尚未记录本人送达或无权操作。',403);action=(p.action==='formal_ack'?'ack_':'appeal_')+who;extra=has('delivered_'+who);if(p.action==='formal_appeal'){if(!done.has('effective'))reject('正式生效后按规程申诉；未生效意见通过既有文书流程提交。');detail={reason:proofText(p.reason),basis:proofText(p.basis,240),status:'received_only_not_admitted_or_suspended'};extra+=` AND ${has('effective')}`;}}
 else if(p.action==='formal_appeal_resolved'){if(!authority(r,a))reject('无正式决策权限。',403);const resolution=text(p.resolution_ruling_id,80);action='appeal_resolved';extra=`(${has('appeal_a')} OR ${has('appeal_b')} OR ${has('appeal_subject')}) AND EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events e ON e.ruling_id=z.id AND e.action='effective' WHERE z.id=? AND (z.supersedes_id=r.id OR (json_extract(z.effect_json,'$.type')='appeal_resolution' AND json_extract(z.effect_json,'$.resolution_of_id')=r.id)))`;args=[resolution];detail={resolution_ruling_id:resolution};}
 if(!action||done.has(action))reject('已记录或不支持该操作。');
 // Ensure captured candidate/doc still matches at the moment of effect. The record
 // itself is immutable; later candidate reopening cannot silently execute stale results.
 if(action==='effective'){
  const e=JSON.parse(r.effect_json);
  if(r.source_kind==='adjudication')extra+=` AND EXISTS(SELECT 1 FROM oa_adjudications c WHERE c.id=r.source_id AND c.version=r.source_version AND c.state='approved')`;
  if(r.source_kind==='staff')extra+=` AND EXISTS(SELECT 1 FROM oa_staff_cases s WHERE s.id=r.source_id AND s.version=r.source_version AND s.state='recommended' AND s.subject_id=r.subject_id AND s.investigator_id=r.reviewer_id AND ((s.chair_involved=1 AND s.investigator_id=r.authority_id) OR s.chair_involved=0))`;
  if(r.source_kind==='document'){extra+=" AND EXISTS(SELECT 1 FROM documents d WHERE d.id=r.source_id AND d.version=r.source_version AND d.state='sent')";if(e.type==='double_forfeit')extra+=" AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=r.match_id AND o.match_version=r.match_version AND o.retired_at IS NULL AND (json_array_length(o.state_json,'$.completed_games')>0 OR json_extract(o.state_json,'$.game.number') IS NOT NULL))";else if(['correction','continuation'].includes(e.type)){extra+=" AND EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.id=? AND o.match_version=r.match_version AND o.version=? AND o.retired_at IS NULL)";args.push(e.operation_id,e.operation_version);}}
  if(['double_forfeit','single_forfeit'].includes(e.type))extra+=" AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=r.match_id AND o.match_version=r.match_version AND o.retired_at IS NULL AND (json_array_length(o.state_json,'$.completed_games')>0 OR json_extract(o.state_json,'$.game.number') IS NOT NULL))";
  if(e.type==='ban'){extra+=` AND NOT EXISTS(SELECT 1 FROM oa_match_operations o WHERE o.match_id=r.match_id AND o.match_version=r.match_version AND o.retired_at IS NULL AND (json_extract(o.state_json,'$.game.number')=? OR EXISTS(SELECT 1 FROM json_each(o.state_json,'$.completed_games') g WHERE json_extract(g.value,'$.number')=?)))`;args.push(e.game_no,e.game_no);}
 }
 await batch(db,[guard(db,a,'formal_ruling.'+action,r.id,`${phase(r.source_kind)} AND EXISTS(SELECT 1 FROM oa_formal_rulings r JOIN matches m ON m.id=r.match_id WHERE r.id=? AND (${currentAuth(env)}) AND (${extra}))`,[r.id,...args],at),...(action==='effective'&&r.source_kind==='adjudication'?forfeitProofs(db,a,r.id,r.source_id,JSON.parse(r.effect_json),at):[]),ev(db,r.id,a,action,at,detail)]);return {id:r.id,action};
}
export async function formalRulingList(env,a,mid,kind){if(!await enabled(env,kind))return {enabled:false,rulings:[]};const m=await matchRead(env,a,mid);if(!m)reject('无权访问。',403);const db=env.DB,p=activePredicate(a);
 const rows=await all(db,`SELECT r.*,CASE WHEN ${currentAuth(env)} THEN 1 ELSE 0 END current FROM oa_formal_rulings r JOIN matches m ON m.id=r.match_id WHERE m.id=? AND (${current(env)}) AND ${p.sql} AND ${kind==='staff'?"r.source_kind='staff'":"r.source_kind<>'staff'"} ORDER BY r.created_at,r.id`,mid,...p.params);
 const rulings=[];for(const r of rows){const isAuthority=authority(r,a),isReviewer=reviewable(r,a),who=recipient(r,a);if(!isAuthority&&!isReviewer&&!who)continue;
 const events=await all(db,'SELECT action,at,details_json FROM oa_formal_ruling_events WHERE ruling_id=? ORDER BY at,action',r.id);const done=new Set(events.map(e=>e.action));if(who&&!isAuthority&&!isReviewer&&!done.has('delivered_'+who))continue;
 const actions=[];if(r.current){if(isAuthority){for(const x of r.source_kind==='staff'?['subject']:['a','b'])if(!done.has('delivered_'+x))actions.push('formal_deliver_'+x);if(!done.has('effective')&&(r.source_kind==='staff'?done.has('delivered_subject'):done.has('delivered_a')&&done.has('delivered_b')))actions.push('formal_effective');if([...done].some(x=>x.startsWith('appeal_')&&x!=='appeal_resolved')&&!done.has('appeal_resolved'))actions.push('formal_appeal_resolved');}
 if(who&&done.has('delivered_'+who)){if(!done.has('ack_'+who))actions.push('formal_ack');if(done.has('effective')&&!done.has('appeal_'+who))actions.push('formal_appeal');}}
 rulings.push({id:r.id,source_kind:r.source_kind,source_id:r.source_id,source_version:r.source_version,supersedes_id:r.supersedes_id,effect:JSON.parse(r.effect_json),basis:r.basis,reason:r.reason,state:done.has('effective')?'effective':'issued',events:events.filter(e=>isAuthority||isReviewer||e.action==='effective'||e.action==='issued'||e.action.endsWith('_'+who)).map(e=>({action:e.action,at:e.at,...(e.action.startsWith('delivered_')?{delivered_at:JSON.parse(e.details_json).delivered_at}: {})})),actions,frozen:!r.current});
 }
 return {enabled:true,rulings};
}
