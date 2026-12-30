import {requestTimeout} from '../request-timeout.js';
import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';
const settingsURL='https://oa.pkc.example.invalid/api/event/public';
const lang=()=>window.pkcSeasonLanguage?.get?.()||(/^en/i.test(document.documentElement.lang)?'en':'zh');
const en=()=>lang()==='en';
const add=(parent,tag,value)=>{const node=document.createElement(tag);node.textContent=value;parent.append(node);return node;};
const setText=(node,zh,enText)=>{if(!node)return;node.dataset.en=enText;node.dataset.zhOriginal=zh;node.textContent=en()?enText:zh;};
let lastState=null,requestSequence=0,inFlight=false;
const firstWeekOriginal=new WeakMap();
const hasText=value=>typeof value==='string'&&value.trim().length>0;
const optionalText=value=>value==null||typeof value==='string';
// The public list is a single authoritative snapshot. A malformed release
// must not be presented as an empty or partial official schedule.
const validPublishedMatch=match=>match&&typeof match.scheduled_at==='string'&&Number.isFinite(Date.parse(match.scheduled_at))&&
 (Number.isInteger(match.round)&&match.round>0||hasText(match.round))&&[3,5,7].includes(match.best_of)&&
 [match.code,match.team_a_name,match.team_b_name,match.referee_name].every(hasText)&&
 [match.director_name,match.commentator_name].every(optionalText)&&
 (match.participation_frozen===undefined||typeof match.participation_frozen==='boolean');
function renderFirstWeekNotice(state){
 for(const n of document.querySelectorAll('[data-first-week-notice]')){
  if(!firstWeekOriginal.has(n))firstWeekOriginal.set(n,[n.dataset.zhOriginal||n.dataset.zh||n.textContent,n.dataset.en]);
  if(state?.archived===true){setText(n,'本届赛季已归档，请查阅往届赛况。','This season is archived. See Past Seasons for the record.');continue;}
  if(state?.schedule_public===true&&Array.isArray(state.matches)&&state.matches.some(m=>m&&Number.isFinite(Date.parse(m.scheduled_at))&&typeof m.code==='string'&&m.code)){
   setText(n,'赛事已有正式公布场次，请查阅最新赛程与组委会公告。各周的全队可赛时间原则上至少提前两周提交，首周及获确认的例外以各周实际截止为准，偏好时段不保证。','Published matches are now available. Check the latest schedule and Committee announcements. Teams generally submit shared availability at least two weeks in advance; week one and approved exceptions follow the displayed weekly deadlines; preferred times are not guaranteed.');continue;
  }
  if(state?.schedule_public===false||state?.schedule_public===true&&Array.isArray(state.matches)&&state.matches.length===0){setText(n,...firstWeekOriginal.get(n));continue;}
  setText(n,'暂时无法核实首周时段公告，请稍后刷新并以组委会最新正式公告为准。各周的全队可赛时间原则上至少提前两周提交，首周及获确认的例外以各周实际截止为准。','The latest first-week announcement cannot currently be verified. Refresh later and follow the Committee’s official announcements. Teams generally submit shared availability at least two weeks in advance; week one and approved exceptions follow the displayed weekly deadlines.');
 }
}
function setStatus(view,state,zh,enTitle,zhHint,enHint){
 view.dataset.eventState=state;view.setAttribute('aria-busy',String(state==='loading'));
 setText(view.querySelector('strong'),zh,enTitle);
 setText(view.querySelector('span'),zhHint,enHint);
}
function unavailable(){
 lastState=null;renderFirstWeekNotice(null);
 const view=document.querySelector('[data-event-view]');if(!view)return;
 document.querySelectorAll('[data-spring-matches],[data-spring-announcement]').forEach(node=>node.remove());
 if(view.dataset.eventView==='registration')setStatus(view,'unavailable','暂时无法核实报名状态','Registration status unavailable','请稍后刷新，或进入报名中心重新核对报名状态。','Refresh later or open the registration center to check again.');
 else setStatus(view,'unavailable','暂时无法核实赛程','Schedule status unavailable','请稍后刷新查看已公布场次。','Please refresh later to check published matches.');
}


