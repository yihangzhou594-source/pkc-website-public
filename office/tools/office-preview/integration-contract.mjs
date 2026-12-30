// Local synthetic integration reference. No production credentials, service keys or personal data.
import {createHash} from 'node:crypto'
import {publicCrew} from './crew.mjs'
const hash=s=>createHash('sha256').update(s).digest('hex')
const sid='2027-spring-preview',series='pkc-2027-spring-preview'
const iso=t=>t==null?null:new Date(t).toISOString()
const playerId=(id,seasonId)=>'p_'+hash(seasonId+'|'+id).slice(0,32)
const safeText=v=>String(v||'').trim().slice(0,100)
const dict=x=>Object.fromEntries(x)
export async function installIntegration(db){
 await db.exec(`create table if not exists pkc_documents_private.integration_map(
  season_id text not null,match_id uuid primary key,match_key text not null,unique(season_id,match_key));
 create table if not exists pkc_documents_private.integration_catalog_state(
  season_id text primary key,version integer not null,digest text not null,updated_at timestamptz not null,payload jsonb not null);
 create table if not exists pkc_documents_private.integration_candidates(
  match_id uuid not null,source_version integer not null,payload jsonb not null,disposition text not null,received_at timestamptz not null default now(),primary key(match_id,source_version));
 create table if not exists pkc_documents_private.integration_candidate_reviews(match_id uuid not null,source_version integer not null,actor uuid not null,decision text not null,reason text not null,reviewed_at timestamptz not null default now(),primary key(match_id,source_version),foreign key(match_id,source_version) references pkc_documents_private.integration_candidates);
 revoke all on pkc_documents_private.integration_map,pkc_documents_private.integration_catalog_state,pkc_documents_private.integration_candidates,pkc_documents_private.integration_candidate_reviews from public,anon,authenticated;`)
 // Explicit fixture-only mapping. Real-season mappings must be provisioned and confirmed, never inferred from code aliases.
 await db.query(`insert into pkc_documents_private.integration_map(season_id,match_id,match_key)
 select $1,id,match_code from tournament_matches where match_code in ('R16-M1','R16-M2','R16-M3')
 on conflict do nothing`,[sid])
}
export async function catalog(db){
 return db.transaction(async tx=>{
  await tx.exec('lock table tournament_matches,pkc_documents_private.schedule_events,pkc_documents_private.crew_changes,pkc_documents_private.op_sheet,pkc_documents_private.integration_catalog_state in share row exclusive mode')
  const {rows}=await tx.query(`select m.*,x.match_key,b.actors,q.state
   from pkc_documents_private.integration_map x join tournament_matches m on m.id=x.match_id
   left join pkc_documents_private.op_binding b on b.mid=m.id and b.enabled
   left join pkc_documents_private.op_sheet q on q.mid=m.id
   where x.season_id=$1 and m.scheduled_at is not null and (b.mid is not null or exists(select 1 from pkc_documents_private.schedule_events e where e.mid=m.id and action='publish'))
   order by m.match_no,m.match_code`,[sid])
  const names=(await tx.query('select id,name,team_id,captain from preview_users where team_id is not null order by id')).rows
  const teamIds=[...new Set(rows.flatMap(m=>[m.team_one_id,m.team_two_id]).filter(Boolean))]
  const teams=teamIds.map(id=>{
   const members=names.filter(p=>p.team_id===id)
   return {teamId:id,teamName:safeText(members.find(p=>p.captain)?.name?.replace(/队长$/,'')||'待定队伍'),
    players:members.map(p=>({playerId:playerId(p.id,sid),nickname:safeText(p.name)}))}
  })
  const crew=await publicCrew(tx)
  const matches=rows.map(m=>{
   const p={matchId:m.id,matchCode:m.match_code,matchKey:m.match_key,round:String(m.round_no),stage:m.stage,bestOf:m.best_of,teamIds:[m.team_one_id,m.team_two_id],scheduledAt:iso(m.scheduled_at),status:m.status,crewAliases:crew[m.id]||{ref:null,production:[],commentary:[]}}
   // Only export signed, currently valid lineup; no raw UID, verification or student photo.
   if(m.state?.signed?.includes('A')&&m.state.signed.includes('B')){
    const lookup=dict(Object.entries(m.actors||{}).map(([id,slot])=>[slot,playerId(id,sid)]))
    p.lineup={home:m.state.lines.A.map(x=>lookup[x]),away:m.state.lines.B.map(x=>lookup[x])}
   }
   return p
  })
  const body={schemaVersion:1,seasonId:sid,seriesId:series,teams,matches}
  const digest=hash(JSON.stringify(body))
  const old=(await tx.query('select * from pkc_documents_private.integration_catalog_state where season_id=$1',[sid])).rows[0]
  if(old?.digest===digest)return old.payload
  const payload={...body,version:(old?.version||0)+1,updatedAt:new Date().toISOString()}
  await tx.query(`insert into pkc_documents_private.integration_catalog_state values($1,$2,$3,$4,$5)
    on conflict(season_id) do update set version=excluded.version,digest=excluded.digest,updated_at=excluded.updated_at,payload=excluded.payload`,
    [sid,payload.version,digest,payload.updatedAt,JSON.stringify(payload)])
  return payload
 })
}
const keys=new Set(['seasonId','seriesId','matchId','matchKey','recordVersion','teamIds','score','status','winnerTeamId','gameIds'])
function bad(s){throw Error(s)}
export async function ingestCandidate(db,p){
 if(!p||Object.keys(p).some(k=>!keys.has(k))||p.seasonId!==sid||p.seriesId!==series||!Number.isSafeInteger(p.recordVersion)||p.recordVersion<1||!['pending','final','conflict'].includes(p.status))bad('候选赛果契约不符')
 if(!Array.isArray(p.teamIds)||p.teamIds.length!==2||new Set(p.teamIds).size!==2||!Array.isArray(p.score)||p.score.length!==2||p.score.some(x=>!Number.isInteger(x)||x<0)||!Array.isArray(p.gameIds)||new Set(p.gameIds).size!==p.gameIds.length||p.gameIds.some(x=>typeof x!=='string'||!x||x.length>100))bad('队伍、比分或小局编号无效')
 return db.transaction(async tx=>{
  await tx.exec('lock table pkc_documents_private.integration_candidates in share row exclusive mode')
  const m=(await tx.query(`select m.*,x.match_key,q.state from pkc_documents_private.integration_map x join tournament_matches m on m.id=x.match_id
  left join pkc_documents_private.op_sheet q on q.mid=m.id where x.season_id=$1 and x.match_id::text=$2 and x.match_key=$3 and m.scheduled_at is not null`,[sid,p.matchId,p.matchKey])).rows[0]
  if(!m||JSON.stringify([m.team_one_id,m.team_two_id])!==JSON.stringify(p.teamIds))bad('场次映射或队伍顺序不符')
  const earliest=(await tx.query('select * from pkc_documents_private.integration_candidates where match_id=$1 order by source_version desc limit 1',[m.id])).rows[0]
  if(earliest&&p.recordVersion<earliest.source_version)bad('旧版候选赛果')
  if(earliest&&p.recordVersion===earliest.source_version){
   if(JSON.stringify(Object.entries(earliest.payload).sort())!==JSON.stringify(Object.entries(p).sort()))bad('同一版本内容冲突')
   return {status:earliest.disposition,duplicate:true}
  }
  const win=Math.floor(m.best_of/2)+1
  if(p.score.some(x=>x>win)||(p.status==='final'&&(p.score.filter(x=>x===win).length!==1||p.winnerTeamId!==p.teamIds[p.score.indexOf(win)])))bad('候选比分或胜方不符合BO')
  let status='pending'
  if(m.winner_team_id||m.team_one_score!=null||m.team_two_score!=null)status='official_exists'
  else if(p.status==='conflict')status='conflict'
  else if(p.status==='final'){
   const actual=m.state&&[m.state.A,m.state.B]
   status=actual&&['待归档','归档'].includes(m.state.phase)?JSON.stringify(actual)===JSON.stringify(p.score)?'ready_for_review':'conflict':'awaiting_referee'
  }
  await tx.query('insert into pkc_documents_private.integration_candidates(match_id,source_version,payload,disposition) values($1,$2,$3,$4)',[m.id,p.recordVersion,JSON.stringify(p),status])
  return {status,duplicate:false}
 })
}
export async function candidateQueue(db,user){
 const chair=await db.query(`select 1 from pkc_documents_private.op_binding b where b.enabled and b.actors->>$1='主席' and pkc_documents_private.is_chair($1::uuid) and not('主席'=any(b.conflicts)) and not pkc_documents_private.is_recused_for(null,b.mid::text,$1::uuid)`,[user])
 if(!chair.rows.length)bad('仅主席可核对候选赛果')
 return (await db.query(`select distinct on(c.match_id) c.match_id,c.source_version,c.payload,c.disposition,c.received_at,r.decision,r.reviewed_at from pkc_documents_private.integration_candidates c left join pkc_documents_private.integration_candidate_reviews r using(match_id,source_version) join pkc_documents_private.op_binding b on b.mid=c.match_id where b.enabled and b.actors->>$1='主席' and pkc_documents_private.is_chair($1::uuid) and not('主席'=any(b.conflicts)) and not pkc_documents_private.is_recused_for(null,b.mid::text,$1::uuid) order by c.match_id,c.source_version desc`,[user])).rows
}

