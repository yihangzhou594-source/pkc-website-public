import {requestTimeout} from './request-timeout.js';
import {SESSION_KEY,sessionSnapshot} from './season2027/main-session.js';

(async()=>{
 const mainOrigin='https://pkc.example.invalid';
 const officeOrigin='https://oa.pkc.example.invalid';
 const status=document.querySelector('#oa-status');
 const login=document.querySelector('#oa-login');
 const retry=document.querySelector('#oa-retry'),registration=document.querySelector('#oa-registration');
 const en=window.pkcLanguage?.get()==='en',say=(zh,english)=>en?english:zh;
 if(en){document.documentElement.lang='en';document.querySelector('h1').textContent='Connect to the event workbench';document.title='Connect to the event workbench | Pokfulam King’s Cup';document.querySelector('#oa-login a').textContent='Sign in to the website';document.querySelector('#oa-retry a').textContent='Reconnect';document.querySelector('#oa-registration a').textContent='Check registration';document.querySelector('#oa-back').textContent='Return to the workbench';status.textContent='Checking website sign-in.';}
 const states=new URLSearchParams(location.search);
 const state=states.get('state');

 const showRetry=(zh,english,{checkAccount=false,checkRegistration=false}={})=>{
  status.setAttribute('aria-busy','false');status.setAttribute('role','alert');status.textContent=say(zh,english);retry.hidden=false;
  login.hidden=!checkAccount;registration.hidden=!checkRegistration;
  // A confirmed invalid bearer must not immediately return to this bridge from
  // the account page's existing automatic continuation. Reconnect explicitly.
  if(checkAccount){try{sessionStorage.removeItem('pkc-oa-workbench-return');}catch{}document.querySelector('#oa-login a').setAttribute('href','/login');}
 };
 const failedExchange=code=>{
  if(code===401)return showRetry('官网登录状态未能通过核对。请在账号中心重新确认登录，再手动重新连接。','Website sign-in could not be verified. Check your account, then reconnect manually.',{checkAccount:true});
  if(code===403)return showRetry('当前账号未获工作台授权，或连接已过期。请核对报名是否成功；获邀管理员请联系主席确认。','This account is not authorized for the workbench, or the connection has expired. Check your registration or, for an invited administrator, contact the chair.',{checkRegistration:true});
  if(code===429)return showRetry('连接请求过于频繁。请稍候片刻再重新连接。','Too many connection requests. Wait a moment before reconnecting.');
  if([400,409,410].includes(code))return showRetry('连接状态已变化或过期，请重新连接。','The connection has changed or expired. Reconnect.');
  showRetry('暂时无法连接工作台。请检查网络，稍后重新连接。','The workbench is temporarily unavailable. Check your connection and try again.');
 };
 try{history.replaceState(null,'',location.pathname);}
 catch{showRetry('无法安全连接，请重新从工作台开始。','A secure connection could not be established. Start again from the workbench.');return;}

 if(window.top!==window.self){
  showRetry('请在浏览器标签页直接打开赛事工作台。','Open the workbench directly in a browser tab.');
  return;
 }

 if(location.origin!==mainOrigin||states.size!==1||!/^[a-f0-9]{64}$/.test(state||'')){
  showRetry('此连接已失效，请重新连接赛事工作台。','This connection has expired. Reconnect to the workbench.');
  return;
 }

 const snapshot=await sessionSnapshot();
 if(snapshot.state==='unavailable'){showRetry('暂时无法核对官网登录状态，请稍后重试。','Website sign-in could not be checked. Try again shortly.');return;}
 const candidate=snapshot.session?.access_token;
 const token=typeof candidate==='string'&&candidate.length<=4096&&/^[\w-]+\.[\w-]+\.[\w-]+$/.test(candidate)?candidate:null;

 if(!token){
  status.setAttribute('aria-busy','false');status.textContent=say('请先登录官网，登录成功后将自动返回赛事工作台。','Sign in to the website first. You will return to the workbench automatically.');
  login.hidden=false;
  return;
 }

 const expected=snapshot.session.user.id;
 const idInStorage=()=>{try{return JSON.parse(localStorage.getItem(SESSION_KEY))?.user?.id||null;}catch{return null;}};
 let changed=false;
 window.addEventListener('storage',event=>{
  if((event.key===SESSION_KEY||event.key===null)&&idInStorage()!==expected)changed=true;
 });
 if(idInStorage()!==expected){showRetry('官网登录账号已变化，请重新连接。','Your website account changed. Reconnect.');return;}
 async function clearOldOffice(){
  try{
   const accountProof=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pkc-main-logout|'+expected))),x=>x.toString(16).padStart(2,'0')).join('');
   await fetch(officeOrigin+'/api/auth/main/bridge/logout',{method:'POST',credentials:'include',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({accountProof}),signal:requestTimeout(5000)});
  }catch{}
 }
 try{
  const response=await fetch(officeOrigin+'/api/auth/main/bridge/exchange',{
   method:'POST',credentials:'include',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
   body:JSON.stringify({state}),signal:requestTimeout(8000)
  });
  if(!response.ok){failedExchange(response.status);return;}
  const {redirect}=await response.json();
  if(changed||idInStorage()!==expected){
   await clearOldOffice();
   showRetry('官网登录账号已变化，请重新连接赛事工作台。','Your website account changed. Reconnect to the workbench.');return;
  }
  const target=new URL(redirect);
  const view=target.searchParams.get('view');
  if(!['home','matches','documents'].includes(view)||redirect!==officeOrigin+'/?view='+view)throw new Error();
  location.replace(redirect);
 }catch{failedExchange(503);}
})();

