import {sessionSnapshot,SESSION_KEY} from './main-session.js';
import {validateNotificationSnapshot,retainAuthorizedRows,validateNotificationReceipt} from './notification-state.js';
const root=document.getElementById('notification-center');
if(root){
 const api='https://oa.pkc.example.invalid/api/notifications';
 const words={
 registration_start:['提交预注册','Submit pre-registration'],registration_returned:['报名资料被退回，请补正','Registration returned; review and update'],registration_cancelled:['预注册已撤回','Pre-registration withdrawn'],registration_pending:['预注册已提交，查看证件上传与核验进度','Pre-registration submitted; check card upload and verification'],registration_approved:['资格审核通过','Eligibility approved'],registration_accepted:['正式报名成功','Registration accepted'],registration_withdrawn:['队伍已正式退赛','Team officially withdrawn'],registration_disqualified:['队伍已取消参赛资格','Team disqualified'],team_join_request:['队伍有待处理的加入申请','A team join request needs attention'],team_create:['创建或加入队伍','Create or join a team'],team_commitment:['确认参赛时间承诺','Confirm attendance commitment'],team_submit:['提交队伍正式报名','Submit team registration'],permission:['已具备工作台选手权限','Player workbench access available'],match:['本队比赛已公布或更新','Team match published or updated'],official_result:['本队官方赛果已公布或更新','Team official result published or updated'],availability:['待回复比赛约时','Reply to match availability'],document:['有权查看的文书已更新','An accessible document has changed'],reschedule:['改期记录已更新','Rescheduling record updated'],adjudication:['工作台裁决事项已更新','An accessible adjudication item has changed']};
 // The shared preference is authoritative during the synchronous language event;
 // document.lang may still reflect the previous render until the registration UI updates.
 const en=()=>{const preferred=window.pkcLanguage?.get();return preferred==='en'||(preferred!=='zh'&&/^en/i.test(document.documentElement.lang));};
 const t=(zh,eng)=>en()?eng:zh;
 const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text)x.textContent=text;if(cls)x.className=cls;return x;};
 let rows=[],epoch=0,owner=null,getAbort,readAbort,verified=false,pending=false,issue=null,checking=false,reading=false,changed=false,readFailure=false,paused=false;
 const dest={registration:'/season2027/my-registration#registration-center',office:'https://oa.pkc.example.invalid/',schedule:'/schedule'};
 const fmt=v=>new Intl.DateTimeFormat(en()?'en-HK':'zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(new Date(v));
 const inactiveWords={registration_start:['预注册尚未提交','Pre-registration not submitted'],registration_returned:['报名资料已退回','Registration returned'],team_create:['尚未组队','Not yet in a team'],team_commitment:['参赛时间承诺尚未确认','Attendance commitment not yet confirmed'],team_submit:['队伍尚未完成正式报名','Team registration not yet submitted'],team_join_request:['队伍有加入申请记录','Team join request recorded']};
 const timeCaption=row=>row.kind==='match'?t('开赛时间','Scheduled start'):row.kind==='official_result'?t('赛果确认时间','Result confirmed'):row.kind==='availability'?t('回复截止','Reply deadline'):'';
 const messages={
  unavailable:['暂时无法读取通知，请重试。','Notifications unavailable. Please retry.'],
  login:['登录状态需要重新核对，请登录账号中心。','Your sign-in needs verification. Sign in to your account.'],signin:['请先登录账号中心以查看通知。','Sign in to your account to view notices.'],
  permission:['当前通知不可查看，请重新核对。','Notices are not currently accessible. Check again.'],
  disabled:['通知中心当前未启用。','The notification centre is not currently enabled.']
 };
 const clearProjection=(reason,subject=null)=>{rows=[];owner=subject;verified=false;changed=false;readFailure=false;issue=reason;};
 const reset=()=>{++epoch;getAbort?.abort();readAbort?.abort();checking=false;reading=false;pending=false;clearProjection(null);};
 const boundary=status=>status===401?'login':status===403?'permission':status===404?'disabled':null;
 const stale=()=>verified&&(issue==='unavailable'||pending);
 function statusText(){
  if(pending)return t('正在读取…','Loading…');
  if(verified&&issue==='unavailable')return readFailure?t('未能确认已阅，请刷新核对。上次核对记录，当前未能核实。','Read status was not confirmed. Refresh to check. Last verified records; current status is unverified.'):t('上次核对记录，当前未能核实。','Last verified records; current status is unverified.');
  if(changed)return t('通知状态已更新，请刷新查看最新列表。','Notices have changed. Refresh for the current list.');
  return t(rows.filter(r=>r.action).length+' 项待办 · '+rows.filter(r=>!r.seen_at).length+' 条未读',rows.filter(r=>r.action).length+(rows.filter(r=>r.action).length===1?' task · ':' tasks · ')+rows.filter(r=>!r.seen_at).length+' unread');
 }
 const refreshLabel=()=>changed?t('通知状态已更新，点击刷新','Notices updated — refresh'):t('刷新','Refresh');
 function makeRefresh(label){
  const b=el('button',label,changed?'btn':'btn ghost');b.id='notification-refresh';b.type='button';b.disabled=pending||reading;b.addEventListener('click',()=>void load());return b;
 }
 function refreshChrome(){const b=root.querySelector('#notification-refresh'),status=root.querySelector('#notification-status');if(b){b.textContent=refreshLabel();b.className=changed?'btn':'btn ghost';}if(status)status.textContent=statusText();}
 function render(){
  root.hidden=false;root.setAttribute('aria-busy',String(pending));root.setAttribute('data-pkc-loading',String(pending&&!verified));
  if(!verified){
   const message=el('p',pending||issue===null?t('正在读取…','Loading…'):t(...messages[issue]),issue!==null&&!pending?'rc-notice warn':'muted');message.id='notification-status';message.setAttribute('role','status');root.replaceChildren(message);
   if(!pending&&issue!==null){if(issue==='login'||issue==='signin'){const a=el('a',t('登录账号中心','Sign in to your account'),'btn');a.href='/login';root.append(a);}root.append(makeRefresh(t('重试','Retry')));}
   return;
  }
  const status=el('p',statusText(),stale()?'rc-notice warn':'muted');status.id='notification-status';status.setAttribute('role','status');
  root.replaceChildren(status,el('p',t('站内已阅仅记录你看过此通知，不代表正式送达、知悉回执、批准或事项完成。请在来源页面办理。','Read status only records viewing. It is not formal delivery, acknowledgement, approval or task completion. Complete actions on the source page.'),'muted'),makeRefresh(refreshLabel()));
  if(!rows.length){if(!stale()&&!changed)root.append(el('p',t('暂无待办或通知。','No tasks or notifications.')));return;}
  const ul=el('ul','','pkc-notice-list');root.append(ul);
  for(const row of rows){
   const actionable=row.action&&!stale(),li=el('li','','pkc-notice-row'),title=el('strong',stale()&&row.kind==='permission'?t('上次已获工作台选手授权','Previously reported workbench access'):t(...(!actionable&&inactiveWords[row.kind]||words[row.kind]))),caption=timeCaption(row);
   const meta=el('p',(stale()?t('上次记录','Previous record'):actionable?t('待办理','Action required'):t('通知','Notice'))+' · '+(row.seen_at?t('已阅','Read'):t('未读','Unread'))+(row.time?' · '+(caption?caption+' · ':'')+fmt(row.time)+' HKT':''),'muted');
   const actions=el('div','','pkc-notice-actions'),a=el('a',stale()?t('查看来源','View source'):actionable?t('前往办理','Open task'):t('查看详情','View details'),'btn ghost');a.href=dest[row.section]||'https://oa.pkc.example.invalid/';actions.append(a);
   if(!row.seen_at&&!stale()){const b=el('button',t('标记已阅','Mark read'),'btn ghost');b.type='button';b.disabled=reading;b.addEventListener('click',()=>void read(row));actions.append(b);}
   li.append(title,meta,actions);ul.append(li);
  }
 }
 // Never infer a new owner from an unavailable check. A confirmed account
 // change replaces the old private projection before asking for its new data.
 function sameOwner(s,subject){
  if(s.state==='unavailable'){issue='unavailable';return false;}
  if(s.state!=='authenticated'){clearProjection('login');return false;}
  if(s.session.user.id!==subject){clearProjection(null,s.session.user.id);queueMicrotask(()=>void load());return false;}
  return true;
 }
 async function load({silent=false}={}){
  if(paused||reading)return;if(checking){if(silent||pending)return;++epoch;getAbort?.abort();checking=false;}
  checking=true;const n=++epoch,controller=new AbortController();getAbort=controller;
  let timer,redraw=!silent;
  if(!silent){pending=true;render();}
  try{
   const snap=await sessionSnapshot();if(n!==epoch)return;
   if(snap.state==='unavailable'){if(issue!=='unavailable'){issue='unavailable';redraw=true;}return;}
   if(snap.state!=='authenticated'){clearProjection(owner?'login':'signin');redraw=true;return;}
   const subject=snap.session.user.id;
   if(owner!==subject){clearProjection(null,subject);pending=true;redraw=true;render();}
   timer=setTimeout(()=>controller.abort(),12000);
   const r=await fetch(api,{headers:{Authorization:'Bearer '+snap.session.access_token},credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
   if(n!==epoch)return;
   const accessBoundary=boundary(r.status);
   if(accessBoundary){clearProjection(accessBoundary,subject);redraw=true;return;}
   if(!r.ok)throw Error('notification unavailable');
   const fresh=validateNotificationSnapshot(await r.json());if(n!==epoch)return;
   const now=await sessionSnapshot();if(n!==epoch)return;if(!sameOwner(now,subject)){redraw=true;return;}
   const wasStale=issue!==null||readFailure;issue=null;readFailure=false;
   if(!silent||!verified){rows=fresh;verified=true;changed=false;redraw=true;}
   else{
    const differs=JSON.stringify(fresh)!==JSON.stringify(rows);
    const retained=retainAuthorizedRows(rows,fresh);rows=retained.rows;changed=differs;redraw=redraw||retained.revoked||wasStale;
   }
  }catch(e){if(n===epoch){if(issue!=='unavailable'){issue='unavailable';redraw=true;}}}
  finally{clearTimeout(timer);if(n===epoch){checking=false;pending=false;if(redraw)render();else if(verified)refreshChrome();}}
 }
 async function read(row){
  if(paused||reading||pending||!verified||issue!==null||row.seen_at||!rows.some(x=>x.key===row.key&&x.seen_at===null))return;
  // A read-only silent refresh may be superseded by this explicit receipt.
  // The write itself is never automatically retried.
  if(checking){++epoch;getAbort?.abort();checking=false;}
  const subject=owner,n=epoch,controller=new AbortController();readAbort=controller;reading=true;let timer,refreshAfter=false;render();
  try{
   const s=await sessionSnapshot();if(n!==epoch||!subject)return;if(!sameOwner(s,subject))return;
   timer=setTimeout(()=>controller.abort(),12000);
   const r=await fetch(api+'/read',{method:'POST',headers:{Authorization:'Bearer '+s.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({key:row.key}),credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
   if(n!==epoch)return;
   if(r.status===404){issue='unavailable';readFailure=true;refreshAfter=true;return;}
   const accessBoundary=boundary(r.status);if(accessBoundary){clearProjection(accessBoundary,subject);return;}
   if(!r.ok)throw Error('read failed');
   const seenAt=validateNotificationReceipt(await r.json());if(n!==epoch)return;
   const current=await sessionSnapshot();if(n!==epoch||!sameOwner(current,subject))return;
   rows=rows.map(x=>x.key===row.key?{...x,seen_at:seenAt}:x);
  }catch{if(n===epoch){issue='unavailable';readFailure=true;}}
  finally{clearTimeout(timer);if(n===epoch){reading=false;render();if(refreshAfter)void load();}}
 }
 document.addEventListener('pkc:language',render);document.addEventListener('pkc-language-change',render);
 window.addEventListener('storage',e=>{if(e.key!==SESSION_KEY&&e.key!==null)return;let next=null;try{next=JSON.parse(e.newValue)?.user?.id||null;}catch{}if(next===owner){if(!paused)void load({silent:true});return;}reset();render();if(!paused)void load();});
 window.addEventListener('pagehide',e=>{if(e.persisted){paused=true;reset();render();}});
 window.addEventListener('pageshow',e=>{if(e.persisted){paused=false;void load();}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!paused)void load({silent:true});});
 void load();
}