// Review does not write official score/standings. Actual final-result adapter must be verified separately.
export async function reviewCandidate(db,user,{matchId,sourceVersion,decision,reason,confirmed}){
 if(confirmed!==true||!['confirm','reject'].includes(decision)||typeof reason!=='string'||!reason.trim()||reason.length>220)bad('请明确确认并填写核对意见')
 return db.transaction(async tx=>{
  await tx.exec('lock table pkc_documents_private.integration_candidates,pkc_documents_private.integration_candidate_reviews,pkc_documents_private.op_sheet in share row exclusive mode')
  const chair=await tx.query(`select 1 from pkc_documents_private.op_binding b where b.enabled and b.mid::text=$2 and b.actors->>$1='主席' and pkc_documents_private.is_chair($1::uuid) and not('主席'=any(b.conflicts)) and not pkc_documents_private.is_recused_for(null,b.mid::text,$1::uuid)`,[user,matchId])
  if(!chair.rows.length)bad('仅本场获授权主席可确认候选赛果')
  const c=(await tx.query(`select c.*,q.state,q.binding,m.team_one_id,m.team_two_id,m.winner_team_id,m.team_one_score,m.team_two_score, to_jsonb(b) current_binding from pkc_documents_private.integration_candidates c join tournament_matches m on m.id=c.match_id left join pkc_documents_private.op_sheet q on q.mid=c.match_id join pkc_documents_private.op_binding b on b.mid=c.match_id where c.match_id::text=$1 order by c.source_version desc limit 1`,[matchId])).rows[0]
  if(!c||c.source_version!==sourceVersion)bad('候选已变更，请重新核对')
  if(decision==='confirm'&&(JSON.stringify(c.binding)!==JSON.stringify(c.current_binding)||JSON.stringify(c.payload.teamIds)!==JSON.stringify([c.team_one_id,c.team_two_id])||c.payload.status!=='final'||!['待归档','归档'].includes(c.state?.phase)||JSON.stringify([c.state.A,c.state.B])!==JSON.stringify(c.payload.score)||c.winner_team_id||c.team_one_score!=null||c.team_two_score!=null))bad('裁判记录尚未完成、比分不一致或已存在正式赛果')
  const old=(await tx.query('select decision,reason from pkc_documents_private.integration_candidate_reviews where match_id=$1 and source_version=$2',[matchId,sourceVersion])).rows[0]
  if(old){if(old.decision!==decision||old.reason!==reason)bad('该版本已处理');return {decision,duplicate:true}}
  await tx.query('insert into pkc_documents_private.integration_candidate_reviews(match_id,source_version,actor,decision,reason) values($1,$2,$3,$4,$5)',[matchId,sourceVersion,user,decision,reason])
  return {decision,duplicate:false,officialResultChanged:false}
 })
}
