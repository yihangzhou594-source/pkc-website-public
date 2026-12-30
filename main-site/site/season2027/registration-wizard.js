import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';

// Presentation only. Move existing nodes rather than duplicating controls or
// inferring new permission gates. Server state remains authoritative.
const copy={
 zh:{title:'报名进度',steps:['个人资料与资格核验','创建或加入队伍','时间承诺与正式报名'],done:'已完成',active:'当前步骤',available:'可办理',teamManaged:'已组队 · 可管理',waiting:'等待中',next:'尚未开始',closed:'已暂停',history:'历史记录',show:'展开查看',identityDone:'本届个人资格已通过人工核验。',teamDone:'报名时所属队伍已确认。',teamSetup:'组建或加入队伍后，可继续办理正式报名。',awaitTeam:'等待队长接纳入队申请；未加入队伍前不得确认正式报名。',ownTeam:'你的队伍已建立或加入，可随时查看队内资料及招募状态。',fill:'填写个人与游戏资料，完成表单列出的独立确认，再提交申请。提交后上传学生证。',upload:'预注册已提交。请上传学生证以供核验。',cardProgress:'上传尚未完成，请查看当前进度和处理方式。',review:'请等待组委会人工核验；如需补正，请按页面提示办理。',cardApprovedPending:'学生证已通过人工核验，等待参赛资格确认，无需再次上传。',returned:'请查看补正原因，修改资料后重新提交。',choose:'创建队伍，或向招募中的队伍发送入队申请。',confirm:'请先确认自己的参赛时间。全员确认后，由队长核对名单并报名。',captain:'全员已确认。请核对最终名单，正式提交后名单将锁定。',member:'你的时间承诺已确认。请等待队长完成正式报名。',recruit:'继续组建队伍并处理入队申请，直到页面显示可以正式提交。',registered:'报名成功，名单已锁定。可在下方查看报名回执。',terminal:'正式参赛资格已终止，历史记录仍保留。',archived:'本届赛事已归档，报名记录仍保留。',unavailable:'当前状态尚未核实，请按页面提示重新查询。',blocked:'本届报名暂未开放、名额已满或已截止。仅展示当前记录，不提供新的提交资格。',manage:'补充资料与申请管理',resources:'规则与后续安排',step:'步骤',go:'前往当前步骤'},
 en:{title:'Registration progress',steps:['Profile and eligibility','Create or join a team','Availability and final registration'],done:'Complete',active:'Current step',available:'Available',teamManaged:'Team joined · Manage',waiting:'Waiting',next:'Not started',closed:'Paused',history:'History',show:'View details',identityDone:'Your eligibility for this season has passed manual verification.',teamDone:'Your registered team has been confirmed.',teamSetup:'Create or join a team to continue towards final registration.',awaitTeam:'Wait for the captain to accept your request. Final registration requires team membership.',ownTeam:'You have created or joined a team. Team details and recruitment remain available.',fill:'Enter your personal and game details, complete the separate confirmations shown in the form and submit. Upload your student card after submitting.',upload:'Pre-registration submitted. Upload your student card for review.',cardProgress:'Your upload is incomplete. Check its status and available options.',review:'Wait for manual eligibility verification. Follow the instructions if corrections are required.',cardApprovedPending:'The student card is verified. Wait for eligibility confirmation; do not upload again.',returned:'Check the reason for the return, correct the details and resubmit.',choose:'Create a team or request to join a recruiting team.',confirm:'Read and confirm your attendance commitment. The captain must also check all members before final registration.',captain:'Everyone has confirmed. Check the roster before submitting. Submission locks the roster.',member:'Your attendance commitment is confirmed. Wait for the captain to complete final registration.',recruit:'Continue building your team and handling requests until the page shows that final registration is available.',registered:'Registration is complete. Your roster is locked. View the receipt below.',terminal:'Your team’s participation has ended. The historical receipt remains available.',archived:'This season is archived. Your registration receipt remains available.',unavailable:'Your current status could not be verified. Follow the page instructions to reload it.',blocked:'Registration is closed, full, or not yet open. Your existing record remains visible; no new submission is enabled.',manage:'Additional details and application management',resources:'Rules and next steps',step:'Step',go:'Go to current step'}
};
const make=(tag,attrs={},text='')=>{const el=document.createElement(tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);if(text)el.textContent=text;return el;};
const PICS_VERSION='pics-20261229',CARD_VERSION='card-manual-20261229';
export const consentCurrent=app=>app?.pics_version===PICS_VERSION&&app?.card_version===CARD_VERSION;
export const registrationIntakeOpen=(season,application)=>matchesSeasonScope(season,LEGACY_SCOPE)&&season.registration_open===true&&!season.archived&&!season.full&&application?.real_intake===true&&consentCurrent(application);

