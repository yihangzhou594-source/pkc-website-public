import {teamOpenSql,matchOpenSql} from './participation-match.mjs';
import {rosterEnabled} from './accepted-roster.mjs';
import {eventAuthority,admitted} from './event.mjs';
import {all,one,stmt,batch,guard,err,now,id,text,privateText,int,assertRole,internalEnabled,activePredicate,registrationMode,teamIdentifier,uuidSql,adminForMatch,isAdminSQL,seasonMatchSql} from './common.mjs';
import {matchDuration,scheduleWindowSql,overlapsSql,readPolicy,policyDuration} from './schedule-policy.mjs';
const columns=`m.id,m.code,m.round,m.stage,m.team_a,m.team_b,ta.name AS team_a_name,tb.name AS team_b_name,m.best_of,m.scheduled_at,${matchDuration('m')} AS duration_minutes,m.referee_id,m.director_id,m.commentator_id,m.published,m.version, (SELECT er.action FROM oa_event_releases er WHERE er.match_id=m.id ORDER BY er.release_revision DESC LIMIT 1)='publish' AS event_release_active, r.alias AS referee_name, d.alias AS director_name,c.alias AS commentator_name,
 ((${adminForMatch('r','m')} AND r.epoch=m.referee_epoch) AND (m.director_id IS NULL OR (${adminForMatch('d','m')} AND d.epoch=m.director_epoch)) AND (m.commentator_id IS NULL OR (${adminForMatch('c','m')} AND c.epoch=m.commentator_epoch))) AS crew_valid, EXISTS(SELECT 1 FROM oa_match_operations active_ops WHERE active_ops.match_id=m.id AND active_ops.retired_at IS NULL) AS operations_locked`;
