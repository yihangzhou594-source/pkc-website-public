import {authenticate} from './auth.mjs';
import {mainConfig} from './main-auth.mjs';
import {err,one,validUuid} from './common.mjs';

// Internal service binding to an approved spring-intake authority. Nothing in
// this module maps historical eligibility to an active application.
export function cardAuthority(env){
 if(!env.CARD_AUTHORITY?.fetch)throw err('学生证权限服务尚未接通。',503);
 async function verified(request){
  const header=request.headers.get('Authorization')||'';
  if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header)||header.length>12000)throw err('请重新登录。',401);
  const {url,publicKey}=mainConfig(env);
  const res=await fetch(url+'/auth/v1/user',{headers:{apikey:publicKey,Authorization:header},redirect:'manual',signal:AbortSignal.timeout(5500)});
  if(res.redirected)throw err('账号服务暂不可用。',503);
  if(res.status===401||res.status===403)throw err('请重新登录。',401);
  if(!res.ok)throw err('账号服务暂不可用。',503);
  const user=await res.json();
  if(!validUuid(user.id)||user.is_anonymous===true)throw err('请重新登录。',401);
  return user.id;
 }
 async function current(subject){
  if(!validUuid(subject))throw err('证件授权无效。',403);
  const response=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-proof',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({season:'2027-spring',subject}),
   redirect:'manual',signal:AbortSignal.timeout(4500)
  });
  if(response.redirected)throw err('本届报名权限暂不可用。',503);
  if(response.status===404)throw err('没有可核验的本届申请。',403);
  if(!response.ok)throw err('本届报名权限暂不可用。',503);
  const proof=await response.json();
  if(proof?.subject!==subject)throw err('证件授权无效。',403);
  return proof;
 }
 return {
  current,
  async details(subject,version,pics,card){
   if(env.OA_CARD_REVIEW_DETAILS_ENABLED!=='1'||!validUuid(subject)||!Number.isInteger(version)||version<1||typeof pics!=='string'||typeof card!=='string')throw err('证件核对资料访问未启用。',403);
   const response=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-review-details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({season:'2027-spring',subject,version,pics,card}),redirect:'manual',signal:AbortSignal.timeout(4500)});
   if(response.redirected||!response.ok)throw err('暂时无法核实同版申请资料。',response.status===404||response.status===403?409:503);
   return response.json();
  },
  async historyDetails(subject,version,pics,card,result){
   if(env.OA_CARD_HISTORICAL_REVIEW_ENABLED!=='1'||!validUuid(subject)||!Number.isInteger(version)||version<1||!['approved','returned'].includes(result))throw err('历史证件只读查阅尚未启用。',403);
   const res=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-history-details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({season:'2027-spring',subject,version,pics,card,result}),redirect:'manual',signal:AbortSignal.timeout(4500)});
   if(res.redirected||!res.ok)throw err('历史证件当前不可查阅：申请、原同意、留存期限或权限已变化。',res.status===403||res.status===404||res.status===409?409:503);
   return res.json();
  },
  async historyAvailability(cases){
   if(!cases.length)return {cases:[]};
   if(env.OA_CARD_HISTORICAL_REVIEW_ENABLED!=='1')throw err('历史证件只读查阅尚未启用。',403);
   const res=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-history-availability',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cases}),redirect:'manual',signal:AbortSignal.timeout(4500)});
   if(res.redirected||!res.ok)throw err('历史证件可查阅状态暂不可用。',503);
   return res.json();
  },
  applicant:async request=>current(await verified(request)),
  async handoffStatus(cases){
   const res=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-review-handoff-status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cases}),redirect:'manual',signal:AbortSignal.timeout(4500)});
   if(res.redirected||!res.ok)throw err('资格交接状态暂不可用。',503);
   return res.json();
  },
  async finishReview(request,decision,version,approve,note,reason,proof){
   const header=request.headers.get('Authorization')||'';
   if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header)||header.length>12000)throw err('请重新核对官网账号。',401);
   if(env.OA_CARD_SCOPED_QUALIFICATION_ENABLED==='1'){
    if(!proof)throw err('当前同版核验授权未确认。',403);
    const res=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-review-scoped-finish',{method:'POST',headers:{'Content-Type':'application/json',Authorization:header},body:JSON.stringify({decision,version,approve,note,reason,proof}),redirect:'manual',signal:AbortSignal.timeout(6500)});
    if(res.redirected||!res.ok)throw err('资格审批暂未确认，请稍后重试。',503);return res.json();
   }
   const {url,publicKey}=mainConfig(env);
   const res=await fetch(url+'/rest/v1/rpc/pkc_spring_finish_card_review_v1',{method:'POST',headers:{apikey:publicKey,Authorization:header,'Content-Type':'application/json'},body:JSON.stringify({p_decision:decision,p_version:version,p_approve:approve,p_note:note,p_reason:reason}),redirect:'manual',signal:AbortSignal.timeout(6500)});
   if(res.redirected||!res.ok)throw err('资格审批暂未确认，请稍后重试。',503);
   return res.json();
  },
  async reviewer(request){
   const [actor,subject]=await Promise.all([authenticate(request,env),verified(request)]);
   // Chair may establish operator grants but cardService independently denies chair image access.
   // A granted player in the player identity remains ineligible.
   if(!['chair','admin'].includes(actor?.role)||actor?.team_id!==null)throw err('没有证件核验授权。',403);
   const person=await one(env.DB,`SELECT id FROM people WHERE id=? AND enabled=1 AND epoch=? AND version=?
     AND external_provider='hkul-main' AND external_subject=?
     AND (role IN ('chair','admin') OR (role IN ('captain','member') AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=people.id)))`,
     actor.id,actor.epoch,actor.version,subject);
   if(!person)throw err('没有证件核验授权。',403);
   return {...actor,subject};
  }
 };
}