export const canConfirmAttendance=review=>review?.can_confirm===true&&!review.confirmed_at&&
 [review.version,review.terms,review.membership_id].every(value=>typeof value==='string'&&!!value.trim());

// The account does not fetch the private recruitment lobby, card record or roster.
// Accepted means this signed-in user appears in the current season's accepted_members.
export function accountRegistrationTask(season,application,review){
 if(!matchesSeasonScope(season,LEGACY_SCOPE)||season.archived!==false||!application||application.cancelled)return null;
 if(application.state==='approved'&&review?.state==='accepted'){
  if(review.team_status==='withdrawn')return 'withdrawn';
  if(review.team_status==='disqualified')return 'disqualified';
  return validReceipt(review)&&typeof review.team_name==='string'&&review.team_name.trim()?'workbench':null;
 }
 const open=registrationIntakeOpen(season,application);
 if(application.state==='not_started')return open?'fill':'dates';
 if(application.state==='returned')return open?'correct':'correctionNotice';
 if(application.state==='pending')return 'review';
 if(application.state!=='approved'||!review)return null;
 if(!open)return review.team_id&&['captain','member'].includes(review.role)?'teamRecord':null;
 if(review.state==='no_team')return 'choose';
 if(!['pending','ready','incomplete'].includes(review.state)||!['captain','member'].includes(review.role)||!review.team_id)return null;
 if(canConfirmAttendance(review))return 'confirm';
 if(review.role==='captain')return 'roster';
 return review.confirmed_at?'member':null;
}

// A count describes the current roster. Only the server can return a ready revision.
export function verifiedCaptainRoster(own,review){
 if(own?.captain!==true||review?.role!=='captain'||typeof own.team!=='string'||!own.team.trim()||review.team_id!==own.team)return null;
 const members=review.members;
 if(!Array.isArray(members)||members.length<1||members.length>6||
  !members.every(m=>typeof m?.alias==='string'&&m.alias.trim()&&typeof m.confirmed==='boolean'&&typeof m.self==='boolean')||
  members.filter(m=>m.self).length!==1)return null;
 const total=members.length,confirmed=members.filter(m=>m.confirmed).length;
 const ready=review.state==='ready'&&typeof review.revision==='string'&&!!review.revision.trim()&&
  total>=5&&confirmed===total&&!!review.confirmed_at;
 return {total,confirmed,ready};
}

export const validReceipt=r=>r?.state==='accepted'&&Number.isSafeInteger(r.slot)&&r.slot>0&&
  typeof r.accepted_at==='string'&&Number.isFinite(Date.parse(r.accepted_at))&&
  ['active','withdrawn','disqualified'].includes(r.team_status)&&
  Number.isSafeInteger(r.team_status_revision)&&r.team_status_revision>=0;

// The caller checks the signed-in account and application version before calling.
export function receiptTransition(previous,next,seasonId,nextSeasonId){
 if(!seasonId||seasonId!==nextSeasonId||!validReceipt(previous)||!validReceipt(next)||
  previous.slot!==next.slot||previous.accepted_at!==next.accepted_at||
  next.team_status_revision<=previous.team_status_revision)return null;
 if(next.team_status!=='active')return 'terminal';
 return previous.team_status==='active'?null:'reactivate';
}

