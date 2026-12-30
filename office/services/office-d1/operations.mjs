import {matchOpenSql,currentMatchOpen} from './participation-match.mjs';
import {all,one,stmt,batch,guard,err,now,id,text,privateText,int,internalEnabled,activePredicate,adminForMatch,seasonMatchSql,registrationMode,digest,uuidSql,validUuid} from './common.mjs';

export const BRIEFING_ITEMS=Object.freeze(['schedule','lineup','room','identity','rules','conduct','pause','result']);
const SIDES=['a','b'];
const actionKeys={initialize:['match_version'],retire:['confirmed','reason'],verify:['person_id','eligibility','identity'],arrival:['side','confirmed'],set_room:['room'],briefing:['checked'],lineup:['side','players'],sign_lineup:['confirmed','lineup_revision'],start_match:[],start_game:[],pause_start:['side','pause_kind'],pause_end:[],interrupt:['category'],continue:['confirmed'],finish_game:['winner_side'],apply_continuation:['ruling_id','schedule_reference','confirmed']};
const ROSTER_ROLES="('captain','member')";
const releaseSQL="EXISTS(SELECT 1 FROM release_control WHERE singleton=1 AND internal_enabled=1) AND EXISTS(SELECT 1 FROM oa_phase2_control WHERE singleton=1 AND operations_enabled=1)";
const denied=()=>{throw err('您无权办理本场赛务。',403);};
const invalid=(message='本场操作当前不符合办理条件。')=>{throw err(message,409);};
const side=v=>{if(!SIDES.includes(v))throw err('请选择有效队伍。');return v;};
const confirm=v=>{if(v!==true)throw err('请明确确认后再提交。');};
const resultEnum=v=>{if(!['pass','fail'].includes(v))throw err('核验结果只能为通过或未通过。');return v;};
const scopeActor=(a,m)=>{
 if(a.role==='chair')return {role:'chair',side:null};
 if(m.published!==1)return null;
 if(a.role==='admin'){
  if(m.referee_id===a.id&&m.referee_epoch===a.epoch)return {role:'referee',side:null};
  if((m.director_id===a.id&&m.director_epoch===a.epoch)||(m.commentator_id===a.id&&m.commentator_epoch===a.epoch))return {role:'crew',side:null};
 }
 if(['captain','member'].includes(a.role)&&[m.team_a,m.team_b].includes(a.team_id))return {role:a.role,side:a.team_id===m.team_a?'a':'b'};
 return null;
};
function validatePayload(p){
 if(!p||typeof p!=='object'||Array.isArray(p)||!Object.hasOwn(actionKeys,p.action))throw err('未知赛务操作。');
 const allowed=new Set(['match_id','version','action',...actionKeys[p.action]]);
 if(Object.keys(p).some(k=>!allowed.has(k)))throw err('提交内容包含未授权字段，请刷新。');
}
async function enabled(e){return String(e.OA_OPERATIONS_ENABLED)==='1'&&(await internalEnabled(e))&&(await one(e.DB,'SELECT operations_enabled FROM oa_phase2_control WHERE singleton=1'))?.operations_enabled===1;}
const matchFields=['id','version','team_a','team_b','best_of','scheduled_at','published','referee_id','referee_epoch','director_id','director_epoch','commentator_id','commentator_epoch'];
function snapshotMatch(m){return Object.fromEntries(matchFields.map(k=>[k,m[k]]));}
// SQLite D1 caps expression depth at 100. Group independent constraints into
// a balanced tree, and compare match fields in one type-preserving JSON tuple.
const allOf=conditions=>{
 if(conditions.length===1)return `(${conditions[0]})`;
 const h=Math.floor(conditions.length/2);
 return `(${allOf(conditions.slice(0,h))} AND ${allOf(conditions.slice(h))})`;
};
const anyOf=conditions=>{
 if(conditions.length===1)return `(${conditions[0]})`;
 const h=Math.floor(conditions.length/2);
 return `(${anyOf(conditions.slice(0,h))} OR ${anyOf(conditions.slice(h))})`;
};
export function operationSnapshotPredicate(s,mid){
 const e=path=>`json_extract(${s},'${path}')`;
 const roster=(key,team)=>{
  const path=`'$.roster.${key}'`,len=`json_array_length(${s},${path})`,each=`json_each(${s},${path}) rr`;
  const mismatch=anyOf(['pp.id IS NULL','pp.enabled<>1',`pp.team_id IS NOT ${team}`,"pp.role IS NOT json_extract(rr.value,'$.role')","pp.epoch IS NOT json_extract(rr.value,'$.epoch')"]);
  const accepted=`(SELECT count(*) FROM oa_accepted_roster_members ar WHERE ar.season='2027-spring' AND 'spring27:'||ar.team_id=${team})=${len}`;
  const registeredMatch=`NOT EXISTS(SELECT 1 FROM ${each} LEFT JOIN people pp ON pp.id=json_extract(rr.value,'$.id') LEFT JOIN oa_accepted_roster_members ar ON ar.season='2027-spring' AND ar.subject_key=json_extract(rr.value,'$.subject_key') AND 'spring27:'||ar.team_id=${team} AND ar.role=json_extract(rr.value,'$.role') WHERE ar.subject_key IS NULL OR pp.external_provider IS NOT 'hkul-main' OR NOT ${uuidSql('pp.external_subject')} OR COALESCE((SELECT a.action FROM audit a WHERE a.target=pp.id AND (a.action IN('registration_login','main_login') OR a.action GLOB 'registration_revoke_*') ORDER BY a.rowid DESC LIMIT 1),'') NOT IN('registration_login','main_login'))`;

  return allOf([
   `${len} IN(5,6)`,
   `(SELECT count(*) FROM people pp WHERE ${allOf(['pp.enabled=1',`pp.team_id=${team}`,`pp.role IN ${ROSTER_ROLES}`])})=${len}`,
   `(SELECT count(DISTINCT json_extract(rr.value,'$.id')) FROM ${each})=${len}`,
   `(SELECT count(*) FROM ${each} WHERE json_extract(rr.value,'$.role')='captain')=1`,
   `NOT EXISTS(SELECT 1 FROM ${each} LEFT JOIN people pp ON pp.id=json_extract(rr.value,'$.id') WHERE ${mismatch})`,
   `CASE WHEN ${e('$.registration_mode')}=1 THEN (${accepted}) AND (${registeredMatch}) ELSE 1 END`
  ]);
 };
 const crew=(k,required=false)=>{
  const valid=`EXISTS(SELECT 1 FROM people pp WHERE ${allOf([`pp.id=m.${k}_id`,adminForMatch('pp','m'),`pp.epoch=m.${k}_epoch`])})`;
  return required?valid:anyOf([`m.${k}_id IS NULL`,valid]);
 };
 const matchTuple=`json_array(${matchFields.map(k=>`m.${k}`).join(',')})=json_array(${matchFields.map(k=>e('$.match.'+k)).join(',')})`;
 return `EXISTS(SELECT 1 FROM matches m WHERE ${allOf([`m.id=${mid}`,'m.published=1',matchTuple,crew('referee',true),crew('director'),crew('commentator'),roster('a','m.team_a'),roster('b','m.team_b')])})`;
}
async function currentMatch(env,actor,matchId){
 const db=env.DB,a=activePredicate(actor);
 const m=await one(db,`SELECT m.*,COALESCE(((${adminForMatch('r','m')} AND r.epoch=m.referee_epoch) AND (m.director_id IS NULL OR (${adminForMatch('d','m')} AND d.epoch=m.director_epoch)) AND (m.commentator_id IS NULL OR (${adminForMatch('c','m')} AND c.epoch=m.commentator_epoch))),0) AS crew_valid FROM matches m LEFT JOIN people r ON r.id=m.referee_id LEFT JOIN people d ON d.id=m.director_id LEFT JOIN people c ON c.id=m.commentator_id WHERE m.id=? AND ${a.sql} AND (${seasonMatchSql(env)})`,matchId,...a.params);
 if(!m)throw err('场次不存在或会话已失效。',404);const sc=scopeActor(actor,m);if(!sc)denied();if((sc.role==='crew'||sc.role==='referee')&&m.crew_valid!==1)denied();return {m,sc};
}
async function currentOp(db,actor,matchId){const a=activePredicate(actor);return one(db,`SELECT o.*,${operationSnapshotPredicate('o.snapshot_json','o.match_id')} AS snapshot_valid FROM oa_match_operations o WHERE o.match_id=? AND o.retired_at IS NULL AND ${a.sql}`,matchId,...a.params);}
async function prepareRosters(env,m){
 const db=env.DB,registered=registrationMode(env),roster={a:[],b:[]},readiness={a:{accepted:0,linked:0},b:{accepted:0,linked:0}},source=[];
 let ready=true;
 for(const side of SIDES){
  const team=m['team_'+side];
  const rows=await all(db,`SELECT id,alias,role,epoch,external_provider,external_subject,(SELECT a.action FROM audit a WHERE a.target=people.id AND (a.action IN('registration_login','main_login') OR a.action GLOB 'registration_revoke_*') ORDER BY a.rowid DESC LIMIT 1) AS login_verdict FROM people WHERE enabled=1 AND team_id=? AND role IN ${ROSTER_ROLES} ORDER BY id`,team);
  if(!registered){roster[side]=rows.map(({id,alias,role,epoch})=>({id,alias,role,epoch}));readiness[side]={accepted:rows.length,linked:rows.length};if(![5,6].includes(rows.length)||rows.filter(x=>x.role==='captain').length!==1)ready=false;continue;}
  const expected=await all(db,"SELECT subject_key,alias,role FROM oa_accepted_roster_members WHERE season='2027-spring' AND team_id=? ORDER BY subject_key",team.slice(9));
  const byKey=new Map(expected.map(p=>[p.subject_key,p])),seen=new Set();
  for(const p of rows){
   if(p.external_provider!=='hkul-main'||!validUuid(p.external_subject)||!['registration_login','main_login'].includes(p.login_verdict))continue;
   const subject_key=await digest('pkc-roster-v1\0'+'2027-spring'+'\0'+p.external_subject.toLowerCase()),match=byKey.get(subject_key);
   if(!match||match.role!==p.role||seen.has(subject_key))continue;
   seen.add(subject_key);roster[side].push({id:p.id,alias:match.alias,role:p.role,epoch:p.epoch,subject_key});
   source.push({id:p.id,subject:p.external_subject});
  }
  readiness[side]={accepted:expected.length,linked:roster[side].length};
  if(![5,6].includes(expected.length)||expected.filter(x=>x.role==='captain').length!==1||rows.length!==expected.length||roster[side].length!==expected.length)ready=false;
 }
 return {ready,roster,readiness,source};
}
function stateInit(roster){const verification={};for(const key of SIDES)for(const p of roster[key])verification[p.id]={eligibility:'pending',identity:'pending'};return {phase:'setup',arrived:{a:false,b:false},arrival_times:{a:null,b:null},arrival_delay:{a:null,b:null},room:'',briefing:[],lineups:{a:[],b:[]},lineup_revision:0,signed:{a:false,b:false},verification,score:{a:0,b:0},game:null,completed_games:[]};}
function hasLineup(s,roster,key){return Array.isArray(s.lineups[key])&&s.lineups[key].length===5&&new Set(s.lineups[key]).size===5&&s.lineups[key].every(uid=>roster[key].some(p=>p.id===uid)&&s.verification[uid]?.eligibility==='pass'&&s.verification[uid]?.identity==='pass');}
const signedReady=(s,r)=>!!(s.arrived.a&&s.arrived.b&&s.room&&s.briefing.length===BRIEFING_ITEMS.length&&s.signed.a&&s.signed.b&&hasLineup(s,r,'a')&&hasLineup(s,r,'b'));
function resetSign(s){s.lineup_revision++;s.signed={a:false,b:false};if(s.phase==='setup')s.briefing=[];}
// Internal evidence hints, never automatic penalties or formal deadlines.
export function arrivalDelay(scheduledAt,arrivedAt){
 if(typeof scheduledAt!=='string'||typeof arrivedAt!=='string')return null;
 const planned=Date.parse(scheduledAt),actual=Date.parse(arrivedAt);if(!Number.isFinite(planned)||!Number.isFinite(actual))return null;
 const seconds=Math.max(0,(actual-planned)/1000);
 const candidate=seconds>=1800?'forfeit_review':seconds>=900?'first_game_five_ban_review':seconds>=300?'ordinary_reschedule_closed_review':null;
 return {seconds,candidate,nonofficial:true};
}
const prepPhases=['setup','ready','between_games'];
const flag=(game,type,side)=>{if(!game.flags.some(x=>x.type===type&&x.side===side))game.flags.push({type,side});};
function canSign(s,roster,key){return prepPhases.includes(s.phase)&&s.arrived.a&&s.arrived.b&&hasLineup(s,roster,'a')&&hasLineup(s,roster,'b')&&!s.signed[key];}
function actionsFor(sc,s,roster,{canEdit,frozen}){
 if(!canEdit||frozen)return [];
 if(sc.role==='captain')return canSign(s,roster,sc.side)?['sign_lineup']:[];
 if(sc.role!=='referee')return [];
 const a=[];
 if(prepPhases.includes(s.phase)){
  a.push('verify','lineup');if(s.phase==='setup'){if(!s.arrived.a||!s.arrived.b)a.push('arrival');a.push('set_room');if(s.room&&s.arrived.a&&s.arrived.b&&s.signed.a&&s.signed.b&&hasLineup(s,roster,'a')&&hasLineup(s,roster,'b')&&s.briefing.length===0)a.push('briefing');if(signedReady(s,roster))a.push('start_match');}
  else if(signedReady(s,roster))a.push('start_game');
 }
 if(s.phase==='playing'&&s.game){if(s.game.paused)a.push('pause_end');else if(s.game.interrupted)a.push('continue');else a.push('pause_start','interrupt','finish_game');}
 return a;
}
function scopedRoster(snap,s,sc){const out={a:[],b:[]};for(const k of SIDES){if(!['chair','referee'].includes(sc.role)&&sc.side!==k)continue;let rr=snap.roster[k];if(sc.role==='member')rr=rr.filter(x=>x.id===sc.actorId);out[k]=rr.map(p=>({id:p.id,alias:p.alias,role:p.role,eligibility:s.verification[p.id]?.eligibility??'pending',identity:s.verification[p.id]?.identity??'pending'}));}return out;}
function projectedState(s,sc){const full=['chair','referee'].includes(sc.role),q=structuredClone(s);delete q.verification;if(!full){for(const k of SIDES)if(k!==sc.side||sc.role!=='captain'){q.arrival_times[k]=null;q.arrival_delay[k]=null;}for(const k of SIDES)if(k!==sc.side||sc.role==='member')q.lineups[k]=sc.role==='member'&&k===sc.side?q.lineups[k].filter(x=>x===sc.actorId):[];q.completed_games=q.completed_games.map(({number,winner_side,started_at,finished_at})=>({number,winner_side,started_at,finished_at}));if(q.game)q.game={number:q.game.number,paused:!!q.game.paused,interrupted:!!q.game.interrupted,pause_counts:q.game.pause_counts,pause_seconds:q.game.pause_seconds,flags:q.game.flags};}return q;}
function rosterActor(sc,snap,actor){if(!['captain','member'].includes(sc.role))return true;return snap.match['team_'+sc.side]===actor.team_id&&snap.roster[sc.side].some(p=>p.id===actor.id&&p.epoch===actor.epoch&&p.role===actor.role);}
// Only structured, explicitly effective formal decisions affect the next permissible
//现场 action. Never calculate a sanction from a clock or an internal candidate.
async function effectiveRulings(env,m){
 if(env.OA_FORMAL_RULINGS_ENABLED!=='1')return [];
 return all(env.DB,`SELECT r.id,r.effect_json FROM oa_formal_rulings r JOIN oa_formal_ruling_events e ON e.ruling_id=r.id AND e.action='effective' WHERE r.match_id=? AND r.match_version=? AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events ze ON ze.ruling_id=z.id AND ze.action='effective' WHERE z.supersedes_id=r.id) ORDER BY r.created_at,r.id`,m.id,m.version);
}
const operationRulingGate=`NOT EXISTS(SELECT 1 FROM oa_formal_rulings r JOIN oa_formal_ruling_events e ON e.ruling_id=r.id AND e.action='effective' WHERE r.match_id=? AND r.match_version=? AND json_extract(r.effect_json,'$.type') IN('double_forfeit','single_forfeit') AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events ze ON ze.ruling_id=z.id AND ze.action='effective' WHERE z.supersedes_id=r.id))`;
function summarizeRulings(rows,op,s){
 const effects=rows.map(r=>({id:r.id,...JSON.parse(r.effect_json)}));
 const bans={a:{},b:{}};for(const e of effects.filter(x=>x.type==='ban')){const key=e.target_side,game=e.game_no;if(bans[key]&&Number.isInteger(game))bans[key][game]=Math.max(bans[key][game]||0,e.effective_ban);}
 return {bans,forfeit:effects.some(x=>['double_forfeit','single_forfeit'].includes(x.type)),continuation:effects.find(x=>x.type==='continuation'&&x.operation_id===op.id&&x.operation_version===op.version&&!s.formal_continuations?.includes(x.id))||null};
}
export async function operationsRead(match_id,env,actor){
 const db=env.DB,matchId=text(match_id,80),{m,sc}=await currentMatch(env,actor,matchId);sc.actorId=actor.id;
 const op=await currentOp(db,actor,matchId),canEdit=await enabled(env),participationOpen=await currentMatchOpen(env,matchId);
 const a=activePredicate(actor);const generation=Number((await one(db,`SELECT COALESCE(MAX(version),0) AS n FROM oa_match_operations WHERE match_id=? AND ${a.sql}`,matchId,...a.params))?.n??0);
 const history=sc.role==='chair'?{retired_operations:await all(db,`SELECT id,match_version,version,retired_at,retired_reason,created_at FROM oa_match_operations WHERE match_id=? AND retired_at IS NOT NULL AND ${a.sql} ORDER BY version DESC LIMIT 50`,matchId,...a.params)}:{};
 if(!op){const prep=participationOpen&&sc.role==='chair'&&registrationMode(env)&&m.published===1?await prepareRosters(env,m):null;const forfeit=(await effectiveRulings(env,m)).some(r=>['double_forfeit','single_forfeit'].includes(JSON.parse(r.effect_json).type));const actions=!forfeit&&participationOpen&&canEdit&&sc.role==='chair'&&m.published===1&&m.crew_valid===1&&(!prep||prep.ready)?['initialize']:[];return {operation:null,participation_frozen:!participationOpen,formal_forfeit:forfeit,actions,enabled:canEdit,initialize_version:generation,match_version:m.version,...(prep?{roster_readiness:prep.readiness}:{}),...history};}
 if(op.snapshot_valid&&op.match_version!==m.version)invalid('赛程版本已变更，请刷新。');
 const snap=JSON.parse(op.snapshot_json),s=JSON.parse(op.state_json);
 if(!rosterActor(sc,snap,actor))denied();
 if(sc.role==='referee'&&(snap.match.referee_id!==actor.id||snap.match.referee_epoch!==actor.epoch))denied();
 if(sc.role==='crew'&&!['director','commentator'].some(k=>snap.match[k+'_id']===actor.id&&snap.match[k+'_epoch']===actor.epoch))denied();
 const frozen=!op.snapshot_valid,actions=actionsFor(sc,s,snap.roster,{canEdit,frozen});
 const formal=summarizeRulings(await effectiveRulings(env,m),op,s);
 if(formal.forfeit)actions.splice(0);
 else if(formal.continuation){actions.splice(0);if(sc.role==='referee'&&canEdit&&!frozen)actions.push('apply_continuation');}
 if(!participationOpen){for(let i=actions.length-1;i>=0;i--)if(op.started_at===null||actions[i]==='start_game')actions.splice(i,1);}
 if(!formal.forfeit&&!formal.continuation&&canEdit&&sc.role==='chair'&&s.phase==='setup'&&op.started_at===null&&Date.parse(m.scheduled_at)>Date.now())actions.push('retire');
 return {enabled:canEdit,participation_frozen:!participationOpen,actions,match_version:m.version,initialize_version:generation,...history,operation:{id:op.id,match_id:op.match_id,version:op.version,frozen,role:sc.role,side:sc.side,match:{best_of:snap.match.best_of,team_a:snap.match.team_a,team_b:snap.match.team_b,scheduled_at:snap.match.scheduled_at},roster:scopedRoster(snap,s,sc),state:projectedState(s,sc),formal:{ban_deductions:formal.bans,forfeit:formal.forfeit,continuation_id:formal.continuation?.id??null},started_at:op.started_at,actions}};
}
async function initialize(p,env,actor,m,sc,at){
 if(sc.role!=='chair')denied();const previous=int(p.version??0,0,Number.MAX_SAFE_INTEGER-1);if(int(p.match_version,1,Number.MAX_SAFE_INTEGER)!==m.version)invalid('赛程已变更，请刷新后重新锁定。');
 if(m.published!==1||m.crew_valid!==1)invalid('必须先发布场次并核对当值人员。');
 const db=env.DB,{ready,roster,source}=await prepareRosters(env,m);if(!ready)invalid(registrationMode(env)?'须同步本届正式录取名册，且双方所有录取选手已通过官网账号登录工作台（人数及队长角色必须完全匹配）。':'双方必须各有 5 或 6 名有效队员，其中一名为队长。');
 const o=id(),snap=JSON.stringify({match:snapshotMatch(m),roster,registration_mode:registrationMode(env)?1:0}),s=stateInit(roster),st=JSON.stringify(s);
 const gate=`${releaseSQL} AND EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND ${matchOpenSql(env)}) AND NOT EXISTS(SELECT 1 FROM oa_match_operations WHERE match_id=? AND retired_at IS NULL) AND (SELECT COALESCE(MAX(version),0) FROM oa_match_operations WHERE match_id=?)=? AND EXISTS(SELECT 1 FROM (SELECT ? AS snapshot,? AS mid) z WHERE ${operationSnapshotPredicate('z.snapshot','z.mid')}) AND NOT EXISTS(SELECT 1 FROM json_each(?) proof WHERE NOT EXISTS(SELECT 1 FROM people pp WHERE pp.id=json_extract(proof.value,'$.id') AND pp.external_subject=json_extract(proof.value,'$.subject')))`;
 const next=previous+1;
 await batch(db,[guard(db,actor,'operation_initialize',o,gate,[m.id,m.id,m.id,previous,snap,m.id,JSON.stringify(source)],at),...(env.OA_FORMAL_RULINGS_ENABLED==='1'?[guard(db,actor,'operation_formal_ruling_proof',o,operationRulingGate,[m.id,m.version],at)]:[]),stmt(db,'INSERT INTO oa_match_operations(id,match_id,match_version,snapshot_json,state_json,version,created_at,updated_at,started_at) VALUES(?,?,?,?,?,?,?,?,NULL)',o,m.id,m.version,snap,st,next,at,at),event(db,o,m.id,next,actor.id,'initialize',at,{})]);
 return {id:o,version:next};
}
function event(db,op,match,version,actor,action,at,detail){return stmt(db,'INSERT INTO oa_match_operation_events(id,operation_id,match_id,version,actor_id,action,at,details_json) VALUES(?,?,?,?,?,?,?,?)',id(),op,match,version,actor,action,at,JSON.stringify(detail));}
function ensureRef(sc){if(sc.role!=='referee')denied();}
function transition(s,snap,sc,p,at){
 const r=snap.roster,action=p.action,game=s.game;let detail={};
 if(action==='sign_lineup'){
  if(sc.role!=='captain')denied();confirm(p.confirmed);const rev=int(p.lineup_revision,0,Number.MAX_SAFE_INTEGER);if(rev!==s.lineup_revision||!canSign(s,r,sc.side))invalid('阵容已变更或该队已确认，请重新核对。');s.signed[sc.side]=true;return {side:sc.side,lineup_revision:rev};
 }
 ensureRef(sc);
 switch(action){
  case 'verify':{
   if(!prepPhases.includes(s.phase))invalid();const uid=text(p.person_id,80),eligibility=resultEnum(p.eligibility),identity=resultEnum(p.identity);if(!Object.hasOwn(s.verification,uid))invalid('该账号不在本场锁定名单。');const old=s.verification[uid];if(old.eligibility===eligibility&&old.identity===identity)invalid('核验结果未发生变化。');s.verification[uid]={eligibility,identity};resetSign(s);detail={person_id:uid,eligibility,identity};break;
  }
  case 'arrival':{if(s.phase!=='setup')invalid();const k=side(p.side);confirm(p.confirmed);if(s.arrived[k])invalid('该队已签到。');s.arrived[k]=true;s.arrival_times[k]=at;s.arrival_delay[k]=arrivalDelay(snap.match.scheduled_at,at);detail={side:k,arrived_at:at,delay:s.arrival_delay[k]};break;}
  case 'set_room':{if(s.phase!=='setup')invalid();const room=privateText(p.room,80);if(s.room===room)invalid('房间未变更。');s.room=room;s.briefing=[];resetSign(s);detail={room};break;}
  case 'briefing':{if(s.phase!=='setup'||!s.room||!s.arrived.a||!s.arrived.b||!s.signed.a||!s.signed.b||!hasLineup(s,r,'a')||!hasLineup(s,r,'b')||!Array.isArray(p.checked)||p.checked.length!==BRIEFING_ITEMS.length||new Set(p.checked).size!==BRIEFING_ITEMS.length||!BRIEFING_ITEMS.every(k=>p.checked.includes(k)))invalid('八项赛前事项必须全部完成。');if(s.briefing.length===BRIEFING_ITEMS.length)invalid('已完成宣导。');s.briefing=[...BRIEFING_ITEMS];detail={checked:s.briefing};break;}
  case 'lineup':{if(!prepPhases.includes(s.phase))invalid();const k=side(p.side);if(!Array.isArray(p.players)||p.players.length!==5||new Set(p.players).size!==5||!p.players.every(uid=>typeof uid==='string'&&r[k].some(x=>x.id===uid)&&s.verification[uid]?.eligibility==='pass'&&s.verification[uid]?.identity==='pass'))invalid('必须选择该队五名已通过双项核验的锁定队员。');if(s.lineups[k].length===5&&p.players.every(uid=>s.lineups[k].includes(uid)))invalid('上场阵容未变更。');s.lineups[k]=[...p.players];resetSign(s);detail={side:k,players:[...p.players],lineup_revision:s.lineup_revision};break;}
  case 'start_match':{if(s.phase!=='setup'||!signedReady(s,r))invalid('必须完成签到、核验、阵容双签、房间和八项宣导。');s.phase='ready';detail={started_at:at};break;}
  case 'start_game':{if(!['ready','between_games'].includes(s.phase)||s.game||!signedReady(s,r)||s.score.a>=Math.ceil(snap.match.best_of/2)||s.score.b>=Math.ceil(snap.match.best_of/2))invalid('该局尚未满足开局条件。');s.phase='playing';s.game={number:s.completed_games.length+1,started_at:at,pause_counts:{a:0,b:0},pause_seconds:{a:0,b:0},paused:null,interrupted:null,flags:[]};detail={game:s.game.number};break;}
  case 'pause_start':{if(s.phase!=='playing'||!game||game.paused||game.interrupted)invalid();const k=side(p.side),kind=p.pause_kind??'other';if(!['equipment','network','health','other','bp_reset'].includes(kind))throw err('请选择有效暂停类型。');if(kind!=='bp_reset')game.pause_counts[k]++;game.paused={side:k,started_at:at,kind};if(kind!=='bp_reset'&&game.pause_counts[k]>2)flag(game,'pause_count_exceeded',k);detail={game:game.number,side:k,kind,counted:kind!=='bp_reset',count:game.pause_counts[k]};break;}
  case 'pause_end':{if(s.phase!=='playing'||!game?.paused||game.interrupted)invalid();const k=game.paused.side,elapsed=(Date.parse(at)-Date.parse(game.paused.started_at))/1000;if(elapsed<0)invalid('系统时钟异常，请重新操作。');const kind=game.paused.kind??'other';if(kind!=='bp_reset'){game.pause_seconds[k]+=elapsed;if(elapsed>300)flag(game,'pause_duration_exceeded',k);if(game.pause_seconds[k]>600)flag(game,'pause_total_exceeded',k);}game.paused=null;detail={game:game.number,side:k,kind,counted:kind!=='bp_reset',seconds:elapsed};break;}
  case 'interrupt':{if(s.phase!=='playing'||!game||game.paused||game.interrupted||!['technical','player_disconnect','external','other'].includes(p.category))invalid('请选择有效的中断类别，并确认当前无暂停。');game.interrupted={category:p.category,started_at:at};detail={game:game.number,category:p.category};break;}
  case 'continue':{if(s.phase!=='playing'||!game?.interrupted||game.paused)invalid();confirm(p.confirmed);detail={game:game.number,category:game.interrupted.category,resumed_at:at};game.interrupted=null;break;}
  case 'finish_game':{if(s.phase!=='playing'||!game||game.paused||game.interrupted)invalid('暂停或中断未结束，不得录入本局临时结果。');const k=side(p.winner_side);s.score[k]++;s.completed_games.push({...game,winner_side:k,finished_at:at});s.game=null;s.phase=s.score[k]>=Math.ceil(snap.match.best_of/2)?'complete':'between_games';detail={game:game.number,winner_side:k,provisional_score:{...s.score}};break;}
  default:throw err('未知赛务操作。');
 }
 return detail;
}
export async function operationsAction(payload,env,actor){
 validatePayload(payload);if(!await enabled(env))throw err('赛务办理尚未启用。',403);
 const db=env.DB,at=now(),matchId=text(payload.match_id,80),{m,sc}=await currentMatch(env,actor,matchId);
 if(payload.action==='initialize'){if((await effectiveRulings(env,m)).some(r=>['double_forfeit','single_forfeit'].includes(JSON.parse(r.effect_json).type)))invalid('正式弃权已生效，不得初始化现场比赛。');return initialize(payload,env,actor,m,sc,at);}
 const version=int(payload.version,1,Number.MAX_SAFE_INTEGER-1),op=await currentOp(db,actor,matchId);if(!op)invalid('尚未锁定本场名单。');if(op.version!==version)invalid('赛务版本已变更，请刷新。');
 if(payload.action==='retire'){
  if((await effectiveRulings(env,m)).some(r=>['double_forfeit','single_forfeit'].includes(JSON.parse(r.effect_json).type)))invalid('正式弃权已生效，不得删除当前现场证据。');
  if(sc.role!=='chair')denied();confirm(payload.confirmed);const reason=privateText(payload.reason,240),state=JSON.parse(op.state_json);
  if(op.started_at!==null||state.phase!=='setup'||Date.parse(m.scheduled_at)<=Date.parse(at))invalid('仅可在当前排期开始前作废尚未开赛的赛务。');
  const gate=`${releaseSQL} AND EXISTS(SELECT 1 FROM oa_match_operations o JOIN matches m ON m.id=o.match_id WHERE o.id=? AND o.version=? AND o.retired_at IS NULL AND o.started_at IS NULL AND json_extract(o.state_json,'$.phase')='setup' AND m.version=? AND m.scheduled_at>? AND m.scheduled_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
  await batch(db,[guard(db,actor,'operation_retire',op.id,gate,[op.id,version,m.version,at],at),...(env.OA_FORMAL_RULINGS_ENABLED==='1'?[guard(db,actor,'operation_formal_ruling_proof',op.id,operationRulingGate,[m.id,m.version],at)]:[]),stmt(db,'UPDATE oa_match_operations SET retired_at=?,retired_by=?,retired_reason=?,version=version+1,updated_at=? WHERE id=? AND version=? AND retired_at IS NULL',at,actor.id,reason,at,op.id,version),event(db,op.id,op.match_id,version+1,actor.id,'retire',at,{reason}),...(registrationMode(env)?[stmt(db,`UPDATE matches SET published=0,updated_at=? WHERE id=? AND version=? AND scheduled_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (SELECT action FROM oa_event_releases WHERE match_id=matches.id ORDER BY release_revision DESC LIMIT 1)='withdraw' AND NOT EXISTS(SELECT 1 FROM oa_match_operations x WHERE x.match_id=matches.id AND x.retired_at IS NULL)`,at,matchId,m.version)]:[])]);
  return {id:op.id,version:version+1};
 }
 if(!op.snapshot_valid||op.match_version!==m.version)invalid('赛务版本或锁定名单已变更，停止办理。');
 const snap=JSON.parse(op.snapshot_json),s=JSON.parse(op.state_json);
 if(!rosterActor(sc,snap,actor))denied();if(sc.role==='referee'&&snap.match.referee_id!==actor.id)denied();
 const formal=summarizeRulings(await effectiveRulings(env,m),op,s);
 if(formal.forfeit)invalid('正式弃权裁决已生效，不再生成虚构小局。');
 let detail;
 if(payload.action==='apply_continuation'){
  ensureRef(sc);confirm(payload.confirmed);const e=formal.continuation;
  if(!e||e.id!==payload.ruling_id||s.game||!['complete','between_games'].includes(s.phase))invalid('缺少当前有效续赛裁决或现场版本不符。');
  const schedule_reference=privateText(payload.schedule_reference,240);
  if(e.games.length!==s.completed_games.length||e.original_games.some((g,i)=>g.number!==s.completed_games[i].number||g.winner_side!==s.completed_games[i].winner_side))invalid('既有现场记录与裁决不一致。');
  // Original finish_game/BP evidence stays immutable. Projection records corrected
  // winner while preserving timestamps, pause flags, and all original events.
  s.completed_games=s.completed_games.map((g,i)=>({...g,winner_side:e.games[i].winner_side,original_winner_side:g.original_winner_side??g.winner_side,correction_ruling_id:e.id}));
  s.score=e.score;s.phase='between_games';s.formal_continuations=[...(s.formal_continuations||[]),e.id];resetSign(s);
  detail={ruling_id:e.id,original_games:e.original_games,games:e.games,score:e.score,schedule_reference};
 }else{
  if(formal.continuation)invalid('需先记录正式续赛安排、应用有效裁决并重新确认上场名单。');
  detail=transition(s,snap,sc,payload,at);
  if(payload.action==='start_game')detail.formal_ban={a:formal.bans.a[s.game.number]||0,b:formal.bans.b[s.game.number]||0};
 }
 const gate=`${releaseSQL} AND EXISTS(SELECT 1 FROM oa_match_operations o JOIN matches m ON m.id=o.match_id WHERE o.id=? AND o.version=? AND o.retired_at IS NULL AND (${matchOpenSql(env)} OR (o.started_at IS NOT NULL AND ${payload.action==='start_game'?'0':'1'})) AND ${operationSnapshotPredicate('o.snapshot_json','o.match_id')})`;
 const proof=[];let protectedGate='1';
 if(env.OA_FORMAL_RULINGS_ENABLED==='1'){
  protectedGate+=' AND '+operationRulingGate;proof.push(m.id,m.version);
  if(payload.action==='apply_continuation'){protectedGate+=` AND EXISTS(SELECT 1 FROM oa_formal_rulings r JOIN oa_formal_ruling_events e ON e.ruling_id=r.id AND e.action='effective' WHERE r.id=? AND r.match_id=? AND r.match_version=? AND json_extract(r.effect_json,'$.type')='continuation' AND json_extract(r.effect_json,'$.operation_id')=? AND json_extract(r.effect_json,'$.operation_version')=? AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events ze ON ze.ruling_id=z.id AND ze.action='effective' WHERE z.supersedes_id=r.id))`;proof.push(payload.ruling_id,m.id,m.version,op.id,version);}
  else{protectedGate+=` AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings r JOIN oa_formal_ruling_events e ON e.ruling_id=r.id AND e.action='effective' WHERE r.match_id=? AND r.match_version=? AND json_extract(r.effect_json,'$.type')='continuation' AND json_extract(r.effect_json,'$.operation_id')=? AND json_extract(r.effect_json,'$.operation_version')=? AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings z JOIN oa_formal_ruling_events ze ON ze.ruling_id=z.id AND ze.action='effective' WHERE z.supersedes_id=r.id))`;proof.push(m.id,m.version,op.id,version);}
  if(payload.action==='start_game'){for(const side of SIDES){protectedGate+=" AND (SELECT COALESCE(MAX(json_extract(r.effect_json,'$.effective_ban')),0) FROM oa_formal_rulings r JOIN oa_formal_ruling_events e ON e.ruling_id=r.id AND e.action='effective' WHERE r.match_id=? AND r.match_version=? AND json_extract(r.effect_json,'$.type')='ban' AND json_extract(r.effect_json,'$.game_no')=? AND json_extract(r.effect_json,'$.target_side')=?)=?";proof.push(m.id,m.version,s.game.number,side,detail.formal_ban[side]);}}
 }
 await batch(db,[guard(db,actor,'operation_'+payload.action,op.id,gate,[op.id,version],at),...(env.OA_FORMAL_RULINGS_ENABLED==='1'?[guard(db,actor,'operation_formal_ruling_proof',op.id,protectedGate,proof,at)]:[]),stmt(db,'UPDATE oa_match_operations SET state_json=?,version=version+1,updated_at=?,started_at=CASE WHEN ?=\'start_match\' THEN ? ELSE started_at END WHERE id=? AND version=?',JSON.stringify(s),at,payload.action,at,op.id,version),event(db,op.id,op.match_id,version+1,actor.id,payload.action,at,detail)]);
 return {id:op.id,version:version+1};
}
