import {one,all,stmt,batch,guard,activePredicate,err,validUuid,id,now,digest} from './common.mjs';
import {mainConfig} from './main-auth.mjs';
const states=['fenced','quarantined','auth_verified','completed'];
export const closureEnabled=env=>env.OA_ACCOUNT_CLOSURE_REVIEW_ENABLED==='1'&&/^[a-f0-9]{64}$/.test(env.OA_ACCOUNT_CLOSURE_KEY||'');
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const denied=()=>err('仅主席可处理账号注销申请。',403);
async function control(env,path,payload={}){
 const {url,publicKey}=mainConfig(env);
 const r=await fetch(url+'/rest/v1/rpc/'+path,{method:'POST',headers:{apikey:publicKey,'Content-Type':'application/json','x-pkc-account-closure':env.OA_ACCOUNT_CLOSURE_KEY},body:JSON.stringify(payload),redirect:'manual',signal:AbortSignal.timeout(6000)});
 if(r.redirected||!r.ok)throw err('账号注销权威状态待确认，请勿重复注销。',503);return r.json();
}
const queue=async env=>{const q=await control(env,'pkc_oa_account_closure_queue_v1');if(!exact(q,['requests','execution_enabled'])||typeof q.execution_enabled!=='boolean'||!Array.isArray(q.requests)||q.requests.length>100||q.requests.some(r=>!exact(r,['request_id','subject','requested_at','state','fence_id','chair_id','blockers'])||!validUuid(r.request_id)||!validUuid(r.subject)||typeof r.requested_at!=='string'||!['pending','reserved','quarantined','auth_verified','completed'].includes(r.state)||(r.state==='pending'?r.fence_id!==null||r.chair_id!==null:!validUuid(r.fence_id)||!validUuid(r.chair_id))||!Array.isArray(r.blockers)||r.blockers.some(x=>!['application_active','team_active','join_request_pending','reviewer_grant','points_balance','order_pending','authority_unavailable'].includes(x))))throw err('权威队列未能核实。',503);return q;};
const ownPerson="SELECT p.id FROM people p WHERE p.external_provider='hkul-main' AND p.external_subject=?";
const predicates=[
 ['staff_grant',`EXISTS(${ownPerson} AND (p.role='chair' OR p.role='admin' AND p.enabled=1 OR EXISTS(SELECT 1 FROM oa_admin_grants g WHERE g.person_id=p.id) OR EXISTS(SELECT 1 FROM oa_card_operator o WHERE o.person_id=p.id AND o.enabled=1)))`],
 ['card_evidence',`EXISTS(SELECT 1 FROM oa_card_file WHERE applicant=? AND state<>'deleted')`],
 ['documents_pending',`EXISTS(SELECT 1 FROM people p JOIN documents d ON p.id IN(d.author_id,d.reviewer_id,d.cap_a,d.cap_b) WHERE p.external_provider='hkul-main' AND p.external_subject=? AND d.state<>'sent')`],
 ['receipts_pending',`EXISTS(SELECT 1 FROM people p JOIN receipts r ON p.id=r.recipient_id WHERE p.external_provider='hkul-main' AND p.external_subject=? AND r.acked_at IS NULL)`],
 ['cases_pending',`EXISTS(SELECT 1 FROM people p JOIN oa_adjudications a ON p.id IN(a.author_id,a.cap_a,a.cap_b,a.investigator_id) WHERE p.external_provider='hkul-main' AND p.external_subject=? AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings f JOIN oa_formal_ruling_events e ON e.ruling_id=f.id AND e.action='effective' WHERE f.source_kind='adjudication' AND f.source_id=a.id AND f.source_version=a.version))`],
 ['staff_cases_pending',`EXISTS(SELECT 1 FROM people p JOIN oa_staff_cases a ON p.id IN(a.reporter_id,a.subject_id,a.investigator_id) WHERE p.external_provider='hkul-main' AND p.external_subject=? AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings f JOIN oa_formal_ruling_events e ON e.ruling_id=f.id AND e.action='effective' WHERE f.source_kind='staff' AND f.source_id=a.id AND f.source_version=a.version))`],
 ['votes_unsettled',`EXISTS(SELECT 1 FROM oa_prediction_votes v WHERE v.subject=? AND NOT EXISTS(SELECT 1 FROM oa_prediction_cancellations c WHERE c.match_id=v.match_id AND c.match_version=v.match_version AND c.release_revision=v.release_revision) AND NOT EXISTS(SELECT 1 FROM oa_prediction_point_releases r WHERE r.match_id=v.match_id AND r.match_version=v.match_version AND r.release_revision=v.release_revision))`],
 ['awards_pending',`EXISTS(SELECT 1 FROM oa_prediction_point_outbox WHERE subject=? AND delivered_at IS NULL)`],
 ['crew_pending',`EXISTS(SELECT 1 FROM people p JOIN matches m ON p.id IN(m.referee_id,m.director_id,m.commentator_id) WHERE p.external_provider='hkul-main' AND p.external_subject=? AND m.scheduled_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now'))`]
];
const blockerFence='('+predicates.map(([,q])=>q).join(' OR ')+')';
const bargs=x=>Array(predicates.length).fill(x);
async function localBlockers(db,subject){const row=await one(db,'SELECT '+predicates.map(([k,q])=>q+' AS '+k).join(','),...bargs(subject));return predicates.map(([k])=>k).filter(k=>row[k]);}
async function checkChair(env,actor){if(!closureEnabled(env))throw err('注销审核尚未启用。',404);if(actor?.role!=='chair'||actor.team_id!==null||!validUuid(actor.subject))throw denied();const a=activePredicate(actor);if(!await one(env.DB,`SELECT 1 WHERE ${a.sql}`,...a.params))throw denied();}
export async function closureRead(env,actor){await checkChair(env,actor);const q=await queue(env),db=env.DB;const result=[];for(const r of q.requests){const local=await one(db,'SELECT state FROM oa_account_closures WHERE request_id=? AND subject=?',r.request_id,r.subject);const release=await one(db,'SELECT 1 FROM oa_account_closure_releases WHERE request_id=? AND subject=?',r.request_id,r.subject);result.push({request_id:r.request_id,requested_at:r.requested_at,state:local?.state||(release?'release_pending':r.state==='reserved'?'reserved':'pending'),blockers:[...r.blockers,...await localBlockers(db,r.subject)]});}await checkChair(env,actor);return {requests:result,execution_enabled:q.execution_enabled&&env.OA_ACCOUNT_CLOSURE_ENABLED==='1'};}
export async function closureAct(env,actor,p){await checkChair(env,actor);if(!exact(p,['action','request_id','confirmed'])||!['quarantine','verify','release'].includes(p.action)||!validUuid(p.request_id)||p.confirmed!==true)throw err('须确认准确申请及影响。');
 const db=env.DB;const q=await queue(env);if(env.OA_ACCOUNT_CLOSURE_ENABLED!=='1'||q.execution_enabled!==true)throw err('目前仅开放注销申请审查，不可执行隔离或注销。',403);const r=q.requests.find(x=>x.request_id===p.request_id);if(!r||r.subject===actor.subject)throw err('申请已变更或本人不得审批。',409);await checkChair(env,actor);
 let local=await one(db,'SELECT * FROM oa_account_closures WHERE request_id=? AND subject=?',r.request_id,r.subject);
 if(p.action==='release'){
  if(local||r.state!=='reserved'||r.chair_id!==actor.id||!validUuid(r.fence_id))throw err('仅原批准主席可撤销尚未隔离的保留申请。',409);
  const at=now();await batch(db,[guard(db,actor,'closure.release_intent',r.request_id,'NOT EXISTS(SELECT 1 FROM oa_account_closures WHERE request_id=? OR subject=?) AND NOT EXISTS(SELECT 1 FROM oa_account_closure_releases WHERE request_id=? AND (subject<>? OR fence_id<>? OR chair_id<>?))',[r.request_id,r.subject,r.request_id,r.subject,r.fence_id,actor.id],at),stmt(db,'INSERT INTO oa_account_closure_releases(request_id,subject,fence_id,chair_id,created_at) VALUES(?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING',r.request_id,r.subject,r.fence_id,actor.id,at)]);
  await checkChair(env,actor);const receipt=await control(env,'pkc_oa_account_closure_release_v1',{p_request:r.request_id,p_subject:r.subject,p_chair:actor.id,p_fence:r.fence_id});
  if(!exact(receipt,['request_id','subject','fence_id','state'])||receipt.request_id!==r.request_id||receipt.subject!==r.subject||receipt.fence_id!==r.fence_id||receipt.state!=='released')throw err('保留撤销回执待核实，不会隔离该申请。',503);
  return {request_id:r.request_id,state:'released'};
 }
 if(await one(db,'SELECT 1 FROM oa_account_closure_releases WHERE request_id=?',r.request_id))throw err('申请撤销待确认，不得隔离。',409);

 if(r.blockers.length|| (await localBlockers(db,r.subject)).length)throw err('存在未处理业务、资料或管理权限，请先完成清理。',409);
 if(!local){if(p.action!=='quarantine'||!['pending','reserved'].includes(r.state)||r.chair_id&&r.chair_id!==actor.id)throw err('请先办理原申请的本地隔离。',409);const at=now(),fence=r.fence_id||id();if(r.state==='pending'){const reserved=await control(env,'pkc_oa_account_closure_reserve_v1',{p_request:r.request_id,p_subject:r.subject,p_chair:actor.id,p_fence:fence});if(!exact(reserved,['request_id','subject','fence_id','state'])||reserved.request_id!==r.request_id||reserved.subject!==r.subject||reserved.fence_id!==fence||reserved.state!=='reserved')throw err('申请状态已改变，未隔离工作台。',409);}
 await checkChair(env,actor);await batch(db,[guard(db,actor,'closure.fence',r.request_id,`NOT ${blockerFence} AND NOT EXISTS(SELECT 1 FROM oa_account_closures WHERE request_id=? OR subject=?)`,[...bargs(r.subject),r.request_id,r.subject],at),stmt(db,"INSERT INTO oa_account_closures(request_id,subject,fence_id,chair_id,state,created_at,updated_at) VALUES(?,?,?,?,'fenced',?,?)",r.request_id,r.subject,fence,actor.id,at,at),stmt(db,"DELETE FROM oa_session_identities WHERE session_hash IN(SELECT s.hash FROM sessions s JOIN people p ON p.id=s.person_id WHERE p.external_provider='hkul-main' AND p.external_subject=?)",r.subject),stmt(db,"DELETE FROM sessions WHERE person_id IN(SELECT id FROM people WHERE external_provider='hkul-main' AND external_subject=?)",r.subject),stmt(db,"UPDATE people SET enabled=0,version=version+1,epoch=epoch+1,updated_at=? WHERE external_provider='hkul-main' AND external_subject=? AND enabled=1",at,r.subject)]);local=await one(db,'SELECT * FROM oa_account_closures WHERE request_id=?',r.request_id);}
 if(!local||local.chair_id!==actor.id)throw err('原批准主席须继续核对该申请。',403);
 await checkChair(env,actor);
 if(p.action==='verify'&&local.state==='fenced')throw err('HKUL 隔离尚未确认。',409);
 const receipt=await control(env,p.action==='quarantine'?'pkc_oa_account_closure_quarantine_v1':'pkc_oa_account_closure_verify_v1',{p_request:r.request_id,p_subject:r.subject,...(p.action==='quarantine'?{p_chair:actor.id}:{}),p_fence:local.fence_id});
 if(!exact(receipt,['request_id','subject','fence_id','state'])||receipt.request_id!==r.request_id||receipt.subject!==r.subject||receipt.fence_id!==local.fence_id||!['blocked','quarantined','auth_verified','completed'].includes(receipt.state))throw err('跨库回执尚未核实；本地隔离保留。',503);
 if(receipt.state==='blocked')throw err('HKUL 业务状态已变化，本地隔离保留，待人工处理。',409);
 const target=states[Math.max(states.indexOf(local.state),states.indexOf(receipt.state))],at=now();
 await batch(db,[guard(db,actor,'closure.receipt',r.request_id,`EXISTS(SELECT 1 FROM oa_account_closures WHERE request_id=? AND subject=? AND fence_id=? AND chair_id=?) AND NOT ${blockerFence}`,[r.request_id,r.subject,local.fence_id,actor.id,...bargs(r.subject)],at),...(target==='completed'?[stmt(db,"UPDATE people SET alias='注销-'||id,version=version+1,updated_at=? WHERE external_provider='hkul-main' AND external_subject=? AND enabled=0 AND alias<>'注销-'||id",at,r.subject)]:[]),stmt(db,'UPDATE oa_account_closures SET state=?,updated_at=? WHERE request_id=?',target,at,r.request_id)]);
 return {request_id:r.request_id,state:target};
}
