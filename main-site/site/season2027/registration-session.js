import {SESSION_KEY,sessionSnapshot,updateRegistrationChrome} from './main-session.js';
let seq=0,last='unavailable';
async function check(){
 const epoch=++seq;
 const result=await sessionSnapshot({verify:true});
 if(epoch!==seq)return;
 last=result.state;updateRegistrationChrome(last);
}
window.addEventListener('storage',event=>{if(event.key===SESSION_KEY||event.key===null){++seq;last='unavailable';updateRegistrationChrome(last);check();}});
window.addEventListener('pageshow',event=>{if(event.persisted)check();});
window.addEventListener('focus',check);
document.addEventListener('pkc-language-change',()=>updateRegistrationChrome(last));
check();
