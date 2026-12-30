import {readFile} from 'node:fs/promises'
import {match} from './database.mjs'
const dir='pkc_documents_private.crew_directory'
export async function install(db){
 await db.exec(await readFile(new URL('crew.sql',import.meta.url),'utf8'))
 const {rows:[b]}=await db.query('select actors from pkc_documents_private.op_binding where mid=$1',[match])
 const id=slot=>Object.keys(b.actors).find(i=>b.actors[i]===slot)
 await db.transaction(async tx=>{
  const chair=id('主席')
  for(const slot of ['裁判','核验','复核','委员']){const state=await access(tx,chair);await permission(tx,chair,state,{on:true,target:id(slot),epoch:state.epoch})}
  await record(tx,chair,match,0,{ref:id('裁判'),generation:1,production:[],commentary:[]})
 })
}
export async function access(tx,user){
 const {rows:[b]}=await tx.query(`select u.admin and u.team_id is null and b.enabled and b.actors->>u.id::text='主席'
 and not ('主席'=any(b.conflicts)) as chair,s.rev,s.state->>'ref' as slot,s.state->>'phase' as phase,
 (s.state->>'game')::int as game,s.state->'signed' as signed,s.binding=to_jsonb(b) as valid
 from preview_users u,pkc_documents_private.op_binding b join pkc_documents_private.op_sheet s on s.mid=b.mid
 where u.id=$1 and b.mid=$2`,[user,match])
 if(!b?.valid)throw Error('授权变更，须重新核实')
 const {rows:people}=await tx.query('select * from '+dir+' order by alias')
 const {rows:log}=await tx.query('select * from pkc_documents_private.crew_rights order by epoch desc')
 return {...b,admin:!!b.chair||people.some(i=>i.id===user&&i.enabled),people,epoch:Number(log[0]?.epoch||0),log:b.chair?log:[]}
}
export async function permission(tx,user,state,p){
 const person=state.people.find(i=>i.id===p.target)
 if(!state.chair||p.epoch!==state.epoch||p.target===user||!person||!['替代','裁判','核验','复核','委员'].includes(person.slot)||typeof p.on!=='boolean'||person.enabled===p.on)throw Error('无授予权限、岗位不相容或记录已更新')
 await tx.query('insert into pkc_documents_private.crew_rights(epoch,actor,target,enabled) values($1,$2,$3,$4)',[state.epoch+1,user,p.target,p.on])
 return {epoch:state.epoch+1}
}
export function validate(state,c,user){
 const ref=state.people.find(i=>i.id===c?.ref&&i.enabled)
 if(!ref||ref.id===user||!Array.isArray(c.production)||!Array.isArray(c.commentary))throw Error('请选择已授权的其他裁判')
 const members=[c.ref,...c.production,...c.commentary]
 if(new Set(members).size!==members.length||members.some(id=>!state.people.some(i=>i.id===id)))throw Error('人员不在名单或岗位重复')
 return {ref:c.ref,generation:ref.generation,production:c.production,commentary:c.commentary}
}
export async function record(tx,user,id,version,crew){
 await tx.query('insert into pkc_documents_private.crew_changes(mid,version,actor,crew) values($1,$2,$3,$4)',[id,version,user,JSON.stringify(crew)])
}
export async function change(tx,user,state,m,p){
 if(!state.chair||!m.staffOpen||p.rev!==m.rev||!m.scheduled_at)throw Error('已开赛、无权限或版本过期')
 const crew=validate(state,p.crew,user)
 if(m.crew&&Object.keys(crew).every(key=>JSON.stringify(crew[key])===JSON.stringify(m.crew[key])))throw Error('人员安排未变化')
 if(m.id===match&&(m.crew?.ref!==crew.ref||m.crew?.generation!==crew.generation)){
  const slot=state.people.find(i=>i.id===crew.ref).slot
  await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user])
  if(slot!==state.slot){
   await tx.query("select public.preview_original_ops('assign',$1::jsonb)",[JSON.stringify({match,version:m.rev,data:{value:slot}})])
  }else{
   await tx.query("insert into pkc_documents_private.op_log values($1,$2,$3,'主席','assign',$4,clock_timestamp())",[match,m.rev+1,user,JSON.stringify({value:slot})])
   await tx.query('update pkc_documents_private.op_sheet set rev=rev+1 where mid=$1',[match])
  }
  await tx.query(`update pkc_documents_private.op_sheet set state=(state-'checkin'-'brief')||'{"phase":"准备","signed":[]}'::jsonb where mid=$1`,[match])
 }
 await record(tx,user,m.id,m.version+1,crew)
 return {version:m.version+1}
}
export async function publicCrew(db){
 const {rows}=await db.query(`select distinct on(mid) mid,crew from pkc_documents_private.crew_changes order by mid,version desc`)
 const {rows:people}=await db.query('select * from '+dir)
 const nickname=id=>people.find(p=>p.id===id)?.alias
 return Object.fromEntries(rows.map(({mid,crew:c})=>[mid,{
  ref:people.find(p=>p.id===c.ref&&p.enabled&&p.generation===c.generation)?.alias||null,
  production:c.production.map(nickname).filter(Boolean),commentary:c.commentary.map(nickname).filter(Boolean)
 }]))
}
