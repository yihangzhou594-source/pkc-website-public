import {requestTimeout} from './request-timeout.js';
import {SUPABASE_URL,SUPABASE_KEY} from './season2027/supabase-public.js';
const primaryStorage='sb-example-project-auth-token';
const pendingKey='pkc-google-link-pending';
function createIsolatedLinkAuth(){
 const unique='pkc-google-link-isolated-'+crypto.randomUUID(),memory=new Map();
 const storage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)};
 if(typeof window.supabase?.createClient!=='function')throw Error('Google 绑定暂不可用，请稍后重试。');
 // The isolated password proof and PKCE slots never overwrite primary storage.
 const auth=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{storageKey:unique,storage,persistSession:true,
  flowType:'pkce',autoRefreshToken:false,detectSessionInUrl:false}}).auth;
 Object.defineProperty(auth,'pkcLinkVerifier',{value:flow=>{try{const key=typeof flow==='string'&&/^[a-z0-9_-]{1,128}$/i.test(flow)?unique+'-flow-'+flow+'-code-verifier':unique+'-code-verifier';const value=JSON.parse(memory.get(key));return validVerifier(value)?value:null;}catch{return null;}}});
 return auth;
}
function clearPending(){try{sessionStorage.removeItem(pendingKey);sessionStorage.removeItem('pkc-google-link-return');sessionStorage.removeItem('pkc-google-link-feedback');if(typeof window!=='undefined')delete window.__pkcGoogleLinkCallback;}catch{}}
// Keep the existing site UUID and session when linking a Google identity.
function callbackURL(location){
 return new URL('/login',location.origin).href;
}

export async function googleSignIn(auth,location){
 const {data,error}=await auth.getSession();
 if(error||data?.session?.user?.id&&!data.session.user.is_anonymous)
  throw Error('请在已登录账号的设置内绑定 Google。');
 if(typeof window!=='undefined'){const marker=getMarker();if(marker?.expected&&marker.expires>Date.now())throw Error('请先使用原 UID 账号登录并核对 Google 绑定结果。');}
 clearPending();
 const result=await auth.signInWithOAuth({provider:'google',options:{
  redirectTo:callbackURL(location),scopes:'openid email profile',queryParams:{prompt:'select_account'}
 }});
 if(result.error)throw Error('Google 登录暂不可用，请使用现有 UID 登录。');
}

export async function linkGoogle({auth,location,expected,password,createLinkAuth=createIsolatedLinkAuth}){
 if(typeof password!=='string'||!password||!expected)throw Error('请填写当前账号密码。');
 const first=await auth.getUser();
 const user=first.data?.user;
 if(first.error||user?.id!==expected||user.is_anonymous||!/^303\d{7}@accounts\.pokfulamkpl\.com$/.test(user.email||''))
  throw Error('请重新登录原有 UID 账号。');
 if(user.identities?.some(x=>x.provider==='google'))throw Error('该账号已绑定 Google，请刷新账号中心。');
 const isolated=createLinkAuth();
 const proof=await isolated.signInWithPassword({email:user.email,password});
 if(proof.error||proof.data?.user?.id!==expected||proof.data.user.is_anonymous||proof.data.session?.user?.id!==expected)
  throw Error('无法确认原账号密码。');
 const current=await auth.getUser();
 if(current.error||current.data?.user?.id!==expected)throw Error('登录状态已变化，请重试。');
 const result=await isolated.linkIdentity({provider:'google',options:{
  redirectTo:callbackURL(location),scopes:'openid email profile',queryParams:{prompt:'select_account'},skipBrowserRedirect:true
 }});
 if(result.error||typeof result.data?.url!=='string'){
  if(result.error?.code==='manual_linking_disabled'||result.error?.code==='manual_linking_not_enabled')throw Error('Google 手动绑定暂不可用，请联系工作人员。');
  throw Error('无法绑定此 Google 账号。若已关联其他账号，请联系组委会核对。');
 }
 const after=await auth.getUser();
 if(after.error||after.data?.user?.id!==expected)throw Error('登录状态已变化，请重试。');
 if(typeof window!=='undefined'){
  let persisted;try{persisted=JSON.parse(localStorage.getItem(primaryStorage));}catch{}
  if(persisted?.user?.id!==expected)throw Error('登录状态已变化，请重试。');
  // Keep only this isolated flow's verifier in tab-local transient state.
  const verifier=isolated.pkcLinkVerifier?.(result.data.flowId);if(!validVerifier(verifier))throw Error('无法安全保留绑定验证码，请重新操作。');
  try{clearPending();sessionStorage.setItem(pendingKey,JSON.stringify({expected,flowId:result.data.flowId,verifier,expires:Date.now()+600000}));}
  catch{throw Error('无法安全保留绑定状态，请重试。');}
 }
 location.assign(result.data.url);
}


