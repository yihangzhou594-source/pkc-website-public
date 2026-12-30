import {all,assertRole,batch,digest,err,guard,int,now,one,stmt,validUuid,participationEnabled} from './common.mjs';

import {initializationRead,initializeSeason,validateApprovedManifest} from './season-initialization.mjs';
import {validateReservationDurations} from './schedule-policy.mjs';
const currentSeason='2027-spring';
const authorityOrigin='https://example-project.supabase.invalid';
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const participationTables=['oa_team_participation_authority','oa_team_participation_sync_state','oa_team_participation_decisions','oa_team_participation_decision_events','oa_team_participation_freezes'];
const seasonTables=['oa_official_results','oa_official_stage_revisions','oa_official_advancements','oa_formal_rulings','oa_formal_ruling_events'];
const keyFormat=/^[0-9a-f]{64}$/;
export const seasonLifecycleEnabled=env=>env.OA_SEASON_LIFECYCLE_ENABLED==='1';
function fail(message='赛季收官核验未完成。',status=409){throw err(message,status);}
const isCount=v=>Number.isSafeInteger(v)&&v>=0;
const isObject=v=>v&&typeof v==='object'&&!Array.isArray(v);
function exactKeys(p,keys){return isObject(p)&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k));}
const stable=x=>JSON.stringify(x,(_,v)=>isObject(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const ids=x=>Array.isArray(x)&&x.every(validUuid)&&new Set(x).size===x.length;
const normalizedReleases=x=>Array.isArray(x)&&x.every(a=>Array.isArray(a)&&a.length===4&&validUuid(a[0])&&a.slice(1).every(v=>Number.isSafeInteger(v)&&v>=1))&&new Set(x.map(a=>a[0])).size===x.length;
const terminalRows=x=>Array.isArray(x)&&x.every(a=>Array.isArray(a)&&a.length===4&&validUuid(a[0])&&validUuid(a[1])&&['withdrawn','disqualified'].includes(a[2])&&a[3]===1)&&new Set(x.map(a=>a[0])).size===x.length&&new Set(x.map(a=>a[1])).size===x.length;
const sortReleases=x=>[...x].sort((a,b)=>a[0].localeCompare(b[0]));
export async function lifecycleAuthority(env){
 const key=env.OA_SEASON_LIFECYCLE_READ_SECRET,publicKey=env.OA_MAIN_PUBLIC_KEY;
 if(typeof publicKey!=='string'||!keyFormat.test(key||''))throw err('收官只读授权尚未配置。',503);
 let r;
 try{r=await fetch(authorityOrigin+'/rest/v1/rpc/pkc_season_lifecycle_status_v1',{
  method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
  headers:{'Content-Type':'application/json',apikey:publicKey,'x-pkc-season-lifecycle':key},
  body:JSON.stringify({p_season:currentSeason})
 });}catch{throw err('主站收官状态暂不可用。',503);}
 if(!r.ok||r.redirected||r.status<200||r.status>=300)throw err('主站收官状态暂不可用。',503);
 let v;try{v=await r.json();}catch{throw err('主站收官状态未能核实。',503);}
 const keys=['season','revision','archived','registration_closed','team_ids','wallet_ready','wallet_holds','wallet_releases','shop_state','pending_orders'];
 if(Object.hasOwn(v||{},'participation_terminal'))keys.push('participation_terminal');
 if(!exactKeys(v,keys)||v.season!==currentSeason||!Number.isSafeInteger(v.revision)||v.revision<1||
  [v.archived,v.registration_closed,v.wallet_ready].some(x=>typeof x!=='boolean')||
  !ids(v.team_ids)||v.team_ids.length>20||!isCount(v.wallet_holds)||!isCount(v.pending_orders)||
  !normalizedReleases(v.wallet_releases)||!['installed','not_installed'].includes(v.shop_state)||
  v.shop_state==='not_installed'&&v.pending_orders!==0||(Object.hasOwn(v,'participation_terminal')&&v.participation_terminal!==null&&(!terminalRows(v.participation_terminal)||v.participation_terminal.some(r=>!v.team_ids.includes(r[0]))))||participationEnabled(env)&&!terminalRows(v.participation_terminal))throw err('主站收官状态未能核实。',503);
 return {...v,team_ids:[...v.team_ids].sort(),wallet_releases:sortReleases(v.wallet_releases)};
}

const scope="(substr(m.team_a,1,9)='spring27:' OR substr(m.team_b,1,9)='spring27:')";
const currentMatch="SELECT id FROM matches m WHERE "+scope;
const currentDocs="SELECT id FROM documents WHERE match_id IN ("+currentMatch+")";
const currentAdj="SELECT id FROM oa_adjudications WHERE match_id IN ("+currentMatch+")";
const currentStaff="SELECT id FROM oa_staff_cases WHERE match_id IN ("+currentMatch+")";
const rulingScope="((r.source_kind='adjudication' AND r.source_id IN ("+currentAdj+")) OR (r.source_kind='staff' AND r.source_id IN ("+currentStaff+")) OR (r.source_kind='document' AND r.source_id IN ("+currentDocs+")))";
const rulingEffective="EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='effective')";
const unresolvedAppeal="EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action IN('appeal_a','appeal_b','appeal_subject')) AND NOT EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='appeal_resolved')";
const count=(from,where='1')=>"(SELECT count(*) FROM "+from+" WHERE "+where+")";
const array=(cols,from,where,order)=>"(SELECT json_group_array(json_array("+cols+")) FROM (SELECT "+cols+" FROM "+from+" WHERE "+where+" ORDER BY "+order+"))";

// All local evidence is computed in one SQL snapshot. The same exact SELECT is
// embedded inside the conditional-audit D1 batch on confirmation. No private
// data in the returned archive; revision and internal ID arrays stay server-side.
function evidenceSql(complete,participation){
 const pieces=[
  "'roster_snapshot',(SELECT json_array(revision,team_count,member_count,snapshot_hash) FROM oa_accepted_roster_snapshots WHERE season='2027-spring')",
  "'teams',"+array('team_id,name,slot','oa_accepted_roster_teams',"season='2027-spring'",'team_id'),
  "'matches',"+array('id,version,team_a,team_b,published,scheduled_at,best_of','matches m',scope,'id'),
  "'wrong_team',"+count('matches m',scope+" AND (NOT EXISTS(SELECT 1 FROM oa_accepted_roster_teams t WHERE t.season='2027-spring' AND m.team_a='spring27:'||t.team_id) OR NOT EXISTS(SELECT 1 FROM oa_accepted_roster_teams t WHERE t.season='2027-spring' AND m.team_b='spring27:'||t.team_id))"),
  "'schedule',(SELECT json_array(revision,start_day,end_day,format) FROM oa_schedule_policy WHERE season='2027-spring')",
  "'started',(SELECT CASE WHEN start_day<=date('now','+8 hours') THEN 1 ELSE 0 END FROM oa_schedule_policy WHERE season='2027-spring')",
  "'releases',"+array('match_id,match_version,release_revision,action','oa_event_releases','match_id IN ('+currentMatch+')','match_id,release_revision'),
  "'active_polls',"+count('oa_event_polls','match_id IN ('+currentMatch+') AND closed_at IS NULL AND deadline>'+clock),
  "'documents',"+count('documents','match_id IN ('+currentMatch+')'),
  "'document_manifest',"+array('id,version,state,kind','documents','match_id IN ('+currentMatch+')','id'),
  "'adjudication_manifest',"+array('id,version,state,kind','oa_adjudications','match_id IN ('+currentMatch+')','id'),
  "'staff_manifest',"+array('id,version,state','oa_staff_cases','match_id IN ('+currentMatch+')','id'),
  "'draft_docs',"+count('documents','match_id IN ('+currentMatch+") AND state='draft'"),
  "'pending_docs',"+count('documents','match_id IN ('+currentMatch+") AND state NOT IN('draft','sent')"),
  "'pending_receipts',"+count('receipts','doc_id IN ('+currentDocs+') AND acked_at IS NULL'),
  "'pending_ops',"+count('oa_match_operations','match_id IN ('+currentMatch+") AND retired_at IS NULL AND json_extract(state_json,'$.phase')<>'complete'"),
  "'active_ops',"+count('oa_match_operations','match_id IN ('+currentMatch+')'),
  "'adjudications',"+count('oa_adjudications','match_id IN ('+currentMatch+')'),
  "'staff_cases',"+count('oa_staff_cases','match_id IN ('+currentMatch+')'),
  "'pending_corrections',"+count('oa_prediction_corrections','match_id IN ('+currentMatch+") AND status='pending'"),
  "'pending_reconciliation',"+count('oa_prediction_reconciliation','match_id IN ('+currentMatch+') AND hold_released_at IS NULL'),
  "'pending_awards',"+count('oa_prediction_point_outbox','match_id IN ('+currentMatch+') AND delivered_at IS NULL'),
  "'unsettled_votes',"+count('oa_prediction_votes v','v.match_id IN ('+currentMatch+") AND EXISTS(SELECT 1 FROM oa_event_releases er WHERE er.match_id=v.match_id AND er.release_revision=v.release_revision AND er.action='publish' AND er.release_revision=(SELECT max(rr.release_revision) FROM oa_event_releases rr WHERE rr.match_id=v.match_id)) AND NOT EXISTS(SELECT 1 FROM oa_prediction_point_releases p WHERE p.match_id=v.match_id AND p.match_version=v.match_version AND p.release_revision=v.release_revision) AND NOT EXISTS(SELECT 1 FROM oa_prediction_cancellations c WHERE c.match_id=v.match_id AND c.match_version=v.match_version AND c.release_revision=v.release_revision)"),
  "'unsettled_results',"+count('oa_prediction_results r','r.match_id IN ('+currentMatch+") AND NOT EXISTS(SELECT 1 FROM oa_prediction_point_releases p WHERE p.match_id=r.match_id AND p.match_version=r.match_version AND p.release_revision=r.release_revision) AND NOT EXISTS(SELECT 1 FROM oa_prediction_cancellations c WHERE c.match_id=r.match_id AND c.match_version=r.match_version AND c.release_revision=r.release_revision)"),
  "'wallet_releases',"+array('match_id,match_version,release_revision,result_revision','oa_prediction_point_releases',"season='2027-spring'",'match_id'),
  "'cards_closed',(SELECT CASE WHEN delete_at<="+clock+" THEN 1 ELSE 0 END FROM oa_card_scope WHERE singleton=1 AND jurisdiction='2027-spring')",
  "'card_files',"+count('oa_card_file',"state<>'deleted'"),
  "'card_results',"+count('oa_card_result_outbox',"state IN('pending','sending','conflict','manual')"),
  "'card_verified',(SELECT CASE WHEN h.pending=0 AND h.incident_since IS NULL AND h.last_verified_at>=s.delete_at AND h.last_verified_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 minutes') AND NOT EXISTS(SELECT 1 FROM oa_card_purge_checkpoint p WHERE p.singleton=1 AND p.cursor IS NOT NULL) THEN 1 ELSE 0 END FROM oa_card_scope s JOIN oa_card_operations_health h ON h.singleton=s.singleton WHERE s.singleton=1 AND s.jurisdiction='2027-spring')",
  "'archive_revision',(SELECT coalesce(max(revision),0) FROM oa_season_archives WHERE season='2027-spring')"
 ];
 if(participation)pieces.push(
  "'participation_decisions',"+array('id,team_id,kind,decision_ref,actor_id,actor_epoch','oa_team_participation_decisions',"season='2027-spring'",'id'),
  "'participation_events',"+array('decision_id,action,actor_id,actor_epoch,at','oa_team_participation_decision_events',"decision_id IN (SELECT id FROM oa_team_participation_decisions WHERE season='2027-spring')",'decision_id,action'),
  "'participation_freezes',"+array('team_id,event_id,kind,state','oa_team_participation_freezes',"season='2027-spring'",'team_id'),
  "'participation_status',"+array('team_id,status,status_revision','oa_team_participation_authority',"season='2027-spring'",'team_id'),
  "'participation_sync',(SELECT json_array(healthy,revision,CASE WHEN as_of>strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 minutes') AND as_of<=strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 minute') THEN 1 ELSE 0 END) FROM oa_team_participation_sync_state WHERE season='2027-spring')",
  "'participation_stale',"+count('oa_team_participation_authority',"season='2027-spring' AND (as_of<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 minutes') OR as_of>strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 minute'))"),
  "'participation_pending',"+count('oa_team_participation_decisions d',"d.season='2027-spring' AND NOT EXISTS(SELECT 1 FROM oa_team_participation_decision_events e WHERE e.decision_id=d.id AND e.action IN('rejected','cancelled','effective'))"),
  "'participation_pending_freezes',"+count('oa_team_participation_freezes',"season='2027-spring' AND state='pending'")
 );
 if(complete)pieces.push(
  "'official_results',"+array('match_id,match_version,release_revision,revision,outcome,score_a,score_b','oa_official_results',"season='2027-spring'",'match_id,revision'),
  "'stage_revisions',"+array('stage_id,revision,config_json','oa_official_stage_revisions',"season='2027-spring'",'stage_id,revision'),
  "'advancements',"+array('stage_id,revision,stage_revision,evidence_hash','oa_official_advancements',"stage_id IN (SELECT stage_id FROM oa_official_stage_revisions WHERE season='2027-spring')",'stage_id,revision'),
  "'pending_adjudications',"+count('oa_adjudications c','c.match_id IN ('+currentMatch+") AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.source_kind='adjudication' AND r.source_id=c.id AND r.source_version=c.version AND "+rulingEffective+')'),
  "'pending_staff_cases',"+count('oa_staff_cases c','c.match_id IN ('+currentMatch+") AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.source_kind='staff' AND r.source_id=c.id AND r.source_version=c.version AND "+rulingEffective+')'),
  "'pending_rulings',"+count('oa_formal_rulings r',rulingScope+" AND (NOT "+rulingEffective+" OR ("+unresolvedAppeal+"))"),
  "'pending_appeal_docs',"+count('documents d',"d.match_id IN ("+currentMatch+") AND d.kind='appeal' AND d.state='sent' AND NOT EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.source_kind='document' AND r.source_id=d.id AND r.source_version=d.version AND "+rulingEffective+' AND NOT ('+unresolvedAppeal+'))'),
  "'ruling_count',"+count('oa_formal_rulings r',rulingScope),
  "'ruling_events',"+count('oa_formal_ruling_events e','EXISTS(SELECT 1 FROM oa_formal_rulings r WHERE r.id=e.ruling_id AND '+rulingScope+')')
 );
 return "SELECT json_object("+pieces.join(',')+") AS facts";
}

async function localEvidence(env){
 const present=await all(env.DB,"SELECT name FROM sqlite_master WHERE type IN('table','view') AND name IN ("+seasonTables.map(()=>'?').join(',')+")",...seasonTables);
 const complete=present.length===seasonTables.length;
 const p=await all(env.DB,"SELECT name FROM sqlite_master WHERE type='table' AND name IN ("+participationTables.map(()=>'?').join(',')+")",...participationTables);
 const participation=p.length===participationTables.length;
 const sql=evidenceSql(complete,participation),row=await one(env.DB,sql);
 if(typeof row?.facts!=='string'||row.facts.length>750000)throw err('收官证据过大或未能核实。',503);
 return {sql,raw:row.facts,facts:JSON.parse(row.facts),complete,participation,partialParticipation:p.length>0&&!participation};
}
const parse=v=>typeof v==='string'?JSON.parse(v):v;
const noPII=s=>typeof s==='string'&&s.length<=200&&!/[@<>]|[0-9]{8}|[\u0000-\u001f\u007f]/.test(s);
function publicString(s){if(!noPII(s)||!s.trim())fail('归档公开资料需要人工核对。');return s;}
// All keys from the official public projection are reviewed here. Drop any
// internal IDs/source references; do not pass through a future arbitrary field.
const publicKeys=new Set(['stage','format','terminal','standings','qualified','pairs','name','label','pool','teams','rows','rank','position','team','team_name','wins','losses','draws','played','points','score_a','score_b','games_won','games_lost','game_diff','game_difference','match_wins','match_losses','match_points','advance','qualifiers','a','b','team_a','team_b','team_a_name','team_b_name','round','code','seed','winner','outcome','ties','tied','bye','opponents','buchholz','win_rate','match_id','id','team_id','pool_name','group','place','score_diff','score_for','score_against','games','game_wins','game_losses','eligible','qualified_count','teamName','group_name','score_difference','ranked','tie','status','score','left','right','a_name','b_name','game_wins','game_losses','match_diff','head_to_head','qualify','forfeits','best_of','confirmed','resolved','expected','total','standings_effect']);
function sanitizeStage(value,roster,depth=0){
 if(depth>10)fail('归档排名格式异常。');
 if(value===null||typeof value==='boolean'||Number.isFinite(value))return value;
 if(typeof value==='string'){
  if(roster.has(value))return roster.get(value);
  if(validUuid(value)||value.startsWith('spring27:'))fail('归档排名包含未核实队伍。');
  return publicString(value);
 }
 if(Array.isArray(value)){if(value.length>1000)fail('归档排名超出范围。');return value.map(v=>sanitizeStage(v,roster,depth+1));}
 if(!isObject(value))fail('归档排名格式异常。');
 const output={};
 for(const [key,v] of Object.entries(value)){
  if(['match_id','id','team_id'].includes(key))continue;
  if(!publicKeys.has(key))continue;
  output[key]=sanitizeStage(v,roster,depth+1);
 }
 return output;
}
function snapshotOf(official,facts){
 if(!isObject(official)||official.season!==currentSeason||!Array.isArray(official.results)||!Array.isArray(official.stages)||official.results.length>1000||official.stages.length>100)fail('正式赛果归档资料未能核实。');
 const teams=parse(facts.teams).map(([id,name,slot])=>({id,name:publicString(name),slot}));
 const roster=new Map(teams.flatMap(t=>[[t.id,t.name],['spring27:'+t.id,t.name]]));
 const fixtureMap=new Map(parse(facts.matches).map(row=>[row[0],row]));
 const matches=official.results.map(r=>{
  if(!isObject(r)||!['a_win','b_win','double_forfeit','void'].includes(r.outcome)||!Number.isSafeInteger(r.round)||r.round<1||r.round>50||
   (r.outcome==='void'?(r.score_a!==null||r.score_b!==null):(!isCount(r.score_a)||!isCount(r.score_b)||r.score_a>4||r.score_b>4)))fail('正式赛果格式异常。');
  const fixture=fixtureMap.get(r.match_id);
  if(!fixture||fixture[1]!==r.match_version||!Number.isFinite(Date.parse(fixture[5]))||![3,5,7].includes(fixture[6]))fail('正式赛果与当前赛程版本不一致。');
  return {code:publicString(r.code),round:r.round,stage:publicString(r.stage),scheduled_at:fixture[5],best_of:fixture[6],team_a_name:publicString(r.team_a_name),team_b_name:publicString(r.team_b_name),outcome:r.outcome,score_a:r.score_a,score_b:r.score_b,...(['normal','single_forfeit','both_loss','both_eliminated','no_win_points','void'].includes(r.standings_effect)?{standings_effect:r.standings_effect}:{})};
 });
 const stages=official.stages.map(s=>sanitizeStage({stage:s.stage,format:s.format,terminal:s.terminal,confirmed:s.confirmed??true,standings:s.standings,qualified:s.qualified,pairs:s.pairs},roster));
 return {schema:'pkc-season-archive-v1',season:currentSeason,teams:teams.map(({name,slot})=>({name,slot})),matches,stages};
}
const blockerLabels={
 registration_open:'报名尚未实际关闭',authority:'主站收官状态未核实',wallet_not_ready:'永久钱包状态未核实',unresolved_orders:'积分商城仍有待领取订单',
 roster:'名册与主站正式录取名单不一致',wrong_team:'存在未确认队伍的本届场次',season_not_started:'本届尚未开始或赛程日期未知',
 official:'正式赛果或晋级封存尚未完成',components:'正式赛果或裁决模块未接通',
 active_polls:'仍有进行中的约时',pending_docs:'有待办理或未正式发送的文书',pending_receipts:'有未确认知悉的内部文书',
 pending_ops:'有未结赛务',pending_adjudications:'有未生效裁决',pending_staff_cases:'有未结工作人员案件',
 pending_rulings:'有未生效或未处理申诉的裁决',pending_appeal_docs:'有尚未核实正式结果的申诉文书',
 pending_corrections:'有待核对赛果更正',pending_reconciliation:'有未完成积分对账',pending_awards:'有未送达积分发放',
 unsettled_votes:'有未结竞猜',unsettled_results:'有未完成积分结算的赛果',wallet_holds:'永久钱包有对账暂停',
 wallet_releases:'OA 与永久钱包的赛果发放凭证不一致',cards_closed:'证件期限仍未结束',card_files:'证件尚未清理完成',
 card_results:'有未处理证件核验结果',card_verified:'证件清理健康未验证',participation_components:'正式退赛处理数据未核实',participation_pending:'有未完成的正式退赛或取消资格决定',participation_pending_freezes:'正式参赛资格冻结尚未获主站确认',participation_health:'参赛资格状态同步暂不可用或过期',participation_mismatch:'主站与工作台正式退赛决定不一致'
};
const blockersFor=(facts,complete,remote,official,participation,partialParticipation,enabled)=>{
 const list=[],add=(code,count=1)=>list.push({code,count,label:blockerLabels[code]});
 if(!complete)add('components');
 if(!remote)add('authority');
 else{
  if(!remote.registration_closed)add('registration_open');
  if(!remote.wallet_ready)add('wallet_not_ready');
  if(remote.pending_orders)add('unresolved_orders',remote.pending_orders);
  if(remote.wallet_holds)add('wallet_holds',remote.wallet_holds);
  const localIds=parse(facts.teams).map(t=>t[0]).sort(),snap=parse(facts.roster_snapshot);
  if(!snap||snap[1]!==localIds.length||stable(localIds)!==stable(remote.team_ids))add('roster');
  if(stable(sortReleases(parse(facts.wallet_releases)))!==stable(remote.wallet_releases))add('wallet_releases');
 }
 const terminal=remote?.participation_terminal;
 const hasEvidence=participation&&(parse(facts.participation_decisions).length>0||parse(facts.participation_freezes).length>0||parse(facts.participation_status).some(r=>r[1]!=='active'));
 if(partialParticipation||(!participation&&(enabled||terminal?.length)))add('participation_components');
 if(participation&&(enabled||hasEvidence||terminal?.length)){
  const sync=parse(facts.participation_sync),statuses=parse(facts.participation_status),freezes=parse(facts.participation_freezes);
  if((!remote?.archived&&(!sync||sync[0]!==1||sync[2]!==1||!remote||sync[1]!==remote.revision||facts.participation_stale))||stable(statuses.map(r=>r[0]))!==stable(parse(facts.teams).map(r=>r[0])))add('participation_health');
  if(facts.participation_pending)add('participation_pending',facts.participation_pending);
  if(facts.participation_pending_freezes)add('participation_pending_freezes',facts.participation_pending_freezes);
  if(!terminalRows(terminal)||stable(freezes.filter(r=>r[3]==='confirmed').map(r=>[r[0],r[1],r[2],1]))!==stable(sortReleases(terminal))||stable(statuses.filter(r=>r[1]!=='active'))!==stable(freezes.filter(r=>r[3]==='confirmed').map(r=>[r[0],r[2],1])))add('participation_mismatch');
 }
 if(!official)add('official');
 if(facts.started!==1)add('season_not_started');
 for(const key of ['wrong_team','active_polls','pending_docs','pending_receipts','pending_ops','pending_adjudications','pending_staff_cases','pending_rulings','pending_appeal_docs','pending_corrections','pending_reconciliation','pending_awards','unsettled_votes','unsettled_results','card_files','card_results'])if(Number(facts[key])>0)add(key,facts[key]);
 if(facts.cards_closed!==1)add('cards_closed');
 if(facts.card_verified!==1)add('card_verified');
 return list;
};
async function closurePreview(env,dependencies){
 const remote=await (dependencies.authority||lifecycleAuthority)(env).catch(()=>null);
 const local=await localEvidence(env);
 let official=null;
 if(local.complete&&typeof dependencies.officialArchiveSnapshot==='function'){
  try{official=snapshotOf(await dependencies.officialArchiveSnapshot(env),local.facts);}catch{/* missing or unsafe means no archive */}
 }
 // Official evidence is read asynchronously; a change during that read must
 // invalidate the snapshot rather than combine different versions.
 const finalRemote=remote?await (dependencies.authority||lifecycleAuthority)(env).catch(()=>null):null;
 if(stable(finalRemote)!==stable(remote))throw err('主站收官状态正在更新，请重新核对。',409);
 const after=await localEvidence(env);
 if(local.sql!==after.sql||local.raw!==after.raw)throw err('收官状态正在更新，请重新核对。',409);
 const blockers=blockersFor(local.facts,local.complete,remote,official,local.participation,local.partialParticipation,participationEnabled(env));
 const f=local.facts;
 const checks={teams:parse(f.teams).length,matches:parse(f.matches).length,documents:f.documents,draft_documents:f.draft_docs,adjudications:f.adjudications,staff_cases:f.staff_cases,
  pending_orders:remote?.pending_orders??null,document_manifest:parse(f.document_manifest),adjudication_manifest:parse(f.adjudication_manifest),staff_manifest:parse(f.staff_manifest),shop_state:remote?.shop_state??'unknown',wallet_releases:remote?.wallet_releases?.length??null,card_files:f.card_files};
 const {archive_revision,...evidence}=local.facts;
 const {document_manifest,adjudication_manifest,staff_manifest,...summaryChecks}=checks;
 const fingerprint=blockers.length?null:await digest(stable({local:evidence,remote,official}));
 const ready=blockers.length===0;
 return {public:{season:currentSeason,ready,blockers,checks:summaryChecks,fingerprint,archive_revision:f.archive_revision,
  registration_closed:remote?.registration_closed??null,authority_archived:remote?.archived??null,snapshot:official},
  local,remote,official,checks};
}
function dateDay(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))fail('日期格式错误。',400);const ms=Date.parse(v+'T00:00:00Z');if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==v)fail('日期无效。',400);return v;}
function hkt(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00$/.test(v))fail('请填写香港时间。',400);const ms=Date.parse(v);if(!Number.isFinite(ms)||new Date(ms+8*3600000).toISOString().slice(0,16)!==v.slice(0,16))fail('香港时间无效。',400);return v;}
const draftKeys=['season','registration_opens_at','registration_closes_at','start_day','end_day','card_delete_by','capacity','format','breaks','bo3_minutes','bo5_minutes','bo7_minutes'];
export function validateInitialization(p){
 if(!exactKeys(p,draftKeys)||!/^20\d{2}-[a-z][a-z0-9-]{1,23}$/.test(p.season||'')||p.season===currentSeason)fail('请输入独立的新赛季编号，例如 2027-autumn。',400);
 const opens=hkt(p.registration_opens_at),closes=hkt(p.registration_closes_at),start=dateDay(p.start_day),end=p.end_day===null?null:dateDay(p.end_day),cardDelete=hkt(p.card_delete_by);
 if(opens>=closes||closes.slice(0,10)>start||(end&&end<start)||cardDelete.slice(0,10)<(end||start)||!start.startsWith(p.season.slice(0,4)))fail('请核对报名与赛程日期。',400);
 if(!['unconfirmed','groups','swiss','knockout','custom'].includes(p.format)||!Array.isArray(p.breaks)||p.breaks.length>24)fail('赛制或休赛期无效。',400);
 const breaks=p.breaks.map(b=>{if(!exactKeys(b,['start','end']))fail('休赛期格式错误。',400);const a=dateDay(b.start),z=dateDay(b.end);if(a>z||a<start||(end&&z>end))fail('休赛期超出赛事日期。',400);return {start:a,end:z};}).sort((a,b)=>a.start.localeCompare(b.start));
 if(breaks.some((r,i)=>i&&r.start<=breaks[i-1].end))fail('休赛期重叠。',400);
 return {season:p.season,registration_opens_at:opens,registration_closes_at:closes,start_day:start,end_day:end,card_delete_by:cardDelete,capacity:int(p.capacity,1,20),format:p.format,breaks,
  ...validateReservationDurations(p)};
}
function archiveReceipt(row){return {season:row.season,revision:row.revision,fingerprint:row.fingerprint,recorded_at:row.recorded_at,checks:JSON.parse(row.checks_json),snapshot:JSON.parse(row.snapshot_json)};}
async function archives(env){return (await all(env.DB,'SELECT season,revision,fingerprint,recorded_at,checks_json FROM oa_season_archives WHERE season=? ORDER BY revision DESC LIMIT 30',currentSeason)).map(({checks_json,...r})=>{const {document_manifest,adjudication_manifest,staff_manifest,...checks}=JSON.parse(checks_json);return {...r,checks};});}
async function drafts(env){return (await all(env.DB,'SELECT d.season,d.revision,d.fingerprint,d.recorded_at,d.draft_json FROM oa_season_initialization_drafts d WHERE d.revision=(SELECT max(x.revision) FROM oa_season_initialization_drafts x WHERE x.season=d.season) ORDER BY d.recorded_at DESC LIMIT 30')).map(r=>({...r,draft:JSON.parse(r.draft_json),draft_json:undefined}));}

