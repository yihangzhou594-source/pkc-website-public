(()=>{'use strict';
 const lang=()=>window.pkcLanguage?.get()==='en'?'en':'zh';
 const tr=(zh,en)=>lang()==='en'?en:zh;
 const bind=(node,render)=>{if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(node,render);else node.textContent=render();return node;};
 const codes={
  registration_open:['报名尚未实际关闭','Registration remains open'],authority:['主站收官状态未核实','Main-site closure status unavailable'],
  wallet_not_ready:['永久钱包状态未核实','Permanent wallet status unverified'],unresolved_orders:['积分商城仍有待领取订单','Shop orders await pickup'],
  roster:['名册与主站正式录取名单不一致','Roster differs from accepted registrations'],wrong_team:['存在未确认队伍的本届场次','Fixtures include unconfirmed teams'],
  season_not_started:['本届尚未开始或赛程日期未知','Season has not started or its dates are unknown'],official:['正式赛果或晋级封存尚未完成','Official results or advancement snapshots are incomplete'],
  components:['正式赛果或裁决模块未接通','Official result or ruling service unavailable'],active_polls:['仍有进行中的约时','Availability polls are open'],
  pending_docs:['有待办理或未正式发送的文书','Documents are pending or not sent'],pending_receipts:['有未确认知悉的内部文书','Internal documents await acknowledgement'],
  pending_ops:['有未结赛务','Match operations remain open'],pending_adjudications:['有未生效裁决','Adjudications await effective decisions'],
  pending_staff_cases:['有未结工作人员案件','Staff cases are unresolved'],pending_rulings:['有未生效或未处理申诉的裁决','Rulings or appeals are unresolved'],
  pending_appeal_docs:['有尚未核实正式结果的申诉文书','Appeal documents lack verified disposition'],
  pending_corrections:['有待核对赛果更正','Result corrections remain open'],pending_reconciliation:['有未完成积分对账','Points reconciliation remains open'],
  pending_awards:['有未送达积分发放','Points awards await delivery'],unsettled_votes:['有未结竞猜','Predictions are unsettled'],unsettled_results:['有未完成积分结算的赛果','Results await points settlement'],
  wallet_holds:['永久钱包有对账暂停','Permanent wallet has reconciliation holds'],wallet_releases:['OA 与永久钱包的赛果发放凭证不一致','OA and wallet award receipts disagree'],
  cards_closed:['证件期限仍未结束','Student-card retention deadline has not ended'],card_files:['证件尚未清理完成','Student-card files await deletion'],
  card_results:['有未处理证件核验结果','Student-card results await resolution'],card_verified:['证件清理健康未验证','Card deletion health is unverified']
 };
 const formats=[['unconfirmed','未确定','Unconfirmed'],['groups','小组赛','Group stage'],['swiss','瑞士轮','Swiss'],['knockout','淘汰赛','Knockout'],['custom','自定义','Custom']];
 window.pkcLifecycleLabel=()=>tr('赛季收官与初始化','Season closure & setup');
 window.pkcLifecycleAdmin=({view,make,show,showError})=>{
  const controller=new AbortController(),root=make('div','lifecycle-admin');view.append(root);
  const active=()=>root.isConnected&&!controller.signal.aborted;
  const local=(tag,cls,zh,en)=>bind(make(tag,cls),()=>tr(zh,en));
  const section=(zh,en)=>{const p=make('section','panel');p.append(local('h2','',zh,en));root.append(p);return p};
  const notice=(el,zh,en)=>{bind(el,()=>tr(zh,en));};
  const button=(zh,en,fn,cls='')=>{const b=local('button',cls,zh,en);b.type='button';b.onclick=()=>{if(active()&&!busy)void fn();};return b;};
  const value=(tag,cls,v)=>{const n=make(tag,cls,v);n.setAttribute('data-user-content','');return n;};
  const elField=(parent,zh,en,type,required=true)=>{const wrap=make('div','field'),label=make('label'),input=make(type==='select'?'select':type==='textarea'?'textarea':'input');label.append(local('span','',zh,en));if(input.tagName==='INPUT')input.type=type;if(required)input.required=true;label.append(input);wrap.append(label);parent.append(wrap);return input;};
  const check=(parent,zh,en)=>{const l=make('label','check'),input=make('input');input.type='checkbox';l.append(input,local('span','',zh,en));parent.append(l);return input;};
  const status=make('p','help');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const intro=make('header','intro');intro.append(local('h1','','赛季收官与初始化','Season closure & setup'),local('p','','先核查未结业务，再封存正式赛果和归档快照。新赛季可保留草案或初始化独立停用权威；不会切换当前赛季、清空积分、取消订单或删除文书。','Verify outstanding business before sealing official results and an archive snapshot. Future seasons can be drafted or initialized inactive; the active season, permanent points, orders and documents are not changed.'));root.append(intro,status);
  const pre=section('收官核验','Closure readiness');
  pre.append(local('p','help','证件删除仍由赛事设置中的独立流程明确确认。归档仅保存公开赛事资料与内部核验计数，不会自动发送或发布。','Student-card deletion still requires its separate event-settings workflow. The archive saves public tournament data and internal verification counts; nothing is sent or published automatically.'));
  const tools=make('div','row start'),refresh=button('刷新收官核验','Refresh readiness',()=>load(),'primary'),settings=button('前往赛事设置 / 证件清理','Event settings / card cleanup',()=>show('event-settings'));tools.append(refresh,settings);pre.append(tools);
  const metrics=make('div','grid'),blockers=make('div'),review=make('div');pre.append(metrics,blockers,review);
  const confirmed=check(pre,'已核对当前公开归档预览及未结业务，确认仅封存快照，不切换赛季。','I reviewed the archive preview and outstanding work; seal only this snapshot, without switching seasons.');
  const archive=button('确认封存归档快照','Confirm archive snapshot',()=>commitArchive(),'primary');pre.append(archive);
  const archived=section('归档凭证与历史下载','Archive receipts and export');const records=make('div');archived.append(records);
  const plan=section('新赛季初始化草案','Future-season setup draft');plan.append(local('p','help','可先保存草案；获审定后可一键建立独立、默认关闭的新赛季报名权威与排期配置。初始化不等于可切赛，旧接口适配与二次批准仍是独立前提。','Save a draft or, after approval, initialize a separate closed season authority and schedule. Initialization is not activation; adapters and separate approval remain required.'));
  const pick=elField(plan,'编辑已有草案','Edit existing draft','select',false);
  const form=make('form');plan.append(form);form.setAttribute('aria-label',tr('新赛季初始化草案','Future-season draft'));
  const season=elField(form,'新赛季编号','Season ID','text');season.placeholder='2027-autumn';season.maxLength=28;
  const opens=elField(form,'报名开始（香港时间）','Registration opens (HKT)','datetime-local');
  const closes=elField(form,'报名截止（香港时间）','Registration closes (HKT)','datetime-local');
  const start=elField(form,'赛事开始日','Event start date','date');const end=elField(form,'赛事结束日（可留空）','Event end date (optional)','date',false);
  const cardDelete=elField(form,'学生证最迟清理时间（香港时间）','Student-card latest deletion time (HKT)','datetime-local');
  const capacity=elField(form,'队伍上限（当前适配器最多 20）','Team capacity (current adapter max. 20)','number');capacity.min=1;capacity.max=20;capacity.value=20;
  const format=elField(form,'拟议赛制','Proposed competition format','select');for(const [v,zh,en] of formats){const o=local('option','',zh,en);o.value=v;format.append(o);}
  const durationInputs=[3,5,7].map((n,i)=>{const f=elField(form,'BO'+n+' 时长（分钟）','BO'+n+' duration (minutes)','number');f.min=15;f.max=720;f.value=[120,180,240][i];return f});
  const durationHint=local('p','help','BO3、BO5、BO7 预留时长须在15–720分钟，且后者不可短于前者。','BO3, BO5 and BO7 reservations must be 15–720 minutes, in nondecreasing order.');durationHint.id='season-duration-hint';durationHint.setAttribute('role','status');durationHint.hidden=true;form.append(durationHint);for(const input of durationInputs)input.setAttribute('aria-describedby',durationHint.id);
  form.append(local('h3','','休赛期（可选）','Breaks (optional)'));
  const breakList=make('div'),breaks=[];form.append(breakList);
  const addBreak=(a='',z='')=>{if(breaks.length>=24)return;const wrap=make('div','row');const from=elField(wrap,'开始','From','date'),to=elField(wrap,'结束','To','date');from.value=a;to.value=z;const entry={wrap,from,to};wrap.append(button('移除','Remove',()=>{const i=breaks.indexOf(entry);if(i>=0)breaks.splice(i,1);wrap.remove();}));breakList.append(wrap);breaks.push(entry);};
  form.append(button('添加休赛期','Add break',()=>addBreak()));
  const confirmDraft=check(form,'确认这些仅是新赛季配置草案，不会开启报名或更改现有赛季。','Confirm this is a draft only; it will not open registration or change the active season.');confirmDraft.required=true;
  const save=local('button','primary','保存初始化草案','Save setup draft');save.type='submit';form.append(save);
  const initPanel=section('一键初始化独立赛季（不启用）','Initialize a separate inactive season');initPanel.hidden=true;
  initPanel.append(local('p','help','请填写上方已审定日期及赛制，补充资格与声明。报名权威、时间承诺、周度与 OA 排期默认关闭，不复制个人资料、队伍、比赛、订单或积分，无切赛按钮。','Provide approved dates, format, eligibility and declarations. Registration, attendance, weekly availability and OA scheduling stay inactive; no personal data, teams, matches, orders or points are copied. No activation button.'));
  const rulesRef=elField(initPanel,'规程审定依据（文件/编号）','Approved rules reference','text',false);rulesRef.maxLength=240;
  const wording=elField(initPanel,'已审定参赛时间承诺（全文）','Approved attendance wording','textarea',false);wording.maxLength=1000;
  const pics=elField(initPanel,'本赛季报名资料声明版本','Season registration PICS version','text',false),card=elField(initPanel,'本赛季学生证资料声明版本','Season card PICS version','text',false);
  const eligibleStart=elField(initPanel,'资格覆盖起始日','Eligibility window start','date',false),eligibleEnd=elField(initPanel,'资格覆盖结束日','Eligibility window end','date',false);
  const confirmInit=check(initPanel,'我已核对审定规则、日期及资格，仅创建独立停用的新赛季，不切换当前赛季、不重置积分。','I reviewed approved rules, dates and eligibility; initialize only an inactive season, without switching or resetting points.');
  const init=button('确认一键初始化','Confirm one-click initialization',()=>commitInit(),'primary');initPanel.append(init);
  const initRecords=make('div');initPanel.append(initRecords);initPanel.append(local('p','help','激活门限仍未满足：报名与资格适配、名册与权限隔离、比赛文书证件及官方赛果季隔离、Live标识和同步、竞猜与独立积分凭证、公开权威路由、另行激活批准。','Activation remains blocked: registration and eligibility adapters, roster and permission isolation, season-scoped matches/documents/cards/results, Live identifiers and sync, predictions and independent award credentials, public authority routes, and separate approval.'));
  let busy=false,data=null,revision=0,selected='',links=new Set();
  const durationValid=()=>{const [a,b,c]=durationInputs.map(f=>Number(f.value));return [a,b,c].every(n=>Number.isInteger(n)&&n>=15&&n<=720)&&a<=b&&b<=c;};
  const controls=()=>{const valid=durationValid();durationHint.hidden=valid;for(const input of durationInputs)input.setAttribute('aria-invalid',String(!valid));refresh.disabled=busy;const sealed=!!data?.archives?.some(a=>a.fingerprint===data.fingerprint);archive.disabled=busy||sealed||data?.ready!==true||!confirmed.checked;confirmed.disabled=busy||sealed||data?.ready!==true;save.disabled=busy||!valid;confirmDraft.disabled=busy||!valid;confirmInit.disabled=busy||!valid;init.disabled=busy||!valid||data?.initialization_enabled!==true||!confirmInit.checked;};
  confirmed.onchange=controls;confirmInit.onchange=controls;for(const input of durationInputs)input.addEventListener("input",()=>{confirmDraft.checked=false;confirmInit.checked=false;controls();});
  // Only display approved, fixed validation messages; never echo arbitrary upstream text.
  const validationMessages={
   '赛程预留时长应随赛制增加。':'Reservation durations must be in nondecreasing BO order.',
   '数字或版本不正确。':'Invalid number or revision.',
   '日期格式错误。':'Invalid date format.','日期无效。':'Invalid date.',
   '请填写香港时间。':'Use Hong Kong time.','香港时间无效。':'Invalid Hong Kong time.',
   '请输入独立的新赛季编号，例如 2027-autumn。':'Enter a separate season ID, for example 2027-autumn.',
   '请核对报名与赛程日期。':'Review registration and competition dates.',
   '赛制或休赛期无效。':'Invalid competition format or breaks.',
   '休赛期格式错误。':'Invalid break date format.','休赛期超出赛事日期。':'Breaks fall outside competition dates.','休赛期重叠。':'Breaks overlap.',
   '初始化须有明确赛制、结束日期及标准赛季编号。':'Initialization requires a confirmed format, end date and canonical season ID.',
   '须提供经审定规程依据、独立声明版本、时间承诺及覆盖比赛期的资格日期。':'Provide approved rules, distinct declaration versions, attendance wording and eligibility dates covering the competition.',
   '草案版本无效。':'Invalid draft revision.','新赛季开始日期须晚于本届已配置日期。':'The new season must start after the current configured dates.'
  };
  async function api(path,body){
   const deadline=body===undefined?window.pkcReadDeadline?.(15000,controller.signal):null;try{const options={method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',signal:deadline?.signal||controller.signal,headers:{Accept:'application/json'}};
   if(body!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
   const r=await fetch(path,options);if(!r.ok){const e=new Error(tr('操作未完成，请重新核对。','Operation not confirmed; refresh and review.'));e.status=r.status;if(r.status===400)try{const v=await r.json();if(typeof v.message==='string'&&Object.hasOwn(validationMessages,v.message))e.validationMessage=v.message;}catch{}throw e;}
   const v=await r.json();if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid response');return v;
   }finally{deadline?.done();}
  }
  const setBusy=v=>{busy=v;controls();};
  const report=(zh,en)=>{if(active())notice(status,zh,en)};
  function validationError(e){if(!active())return;if(e.validationMessage)report(e.validationMessage,validationMessages[e.validationMessage]);else report('填写内容未通过校验。请核对日期、赛制、资格与声明后再提交。','The configuration did not pass validation. Review dates, format, eligibility and declarations before submitting.');}
  function error(e){if(!active())return;if(e.status===401){showError(e);return;}report('无法确认操作结果。请刷新核对最新状态后再操作。','Unable to confirm the operation. Refresh and verify before retrying.');}
  const fieldMetrics=[
   ['teams','录取队伍','Accepted teams'],['matches','本届场次','Season fixtures'],['documents','内部文书','Internal documents'],['draft_documents','保留未送达草稿','Unsent drafts retained'],
   ['adjudications','裁决记录','Adjudications'],['staff_cases','工作人员案件','Staff cases'],['pending_orders','待领取订单','Pending pickup orders'],['wallet_releases','积分结算凭证','Award receipts'],['card_files','待清理证件','Remaining card files']
  ];
  function draw(){
   metrics.replaceChildren();blockers.replaceChildren();review.replaceChildren();records.replaceChildren();if(!data)return;
   for(const [key,zh,en] of fieldMetrics){const metric=make('div','metric');metric.append(value('strong','',data.checks?.[key]??'—'),local('span','',zh,en));metrics.append(metric)}
   if(data.ready){blockers.append(data.archives.some(a=>a.fingerprint===data.fingerprint)?local('p','banner','相同证据已封存。','This evidence is already archived.'):local('p','banner','核验通过，归档仍须明确确认。','Readiness confirmed; archival still requires confirmation.'));}
   else{const ul=make('ul');for(const b of data.blockers||[]){const labels=codes[b.code]||['待人工核对','Manual review required'];const li=make('li');li.append(local('span','',...labels),value('span','meta',' · '+b.count));ul.append(li)}blockers.append(ul);}
   if(data.snapshot&&Array.isArray(data.snapshot.matches)){review.append(local('h3','','拟归档的正式赛果','Official results to archive'));
    if(!data.snapshot.matches.length)review.append(local('p','empty','暂无正式赛果。','No official results.'));
    for(const m of data.snapshot.matches){const line=make('div','row');line.append(value('strong','',m.code+' · '+m.team_a_name+' / '+m.team_b_name),value('span','pill',m.score_a===null?'—':m.score_a+' : '+m.score_b));review.append(line);}
    review.append(local('p','help','最终导出的公开 JSON 还包含封存阶段排名（如适用），不含内部文书正文或个人资料。','The public JSON export also includes sealed stage standings where applicable; it excludes internal document bodies and personal details.'));
   }
   if(!data.archives.length)records.append(local('p','empty','暂无归档凭证。','No archive receipts.'));
   for(const a of data.archives){const line=make('div','row');line.append(value('strong','',a.season+' · v'+a.revision),value('span','meta',a.recorded_at),button('下载公开归档 JSON','Download public archive JSON',()=>download(a.revision)));records.append(line);}
   const wanted=pick.value;pick.replaceChildren();const o=local('option','','新建草案','New draft');o.value='';pick.append(o);
   for(const d of data.drafts){const op=value('option','',d.season+' · v'+d.revision);op.value=d.season;pick.append(op);}
   if(data.drafts.some(d=>d.season===wanted))pick.value=wanted;
   initPanel.hidden=data.initialization_enabled!==true;initRecords.replaceChildren();
   for(const r of data.initializations||[]){const line=make('div','row');line.append(value('strong','',r.season),local('span','pill',r.state==='initialized'?'已初始化 · 禁止激活':'待跨库核验，可用同一配置继续',r.state==='initialized'?'Initialized · activation blocked':'Pending cross-store verification; resume same configuration'));line.append(button('载入初始化配置','Load initialization configuration',()=>{const manifest=r.manifest;placeDraft({season:r.season,revision:data.drafts.find(d=>d.season===r.season)?.revision||0,draft:manifest.draft});const a=manifest.approval;rulesRef.value=a.rules_reference;wording.value=a.attendance_wording;pics.value=a.pics_version;card.value=a.card_version;eligibleStart.value=a.eligibility_window.start;eligibleEnd.value=a.eligibility_window.end;confirmInit.checked=false;controls();}));initRecords.append(line);}
   controls();
  }
  function clearDraft(){selected='';revision=0;season.value='';season.readOnly=false;opens.value='';closes.value='';start.value='';end.value='';cardDelete.value='';capacity.value=20;format.value='unconfirmed';durationInputs.forEach((f,i)=>f.value=[120,180,240][i]);breakList.replaceChildren();breaks.splice(0);}
  function placeDraft(d){selected=d.season;revision=d.revision;season.value=d.season;season.readOnly=true;opens.value=d.draft.registration_opens_at.slice(0,16);closes.value=d.draft.registration_closes_at.slice(0,16);start.value=d.draft.start_day;end.value=d.draft.end_day||'';cardDelete.value=d.draft.card_delete_by?.slice(0,16)||'';capacity.value=d.draft.capacity;format.value=d.draft.format;durationInputs.forEach((f,i)=>f.value=d.draft['bo'+[3,5,7][i]+'_minutes']);breakList.replaceChildren();breaks.splice(0);for(const b of d.draft.breaks)addBreak(b.start,b.end);}
  pick.onchange=()=>{const draft=data?.drafts?.find(d=>d.season===pick.value);if(draft)placeDraft(draft);else clearDraft();confirmDraft.checked=false;confirmInit.checked=false;controls();};
  let firstLoad=true;
  async function load(){
   setBusy(true);confirmed.checked=false;data=null;metrics.replaceChildren();blockers.replaceChildren();review.replaceChildren();const finish=firstLoad?(window.pkcInitialLoading?.(blockers,'正在读取收官核验…','Loading closure readiness…')||(()=>{})):(()=>{});firstLoad=false;
   try{const v=await api('/api/season-lifecycle');if(!active())return;
    if(typeof v.ready!=='boolean'||!Array.isArray(v.blockers)||!Array.isArray(v.archives)||!Array.isArray(v.drafts)||!v.checks||!Number.isSafeInteger(v.archive_revision)||v.ready&&!/^[0-9a-f]{64}$/.test(v.fingerprint||''))throw Error('Malformed response');
    data=v;draw();report('已刷新，只读核验未修改生产资料。','Read-only check refreshed; no production data changed.');
   }catch(e){error(e);}finally{finish();if(active())setBusy(false);}
  }
  async function commitArchive(){
   if(!data?.ready||!confirmed.checked)return;
   const p={action:'archive',confirmed:true,fingerprint:data.fingerprint,revision:data.archive_revision};setBusy(true);confirmed.checked=false;data.ready=false;controls();
   try{const r=await api('/api/season-lifecycle',p);if(!active())return;if(r.fingerprint!==p.fingerprint||!Number.isSafeInteger(r.revision)||!r.snapshot)throw Error('Malformed receipt');report('已记录不可变归档凭证。','Immutable archive receipt recorded.');await load();}
   catch(e){error(e);}finally{if(active())setBusy(false);}
  }
  async function download(rev){setBusy(true);try{const d=await api('/api/season-lifecycle/archive?revision='+encodeURIComponent(rev));if(!active())return;if(d.revision!==rev||d.snapshot?.schema!=='pkc-season-archive-v1')throw Error('Malformed archive');const blob=new Blob([JSON.stringify(d.snapshot,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);links.add(url);const a=make('a');a.href=url;a.download=d.season+'-archive-v'+rev+'.json';a.hidden=true;root.append(a);a.click();a.remove();setTimeout(()=>{URL.revokeObjectURL(url);links.delete(url);},1000);}
   catch(e){error(e);}finally{if(active())setBusy(false);}}
  async function commitInit(){
   if(!active()||busy||!durationValid()||data?.initialization_enabled!==true||!confirmInit.checked)return;
   const d={season:season.value,registration_opens_at:opens.value+'+08:00',registration_closes_at:closes.value+'+08:00',start_day:start.value,end_day:end.value||null,card_delete_by:cardDelete.value+'+08:00',capacity:Number(capacity.value),format:format.value,breaks:breaks.map(b=>({start:b.from.value,end:b.to.value})),bo3_minutes:Number(durationInputs[0].value),bo5_minutes:Number(durationInputs[1].value),bo7_minutes:Number(durationInputs[2].value)};
   const approval={rules_reference:rulesRef.value,attendance_wording:wording.value,pics_version:pics.value,card_version:card.value,eligibility_window:{start:eligibleStart.value,end:eligibleEnd.value}};
   const rev=selected===d.season?revision:0;setBusy(true);confirmInit.checked=false;
   try{const r=await api('/api/season-lifecycle',{action:'initialize',revision:rev,confirmed:true,draft:d,approval});if(!active())return;if(r.season!==d.season||r.state!=='initialized'||r.active!==false||r.activation_ready!==false)throw Error('Malformed initialization receipt');await load();if(active())report('独立赛季已初始化并经跨库核验，当前赛季不变；禁止激活。','Inactive season initialized and verified across stores; active season unchanged, activation blocked.');}
   catch(err){if(err.status===400){validationError(err);}else if([401,403,404].includes(err.status)){error(err);}else{await load();if(active()){const pending=data?.initializations?.find(x=>x.season===d.season&&x.state==='pending');if(pending)report('已有待跨库核验凭证。请载入原配置重试，不得切换赛季。','A pending cross-store receipt exists. Load the same configuration and retry; do not switch seasons.');else report('初始化结果尚未确认。请核对凭证后再操作，不得切换赛季。','Initialization result is unconfirmed. Check receipts before retrying; do not switch seasons.');}}}finally{if(active())setBusy(false);}
  }
  form.onsubmit=async e=>{e.preventDefault();if(!active()||busy||!durationValid()||!form.reportValidity()||!confirmDraft.checked)return;const d={season:season.value,registration_opens_at:opens.value+'+08:00',registration_closes_at:closes.value+'+08:00',start_day:start.value,end_day:end.value||null,card_delete_by:cardDelete.value+'+08:00',capacity:Number(capacity.value),format:format.value,breaks:breaks.map(b=>({start:b.from.value,end:b.to.value})),bo3_minutes:Number(durationInputs[0].value),bo5_minutes:Number(durationInputs[1].value),bo7_minutes:Number(durationInputs[2].value)};
   const rev=selected===d.season?revision:0;setBusy(true);confirmDraft.checked=false;
   try{const saved=await api('/api/season-lifecycle',{action:'draft',revision:rev,confirmed:true,draft:d});if(!active())return;if(saved.active!==false||saved.season!==d.season||saved.revision!==rev+1)throw Error('Malformed draft receipt');selected=d.season;revision=saved.revision;await load();if(active()&&data){pick.value=d.season;const item=data.drafts.find(x=>x.season===d.season);if(item)placeDraft(item);report('已保存未启用草案。','Inactive setup draft saved.');}}
   catch(err){if(err.status===400)validationError(err);else error(err);}finally{if(active())setBusy(false);}
  };
  controls();void load();
  return ()=>{controller.abort();for(const link of links)URL.revokeObjectURL(link);links.clear();data=null;};
 };
})();