const returnedKey='pkc-google-link-return',feedbackKey='pkc-google-link-feedback';
let completing=null;
const flowValid=x=>typeof x==='string'&&/^[a-z0-9_-]{1,128}$/i.test(x);
const validVerifier=x=>typeof x==='string'&&/^[a-z0-9._~-]{43,128}$/i.test(x);
function activeId(){try{return JSON.parse(localStorage.getItem(primaryStorage))?.user?.id||null;}catch{return null;}}
function getMarker(){try{return JSON.parse(sessionStorage.getItem(returnedKey));}catch{return null;}}
function updateMarker(marker,status){try{const current=getMarker();if(current?.expected===marker.expected&&current.expires===marker.expires)sessionStorage.setItem(returnedKey,JSON.stringify({...marker,status}));}catch{}}
function consumeVerifier(flow){
 const slot=flowValid(flow)?primaryStorage+'-flow-'+flow+'-code-verifier':primaryStorage+'-code-verifier';
 let raw=null;try{raw=localStorage.getItem(slot);localStorage.removeItem(slot);if(flowValid(flow)){if(raw!==null&&localStorage.getItem(primaryStorage+'-code-verifier')===raw)localStorage.removeItem(primaryStorage+'-code-verifier');const key=primaryStorage+'-flows-code-verifier',slots=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(slots))localStorage.setItem(key,JSON.stringify(slots.filter(x=>x!==flow)));}}catch{return null;}
 try{const stored=JSON.parse(raw);return typeof stored==='string'&&/^[a-z0-9._~-]{43,128}$/i.test(stored)?stored:null;}catch{return null;}
}
async function finishCallback({auth,expected,fetcher}){
 const record=window.__pkcGoogleLinkCallback,marker=getMarker();if(!record)return;
 if(record.expected!==expected||record.expires<=Date.now()||marker?.expected!==expected||marker.expires!==record.expires||activeId()!==expected){delete window.__pkcGoogleLinkCallback;return;}
 // Claim once before awaiting anything. The authorization code stays in memory only.
 delete window.__pkcGoogleLinkCallback;
 try{
  const {data,error}=await auth.getSession();if(error||!data?.session?.user?.id||!activeId())throw Error('session_expired');if(data.session.user.id!==expected||activeId()!==expected)throw Error('changed');
  const verifier=validVerifier(record.verifier)?record.verifier:record.verifier===undefined?consumeVerifier(record.flowId):null;if(!verifier)throw Error('no_verifier');
  const result=await fetcher(SUPABASE_URL+'/auth/v1/token?grant_type=pkce',{method:'POST',headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({auth_code:record.code,code_verifier:verifier}),credentials:'omit',cache:'no-store',redirect:'error',signal:requestTimeout(12000)});
  const body=await result.json();if(!result.ok){const reason=body?.code||body?.error_code;if(['identity_already_exists','identity_already_linked','email_exists'].includes(reason))throw Error('identity_conflict');if(['bad_code_verifier','flow_state_not_found','flow_state_expired','validation_failed'].includes(reason))throw Error('no_verifier');throw Error('exchange_failed');}
  // The original active UID session is retained; neither tokens nor another account
  // from the exchange are ever written to its storage or used as a login fallback.
  if(body?.user?.id!==expected||body.user.is_anonymous||typeof body.access_token!=='string'||!body.access_token||activeId()!==expected)throw Error('changed');
  updateMarker(marker,'exchanged');
 }catch(error){updateMarker(marker,['changed','identity_conflict','no_verifier','session_expired'].includes(error?.message)?error.message:'exchange_failed');}
}
export async function verifyGoogleLink({auth,expected,fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 if(!expected||!activeId()){const marker=getMarker();if(marker?.expected===expected)updateMarker(marker,'session_expired');return {user:null,message:'session_expired'};}if(activeId()!==expected)return {user:null,message:'changed'};
 if(window.__pkcGoogleLinkCallback){if(!completing)completing=finishCallback({auth,expected,fetcher}).finally(()=>{completing=null;});}
 if(completing)await completing;
 let marker=getMarker(),message='';try{const feedback=JSON.parse(sessionStorage.getItem(feedbackKey));if(feedback?.expected===expected&&feedback.expires>Date.now()){message=feedback.type==='identity_conflict'?'identity_conflict':feedback.type==='no_verifier'?'no_verifier':'cancelled';sessionStorage.removeItem(feedbackKey);}}catch{}
 if(marker&&marker.expected!==expected){try{sessionStorage.removeItem(returnedKey);}catch{}return {user:null,message:'changed'};}
 let user=null;
 for(const delay of marker&&marker.expires>Date.now()?[0,300,700,1400]:[0]){
  if(delay)await sleep(delay);
  if(!activeId()){if(marker)updateMarker(marker,'session_expired');return {user:null,message:'session_expired'};}if(activeId()!==expected)return {user:null,message:'changed'};
  const current=await auth.getSession();if(current.error||!current.data?.session?.user?.id){if(marker)updateMarker(marker,'session_expired');return {user:null,message:'session_expired'};}if(current.data.session.user.id!==expected)return {user:null,message:'changed'};
  const r=await auth.getUser(current.data.session.access_token);if(r.error&&(r.error.status===401||['session_not_found','session_expired','refresh_token_not_found','refresh_token_already_used'].includes(r.error.code))){if(marker)updateMarker(marker,'session_expired');return {user:null,message:'session_expired'};}
  if(activeId()!==expected)return {user:null,message:'changed'};
  user=!r.error&&r.data?.user?.id===expected&&!r.data.user.is_anonymous?r.data.user:null;
  if(user?.identities?.some(x=>x.provider==='google')){if(marker){try{sessionStorage.removeItem(returnedKey);}catch{}message='linked';}return {user,message};}
 }
 if(marker){message=['changed','identity_conflict','no_verifier','exchange_failed','session_expired'].includes(marker.status)?marker.status:'unconfirmed';if(message==='session_expired'&&user){updateMarker(marker,'received');message='unconfirmed';}if(marker.expires<=Date.now()){try{sessionStorage.removeItem(returnedKey);}catch{}}}
 return {user,message};
}