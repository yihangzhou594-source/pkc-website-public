'use strict';
const $ = id => document.getElementById(id);
const view = $('view'), nav = $('nav'), account = $('account'), status = $('status'), identity = $('identity'), shell = $('shell'), sidebar = $('sidebar'), navToggle = $('navToggle'), sidebarScrim = $('sidebarScrim');
const roles = {chair:'主席',admin:'管理员',captain:'队长',member:'队员'};
const kinds = {availability:'可赛时间收集',schedule_notice:'赛程安排通知',case_notice:'案件受理与补正通知',decision:'内部裁决草案',result_notice:'赛果记录与更正拟议',rules_notice:'规程修改与澄清拟议',report:'赛务报告',reschedule:'改期申请',forfeit_ruling:'弃权裁决申请',forfeit:'弃权申请',appeal:'申诉申请',captain_change:'队长变更申请',withdrawal:'退赛申请',briefing:'赛前确认',checkin:'赛前签到记录',violation:'违规告知单',duty:'值班记录',notice:'赛事通知'};
// Stable template field keys correspond exactly to server-owned allowlists. All values are
// strings; dates and datetime-local values are explicitly Hong Kong time, never browser UTC.
const docTemplates={
 availability:[['period_start','收集周期起始日','date',true],['available_slots','可比赛时段（香港时间）','textarea',true,1000],['deadline_hkt','拟定反馈时间','datetime-local']],
 schedule_notice:[['round_format','比赛轮次与形式','text',true],['start_hkt','拟定开赛时间','datetime-local',true],['venue','比赛地点或方式','text',true],['exception_reason','例外情况说明','textarea']],
 case_notice:[['case_reference','案件记录编号','text',true],['notice_category','通知类别','text',true],['request_basis','受理事项与依据','textarea',true],['supplement','需补正内容','textarea'],['proposed_deadline_hkt','拟定反馈时间（非正式期限）','datetime-local']],
 decision:[['case_reference','案件记录编号','text',true],['facts_basis','事实与规则依据','textarea',true],['proposed_outcome','拟处理意见（非正式裁决）','textarea',true],['reasoning_reference','理由或记录编号'],['next_step','拟后续处理'],['affected_party_statement','受影响方陈述','textarea']],
 result_notice:[['original_score','原记录比分','score'],['reported_score','拟记录比分','score',true],['basis','比分依据或事实','textarea',true],['correction_reason','拟更正原因','textarea']],
 rules_notice:[['rule_version','规程版本','text',true],['proposed_change','拟修订或澄清内容','textarea',true],['effective_hkt','拟生效时间（尚未生效）','datetime-local'],['approval_reference','关联审批编号']],
 report:[['agreed_start_hkt','商定开赛时间','datetime-local'],['match_format','比赛形式'],['room_reference','比赛房间记录编号']],
 reschedule:[['category','申请类别'],['original_start_hkt','原开赛时间','datetime-local'],['proposed_start_hkt','建议开赛时间','datetime-local'],['reason','改期原因','textarea'],['coordination_reference','沟通记录编号'],['exception_reason','例外或补证说明','textarea']],
 forfeit_ruling:[['wait_start_hkt','等待起始时间','datetime-local',true],['wait_end_hkt','等待结束时间','datetime-local',true],['request','请求事项（待办理）','textarea',true],['checkin_contact_reference','签到或沟通记录编号']],
 forfeit:[['scheduled_start_hkt','原定开赛时间','datetime-local'],['reason','弃权原因','textarea'],['proposed_score','拟记录比分','score'],['season_record','赛季记录编号']],
 appeal:[['game_no','小局编号','game'],['category','申诉类别'],['game_end_hkt','小局结束时间','datetime-local'],['case_reference','案件记录编号'],['incident_hkt','事件时间','datetime-local'],['rule_reference','适用条款'],['request','申诉请求','textarea'],['evidence_reference','非个人资料证据记录编号'],['correction_item','拟更正事项']],
 captain_change:[['channel','办理渠道','text',true],['reason','交接或变更说明','textarea',true],['candidate_alias','候选人公开比赛昵称','text',true,40],['effective_match','拟生效场次']],
 withdrawal:[['reason','退赛原因','textarea',true],['stage_status','当前赛段与状态','text',true],['affected_matches','受影响场次','textarea']],
 briefing:[['briefed_hkt','宣读时间','datetime-local'],['room_reference','比赛房间记录编号'],['script_version','稿件版本'],['match_format','赛制'],['climax_rule','巅峰对决规则'],['proposed_ban_slots','拟扣 Ban 位','ban'],['proposed_side_selection','拟选边安排'],['briefed_items','已宣读事项','textarea']],
 checkin:[['room_reference','比赛房间记录编号'],['arrival_a_hkt','A 队实际到场时间','datetime-local'],['arrival_b_hkt','B 队实际到场时间','datetime-local'],['verification_result','身份核验结果（仅结论）'],['lineup_aliases','双方上场公开昵称','textarea',false,500],['exceptions_reference','异常事项记录编号']],
 violation:[['incident','事件事实','textarea'],['rule_reference','适用条款'],['proposed_level','拟处理档位'],['proposed_action','拟处理措施（非正式处罚）','textarea'],['recusal_reference','回避记录编号'],['proposed_start_hkt','拟执行起始时间','datetime-local'],['proposed_end_hkt','拟执行结束时间','datetime-local']],
 duty:[['duty_date','日期','date'],['shift_reference','值班班次编号'],['incident_record','事件记录','textarea'],['lineup_aliases','上场公开昵称','textarea',false,500],['pause_reconnect_reset','暂停、掉线及 BP 重置记录','textarea'],['related_reference','关联记录编号']],
 notice:[]
};
const singleTeamKinds=new Set(['violation','case_notice','decision']);
function templateFields(parent,kind,values={}){
  const controls={};
  for(const [key,label,type='text',required=false,max] of docTemplates[kind]||[]){
    const options={type,required,maxlength:max||(type==='textarea'?700:180),value:values[key],help:type==='datetime-local'?'请填写香港时间（UTC+08:00）。':undefined};
    if(type==='score')Object.assign(options,{type:'text',maxlength:3,help:'比分格式例如 2:1，仅记录或拟议，不是正式赛果。'});
    if(type==='game'||type==='ban')Object.assign(options,{type:'select',options:[['','未填写'],...Array.from({length:type==='game'?7:6},(_,i)=>[i+(type==='game'?1:0),String(i+(type==='game'?1:0))])]});
    const el=field(parent,label,'structured_'+key,options);
    if(type==='score')el.pattern='[0-4]:[0-4]';
    controls[key]=el;
  }
  return controls;
}
const states = {draft:'草稿',submitted:'已提交',review:'独立复核中',in_review:'独立复核中',reviewing:'独立复核中',assigned:'待独立复核',review_assigned:'待独立复核',reviewed:'已复核',returned:'已退回',approved:'已批准',sent:'已发送',acknowledged:'已知悉',closed:'已结束',cancelled:'已取消'};
const actLabels = {edit:'编辑草稿',submit:'提交文书',assign_review:'指定独立复核员',review_accept:'复核通过',review_return:'退回复核',approve:'主席批准',send:'发送文书',ack:'确认知悉'};
const captainKinds = ['availability','report','reschedule','forfeit_ruling','forfeit','appeal','captain_change','withdrawal'];
const adminKinds = ['schedule_notice','case_notice','decision','result_notice','rules_notice','briefing','checkin','violation','duty','notice'];
const id = () => 'field-' + (++counter); let counter=0, data=null, current='home', busy=false, detailEpoch=0, mainAccessToken=null;
let renewal=null,renewGeneration=0,renewProofUntil=0,renewAbort=null,workspaceGeneration=0;
const mainWebOrigin='https://pkc.example.invalid';
const silentEnabled=()=>data?.mainLinked&&data?.rememberEnabled;
const staleWorkspace=()=>Object.assign(new Error('工作台身份已变化。'),{code:'stale_workspace'});
async function sessionAuthorityApi(path,body){try{return await rawApi(path,body,{timeoutMs:15000});}catch(e){if(e?.status===401)e.sessionAuthorityLost=true;throw e;}}
async function silentMainRenew(){
 if(renewal)return renewal;const generation=renewGeneration;
 const task=(async()=>{
  const config=await rawApi('/api/auth/main/config');if(generation!==renewGeneration)throw staleWorkspace();if(!config.rememberEnabled)throw Object.assign(new Error('静默续验未启用。'),{status:401});
  // Reuse a still-valid in-memory upstream token from direct or SSO login,
  // but never persist it or use it beyond its verified expiry.
  const held=usableReviewToken(mainAccessToken);if(held){try{const receipt=await sessionAuthorityApi('/api/auth/main/session-renew',{accessToken:held});if(generation!==renewGeneration||receipt.ok!==true||!Number.isSafeInteger(receipt.proofExpiresAt))throw new Error('续验已取消。');renewProofUntil=receipt.proofExpiresAt;return {accessToken:held,expiresAt:renewProofUntil};}catch(e){if(e?.status===503)throw e;}}
  if(generation!==renewGeneration)throw staleWorkspace();const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  const challenge=await sessionAuthorityApi('/api/auth/main/session-challenge',{state});if(generation!==renewGeneration||!/^[a-f0-9]{64}$/.test(challenge.accountProof||''))throw new Error('续验已取消。');
  const token=await new Promise((resolve,reject)=>{const frame=document.createElement('iframe');frame.hidden=true;frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.title='官网身份静默续验';let done=false,phase='ready';
   const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);window.removeEventListener('message',message);frame.remove();renewAbort=null;e?reject(e):resolve(v);};
   const message=e=>{const m=e.data;if(e.origin!==mainWebOrigin||e.source!==frame.contentWindow||m?.state!==state||generation!==renewGeneration)return;
    if(m.type==='pkc-review-ready'&&phase==='ready'){phase='token';frame.contentWindow.postMessage({type:'pkc-review-request',state,accountProof:challenge.accountProof},mainWebOrigin);}
    else if(m.type==='pkc-review-token'&&phase==='token'&&typeof m.accessToken==='string'&&m.accessToken.length<=12000&&/^[-\w]+\.[-\w]+\.[-\w]+$/.test(m.accessToken)){finish(null,m.accessToken);}
    else if(m.type==='pkc-review-error')finish(Object.assign(new Error('官网登录需要重新核对。'),{status:m.code==='unavailable'?503:401}));};
   const timer=setTimeout(()=>finish(Object.assign(new Error('官网续验暂时不可用。'),{status:503})),12000);renewAbort=()=>finish(new Error('续验已取消。'));window.addEventListener('message',message);frame.src=mainWebOrigin+'/oa-proof?state='+state+'&mode=silent';document.body.append(frame);
  });
  if(generation!==renewGeneration)throw new Error('续验已取消。');const receipt=await sessionAuthorityApi('/api/auth/main/session-renew',{accessToken:token});
  if(generation!==renewGeneration||receipt.ok!==true||!Number.isSafeInteger(receipt.proofExpiresAt)||receipt.proofExpiresAt<=Date.now()/1000+5)throw new Error('官网续验未确认。');
  mainAccessToken=token;renewProofUntil=receipt.proofExpiresAt;return {accessToken:token,expiresAt:receipt.proofExpiresAt};
 })();renewal=task;try{return await task;}finally{if(renewal===task)renewal=null;}
}
async function currentMainProof(){if(usableReviewToken(mainAccessToken)&&renewProofUntil>Date.now()/1000+15)return {accessToken:mainAccessToken,expiresAt:renewProofUntil};return silentMainRenew();}
async function monitorSession(useCurrent=false){
 if(!silentEnabled()||(!useCurrent&&busy))return;
 const generation=workspaceGeneration,person=data?.user?.id,role=data?.user?.role,identityRole=data?.user?.active_identity;
 const current=()=>!busy&&generation===workspaceGeneration&&data?.user?.id===person&&data?.user?.role===role&&data?.user?.active_identity===identityRole;
 try{await (useCurrent?currentMainProof():silentMainRenew());}
 catch(error){
  if(!current())return;
  if(error?.sessionAuthorityLost===true){sessionExpired();return;}
  // An iframe timeout or transport failure is not authoritative session loss.
  if(error?.status!==401)return;
  try{const next=await rawApi('/api/dashboard');if(current()&&next?.user&&roles[next.user.role]&&(next.user.id!==person||next.user.role!==role||next.user.active_identity!==identityRole))sessionExpired('identity');}
  catch(e){if(current()&&e?.status===401)sessionExpired();}
 }
}
const text = value => value == null ? '' : String(value);
const list = value => Array.isArray(value) ? value : [];
function make(tag, cls='', value='') {
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(value!==''&&value!==null&&value!==undefined) el.textContent=text(value);
  return el;
}
function append(parent,...children){for(const x of children)if(x!=null)parent.append(x);return parent;}
function button(label,fn,cls=''){const b=make('button',cls,label);b.type='button';b.addEventListener('click',()=>{if(!busy)Promise.resolve(fn()).catch(showError)});return b;}
function title(label,description=''){const h=make('header','intro'); append(h,make('h1','',label));if(description)append(h,make('p','',description));view.append(h);}
function panel(heading='',hint=''){const p=make('section','panel');if(heading)append(p,make('h2','',heading));if(hint)append(p,make('p','help',hint));view.append(p);return p;}
function row(parent,cls=''){const el=make('div','row '+cls);parent.append(el);return el;}
function empty(parent,msg='暂无记录。'){parent.append(make('div','empty',msg));}
function badge(label,cls=''){return make('span','pill '+cls,label)}
const feedbackText=(zh,en)=>window.pkcLanguage?.get()==='en'?en:zh;
// A loading-only region has no stale data or actionable placeholders. Its live
// status remains outside the inert skeleton. Completion is scoped to the node
// that created it, so a late response cannot erase a replacement page.
function initialLoading(parent,zh='正在读取…',en='Loading…'){
 const holder=make('div','oa-loading-state'),message=make('p','oa-loading-status');
 message.setAttribute('role','status');message.setAttribute('aria-live','polite');message.setAttribute('aria-atomic','true');
 const sk=make('section','oa-skeleton');sk.setAttribute('aria-busy','true');sk.setAttribute('aria-hidden','true');sk.inert=true;
 sk.append(make('h2'),make('p'),make('p'));holder.append(message,sk);parent.append(holder);
 const render=()=>feedbackText(zh,en);
 // Bind to the shared language service only after insertion; its WeakMap
 // handles subsequent language changes without per-request event listeners.
 requestAnimationFrame(()=>{if(holder.isConnected){if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(message,render);else message.textContent=render();}});
 return ()=>holder.remove();
}
window.pkcInitialLoading=initialLoading;
// Native composition where available; preserve the read deadline on older
// Safari by forwarding cancellation to an ordinary AbortController.
function readDeadline(ms,base=null){
 if(typeof AbortSignal.timeout==='function'&&(!base||typeof AbortSignal.any==='function'))return {signal:base?AbortSignal.any([base,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms),done:()=>{}};
 const controller=new AbortController(),abort=()=>controller.abort();
 if(base?.aborted)abort();else base?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(abort,ms);return {signal:controller.signal,done:()=>{clearTimeout(timer);base?.removeEventListener('abort',abort);}};
}
window.pkcReadDeadline=readDeadline;
const startupStatus=view.querySelector('.oa-loading-status');
if(startupStatus){const render=()=>feedbackText('正在核对登录状态…','Checking sign-in status…');if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(startupStatus,render);else startupStatus.textContent=render();}
function startDetail(zh,en){view.replaceChildren();notify('');return initialLoading(view,zh,en);}
function failedDetail(error,back,retry){
 if(error?.status===401)throw error;
 view.replaceChildren();const p=panel(feedbackText('暂时无法读取详情','Unable to load details'),feedbackText('请重新读取，或返回列表。','Retry or return to the list.'));
 p.append(button(feedbackText('重新读取','Retry'),retry,'primary'),button(feedbackText('返回列表','Back to list'),()=>show(back)));throw error;
}
function notify(message,error=false,state='success'){status.classList.toggle('error',error);status.dataset.feedback=error?'error':state;status.setAttribute('role',error?'alert':'status');status.setAttribute('aria-live',error?'assertive':'polite');status.setAttribute('aria-atomic','true');status.hidden=!message;status.textContent=text(message);}
function finishPending(){if(status.dataset.feedback==='pending')notify('');else if(!status.hidden){const r=status.getBoundingClientRect();if(r.top<64||r.bottom>window.innerHeight)status.scrollIntoView({block:'nearest'});}}
function sessionExpired(reason='expired'){renderLogin();notify(reason==='identity'?feedbackText('工作台身份已经变化，请重新登录核对。','Your workbench identity changed. Sign in again to verify it.'):feedbackText('登录状态已失效，请重新登录。','Your workbench session has expired. Sign in again.'),true);}
function showError(e){if(e?.code==='stale_workspace')return;if(e?.status===401){sessionExpired();return;}notify(e?.message||'操作失败，请稍后重试。',true);status.scrollIntoView({block:'nearest'});}
const errorText={400:'填写内容不符合要求，请检查后重试。',401:'请重新登录。',403:'当前账号无权执行此操作，或该功能暂未开放。',404:'该项目不存在或无法查看。',409:'记录已被修改或操作不符合当前状态，请刷新后重新核对。',429:'请求过于频繁，请稍后重试。'};
async function rawApi(path,body,{timeoutMs,pollContext}={}){
  const options={method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}};
  if(pollContext)options.headers['X-PKC-Poll-Context']=pollContext;
  if(body!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(pollContext?{...body,requires_poll_context:true}:body);}
  const deadline=timeoutMs||body===undefined?readDeadline(timeoutMs||15000):null;if(deadline)options.signal=deadline.signal;
  try{let response;
  try{response=await fetch(path,options);}catch{throw Object.assign(new Error('暂时无法连接工作台，请检查网络后重试。'),{status:503});}
  if(!response.ok){
    const e=new Error(errorText[response.status] || '工作台暂时无法处理此请求，请稍后重试。');
    e.status=response.status;throw e;
  }
  if(pollContext&&body===undefined&&response.headers.get('X-PKC-Poll-Checked')!=='1')throw Object.assign(new Error('Unchecked poll response'),{status:412});
  if(response.status===204)return {};
  try{return await response.json()}catch{throw new Error('服务器返回异常，请刷新后重试。')}
  }finally{deadline?.done();}
}
async function api(path,body,pollContext){
 const generation=workspaceGeneration,ensure=()=>{if(generation!==workspaceGeneration)throw staleWorkspace();};
 // A missing poll receipt must unlock the read-only reconciliation path. Never replay a write.
 const options=path==='/api/event/availability'&&pollContext?{timeoutMs:15000,pollContext}:undefined;
 try{const result=await rawApi(path,body,options);ensure();return result;}catch(e){
  ensure();
  if(e?.status!==401||path.startsWith('/api/auth/')||(!silentEnabled()&&path!=='/api/dashboard'))throw e;
  try{await silentMainRenew();ensure();}catch(renewError){ensure();if(renewError?.status===503)throw renewError;throw e;}
  if(body===undefined){const result=await rawApi(path,undefined,options);ensure();return result;}
  // Never automatically replay a possibly submitted mutating request.
  throw Object.assign(new Error('官网身份已经续验，请核对当前记录后重新提交。'),{status:409});
 }
}
// Bind this view to the authenticated dashboard that created it. A different
// tab may change the shared cookie without changing this page's generation.
function playerPollApi(context){
 const generation=workspaceGeneration;
 return async(path,body)=>{
  const current=()=>generation===workspaceGeneration&&context===data?.pollContext;
  const changed=()=>{if(current())sessionExpired('identity');throw staleWorkspace();};
  if(!current())throw staleWorkspace();
  if(path!=='/api/event/availability'||typeof context!=='string'||!/^[a-f0-9]{64}$/.test(context))return changed();
  try{
   const result=await api(path,body,context);
   if(!current())throw staleWorkspace();
   return result;
  }catch(error){
   if(!current())throw staleWorkspace();
   if(error?.status===412)return changed();
   throw error;
  }
 };
}
function field(form,label,name,options={}){
  const wrap=make('div','field'), key=id(), lab=make('label','',label), elm=make(options.type==='textarea'?'textarea':options.type==='select'?'select':'input');
  lab.htmlFor=key;elm.id=key;elm.name=name;
  if(options.required){elm.required=true;lab.append(make('span','required',' *'));}
  if(elm.tagName==='INPUT')elm.type=options.type||'text';
  if(options.maxlength)elm.maxLength=options.maxlength;
  if(options.min!=null)elm.min=options.min;
  if(options.max!=null)elm.max=options.max;
  if(options.step!=null)elm.step=options.step;
  if(options.autocomplete)elm.autocomplete=options.autocomplete;
  if(options.type==='password'){elm.spellcheck=false;elm.autocapitalize='none';}
  if(options.options)for(const [v,t] of options.options){const opt=make('option','',t);opt.value=text(v);elm.append(opt);}
  if(options.value!==undefined&&options.value!==null)elm.value=text(options.value);
  if(options.placeholder)elm.placeholder=options.placeholder;
  if(options.disabled)elm.disabled=true;
  elm.setAttribute('aria-invalid','false');
  append(wrap,lab,elm);
  const error=make('span','error-msg','请检查此项填写内容。');error.id=id();
  if(options.help){const help=make('span','help',options.help);help.id=id();append(wrap,help);elm.setAttribute('aria-describedby',help.id);}
  append(wrap,error);const base=elm.getAttribute('aria-describedby')||'';
  function sync(force=false){
    let invalid=false;
    try{invalid=force?!elm.validity.valid:elm.matches(':user-invalid')}catch{invalid=force&&!elm.validity.valid}
    if(!elm.validity.valid&&elm.getAttribute('aria-invalid')==='true')invalid=true;
    elm.setAttribute('aria-invalid',String(invalid));
    elm.setAttribute('aria-describedby',[base,invalid?error.id:''].filter(Boolean).join(' '));
  }
  elm.addEventListener('invalid',()=>sync(true));elm.addEventListener('blur',()=>sync());elm.addEventListener('input',()=>sync());elm.addEventListener('change',()=>sync());
  form.append(wrap);return elm;
}
function checkbox(form,label,name,checked=false,required=false){
  const wrap=make('div','check'), e=make('input'), l=make('label','',label);e.type='checkbox';e.name=name;e.id=id();e.checked=checked;e.required=required;l.htmlFor=e.id;append(wrap,e,l);form.append(wrap);return e;
}
function formAt(parent,path,name){
  const f=make('form');f.method='POST';f.action=path;f.setAttribute('aria-label',name);parent.append(f);return f;
}
function formButtons(f,label,onSubmit,cancel){
  const wrap=make('div','actions');const submit=make('button','primary',label);submit.type='submit';wrap.append(submit);
  if(cancel)wrap.append(button('返回',cancel));f.append(wrap);
  f.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;submit.disabled=true;const originalLabel=submit.textContent;submit.textContent=feedbackText('正在处理…','Processing…');notify(feedbackText('正在处理，请稍候。','Processing. Please wait.'),false,'pending');try{await onSubmit(new FormData(f));}catch(err){showError(err)}finally{busy=false;submit.disabled=false;submit.textContent=originalLabel;finishPending()}});
  return submit;
}
function get(fd,k){return text(fd.get(k)).trim()}
function teamName(t){return list(data?.teams).find(x=>x.id===t)?.name||'未关联队伍'}
function alias(p){return list(data?.people).find(x=>x.id===p)?.alias||(data?.user?.id===p?data.user.alias:'未公开')}
function stamp(s){if(!s)return '待定';const d=new Date(s);return Number.isNaN(+d)?'时间待核对':new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d)+' 香港时间'}
function localHkt(s){if(!s)return '';const d=new Date(s);return Number.isNaN(+d)?'':new Date(+d+8*3600000).toISOString().slice(0,16)}
function matchLabel(m){if(!m)return '未关联场次';return '第'+text(m.round)+'轮 · '+(m.team_a_name||teamName(m.team_a))+' vs '+(m.team_b_name||teamName(m.team_b))}
function matchBy(id){return list(data?.matches).find(m=>m.id===id)}
function adminEligible(person,match){if(!person?.enabled)return false;if(person.role==='admin')return true;return ['captain','member'].includes(person.role)&&Number(person.admin_grant)===1&&(!match||![match.team_a,match.team_b].includes(person.team_id));}
function stateLabel(s){return states[s]||s||'待处理'}
function stateLabelEnglish(s){return ({draft:'Draft',submitted:'Submitted',review:'Independent review in progress',in_review:'Independent review in progress',reviewing:'Independent review in progress',assigned:'Awaiting independent review',review_assigned:'Awaiting independent review',reviewed:'Reviewed',returned:'Returned',approved:'Approved',sent:'Sent',acknowledged:'Acknowledged',closed:'Closed',cancelled:'Cancelled'})[s]||s||'Pending'}
function isClosed(m){return Boolean(m.scheduled_at&&Date.parse(m.scheduled_at)<=Date.now());}
function formalBanner(){const b=make('div','banner'+(data.formalEnabled===true?' active':''));if(data.formalEnabled===true){append(b,make('strong','','内部文书流转已启用'),make('p','','本工作台仅记录内部办理及知悉，不替代正式送达，不启动法定或比赛申诉时限，不自动作出处罚。'))}else{append(b,make('strong','','正式流转暂未启用'),make('p','','可准备队伍、账号、排期及草稿。发布赛程和文书提交、复核、审批、发送、知悉均暂不可办理。草稿不构成正式公告、比赛期限或处罚。'))}view.append(b);}
let reviewCleanup=null;
function releaseReview(){reviewCleanup?.();reviewCleanup=null;}
function clearSession(){workspaceGeneration++;renewGeneration++;renewAbort?.();renewal=null;renewProofUntil=0;for(const element of [view,identity,account,nav])element.inert=false;releaseReview();mainAccessToken=null;data=null;current='home';detailEpoch++;view.replaceChildren();identity.replaceChildren();account.replaceChildren();nav.replaceChildren();navContext=null;nav.hidden=true;shell.classList.remove('sidebar-open');shell.classList.add('signed-out');document.body.classList.remove('oa-signed-in');document.documentElement.classList.remove('oa-drawer-open');syncSidebar();}
const MAIN_AUTH_ORIGIN='https://example-project.supabase.invalid';
async function mainPasswordToken(config,uid,password){
 if(config?.url!==MAIN_AUTH_ORIGIN||typeof config?.publicKey!=='string'||!/^303\d{7}$/.test(uid))throw new Error('请核对官网 UID。');
 // Password is sent only to the verified main-site Supabase Auth endpoint, never OA.
 let r;try{r=await fetch(MAIN_AUTH_ORIGIN+'/auth/v1/token?grant_type=password',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{apikey:config.publicKey,'Content-Type':'application/json'},body:JSON.stringify({email:uid+'@accounts.legacy.pkc.example.invalid',password}),signal:AbortSignal.timeout(15000)});}catch{throw new Error('暂时无法连接官网登录服务，请稍后重试。')}
 if(!r.ok)throw new Error('官网登录失败，请检查 UID 或密码，或前往官网处理账号问题。');
 const result=await r.json();if(typeof result.access_token!=='string')throw new Error('官网未返回有效登录凭证。');
 return result.access_token;
}
function mainAuthForm(parent,config,link=false,activationOnly=false){
 const f=formAt(parent,'/api/auth/main/'+(link?'link':'login'),link?'关联官网账号':'官网账号登录');
 const uid=field(f,'官网 UID','main_uid',{required:true,maxlength:10,autocomplete:'username',help:'请输入在薄扶林王者杯官网注册的 10 位 UID。'});
 uid.pattern='303[0-9]{7}';uid.inputMode='numeric';uid.spellcheck=false;uid.autocapitalize='none';uid.setAttribute('autocorrect','off');uid.setAttribute('enterkeyhint','next');
 const password=field(f,'官网密码','main_password',{type:'password',required:true,autocomplete:'current-password'});password.setAttribute('enterkeyhint','done');
 // Never let native fallback send credentials to the OA API; JS uses direct Auth fetch.
 uid.removeAttribute('name');password.removeAttribute('name');
 const passwordControl=make('div','password-control');password.before(passwordControl);passwordControl.append(password);
 const svgNamespace='http://www.w3.org/2000/svg';
 const icon=document.createElementNS(svgNamespace,'svg'),shape=document.createElementNS(svgNamespace,'path');
 const eye='M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0';
 const slashedEye='M3 3l18 18 M10.7 6.1c6.3-.7 10.3 4.8 11.3 5.9a17.2 17.2 0 0 1-3.3 3.5 M6.4 6.5A17.5 17.5 0 0 0 2 12s4 6 10 6c1.7 0 3.3-.5 4.6-1.2';
 icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.setAttribute('focusable','false');icon.append(shape);
 const toggle=button('',()=>setPasswordVisible(password.type==='password'),'password-toggle');
 toggle.setAttribute('aria-label','显示密码');toggle.setAttribute('aria-controls',password.id);toggle.append(icon);passwordControl.append(toggle);
 function setPasswordVisible(visible){
  password.type=visible?'text':'password';toggle.setAttribute('aria-pressed',String(visible));
  toggle.setAttribute('aria-label',visible?'隐藏密码':'显示密码');
  shape.setAttribute('d',visible?slashedEye:eye);
 }
 setPasswordVisible(false);
 const reset=make('a','password-reset','忘记密码？');reset.href='https://pkc.example.invalid/login';reset.target='_blank';reset.rel='noopener noreferrer';f.append(reset);
 let adminInvite=null;
 if(!link&&config.registrationAuth){adminInvite=field(f,activationOnly?'首次管理员激活：一次性邀请码':'首次管理员激活：一次性邀请码（选填）','admin_invite',{type:'password',required:activationOnly,autocomplete:'one-time-code',maxlength:64,help:activationOnly?'首次受邀管理员填写邀请码及本人官网账号。激活后请经官网连接，以保留七天登录。':'首次受邀管理员在此填写邀请码，并与上方 UID 和密码一起登录。已激活管理员及报名成功的队长、队员留空。'});adminInvite.removeAttribute('name');adminInvite.spellcheck=false;adminInvite.autocapitalize='none';adminInvite.setAttribute('autocorrect','off');}
 if(activationOnly&&adminInvite)adminInvite.pattern='[a-fA-F0-9]{64}';
 if(link)checkbox(f,'我确认使用自己的官网账号与当前已登录的工作台账号关联。','confirm_main_link',false,true);
 formButtons(f,link?'验证并关联':activationOnly?'激活管理员':'使用官网账号登录',async()=>{
   if(activationOnly&&!/^[a-fA-F0-9]{64}$/.test(adminInvite?.value.trim()||''))throw new Error('首次激活须输入有效的 64 位管理员邀请码。');
   setPasswordVisible(false);
   let access;try{access=await mainPasswordToken(config,uid.value.trim(),password.value);password.value='';uid.value='';await api('/api/auth/main/'+(link?'link':'login'),{accessToken:access,...(adminInvite?.value.trim()?{inviteToken:adminInvite.value.trim()}:{})});if(!link){mainAccessToken=access;renewProofUntil=Math.floor(Date.now()/1000)+300;}}
   catch(e){if(e.status===403)throw new Error(link?'尚不能确认此官网账号的关联权限。请核对本人账号。':config.registrationAuth?'尚未确认本届报名成功，或管理员邀请码无效。首次激活请在官网账号登录表单填写邀请码。':'官网账号尚未关联获授权的工作台身份，请先使用组委会邀请码或原有 OA 密钥登录并关联。');throw e;}
   finally{password.value='';if(adminInvite)adminInvite.value='';access=undefined;}
   await loadDashboard('home');notify(link?'官网账号已关联。今后可以使用官网 UID 登录。':activationOnly?'管理员已激活。请完成官网连接以保留七天登录。':'已使用官网账号登录。');
   if(activationOnly){const p=panel('完成官网连接','管理员授权已生效。为了安全保留登录状态，请登录官网，随后自动返回工作台。');const enter=make('a','button primary','连接官网，保留七天登录');enter.href='/oa-bridge/start';p.append(enter);}
 },link?()=>show(current):undefined);
}
async function openMainLink(){
 if(!data||data.mainLinked)return;
 const epoch=++detailEpoch,back=current;releaseReview();const finish=startDetail('正在读取关联方式…','Loading account-linking options…');
 try{const config=await api('/api/auth/main/config');if(epoch!==detailEpoch||!data)return;if(data.mainLinked){show(back);return;}
  view.replaceChildren();title('关联官网账号','仅关联当前登录的 OA 账号。OA 不保存官网密码、学号或学生证资料。');
  const p=panel('验证本人官网身份','首次关联后，可直接使用官网 UID 与密码登录 OA；原有 OA 权限不变。');mainAuthForm(p,config,true);
  view.querySelector('input')?.focus();
 }catch(error){if(epoch===detailEpoch)failedDetail(error,back,openMainLink);}finally{finish();}
}

