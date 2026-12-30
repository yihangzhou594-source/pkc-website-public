import {requestTimeout} from './request-timeout.js';
// Verification only. Native Supabase cannot move an already-linked Google identity
// across Auth UUIDs. Never delete, unlink, transfer, or modify either account here.
import {SUPABASE_URL,SUPABASE_KEY} from './season2027/supabase-public.js';
function isolatedProof(){
 const unique='pkc-legacy-proof-'+crypto.randomUUID(),memory=new Map();
 if(typeof window.supabase?.createClient!=='function') throw Error('legacy_proof_unavailable');
 const auth=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{storageKey:unique,
  storage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
  persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}}).auth;
 return {auth,clear:()=>memory.clear()};
}
const failure=()=>Error('legacy_proof_failed');
function hasGoogle(user){return !user?.is_anonymous&&Array.isArray(user?.identities)&&user.identities.some(i=>i?.provider==='google');}
async function currentGoogle(auth,expected){
 const r=await auth.getSession(),session=r.data?.session;
 if(r.error||session?.user?.id!==expected||!session.access_token)throw failure();
 const result=await auth.getUser(session.access_token);
 if(result.error||result.data?.user?.id!==expected||!hasGoogle(result.data.user))throw failure();
 return {token:session.access_token,user:result.data.user};
}
export async function verifyLegacyUidForGoogle({auth,expected,uid,password,createProofAuth=isolatedProof,fetcher=fetch}){
 // No account enumeration: all invalid/mismatching proofs return a generic error.
 if(typeof expected!=='string'||!expected||typeof uid!=='string'||!/^303\d{7}$/.test(uid)||typeof password!=='string'||!password||password.length>1024)throw failure();
 let proof;
 try{
  await currentGoogle(auth,expected);
  proof=createProofAuth();
  const email=uid+'@accounts.legacy.pkc.example.invalid';
  const result=await proof.auth.signInWithPassword({email,password});
  const session=result.data?.session,id=result.data?.user?.id;
  if(result.error||!id||session?.user?.id!==id||!session.access_token)throw failure();
  const verified=await proof.auth.getUser(session.access_token),user=verified.data?.user;
  if(verified.error||user?.id!==id||user.is_anonymous||user.email!==email)throw failure();
  // Exact historical site-account ownership, as the freshly authenticated UID.
  const query=new URL('/rest/v1/site_accounts',SUPABASE_URL);
  query.searchParams.set('select','user_id,university_id');query.searchParams.set('user_id','eq.'+id);
  query.searchParams.set('limit','2');
  const response=await fetcher(query.href,{headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+session.access_token},credentials:'omit',cache:'no-store',redirect:'manual',signal:requestTimeout(10000)});
  if(!response.ok||response.status!==200)throw failure();
  const rows=await response.json();
  if(!Array.isArray(rows)||rows.length!==1||rows[0]?.user_id!==id||rows[0]?.university_id!==uid)throw failure();
  await currentGoogle(auth,expected);
  // Distinct UUIDs are never merged, even if the Google account appears empty.
  // For the same UUID, both native methods were proved without changing credentials.
  return {status:id===expected?'already_linked':'separate_accounts'};
 }catch{throw failure();}
 finally{
  if(proof){
   // Revoke only this isolated password-proof session, never the primary Google
   // session or all sessions of the legacy account.
   try{await proof.auth.signOut({scope:'local'});}catch{}
   finally{proof.clear?.();}
  }
 }
}

const reqIdValid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const states=['none','source_proved','legacy_proved','awaiting_staff_review','cancelled','expired'];
async function rpcLink(token,action,requestId,payload,fetcher){
 const status=action==='status',name=status?'pkc_google_link_request_status_v1':'pkc_google_link_request_v1';
 if(!status&&!reqIdValid(requestId))throw Error('link_request_invalid');
 const r=await fetcher(SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:JSON.stringify(status?{}:{p_action:action,p_request_id:requestId,p_payload:payload}),cache:'no-store',credentials:'omit',redirect:'manual',signal:requestTimeout(12000)});
 let value;try{value=await r.json();}catch{}
 if(!r.ok||r.status!==200){
  const allowed=['recent_auth_required','link_proof_required','link_request_invalid','link_request_unavailable','link_manual_review_required','link_request_pending'];
  throw Error(allowed.includes(value?.message)?value.message:'link_request_unavailable');
 }
 if(!states.includes(value?.state)||!status&&value.request_id!==requestId||status&&typeof value.enabled!=='boolean'||
   value.state==='none'&&(value.request_id!==null||value.expires_at!==null)||
   value.state!=='none'&&(!reqIdValid(value.request_id)||!Number.isFinite(Date.parse(value.expires_at))))throw Error('link_request_unavailable');
 return {state:value.state,request_id:value.request_id,expires_at:value.expires_at,...(status?{enabled:value.enabled}:{})};
}
export async function assistedGoogleLink({auth,expected,action='status',requestId,uid,password,createProofAuth=isolatedProof,fetcher=fetch}){
 const original=await currentGoogle(auth,expected);
 if(action==='status'||action==='cancel'||action==='confirm'){
  const result=await rpcLink(original.token,action,requestId,action==='confirm'?{confirm:'REVIEW EMPTY GOOGLE ACCOUNT FOR RELEASE'}:{},fetcher);
  await currentGoogle(auth,expected);return result;
 }
 if(action!=='prove'||!reqIdValid(requestId)||!/^303[0-9]{7}$/.test(uid||'')||typeof password!=='string'||!password||password.length>1024)throw Error('link_request_invalid');
 let isolated;
 try{
  // Verify the UID before opening a request; wrong passwords leave no partial request.
  isolated=createProofAuth();const email=uid+'@accounts.legacy.pkc.example.invalid';
  const result=await isolated.auth.signInWithPassword({email,password}),session=result.data?.session,id=result.data?.user?.id;
  if(result.error||!id||id===expected||session?.user?.id!==id||!session.access_token)throw failure();
  const verified=await isolated.auth.getUser(session.access_token);
  if(verified.error||verified.data?.user?.id!==id||verified.data.user.is_anonymous||verified.data.user.email!==email)throw failure();
  const source=await currentGoogle(auth,expected);
  const begun=await rpcLink(source.token,'begin',requestId,{uid,confirm:'REQUEST ASSISTED LINK'},fetcher);
  if(begun.state==='awaiting_staff_review')return begun;
  if(!['source_proved','legacy_proved'].includes(begun.state))throw Error('link_request_invalid');
  const proved=await rpcLink(session.access_token,'prove_legacy',requestId,{confirm:'KEEP MY LEGACY ACCOUNT'},fetcher);
  if(proved.state!=='legacy_proved')throw Error('link_request_invalid');
  await currentGoogle(auth,expected);
  return proved;
 }finally{if(isolated){try{await isolated.auth.signOut({scope:'local'});}catch{}finally{isolated.clear?.();}}}
}
