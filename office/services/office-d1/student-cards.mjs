import {all,batch,digest,err,guard,id,isAdminSQL,activePredicate,one,stmt,token,validUuid} from './common.mjs';
import {deliverCardResults} from './card-result-delivery.mjs';
import {withdrawnCardCases} from './card-withdrawals.mjs';
import {boundedCardBody,cleanPng,maxCardBytes} from './card-png.mjs';

const prefix='spring27/cards/';
const minute=60000;
const after=(time,ms)=>new Date(Date.parse(time)+ms).toISOString();
const metaHeaders={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; sandbox"};

export async function cardMaintenanceHealthy(env,at=new Date().toISOString()){
 if(!env.DB)return false;
 try{
  const row=await one(env.DB,'SELECT pending,incident_since,last_verified_at FROM oa_card_operations_health WHERE singleton=1');
  const age=Date.parse(at)-Date.parse(row?.last_verified_at||'');
  return row?.pending===0&&!row.incident_since&&Number.isFinite(age)&&age>=-60000&&age<=12*minute;
 }catch{return false;}
}
export function cardService({env,authority,clock=()=>new Date().toISOString(),acceptFixture,maintenanceOnly=false}){
 const {DB:db,CARD_BUCKET:bucket}=env;
 if(!db||!bucket||(maintenanceOnly?env.OA_CARD_ERASE_ENABLED!=='1':env.OA_CARD_ENABLED!=='1'))throw err('学生证功能未启用。',503);
 const scopedOn=env.OA_CARD_SCOPED_QUALIFICATION_ENABLED==='1';
 const workflowOn=env.OA_CARD_REVIEW_WORKFLOW_ENABLED==='1'&&env.OA_CARD_REVIEW_DETAILS_ENABLED==='1'&&env.OA_CARD_RESULT_DELIVERY_ENABLED==='1';
 const audit=(caseId,actor,action,at=clock())=>stmt(db,
  'INSERT INTO oa_card_audit(id,case_id,actor_id,action,at) VALUES(?,?,?,?,?)',id(),caseId,actor,action,at);
 const get=caseId=>one(db,'SELECT * FROM oa_card_file WHERE id=?',caseId);
 const scope=()=>one(db,'SELECT * FROM oa_card_scope WHERE singleton=1');
 const find=async caseId=>{
  if(!validUuid(caseId))throw err('未找到申请。',404);
  const item=await get(caseId);
  if(!item)throw err('未找到申请。',404);
  return item;
 };
 const changed=res=>res.meta?.changes===1;
 async function open(){
  const state=await scope();
  if(!state||clock()>=state.delete_at)throw err('证件接收或查阅已结束。',403);
  return state;
 }
 function checkProof(proof,state){
  if(!validUuid(proof?.subject)||proof?.season!==state.jurisdiction||!Number.isSafeInteger(proof.version)||proof.version<1||
   proof.picsVersion!==state.pics_version||proof.cardVersion!==state.card_version||proof.picsAccepted!==true||proof.cardAccepted!==true||
   proof.available!==true)throw err('请先确认本版证件用途及个人资料声明。',403);
 }
 async function ownProof(request){
  const state=await open(),proof=await authority.applicant(request);
  checkProof(proof,state);
  return proof;
 }
 function exact(item,proof){
  return item.applicant===proof.subject&&item.application_version===proof.version&&
   item.pics_version===proof.picsVersion&&item.card_version===proof.cardVersion;
 }
 async function retire(item,action){
  const at=clock();
  await batch(db,[stmt(db,`UPDATE oa_card_file SET state='retired',status_at=?,next_clear_at=?
      WHERE id=? AND state IN('reserved','uploading','ready')`,at,at,item.id),audit(item.id,item.applicant,action,at)]);
 }
 async function requireMaintenance(){
  if(env.OA_CARD_HEALTH_REQUIRED==='1'&&!await cardMaintenanceHealthy(env,clock()))
   throw err('学生证自动清理服务暂不可用，请稍后再上传。',503);
 }
 async function reserve(request){
  const proof=await ownProof(request),at=clock();
  await requireMaintenance();
  if(!/^[0-9a-f]{64}$/.test(env.OA_CARD_LEDGER_KEY||''))throw err('证件任务授权尚未配置。',503);
  const applicantHash=await digest(env.OA_CARD_LEDGER_KEY+'|spring-applicant|'+proof.subject);
  const applicationHash=await digest(env.OA_CARD_LEDGER_KEY+'|spring-version|'+proof.subject+'|'+proof.version);
  const count=await one(db,'SELECT count(*) n FROM oa_card_upload_claim WHERE applicant_hash=? AND issued_at>?',applicantHash,after(at,-60*minute));
  if(count.n>=4)throw err('操作过于频繁，请稍后再试。',429);
  const existing=await one(db,`SELECT * FROM oa_card_file WHERE applicant=? AND application_version=?`,proof.subject,proof.version);
  if(existing)throw err('当前申请已有证件任务，请查看状态或重新提交新版申请。',409);
  const caseId=id(),nonce=token(),key=prefix+id()+'.png',expires=after(at,5*minute);
  await batch(db,[
   stmt(db,'INSERT INTO oa_card_upload_claim(application_hash,applicant_hash,issued_at) VALUES(?,?,?)',applicationHash,applicantHash,at),
   stmt(db,`INSERT INTO oa_card_file(id,applicant,application_version,pics_version,card_version,
       nonce_hash,object_key,state,expires_at,status_at,next_clear_at) VALUES(?,?,?,?,?,?,?,'reserved',?,?,?)`,
    caseId,proof.subject,proof.version,proof.picsVersion,proof.cardVersion,await digest(nonce),key,expires,at,expires),
   audit(caseId,proof.subject,'upload_reserved',at)
  ]);
  return {caseId,nonce,expires};
 }
 async function upload(request,caseId,nonce,input=async request=>request){
  const proof=await ownProof(request);await requireMaintenance();const item=await find(caseId);
  if(!exact(item,proof)||item.state!=='reserved'||item.expires_at<=clock()||typeof nonce!=='string'||!/^[a-f0-9]{64}$/.test(nonce)||
      item.nonce_hash!==await digest(nonce))throw err('证件上传凭据已失效。',409);
  const initial=clock();
  const claim=await stmt(db,`UPDATE oa_card_file SET state='uploading',nonce_hash=NULL,status_at=?,next_clear_at=?
   WHERE id=? AND state='reserved' AND nonce_hash=? AND expires_at>?`,initial,after(initial,15*minute),caseId,item.nonce_hash,initial).run();
  if(!changed(claim))throw err('证件上传凭据已失效。',409);
  let storageAttempted=false;
  try{
   await audit(caseId,proof.subject,'upload_started').run();
   const raw=await boundedCardBody(await input(request));
   if(acceptFixture&&!await acceptFixture(raw))throw err('本机演练只接受指定合成证件。',400);
   const bytes=await cleanPng(raw);
   if(!exact(item,await ownProof(request)))throw err('申请已变更，请刷新。',409);
   await requireMaintenance();
   storageAttempted=true;
   const wrote=await bucket.put(item.object_key,bytes,{
    onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/png',cacheControl:'no-store'}
   });
   if(!wrote)throw err('证件任务状态已变更。',409);
   const verified=await bucket.head(item.object_key);
   if(!verified||verified.size!==bytes.length||!exact(item,await ownProof(request)))throw err('证件写入未确认。',409);
   const finish=clock();
   const marked=await stmt(db,`UPDATE oa_card_file SET state='ready',status_at=?,next_clear_at=?,byte_count=?
    WHERE id=? AND state='uploading' AND EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1 AND delete_at>?)`,
    finish,(await open()).delete_at,bytes.length,caseId,finish).run();
   if(!changed(marked))throw err('证件任务已失效。',409);
   await audit(caseId,proof.subject,'upload_stored').run();
   return {caseId,state:'ready'};
  }catch(error){
   await retire(item,storageAttempted?'upload_cleanup_required':'upload_rejected').catch(()=>{});
   throw error;
  }
 }
 // Self-preview is not reviewer access and creates no reviewer read proof.
 // Use only the current authenticated applicant and version, never a caller-supplied key or case ID.
 async function selfPreview(request,version){
  if(!Number.isSafeInteger(version)||version<1||version>2147483647)throw err('申请版本无效。',400);
  async function current(){
   const proof=await ownProof(request);
   if(proof.version!==version)throw err('申请已变更，请刷新。',409);
   const item=await one(db,"SELECT * FROM oa_card_file WHERE applicant=? AND application_version=? AND state='ready' AND decision IS NULL",proof.subject,version);
   if(!item||!exact(item,proof))throw err('当前证件不可预览。',404);
   return {item,proof};
  }
  const first=await current();
  const object=await bucket.get(first.item.object_key);
  if(!object||object.size!==first.item.byte_count||object.size<1||object.size>maxCardBytes||object.httpMetadata?.contentType!=='image/png')throw err('当前证件不可预览。',404);
  const bytes=await object.arrayBuffer();
  const latest=await current();
  if(latest.item.id!==first.item.id||latest.item.object_key!==first.item.object_key||latest.item.byte_count!==bytes.byteLength)throw err('申请已变更，请刷新。',409);
  const at=clock();
  const record=await stmt(db,`INSERT INTO oa_card_audit(id,case_id,actor_id,action,at)
   SELECT ?,f.id,NULL,'self_preview_returned',?
   FROM oa_card_file f JOIN oa_card_scope s ON s.singleton=1
   WHERE f.id=? AND f.applicant=? AND f.application_version=? AND f.pics_version=? AND f.card_version=?
    AND f.object_key=? AND f.byte_count=? AND f.state='ready' AND f.decision IS NULL AND s.delete_at>?
    AND s.delete_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND s.pics_version=f.pics_version AND s.card_version=f.card_version`,
   id(),at,latest.item.id,latest.proof.subject,version,latest.proof.picsVersion,latest.proof.cardVersion,latest.item.object_key,bytes.byteLength,at).run();
  if(!changed(record))throw err('当前证件不可预览。',404);
  return new Response(bytes,{headers:{...metaHeaders,'Content-Type':'image/png','Content-Disposition':'inline; filename="student-card.png"'}});
 }
 async function reviewer(request,caseId,recordedOnly=false){
  const state=await open(),a=await authority.reviewer(request);
  const chair=a?.role==='chair'&&a.team_id===null&&env.OA_CARD_CHAIR_REVIEW_ENABLED==='1';
  if(a?.role!=='admin'&&!chair)throw err('没有证件核验授权。',403);
  const roleScope=chair?"p.role='chair' AND p.team_id IS NULL":isAdminSQL('p')+' AND o.person_id IS NOT NULL';
  const active=activePredicate(a);
  const allowed=await one(db,`SELECT p.external_subject subject,COALESCE(o.revision,0) grant_revision FROM people p
   LEFT JOIN oa_card_operator o ON o.person_id=p.id AND o.enabled=1 AND o.person_epoch=p.epoch
   WHERE p.id=? AND p.enabled=1 AND p.epoch=? AND p.version=? AND ${roleScope} AND p.external_provider='hkul-main'
   AND NOT EXISTS(SELECT 1 FROM oa_card_recusal x WHERE x.person_id=p.id AND x.case_id=?) AND ${active.sql}`,a.id,a.epoch,a.version,validUuid(caseId)?caseId:null,...active.params);
  // Authenticate and verify the reviewer grant before inspecting a case's existence.
  if(!allowed?.subject||a.subject!==allowed.subject)throw err('没有证件核验授权。',403);
  const item=await find(caseId);
  if(item.state!=='ready')throw err('证件已不可用。',404);
  if(allowed.subject===item.applicant)throw err('没有证件核验授权。',403);
  if(recordedOnly===true)return {a:{...a,grant_revision:allowed.grant_revision},item};
  if(recordedOnly==='bundle'&&item.decision){
   if(item.pics_version!==state.pics_version||item.card_version!==state.card_version)throw err('原同意版本已变化，历史证件不可查阅。',409);
   return {a:{...a,grant_revision:allowed.grant_revision},item};
  }
  const current=await authority.current(item.applicant);
  if(current&& !exact(item,current))throw err('申请版本已变化，请刷新核验队列。',409);
  try{checkProof(current,state);}catch{throw err('该申请当前不可查阅（资格核验状态、期限或原同意已变化），请刷新队列核对；无需仅因本提示要求选手重传证件。',403);}
  return {a:{...a,grant_revision:allowed.grant_revision},item};
 }
 async function read(request,caseId){
  const first=await reviewer(request,caseId);
  await batch(db,[guard(db,first.a,'card.read.authorised',caseId),audit(caseId,first.a.id,'read_authorised')]);
  try{
   const {item}=await reviewer(request,caseId);
   const object=await bucket.get(item.object_key);
   if(!object||object.size!==item.byte_count)throw err('证件暂时无法读取。',503);
   const bytes=await object.arrayBuffer();
   const latest=await reviewer(request,caseId);
   if(latest.a.grant_revision!==first.a.grant_revision||latest.a.version!==first.a.version||latest.a.epoch!==first.a.epoch)throw err('授权已变更，请重新查阅。',409);
   const at=clock();
   await batch(db,[guard(db,latest.a,'card.read.returned',caseId,
    `EXISTS(SELECT 1 FROM oa_card_file f JOIN oa_card_scope s ON s.singleton=1
       WHERE f.id=? AND f.state='ready' AND s.delete_at>?)
      AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?)
      AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,
    [caseId,at,latest.a.id,caseId,latest.a.role,latest.a.id,latest.a.epoch,latest.a.grant_revision]),
    stmt(db,`INSERT INTO oa_card_read_proof VALUES(?,?,?,?,?,?) ON CONFLICT(case_id,actor_id) DO UPDATE SET
    person_epoch=excluded.person_epoch,person_version=excluded.person_version,grant_revision=excluded.grant_revision,read_at=excluded.read_at`,
    caseId,latest.a.id,latest.a.epoch,latest.a.version,latest.a.grant_revision,at),
    audit(caseId,latest.a.id,'read_returned',at)]);
   return new Response(bytes,{headers:{...metaHeaders,'Content-Type':'image/png','Content-Disposition':'inline; filename="student-card.png"'}});
  }catch(error){await audit(caseId,first.a.id,'read_failed').run().catch(()=>{});throw error;}
 }
 async function historicalBundle(request,caseId,first){
  if(env.OA_CARD_HISTORICAL_REVIEW_ENABLED!=='1'||typeof authority.historyDetails!=='function')throw err('历史证件只读查阅尚未启用。',404);
  const {item}=first,readDetails=()=>authority.historyDetails(item.applicant,item.application_version,item.pics_version,item.card_version,item.decision);
  const validate=v=>{const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
   if(!v||Object.keys(v).length!==9||v.subject!==item.applicant||v.season!=='2027-spring'||v.version!==item.application_version||v.picsVersion!==item.pics_version||v.cardVersion!==item.card_version||
   typeof v.name!=='string'||!v.name.trim()||v.name.length>120||/[<>\u0000-\u001f\u007f]/.test(v.name)||typeof v.uid!=='string'||!/^\d{10}$/.test(v.uid)||!date(v.from)||!date(v.to)||v.from>v.to)throw err('原申请资料未能核实。',409);return v;};
  const v=validate(await readDetails());
  const object=await bucket.get(item.object_key);if(!object||object.size!==item.byte_count)throw err('证件暂时无法读取。',503);
  const bytes=await object.arrayBuffer();
  const [latest,verified]=await Promise.all([reviewer(request,caseId,'bundle'),readDetails()]),a=latest.a,at=clock();
  const final=validate(verified);
  if(['name','uid','from','to'].some(k=>v[k]!==final[k])||a.grant_revision!==first.a.grant_revision||a.version!==first.a.version||a.epoch!==first.a.epoch||
    ['applicant','application_version','pics_version','card_version','decision','object_key','byte_count'].some(k=>latest.item[k]!==item[k]))throw err('授权或申请版本已变更。',409);
  // Historical disclosure has its own audit, never records a fresh read proof
  // and never records a decision, approval, result delivery or expiry change.
  await batch(db,[guard(db,a,'card.history.returned',caseId,`EXISTS(SELECT 1 FROM oa_card_file f JOIN oa_card_scope s ON s.singleton=1 AND s.delete_at>? AND s.pics_version=f.pics_version AND s.card_version=f.card_version WHERE f.id=? AND f.state='ready' AND f.applicant=? AND f.application_version=? AND f.pics_version=? AND f.card_version=? AND f.decision=? AND f.object_key=? AND f.byte_count=?) AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?) AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,
   [at,caseId,item.applicant,item.application_version,item.pics_version,item.card_version,item.decision,item.object_key,item.byte_count,a.id,caseId,a.role,a.id,a.epoch,a.grant_revision]),audit(caseId,a.id,'history_read_returned',at),audit(caseId,a.id,'history_details_returned',at)]);
  const output=new FormData();output.append('metadata',JSON.stringify({caseId,application_version:v.version,name:v.name,uid:v.uid,from:v.from,to:v.to}));output.append('card',new Blob([bytes],{type:'image/png'}),'student-card.png');
  return new Response(output,{headers:metaHeaders});
 }
 async function reviewBundle(request,caseId){
  if(!workflowOn||typeof authority.details!=='function')throw err('连续核验尚未启用。',404);
  const first=await reviewer(request,caseId,'bundle'),item=first.item;
  if(item.decision)return historicalBundle(request,caseId,first);
  const [bytes,v]=await Promise.all([(async()=>{const object=await bucket.get(item.object_key);if(!object||object.size!==item.byte_count)throw err('证件暂时无法读取。',503);return object.arrayBuffer();})(),authority.details(item.applicant,item.application_version,item.pics_version,item.card_version)]);
  const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  if(!v||Object.keys(v).length!==9||v.subject!==item.applicant||v.season!=='2027-spring'||v.version!==item.application_version||v.picsVersion!==item.pics_version||v.cardVersion!==item.card_version||
   typeof v.name!=='string'||!v.name.trim()||v.name.length>120||/[<>\u0000-\u001f\u007f]/.test(v.name)||typeof v.uid!=='string'||!/^\d{10}$/.test(v.uid)||!date(v.from)||!date(v.to)||v.from>v.to)throw err('同版申请资料未能核实。',409);
  const latest=await reviewer(request,caseId),a=latest.a,at=clock();
  if(a.grant_revision!==first.a.grant_revision||a.version!==first.a.version||a.epoch!==first.a.epoch||latest.item.applicant!==item.applicant||latest.item.application_version!==item.application_version||latest.item.pics_version!==item.pics_version||latest.item.card_version!==item.card_version)throw err('授权或申请版本已变更。',409);
  await batch(db,[guard(db,a,'card.bundle.returned',caseId,`EXISTS(SELECT 1 FROM oa_card_file f JOIN oa_card_scope s ON s.singleton=1 AND s.delete_at>? WHERE f.id=? AND f.state='ready' AND f.applicant=? AND f.application_version=? AND f.pics_version=? AND f.card_version=?) AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?) AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,
   [at,caseId,item.applicant,item.application_version,item.pics_version,item.card_version,a.id,caseId,a.role,a.id,a.epoch,a.grant_revision]),
   stmt(db,`INSERT INTO oa_card_read_proof VALUES(?,?,?,?,?,?) ON CONFLICT(case_id,actor_id) DO UPDATE SET person_epoch=excluded.person_epoch,person_version=excluded.person_version,grant_revision=excluded.grant_revision,read_at=excluded.read_at`,caseId,a.id,a.epoch,a.version,a.grant_revision,at),
   audit(caseId,a.id,'read_returned',at),audit(caseId,a.id,'details_returned',at)]);
  const output=new FormData();output.append('metadata',JSON.stringify({caseId,application_version:v.version,name:v.name,uid:v.uid,from:v.from,to:v.to}));output.append('card',new Blob([bytes],{type:'image/png'}),'student-card.png');
  return new Response(output,{headers:metaHeaders});
 }
 async function details(request,caseId){
  if(env.OA_CARD_REVIEW_DETAILS_ENABLED!=='1'||typeof authority.details!=='function')throw err('同版申请资料核对尚未启用。',404);
  const first=await reviewer(request,caseId),{item}=first;
  const proof=await one(db,`SELECT 1 FROM oa_card_read_proof WHERE case_id=? AND actor_id=? AND person_epoch=? AND person_version=? AND grant_revision=? AND read_at>=?`,caseId,first.a.id,first.a.epoch,first.a.version,first.a.grant_revision,after(clock(),-10*minute));
  if(!proof)throw err('请先读取当前版本证件。',409);
  const v=await authority.details(item.applicant,item.application_version,item.pics_version,item.card_version);
  const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  if(!v||Object.keys(v).length!==9||v.subject!==item.applicant||v.season!=='2027-spring'||v.version!==item.application_version||v.picsVersion!==item.pics_version||v.cardVersion!==item.card_version||
   typeof v.name!=='string'||!v.name.trim()||v.name.length>120||/[<>\u0000-\u001f\u007f]/.test(v.name)||typeof v.uid!=='string'||!/^\d{10}$/.test(v.uid)||!date(v.from)||!date(v.to)||v.from>v.to)throw err('同版申请资料未能核实。',409);
  const latest=await reviewer(request,caseId);
  if(latest.a.grant_revision!==first.a.grant_revision||latest.a.version!==first.a.version||latest.a.epoch!==first.a.epoch||latest.item.applicant!==item.applicant||latest.item.application_version!==item.application_version||latest.item.pics_version!==item.pics_version||latest.item.card_version!==item.card_version)throw err('授权或申请版本已变更。',409);
  const a=latest.a,at=clock();
  await batch(db,[guard(db,a,'card.details.returned',caseId,`EXISTS(SELECT 1 FROM oa_card_file f JOIN oa_card_scope s ON s.singleton=1 AND s.delete_at>? WHERE f.id=? AND f.state='ready' AND f.applicant=? AND f.application_version=? AND f.pics_version=? AND f.card_version=?) AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?) AND EXISTS(SELECT 1 FROM oa_card_read_proof WHERE case_id=? AND actor_id=? AND person_epoch=? AND person_version=? AND grant_revision=? AND read_at>=?) AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,
   [at,caseId,item.applicant,item.application_version,item.pics_version,item.card_version,a.id,caseId,caseId,a.id,a.epoch,a.version,a.grant_revision,after(at,-10*minute),a.role,a.id,a.epoch,a.grant_revision]),audit(caseId,a.id,'details_returned',at)]);
  // No subject, raw evidence reference, object key or PII in audit/state.
  return {caseId,application_version:v.version,name:v.name,uid:v.uid,from:v.from,to:v.to};
 }
 async function decision(request,caseId,result,reason,workflow=null,verified=null){
  if(workflowOn&&!workflow)throw err('请使用连续核验办理，避免重复单独结论。',409);
  if(!['approved','returned'].includes(result))throw err('请选择核验结果。',400);
  const reasonCode=result==='approved'?'manual_checked':reason;
  if(!['manual_checked','unreadable','date','mismatch','missing'].includes(reasonCode)
    ||result==='returned'&&reasonCode==='manual_checked')throw err('请选择退回原因。',400);
  const {a,item}=verified||await reviewer(request,caseId);
  const at=clock(),decisionId=id();
  await batch(db,[guard(db,a,'card.decision',caseId,`EXISTS(SELECT 1 FROM oa_card_file f
    JOIN oa_card_scope s ON s.singleton=1 AND s.delete_at>? WHERE f.id=? AND f.state='ready' AND f.decision IS NULL)
    AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?)
    AND EXISTS(SELECT 1 FROM oa_card_read_proof WHERE actor_id=? AND case_id=? AND person_epoch=? AND person_version=? AND grant_revision=? AND read_at>=?)
    AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,
    [at,item.id,a.id,caseId,a.id,caseId,a.epoch,a.version,a.grant_revision,after(at,-10*minute),a.role,a.id,a.epoch,a.grant_revision]),
   ...(env.OA_CARD_REVIEW_DETAILS_ENABLED==='1'?[guard(db,a,'card.decision.details_proof',caseId,`EXISTS(SELECT 1 FROM oa_card_read_proof r JOIN oa_card_audit q ON q.case_id=r.case_id AND q.actor_id=r.actor_id AND q.action='details_returned' AND q.at>=r.read_at WHERE r.case_id=? AND r.actor_id=? AND r.person_epoch=? AND r.person_version=? AND r.grant_revision=? AND r.read_at>=?)`,[caseId,a.id,a.epoch,a.version,a.grant_revision,after(at,-10*minute)])]:[]),
   stmt(db,'UPDATE oa_card_file SET decision=?,reason_code=?,status_at=? WHERE id=?',result,reasonCode,at,caseId),
   audit(caseId,a.id,'decision_'+result,at),
   ...(env.OA_CARD_RESULT_DELIVERY_ENABLED==='1'?[stmt(db,`INSERT INTO oa_card_result_outbox
    (decision_id,case_id,applicant,application_version,pics_version,card_version,result,next_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,decisionId,caseId,item.applicant,item.application_version,item.pics_version,item.card_version,result,at,at,at)]:[]),
   ...(workflow?[stmt(db,`INSERT INTO oa_card_review_workflow(decision_id,case_id,actor_id,actor_epoch,actor_version,grant_revision,reviewer_subject,reason_code,note,note_hash,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?)`,decisionId,caseId,a.id,a.epoch,a.version,a.grant_revision,a.subject,reasonCode,workflow.note,workflow.hash,at,at)]:[])
  ]);
  return {caseId,result,...(workflow?{decisionId}:{})};
 }
 async function workflow(request,p){
  if(!workflowOn||typeof authority.finishReview!=='function')throw err('连续核验尚未启用。',404);
  const {caseId,action}=p;
  if(!validUuid(caseId)||!['start','retry'].includes(action)||Object.keys(p).some(k=>!(action==='start'?['action','caseId','result','reason','note']:['action','caseId','note']).includes(k)))throw err('核验请求无效。');
  const load=()=>one(db,`SELECT w.*,o.state AS delivery_state,o.result,o.application_version FROM oa_card_review_workflow w JOIN oa_card_result_outbox o ON o.decision_id=w.decision_id WHERE w.case_id=?`,caseId);
  let row=await load(),verified=await reviewer(request,caseId,!!row);
  const matches=(x,a)=>x.actor_id===a.id&&x.actor_epoch===a.epoch&&x.actor_version===a.version&&x.grant_revision===a.grant_revision&&x.reviewer_subject===a.subject;
  if(row&&!matches(row,verified.a))throw err('仅原核验员可继续此同版办理。',403);
  if(action==='start'){
   const note=typeof p.note==='string'?p.note.trim():null;
   if(note===null||note&&((note.length<2||note.length>150)||/[<>@\u0000-\u001f\u007f]|wechat|weixin|微信|邮箱|电话|手機|手机|联系方式|聯絡|email|phone|contact|mobile/i.test(note.normalize('NFKC'))||note.normalize('NFKC').replace(/[^0-9]/g,'').length>=8))throw err('备注可留空，填写时须为 2–150 字，不得填写姓名、身份号码或联系方式。');
   const hash=await digest(note),reason=p.result==='approved'?'manual_checked':p.reason;
   if(row&&(row.result!==p.result||row.reason_code!==reason||row.note_hash!==hash))throw err('此前已确认不同的核验决定，不能重复写入。',409);
   if(!row){
    try{await decision(request,caseId,p.result,reason,{note,hash},verified);}catch(e){row=await load();if(!row||!matches(row,verified.a)||row.result!==p.result||row.reason_code!==reason||row.note_hash!==hash)throw e;}
    row=await load();
   }
  }else if(!row)throw err('尚未记录此证件核验决定。',409);
  if(!row||!matches(row,verified.a))throw err('权限或核验任务已变更。',409);
  const result=x=>({caseId,result:x.result,state:x.state,delivery_state:x.delivery_state});
  if(!['pending','awaiting_reviewer'].includes(row.state))return result(row);
  let finishNote=row.note;
  if(row.state==='awaiting_reviewer'){
   const note=typeof p.note==='string'?p.note.trim():'';
   if(await digest(note)!==row.note_hash)throw err('请重新输入原备注（原为空则留空），不可更改原决定。',409);
   if(note&&(note.length<2||note.length>150||/[<>@\u0000-\u001f\u007f]|wechat|weixin|微信|邮箱|电话|手機|手机|联系方式|聯絡|email|phone|contact|mobile/i.test(note.normalize('NFKC'))||note.normalize('NFKC').replace(/[^0-9]/g,'').length>=8))throw err('备注不得填写姓名、身份号码或联系方式。');
   finishNote=note;
  }
  try{await deliverCardResults(env,clock,caseId);}catch{return result(await load());}
  row=await load();
  if(row&&row.state==='pending'&&['stale','closed','conflict','manual'].includes(row.delivery_state)){
   const a=verified.a;await batch(db,[guard(db,a,'card.workflow.delivery_review',caseId,"EXISTS(SELECT 1 FROM oa_card_review_workflow WHERE decision_id=? AND state='pending')",[row.decision_id]),stmt(db,"UPDATE oa_card_review_workflow SET state='manual_review',note='',updated_at=? WHERE decision_id=? AND state='pending'",clock(),row.decision_id)]);row=await load();
  }
  if(!row||!['pending','awaiting_reviewer'].includes(row.state)||row.delivery_state!=='sent')return result(row);
  verified=await reviewer(request,caseId,true);if(!matches(row,verified.a))throw err('核验授权已变更。',403);
  const a=verified.a,item=verified.item,at=clock(),baseFence=`EXISTS(SELECT 1 FROM oa_card_review_workflow w WHERE w.decision_id=? AND w.state IN('pending','awaiting_reviewer') AND w.actor_id=? AND w.actor_epoch=? AND w.actor_version=? AND w.grant_revision=?) AND NOT EXISTS(SELECT 1 FROM oa_card_recusal WHERE person_id=? AND case_id=?) AND (?='chair' OR EXISTS(SELECT 1 FROM oa_card_operator WHERE person_id=? AND person_epoch=? AND revision=? AND enabled=1))`,baseArgs=[row.decision_id,a.id,a.epoch,a.version,a.grant_revision,a.id,caseId,a.role,a.id,a.epoch,a.grant_revision];
  if(scopedOn&&await digest(finishNote)!==row.note_hash)throw err('原核验备注未能核对。',409);
  const scopedFence=`EXISTS(SELECT 1 FROM oa_card_review_workflow w JOIN oa_card_result_outbox o ON o.decision_id=w.decision_id AND o.case_id=w.case_id JOIN oa_card_file f ON f.id=w.case_id JOIN oa_card_scope s ON s.singleton=1 JOIN people p ON p.id=w.actor_id
   WHERE w.decision_id=? AND w.case_id=? AND w.reviewer_subject=? AND w.note_hash=? AND w.reason_code=?
   AND p.external_provider='hkul-main' AND p.external_subject=w.reviewer_subject AND p.enabled=1 AND p.epoch=w.actor_epoch AND p.version=w.actor_version
   AND o.state='sent' AND o.result=? AND o.application_version=? AND o.applicant IS NULL AND o.pics_version IS NULL AND o.card_version IS NULL
   AND f.state='ready' AND f.applicant=? AND f.applicant<>w.reviewer_subject AND f.application_version=o.application_version AND f.pics_version=? AND f.card_version=?
   AND f.decision=o.result AND f.reason_code=w.reason_code AND f.object_key=? AND f.byte_count=?
   AND s.pics_version=f.pics_version AND s.card_version=f.card_version AND s.delete_at>? AND s.delete_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  const fence=scopedOn?baseFence+' AND '+scopedFence:baseFence,args=scopedOn?[...baseArgs,row.decision_id,caseId,a.subject,row.note_hash,row.reason_code,row.result,row.application_version,item.applicant,item.pics_version,item.card_version,item.object_key,item.byte_count,at]:baseArgs;
  await batch(db,[guard(db,a,'card.workflow.finish_attempt',caseId,fence,args,at)]);
  let receipt;
  try{receipt=await authority.finishReview(request,row.decision_id,row.application_version,row.result==='approved',finishNote,row.reason_code==='manual_checked'?'':row.reason_code,scopedOn?{case_id:caseId,actor_id:a.id,reviewer:a.subject,actor_epoch:a.epoch,actor_version:a.version,grant_revision:a.grant_revision,note_hash:row.note_hash,checked_at:at}:undefined);}catch{return result(await load());}
  if(!receipt||Object.keys(receipt).length!==3||receipt.decision!==row.decision_id||receipt.version!==row.application_version||!['applied','awaiting_reviewer','stale','conflict','already_approved','already_returned'].includes(receipt.outcome))return result(await load());
  const end=receipt.outcome==='applied'?'finalized':receipt.outcome==='awaiting_reviewer'?'awaiting_reviewer':receipt.outcome.startsWith('already_')?'completed_independently':'manual_review';
  try{await batch(db,[guard(db,a,'card.workflow.finish_receipt',caseId,fence,args,clock()),stmt(db,"UPDATE oa_card_review_workflow SET state=?,note='',updated_at=? WHERE decision_id=? AND state IN('pending','awaiting_reviewer')",end,clock(),row.decision_id)]);}catch(e){const existing=await load();if(existing?.state!==end)throw e;}
  return result(await load());
 }
 async function operators(request){
  const a=await authority.reviewer(request);
  if(a?.role!=='chair')throw err('仅主席可查看证件核验员权限。',403);
  const active=activePredicate(a);
  if(!await one(db,`SELECT 1 AS valid WHERE ${active.sql}`,...active.params))throw err('授权已更新。',403);
  const rows=await all(db,`SELECT p.id,p.alias,CASE WHEN o.enabled=1 AND o.person_epoch=p.epoch THEN 1 ELSE 0 END AS enabled
    FROM people p LEFT JOIN oa_card_operator o ON o.person_id=p.id
    WHERE p.enabled=1 AND ${isAdminSQL('p')} AND p.external_provider='hkul-main' AND p.external_subject IS NOT NULL AND ${active.sql}
    ORDER BY p.alias,p.id LIMIT 250`,...active.params);
  return {operators:rows.map(row=>({id:row.id,alias:row.alias,enabled:row.enabled===1}))};
 }
 async function grant(request,target,enabled){
  const a=await authority.reviewer(request);
  if(a?.role!=='chair'||target===a.id||!validUuid(target)||typeof enabled!=='boolean')throw err('仅主席可授予管理员证件核验权。',403);
  const at=clock();
  await batch(db,[guard(db,a,'card.operator',target,`EXISTS(SELECT 1 FROM people p WHERE p.id=? AND ${isAdminSQL('p')}
   AND p.enabled=1 AND p.external_provider='hkul-main' AND p.external_subject IS NOT NULL)`,[target]),
   stmt(db,`INSERT INTO oa_card_operator(person_id,person_epoch,enabled,granted_by,changed_at)
     SELECT id,epoch,?,?,? FROM people WHERE id=?
     ON CONFLICT(person_id) DO UPDATE SET person_epoch=excluded.person_epoch,enabled=excluded.enabled,
        granted_by=excluded.granted_by,changed_at=excluded.changed_at,revision=oa_card_operator.revision+1`,enabled?1:0,a.id,at,target),
   audit(target,a.id,enabled?'operator_granted':'operator_revoked',at)]);
  return {enabled};
 }

 async function status(request){
  const state=await open();
  const proof=await ownProof(request);
  const item=await one(db,`SELECT application_version,pics_version,card_version,state,decision,reason_code,status_at,expires_at,byte_count
   FROM oa_card_file WHERE applicant=? AND application_version=?`,proof.subject,proof.version);
  return {available:true,version:proof.version,pics_version:proof.picsVersion,card_version:proof.cardVersion,
   case:item?{state:item.state,decision:item.decision,reason_code:item.reason_code,status_at:item.status_at,expires_at:item.expires_at,byte_count:item.byte_count,preview_available:exact({...item,applicant:proof.subject},proof)&&item.state==='ready'&&item.decision===null}:null,
   delete_at:state.delete_at};
 }
 async function queue(request,page=0){
  if(!Number.isSafeInteger(page)||page<0||page>1000)throw err('证件队列页码无效。',400);
  const state=await open();
  const a=await authority.reviewer(request);
  const chair=a?.role==='chair'&&a.team_id===null&&env.OA_CARD_CHAIR_REVIEW_ENABLED==='1';
  if(a?.role!=='admin'&&!chair)throw err('没有证件核验授权。',403);
  const roleScope=chair?"p.role='chair' AND p.team_id IS NULL":isAdminSQL('p')+' AND o.person_id IS NOT NULL';
  const active=activePredicate(a);
  const allowed=await one(db,`SELECT p.external_subject subject,COALESCE(o.revision,0) grant_revision FROM people p
   LEFT JOIN oa_card_operator o ON o.person_id=p.id AND o.enabled=1 AND o.person_epoch=p.epoch
   WHERE p.id=? AND p.enabled=1 AND p.epoch=? AND p.version=? AND ${roleScope} AND p.external_provider='hkul-main' AND ${active.sql}`,a.id,a.epoch,a.version,...active.params);
  if(!allowed?.subject||a.subject!==allowed.subject)throw err('没有证件核验授权。',403);
  const at=clock();
  const rows=await all(db,`SELECT f.applicant AS internal_subject,f.id AS case_id,f.application_version,f.pics_version AS internal_pics,f.card_version AS internal_card,f.state,f.decision,f.reason_code,f.status_at,f.expires_at,
   ${workflowOn?"w.decision_id AS internal_decision,w.state AS workflow_state,o.state AS delivery_state,CASE WHEN w.actor_id=? AND w.actor_epoch=? AND w.actor_version=? AND w.grant_revision=? THEN 1 ELSE 0 END AS workflow_retry_allowed,":''}
   CASE WHEN EXISTS(SELECT 1 FROM oa_card_read_proof rp WHERE rp.case_id=f.id AND rp.actor_id=? AND rp.person_epoch=?
     AND rp.person_version=? AND rp.grant_revision=? AND rp.read_at>=?) THEN 1 ELSE 0 END AS read_current
   FROM oa_card_file f  ${workflowOn?"LEFT JOIN oa_card_review_workflow w ON w.case_id=f.id LEFT JOIN oa_card_result_outbox o ON o.decision_id=w.decision_id":""}
   WHERE f.state='ready' AND f.applicant IS NOT NULL AND f.applicant<>?
    AND NOT EXISTS(SELECT 1 FROM oa_card_recusal x WHERE x.person_id=? AND x.case_id=f.id)
   ORDER BY ${workflowOn?"CASE WHEN f.decision IS NULL OR w.state IN('pending','awaiting_reviewer') THEN 0 ELSE 1 END":"(f.decision IS NOT NULL)"},f.status_at,f.id LIMIT 51 OFFSET ?`,...(workflowOn?[a.id,a.epoch,a.version,allowed.grant_revision]:[]),a.id,a.epoch,a.version,allowed.grant_revision,after(at,-10*minute),allowed.subject,a.id,page*50);
  let visible=rows.slice(0,50);
  // The calls below are independent read-only checks. No applicant identity
  // ever leaves the service response, and the final D1 check is one statement.
  const needsHandoff=r=>r.delivery_state==='sent'&&(r.workflow_state==='awaiting_reviewer'||scopedOn&&r.workflow_state==='pending');
  const handoffs=workflowOn?visible.filter(needsHandoff):[];
  const history=env.OA_CARD_HISTORICAL_REVIEW_ENABLED==='1'?visible.filter(r=>['approved','returned'].includes(r.decision)):[];
  const historyCases=history.map(r=>({subject:r.internal_subject,version:r.application_version,pics:r.internal_pics,card:r.internal_card,result:r.decision}));
  const pending=[env.OA_CARD_WITHDRAWAL_CLEANUP_ENABLED==='1'?withdrawnCardCases(env,visible.map(r=>({subject:r.internal_subject,version:r.application_version}))):Promise.resolve(new Set()),
   handoffs.length?Promise.resolve().then(()=>authority.handoffStatus(handoffs.map(r=>({decision:r.internal_decision,version:r.application_version})))):Promise.resolve({cases:[]}),
   history.length?Promise.resolve().then(()=>authority.historyAvailability(historyCases)):Promise.resolve({cases:[]})];
  const [withdrawal,handoff,historyStatus]=await Promise.allSettled(pending);
  if(withdrawal.status==='rejected')throw err('暂时无法核实申请撤回状态，请稍后重试。',503);
  visible=visible.filter(r=>!withdrawal.value.has(r.internal_subject+'|'+r.application_version));
  // Preserve the raw D1 snapshot before applying derived HKUL workflow labels.
  const ids=visible.map(r=>r.case_id),placeholders=ids.length?ids.map(()=>'?').join(','):'NULL';
  const freshActive=activePredicate(a);
  const finalRows=await all(db,`WITH permitted AS (
   SELECT p.id FROM people p LEFT JOIN oa_card_operator o ON o.person_id=p.id AND o.enabled=1 AND o.person_epoch=p.epoch
   WHERE p.id=? AND p.enabled=1 AND p.epoch=? AND p.version=? AND p.external_subject=? AND p.external_provider='hkul-main' AND ${roleScope} AND COALESCE(o.revision,0)=? AND ${freshActive.sql}
   AND EXISTS(SELECT 1 FROM oa_card_scope s WHERE s.singleton=1 AND s.delete_at>? AND s.pics_version=? AND s.card_version=?))
   SELECT f.id AS case_id,f.applicant AS internal_subject,f.application_version,f.pics_version AS internal_pics,f.card_version AS internal_card,f.decision,f.status_at,f.expires_at
   ${workflowOn?',w.state AS workflow_state,o.state AS delivery_state':''}
   FROM permitted p LEFT JOIN oa_card_file f ON f.id IN (${placeholders}) AND f.state='ready' AND f.applicant<>? AND NOT EXISTS(SELECT 1 FROM oa_card_recusal x WHERE x.person_id=p.id AND x.case_id=f.id)
   ${workflowOn?'LEFT JOIN oa_card_review_workflow w ON w.case_id=f.id LEFT JOIN oa_card_result_outbox o ON o.decision_id=w.decision_id':''}`,
   a.id,a.epoch,a.version,allowed.subject,allowed.grant_revision,...freshActive.params,clock(),state.pics_version,state.card_version,...ids,allowed.subject);
  if(!finalRows.length)throw err('核验授权已变化，请重新登录。',403);
  const fresh=new Map(finalRows.filter(row=>row.case_id).map(row=>[row.case_id,row]));
  const exactKeys=['internal_subject','application_version','internal_pics','internal_card','decision','status_at','expires_at',...(workflowOn?['workflow_state','delivery_state']:[])];
  visible=visible.filter(row=>{const now=fresh.get(row.case_id);return now&&exactKeys.every(k=>now[k]===row[k]);});
  if(handoffs.length){
   try{
    if(handoff.status!=='fulfilled')throw Error();
    const expected=new Set(handoffs.map(r=>r.internal_decision+'|'+r.application_version));
    if(!Array.isArray(handoff.value?.cases)||handoff.value.cases.length!==expected.size||handoff.value.cases.some(x=>!x||Object.keys(x).length!==4||!expected.delete(x.decision+'|'+x.version)||!['pending','completed','stale'].includes(x.outcome)||(x.outcome==='completed'?!['approved','returned'].includes(x.disposition):x.disposition!==null))||expected.size)throw Error();
    const statuses=new Map(handoff.value.cases.map(r=>[r.decision+'|'+r.version,r]));
    for(const r of visible.filter(needsHandoff)){const v=statuses.get(r.internal_decision+'|'+r.application_version);if(v?.outcome==='completed'){r.workflow_state=scopedOn?'completed_authoritatively':'completed_independently';r.qualification_disposition=v.disposition;r.workflow_retry_allowed=0;}else if(v?.outcome==='stale'){r.workflow_state='manual_review';r.workflow_retry_allowed=0;}}
   }catch{for(const r of visible.filter(needsHandoff))r.handoff_status_unavailable=true;}
  }
  let historyAllowed=new Set();
  if(historyStatus.status==='fulfilled'&&Array.isArray(historyStatus.value?.cases)){
   const requested=new Set(historyCases.map(x=>x.subject+'|'+x.version));
   const received=historyStatus.value.cases;
   if(received.length===requested.size&&received.every(x=>x&&Object.keys(x).length===3&&typeof x.available==='boolean'&&requested.delete(x.subject+'|'+x.version))&&!requested.size)historyAllowed=new Set(received.filter(x=>x.available).map(x=>x.subject+'|'+x.version));
  }
  if(env.OA_CARD_HISTORICAL_REVIEW_ENABLED==='1')for(const row of visible)row.review_readonly_available=historyAllowed.has(row.internal_subject+'|'+row.application_version)&&Boolean(row.decision)&&row.internal_pics===state.pics_version&&row.internal_card===state.card_version;
  return {review_workflow_enabled:workflowOn,scoped_qualification_enabled:workflowOn&&scopedOn,review_details_enabled:env.OA_CARD_REVIEW_DETAILS_ENABLED==='1',cases:visible.map(({internal_subject,internal_decision,internal_pics,internal_card,...row})=>({...row,read_current:Number(row.read_current)===1})),page,hasMore:rows.length>50,grant_revision:allowed.grant_revision,delete_at:state.delete_at};
 }
 async function cleanup(){
  const at=clock(),state=await scope();
  if(!state)throw err('尚未配置可信删除期限。',503);
  const end=at>=state.delete_at,hasWorkflow=!!await one(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_card_review_workflow'");
  const due=await all(db,`SELECT * FROM oa_card_file WHERE state<>'deleted' AND
    (next_clear_at<=? OR (?=1 AND state IN('reserved','uploading','ready'))) ORDER BY next_clear_at LIMIT 30`,at,end?1:0);
  let removed=0,failed=0;
  async function remove(key){
   if(!key.startsWith(prefix))throw Error('unexpected storage key');
   await bucket.delete(key);
   if(await bucket.head(key)!==null)throw Error('deletion unverified');
  }
  for(const item of due){
   const claim=await stmt(db,`UPDATE oa_card_file SET state='purging',next_clear_at=?
     WHERE id=? AND state=? AND next_clear_at=?`,after(at,minute),item.id,item.state,item.next_clear_at).run();
   if(!changed(claim))continue;
   try{
    await audit(item.id,null,'erase_started').run();
    await remove(item.object_key);
    await batch(db,[stmt(db,`UPDATE oa_card_file SET state='deleted',applicant=NULL,application_version=NULL,decision=NULL,reason_code=NULL,
     pics_version=NULL,card_version=NULL,nonce_hash=NULL,byte_count=NULL,status_at=? WHERE id=? AND state='purging'`,
     at,item.id),stmt(db,'DELETE FROM oa_card_read_proof WHERE case_id=?',item.id),...(hasWorkflow?[stmt(db,"UPDATE oa_card_review_workflow SET state=CASE WHEN state='pending' THEN 'manual_review' ELSE state END,note='',updated_at=? WHERE case_id=?",at,item.id)]:[]),audit(item.id,null,'erase_verified',at)]);
    removed++;
   }catch{failed++;await audit(item.id,null,'erase_retry',at).run().catch(()=>{});}
  }
  // The dedicated binding is periodically swept through its whole prefix. A
  // tombstone is still checked, since a storage write may finish after a timeout.
  return {removed,failed,more:due.length===30};
 }
 async function sweep(cursor){
  const at=clock(),state=await scope();
  if(!state)throw err('尚未配置可信删除期限。',503);
  const page=await bucket.list({prefix,limit:50,...(cursor?{cursor}:{})});
  let removed=0,failed=0;
  for(const object of page.objects){
   if(!object.key.startsWith(prefix))continue;
   const item=await one(db,'SELECT id,state,next_clear_at FROM oa_card_file WHERE object_key=?',object.key);
   if(item&&item.state!=='deleted')continue;
   if(!item&&Date.parse(at)-new Date(object.uploaded).getTime()<15*minute)continue;
   const caseId=item?.id||id();
   try{
    await audit(caseId,null,'orphan_erase_started',at).run();
    await bucket.delete(object.key);
    if(await bucket.head(object.key)!==null)throw Error('delete unverified');
    await audit(caseId,null,'orphan_erase_verified',at).run();
    removed++;
   }catch{failed++;await audit(caseId,null,'orphan_erase_retry',at).run().catch(()=>{});}
  }
  return {removed,failed,cursor:page.truncated?page.cursor:null};
 }
 return maintenanceOnly?{cleanup,sweep}:{reserve,upload,read,reviewBundle,details,workflow,grant,operators,decision,queue,status,selfPreview,cleanup,sweep};
}