function renderLogin(){
  clearSession();title('赛事工作台','仅限已获组委会授权的账号登录。');
  const p=panel('独立密钥登录','已有组委会发放的独立登录密钥？此方式仍可使用。');
  p.classList.add('login-panel');p.style.display='none'; // Wait for the configured login mode; never flash the legacy form.
  const f=formAt(p,'/api/auth/login','登录');
  const key=field(f,'登录密钥','key',{type:'password',required:true,autocomplete:'current-password'});
  formButtons(f,'登录',async fd=>{const result=await api('/api/auth/login',{key:get(fd,'key')});key.value='';if(result.loginKey){await secretOnce('请保存你的登录密钥',result.loginKey,loadDashboard);return}await loadDashboard();});
  const invite=make('details');append(invite,make('summary','','首次获邀？兑换一次性邀请码'),make('p','help','邀请码完成兑换后会生成独立登录密钥，请立即妥善保存。'));
  const ff=formAt(invite,'/api/auth/redeem','兑换邀请码'), token=field(ff,'一次性邀请码','token',{type:'password',required:true,autocomplete:'one-time-code'});
  formButtons(ff,'兑换邀请码',async fd=>{const r=await api('/api/auth/redeem',{token:get(fd,'token')});token.value='';if(r.loginKey)await secretOnce('请保存你的登录密钥',r.loginKey,loadDashboard);else await loadDashboard();});
  const bootstrap=make('details');append(bootstrap,make('summary','','仅限初始部署：主席初始化'),make('p','help','只有持有组委会初始化密钥的主席可操作。已初始化后不能重复创建主席。'));
  const bf=formAt(bootstrap,'/api/auth/bootstrap','主席初始化');field(bf,'工作台昵称','alias',{required:true,maxlength:40,help:'请使用工作昵称，不填写身份证、学生证或真实姓名。'});const sec=field(bf,'主席初始化密钥','secret',{type:'password',required:true,autocomplete:'off'});
  formButtons(bf,'初始化主席账号',async fd=>{const r=await api('/api/auth/bootstrap',{alias:get(fd,'alias'),secret:get(fd,'secret')});sec.value='';if(r.loginKey)await secretOnce('请保存主席登录密钥',r.loginKey,loadDashboard);else await loadDashboard();});
  p.append(bootstrap);
  const finishConfig=initialLoading(view,'正在读取登录方式…','Loading sign-in options…');
  api('/api/auth/main/config').then(config=>{
    finishConfig();
    if(!p.isConnected||data)return;
    const officialMode=config.registrationAuth||location.hostname==='oa.pkc.example.invalid';
    if(!officialMode){p.style.display='';p.insertBefore(invite,bootstrap);}
    const section=make('section','panel login-panel');
    if(config.registrationAuth)playerLabel(view.querySelector('.intro p'),
      '仅限本届已录取选手和获授权管理员。','Open to accepted captains, team members and authorized administrators.');
    const summary=config.registrationAuth
      ?playerLabel(make('p','help'),'选手用报名时的账号登录，无需邀请码。','Players can sign in with the account they used to register. No code needed.')
      :make('p','help','已关联主站账号后直接登录。首次使用 OA 请先兑换组委会邀请码，再关联官网账号。');
    append(section,playerLabel(make('h2'),'官网账号登录','Main site sign-in'),summary);
    if(config.bridgeEnabled){
      const direct=playerLabel(make('a','button primary player-primary-link'),
        config.rememberEnabled?'官网登录／进入工作台':'使用已登录的官网账号',
        config.rememberEnabled?'Sign in on the main site':'Use my main site account');
      direct.href='/oa-bridge/start';section.append(direct);
      if(config.rememberEnabled){
        const help=make('details','login-session-help');
        append(help,playerLabel(make('summary'),'登录状态最长保留 7 天','Stay signed in for up to 7 days'),
          playerLabel(make('p','help'),'未登录时会先前往官网，登录后自动返回。期间会自动续验。主动退出、权限变化或官网登录失效后，需要重新登录。','If needed, sign in on the main site to return here. Your session is checked automatically. Sign in again if you sign out, your access changes or your main site session expires.'));
        section.append(help);
      }
      else if(config.registrationAuth)section.append(make('p','help','已激活管理员或报名成功选手可快捷进入；首次激活请填写下方官网账号和邀请码。'));
    }
    if(config.rememberEnabled&&config.bridgeEnabled&&config.registrationAuth){const activation=make('details');activation.append(playerLabel(make('summary'),'首次获邀管理员？使用邀请码激活','First-time admin? Activate with your invitation code'));mainAuthForm(activation,config,false,true);section.append(activation);}else{mainAuthForm(section,config);}
    p.before(section);if(officialMode)p.remove();
  }).catch(e=>{
    finishConfig();if(!p.isConnected||data)return;
    if(e.status===404&&location.hostname!=='oa.pkc.example.invalid'){p.style.display='';p.insertBefore(invite,bootstrap);}
    else{const errorPanel=make('section','panel');append(errorPanel,make('p','help','官网登录暂时无法使用，请稍后重试。'),button('重试加载官网登录',()=>{if(!data)renderLogin()},'primary'));p.before(errorPanel);p.remove();}
  });

}
async function secretOnce(heading,secret,next,desc='此密钥只显示一次。请私下保存，不要发送到群聊或公开页面。'){
  view.replaceChildren();nav.hidden=true;account.replaceChildren();title(heading);
  const p=panel('请先保存',desc);p.classList.add('secret');
  const code=make('code','',secret);p.append(code);
  const line=row(p,'start');
  line.append(button('复制密钥',async()=>{try{await navigator.clipboard.writeText(code.textContent);notify('已复制，请妥善保存。')}catch{notify('无法自动复制，请选中上方文字手动复制。',true)}}));
  const done=checkbox(p,'我已保存，知道离开后不能再次查看。','saved');
  line.parentElement.append(button('已保存，继续',async()=>{if(!done.checked){notify('请先确认已保存。',true);done.focus();return;}code.textContent='';view.replaceChildren();await next();},'primary'));
}
function canManagePredictions(role){return role==='chair'&&data?.predictionsEnabled===true;}
function canManageOfficialResults(role){return role==='chair'&&data?.officialResultsEnabled===true;}
function canManagePointsShop(role){return ['chair','admin'].includes(role)&&data?.pointsShopEnabled===true;}
function canManageLifecycle(role){return role==='chair'&&data?.seasonLifecycleEnabled===true;}
function canManageRoster(role){return role==='chair'&&data?.rosterEnabled===true;}
function navItems(role){return [['home','工作台'],['notifications',window.pkcLanguage?.get()==='en'?'Notifications':'通知与待办'],['matches',role==='chair'?'赛程管理':'比赛安排'],...(['chair','admin'].includes(role)?[['reviews','资格审核']]:[]),...(data?.recruitmentProfilesEnabled&&['chair','admin'].includes(role)?[['recruitment',window.pkcLanguage?.get()==='en'?'Recruitment profiles':'招募声明']]:[]),...(canManageRoster(role)?[['roster',window.pkcRosterLabel?.()||'赛事名册']]:[]),['documents','文书中心'],['event-availability','比赛约时'],...(role==='chair'?[['event-settings','赛事设置'],['event-release','主站赛程']]:[]),...(canManageLifecycle(role)?[['season-lifecycle',window.pkcLifecycleLabel?.()||'赛季收官与初始化']]:[]),...(canManageOfficialResults(role)?[['official-results',window.pkcOfficialResultsLabel?.()||'正式赛果与晋级']]:[]),...(canManagePredictions(role)?[['predictions','竞猜管理']]:[]),...(canManagePointsShop(role)?[['points-shop','积分商城管理']]:[]),['operations','赛事现场'],...(role!=='member'?[['adjudications','裁决准备']]:[]),...(['chair','admin'].includes(role)?[['staff-cases','内部报告']]:[]),...(data?.participationEnabled&&['chair','admin'].includes(role)?[['participation',window.pkcLanguage?.get()==='en'?'Participation decisions':'退赛与资格取消']]:[]),...(role==='chair'&&data?.googleLinkReviewEnabled?[['google-link-review',window.pkcLanguage?.get()==='en'?'Assisted account linking':'人工账号绑定']]:[]),...(role==='chair'?[['people','账号与队伍'],...(data?.accountClosureEnabled?[['account-closure','账号注销审核']]:[])]:[])];}
const NAV_GROUP_DEFS=[['总览',['home','notifications']],['赛事事务',['matches','reviews','recruitment','roster','operations','official-results','predictions','points-shop']],['文书与裁决',['documents','event-availability','adjudications','staff-cases','participation']],['设置与权限',['event-settings','event-release','season-lifecycle','google-link-review','people','account-closure']]];
const NAV_ICONS={
 notifications:'<svg viewBox="0 0 24 24"><path d="M5 17h14l-2-3v-4a5 5 0 0 0-10 0v4zM10 20h4"/></svg>',
 home:'<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1.7"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.7"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.7"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.7"/></svg>',
 matches:'<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M7.5 3v4M16.5 3v4M3.5 10h17M8 14h3"/></svg>',
 reviews:'<svg viewBox="0 0 24 24"><path d="M12 3.5 5 6.5v5.2c0 4.1 2.8 7.4 7 8.8 4.2-1.4 7-4.7 7-8.8V6.5z"/><path d="m8.8 12 2.2 2.1 4.3-4.4"/></svg>',
 roster:'<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
 operations:'<svg viewBox="0 0 24 24"><rect x="3" y="6" width="12.5" height="12" rx="2.4"/><path d="m15.5 10 5.5-3v10l-5.5-3"/></svg>',
 'points-shop':'<svg viewBox="0 0 24 24"><path d="M3.5 4.5h17v6h-17zM5 10.5v9h14v-9M12 4.5v15"/></svg>',
 'official-results':'<svg viewBox="0 0 24 24"><path d="M6 19h12M12 15v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a4 4 0 0 0 4 4m9-6h3v2a4 4 0 0 1-4 4"/></svg>',
 predictions:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 7.5v1M12 15.5v1M7.5 12h1M15.5 12h1"/></svg>',
 documents:'<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4.5h4M9 12h6M9 16h4.5"/></svg>',
 'event-availability':'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
 recruitment:'<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h4"/></svg>',
 participation:'<svg viewBox="0 0 24 24"><path d="M7 3h10v4H7zM6 7H4v14h16V7h-2M8 13h8M8 17h8"/></svg>',
 adjudications:'<svg viewBox="0 0 24 24"><path d="M12 4v16M7 20h10M5 8h14M7 8l-3 6h6zM17 8l-3 6h6z"/></svg>',
 'staff-cases':'<svg viewBox="0 0 24 24"><path d="M5 20V4.5M5 5h11l-2 3.5L16 12H5"/><path d="M5 20h9"/></svg>',
 'season-lifecycle':'<svg viewBox="0 0 24 24"><path d="M4 8h16v12H4zM3 4h18v4H3zM9 12h6"/></svg>',
 'event-settings':'<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>',
 'event-release':'<svg viewBox="0 0 24 24"><path d="M20 4 9.5 14.5M20 4l-6.5 16-3.5-6.5L3.5 10z"/></svg>',
 people:'<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17.2" cy="9.5" r="2.3"/><path d="M16 15.2a4.5 4.5 0 0 1 4.5 3.8"/></svg>'
};
function navGroups(role){const labels=new Map(navItems(role));return NAV_GROUP_DEFS.map(([label,keys])=>({label,items:keys.filter(k=>labels.has(k)).map(k=>[k,labels.get(k)])})).filter(g=>g.items.length);}
const mobileSidebarMedia=window.matchMedia('(max-width: 980px)');
let desktopSidebarCollapsed=false;try{desktopSidebarCollapsed=localStorage.getItem('pkc.oa.sidebarCollapsed')==='true'}catch{}
function sidebarIsMobile(){return mobileSidebarMedia.matches}
function sidebarExpanded(){return sidebarIsMobile()?shell.classList.contains('sidebar-open'):!desktopSidebarCollapsed}
let drawerFocusPending=false,navContext=null;
function focusOpenedSidebar(){
 if(!drawerFocusPending||!sidebarIsMobile()||!shell.classList.contains('sidebar-open')||sidebar.inert)return;
 // Resolve the current target at the frame boundary: navigation may have been
 // rebuilt while the drawer was opening. Do not pull focus away after user input.
 if(sidebar.contains(document.activeElement)){drawerFocusPending=false;return;}
 if(document.activeElement!==navToggle&&document.activeElement!==document.body){drawerFocusPending=false;return;}
 if(getComputedStyle(sidebar).visibility!=='visible')return;
 const bounds=nav.getBoundingClientRect(),visible=el=>{if(!el)return false;const rect=el.getBoundingClientRect();return rect.top>=bounds.top&&rect.bottom<=bounds.bottom;};
 const active=nav.querySelector('[aria-current="page"]');
 const target=visible(active)?active:[...nav.querySelectorAll('.nav-item')].find(visible)||sidebar.querySelector('a,button');
 target?.focus({preventScroll:true});
 if(sidebar.contains(document.activeElement))drawerFocusPending=false;
}
if(sidebar)sidebar.addEventListener('transitionend',event=>{if(event.target===sidebar&&event.propertyName==='transform')focusOpenedSidebar();});

