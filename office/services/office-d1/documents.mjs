// Standalone OA, document drafts and internal routing only. No external service,
// sanction execution, score updates, identity evidence or official clocks.
import {err, now, id as newId, text, int, all, one, stmt, batch, guard, internalEnabled, activePredicate, teamIdentifier, adminForMatch,seasonMatchSql} from './common.mjs';

// An immutable additive marker preserves the deployed canonical CHECK constraint
// and all existing role/recipient predicates. The marker in body is server-owned.
const extensions=Object.freeze({availability:'report',captain_change:'report',withdrawal:'report',forfeit_ruling:'forfeit',schedule_notice:'notice',case_notice:'violation',decision:'violation',result_notice:'notice',rules_notice:'notice'});
const captainKinds=new Set(['report','reschedule','forfeit','appeal','availability','captain_change','withdrawal','forfeit_ruling']);
const staffKinds=new Set(['briefing','checkin','duty','violation','notice','schedule_notice','case_notice','decision','result_notice','rules_notice']);
const directedStaff=new Set(['violation','case_notice','decision']);
const actualKind='COALESCE(dx.original_kind,d.kind)';
const docFields=`d.id,${actualKind} AS kind,d.title,d.match_id,d.match_version,d.team_id,d.state,d.author_id,d.reviewer_id,d.version,d.updated_at`;
const joined=`documents d JOIN matches m ON m.id=d.match_id JOIN people au ON au.id=d.author_id LEFT JOIN people rv ON rv.id=d.reviewer_id LEFT JOIN document_extensions dx ON dx.document_id=d.id`;
const captainSub=(side,field)=>`(SELECT cp.${field} FROM people cp WHERE cp.team_id=m.team_${side} AND cp.role='captain' AND cp.enabled=1)`;
const capSnapshot=`d.cap_a IS ${captainSub('a','id')} AND d.cap_a_epoch IS ${captainSub('a','epoch')} AND d.cap_b IS ${captainSub('b','id')} AND d.cap_b_epoch IS ${captainSub('b','epoch')}`;
const captainDocument="d.kind IN ('report','reschedule','forfeit','appeal')";
const staffDocument="d.kind IN ('briefing','checkin','duty','violation','notice')";
const authorCurrent=`au.enabled=1 AND au.epoch=d.author_epoch AND ((${captainDocument} AND au.role='captain' AND au.team_id=d.team_id AND d.team_id IN (m.team_a,m.team_b)) OR (${staffDocument} AND m.referee_id=au.id AND ${adminForMatch('au','m')} AND ((d.kind='violation' AND d.team_id IN (m.team_a,m.team_b)) OR (d.kind<>'violation' AND d.team_id IS NULL))))`;
const activeCrew=`EXISTS(SELECT 1 FROM people r WHERE r.id=m.referee_id AND r.epoch=m.referee_epoch AND ${adminForMatch('r','m')}) AND (m.director_id IS NULL OR EXISTS(SELECT 1 FROM people p WHERE p.id=m.director_id AND p.epoch=m.director_epoch AND ${adminForMatch('p','m')})) AND (m.commentator_id IS NULL OR EXISTS(SELECT 1 FROM people p WHERE p.id=m.commentator_id AND p.epoch=m.commentator_epoch AND ${adminForMatch('p','m')}))`;
const draftCurrent=`(${activeCrew}) AND m.version=d.match_version AND (${authorCurrent}) AND (${capSnapshot})`;
const ready=`m.published=1 AND (${draftCurrent}) AND d.cap_a IS NOT NULL AND d.cap_b IS NOT NULL AND d.cap_a<>d.cap_b`;
const reviewerBase=(alias)=>`${adminForMatch(alias,'m')} AND ${alias}.id<>d.author_id AND ${alias}.id IS NOT m.referee_id AND ${alias}.id IS NOT m.director_id AND ${alias}.id IS NOT m.commentator_id`;
const reviewerCurrent=`rv.id IS NOT NULL AND rv.epoch=d.reviewer_epoch AND (${reviewerBase('rv')})`;
const internalFlag=`EXISTS(SELECT 1 FROM release_control rc WHERE rc.singleton=1 AND rc.internal_enabled=1)`;
const pending=(id,version,state,condition='1',params=[])=>({sql:`EXISTS(SELECT 1 FROM ${joined} WHERE d.id=? AND d.version=? AND d.state=? AND (${condition}))`,params:[id,version,state,...params]});
function identifier(v,label='编号'){
  if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(v))throw err(`无效${label}`);return v;
}
function roleRequired(actor,roles){if(!actor||!roles.includes(actor.role))throw err('无权执行该操作',403);}
function safeText(v,max,required=true){
  if(v===undefined && !required)return '';
  const s=text(v,max,required);
  // Free-form text cannot be a PII detector; reject common identifier forms and
  // explicit contact fields. Forms are deliberately minimal and accept no files.
  if(/\d{10,}|\b[A-Z]{1,2}\d{6}\s*\(?[0-9A]\)?\b|\b[^\s@]+@[^\s@]+\.[^\s@]+\b|(?:学号|學號|student\s*(?:id|number)|\bUID\b|身份证号|電話|手机号|微信号|WeChat\s*ID)\s*[:：=]/iu.test(s))throw err('请勿填写学号、证件号、邮箱或联系方式');
  return s;
}
// Field-specific draft records; never effectuate proposed outcomes or clocks.
// Existing canonical drafts remain editable without a fields object.
const field=(label,type='line',required=false,max=180)=>Object.freeze({label,type,required,max});
const line=(label,required=false,max=180)=>field(label,'line',required,max);
const narrative=(label,required=false,max=700)=>field(label,'textarea',required,max);
const when=(label,required=false)=>field(label,'datetime',required,16);
const date=(label,required=false)=>field(label,'date',required,10);
const score=(label,required=false)=>field(label,'score',required,12);
const fieldSchemas=Object.freeze({
  availability:{period_start:date('双周收集期起始日',true),available_slots:narrative('本队可赛时段',true,1000),deadline_hkt:when('征集截止时间（留档）')},
  schedule_notice:{round_format:line('轮次与赛制',true),start_hkt:when('拟开赛时间',true),venue:line('场地及房间',true),exception_reason:narrative('重锁或例外原因')},
  case_notice:{case_reference:line('原案记录编号',true),notice_category:line('通知类别',true),request_basis:narrative('请求与依据',true),supplement:narrative('拟补充材料说明'),proposed_deadline_hkt:when('拟后续期限（仅记录）')},
  decision:{case_reference:line('原案记录编号',true),facts_basis:narrative('事实与依据',true),proposed_outcome:narrative('拟议处理结果',true),reasoning_reference:line('分析或依据编号'),next_step:narrative('后续程序说明'),affected_party_statement:narrative('受影响方陈述摘要')},
  result_notice:{original_score:score('原记录比分'),reported_score:score('拟公布或更正比分',true),basis:narrative('内部参考依据',true),correction_reason:narrative('更正理由')},
  rules_notice:{rule_version:line('规程版本',true),proposed_change:narrative('拟修订内容或裁定理由',true),effective_hkt:when('拟生效时间（仅记录）'),approval_reference:line('批准记录编号')},
  forfeit_ruling:{wait_start_hkt:when('等待开始时间',true),wait_end_hkt:when('等待结束时间',true),request:narrative('裁决申请事项',true),checkin_contact_reference:line('签到或联络记录编号')},
  captain_change:{channel:line('办理通道',true),reason:narrative('交接或联署事由',true),candidate_alias:line('候选选手公开昵称',true,40),effective_match:line('拟生效场次编号')},
  withdrawal:{reason:narrative('退赛原因',true),stage_status:line('当前赛段及排名状态',true),affected_matches:narrative('受影响场次编号')},
  report:{agreed_start_hkt:when('约定开赛时间'),match_format:line('比赛形式'),room_reference:line('比赛房间编号')},
  reschedule:{category:line('改期类别'),original_start_hkt:when('原开赛时间'),proposed_start_hkt:when('拟开赛时间'),reason:narrative('申请理由'),coordination_reference:line('沟通记录编号'),exception_reason:narrative('例外及补证说明')},
  forfeit:{scheduled_start_hkt:when('锁定开赛时间'),reason:narrative('弃权理由'),proposed_score:score('拟记录比分'),season_record:line('赛季累计情况')},
  appeal:{game_no:field('小局编号','game'),category:line('争议类别'),game_end_hkt:when('小局结束时间'),case_reference:line('正式文书编号'),incident_hkt:when('事发时间'),rule_reference:line('适用条款'),request:narrative('事实与诉求'),evidence_reference:line('非敏感依据编号'),correction_item:line('所涉更正项目')},
  briefing:{briefed_hkt:when('宣读时间'),room_reference:line('指定房间'),script_version:line('稿件版本'),match_format:line('赛制'),climax_rule:line('巅峰对决规则'),proposed_ban_slots:field('拟记录扣 Ban 数','ban'),proposed_side_selection:line('拟记录选边'),briefed_items:narrative('已宣读条款')},
  checkin:{room_reference:line('指定房间'),arrival_a_hkt:when('甲队实际到场时间'),arrival_b_hkt:when('乙队实际到场时间'),verification_result:line('核验结论（不含身份资料）'),lineup_aliases:narrative('双方公开参赛昵称',false,500),exceptions_reference:line('异常或值班记录编号')},
  violation:{incident:narrative('事件及事实'),rule_reference:line('适用条款'),proposed_level:line('拟议累计档位'),proposed_action:narrative('拟议处置'),recusal_reference:line('回避及替代记录编号'),proposed_start_hkt:when('拟执行开始（仅记录）'),proposed_end_hkt:when('拟执行结束（仅记录）')},
  duty:{duty_date:date('值班日期'),shift_reference:line('班次记录编号'),incident_record:narrative('事件及处理摘要'),lineup_aliases:narrative('参赛公开昵称',false,500),pause_reconnect_reset:narrative('暂停、掉线与重置摘要'),related_reference:line('关联文书编号')},notice:{}
});
function validDate(s){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);if(!m)return false;
  const [,y,mo,d]=m.map(Number);if(y<2000||y>2100||mo<1||mo>12||d<1||d>31)return false;
  const test=new Date(Date.UTC(y,mo-1,d));return test.getUTCFullYear()===y&&test.getUTCMonth()===mo-1&&test.getUTCDate()===d;
}
// crypto.randomUUID() may legitimately produce ten or more consecutive digits.
// Only a dedicated case-reference field can bypass that one free-text check,
// and only with a matching effective internal ruling proven by the write guard.
const numericInternalCaseRef=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)&&/\d{10,}/.test(v);
function normalizeField(raw,spec,key){
  if(spec.required&&(raw===undefined||raw===null||typeof raw==='string'&&!raw.trim()))throw err(spec.label+'为必填项');
  const trimmed=typeof raw==='string'?raw.trim():raw;const v=key==='case_reference'&&numericInternalCaseRef(trimmed)?text(raw,spec.max,spec.required).toLowerCase():safeText(raw,spec.max,spec.required);if(!v)return '';
  const fail=()=>{throw err(`${spec.label}格式不正确`);};
  if(spec.type==='date'&&!validDate(v))fail();
  if(spec.type==='datetime'&&(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)||!validDate(v.slice(0,10))))fail();
  if(spec.type==='game'&&!/^[1-7]$/.test(v))fail();
  if(spec.type==='ban'&&!/^[0-5]$/.test(v))fail();
  if(spec.type==='score'){const m=/^([0-4])\s*[:：-]\s*([0-4])$/.exec(v);if(!m)fail();return `${m[1]}:${m[2]}`;}
  if(spec.type==='line'&&/[\r\n]/.test(v))fail();return v;
}
function validateBody(body,kind){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['summary','details','reference','fields'].includes(k)))throw err('文书仅接受摘要、细节、非个人资料编号及本类结构字段');
  const result={summary:safeText(body.summary,500),details:safeText(body.details,2000,false),reference:safeText(body.reference,180,false)};
  const schema=fieldSchemas[kind],isExtension=Object.hasOwn(extensions,kind);
  if(body.fields!==undefined||isExtension){
    const input=body.fields;if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(schema,k)))throw err('请填写本类文书要求的结构字段；不得添加个人身份或证据原件');
    const fields={};for(const [key,spec] of Object.entries(schema)){
      if(spec.required||Object.hasOwn(input,key)){const v=normalizeField(input[key],spec,key);if(v)fields[key]=v;}
    }
    if(kind==='forfeit_ruling'&&fields.wait_end_hkt<fields.wait_start_hkt)throw err('等待结束时间不得早于开始时间');
    if(kind==='violation'&&fields.proposed_start_hkt&&fields.proposed_end_hkt&&fields.proposed_end_hkt<fields.proposed_start_hkt)throw err('拟结束时间不得早于拟开始时间');
    result.fields=fields;
  }
  if(isExtension)result._extensionKind=kind;
  return result;
}
function validateSave(actor,payload){
  roleRequired(actor,['admin','captain']);
  const kind=payload.kind,match=identifier(payload.match_id,'场次'),title=safeText(payload.title,100);
  let team=payload.team_id==null||payload.team_id===''?null:teamIdentifier(payload.team_id);
  if(actor.role==='captain'){
    if(!captainKinds.has(kind)||!actor.team_id||(team!==null&&team!==actor.team_id))throw err('只能为本队起草申请',403);
    team=actor.team_id;
  }else{
    if(!staffKinds.has(kind))throw err('只能起草获派赛事文书',403);
    if(directedStaff.has(kind)){if(!team)throw err('本类文书须指定本场队伍');}
    else if(team!==null)throw err('共同赛事文书不得指定单队');
  }
  const canonical=Object.hasOwn(extensions,kind)?extensions[kind]:kind,body=validateBody(payload.body,kind);
  return {kind,canonical,isExtension:canonical!==kind,match,title,body:JSON.stringify(body),team,internalCaseReference:numericInternalCaseRef(body.fields?.case_reference)?body.fields.case_reference:null};
}
// Mutable gates always check the actor's live session in audit guard() and
// the exact row predicates below in the same transaction as the writes.
export async function documentSave(env,actor,payload={}){
  const db=env.DB,{kind,canonical,isExtension,match,title,body,team,internalCaseReference}=validateSave(actor,payload),at=now();
  if(internalCaseReference&&env.OA_FORMAL_RULINGS_ENABLED!=='1')throw err('无法核对内部裁决编号。',409);
  const referenceGuard=internalCaseReference?` AND EXISTS(SELECT 1 FROM oa_formal_rulings fr JOIN oa_formal_ruling_events fe ON fe.ruling_id=fr.id AND fe.action='effective' WHERE fr.id=? AND fr.match_id=m.id AND fr.match_version=m.version AND fr.source_kind<>'staff')`:'';
  const referenceParams=internalCaseReference?[internalCaseReference]:[];
  if(payload.id!==undefined&&payload.id!==null&&payload.id!==''){
    const id=identifier(payload.id,'文书'),version=int(payload.version,1,2147483646);
    const matchVersion=payload.match_version===undefined?null:int(payload.match_version,1,Number.MAX_SAFE_INTEGER);
    const gate=pending(id,version,'draft',`(${draftCurrent}) AND (${seasonMatchSql(env)}) AND (? IS NULL OR d.match_version=?) AND ((?='admin') OR m.published=1) AND d.author_id=? AND d.author_epoch=? AND d.kind=? AND ${actualKind}=? AND d.match_id=? AND d.team_id IS ?${referenceGuard}`,[matchVersion,matchVersion,actor.role,actor.id,actor.epoch,canonical,kind,match,team,...referenceParams]);
    await batch(db,[guard(db,actor,'document.save',id,gate.sql,gate.params,at),stmt(db,`UPDATE documents SET title=?,body=?,review_reason=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND state='draft'`,title,body,at,id,version)]);
    return {id,version:version+1};
  }
  if(payload.version!==undefined&&payload.version!==null)throw err('新建草稿不能携带旧版本');
  const id=newId(),matchVersion=int(payload.match_version,1,Number.MAX_SAFE_INTEGER);
  const scope=actor.role==='captain'?{sql:'m.published=1 AND ? IN (m.team_a,m.team_b)',params:[team]}:{sql:`m.referee_id=? AND (? IS NULL OR ? IN (m.team_a,m.team_b))`,params:[actor.id,team,team]};
  const gate=`EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND m.version=? AND (${activeCrew}) AND (${seasonMatchSql(env)}) AND ${scope.sql}${referenceGuard})`;
  const statements=[guard(db,actor,'document.create',id,gate,[match,matchVersion,...scope.params,...referenceParams],at),stmt(db,`INSERT INTO documents(id,kind,title,match_id,team_id,match_version,author_id,author_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,state,version,body,created_at,updated_at)
    SELECT ?,?,?,m.id,?,m.version,?,?,${captainSub('a','id')},${captainSub('a','epoch')},${captainSub('b','id')},${captainSub('b','epoch')},'draft',1,?,?,? FROM matches m WHERE m.id=?`,id,canonical,title,team,actor.id,actor.epoch,body,at,at,match)];
  if(isExtension)statements.push(stmt(db,'INSERT INTO document_extensions(document_id,original_kind) VALUES(?,?)',id,kind));
  await batch(db,statements);
  return {id,version:1};
}

