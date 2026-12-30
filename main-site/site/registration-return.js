// Only the registration entry may request this exact same-origin continuation.
(()=>{
 const pending='pkc-registration-return',target='/season2027/my-registration';
 const key='sb-example-project-auth-token';
 const query=new URLSearchParams(location.search);
 try{
  if(query.getAll('return').length===1&&query.get('return')===target)sessionStorage.setItem(pending,String(Date.now()+600000));
  else if(query.has('return'))sessionStorage.removeItem(pending);
  const expiry=Number(sessionStorage.getItem(pending));
  if(!Number.isFinite(expiry)||expiry<Date.now()){sessionStorage.removeItem(pending);return;}
  let completedSubject=null;
  window.pkcRegistrationReturn=(subject)=>{
   if(completedSubject===subject&&subject)return true;
   if(Date.now()>expiry){sessionStorage.removeItem(pending);return false;}
   try{
    const s=JSON.parse(localStorage.getItem(key));
    // Called only after the account page has verified an existing account or completed its UID claim.
    if(subject&&s?.user?.id===subject&&s.user.is_anonymous!==true&&s.access_token&&Number.isFinite(s.expires_at)&&s.expires_at>Date.now()/1000+5){
     completedSubject=subject;sessionStorage.removeItem(pending);location.replace(target);return true;
    }
   }catch{/* let normal account login handle unavailable storage */}return false;
  };
 }catch{/* optional storage */}
})();

// Fixed OA continuation only: no arbitrary destination, no token in storage or URL.
(()=>{
 const pending='pkc-oa-workbench-return',destination='https://oa.pkc.example.invalid/oa-bridge/start?view=home';
 const key='sb-example-project-auth-token',query=new URLSearchParams(location.search);
 if(location.origin!=='https://pkc.example.invalid')return;
 try{
  if(query.getAll('return').length===1&&query.get('return')==='oa-workbench')sessionStorage.setItem(pending,String(Date.now()+600000));
  else if(query.has('return'))sessionStorage.removeItem(pending);
  const expiry=Number(sessionStorage.getItem(pending));if(!Number.isFinite(expiry)||expiry<Date.now()){sessionStorage.removeItem(pending);return;}
  const check=()=>{if(Date.now()>expiry){sessionStorage.removeItem(pending);clearInterval(timer);return;}
   try{const s=JSON.parse(localStorage.getItem(key));if(s?.user?.id&&s.user.is_anonymous!==true&&s.access_token&&Number.isFinite(s.expires_at)&&s.expires_at>Date.now()/1000+5){sessionStorage.removeItem(pending);clearInterval(timer);location.replace(destination);}}catch{}
  };
  const timer=setInterval(check,450);check();
 }catch{}
})();
