// Reuses the document centre helpers, identity and same-origin RPC bridge.
(() => {
 if(!document.querySelector('meta[name="pkc-local-office"]')||location.hostname!=='127.0.0.1')return
 const nav=document.querySelector('nav')
 const banner=el('p','本机演练 · 仅限虚构资料，未正式送达，不改写赛果。',null)
 nav.before(banner)

 const side=['A','B']
 const labels={consent:'知情同意',eligibility:'资格审核',correctEligibility:'资格更正',correctVerification:'身份核验更正',delete:'销毁登记',recheck:'销毁复核',assign:'值班指派',arrive:'到场',verify:'身份核验',line:'上场名单',sign:'队长签认',brief:'八项宣读',checkin:'签到',start:'开局',pause:'暂停',resume:'恢复',finish:'局终草记',archive:'归档',record:'值班记录',penalty:'违规告知',review:'复核',approve:'批准',deliver:'双方送达',publish:'发布摘要',ack:'知悉回执',staffReport:'报告',staffAssign:'指定调查',staffNotify:'书面告知',staffStatement:'陈述',staffPropose:'提出意见',staffVote:'共同决定',staffDeliver:'告知决定',staffAppeal:'复议',staffArchive:'归档'}
 const fmt=t=>new Date(t).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong',hour12:false})
 const ask=(a,p)=>api('ops:'+a,p)
 const note=(box,text)=>el('p',text,box)
 const section=(box,title)=>{const block=el('article',null,box);el('h3',title,block);return block}
 // Guidance uses only the role and current match state already authorized by the RPC.
 function makeGuide(box,title,intro,steps,current=-1){
  const g=el('section',null,box);g.className='role-guide';g.setAttribute('aria-labelledby','role-guide-title');
  el('h3',title,g).id='role-guide-title';note(g,intro);
  const list=el('ol',null,g);
  steps.forEach(([name,desc,status],index)=>{
   const item=el('li',null,list);
   if(index===current){item.setAttribute('aria-current','step');item.classList.add('guide-current')}
   const number=el('span',String(index+1).padStart(2,'0'),item);number.className='guide-number';number.setAttribute('aria-hidden','true')
   const copy=el('div',null,item);el('strong',name,copy);if(status){const badge=el('span',status,copy);badge.className='guide-status'}
   el('p',desc,copy)
  });
  return g
 }
 function roleGuide(box,state,player,ref,admin){
  const phase=state.phase;
  if(player){
   const needs=!state.consent?.报名||!state.consent?.证件||state.eligible!=='通过';
   const ready=state.captain&&state.line&&!state.confirmed&&['准备','局间'].includes(phase);
   const stage=needs?0:!state.confirmed?1:2;
   return makeGuide(box,state.captain?'队长办理指引':'队员参赛指引','先看上方当前待办；以下是本场完整流程。',[
    ['报名与核验','在主站完成报名和学生证核验；这里查看审核结论。',needs?'待核验':'已通过'],
    [''+(state.captain?'签认名单':'等待队长签认'),state.captain?'裁判提交五人名单后，核对本队名单并勾选确认。换人后须重签。':'确认本人已核验、按时到场；名单由队长签认，不需要队员代签。',state.confirmed?'已签认':ready?'现在办理':'待名单或签认'],
    ['按时参赛与回执','查看本场时间；有告知单时在「处置与回执」查看'+(state.captain?'并确认知悉。改期或申诉用「发起文书」。':'；有问题联系队长。'),phase==='归档'?'本场已归档':'按需办理']
   ],stage)
  }
  if(ref&&admin){
   const stage=phase==='准备'?0:['局间','进行中'].includes(phase)?1:2;
   return makeGuide(box,'裁判执勤指引','本场的当前待办和操作按钮在上方，依次按阶段办理。',[
    ['赛前 · 到场与名单','核验选手，提交双方五人名单；两名队长分别签认，再宣读八项并完成签到。',stage>0?'已进入比赛阶段':'当前阶段'],
    ['赛中 · 逐局记录','按局记录开始、暂停、恢复和胜方；普通提醒与正式处分分开处理。',stage===1?'当前阶段':stage===2?'已结束':'待签到'],
    ['赛后 · 归档','完成逐局记录，处理待办处分后归档；直播候选比分须另行核对。',phase==='归档'?'已归档':stage===2?'待归档':'待完赛']
   ],stage)
  }
  if(admin&&state.who==='主席')return makeGuide(box,'主席管理指引','按上方待办处理；正式批准操作仅限主席本人。',[
   ['排期与授权','通过「赛程管理」发布场次时间、安排裁判；通过「人员与权限」授予或撤销管理员权限。','赛前'],
   ['审核与批准','在「审核与排班」处理资格或独立复核后的处分；其他申请从「文书与案件」办理。','按待办'],
   ['赛后核对与记录','通过「直播赛果核对」核查候选比分，确认一致后仍走正式赛果录入流程。','赛后']
  ]);
  if(admin)return makeGuide(box,'管理员办理指引','先处理上方待办；具体操作取决于本场授权。',[
   ['查看所辖场次','先核对当前场次及值班安排，按「审核与排班」核查参赛资格。','赛前'],
   ['独立经办或复核','受理申请、补正材料及告知单；不得代替主席批准或自己复核自己的记录。','按待办'],
   ['跟进签认与归档','查看本场记录及文书状态，待授权人员完成批准和送达后跟进归档。','赛后']
  ]);
  return makeGuide(box,'当前身份办理指引','此账号没有管理员授权，只能办理本人获授权的事项。',[
   ['确认身份','请确认登录账号是否正确。','先核对'],
   ['查阅获授权文书','打开文书目录，仅显示有权查看的资料。','按权限'],
   ['需要帮助','如应获本场授权，请联系主席或组委会。','按需']
  ]);
 }
 const viewHints={line:'先登记到场并核验选手，再提交五人名单。更正或换人会撤销双方签认。',brief:'逐项核对并宣读八项内容；确认双方队长签认后才能签到。',admin:'处理本场资格、复核和待批准事项。先核对对象和当前文书版本。',cases:'请选择与当前场次关联的案件，按受理、补正、审核和送达顺序办理。',privacy:'这里显示资格和核验结论；报名、证件提交及个人资料在赛事主站办理。',receipt:'查看已送达告知单及知悉情况。确认知悉不代表同意处分。',penalty:'填写脱敏事实、条款与处理范围，提交独立复核后再由主席批准。',record:'记录普通提醒或现场异常；普通提醒不计入处分。',staff:'仅处理已获授权的纪律事项；涉事及已回避人员不得参与审核。',games:'按时间查看已登记的小局；这里的比分不是正式赛果。'};

 const pick=(box,title,items)=>{const input=field(box,title,'select');option(input,'','请选择');window.deskForms.mark(input,title,'',true);for(const item of items)option(input,item,item);return input}
 function check(box,title){
  const l=el('label',null,box);l.className='check'
  const input=el('input',null,l);input.type='checkbox';el('span',title,l);return input
 }
 function history(box,rows){
  const fold=el('details',null,box)
  el('summary','签署与办理历史 · '+rows.length,fold)
  for(const [rev,time,tag,a,data] of [...rows].reverse())note(fold,'#'+rev+' · '+fmt(time)+' · '+tag+' · '+labels[a]+'　'+Object.values(data).join(' / '))
  return fold
 }
 let timer
 function clock(box,state){
  const delta=Date.parse(state.now)-Date.now()
  const line=note(box,'')
  const tick=()=>{
   if(!line.isConnected){clearInterval(timer);return}
   const now=Date.now()+delta
   const times=side.map(key=>{
    const arrived=state.arrived?.[key]
    const seconds=Math.max(0,((arrived?Date.parse(arrived):now)-Date.parse(state.kickoff))/1000);const n=Math.floor(seconds)
    return key+' 队 '+(arrived?fmt(arrived):'未到')+' · '+Math.floor(n/60)+'分'+n%60+'秒 · '+(n>=1800?'核查弃权条件':n>=900?'首局扣 5 Ban':seconds>300?'超时，普通改期关闭':'未达处罚档')
   })
   if(state.pause){const sec=Math.floor((now-Date.parse(state.pause.at))/1000);times.push('暂停 '+sec+' 秒'+(sec>300?' · 核查超时':''))}
   line.textContent=times.join('\n')
  }
  tick();timer=setInterval(tick,1000)
 }
 function work(box,state,send,view,preset){
  const ref=state.who===state.ref
  if(view==='clock'){
  const timing=section(box,'现场时间卡 · 香港时间')
  note(timing,'锁定 '+fmt(state.kickoff)+' · 值班 '+state.ref+' · 档位仅供核对')
  clock(timing,state);return
  }
  if(view==='line')
  for(const team of side){
   const group=section(box,team+' 队 · '+(state.signed.includes(team)?'已签认':'待签认'))
   if(!state.arrived[team]&&ref&&state.phase==='准备')send(group,'登记到场','arrive',()=>({side:team}))
   const list=state.lines[team]||[]
   note(group,'上场名单　'+(list.join(' / ')||'待核对'))
   if(!ref||!['准备','局间'].includes(state.phase))continue
   const roster=el('details',null,group)
   el('summary',list.length?'变更上场名单与替补':'逐人核验与选择五人',roster)
   roster.open=!list.length&&!!state.arrived[team]
   const method=pick(roster,'私下核验方式',['私密Zoom','线下正本'])
   const checks=[]
   for(const player of state.roster.filter(r=>r.startsWith(team))){
    const row=el('div',null,roster);row.className='ops-row'
    const ok=state.checked[player]==='本人及赛宝一致'
    if(ok){const c=check(row,player+' · 已核验');c.checked=list.includes(player);checks.push([player,c]);
      const correction=el('details',null,row);el('summary','更正本场身份核验',correction)
      const reason=field(correction,'更正原因（必填）');window.deskForms.mark(reason,'更正原因（必填）','仅填写脱敏更正原因',true)
      send(correction,'撤回已通过核验','correctVerification',()=>({player,kind:method.value,reason:reason.value,confirmed:'确认更正'}))
     }
    else {
     note(row,player+' · '+(state.checked[player]||state.eligible[player]||'资格待审'))
     if(state.eligible[player]==='通过'&&state.arrived[team])for(const value of ['本人及赛宝一致','未通过'])send(row,value,'verify',()=>({player,kind:method.value,value}))
    }
   }
   if(checks.length>=5){
    const changed=state.phase==='局间'?check(roster,'已通知替补轮换'):null
    send(roster,changed?'更新名单并重签':'提交五人名单','line',()=>{
     const line=checks.filter(([,c])=>c.checked).map(([key])=>key)
     if(line.length!==5||changed&&!changed.checked)throw Error('请选择五人并确认换人通知')
     return {side:team,line,...(changed?{value:'已通知换人'}:{})}
    })
   }
  }
  if(view==='brief'&&ref&&state.phase==='准备'&&state.signed.length===2){
   const g=section(box,'宣读与签到 · BO'+state.bo)
   if(!state.brief){
    const kind=pick(g,'巅峰对决',['无巅峰','末局巅峰'])
    const room=pick(g,'指定房间',['线上房间已核对','线下场地已核对'])
    const basis=field(g,'适用判罚及选边（没有请填无）')
    const checks=briefingScript.map((text,i)=>check(g,i===5?text+' 替补上场前须完成本场核验。':text))
    send(g,'确认八项均已宣读','brief',()=>({kind:kind.value,room:room.value,basis:basis.value,value:checks.map((c,i)=>c.checked?i+1:'').join('')}))
   }else send(g,'工作人员签认签到 · 不确认赛果','checkin')
  }
  if(ref&&state.phase!=='归档'){
   if(view==='record'){
   const g=section(box,preset==='提醒'?'普通提醒 · 不计处分':'值班事项')
   const team=pick(g,'队伍',side)
   const kind=pick(g,'值班事项',['值班','提醒','现场时间卡','迟到处理',...(state.phase==='进行中'?['掉线','重赛','BP重置']:[])])
   if(preset==='提醒')kind.value=preset
   const value=field(g,'脱敏事实、条款和处理（提醒不计处分）')
   send(g,'记录事项','record',()=>({side:team.value,kind:kind.value,value:value.value}))
   }
   if(view==='penalty'&&!state.pending){
    const h=section(box,'违规告知单 · 另行审批')
    const target=pick(h,'涉及队伍',side),pen=pick(h,'种类',['黄牌','红牌','禁赛'])
    const event=field(h,'独立事件编号'),basis=field(h,'条款，例如 8.5'),scope=field(h,'事实、执行对象代号与执行范围')
    send(h,'经办签名','penalty',()=>({event:event.value,basis:basis.value,side:target.value,kind:pen.value,value:scope.value}))
   }
  }
  if(view==='games'&&!state.games.length)note(box,'尚无完局记录')
  if(view==='games'||view==='line'&&!ref)for(const game of state.games)note(box,'第 '+game.game+' 局 · '+fmt(game.start)+' — '+fmt(game.end)+' · '+game.lines.A.join('、')+' / '+game.lines.B.join('、')+' · 草记 '+game.win+' 胜')
 }
 async function candidateDesk(box,back){
  const rows=await api('integration:queue')
  if(!box.isConnected)return
  box.replaceChildren()
  button(box,'返回工作台',back).dataset.leave=''
  el('h2','直播赛果核对',box)
  note(box,'仅核对直播端候选赛果；不会改写正式赛果、积分或晋级。')
  const download=el('a','下载本地已发布赛事目录',box)
  download.href='/__office/integration/catalog';download.download='pkc-catalog-preview.json'
  const importBox=section(box,'导入候选赛果 · 本机演练')
  const data=field(importBox,'直播端提供的候选赛果 JSON','textarea')
  data.placeholder='粘贴候选赛果（仅合成测试数据）'
  button(importBox,'导入并校验',async()=>{
   try{await api('integration:ingest',JSON.parse(data.value));await candidateDesk(box,back)}
   catch(e){note(importBox,e.message||'导入失败')}
  })
  if(!rows.length)note(box,'暂无候选赛果。')
  for(const r of rows){
   const p=r.payload,g=section(box,p.matchKey+' · '+p.score.join(' : '))
   note(g,'直播候选 v'+r.source_version+' · '+({awaiting_referee:'等待裁判记录',ready_for_review:'待主席核对',conflict:'比分存在冲突',official_exists:'已有正式赛果',pending:'未完赛'}[r.disposition]||r.disposition))
   if(r.decision){note(g,r.decision==='confirm'?'已核对一致，仍待正式赛果录入':'已驳回核对');continue}
   const reason=field(g,'核对意见')
   const attest=check(g,'我已阅读候选与裁判记录，并确认此次核对意见。')
   for(const [decision,name] of [['confirm','核对一致'],['reject','驳回候选']])button(g,name,async()=>{
    if(!reason.value.trim()||!attest.checked){note(g,'请填写意见并勾选确认。');return}
    try{await api('integration:review',{matchId:r.match_id,sourceVersion:r.source_version,decision,reason:reason.value,confirmed:true});await candidateDesk(box,back)}
    catch(e){note(g,e.message||'核对失败')}
   })
  }
 }
 function governance(box,state,send){
  if(state.who==='主席'){
   const scope=section(box,'权限与回避')
   note(scope,'当前裁判 · '+state.ref+'。审核员核验资格，复核员独立复核，主席批准及指定替代。人员名册与利益冲突须先由独立授权方核定，角色更改后暂停办理。')
  }
  if(!window.crewUI&&state.who==='主席'&&['准备','局间'].includes(state.phase))send(box,'改派值班人员（需重新签认）','assign',()=>({value:state.ref==='裁判'?'替代':'裁判'}))
  if(state.consent&&state.roster){
   const g=section(box,'参赛资格 · 仅记录核验结论')
   for(const player of state.roster){
    const row=el('div',null,g);row.className='ops-row'
    const cons=state.consent[player]||{}
    note(row,player+' · '+(state.eligible[player]||'待核验')+' · '+Object.keys(cons).join(' / '))
    if(cons.报名&&cons.证件&&state.eligible[player]!=='通过')for(const kind of ['通过','补件','拒绝'])send(row,kind,'eligibility',()=>({player,kind}))
    if(state.who==='主席'&&['准备','局间'].includes(state.phase)&&state.eligible[player]==='通过'){
     const correction=el('details',null,row);el('summary','更正已通过资格',correction)
     const kind=pick(correction,'更正结论',['补件','拒绝'])
     const reason=field(correction,'更正原因（必填）');window.deskForms.mark(reason,'更正原因（必填）','仅填写脱敏更正原因',true)
     send(correction,'确认更正资格','correctEligibility',()=>({player,kind:kind.value,reason:reason.value,confirmed:'确认更正'}))
    }
   }
   if(state.phase==='归档'&&(!state.deletion||state.deletion.review==='待整改'))send(g,'登记已核查存储、链接、副本、备份及缓存（模拟）','delete',()=>({value:'存储链接副本备份缓存已检查'}))
  }
  if(state.deletion){
   note(box,'销毁登记 '+fmt(state.deletion.registered)+' · '+(state.deletion.review||'待独立复核')+' · 不代表已实际删除')
   if(state.who!==state.deletion.by&&!state.deletion.review)for(const value of ['通过','待整改'])send(box,value,'recheck',()=>({value}))
  }
  if(state.pending){
   const p=state.pending,g=section(box,'待处理告知单 · '+p.event)
   note(g,[p.side,p.kind,p.basis,p.scope,p.handler,p.reviewer,p.approver].filter(Boolean).join(' / '))
   if(!p.reviewer&&state.who!=='主席'&&state.who!==p.handler)send(g,'独立复核签署','review')
   if(!p.approver&&(state.who==='主席'||state.who!==p.handler))send(g,'退回修改','returnPenalty',()=>({event:p.event,value:prompt('请填写退回原因')||''}))
   if(!p.approver&&state.who==='主席')send(g,'作废待办处分','voidPenalty',()=>({event:p.event,value:prompt('请填写作废原因')||''}))
   if(p.reviewer&&state.who==='主席')p.approver?send(g,'送达双方队长','deliver'):send(g,'批准处分','approve')
  }
 }
 function inboxItems(box,state,send){
  state.notices.forEach((p,i)=>{
   const g=section(box,'违规告知单 #'+p.number+' · '+p.side+' 队 / '+p.kind)
   note(g,'条款 '+p.basis+' · '+p.scope+' · 送达 '+fmt(p.delivered))
   if(state.captain&&!p.ack.includes(state.who[0]))send(g,'确认知悉（不代表同意）','ack',()=>({side:state.who[0],event:String(i)}))
   if(state.who==='主席'&&!p.published)send(g,'发布处分公示（仅公开必要信息）','publish',()=>({event:String(i)}))
  })
 }

 function staffCases(box,state,send,cases){
  const g=section(box,'人员纪律 · 受限办理')
  if(!cases.length&&(state.captain||!state.who.match(/^[AB]/))){
   const subject=pick(g,'报告对象',['裁判','替代','核验','复核','委员'])
   const facts=field(g,'脱敏事实（涉及主席须转线下）')
   send(g,'提交违规报告','staffReport',()=>({subject:subject.value,facts:facts.value}))
  }
  for(const c of cases){
   const s=c.state,h=section(g,'内纪 '+c.id.slice(0,8)+' / v'+c.rev+' · '+(s.stage||'本人通知'))
   const add=(title,a,fn)=>send(h,title,'staff'+a,fn,c)
   const info=el('details',null,h);el('summary','完整案件编号',info);note(info,c.id)
   const due=(at,title)=>{const time=Date.parse(at)+86400000;const line=note(h,title+' '+fmt(time));if(Date.parse(state.now)>time)line.className='failure'}
   if(c.panel)note(h,'未涉事共同决定成员 · '+c.panel.join(' / '))
   if(s.report)note(h,c.subject+' · '+s.report)
   if(s.notified){note(h,s.facts+' · '+s.basis);if(!s.statement)due(s.notified,'陈述截止')}
   if(s.statement)note(h,'当事人陈述 · '+s.statement)
   if(s.notice){note(h,'初次决定 · '+s.notice.kind+' · '+s.notice.reason+' · '+fmt(s.notice.at)+(s.notice.late?' · 迟发':''));if(!s.appeal)due(s.notice.at,'复议截止')}
   if(s.appeal)note(h,'复议 · '+s.appeal)
   if(s.final)note(h,'终局 · '+s.final.kind+' · '+s.final.reason+' · '+fmt(s.final.at))
   if(state.who===c.subject&&!s.final){
    if(!s.statement&&!s.notice){const text=field(h,'本人陈述');add('提交陈述','Statement',()=>({value:text.value}))}
    if(s.notice&&!s.appeal){const text=field(h,'复议理由');add('申请一次复议','Appeal',()=>({value:text.value}))}
   }
   if(s.stage==='报告'&&state.who==='主席'){
    const handler=pick(h,'指定未涉事调查员',c.panel.filter(x=>x!=='主席'))
    add('指定经办','Assign',()=>({value:handler.value}))
   }
   if(s.handler===state.who){
    if(s.stage==='调查'){
     const facts=field(h,'拟认定事实'),basis=field(h,'依据条款')
     add('书面告知并开启陈述期','Notify',()=>({facts:facts.value,basis:basis.value}))
    }
    if(['陈述','复议'].includes(s.stage)){
     const kind=pick(h,'拟处理',['口头提醒','书面警告','暂停职务','移出组委会','不予处理'])
     const reason=field(h,'理由、回避要求与执行期限')
     add('提交共同决定','Propose',()=>({kind:kind.value,value:reason.value}))
    }
   }
   if(s.stage==='表决'){
    note(h,s.proposal+' · '+s.reason+' · 已签 '+s.votes.join('、'))
    if(!s.votes.includes(state.who))for(const value of ['同意','退回'])add(value,'Vote',()=>({value}))
   }
   if(s.stage==='待告知'){due(s.decided,'告知期限');if(state.who==='主席')add('书面告知决定','Deliver')}
   if(['终局','已告知'].includes(s.stage)&&state.who==='主席')add('救济期结束后归档','Archive')
   if(c.history)history(h,c.history)
  }
 }
 let epoch=0, selected=officeParams.get('match')
 const home=button(nav,'我的工作台',()=>open())
 nav.prepend(home)
 const category=button(nav,'本场记录',()=>open('history'))
 const staffLink=button(nav,'工作人员纪律处理',()=>open('staff'))
 const publicLink=button(nav,'处分公示',async()=>{
  const id=++epoch
  fresh('处分公示')
  const items=await (await fetch('/__office/public')).json()
  if(id!==epoch)return
  if(!items.length)note(content,'暂无已发布处分。仅展示获准公示的信息。')
  for(const item of items)note(content,fmt(item.at_time)+' · '+item.match_code+' #'+item.rev+' · '+item.side+' 队 · '+item.kind)
 })
 const account=nav.querySelector('a')
 if(account){account.textContent='切换身份';document.querySelector('header').append(account)}
 const more=el('button','更多',nav)
 more.type='button';more.className='more'
 nav.querySelector('#inbox').after(more)
 const menu=expanded=>{
  more.setAttribute('aria-expanded',String(expanded))
  more.textContent=expanded?'收起':'更多'
  nav.classList.toggle('expanded',expanded)
 }
 menu(false)
 nav.addEventListener('click',event=>{
  if(event.target===more){menu(!nav.classList.contains('expanded'));return}
  if(!event.target.closest('button'))return
  menu(false);epoch++;window.officeView=(window.officeView||0)+1
  clearInterval(timer);window.scrollTo(0,0)
 },true)
 const roleText=document.querySelector('main h1')
 roleText.textContent='赛事办公'
 nav.prepend(roleText)
 const main=document.querySelector('main')
 main.classList.add('desk')
 document.body.classList.add('preview-desk')
 banner.textContent='本机演练 · 仅用虚构资料 · 不正式送达'
 document.querySelector('header').children[1].before(banner)
 const titleMap={home:'我的工作台',history:'本场记录',staff:'工作人员纪律处理',report:'报告事项',cases:'案件办理',privacy:'报名与核验',admin:'审核与排班',receipt:'处置与回执',line:'到场与名单',brief:'赛前宣读',record:'值班记录',penalty:'正式处分',review:'案件详情',games:'逐局记录',clock:'现场时间卡'}
 const cards=parent=>{const row=el('div',null,parent);row.className='shortcuts';return row}
 function shortcut(parent,title,caption,action){
  const b=button(parent,title,action,'shortcut')
  b.setAttribute('aria-label',title);el('small',caption,b)
  return b
 }
 function searchRows(parent,rows,label,action){
  const search=field(parent,'搜索当前列表','search')
  const list=el('div',null,parent)
  search.oninput=()=>{
   list.replaceChildren()
   for(const r of rows)if(label(r).toLowerCase().includes(search.value.toLowerCase()))button(list,label(r),()=>action(r),'entry')
   if(!list.childElementCount)note(list,'暂无匹配记录')
  }
  search.oninput()
 }
 async function open(view='home',caseId){
  const token=++epoch;window.deskForms.reset()
  clearInterval(timer)
  window.officeView=(window.officeView||0)+1
  fresh(titleMap[view])
  const box=el('div',null,content);box.className='ops'
  const alive=()=>token===epoch&&box.isConnected
  window.scrollTo(0,0)
  const [available,context,docs,schedule]=await Promise.all([ask('list'),api('context'),api('list'),window.pkcDocumentSchedule()])
  if(!alive())return
  const current=selected?available.find(o=>[o.id,o.code].includes(selected)):available[0]
  const head=el('div',null,box);head.className='matchbar'
  if(available.length>1||!current&&available.length){
   const select=field(head,'切换场次','select')
   option(select,'','请选择场次')
   for(const item of available)option(select,item.id,matchLabel(schedule.matches?.find(g=>String(g.id)===String(item.id))||item))
   select.value=current?.id||''
   select.onchange=()=>{if(!window.deskForms.leave()){select.value=selected;return}selected=select.value;run(()=>open())}
  }
  category.hidden=staffLink.hidden=true
  if(!current){
   window.deskMatch=null;roleText.textContent='赛事办公'
   note(box,'没有可办理的场次。')
   makeGuide(box,'首次进入工作台','目前没有分配给您的场次，不代表报名失败。',[
    ['确认当前账号','本地演练请切换到对应测试身份；正式使用须以官网 UID 登录。','先确认'],
    ['查看赛程','比赛时间由组委会统一安排，公布后可在主站赛程查看。','待发布'],
    ['查看文书','已获授权的文书仍可从文书目录查阅。','按权限']
   ]);
   const entry=el('a','切换本地测试身份',box);entry.href='/__office/accounts';
   button(box,'查看授权文书',inbox);return
  }
  const match=selected=current.id
  const state=await ask('view',{match})
  const player=/^[AB]\d+$/.test(state.who),ref=state.who===state.ref
  const admin=!player&&(['主席','管理员'].includes(state.accessLevel)||!window.crewUI&&['主席','裁判','替代','核验','复核','委员'].includes(state.who))
  const staffAccess=admin
  const reportAccess=staffAccess||state.captain
  const ownNotice=state.accessLevel==='未授权'&&!player
  const cases=staffAccess||ownNotice?await ask('staffList',{match}):[]
  if(!alive())return
  const myRole=state.captain?state.who[0]+' 队队长':player?'队员 '+state.who:state.who==='主席'?'主席':state.accessLevel==='未授权'?'未授权':'管理员'+(ref?' · 本场值班裁判':'')
  roleText.textContent=myRole;banner.textContent=myRole+' · 本地演练 · 仅限虚构资料'
  category.hidden=!admin;staffLink.hidden=!staffAccess
  if((player||!admin)&&['history','staff','review','admin','cases','line','brief','record','penalty','games','clock'].includes(view)&&!(view==='review'&&ownNotice&&cases.some(c=>c.id===caseId&&c.subject===state.who))){note(box,'该页面仅供获授权的工作人员办理。');button(box,'返回工作台',()=>open());return}
  const tab=view==='history'?category:['staff','report','review'].includes(view)?staffLink:home
  tab.setAttribute('aria-current','page')
  if(view==='home')content.querySelector('h2').textContent=player?'我的比赛':ref?'场次工作台':'组委会待办'
  else button(head,'返回工作台',()=>open()).dataset.leave=''
  el('strong',matchLabel(schedule.matches?.find(g=>String(g.id)===String(current.id))||current)+' / BO'+state.bo,head)
  el('small',fmt(state.kickoff)+' 香港时间',head)
  button(head,'刷新',()=>open(view,caseId)).dataset.leave=''
  window.deskMatch={match,role:myRole,now:state.now,admin}
  if(view!=='home'&&viewHints[view]){const help=note(box,viewHints[view]);help.className='view-help'}
  const go=name=>()=>open(name)
  const send=(parent,title,a,values=()=>({}),c)=>button(parent,title,async()=>{
   if(!alive())return
   if(window.deskForms.busy)return
   const data=values()
   const keys={side:'队伍',kind:'种类',value:'填写内容',subject:'报告对象',facts:'脱敏事实',reason:'更正原因（必填）',event:'独立事件编号',basis:'条款',room:'指定房间',player:'选手'}
   const names={penalty:{side:'涉及队伍',kind:'种类',event:'独立事件编号',basis:'条款，例如 8.5',value:'事实、执行对象代号与执行范围'},brief:{kind:'巅峰对决',room:'指定房间',basis:'适用判罚及选边（没有请填无）'},record:{kind:'值班事项',value:'脱敏事实、条款和处理（提醒不计处分）'},pause:{kind:'暂停事由'},verify:{kind:'私下核验方式'},staffAssign:{value:'指定未涉事调查员'},staffPropose:{kind:'拟处理',value:'理由、回避要求与执行期限'},staffNotify:{facts:'拟认定事实',basis:'依据条款'},staffStatement:{value:'本人陈述'},staffAppeal:{value:'复议理由'}}
   const controls=Array.from(parent.closest('article')?.querySelectorAll('select,input:not([type=checkbox]),textarea')||[])
   const order=key=>controls.findIndex(i=>i.getAttribute('aria-label')===(names[a]?.[key]||keys[key]))
   for(const [key,val] of Object.entries(data).sort(([x],[y])=>order(x)-order(y))){
    if(a==='brief'&&key==='value')continue
    if(typeof val!=='string'||val.trim())continue
    const name=names[a]?.[key]||keys[key]
    const input=controls.find(i=>i.parentElement.firstChild.textContent===name)||controls.find(i=>!i.value)
    if(input)return window.deskForms.issue(input,(input.tagName==='SELECT'?'请选择':'请填写')+name)
    throw Error('请核对'+name)
   }
   if(a==='brief'&&data.value!=='12345678')throw Error('请逐项宣读并勾选八项内容。')
   if(a==='penalty'&&!/^\d+(\.\d+)+$/.test(data.basis))return window.deskForms.issue(controls.find(i=>i.parentElement.firstChild.textContent.startsWith('条款')),'请填条款号，例如 8.5。')
   const target=c?.subject||data.player||data.subject||data.side||state.pending?.side||state.who
   const extra=a==='sign'?state.line.join(' · '):a==='ack'?'仅表示已知悉，不表示同意处罚':a==='publish'?'仅公示已批准的队别和处分':['correctEligibility','correctVerification'].includes(a)?'更正将清空本队阵容及双方签认；不改已结束小局':a==='line'?'更新后双方均须重签':a==='finish'?'只记本局草稿，不改正式赛果':a==='penalty'?'提交独立复核，不是普通提醒':''
   const summary=[Object.hasOwn(window.deskForms.declarations,a)?'':title,current.code+' · '+myRole+' · 对象 '+target+' · v'+(c?.rev??state.version),c?'案件 '+c.id:state.pending&&['approve','review','deliver'].includes(a)?state.pending.event+' · '+state.pending.kind:a==='publish'||a==='ack'?'告知单 #'+state.notices[Number(data.event)].number:'',['sign','ack'].includes(a)?'':Object.values(data).join(' / '),a==='ack'?'':extra,'仅限本机演练'].filter(Boolean).join('\n')
   if(Object.hasOwn(window.deskForms.declarations,a)){
    if(!await window.deskForms.attest(a,title,summary,context.user_id,alive))return
   }else if(!confirm(summary))return
   window.deskForms.busy=true;box.inert=true
   try{await ask(a,{match,version:c?.rev??state.version,...(c?{case:c.id}:{}),...(Object.hasOwn(window.deskForms.declarations,a)?{confirmed:true}:{}),data})}
   catch(error){if(alive())window.scrollTo(0,0);throw error}finally{window.deskForms.busy=false;box.inert=false}
   if(!alive())return
   const next=c?'review':a==='staffReport'?(player?'home':'staff'):['verify','arrive','eligibility','correctEligibility','correctVerification','recheck','delete','consent'].includes(a)?view:'home'
   await open(next,c?.id)
   statusLine.textContent='已登记 · '+title
  },'primary')
  const phase=state.phase,team=state.who[0]
  const outstanding=state.notices.filter(n=>state.captain&&!n.ack.includes(team))
  const linked=docs.filter(d=>!d.match_id||d.match_id===match)
  const pending=linked.filter(d=>['draft','preserved','submitted'].includes(d.state))
  const localDoc=kind=>()=>editor(undefined,kind,match)
  if(view==='home'){
   const hero=el('article',null,box);hero.className='focus'
   const title=(tag,text,desc)=>{
    el('small',tag,hero);el('h3',text,hero);note(hero,desc)
   }
   const quick=cards(box);quick.className='tasklist'
   const finder=el('div',null,box);finder.className='finder'
   const search=field(finder,'查找文书或操作','search')
   search.placeholder='输入名称，例如改期、申诉、签到'
   search.autocomplete='off'
   const results=el('div',null,finder)
   const choices=Object.keys(templates).filter(k=>context.create_kinds?.includes(k))
   const actions=()=>[
    ...choices.map(k=>[titleFor(k),localDoc(k)]),
    ...linked.map(d=>[d.title+' · '+states[d.state],()=>detail(d.id)]),
    ...Array.from(box.querySelectorAll('button.shortcut'),b=>[b.getAttribute('aria-label'),()=>b.click()]),
    ...[category,staffLink,publicLink,document.querySelector('#audit')].filter(b=>!b.hidden).map(b=>[b.textContent,()=>b.click()])
   ]
   search.oninput=()=>{
    const q=search.value.trim().toLowerCase()
    results.replaceChildren()
    if(!q)return
    for(const [label,fn] of actions())if(label.toLowerCase().includes(q))button(results,label,fn,'entry')
    if(!results.childElementCount)note(results,'没有找到可办理的事项。')
   }
   search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Enter'){e.preventDefault();results.querySelector('button')?.click()}
    if(e.key==='Escape'){search.value='';search.oninput()}
   }
   const tasks=el('div',null,box);tasks.className='taskqueue'
   const link=(a,b,fn)=>shortcut(quick,a,b,fn)
   if(window.crewUI&&!player){
    const rights=await api('schedule:access')
    if(!alive())return
    if(rights.admin)link('赛程管理','排期与值班人员',()=>window.officePlanner(box,go('home')))
    if(rights.chair)link('人员与权限','授予或撤销管理员权限',()=>window.crewUI.permissions(box,go('home')))
   }
   if(player){
    const needs=!state.consent?.报名||!state.consent?.证件
    if(needs){
     title('赛前准备','完成报名与身份核验','请在主站完成报名与学生证核验。')
     button(hero,'报名与核验',go('privacy'),'primary')
    }else{
     const ready=state.captain&&state.line&&!state.confirmed&&['准备','局间'].includes(phase)
     title(team+' 队  /  '+phase,ready?'核对本队上场名单':state.confirmed?'本队已签认':state.line?'等待队长签认':'等待名单核对',
      state.line?state.line.join('　·　'):'资格 '+(state.eligible||'待审核')+'　/　本场 '+(state.checked||'待核验'))
     if(ready)send(hero,'本人签认本队名单','sign',()=>({side:team}))
     link('报名与核验','查看资格与授权状态',go('privacy'))
    }
    if(context.create_kinds?.includes('appeal'))link('提出申诉','关联本场，填写事实和诉求',localDoc('appeal'))
    if(context.create_kinds?.length)link('发起文书','改期、报备及其他申请',localDoc())
    link('处置与回执',outstanding.length?outstanding.length+' 份待知悉':'查看已送达告知单',go('receipt'))
   }else if(ref){
    const steps=el('div',null,hero);steps.className='steps'
    const stage=phase==='准备'?0:['局间','进行中'].includes(phase)?1:2
    ;['01 赛前','02 赛中','03 赛后'].forEach((text,i)=>el('span',text,steps).className=i===stage?'here':'')
    if(phase==='准备'||phase==='局间'){
     const waiting=side.filter(k=>!state.signed.includes(k))
     if(!state.lines.A||!state.lines.B){
      title('赛前核对','登记到场与核验名单',side.map(k=>k+' 队 '+(state.lines[k]?'已提交':state.arrived[k]?'已到场':'未到场')).join('　/　'))
      button(hero,'到场与名单',go('line'),'primary')
     }else if(waiting.length){
      title('双方签认','等待 '+waiting.join('、')+' 队队长签认','由两名队长分别登录确认。完成后请刷新。')
      button(hero,'查看双方名单',go('line'))
     }else if(phase==='准备'){
      title('双方已签认',state.brief?'完成赛前签到':'宣读赛前八项',state.brief?'本次签到不确认赛果。':'核对赛制和适用判罚，逐项宣读后签到。')
      if(state.brief)send(hero,'工作人员签认签到 · 不确认赛果','checkin')
      else button(hero,'开始宣读',go('brief'),'primary')
     }else{
      title('局间准备','准备第 '+(state.game+1)+' 局','A 队 '+state.A+' : '+state.B+' B 队 · 草记。换人后双方须重签。')
      send(hero,'开始下一局','start')
     }
    }else if(phase==='进行中'){
     title('第 '+state.game+' 局',state.pause?'暂停中':'比赛进行中','A 队 '+state.A+' : '+state.B+' B 队 · 草记')
     if(state.pause){clock(hero,state);send(hero,'裁判许可恢复','resume')}
     else{
      const pair=cards(hero)
      const team=pick(pair,'队伍',side),kind=pick(pair,'暂停事由',['设备','网络','身体','多Ban重置'])
      send(hero,'裁判许可暂停','pause',()=>({side:team.value,kind:kind.value}))
      send(hero,'记录本局获胜队（草记）','finish',()=>({side:team.value}))
     }
    }else{
     title('赛后资料',phase==='归档'?'已归档':'等待归档','A 队 '+state.A+' : '+state.B+' B 队 · 草记'+(state.pending?'，仍有待办处分':''))
     if(phase==='待归档'&&!state.pending)send(hero,'归档场次记录','archive')
    }
    if(phase!=='归档'){
     link('普通提醒','仅记值班，不计处分',()=>open('record','提醒'))
     link('值班记录','现场时间卡、异常与处理',go('record'))
     if(!state.pending)link('正式处分','另行经办、复核与批准',go('penalty'))
    }
    if(admin){link('审核与排班','资格核验、独立复核与排班',go('admin'));link('文书与案件','受理、补正与裁决',go('cases'))}
    if(state.lines.A&&state.lines.B)link('双方名单','查看核验记录与替补',go('line'))
    link('现场时间卡','到场计时与迟到档位',go('clock'))
    link('逐局记录','名单、局终与草记比分',go('games'))
   }else{
    const due=admin?state.roster.filter(p=>state.consent?.[p]?.报名&&state.consent?.[p]?.证件&&state.eligible?.[p]!=='通过').length:0
    const todo=state.pending&&(state.who==='主席'?state.pending.reviewer:!state.pending.reviewer&&state.pending.handler!==state.who)
    const cleanup=admin&&state.deletion&&state.deletion.by!==state.who&&!state.deletion.review
    title(myRole+'  /  '+phase,todo?'处理违规告知单':cleanup?'复核销毁登记':due?due+' 人待核验':pending.length?pending.length+' 份文书待跟进':'暂无待审核事项',
     todo?state.pending.kind+' · '+state.pending.event:state.who==='核验'?'仅登记核验结论，不留存证件。':'本场值班 · '+state.ref)
    if(todo||due||cleanup)button(hero,'进入审核',go('admin'),'primary')
    if(!window.crewUI&&window.officePlanner&&state.who==='主席'&&context.admin)link('赛程管理','排期、预览与发布',()=>window.officePlanner(box,go('home')))
    if(admin)link('文书与案件','受理、补正与裁决',go('cases'))
    if(admin)link('审核与排班','查看本场授权事项',go('admin'))
    if(state.lines){link('现场时间卡','到场与计时',go('clock'));link('本场进度','到场、名单与逐局记录',go('line'))}
    link('处置与回执','查看送达和处分公示',go('receipt'))
   }
   if(window.officePlanner&&state.accessLevel==='主席')link('直播赛果核对','查看候选比分与裁判记录，不自动发布',()=>candidateDesk(box,go('home')))
   if(staffAccess&&cases.length){
    for(const c of cases){
     const s=c.state
     const task=state.who===c.subject?(!s.statement&&!s.notice?'提交陈述':s.notice&&!s.appeal?'申请复议':''):
      s.stage==='报告'&&state.who==='主席'?'指定经办':s.stage==='待告知'&&state.who==='主席'?'书面告知':
      s.stage==='表决'&&!s.votes.includes(state.who)?'共同决定':s.handler===state.who&&['调查','陈述','复议'].includes(s.stage)?s.stage+'跟进':''
     if(task)link('内部 · '+task,c.subject+' / v'+c.rev,()=>open('review',c.id))
    }
   }
   if(staffAccess)link('工作人员纪律处理',cases.length?cases.length+' 件授权记录 · 查看进度':'报告、调查、决定及复议，仅限授权人员',go('staff'))
   else if(state.captain)link('报告工作人员问题','仅提交问题，不查看内部案件',go('report'))
   else if(ownNotice)for(const c of cases)if(c.subject===state.who)link('本人纪律通知','仅查看已经向本人告知的案件',()=>open('review',c.id))
   if(pending.length){
    const list=section(tasks,'待跟进文书')
    for(const d of pending.slice(0,3))button(list,d.title+' · '+states[d.state],()=>detail(d.id),'entry')
    if(pending.length>3)button(list,'全部文书',inbox)
   }
    const guide=roleGuide(box,state,player,ref,admin);
    box.insertBefore(tasks,quick)
    box.insertBefore(guide,quick)
    box.insertBefore(finder,quick)
    const show=ref?['赛程管理','普通提醒','值班记录','正式处分','双方名单','现场时间卡']:player?['提出申诉','发起文书','处置与回执','报名与核验']:['赛程管理','人员与权限','直播赛果核对','文书与案件','审核与排班','资格核验','工作人员纪律处理','处置与回执']
    const rest=el('details',null,box);rest.className='secondary';el('summary','其他操作',rest)
    for(const b of [...quick.children]){
     const name=b.getAttribute('aria-label')
     if(name.startsWith('内部 · '))tasks.append(b)
     else if(!show.includes(name))rest.append(b)
    }
    if(rest.childElementCount===1)rest.remove()
    for(const b of hero.querySelectorAll('button:not(.primary)'))b.classList.add('primary')
    if(!hero.querySelector('button')&&quick.firstElementChild&&!hero.querySelector('.steps')){
     const first=quick.querySelector('[aria-label="处置与回执"]')&&outstanding.length?quick.querySelector('[aria-label="处置与回执"]'):quick.firstElementChild
     hero.append(first);first.className='primary';first.dataset.leave='';first.querySelector('small').remove()
    }

  }else if(view==='privacy'&&player){
   const privacy=section(box,'报名与核验 · 演练状态')
   note(privacy,'参赛资格 '+(state.eligible||'待审核')+'　/　本场 '+(state.checked||'待核验'))
   for(const kind of ['报名','证件','组队']){
    const time=state.consent?.[kind]
    note(privacy,kind+(kind==='组队'?'（可选）':'')+' · '+(time?'已授权 '+fmt(time):'未授权'))
   }
   note(privacy,'报名和学生证核验请前往主站 https://legacy.pkc.example.invalid/ 。本地演练不会同步主站资料。')
  }else if(view==='admin'&&admin)governance(box,state,send)
  else if(view==='receipt'){if(!state.notices.length)note(box,'暂无送达记录');inboxItems(box,state,send)}
  else if(view==='cases'&&admin)searchRows(box,linked,d=>titleFor(d.kind)+' · '+d.title+' · '+states[d.state],d=>detail(d.id))
  else if(view==='staff'&&staffAccess){
   button(box,'报告工作人员违规',go('report'),'primary')
   searchRows(box,cases,c=>c.subject+' · '+(c.state.stage||'本人通知')+' · '+c.id,c=>open('review',c.id))
  }else if(view==='report'&&reportAccess)staffCases(box,state,send,[])
  else if(view==='review'&&(staffAccess||ownNotice)){
   const c=cases.find(c=>c.id===caseId)
   button(box,staffAccess?'案件列表':'返回工作台',go(staffAccess?'staff':'home')).dataset.leave=''
   if(c)staffCases(box,state,send,[c])
  }else if(view==='history'&&admin){
   note(box,'本场编号 '+match+' · v'+state.version+' · '+fmt(state.now))
   searchRows(box,[...state.history].reverse(),r=>'#'+r[0]+' · '+fmt(r[1])+' · '+r[2]+' · '+labels[r[3]]+' · '+Object.values(r[4]).join(' / '),r=>history(box,[r]).open=true)
  }else if(state.lines)work(box,state,send,view,caseId)
    for(const i of box.querySelectorAll('article input:not([type=checkbox]),article textarea')){
   const name=i.parentElement.firstChild.textContent
   const example={'独立事件编号':'例如 E1，同一事件只填一次','条款，例如 8.5':'按实际适用条款填写','脱敏事实、条款和处理（提醒不计处分）':'写下发生了什么、如何处理','适用判罚及选边（没有请填无）':'核对本场裁决后填写','脱敏事实（涉及主席须转线下）':'何时、何事、涉及哪项职责','事实、执行对象代号与执行范围':'仅填选手代号和实际执行范围'}
   window.deskForms.mark(i,name,example[name],true)
   i.autocomplete='off'
  }
  if(view!=='home')button(box,'打印 / 保存 PDF',()=>window.print(),'print')
 }
 category.hidden=staffLink.hidden=true
 window.officeHome=()=>open()
 if(!officeParams.has('doc')&&!officeParams.has('kind'))run(()=>open())
 else ask('list').then(rows=>{
   const bound=rows.find(r=>r.code===selected||r.id===selected)||(!selected&&rows[0])
   if(bound)ask('view',{match:bound.id}).then(s=>{
    if(epoch!==0)return
    category.hidden=staffLink.hidden=/^[AB]\d+$/.test(s.who)||s.accessLevel==='未授权'
   }).catch(()=>{})
 }).catch(()=>{})
})()
