// OA logout synchronization accepts only an account-bound, browser-issued ticket.
(() => {
 const requestTimeout=milliseconds=>{
  if(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function')return AbortSignal.timeout(milliseconds);
  const controller=new AbortController();
  const timer=setTimeout(()=>{try{controller.abort(new DOMException('The operation timed out.','TimeoutError'));}catch{controller.abort();}},milliseconds);
  timer?.unref?.();
  return controller.signal;
 };
 const storageKey='sb-example-project-auth-token',noticeKey='pkc-oa-logout-notice';
 function notice(kind){
  const run=()=>{
   try{
    if(document.getElementById('oa-logout-notice'))return;
    const en=(window.pkcLanguage?.get()||localStorage.getItem('hoks-language'))==='en',box=document.createElement('p');
    box.id='oa-logout-notice';box.setAttribute('role','status');
    box.style.cssText='position:fixed;top:12px;left:12px;right:12px;z-index:9999;margin:0 auto;max-width:960px;padding:12px 16px;border:1px solid #dfbe7a;background:#fff6de;color:#6a4c14;font:14px/1.5 system-ui,sans-serif';
    box.textContent=kind==='revocation'?(en?'You have signed out locally, but server revocation could not be confirmed.':'已在本设备退出，但未能确认服务器会话撤销。'):(en?'The workbench has signed out. Your website session was not changed. Sign out directly if needed.':'工作台已退出；官网当前账号未同步退出。如需退出，请在账号中心操作。');
    document.body.prepend(box);
   }catch{}
  };
  const show=()=>setTimeout(run,160);
  if(document.readyState==='complete')show();else window.addEventListener('load',show,{once:true});
 }
 try{const saved=sessionStorage.getItem(noticeKey);if(saved){sessionStorage.removeItem(noticeKey);notice(saved);}}catch{}
 const url=new URL(location.href),state=url.searchParams.get('oa_logout');
 if(!state)return;
 url.searchParams.delete('oa_logout');
 const clean=url.pathname+url.search+url.hash;
 try{history.replaceState(null,'',clean);}catch{/* do not prevent revocation */}
 if(!/^[a-f0-9]{64}$/.test(state)){notice('unchanged');return;}
 async function sync(){
  let original,session;
  try{original=localStorage.getItem(storageKey);session=JSON.parse(original);}catch{notice('unchanged');return;}
  if(!session?.user?.id||session.user.is_anonymous===true)return;
  try{
   const response=await fetch('https://oa.pkc.example.invalid/api/auth/main/bridge/logout-ticket',{
    method:'POST',credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({state}),signal:requestTimeout(6000)
   });
   if(!response.ok)throw Error();
   const {accountProof}=await response.json();
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pkc-oa-logout|'+state+'|'+session.user.id))),x=>x.toString(16).padStart(2,'0')).join('');
   if(hash!==accountProof||localStorage.getItem(storageKey)!==original){notice('unchanged');return;}
  }catch{notice('unchanged');return;}
  // Read the exact same storage record immediately before removal. A changed
  // identity or rotated token is preserved instead of revoking a newer session.
  try{if(localStorage.getItem(storageKey)!==original){notice('unchanged');return;}localStorage.removeItem(storageKey);}catch{notice('unchanged');return;}
  let failed=true;
  if(typeof session.access_token==='string'&&session.access_token){
   try{
    const r=await fetch('https://example-project.supabase.invalid/auth/v1/logout?scope=local',{
     method:'POST',credentials:'omit',cache:'no-store',redirect:'error',keepalive:true,signal:requestTimeout(6000),
     headers:{'apikey':'LOCAL_ONLY_PUBLISHABLE_KEY','Authorization':'Bearer '+session.access_token}
    });failed=!r.ok;
   }catch{}
  }
  if(failed){try{sessionStorage.setItem(noticeKey,'revocation');}catch{notice('revocation');}}
  // Reload to discard the old hydrated React/SDK session. The address has no ticket.
  location.replace(clean);
 }
 void sync();
})();
