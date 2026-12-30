// Only injected by the crew-aware localhost fixture.
window.crewUI=(()=>{
 const name=(m,id)=>m.people.find(p=>p.id===id)?.alias||'不可用'
 const refOK=(m,c)=>m.people.some(p=>p.id===c?.ref&&p.enabled&&p.generation===c.generation)
 const summary=(m,c)=>{
  if(!c)return '待安排'
  const group=ids=>ids.map(i=>name(m,i)).join('、')||'未安排'
  return '裁判 '+(refOK(m,c)?name(m,c.ref):'待改派')+'　导播 '+group(c.production)+'　解说 '+group(c.commentary)
 }
 async function permissions(box,back,message){
  const [m]=await api('schedule:list')
  if(!box.isConnected||!m.chair)return
  const user=(await api('context')).user_id
  box.replaceChildren()
  button(box,'返回工作台',back)
  el('h2','人员与权限',box)
  el('p','主席授予管理员权限；裁判、核验、复核及委员为工作职责，不是另设的权限等级。未获派者不得执裁，独立复核及主席审批仍分离。',box)
  if(message)el('p',message,box).role='status'
  for(const person of m.people){
   const row=el('div',null,box);row.className='row'
   const on=!person.enabled,title=on?'授予管理员权限':'撤销管理员权限'
   el('strong',person.alias+' · '+(on?'未授权':'管理员'),row)
   button(row,title,async()=>{
    const desc=person.alias+' · '+(on?'拥有普通赛事管理权限，执裁须另行指派。':'立即停止执裁及赛事管理，原裁判指派失效。独立安排的导播或解说岗位不变。')
    if(!await window.deskForms.attest('permission',title,desc,user,()=>row.isConnected))return
    await api('schedule:permission',{target:person.id,epoch:m.epoch,on})
    await permissions(box,back,person.alias+' · '+(on?'已授予':'已撤销'))
   })
  }
  const h=el('details',null,box)
  el('summary','授权记录 · '+m.log.length,h)
  for(const e of m.log)el('p',new Date(e.stamp).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong'})+' · 主席'+(e.enabled?'授予':'撤销')+' · '+name(m,e.target),h)
 }
 function fields(form,m,c,user){
  const ref=el('select',null,el('label','裁判（必选）',form))
  ref.setAttribute('aria-label','裁判（必选）')
  ref.required=true
  ref.add(new Option('请选择获授权裁判',''))
  for(const p of m.people.filter(p=>p.enabled&&(m.chair||p.id!==user)))ref.add(new Option(p.alias+' · 裁判',p.id))
  if(refOK(m,c)&&[...ref.options].some(o=>o.value===c.ref))ref.value=c.ref
  if(ref.options.length===1)el('p','请主席先在「人员与权限」授权其他管理员。',form)
  const choices=[]
  const section=el('details',null,form)
  el('summary','导播与解说（选填，可多选）',section)
  for(const [key,label] of [['production','导播'],['commentary','解说']]){
   const group=el('fieldset',null,section);group.className='crew-group'
   el('legend',label,group)
   for(const p of m.people){
    const line=el('label',null,group)
    line.className='crew-choice'
    const box=el('input',null,line)
    box.type='checkbox';box.checked=c?.[key]?.includes(p.id)||false
    line.append(p.alias+' · '+(p.enabled?'管理员':'未授权'))
    choices.push({key,id:p.id,box})
   }
  }
  const read=()=>({ref:ref.value,generation:m.people.find(p=>p.id===ref.value)?.generation,
   ...Object.fromEntries(['production','commentary'].map(k=>[k,choices.filter(x=>x.key===k&&x.box.checked).map(x=>x.id)]))})
  const preview=el('p',null,form)
  function update(){
   for(const x of choices)x.box.disabled=x.id===ref.value||choices.some(y=>y!==x&&y.id===x.id&&y.box.checked)
   preview.textContent=ref.value?summary(m,read()):'请选择裁判后再保存。'
  }
  ref.onchange=()=>{for(const x of choices)if(x.id===ref.value)x.box.checked=false;update()}
  for(const x of choices)x.box.onchange=update
  update()
  return read
 }
 function duty(box,m,user,commit){
  if(!m.scheduled_at)return
  el('p','当前安排 · '+summary(m,m.crew),box)
  if(!m.staffOpen)el('p','人员安排已锁定。如需变更，请按异常流程办理。',box)
  if(m.staffOpen&&m.chair){
   const area=el('div',null,box)
   const open=button(area,'修改人员安排',()=>{
    open.hidden=true
    const form=el('form',null,area)
    form.onsubmit=e=>e.preventDefault()
    const read=fields(form,m,m.crew,user)
    if(m.reconfirm)el('p','换裁判后，双方须重新签认名单并完成赛前签到。原记录保留。',form)
    button(form,'更新人员安排',async()=>{
     if(!form.reportValidity())return
     const c=read()
     const warn=m.reconfirm&&(c.ref!==m.crew.ref||!refOK(m,m.crew))?'\n原签认与签到失效，须重新办理。':''
     if(await window.deskForms.attest('crew','更新人员安排',m.match_code+' · '+summary(m,c)+warn,user,()=>form.isConnected))await commit('staff',{crew:c})
    },'primary')
    button(form,'取消修改',()=>{form.remove();open.hidden=false}).dataset.leave=''
   })
  }
  const h=el('details',null,box)
  el('summary','人员记录 · '+m.duties.length,h)
  for(const e of m.duties)el('p','v'+e.version+' · 主席 · '+new Date(e.stamp).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong'})+' · 裁判 '+name(m,e.crew.ref)+' · 导播 '+(e.crew.production.map(i=>name(m,i)).join('、')||'无')+' · 解说 '+(e.crew.commentary.map(i=>name(m,i)).join('、')||'无'),h)
 }
 return {fields,summary,duty,permissions}
})()