const joins=`FROM matches m JOIN teams ta ON ta.id=m.team_a JOIN teams tb ON tb.id=m.team_b JOIN people r ON r.id=m.referee_id LEFT JOIN people d ON d.id=m.director_id LEFT JOIN people c ON c.id=m.commentator_id`;
function scope(a){
 if(a.role==='chair')return {sql:'1',params:[]};
 if(a.role==='admin')return {
  sql:`((m.published=1 AND m.referee_id IS NOT ? AND m.director_id IS NOT ? AND m.commentator_id IS NOT ?)
    OR (m.referee_id=? AND m.referee_epoch=?) OR (m.director_id=? AND m.director_epoch=?) OR (m.commentator_id=? AND m.commentator_epoch=?))`,
  params:[a.id,a.id,a.id,a.id,a.epoch,a.id,a.epoch,a.id,a.epoch]
 };
 return {sql:'m.published=1 AND ? IN(m.team_a,m.team_b)',params:[a.team_id]};
}
// Both the picker and the transactional write require a current-season, linked
// participant. A merely similar team name, prefix or old local account is insufficient.
function eligibleTeam(env){
 if(!registrationMode(env))return '1';
 if(env.OA_MAIN_AUTH_ENABLED!=='1')return '0';
 if(rosterEnabled(env))return `${teamOpenSql(env,'t.id')} AND substr(t.id,1,9)='spring27:' AND ${uuidSql('substr(t.id,10)')} AND EXISTS(SELECT 1 FROM oa_accepted_roster_teams ar WHERE ar.season='2027-spring' AND t.id='spring27:'||ar.team_id AND t.name=ar.name COLLATE BINARY)`;
 return `substr(t.id,1,9)='spring27:' AND ${uuidSql('substr(t.id,10)')} AND (EXISTS(
  SELECT 1 FROM people reg WHERE reg.team_id=t.id AND reg.enabled=1 AND reg.role IN ('captain','member')
  AND reg.external_provider='hkul-main' AND ${uuidSql('reg.external_subject')}
  AND (SELECT a.action FROM audit a WHERE a.target=reg.id AND (a.action IN ('registration_login','main_login') OR a.action GLOB 'registration_revoke_*')
       ORDER BY a.rowid DESC LIMIT 1) IN ('registration_login','main_login')))`;
}
export async function listMatches(env,actor){const active=activePredicate(actor),s=scope(actor);return all(env.DB,`SELECT ${columns},NOT (${matchOpenSql(env)}) AS participation_frozen ${joins} WHERE ${active.sql} AND ${s.sql} AND (${seasonMatchSql(env)}) ORDER BY m.round,m.scheduled_at,m.code`,...active.params,...s.params);}
export async function listTeams(env,actor){const active=activePredicate(actor);if(actor.role==='chair'){const teams=await all(env.DB,`SELECT t.id,t.name,t.version FROM teams t WHERE ${active.sql} AND ${eligibleTeam(env)} ORDER BY t.name`,...active.params);if(!rosterEnabled(env))return teams;const ids=admitted(await eventAuthority(env,'read').catch(()=>({archived:true})));return teams.filter(t=>ids.has(t.id));}if(actor.role==='admin'){const s=scope(actor);return all(env.DB,`SELECT t.id,t.name,t.version FROM teams t WHERE ${active.sql} AND EXISTS(SELECT 1 FROM matches m WHERE t.id IN(m.team_a,m.team_b) AND ${s.sql} AND (${seasonMatchSql(env)})) ORDER BY t.name`,...active.params,...s.params);}return all(env.DB,`SELECT id,name,version FROM teams WHERE ${active.sql} AND id=?`,...active.params,actor.team_id);}
const optionalId=v=>v===undefined||v===null||v===''?null:text(v,80);
function data(payload){
 const d={code:privateText(payload.code,40),round:int(payload.round,1,50),stage:privateText(payload.stage,40),team_a:teamIdentifier(payload.team_a),team_b:teamIdentifier(payload.team_b),best_of:int(payload.best_of,3,7),scheduled_at:text(payload.scheduled_at,40),referee_id:text(payload.referee_id,80),director_id:optionalId(payload.director_id),commentator_id:optionalId(payload.commentator_id)};
 if(![3,5,7].includes(d.best_of)||d.team_a===d.team_b)throw err('赛制或双方队伍不正确。');
 const crew=[d.referee_id,d.director_id,d.commentator_id].filter(Boolean);if(new Set(crew).size!==crew.length)throw err('同一场次的裁判、导播和解说不得重复。');
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|\+08:00)$/.test(d.scheduled_at)||!Number.isFinite(Date.parse(d.scheduled_at)))throw err('请填写香港时间（+08:00）或明确 UTC 时间。');
 const raw=d.scheduled_at,ms=Date.parse(raw),local=new Date(ms+(raw.endsWith('+08:00')?28800000:0)).toISOString();if(local.slice(0,16)!==raw.slice(0,16)||(raw.length>16&&raw[16]===':'&&local.slice(17,19)!==raw.slice(17,19)))throw err('日期或时间无效。');
 d.scheduled_at=new Date(ms).toISOString();if(payload.duration_minutes!==undefined&&payload.duration_minutes!==null)d.duration_minutes=int(payload.duration_minutes,15,720);return d;
}
const releaseSql='EXISTS(SELECT 1 FROM release_control WHERE singleton=1 AND internal_enabled=1)';
export function preflight(env,d,exclude,at){
 // Reserve a full half-open interval, with explicit per-match duration.
 // Admins may be dual-identity players, but never as crew for their own team.
 const eligible=(optional)=>`${optional?'? IS NULL OR ':''}EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.enabled=1 AND ((p.role='admin' AND p.team_id IS NULL) OR (p.role IN ('captain','member') AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=p.id) AND p.team_id IS NOT NULL AND p.team_id NOT IN (?,?))))`;
 const params=[d.scheduled_at,at,d.scheduled_at,d.team_a,d.team_b,d.referee_id,d.team_a,d.team_b,d.director_id,d.director_id,d.team_a,d.team_b,d.commentator_id,d.commentator_id,d.team_a,d.team_b,
  d.scheduled_at,d.duration_minutes,exclude,d.code,d.team_a,d.team_b,d.team_a,d.team_b,d.referee_id,d.director_id,d.commentator_id,d.referee_id,d.director_id,d.commentator_id,d.referee_id,d.director_id,d.commentator_id];
 const sql=`? > ? AND ? > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND EXISTS(SELECT 1 FROM teams t WHERE t.id=? AND ${eligibleTeam(env)}) AND EXISTS(SELECT 1 FROM teams t WHERE t.id=? AND ${eligibleTeam(env)})
  AND (${eligible(false)}) AND (${eligible(true)}) AND (${eligible(true)})
  AND EXISTS(SELECT 1 FROM (SELECT ? AS start,? AS duration) proposed WHERE ${registrationMode(env)?scheduleWindowSql('proposed.start','proposed.duration'):'1'}
  AND NOT EXISTS(SELECT 1 FROM matches m WHERE m.id<>? AND (m.code=? COLLATE NOCASE OR ((${overlapsSql('proposed.start','proposed.duration')}) AND
  (m.team_a IN(?,?) OR m.team_b IN(?,?) OR m.referee_id IN(?,?,?) OR m.director_id IN(?,?,?) OR m.commentator_id IN(?,?,?))))))`;
 return {sql,params};
}
export async function saveMatch(env,actor,payload){
 assertRole(actor,'chair');const db=env.DB,at=now(),d=data(payload),matchId=payload.id?text(payload.id,80):id(),existing=payload.id?await one(db,`SELECT id,version,published,scheduled_at,${matchDuration('matches')} AS duration_minutes FROM matches WHERE id=?`,matchId):null;
 if(rosterEnabled(env)){const ids=admitted(await eventAuthority(env,'read'));if(!ids.has(d.team_a)||!ids.has(d.team_b))throw err('当前正式报名队伍无法核实。',409);}
 if(payload.id&&!existing)throw err('场次不存在。',404);
 if(existing&&int(payload.version,1,Number.MAX_SAFE_INTEGER)!==existing.version)throw err('场次版本已变化，请刷新。',409);
 if(existing&&await one(db,"SELECT 1 FROM oa_event_releases er WHERE er.match_id=? AND er.action='publish' AND er.release_revision=(SELECT MAX(release_revision) FROM oa_event_releases WHERE match_id=er.match_id)",matchId))throw err('本场已正式发布；请先在主站赛程明确撤回本场后再调整。',409);
 if(existing?.published&&!await internalEnabled(env))throw err('已发布赛程的改动尚未启用。',403);
 if(existing&&await one(db,'SELECT id FROM oa_match_operations WHERE match_id=? AND retired_at IS NULL',matchId))throw err('场次已锁定赛务。仅未开赛时，主席可先明确注销旧赛务，再调整排期。',409);
 if(d.duration_minutes===undefined)d.duration_minutes=existing?.duration_minutes??policyDuration(await readPolicy(env),d.best_of);
 const durationWrite=stmt(db,'INSERT INTO oa_match_schedule_duration(match_id,minutes) VALUES(?,?) ON CONFLICT(match_id) DO UPDATE SET minutes=excluded.minutes',matchId,d.duration_minutes);
 const pre=preflight(env,d,matchId,at),fields=[d.code,d.round,d.stage,d.team_a,d.team_b,d.best_of,d.scheduled_at,d.referee_id,d.director_id,d.commentator_id];
 if(existing){const gate=`EXISTS(SELECT 1 FROM matches WHERE id=? AND version=? AND scheduled_at>? AND scheduled_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (published=0 OR (?=1 AND ${releaseSql}))) AND NOT EXISTS(SELECT 1 FROM oa_match_operations WHERE match_id=? AND retired_at IS NULL) AND NOT EXISTS(SELECT 1 FROM oa_event_releases er WHERE er.match_id=? AND er.action='publish' AND er.release_revision=(SELECT MAX(release_revision) FROM oa_event_releases WHERE match_id=er.match_id)) AND ${pre.sql}`;
  await batch(db,[guard(db,actor,'match_update',matchId,gate,[matchId,existing.version,at,!registrationMode(env)&&String(env.OA_FORMAL_ENABLED)==='1'?1:0,matchId,matchId,...pre.params],at),stmt(db,`UPDATE matches SET code=?,round=?,stage=?,team_a=?,team_b=?,best_of=?,scheduled_at=?,referee_id=?,director_id=?,commentator_id=?,referee_epoch=(SELECT epoch FROM people WHERE id=?),director_epoch=(SELECT epoch FROM people WHERE id=?),commentator_epoch=(SELECT epoch FROM people WHERE id=?),version=version+1,updated_at=? WHERE id=? AND version=?`,...fields,d.referee_id,d.director_id,d.commentator_id,at,matchId,existing.version),durationWrite]);
  return {id:matchId,version:existing.version+1};
 }
 if(payload.version!==undefined&&payload.version!==null)throw err('新场次不应填写版本。');
 await batch(db,[guard(db,actor,'match_create',matchId,pre.sql,pre.params,at),stmt(db,`INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,director_id,commentator_id,referee_epoch,director_epoch,commentator_epoch,published,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,(SELECT epoch FROM people WHERE id=?),(SELECT epoch FROM people WHERE id=?),(SELECT epoch FROM people WHERE id=?),0,1,?,?)`,matchId,...fields,d.referee_id,d.director_id,d.commentator_id,at,at),durationWrite]);
 return {id:matchId,version:1};
}
export async function publishMatch(env,actor,payload){
 assertRole(actor,'chair');if(!await internalEnabled(env))throw err('内部办理及赛程发布尚未启用。',403);if(registrationMode(env))throw err('本届赛事请前往主站赛程统一发布；正式发布后工作台同时生效。',409);
 const db=env.DB,matchId=text(payload.id,80),version=int(payload.version,1,Number.MAX_SAFE_INTEGER),current=await one(db,`SELECT matches.*,${matchDuration('matches')} AS duration_minutes FROM matches WHERE id=?`,matchId),at=now();
 if(!current)throw err('场次不存在。',404);const pre=preflight(env,current,matchId,at);
 await batch(db,[guard(db,actor,'match_publish',matchId,`EXISTS(SELECT 1 FROM matches WHERE id=? AND version=? AND published=0 AND scheduled_at>? AND scheduled_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')) AND ${releaseSql} AND ${pre.sql} AND EXISTS(SELECT 1 FROM matches m JOIN people r ON r.id=m.referee_id LEFT JOIN people d ON d.id=m.director_id LEFT JOIN people c ON c.id=m.commentator_id WHERE m.id=? AND r.epoch=m.referee_epoch AND (m.director_id IS NULL OR d.epoch=m.director_epoch) AND (m.commentator_id IS NULL OR c.epoch=m.commentator_epoch))`,[matchId,version,at,...pre.params,matchId],at),stmt(db,'UPDATE matches SET published=1,version=version+1,updated_at=? WHERE id=? AND version=?',at,matchId,version)]);
 return {id:matchId,version:version+1};
}
