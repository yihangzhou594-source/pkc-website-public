// Loopback only. No production credentials, betting service or writes outside PGlite.
import {install,access,permission,validate,record,change} from './crew.mjs'
import {match} from './database.mjs'
const ids=[match,...[2,3].map(n=>match.slice(0,-1)+n)]
export async function prepare(db){
 await install(db)
 await db.exec(`create table pkc_documents_private.schedule_events(
 mid uuid references tournament_matches,version integer,action text,actor uuid,
 stamp timestamptz default clock_timestamp(),snapshot jsonb,details jsonb,primary key(mid,version))`)
 for(const n of [2,3])await db.query(`insert into tournament_matches(id,match_code,match_no,team_one_id,team_two_id,scheduled_at)
 select $1,$2,$3,team_two_id,team_one_id,null from tournament_matches where id=$4`,[ids[n-1],'R16-M'+n,n,match])
}
function check(details){
 const {at,place,mode,reason}=details
 if(!/^2027-\d\d-\d\dT\d\d:\d\d$/.test(at))throw Error('请填写 2027 年香港时间')
 const ms=Date.parse(at+':00+08:00')
 if(!Number.isFinite(ms)||new Date(ms+28800000).toISOString().slice(0,16)!==at||at<'2027-01-25'||at>='2027-02-06'&&at<'2027-02-15'||ms<=Date.now())throw Error('时间无效、已过期或处于休赛期')
 if(!['线上','线下'].includes(mode)||[reason,place].some(v=>typeof v!=='string'||!v.trim()||v.length>200))throw Error('请填写形式、地点或房间及排期依据')
 return new Date(ms).toISOString()
}
export function manage(db,user,action,p={}){
 return db.transaction(async tx=>{
  await tx.exec('lock table tournament_matches,pkc_documents_private.op_binding,pkc_documents_private.schedule_events in share row exclusive mode')
  const state=await access(tx,user)
  if(action==='access')return {admin:state.admin,chair:state.chair}
  if(action==='permission')return permission(tx,user,state,p)
  if(!state.admin||!state.chair&&!['list','save'].includes(action))throw Error('没有排期权限')
  if(action!=='list'&&p.epoch!==state.epoch)throw Error('人员权限已变更，请刷新')
  const {rows}=await tx.query(`select m.*,to_jsonb(m) snapshot,
   regexp_replace(a.name,'队长$','') home,regexp_replace(b.name,'队长$','') away,
   exists(select 1 from pkc_documents_private.op_binding where mid=m.id)
    or exists(select 1 from pkc_result_private.approved_schedules where match_id=m.id)
    or exists(select 1 from pkc_documents_private.documents where match_id::text=m.id::text and state in ('approved','archived'))
    or m.status is distinct from 'scheduled' or (m.scheduled_at is not null and m.scheduled_at<=now()) or m.team_one_score is not null
    or m.team_two_score is not null or m.winner_team_id is not null as locked,
   coalesce((select jsonb_agg(to_jsonb(e) order by version desc) from pkc_documents_private.schedule_events e where e.mid=m.id),'[]') history
   from tournament_matches m join teams x on x.id=m.team_one_id join teams y on y.id=m.team_two_id
   join preview_users a on a.id=x.captain_id join preview_users b on b.id=y.captain_id
   where m.id in ($1,$2,$3) order by m.match_no`,ids)
  const {rows:changes}=await tx.query('select * from pkc_documents_private.crew_changes order by version desc')
  for(const m of rows){
   const duties=changes.filter(d=>d.mid===m.id)
   const bound=m.id===match
   m.crew=duties[0]?.crew
   m.duties=duties
   m.version=Math.max(m.history[0]?.version||0,duties[0]?.version||0)
   m.epoch=state.epoch
   m.people=state.people
   m.chair=state.chair
   m.log=state.log
   m.rev=bound?state.rev:0
   m.staffOpen=!!m.scheduled_at&&m.status==='scheduled'&&m.team_one_score==null&&m.team_two_score==null&&!m.winner_team_id&&
    (bound?state.game===0&&['准备','局间'].includes(state.phase):Date.parse(m.scheduled_at)>Date.now())
   m.reconfirm=bound&&(state.signed.length>0||state.phase==='局间')
  }
  if(action==='list')return rows
  const m=rows.find(r=>r.id===p.id)
  if(action==='staff'&&m&&m.version===p.version)return change(tx,user,state,m,p)
  if(!m||m.locked||m.version!==p.version||action==='save'&&JSON.stringify(m.snapshot)!==JSON.stringify(p.snapshot)||!['save','publish'].includes(action))throw Error('场次已锁定或版本过期，请刷新')
  const last=m.history[0]
  const details=action==='save'?{at:p.at,mode:p.mode,place:p.place,reason:p.reason,crew:validate(state,p.crew,user),epoch:state.epoch}:last?.details
  if(action==='publish'&&(last?.action!=='save'||last.version!==m.version||last.details.epoch!==state.epoch||JSON.stringify(last.snapshot)!==JSON.stringify(m.snapshot)))throw Error('请重新核对并保存草稿')
  const start=check(details)
  const chosen=validate(state,details.crew,user)
  const sameDay=rows.filter(x=>x.id!==m.id&&x.scheduled_at&&new Date(Date.parse(x.scheduled_at)+28800000).toISOString().slice(0,10)===details.at.slice(0,10)&&([x.team_one_id,x.team_two_id].some(t=>[m.team_one_id,m.team_two_id].includes(t))||[x.crew?.ref,...(x.crew?.production||[]),...(x.crew?.commentary||[])].some(t=>[chosen.ref,...chosen.production,...chosen.commentary].includes(t))))
  const warnings=sameDay.map(x=>'同日比赛可能重叠：'+x.match_code+'，请核对时间及人员安排')
  if(action==='publish'){
   const crew=chosen
   if(sameDay.some(x=>Date.parse(x.scheduled_at)===Date.parse(start)))throw Error('同队或工作人员同时开赛撞期')
   await record(tx,user,m.id,m.version+1,crew)
   const conflict=await tx.query(`select 1 from tournament_matches where id<>$1 and scheduled_at=$2 and
    (team_one_id in ($3,$4) or team_two_id in ($3,$4))`,[m.id,start,m.team_one_id,m.team_two_id])
   if(conflict.rows.length)throw Error('同队已有同时开赛的场次')
   await tx.query('update tournament_matches set scheduled_at=$1 where id=$2',[start,m.id])
  }
  await tx.query('insert into pkc_documents_private.schedule_events(mid,version,actor,action,snapshot,details) values($1,$2,$3,$4,$5,$6)',[m.id,m.version+1,user,action,JSON.stringify(m.snapshot),JSON.stringify(details)])
  return {version:m.version+1,warnings}
 })
}
