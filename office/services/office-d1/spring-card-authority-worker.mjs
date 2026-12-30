// Candidate for an internal Cloudflare service binding only.
// Never give this worker a public route or a workers.dev URL.
const origin='https://example-project.supabase.invalid';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const fail=status=>new Response(null,{status,headers});
export default {async fetch(request,env){
 const url=new URL(request.url);
 if(url.origin!=='https://spring-authority.internal'||request.method!=='POST'||
  !['/v1/card-proof','/v1/card-result','/v1/card-withdrawal-status','/v1/card-review-details','/v1/card-review-result','/v1/card-review-handoff-status','/v1/card-history-details','/v1/card-history-availability','/v1/card-review-scoped-finish'].includes(url.pathname))return fail(404);
 const withdrawal=url.pathname==='/v1/card-withdrawal-status',details=url.pathname==='/v1/card-review-details',workflowResult=url.pathname==='/v1/card-review-result',handoff=url.pathname==='/v1/card-review-handoff-status',historyDetails=url.pathname==='/v1/card-history-details',historyAvailability=url.pathname==='/v1/card-history-availability',scoped=url.pathname==='/v1/card-review-scoped-finish',limit=withdrawal||handoff||historyAvailability?16384:4096;
 if((withdrawal?env.OA_CARD_WITHDRAWAL_CLEANUP_ENABLED!=='1':env.OA_CARD_AUTHORITY_ENABLED!=='1')||!/^[0-9a-f]{64}$/.test(env.OA_CARD_AUTHORITY_KEY||'')||!env.OA_MAIN_PUBLIC_KEY)return fail(503);
 if((historyDetails||historyAvailability)&&(env.OA_CARD_HISTORICAL_REVIEW_ENABLED!=='1'||env.OA_CARD_REVIEW_DETAILS_ENABLED!=='1'))return fail(503);
 if(scoped&&(env.OA_CARD_SCOPED_QUALIFICATION_ENABLED!=='1'||env.OA_CARD_REVIEW_WORKFLOW_ENABLED!=='1'||env.OA_CARD_REVIEW_DETAILS_ENABLED!=='1'))return fail(503);
 if(details&&env.OA_CARD_REVIEW_DETAILS_ENABLED!=='1'||(workflowResult||handoff)&&env.OA_CARD_REVIEW_WORKFLOW_ENABLED!=='1')return fail(503);
 if(request.headers.get('Content-Type')!=='application/json'||Number(request.headers.get('Content-Length'))>limit||!request.body)return fail(400);
 const reader=request.body.getReader(),chunks=[];let bytes=0,data;
 try{
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   bytes+=value.length;if(bytes>limit){await reader.cancel();return fail(413);}chunks.push(value);
  }
  data=JSON.parse(await new Blob(chunks).text());
 }catch{return fail(400);}
 finally{reader.releaseLock();}
 if(scoped){
  const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),header=request.headers.get('Authorization')||'',proof=data?.proof;
  if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(header)||header.length>12000||!exact(data,['decision','version','approve','note','reason','proof'])||!uuid.test(data.decision)||!Number.isInteger(data.version)||data.version<1||data.version>2147483647||typeof data.approve!=='boolean'||typeof data.note!=='string'||data.note.length>150||(data.approve?data.reason!=='':!['unreadable','date','mismatch','missing'].includes(data.reason))||!exact(proof,['case_id','actor_id','reviewer','actor_epoch','actor_version','grant_revision','note_hash','checked_at'])||![proof.case_id,proof.actor_id,proof.reviewer].every(x=>typeof x==='string'&&uuid.test(x))||![proof.actor_epoch,proof.actor_version,proof.grant_revision].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=999999999)||proof.actor_epoch<1||proof.actor_version<1||typeof proof.note_hash!=='string'||!/^[a-f0-9]{64}$/.test(proof.note_hash)||typeof proof.checked_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(proof.checked_at)||!Number.isFinite(Date.parse(proof.checked_at))||Date.parse(proof.checked_at)<Date.now()-30000||Date.parse(proof.checked_at)>Date.now()+5000)return fail(400);
  try{const upstream=await fetch(origin+'/rest/v1/rpc/pkc_spring_finish_scoped_card_review_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5500),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,Authorization:header,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify({p_decision:data.decision,p_version:data.version,p_approve:data.approve,p_note:data.note,p_reason:data.reason,p_proof:proof})});
   if(upstream.redirected||!upstream.ok)return fail(503);const r=await upstream.json();if(!exact(r,['decision','version','outcome'])||r.decision!==data.decision||r.version!==data.version||!['applied','stale','conflict','already_approved','already_returned'].includes(r.outcome))return fail(503);return Response.json(r,{headers});
  }catch{return fail(503);}
 }
 if(withdrawal){
  const valid=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),key=v=>v.subject+'|'+v.version;
  if(!valid(data,['season','cases'])||data.season!=='2027-spring'||!Array.isArray(data.cases)||data.cases.length<1||data.cases.length>100||data.cases.some(x=>!valid(x,['subject','version'])||!uuid.test(x.subject)||!Number.isInteger(x.version)||x.version<1||x.version>2147483647)||new Set(data.cases.map(key)).size!==data.cases.length)return fail(400);
  try{
   const upstream=await fetch(origin+'/rest/v1/rpc/pkc_oa_withdrawn_application_status_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify({p_cases:data.cases})});
   if(upstream.redirected||!upstream.ok)return fail(503);
   const r=await upstream.json(),requested=new Set(data.cases.map(key));
   if(!valid(r,['season','cases'])||r.season!==data.season||!Array.isArray(r.cases)||r.cases.length!==requested.size||r.cases.some(x=>!valid(x,['subject','version','cancelled'])||!uuid.test(x.subject)||!Number.isInteger(x.version)||typeof x.cancelled!=='boolean'||!requested.delete(key(x)))||requested.size)return fail(503);
   return Response.json(r,{headers});
  }catch{return fail(503);}
 }
 if(handoff){
  const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),key=v=>v.decision+'|'+v.version;
  if(!exact(data,['cases'])||!Array.isArray(data.cases)||data.cases.length<1||data.cases.length>50||data.cases.some(x=>!exact(x,['decision','version'])||!uuid.test(x.decision)||!Number.isInteger(x.version)||x.version<1||x.version>2147483647)||new Set(data.cases.map(key)).size!==data.cases.length)return fail(400);
  try{
   const upstream=await fetch(origin+'/rest/v1/rpc/pkc_oa_card_review_handoff_status_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify({p_decisions:data.cases})});
   if(upstream.redirected||!upstream.ok)return fail(503);const r=await upstream.json(),requested=new Set(data.cases.map(key));
   if(!exact(r,['cases'])||!Array.isArray(r.cases)||r.cases.length!==requested.size||r.cases.some(x=>!exact(x,['decision','version','outcome','disposition'])||!requested.delete(key(x))||!['pending','completed','stale'].includes(x.outcome)||(x.outcome==='completed'?!['approved','returned'].includes(x.disposition):x.disposition!==null))||requested.size)return fail(503);
   return Response.json(r,{headers});
  }catch{return fail(503);}
 }
 if(historyDetails||historyAvailability){
  const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
  const validCase=x=>exact(x,['subject','version','pics','card','result'])&&uuid.test(x.subject)&&Number.isInteger(x.version)&&x.version>0&&x.version<=2147483647&&typeof x.pics==='string'&&x.pics.length<=64&&typeof x.card==='string'&&x.card.length<=64&&['approved','returned'].includes(x.result);
  const key=x=>x.subject+'|'+x.version;
  let body,path;
  if(historyAvailability){if(!exact(data,['cases'])||!Array.isArray(data.cases)||data.cases.length<1||data.cases.length>50||data.cases.some(x=>!validCase(x))||new Set(data.cases.map(key)).size!==data.cases.length)return fail(400);path='pkc_oa_card_history_availability_v1';body={p_cases:data.cases};}
  else{if(!exact(data,['season','subject','version','pics','card','result'])||data.season!=='2027-spring')return fail(400);const {season,...c}=data;if(!validCase(c))return fail(400);path='pkc_oa_card_history_details_v1';body={p_subject:c.subject,p_version:c.version,p_pics:c.pics,p_card:c.card,p_result:c.result};}
  try{
   const upstream=await fetch(origin+'/rest/v1/rpc/'+path,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify(body)});
   if(upstream.redirected||!upstream.ok)return fail(historyDetails&&upstream.status===403?409:503);
   const result=await upstream.json();
   if(historyAvailability){const requested=new Set(data.cases.map(key));if(!exact(result,['cases'])||!Array.isArray(result.cases)||result.cases.length!==requested.size||result.cases.some(x=>!exact(x,['subject','version','available'])||typeof x.available!=='boolean'||!requested.delete(key(x)))||requested.size)return fail(503);}
   else if(!exact(result,['subject','season','version','picsVersion','cardVersion','name','uid','from','to'])||result.subject!==data.subject||result.season!==data.season||result.version!==data.version||result.picsVersion!==data.pics||result.cardVersion!==data.card)return fail(409);
   return Response.json(result,{headers});
  }catch{return fail(503);}
 }
 if(data?.season!=='2027-spring'||!uuid.test(data.subject))return fail(400);
 if(details){
  const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
  if(!exact(data,['season','subject','version','pics','card'])||!Number.isInteger(data.version)||data.version<1||typeof data.pics!=='string'||data.pics.length>64||typeof data.card!=='string'||data.card.length>64)return fail(400);
  try{
   const upstream=await fetch(origin+'/rest/v1/rpc/pkc_oa_card_review_details_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify({p_subject:data.subject,p_version:data.version,p_pics:data.pics,p_card:data.card})});
   if(upstream.redirected||!upstream.ok)return fail(503);
   const r=await upstream.json();
   if(!exact(r,['subject','season','version','picsVersion','cardVersion','name','uid','from','to'])||r.subject!==data.subject||r.season!==data.season||r.version!==data.version||r.picsVersion!==data.pics||r.cardVersion!==data.card)return fail(409);
   return Response.json(r,{headers});
  }catch{return fail(503);}
 }
 if(workflowResult){
  const valid=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
  if(!valid(data,['season','subject','version','pics','card','decision','result','reviewer','reason'])||!uuid.test(data.decision)||!uuid.test(data.reviewer)||data.reviewer===data.subject||!Number.isInteger(data.version)||data.version<1||typeof data.pics!=='string'||data.pics.length>64||typeof data.card!=='string'||data.card.length>64||!['approved','returned'].includes(data.result)||(data.result==='approved'?data.reason!=='':!['unreadable','date','mismatch','missing'].includes(data.reason)))return fail(400);
  try{
   const upstream=await fetch(origin+'/rest/v1/rpc/pkc_oa_record_card_review_result_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},body:JSON.stringify({p_subject:data.subject,p_version:data.version,p_pics:data.pics,p_card:data.card,p_decision:data.decision,p_result:data.result,p_reviewer:data.reviewer,p_reason:data.reason})});
   if(upstream.redirected||!upstream.ok)return fail(503);
   const r=await upstream.json();if(!valid(r,['decision','outcome'])||r.decision!==data.decision||!['applied','stale','closed','conflict'].includes(r.outcome))return fail(503);
   return Response.json(r,{headers});
  }catch{return fail(503);}
 }
 const decision=url.pathname==='/v1/card-result';
 if(decision&&(!uuid.test(data.decision)||!Number.isSafeInteger(data.version)||data.version<1||
  typeof data.pics!=='string'||data.pics.length>64||typeof data.card!=='string'||data.card.length>64||
  !['approved','returned'].includes(data.result)))return fail(400);
 try{
  const upstream=await fetch(origin+'/rest/v1/rpc/pkc_spring_card_authority_v1',{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),
   headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-card-authority':env.OA_CARD_AUTHORITY_KEY},
   body:JSON.stringify({p_action:decision?'decision':'proof',p_subject:data.subject,p_version:decision?data.version:null,
    p_pics:decision?data.pics:null,p_card:decision?data.card:null,p_decision:decision?data.decision:null,p_result:decision?data.result:null})
  });
  if(upstream.redirected||!upstream.ok)return fail(503);
  const result=await upstream.json();
  if(decision&&result?.decision!==data.decision||!decision&&result?.subject!==data.subject)return fail(503);
  return Response.json(result,{headers});
 }catch{return fail(503);}
}};

