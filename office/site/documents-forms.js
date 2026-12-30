// Only the loopback fixture adds the preview marker. No storage of form data.
(() => {
 if(location.hostname!=='127.0.0.1'||!document.querySelector('meta[name=pkc-local-office]'))return
 const required={
  availability:'双周收集期 截止时间 本队可赛时段',report:'约定开赛时间 比赛形式 比赛房间',
  reschedule:'原开赛时间 拟开赛时间 改期理由',forfeit:'锁定开赛时间 弃权理由 预计判负比分与赛季累计',
  forfeit_ruling:'等待开始时间 等待结束时间 裁决请求 签到与联络记录',appeal:'争议类别 事发时间 适用条款 事实与诉求',
  withdrawal:'退赛原因 当前赛段及排名锁定情况 受影响场次',captain_change:'办理通道 交接或联署事由 原队长 候选人 拟生效场次',
  schedule_notice:'轮次与形式 开赛时间 场地及房间',case_notice:'关联原案编号 通知类别 请求与依据 后续期限',
  decision:'关联原案编号 事实与依据 处理结果',result_notice:'公布比分',rules_notice:'规程版本 批准人 修订内容或裁定理由 生效时间',
  briefing:'宣读人 宣读时间 指定房间 稿件版本',checkin:'指定房间 双方实际到场时间 身份核验结果 双方上场名单',
  violation:'事件及事实 适用条款 累计档位 处置对象及执行起止',duty:'日期 值班人员与班次 事件、条款及处理结果 逐局双方五人名单与替补'
 }
 const tips={
  事实与诉求:'按发生顺序写清第几局、当时的情况，以及希望复核什么。',
  事发时间:'填实际发生时间，按香港时间记录。',适用条款:'填写规程条款号，例如 8.1.3。',
  拟开赛时间:'选未来七天范围内的整点或半点，以原赛程为准。',改期理由:'说明无法按时参赛的原因和双方沟通情况。',
  实际确认人:'由登录身份自动带入，签署后才正式确认。',比赛房间:'填写指定房间的代号，不写密码。',
  等待开始时间:'以值班记录为准。',锁定开赛时间:'按赛程带入',原开赛时间:'按赛程带入',
  事件及事实:'按时间顺序描述经过，不填真实姓名或证件信息。',小局结束时间:'以该局实际结束时间为准。',
  公布比分:'按对阵顺序填写，例如 2:1。',须补正材料:'逐项列出缺少的材料和补交方式。',
  退赛原因:'写明原因和队内沟通情况。',后续期限:'明确起算事件与截止时间。',
  双方上场名单:'仅使用本场选手代号。',拟生效场次:'选择正式赛程中的场次。',关联原案编号:'仅列出有权查看的本场已提交申诉。'
 }
 const related={'正式改期':['reschedule'],'判罚异议':['violation','decision'],'赛果异议':['result_notice'],'弃权':['forfeit','forfeit_ruling']}
 let dirty=false,busy=false,focus=null
 const reset=()=>{dirty=false;focus=null}
 function leave(){
  if(busy)return false
  if(!dirty)return true
  if(!confirm('还有未保存的内容。离开会丢失这次填写，确定离开吗？')){focus?.focus();return false}
  reset();return true
 }
 document.addEventListener('input',e=>{
  const i=e.target
  if(!i.closest('#content')||i.type==='search'||i.matches('[data-switch]')||!i.closest('form,.ops article'))return
  dirty=true;focus=i;clear(i)
 })
 window.addEventListener('beforeunload',e=>{if(dirty||busy){e.preventDefault();e.returnValue=true}})
 document.addEventListener('click',e=>{
  if(busy&&!e.target.closest('dialog.attest')&&e.target.closest('button,a')){e.preventDefault();e.stopImmediatePropagation();return}
  if(!e.target.closest('nav button:not(.more), header a, [data-leave], .finder button, .shortcut, .ops a'))return
  if(!leave()){e.preventDefault();e.stopImmediatePropagation()}
 },true)
 function clear(i){
  i.removeAttribute('aria-invalid')
  i.parentElement?.querySelector('.issue')?.remove()
 }
 function issue(i,message){
  clear(i)
  const fold=i.closest('details');if(fold)fold.open=true
  i.setAttribute('aria-invalid','true')
  const msg=el('small',message,i.parentElement);msg.className='issue';msg.role='alert'
  i.focus();return false
 }
 function mark(i,name,hint,needed){
  if(!i?.parentElement)return
  i.setAttribute('aria-label',name)
  if(needed)i.parentElement.classList.add('needed')
  if(hint){
   const h=el('small',hint,i.parentElement);h.className='hint'
   h.id='help-'+(++counter);i.setAttribute('aria-describedby',h.id)
  }
 }
 let counter=0
 function names(kind,b){
  const list=(required[kind]||'').split(' ').filter(Boolean)
  if(kind==='result_notice')list.push('赛宝或 BP 记录依据')
  if(kind==='appeal'&&related[b.争议类别])list.push('所涉正式文书编号')
  if(kind==='appeal'&&b.争议类别==='首次嘲讽')list.push('小局结束时间')
  if(kind==='case_notice'&&b.通知类别?.includes('补正'))list.push('须补正材料')
  return list
 }
 function missing(doc){
  const b=doc.body
  const result=names(doc.kind,b).filter(k=>!String(b[k]??'').trim())
  if(doc.kind==='appeal'&&b.争议类别==='首次嘲讽'&&!b.attachments?.length&&!b.restricted_attachments?.length)result.push('关键证据')
  return result
 }
 async function checkLinked(doc){
  const b=doc.body
  const id=doc.kind==='appeal'&&related[b.争议类别]?b.所涉正式文书编号:['case_notice','decision'].includes(doc.kind)?b.关联原案编号:null
  if(!id)return
  const source=await api('detail',{id})
  if(!eligible(source,doc.kind,b.争议类别,doc.match_id,doc.team_id))throw Error('关联文书已变更，请重新核对场次、送达和版本。')
  if(!b['关联版本']||Number(b['关联版本'])!==source.version)throw Error('关联文书已有新版，请修订后重新核对。')
 }
 function eligible(r,kind,category,match,team){
  if(r.match_id!==match)return false
  if(kind!=='appeal')return r.kind==='appeal'&&r.team_id===team&&['submitted','approved'].includes(r.state)
  return related[category]?.includes(r.kind)&&['approved','published','archived'].includes(r.state)&&
   (category==='赛果异议'?!!r.published_at:r.deliveries?.some(x=>x.phase==='approval'))
 }
 function assist({doc,form,kinds,title,team,match,context,body,fields,updateForm,setup,source}){
  const frame=el('div',null);frame.className='formframe'
  form.before(frame)
  const back=button(frame,'返回本场',()=>window.officeHome());back.dataset.leave=''
  const game=setup.games.find(g=>String(g.id)===match.value)
  const titleLine=el('strong',matchLabel(game),frame)
  const by=el('span','',frame)
  const at=setup.now?new Date(Date.parse(setup.now)+8*3600000).toISOString().slice(0,10):''
  by.textContent=[setup.role,at&&'香港日期 '+at,'签署时间由系统记录'].filter(Boolean).join(' · ')
  const matchContainer=match.parentElement,teamLabel=team.parentElement
  matchContainer.hidden=teamLabel.hidden=true
  const original=matchContainer.closest('details')
  if(original)original.hidden=true
  const info=el('div',null);info.className='form-info'
  form.prepend(info)
  const m=field(info,'场次','select'),t=field(info,'队伍','select')
  const needsMatch=()=>['report','reschedule','forfeit','forfeit_ruling','checkin','briefing','result_notice'].includes(kinds.value)
  function matches(){const selected=match.value;m.replaceChildren();option(m,'',needsMatch()?'请选择场次':'不关联场次');if(needsMatch())m.options[0].disabled=true;
   for(const item of setup.games){if(!context.admin&&context.team_id&&![item.team_one?.team_id,item.team_two?.team_id,item.team_one_id,item.team_two_id].includes(context.team_id)&&String(item.id)!==selected)continue;option(m,String(item.id),matchLabel(item))}m.value=selected;}
  matches()
  m.disabled=!!doc||!!source||!!(game&&setup.bound)
  if(match.value&&!m.value){option(m,match.value,'原场次（不可变更）');m.value=match.value;m.disabled=true}
  const teamMap=new Map()
  for(const g of setup.games)for(const item of [g.team_one,g.team_two])if(item?.team_id)teamMap.set(item.team_id,item.name)
  function teams(){
   t.replaceChildren();option(t,'','不指定队伍')
   const current=setup.games.find(g=>String(g.id)===match.value)
   for(const [id,label] of teamMap)if(!current||[current.team_one_id,current.team_two_id].includes(id)||team.value===id)option(t,id,label)
   if(team.value&&![...t.options].some(o=>o.value===team.value))option(t,team.value,'当前队伍')
   t.value=team.value;t.disabled=!!doc||!!source||!context.admin
  }
  teams()
  if(source){team.value=source.team_id;teams()}
  for(const [i,label] of [[m,'场次'],[t,'队伍']]){
   i.dataset.switch=''
   mark(i,label,i.disabled?'系统锁定':'已带入，可调整',false)
  }
  kinds.dataset.switch='';kinds.setAttribute('aria-label','文书类型')
  let prev=kinds.value,auto=''
  mark(title,'标题',doc?'原文标题，可修改。':'已拟好，可修改。',true)
  if(m.disabled&&t.disabled){
   const fixed=el('div',null,info)
   fixed.className='bound-summary'
   fixed.textContent='系统锁定　'+[m.selectedOptions[0]?.textContent,t.selectedOptions[0]?.textContent].filter(Boolean).join('　/　')
   m.parentElement.hidden=true;t.parentElement.hidden=true
  }
  const pair=el('div',null)
  pair.className='title-pair';info.after(pair);pair.append(kinds.parentElement,title.parentElement)
  el('p','* 发送前须填写。可先保存草稿。',info).className='legend'
  function build(){
   const k=kinds.value
   const current=setup.games.find(g=>String(g.id)===match.value)
   const code=current?.match_code||''
   content.querySelector('h2').textContent=(doc?'修订':'填写')+titleFor(k)
   if(!doc&&(!title.value||title.value===auto))title.value=auto=[code,titleFor(k)].filter(Boolean).join(' · ')
   titleLine.textContent=m.disabled&&t.disabled?'':matchLabel(current)
   const inputs=Object.fromEntries(fields())
   const mandatory=names(k,{})
   for(const [name,i] of Object.entries(inputs)){
    if(!i?.parentElement)continue
    if(!doc&&current?.scheduled_at&&['原开赛时间','锁定开赛时间'].includes(name))i.readOnly=true
    if(!doc&&name==='日期'&&at&&!i.value)i.value=at
    if(!doc&&name==='赛制'&&current?.best_of)i.value='BO'+current.best_of
    if(name==='原队长'&&context.captain_id&&i.value===context.captain_id)i.disabled=true
    if(['适用条款','关键证据编号','稿件版本','指定房间','比赛房间'].includes(name))i.rows=1
    mark(i,name,tips[name]||(i.disabled?'系统锁定':i.value&&!doc?'已带入，请核对。':''),mandatory.includes(name))
    if(i.tagName==='TEXTAREA')i.rows=2
    if(name==='拟生效场次'){
     const picker=field(i.parentElement.parentElement,'拟生效场次','select')
     i.parentElement.after(picker.parentElement);i.parentElement.hidden=true
     option(picker,'','请选择场次')
     for(const g of setup.games)if(context.admin||!context.team_id||[g.team_one?.team_id,g.team_two?.team_id].includes(context.team_id))option(picker,g.id,matchLabel(g))
     picker.value=i.value;picker.onchange=()=>{i.value=picker.value}
    }
   }
   if(k==='reschedule'){
    const more=el('details',null,body)
    el('summary','沟通记录、凭证和不可抗力补证',more)
    for(const key of ['沟通记录及凭证编号','不可抗力及补证情况','证据目录（仅填可随文书共享的信息）']){
     const i=inputs[key]
     if(i){more.append(i.parentElement);if(i.value)more.open=true}
    }
   }
   const ref=inputs['关联原案编号']||inputs['所涉正式文书编号']
   if(ref){
    const category=inputs.争议类别
    const label=category?'所涉正式文书编号':'关联原案编号'
    const picker=field(body,label,'select')
    ref.parentElement.after(picker.parentElement)
    mark(picker,label,'只列出本场可关联的当前版本。',true)
    const initial=doc?.body?.[label]||source?.id
    const originalVersion=Number(doc?.body?.['关联版本']||source?.version)
    let generation=0
    async function fill(){
     const tag=category?.value, request=++generation
     ref.parentElement.hidden=true
     picker.parentElement.hidden=!!category&&!related[tag]
     picker.replaceChildren();option(picker,'','请选择关联文书')
     if(picker.parentElement.hidden){delete ref.dataset.stale;ref.value='';delete ref.dataset.rev;delete ref.dataset.loading;return}
     ref.dataset.loading='1';picker.disabled=true;picker.options[0].textContent='正在核对可关联的版本…'
     const rows=setup.docs.filter(r=>r.match_id===match.value&&(category?related[tag]?.includes(r.kind):r.kind==='appeal'&&['submitted','approved'].includes(r.state)))
     const data=await Promise.all(rows.map(r=>api('detail',{id:r.id}).catch(()=>null)))
     if(!picker.isConnected||tag!==category?.value||generation!==request)return
     delete ref.dataset.loading;delete ref.dataset.stale
     picker.disabled=false;picker.options[0].textContent='请选择关联文书'
     ref.value='';delete ref.dataset.rev
     for(const r of data.filter(Boolean)){
      if(!category&&!team.value&&context.admin&&r.team_id&&source?.id===r.id)team.value=r.team_id
      if(!eligible(r,k,tag,match.value,team.value))continue
      option(picker,r.id,r.title+' · 第 '+r.version+' 版')
      picker.lastChild.dataset.rev=r.version
     }
     if(initial&&[...picker.options].some(o=>o.value===initial)){
      const candidate=[...picker.options].find(o=>o.value===initial)
      if(originalVersion&&Number(candidate.dataset.rev)===originalVersion){picker.value=initial;picker.onchange()}
      else{
       picker.options[0].textContent='请核对变更后的当前版本，再手动选择'
       ref.dataset.stale='1'
      }
     }else if(doc&&initial&&!category){
      ref.dataset.stale='1'
      option(picker,initial,'原关联不可用，请联系经办人员');picker.value=ref.value=initial
     }
     if(initial&&category&&doc?.body?.争议类别===tag&&!picker.value)ref.dataset.stale='1'
     if(!category&&(source||doc)){
      for(const opt of picker.options)if(opt.value&&opt.value!==initial)opt.disabled=true
      if(!picker.value&&!ref.dataset.stale)ref.dataset.stale='1'
      picker.disabled=!!picker.value
     }
     if(picker.options.length===1){
      picker.options[0].textContent='本场暂无符合条件的文书'
      if(initial&&(source||!category||doc?.body?.争议类别===tag))ref.dataset.stale='1'
     }
    }
    picker.onchange=()=>{if(picker.value)delete ref.dataset.stale;ref.value=picker.value;ref.dataset.rev=picker.selectedOptions[0]?.dataset.rev||''}
    category?.addEventListener('change',fill);fill()
   }
   if(inputs.通知类别){
    const toggle=()=>{inputs.须补正材料.parentElement.hidden=inputs.通知类别.value!=='补正通知'&&!inputs.须补正材料.value}
    inputs.通知类别.addEventListener('change',toggle);toggle()
   }
  }
  function switchTo(input,last,fn){
   if(!leave()){input.value=last;return}
   title.value=''
   for(const f of form.querySelectorAll('[type=file]'))f.value=''
   fn();updateForm();build()
  }
  kinds.onchange=()=>switchTo(kinds,prev,()=>{prev=kinds.value;matches();for(const f of form.querySelectorAll('[type=file]'))f.value=''})
  m.onchange=()=>switchTo(m,match.value,()=>{match.value=m.value;if(context.admin)team.value='';teams()})
  t.onchange=()=>switchTo(t,team.value,()=>{team.value=t.value})
  if(source)kinds.disabled=true
  build()
  form.addEventListener('focusout',e=>{
   const i=e.target
   if(i.parentElement?.classList.contains('needed')&&!i.value?.trim()&&!i.disabled&&!e.relatedTarget?.matches('button')){
    clear(i);el('small',i===title?'请填写标题':'发送前请补充这一项。',i.parentElement).className='issue'
   }
  })
  return ()=>{
   const ref=Object.fromEntries(fields())['关联原案编号']||Object.fromEntries(fields())['所涉正式文书编号']
   if(ref?.dataset.loading||ref?.dataset.stale){
    statusLine.textContent=ref.dataset.loading?'正在核对关联文书，请稍候。':'请重新选择有效的关联版本。'
    statusLine.classList.add('failure');statusLine.scrollIntoView({block:'nearest'});return false
   }
   if(!title.value.trim())return issue(title,'请填写标题')
   if(!doc&&['report','reschedule','forfeit','forfeit_ruling','checkin','briefing','result_notice'].includes(kinds.value)&&!match.value)return issue(m,'请选择场次')
   return true
  }
 }
 const declarations={
   correctEligibility:'本人确认以主席身份更正资格记录，并清空受影响阵容和双方签认。',
   correctVerification:'本人确认以本场裁判身份撤回错误的核验记录，并清空受影响阵容和双方签认。',
  permission:'本人确认以主席身份办理上述权限变更。',
  crew:'本人已核对岗位安排，确认更新本场公开昵称。',
  schedule:'本人已核对场次及香港时间，确认发布至本地赛程页。',
  sign:'本人已核对本队上场名单，确认以队长身份签认本版名单。',
  checkin:'本人已核对赛前签到记录，确认签认。本次签到不确认赛果。',
  penalty:'本人已核对事实、条款和处分范围，确认签名并提交独立复核。',
  review:'本人已独立复核本版处分记录，确认签署复核意见。',
  approve:'本人已核对复核意见，确认批准本版处分。送达另行办理。',
  recheck:'本人已复核销毁登记，确认提交上述复核结果。',
  staffVote:'本人已核对本案意见，确认提交上述表决选择。',
  ack:'本人已知悉上述内容，不代表同意处罚。',
  read:'本人已知悉本版文书内容，不代表同意。',
  document:'本人已核对以上内容，确认以本人身份签署本版本。',
  authorize:'本人已核对本版文书，确认批准并执行。',
  waive:'本人已核对不可抗力依据，确认批准免签。'
 }
 async function attest(kind,title,summary,user,valid){
  if(document.querySelector('dialog.attest'))return false
  const view=window.officeView
  const d=document.createElement('dialog')
  d.className='attest'
  d.setAttribute('aria-labelledby','attest-title')
  d.innerHTML='<h2 id="attest-title"></h2><p></p><label><input autofocus autocomplete="off" type="checkbox" required><span></span></label><footer><button type="button">取消</button><button class="primary" type="button" data-confirm disabled></button></footer>'
  d.querySelector('h2').textContent=title
  d.querySelector('p').textContent=summary
  d.querySelector('span').textContent=declarations[kind]
  const box=d.querySelector('input'),ok=d.querySelector('[data-confirm]')
  ok.textContent=({permission:'确认变更',crew:'确认更新',schedule:'确认发布',ack:'提交知悉回执',read:'提交知悉回执',sign:'签认名单',checkin:'确认签到',review:'签署复核意见',approve:'批准处分',authorize:'批准并执行',staffVote:'提交表决',recheck:'提交复核结果',waive:'批准免签'})[kind]||'确认签署'
  const cancel=()=>d.close()
  const trigger=document.activeElement
  document.body.append(d)
  try{
   const accepted=await new Promise(resolve=>{
    box.onchange=()=>{ok.disabled=!box.checked}
    d.querySelector('button').onclick=cancel
    ok.onclick=()=>{if(d.open&&box.checked&&!ok.disabled){ok.disabled=true;d.close('yes')}}
    d.onclose=()=>resolve(d.returnValue==='yes'&&box.checked)
    window.addEventListener('pagehide',cancel)
    window.addEventListener('popstate',cancel)
    d.showModal()
   })
   if(!accepted)return false
   const current=await api('context')
   if(!user||user!==current.user_id||view!==window.officeView||!valid())throw Error('身份或页面已变化，请刷新后重新核对。')
   return true
  }finally{
   window.removeEventListener('pagehide',cancel)
   window.removeEventListener('popstate',cancel)
   box.checked=false;d.remove()
   if(trigger?.isConnected)trigger.focus()
  }
 }
 window.deskForms={attest,declarations,assist,mark,issue,missing,checkLinked,leave,reset,get busy(){return busy},set busy(v){busy=v}}
})()
