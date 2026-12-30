export function err(message,status=400){return Object.assign(new Error(message),{status});}
export const now=()=>new Date().toISOString();
export const id=()=>crypto.randomUUID();
export const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
export const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
export function text(value,max,required=true){if(value===undefined||value===null){if(!required)return '';throw err('请填写必填项。');}if(typeof value!=='string')throw err('文本格式不正确。');const v=value.trim();if((required&&!v)||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))throw err('文本缺失、过长或包含非法字符。');return v;}
export function int(value,min,max){if(!Number.isSafeInteger(value)||value<min||value>max)throw err('数字或版本不正确。');return value;}
export function privateText(value,max,required=true){const v=text(value,max,required);if(/\b\d{10}\b|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(v))throw err('请勿填写学号或电子邮件等个人资料。');return v;}
export const stmt=(db,sql,...params)=>params.length?db.prepare(sql).bind(...params):db.prepare(sql);
export const all=async(db,sql,...params)=>(await stmt(db,sql,...params).all()).results||[];
export const one=async(db,sql,...params)=>await stmt(db,sql,...params).first();
export const publicUser=a=>{
 const account=a.account_role??a.role,player=['captain','member'].includes(account),dual=Number(a.admin_grant)===1&&player;
 const base={id:a.id,alias:a.alias,role:a.role,team_id:a.team_id,enabled:!!a.enabled,version:a.version};
 if(!dual)return base;
 const active=a.active_identity??(a.role==='admin'?'admin':'player');
 return {...base,active_identity:active,dual:true,player_role:account,player_team_id:a.account_team_id??a.team_id,...(a.player_access_blocked?{player_access_blocked:true}:{})};
};
// Dual-identity SQL helpers. Existing single-role rows keep working unchanged.
// A player-row admin grant is valid only while an active admin identity session
// exists; pure admin rows are never combined with a team.
export const adminGrantSQL=alias=>`EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=${alias}.id)`;
export const isAdminSQL=alias=>`((${alias}.role='admin' AND ${alias}.team_id IS NULL) OR (${alias}.role IN ('captain','member') AND ${adminGrantSQL(alias)}))`;
export const adminForMatch=(alias,match)=>`(${alias}.enabled=1 AND ((${alias}.role='admin' AND ${alias}.team_id IS NULL) OR (${alias}.role IN ('captain','member') AND ${adminGrantSQL(alias)} AND ${alias}.team_id IS NOT NULL AND ${alias}.team_id NOT IN (${match}.team_a,${match}.team_b))))`;
export async function batch(db,statements){try{return await db.batch(statements);}catch(e){if(/constraint|unique|abort|proof|immutable/i.test(String(e?.message)))throw err('权限、状态或版本已变更，请刷新并核对后重试。',409);throw e;}}
// An attempted write renders this CHECK-backed audit insert first in the SAME D1 batch.
// When any concurrent role, team, session, version, or domain condition changes,
// proof=0 aborts the batch; neither audit nor later business mutations persist.
// A linked, pure admin whose accepted player role is not yet adopted has
// no authority to act as a conflict-free admin. Authentication attaches this
// key for the applicable production mode. Recheck at the same SQL snapshot,
// not against a previous JS authorization response. No raw identity is bound.
export const participationEnabled=env=>env.OA_PARTICIPATION_FREEZE_ENABLED==='1'&&registrationMode(env);
const freshParticipation=col=>`${col}>strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 minutes') AND ${col}<=strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 minute')`;
export const participationActiveSql=teamExpr=>`EXISTS(SELECT 1 FROM oa_team_participation_authority pa JOIN oa_team_participation_sync_state ps ON ps.season=pa.season WHERE pa.season='2027-spring' AND 'spring27:'||pa.team_id=${teamExpr} AND pa.status='active' AND pa.status_revision=0 AND ps.healthy=1 AND ${freshParticipation('pa.as_of')} AND ${freshParticipation('ps.as_of')} AND NOT EXISTS(SELECT 1 FROM oa_team_participation_freezes pf WHERE pf.season=pa.season AND pf.team_id=pa.team_id))`;
export async function participationTeamActive(env,team){return !participationEnabled(env)||!!await one(env.DB,`SELECT 1 WHERE ${participationActiveSql('?')}`,team);}
function participationActorFence(actor){return actor?.participation_gate===true&&['captain','member'].includes(actor.role)?' AND ('+participationActiveSql('p.team_id')+')':'';}
function rosterActorFence(actor){
 const key=actor?.roster_conflict_key;
 if(key==null)return {sql:'',params:[]};
 if(actor.role!=='admin'||actor.active_role!=='base'||!(/^[a-f0-9]{64}$/).test(key))return {sql:' AND 0',params:[]};
 return {sql:" AND NOT EXISTS(SELECT 1 FROM oa_accepted_roster_members arm WHERE arm.season='2027-spring' AND arm.subject_key=?)",params:[key]};
}
export function guard(db,actor,action,target,conditionSql='1',params=[],at=now()){
 const fence=rosterActorFence(actor);
 return stmt(db,`INSERT INTO audit(id,actor_id,action,target,at,proof) VALUES(?,?,?,?,?, CASE WHEN EXISTS(
  SELECT 1 FROM people p JOIN sessions s ON s.person_id=p.id LEFT JOIN oa_session_identities si ON si.session_hash=s.hash
  WHERE p.id=? AND p.enabled=1 AND p.epoch=? AND p.version=? AND s.hash=? AND s.epoch=p.epoch AND s.expires_at>? AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
  AND ((si.active_role='admin' AND p.role IN ('captain','member') AND ${adminGrantSQL('p')} AND ?='admin' AND ? IS NULL)
       OR (si.active_role IS NULL AND p.role=? AND p.team_id IS ?))${fence.sql}${participationActorFence(actor)}
 ) AND (${conditionSql}) THEN 1 ELSE 0 END)`,id(),actor.id,action,target,at,actor.id,actor.epoch,actor.version,actor.session_hash,at,actor.role,actor.team_id,actor.role,actor.team_id,...fence.params,...params);
}
export function anonymousGuard(db,action,target,conditionSql,params=[],at=now()){
 return stmt(db,`INSERT INTO audit(id,actor_id,action,target,at,proof) VALUES(?,NULL,?,?,?,CASE WHEN (${conditionSql}) THEN 1 ELSE 0 END)`,id(),action,target,at,...params);
}
export const registrationMode=env=>env.OA_REGISTRATION_AUTH_ENABLED==='1';
export const validUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
// D1 limits the length of GLOB patterns. Check shape with short predicates.
export const uuidSql=column=>`(length(${column})=36 AND substr(${column},9,1)='-' AND substr(${column},14,1)='-' AND substr(${column},19,1)='-' AND substr(${column},24,1)='-' AND length(replace(${column},'-',''))=32 AND lower(replace(${column},'-','')) NOT GLOB '*[^0-9a-f]*')`;
export const registeredTeam=v=>typeof v==='string'&&v.startsWith('spring27:')&&validUuid(v.slice(9));
export function teamIdentifier(v){
 if(!registeredTeam(v)&&(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(v)))throw err('无效队伍编号。');
 return v;
}
// The identity RPC attests only to its caller. D1 logins cannot prove a complete roster.
// Formal workflow for real enrollment is enabled only once the authoritative
// roster projection and main identity bridge have both been explicitly enabled.
// Legacy test/manual workbenches retain their original independent flag.
export async function internalEnabled(env){return (!registrationMode(env)||(env.OA_ROSTER_SYNC_ENABLED==='1'&&env.OA_MAIN_AUTH_ENABLED==='1')) && String(env.OA_FORMAL_ENABLED)==='1' && (await one(env.DB,'SELECT internal_enabled FROM release_control WHERE singleton=1'))?.internal_enabled===1;}
// Do not open historical/manual-match IDs to current-season formal endpoints
// simply because the chair knows their IDs. The accepted projection is append-only.
export function seasonMatchSql(env,m='m'){
 if(!registrationMode(env))return '1';
 const current=k=>`substr(${m}.team_${k},1,9)='spring27:' AND ${uuidSql(`substr(${m}.team_${k},10)`)}`;
 const accepted=k=>`EXISTS(SELECT 1 FROM oa_accepted_roster_teams ar WHERE ar.season='2027-spring' AND ${m}.team_${k}='spring27:'||ar.team_id)`;
 return `(${current('a')}) AND (${current('b')})${env.OA_ROSTER_SYNC_ENABLED==='1'?` AND ${accepted('a')} AND ${accepted('b')}`:''}`;
}
export async function requireSeasonMatch(env,matchId){if(registrationMode(env)&&!await one(env.DB,`SELECT 1 FROM matches m WHERE m.id=? AND (${seasonMatchSql(env)})`,matchId))throw err('当前赛季场次不存在或正式录取名单尚未同步。',404);}
export function assertRole(a,...allowed){if(!allowed.includes(a?.role))throw err('此账号无权办理此事项。',403);}
export function activePredicate(actor,at=now()){
 const fence=rosterActorFence(actor);
 return {sql:`EXISTS(SELECT 1 FROM people p JOIN sessions s ON s.person_id=p.id LEFT JOIN oa_session_identities si ON si.session_hash=s.hash WHERE p.id=? AND p.enabled=1 AND p.epoch=? AND p.version=? AND s.hash=? AND s.epoch=p.epoch AND s.expires_at>? AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND ((si.active_role='admin' AND p.role IN ('captain','member') AND ${adminGrantSQL('p')} AND ?='admin' AND ? IS NULL) OR (si.active_role IS NULL AND p.role=? AND p.team_id IS ?))${fence.sql}${participationActorFence(actor)})`,params:[actor.id,actor.epoch,actor.version,actor.session_hash,at,actor.role,actor.team_id,actor.role,actor.team_id,...fence.params]};
}
