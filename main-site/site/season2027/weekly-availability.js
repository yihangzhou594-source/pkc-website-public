// Rallly-inspired weekly availability; independent implementation. Only server-supplied slots are selectable.
const MAX=31,DAY=86400000,OFFSET=8*3600000,CONSENT='weekly-rally-20261229-v1';
const modes=['ranges','all','none'];const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const dateValid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00Z'))&&new Date(Date.parse(v+'T00:00Z')).toISOString().slice(0,10)===v;
const serverTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const formatLocal=time=>new Date(time+OFFSET).toISOString().slice(0,16);
const canonicalTime=v=>serverTime(v)?formatLocal(Date.parse(v))+'+08:00':null;
const count=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const boundaryErrors=new Set(['availability_context_stale','availability_closed_or_stale','availability_stale','availability_consent_required','availability_qualification_required','qualification_required','permission_denied','invalid_response','contextChanged']);const boundaryError=e=>e?.status===403||e?.status===409||boundaryErrors.has(e?.code)||boundaryErrors.has(e?.message);
const validContext=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const privateNote=value=>{if(typeof value!=='string'||[...value.trim()].length>200||/[<>\u0000-\u001f\u007f]|\d{8}/u.test(value.trim()))throw Error('noteInvalid');return value.trim();};
function validSlot(slot,days){if(!object(slot)||typeof slot.start!=='string'||typeof slot.end!=='string'||!/T\d{2}:00\+08:00$/.test(slot.start)||!/T\d{2}:00\+08:00$/.test(slot.end)||canonicalTime(slot.start)!==slot.start||canonicalTime(slot.end)!==slot.end||Date.parse(slot.end)-Date.parse(slot.start)!==2*3600000)return false;const day=slot.start.slice(0,10),hour=+slot.start.slice(11,13),dow=new Date(day+'T00:00Z').getUTCDay();return days.includes(day)&&hour%2===0&&hour>=([0,6].includes(dow)?8:18)&&hour<=22;}
export function validateWeeklyResponse(value){
 if(!object(value)||typeof value.enabled!=='boolean'||typeof value.is_captain!=='boolean'||typeof value.accepted!=='boolean'||!(value.team_name===null||typeof value.team_name==='string')||!(value.policy_revision===null||Number.isSafeInteger(value.policy_revision)&&value.policy_revision>=1)||!Array.isArray(value.weeks)||value.weeks.length>60||typeof value.consent_required!=='boolean'||value.consent_version!==CONSENT)throw Error('invalid_response');
 if(value.enabled&&value.team_name!==null&&(!Number.isSafeInteger(value.policy_revision)||!validContext(value.context_key)))throw Error('invalid_response');
 if((!value.enabled||value.team_name===null)&&value.context_key!==null)throw Error('invalid_response');
 const seen=new Set();for(const w of value.weeks){
  if(!object(w)||!dateValid(w.week_start)||seen.has(w.week_start)||typeof w.first!=='boolean'||!serverTime(w.deadline)||typeof w.can_submit!=='boolean'||!Number.isSafeInteger(w.revision)||w.revision<0||!(w.mode===null||modes.includes(w.mode))||!Array.isArray(w.intervals)||w.intervals.length>MAX||!['missing','submitted','closed_missing','needs_review'].includes(w.status)||!(w.submitted_at===null||serverTime(w.submitted_at))||!Array.isArray(w.available_days)||w.available_days.length>7||new Set(w.available_days).size!==w.available_days.length||w.available_days.some(d=>!dateValid(d)||d<w.week_start||Date.parse(d)-Date.parse(w.week_start)>=7*DAY)||!Array.isArray(w.slots)||w.slots.length>MAX||new Set(w.slots.map(s=>s.start)).size!==w.slots.length||w.slots.some(s=>!validSlot(s,w.available_days)))throw Error('invalid_response');
  if(!value.consent_required){
   if(!count(w.member_count,6)||!count(w.responded_count,w.member_count)||!count(w.my_revision,Number.MAX_SAFE_INTEGER)||typeof w.can_vote!=='boolean'||typeof w.my_needs_review!=='boolean'||!Array.isArray(w.my_selection)||new Set(w.my_selection).size!==w.my_selection.length||w.my_selection.some(s=>!w.slots.some(slot=>slot.start===s))||w.slots.some(s=>!count(s.available_count,w.responded_count))||!Array.isArray(w.team_notes)||w.team_notes.length>6||w.team_notes.some(n=>!object(n)||typeof n.alias!=='string'||typeof n.note!=='string'))throw Error('invalid_response');privateNote(w.my_note);if(value.is_captain)privateNote(w.note);
  }else if(w.can_submit||w.can_vote||w.slots.some(s=>s.available_count!==null))throw Error('invalid_response');
  for(const r of w.intervals)if(!object(r)||!serverTime(r.start)||!serverTime(r.end)||Date.parse(r.end)<=Date.parse(r.start))throw Error('invalid_response');seen.add(w.week_start);
 }
 return {...value,weeks:!value.enabled||value.team_name===null?[]:value.weeks.map(w=>value.consent_required?{...w,mode:null,intervals:[],note:"",my_note:"",team_notes:[],my_selection:[],member_count:null,responded_count:null,can_vote:false,can_submit:false}:value.is_captain?w:{...w,note:"",can_submit:false})};
}
function selection(week,slots){if(!Array.isArray(slots)||slots.length>MAX||new Set(slots).size!==slots.length||slots.some(x=>!week.slots.some(s=>s.start===x)))throw Error('invalid');return [...slots].sort();}
function scope(data,week,draft){if(!data?.enabled||data.consent_required||!Number.isSafeInteger(data.policy_revision)||!week)throw Error('permission');if(!validContext(draft?.context_key)||draft.context_key!==data.context_key)throw Error('contextChanged');return {week_start:week.week_start,policy_revision:data.policy_revision,context_key:draft.context_key};}
export function votePayload(data,week,draft){if(!week?.can_vote)throw Error('permission');return {...scope(data,week,draft),revision:week.my_revision,slots:selection(week,draft.slots),note:privateNote(draft.note)};}
export function weeklyPayload(data,week,draft){if(!data?.is_captain||!week?.can_submit||!modes.includes(draft.mode))throw Error('permission');const selected=draft.mode==='ranges'?selection(week,draft.slots):[];if(draft.mode==='ranges'&&!selected.length)throw Error('invalid');return {...scope(data,week,draft),revision:week.revision,mode:draft.mode,intervals:selected.map(start=>({start,end:week.slots.find(s=>s.start===start).end})),note:privateNote(draft.note)};}
const strings={zh:{title:'每周约时',intro:'每位队员分别标记自己可赛的时段，查看本队重合人数；队长最后确认给组委会的时段。偏好不等于正式赛程。',rule:'首周在报名截止前提交；其他各周原则上至少提前两周，获确认的例外以各周实际截止为准。',team:'本队',choose:'比赛周',first:'第一周',deadline:'截止（香港时间）',missing:'待提交',submitted:'已提交',closed_missing:'已截止 · 未提交',needs_review:'需重新核对',review:'本周排期规则已有变更，原提交保留供核对；若尚未截止请更新。',personal:'我的可赛时间',official:'全队可赛时间',memberFinal:'本队正式偏好',personalHelp:'点选你可赛的时段，再点取消。',personalReview:'本周可赛日期已有变更。旧个人偏好不再计入重合人数；请重新核对并提交。',officialHelp:'请队长按队内情况选择时段，提交给组委会排期。',time:'香港时间',weekend:'周末',overlap:'可赛人数 / 队伍人数',legend:'数字表示可出赛人数 / 全队人数。',memberCount:'本队人数',responded:'已填写',unanswered:'还有队员没填。建议先联系他们，你仍可提交。',vote:'保存我的偏好',updateVote:'更新我的偏好',save:'正式提交给组委会',update:'更新正式提交',saving:'正在保存…',saved:'已保存。',draftChanged:'有未保存修改。',consentAccepted:'用途已确认，可以开始填写。',retry:'重新读取',error:'暂时无法读取周赛约时，请重试。',saveError:'保存未确认成功。草稿已保留；请先重新读取最新版本，再核对并提交。',invalid:'请选择有效时段。正式选择时至少选择一格；也可明确选择全部或无可赛时间。',noteInvalid:'备注最多 200 字，不得含尖括号、控制字符或连续八位数字。不要填写学号、电话等敏感资料。',permission:'当前无此操作权限或已截止，请刷新核对。',empty:'当前没有比赛周。',noSlots:'本周没有可安排时段。',noteTeam:'队内备注（选填）',noteTeamHelp:'仅当前本队成员可见，不发送组委会。最多200字。',noteOfficial:'给组委会的备注（选填）',noteOfficialHelp:'随队长正式提交给组委会，仅用于排赛。最多200字。',notes:'队内备注',noNotes:'暂无备注。',all:'全部开放时段均可比赛',none:'没有可比赛时间',ranges:'选择指定时段',mode:'正式可赛时间',personalClosed:'个人偏好已截止或当前不可修改。',closed:'正式偏好已截止或当前不可修改。',notSubmitted:'尚未正式提交。',savedAt:'正式提交于（香港时间）',refresh:'时间偏好或赛事设置已更新，请核对后再提交。',contextChanged:'队伍身份或已保存版本已变化，旧草稿已清除。请刷新并重新选择。',selected:'已选择',consentTitle:'本队约时的资料用途确认',consentIntro:'每位队员选择的可赛时段及队内备注，仅供当前队员查看，用于协调本队可赛时间。队长正式选择的时段及给组委会的备注仅用于本届排赛管理，不要填写学生证、学号、电话或其他敏感资料。',consentPrivacy:'阅读个人资料收集声明（PICS）',consentCheck:'我已阅读并同意本届约时用途。',consentContinue:'同意并继续',consentOptional:'暂不确认不会影响本届报名或证件核验，可之后再确认。',credit:'感谢 Rallly 开源项目提供约时网格交互灵感；本页面独立实现。'},en:{title:'Weekly availability',intro:'Each teammate marks when they can play and sees the team’s overlap. The captain then confirms the team’s official preferences. These are not announced fixtures.',rule:'Submit week one by the registration deadline. Later weeks generally require at least two weeks’ notice; approved exceptions follow the displayed weekly deadlines.',team:'Team',choose:'Competition week',first:'Week one',deadline:'Deadline (Hong Kong)',missing:'Not submitted',submitted:'Submitted',closed_missing:'Deadline passed · not submitted',needs_review:'Review required',review:'The scheduling policy changed. The previous submission is kept for review; update it before the deadline if possible.',personal:'My availability',official:'Team availability',memberFinal:'Team’s official preferences',personalHelp:'Select when you can play. Tap again to undo.',personalReview:'Available dates changed. Your old response is not counted in the overlap. Review and submit again.',officialHelp:'Choose the team’s times for the organizers.',time:'Hong Kong time',weekend:'Weekend',overlap:'Available / team size',legend:'Each count shows available players / team size.',memberCount:'Team size',responded:'Replies',unanswered:'Some teammates have yet to respond. Check with them if you can. You may still submit.',vote:'Save my availability',updateVote:'Update my availability',save:'Submit to organizers',update:'Update official submission',saving:'Saving…',saved:'Saved.',draftChanged:'Unsaved changes.',consentAccepted:'Consent recorded. You can now mark your availability.',retry:'Reload',error:'Availability could not be loaded. Please retry.',saveError:'The save was not confirmed. Your draft is kept; reload the latest version, review and submit again.',invalid:'Select valid slots. For an official selection, choose at least one slot, or explicitly choose all or no availability.',noteInvalid:'Notes are limited to 200 characters. No angle brackets, control characters or eight consecutive digits; do not enter student IDs, phone numbers or sensitive data.',permission:'Not authorized or deadline passed. Refresh to check.',empty:'There are no competition weeks.',noSlots:'No slots are available this week.',noteTeam:'Team-only note (optional)',noteTeamHelp:'Visible only to current teammates, not the organizers. 200 characters maximum.',noteOfficial:'Note for organizers (optional)',noteOfficialHelp:'Sent with the captain’s official preferences, only for scheduling. 200 characters maximum.',notes:'Team notes',noNotes:'No notes yet.',all:'Available for all open slots',none:'No available time',ranges:'Select specific slots',mode:'Official availability',personalClosed:'Personal voting is closed or cannot be edited.',closed:'Official preferences are closed or cannot be edited.',notSubmitted:'No official preferences submitted yet.',savedAt:'Official submission (Hong Kong time)',refresh:'Availability or event settings changed. Review before submitting again.',contextChanged:'Team membership or the saved version changed. The old draft was cleared. Reload and choose again.',selected:'Selected',consentTitle:'Consent to team scheduling use',consentIntro:'Your selected availability and team-only notes are visible to current teammates solely for coordinating the team. The captain’s final selections and note for organizers are used only to schedule this tournament. Do not enter student cards, student IDs, phone numbers or other sensitive information.',consentPrivacy:'Read the Personal Information Collection Statement (PICS)',consentCheck:'I have read and agree to this scheduling use.',consentContinue:'Agree and continue',consentOptional:'You can confirm later. Not confirming does not affect registration or student-card review.',credit:'Thanks to the open-source Rallly project for the availability-grid inspiration; this page is independently implemented.'}};
// Display only the server's eligible dates; never use this summary for slot authorization.
export function weeklyDateSummary(w,lang='zh'){
 const noDates=lang==='en'?'No eligible match dates':'无可赛日期';
 const start=w?.week_start;
 if(!dateValid(start))return {range:noDates,unavailable:[]};
 const nominal=Array.from({length:7},(_,i)=>new Date(Date.parse(start+'T00:00Z')+i*DAY).toISOString().slice(0,10));
 const eligible=nominal.filter(day=>Array.isArray(w.available_days)&&w.available_days.includes(day));
 if(!eligible.length)return {range:start+' · '+noDates,unavailable:[]};
 const first=eligible[0],last=eligible.at(-1);
 return {range:first===last?first:first+' – '+(first.slice(0,4)===last.slice(0,4)?last.slice(5):last),
  unavailable:nominal.filter(day=>!eligible.includes(day))};
}
const hkTime=(iso,lang)=>new Date(iso).toLocaleString(lang==='en'?'en-GB':'zh-HK',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function el(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='disabled')n.disabled=!!v;else if(k==='checked')n.checked=!!v;else if(k==='value')n.value=v;else if(k.startsWith('on')&&typeof v==='function')n.addEventListener(k.slice(2),v);else n.setAttribute(k,v);}for(const c of children)n.append(c instanceof Node?c:document.createTextNode(String(c)));return n;}
// Aggregate vote counts may change while someone is typing. Only a change to
// editable slots, a deadline, or the authority to act invalidates their draft.
function weekAccess(w){
 return JSON.stringify([w.deadline,w.can_vote,w.can_submit,w.slots.map(s=>s.start).sort()]);
}
function revisionChanged(old,next){
 const current=new Map(next.weeks.map(w=>[w.week_start,w]));
 return old.weeks.some(w=>{
  const other=current.get(w.week_start);
  return other&&(other.revision>w.revision||other.my_revision>w.my_revision);
 });
}
function changedWeeks(old,next){
 const current=new Map(next.weeks.map(w=>[w.week_start,weekAccess(w)]));
 return old.weeks.filter(w=>old.policy_revision!==next.policy_revision||current.get(w.week_start)!==weekAccess(w)).map(w=>w.week_start);
}
export const weeklyPhone='(max-width:43.75em)';
export function createWeeklyAvailability({rpc,changed,onIdentityError}){
 let context=null,expectedTeam=null,expectedRole=null,data=null,selected=null,tab='personal',drafts=new Map(),scrolls=new Map(),epoch=0,busy=false,warning=null,readError=false,needsReload=false,consentChecked=false,disabledNotice=false;
 function reset(){context=null;expectedTeam=null;expectedRole=null;data=null;selected=null;tab='personal';drafts=new Map();scrolls=new Map();epoch++;busy=false;warning=null;readError=false;needsReload=false;consentChecked=false;disabledNotice=false;}
 function clearProtected(){data=null;drafts.clear();scrolls.clear();selected=null;tab='personal';consentChecked=false;}
 function outsideScope(fresh){
  return fresh.enabled&&fresh.team_name!==null&&(
   expectedTeam!==null&&fresh.team_name!==expectedTeam||
   expectedRole!==null&&fresh.is_captain!==(expectedRole==='captain')
  );
 }
 function accept(next,savedAction=null,savedWeek=null){const old=data,fresh=validateWeeklyResponse(next);if(outsideScope(fresh))throw Error('contextChanged');data=fresh;readError=false;needsReload=false;if(data.enabled&&data.team_name!==null)disabledNotice=false;
  if(!data.enabled||!data.team_name||data.consent_required){drafts.clear();scrolls.clear();selected=null;tab='personal';warning=null;consentChecked=false;return;}
  if(old?.context_key!==data.context_key||old?.team_name!==data.team_name||old?.is_captain!==data.is_captain||old?.accepted!==data.accepted){drafts.clear();scrolls.clear();selected=null;tab='personal';consentChecked=false;warning=old?'contextChanged':null;}
  else if(old){
   const invalid=changedWeeks(old,data);
   for(const week of invalid){
    drafts.delete(week);
    for(const channel of ['personal','official','summary'])scrolls.delete(week+'|'+channel);
   }
   if(invalid.length)warning='refresh';
   for(const week of data.weeks){
    const pair=drafts.get(week.week_start);
    if(!pair)continue;
    // Saving one channel can return a concurrent edit to the other. Never
    // attach the new revision to text or times from the preceding version.
    for(const channel of ['personal','official']){
     const previous=pair[channel];
     if(!previous||previous.base===revision(week,channel))continue;
     const ownSave=savedWeek===week.week_start&&savedAction===(channel==='personal'?'vote':'save');
     pair[channel]=newDraft(week,channel);
     pair[channel].refreshed=!ownSave;
    }
   }
  }
  selected=data.weeks.some(w=>w.week_start===selected)?selected:(data.weeks.find(w=>w.can_vote&&w.my_revision===0)||data.weeks.find(w=>w.can_submit&&w.status!=='submitted')||data.weeks.find(w=>w.can_vote)||data.weeks[0])?.week_start||null;
 }
 async function load(key,{notify=false,teamName=expectedTeam,role=expectedRole}={}){if(!key){reset();return;}if(context!==key){reset();context=key;}expectedTeam=teamName;expectedRole=role;if(busy)warning='refresh';const ticket=++epoch;try{const next=await rpc('pkc_weekly_availability_v1',{p_action:'read',p_payload:{}},{noCache:true});if(ticket!==epoch||context!==key)return;accept(next);busy=false;}catch(error){if(ticket!==epoch||context!==key)return;busy=false;if(error?.code==='login_required'||error?.code==='stale_context'){reset();if(error.code==='login_required')onIdentityError?.(error);return;}if(error?.status===404&&!data){reset();return;}if(boundaryError(error)){clearProtected();warning='contextChanged';}readError=true;needsReload=true;}if(notify)changed();}
 // A validated background read may revoke the currently displayed authority.
 // Ignore obsolete reads after another load/mutation replaced the snapshot.
 // Network errors are not revocation; an authoritative boundary invalidates
 // all pending replies and clears the protected drafts before rendering.
 function observeAuthority(previous,next,error=null,role=null){
  if(!context||!previous||data!==previous)return false;
  if(error){if(error.status!==403&&error.code!=='permission_denied')return false;++epoch;busy=false;clearProtected();readError=true;needsReload=true;warning='permission';changed();return true;}
  const fresh=validateWeeklyResponse(next);
  if(role)expectedRole=role;
  if(!outsideScope(fresh)&&previous.enabled===fresh.enabled&&previous.team_name===fresh.team_name&&previous.consent_required===fresh.consent_required&&previous.context_key===fresh.context_key&&previous.is_captain===fresh.is_captain&&previous.accepted===fresh.accepted&&
     previous.policy_revision===fresh.policy_revision&&!changedWeeks(previous,fresh).length&&
     (busy||!revisionChanged(previous,fresh)))return false;
  ++epoch;busy=false;
  if(outsideScope(fresh)){clearProtected();readError=true;needsReload=true;warning='contextChanged';}
  else {const unavailable=!fresh.enabled||fresh.team_name===null;accept(fresh);if(unavailable)disabledNotice=true;}
  changed();return true;
 }
 // An independent contact projection may signal a role change before
 // the weekly read resolves. Invalidate old requests and return a one-use
 // receiver scoped to this check. Never reuse an earlier captain's drafts.
 function roleChanged(role){
  if(!context||!role)return false;
  // A denied first read has no weekly data, but still has a role bound to
  // its retry. Invalidate that retry when a newer team projection demotes it.
  if(expectedRole&&role!==expectedRole)return true;
  if(!data?.enabled||!data.team_name)return !expectedRole;
  return data.is_captain!==(role==='captain');
 }
 function suspendRole(role){
  expectedRole=role||expectedRole;
  const ticket=++epoch;
  busy=false;clearProtected();readError=false;needsReload=false;warning=null;changed();
  return next=>{
   if(ticket!==epoch||!context)return;
   ++epoch;accept(next);changed();
  };
 }
 const revision=(w,channel)=>channel==='personal'?w.my_revision:w.revision;
 function newDraft(w,channel){
  const base={base:revision(w,channel),context_key:data.context_key};
  if(channel==='personal')return {...base,slots:[...w.my_selection],note:w.my_note};
  if(!data.is_captain)return null;
  return {...base,mode:w.mode||'ranges',slots:w.intervals.map(r=>canonicalTime(r.start)).filter(start=>w.slots.some(s=>s.start===start)),note:w.note};
 }
 function draftFor(w){
  if(!drafts.has(w.week_start))drafts.set(w.week_start,{personal:newDraft(w,'personal'),official:newDraft(w,'official')});
  return drafts.get(w.week_start);
 }
 async function send(action,w,draft){if(busy||needsReload||readError)return;
  if(action!=='consent'){
   const channel=action==='vote'?'personal':'official';
   if(channel!==tab||w?.week_start!==selected||!data?.weeks.includes(w)||
      !draft||draft!==drafts.get(selected)?.[channel]||draft.base!==revision(w,channel))return;
  }else if(!data?.consent_required||!consentChecked)return;
  let payload;try{payload=action==='consent'?{version:CONSENT,confirmed:true}:action==='vote'?votePayload(data,w,draft):weeklyPayload(data,w,draft);}catch(e){warning=e.message;if(e.message==='contextChanged'){clearProtected();needsReload=true;readError=true;}changed();return;}const ticket=++epoch,key=context,requestContext=data.context_key;busy=true;warning=null;changed();try{const next=await rpc('pkc_weekly_availability_v1',{p_action:action,p_payload:payload},{noCache:true});if(ticket!==epoch||key!==context)return;const fresh=validateWeeklyResponse(next),saved=w&&fresh.weeks.find(x=>x.week_start===w.week_start);if(fresh.context_key!==requestContext||fresh.team_name!==data.team_name||fresh.is_captain!==data.is_captain)throw Error('contextChanged');if(fresh.consent_required||!fresh.enabled||action==='vote'&&(!saved||saved.my_revision<=w.my_revision||saved.my_needs_review)||action==='save'&&(!fresh.is_captain||!saved||saved.revision<=w.revision||saved.mode!==payload.mode||saved.status!=='submitted'))throw Error('invalid_response');accept(fresh,action,w?.week_start);warning=action==='consent'?'consentAccepted':'saved';}
  catch(error){if(ticket!==epoch||key!==context)return;if(error?.code==='login_required'||error?.code==='stale_context'){reset();if(error.code==='login_required')onIdentityError?.(error);return;}if(boundaryError(error)){clearProtected();readError=true;warning=error?.status===403||error?.code==='permission_denied'?'permission':'contextChanged';}else warning='saveError';needsReload=true;}
  finally{if(ticket===epoch&&key===context){busy=false;changed();}}
 }
 function draftChanged(t,draft){draft.dirty=true;draft.refreshed=false;warning='draftChanged';const e=document.getElementById('weekly-status');if(e){e.hidden=false;e.className='rc-notice';e.textContent=t('draftChanged');}}
 function credit(t){return el('p',{class:'muted weekly-credit'},t('credit')+' ',el('a',{href:'https://github.com/lukevella/rallly',target:'_blank',rel:'noopener noreferrer'},'Rallly · GitHub'));}
 function grid(w,draft,editable,lang,t,channel){
  if(!w.slots.length)return el('p',{class:'muted'},t('noSlots'));
  const picker=el('div',{class:'weekly-picker'});
  const gridKey=w.week_start+'|'+channel;
  const slots=[...w.slots].sort((a,b)=>a.start.localeCompare(b.start));
  const days=Array.from({length:7},(_,i)=>new Date(Date.parse(w.week_start+'T00:00Z')+i*DAY).toISOString().slice(0,10));
  const dayLabel=day=>new Date(day+'T00:00Z').toLocaleDateString(lang==='en'?'en-GB':'zh-HK',{weekday:'short',timeZone:'UTC'});
  const label=hour=>String(hour).padStart(2,'0')+':00–'+String(hour+2).padStart(2,'0')+':00';
  const total=el('span',{class:'weekly-selection',role:'status','aria-live':'polite'});
  function updateCount(){
   const n=draft.slots.length;
   total.textContent=lang==='en'?n+(n===1?' slot selected':' slots selected'):'已选 '+n+' 个时段';
  }
  updateCount();
  const heading=el('div',{class:'weekly-picker-head'},el('span',{},t('time')),total);
  const buttons=new Map();
  for(const slot of slots){
   const start=slot.start,hour=Number(start.slice(11,13));
   const chosen=draft.slots.includes(start),heat=Math.min(4,Math.ceil(slot.available_count/Math.max(1,w.member_count)*4));
   const count=slot.available_count+'/'+w.member_count;
   const mark=el('span',{class:'weekly-cell-mark','aria-hidden':'true'},chosen?'✓':'');
   const button=el('button',{type:'button',class:'weekly-cell heat-'+heat,'aria-pressed':String(chosen),
    'aria-label':start.slice(0,10)+' '+label(hour)+', '+count+' '+t('overlap'),disabled:!editable,'data-slot':start},
    el('span',{class:'weekly-cell-hour','aria-hidden':'true'},String(hour).padStart(2,'0')+'–'+(hour+2)),
    el('span',{class:'weekly-cell-count'},count),mark);
   button.addEventListener('click',()=>{
    if(!editable||!picker.isConnected||busy||needsReload||readError)return;
    const index=draft.slots.indexOf(start);
    if(index<0)draft.slots.push(start);else draft.slots.splice(index,1);
    button.setAttribute('aria-pressed',String(index<0));mark.textContent=index<0?'✓':'';
    updateCount();draftChanged(t,draft);
   });
   buttons.set(start,button);
  }
  function byDay(){
   const list=el('div',{class:'weekly-days'});
   for(const day of days){
    const cells=slots.filter(slot=>slot.start.startsWith(day)).map(slot=>buttons.get(slot.start));
    if(!cells.length)continue;
    const date=el('div',{class:'weekly-day-label'},dayLabel(day),el('small',{},day.slice(5)));
    list.append(el('div',{class:'weekly-day',role:'group','aria-label':day+' '+dayLabel(day)},date,el('div',{class:'weekly-day-slots'},...cells)));
   }
   return list;
  }
  function matrix(){
   const wrap=el('div',{class:'weekly-grid-scroll',tabindex:'0','aria-label':t('time'),onscroll:e=>scrolls.set(gridKey,e.target.scrollLeft)});
   const table=el('table',{class:'weekly-grid'},el('caption',{class:'weekly-visually-hidden'},t('overlap')));
   const head=el('tr',{},el('th',{scope:'col',class:'weekly-time'},t('time')));
   for(const day of days)head.append(el('th',{scope:'col'},dayLabel(day),el('br'),day.slice(5)));
   const body=el('tbody');
   for(let hour=8;hour<=22;hour+=2){
    const time='T'+String(hour).padStart(2,'0')+':00+08:00';
    if(!days.some(day=>buttons.has(day+time)))continue;
    const row=el('tr',{},el('th',{scope:'row',class:'weekly-time'},label(hour)));
    for(const day of days){
     const cell=buttons.get(day+time);
     row.append(cell?el('td',{},cell):el('td',{class:'weekly-unavailable'},'—'));
    }
    body.append(row);
   }
   table.append(el('thead',{},head),body);wrap.append(table);
   requestAnimationFrame(()=>{if(wrap.isConnected)wrap.scrollLeft=scrolls.get(gridKey)||0;});
   return wrap;
  }
  // Moving existing buttons preserves the exact server slot and click handler.
  // A detached picker has no media listener and can never restore a prior draft.
  picker.reflow=()=>{
   const active=document.activeElement;
   const focused=picker.contains(active)&&active.matches('[data-slot]');
   picker.replaceChildren(heading,window.matchMedia(weeklyPhone).matches?byDay():matrix());
   if(focused&&active.isConnected)active.focus({preventScroll:true});
  };
  picker.reflow();
  return picker;
 }
 function noteField(id,title,help,draft,editable,t){const input=el('textarea',{id,maxlength:'200',rows:'2',disabled:!editable,value:draft.note,oninput:e=>{draft.note=e.target.value;draftChanged(t,draft);}});return el('div',{class:'rc-field'},el('label',{for:id},title),input,el('p',{class:'help'},help));}
 function panel(lang,{showDisabled=false}={}){const knownDisabled=data!==null&&(!data.enabled||data.team_name===null);if(!context||(!data?.enabled&&!readError&&!(knownDisabled&&(showDisabled||disabledNotice))))return null;const t=k=>(strings[lang]||strings.zh)[k]||k;
  const box=el('section',{class:'card',id:'weekly-availability'});
  const retry=()=>{if(box.isConnected&&!busy)void load(context,{notify:true});};
  const title=el('h2',{},t('title'));
  const intro=el('p',{},t('intro')),rule=el('p',{},t('rule'));
  if(data?.enabled&&data.team_name&&!data.consent_required&&data.weeks.length){
   const details=el('details',{class:'weekly-explainer'},
    el('summary',{},lang==='en'?'How it works':'约时说明'),intro,rule);
   box.append(el('div',{class:'weekly-heading'},title,details));
  }else box.append(title,intro,rule);
  // A changed week, mode or view rerenders this panel. Restore keyboard focus
  // to the equivalent native control without scrolling past the new content.
  const repaint=selector=>{
   if(!box.isConnected)return;
   changed();document.querySelector('#weekly-availability '+selector)?.focus({preventScroll:true});
  };

  if(readError)box.append(el('p',{class:'rc-notice warn',role:'status'},t('error')));if(readError||needsReload)box.append(el('button',{type:'button',class:'btn',disabled:busy,onclick:retry},t('retry')));
  if(!data?.enabled||!data.team_name){if(!readError&&knownDisabled&&(showDisabled||disabledNotice)){box.replaceChildren(el('h2',{},t('title')),el('p',{class:'rc-notice',role:'status'},lang==='en'?'Weekly availability is not currently available for this team.':'本队当前没有可办理的周度约时。'),el('button',{type:'button',class:'btn',onclick:retry},t('retry')));return box;}if(warning)box.append(el('p',{class:'rc-notice warn',role:'status'},t(warning)));return box;}
  if(!readError&&!needsReload&&(data.consent_required||data.weeks.length))box.setAttribute('data-weekly-entry','');
  if(data.consent_required){const check=el('input',{type:'checkbox',checked:consentChecked,id:'weekly-consent',disabled:busy||needsReload,onchange:e=>{consentChecked=e.target.checked;continueButton.disabled=!consentChecked||busy||needsReload;}}),continueButton=el('button',{type:'button',class:'btn primary',disabled:!consentChecked||busy||needsReload,onclick:()=>{if(consentChecked)send('consent',null,null);}},t('consentContinue'));box.append(el('h3',{},t('consentTitle')),el('p',{},t('consentIntro')),el('a',{href:'/privacy.html',target:'_blank',rel:'noopener noreferrer'},t('consentPrivacy')),el('div',{class:'rc-check'},check,el('label',{for:'weekly-consent'},t('consentCheck'))),continueButton,el('p',{class:'muted'},t('consentOptional')));if(warning)box.append(el('p',{class:'rc-notice warn',role:'status'},t(warning)));box.append(credit(t));return box;}
  if(!data.weeks.length){box.append(el('p',{class:'muted'},t('empty')),credit(t));return box;}
  const select=el('select',{id:'weekly-week',disabled:busy,onchange:e=>{
   selected=e.target.value;warning=null;repaint('#weekly-week');
  }});
  for(const choice of data.weeks){
   const active=choice.week_start===selected;
   // Keep the current range readable on narrow screens. Its full status
   // appears directly below, and the other weeks keep their status in the list.
   const range=weeklyDateSummary(choice,lang).range;
   select.append(el('option',{value:choice.week_start},active?range:range+' · '+t(choice.status)));
  }
  select.value=selected;
  const w=data.weeks.find(w=>w.week_start===selected);
  if(!w)return box;
  select.setAttribute('aria-describedby','weekly-meta');
  box.append(el('div',{class:'rc-field weekly-choice'},el('label',{for:'weekly-week'},t('choose')+(w.first?' · '+t('first'):'')),select));
  const weekMeta=el('div',{id:'weekly-meta',class:'weekly-meta'},
   el('p',{},t('deadline')+' '+hkTime(w.deadline,lang)),
   el('p',{},el('strong',{},data.team_name),' · '+t('responded')+' '+w.responded_count+'/'+w.member_count),
   el('p',{},(lang==='en'?'Team submission: ':'全队时间：')+t(w.status)));
  const unavailable=weeklyDateSummary(w,lang).unavailable;
  if(unavailable.length)weekMeta.append(el('p',{class:'muted'},(lang==='en'?'Unavailable match dates: ':'本周不可赛日期：')+unavailable.join(lang==='en'?', ':'、')));
  box.append(weekMeta);
  if(w.status==='needs_review')box.append(el('p',{class:'rc-notice warn'},t('review')));
  const tabs=el('div',{class:'weekly-tabs',role:'group','aria-label':t('title')});
  for(const id of ['personal','official']){
   tabs.append(el('button',{type:'button',class:'btn','aria-pressed':String(tab===id),disabled:busy,onclick:()=>{
    if(id===tab||busy||!box.isConnected)return;
    tab=id;warning=null;repaint('.weekly-tabs [aria-pressed="true"]');
   }},t(id==='official'&&!data.is_captain?'memberFinal':id)));
  }
  box.append(tabs);
  const draft=draftFor(w),active=draft[tab];
  if(active?.refreshed)box.append(el('p',{class:'rc-notice warn',role:'status'},
   lang==='en'?'This preference changed elsewhere. Check the latest version below.':'这份可赛时间已在别处更新，请核对下方最新内容。'));
  if(tab==='personal'){
   const editable=w.can_vote&&!busy&&!needsReload&&!readError;if(w.my_needs_review)box.append(el('p',{class:'rc-notice warn',role:'status'},t('personalReview')));box.append(el('p',{class:'weekly-help'},(w.can_vote?t('personalHelp')+' ':'')+t('legend')),grid(w,draft.personal,editable,lang,t,'personal'),noteField('weekly-team-note',t('noteTeam'),t('noteTeamHelp'),draft.personal,editable,t));
   if(w.can_vote)box.append(el('div',{class:'rc-actions'},el('button',{type:'button',class:'btn primary',disabled:!editable,onclick:()=>send('vote',w,draft.personal)},t(busy?'saving':w.my_revision?'updateVote':'vote'))));else box.append(el('p',{class:'muted'},t('personalClosed')));
   box.append(el('h3',{},t('notes')));if(w.team_notes.length)box.append(el('ul',{class:'rc-list'},...w.team_notes.map(n=>el('li',{},el('strong',{},n.alias),el('span',{class:'rc-item'},n.note)))));else box.append(el('p',{class:'muted'},t('noNotes')));
  }else{
   const editable=data.is_captain&&w.can_submit&&!busy&&!needsReload&&!readError;if(data.is_captain&&w.can_submit)box.append(el('p',{class:'weekly-help'},t('officialHelp')));if(w.responded_count<w.member_count&&data.is_captain)box.append(el('p',{class:'rc-notice'},t('unanswered')));
   if(data.is_captain&&w.can_submit){const field=el('fieldset',{class:'rc-lanes'},el('legend',{},t('mode')));for(const mode of modes)field.append(el('label',{},el('input',{type:'radio',name:'weekly-mode',value:mode,checked:draft.official.mode===mode,disabled:!editable,onchange:()=>{draft.official.mode=mode;draftChanged(t,draft.official);repaint('input[name=weekly-mode]:checked');}}),t(mode)));box.append(field);if(draft.official.mode==='ranges')box.append(grid(w,draft.official,editable,lang,t,'official'));box.append(noteField('weekly-official-note',t('noteOfficial'),t('noteOfficialHelp'),draft.official,editable,t),el('div',{class:'rc-actions'},el('button',{type:'button',class:'btn primary',disabled:!editable,onclick:()=>send('save',w,draft.official)},t(busy?'saving':w.revision?'update':'save'))));}
   else{if(data.is_captain)box.append(el('p',{class:'muted'},t('closed')));if(!w.mode)box.append(el('p',{},t('notSubmitted')));else if(w.mode!=='ranges')box.append(el('p',{},t(w.mode)));else box.append(grid(w,{slots:w.intervals.map(r=>canonicalTime(r.start))},false,lang,t,'summary'));if(data.is_captain&&w.note)box.append(el('p',{},t('noteOfficial')+': '+w.note));}
   if(w.submitted_at)box.append(el('p',{class:'muted'},t('savedAt')+': '+hkTime(w.submitted_at,lang)));
  }
  const feedback=warning||(active?.dirty?'draftChanged':null);
  const status=el('p',{id:'weekly-status',class:'rc-notice '+(warning==='saved'||warning==='consentAccepted'?'ok':'warn'),role:'status','aria-live':'polite'},feedback?t(feedback):'');status.hidden=!feedback;const actions=box.querySelector('.rc-actions');if(actions)actions.after(status);else box.append(status);box.append(credit(t));return box;
 }
 return {reset,load,panel,observeAuthority,roleChanged,suspendRole,snapshot:()=>data};
}