// Read scope is repeated on every query, including secondary receipt/audit
// reads. A trusted actor from authenticate() is never itself the ACL.
function liveRead(actor){
  if(!actor?.session_hash||!actor.id)return {sql:'0',params:[]};
  return activePredicate(actor);
}
function visible(actor,env){
  const live=liveRead(actor);let access='0',params=[];
  switch(actor?.role){
    case 'chair':access='1';break;
    case 'admin':access=`((d.author_id=? AND d.author_epoch=? AND (${staffDocument}) AND (${authorCurrent})) OR (d.reviewer_id=? AND d.reviewer_epoch=? AND (${reviewerCurrent})))`;params=[actor.id,actor.epoch,actor.id,actor.epoch];break;
    case 'captain':access=`m.published=1 AND d.kind<>'duty' AND (d.team_id IS NULL OR d.team_id=m.team_a OR d.team_id=m.team_b) AND ((d.author_id=? AND d.author_epoch=? AND d.team_id=? AND (${captainDocument}) AND (${authorCurrent})) OR (d.state='sent' AND (d.team_id IS NULL OR d.team_id=?) AND ? IN (m.team_a,m.team_b) AND ((d.cap_a=? AND d.cap_a_epoch=? AND m.team_a=?) OR (d.cap_b=? AND d.cap_b_epoch=? AND m.team_b=?)) AND EXISTS(SELECT 1 FROM receipts r WHERE r.doc_id=d.id AND r.doc_version=d.version AND r.recipient_id=? AND r.team_id=?)))`;params=[actor.id,actor.epoch,actor.team_id,actor.team_id,actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.team_id];break;
  }
  return {sql:`(${live.sql}) AND (${access}) AND (${seasonMatchSql(env)})`,params:[...live.params,...params]};
}
export async function documentList(env,actor){
  const v=visible(actor,env),fields=actor.role==='captain'?docFields.replace(',d.reviewer_id',''):docFields;
  return all(env.DB,`SELECT ${fields} FROM ${joined} WHERE ${v.sql} ORDER BY d.updated_at DESC,d.id LIMIT 250`,...v.params);
}
function legalActions(row,actor,enabled,ackPending){
  const actions=[];
  const authorIdentity=row.author_id===actor.id&&(actor.role==='admin'?staffKinds.has(row.kind):actor.role==='captain'&&captainKinds.has(row.kind));
  if(row.state==='draft'&&row.current===1&&authorIdentity)actions.push('edit');
  if(!enabled||row.ready!==1)return actions;
  const distinctChair=actor.role==='chair'&&actor.id!==row.author_id&&actor.id!==row.reviewer_id;
  switch(row.state){
    case 'draft':if(authorIdentity)actions.push('submit');break;
    case 'submitted':if(distinctChair)actions.push('assign_review');break;
    case 'review_assigned':if(actor.role==='admin'&&row.reviewer_id===actor.id&&row.valid_review===1)actions.push('review_accept','review_return');break;
    case 'reviewed':if(distinctChair&&row.valid_review===1)actions.push('approve');break;
    case 'approved':if(row.kind!=='duty'&&distinctChair&&row.valid_review===1)actions.push('send');break;
    case 'sent':if(row.kind!=='duty'&&actor.role==='captain'&&ackPending&&row.valid_review===1)actions.push('ack');break;
  }
  return actions;
}
export async function documentDetail(env,actor,rawId){
  const db=env.DB,id=identifier(rawId,'文书'),v=visible(actor,env);
  const row=await one(db,`SELECT ${docFields},d.body,d.review_reason,d.created_at,CASE WHEN ${draftCurrent} THEN 1 ELSE 0 END AS current,CASE WHEN ${ready} THEN 1 ELSE 0 END AS ready,CASE WHEN ${reviewerCurrent} THEN 1 ELSE 0 END AS valid_review FROM ${joined} WHERE d.id=? AND ${v.sql}`,id,...v.params);
  if(!row)throw err('文书不存在或无权查阅',404);
  const onlyOwn=actor.role==='captain';
  const receipts=await all(db,`SELECT r.doc_version,r.recipient_id,r.recipient_id AS user_id,r.team_id,r.sent_at,r.acked_at FROM ${joined} JOIN receipts r ON r.doc_id=d.id AND r.doc_version=d.version WHERE d.id=? AND ${v.sql}${onlyOwn?' AND r.recipient_id=?':''} ORDER BY r.team_id`,id,...v.params,...(onlyOwn?[actor.id]:[]));
  const audit=await all(db,`SELECT a.action,a.at,COALESCE(p.alias,'系统') AS actor_alias FROM ${joined} JOIN audit a ON a.target=d.id AND a.action LIKE 'document.%' LEFT JOIN people p ON p.id=a.actor_id WHERE d.id=? AND ${v.sql}${onlyOwn?" AND (a.actor_id=? OR a.action='document.send')":''} ORDER BY a.at,a.id LIMIT 100`,id,...v.params,...(onlyOwn?[actor.id]:[]));
  const enabled=await internalEnabled(env);
  const actions=legalActions(row,actor,enabled,receipts.some(r=>r.recipient_id===actor.id&&r.acked_at===null));
  const {current:_,ready:__,valid_review:___,body,review_reason,...document}=row;
  try{document.body=JSON.parse(body);delete document.body._extensionKind;}catch{throw err('文书内容异常，请联系管理员',503);}
  // Review return reasons are only shown to process participants, never to a
  // recipient who was not the document author.
  if(onlyOwn)delete document.reviewer_id;
  if(!onlyOwn||(document.author_id===actor.id&&document.state==='draft'&&review_reason))document.review_reason=review_reason;
  return {document,receipts,audit,actions};
}