function syncSidebar(){
 const signedOut=shell.classList.contains('signed-out'),mobile=sidebarIsMobile(),open=!signedOut&&sidebarExpanded();
 if(signedOut||!mobile||!open)drawerFocusPending=false;
 shell.classList.toggle('sidebar-collapsed',!mobile&&desktopSidebarCollapsed);
 if(signedOut||!mobile){shell.classList.remove('sidebar-open');document.documentElement.classList.remove('oa-drawer-open');}
 else document.documentElement.classList.toggle('oa-drawer-open',shell.classList.contains('sidebar-open'));
 if(navToggle){navToggle.hidden=signedOut;navToggle.setAttribute('aria-expanded',String(open));const label=open?'收起侧栏导航':'展开侧栏导航';navToggle.setAttribute('aria-label',label);navToggle.title=label;}
 if(sidebar)sidebar.inert=signedOut||(mobile&&!shell.classList.contains('sidebar-open'));
}
function setSidebarExpanded(expanded,{moveFocus=false}={}){
 if(sidebarIsMobile()){
  shell.classList.toggle('sidebar-open',!!expanded);syncSidebar();
  if(moveFocus){if(expanded){drawerFocusPending=true;focusOpenedSidebar();requestAnimationFrame(focusOpenedSidebar);}else navToggle?.focus();}
 }else{desktopSidebarCollapsed=!expanded;try{localStorage.setItem('pkc.oa.sidebarCollapsed',String(desktopSidebarCollapsed))}catch{}syncSidebar();}
}
function closeSidebarDrawer(){if(!sidebarIsMobile()||!shell.classList.contains('sidebar-open'))return;shell.classList.remove('sidebar-open');document.documentElement.classList.remove('oa-drawer-open');syncSidebar();}
if(navToggle)navToggle.addEventListener('click',()=>{if(!shell.classList.contains('signed-out'))setSidebarExpanded(!sidebarExpanded(),{moveFocus:sidebarIsMobile()})});
if(sidebarScrim)sidebarScrim.addEventListener('click',()=>{if(sidebarIsMobile())setSidebarExpanded(false,{moveFocus:true})});
if(sidebar)sidebar.addEventListener('click',e=>{if(e.target.closest('.side-account button,.side-account a,.identity-switch'))closeSidebarDrawer()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sidebarIsMobile()&&shell.classList.contains('sidebar-open')){e.preventDefault();setSidebarExpanded(false,{moveFocus:true})}});
if(mobileSidebarMedia.addEventListener)mobileSidebarMedia.addEventListener('change',()=>{shell.classList.remove('sidebar-open');syncSidebar()});
async function switchIdentity(){
 if(busy||!data?.user)return;
 const expected=data.user.id,to=data.user.active_identity==='admin'?'player':'admin',previous=current,start=workspaceGeneration;
 busy=true;for(const element of [view,identity,account,nav])element.inert=true;
 releaseReview();notify(feedbackText('正在切换身份并核对权限…','Switching identity and checking permissions…'),false,'pending');
 try{await rawApi('/api/auth/identity',{identity:to},{timeoutMs:15000});}catch{/* The write may have committed. Only read its outcome. */}
 if(start!==workspaceGeneration)return;
 // Never leave former-role documents or actions visible when the outcome is unknown.
 clearSession();busy=false;
 const generation=workspaceGeneration,valid=()=>generation===workspaceGeneration;
 title(feedbackText('核对当前工作台身份','Verify current workbench identity'),feedbackText('身份正在核对。旧工作区已关闭，不会自动再次切换。','Checking your identity. The former workspace is closed; the switch will not be repeated.'));
 const box=panel();
 const recheck=async()=>{
  if(!valid()||busy)return;busy=true;notify(feedbackText('正在核对当前身份…','Checking current identity…'),false,'pending');
  try{
   const next=await rawApi('/api/dashboard',undefined,{timeoutMs:15000});if(!valid())return;
   const u=next?.user,dual=u?.dual===true,player=['captain','member'].includes(u?.role);
   // publicUser emits active_identity only for dual accounts. A valid nondual
   // dashboard means the original grant/role may have changed, not a failed read.
   if(!u||typeof u.id!=='string'||!u.id||!Object.hasOwn(roles,u.role)||u.enabled!==true||!Number.isSafeInteger(u.version)||u.version<1||
    (dual?!(u.active_identity==='admin'&&u.role==='admin'||u.active_identity==='player'&&player):!((u.dual===undefined||u.dual===false)&&!Object.hasOwn(u,'active_identity'))))throw Error('账号权限未正确配置。');
   if(next.user.id!==expected){sessionExpired('identity');return;}
   data=next;const target=navItems(data.user.role).some(x=>x[0]===previous)?previous:'home';show(target);
   const switched=next.user.active_identity===to;
   notify(!dual?feedbackText('权限已变化，已恢复当前获授权工作区。','Permissions changed; your currently authorized workspace is restored.'):switched?feedbackText('已切换身份。','Identity switched.'):feedbackText('已核对当前身份，身份未切换。你可以按需再次操作。','Current identity verified; no switch was confirmed. Try again if needed.'));
  }catch(e){if(!valid())return;if(e?.status===401){sessionExpired();return;}notify(feedbackText('身份暂未核实。请重新核对，不要重复切换。','Identity could not be verified. Check again; do not repeat the switch.'),true);}
  finally{busy=false;}
 };
 const logout=async()=>{if(!valid()||busy)return;busy=true;try{await rawApi('/api/auth/logout',{});if(valid()){renderLogin();notify(feedbackText('已退出工作台。','Signed out of the workbench.'));}}catch(e){if(valid())showError(e);}finally{busy=false;}};
 box.append(button(feedbackText('重新核对身份','Check identity again'),recheck,'primary'),button(feedbackText('仅退出工作台','Sign out of workbench only'),logout));
 await recheck();
}
function updateChrome(){
  const user=data.user,dual=user.dual===true,workspace=dual?(user.active_identity==='admin'?'赛事管理':'我的队伍'):(['chair','admin'].includes(user.role)?'赛事管理':'我的队伍');
  const groups=navGroups(user.role),context=JSON.stringify([user.id,user.role,user.active_identity||'',groups.map(g=>g.items.map(([key])=>key))]),sameNav=context===navContext&&nav.childElementCount===groups.length;
  const priorScroll=nav.scrollTop;
  shell.classList.remove('signed-out');document.body.classList.add('oa-signed-in');identity.replaceChildren();account.replaceChildren();if(!sameNav)nav.replaceChildren();nav.hidden=false;
  const card=make('div','identity-card'),mark=make('span','identity-mark',(text(user.alias).trim().charAt(0)||'?').toUpperCase());mark.setAttribute('aria-hidden','true');
  const copy=make('div','identity-copy');append(copy,make('span','identity-caption',dual?'当前身份':'当前工作区'),make('strong','nav-label',workspace),make('span','identity-meta',text(user.alias)+(user.role?' · '+(roles[user.role]||'账号'):'')));
  card.append(mark,copy);identity.append(card);
  if(dual&&!user.player_access_blocked){const sw=button(user.active_identity==='admin'?'切换至我的队伍':'切换至赛事管理',switchIdentity,'identity-switch');sw.title=user.active_identity==='admin'?'切换至我的队伍（当前：赛事管理）':'切换至赛事管理（当前：我的队伍）';identity.append(sw);identity.append(make('p','identity-note',user.active_identity==='admin'?'不可为本队担任裁判或办理本队相关复核。':'查看本队比赛、文书与可赛时间。'));}else if(dual&&user.player_access_blocked)identity.append(make('p','identity-note','本队参赛权限已冻结或尚待核实；独立赛事管理权限不变。'));
  if(data.mainEnabled){if(data.mainLinked)account.append(make('p','side-account-note',data.rememberEnabled?'官网账号已关联 · 官网连接可保留七天登录':'官网账号已关联'));else account.append(button('关联官网账号',openMainLink,'side-account-link'));}
  const signOut=async syncMain=>{
   if(busy)return;busy=true;
   try{
    const result=await api('/api/auth/logout',syncMain?{syncMain:true}:{});
    if(syncMain&&/^[a-f0-9]{64}$/.test(result?.syncState||'')){clearSession();location.assign('https://pkc.example.invalid/login?oa_logout='+result.syncState);return;}
    renderLogin();notify(syncMain?'工作台已退出。请在官网账号中心单独退出。':'已退出登录。');
   }catch(error){showError(error);}finally{busy=false;}
  };
  account.append(button('退出登录',()=>signOut(data.mainLinked&&document.cookie.includes('pkc_oa_bridge=1')),'logout-btn'));
  if(data.mainLinked&&!document.cookie.includes('pkc_oa_bridge=1')){const sync=button('退出并同步官网',()=>signOut(true));sync.classList.add('sync-logout');account.append(sync);}
  let groupIndex=0;
  if(!sameNav)for(const group of groups){
    const section=make('div','nav-group'),capId='nav-cap-'+(++groupIndex),cap=make('div','nav-cap',group.label);cap.id=capId;section.setAttribute('role','group');section.setAttribute('aria-labelledby',capId);section.append(cap);
    for(const [key,label] of group.items){
      const b=button(label,()=>show(key),'nav-item'),ico=make('span','nav-ico');b.dataset.nav=key;b.title=label;b.setAttribute('aria-label',label);ico.setAttribute('aria-hidden','true');ico.innerHTML=NAV_ICONS[key]||'';b.replaceChildren(ico,make('span','nav-text',label));if(current===key)b.setAttribute('aria-current','page');section.append(b);
    }
    nav.append(section);
  }
  // Keep navigation DOM and scroll independent of content rerenders. A new
  // scope/role may shorten the list; only then reveal the new active entry.
  for(const group of groups)for(const [key,label] of group.items){
    const b=nav.querySelector('[data-nav="'+key+'"]');if(!b)continue;
    b.title=label;b.setAttribute('aria-label',label);if(b.querySelector('.nav-text').textContent!==label)b.querySelector('.nav-text').textContent=label;
    if(current===key)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  navContext=context;
  syncSidebar();
  nav.scrollTop=priorScroll;
  if(!sameNav){
    const active=nav.querySelector('[aria-current="page"]');
    if(active){const bounds=nav.getBoundingClientRect(),rect=active.getBoundingClientRect();
      if(rect.top<bounds.top)nav.scrollTop+=rect.top-bounds.top;
      else if(rect.bottom>bounds.bottom)nav.scrollTop+=rect.bottom-bounds.bottom;
    }
  }
}
async function loadDashboard(target=current,options={},valid=()=>true){
  const next=await api('/api/dashboard');if(!valid())return false;data=next;if(!data?.user||!roles[data.user.role])throw new Error('账号权限未正确配置。');
  if(silentEnabled())void monitorSession(true);
  if(!navItems(data.user.role).some(x=>x[0]===target))target='home';
  show(target,null,options);return true;
}
function usableReviewToken(value){try{const part=value?.split('.')[1];const claims=JSON.parse(atob(part.replace(/-/g,'+').replace(/_/g,'/')));return Number.isFinite(claims.exp)&&claims.exp>Date.now()/1000+5?value:null;}catch{return null;}}
function show(which,reviewToken=null,options={}){releaseReview();detailEpoch++;current=which;notify('');closeSidebarDrawer();updateChrome();view.replaceChildren();if(which==='home')home();else if(which==='notifications')notificationPage();else if(which==='matches')matchesPage();else if(which==='documents')documentsPage();else if(which==='operations')operationsPage();else if(which==='adjudications')adjudicationsPage();else if(which==='staff-cases')staffCasesPage();else if(which==='recruitment'&&data.recruitmentProfilesEnabled&&['chair','admin'].includes(data.user.role))recruitmentPage();else if(which==='participation'&&data.participationEnabled&&['chair','admin'].includes(data.user.role))participationPage();else if(which==='google-link-review'&&data.googleLinkReviewEnabled&&data.user.role==='chair')googleLinkReviewPage();else if(which==='people'&&data.user.role==='chair')peoplePage();else if(which==='account-closure'&&data.user.role==='chair'&&data.accountClosureEnabled)accountClosurePage();else if(which==='reviews'&&['chair','admin'].includes(data.user.role)&&window.pkcEligibilityReview){const epoch=detailEpoch,person=data.user.id,activeRole=data.user.role;reviewCleanup=window.pkcEligibilityReview({view,make,notify,user:data.user,token:()=>usableReviewToken(reviewToken?.accessToken||mainAccessToken),proofExpiresAt:reviewToken?.expiresAt||null,renewProof:silentEnabled()?currentMainProof:null,canProof:data.mainLinked&&data.reviewProofEnabled,api,onProof:proof=>{if(silentEnabled()){mainAccessToken=proof.accessToken;renewProofUntil=proof.expiresAt;}if(current==='reviews'&&detailEpoch===epoch&&data?.user?.id===person&&data.user.role===activeRole)show('reviews',proof);},onExpire:()=>{if(current==='reviews'&&detailEpoch===epoch){show('reviews');notify('官网身份续验已过期，请重新核对。',true);}}});}else if(which==='roster'&&canManageRoster(data.user.role)&&window.pkcRosterAdmin){reviewCleanup=window.pkcRosterAdmin({view,make,showError});}else if(which==='season-lifecycle'&&canManageLifecycle(data.user.role)&&window.pkcLifecycleAdmin){reviewCleanup=window.pkcLifecycleAdmin({view,make,show,showError});}else if(which==='official-results'&&canManageOfficialResults(data.user.role)&&window.pkcOfficialResultsAdmin){const section=document.createElement('div');view.append(section);window.pkcOfficialResultsAdmin({view:section,api,notify,showError,reload:()=>show('official-results'),openMatchDraft:draft=>{show('matches');matchEditor(null,draft)}});}else if(which==='predictions'&&canManagePredictions(data.user.role)&&window.pkcPredictionAdmin)window.pkcPredictionAdmin({view,api,make,title,panel,empty,badge,stamp,field,checkbox,formButtons,get,button,notify,showError});else if(which==='points-shop'&&canManagePointsShop(data.user.role)&&window.pkcPointsShopAdmin)window.pkcPointsShopAdmin({view,make,title,panel,empty,badge,stamp,field,checkbox,formButtons,get,button,notify,showError});else if(which.startsWith('event-')&&window.pkcEvent){const section=document.createElement('div');view.append(section);window.pkcEvent({view:section,mode:which.slice(6),role:data.user.role,api:which==='event-availability'&&playerRole(data.user.role)?playerPollApi(data.pollContext):api,focusMatchId:options.matchId,show:(target,nextOptions={})=>which==='event-release'?loadDashboard(target,nextOptions,()=>section.isConnected):show(target,null,nextOptions),notify,showError,openMatchDraft:draft=>{show('matches');matchEditor(null,draft)}});}if(!view.childElementCount){const p=panel(feedbackText('页面暂未能加载','Page could not be loaded'),feedbackText('请重新加载工作台。','Reload the workbench.'));p.append(button(feedbackText('重新加载','Reload'),()=>location.reload(),'primary'));}view.querySelector('h1')?.setAttribute('tabindex','-1');view.querySelector('h1')?.focus({preventScroll:true});}
document.addEventListener('pkc:language',()=>{const b=nav.querySelector('[data-nav=roster]');if(b&&window.pkcRosterLabel){const label=window.pkcRosterLabel();b.title=label;b.setAttribute('aria-label',label);b.querySelector('.nav-text').textContent=label;}});

async function googleLinkReviewPage(){
 const tr=(zh,en)=>window.pkcLanguage?.get()==='en'?en:zh,epoch=detailEpoch,valid=()=>epoch===detailEpoch&&current==='google-link-review';
 title(tr('人工账号绑定复核','Assisted account linking review'),tr('仅显示待人工核查的申请。没有任何释放、删除或转移账号操作。实际处理必须逐项核查全部历史与各系统记录，并取得该账号本人的另外确认。','Requests awaiting manual review only. No account release, deletion or transfer action exists here. Review every historical record and connected store and obtain separate account-specific consent before taking any action.'));
 const root=panel(tr('待审核申请','Pending review')),status=make('p','help');status.setAttribute('role','status');root.append(status);const finish=initialLoading(root);
 try{
  const v=await api('/api/google-link/review');if(!valid())return;
  if(!Array.isArray(v?.requests))throw Error('unavailable');status.remove();
  if(!v.requests.length)empty(root,tr('暂无待审核申请。','No pending review requests.'));
  for(const r of v.requests){
   const card=make('section','panel');append(card,make('h3','',r.request_id),make('p','',tr('等待人工复核 · 尚未绑定','Awaiting staff review · Not linked')),make('p','',tr('申请时间：','Requested: ')+stamp(r.requested_at)),make('p','',tr('确认时间：','Confirmed: ')+stamp(r.confirmed_at)),make('p','',tr('有效期至：','Expires: ')+stamp(r.expires_at)));
   for(const b of r.blockers||[]){const msg={manual_inventory_required:tr('必须人工核对所有历史、积分、订单、权限和跨系统记录。','Manually verify all history, points, orders, authority and connected systems.'),source_changed:tr('Google 新账号状态已变化，不得释放。','The Google account changed; do not release.'),target_changed:tr('原 UID 账号状态已变化，不得释放。','The original UID account changed; do not release.')};card.append(make('p','help',msg[b]||tr('权威状态待核实。','Authority status must be verified.')));}root.append(card);
  }
 }catch(e){if(valid()){if(e.status===401)showError(e);else status.textContent=tr('暂时无法读取人工绑定申请。','Assisted linking review unavailable.');}}finally{finish();}
 if(valid())root.append(button(tr('刷新','Refresh'),()=>show('google-link-review')));
}
document.addEventListener('pkc:language',()=>{const b=nav.querySelector('[data-nav=google-link-review]');if(b){const label=window.pkcLanguage?.get()==='en'?'Assisted account linking':'人工账号绑定';b.title=label;b.setAttribute('aria-label',label);b.querySelector('.nav-text').textContent=label;}if(data&&current==='google-link-review')show('google-link-review');});
async function recruitmentPage(){
 const tr=(zh,en)=>window.pkcLanguage?.get()==='en'?en:zh,epoch=detailEpoch,valid=()=>epoch===detailEpoch&&current==='recruitment';
 title(tr('招募声明','Recruitment profiles'),tr('仅供获授权组委会参考；巅峰赛分数与声明均由申请人填写，不代表组委会核验结论。','For authorized committee review only. Peak score and declaration are self-reported, not verified by the committee.'));
 const root=panel(),status=make('p','help');root.append(status);status.setAttribute('role','status');const finish=initialLoading(root);
 try{
  const v=await api('/api/recruitment/profiles');if(!valid())return;
  if(v.season!=='2027-spring'||!Array.isArray(v.profiles))throw Error('invalid profiles');
  status.textContent=tr('共 '+v.profiles.length+' 位申请人','Applicants: '+v.profiles.length);
  if(!v.profiles.length){empty(root,tr('暂无招募声明。','No recruitment profiles.'));return;}
  const list=make('ul','list');root.append(list);
  for(const x of v.profiles){
   const row=make('li'),block=make('div');row.append(block);list.append(row);
   block.append(make('strong','',x.alias),make('p','meta',tr('巅峰赛分数：','Peak score: ')+(x.peak_score??tr('未填写','Not provided'))),make('p','',x.declaration||tr('未填写声明','No declaration')));
  }
 }catch(e){if(valid()){if(e.status===401)showError(e);else status.textContent=tr('暂时无法读取招募声明。','Recruitment profiles are unavailable.');}}finally{finish();}
 if(valid())root.append(button(tr('刷新','Refresh'),()=>show('recruitment')));
}
document.addEventListener('pkc:language',()=>{const b=nav.querySelector('[data-nav=recruitment]');if(b){const label=window.pkcLanguage?.get()==='en'?'Recruitment profiles':'招募声明';b.title=label;b.setAttribute('aria-label',label);b.querySelector('.nav-text').textContent=label;}if(data&&current==='recruitment')show('recruitment');});
async function participationPage(){
 const role=data.user.role,epoch=detailEpoch,valid=()=>current==='participation'&&epoch===detailEpoch,chair=role==='chair';
 const tr=(zh,en)=>window.pkcLanguage?.get()==='en'?en:zh;
 title(tr('退赛与资格取消','Participation decisions'),tr('只登记已正式作出的决定；不自动判罚、修改历史场次、赛果或积分。','Record formally decided participation changes only. No automatic penalties or changes to fixtures, results or points.'));
 const root=panel(),state=make('p','help');state.setAttribute('role','status');root.append(state);const finish=initialLoading(root);
 async function call(body){
  if(!valid())return;
  try{const r=await api('/api/participation',body);if(valid()){await loadDashboard('participation');notify(r.state==='pending'?tr('本地已冻结，主站确认待重试。不得恢复参赛权限。','Locally frozen; main-site confirmation is pending. Do not restore access.'):tr('办理记录已保存。','Decision record saved.'));}}
  catch(e){if(valid())showError(e);}
 }
 function control(form,label,name,type='text'){return field(form,label,name,{type,required:true,maxlength:name==='reason'?500:250});}
 const action=(form,label,read)=>{const b=make('button','primary',label);b.type='submit';form.append(b);form.addEventListener('submit',async e=>{e.preventDefault();if(b.disabled||!valid())return;b.disabled=true;try{await call(read());}finally{b.disabled=false;}});};
 const check=(form,label)=>{const input=make('input');input.type='checkbox';input.required=true;const l=make('label','field event-check');l.append(input,make('span','',label));form.append(l);return input;};
 try{
  const v=await api('/api/participation');if(!valid())return;
  if(v.season!=='2027-spring'||!Array.isArray(v.teams)||!Array.isArray(v.decisions)||!Array.isArray(v.affected))throw Error('invalid participation board');
  state.remove();
  if(chair){
   const listBox=make('div');root.append(make('h2','',tr('正式录取队伍状态','Accepted team status')),listBox);
   const statusText=t=>t.state==='pending'?tr('本地已冻结，主站待确认','Frozen locally; main-site confirmation pending'):t.state==='confirmed'||['withdrawn','disqualified'].includes(t.authority_status)?tr('参赛资格已冻结','Participation frozen'):t.active===1?tr('正常参赛','Active'):tr('状态待核实，限制参赛','Authority unverified; participation restricted');
   for(const t of v.teams){const p=make('p','',t.name+' · '+statusText(t));listBox.append(p);}
   if(!v.teams.length)listBox.append(make('p','help',tr('暂无正式录取队伍。','No accepted teams.')));
   const candidates=v.teams.filter(t=>t.active===1&&!v.decisions.some(d=>d.team_id===t.team_id&&!d.rejected&&!d.cancelled&&!d.effective));
   if(candidates.length){
    const form=make('form','panel');view.append(form);form.append(make('h2','',tr('登记待独立复核决定','Register decision for independent review')));
    const team=field(form,tr('队伍','Team'),'team',{type:'select',required:true,options:candidates.map(t=>[t.team_id,t.name])});
    const kind=field(form,tr('决定类型','Decision type'),'kind',{type:'select',required:true,options:[['withdrawn',tr('退赛','Withdrawal')],['disqualified',tr('取消资格','Disqualification')]]});
    const decisionRef=control(form,tr('正式决定文书编号','Official decision reference'),'decision_ref');
    decisionRef.maxLength=128;decisionRef.pattern='[A-Za-z0-9:_./\\-]{1,128}'.replace('/','\\/');
    form.append(make('p','help',tr('本赛季唯一编号：1–128个英文字母、数字或 : _ . / -，不含空格。一份正式文书涉及多个队伍时，为每队添加唯一后缀（例如 DEC-01/TEAM-A）；如需重提，使用新编号。','Unique this season: 1–128 letters, numbers or : _ . / -, no spaces. For a decision covering several teams, add a unique team suffix (e.g. DEC-01/TEAM-A). Use a new reference if resubmitting.')));
    const reason=control(form,tr('决定依据及原因（去标识）','Basis and reason (no personal data)'),'reason','textarea');
    const ack=check(form,tr('确认已取得正式决定依据，仅登记待独立复核。','I confirm the official decision evidence is available. This is for independent review only.'));
    action(form,tr('送独立复核','Submit for independent review'),()=>({action:'propose',confirmed:ack.checked,team_id:team.value,kind:kind.value,decision_ref:decisionRef.value,reason:reason.value}));
   }
  }
  const cases=panel(tr('正式决定办理记录','Decision records'));
  if(!v.decisions.length)cases.append(make('p','help',tr('暂无办理记录。','No decisions recorded.')));
  for(const d of v.decisions){
   const box=make('section','panel');cases.append(box);box.append(make('h3','',d.team_name+' · '+(d.kind==='withdrawn'?tr('退赛','Withdrawal'):tr('取消资格','Disqualification'))),make('p','',d.decision_ref),make('p','',d.reason));
   const label=d.freeze_state==='confirmed'?tr('主站已确认冻结','Main site confirmed'):d.freeze_state==='pending'?tr('本地已冻结，主站待确认','Locally frozen, main site pending'):d.cancelled?tr('已撤销草稿','Draft cancelled'):d.rejected?tr('复核未通过','Review rejected'):d.reviewed?tr('已独立复核，待正式生效','Independently reviewed; pending formal effect'):tr('待独立复核','Awaiting independent review');
   box.append(make('p','meta',label));
   if(chair&&d.freeze_state==='pending'){
    const form=make('form');box.append(form);const ack=check(form,tr('仅重试同一正式冻结事件，不恢复资格。','Retry this same freeze event only; no restoration.'));
    action(form,tr('重试主站确认','Retry main-site confirmation'),()=>({action:'retry',confirmed:ack.checked,decision_id:d.id}));continue;
   }
   if(d.effective||d.rejected||d.cancelled)continue;
   if(!chair&&!d.reviewed){
    for(const mode of ['review','reject']){
     const f=make('form');box.append(f);const evidence=control(f,tr('复核依据（去标识编号）','Review evidence reference'),'reference');
     const ack=check(f,mode==='review'?tr('确认无利益冲突，已独立核对正式决定及队伍。','Confirm no conflict and independent review of the formal decision and team.'):tr('确认复核不通过。','Confirm rejection of review.'));
     action(f,mode==='review'?tr('独立复核通过','Approve independent review'):tr('复核不通过','Reject review'),()=>({action:mode,confirmed:ack.checked,decision_id:d.id,reference:evidence.value}));
    }
   }
   if(chair&&d.reviewed){
    const f=make('form');box.append(f);const delivery=control(f,tr('实际正式送达记录编号','Actual formal delivery reference'),'delivery');
    const ack=check(f,tr('确认已正式生效并送达；冻结参赛权限；未来场次待人工处理；不更改已经开始的记录、赛果或积分。','Confirm formal effect and delivery; freeze participation; future fixtures require manual handling; existing started records, results and points remain unchanged.'));
    action(f,tr('确认生效并冻结参赛','Make effective and freeze participation'),()=>({action:'effective',confirmed:ack.checked,decision_id:d.id,delivery_reference:delivery.value,impact_confirmed:ack.checked}));
   }
   if(chair){
    const f=make('form');box.append(f);const reason=control(f,tr('撤销草稿原因','Reason to cancel draft'),'reference'),ack=check(f,tr('只撤销未生效草稿，不恢复已经冻结的资格。','Cancel an ineffective draft only; do not restore frozen participation.'));
    action(f,tr('撤销草稿','Cancel draft'),()=>({action:'cancel',confirmed:ack.checked,decision_id:d.id,reference:reason.value}));
   }
  }
  if(chair&&v.affected.length){
   const b=panel(tr('受影响场次（人工处理）','Affected fixtures (manual review)'));
   for(const m of v.affected)b.append(make('p','',m.code+' · '+stamp(m.scheduled_at)+' · '+(m.disposition==='manual_future_review'?tr('未来场次待人工撤回或处理','Future: review withdrawal or disposition'):tr('可能已开始或已有记录，仅人工核对','Started or recorded; manual review only'))));
  }
 }catch(e){if(valid()){state.textContent=tr('暂时无法核实决定记录，请重试。','Decision records are unavailable; retry.');if(e.status===401)showError(e);else root.append(button(tr('重新读取','Reload'),()=>show('participation')));}}finally{finish();}
}
document.addEventListener('pkc:language',()=>{const b=nav.querySelector('[data-nav=participation]');if(b){const label=window.pkcLanguage?.get()==='en'?'Participation decisions':'退赛与资格取消';b.title=label;b.setAttribute('aria-label',label);b.querySelector('.nav-text').textContent=label;}});
const NOTICE_LABELS={
 permission:['工作台身份已获授权','Workbench access granted'],match:['比赛已公布或更新','Match published or updated'],
 availability:['比赛约时待处理','Match availability needs attention'],document:['有权查看的文书已更新','Accessible document updated'],
 reschedule:['改期记录已更新','Rescheduling record updated'],adjudication:['裁决事项已更新','Accessible adjudication item updated'],formal_ruling:['正式裁决通知（前往原页面处理）','Formal ruling notice (open original page)'],official_result:['官方赛果已公布或更新','Official result published or updated']
};
async function notificationPage(){
 const lang=()=>window.pkcLanguage?.get()==='en',tr=(zh,en)=>lang()?en:zh;
 const n=detailEpoch,actor=data.user.id,role=data.user.role,valid=()=>current==='notifications'&&n===detailEpoch&&data?.user?.id===actor&&data.user.role===role;
 title(tr('通知与待办','Notifications & tasks'),tr('只显示当前身份有权查看的项目。','Only items accessible to your current identity.'));
 const box=panel('',tr('站内已阅不构成正式送达、知悉回执、批准或事项完成；请在来源页面办理。','Read status is not formal delivery, acknowledgement, approval or completion; complete actions on their source pages.'));
 const state=make('p','help');state.setAttribute('role','status');box.append(state);const finish=initialLoading(box);
 let payload;
 try{payload=await api('/api/notifications');}
 catch(e){if(!valid())return;if(e.status===401){showError(e);return;}state.textContent=e.status===404?tr('通知中心尚未启用。','Notification centre is not enabled yet.'):tr('暂时无法读取通知，请重试。','Notifications unavailable. Please retry.');box.append(button(tr('刷新','Refresh'),()=>show('notifications')));return;}
 finally{finish();}
 if(!valid())return;
 const items=list(payload.items).filter(x=>NOTICE_LABELS[x.kind]);
 const noticeLabel=x=>x.kind==='availability'&&!playerRole(role)?tr('单场比赛约时收集中','Match availability poll collecting responses'):tr(...NOTICE_LABELS[x.kind]);
 const noticeTime=x=>{if(!x.time||!Number.isFinite(Date.parse(x.time)))return '';const label=x.kind==='match'?tr('开赛时间','Scheduled start'):x.kind==='availability'?tr('回复截止','Reply deadline'):x.kind==='official_result'?tr('赛果确认时间','Result confirmed'):'';const local=new Intl.DateTimeFormat(lang()?'en-HK':'zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(new Date(x.time));return (label?label+' · ':'')+local+' HKT';};
 function render(){
  if(!valid())return;
  state.textContent=tr(items.filter(x=>x.action).length+' 项待办 · '+items.filter(x=>!x.seen_at).length+' 条未读',items.filter(x=>x.action).length+(items.filter(x=>x.action).length===1?' task · ':' tasks · ')+items.filter(x=>!x.seen_at).length+' unread');
  box.querySelector('.notice-items')?.remove();
  const content=make('div','notice-items');box.append(content);content.append(button(tr('刷新','Refresh'),()=>show('notifications')));
  if(!items.length){empty(content,tr('暂无通知或待办。','No notifications or tasks.'));return;}
  const player=playerRole(role);const ordered=player?[...items.filter(x=>x.action),...items.filter(x=>!x.action&&!x.seen_at),...items.filter(x=>!x.action&&x.seen_at)]:items;let group=null;
  for(const x of ordered){if(player){const next=x.action?'tasks':!x.seen_at?'unread':'read';if(next!==group){group=next;const labels={tasks:['待办事项','Tasks'],unread:['未读通知','Unread notices'],read:['已阅通知','Read notices']};content.append(playerHeading('h2',...labels[group]));}}const item=make('section','notice-item');content.append(item);item.append(make('h3','',noticeLabel(x)));const localTime=noticeTime(x);item.append(make('p','help',player?[(x.action?tr('待办理','Action required'):''),localTime].filter(Boolean).join(' · '):(x.action?tr('待办理','Action required'):tr('通知','Notice'))+' · '+(x.seen_at?tr('已阅','Read'):tr('未读','Unread'))+(localTime?' · '+localTime:'')));
   const actions=row(item,'notice-actions'),dest=x.section==='schedule'?'matches':x.section;
   if(navItems(data.user.role).some(([key])=>key===dest)){
    const poll=player&&x.action&&x.kind==='availability'&&dest==='event-availability';
    actions.append(button(x.action?tr('前往办理','Open task'):tr('查看详情','View details'),poll?openPlayerPolls:()=>show(dest),x.action?'primary':''));
   }
   if(!x.seen_at){const b=button(tr('标记已阅','Mark read'),async()=>{b.disabled=true;try{const result=await api('/api/notifications/read',{key:x.key});if(valid()){x.seen_at=result.seen_at;render();}}catch(e){if(valid())showError(e);}finally{b.disabled=false;}});actions.append(b);}
  }
 }
 render();
}
document.addEventListener('pkc:language',()=>{const b=nav.querySelector('[data-nav=notifications]');if(b){const label=window.pkcLanguage?.get()==='en'?'Notifications':'通知与待办';b.title=label;b.setAttribute('aria-label',label);b.querySelector('.nav-text').textContent=label;}if(data&&current==='notifications')show('notifications');});

document.addEventListener('pkc:language',()=>{const lifecycle=nav.querySelector('[data-nav=season-lifecycle]');if(lifecycle&&window.pkcLifecycleLabel){const label=window.pkcLifecycleLabel();lifecycle.title=label;lifecycle.setAttribute('aria-label',label);lifecycle.querySelector('.nav-text').textContent=label;}});
document.addEventListener('pkc:language',()=>{const o=nav.querySelector('[data-nav=official-results]');if(o&&window.pkcOfficialResultsLabel){const label=window.pkcOfficialResultsLabel();o.title=label;o.setAttribute('aria-label',label);o.querySelector('.nav-text').textContent=label;}});
// Player screens answer “what should I do next?” using only dashboard-authorized rows.
const playerRole=role=>role==='captain'||role==='member';
const playerWeeklyUrl='https://pkc.example.invalid/season2027/my-registration#weekly-availability';
function playerLabel(el,zh,en){const render=()=>feedbackText(zh,en);if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(el,render);else el.textContent=render();return el;}
function playerButton(zh,en,fn,cls=''){return playerLabel(button('',fn,cls),zh,en);}
function playerAnchor(zh,en,href,cls=''){const a=make('a',cls);a.href=href;return playerLabel(a,zh,en);}
function playerHeading(el,zh,en){return playerLabel(make(el),zh,en);}
function playerStamp(el,value){const render=()=>{const t=window.pkcLanguage?.formatDate?.(value)||stamp(value);return t+(window.pkcLanguage?.get()==='en'?' · Hong Kong time':t.includes('香港时间')?'':' · 香港时间');};if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(el,render);else el.textContent=render();return el;}
function playerConfirmed(m){return data.registrationAuth===true?Number(m.event_release_active)===1:Number(m.published)===1;}
function playerUpcoming(m){const t=Date.parse(m?.scheduled_at);return playerConfirmed(m)&&Number(m.participation_frozen)!==1&&Number.isFinite(t)&&t>Date.now();}
function playerOrderedMatches(){return list(data.matches).slice().sort((a,b)=>(Date.parse(a.scheduled_at)||Infinity)-(Date.parse(b.scheduled_at)||Infinity)||text(a.code).localeCompare(text(b.code)));}
function playerDuration(m){const n=Number(m?.duration_minutes);return Number.isInteger(n)&&n>0?playerLabel(make('span','player-duration'),'预留 '+n+' 分钟',n+' min reserved'):null;}
function playerPair(m){const t=make('span','player-pair',(m.team_a_name||teamName(m.team_a))+' vs '+(m.team_b_name||teamName(m.team_b)));t.dataset.userContent='';return t;}
function openPlayerPolls(){
 // Home and notification shortcuts focus match polls. The general navigation keeps weekly help open.
 show('event-availability');
 if(current!=='event-availability'||!playerRole(data?.user?.role))return;
 const heading=view.querySelector('.player-poll-heading h2');
 const weekly=heading?.closest('.player-poll-heading')?.parentElement?.querySelector(':scope > .weekly-availability');
 if(!heading||!weekly)return;
 const more=make('details');
 weekly.replaceWith(more);
 more.append(playerLabel(make('summary','player-secondary'),'查看每周约时说明和入口','Weekly availability: instructions and link'),weekly);
 heading.tabIndex=-1;
 heading.focus();
 heading.scrollIntoView({block:'center'});
}
function playerHome(){
 const u=data.user,role=u.role,team=list(data.teams).find(t=>t.id===u.team_id),head=make('header','intro');head.append(playerHeading('h1','我的队伍','My Team'));view.append(head);
 const teamMeta=make('p','player-team-meta');if(team?.name){const name=make('strong','',team.name);name.dataset.userContent='';teamMeta.append(name,document.createTextNode(' · '));}teamMeta.append(playerLabel(make('span'),role==='captain'?'队长':'队员',role==='captain'?'Captain':'Player'));head.append(teamMeta);
 if(data.formalEnabled!==true)formalBanner();
 const top=panel();top.classList.add('player-overview');const period=make('div','player-next-match');period.append(playerHeading('h2','下一场比赛','Next match'));const next=playerOrderedMatches().find(playerUpcoming);
 if(next){period.append(playerPair(next),playerStamp(make('p','player-match-time'),next.scheduled_at));const info=make('p','help');info.append(make('span','',next.code+' · BO'+next.best_of),document.createTextNode(' · '),playerLabel(make('span'),'已正式发布','Published'));const duration=playerDuration(next);if(duration)info.append(document.createTextNode(' · '),duration);period.append(info);}
 else period.append(playerLabel(make('p','player-empty'),'本队暂无已正式发布的未来比赛。','No confirmed upcoming match for your team.'));
 period.append(playerButton('查看比赛安排','View match schedule',()=>show('matches'),'player-secondary'));top.append(period);
 const week=make('div','player-weekly-action'),captain=role==='captain';
 week.append(playerHeading('h2','每周可用时间','Weekly availability'),
  playerLabel(make('p','help'),captain?'约时开放后，先填本人时段，再汇总全队。':'约时开放后，选出能参赛的时段，由队长汇总。',captain?'When voting opens, add your times and submit the team’s choices.':'When voting opens, choose when you can play. Your captain submits the team’s choices.'),
  playerAnchor(captain?'填写并汇总可用时间':'填写我的可用时间',captain?'Vote and submit team availability':'Vote on my availability',playerWeeklyUrl,'player-primary-link'));
 week.append(playerButton('单场比赛约时','Individual match polls',openPlayerPolls,'player-secondary'));top.append(week);
 const quick=panel();quick.classList.add('player-quick');quick.append(playerHeading('h2','我的事项','My tasks'));const actions=make('div','player-actions');actions.append(playerButton('通知与待办','Notifications & tasks',()=>show('notifications')),playerButton('文书中心','Document centre',()=>show('documents')),playerButton('赛事现场','Match operations',()=>show('operations')));quick.append(actions);
}
function playerMatchesPage(){
 const head=make('header','intro');
 row(head).append(playerHeading('h1','比赛安排','Match Schedule'),playerButton('返回我的队伍','Back to my team',()=>{
  show('home');
  view.querySelector('.player-next-match .player-secondary')?.focus();
 },'player-secondary'));
 head.append(playerLabel(make('p'),'按开赛时间查看本队比赛（香港时间）。','Your team’s matches by scheduled start (Hong Kong time).'));view.append(head);
 if(data.formalEnabled!==true)formalBanner();
 const ms=playerOrderedMatches(),upcoming=ms.filter(playerUpcoming),other=ms.filter(m=>!playerUpcoming(m));
 function renderGroup(rows,zh,en,emptyText){const p=panel();p.classList.add('player-match-group');p.append(playerHeading('h2',zh,en));if(!rows.length){p.append(playerLabel(make('p','player-empty'),...emptyText));return;}
 const ul=make('ul','list player-match-list');p.append(ul);for(const m of rows){const li=make('li'),info=make('div','player-match-info');info.append(playerPair(m),playerStamp(make('p','player-match-time'),m.scheduled_at));const meta=make('p','help');meta.append(make('span','',m.code+' · BO'+m.best_of),document.createTextNode(' · '),playerLabel(make('span'),'第'+m.round+'轮','Round '+m.round));if(m.stage){meta.append(document.createTextNode(' · '),make('span','',m.stage));}const duration=playerDuration(m);if(duration)meta.append(document.createTextNode(' · '),duration);info.append(meta);
  if(Number(m.participation_frozen)===1)info.append(playerLabel(make('p','player-status player-status-warning'),'参赛状态待组委会处理','Participation status under review'));
  else if(playerConfirmed(m))info.append(playerLabel(make('p','player-status'),'已正式发布','Published'));
  else info.append(playerLabel(make('p','player-status player-status-warning'),'内部记录保留 · 以正式发布为准','Internal record · official publication pending'));
  if(m.referee_id){const staff=make('p','help');staff.append(playerLabel(make('span'),'裁判：','Referee: '));const n=make('span','',m.referee_name||alias(m.referee_id));n.dataset.userContent='';staff.append(n);info.append(staff);}
  li.append(info);if(m.published)li.append(playerButton('报告工作人员问题','Report a staff issue',()=>openStaffCases(m.id,true),'player-report'));ul.append(li);}
 }
 renderGroup(upcoming,'即将举行','Upcoming matches',['本队暂无已正式发布的未来比赛。发布后将在这里显示时间。','No confirmed upcoming matches yet. Published times will appear here.']);if(other.length)renderGroup(other,'其他场次','Other matches',['暂无其他场次。','No other matches.']);
}
function home(){
  const role=data.user.role;if(playerRole(role)){playerHome();return;}title(roles[role]+'工作台',role==='chair'?'管理队伍、账号和排期，在获得授权后办理文书。':role==='admin'?'查看负责的场次，准备比赛记录及相关文书。':role==='captain'?'查看本队比赛安排，准备赛务报告和申请。':'查看有权访问的比赛和文书。');formalBanner();
  if(data.user.dual)view.append(make('p','help identity-hint',data.user.active_identity==='admin'?'当前为「赛事管理」身份。你仍保留选手/队长身份，可随时在侧栏身份卡切换至「我的队伍」。':'当前为「我的队伍」身份。你同时获授独立的管理员身份，可随时在侧栏身份卡切换至「赛事管理」。'));
  const metrics=make('div','grid');view.append(metrics);
  for(const [label,n] of [['可见比赛',list(data.matches).length],['可见文书',list(data.documents).length],...(role==='chair'?[[data.registrationAuth?'已关联队伍':'已登记队伍',list(data.teams).length]]:[])]){const el=make('div','metric');append(el,make('strong','',n),make('span','',label));metrics.append(el)}
  const p=panel('从这里开始');
  p.append(button(window.pkcLanguage?.get()==='en'?'Notifications & tasks':'通知与待办',()=>show('notifications')));
  const actions=row(p,'start');actions.append(button(role==='chair'?'赛程管理':'比赛安排',()=>show('matches'),'primary'),button('查看文书',()=>show('documents')));
  if(role==='chair')actions.append(button('账号与队伍',()=>show('people')));
  const recent=panel('最近更新的文书');documentList(recent,list(data.documents).slice().sort((a,b)=>text(b.updated_at).localeCompare(text(a.updated_at))).slice(0,5));
}
function matchesPage(){
  if(playerRole(data.user.role)){playerMatchesPage();return;}
  title(data.user.role==='chair'?'赛程管理':'比赛安排','场次按轮次和对阵信息显示。所有时间均为香港时间。');formalBanner();
  const p=panel('比赛列表');if(data.user.role==='chair')row(p,'start').append(button('新增场次',()=>matchEditor(null),'primary'));
  const ms=list(data.matches);if(!ms.length){empty(p,['captain','member'].includes(data.user.role)?'本队赛程待公布。组委会发布后，请在这里查看比赛时间。':'暂无已登记场次。');return;}
  const ul=make('ul','list');p.append(ul);
  for(const m of ms){const li=make('li'),info=make('div'),heading=make('h3','',matchLabel(m));append(info,heading,make('span','meta',[m.stage,m.code,'BO'+m.best_of,stamp(m.scheduled_at),m.duration_minutes?m.duration_minutes+' 分钟预留':''].filter(Boolean).join(' · ')),m.referee_id?make('span','meta','裁判：'+(m.referee_name||alias(m.referee_id))):null);append(info,badge(m.event_release_active?'已正式发布':m.published?(data.registrationAuth?'内部记录保留':'已发布'):'待发布',m.published||m.event_release_active?'':'pending'));li.append(info);
    if(data.user.role==='chair'&&isClosed(m)){info.append(playerLabel(make('span','meta'),'已到原定开赛时间，不能普通改期。特殊情况须依据组委会正式文书人工处理；本处不支持直接改期。','The scheduled start has passed. Ordinary rescheduling is unavailable; exceptional cases require a formal committee document and manual review. A new schedule cannot be applied here.'));}else if(data.user.role==='chair'&&m.event_release_active){info.append(make('span','meta','已发布主站赛程；请先明确撤回后再调整。'));}else if(data.user.role==='chair'&&m.operations_locked){info.append(make('span','meta','赛务已锁定；若未开赛，请先在赛务工作台明确注销旧赛务，再调整排期。'));}else if(data.user.role==='chair'&&!isClosed(m)&&(!m.published||data.formalEnabled===true)){const acts=row(li,'start');acts.append(button('编辑排期',()=>matchEditor(m)));if(m.crew_valid!==0&&data.registrationAuth&&!m.event_release_active)acts.append(button('前往正式发布',()=>show('event-release',null,{matchId:m.id}),'primary'));else if(!m.published&&m.crew_valid!==0&&data.formalEnabled===true)acts.append(button('发布赛程',async()=>{if(!confirm('确认发布 '+matchLabel(m)+'？'))return;await mutate('/api/match/publish',{id:m.id,version:m.version},'matches','赛程已发布。');},'primary'));}
    if(m.published&&['captain','member'].includes(data.user.role))li.append(button('报告工作人员问题',()=>openStaffCases(m.id,true)));ul.append(li)}
}
function matchEditor(m,draft=null){
  detailEpoch++;view.replaceChildren();title(m?'编辑排期':'新增场次','比赛开始后不能再修改本场排期。请核对对阵、时间及负责人员。');
  const p=panel('基本信息'),f=formAt(p,'/api/match/save','比赛排期');const teams=[['','请选择队伍'],...list(data.teams).map(t=>[t.id,t.name])];const admins=list(data.people).filter(v=>adminEligible(v));
  field(f,'场次编号','code',{required:true,maxlength:40,value:m?.code,help:'例如 R1-M1'});
  field(f,'轮次','round',{type:'number',required:true,min:1,max:50,step:1,value:m?.round||draft?.round||1});
  field(f,'赛事阶段','stage',{required:true,maxlength:40,value:m?.stage??draft?.stage,help:'例如 瑞士轮 / 晋级轮'});
  const teamAField=field(f,'对阵队伍 A','team_a',{type:'select',required:true,options:teams,value:m?.team_a??draft?.team_a});
  const teamBField=field(f,'对阵队伍 B','team_b',{type:'select',required:true,options:teams,value:m?.team_b??draft?.team_b});
  field(f,'比赛形式','best_of',{type:'select',required:true,options:[[3,'BO3'],[5,'BO5'],[7,'BO7']],value:m?.best_of||draft?.best_of||3});
  field(f,'计划预留时长（分钟）','duration_minutes',{type:'number',min:15,max:720,step:1,value:m?.duration_minutes,help:'留空使用赛程配置默认时长；用于队伍及人员时间段冲突检查。'});
  field(f,'开赛日期与时间（香港时间）','scheduled_at',{type:'datetime-local',required:true,value:localHkt(m?.scheduled_at),help:'此处统一按 UTC+08:00 保存，不受设备时区影响；如排期被拒，核对休赛期、预留时长、队伍和工作人员的重叠场次。'});
  const staff=(placeholder,pair)=>[['',placeholder],...admins.filter(a=>adminEligible(a,pair)).map(a=>[a.id,a.alias])];
  const refereeField=field(f,'裁判（必填）','referee_id',{type:'select',required:true,options:staff('请选择管理员',{team_a:m?.team_a,team_b:m?.team_b}),value:m?.referee_id});
  const directorField=field(f,'导播（选填）','director_id',{type:'select',options:staff('不指定',{team_a:m?.team_a,team_b:m?.team_b}),value:m?.director_id});
  const commentatorField=field(f,'解说（选填）','commentator_id',{type:'select',options:staff('不指定',{team_a:m?.team_a,team_b:m?.team_b}),value:m?.commentator_id});
  const refreshStaff=()=>{const pair={team_a:teamAField.value,team_b:teamBField.value};for(const [el,placeholder] of [[refereeField,'请选择管理员'],[directorField,'不指定'],[commentatorField,'不指定']]){const current=el.value;el.replaceChildren();for(const [v,t] of staff(placeholder,pair)){const opt=make('option','',t);opt.value=v;el.append(opt)}el.value=current&&[...el.options].some(o=>o.value===current)?current:'';}};
  teamAField.addEventListener('change',refreshStaff);teamBField.addEventListener('change',refreshStaff);if(draft)refreshStaff();
  formButtons(f,'保存排期',async fd=>{const a=get(fd,'team_a'),b=get(fd,'team_b');if(a===b)throw new Error('对阵双方不能是同一支队伍。');const dt=get(fd,'scheduled_at');if(!dt)throw new Error('请选择比赛时间。');
    const payload={code:get(fd,'code'),round:Number(get(fd,'round')),stage:get(fd,'stage'),team_a:a,team_b:b,best_of:Number(get(fd,'best_of')),...(get(fd,'duration_minutes')?{duration_minutes:Number(get(fd,'duration_minutes'))}:{}),scheduled_at:dt+':00+08:00',referee_id:get(fd,'referee_id'),director_id:get(fd,'director_id')||null,commentator_id:get(fd,'commentator_id')||null};if(m)Object.assign(payload,{id:m.id,version:m.version});await api('/api/match/save',payload);await loadDashboard('matches');notify('排期已保存。');},()=>show('matches'));
}
async function mutate(path,payload,target,msg){if(busy)return;busy=true;notify(feedbackText('正在处理，请稍候。','Processing. Please wait.'),false,'pending');try{await api(path,payload);await loadDashboard(target);notify(msg)}catch(e){showError(e)}finally{busy=false;finishPending()}}
function peoplePage(){
  title('账号与队伍',data.registrationAuth?'参赛队员及队长由本届成功报名信息确定；主席仅管理管理员邀请码与账号启用状态。':'为赛事建立独立的队伍和人员名册。请只填写工作昵称。');
  const teamsPanel=panel('参赛队伍',data.registrationAuth?'以官网本届正式录取名单为准；若名单未显示，请在赛事名册核对同步状态。':'');
  if(!data.registrationAuth){const tf=formAt(teamsPanel,'/api/team','新增队伍');field(tf,'队伍名称','name',{required:true,maxlength:60});formButtons(tf,'新增队伍',async fd=>{await api('/api/team',{name:get(fd,'name')});await loadDashboard('people');notify('队伍已登记。')});}
  const teams=list(data.teams);
  if(teams.length){const ul=make('ul','list');for(const t of teams){const li=make('li');li.append(make('strong','',t.name));ul.append(li)}teamsPanel.append(ul)}else empty(teamsPanel,'尚无队伍。');
  const p=panel(data.registrationAuth?'邀请管理员':'邀请新成员','邀请码仅供指定人员兑换一次。请私下发放，不在公开群聊中发送。');
  const f=formAt(p,'/api/invite','创建邀请码');field(f,'工作台昵称','alias',{required:true,maxlength:40});const role=field(f,'权限','role',{type:'select',required:true,options:data.registrationAuth?[['admin','管理员']]:[['admin','管理员'],['captain','队长'],['member','队员']]});const team=field(f,'所属队伍','team_id',{type:'select',options:[['','不关联队伍'],...teams.map(t=>[t.id,t.name])]});
  const sync=()=>{const scoped=role.value==='captain'||role.value==='member';team.required=scoped;team.disabled=!scoped;if(!scoped)team.value='';};role.addEventListener('change',sync);sync();
  if(data.registrationAuth)team.parentElement.hidden=true;
  formButtons(f,'生成一次性邀请码',async fd=>{const r=await api('/api/invite',{alias:get(fd,'alias'),role:get(fd,'role'),team_id:get(fd,'team_id')||null});if(!r.token)throw new Error('邀请码未能返回，请核对邀请记录。');await secretOnce('邀请码已生成',r.token,()=>loadDashboard('people'),'请将邀请码私下交给对应人员。它仅供一次兑换，页面关闭后无法再次查看。');});
  const invitesPanel=panel('邀请记录');const invites=list(data.invites);if(!invites.length)empty(invitesPanel,'暂无邀请码记录。');else{const ul=make('ul','list');for(const i of invites){const li=make('li'),info=make('div');append(info,make('strong','',i.alias),make('span','meta',[roles[i.role],i.team_id?teamName(i.team_id):'',i.used_at?'已兑换':i.revoked_at?'已撤销':'有效期至 '+stamp(i.expires_at)].filter(Boolean).join(' · ')));li.append(info);
    if(!i.revoked_at&&!i.used_at&&(!i.expires_at||Date.parse(i.expires_at)>Date.now()))li.append(button('撤销邀请',async()=>{if(confirm('确认撤销此邀请码？'))await mutate('/api/invite/revoke',{id:i.id,version:i.version},'people','邀请码已撤销。');},'danger'));ul.append(li)}invitesPanel.append(ul)}
  const pp=panel('人员与权限',data.registrationAuth?'队长和队员角色、所属队伍由主站报名数据决定。主席可停用或启用账号。':'主席可管理其他账号的角色、所属队伍和启用状态。停用后，该账号将无法继续操作。');const people=list(data.people);if(!people.length)empty(pp);else{const ul=make('ul','list');for(const person of people){const li=make('li'),info=make('div'),granted=Number(person.admin_grant)===1;append(info,make('strong','',person.alias),make('span','meta',[roles[person.role],person.team_id?teamName(person.team_id):'',person.enabled?'已启用':'已停用',granted?'已授予管理员身份（可切换「赛事管理 / 我的队伍」）':''].filter(Boolean).join(' · ')));li.append(info);
    const canGrant=Boolean(person.enabled&&['captain','member'].includes(person.role)&&person.team_id),canEdit=person.role!=='chair'&&person.id!==data.user.id;
    if(canGrant||canEdit){const acts=row(li,'start');if(canEdit)acts.append(button('调整权限',()=>personEditor(person)));
    if(canGrant){const msg=granted?'确认撤销 '+person.alias+' 的管理员身份？':'确认授予 '+person.alias+' 管理员身份？';acts.append(button(granted?'撤销管理员身份':'授予管理员身份',async()=>{if(!confirm(msg+'操作后对方现有登录会话将失效；管理员身份与选手身份分离，办理涉及本人队伍的场次时须回避。'))return;await mutate('/api/person/admin',{id:person.id,version:person.version,grant:!granted},'people',granted?'管理员身份已撤销，对方需重新登录。':'管理员身份已授予，对方重新登录后可切换身份。');},granted?'danger':'primary'));}}
    ul.append(li)}pp.append(ul)}
}
function personEditor(person){
  view.replaceChildren();title('调整权限',person.alias);view.querySelector('.intro p')?.setAttribute('data-user-content','');
  const p=panel('账号设置','角色变更或停用后，已有授权及登录状态将由服务器重新核验。');const f=formAt(p,'/api/person/update','调整人员权限');const role=field(f,'权限','role',{type:'select',required:true,options:data.registrationAuth?[[person.role,roles[person.role]]]:[['admin','管理员'],['captain','队长'],['member','队员']],value:person.role});const team=field(f,'所属队伍','team_id',{type:'select',options:data.registrationAuth?[[person.team_id||'',person.team_id?teamName(person.team_id):'不关联队伍']]:[['','不关联队伍'],...list(data.teams).map(t=>[t.id,t.name])],value:person.team_id});
  function sync(){const scoped=role.value!=='admin';team.required=scoped;team.disabled=!scoped;if(!scoped)team.value='';}role.addEventListener('change',sync);sync();const enabled=checkbox(f,'启用此账号','enabled',Boolean(person.enabled));
  formButtons(f,'保存权限',async fd=>{if(!confirm('确认调整此账号的权限？'))return;await api('/api/person/update',{id:person.id,version:person.version,role:get(fd,'role'),team_id:get(fd,'team_id')||null,enabled:enabled.checked});await loadDashboard('people');notify('权限已更新。');},()=>show('people'));
}
function documentList(parent,docs){
  if(!docs.length){empty(parent,'暂无可查看的文书。');return;}const ul=make('ul','list document-list');for(const d of docs){
    const li=make('li'),label=d.title||kinds[d.kind]||'文书',info=make('span','document-row-info');
    append(info,make('span','document-row-title',label),make('span','meta',[kinds[d.kind],matchLabel(matchBy(d.match_id)),stamp(d.updated_at)].filter(Boolean).join(' · ')),badge(stateLabel(d.state),d.state==='draft'?'pending':''));
    const action=button('查看文书',()=>openDocument(d.id),'document-row');action.setAttribute('aria-label','查看文书：'+label);action.replaceChildren(info,make('span','document-row-action','查看文书'));li.append(action);ul.append(li);
  }parent.append(ul)
}
function eligibleMatches(){
  const {role,id,team_id}=data.user;
  return list(data.matches).filter(m=>m.crew_valid===1&&(
    (role==='admin'&&m.referee_id===id)||(role==='captain'&&m.published===1&&[m.team_a,m.team_b].includes(team_id))));
}
function documentsPage(){
  title('文书中心','查看或起草赛务文书。');formalBanner();const p=panel('文书列表');
  const canCreate=['admin','captain'].includes(data.user.role);
  if(canCreate){if(eligibleMatches().length)row(p,'start').append(button('新建文书',()=>documentEditor(null),'primary'));else p.append(make('p','help',data.user.role==='captain'?'本队暂无可填写文书的比赛。请等待组委会发布赛程并确认裁判。':'暂无可起草文书的场次。请联系主席核对裁判安排。'))}
  const player=playerRole(data.user.role),playerDocs=list(data.documents);if(player&&!playerDocs.length){const message=make('p','player-empty');p.append(playerLabel(message,'暂无本队可查看的文书。组委会发送或队长起草后将在这里显示。','No team documents yet. Committee messages and captain drafts will appear here.'));return;}
  const filterBox=make('div','field');const lab=make('label','','搜索文书');const input=make('input');input.type='search';input.id=id();lab.htmlFor=input.id;input.placeholder='输入标题或文书类型';append(filterBox,lab,input);p.append(filterBox);
  const results=make('div'),docs=list(data.documents).slice().sort((a,b)=>text(b.updated_at).localeCompare(text(a.updated_at)));let statusFilter=null;
  if(!player&&docs.length){const label=make('label','field');label.append(playerLabel(make('span'),'文书状态','Document status'));statusFilter=make('select');const all=make('option');all.value='';playerLabel(all,'全部状态','All statuses');statusFilter.append(all);for(const state of new Set(docs.map(d=>d.state).filter(x=>typeof x==='string'&&x))){const opt=playerLabel(make('option'),stateLabel(state),stateLabelEnglish(state));opt.value=state;statusFilter.append(opt);}label.append(statusFilter);p.append(label);}
  p.append(results);const render=()=>{results.replaceChildren();const q=input.value.trim().toLowerCase(),state=statusFilter?.value||'',filtered=docs.filter(d=>(!state||d.state===state)&&(!q||[d.title,kinds[d.kind],window.pkcLanguage?.t?.(kinds[d.kind]||''),stateLabel(d.state),stateLabelEnglish(d.state),matchLabel(matchBy(d.match_id))].join(' ').toLowerCase().includes(q)));if((q||state)&&!filtered.length){results.append(playerLabel(make('p','player-empty'),'未找到符合搜索条件的文书。','No documents match your search.'),playerButton(player?'清除搜索':'清除筛选',player?'Clear search':'Clear filters',()=>{input.value='';if(statusFilter)statusFilter.value='';render();input.focus();}));return;}documentList(results,filtered)};input.addEventListener('input',render);statusFilter?.addEventListener('change',render);render();
}
function documentEditor(d){
  view.replaceChildren();title(d?'编辑文书草稿':'新建文书草稿','内容仅用于赛事内部记录。使用比赛昵称、场次编号及必要事实，不填真实姓名、学生证、学号、个人联系方式或附件。');
  const p=panel('填写文书');const f=formAt(p,'/api/document/save','文书草稿');const role=data.user.role;const mlist=eligibleMatches();const options=(role==='captain'?captainKinds:adminKinds).map(k=>[k,kinds[k]]);
  if(d&&!options.some(x=>x[0]===d.kind))options.push([d.kind,kinds[d.kind]||d.kind]);
  const kind=field(f,'文书类型','kind',{type:'select',required:true,options,value:d?.kind});
  const matchOptions=[['','请选择比赛'],...mlist.map(m=>[m.id,matchLabel(m)+' · '+m.code+(m.published?'':'（未发布）')])];if(d&&!mlist.some(m=>m.id===d.match_id))matchOptions.push([d.match_id,matchLabel(matchBy(d.match_id))]);
  const match=field(f,'关联比赛','match_id',{type:'select',required:true,options:matchOptions,value:d?.match_id||(mlist.length===1?mlist[0].id:'')});
  const matchNote=make('p','help');matchNote.id=id();matchNote.setAttribute('aria-live','polite');match.setAttribute('aria-describedby',matchNote.id);f.append(matchNote);
  const team=field(f,'关联队伍','team_id',{type:'select',options:[],help:role==='captain'?'已按当前账号带入本队。':'违规告知、受理补正、裁决草案须选择涉及队伍。共同赛事文书不单独关联。'});
  function updateTeam(selected){
    const m=matchBy(match.value);team.replaceChildren();const opts=role==='captain'?[[data.user.team_id,teamName(data.user.team_id)]]:!singleTeamKinds.has(kind.value)?[['','全场 / 不单独关联']]:[['','请选择涉及队伍'],...(m?[[m.team_a,m.team_a_name||teamName(m.team_a)],[m.team_b,m.team_b_name||teamName(m.team_b)]]:[])];
    matchNote.hidden=!m;matchNote.textContent=m?[matchLabel(m),m.code,stamp(m.scheduled_at),m.published?'':(data.registrationAuth?'尚未发布，仅可起草；正式发布后若排期版本未变可继续提交。':'尚未发布，仅可起草。发布后请核对新版本并重新起草。')].filter(Boolean).join(' · '):'';
    for(const [v,t] of opts){const opt=make('option','',t);opt.value=v||'';team.append(opt);}
    team.required=role==='captain'||singleTeamKinds.has(kind.value);if(selected!=null&&opts.some(x=>x[0]===selected))team.value=selected;team.disabled=role==='captain'||!singleTeamKinds.has(kind.value)||Boolean(d);
  }
  match.addEventListener('change',()=>updateTeam(null));kind.addEventListener('change',()=>updateTeam(team.value));updateTeam(d?.team_id);if(d){kind.disabled=true;match.disabled=true;}
  field(f,'标题','title',{required:true,maxlength:100,value:d?.title,help:'建议使用简明标题，例如“赛前签到确认”。'});
  const structured=make('fieldset');const leg=make('legend','','文书专用字段');structured.append(leg);f.append(structured);
  const structuredBox=make('div');structured.append(structuredBox);
  let currentKind=kind.value, controls={}, fieldCache={};
  function refreshStructured(){
    if(Object.keys(controls).length)fieldCache[currentKind]=Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,c.value]));
    currentKind=kind.value;structuredBox.replaceChildren();
    structured.hidden=!(docTemplates[currentKind]||[]).length;
    controls=templateFields(structuredBox,currentKind,fieldCache[currentKind]||((d&&d.kind===currentKind)?d.body?.fields||{}:{}));
  }
  kind.addEventListener('change',refreshStructured);refreshStructured();
  field(f,'摘要与请求事项','summary',{type:'textarea',required:true,maxlength:500,value:d?.body?.summary,help:'说明需要记录、确认或办理的事项。'});
  field(f,'补充说明（选填）','details',{type:'textarea',maxlength:2000,value:d?.body?.details});
  field(f,'关联记录编号（选填）','reference',{maxlength:180,value:d?.body?.reference});
  formButtons(f,'保存草稿',async fd=>{const payload={kind:d?d.kind:get(fd,'kind'),title:get(fd,'title'),match_id:d?d.match_id:get(fd,'match_id'),match_version:d?d.match_version:mlist.find(m=>m.id===get(fd,'match_id'))?.version,team_id:d?d.team_id:role==='captain'?data.user.team_id:get(fd,'team_id')||null,body:{summary:get(fd,'summary'),details:get(fd,'details'),reference:get(fd,'reference'),fields:Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,c.value.trim()]).filter(([,v])=>v!==''))}};if(d)Object.assign(payload,{id:d.id,version:d.version});await api('/api/document/save',payload);await loadDashboard('documents');notify('草稿已保存，尚未正式流转。');},()=>show('documents'));
}
// A refresh response may arrive after a user has navigated, switched role or opened an editor.
async function refreshDetail(reopen){
 const epoch=++detailEpoch,person=data?.user?.id,role=data?.user?.role,identity=data?.user?.active_identity,was=current,anchor=view.firstElementChild;
 const valid=()=>epoch===detailEpoch&&current===was&&data?.user?.id===person&&data?.user?.role===role&&data?.user?.active_identity===identity&&view.firstElementChild===anchor;
 let next;try{next=await api('/api/dashboard');}catch(error){if(valid())throw error;return;}
 if(!valid())return;if(!next?.user||next.user.id!==person||!roles[next.user.role]){clearSession();renderLogin();notify('登录状态已失效，请重新登录。',true);return;}
 data=next;if(next.user.role!==role||next.user.active_identity!==identity){show('home');return;}updateChrome();await reopen();
}
async function openDocument(docId){
  const epoch=++detailEpoch,finish=startDetail('正在读取文书…','Loading document…');
  try{const result=await api('/api/document?id='+encodeURIComponent(docId));if(epoch!==detailEpoch)return;renderDocument(result);}catch(error){if(epoch===detailEpoch)failedDetail(error,'documents',()=>openDocument(docId));}finally{finish();}
}
function renderDocument(result){
  const d=result.document;if(!d)throw new Error('未找到文书。');view.replaceChildren();
  title(d.title||'文书详情',[kinds[d.kind],matchLabel(matchBy(d.match_id)),stateLabel(d.state)].filter(Boolean).join(' · '));if(d.title)view.querySelector('.intro h1')?.setAttribute('data-user-content','');formalBanner();
  const b=row(view,'start');b.append(button('返回文书列表',()=>show('documents')));
  const p=panel('文书内容');const dl=make('dl','doc-content');for(const [label,value] of [['当前状态',stateLabel(d.state)],['版本',d.version],['关联队伍',d.team_id?teamName(d.team_id):'全场'],['起草人',alias(d.author_id)],...('reviewer_id' in d?[['独立复核员',d.reviewer_id?alias(d.reviewer_id):'未指定']]:[]),['摘要与请求事项',d.body?.summary],['补充说明',d.body?.details],['关联记录编号',d.body?.reference],...(docTemplates[d.kind]||[]).filter(([key])=>d.body?.fields?.[key]!==undefined&&d.body.fields[key]!=='').map(([key,label])=>[label,d.body.fields[key]]),...(d.review_reason?[['复核意见',d.review_reason]]:[])]){append(dl,make('dt','',label),make('dd','',value==null||value===''?'—':value))}p.append(dl);
  const available=list(result.actions).filter(a=>typeof a==='string'&&(d.kind!=='duty'||!['send','ack'].includes(a)));
  if(available.includes('edit'))row(p,'start').append(button('编辑草稿',()=>documentEditor(d),'primary'));
  if(data.formalEnabled===true){const allowed=available.filter(a=>a!=='edit'&&actLabels[a]);if(allowed.length){const ap=panel('下一步办理','仅显示服务器允许当前账号办理的事项。操作需按最新文书版本验证。');const rr=row(ap,'start');for(const a of allowed){rr.append(button(actLabels[a],()=>actionEditor(d,a),'primary'));}}}
  if(d.kind==='duty'&&!list(result.receipts).length)p.append(make('p','help','值班记录仅供内部审批和留档。'));
  else {const rp=panel('知悉记录','知悉仅表示本人已阅读，不代表同意裁决、正式送达或期限开始。');const receipts=list(result.receipts);if(!receipts.length)empty(rp,'暂无知悉记录。');else{const ul=make('ul','list');for(const rec of receipts){const li=make('li');append(li,make('strong','',rec.user_id===data.user.id?'本人':alias(rec.user_id)),badge(rec.acked_at?'已知悉 · '+stamp(rec.acked_at):'待知悉',rec.acked_at?'':'pending'));ul.append(li)}rp.append(ul)}}
  const audit=panel('办理记录');const entries=list(result.audit);if(!entries.length)empty(audit,'暂无办理记录。');else {const ul=make('ol','timeline');for(const a of entries){const li=make('li','',[a.actor_alias||'系统',actLabels[a.action]||actLabels[text(a.action).replace(/^document[.]/,'')]||a.action,stamp(a.at)].filter(Boolean).join(' · '));ul.append(li)}audit.append(ul)}
}
function actionEditor(d,action){
  if(data.formalEnabled!==true)return;
  view.replaceChildren();title(actLabels[action],d.title);view.querySelector('.intro p')?.setAttribute('data-user-content','');
  const p=panel('请核对当前文书与版本','确认后将提交到服务器。当前文书版本：'+d.version+'。');const f=formAt(p,'/api/document/act',actLabels[action]);if(action==='assign_review'){const m=matchBy(d.match_id);const exclude=[d.author_id,m?.referee_id,m?.director_id,m?.commentator_id];const people=list(data.people).filter(x=>adminEligible(x,m)&&!exclude.includes(x.id));field(f,'独立复核员','reviewer_id',{type:'select',required:true,options:[['','请选择复核员'],...people.map(x=>[x.id,x.alias])]});}
  if(action==='ack'){checkbox(f,'本人已阅读该文书并确认知悉。此确认不等于赞同或正式送达。','confirmed',false,true);}else{field(f,action==='review_return'?'退回原因':'办理备注（选填）','reason',{type:'textarea',required:action==='review_return',maxlength:500});checkbox(f,'我已核对文书内容，并确认以本人账号执行此操作。','confirmed',false,true);}
  formButtons(f,actLabels[action],async fd=>{const payload={id:d.id,version:d.version,action,confirmed:fd.get('confirmed')==='on'};if(action==='assign_review')payload.reviewer_id=get(fd,'reviewer_id');if(fd.has('reason'))payload.reason=get(fd,'reason');await api('/api/document/act',payload);await loadDashboard('documents');await openDocument(d.id);notify('操作已记录。');},()=>openDocument(d.id));
}
const opPhase={setup:'赛前准备',ready:'已开赛，待小局开始',playing:'比赛记录中',between_games:'局间准备',complete:'内部记录完成'};
const opLabels={initialize:'锁定本场名单',retire:'归档本场旧记录并重新核验',verify:'记录参赛核验结论',arrival:'确认到场',set_room:'设置比赛房间',briefing:'确认赛前事项',lineup:'登记五人上场名单',sign_lineup:'确认本队上场名单',start_match:'记录开赛',start_game:'记录下一小局开始',pause_start:'记录暂停',pause_end:'记录暂停结束',interrupt:'记录中断',continue:'确认继续比赛',finish_game:'记录小局结果',apply_continuation:'应用正式续赛裁决'};
const briefingItems=[['schedule','开赛安排及赛制'],['lineup','双方上场名单及替补规则'],['room','比赛房间与入场方式'],['identity','参赛资格与身份核验结论'],['rules','比赛规则与判罚机制'],['conduct','赛事纪律与礼仪'],['pause','暂停、中断与续赛安排'],['result','赛后内部记录与核对方式']];
const verifyLabel=v=>({pending:'待核验',pass:'通过',fail:'不通过'}[v]||'未记录');
function phase2Enabled(flag){return data?.formalEnabled===true&&data?.phase2?.[flag]===true}
function limitedBanner(enabled,on,off){const b=make('div','banner'+(enabled?' active':''));append(b,make('strong','',enabled?on:off),make('p','','仅记录赛事内部事实及办理过程，不替代王者赛宝官方赛果、正式判罚、身份材料或正式送达。'));view.append(b);}
function sideName(m,side){return side==='a'?m?.team_a_name||teamName(m?.team_a):side==='b'?m?.team_b_name||teamName(m?.team_b):'未指定'}
function sideOpts(m,allowed=['a','b']){return allowed.map(k=>[k,(k==='a'?'A 队 · ':'B 队 · ')+sideName(m,k)])}
function scopedOpMatches(){
  const r=data.user.role;return list(data.matches).filter(m=>m.published&&(r==='chair'||(r==='admin'&&[m.referee_id,m.director_id,m.commentator_id].includes(data.user.id))||(['captain','member'].includes(r)&&[m.team_a,m.team_b].includes(data.user.team_id))));
}
function operationsPage(){
  title('赛事现场','选择已安排场次，查看到场、名单、核验结论和局内记录。');limitedBanner(phase2Enabled('operationsEnabled'),'内部赛事记录已启用','赛事现场操作暂未启用');
  const p=panel('关联比赛','只有在本场获授权的人员才可以办理相应事项。');const ms=scopedOpMatches();if(!ms.length){empty(p,'暂无可办理或查看的已发布场次。');return;}const ul=make('ul','list');p.append(ul);
  for(const m of ms){const li=make('li'),info=make('div');append(info,make('h3','',matchLabel(m)),make('span','meta',[m.code,'BO'+m.best_of,stamp(m.scheduled_at)].join(' · ')));append(li,info,button('查看本场记录',()=>openOperations(m.id)));ul.append(li)}
}
async function openOperations(matchId){const epoch=++detailEpoch,finish=startDetail('正在读取本场记录…','Loading match records…');try{const result=await api('/api/operations?match_id='+encodeURIComponent(matchId));if(epoch===detailEpoch)renderOperations(matchId,result);}catch(error){if(epoch===detailEpoch)failedDetail(error,'operations',()=>openOperations(matchId));}finally{finish();}}
function opRoster(op,side){return list(op?.roster?.[side]);}
function findRoster(op,pid){return [...opRoster(op,'a'),...opRoster(op,'b')].find(x=>x.id===pid)?.alias||'已登记选手'}
function renderOperations(matchId,result){
  const m=matchBy(matchId),op=result.operation,actions=list(result.actions||op?.actions).filter(a=>typeof a==='string');
  view.replaceChildren();title('赛事现场',matchLabel(m)+' · '+(m?.code||''));limitedBanner(phase2Enabled('operationsEnabled'),'内部比赛记录已启用','赛事现场操作暂未启用');
  const top=row(view,'start');top.append(button('返回比赛列表',()=>show('operations')),button('刷新本场',()=>refreshDetail(()=>openOperations(matchId))));
  if(data.user.role==='chair'&&list(result.retired_operations).length){const history=panel('已归档的旧场次记录','仅供核对旧事由。旧操作及签认不会转移到新现场记录。');const ul=make('ul','list');for(const retired of list(result.retired_operations)){const li=make('li');append(li,make('strong','','版本 '+retired.version+' · 已归档'),make('span','meta',[stamp(retired.retired_at),retired.retired_reason].filter(Boolean).join(' · ')));ul.append(li);}history.append(ul);}
  if(!op){
    const p=panel('本场名单尚未锁定','主席须核对两支队伍的当前有效参赛名册（每队 5–6 人，最多 1 名替补），方可锁定本场参赛名单。锁定后不再由现场页面增减人员。');
    if(data.user.role==='chair'){const ul=make('ul','list');for(const side of ['a','b']){const tid=m?.['team_'+side],members=list(data.people).filter(x=>x.enabled&&x.team_id===tid&&['captain','member'].includes(x.role));const li=make('li');const info=make('div');append(info,make('strong','',sideName(m,side)),make('span','meta',members.length+' 位已启用账号'),make('span','meta',members.map(x=>x.alias).join('、')||'暂无名单'));li.append(info);ul.append(li)}p.append(ul);}
    if(result.roster_readiness){const r=result.roster_readiness;p.append(make('p','meta','甲队已登录 '+text(r.a.linked)+' / '+text(r.a.accepted)+' · 乙队已登录 '+text(r.b.linked)+' / '+text(r.b.accepted)));if(!actions.includes('initialize'))p.append(make('p','help','请先确保正式录取名册已同步，所有录取队员均登录工作台且身份一致。'))}if(phase2Enabled('operationsEnabled')&&actions.includes('initialize'))p.append(button(opLabels.initialize,()=>operationEditor(matchId,null,'initialize',{version:result.initialize_version,match_version:result.match_version}),'primary'));return;
  }
  const state=op.state||{},s=state.score||{},metrics=make('div','grid');view.append(metrics);for(const [label,n] of [['现场阶段',opPhase[state.phase]||'待处理'],[sideName(m,'a')+'（A 队）',s.a??0],[sideName(m,'b')+'（B 队）',s.b??0]]){const el=make('div','metric');append(el,make('strong','',n),make('span','',label));metrics.append(el)}
  if(op.frozen){const b=make('div','banner');append(b,make('strong','','本场记录已暂停办理'),make('p','','授权、赛程或名册发生变化。无法继续提交操作，请联系组委会核对。'));view.append(b)}
  if(op.formal?.forfeit){const b=panel('已生效弃权裁决','不得再录入或虚构小局。正式赛果由组委会赛果模块处理。');}
  if(op.formal?.continuation_id){const b=panel('待续赛','已有正式比分更正裁决，必须记录正式公布的续赛安排，再应用裁决、重新确认双方上场名单。');}
  if(op.formal?.ban_deductions){const b=panel('正式扣 Ban 记录','同队同小局执行最大值，不累加；赛宝内由选手按规程实际放弃禁用机会。');let count=0;for(const side of ['a','b'])for(const [game,n] of Object.entries(op.formal.ban_deductions[side]||{})){if(n>0){b.append(make('p','',sideName(m,side)+' · 第 '+game+' 局扣 '+n+' 个 Ban 位'));count++;}}if(!count)empty(b,'当前没有生效的扣 Ban。');}
  const p=panel('赛前准备','房间、到场及宣读情况。身份及参赛资格只记录核验结论，不提交学号、证件、照片或官方段位证明。');
  const dl=make('dl','doc-content');
  const arrivalHint={ordinary_reschedule_closed_review:['普通改期截止时间待核对','Ordinary rescheduling cutoff to check'],first_game_five_ban_review:['首局扣 5 Ban 位条件待核对','First-game five-ban criteria to check'],forfeit_review:['弃权条件待核对','Forfeit criteria to check']};
  const arrivalText=(side,lang)=>{
    const en=lang==='en';if(!state.arrived?.[side])return en?'Awaiting arrival confirmation':'待到场确认';
    const recorded=state.arrival_times?.[side],scheduled=op.match?.scheduled_at,delay=state.arrival_delay?.[side];
    const rec=typeof recorded==='string'?Date.parse(recorded):NaN,start=typeof scheduled==='string'?Date.parse(scheduled):NaN;
    if(!Number.isFinite(rec))return en?'Arrival confirmation recorded; save time not shown.':'已记录到场确认（保存时刻未显示）。';
    const stamp=new Intl.DateTimeFormat(en?'en-HK':'zh-HK',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(rec);
    const details=[en?'Confirmation saved: '+stamp+' HKT':'到场确认保存时刻：'+stamp+' 香港时间'];
    if(Number.isFinite(start)){const diff=rec-start,seconds=Math.floor(Math.abs(diff)/1000),duration=en?Math.floor(seconds/60)+'m '+seconds%60+'s':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒';details.push(en?'Save time vs official scheduled start: '+(seconds<1?'within the same second':duration+(diff<0?' before':' after'))+' (not a determination of lateness).':'保存时刻相对官方锁定开赛：'+(seconds<1?'不足 1 秒':(diff<0?'提前 ':'晚于 ')+duration)+'（未认定迟到）。');}
    else details.push(en?'Official scheduled time unavailable for comparison.':'官方锁定开赛时刻未能核对，无法比较。');
    if(delay?.candidate){const hint=arrivalHint[delay.candidate]||['需核对','Review required'];details.push(en?'Existing review hint: '+hint[1]+' (not adjudicated or automatically applied).':'既有核对提示：'+hint[0]+'（未经认定，不自动执行）。');}
    return details.join(' ');
  };
  for(const [side,zh,en] of [['a','A 队到场确认记录','Team A arrival confirmation record'],['b','B 队到场确认记录','Team B arrival confirmation record']])append(dl,playerLabel(make('dt'),zh,en),playerLabel(make('dd'),arrivalText(side,'zh'),arrivalText(side,'en')));
  for(const [label,value] of [['房间记录',state.room||'未登记'],['赛前事项',list(state.briefing).length+' / 8 项已确认'],['A 队名单确认',state.signed?.a?'已确认':'待确认'],['B 队名单确认',state.signed?.b?'已确认':'待确认']])append(dl,make('dt','',label),make('dd','',value));p.append(dl);
  const roster=panel('锁定名册与上场名单','参赛账号及昵称按当前授权范围显示；双方名单确认基于同一版本。');
  for(const side of ['a','b']){const people=opRoster(op,side),lineup=list(state.lineups?.[side]);if(!people.length)continue;const section=make('section','roster-side');section.append(make('h3','',sideName(m,side)));const ul=make('ul','list');for(const x of people){const li=make('li'),info=make('div');append(info,make('strong','',x.alias),make('span','meta',roles[x.role]||'参赛选手'),make('span','meta','资格：'+verifyLabel(x.eligibility)+' · 身份：'+verifyLabel(x.identity)));append(li,info,badge(lineup.includes(x.id)?'上场':'未列入上场名单',lineup.includes(x.id)?'':'pending'));ul.append(li)}section.append(ul);roster.append(section)}
  if(!opRoster(op,'a').length&&!opRoster(op,'b').length)empty(roster,'当前账号没有可显示的名册明细。');
  const gp=panel('比赛过程','以下比分、暂停和续赛均为本工作台内部记录，不是正式赛果。');const g=state.game;
  if(g){const dd=make('dl','doc-content');for(const [label,val] of [['当前小局','第 '+g.number+' 局'],['暂停状态',g.paused?'暂停中':'未暂停'],['中断状态',g.interrupted?'中断待处理':'未中断'],['A 队暂停次数',g.pause_counts?.a??'—'],['B 队暂停次数',g.pause_counts?.b??'—'],['A 队累计暂停秒数',g.pause_seconds?.a??'—'],['B 队累计暂停秒数',g.pause_seconds?.b??'—']])append(dd,make('dt','',label),make('dd','',val));gp.append(dd);if(list(g.flags).length){const flagWords={pause_count_exceeded:'暂停次数超限待核对',pause_duration_exceeded:'单次暂停时长超限待核对',pause_total_exceeded:'累计暂停时长超限待核对'};const hints=list(g.flags).map(x=>sideName(m,x.side)+'：'+(flagWords[x.type]||'现场异常待核对'));gp.append(make('p','help',hints.join('；')+'。不自动执行处罚。'));}}else empty(gp,state.phase==='complete'?'内部比赛记录已完成。':'当前没有正在记录的小局。');
  if(list(state.completed_games).length){const hist=panel('已记录小局','仅为内部比赛记录。');const ul=make('ul','list');for(const game of list(state.completed_games)){const li=make('li');append(li,make('strong','','第 '+game.number+' 局'),make('span','meta','获胜：'+sideName(m,game.winner_side)+' · '+stamp(game.finished_at)));ul.append(li);}hist.append(ul);}
  if(phase2Enabled('operationsEnabled')){const allowed=actions.filter(a=>opLabels[a]&&a!=='initialize'&&(!op.frozen||a==='retire'));if(allowed.length){const next=panel('当前可办理','仅显示本场后端当前允许的操作；提交时将重新核验账号、权限和记录版本。');const rr=row(next,'start');for(const a of allowed)rr.append(button(opLabels[a],()=>operationEditor(matchId,op,a),'primary'));}}
}
function operationEditor(matchId,op,action,initializeMeta={}){
  if(!phase2Enabled('operationsEnabled')||(op?.frozen&&action!=='retire'))return;view.replaceChildren();const m=matchBy(matchId),state=op?.state||{};
  title(opLabels[action],matchLabel(m));const p=panel('请核对本次记录','仅记录本人核对的实际事实；本场版本 '+(op?.version??'待初始化')+'。');const f=formAt(p,'/api/operations/act',opLabels[action]);
  let lineupBoxes=[],briefBoxes=[],chosenSide,selectedSide;
  const allowedSides=op?.side?[op.side]:['a','b'];
  if(action==='verify'){
    const opts=[['','请选择选手'],...['a','b'].flatMap(side=>opRoster(op,side).map(x=>[x.id,sideName(m,side)+' · '+x.alias]))];field(f,'选手公开昵称','person_id',{type:'select',required:true,options:opts});
    const results=[['','请选择实际核验结论'],['pass','通过'],['fail','不通过']];field(f,'参赛资格核验结论','eligibility',{type:'select',required:true,options:results});field(f,'身份核验结论','identity',{type:'select',required:true,options:results});
  }
  if(action==='arrival'||action==='pause_start'||action==='finish_game')field(f,action==='finish_game'?'本小局获胜队伍':'队伍','side',{type:'select',required:true,options:sideOpts(m,action==='finish_game'?['a','b']:allowedSides)});
  if(action==='arrival')f.append(playerLabel(make('p','help'),'请按本人观察事实确认到场。系统保存的是确认记录时刻，不能据此单独认定实际到场时间或迟到。','Confirm arrival using your own observations. The system saves the confirmation record time, which alone does not establish actual arrival or lateness.'));
  if(action==='retire'){p.insertBefore(make('p','help','旧记录与签认将保留归档。重新初始化后，需重新完成双方名册、核验和本人确认。仅适用于尚未开赛且未来赛程仍有效的本场。'),f);field(f,'归档与重新核验原因','reason',{type:'textarea',required:true,maxlength:240});}
  if(action==='pause_start')field(f,'暂停类别','pause_kind',{type:'select',required:true,options:[['equipment','设备故障'],['network','网络故障'],['health','健康原因'],['other','其他'],['bp_reset','BP 重置（不计普通暂停时长与次数）']]});
  if(action==='set_room')field(f,'比赛房间记录','room',{required:true,maxlength:80,help:'填写比赛房间标识，不填写微信、证件或私人联系方式。',value:state.room||''});
  if(action==='briefing'){const fs=make('fieldset'),leg=make('legend','','逐项核验与宣读');fs.append(leg);f.append(fs);for(const [key,label] of briefingItems){const el=checkbox(fs,label,'brief_'+key,list(state.briefing).includes(key),true);briefBoxes.push([key,el]);}}
  if(action==='lineup'){
    chosenSide=field(f,'队伍','side',{type:'select',required:true,options:sideOpts(m,allowedSides)});const fs=make('fieldset'),legend=make('legend','','选择五位上场选手'),body=make('div');append(fs,legend,body);f.append(fs);
    const draw=()=>{body.replaceChildren();lineupBoxes=[];selectedSide=chosenSide.value;const current=list(state.lineups?.[selectedSide]);for(const player of opRoster(op,selectedSide)){const box=checkbox(body,player.alias+' · 资格 '+verifyLabel(player.eligibility)+' / 身份 '+verifyLabel(player.identity),'player_'+player.id,current.includes(player.id));if(player.eligibility!=='pass'||player.identity!=='pass'){box.checked=false;box.disabled=true;}lineupBoxes.push([player.id,box])}};
    chosenSide.addEventListener('change',draw);draw();
  }
  if(action==='sign_lineup'){const side=op.side;const names=list(state.lineups?.[side]).map(pid=>findRoster(op,pid));p.insertBefore(make('p','','本队上场名单：'+(names.join('、')||'尚未登记')),f);}
  if(action==='apply_continuation')field(f,'组委会正式公布续赛安排编号','schedule_reference',{required:true,maxlength:240});
  if(action==='interrupt')field(f,'中断类别','category',{type:'select',required:true,options:[['technical','设备或技术问题'],['player_disconnect','选手掉线'],['external','外部原因'],['other','其他']]});
  if(action==='initialize')p.insertBefore(make('p','help','确认锁定当前两队参赛名册；每队应为 5–6 名有效人员。初始化后本页面不提供增减名册。'),f);
  checkbox(f,action==='sign_lineup'?'本人已核对本队五人上场名单，并以本人账号确认。':action==='continue'?'本人已核对中断原因和续赛条件，确认继续内部比赛记录。':'本人已核对事实，确认提交该项内部比赛记录。','confirmed',false,true);
  formButtons(f,opLabels[action],async fd=>{const payload={match_id:matchId,action};if(op)payload.version=op.version;else if(action==='initialize'){payload.match_version=initializeMeta.match_version??m.version;payload.version=initializeMeta.version??0;}
    if(action==='verify')Object.assign(payload,{person_id:get(fd,'person_id'),eligibility:get(fd,'eligibility'),identity:get(fd,'identity')});
    if(action==='arrival'||action==='pause_start')payload.side=get(fd,'side');
    if(action==='finish_game')payload.winner_side=get(fd,'side');if(action==='pause_start')payload.pause_kind=get(fd,'pause_kind');if(action==='retire')payload.reason=get(fd,'reason');
    if(action==='set_room')payload.room=get(fd,'room');
    if(action==='briefing'){payload.checked=briefBoxes.filter(([,b])=>b.checked).map(([k])=>k);if(payload.checked.length!==8)throw new Error('请核对并确认全部八项赛前事项。');}
    if(action==='lineup'){payload.side=selectedSide;payload.players=lineupBoxes.filter(([,b])=>b.checked).map(([k])=>k);if(payload.players.length!==5)throw new Error('每次须恰好选择五名上场选手。');}
    if(action==='sign_lineup')payload.lineup_revision=state.lineup_revision;
    if(action==='interrupt')payload.category=get(fd,'category');
    if(action==='apply_continuation'){payload.ruling_id=op.formal?.continuation_id;payload.schedule_reference=get(fd,'schedule_reference');}
    if(['arrival','sign_lineup','continue','retire','apply_continuation'].includes(action))payload.confirmed=fd.get('confirmed')==='on';
    await api('/api/operations/act',payload);if(['initialize','retire'].includes(action)){data=await api('/api/dashboard');updateChrome();}await openOperations(matchId);notify('现场记录已保存。');
  },()=>openOperations(matchId));
}
const formalLabels={formal_issue:'签署正式裁决',formal_deliver_a:'记录 A 队送达',formal_deliver_b:'记录 B 队送达',formal_deliver_subject:'记录当事人送达',formal_effective:'确认正式生效',formal_ack:'确认本人已收到',formal_appeal:'记录申诉',formal_appeal_resolved:'记录申诉已裁决'};
function formalEffectText(e){if(!e)return '待核对';if(e.type==='double_forfeit')return '双弃权 · 0:0 · '+({both_loss:'双方记负一场',both_eliminated:'双方淘汰',no_win_points:'双方无胜场积分'}[e.standings_effect]||'按公告处理');if(e.type==='single_forfeit')return '单方弃权 · '+e.score.a+':'+e.score.b;if(e.type==='ban')return '第 '+e.game_no+' 局 '+e.target_side.toUpperCase()+' 队 · 扣 '+e.effective_ban+' Ban 位（同队同局不累加）';if(e.type==='appeal_resolution')return e.decision==='upheld'?'申诉复核：维持原裁决':'申诉复核：驳回请求';if(e.type==='staff_disposition')return ({no_action:'不作处理',warning:'警告',role_suspension:'暂停职责（待人工执行）',committee_removal:'移除职务（待人工执行）'}[e.decision]||'人工核对');if(['continuation','correction'].includes(e.type))return (e.type==='continuation'?'待续赛':'正式更正')+' · '+e.score.a+':'+e.score.b;return '待人工执行';}
function formalRulingEditor(mid,scope,action,{candidate=null,ruling=null,sourceKind=null}={}){
 const m=matchBy(mid),staff=scope==='staff',path=staff?'/api/staff-cases/act':'/api/adjudications/act',back=()=>staff?openStaffCases(mid,false):openAdjudications(mid);
 view.replaceChildren();title(formalLabels[action]||'按正式文书记录裁决',matchLabel(m));
 const p=panel('正式裁决记录','审批、实际送达和生效分别记录；此处不会向外发消息，不会直接修改积分或发布赛果。只填非敏感文书/证据编号。');
 const f=formAt(p,path,formalLabels[action]||'记录裁决');
 const manual=action==='formal_issue'&&!candidate;
 let typ,gameFields=[];
 if(action==='formal_issue'){
  if(manual){
   field(f,'已独立审核、批准、送达的裁决文书编号','source_id',{required:true,maxlength:80});
   field(f,'文书当前版本','source_version',{type:'number',required:true,min:1,step:1});
   typ=field(f,'正式裁决类型','effect_type',{type:'select',required:true,options:[['double_forfeit','双弃权（经人工核对）'],['correction','小局比分更正'],['continuation','小局比分更正并续赛'],['appeal_resolution','申诉复核（不改变原裁决）']]});
   const stage=make('div');f.append(stage);field(stage,'正式公布赛制','stage_format',{type:'select',options:[['swiss','瑞士轮'],['knockout','淘汰赛'],['other_points','其他积分赛制']]});field(stage,'赛制公告依据','stage_basis',{maxlength:240});field(stage,'双方正式请求或最后补赛窗口事实依据','timing_basis',{maxlength:500,type:'textarea'});
   const correction=make('div');f.append(correction);field(correction,'现场记录编号','operation_id',{maxlength:80});field(correction,'现场记录当前版本','operation_version',{type:'number',min:1,step:1});field(correction,'此前有效更正裁决编号（如有）','supersedes_id',{maxlength:80});field(correction,'既有逐局胜方（按原顺序，A/B，用逗号分隔；不可增删）','games',{maxlength:30});
   const appeal=make('div');f.append(appeal);field(appeal,'被申诉正式裁决编号','resolution_of_id',{maxlength:80});field(appeal,'复核决定','appeal_decision',{type:'select',options:[['upheld','维持原裁决'],['dismissed','驳回申诉请求']]});
   const toggle=()=>{stage.hidden=typ.value!=='double_forfeit';correction.hidden=!['correction','continuation'].includes(typ.value);appeal.hidden=typ.value!=='appeal_resolution';};typ.addEventListener('change',toggle);toggle();
  }
  field(f,'适用规程及批准依据','basis',{required:true,maxlength:240});field(f,'正式裁决事实与理由','reason',{type:'textarea',required:true,maxlength:500});
  checkbox(f,'本人具备该案正式批准权限，无利益冲突，且已核对独立调查及正式文书事实。','conflict_free',false,true);
 }
 if(action.startsWith('formal_deliver_')){field(f,'实际书面文书送达依据/记录编号（不是公告链接）','delivery_reference',{required:true,maxlength:240});const hk=new Date(Date.now()+8*3600000).toISOString().slice(0,19);field(f,'实际送达时间（香港时间）','delivered_at',{type:'datetime-local',required:true,value:hk,step:1});}
 if(action==='formal_effective')checkbox(f,'已确认按规程批准与实际书面送达；本人无利益冲突。','conflict_free',false,true);
 if(action==='formal_appeal'){field(f,'事实与申诉请求','reason',{required:true,type:'textarea',maxlength:500});field(f,'适用条款及证据编号','basis',{required:true,maxlength:240});p.append(make('p','help','记录申诉不是自动受理或暂停执行；法定期限与正式答复由组委会依规核查。'));}
 if(action==='formal_appeal_resolved')field(f,'已生效的后续更正裁决编号','resolution_ruling_id',{required:true,maxlength:80});
 checkbox(f,action.startsWith('formal_deliver_')?'本人确认书面文件已实际送达所选对象。本操作不会发送通知。':'本人确认提交本次正式办理记录。','confirmed',false,true);
 formButtons(f,formalLabels[action]||'提交正式裁决',async fd=>{
  let payload={action,match_id:mid,match_version:m.version,confirmed:fd.get('confirmed')==='on'};
  if(action==='formal_issue'){
   Object.assign(payload,{source_kind:manual?'document':sourceKind,source_id:manual?get(fd,'source_id'):candidate.id,source_version:manual?Number(get(fd,'source_version')):candidate.version,basis:get(fd,'basis'),reason:get(fd,'reason'),conflict_free:fd.get('conflict_free')==='on'});
   if(manual){const type=get(fd,'effect_type');if(type==='double_forfeit')payload.effect={type,stage_format:get(fd,'stage_format'),stage_basis:get(fd,'stage_basis'),timing_basis:get(fd,'timing_basis')};else if(type==='appeal_resolution')payload.effect={type,resolution_of_id:get(fd,'resolution_of_id'),decision:get(fd,'appeal_decision')};else{payload.effect={type,operation_id:get(fd,'operation_id'),operation_version:Number(get(fd,'operation_version')),games:get(fd,'games').split(',').map((v,i)=>({number:i+1,winner_side:v.trim().toLowerCase()}))};const supersedes=get(fd,'supersedes_id');if(supersedes)payload.supersedes_id=supersedes;}}
  }else{payload.ruling_id=ruling.id;if(action.startsWith('formal_deliver_'))Object.assign(payload,{action:'formal_deliver',recipient:action.slice('formal_deliver_'.length),delivery_reference:get(fd,'delivery_reference'),delivered_at:new Date(get(fd,'delivered_at')+'+08:00').toISOString()});if(action==='formal_effective')payload.conflict_free=fd.get('conflict_free')==='on';if(action==='formal_appeal')Object.assign(payload,{reason:get(fd,'reason'),basis:get(fd,'basis')});if(action==='formal_appeal_resolved')payload.resolution_ruling_id=get(fd,'resolution_ruling_id');}
  await api(path,payload);await back();notify('正式裁决办理记录已保存。');
 },back);
}
function renderFormalRulings(mid,result,scope){
 if(!result.formal?.enabled)return;
 const staff=scope==='staff',p=panel('正式裁决与送达','签署后必须记录实际书面送达，再由有权签署人确认生效。正式赛果由独立赛果模块处理；本页不自动处罚、改积分或发通知。');
 const rs=list(result.formal.rulings);
 if(!rs.length)empty(p,'暂未登记可见的正式裁决。');
 for(const r of rs){const box=make('section','card');append(box,make('h3','',formalEffectText(r.effect)),badge(r.state==='effective'?'已生效':'已签署，待生效',r.state==='effective'?'success':'pending'),make('p','meta','裁决编号：'+r.id),make('p','help',r.basis+' · '+r.reason));
 if(r.frozen)box.append(make('p','help','场次或权限已改变，停止办理。'));
 const ev=make('ul','list');for(const e of list(r.events)){const li=make('li');append(li,make('span','',({issued:'已签署',delivered_a:'已送达 A 队',delivered_b:'已送达 B 队',delivered_subject:'已送达当事人',effective:'正式生效',ack_a:'A 队已读',ack_b:'B 队已读',ack_subject:'当事人已读',appeal_a:'A 队申诉记录',appeal_b:'B 队申诉记录',appeal_subject:'当事人申诉记录',appeal_resolved:'申诉已有后续决定'}[e.action]||e.action)),make('span','meta',e.delivered_at?'实际送达 '+stamp(e.delivered_at)+' · 登记 '+stamp(e.at):stamp(e.at)));ev.append(li)}box.append(ev);
 const acts=row(box,'start');for(const action of list(r.actions))acts.append(button(formalLabels[action]||action,()=>formalRulingEditor(mid,scope,action,{ruling:r}),'primary'));p.append(box);}
 const candidates=list(result.cases).filter(c=>!c.frozen&&!rs.some(r=>r.source_id===c.id&&r.source_version===c.version)&&(staff?c.state==='recommended'&&(c.chair_involved?data.user.role==='admin'&&data.user.id===c.investigator_id:data.user.role==='chair'):c.state==='approved'&&data.user.role==='chair'&&c.recommendation?.decision!=='manual_review'));
 for(const c of candidates)p.append(button('签署正式裁决 · '+(staff?'内部报告':c.kind==='forfeit'?'弃权':'判罚'),()=>formalRulingEditor(mid,scope,'formal_issue',{candidate:c,sourceKind:staff?'staff':'adjudication'}),'primary'));
 if(!staff&&data.user.role==='chair')p.append(button('从已送达正式裁决文书登记双弃权／比分更正／续赛／申诉复核',()=>formalRulingEditor(mid,scope,'formal_issue',{})));
}
const adjLabels={forfeit_request:'记录本队弃权请求',penalty_open:'建立拟判罚记录',penalty_consent:'记录对方队长意见',assign_investigator:'指定独立调查员',recommend:'提出内部处理建议',chair_approve:'批准内部拟议'};
const adjStates={collecting:'等待整理',assigned:'独立调查中',recommended:'已有调查建议',approved:'内部拟议已批准'};
const adjDecision={manual_review:'需人工进一步核对',single_a:'拟 A 队弃权',single_b:'拟 B 队弃权',both:'拟双方弃权',no_punishment:'拟免罚',max_ban:'拟按最重扣 Ban 项处理',remission:'拟减免处罚'};
const adjEffects={both_loss:'双方负一场（拟议）',both_eliminated:'双方淘汰（拟议）',single_forfeit:'单方弃权（拟议）',manual_review:'待人工核对'};
function adjudicationsPage(){
  title('裁决准备','记录弃权或判罚事实、独立调查意见及内部批准。不得直接将本页当作正式处罚或淘汰结果。');limitedBanner(phase2Enabled('adjudicationEnabled'),'内部裁决准备已启用','内部裁决准备暂未启用');
  const p=panel('关联比赛');const ms=list(data.matches).filter(m=>m.published);if(!ms.length){empty(p,'暂无可查看的已发布比赛。');return;}
  const ul=make('ul','list');p.append(ul);for(const m of ms){const li=make('li'),inf=make('div');append(inf,make('h3','',matchLabel(m)),make('span','meta',[m.code,m.stage,stamp(m.scheduled_at)].filter(Boolean).join(' · ')));append(li,inf,button('查看裁决准备',()=>openAdjudications(m.id)));ul.append(li);}
}
async function openAdjudications(matchId){
  const epoch=++detailEpoch,finish=startDetail('正在读取本场裁决准备记录…','Loading adjudication records…');
  try{const result=await api('/api/adjudications?match_id='+encodeURIComponent(matchId));if(epoch===detailEpoch)renderAdjudications(matchId,result);}catch(error){if(epoch===detailEpoch)failedDetail(error,'adjudications',()=>openAdjudications(matchId));}finally{finish();}
}
function renderAdjudications(matchId,result){
  const m=matchBy(matchId),enabled=phase2Enabled('adjudicationEnabled')&&result.enabled===true;
  view.replaceChildren();title('裁决准备',matchLabel(m));limitedBanner(enabled,'内部裁决准备已启用','内部裁决准备暂未启用');
  const back=row(view,'start');back.append(button('返回比赛列表',()=>show('adjudications')),button('刷新本场',()=>refreshDetail(()=>openAdjudications(matchId))));
  const topActions=list(result.actions).filter(a=>['forfeit_request','penalty_open'].includes(a));if(enabled&&topActions.length){const p=panel('记录新事项');const rr=row(p,'start');for(const a of topActions)rr.append(button(adjLabels[a],()=>adjudicationEditor(matchId,null,a),'primary'));}
  renderFormalRulings(matchId,result,'adjudication');const cases=list(result.cases);if(!cases.length){const p=panel('本场内部处理记录');empty(p,'暂无授权范围内的弃权或判罚记录。');return;}
  for(const c of cases){const p=panel(c.kind==='forfeit'?'弃权处理记录':'拟判罚记录');const r=row(p,'start');r.append(badge(adjStates[c.state]||'待核对',c.state==='approved'?'pending':''));
    const dl=make('dl','doc-content');
    const rec=c.recommendation;
    const own=c.own_request;
    const ownReason=typeof own==='string'?own:own?.reason;
    for(const [label,value] of [['涉及队伍',c.target_side?sideName(m,c.target_side):'按授权显示'],['涉及小局',c.game_no==null?'—':'第 '+c.game_no+' 局'],['已登记扣 Ban 位最高值',c.maximum_ban??'—'],['独立调查员',c.investigator_id?alias(c.investigator_id):'未指定'],['赛制依据',c.stage_format==='swiss'?'瑞士轮':c.stage_format==='knockout'?'淘汰赛':'待核对'],['本队请求',ownReason],['对方队长意见',c.opponent_consent===true||c.opponent_consent===1?'已同意减免拟议':c.opponent_consent===false||c.opponent_consent===0?'未同意减免拟议':'尚未记录'],['内部拟议',rec&&adjDecision[rec.decision]],['建议原因',rec?.reason],['拟议扣 Ban 位',rec?.effective_ban],['拟议比分',rec?.candidate_score?text(rec.candidate_score.a)+':'+text(rec.candidate_score.b):null],['拟议影响',rec&&adjEffects[rec.candidate_effect]]]){if(value!==null&&value!==undefined&&value!=='')append(dl,make('dt','',label),make('dd','',value));}
    p.append(dl);
    if(c.frozen)p.append(make('p','help','该记录关联的场次或权限已发生变化，暂不能继续办理。'));
    if(c.description)p.append(make('p','help','事件事实：'+c.description));
    if(c.format_basis)p.append(make('p','help','赛制依据：'+c.format_basis));
    if(list(c.requests).length){const box=make('ul','list');for(const rq of c.requests){const li=make('li'),inf=make('div');append(inf,make('strong','',sideName(m,rq.side)+' · 弃权请求'),make('span','meta',stamp(rq.requested_at)+' · '+(rq.timing==='oa_prestart'?'OA 内部开赛前记录':'时间证据需人工核对')),make('span','meta',rq.reason));li.append(inf);box.append(li)}p.append(box);}
    if(list(c.deductions).length){const box=make('ul','list');for(const deduction of c.deductions){const li=make('li');append(li,make('strong','','拟扣 '+deduction.count+' Ban 位'),make('span','meta',deduction.reason));box.append(li)}p.append(box);}
    if(c.state==='approved')p.append(make('p','help','已批准的是内部拟议。正式结果、处分执行与通知仍须按照组委会流程另行办理。'));
    if(enabled){const acts=list(c.actions).filter(a=>adjLabels[a]);if(acts.length){const rr=row(p,'start');for(const a of acts)rr.append(button(adjLabels[a],()=>adjudicationEditor(matchId,c,a),'primary'));}}
  }
}
function adjudicationEditor(matchId,c,action){
  if(!phase2Enabled('adjudicationEnabled'))return;const m=matchBy(matchId);view.replaceChildren();title(adjLabels[action],matchLabel(m));
  const p=panel('内部拟议与记录','本次办理不自动扣 Ban、改变赛果、淘汰队伍或启动正式期限。请只填写事实、公开昵称与非个人资料记录编号。');const f=formAt(p,'/api/adjudications/act',adjLabels[action]);let deductions=[];
  if(action==='forfeit_request')field(f,'请求依据与原因','reason',{type:'textarea',required:true,maxlength:500});
  if(action==='penalty_open'){
    field(f,'涉及队伍','target_side',{type:'select',required:true,options:sideOpts(m)});
    field(f,'涉及小局','game_no',{type:'number',required:true,min:1,max:Number(m?.best_of)||7,step:1,value:1});
    const fs=make('fieldset'),legend=make('legend','','扣 Ban 项记录（同队同一小局取最重项，不累加；请一次录齐已知事实）');fs.append(legend);f.append(fs);
    const container=make('div');fs.append(container);
    const add=()=>{const wrap=make('div','deduction-row');const count=field(wrap,'拟扣 Ban 位','count',{type:'number',required:true,min:0,max:5,step:1,value:1});const reason=field(wrap,'该项原因','deduction_reason',{required:true,maxlength:180});const record={wrap,count,reason};wrap.append(button('移除此项',()=>{if(deductions.length===1){notify('至少保留一项。',true);return;}deductions=deductions.filter(x=>x!==record);wrap.remove();}));deductions.push(record);container.append(wrap);};
    add();fs.append(button('增加一项扣 Ban 记录',()=>{if(deductions.length>=10){notify('当前表单最多登记十项。',true);return;}add();}));
    field(f,'事件事实及拟处理依据','reason',{type:'textarea',required:true,maxlength:500});
  }
  if(action==='penalty_consent')field(f,'是否同意减免拟议','consent',{type:'select',required:true,options:[['','请选择本人意见'],['yes','同意减免拟议'],['no','不同意减免拟议']]});
  if(action==='assign_investigator'){
    const excluded=[c?.author_id,m?.referee_id,m?.director_id,m?.commentator_id];const staff=list(data.people).filter(x=>adminEligible(x,m)&&!excluded.includes(x.id));
    field(f,'独立调查员','investigator_id',{type:'select',required:true,options:[['','请选择无利益冲突的人员'],...staff.map(x=>[x.id,x.alias])]});
    if(c?.kind==='forfeit'){field(f,'赛制','stage_format',{type:'select',required:true,options:[['','请选择已核对的赛制'],['swiss','瑞士轮'],['knockout','淘汰赛']]});field(f,'赛制依据','format_basis',{required:true,maxlength:180,help:'填写已核对的规程或赛段记录编号，不根据标题猜测。'});}
  }
  if(action==='recommend'){
    const reqs=list(c?.requests);const timed=reqs.length>0&&reqs.every(r=>r.timing==='oa_prestart');const forfeitOptions=['manual_review',...(timed&&reqs.length===2?['both']:[]),...(timed&&reqs.length===1&&Date.parse(m?.scheduled_at)<=Date.now()?[reqs[0].side==='a'?'single_a':'single_b']:[])];const allowed=c?.kind==='forfeit'?forfeitOptions:['manual_review','no_punishment','max_ban',...(c?.opponent_consent===true?['remission']:[])];
    field(f,'内部处理建议','decision',{type:'select',required:true,options:allowed.map(x=>[x,adjDecision[x]])});
    field(f,'事实核对及理由','reason',{type:'textarea',required:true,maxlength:500});
    checkbox(f,'本人未参与相关前期处理且无利益冲突，可独立提出调查建议。','conflict_free',false,true);
  }
  checkbox(f,'本人已核对相关事实，确认提交内部办理记录。本操作不直接执行正式裁决。','confirmed',false,true);
  formButtons(f,adjLabels[action],async fd=>{const payload={action,match_id:matchId,confirmed:fd.get('confirmed')==='on'};if(c)Object.assign(payload,{case_id:c.id,version:c.version});else payload.match_version=m.version;
    if(action==='forfeit_request')payload.reason=get(fd,'reason');
    if(action==='penalty_open')Object.assign(payload,{target_side:get(fd,'target_side'),game_no:Number(get(fd,'game_no')),reason:get(fd,'reason'),deductions:deductions.map(d=>({count:Number(d.count.value),reason:d.reason.value.trim()}))});
    if(action==='penalty_consent')payload.consent=get(fd,'consent')==='yes';
    if(action==='assign_investigator'){payload.investigator_id=get(fd,'investigator_id');if(c?.kind==='forfeit'){payload.stage_format=get(fd,'stage_format');payload.format_basis=get(fd,'format_basis');}}
    if(action==='recommend'){Object.assign(payload,{decision:get(fd,'decision'),reason:get(fd,'reason'),conflict_free:fd.get('conflict_free')==='on'});}
    await api('/api/adjudications/act',payload);await openAdjudications(matchId);notify('内部办理记录已保存。');
  },()=>openAdjudications(matchId));
}
const staffActions={report:'报告工作人员问题',assign:'指定独立调查员',accept:'接受独立调查',recuse:'申请回避',notify:'记录内部事实告知',statement:'提交本人陈述',recommend:'提交内部建议'};
const staffStates={reported:'待指定调查人员',designated:'待调查员确认',accepted:'调查处理中',recused:'已回避',notified:'已记录内部事实告知',statement:'已记录陈述',recommended:'已有内部建议'};
const staffRecommendations={manual_review:'进一步人工核对',no_action:'拟不作处理',warning_candidate:'警告候选建议',role_suspension_candidate:'暂停职责候选建议',committee_removal_candidate:'移除职务候选建议'};
function staffCasesPage(){
  if(!['chair','admin'].includes(data.user.role)){show('matches');return;}
  title('内部报告','仅可查看本人有权办理的工作人员问题报告。涉主席或利益冲突的案件须依授权边界处理。');limitedBanner(phase2Enabled('staffCasesEnabled'),'内部报告记录已启用','工作人员内部报告暂未启用');
  const p=panel('关联比赛'),ms=list(data.matches).filter(m=>m.published);
  if(!ms.length){empty(p,'暂无已发布比赛。');return;}const ul=make('ul','list');p.append(ul);
  for(const m of ms){const li=make('li');append(li,make('strong','',matchLabel(m)),button('查看授权报告',()=>openStaffCases(m.id,false)));ul.append(li);}
}
async function openStaffCases(matchId,reportOnly=false){
  const epoch=++detailEpoch,finish=startDetail('正在读取报告入口…','Loading report…');try{const result=await api('/api/staff-cases?match_id='+encodeURIComponent(matchId));if(epoch===detailEpoch)renderStaffCases(matchId,result,reportOnly);}catch(error){if(epoch===detailEpoch)failedDetail(error,reportOnly?'matches':'staff-cases',()=>openStaffCases(matchId,reportOnly));}finally{finish();}
}
function renderStaffCases(matchId,result,reportOnly){
  const isParticipant=['captain','member'].includes(data.user.role);reportOnly=reportOnly||isParticipant;
  const m=matchBy(matchId),enabled=phase2Enabled('staffCasesEnabled')&&result.enabled===true;
  view.replaceChildren();title(reportOnly?'报告工作人员问题':'内部报告',matchLabel(m));limitedBanner(enabled,'内部报告记录已启用','工作人员内部报告暂未启用');
  if(!reportOnly)renderFormalRulings(matchId,result,'staff');
  const rr=row(view,'start');rr.append(button('返回比赛列表',()=>show(reportOnly?'matches':'staff-cases')),button('刷新',()=>refreshDetail(()=>openStaffCases(matchId,reportOnly))));
  const subjects=list(result.reportable);
  if(enabled&&subjects.length){const p=panel('新建报告','仅提交去标识化的事实与规则。报告内容将按当前授权范围办理，不自动触发处分或正式通知。');p.append(button(staffActions.report,()=>staffCaseEditor(matchId,result,null,'report',reportOnly),'primary'))}
  if(reportOnly){const p=panel('报告说明','报告入口与内部调查记录分离。选手账号不能查看他人的内部报告或调查资料。提交后仅可查看本人的报告回执。');if(!enabled||!subjects.length)empty(p,'当前暂无可提交的报告事项。');const own=list(result.own_reports);if(own.length){const receipts=panel('本人报告回执');const labels={received:'已记录',processing:'处理中',recorded:'建议已记录',paused:'暂缓办理'};const ul=make('ul','list');for(const r of own){const li=make('li'),info=make('div');append(info,make('strong','','报告编号：'+r.id),make('span','meta',stamp(r.created_at)),make('span','meta',r.report));append(li,info,badge(labels[r.status]||'已记录'));ul.append(li);}receipts.append(ul);}return;}
  const cases=list(result.cases);
  if(!cases.length){empty(panel('授权范围内的报告'),'暂无可查看的内部记录。');return;}
  for(const c of cases){const p=panel('工作人员内部问题报告');const r=row(p,'start');r.append(badge(staffStates[c.state]||'待核对',c.state==='recommended'?'pending':''));if(c.chair_involved)r.append(badge('涉主席，限制查看及办理','warning'));
    if(c.frozen)p.append(make('p','help','本案授权或场次发生变化，暂不能继续办理。'));
    const dl=make('dl','doc-content');for(const [label,value] of [['记录版本',c.version],['涉及人员（供回避核对）',c.subject_alias||(c.subject_id?alias(c.subject_id):null)],['报告人员（供回避核对）',c.reporter_alias],['独立调查员',c.investigator_id?alias(c.investigator_id):null],['报告事实',c.report],['已内部告知事实',c.notified_facts],['事实依据',c.notified_basis],['告知记录时间（非正式期限）',c.notified_at?stamp(c.notified_at):null],['本人陈述',c.statement],['陈述状态',c.declined===true?'本人明确不作陈述':null],['内部建议',staffRecommendations[c.recommendation]],['建议理由',c.recommendation_reason]]){if(value!==null&&value!==undefined&&value!=='')append(dl,make('dt','',label),make('dd','',value));}p.append(dl);
    if(enabled&&!c.frozen){const actions=list(c.actions).filter(x=>staffActions[x]&&x!=='report');if(actions.length){const a=row(p,'start');for(const action of actions)a.append(button(staffActions[action],()=>staffCaseEditor(matchId,result,c,action,false),'primary'));}}
  }
}
function staffCaseEditor(matchId,result,c,action,reportOnly){
  if(!phase2Enabled('staffCasesEnabled'))return;view.replaceChildren();title(staffActions[action],matchLabel(matchBy(matchId)));
  const p=panel('内部问题报告','仅记录去标识化事实，不填写证件、学号、联系方式、链接、姓名或私有附件。此流程不直接形成正式决定、申诉时限、职位变更或处罚。');const f=formAt(p,'/api/staff-cases/act',staffActions[action]);
  if(action==='report'){field(f,'被报告人员','subject_id',{type:'select',required:true,options:[['','请选择对应人员'],...list(result.reportable).map(x=>[x.id,x.alias+' · '+(roles[x.role]||'工作人员')])]});field(f,'具体事实','facts',{type:'textarea',required:true,maxlength:1000});}
  if(action==='assign'){const m=matchBy(matchId);const exclude=[c.subject_id,c.reporter_id,m?.referee_id,m?.director_id,m?.commentator_id];const people=list(data.people).filter(x=>adminEligible(x,m)&&!exclude.includes(x.id));field(f,'独立调查员','investigator_id',{type:'select',required:true,options:[['','选择与当事人无关、未参与原处理的人员'],...people.map(x=>[x.id,x.alias])]});field(f,'主席是否涉及其他利害关系或须回避','chair_conflict',{type:'select',required:true,options:[['','请选择'],['no','否，无其他利害关系'],['yes','是，须回避']]});}
  if(action==='notify'){field(f,'内部告知的事实','facts',{type:'textarea',required:true,maxlength:1000});field(f,'事实或条款依据','basis',{required:true,maxlength:180});}
  let declined;
  if(action==='statement'){declined=checkbox(f,'本人自愿不提交陈述。','declined');const statement=field(f,'本人陈述','statement',{type:'textarea',required:true,maxlength:1000});declined.addEventListener('change',()=>{statement.required=!declined.checked;statement.disabled=declined.checked;});}
  if(action==='recommend'){field(f,'内部候选建议','recommendation',{type:'select',required:true,options:Object.entries(staffRecommendations)});field(f,'建议理由','reason',{type:'textarea',required:true,maxlength:1000});}
  const confirmText=action==='accept'?'本人未参与原处理且与本案无利益冲突，确认接受独立调查。':action==='recuse'?'本人确认申请回避，不再继续调查本案。':'本人已核对填写内容，确认提交本次内部记录。';checkbox(f,confirmText,'confirmed',false,true);
  formButtons(f,staffActions[action],async fd=>{const payload={match_id:matchId,action,confirmed:fd.get('confirmed')==='on'};if(c)Object.assign(payload,{case_id:c.id,version:c.version});
    if(action==='report')Object.assign(payload,{match_version:matchBy(matchId).version,subject_id:get(fd,'subject_id'),facts:get(fd,'facts')});
    if(action==='assign')Object.assign(payload,{investigator_id:get(fd,'investigator_id'),chair_conflict:get(fd,'chair_conflict')==='yes'});if(action==='accept')payload.conflict_free=fd.get('confirmed')==='on';
    if(action==='notify')Object.assign(payload,{facts:get(fd,'facts'),basis:get(fd,'basis')});
    if(action==='statement'){if(declined.checked)payload.declined=true;else payload.statement=get(fd,'statement');}
    if(action==='recommend')Object.assign(payload,{recommendation:get(fd,'recommendation'),reason:get(fd,'reason')});
    const response=await api('/api/staff-cases/act',payload);
    if(reportOnly&&action==='report'){view.replaceChildren();title('报告已记录',matchLabel(matchBy(matchId)));const receipt=panel('提交回执','组委会可按独立权限核对该记录。本回执仅证明本次提交，不构成正式送达、受理决定或处罚。');receipt.append(make('p','','内部记录编号：'+response.id));receipt.append(button('返回比赛安排',()=>show('matches'),'primary'));notify('报告已记录。');return;}
    await openStaffCases(matchId,reportOnly);notify('内部报告记录已保存。');
  },()=>openStaffCases(matchId,reportOnly));
}
setInterval(()=>{if(!document.hidden)void monitorSession();},4*60*1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void monitorSession();});
(async function start(){
  const target=new URL(location.href).searchParams.get('view');
  try{await loadDashboard(['home','matches','documents','notifications'].includes(target)?target:'home')}catch(e){if(e.status===401){renderLogin();return}view.replaceChildren();const p=panel('暂时无法连接工作台','登录状态暂未能核实，请稍后重试，不需要再次输入密码。');const reconnect=button('重新连接',async()=>{if(reconnect.disabled)return;reconnect.disabled=true;const finish=initialLoading(p,'正在核对登录状态…','Checking sign-in status…');try{await loadDashboard(target||'home')}catch(error){if(error?.status===401)renderLogin();else notify(error?.message||'暂时无法连接。',true);}finally{finish();reconnect.disabled=false;}});p.append(reconnect);notify('暂时无法读取工作台，请重试。',true)}
})();

async function accountClosurePage(){
 const container=make('section','panel');view.append(container);container.append(make('h1','','账号注销审核'),make('p','help','仅处理本人已提交的注销申请。请核对未结算积分、订单、队伍、赛事义务、权限与个人资料；隔离不能撤销已记录历史。官方 Auth 软删除及资料清理需独立受控办理，不可通过本页面伪造。'));
 const content=make('div');container.append(content);const refresh=make('button','','刷新申请');container.append(refresh);let busy=false;
 const labels={pending:'待审核',reserved:'审核保留 · 尚未隔离',release_pending:'尚未隔离 · 撤销回执待核实',fenced:'工作台已隔离 · HKUL 待核实',quarantined:'已隔离 · 待官方账号处理',auth_verified:'登录凭据已处理 · 等待期限和资料清理核实',completed:'已完成'};
 const block={application_active:'参赛申请尚未撤回',team_active:'赛事队伍仍有义务',join_request_pending:'组队申请待处理',reviewer_grant:'仍有资格审核权限',points_balance:'积分仍有余额',order_pending:'订单尚待领取',authority_unavailable:'权威暂不可用',staff_grant:'管理或证件审核权限仍存在',card_evidence:'证件原件尚未清理',documents_pending:'文书尚未送达',receipts_pending:'文书待回执',cases_pending:'裁决待完成',staff_cases_pending:'内部案件待完成',crew_pending:'未来赛事工作人员安排',votes_unsettled:'竞猜尚未结算',awards_pending:'竞猜积分待入账'};
 async function load(){if(busy||!container.isConnected)return;busy=true;refresh.disabled=true;content.replaceChildren();const finish=initialLoading(content,'正在读取申请…','Loading requests…');try{const r=await api('/api/account-closure');if(!container.isConnected)return;content.replaceChildren();if(!r.execution_enabled)content.append(make('p','help','当前仅开放申请审查，暂停隔离与实际注销。'));if(!r.requests.length)content.append(make('p','help','暂无注销申请。'));for(const x of r.requests){const item=make('article','review-case');item.append(make('h3','','申请 '+x.request_id),make('p','help',labels[x.state]||'待核实'),make('p','help','提交时间：'+x.requested_at));if(x.blockers.length)item.append(make('p','help','暂不能办理：'+x.blockers.map(k=>block[k]||'待人工核对').join('、')));if(r.execution_enabled&&['reserved','release_pending'].includes(x.state)){const release=make('button','','撤销尚未隔离的申请');item.append(release);release.addEventListener('click',async()=>{if(!confirm('确认终止此前保留（尚未隔离）的注销申请？不会删除或恢复任何账户数据。'))return;release.disabled=true;try{await api('/api/account-closure',{action:'release',request_id:x.request_id,confirmed:true});await load();}catch(e){showError(e);release.disabled=false;}});}if(r.execution_enabled&&x.state!=='completed'&&x.state!=='release_pending'&&!x.blockers.length){const action=['pending','reserved','fenced'].includes(x.state)?'quarantine':'verify',b=make('button','',action==='quarantine'?'批准并隔离（不可自动解冻）':'核验官方办理回执');item.append(b);b.addEventListener('click',async()=>{if(!confirm(action==='quarantine'?'确认本人申请仍有效、无利益冲突、无未处理赛事或财务义务，并批准隔离？此操作不是实际注销。':'确认重新查询官方 Auth 及资料清理证据？没有证据不会标记完成。'))return;b.disabled=true;try{await api('/api/account-closure',{action,request_id:x.request_id,confirmed:true});await load();}catch(e){showError(e);b.disabled=false;}});}content.append(item);}}catch(e){content.replaceChildren(make('p','help',e.message||'申请状态暂不可用。'));}finally{finish();busy=false;refresh.disabled=false;}}
 refresh.addEventListener('click',load);await load();
}