function render(state){
 const view=document.querySelector('[data-event-view]');
 if(!view)return;
 if(!matchesSeasonScope(state,LEGACY_SCOPE)||typeof state.archived!=='boolean'){unavailable();return;}
 const kind=view.dataset.eventView;
 if(kind==='schedule'&&!state.archived&&state.schedule_public===true&&(!Array.isArray(state.matches)||!state.matches.every(validPublishedMatch))){unavailable();return;}
 lastState=state;renderFirstWeekNotice(state);
 if(kind==='registration'){
  if(state.archived)setStatus(view,'archived','本届赛事已归档','This season is archived','本届不再接受新的报名；已报名用户仍可查询自己的记录。','New registrations are no longer accepted. Registered users can still view their records.');
  else if(state.full===true)setStatus(view,'full','报名名额已满','Registration is full','暂不接受新队伍；可前往报名中心查询自己的状态。','New teams are not being accepted. View your own status in the registration centre.');
  else if(state.registration_open===true&&state.full===false)setStatus(view,'open','正式报名已开放','Official registration is open','请登录官网账号，完成预注册、学生身份核验、组队和正式报名。','Sign in to complete pre-registration, student eligibility verification, team formation and final registration.');
  else if(state.registration_open===false)setStatus(view,'closed','当前报名未开放','Registration is currently closed','当前无法提交新的报名；可在报名中心查询状态及后续开放安排。','New submissions are not currently accepted. Check your status and opening arrangements in the registration centre.');
  else{unavailable();return;}
  const cutoff=Date.parse(state.closes_at);
  if(Number.isFinite(cutoff)){
   const dayZh=new Intl.DateTimeFormat('zh-HK',{month:'numeric',day:'numeric',timeZone:'Asia/Hong_Kong'}).format(cutoff);
   const dayEn=new Intl.DateTimeFormat('en-GB',{month:'short',day:'numeric',timeZone:'Asia/Hong_Kong'}).format(cutoff);
   setText(document.querySelector('#spring-cutoff'),dayZh,dayEn);
   const fullZh=new Intl.DateTimeFormat('zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(cutoff);
   const fullEn=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(cutoff);
   setText(document.querySelector('#spring-cutoff-exact'),fullZh+'（香港时间）截止',fullEn+' (Hong Kong time) closes');
  }
  if(Number.isInteger(state.capacity)&&state.capacity>=1&&state.capacity<=20)
   setText(document.querySelector('#spring-capacity'),state.capacity+' 支',state.capacity+' teams');
 }
 if(typeof state.rules==='string')document.querySelectorAll('[data-rules-preview]').forEach(node=>{node.hidden=state.rules==='hidden';});
 document.querySelectorAll('[data-spring-announcement]').forEach(node=>node.remove());
 if(typeof state.announcement==='string'&&state.announcement.trim()){
  const note=document.createElement('p');note.className='status';note.textContent=state.announcement;note.dataset.springAnnouncement='true';view.before(note);
 }
 document.querySelectorAll('[data-spring-matches]').forEach(node=>node.remove());
 if(kind!=='schedule')return;
 if(state.archived){setStatus(view,'archived','本届赛事已归档','This season is archived','请查阅往届赛况。','See the past seasons archive.');return;}
 if(state.schedule_public===false){setStatus(view,'closed','待公布','To be announced','报名结束后由组委会统一排期，具体对阵与每轮 BO 赛制另行公布。','The committee schedules all matches after registration closes; matchups and the BO format for each round will be announced separately.');return;}
 if(state.schedule_public!==true||!Array.isArray(state.matches)){unavailable();return;}
 const list=document.createElement('section');list.className='card';list.dataset.springMatches='true';
 const headingId='published-matches-heading';list.setAttribute('aria-labelledby',headingId);
 const hk=new Intl.DateTimeFormat(en()?'en-GB':'zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'});
 const labels=en()?['Referee','Director','Commentator']:['裁判','导播','解说'];
 for(const match of [...state.matches].sort((a,b)=>Date.parse(a.scheduled_at)-Date.parse(b.scheduled_at))){
  const item=add(list,'article','');item.className='doc';
  const heading=add(item,'div','');
  const round=typeof match.round==='number'?(en()?'Round '+match.round:'第 '+match.round+' 轮'):match.round;
  const time=add(heading,'time',hk.format(new Date(match.scheduled_at))+(en()?' (Hong Kong time)':' 香港时间'));
  time.dateTime=new Date(match.scheduled_at).toISOString();time.className='schedule-match-time';
  add(heading,'h3',round+' · '+match.team_a_name+' vs '+match.team_b_name);
  add(heading,'p',match.code+' · BO'+match.best_of);
  if(match.participation_frozen===true)add(heading,'p',en()?'Participation or schedule under review. Match start is on hold pending a Committee decision.':'参赛资格或赛程待核对，暂缓开赛，以组委会正式决定为准。');
  add(item,'p',[[labels[0],match.referee_name],[labels[1],match.director_name],[labels[2],match.commentator_name]]
   .filter(([,name])=>name).map(([job,name])=>job+' '+name).join(' · '));
 }
 if(list.children.length){
  setStatus(view,'open','已公布赛程','Published schedule','以下为当前已公布比赛；如有调整，以最新正式公告为准。','The currently published matches are listed below. Any changes follow the latest official announcements.');
  const total=list.children.length;
  const heading=document.createElement('h2');heading.id=headingId;heading.textContent=en()?('Published matches · '+total):('已公布比赛 · '+total+' 场');
  list.prepend(heading);
  (document.querySelector('[data-schedule-refresh]')?.parentElement||view).after(list);
 }else setStatus(view,'closed','暂无已公布场次','No published matches yet','请稍后查看赛事公告。','Check the official announcements for updates.');
}

async function update({replacePending=false}={}){
 const view=document.querySelector('[data-event-view]');
 // Overlapping focus signals can share the bounded in-flight check. A restored
 // BFCache document explicitly starts a fresh one in case the old read was suspended.
 if(!view||inFlight&&!replacePending)return;
 inFlight=true;const n=++requestSequence;
 const refresh=document.querySelector('[data-schedule-refresh]');
 if(refresh){refresh.disabled=true;refresh.setAttribute('aria-busy','true');}
 try{
  const response=await fetch(settingsURL,{credentials:'omit',cache:'no-store',redirect:'error',signal:requestTimeout(5000)});
  if(!response.ok)throw Error('event unavailable');
  const state=await response.json();if(n===requestSequence&&(!lastState||JSON.stringify(lastState)!==JSON.stringify(state)))render(state);
 }catch{if(n===requestSequence)unavailable();}
 finally{if(n===requestSequence){inFlight=false;if(refresh){refresh.disabled=false;refresh.removeAttribute('aria-busy');}}}
}

document.addEventListener('pkc-language-change',()=>{if(lastState)render(lastState);});
window.addEventListener('pageshow',event=>{if(event.persisted)update({replacePending:true});});
document.querySelector('[data-schedule-refresh]')?.addEventListener('click',update);
window.addEventListener('focus',update);
update();
