'use strict';
(() => {
 const form=document.querySelector('#login'),status=document.querySelector('#availability'),account=document.querySelector('#account'),enter=document.querySelector('#enter'),button=document.querySelector('#signin'),password=document.querySelector('#password'),toggle=document.querySelector('#toggle');
 const showForm=()=>{form.hidden=false;account.hidden=true;enter.hidden=true;};
 const describe=async()=>{
  const profile=await window.pkcOfficeIdentity();
  form.hidden=true;account.hidden=false;document.querySelector('#account-name').textContent=profile.alias+' · '+profile.role;
  status.textContent='已核对工作台身份。';
  document.querySelector('#account-status').textContent=profile.documents_enabled?'您的文书办理入口已开放。':'数据库已连接；正式办理尚未开放，等待组委会完成权限及流程验收。';
  enter.hidden=!profile.documents_enabled;
 };
 toggle.addEventListener('click',()=>{const show=password.type==='password';password.type=show?'text':'password';toggle.textContent=show?'隐藏密码':'显示密码';toggle.setAttribute('aria-pressed',String(show));});
 if(!window.pkcOfficeConfigured()){status.textContent='独立工作台数据库尚未接通，暂不开放登录或正式办理。';return;}
 (async()=>{try{await describe();}catch{showForm();status.textContent='请使用受组委会邀请的工作台账号登录。';}})();
 form.addEventListener('submit',async e=>{
  e.preventDefault();button.disabled=true;status.textContent='正在核对账号…';
  try{
   const client=window.pkcOfficeClient();
   const result=await client.auth.signInWithPassword({email:form.email.value.trim(),password:password.value});
   password.value='';
   if(result.error)throw Error('账号或密码不正确，或此账号尚未激活。');
   try{await describe();}catch(err){await client.auth.signOut();throw err;}
  }catch(e){showForm();status.textContent=e.message||'登录失败，请稍后再试。';}
  finally{button.disabled=false;}
 });
 document.querySelector('#signout').addEventListener('click',async()=>{try{await window.pkcOfficeClient().auth.signOut();location.reload();}catch{status.textContent='退出失败，请稍后重试。';}});
})();