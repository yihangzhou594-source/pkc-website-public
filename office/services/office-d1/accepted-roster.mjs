import {all,one,stmt,batch,guard,err,now,id,digest,assertRole,registrationMode,validUuid} from './common.mjs';
const season='2027-spring',origin='https://example-project.supabase.invalid';
const fail=()=>err('正式报名名册无法核实，请稍后重试。',503);
const conflict=()=>err('名册版本不一致，请刷新并重新同步；旧记录不会被覆盖。',409);
// Keep public messages generic; only fixed diagnostic stages reach private scheduler logs.
function marked(error,stage){const e=error instanceof Error?error:fail();if(!e.rosterStage)e.rosterStage=stage;return e;}
export const rosterEnabled=env=>env.OA_ROSTER_SYNC_ENABLED==='1'&&registrationMode(env)&&env.OA_MAIN_AUTH_ENABLED==='1';
export const rosterAutoEnabled=env=>rosterEnabled(env)&&env.OA_ROSTER_AUTO_SYNC_ENABLED==='1';
const count=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const validName=(s,max)=>typeof s==='string'&&s.trim()===s&&s.length>=1&&s.length<=max&&!/[@\u0000-\u001f\u007f]|[0-9]{8}/.test(s);
const uuid=s=>validUuid(s)&&s===s.toLowerCase();
const iso=s=>typeof s==='string'&&s.length<=40&&/^\d{4}-\d\d-\d\dT/.test(s)&&Number.isFinite(Date.parse(s));
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
async function fetchRpc(env,rpc,autoStatus=false){
 const auto=rpc==='pkc_oa_accepted_roster_auto_v1'||rpc==='pkc_oa_accepted_team_status_snapshot_v1'&&autoStatus;
 if(!auto&&!['pkc_oa_accepted_roster_v1','pkc_oa_ccso_roster_v1','pkc_oa_accepted_team_status_snapshot_v1'].includes(rpc))throw fail();
 const secret=auto?env.OA_ROSTER_READ_SECRET:env.OA_EVENT_CONTROL;
 if(typeof env.OA_MAIN_PUBLIC_KEY!=='string'||!env.OA_MAIN_PUBLIC_KEY||!/^([0-9a-f]{64})$/.test(secret||''))throw marked(fail(),'rpc_config');
 let value,stage='rpc_fetch';
 try{
  const response=await fetch(origin+'/rest/v1/rpc/'+rpc,{method:'POST',headers:{'Content-Type':'application/json',apikey:env.OA_MAIN_PUBLIC_KEY,...(env.OA_MAIN_PUBLIC_KEY.split('.').length===3?{Authorization:'Bearer '+env.OA_MAIN_PUBLIC_KEY}:{}),[auto?'x-pkc-roster-read':'x-pkc-control']:secret},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(6500),body:'{}'});
  stage='rpc_status';
  // Workerd does not implement redirect:'error'. Manual mode never follows redirects; reject every non-2xx explicitly.
  if(!response.ok||response.redirected)throw fail();
  stage='rpc_body';
  // Enforce a fixed byte limit even if the remote service is misconfigured.
  const reader=response.body?.getReader();if(!reader)throw fail();const chunks=[];let n=0;
  try{for(;;){const {done,value:v}=await reader.read();if(done)break;n+=v.length;if(n>128*1024){await reader.cancel();throw fail();}chunks.push(v);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let i=0;for(const chunk of chunks){bytes.set(chunk,i);i+=chunk.length;}
  stage='rpc_json';
  value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch{throw marked(fail(),stage);}
 return value;
}
async function authority(env,rpc){const v=await fetchRpc(env,rpc);try{return await validateAuthority(v);}catch(e){throw marked(e,'authority_validate');}}
export async function rosterAuthority(env){return authority(env,'pkc_oa_accepted_roster_v1');}
async function rosterAutoAuthority(env){return authority(env,'pkc_oa_accepted_roster_auto_v1');}
// The independent status RPC must describe the *same* authoritative season
// revision and every accepted team, not merely the active subset. Never rewrite
// the historical roster, nor infer active status from an omitted team.
export function validateParticipationAuthority(v,roster){
 if(!exact(v,['season','revision','teams'])||v.season!==season||v.revision!==roster.revision||!Array.isArray(v.teams)||v.teams.length!==roster.teams.length)throw fail();
 const ids=new Set(roster.teams.map(t=>t.id)),seen=new Set();
 const rows=v.teams.map(t=>{if(!exact(t,['team_id','status','revision'])||!ids.has(t.team_id)||seen.has(t.team_id)||!['active','withdrawn','disqualified'].includes(t.status)||t.revision!==(t.status==='active'?0:1))throw fail();seen.add(t.team_id);return {team_id:t.team_id,status:t.status,status_revision:t.revision};});
 return rows.sort((a,b)=>a.team_id.localeCompare(b.team_id));
}
const participationEnabled=env=>env.OA_PARTICIPATION_FREEZE_ENABLED==='1';
async function markParticipationUnavailable(env,attempt){
 if(!participationEnabled(env)||!env.DB)return;
 // Do not let a slow failed fetch invalidate a newer successfully synced snapshot.
 try{await stmt(env.DB,`INSERT INTO oa_team_participation_sync_state(season,healthy,as_of,revision) VALUES(?,0,?,0) ON CONFLICT(season) DO UPDATE SET healthy=0,as_of=excluded.as_of WHERE oa_team_participation_sync_state.as_of<=excluded.as_of`,season,attempt).run();}catch{}
}
export async function validateAuthority(v){
 if(!exact(v,['season','archived','revision','as_of','team_count','member_count','teams'])||v.season!==season||typeof v.archived!=='boolean'||!Number.isSafeInteger(v.revision)||v.revision<1||!iso(v.as_of)||Date.parse(v.as_of)>Date.now()+60000||Date.parse(v.as_of)<Date.now()-5*60*1000||!count(v.team_count,20)||!count(v.member_count,120)||!Array.isArray(v.teams)||v.teams.length!==v.team_count)throw fail();
 if(v.archived)throw err('此赛季已归档，停止名册同步及导出。',409);
 const ids=new Set(),slots=new Set(),names=new Set(),subjects=new Set(),teams=[];
 for(const t of v.teams){
  if(!exact(t,['team_id','team_name','slot','roster_size','members'])||!uuid(t.team_id)||!validName(t.team_name,40)||!Number.isSafeInteger(t.slot)||t.slot<1||t.slot>20||ids.has(t.team_id)||slots.has(t.slot)||names.has(t.team_name.toLowerCase())||![5,6].includes(t.roster_size)||!Array.isArray(t.members)||t.members.length!==t.roster_size)throw fail();
  ids.add(t.team_id);slots.add(t.slot);names.add(t.team_name.toLowerCase());const members=[];
  for(const m of t.members){
   if(!exact(m,['subject','alias','role'])||!uuid(m.subject)||!validName(m.alias,40)||!['captain','member'].includes(m.role)||subjects.has(m.subject))throw fail();
   subjects.add(m.subject);members.push({id:await digest('pkc-roster-v1\0'+season+'\0'+m.subject),alias:m.alias,role:m.role});
  }
  if(members.filter(m=>m.role==='captain').length!==1)throw fail();
  members.sort((a,b)=>a.id.localeCompare(b.id));teams.push({id:t.team_id,name:t.team_name,slot:t.slot,members});
 }
 if(subjects.size!==v.member_count)throw fail();
 teams.sort((a,b)=>a.slot-b.slot);
 return {as_of:new Date(v.as_of).toISOString(),revision:v.revision,hash:await digest(JSON.stringify(teams)),team_count:teams.length,member_count:subjects.size,teams};
}
export async function readLocalRoster(env,extraStatements=[]){
 const db=env.DB;
 // Read all three tables in one D1 transaction, avoiding torn snapshots during concurrent sync.
 const [snap,ts,ms,...extraResults]=await db.batch([stmt(db,'SELECT * FROM oa_accepted_roster_snapshots WHERE season=?',season),stmt(db,'SELECT team_id AS id,name,slot FROM oa_accepted_roster_teams WHERE season=? ORDER BY slot',season),stmt(db,'SELECT subject_key AS id,team_id,alias,role FROM oa_accepted_roster_members WHERE season=? ORDER BY subject_key',season),...extraStatements]);
 const state=snap.results[0]||null,teams=ts.results.map(t=>({...t,members:ms.results.filter(m=>m.team_id===t.id).map(({id,alias,role})=>({id,alias,role}))}));
 if(state&&(teams.length!==state.team_count||ms.results.length!==state.member_count||await digest(JSON.stringify(teams))!==state.snapshot_hash))throw conflict();
 if(!state&&(teams.length||ms.results.length))throw conflict();
 return {state,teams,...(extraStatements.length?{extraResults}:{})};
}
async function status(env){
 const {state,teams}=await readLocalRoster(env);
 const conflicts=await one(env.DB,`SELECT count(*) AS n FROM oa_accepted_roster_teams r WHERE r.season=? AND NOT EXISTS(SELECT 1 FROM teams t WHERE t.id='spring27:'||r.team_id AND t.name=r.name COLLATE BINARY)`,season);
 return {season,synced:!!state,as_of:state?.as_of||null,team_count:state?.team_count||0,member_count:state?.member_count||0,teams,schedule_conflicts:conflicts.n};
}
function canAppend(old,next){
 const byId=new Map(next.teams.map(t=>[t.id,t]));
 return old.teams.every(t=>JSON.stringify(t)===JSON.stringify(byId.get(t.id)));
}
export async function syncRoster(env,actor,payload){
 assertRole(actor,'chair');if(!rosterEnabled(env))throw err('名册同步尚未启用。',404);
 if(!exact(payload,['confirmed'])||payload.confirmed!==true)throw err('请先确认同步。');
 return syncFromAuthority(env,actor);
}
// The scheduler is intentionally not an OA principal. No fake people/session or role elevation.
export async function autoSyncRoster(env){
 if(!rosterAutoEnabled(env))return {state:'disabled'};
 if(!env.DB)throw marked(fail(),'d1_binding');
 const value=await syncFromAuthority(env,null);
 return {state:'synced',as_of:value.as_of,team_count:value.team_count,member_count:value.member_count,schedule_conflicts:value.schedule_conflicts};
}
async function syncFromAuthority(env,actor){
 const attempt=now();try{return await syncRosterSnapshot(env,actor,attempt);}catch(e){await markParticipationUnavailable(env,attempt);throw e;}
}
async function syncRosterSnapshot(env,actor,attempt){
 const fresh=await (actor?rosterAuthority(env):rosterAutoAuthority(env)),db=env.DB,at=now();
 let participation=null;if(participationEnabled(env)){try{participation=validateParticipationAuthority(await fetchRpc(env,'pkc_oa_accepted_team_status_snapshot_v1',!actor),fresh);}catch(e){throw marked(e,'authority_validate');}}
 let previous;try{previous=await readLocalRoster(env);}catch(e){throw marked(e,'d1_read');}
 if(!canAppend(previous,fresh)||previous.state&&(fresh.as_of<previous.state.as_of||fresh.revision<previous.state.revision||fresh.as_of===previous.state.as_of&&fresh.hash!==previous.state.snapshot_hash))throw marked(conflict(),'reconcile');
 const prev=previous.state;
 // CAS and current chair session verified inside the same D1 transaction as every insert.
 const sql=(prev?'EXISTS(SELECT 1 FROM oa_accepted_roster_snapshots WHERE season=? AND snapshot_hash=? AND as_of=? AND revision=?)':'NOT EXISTS(SELECT 1 FROM oa_accepted_roster_snapshots WHERE season=?)')+(participation?' AND NOT EXISTS(SELECT 1 FROM oa_team_participation_sync_state WHERE season=? AND (as_of>? OR revision>?))':'');
 const params=[...(prev?[season,prev.snapshot_hash,prev.as_of,prev.revision]:[season]),...(participation?[season,attempt,fresh.revision]:[])];
 const ts=JSON.stringify(fresh.teams.map(({id,name,slot})=>({id,name,slot})));
 const ms=JSON.stringify(fresh.teams.flatMap(t=>t.members.map(m=>({...m,team_id:t.id}))));
 if(!actor&&!rosterAutoEnabled(env))throw err('自动名册同步尚未启用。',404);
 const fence=actor?guard(db,actor,'accepted_roster.sync',season,sql,params,at):stmt(db,`INSERT INTO oa_accepted_roster_auto_audit(id,season,at,source_as_of,revision,team_count,member_count,proof) VALUES(?,?,?,?,?,?,?,CASE WHEN (${sql}) THEN 1 ELSE 0 END)`,id(),season,at,fresh.as_of,fresh.revision,fresh.team_count,fresh.member_count,...params);
 try{await batch(db,[fence,
  stmt(db,`INSERT INTO oa_accepted_roster_teams(season,team_id,name,slot) SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.slot') FROM json_each(?) WHERE 1 ON CONFLICT(season,team_id) DO NOTHING`,season,ts),
  stmt(db,`INSERT INTO oa_accepted_roster_members(season,subject_key,team_id,alias,role) SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.team_id'),json_extract(value,'$.alias'),json_extract(value,'$.role') FROM json_each(?) WHERE 1 ON CONFLICT(season,subject_key) DO NOTHING`,season,ms),
  // No existing teams, accounts or matches are updated. Historical name collision is surfaced in status.
  stmt(db,`INSERT OR IGNORE INTO teams(id,name,version,created_at,updated_at) SELECT 'spring27:'||team_id,name,1,?,? FROM oa_accepted_roster_teams WHERE season=?`,at,at,season),
  stmt(db,`INSERT INTO oa_accepted_roster_snapshots(season,as_of,revision,snapshot_hash,team_count,member_count,synced_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(season) DO UPDATE SET as_of=excluded.as_of,revision=excluded.revision,snapshot_hash=excluded.snapshot_hash,team_count=excluded.team_count,member_count=excluded.member_count,synced_at=excluded.synced_at`,season,fresh.as_of,fresh.revision,fresh.hash,fresh.team_count,fresh.member_count,at),
  ...(participation?[
   stmt(db,`INSERT INTO oa_team_participation_authority(season,team_id,status,status_revision,as_of) SELECT ?,json_extract(value,'$.team_id'),json_extract(value,'$.status'),json_extract(value,'$.status_revision'),? FROM json_each(?) WHERE 1 ON CONFLICT(season,team_id) DO UPDATE SET status=excluded.status,status_revision=excluded.status_revision,as_of=excluded.as_of`,season,attempt,JSON.stringify(participation)),
   stmt(db,`INSERT INTO oa_team_participation_sync_state(season,healthy,as_of,revision) VALUES(?,1,?,?) ON CONFLICT(season) DO UPDATE SET healthy=1,as_of=excluded.as_of,revision=excluded.revision`,season,attempt,fresh.revision)
  ]:[])
 ]);}catch(e){throw marked(e,'d1_commit');}
 try{return await status(env);}catch(e){throw marked(e,'d1_postcheck');}
}
function csvCell(v){v=String(v);if(/^[\s]*[=+\-@]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"';}
export async function rosterRead(path,env,actor){
 assertRole(actor,'chair');if(!rosterEnabled(env))throw err('名册功能尚未启用。',404);
 if(path==='/api/roster/status')return status(env);
 const fresh=await rosterAuthority(env),{state,teams}=await readLocalRoster(env);
 if(!state||state.snapshot_hash!==fresh.hash||fresh.as_of<state.as_of||fresh.revision<state.revision)throw conflict();
 if(path==='/api/roster/live-export'&&Date.now()-Date.parse(state.as_of)>24*60*60*1000)throw conflict();
 if(path==='/api/roster/live-export')return {attachment:true,name:'pkc-accepted-roster-2027-spring.json',type:'application/json; charset=utf-8',body:JSON.stringify({schema:'pkc-accepted-roster-v1',season,as_of:state.as_of,team_count:state.team_count,member_count:state.member_count,teams})};
 if(path==='/api/roster/export'){
  const privateRoster=await fetchRpc(env,'pkc_oa_ccso_roster_v1');
  const rows=verifyCcso(privateRoster,fresh,teams);
  return {attachment:true,name:'pkc-ccso-historical-template-draft-2027-spring.csv',type:'text/csv; charset=utf-8',body:'\ufeff'+[['Export No.','Group','Team (as registered)','Role','Name as registered','HKU UID','Full name in English','English name verification','Game nickname','English game nickname (optional)'],...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n'};
 }
 throw err('接口不存在。',404);
}
function legalName(value){return typeof value==='string'&&value===value.trim()&&value.length>0&&value.length<=120&&!/[\u0000-\u001f\u007f]/.test(value)&&/[A-Za-z]/.test(value);}
export function verifyCcso(v,fresh,teams){
 if(!exact(v,['season','archived','revision','as_of','team_count','member_count','rows'])||v.season!==season||v.archived!==false||v.revision!==fresh.revision||!iso(v.as_of)||Date.parse(v.as_of)<Date.parse(fresh.as_of)||Date.parse(v.as_of)>Date.now()+60000||v.team_count!==fresh.team_count||v.member_count!==fresh.member_count||!Array.isArray(v.rows)||v.rows.length!==fresh.member_count)throw conflict();
 const observed=[],uids=new Set(),numbers=new Set(),rows=[];
 for(const r of v.rows){
  if(!exact(r,['export_no','group','slot','team_name','role','name_as_registered','hku_uid','full_name_english','english_name_verified','game_alias','game_alias_english'])||!Number.isSafeInteger(r.export_no)||r.export_no<1||r.export_no>v.member_count||numbers.has(r.export_no)||r.group!==null||!Number.isSafeInteger(r.slot)||r.slot<1||r.slot>20||!validName(r.team_name,40)||!['captain','member'].includes(r.role)||!legalName(r.name_as_registered)||!legalName(r.full_name_english)||typeof r.hku_uid!=='string'||!/^\d{10}$/.test(r.hku_uid)||uids.has(r.hku_uid)||r.english_name_verified!==true||!validName(r.game_alias,40)||!(r.game_alias_english===null||r.game_alias_english===''||validName(r.game_alias_english,40)))throw conflict();
  numbers.add(r.export_no);uids.add(r.hku_uid);observed.push(JSON.stringify([r.slot,r.team_name,r.role,r.game_alias]));rows.push([r.export_no,'',r.team_name,r.role,r.name_as_registered,r.hku_uid,r.full_name_english,'Verified',r.game_alias,r.game_alias_english||'']);
 }
 const expected=teams.flatMap(t=>t.members.map(m=>JSON.stringify([t.slot,t.name,m.role,m.alias])));
 if(JSON.stringify(observed.sort())!==JSON.stringify(expected.sort()))throw conflict();
 return rows.sort((a,b)=>a[0]-b[0]);
}