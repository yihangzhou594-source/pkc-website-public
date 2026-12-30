import {requestTimeout} from './request-timeout.js';
// Account profile is independent of tournament registration. Use a verified subject
// and its original bearer explicitly so a cross-tab account switch cannot redirect a write.
import {SUPABASE_URL,SUPABASE_KEY} from './season2027/supabase-public.js';
const err=(message)=>new Error(message);
async function verified(auth,expected){
 const {data,error}=await auth.getSession();const session=data?.session;
 if(error||!expected||session?.user?.id!==expected||session.user.is_anonymous||!session.access_token)throw err('登录状态已变化，请重新登录。');
 const result=await auth.getUser(session.access_token);const user=result.data?.user;
 if(result.error||user?.id!==expected||user.is_anonymous)throw err('无法确认当前账号，请重新登录。');
 return {user,token:session.access_token};
}
async function call(fetcher,token,path,method='GET',body){
 const r=await fetcher(SUPABASE_URL+path,{method,headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store',redirect:'error'});
 if(!r.ok)throw err('账号设置暂时无法保存或读取，请稍后重试。');return r;
}
async function ownProfile(auth,expected,fetcher){
 const {user,token}=await verified(auth,expected);
 const rows=await (await call(fetcher,token,'/rest/v1/site_accounts?select=nickname&user_id=eq.'+encodeURIComponent(expected))).json();
 if(!Array.isArray(rows)||rows.length>1)throw err('无法核对账号资料。');
 const legacy=rows.length===1;
 return {token,user,kind:legacy?'uid':user.identities?.some(i=>i.provider==='google')?'google':'unclaimed',nickname:legacy?rows[0].nickname||'':typeof user.user_metadata?.nickname==='string'?user.user_metadata.nickname:''};
}
export async function readAccountProfile({auth,expected,fetcher=fetch}){
 const {kind,nickname}=await ownProfile(auth,expected,fetcher);return {kind,nickname};
}
export async function saveAccountProfile({auth,expected,nickname,password='',fetcher=fetch}){
 const chosen=typeof nickname==='string'?nickname.trim():'';
 if(!chosen||Array.from(chosen).length>30||/[\x00-\x1f\x7f]/.test(chosen))throw err('昵称须为 1–30 个字符。');
 if(password&&password.length<8)throw err('新密码至少需要 8 位。');
 const profile=await ownProfile(auth,expected,fetcher);const {kind,token}=profile;
 if(kind==='unclaimed')throw err('原 UID 账号尚未完成注册，请重新登录。');
 if(kind==='google'&&password)throw err('Google 登录账号请通过 Google 管理密码。');
 // Check the UI's expected account again before any write, while retaining the original verified bearer.
 const active=await auth.getSession();if(active.error||active.data?.session?.user?.id!==expected)throw err('登录状态已变化，请重新登录。');
 if(kind==='uid'){
  await call(fetcher,token,'/rest/v1/rpc/update_site_account','POST',{p_nickname:chosen});
  if(password)await call(fetcher,token,'/auth/v1/user','PUT',{password});
 }else{
  await call(fetcher,token,'/auth/v1/user','PUT',{data:{nickname:chosen}});
 }
 return {kind,nickname:chosen};
}

// Closure is a reversible review request, not an account deletion. Scope every RPC
// to a freshly verified current subject and keep the idempotency key caller-owned.
export async function accountClosure({auth,expected,action='status',requestId,confirm,fetcher=fetch}){
 const {token}=await verified(auth,expected);
 const endpoints={status:'pkc_account_closure_status_v1',request:'pkc_request_account_closure_v1',cancel:'pkc_cancel_account_closure_v1'};
 if(!Object.hasOwn(endpoints,action))throw err('closure_unavailable');
 if(action!=='status'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId||''))throw err('closure_unavailable');
 if(action==='request'&&confirm!=='DELETE MY ACCOUNT')throw err('confirmation_required');
 const active=await auth.getSession();if(active.error||active.data?.session?.user?.id!==expected)throw err('session_changed');
 const body=action==='status'?{}:action==='request'?{p_confirm:confirm,p_request_id:requestId}:{p_request_id:requestId};
 const response=await fetcher(SUPABASE_URL+'/rest/v1/rpc/'+endpoints[action],{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:requestTimeout(15000)});
 let value;try{value=await response.json()}catch{}
 if(!response.ok){const known=['recent_auth_required','closure_unavailable','request_stale','confirmation_required','application_active','team_active','join_request_pending','points_balance','order_pending','authority_unavailable','reviewer_grant'];const code=known.find(x=>value?.message===x);throw err(code||'closure_unavailable');}
 if(typeof value?.enabled!=='boolean'||!['none','pending'].includes(value.state)||!Array.isArray(value.blockers)||value.blockers.some(x=>typeof x!=='string')||(value.state==='pending'&&!/^[0-9a-f-]{36}$/i.test(value.request_id||'')))throw err('closure_unavailable');
 const after=await auth.getSession();if(after.error||after.data?.session?.user?.id!==expected)throw err('session_changed');
 return value;
}