export function registrationProgress({application,review,lobby,season,forceReapply,open,cardStatus,cardStatusConfirmed}){
 const approved=application.state==='approved',accepted=approved&&review?.state==='accepted',terminal=accepted&&['withdrawn','disqualified'].includes(review.team_status),own=approved&&!!lobby?.own,role=review?.role||(own&&lobby.own.captain?'captain':own?'member':null),reapply=application.state==='pending'&&forceReapply;
 let step=1,key='fill';
 if(application.state==='returned'||reapply)key='returned';
 else if(application.state==='pending'){const card=cardStatusConfirmed?cardStatus?.case:null;key=!cardStatusConfirmed?'unavailable':card?.decision==='returned'?'returned':card?.decision==='approved'?'cardApprovedPending':card?.state==='ready'?'review':card===null?'upload':'cardProgress';}
 if(approved){
  step=2;key='choose';
  if(!review||(!accepted&&!lobby))key='unavailable';
  else if(!own&&lobby?.teams?.some(t=>t.request_pending===true))key='awaitTeam';
  else if(own){
   const roster=verifiedCaptainRoster(lobby.own,review);
   if((role==='captain'||lobby.own.captain)&&!roster)key='unavailable';
   else if(canConfirmAttendance(review)){key='confirm';step=3;}
   else if(roster?.ready){key='captain';step=3;}
   else if(roster)key='recruit';
   else if(review.confirmed_at){key='member';step=3;}
   else key='unavailable';
  }
 }
 if(accepted){step=3;key=terminal?'terminal':season?.archived?'archived':validReceipt(review)?'registered':'unavailable';}
 const paused=!open&&!accepted;
 return {step,key:paused?'blocked':key,detail:paused?key:null,approved,accepted,terminal,own,role,paused,waiting:key==='review'||key==='awaitTeam'};
}
export function registrationStepStatus(p,i){
 const complete=i===1&&p.approved||i===2&&p.accepted||i===3&&p.accepted&&p.key!=='unavailable';
 const current=i===p.step&&!p.accepted;
 return complete?(p.terminal&&i===3?'history':'done'):current&&p.paused?'closed':i===2&&p.own?'teamManaged':current?(p.waiting?'waiting':'active'):(i===3&&p.own||i===2&&p.approved?'available':'next');
}
// Addressable in-document views; all authority remains with the verified server response.
// Never copy form or contact nodes; hidden steps leave the accessibility tree.
const wizardViews=new WeakMap();
const viewHash=n=>'#registration-stage-'+n;
function requestedView(hash,root){
 if(hash==='#team-roster'&&root?.querySelector('#registration-stage-3 #team-roster'))return 3;
 if(hash==='#weekly-availability'||hash==='#attendance-commitment'||hash==='#registration-submit')return 3;
 if(hash==='#prereg-attendance'||hash==='#application-card'||hash==='#card-upload-card'||hash==='#pending-card')return 1;
 if(hash==='#team-card'||hash==='#team-roster'||hash==='#team-contacts'||hash==='#recruitment-directory'||hash==='#join-team-directory')return 2;
 return /^#registration-stage-[123]$/.test(hash)?Number(hash.slice(-1)):null;
}
export function registrationViewAccess(p,state){
 if(p.accepted)return {mode:'receipt',allowed:[3],recommended:3};
 const allowed=[1];if(p.approved)allowed.push(2);
 if(p.approved&&p.own&&state.review&&typeof state.lobby?.own?.team==='string'&&state.lobby.own.team.trim()&&state.lobby.own.team===state.review.team_id&&['captain','member'].includes(state.review.role)&&state.lobby.own.captain===(state.review.role==='captain'))allowed.push(3);
 return {mode:'wizard',allowed,recommended:allowed.includes(p.step)?p.step:allowed[allowed.length-1]};
}
function addressView(n,method){
 const url=new URL(location.href);url.hash=viewHash(n);if(url.href===location.href)return;
 try{history[method](history.state,'',url);}catch{/* Navigation remains usable without history. */}
}
function updateViewMarkers(root,view){
 for(const li of root.querySelectorAll('.rc-step-marker')){
  const selected=Number(li.dataset.registrationStep)===view.selected;
  li.classList.toggle('is-current',selected);if(selected)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');
 }
}
function applyView(root,n,{historyMode=null,focus=false,force=false}={}){
 const view=wizardViews.get(root);if(!view||view.mode!=='wizard')return false;
 const wanted=view.allowed.includes(n)?n:view.recommended;
 const changed=view.selected!==wanted;view.selected=wanted;
 for(const stage of view.stages)stage.hidden=Number(stage.id.slice(-1))!==wanted;
 if(view.team)view.team.hidden=wanted===1;
 if(view.fold&&wanted!==1){const target=view.stages.find(stage=>stage.id===viewHash(wanted).slice(1));if(target&&view.fold.parentElement!==target){view.fold.open=false;target.insertBefore(view.fold,target.querySelector('.rc-stage-navigation'));}}
 if(historyMode)addressView(wanted,historyMode);
 updateViewMarkers(root,view);root.dataset.registrationView=String(wanted);
 if(focus&&(changed||force)){const stage=view.stages.find(e=>e.id===viewHash(wanted).slice(1)),heading=stage?.querySelector('.rc-step-title');if(heading){heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});}}
 return true;
}
function installHistory(root){
 const restore=()=>{const view=wizardViews.get(root);if(!view||!root.isConnected)return;if(view.mode==='receipt'){if(root.querySelector('#accepted-card')&&location.hash!==view.hash){const url=new URL(location.href);url.hash=view.hash;try{history.replaceState(history.state,'',url);}catch{}}return;}if(!root.querySelector('.rc-registration-progress'))return;const requested=requestedView(location.hash,root);applyView(root,requested??view.recommended,{historyMode:requested&&!view.allowed.includes(requested)?'replaceState':null,focus:true});};
 window.addEventListener('popstate',restore);window.addEventListener('hashchange',restore);return restore;
}
export function resetRegistrationViews(root){const view=wizardViews.get(root);if(view?.historyListener){window.removeEventListener('popstate',view.historyListener);window.removeEventListener('hashchange',view.historyListener);}wizardViews.delete(root);if(root)delete root.dataset.registrationView;}
function viewButtons(root,stage,n,access,lang){
 const nav=make('nav',{class:'rc-stage-navigation','aria-label':lang==='en'?'Registration steps':'报名步骤'});
 for(const [direction,target] of [['previous',n-1],['next',n+1]])if(access.allowed.includes(target)){
  const label=lang==='en'?(direction==='previous'?'Previous step':'Next step'):(direction==='previous'?'上一步':'下一步');
  const button=make('button',{type:'button',class:direction==='next'?'btn':'btn ghost','data-registration-view':String(target)},label);button.addEventListener('click',()=>applyView(root,target,{historyMode:'pushState',focus:true}));nav.append(button);
 }
 if(nav.children.length)stage.append(nav);
}
function stepRegion(n,label,c,{summary,closed=false}={}){
 const el=make(summary?'details':'section',{id:'registration-stage-'+n,class:'rc-wizard-stage'+(summary?' rc-step-completed':'')});
 if(summary){if(!closed)el.open=true;const head=make('summary',{},c.step+' '+n+' · '+label+' — '+c.done);el.append(head);}
 else el.append(make('h2',{class:'rc-step-title'},c.step+' '+n+' · '+label));
 return el;
}
export function focusRegistrationSection(element){
 if(!element?.isConnected)return;
 const root=element.closest('#registration-center'),stage=element.closest('.rc-wizard-stage');
 if(root&&stage?.hidden&&!applyView(root,Number(stage.id.slice(-1)),{historyMode:'pushState'}))return;
 if(root&&element.id==='team-card'&&element.hidden&&!applyView(root,2,{historyMode:'pushState'}))return;
 if(element.tagName==='DETAILS')element.open=true;for(let parent=element.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
 if(!element.getClientRects().length)return;
 element.setAttribute('tabindex','-1');
 element.focus({preventScroll:true});
 element.scrollIntoView({block:'start'});
}
function taskLink(root,id,label){
 const link=make('a',{href:'#'+id,class:'rc-step-jump'},label);
 link.addEventListener('click',event=>{
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const target=root.querySelector('#'+id);
  if(!target)return;
  event.preventDefault();
  focusRegistrationSection(target);
 });
 return link;
}
export function refreshWeeklyLink(root,lang){
 const stepper=root.querySelector('.rc-registration-progress');
 stepper?.querySelector('.rc-weekly-jump')?.remove();
 if(!stepper?.hasAttribute('data-registered')||!root.querySelector('#weekly-availability[data-weekly-entry]'))return;
 const link=taskLink(root,'weekly-availability',lang==='en'?'View weekly availability':'查看每周约时');
 link.classList.add('rc-weekly-jump');
 stepper.append(link);
}
export function refreshRegistrationWizardProgress(root,state){
 const c=copy[state.lang==='en'?'en':'zh'],p=registrationProgress(state),access=registrationViewAccess(p,state);
 if(p.accepted){root.querySelector('.rc-registration-progress')?.remove();return p;}
 if(p.key==='upload'&&!root.querySelector('#card-upload-card input[type=file]:enabled'))p.key='cardProgress';
 // Keep complete summaries free of applicant identity or copied personal data.
 const stepper=make('section',{class:'card rc-registration-progress','aria-labelledby':'registration-progress-title'});
 stepper.append(make('h2',{id:'registration-progress-title'},c.title));const steps=make('ol',{class:'rc-step-list'});
 for(let i=1;i<=3;i++){
  const complete=i===1&&p.approved||i===2&&p.accepted||i===3&&p.accepted&&p.key!=='unavailable';
  const current=i===p.step&&!p.accepted;
  const status=c[registrationStepStatus(p,i)];
  const item=make('li',{class:'rc-step-marker'+(current?' is-current':'')+(complete?' is-complete':''),'data-registration-step':String(i)});if(current)item.setAttribute('aria-current','step');
  const control=access.allowed.includes(i)?make('button',{type:'button',class:'rc-step-select','data-registration-view':String(i)}):make('span',{class:'rc-step-select'});
  if(control.tagName==='BUTTON')control.addEventListener('click',()=>applyView(root,i,{historyMode:'pushState',focus:true}));
  control.append(make('span',{class:'rc-step-number','aria-hidden':'true'},String(i)));
  const info=make('span',{class:'rc-step-caption'});info.append(make('strong',{},c.steps[i-1]),make('small',{},status));control.append(info);item.append(control);steps.append(item);
 }
 stepper.append(steps,make('p',{class:'rc-step-next',role:'status'},c[p.key]));
 if(!p.paused&&!p.accepted){
  const en=state.lang==='en';
  const target={
   fill:['application-card',en?'Start pre-registration':'填写预注册资料'],
   upload:['card-upload-card',en?'Upload student card':'上传学生证'],
   cardProgress:['card-upload-card',en?'Check upload status':'查看上传进度'],
   returned:[root.querySelector('#application-card')?'application-card':'card-upload-card',en?'Review corrections':'查看并补正资料'],
   review:['pending-card',en?'Check review status':'查看审核状态'],
   cardApprovedPending:['pending-card',en?'Check review status':'查看审核状态'],
   choose:['team-card',en?'Find or create a team':'找队伍或创建队伍'],
   awaitTeam:['team-card',en?'Check join request':'查看入队申请'],
   confirm:[root.querySelector('#prereg-attendance')?'prereg-attendance':'attendance-commitment',en?'Review and confirm attendance':'查看并确认参赛时间'],
   captain:['team-roster',en?'Review final roster':'核对最终名单'],
   recruit:['team-roster',en?'Check team confirmations':'查看队员确认进度'],
   member:['attendance-commitment',en?'View my confirmation':'查看我的确认记录']
  }[p.key];
  const [id,label]=target&&root.querySelector('#'+target[0])?target:['registration-stage-'+p.step,c.go];
  if(p.key!=='unavailable')stepper.append(taskLink(root,id,label));
  else if(state.application.state==='pending'&&root.querySelector('#card-upload-card button:enabled'))stepper.append(taskLink(root,'card-upload-card',en?'Review verification options':'查看核验处理方式'));
 }
 if(p.key==='registered')stepper.setAttribute('data-registered','');
 if(p.detail&&['review','cardApprovedPending'].includes(p.detail))stepper.append(make('p',{class:'muted'},c[p.detail]));
 const previous=root.querySelector('.rc-registration-progress');
 if(previous)previous.replaceWith(stepper);
 else{
  const overview=root.querySelector(':scope > [aria-labelledby=season-status-title]');
  if(overview)overview.after(stepper);else root.prepend(stepper);
 }
 refreshWeeklyLink(root,state.lang);const view=wizardViews.get(root);if(view?.mode==='wizard')updateViewMarkers(root,view);
 return p;
}
export function layoutRegistrationWizard(root,state){
 const c=copy[state.lang==='en'?'en':'zh'],p=refreshRegistrationWizardProgress(root,state),access=registrationViewAccess(p,state),prior=wizardViews.get(root);
 const by=id=>root.querySelector('#'+id),application=by('application-card'),pending=by('pending-card'),upload=by('card-upload-card'),team=by('team-card'),accepted=by('accepted-card'),weekly=by('weekly-availability'),preregAttendance=by('prereg-attendance'),profile=by('recruitment-profile'),cancel=by('withdraw-preregistration'),resources=by('next-steps-card');
 if(p.accepted&&accepted){
  const active=p.key==='registered';const third=stepRegion(3,c.steps[2],c);third.classList.add('rc-accepted-view');third.firstElementChild?.remove();
  root.querySelector(':scope > [aria-labelledby=season-status-title]')?.remove();
  const contact=accepted.querySelector('#team-contacts'),extras=make('div',{class:'rc-accepted-extras'});
  if(active){
   const facts=accepted.querySelector('.rc-facts');if(facts){const summary=make('p',{class:'rc-accepted-summary'},String(state.review.team_name||'—')+' · '+(state.lang==='en'?'Slot ':'名额序号 ')+String(state.review.slot));const details=make('details',{class:'rc-accepted-receipt'});details.append(make('summary',{},state.lang==='en'?'View receipt':'查看报名回执'),facts);accepted.append(summary,details);}
   if(contact){const details=make('details',{class:'rc-accepted-contacts'});details.append(make('summary',{},state.lang==='en'?'Team contacts':'队内联络资料'),contact);extras.append(details);}
  }else contact?.remove();
  third.append(accepted);if(active&&weekly)third.append(weekly);else weekly?.remove();
  if(active){const link=make('a',{href:'https://oa.pkc.example.invalid/',target:'_blank',rel:'noopener noreferrer',class:'rc-accepted-oa'},state.lang==='en'?'Open event workbench':'进入赛事工作台');extras.append(link);third.append(extras);}
  upload?.remove();preregAttendance?.remove();profile?.remove();cancel?.remove();resources?.remove();root.append(third);
  const listener=prior?.historyListener||installHistory(root);wizardViews.set(root,{...access,selected:3,hash:active?'#weekly-availability':viewHash(3),historyListener:listener});root.dataset.registrationView='accepted';
  if(location.hash!=='#weekly-availability'||!active){const url=new URL(location.href);url.hash=active?'#weekly-availability':viewHash(3);try{history.replaceState(history.state,'',url);}catch{}}
  return active&&weekly?weekly:accepted;
 }
 const first=stepRegion(1,c.steps[0],c);root.append(first);
 if(p.approved)first.append(make('p',{class:'rc-stage-summary'},c.identityDone));
 if(application)first.append(application);if(pending)first.append(pending);if(upload)first.append(upload);if(preregAttendance&&!application)first.append(preregAttendance);
 if(profile&&!p.approved)first.append(profile);
 let second=null,third=null,fold=null;
 if(team){
  const oldChildren=[...team.children];team.querySelector(':scope > h2')?.classList.add('rc-visually-hidden');second=stepRegion(2,c.steps[1],c);third=stepRegion(3,c.steps[2],c);team.append(second);
  for(const node of oldChildren){if(node.tagName==='H2')continue;if(node.matches('.participation-commitment,.rc-final-roster'))third.append(node);else second.append(node);}
  if(profile&&p.approved){fold=make('details',{class:'rc-recruitment-fold'});fold.append(make('summary',{},state.lang==='en'?'Recruitment profile (optional)':'招募资料（选填）'),profile);second.append(fold);}
  if(!p.own)third.append(make('p',{class:'muted'},c.teamSetup));else if(third.children.length===1)third.append(make('p',{class:'muted'},c.unavailable));
  if(p.own){const info=verifiedCaptainRoster(state.lobby.own,state.review),heading=make('p',{class:'rc-stage-summary'},String(state.lobby.own.name||''));if(info&&!info.ready)heading.append(document.createTextNode(' · '+info.confirmed+'/'+info.total+(state.lang==='en'?' confirmed':' 已确认')));third.insertBefore(heading,third.children[1]||null);}
  if(weekly)third.append(weekly);
  team.append(third);
  if(p.own)second.insertBefore(make('p',{class:'rc-stage-summary'},c.ownTeam),second.children[1]||null);
  root.append(team);
 }else if(p.approved){second=stepRegion(2,c.steps[1],c);second.append(make('p',{class:'muted'},c.unavailable));root.append(second);}
 if(cancel){const management=make('details',{class:'rc-wizard-management'});management.append(make('summary',{},state.lang==='en'?'Registration management':'报名管理'),cancel);first.append(management);}
 resources?.remove();
 const stages=[first,second,third].filter(Boolean);
 for(const [i,stage] of stages.entries())viewButtons(root,stage,i+1,access,state.lang);
 const requested=requestedView(location.hash,root),changed=prior?.mode==='wizard'&&prior.recommended!==access.recommended;
 const selected=changed?access.recommended:access.allowed.includes(requested)?requested:access.recommended;
 const listener=prior?.historyListener||installHistory(root);
 wizardViews.set(root,{...access,stages,team,fold,selected:null,historyListener:listener});
 // Keep old task-specific deep links if they point into the selected authorised view.
 applyView(root,selected,{historyMode:changed||!location.hash||requested&&!access.allowed.includes(requested)?'replaceState':null});
 const progress=root.querySelector('.rc-registration-progress');
 const href=progress?.querySelector('.rc-step-jump:not(.rc-weekly-jump)')?.getAttribute('href');
 return href&&by(href.slice(1))||progress;
}