export async function documentAct(env,actor,payload={}){
  const db=env.DB,id=identifier(payload.id,'文书'),version=int(payload.version,1,2147483646),action=payload.action,at=now();
  if(!await internalEnabled(env))throw err('内部流转尚未开放；可继续保存草稿',403);
  if(!['submit','assign_review','review_accept','review_return','approve','send','ack'].includes(action))throw err('未知文书操作');
  if(payload.confirmed!==true)throw err('请先勾选本人确认。');
  let state,next,domain=`(${ready}) AND ${internalFlag} AND (${seasonMatchSql(env)})`,params=[],set='review_reason=review_reason',values=[];
  switch(action){
    case 'submit':
      roleRequired(actor,['admin','captain']);state='draft';next='submitted';domain+=` AND d.author_id=? AND d.author_epoch=? AND (${actor.role==='captain'?captainDocument:staffDocument})`;params.push(actor.id,actor.epoch);
      set='review_reason=NULL,reviewer_id=NULL,reviewer_epoch=NULL';break;
    case 'assign_review': {
      roleRequired(actor,['chair']);state='submitted';next='review_assigned';const reviewer=identifier(payload.reviewer_id,'复核员');
      domain+=` AND d.author_id<>? AND ?<>? AND EXISTS(SELECT 1 FROM people candidate WHERE candidate.id=? AND (${reviewerBase('candidate')}))`;
      params.push(actor.id,reviewer,actor.id,reviewer);set='reviewer_id=?,reviewer_epoch=(SELECT epoch FROM people WHERE id=?),review_reason=NULL';values.push(reviewer,reviewer);break;
    }
    case 'review_accept':case 'review_return':
      roleRequired(actor,['admin']);state='review_assigned';next=action==='review_accept'?'reviewed':'draft';domain+=` AND (${reviewerCurrent}) AND d.reviewer_id=? AND d.reviewer_epoch=?`;params.push(actor.id,actor.epoch);
      if(action==='review_return'){set='reviewer_id=NULL,reviewer_epoch=NULL,review_reason=?';values.push(safeText(payload.reason,500));}
      else set='review_reason=NULL';break;
    case 'approve':case 'send':
      roleRequired(actor,['chair']);state=action==='approve'?'reviewed':'approved';next=action==='approve'?'approved':'sent';domain+=` AND (${reviewerCurrent}) AND d.author_id<>? AND d.reviewer_id<>?`;params.push(actor.id,actor.id);
      if(action==='send')domain+=" AND d.kind<>'duty'"+' AND NOT EXISTS(SELECT 1 FROM receipts prior WHERE prior.doc_id=d.id)';
      break;
    case 'ack': {
      roleRequired(actor,['captain']);
      const exact=`(${seasonMatchSql(env)}) AND d.kind<>'duty' AND (d.team_id IS NULL OR d.team_id=?) AND (${ready}) AND ${internalFlag} AND (${reviewerCurrent}) AND ((d.cap_a=? AND d.cap_a_epoch=? AND m.team_a=?) OR (d.cap_b=? AND d.cap_b_epoch=? AND m.team_b=?)) AND EXISTS(SELECT 1 FROM receipts r WHERE r.doc_id=d.id AND r.doc_version=d.version AND r.recipient_id=? AND r.team_id=? AND r.acked_at IS NULL)`;
      const gate=pending(id,version,'sent',exact,[actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.epoch,actor.team_id,actor.id,actor.team_id]);
      await batch(db,[guard(db,actor,'document.ack',id,gate.sql,gate.params,at),stmt(db,'UPDATE receipts SET acked_at=? WHERE doc_id=? AND doc_version=? AND recipient_id=? AND team_id=? AND acked_at IS NULL',at,id,version,actor.id,actor.team_id)]);
      return {id,version};
    }
  }
  const gate=pending(id,version,state,domain,params),nextVersion=version+1;
  const statements=[guard(db,actor,`document.${action}`,id,gate.sql,gate.params,at),stmt(db,`UPDATE documents SET state=?,version=version+1,updated_at=?,${set} WHERE id=? AND version=? AND state=?`,next,at,...values,id,version,state)];
  if(action==='send'){
    // Snapshot-based immutable destinations; callers cannot supply recipients.
    statements.push(stmt(db,`INSERT INTO receipts(doc_id,doc_version,recipient_id,team_id,sent_at)
      SELECT d.id,d.version,d.cap_a,m.team_a,? FROM documents d JOIN matches m ON m.id=d.match_id WHERE d.id=? AND d.version=? AND d.state='sent' AND d.kind<>'duty' AND m.published=1 AND (d.team_id IS NULL OR d.team_id=m.team_a)
      UNION ALL SELECT d.id,d.version,d.cap_b,m.team_b,? FROM documents d JOIN matches m ON m.id=d.match_id WHERE d.id=? AND d.version=? AND d.state='sent' AND d.kind<>'duty' AND m.published=1 AND (d.team_id IS NULL OR d.team_id=m.team_b)`,at,id,nextVersion,at,id,nextVersion));
  }
  await batch(db,statements);return {id,version:nextVersion};
}
