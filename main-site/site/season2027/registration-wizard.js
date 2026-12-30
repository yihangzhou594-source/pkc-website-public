// Presentation only. Move existing nodes rather than duplicating controls or
// inferring new permission gates. Server state remains authoritative.
const copy={
 zh:{title:'报名进度',steps:['个人资料与资格核验','创建或加入队伍','时间承诺与正式报名'],done:'已完成',active:'当前步骤',available:'可办理',teamManaged:'已组队 · 可管理',waiting:'等待中',next:'尚未开始',closed:'已暂停',history:'历史记录',show:'展开查看',identityDone:'本届个人资格已通过人工核验。',teamDone:'报名时所属队伍已确认。',teamSetup:'组建或加入队伍后，可办理时间承诺。',awaitTeam:'等待队长接纳入队申请；未加入队伍前不得确认正式报名。',ownTeam:'你的队伍已建立或加入，可随时查看队内资料及招募状态。',fill:'填写个人与游戏资料，阅读同意声明，再提交申请。提交后上传学生证。',upload:'提交申请后，按下方指引上传学生证；资料未审核通过前无法组队。',review:'请等待组委会人工核验；如需补正，请按页面提示办理。',cardApprovedPending:'学生证已通过人工核验，等待参赛资格确认，无需再次上传。',returned:'核验未通过或申请已撤回，请核对原因并重新提交。',choose:'创建队伍，或向招募中的队伍发送入队申请。',confirm:'阅读并确认参赛时间承诺；队长还需核对全队成员并提交正式报名。',captain:'确认全队资格与时间承诺后，由队长提交正式报名。',member:'你的时间承诺已确认。请等待队长完成正式报名。',recruit:'继续组建队伍并处理入队申请，直到页面显示可以正式提交。',registered:'本届正式报名已成功。查看报名记录及后续可比赛时间安排。',terminal:'正式参赛资格已终止，历史记录仍保留。',archived:'本届赛事已归档，报名记录仍保留。',unavailable:'当前状态尚未核实，请按页面提示重新查询。',blocked:'本届报名暂未开放、名额已满或已截止。仅展示当前记录，不提供新的提交资格。',manage:'补充资料与申请管理',resources:'规则与后续安排',step:'步骤',go:'前往当前步骤'},
 en:{title:'Registration progress',steps:['Profile and eligibility','Create or join a team','Availability and final registration'],done:'Complete',active:'Current step',available:'Available',teamManaged:'Team joined · Manage',waiting:'Waiting',next:'Not started',closed:'Paused',history:'History',show:'View details',identityDone:'Your eligibility for this season has passed manual verification.',teamDone:'Your registered team has been confirmed.',teamSetup:'Create or join a team before confirming attendance.',awaitTeam:'Wait for the captain to accept your request. Final registration requires team membership.',ownTeam:'You have created or joined a team. Team details and recruitment remain available.',fill:'Enter your personal and game details, accept the notice and submit. Upload your student card after submitting.',upload:'Follow the instructions below to upload your card. Team registration opens once your eligibility is approved.',review:'Wait for manual eligibility verification. Follow the instructions if corrections are required.',cardApprovedPending:'The student card is verified. Wait for eligibility confirmation; do not upload again.',returned:'Verification was returned or the application was withdrawn. Review the reason and submit again.',choose:'Create a team or request to join a recruiting team.',confirm:'Read and confirm your attendance commitment. The captain must also check all members before final registration.',captain:'The captain submits final registration after checking the whole team’s eligibility and commitments.',member:'Your attendance commitment is confirmed. Wait for the captain to complete final registration.',recruit:'Continue building your team and handling requests until the page shows that final registration is available.',registered:'Registration is complete. Review your receipt and upcoming match availability.',terminal:'Your team’s participation has ended. The historical receipt remains available.',archived:'This season is archived. Your registration receipt remains available.',unavailable:'Your current status could not be verified. Follow the page instructions to reload it.',blocked:'Registration is closed, full, or not yet open. Your existing record remains visible; no new submission is enabled.',manage:'Additional details and application management',resources:'Rules and next steps',step:'Step',go:'Go to current step'}
};
const make=(tag,attrs={},text='')=>{const el=document.createElement(tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);if(text)el.textContent=text;return el;};
export function registrationProgress({application,review,lobby,season,forceReapply,open,cardStatus,cardStatusConfirmed}){
 const approved=application.state==='approved',accepted=approved&&review?.state==='accepted',terminal=accepted&&['withdrawn','disqualified'].includes(review.team_status),own=approved&&!!lobby?.own,role=review?.role||(own&&lobby.own.captain?'captain':own?'member':null),reapply=application.state==='pending'&&forceReapply;
 let step=1,key='fill';
 if(application.state==='returned'||reapply)key='returned';
 else if(application.state==='pending'){const card=cardStatusConfirmed?cardStatus?.case:null;key=!cardStatusConfirmed?'unavailable':card?.decision==='returned'?'returned':card?.decision==='approved'?'cardApprovedPending':card?.state==='ready'?'review':'upload';}
 if(approved){step=2;key='choose';if(!review||(!accepted&&!lobby))key='unavailable';else if(!own&&lobby?.teams?.some(t=>t.request_pending===true)){key='awaitTeam';}else if(own){step=3;key=!review.confirmed_at&&review.can_confirm?'confirm':role==='captain'?(review.state==='ready'?'captain':'recruit'):review.confirmed_at?'member':'unavailable';if(key==='recruit')step=2;} }
 if(accepted){step=3;key=terminal?'terminal':season?.archived?'archived':'registered';}
 const paused=!open&&!accepted;
 return {step,key:paused?'blocked':key,detail:paused?key:null,approved,accepted,terminal,own,role,paused,waiting:key==='review'||key==='awaitTeam'};
}
export function registrationStepStatus(p,i){
 const complete=i===1&&p.approved||i===2&&p.accepted||i===3&&p.accepted;
 const current=i===p.step&&!p.accepted;
 return complete?(p.terminal&&i===3?'history':'done'):current&&p.paused?'closed':i===2&&p.own?'teamManaged':current?(p.waiting?'waiting':'active'):(i===3&&p.own||i===2&&p.approved?'available':'next');
}
function stepRegion(n,label,c,{summary,closed=false}={}){
 const el=make(summary?'details':'section',{id:'registration-stage-'+n,class:'rc-wizard-stage'+(summary?' rc-step-completed':'')});
 if(summary){if(!closed)el.open=true;const head=make('summary',{},c.step+' '+n+' · '+label+' — '+c.done);el.append(head);}
 else el.append(make('h2',{class:'rc-step-title'},c.step+' '+n+' · '+label));
 return el;
}
export function refreshRegistrationWizardProgress(root,state){
 const c=copy[state.lang==='en'?'en':'zh'],p=registrationProgress(state);
 // Keep complete summaries free of applicant identity or copied personal data.
 const stepper=make('section',{class:'card rc-registration-progress','aria-labelledby':'registration-progress-title'});
 stepper.append(make('h2',{id:'registration-progress-title'},c.title));const steps=make('ol',{class:'rc-step-list'});
 for(let i=1;i<=3;i++){
  const complete=i===1&&p.approved||i===2&&p.accepted||i===3&&p.accepted;
  const current=i===p.step&&!p.accepted;
  const status=c[registrationStepStatus(p,i)];
  const item=make('li',{class:'rc-step-marker'+(current?' is-current':'')+(complete?' is-complete':'')});if(current)item.setAttribute('aria-current','step');
  item.append(make('span',{class:'rc-step-number','aria-hidden':'true'},String(i)));
  const info=make('span',{class:'rc-step-caption'});info.append(make('strong',{},c.steps[i-1]),make('small',{},status));item.append(info);steps.append(item);
 }
 stepper.append(steps,make('p',{class:'rc-step-next',role:'status'},c[p.key]));if(!p.paused&&!p.accepted){const jump=make('a',{href:'#registration-stage-'+p.step,class:'rc-step-jump'},c.go);jump.addEventListener('click',event=>{const target=root.querySelector(jump.getAttribute('href'));if(target){event.preventDefault();if(target.tagName==='DETAILS')target.open=true;target.setAttribute('tabindex','-1');target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}});stepper.append(jump);}if(p.detail&&p.detail!=='fill')stepper.append(make('p',{class:'muted'},c[p.detail]));const previous=root.querySelector('.rc-registration-progress');if(previous)previous.replaceWith(stepper);else{const overview=root.querySelector(':scope > [aria-labelledby=season-status-title]');if(overview)overview.after(stepper);else root.prepend(stepper);}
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
  for(const node of oldChildren){if(node.tagName==='H2')continue;if(node.classList.contains('participation-commitment'))third.append(node);else second.append(node);}
  if(profile&&p.approved)second.append(profile);
  if(!p.own){third.append(make('p',{class:'muted'},c.teamSetup));}else if(third.children.length===1)third.append(make('p',{class:'muted'},c.unavailable));
  if(weekly)third.append(weekly);
  // Preserve stable visual and reading order. The jump link takes users directly to the active step.
  team.append(third);
  if(p.own)second.insertBefore(make('p',{class:'rc-stage-summary'},c.ownTeam),second.children[1]||null);
  root.append(team);
 }else if(accepted){second=stepRegion(2,c.steps[1],c,{summary:true,closed:true});second.append(make('p',{class:'rc-stage-summary'},c.teamDone));third=stepRegion(3,c.steps[2],c);third.append(accepted);if(weekly)third.append(weekly);root.append(second,third);}
 else{second=stepRegion(2,c.steps[1],c,{summary:false});second.append(make('p',{class:'muted'},p.approved?c.unavailable:c.teamSetup));third=stepRegion(3,c.steps[2],c);third.append(make('p',{class:'muted'},c.teamSetup));root.append(second,third);}
 if(!p.accepted&&!p.paused)root.querySelector('#registration-stage-'+p.step)?.classList.add('rc-stage-current');
 if(cancel){const management=make('section',{class:'rc-wizard-management'},'');management.append(make('h2',{class:'rc-step-title'},c.manage),cancel);root.append(management);}
 if(resources){
  // The mast already provides both canonical public documents. Keep one
  // visible link to each, and retain the next-step workbench link.
  if(document.querySelector('.page-mast [data-i18n=publicRules]'))resources.querySelector('a[href="/rules"]')?.closest('li')?.remove();
  if(document.querySelector('.page-mast [data-i18n=publicNotice]'))resources.querySelector('a[href="/season2027/registration"]')?.closest('li')?.remove();
  root.append(resources);
 }
}
