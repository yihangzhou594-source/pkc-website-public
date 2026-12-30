// Intercept a *link* callback before the account SDK can exchange its code into
// primary storage. Ordinary Google sign-in without a pending link is untouched.
(()=>{
 const pending='pkc-google-link-pending',returned='pkc-google-link-return',feedback='pkc-google-link-feedback',key='sb-example-project-auth-token';
 const flowValid=x=>typeof x==='string'&&/^[a-z0-9_-]{1,128}$/i.test(x);
 function cleanup(flow){try{if(flowValid(flow)){const slot=key+'-flow-'+flow+'-code-verifier',value=localStorage.getItem(slot);localStorage.removeItem(slot);if(value!==null&&localStorage.getItem(key+'-code-verifier')===value)localStorage.removeItem(key+'-code-verifier');const slots=JSON.parse(localStorage.getItem(key+'-flows-code-verifier')||'[]');if(Array.isArray(slots))localStorage.setItem(key+'-flows-code-verifier',JSON.stringify(slots.filter(v=>v!==flow)));}}catch{}}
 try{
  const url=new URL(location.href),raw=sessionStorage.getItem(pending);let record;try{record=JSON.parse(raw);}catch{record={};}
  const hash=new URLSearchParams(url.hash.slice(1)),fields=['code','sb_flow_id','error','error_code','error_description','access_token','refresh_token','provider_token','provider_refresh_token','token_type','expires_at','expires_in','type'];
  const hasCallback=fields.some(field=>url.searchParams.has(field)||hash.has(field));
  if(raw===null||!hasCallback)return;record=record||{};
  const callbackCode=url.searchParams.get('code'),flow=url.searchParams.get('sb_flow_id'),badReturn=fields.slice(2).some(field=>url.searchParams.has(field)||hash.has(field)),errorCode=url.searchParams.get('error_code')||hash.get('error_code')||url.searchParams.get('error')||hash.get('error');
  // A provably different, normal SDK PKCE flow may proceed after our pending link expired.
  if(Number.isFinite(record.expires)&&record.expires<=Date.now()&&flowValid(flow)&&flow!==record.flowId&&localStorage.getItem(key+'-flow-'+flow+'-code-verifier')){sessionStorage.removeItem(pending);return;}
  // Never let this pending link callback enter the SDK's primary-session path.
  for(const field of fields){url.searchParams.delete(field);hash.delete(field);}
  url.hash=hash.toString();history.replaceState(null,'',url.pathname+url.search+url.hash);
  sessionStorage.removeItem(pending);sessionStorage.removeItem(returned);
  const current=JSON.parse(localStorage.getItem(key)),same=typeof record.expected==='string'&&record.expires>Date.now()&&current?.user?.id===record.expected;
  const codeOK=typeof callbackCode==='string'&&callbackCode.length>0&&callbackCode.length<=4096;
  const flowOK=flow===null||flowValid(record.flowId)&&flow===record.flowId;
  if(same&&codeOK&&flowOK&&!badReturn){
   window.__pkcGoogleLinkCallback=Object.freeze({expected:record.expected,code:callbackCode,flowId:flowValid(record.flowId)?record.flowId:null,...(Object.hasOwn(record,'verifier')?{verifier:record.verifier}:{}),expires:Math.min(record.expires,Date.now()+120000)});
   sessionStorage.setItem(returned,JSON.stringify({expected:record.expected,expires:window.__pkcGoogleLinkCallback.expires,status:'received'}));return;
  }
  if(!Object.hasOwn(record,'verifier'))cleanup(record.flowId);
  if(typeof record.expected==='string'&&record.expires>Date.now()&&!current?.user?.id){sessionStorage.setItem(returned,JSON.stringify({expected:record.expected,expires:Math.min(record.expires,Date.now()+120000),status:'session_expired'}));return;}
  if(same){sessionStorage.setItem(feedback,JSON.stringify({expected:record.expected,expires:Date.now()+120000,type:['identity_already_exists','identity_already_linked','email_exists'].includes(errorCode)?'identity_conflict':['bad_code_verifier','flow_state_not_found','flow_state_expired'].includes(errorCode)?'no_verifier':'cancelled'}));return;}
  window.addEventListener('load',()=>setTimeout(()=>{
   const note=document.createElement('p');note.setAttribute('role','status');note.textContent='登录账号已变化，未完成 Google 绑定回调。请使用原账号重新操作。';
   note.style.cssText='padding:12px;background:#fff5df;color:#663a00;text-align:center';document.body.prepend(note);
  },160),{once:true});
 }catch{}
})();