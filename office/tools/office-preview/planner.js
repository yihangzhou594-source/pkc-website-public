// Loaded exclusively by the synthetic schedule server.
window.officePlanner=async function planner(box,back,selected,message){
 const user=(await api('context')).user_id
 const rows=await api('schedule:list')
 if(!box.isConnected)return
 const hk=t=>t?new Date(Date.parse(t)+28800000).toISOString().slice(0,16):''
 const display=t=>t?t.replace('T',' '):'未排期'
 const label=m=>matchLabel(m)+' · BO'+m.best_of
 const state=m=>m.locked?'时间已锁定':m.history[0]?.action==='save'?'草稿':m.scheduled_at?'已排期':'未排期'
 box.replaceChildren()
 button(box,'返回工作台',back).dataset.leave=''
 el('h2','赛程管理',box)
 el('p','香港时间 · 1 月 25 日开赛，2 月 6 至 14 日休赛。Reading Week 和复活节照常比赛，目标 4 月上旬完赛。场次与赛制仅供演练。',box)
 const link=el('a','打开主站赛程（本机演练）',box)
 link.href=selected?'/schedule?match='+encodeURIComponent(rows.find(x=>x.id===selected)?.match_code):'/schedule?stage=knockout';link.target='_blank';link.rel='noopener'
 if(message)el('p',message,box).role='status'
 if(!selected){
  const search=field(box,'筛选场次','search')
  search.placeholder='输入轮次、队名、编号或状态'
  const list=el('div',null,box)
  search.oninput=()=>{
   list.replaceChildren()
   for(const m of rows){
    const text=[label(m),state(m),m.scheduled_at&&display(hk(m.scheduled_at))].filter(Boolean).join(' · ')
    if(text.toLowerCase().includes(search.value.toLowerCase()))button(list,text,()=>planner(box,back,m.id),'entry')
   }
   if(!list.childElementCount)el('p','没有匹配的场次',list)
  }
  search.oninput();return
 }
 button(box,'全部场次',()=>planner(box,back)).dataset.leave=''
 const m=rows.find(x=>x.id===selected)
 if(!m)throw Error('场次已变化，请刷新')
 const last=m.history[0],d=last?.details
 const info=label(m),before=display(hk(m.scheduled_at))
 el('h3',info,box)
 el('p','当前公开时间 · '+before,box)
 window.crewUI?.duty(box,m,user,commit)
 if(m.locked){el('p','比赛时间已锁定，改期请按原有审批流程办理。',box);return}
 async function commit(action,params){
  if(window.deskForms.busy)return
  window.deskForms.busy=true;box.inert=true
  try{
   const result=await api('schedule:'+action,{id:m.id,version:m.version,epoch:m.epoch,rev:m.rev,snapshot:m.snapshot,...params})
   window.deskForms.reset()
   if(box.isConnected)await planner(box,back,m.id,(action==='staff'?'人员安排已更新。':action==='save'?'草稿已保存，尚未发布。':'已发布至本地赛程页。') + (result.warnings?.length?' '+result.warnings.join('；'):'') )
  }finally{window.deskForms.busy=false;box.inert=false}
 }
 const area=el('div',null,box)
 function edit(){
  area.replaceChildren()
  const form=el('form',null,area)
  form.onsubmit=e=>e.preventDefault()
  const at=field(form,'开赛时间（香港）','datetime-local',d?.at||hk(m.scheduled_at))
  at.min='2027-01-25T00:00';at.max='2027-12-31T23:59'
  const mode=el('select',null,el('label','比赛形式',form))
  for(const v of ['','线上','线下'])mode.add(new Option(v||'请选择',v))
  mode.value=d?.mode||''
  const place=field(form,'场地或房间（内部）','text',d?.place||'')
  const reason=field(form,'排期依据（内部）','text',last?.action==='save'?d.reason:'')
  reason.placeholder='例如：组委会排期会议决定'
  const read=window.crewUI?.fields(form,m,m.crew&&m.version!==last?.version?m.crew:d?.crew||m.crew,user)
  for(const i of [at,mode,place,reason])i.required=true
  button(form,'保存草稿并预览',async()=>{
   if(!form.reportValidity())return
   await commit('save',{crew:read?.(),at:at.value,mode:mode.value,place:place.value,reason:reason.value})
  },'primary')
  button(form,'取消编辑',()=>planner(box,back,m.id)).dataset.leave=''
 }
 if(last?.action==='save'){
  const preview=info+'\n'+before+' → '+display(d.at)+'（香港）'
  el('h3','发布预览 · 第 '+m.version+' 版',area)
  el('p',preview,area)
  el('p','内部记录 · '+[d.mode,d.place,d.reason].join(' / '),area)
  if(window.crewUI)el('p',window.crewUI.summary(m,d.crew),area)
  if(m.chair===false)el('p','请主席复核并发布。',area)
  else if(window.crewUI&&(m.version!==last.version||d.epoch!==m.epoch))el('p','人员已变化，请修改并重新保存草稿。',area)
  else button(area,'发布比赛时间',async()=>{
   if(await window.deskForms.attest('schedule','发布比赛时间',preview+(window.crewUI?'\n'+window.crewUI.summary(m,d.crew):''),user,()=>area.isConnected))await commit('publish')
  },'primary')
  button(area,'修改草稿',edit)
 }else if(m.scheduled_at)button(area,'重新排期',edit)
 else edit()
 if(m.history.length){
  const h=el('details',null,box)
  el('summary','版本记录 · '+m.history.length,h)
  for(const e of m.history)el('p','v'+e.version+' · '+(m.people?.find(p=>p.id===e.actor)?.alias||'主席')+' · '+display(hk(e.stamp))+' · '+(e.action==='save'?'草稿':'发布')+' · '+display(e.details.at)+' · '+e.details.reason,h)
 }
}