export async function lifecycleRead(env,actor,dependencies={}){
 assertRole(actor,'chair');
 if(!seasonLifecycleEnabled(env))throw err('收官工作流尚未启用。',404);
 const {public:preview}=await closurePreview(env,dependencies);
 return {...preview,archives:await archives(env),drafts:await drafts(env),...await initializationRead(env)};
}
export async function lifecycleWrite(env,actor,p,dependencies={}){
 assertRole(actor,'chair');
 if(!seasonLifecycleEnabled(env))throw err('收官工作流尚未启用。',404);
 const db=env.DB,at=now();
 if(p?.action==='archive'){
  if(!exactKeys(p,['action','confirmed','fingerprint','revision'])||p.confirmed!==true||!keyFormat.test(p.fingerprint||'')||!isCount(p.revision))fail('请先预览并明确确认本次收官。',400);
  const replay=await one(db,'SELECT * FROM oa_season_archives WHERE season=? AND fingerprint=?',currentSeason,p.fingerprint);
  if(replay)return archiveReceipt(replay);
  const pre=await closurePreview(env,dependencies);
  if(!pre.public.ready||pre.public.fingerprint!==p.fingerprint||pre.public.archive_revision!==p.revision)fail('收官证据或版本已变更，请重新预览。');
  const {local,remote,official}=pre;
  // The authoritative HKUL read is point-in-time only, never a cross-database
  // write transaction. Archive is an immutable snapshot, NOT a season switch.
  await batch(db,[guard(db,actor,'season.archive',currentSeason,'('+local.sql+')=?',[local.raw],at),
   stmt(db,'INSERT INTO oa_season_archives VALUES(?,?,?,?,?,?,?,?)',currentSeason,p.revision+1,p.fingerprint,remote.revision,JSON.stringify(official),JSON.stringify(pre.checks),actor.id,at)]);
  return archiveReceipt(await one(db,'SELECT * FROM oa_season_archives WHERE season=? AND revision=?',currentSeason,p.revision+1));
 }
 if(p?.action==='initialize'){
  if(!exactKeys(p,['action','confirmed','revision','draft','approval'])||p.confirmed!==true||!isCount(p.revision))fail('请明确确认初始化独立未启用赛季。',400);
  return initializeSeason(env,actor,validateApprovedManifest(validateInitialization(p.draft),p.approval),p.revision,dependencies);
 }
 if(p?.action==='draft'){
  if(!exactKeys(p,['action','confirmed','revision','draft'])||p.confirmed!==true||!isCount(p.revision))fail('请明确确认保存新赛季初始化草案。',400);
  const draft=validateInitialization(p.draft),fingerprint=await digest(stable(draft));
  const currentPolicy=await one(db,'SELECT start_day,end_day FROM oa_schedule_policy WHERE season=?',currentSeason);
  if(!currentPolicy||draft.start_day<=currentPolicy.start_day||(currentPolicy.end_day&&draft.start_day<=currentPolicy.end_day))fail('新赛季开始日期须晚于本届已配置日期。',400);
  const prior=await one(db,'SELECT revision,fingerprint FROM oa_season_initialization_drafts WHERE season=? ORDER BY revision DESC LIMIT 1',draft.season);
  if(prior?.fingerprint===fingerprint&&prior.revision===p.revision+1)return {season:draft.season,revision:prior.revision,draft,active:false};
  if((prior?.revision??0)!==p.revision)fail('草案版本已变更，请重新读取。');
  await batch(db,[guard(db,actor,'season.initialization.draft',draft.season,'(SELECT coalesce(max(revision),0) FROM oa_season_initialization_drafts WHERE season=?)=? AND EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=? AND start_day=? AND end_day IS ?)',[draft.season,p.revision,currentSeason,currentPolicy.start_day,currentPolicy.end_day],at),
    stmt(db,'INSERT INTO oa_season_initialization_drafts VALUES(?,?,?,?,?,?)',draft.season,p.revision+1,fingerprint,JSON.stringify(draft),actor.id,at)]);
  return {season:draft.season,revision:p.revision+1,draft,active:false};
 }
 fail('未知收官操作。',400);
}
export async function seasonLifecycleRoute(request,env,{authenticate,body,json,officialArchiveSnapshot}){
 if(!seasonLifecycleEnabled(env)||!env.DB)throw err('收官工作流尚未启用。',404);
 const u=new URL(request.url),origin=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid',requestOrigin=request.headers.get('Origin');
 if(u.origin!==origin||(requestOrigin&&requestOrigin!==origin)||(request.headers.has('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='same-origin'))throw err('请求来源不符。',403);
 const actor=await authenticate(request,env);assertRole(actor,'chair');
 const dependencies={officialArchiveSnapshot};let result;
 if(u.pathname==='/api/season-lifecycle/archive'&&request.method==='GET'){
  const revision=Number(u.searchParams.get('revision'));int(revision,1,Number.MAX_SAFE_INTEGER);
  const row=await one(env.DB,'SELECT * FROM oa_season_archives WHERE season=? AND revision=?',currentSeason,revision);
  if(!row)throw err('归档不存在。',404);
  result=archiveReceipt(row);
 }else if(u.pathname==='/api/season-lifecycle'&&request.method==='GET')result=await lifecycleRead(env,actor,dependencies);
 else if(u.pathname==='/api/season-lifecycle'&&request.method==='POST'&&requestOrigin===origin)result=await lifecycleWrite(env,actor,await body(request),dependencies);
 else throw err('请求方法或路径不正确。',405);
 const latest=await authenticate(request,env);
 if(latest.role!=='chair'||latest.id!==actor.id||latest.version!==actor.version||latest.epoch!==actor.epoch||latest.session_hash!==actor.session_hash)throw err('授权已更新，请重新登入。',401);
 return json(result);
}
