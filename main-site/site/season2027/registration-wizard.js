import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';

// Presentation only. Move existing nodes rather than duplicating controls or
// inferring new permission gates. Server state remains authoritative.
const copy={
 zh:{title:'报名进度',steps:['个人资料与资格核验','创建或加入队伍','时间承诺与正式报名'],done:'已完成',active:'当前步骤',available:'可办理',teamManaged:'已组队 · 可管理',waiting:'等待中',next:'尚未开始',closed:'已暂停',history:'历史记录',show:'展开查看',identityDone:'本届个人资格已通过人工核验。',teamDone:'报名时所属队伍已确认。',teamSetup:'组建或加入队伍后，可办理时间承诺。',awaitTeam:'等待队长接纳入队申请；未加入队伍前不得确认正式报名。',ownTeam:'你的队伍已建立或加入，可随时查看队内资料及招募状态。',fill:'填写个人与游戏资料，阅读同意声明，再提交申请。提交后上传学生证。',upload:'预注册已提交。请上传学生证以供核验。',cardProgress:'上传尚未完成，请查看当前进度和处理方式。',review:'请等待组委会人工核验；如需补正，请按页面提示办理。',cardApprovedPending:'学生证已通过人工核验，等待参赛资格确认，无需再次上传。',returned:'请查看补正原因，修改资料后重新提交。',choose:'创建队伍，或向招募中的队伍发送入队申请。',confirm:'请先确认自己的参赛时间。全员确认后，由队长核对名单并报名。',captain:'全员已确认。请核对最终名单，正式提交后名单将锁定。',member:'你的时间承诺已确认。请等待队长完成正式报名。',recruit:'继续组建队伍并处理入队申请，直到页面显示可以正式提交。',registered:'报名成功，名单已锁定。可在下方查看报名回执。',terminal:'正式参赛资格已终止，历史记录仍保留。',archived:'本届赛事已归档，报名记录仍保留。',unavailable:'当前状态尚未核实，请按页面提示重新查询。',blocked:'本届报名暂未开放、名额已满或已截止。仅展示当前记录，不提供新的提交资格。',manage:'补充资料与申请管理',resources:'规则与后续安排',step:'步骤',go:'前往当前步骤'},
 en:{title:'Registration progress',steps:['Profile and eligibility','Create or join a team','Availability and final registration'],done:'Complete',active:'Current step',available:'Available',teamManaged:'Team joined · Manage',waiting:'Waiting',next:'Not started',closed:'Paused',history:'History',show:'View details',identityDone:'Your eligibility for this season has passed manual verification.',teamDone:'Your registered team has been confirmed.',teamSetup:'Create or join a team before confirming attendance.',awaitTeam:'Wait for the captain to accept your request. Final registration requires team membership.',ownTeam:'You have created or joined a team. Team details and recruitment remain available.',fill:'Enter your personal and game details, accept the notice and submit. Upload your student card after submitting.',upload:'Pre-registration submitted. Upload your student card for review.',cardProgress:'Your upload is incomplete. Check its status and available options.',review:'Wait for manual eligibility verification. Follow the instructions if corrections are required.',cardApprovedPending:'The student card is verified. Wait for eligibility confirmation; do not upload again.',returned:'Check the reason for the return, correct the details and resubmit.',choose:'Create a team or request to join a recruiting team.',confirm:'Read and confirm your attendance commitment. The captain must also check all members before final registration.',captain:'Everyone has confirmed. Check the roster before submitting. Submission locks the roster.',member:'Your attendance commitment is confirmed. Wait for the captain to complete final registration.',recruit:'Continue building your team and handling requests until the page shows that final registration is available.',registered:'Registration is complete. Your roster is locked. View the receipt below.',terminal:'Your team’s participation has ended. The historical receipt remains available.',archived:'This season is archived. Your registration receipt remains available.',unavailable:'Your current status could not be verified. Follow the page instructions to reload it.',blocked:'Registration is closed, full, or not yet open. Your existing record remains visible; no new submission is enabled.',manage:'Additional details and application management',resources:'Rules and next steps',step:'Step',go:'Go to current step'}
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
function stepRegion(n,label,c,{summary,closed=false}={}){
 const el=make(summary?'details':'section',{id:'registration-stage-'+n,class:'rc-wizard-stage'+(summary?' rc-step-completed':'')});
 if(summary){if(!closed)el.open=true;const head=make('summary',{},c.step+' '+n+' · '+label+' — '+c.done);el.append(head);}
 else el.append(make('h2',{class:'rc-step-title'},c.step+' '+n+' · '+label));
 return el;
}
export function focusRegistrationSection(element){
 if(!element?.isConnected)return;
 if(element.tagName==='DETAILS')element.open=true;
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
 const c=copy[state.lang==='en'?'en':'zh'],p=registrationProgress(state);
 if(p.key==='upload'&&!root.querySelector('#card-upload-card input[type=file]:enabled'))p.key='cardProgress';
 // Keep complete summaries free of applicant identity or copied personal data.
 const stepper=make('section',{class:'card rc-registration-progress','aria-labelledby':'registration-progress-title'});
 stepper.append(make('h2',{id:'registration-progress-title'},c.title));const steps=make('ol',{class:'rc-step-list'});
 for(let i=1;i<=3;i++){
  const complete=i===1&&p.approved||i===2&&p.accepted||i===3&&p.accepted&&p.key!=='unavailable';
  const current=i===p.step&&!p.accepted;
  const status=c[registrationStepStatus(p,i)];
  const item=make('li',{class:'rc-step-marker'+(current?' is-current':'')+(complete?' is-complete':'')});if(current)item.setAttribute('aria-current','step');
  item.append(make('span',{class:'rc-step-number','aria-hidden':'true'},String(i)));
  const info=make('span',{class:'rc-step-caption'});info.append(make('strong',{},c.steps[i-1]),make('small',{},status));item.append(info);steps.append(item);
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
   confirm:['attendance-commitment',en?'Review and confirm attendance':'查看并确认参赛时间'],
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
 refreshWeeklyLink(root,state.lang);
 return p;
}
export function layoutRegistrationWizard(root,state){
 const c=copy[state.lang==='en'?'en':'zh'],p=refreshRegistrationWizardProgress(root,state);
 const by=id=>root.querySelector('#'+id),application=by('application-card'),pending=by('pending-card'),upload=by('card-upload-card'),team=by('team-card'),accepted=by('accepted-card'),weekly=by('weekly-availability'),profile=by('recruitment-profile'),cancel=by('withdraw-preregistration'),resources=by('next-steps-card');
 const first=stepRegion(1,c.steps[0],c,{summary:p.approved,closed:p.approved});root.append(first);
 if(p.approved)first.append(make('p',{class:'rc-stage-summary'},c.identityDone));
 // Form is always first: upload is impossible until the existing application submission succeeds.
 if(application)first.append(application);if(pending)first.append(pending);if(upload)first.append(upload);
 if(profile&&!p.approved)first.append(profile);
 let second=null,third=null;
 if(team){
  // Preserve team-card as enclosing owner (including existing selectors and permissions).
  const oldChildren=[...team.children];second=stepRegion(2,c.steps[1],c);third=stepRegion(3,c.steps[2],c);team.append(second);
  for(const node of oldChildren){if(node.tagName==='H2')continue;if(node.matches('.participation-commitment,.rc-final-roster'))third.append(node);else second.append(node);}
  if(profile&&p.approved)second.append(profile);
  if(!p.own){third.append(make('p',{class:'muted'},c.teamSetup));}else if(third.children.length===1)third.append(make('p',{class:'muted'},c.unavailable));
  if(weekly)third.append(weekly);
  // Preserve stable visual and reading order. The jump link takes users directly to the active step.
  team.append(third);
  if(p.own)second.insertBefore(make('p',{class:'rc-stage-summary'},c.ownTeam),second.children[1]||null);
  root.append(team);
 }else if(accepted){second=stepRegion(2,c.steps[1],c,{summary:true,closed:true});second.append(make('p',{class:'rc-stage-summary'},c.teamDone));third=stepRegion(3,c.steps[2],c);third.append(accepted);if(weekly)third.append(weekly);root.append(second,third);}
 else if(p.approved){second=stepRegion(2,c.steps[1],c,{summary:false});second.append(make('p',{class:'muted'},c.unavailable));root.append(second);}
 if(!p.accepted&&!p.paused)root.querySelector('#registration-stage-'+p.step)?.classList.add('rc-stage-current');
 if(cancel){const management=make('section',{class:'rc-wizard-management'},'');management.append(make('h2',{class:'rc-step-title'},c.manage),cancel);root.append(management);}
 if(resources){
  // The mast already provides both canonical public documents. Keep one
  // visible link to each, and retain the next-step workbench link.
  if(document.querySelector('.page-mast [data-i18n=publicRules]'))resources.querySelector('a[href="/rules"]')?.closest('li')?.remove();
  if(document.querySelector('.page-mast [data-i18n=publicNotice]'))resources.querySelector('a[href="/season2027/registration"]')?.closest('li')?.remove();
  root.append(resources);
 }
 // Never treat an incoming fragment as a selector. Resolve it using the current
 // account's permitted, rendered action (or the neutral progress summary).
 const progress=root.querySelector('.rc-registration-progress');
 if(p.accepted&&accepted)return accepted;
 if(p.paused&&pending)return pending;
 if(p.paused&&state.application.state==='returned'&&application)return application;
 if(p.paused&&p.own&&team)return team;
 const href=progress.querySelector('.rc-step-jump:not(.rc-weekly-jump)')?.getAttribute('href');
 return href&&by(href.slice(1))||progress;
}
