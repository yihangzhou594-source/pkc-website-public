import {SESSION_KEY,sessionSnapshot} from './season2027/main-session.js';

const main='https://pkc.example.invalid',office='https://oa.pkc.example.invalid';
const status=document.querySelector('#proof-status'),exact=/^[a-f0-9]{64}$/;
const en=window.pkcLanguage?.get()==='en',say=(zh,english)=>en?english:zh;
const finish=(zh,english)=>{status.setAttribute('aria-busy','false');status.textContent=say(zh,english);};
if(en){document.documentElement.lang='en';document.querySelector('h1').textContent='Verify website identity';document.title='Verify website identity | Pokfulam King’s Cup';status.textContent='Connecting to the event workbench…';document.querySelector('#proof-status + p').textContent='This window only verifies your current website account. No password is required; you can close it at any time.';}
const params=new URLSearchParams(location.search),state=params.get('state'),silent=params.get('mode')==='silent',opener=silent?window.parent:window.opener;
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
const storedId=()=>{try{return JSON.parse(localStorage.getItem(SESSION_KEY))?.user?.id||null;}catch{return null;}};
let used=false,deadline=Date.now()+45000;
try{history.replaceState(null,'',location.pathname);}catch{used=true;}
if(used||location.origin!==main||(silent?window.top===window.self:window.top!==window.self)||!opener||params.size!==(silent?2:1)||!exact.test(state||'')){
 finish('身份续验入口已失效，请关闭本窗口并从工作台重新打开。','Identity verification link expired. Close this window and open it again from the workbench.');
}else{
 const reply=(type,data={})=>opener.postMessage({type,state,...data},office);
 const fail=(code,message)=>{const translations={unavailable:'Website sign-in could not be verified.',expired:'Identity verification has expired.', 'signed-out':'Website sign-in expired; sign in again on the website.', 'account-changed':'The website and workbench accounts differ. Check and reconnect.'};finish(message,translations[code]||'Verification failed.');reply('pkc-review-error',{code});};
 const timer=setTimeout(()=>{used=true;finish('身份续验已过期，请从工作台重新打开。','Identity verification has expired. Open it again from the workbench.');},45000);
 window.addEventListener('message',async event=>{
  const value=event.data;
  if(used||Date.now()>=deadline||event.origin!==office||event.source!==opener||value?.type!=='pkc-review-request'||value.state!==state||!exact.test(value.accountProof||''))return;
  used=true;
  try{
   const snapshot=await sessionSnapshot({verify:true}),userId=snapshot.session?.user?.id,token=snapshot.session?.access_token;
   if(snapshot.state==='unavailable'){fail('unavailable','暂时无法核对官网登录状态。');return;}
   if(Date.now()>=deadline){fail('expired','身份续验已过期。');return;}
   if(snapshot.state!=='authenticated'||!userId||typeof token!=='string'||token.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token)){fail('signed-out','官网登录已失效，请返回官网重新登录。');return;}
   const proof=await digest('pkc-oa-review|'+state+'|'+userId);
   if(proof!==value.accountProof||storedId()!==userId||Date.now()>=deadline){fail('account-changed','官网账号与工作台身份不同，请核对后重新连接。');return;}
   // Do not send refresh credentials, email or raw subject; use only the exact opener origin.
   reply('pkc-review-token',{accessToken:token});finish('官网身份已核对，可以关闭本窗口。','Website identity verified. You can close this window.');
  }catch{fail('unavailable','暂时无法核对官网登录状态。');}
  finally{clearTimeout(timer);}
 });
 reply('pkc-review-ready');
}
