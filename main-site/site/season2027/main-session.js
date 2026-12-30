// Same auth storage and SDK version as the existing main-site client.
// Supabase handles refresh-token rotation and cross-tab locks. Authorization is
// still performed by server RPCs; local user fields are never used for roles.
import {SUPABASE_URL,SUPABASE_KEY} from './supabase-public.js';
export const SESSION_KEY='sb-example-project-auth-token';
let instance;
function auth(){
 if(!instance){
  if(typeof window.supabase?.createClient!=='function')throw Error('auth SDK unavailable');
  instance=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{storageKey:SESSION_KEY,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}});
 }
 return instance.auth;
}
const isMember=s=>typeof s?.access_token==='string'&&s.access_token.length>0&&typeof s?.user?.id==='string'&&s.user.id.length>0&&s.user.is_anonymous!==true&&Number.isFinite(s.expires_at)&&s.expires_at>Date.now()/1000;
const invalid=e=>e?.name==='AuthSessionMissingError'||['session_not_found','refresh_token_not_found','refresh_token_already_used','bad_jwt','invalid_grant'].includes(e?.code);
const transient=e=>!invalid(e)&&(!e||e.name==='AuthRetryableFetchError'||e.name==='TypeError'||e.status===0||e.status===429||e.status>=500);
const cleared=()=>({state:'signed-out',session:null});
const unavailable=()=>({state:'unavailable',session:null});
export async function sessionSnapshot({verify=false}={}){
 try{
  const a=auth(),{data,error}=await a.getSession();
  if(error)return transient(error)?unavailable():cleared();
  const s=data?.session;if(!isMember(s))return cleared();
  if(verify){
   const {data:verified,error:verificationError}=await a.getUser(s.access_token);
   if(verificationError)return transient(verificationError)?unavailable():cleared();
   if(verified?.user?.id!==s.user.id||verified.user.is_anonymous===true)return cleared();
  }
  return {state:'authenticated',session:s};
 }catch(error){return invalid(error)?cleared():unavailable();}
}
export function updateRegistrationChrome(state){
 const en=/^en/i.test(document.documentElement.lang);
 for(const link of document.querySelectorAll('.pkc-static-header .header-cta')){
  const label=en?'Account':'账号中心';
  if(link.textContent!==label)link.textContent=label;
  if(link.dataset.authStatus!==state)link.dataset.authStatus=state;
 }
 for(const link of document.querySelectorAll('[data-registration-signin]'))link.hidden=state!=='signed-out';
}
