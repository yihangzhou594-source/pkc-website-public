(() => {
 const fallbackFormat = new Intl.DateTimeFormat('zh-HK',{timeZone:'Asia/Hong_Kong',dateStyle:'medium',timeStyle:'short'});
 const format={format:date=>window.pkcLanguage?.formatDate(date)||fallbackFormat.format(date)};
 const L=(zh,en)=>window.pkcLanguage?.get()==='en'?en:zh;
 const bind=(el,render)=>{if(window.pkcLanguage)window.pkcLanguage.bindText(el,render);else el.textContent=render();return el;};
 const dateInput = value => new Date(Date.parse(value)+28800000).toISOString().slice(0,16);
 // The server's observed registration_open is authoritative. Explanations use only
 // known existing fields and never change the saved switch, permissions or payload.
 function registrationStatus(value){
  if(value.registration_open===true)return L('当前报名状态：开放。','Registration status: open.');
  if(value.registration_open!==false)return L('当前报名状态：尚未确认。','Registration status: unconfirmed.');
  const reason=value.archived===true?L('本届已归档。','This season is archived.'):
   value.intake_ready===false?L('资格核验尚未接通。','Eligibility review is unavailable.'):
   value.full===true?L('成功报名队伍名额已满。','The registered-team capacity has been reached.'):
   value.registration_enabled===false?L('已保存的报名开关为关闭。','The saved registration switch is off.'):
   Number.isFinite(Date.parse(value.closes_at))&&Date.parse(value.closes_at)<=Date.now()?L('已过页面显示的报名截止时间。','The displayed registration deadline has passed.'):
   L('请核对报名设置及权威状态；关闭原因尚未确认。','Check registration settings and the authoritative status; the reason is unconfirmed.');
  return L('当前报名状态：关闭。','Registration status: closed.')+' '+reason;
 }

 const add = (p,tag,text) => {const e=document.createElement(tag);if(text)e.textContent=text;if(tag==='p')e.dataset.pkcUi='';p.append(e);return e;};
 const field = (form,label,type,value='') => {
  const item=add(form,'label');
  add(item,'span',label);
  const input=add(item,'input');input.type=type;
  if(type==='checkbox'){input.checked=value===true;item.prepend(input);}else input.value=value;
  item.className=type==='checkbox'?'field event-check':'field';
  return input;
 };
 function submit(form,label,read,send){
  const button=add(form,'button',label);
  button.type='submit';
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(button.disabled)return;button.disabled=true;
   try{await send(read());}finally{button.disabled=false;}
  });
 }
 function cardEndPanel(view,api){
  const section=add(view,'section');section.className='panel';section.hidden=true;
  const endpoint='/api/cards/end';
  function paint(){
   section.replaceChildren();section.hidden=false;
   add(section,'h2','关闭学生证收集及删除');
  }
  function message(text){
   add(section,'p',text).setAttribute('role','status');
  }
  function refresh(previous){
   const button=add(section,'button','重新读取删除状态');button.type='button';
   button.onclick=async()=>{
    if(button.disabled)return;
    button.disabled=true;
    try{await load(previous);}finally{button.disabled=false;}
   };
  }
  async function load(previous){
   const finish=!previous&&section.hidden?(window.pkcInitialLoading?.(view,'正在读取学生证资料状态…','Loading student-card status…')||(()=>{})):(()=>{});let value;
   try{
    value=await api(endpoint);
    if(typeof value?.closed!=='boolean'||!Number.isFinite(Date.parse(value.delete_at)))throw new Error();
   }catch(error){
    if(!section.isConnected)return;
    if(error.status===404&&!previous){section.remove();return;}
    paint();
    message(previous?.closed?'已关闭收集及查看，暂时无法读取删除核验状态。':'暂时无法确认学生证资料状态，请重新读取。');
    refresh(previous);return;
   }finally{finish();}
   if(!section.isConnected)return;
   paint();
   if(value.closed){
    message('收集及查看已关闭。截止时间：'+format.format(new Date(value.delete_at))+'（香港时间）。');
   }else if(previous?.closed){
    message('已提交关闭。最新状态仍待确认，请重新读取。');
   }else{
    message('收集及查看截止时间：'+format.format(new Date(value.delete_at))+'（香港时间）。');
   }
   if(value.closed||previous?.closed){
    const health=value.health;
    const verified=Date.parse(health?.last_verified_at);
    if(value.closed&&health?.pending===0&&verified>=Date.parse(value.delete_at)){
     message('截至 '+format.format(new Date(verified))+'（香港时间），系统已核实无待删除学生证照片。');
    }else if(Number.isInteger(health?.pending)&&health.pending>0){
     message('仍有 '+health.pending+' 项待清理或待核实。');
    }else{
     message(previous?.cleanup==='started'?'已启动清理，仍待核实删除结果。':'删除结果仍待核实。');
    }
    if(health?.notification==='failed')message('异常告警发送失败，请核查清理任务。');
    if(health?.notification==='not_configured')message('未配置异常告警，请核查清理任务。');
    refresh(value.closed&&!previous?{closed:true}:previous);return;
   }
   const form=add(section,'form');
   add(form,'p','赛事结束后使用此操作。关闭后不能恢复本届证件的上传和查看，系统会清理已收集的学生证照片。');
   const confirm=field(form,'我确认赛事已结束，立即关闭证件收集及查看，并启动删除。','checkbox');
   confirm.required=true;
   const button=add(form,'button','关闭并启动删除');button.type='submit';button.className='danger';button.disabled=true;
   confirm.onchange=()=>{button.disabled=!confirm.checked;};
   form.onsubmit=async event=>{
    event.preventDefault();
    if(button.disabled||!confirm.checked)return;
    button.disabled=true;confirm.disabled=true;
    let result;
    try{
     result=await api(endpoint,{confirmed:true});
     if(result?.closed!==true)throw new Error();
    }catch{
     if(!section.isConnected)return;
     paint();message('未能确认是否已关闭。请先重新读取状态，再决定下一步。');refresh();return;
    }
    if(section.isConnected){
     paint();
     message(result.cleanup==='started'?'已关闭收集及查看，清理已启动。':'已关闭收集及查看，正在等待清理。');
     await load(result);
    }
   };
  }
  return load();
 }
 async function schedulePolicyPanel(view,api,showError,openMatchDraft){
  const section=add(view,'section');section.className='panel';add(section,'h2',L('赛程编排配置','Scheduling configuration'));
  const finish=window.pkcInitialLoading?.(section,'正在读取赛程配置…','Loading scheduling configuration…')||(()=>{});let value;try{value=await api('/api/event/schedule-policy');if(!Number.isInteger(value?.revision)||!Array.isArray(value.breaks)||!Array.isArray(value.teams))throw Error('invalid schedule policy');}catch(error){if(section.isConnected)add(section,'p',L('赛程配置暂不可用。','Scheduling configuration is unavailable.'));return;}finally{finish();}
  if(!section.isConnected)return;
  const f=add(section,'form');
  const start=field(f,L('开赛日期（香港）','Season start (Hong Kong)'),'date',value.start_day);start.required=true;
  const end=field(f,L('硬性结束日期（可留空）','Hard end date (optional)'),'date',value.end_day||'');
  const bd=add(f,'label',L('休赛期（每行起止日期，以空格分隔，含首尾）','Breaks (one start/end date pair per line, inclusive)'));bd.className='field';
  const breaks=add(bd,'textarea');breaks.value=value.breaks.map(x=>x.start+' '+x.end).join('\n');
  const duration=[3,5,7].map(n=>{const input=field(f,'BO'+n+L(' 预留分钟',' reservation minutes'),'number',value['bo'+n+'_minutes']);input.min=15;input.max=720;input.required=true;return input;});
  const label=add(f,'label',L('赛制（须经主席明确定案）','Format (chair must explicitly choose)'));label.className='field';
  const select=add(label,'select');for(const [key,zh,en] of [['unconfirmed','未定','Unconfirmed'],['groups','小组赛','Groups'],['swiss','瑞士轮','Swiss'],['knockout','淘汰赛','Knockout'],['custom','自定义','Custom']]){const opt=add(select,'option',L(zh,en));opt.value=key;}select.value=value.format;
  add(f,'p',L('修改配置不会改写已有比赛、已发布快照或历史赛果；新建、编辑、发布及约时将按本配置检查。','Changes do not rewrite matches, released snapshots or historical results. New edits, releases and polls use these checks.'));
  const ack=field(f,L('确认保存本届赛程配置','Confirm scheduling configuration'),'checkbox');ack.required=true;
  submit(f,L('保存赛程配置','Save scheduling configuration'),()=>({action:'save',confirmed:ack.checked,revision:value.revision,start_day:start.value,end_day:end.value||null,breaks:breaks.value.split(/\r?\n/).filter(x=>x.trim()).map(s=>{const [a,b,...rest]=s.trim().split(/\s+/);return {start:a,end:rest.length?null:b};}),bo3_minutes:Number(duration[0].value),bo5_minutes:Number(duration[1].value),bo7_minutes:Number(duration[2].value),format:select.value}),async payload=>{try{await api('/api/event/schedule-policy',payload);if(section.isConnected){section.replaceChildren();section.remove();await schedulePolicyPanel(view,api,showError,openMatchDraft);}}catch(error){if(section.isConnected)showError(error);}});
  const teams=value.teams||[];
  if(value.format==='groups'&&teams.length>=2){
   const draft=add(section,'form');add(draft,'h3',L('组内单循环 BO3 对阵草案','Group round-robin BO3 preview'));
   add(draft,'p',L('为每支队伍明确选择小组编号（1–10）。留空不参与草案；生成不创建场次、不发布、不自动晋级。','Assign each team to a group (1–10), or leave it blank. Preview only; no matches, releases or progression are created.'));
   const choices=teams.map(t=>field(draft,t.name,'number'));choices.forEach(i=>{i.min=1;i.max=10;});
   const confirm=field(draft,L('确认分组草案','Confirm grouping draft'),'checkbox');confirm.required=true;
   const results=add(section,'div');
   submit(draft,L('生成对阵草案','Preview fixtures'),()=>{const groups=new Map();choices.forEach((input,i)=>{if(input.value){const key=Number(input.value);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(teams[i].id);}});return {action:'draft',confirmed:confirm.checked,revision:value.revision,groups:[...groups.entries()].sort((a,b)=>a[0]-b[0]).map(([group,team_ids])=>({group,team_ids}))};},async payload=>{try{const r=await api('/api/event/schedule-policy',payload);if(!results.isConnected)return;results.replaceChildren();for(const row of r.fixtures){const names=id=>teams.find(t=>t.id===id)?.name||'';const item=add(results,'p',L('小组 ','Group ')+row.group+L(' · 轮次 ',' · Round ')+row.round+' · '+names(row.team_a)+' vs '+names(row.team_b)+' · BO3');if(openMatchDraft){const b=add(item,'button',L('为本场排期','Schedule this fixture'));b.type='button';b.onclick=()=>openMatchDraft({...row,stage:L('小组 ','Group ')+row.group});}}}catch(error){if(results.isConnected)showError(error);}});
  }else add(section,'p',L('正式赛制未确定或不是小组单循环时，请使用赛程管理逐场建立草案；不自动抽签或推进。','Use manual fixture drafts until the format is confirmed or for non-group formats. No automatic drawing or advancement.'));
 }
 // Weekly team submissions are independent of the per-match poll. A missing
 // backend response is not a missing team response. Never synthesize slots,
 // penalties, or fixture drafts from weekly availability.
 const weeklyPath='/api/event/weekly-availability';
 const weeklyMain='https://pkc.example.invalid/season2027/my-registration#weekly-availability';
 const weeklyDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 const weeklyTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
 const weeklyInterval=v=>v&&typeof v==='object'&&weeklyTime(v.start)&&weeklyTime(v.end)&&Date.parse(v.start)<Date.parse(v.end);
 const weeklyStatuses={missing:['未提交','Not submitted'],submitted:['已提交','Submitted'],closed_missing:['截止仍未提交','Missing at deadline'],needs_review:['政策变更，需复核','Policy changed; review required']};
 function weeklyValid(v){
  return v&&typeof v.policy_synced==='boolean'&&v.policy&&Number.isSafeInteger(v.policy.revision)&&weeklyDate(v.policy.start_day)&&
   (v.policy.end_day==null||weeklyDate(v.policy.end_day))&&(v.policy.effective_end_day==null||weeklyDate(v.policy.effective_end_day))&&Array.isArray(v.policy.breaks)&&v.policy.breaks.every(b=>weeklyDate(b?.start)&&weeklyDate(b?.end))&&
   Array.isArray(v.weeks)&&v.weeks.length<=60&&new Set(v.weeks.map(w=>w?.week_start)).size===v.weeks.length&&
   v.weeks.every(w=>w&&weeklyDate(w.week_start)&&weeklyTime(w.deadline)&&typeof w.first==='boolean'&&Array.isArray(w.available_days)&&w.available_days.every(weeklyDate)&&Array.isArray(w.teams)&&w.teams.length<=1000&&
    w.teams.every(t=>t&&typeof t.team_name==='string'&&typeof t.team_id==='string'&&typeof t.accepted==='boolean'&&Object.hasOwn(weeklyStatuses,t.status)&&[null,'ranges','all','none'].includes(t.mode)&&
     (t.note==null||typeof t.note==='string')&&(t.submitted_at==null||weeklyTime(t.submitted_at))&&(t.intervals==null?t.mode!=='ranges':Array.isArray(t.intervals)&&t.intervals.every(weeklyInterval))));
 }
 const weeklyText=(root,tag,zh,en,klass)=>{const el=bind(add(root,tag),()=>L(zh,en));if(klass)el.className=klass;return el;};
 const weeklyFormatDay=v=>window.pkcLanguage?.get()==='en'?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Hong_Kong',month:'short',day:'numeric',year:'numeric'}).format(new Date(v+'T00:00:00+08:00')):v;
 // The server owns slot validity. Render its explicit timestamps in Hong Kong
 // time; a same-day slot ending at midnight is conventionally labelled 24:00.
 const weeklyClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 function weeklyIntervalLabel(interval){
  const parts=value=>Object.fromEntries(weeklyClock.formatToParts(new Date(value)).map(p=>[p.type,p.value]));
  const start=parts(interval.start),end=parts(interval.end),day=p=>p.year+'-'+p.month+'-'+p.day,time=p=>p.hour+':'+p.minute;
  const starts=day(start),ends=day(end);
  if(starts===ends)return weeklyFormatDay(starts)+' '+time(start)+' – '+time(end);
  if(time(end)==='00:00'&&Date.parse(interval.end)-Date.parse(interval.start)<=86400000&&Date.parse(ends+'T00:00:00+08:00')-Date.parse(starts+'T00:00:00+08:00')===86400000)
   return weeklyFormatDay(starts)+' '+time(start)+' – 24:00';
  return weeklyFormatDay(starts)+' '+time(start)+' – '+weeklyFormatDay(ends)+' '+time(end);
 }
 function weeklyCaptainPanel(view,role){
  const section=add(view,'section');section.className='panel weekly-availability';
  weeklyText(section,'h2','队伍每周可用时间','Weekly team availability');
  const link=weeklyText(section,'a',role==='captain'?'前往队内投票及正式提交':'前往队内投票',role==='captain'?'Vote and submit team availability':'Vote on team availability','weekly-main-link player-primary-link');link.href=weeklyMain;
  weeklyText(section,'p',role==='captain'?'队长与队员均可在队内选择可赛时段。请核对备注，汇总后提交组委会。':'队员可在队内选择可赛时段、填写备注，由队长汇总提交。',role==='captain'?'Vote with your team, review notes and submit the agreed times to the committee.':'Choose your times and add a note. Your captain submits the team’s choices.','help player-weekly-detail');
  weeklyText(section,'p','首周在报名截止前提交；其他各周原则上至少提前两周，获确认的例外以各周实际截止为准。截止后如需修改，请联系组委会。','First week: before registration closes. Later weeks generally require at least two weeks’ notice; approved exceptions follow the displayed weekly deadlines. Contact the committee for changes after the deadline.','help');
 }
 function weeklyAvailabilityPanel(view,api,notify,showError){
  const section=add(view,'section');section.className='panel weekly-availability';
  let selected='',busy=false,firstLoad=true;
  function heading(){section.replaceChildren();weeklyText(section,'h2','队伍每周可用时间','Weekly team availability');weeklyText(section,'p','首周在报名截止前提交；其他各周原则上至少提前两周，获确认的例外以各周实际截止为准。仅显示队长最终提交的时段与备注，不显示个人投票或队内备注。每格两小时：周一至周五 18:00–24:00，周末 08:00–24:00（香港时间）。供组委会人工排期参考，不自动排赛、不因缺报自动判罚。','First week: submit by the registration deadline. Later weeks generally require at least two weeks’ notice; approved exceptions follow the displayed weekly deadlines. Only the captain’s final slots and note are shown, not individual votes or internal notes. Two-hour slots: weekdays 18:00–24:00, weekends 08:00–24:00 (Hong Kong time). This is for committee scheduling, not automatic fixtures or penalties.','help');}
  function counts(week){return {submitted:week.teams.filter(t=>t.status==='submitted').length,missing:week.teams.filter(t=>['missing','closed_missing'].includes(t.status)).length,review:week.teams.filter(t=>t.status==='needs_review').length};}
  function paint(value){if(!section.isConnected)return;heading();
   const policy=value.policy,policyLine=bind(add(section,'p'),()=>L('排期政策版本 ','Scheduling policy revision ')+policy.revision+' · '+weeklyFormatDay(policy.start_day)+' '+L('至','to')+' '+(policy.effective_end_day||policy.end_day?weeklyFormatDay(policy.effective_end_day||policy.end_day):L('结束日尚未确认','end date unconfirmed')));
   policyLine.className='meta';
   const state=weeklyText(section,'p',value.policy_synced?'周度政策已同步。':'当前 OA 排期政策尚未同步。旧提交资料须按组委会人工核对，不视为新政策下已确认。',value.policy_synced?'Weekly policy is synchronized.':'The current OA policy is not synchronized. Prior submissions require committee review, not automatic confirmation under the new policy.');state.setAttribute('role','status');if(!value.policy_synced)state.className='help';
   const tools=add(section,'div');tools.className='row';
   const refresh=weeklyText(tools,'button','刷新周度状态','Refresh weekly status');refresh.type='button';refresh.onclick=()=>load();
   const form=add(section,'form');form.className='weekly-sync';
   const confirm=field(form,L('确认同步已保存的周度排期政策（不会自动排赛）','Confirm syncing the saved weekly policy (no automatic scheduling)'),'checkbox');confirm.required=true;bind(confirm.parentElement.querySelector('span'),()=>L('确认同步已保存的周度排期政策（不会自动排赛）','Confirm syncing the saved weekly policy (no automatic scheduling)'));
   const sync=weeklyText(form,'button','同步周度可赛政策','Sync availability policy');sync.type='submit';sync.disabled=true;
   confirm.onchange=()=>{sync.disabled=!confirm.checked||busy;};
   form.onsubmit=async event=>{event.preventDefault();if(busy||!confirm.checked)return;busy=true;sync.disabled=true;refresh.disabled=true;confirm.disabled=true;
    try{const updated=await api(weeklyPath,{action:'sync',confirmed:true});if(!weeklyValid(updated))throw new Error('invalid weekly policy');if(section.isConnected){paint(updated);notify(L('周度政策已同步。','Weekly policy synchronized.'));}}
    catch(error){if(section.isConnected){heading();weeklyText(section,'p','暂时无法核实同步结果。请先重新读取状态，不要重复提交。','Unable to verify synchronization. Refresh before submitting again.','help');const retry=weeklyText(section,'button','重新读取周度状态','Reload weekly status');retry.type='button';retry.onclick=()=>load();showError(error);}}
    finally{busy=false;}
   };
   if(!value.weeks.length){weeklyText(section,'p','暂无已确认周度收集期限或队伍资料。请先核对排期及报名状态，再同步周度政策。','No confirmed weekly deadlines or teams yet. Verify scheduling and registration before syncing.','help');return;}
   const weeks=[...value.weeks].sort((a,b)=>a.week_start.localeCompare(b.week_start));
   const chosen=weeks.find(w=>w.week_start===selected)||weeks.find(w=>Date.parse(w.deadline)>Date.now())||weeks[0];
   selected=chosen.week_start;
   const l=add(section,'label');l.className='field';weeklyText(l,'span','选择周次（香港日期）','Week (Hong Kong dates)');
   const select=add(l,'select');
   const label=w=>{const n=counts(w);return weeklyFormatDay(w.week_start)+(w.first?L(' · 首周',' · First week'):'')+' · '+L('缺报 ','Missing ')+n.missing+(n.review?' · '+L('待复核 ','Review ')+n.review:'');};
   for(const w of weeks){const opt=bind(add(select,'option'),()=>label(w));opt.value=w.week_start;}select.value=selected;
   const detail=add(section,'section');detail.className='weekly-detail';
   function renderWeek(){const w=weeks.find(x=>x.week_start===selected);if(!w)return;detail.replaceChildren();
    const n=counts(w);bind(add(detail,'h3'),()=>weeklyFormatDay(w.week_start)+L(' 起始周',' week commencing')+(w.first?L('（首周）',' (first week)'):''));
    bind(add(detail,'p'),()=>L('提交截止：','Submission deadline: ')+format.format(new Date(w.deadline))+L('（香港时间）',' (Hong Kong time)')).className='meta';
    bind(add(detail,'p'),()=>Date.parse(w.deadline)>Date.now()?L('收集中','Collecting'):L('本周提交已截止','Submissions closed')).setAttribute('role','status');
    bind(add(detail,'p'),()=>L('已提交 ','Submitted ')+n.submitted+' / '+w.teams.length+' · '+L('缺报 ','Missing ')+n.missing+' · '+L('待复核 ','Review ')+n.review);
    bind(add(detail,'p'),()=>L('本周可用比赛日期：','Eligible match dates: ')+(w.available_days.length?w.available_days.map(weeklyFormatDay).join('、'):L('无可用比赛日','None'))).className='help';
    if(!w.teams.length){weeklyText(detail,'p','尚无本周收集对象。','No teams are listed for this week.','help');return;}
    const ul=add(detail,'ul');ul.className='list weekly-team-list';
    for(const t of w.teams){const li=add(ul,'li');const name=add(li,'div');add(name,'strong',t.team_name);
      if(!t.accepted)weeklyText(name,'span','报名尚未完成','Registration not yet completed','meta');
      const words=weeklyStatuses[t.status];const mark=weeklyText(name,'span',words[0],words[1],'weekly-team-status');if(['closed_missing','needs_review'].includes(t.status))mark.classList.add('weekly-attention');
      const info=add(li,'div');
      if(t.mode==='all')weeklyText(info,'p','本周全部规定时段均可赛','Available for all eligible slots this week');
      else if(t.mode==='none')weeklyText(info,'p','本周无可赛时段','No availability this week');
      else if(t.mode==='ranges'&&t.intervals?.length){const periods=add(info,'ul');periods.className='weekly-periods';for(const interval of t.intervals)bind(add(periods,'li'),()=>weeklyIntervalLabel(interval));}
      else if(t.mode==='ranges')weeklyText(info,'p','已提交时段为空，须人工核对。','Submitted intervals are empty; review manually.','help');
      else weeklyText(info,'p','未收到可赛时间。','No submission received.','help');
      if(typeof t.note==='string'&&t.note.trim()){
       const note=add(info,'div');note.className='weekly-final-note';
       weeklyText(note,'strong','队长提交的备注：','Captain’s submitted note:');
       add(note,'p',t.note).style.whiteSpace='pre-wrap';
      }
      if(t.submitted_at)bind(add(info,'small'),()=>L('提交时间：','Submitted: ')+format.format(new Date(t.submitted_at)));
      if(t.status==='needs_review')weeklyText(info,'p','旧提交保留；截止前队长可重新提交，组委会核对后再排赛。','Prior submission retained. The captain can resubmit before the deadline; review before scheduling.','help');
    }
   }
   select.onchange=()=>{selected=select.value;renderWeek();};renderWeek();
  }
  async function load(){if(busy||!section.isConnected)return;busy=true;heading();const finish=firstLoad?(window.pkcInitialLoading?.(section,'正在读取周度状态…','Loading weekly status…')||(()=>{})):(()=>{});if(!firstLoad)weeklyText(section,'p','正在读取周度状态…','Loading weekly status…','help');firstLoad=false;
   try{const v=await api(weeklyPath);if(!weeklyValid(v))throw new Error('invalid weekly availability');if(section.isConnected)paint(v);}
   catch(error){if(section.isConnected){heading();weeklyText(section,'p',error?.status===404?'周度队伍可用时间暂未启用。':'暂时无法读取周度状态，请稍后重试。',error?.status===404?'Weekly availability is not enabled yet.':'Weekly status is unavailable; try again.','help');const retry=weeklyText(section,'button','重新读取周度状态','Reload weekly status');retry.type='button';retry.onclick=()=>load();}}
   finally{finish();busy=false;}
  }
  return load();
 }
 const versions=row=>({match_id:row.match_id,match_version:row.match_version,release_revision:row.release_revision});
 const title=row=>[row.round,row.team_a_name+' vs '+row.team_b_name,'（'+row.code+'）'].filter(Boolean).join(' · ');
 // A response belongs to one student, one published match version and one poll.
 // Keep the working selection in this form only. A successful save must never
 // replace other matches or move a student away from an unfinished selection.
 const sameChoices=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
 function validReply(row){
  return Number.isSafeInteger(row?.reply_revision)&&row.reply_revision>=0&&
   Array.isArray(row.slots)&&row.slots.length>0&&row.slots.length<=12&&
   Array.isArray(row.choices)&&(row.reply_revision>0||!row.choices.length)&&
   new Set(row.choices).size===row.choices.length&&row.choices.every(n=>Number.isInteger(n)&&n>=0&&n<row.slots.length);
 }
 function playerReply(form,row,api,showError){
  const path='/api/event/availability';
  bind(add(form,'p'),()=>L('反馈截止（香港时间） ','Response deadline (Hong Kong time) ')+format.format(new Date(row.deadline)));
  const status=add(form,'p');status.setAttribute('role','status');
  const message=(zh,en,warn=false)=>{
   status.className='player-status'+(warn?' player-status-warning':'');
   bind(status,()=>L(zh,en));
  };
  if(!validReply(row)){message('暂时无法核对本场记录，请重新进入。','Reopen this poll to check its current status.',true);return;}
  let rev=row.reply_revision,saved=[...row.choices].sort((a,b)=>a-b),busy=false;
  weeklyText(form,'p','可多选。不选时段并保存，表示均不可赛。','Choose all times that work. Save with no times selected if none work.');
  const boxes=row.slots.map((slot,i)=>{
   const input=field(form,'','checkbox',saved.includes(i));
   bind(input.parentElement.querySelector('span'),()=>format.format(new Date(slot)));
   return input;
  });
  const selection=()=>boxes.flatMap((input,i)=>input.checked?[i]:[]);
  // Keep live feedback beside the action, including on 12-slot phone layouts.
  form.append(status);
  const save=add(form,'button');save.type='submit';save.className='primary';
  const check=weeklyText(form,'button','核对已保存记录','Check saved response');check.type='button';check.hidden=true;
  const restore=weeklyText(form,'button','查看并恢复已存选择','Restore saved choices');restore.type='button';restore.hidden=true;
  function editing(){
   const dirty=!sameChoices(selection(),saved),done=rev>0&&!dirty;
   save.classList.toggle('reply-saved',done);
   if(done)save.setAttribute('aria-disabled','true');else save.removeAttribute('aria-disabled');
   bind(save,()=>done?L('已保存','Saved'):L('保存可赛时间','Save availability'));
   if(dirty)message('尚未保存。','Unsaved changes.',true);
   else if(rev>0)message('已反馈，可在截止前修改。','Response saved. You can update before the deadline.');
   else message('尚未反馈。','Response needed.',true);
  }
  function allowEdit(){
   const focus=document.activeElement===check||document.activeElement===restore;
   check.hidden=restore.hidden=true;save.hidden=save.disabled=false;
   for(const box of boxes)box.disabled=false;
   editing();if(focus)save.focus({preventScroll:true});
  }
  function expired(){
   const focused=document.activeElement===save||document.activeElement===check;
   form.parentElement?.querySelector(':scope > .poll-complete')?.remove();
   check.hidden=restore.hidden=true;save.hidden=save.disabled=true;
   message('本场已结束或有变更，请重新进入单场约时核对。','This poll has ended or changed. Reopen match polls to check.',true);
   if(focused){status.tabIndex=-1;status.focus({preventScroll:true});status.scrollIntoView({block:'nearest'});}
  }
  function uncertain(){
   const focus=document.activeElement===save;
   save.hidden=save.disabled=true;check.hidden=false;
   message('保存未确认。请核对记录，不必重复提交。','Save unconfirmed. Check the saved response before trying again.',true);
   if(focus)check.focus({preventScroll:true});
  }
  function failed(error){
   if(!form.isConnected||error?.code==='stale_workspace')return;
   if(error?.status===401)showError(error);
   else if([403,404].includes(error?.status))expired();
   else uncertain();
  }
  editing();
  form.addEventListener('change',()=>{if(!busy&&!save.disabled)editing();});
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(busy||save.disabled||!form.isConnected)return;
   const choices=selection();
   if(rev>0&&sameChoices(choices,saved))return;
   busy=true;
   // An aria-disabled button stays focused while the in-flight guard blocks resubmission.
   save.setAttribute('aria-disabled','true');for(const box of boxes)box.disabled=true;
   message('正在保存…','Saving…');
   try{
    const receipt=await api(path,{...versions(row),action:'reply',poll_revision:row.poll_revision,reply_revision:rev,choices});
    if(!form.isConnected)return;
    if(!Number.isSafeInteger(receipt?.reply_revision)||receipt.reply_revision!==rev+1){uncertain();return;}
    rev=receipt.reply_revision;saved=choices;allowEdit();
   }catch(error){failed(error);}
   finally{busy=false;if(save.disabled)save.removeAttribute('aria-disabled');}
  });
  // A lost response may already have committed. Re-read only on request. Never
  // replay the POST or apply an index to a revised list of times.
  check.onclick=async()=>{
   if(busy||check.hidden||!form.isConnected)return;
   busy=true;check.setAttribute('aria-disabled','true');message('正在核对…','Checking…');
   try{
    const rows=await api(path);if(!form.isConnected)return;
    if(!Array.isArray(rows)){uncertain();return;}
    const matches=rows.filter(r=>r?.match_id===row.match_id);
    if(!matches.length){expired();return;}
    const current=matches[0];
    if(matches.length!==1||!validReply(current)){uncertain();return;}
    // Reply revisions restart at zero when a new poll is opened.
    if(['match_version','release_revision','poll_revision','deadline'].some(k=>row[k]!==current[k])||!sameChoices(row.slots,current.slots)){expired();return;}
    if(current.reply_revision<rev){uncertain();return;}
    const actual=[...current.choices].sort((a,b)=>a-b);
    if(current.reply_revision===rev){
     if(!sameChoices(actual,saved)){uncertain();return;}
     allowEdit();if(!rev)message('尚未保存。请核对后再提交。','Not saved. Review your selection before submitting.',true);
     return;
    }
    rev=current.reply_revision;saved=actual;
    if(sameChoices(saved,selection())){allowEdit();return;}
    const focus=document.activeElement===check;
    check.hidden=true;restore.hidden=false;
    const times=()=>saved.map(i=>format.format(new Date(row.slots[i]))).join(L('、',', '));
    status.className='player-status player-status-warning';
    bind(status,()=>L('记录已在别处更新。已保存：','Updated elsewhere. Saved: ')+(times()||L('均不可赛','No available times')));
    if(focus)restore.focus({preventScroll:true});
   }catch(error){failed(error);}
   finally{busy=false;check.removeAttribute('aria-disabled');}
  };
  restore.onclick=()=>{
   if(busy||restore.hidden||!form.isConnected)return;
   boxes.forEach((box,i)=>{box.checked=saved.includes(i);});allowEdit();
  };
 }
 window.pkcEvent = async ({view,mode,role,api,show,notify,showError,openMatchDraft,focusMatchId=null}) => {
  const head=add(view,'section');head.className='intro panel';
  add(head,'h1',({settings:'赛事设置',availability:'比赛约时',release:'发布赛程'})[mode]);
  if(mode==='availability'){if(role==='chair')void weeklyAvailabilityPanel(view,api,notify,showError);else if(['captain','member'].includes(role))weeklyCaptainPanel(view,role);}
  const playerPoll=mode==='availability'&&['captain','member'].includes(role);
  if(playerPoll){head.classList.remove('panel');const section=add(view,'section');section.className='player-poll-heading';weeklyText(section,'h2','单场比赛约时','Individual match polls');}
  const finish=window.pkcInitialLoading?.(view,playerPoll?'正在读取组委会发起的候选时段…':'正在读取赛事资料…',playerPoll?'Loading match time polls…':'Loading event data…')||(()=>{});
  const path='/api/event/'+mode;
  const send=async body=>{
   try{await api(path,body);if(view.isConnected){const shown=await show('event-'+mode,mode==='release'?{matchId:body.match_id}:{});if(shown!==false)notify('已保存。');}}
   catch(error){if(view.isConnected)showError(error);}
  };
  try{
   const value=await api(path);
   if(!view.isConnected)return;
   if(playerPoll&&!Array.isArray(value))throw Error(L('比赛约时状态暂不可核实。','Match availability is unavailable.'));finish();
   if(mode==='settings'){
    const f=add(view,'form');f.className='panel';add(f,'h2','2027 春季赛');
    const actual=add(f,'p');actual.dataset.registrationStatus='';actual.setAttribute('role','status');bind(actual,()=>registrationStatus(value));
    const saved=add(f,'p');saved.className='help';bind(saved,()=>L('当前已保存的报名开关：','Saved registration switch: ')+(value.registration_enabled===true?L('开启','On'):value.registration_enabled===false?L('关闭','Off'):L('尚未确认','Unconfirmed'))+L('。修改后须确认并保存；开关开启不代表一定可以报名。','. Confirm and save any change; an enabled switch does not guarantee that registration is available.'));
    const open=field(f,'开启正式报名','checkbox',value.registration_enabled);open.disabled=!value.intake_ready&&!value.registration_enabled;
    if(value.intake_ready===false)add(f,'p','资格核验尚未接通，暂不能开报。');else if(value.intake_ready!==true)bind(add(f,'p'),()=>L('资格核验状态尚未确认。','Eligibility review status is unconfirmed.'));
    const closes=field(f,'截止（香港时间）','datetime-local',dateInput(value.closes_at));closes.required=true;
    const capacity=field(f,'成功报名队伍上限','number',value.capacity);capacity.min=1;capacity.max=20;capacity.required=true;
    const announcementLabel=add(f,'label','公开公告');announcementLabel.className='field';
    const announcement=add(announcementLabel,'textarea');announcement.maxLength=800;announcement.value=value.announcement||'';
    const schedule=field(f,'主站展示已发布场次','checkbox',value.schedule_public);
    const preview=field(f,'显示赛事规程','checkbox',value.rules==='preview');
    add(f,'p',value.archived?'本届赛季已归档；本页不可恢复。':'本届赛季未归档。赛季收官需独立核对，不在报名设置中直接归档。');
    if(value.archived){open.disabled=true;open.checked=false;schedule.disabled=true;schedule.checked=false;}
    const ack=field(f,'我已核对本次设置及官网显示内容','checkbox');ack.required=true;
    submit(f,'保存设置',()=>({confirmed:ack.checked,revision:value.revision,capacity:Number(capacity.value),
      closes_at:closes.value+'+08:00',announcement:announcement.value,archived:value.archived,
      registration_enabled:open.checked,schedule_public:schedule.checked,rules:preview.checked?'preview':'hidden'}),send);
    if(role==='chair'){const jump=weeklyText(view,'button','查看队伍每周可用时间','View weekly team availability');jump.type='button';jump.onclick=()=>show('event-availability');await schedulePolicyPanel(view,api,showError,openMatchDraft);await cardEndPanel(view,api);}
    return;
   }
   if(!value.length){if(playerPoll){weeklyText(view,'p','暂无单场约时待反馈。组委会发起后将在这里显示候选时段。','No individual match polls need a response. Committee polls will appear here.','player-empty');return;}add(view,'p',mode==='release'?'暂无可发布的本届场次。先完成正式报名并在赛程管理建立草案。':role==='chair'||role==='admin'?'暂无可约时场次。请先建立未发布且未开赛的排期草案。':'暂无待反馈的比赛约时。组委会发起后，会在此显示候选时段与截止时间。');return;}
   // Releases keep their own stable chronological order within action groups. Never infer permission from display status.
   const pending=mode==='release'?value.filter(r=>r.can_publish&&!r.can_withdraw):[];
   // Keep the server's deadline order within each group. Notices contain no public match ID.
   const unanswered=playerPoll?value.filter(r=>r.reply_revision===0):[];
   const ordered=playerPoll?[...unanswered,...value.filter(r=>r.reply_revision!==0)]:
    mode==='release'?[...pending,...value.filter(r=>!pending.includes(r))]:value;
   if(playerPoll&&!unanswered.length&&value.every(r=>validReply(r)&&r.reply_revision>0)){
    weeklyText(view,'p','本页场次均已反馈，截止前可修改。','All polls on this page have a response. You can edit before each deadline.','player-status poll-complete');
   }
   let focusHeading=null;
   if(mode==='release')bind(add(view,'p'),()=>L('待发布 '+pending.length+' 场 · 共 '+value.length+' 场','Ready to publish: '+pending.length+' · '+value.length+' total'));
   if(mode==='release'&&focusMatchId&&!value.some(r=>r.match_id===focusMatchId)){const note=add(view,'p');bind(note,()=>L('所选场次当前不在可发布列表，请返回赛程管理核对。','The selected fixture is not available here. Check the schedule first.'));note.setAttribute('role','status');}
   for(const row of ordered){
    const f=add(view,'form');f.className='panel';const heading=add(f,'h2',title(row));
    if(mode==='release'&&row.match_id===focusMatchId){focusHeading=heading;heading.tabIndex=-1;}

    if(mode==='release'){
     bind(add(f,'p'),()=>L('香港时间 ','Hong Kong time ')+format.format(new Date(row.scheduled_at))+L(' · 裁判 ',' · Referee ')+row.referee_name);
     add(f,'p',row.main_visible?'已正式发布，主站与工作台均可查看。':row.released?'工作台已发布，主站展示尚未开启。':'当前版本尚未发布。');
     if(!row.can_publish&&!row.can_withdraw)continue;
     const publishing=row.can_publish&&!row.can_withdraw;
     const ack=field(f,publishing?'我确认公开本场时间和岗位昵称，并同步启用工作台本场办理':'我确认从主站撤回本场','checkbox');ack.required=true;
     submit(f,publishing?'发布场次':'撤回场次',()=>({...versions(row),action:publishing?'publish':'withdraw',confirmed:ack.checked}),send);
     continue;
    }
    if(role==='chair'||role==='admin'){
     if(row.deadline){
      bind(add(f,'p'),()=>L(row.collecting?'收集中':row.closed?'已提前结束':'已到截止时间',row.collecting?'Collecting':row.closed?'Closed early':'Deadline passed')+' · '+format.format(new Date(row.deadline))+L('（香港时间）',' (Hong Kong time)'));
      const stats=row.stats;
      if(stats){
       bind(add(f,'p'),()=>row.team_a_name+L(' 已反馈 ',' responded: ')+stats.a.total+L(' 人 · ',' · ')+row.team_b_name+L(' 已反馈 ',' responded: ')+stats.b.total+L(' 人',''));
       add(f,'p','人数仅为已反馈选手选择该时段的人数，未反馈不代表不可赛。约时结果不会自动确定赛程。');
       const table=add(f,'table');table.className='event-availability-table';
       const head=add(add(table,'thead'),'tr');
       for(const [index,label] of ['候选时间（香港时间）',row.team_a_name,row.team_b_name].entries()){const cell=add(head,'th',label);cell.scope='col';if(index>0)cell.dataset.userContent='';}
       const body=add(table,'tbody');
       for(const [index,slot] of row.slots.entries()){
        const tr=add(body,'tr');bind(add(tr,'th'),()=>format.format(new Date(slot))).scope='row';
        bind(add(tr,'td'),()=>stats.a.total?stats.a.counts[index]+' / '+stats.a.total:L('未反馈','No response'));
        bind(add(tr,'td'),()=>stats.b.total?stats.b.counts[index]+' / '+stats.b.total:L('未反馈','No response'));
       }
      }
     }
     if(row.collecting){
      const confirm=field(f,'确认结束本轮收集（保留已有反馈）','checkbox');confirm.required=true;
      submit(f,'结束收集',()=>({...versions(row),action:'close',poll_revision:row.poll_revision,confirmed:confirm.checked}),send);
      add(f,'p','发布正式赛程也会结束收集。');
      continue;
     }
     const deadline=field(f,'反馈截止（香港时间）','datetime-local');deadline.required=true;
     const slots=[field(f,'候选时段（香港时间）','datetime-local')];slots[0].required=true;
     const more=add(f,'button','添加候选时段');more.type='button';
     more.onclick=()=>{if(slots.length<12){const next=field(f,'候选时段（香港时间）','datetime-local');slots.push(next);more.before(next.parentElement);next.focus();}};
     const restart=row.poll_revision>0?field(f,'确认发起新一轮收集（上一轮反馈留存）','checkbox'):null;if(restart)restart.required=true;
     submit(f,row.poll_revision>0?'发起新一轮':'发起收集',()=>({...versions(row),action:'open',poll_revision:row.poll_revision,confirmed:restart?.checked===true,deadline:deadline.value+'+08:00',
      slots:slots.filter(input=>input.value).map(input=>input.value+'+08:00')}),send);
    }else if(playerPoll)playerReply(f,row,api,showError);
   }
   if(focusHeading)requestAnimationFrame(()=>{if(view.isConnected&&focusHeading.isConnected){focusHeading.focus({preventScroll:true});focusHeading.scrollIntoView({block:'center',behavior:'instant'});}});
  }catch(error){if(view.isConnected){if(!playerPoll||error?.status===401)showError(error);else{const p=weeklyText(view,'p','暂时无法读取单场比赛约时，暂无结果不代表没有待办。','Match polls are unavailable; this does not mean there are no tasks.','help');p.setAttribute('role','alert');const retry=weeklyText(view,'button','重新读取单场约时','Retry match polls');retry.type='button';retry.onclick=()=>show('event-availability');}}}finally{finish();}
 };
})();
