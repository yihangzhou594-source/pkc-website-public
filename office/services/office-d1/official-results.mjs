import {matchOpenSql,teamOpenSql} from './participation-match.mjs';
import {all,one,stmt,batch,guard,assertRole,err,int,privateText,registeredTeam,now,digest,internalEnabled,seasonMatchSql,participationEnabled} from './common.mjs';
import {rosterEnabled} from './accepted-roster.mjs';
const season='2027-spring';
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const formats=['groups','swiss','knockout'];
const scoreCriteria=['points','wins','game_diff','game_wins'];
const exact=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).length===keys.length&&keys.every(k=>Object.hasOwn(object,k));
const uniq=items=>new Set(items).size===items.length;
const equalSets=(a,b)=>a.length===b.length&&uniq(a)&&uniq(b)&&a.every(x=>b.includes(x));
const strictScore=(best,a,b)=>[3,5,7].includes(best)&&Number.isInteger(a)&&Number.isInteger(b)&&Math.max(a,b)===(best+1)/2&&Math.min(a,b)>=0&&a!==b;
const rawName=s=>privateText(s,40);
export const officialResultsEnabled=env=>env.OA_OFFICIAL_RESULTS_ENABLED==='1'&&rosterEnabled(env);
async function ensure(env){if(!officialResultsEnabled(env)||!await internalEnabled(env))throw err('正式赛果尚未启用。',404);}
async function rulingCapability(env){
 if(env.OA_FORMAL_RULINGS_ENABLED!=='1'||env.OA_ADJUDICATION_ENABLED!=='1')return false;
 const row=await one(env.DB,"SELECT count(*) n FROM sqlite_master WHERE type='table' AND name IN('oa_formal_rulings','oa_formal_ruling_events')");
 return row?.n===2;
}
const qualifierRulings=(alias)=>`${alias}.source_kind IN('adjudication','document') AND json_extract(${alias}.effect_json,'$.type') IN ('double_forfeit','single_forfeit','correction','continuation','void')`;
const effectiveRuling=(r='u')=>`EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=${r}.id AND e.action='effective') AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings successor JOIN oa_formal_ruling_events se ON se.ruling_id=successor.id AND se.action='effective' WHERE successor.supersedes_id=${r}.id)`;
function rulingExpr(available,field){
 if(!available)return 'NULL';
 // Multiple simultaneous effective outcome chains are ambiguous and cannot be imported.
 return `(SELECT CASE WHEN COUNT(*)=1 THEN MAX(u.${field}) END FROM oa_formal_rulings u WHERE u.match_id=m.id AND u.match_version=m.version AND ${qualifierRulings('u')} AND ${effectiveRuling()})`;
}
function matchSql(env,available,filter='1'){
 const ruleCount=available?`(SELECT COUNT(*) FROM oa_formal_rulings u WHERE u.match_id=m.id AND u.match_version=m.version AND ${qualifierRulings('u')} AND ${effectiveRuling()})`:'0';
 const appliedVersion=available?`(SELECT MAX(e.version) FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.action='apply_continuation' AND json_extract(e.details_json,'$.ruling_id')=${rulingExpr(available,'id')})`:'NULL';
 return `SELECT m.id AS match_id,m.version AS match_version,m.code,m.round,m.stage,m.team_a,m.team_b,ta.name AS team_a_name,tb.name AS team_b_name,m.best_of,m.scheduled_at,m.published,
 x.release_revision,x.match_version AS release_version,x.action AS release_action,
 r.score_a AS live_a,r.score_b AS live_b,r.result_revision AS live_revision,
 EXISTS(SELECT 1 FROM oa_prediction_corrections pending WHERE pending.match_id=m.id AND pending.match_version=m.version AND pending.release_revision=x.release_revision AND pending.status='pending' AND pending.base_revision=r.result_revision) AS pending,
 EXISTS(SELECT 1 FROM oa_prediction_cancellations canceled WHERE canceled.match_id=m.id AND canceled.match_version=m.version AND canceled.release_revision=x.release_revision) AS canceled,
 f.revision AS official_revision,f.match_version AS official_match_version,f.release_revision AS official_release_revision,
 f.outcome AS official_outcome,f.score_a AS official_a,f.score_b AS official_b,f.standings_effect AS official_effect,
 f.source_kind AS official_source,f.source_revision AS official_source_revision,f.source_ref AS official_source_ref,f.approved_at,
 ${ruleCount} AS ruling_count,${rulingExpr(available,'id')} AS ruling_id,${rulingExpr(available,'source_version')} AS ruling_version,${rulingExpr(available,'effect_json')} AS ruling_effect,
 o.id AS op_id,o.version AS op_version,o.started_at AS op_started_at,json_extract(o.state_json,'$.phase') AS op_phase,json_extract(o.state_json,'$.score.a') AS op_a,json_extract(o.state_json,'$.score.b') AS op_b,
 json_extract(o.state_json,'$.game') IS NOT NULL AS op_in_game,
 (SELECT json_group_array(json_object('number',json_extract(g.value,'$.number'),'winner_side',json_extract(g.value,'$.winner_side'))) FROM json_each(o.state_json,'$.completed_games') g) AS op_games,
 ${appliedVersion} AS continuation_applied_version,
 (SELECT json_extract(e.details_json,'$.games') FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.version=${appliedVersion} AND e.action='apply_continuation') AS continuation_games,
 (SELECT COUNT(*) FROM oa_match_operation_events e WHERE e.operation_id=o.id AND e.action='finish_game' AND e.version>${appliedVersion}) AS continuation_finished_games
 FROM matches m JOIN teams ta ON ta.id=m.team_a JOIN teams tb ON tb.id=m.team_b
 LEFT JOIN oa_event_releases x ON x.match_id=m.id AND x.release_revision=(SELECT MAX(release_revision) FROM oa_event_releases WHERE match_id=m.id)
 LEFT JOIN oa_prediction_effective_results r ON r.match_id=m.id AND r.match_version=m.version AND r.release_revision=x.release_revision
 LEFT JOIN oa_match_operations o ON o.match_id=m.id AND o.match_version=m.version AND o.retired_at IS NULL
 LEFT JOIN oa_official_effective_results f ON f.season='${season}' AND f.match_id=m.id
 WHERE (${seasonMatchSql(env)}) AND (${filter}) ORDER BY m.stage,m.round,m.code,m.id`;
}
const fields=['match_id','match_version','code','round','stage','team_a','team_b','team_a_name','team_b_name','best_of','scheduled_at','published','release_revision','release_version','release_action','live_a','live_b','live_revision','pending','canceled','official_revision','official_match_version','official_release_revision','official_outcome','official_a','official_b','official_effect','official_source','official_source_revision','official_source_ref','approved_at','ruling_count','ruling_id','ruling_version','ruling_effect','op_id','op_version','op_started_at','op_phase','op_a','op_b','op_in_game','op_games','continuation_applied_version','continuation_games','continuation_finished_games'];
// Obtain byte-identical evidence both when drafting and inside the CHECK-backed D1 write guard.
const wire=select=>`SELECT COALESCE(json_group_array(json_object(${fields.map(f=>"'"+f+"',"+f).join(',')})), '[]') AS wire FROM (${select})`;
const rosterSQL=`SELECT COALESCE(json_group_array(json_object('id',id,'name',name,'slot',slot)),'[]') AS wire FROM (SELECT 'spring27:'||team_id AS id,name,slot FROM oa_accepted_roster_teams WHERE season='${season}' ORDER BY slot)`;
async function state(env,stage=null,matchId=null){
 const available=await rulingCapability(env),filter=matchId!==null?'m.id=?':stage!==null?'m.stage=?':'1',params=matchId!==null?[matchId]:stage!==null?[stage]:[],q=wire(matchSql(env,available,filter));
 const [matches,teams,roster]=await env.DB.batch([stmt(env.DB,q,...params),stmt(env.DB,rosterSQL),stmt(env.DB,'SELECT team_count,snapshot_hash FROM oa_accepted_roster_snapshots WHERE season=?',season)]);
 const matchWire=matches.results?.[0]?.wire,rosterWire=teams.results?.[0]?.wire,snapshot=roster.results?.[0]||null;
 if(typeof matchWire!=='string'||typeof rosterWire!=='string')throw err('读取正式赛果失败。',503);
 const rows=JSON.parse(matchWire),accepted=JSON.parse(rosterWire);
 if(rows.length>1200||accepted.length>20||(!snapshot&&accepted.length)||snapshot&&snapshot.team_count!==accepted.length||!accepted.every(t=>registeredTeam(t.id)))throw err('正式名册或场次数据需复核。',409);
 return {rows,accepted,snapshot,matchWire,rosterWire,q,params};
}
const evidenceGuard=s=>({sql:`(${s.q})=? AND (${rosterSQL})=? AND ((SELECT snapshot_hash FROM oa_accepted_roster_snapshots WHERE season=?) IS ?)`,params:[...s.params,s.matchWire,s.rosterWire,season,s.snapshot?.snapshot_hash??null]});
const currentPublication=m=>m.published===1&&m.release_action==='publish'&&m.release_version===m.match_version&&Number.isSafeInteger(m.release_revision);
function liveCandidate(m){
 if(!currentPublication(m)||m.ruling_count||m.pending||m.canceled||!Number.isFinite(Date.parse(m.scheduled_at))||Math.min(Date.parse(m.scheduled_at),Date.parse(m.op_started_at||m.scheduled_at))>Date.now()||!strictScore(m.best_of,m.live_a,m.live_b)||!Number.isSafeInteger(m.live_revision)||m.live_revision<1)return null;
 // Do not certify Live data against an incomplete or contradictory on-site record.
 if(m.op_id&&(m.op_phase!=='complete'||m.op_in_game||m.op_a!==m.live_a||m.op_b!==m.live_b))return null;
 return {source_kind:'live',source_revision:m.live_revision,source_ref:'live:'+m.live_revision,outcome:m.live_a>m.live_b?'a_win':'b_win',score_a:m.live_a,score_b:m.live_b,standings_effect:'normal'};
}
function rulingCandidate(m){
 if(!currentPublication(m)||m.ruling_count!==1||!m.ruling_id||!Number.isSafeInteger(m.ruling_version)||m.ruling_version<1)return null;
 let effect;try{effect=JSON.parse(m.ruling_effect)}catch{return null}
 const {type,score,winner_side,standings_effect}=effect||{};
 if(type==='double_forfeit'&&score?.a===0&&score?.b===0&&winner_side===null&&['both_loss','both_eliminated','no_win_points'].includes(standings_effect))return {source_kind:'ruling',source_revision:m.ruling_version,source_ref:m.ruling_id,outcome:'double_forfeit',score_a:0,score_b:0,standings_effect};
 if(type==='continuation'){
  // An incomplete continuation is not a score. Require exact effective correction,
  // the immutable application event, corrected prefix and completed subsequent games.
  let games,applied;try{games=JSON.parse(m.op_games);applied=JSON.parse(m.continuation_games)}catch{return null}
  const prefix=effect.games;
  if(!m.op_id||m.op_id!==effect.operation_id||!Number.isSafeInteger(m.op_version)||!Number.isSafeInteger(effect.operation_version)||!Number.isSafeInteger(m.continuation_applied_version)||m.continuation_applied_version<=effect.operation_version||m.op_version<=m.continuation_applied_version||m.op_phase!=='complete'||m.op_in_game||!strictScore(m.best_of,m.op_a,m.op_b)||!Array.isArray(prefix)||!Array.isArray(games)||JSON.stringify(applied)!==JSON.stringify(prefix)||games.length!==m.op_a+m.op_b||games.length!==prefix.length+m.continuation_finished_games||m.continuation_finished_games<1||games.some((g,i)=>g.number!==i+1||!['a','b'].includes(g.winner_side)||(i<prefix.length&&(g.number!==prefix[i].number||g.winner_side!==prefix[i].winner_side)))||games.filter(g=>g.winner_side==='a').length!==m.op_a||games.filter(g=>g.winner_side==='b').length!==m.op_b)return null;
  return {source_kind:'ruling',source_revision:m.op_version,source_ref:'continuation:'+m.ruling_id+':'+m.op_id+':'+m.op_version,outcome:m.op_a>m.op_b?'a_win':'b_win',score_a:m.op_a,score_b:m.op_b,standings_effect:'normal'};
 }
 if(!['single_forfeit','correction'].includes(type)||!strictScore(m.best_of,score?.a,score?.b)||winner_side!==(score.a>score.b?'a':'b'))return null;
 return {source_kind:'ruling',source_revision:m.ruling_version,source_ref:m.ruling_id,outcome:winner_side+'_win',score_a:score.a,score_b:score.b,standings_effect:type==='single_forfeit'?'single_forfeit':'normal'};
}
const candidate=m=>m.ruling_count?rulingCandidate(m):liveCandidate(m);
function approved(m){
 if(!currentPublication(m)||!m.official_revision||m.official_match_version!==m.match_version||m.official_release_revision!==m.release_revision)return null;
 return {match_id:m.match_id,match_version:m.match_version,release_revision:m.release_revision,revision:m.official_revision,stage:m.stage,code:m.code,round:m.round,team_a:m.team_a,team_b:m.team_b,team_a_name:m.team_a_name,team_b_name:m.team_b_name,outcome:m.official_outcome,score_a:m.official_a,score_b:m.official_b,standings_effect:m.official_effect};
}
function isFresh(m){const current=candidate(m);return !!approved(m)&&!!current&&current.source_kind===m.official_source&&current.source_revision===m.official_source_revision&&current.source_ref===m.official_source_ref&&current.score_a===m.official_a&&current.score_b===m.official_b&&current.outcome===m.official_outcome&&current.standings_effect===m.official_effect;}
const publicResult=p=>({match_id:p.match_id,match_version:p.match_version,release_revision:p.release_revision,revision:p.revision,stage:p.stage,code:p.code,round:p.round,team_a_name:p.team_a_name,team_b_name:p.team_b_name,outcome:p.outcome,score_a:p.score_a,score_b:p.score_b,standings_effect:p.standings_effect});
const acceptedIds=s=>new Set(s.accepted.map(t=>t.id));
export async function approveOfficial(env,actor,p){
 assertRole(actor,'chair');await ensure(env);
 if(!exact(p,['action','match_id','match_version','release_revision','official_revision','source_kind','source_revision','source_ref','reason','confirmed'])||p.confirmed!==true)throw err('请先明确确认正式赛果。');
 const matchId=privateText(p.match_id,80),version=int(p.match_version,1,999999998),release=int(p.release_revision,1,999999998),rev=int(p.official_revision,0,999999998),reason=privateText(p.reason,200);
 const s=await state(env,null,matchId),m=s.rows[0],c=m&&candidate(m);
 if(!m||!s.snapshot||!c||m.match_version!==version||m.release_revision!==release||(m.official_revision??0)!==rev||c.source_kind!==p.source_kind||c.source_revision!==p.source_revision||c.source_ref!==p.source_ref)throw err('候选赛果、场次或审批版本已变更。',409);
 if(isFresh(m))throw err('该来源的正式赛果已审批。',409);
 if(m.official_revision&&m.official_match_version!==version)throw err('历史正式赛果跨版本更正需先人工复核。',409);
 const g=evidenceGuard(s),at=now(),db=env.DB;
 await batch(db,[guard(db,actor,'official_result_approve',matchId,g.sql+(c.source_kind==='live'?` AND EXISTS(SELECT 1 FROM matches m WHERE m.id=? AND ${matchOpenSql(env)})`:''),[...g.params,...(c.source_kind==='live'?[matchId]:[])],at),
  stmt(db,`INSERT INTO oa_official_results(season,match_id,match_version,release_revision,revision,team_a,team_b,outcome,score_a,score_b,standings_effect,source_kind,source_revision,source_ref,reason,approved_by,approved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,season,matchId,version,release,rev+1,m.team_a,m.team_b,c.outcome,c.score_a,c.score_b,c.standings_effect,c.source_kind,c.source_revision,c.source_ref,reason,actor.id,at)]);
 return {saved:true,official_revision:rev+1};
}
function cleanConfig(p,s){
 const config=p.config;
 if(!(exact(config,['stage','format','pools','rounds','criteria','win_points','loss_points','terminal'])||exact(config,['stage','format','pools','rounds','criteria','win_points','loss_points','terminal','byes','bye_points','bye_counts_win']))||!formats.includes(config.format)||typeof config.terminal!=='boolean')throw err('需明确赛事阶段、赛制及晋级设置。');
 const stage=rawName(config.stage),ids=acceptedIds(s);
 if(!Array.isArray(config.pools)||config.pools.length<1||config.pools.length>10||(config.format!=='groups'&&config.pools.length!==1))throw err('该赛制分组数不正确。');
 const pools=config.pools.map(pool=>{
  if(!exact(pool,['name','teams','qualify'])||!Array.isArray(pool.teams)||pool.teams.length<2||pool.teams.length>20||!pool.teams.every(id=>ids.has(id))||!uniq(pool.teams))throw err('队伍不在本届正式名册或重复。');
  const qualify=int(pool.qualify,config.terminal?0:1,config.terminal?0:pool.teams.length);

  return {name:rawName(pool.name),teams:[...pool.teams],qualify};
 });
 const allIds=pools.flatMap(p=>p.teams);if(!uniq(allIds)||!uniq(pools.map(p=>p.name)))throw err('分组与队伍不能重复。');
 if(config.byes!==undefined&&!Array.isArray(config.byes))throw err('轮空规则格式无效。');
 const byes=(config.byes||[]).map(b=>{if(!exact(b,['round','team_id'])||!allIds.includes(b.team_id))throw err('轮空队伍或轮次不是已明确参赛对象。');return {round:int(b.round,1,50),team_id:b.team_id};});
 if(!Array.isArray(byes)||byes.length>20||!uniq(byes.map(b=>b.round))||!uniq(byes.map(b=>b.team_id))||config.format==='groups'&&byes.length||config.format==='knockout'&&(byes.length>1||config.terminal&&byes.length))throw err('轮空必须逐轮明确，不可重复轮空或推定最终胜者。');
 const bye_points=byes.length?int(config.bye_points,0,30):0;
 if(byes.length&&typeof config.bye_counts_win!=='boolean')throw err('必须明确轮空是否计胜场。');
 const bye_counts_win=byes.length?config.bye_counts_win:false;
 if(config.format==='knockout'&&!config.terminal&&pools[0].qualify!==(pools[0].teams.length+byes.length)/2)throw err('淘汰赛仅允许明确胜者和显式批准的轮空晋级。');
 if(config.format!=='groups'&&byes.length&&pools[0].teams.length%2===0)throw err('偶数队伍不允许自动轮空。');

 if(!config.terminal&&pools.reduce((sum,p)=>sum+p.qualify,0)<2)throw err('下一轮至少需要两支晋级队伍。');
 const criteria=config.criteria;
 if(!Array.isArray(criteria)||!criteria.length||!uniq(criteria)||criteria.some(x=>!scoreCriteria.includes(x))||criteria[0]!=='points')throw err('排名规则须明确，首要指标为比赛积分。');
 const rounds=int(config.rounds,1,20);
 if(config.format==='knockout'&&rounds!==1)throw err('淘汰赛阶段须逐轮确认。');
 const win_points=int(config.win_points,0,30),loss_points=int(config.loss_points,-30,30);
 if(win_points<=loss_points)throw err('获胜积分必须大于负分。');
 // Existing stage fixtures must be covered; future missing expected fixtures block advancement.
 if(s.rows.some(m=>!pools.some(g=>g.teams.includes(m.team_a)&&g.teams.includes(m.team_b))))throw err('已登记场次与所选分组冲突。',409);
 return {stage,format:config.format,pools,rounds,criteria:[...criteria],win_points,loss_points,terminal:config.terminal,byes,bye_points,bye_counts_win};
}
async function getStage(env,stage){return await one(env.DB,'SELECT * FROM oa_official_current_stages WHERE season=? AND stage_id=?',season,stage);}
// A subset stage must come from a current, explicitly confirmed predecessor draft
// targeting this exact stage. Stale source standings cannot seed another stage.
async function sourceChain(env,config,seen=new Set()){
 if(!config.predecessor)return [];
 const source=config.predecessor;
 if(seen.has(source.stage)||seen.size>=8)throw err('前置晋级关系重复或过深。',409);
 const record=await getStage(env,source.stage),s=await state(env,source.stage);
 const a=await one(env.DB,'SELECT * FROM oa_official_advancements WHERE season=? AND stage_id=? ORDER BY revision DESC LIMIT 1',season,source.stage);
 if(!record||!a||a.revision!==source.advancement_revision||a.stage_revision!==record.revision||a.evidence_hash!==await stageHash(s,record))throw err('上一阶段晋级结果已失效。',409);
 const priorConfig=JSON.parse(record.config_json),prior=JSON.parse(a.snapshot_json),pairs=JSON.parse(a.pairs_json);
 if(stageStandings(priorConfig,s.rows,s.accepted).blockers.length||!equalSets(prior.qualified||[],config.pools.flatMap(g=>g.teams))||!pairs.length||pairs.some(p=>p.stage!==config.stage)||(prior.next_bye&&!config.byes?.some(b=>b.round===pairs[0].round&&b.team_id===prior.next_bye)))throw err('上一阶段晋级数据与当前阶段不符。',409);
 const g=evidenceGuard(s);
 return [{sql:`EXISTS(SELECT 1 FROM oa_official_current_stages WHERE season=? AND stage_id=? AND revision=? AND config_json=?) AND COALESCE((SELECT MAX(revision) FROM oa_official_advancements WHERE season=? AND stage_id=?),0)=? AND ${g.sql}`,params:[season,source.stage,record.revision,record.config_json,season,source.stage,a.revision,...g.params]},...await sourceChain(env,priorConfig,new Set([...seen,source.stage]))];
}
export async function saveOfficialStage(env,actor,p){
 assertRole(actor,'chair');await ensure(env);
 if(!exact(p,['action','revision','config','confirmed'])||p.confirmed!==true)throw err('请确认排名和晋级规则。');
 const stage=rawName(p.config?.stage),s=await state(env,stage),rule=cleanConfig(p,s),rev=int(p.revision,0,999999998),db=env.DB;
 if(!s.snapshot)throw err('尚无正式名册。',409);
 // First stage with fixtures must include every accepted team; later stages must be a
 // prior approved qualifier set OR all accepted teams. Prevent accidental omission.
 const targeted=(await currentStages(env)).filter(a=>a.config.stage!==stage&&a.approved_snapshot&&a.pairs.length&&a.pairs.every(p=>p.stage===stage));
 const possible=targeted.filter(a=>equalSets(a.approved_snapshot.qualified,rule.pools.flatMap(g=>g.teams)));
 if(targeted.length||!equalSets(rule.pools.flatMap(g=>g.teams),s.accepted.map(t=>t.id))){
  if(possible.length!==1)throw err('未覆盖全部正式队伍，且没有唯一有效的上一阶段晋级名单。',409);
  rule.predecessor={stage:possible[0].config.stage,advancement_revision:possible[0].advancement_revision};
 }
 const parents=await sourceChain(env,rule,new Set([stage])),g=evidenceGuard(s),at=now();
 if(rev===0&&(await one(db,'SELECT COUNT(*) n FROM oa_official_current_stages WHERE season=?',season)).n>=12)throw err('本届最多12个正式排名阶段。',409);
 await batch(db,[guard(db,actor,'official_stage_rules',stage,`COALESCE((SELECT MAX(revision) FROM oa_official_stage_revisions WHERE season=? AND stage_id=?),0)=? AND (?<>0 OR (SELECT COUNT(*) FROM oa_official_current_stages WHERE season=?)<12) AND ${g.sql}${parents.map(p=>' AND ('+p.sql+')').join('')}`,[season,stage,rev,rev,season,...g.params,...parents.flatMap(p=>p.params)],at),
 stmt(db,'INSERT INTO oa_official_stage_revisions VALUES(?,?,?,?,?,?)',season,stage,rev+1,JSON.stringify(rule),actor.id,at)]);
 return {saved:true,revision:rev+1};
}
const rankKey=(row,criteria)=>JSON.stringify(criteria.map(k=>row[k]));
function rankRows(rows,criteria){
 rows.sort((a,b)=>{for(const k of criteria){const d=b[k]-a[k];if(d)return d}return 0;});
 let last='',rank=0;
 return rows.map((r,i)=>{const key=rankKey(r,criteria);if(key!==last){rank=i+1;last=key;}return {...r,rank,tied:rows.filter(x=>rankKey(x,criteria)===key).length>1};});
}
export function stageStandings(config,rows,accepted){
 const blockers=new Set(),names=new Map(accepted.map(t=>[t.id,t.name])),pools=[];
 for(const pool of config.pools){
  const teamSet=new Set(pool.teams);
  if(pool.teams.some(t=>!names.has(t)))blockers.add('roster_changed');
  const fixtures=rows.filter(m=>teamSet.has(m.team_a)&&teamSet.has(m.team_b)),resolved=fixtures.filter(isFresh),byes=(config.byes||[]).filter(b=>teamSet.has(b.team_id));
  const stats=new Map(pool.teams.map(id=>[id,{team_id:id,team_name:names.get(id)||'',played:0,wins:0,losses:0,forfeits:0,bye_count:0,game_wins:0,game_losses:0,game_diff:0,points:0}]));
  if(config.format==='groups'){
   const expected=pool.teams.length*(pool.teams.length-1)/2;
   if(fixtures.length!==expected||new Set(fixtures.map(m=>[m.team_a,m.team_b].sort().join('|'))).size!==expected)blockers.add('fixtures_incomplete');
  }else{
   const roundNumbers=[...new Set([...fixtures.map(m=>m.round),...byes.map(b=>b.round)])].sort((a,b)=>a-b);
   if(roundNumbers.length!==config.rounds||roundNumbers.some((r,i)=>i>0&&r!==roundNumbers[i-1]+1))blockers.add('fixtures_incomplete');
   for(const r of roundNumbers){
    const used=[...fixtures.filter(m=>m.round===r).flatMap(m=>[m.team_a,m.team_b]),...byes.filter(b=>b.round===r).map(b=>b.team_id)];
    if(!equalSets(used,pool.teams))blockers.add('fixtures_incomplete');
   }
   if(config.format==='swiss'&&!uniq(fixtures.map(m=>[m.team_a,m.team_b].sort().join('|'))))blockers.add('swiss_rematch_review');
  }
  if(resolved.length!==fixtures.length)blockers.add('results_pending');
  for(const m of resolved){
   const a=stats.get(m.team_a),b=stats.get(m.team_b),effect=m.official_effect;
   if(m.official_outcome==='void'){blockers.add('void_review');continue;}
   if(m.official_outcome==='double_forfeit'){
    if(config.format==='knockout'&&effect!=='both_eliminated'||config.format==='swiss'&&effect!=='both_loss'||config.format==='groups'&&effect!=='no_win_points'){blockers.add('ruling_format_conflict');continue;}
    a.played++;b.played++;a.forfeits++;b.forfeits++;a.losses++;b.losses++;
    if(effect==='both_loss'){a.points+=config.loss_points;b.points+=config.loss_points;}
    else if(effect==='both_eliminated'&&config.terminal)blockers.add('knockout_no_winner');
    continue;
   }
   const winner=m.official_outcome==='a_win'?a:b,loser=winner===a?b:a;
   a.played++;b.played++;winner.wins++;loser.losses++;winner.points+=config.win_points;loser.points+=config.loss_points;if(effect==='single_forfeit')loser.forfeits++;
   a.game_wins+=m.official_a;a.game_losses+=m.official_b;b.game_wins+=m.official_b;b.game_losses+=m.official_a;
  }
  for(const bye of byes){const r=stats.get(bye.team_id);r.bye_count++;r.points+=config.bye_points||0;if(config.bye_counts_win)r.wins++;}
  for(const r of stats.values())r.game_diff=r.game_wins-r.game_losses;
  const standings=rankRows([...stats.values()],config.criteria),wins=config.format==='knockout'?[...resolved.filter(m=>['a_win','b_win'].includes(m.official_outcome)).map(m=>m.official_outcome==='a_win'?m.team_a:m.team_b),...byes.map(b=>b.team_id)]:null;
  pools.push({name:pool.name,qualify:pool.qualify,standings,knockout_winners:wins,fixtures:fixtures.length,confirmed:resolved.length});
 }
 if(rows.some(m=>!config.pools.some(g=>g.teams.includes(m.team_a)&&g.teams.includes(m.team_b))))blockers.add('stage_assignment_changed');
 if(!rows.length)blockers.add('fixtures_incomplete');
 return {pools,blockers:[...blockers]};
}
function qualify(config,calculation,ties){
 if(calculation.blockers.length)throw err('仍有未确认赛果、缺少场次或规则冲突，不能晋级。',409);
 if(!Array.isArray(ties)||ties.length>20)throw err('同分处理格式不正确。');
 const used=new Set(),qualified=[],standings=[];
 for(const p of calculation.pools){
  let rows=p.standings;
  // All tied ranks may be explicitly resolved; never rely on database/input order.
  const groups=[];
  for(const r of rows){let group=groups.at(-1);if(group&&group[0].rank===r.rank)group.push(r);else groups.push([r]);}
  const chosen=[];
  for(const group of groups){
   const idx=chosen.length,resolve=ties.findIndex((t,i)=>!used.has(i)&&exact(t,['pool','teams','reason'])&&t.pool===p.name&&Array.isArray(t.teams)&&equalSets(t.teams,group.map(r=>r.team_id)));
   if(group.length>1&&resolve>=0){used.add(resolve);privateText(ties[resolve].reason,200);const by=new Map(group.map(r=>[r.team_id,r]));chosen.push(...ties[resolve].teams.map((id,i)=>({...by.get(id),rank:idx+i+1,tied:false}))); }
   else {
    if(config.format!=='knockout'&&group.length>1&&(config.terminal||idx<p.qualify&&idx+group.length>p.qualify))throw err('晋级边界同分，必须明确同分顺序及依据。',409);
    chosen.push(...group);
   }
  }
  if(config.format==='knockout'&&!config.terminal){
   if(p.knockout_winners.length!==p.qualify)throw err('双弃权或特殊淘汰赛结果导致晋级人数不符，需主席另行决定。',409);
   qualified.push(...p.knockout_winners);
  }else if(!config.terminal)qualified.push(...chosen.slice(0,p.qualify).map(r=>r.team_id));
  standings.push({...p,standings:chosen});
 }
 if(used.size!==ties.length)throw err('同分选择包含非同分队伍或未适用的记录。');
 return {qualified,standings};
}
function cleanPairs(pairs,qualified,terminal,next_stage,next_round,best_of,bye=null){
 if(terminal){
  if(!Array.isArray(pairs)||pairs.length||next_stage!==null||next_round!==null||best_of!==null||bye!==null)throw err('最终阶段只封存排名，不产生下一轮草案。');
  return [];
 }
 if(qualified.length%2?(typeof bye!=='string'||!qualified.includes(bye)):bye!==null)throw err('奇数晋级队伍须由主席明确下一轮轮空队伍，偶数不得自行设轮空。');
 if(!Array.isArray(pairs)||pairs.length<1||pairs.length>10||!equalSets([...pairs.flatMap(p=>Array.isArray(p)?p:[]),...(bye?[bye]:[])],qualified)||pairs.some(p=>!Array.isArray(p)||p.length!==2||p[0]===p[1]))throw err('请明确配对全部晋级队伍，不能遗漏、重复或自行推定轮空。');
 const stage=rawName(next_stage),round=int(next_round,1,50);
 if(![3,5,7].includes(best_of))throw err('请选择下一轮比赛形式。');
 return pairs.map(([team_a,team_b])=>({team_a,team_b,stage,round,best_of}));
}
const stageHash=async(s,record)=>digest(JSON.stringify([s.matchWire,s.rosterWire,s.snapshot?.snapshot_hash??null,record.revision,record.config_json]));
export async function confirmAdvancement(env,actor,p){
 assertRole(actor,'chair');await ensure(env);
 if(!(exact(p,['action','stage','stage_revision','advancement_revision','evidence_hash','ties','pairs','next_stage','next_round','best_of','confirmed'])||exact(p,['action','stage','stage_revision','advancement_revision','evidence_hash','ties','pairs','next_stage','next_round','best_of','next_bye','confirmed']))||p.confirmed!==true)throw err('请确认晋级与草案。');
 const stage=rawName(p.stage),s=await state(env,stage),record=await getStage(env,stage),rev=int(p.stage_revision,1,999999998),adv=int(p.advancement_revision,0,999999998);
 if(!record||record.revision!==rev||!s.snapshot||await stageHash(s,record)!==p.evidence_hash)throw err('排名或规则发生变更，请刷新。',409);
 const config=JSON.parse(record.config_json),calc=stageStandings(config,s.rows,s.accepted),ranked=qualify(config,calc,p.ties);
 const pairs=cleanPairs(p.pairs,ranked.qualified,config.terminal,p.next_stage,p.next_round,p.best_of,p.next_bye??null);
 if(pairs.some(pair=>pair.stage===stage))throw err('下一阶段须使用不同名称，以保留已确认排名。');
 const parents=await sourceChain(env,config,new Set([stage])),g=evidenceGuard(s),at=now(),db=env.DB;
 const next=pairs.length?await state(env,pairs[0].stage):null;
 if(next?.rows.some(m=>!pairs.some(pair=>pair.round===m.round&&pair.best_of===m.best_of&&pair.team_a===m.team_a&&pair.team_b===m.team_b)))throw err('下一阶段已存在不匹配场次；先由主席人工复核，不可覆盖。',409);
 const target=next?evidenceGuard(next):null,pre=[...parents,...(target?[target]:[])];
 const snapshot={stage,format:config.format,terminal:config.terminal,standings:ranked.standings,qualified:ranked.qualified, ties:p.ties,next_bye:p.next_bye??null};
 await batch(db,[guard(db,actor,'official_stage_advance',stage,`EXISTS(SELECT 1 FROM oa_official_current_stages WHERE season=? AND stage_id=? AND revision=? AND config_json=?) AND COALESCE((SELECT MAX(revision) FROM oa_official_advancements WHERE season=? AND stage_id=?),0)=? AND ${g.sql}${pre.map(p=>' AND ('+p.sql+')').join('')} AND NOT EXISTS(SELECT 1 FROM json_each(?) qualifier WHERE NOT (${teamOpenSql(env,'qualifier.value')}))`,[season,stage,rev,record.config_json,season,stage,adv,...g.params,...pre.flatMap(p=>p.params),JSON.stringify(config.terminal?[]:ranked.qualified)],at),
 stmt(db,'INSERT INTO oa_official_advancements VALUES(?,?,?,?,?,?,?,?,?)',season,stage,adv+1,rev,p.evidence_hash,JSON.stringify(snapshot),JSON.stringify(pairs),actor.id,at)]);
 return {saved:true,revision:adv+1};
}
async function currentStages(env){
 const configs=await all(env.DB,'SELECT * FROM oa_official_current_stages WHERE season=? ORDER BY stage_id',season),output=[];
 for(const record of configs){
  const s=await state(env,record.stage_id),config=JSON.parse(record.config_json),calculation=stageStandings(config,s.rows,s.accepted),evidence_hash=await stageHash(s,record);
  const a=await one(env.DB,'SELECT * FROM oa_official_advancements WHERE season=? AND stage_id=? ORDER BY revision DESC LIMIT 1',season,record.stage_id);
  const approved_snapshot=a?.stage_revision===record.revision&&a?.evidence_hash===evidence_hash&&calculation.blockers.length===0?JSON.parse(a.snapshot_json):null;
  output.push({config,revision:record.revision,evidence_hash,calculation,advancement_revision:a?.revision||0,approved_snapshot,pairs:approved_snapshot?JSON.parse(a.pairs_json):[]});
 }
 const by=new Map(output.map(p=>[p.config.stage,p]));
 function fresh(stage,seen=new Set()){
  const link=stage.config.predecessor;if(!link)return true;
  if(seen.has(link.stage)||seen.size>=8)return false;
  const parent=by.get(link.stage);
  return !!parent?.approved_snapshot&&parent.advancement_revision===link.advancement_revision&&parent.pairs.length>0&&parent.pairs.every(p=>p.stage===stage.config.stage)&&equalSets(parent.approved_snapshot.qualified,stage.config.pools.flatMap(g=>g.teams))&&(!parent.approved_snapshot.next_bye||stage.config.byes?.some(b=>b.round===parent.pairs[0].round&&b.team_id===parent.approved_snapshot.next_bye))&&fresh(parent,new Set([...seen,link.stage]));
 }
 for(const stage of output)if(!fresh(stage,new Set([stage.config.stage]))){stage.calculation.blockers.push('source_qualification_changed');stage.approved_snapshot=null;stage.pairs=[];}
 return output;
}
// A sealed rank is historical evidence, not a guarantee that qualifiers can
// still enter future matches. The established active-team predicate includes
// the healthy/fresh authority and local pending/terminal freeze. This read
// projection never changes the advancement ledger, source chain or stage hash.
async function qualificationProjection(env,stages){
 let active=null;if(participationEnabled(env)){
  try{active=new Set((await all(env.DB,`SELECT 'spring27:'||t.team_id AS team_id FROM oa_accepted_roster_teams t WHERE t.season=? AND ${teamOpenSql(env,"'spring27:'||t.team_id")}`,season)).map(t=>t.team_id));}catch{active=new Set();}
 }
 return stages.map(stage=>{const qualification_pending=active!==null&&!!stage.approved_snapshot?.qualified?.some(id=>!active.has(id));return {...stage,qualification_pending,pairs:qualification_pending?[]:stage.pairs};});
}
function sanitizeStage(stage){
 const names=new Map(stage.approved_snapshot.standings.flatMap(p=>p.standings.map(t=>[t.team_id,t.team_name])));
 const standings=stage.approved_snapshot.standings.map(p=>({name:p.name,qualify:p.qualify,standings:p.standings.map(({team_id,...t})=>t)}));
 return {stage:stage.config.stage,format:stage.config.format,terminal:stage.config.terminal,confirmed:true,standings,qualified:stage.approved_snapshot.qualified.map(id=>names.get(id)||''),pairs:[]};
}
function publicConfirmedStage(stage){const out=sanitizeStage(stage);return {...out,qualification_pending:stage.qualification_pending,qualified:stage.qualification_pending?[]:out.qualified};}
function publicStagePreview(stage){
 // Rule revision was explicitly approved by the chair. Provisional tables
 // count only current reviewed official results; no unreviewed score/qualifier.
 return {stage:stage.config.stage,format:stage.config.format,terminal:stage.config.terminal,confirmed:false,review_pending:stage.calculation.blockers.includes('results_pending')||stage.calculation.blockers.includes('source_qualification_changed'),standings:stage.calculation.pools.map(p=>({name:p.name,qualify:p.qualify,standings:p.standings.map(({team_id,...r})=>r)})),qualified:[],pairs:[]};
}
export async function officialPublic(env){
 await ensure(env);const s=await state(env),stages=await qualificationProjection(env,await currentStages(env));
 // Never show unreviewed Live scores or draft pairings as official standings.
 return {season,results:s.rows.filter(m=>approved(m)).map(m=>({...publicResult(approved(m)),review_pending:!isFresh(m)})),stages:stages.filter(s=>s.approved_snapshot||s.calculation.pools.some(p=>p.confirmed>0)).map(s=>s.approved_snapshot?publicConfirmedStage(s):publicStagePreview(s))};
}
export async function officialArchiveSnapshot(env){
 await ensure(env);const s=await state(env),stages=await currentStages(env);
 if(!s.snapshot||!s.rows.length||!s.rows.every(isFresh)||!stages.length||stages.some(p=>!p.approved_snapshot)||!s.rows.every(m=>stages.some(s=>s.config.stage===m.stage))||!stages.some(s=>s.config.terminal))throw err('正式赛果或阶段排名仍未完整确认，不可归档。',409);
 return {season,results:s.rows.map(m=>publicResult(approved(m))),stages:stages.map(sanitizeStage)};
}
export async function officialRead(env,actor){
 assertRole(actor,'chair');await ensure(env);const s=await state(env);
 const active=participationEnabled(env)?new Set((await all(env.DB,`SELECT m.id FROM matches m WHERE ${seasonMatchSql(env)} AND ${matchOpenSql(env)}`)).map(x=>x.id)):null;
 return {season,teams:s.accepted,matches:s.rows.map(m=>({id:m.match_id,code:m.code,stage:m.stage,round:m.round,team_a_name:m.team_a_name,team_b_name:m.team_b_name,match_version:m.match_version,release_revision:m.release_revision,official_revision:m.official_revision||0,official:approved(m),fresh:isFresh(m),candidate:(!active||active.has(m.match_id)||isFresh(m)||candidate(m)?.source_kind==='ruling')?candidate(m):null,participation_frozen:!!active&&!active.has(m.match_id),review_pending:!!(m.pending||m.canceled||m.ruling_count>1||m.ruling_count&&!rulingCandidate(m)||m.op_id&&m.live_revision&&!candidate(m))})),stages:await qualificationProjection(env,await currentStages(env))};
}
export async function officialWrite(env,actor,p){
 if(p?.action==='approve')return approveOfficial(env,actor,p);
 if(p?.action==='stage')return saveOfficialStage(env,actor,p);
 if(p?.action==='advance')return confirmAdvancement(env,actor,p);
 throw err('未知正式赛果操作。');
}

export async function officialRoute(request,env,{body,authenticate,json}){
 const url=new URL(request.url),origin=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid';
 if(url.origin!==origin)return json({error:'origin_rejected'},403);
 if(!officialResultsEnabled(env))return json({error:'not_found'},404);
 const requestOrigin=request.headers.get('Origin');
 if(url.pathname==='/api/official-results/public'){
  if(request.method!=='GET')return json({error:'method_not_allowed'},405);
  if(requestOrigin&&requestOrigin!=='https://pkc.example.invalid')return json({error:'origin_rejected'},403);
  const r=await officialPublic(env);
  return Response.json(r,{headers:{'Access-Control-Allow-Origin':'https://pkc.example.invalid','Vary':'Origin','Cache-Control':participationEnabled(env)?'no-store':'public,max-age=15','X-Content-Type-Options':'nosniff'}});
 }
 if(url.pathname!=='/api/official-results')return json({error:'not_found'},404);
 if(!['GET','POST'].includes(request.method))return json({error:'method_not_allowed'},405);
 if(requestOrigin&&requestOrigin!==origin||request.method==='POST'&&requestOrigin!==origin)return json({error:'origin_rejected'},403);
 const actor=await authenticate(request,env);assertRole(actor,'chair');
 if(request.method==='POST')return json(await officialWrite(env,actor,await body(request)));
 const r=await officialRead(env,actor),latest=await authenticate(request,env);
 if(latest.id!==actor.id||latest.role!==actor.role||latest.version!==actor.version||latest.epoch!==actor.epoch||latest.session_hash!==actor.session_hash)throw err('授权变更，请重新登录。',401);
 return json(r);
}
