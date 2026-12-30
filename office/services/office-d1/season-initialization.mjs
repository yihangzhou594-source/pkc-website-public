import {all,batch,digest,err,guard,now,one,stmt} from './common.mjs';
const activeSeason='2027-spring',authorityOrigin='https://example-project.supabase.invalid';
const seasonOrdinal=s=>Number(s.slice(0,4))*2+(s.endsWith('-autumn')?1:0);
const hash=/^[a-f0-9]{64}$/;const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export const initializationEnabled=env=>env.OA_SEASON_INITIALIZATION_ENABLED==='1';
export const activationBlockers=['registration_and_qualification_adapters','season_scoped_roster_and_permissions','season_scoped_matches_documents_cards_and_official_results','live_season_namespace_and_sync','season_scoped_predictions_and_award_credentials','public_active_context_routes','separate_activation_approval'];
const fail=(reason,status=409)=>{throw err(reason,status);};
const clean=(x,min,max)=>typeof x==='string'&&x.trim().length>=min&&x.length<=max&&!/[<>\u0000-\u0008\u000b-\u001f]/.test(x);
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(Date.parse(x+'T00:00:00Z')).toISOString().slice(0,10)===x;
export function validateApprovedManifest(draft,approval){
 if(!/^20\d{2}-(spring|autumn)$/.test(draft.season)||seasonOrdinal(draft.season)<=seasonOrdinal(activeSeason)||draft.format==='unconfirmed'||!draft.end_day||Date.parse(draft.end_day)-Date.parse(draft.start_day)>183*86400000)fail('初始化须有明确赛制、结束日期及标准赛季编号。',400);
 if(!exact(approval,['rules_reference','attendance_wording','pics_version','card_version','eligibility_window'])||!clean(approval.rules_reference,1,240)||!clean(approval.attendance_wording,20,1000)||!['pics_version','card_version'].every(k=>typeof approval[k]==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{2,79}$/.test(approval[k]))||!exact(approval.eligibility_window,['start','end'])||!day(approval.eligibility_window.start)||!day(approval.eligibility_window.end)||approval.eligibility_window.start>draft.start_day||approval.eligibility_window.end<draft.end_day)fail('须提供经审定规程依据、独立声明版本、时间承诺及覆盖比赛期的资格日期。',400);
 return {draft,approval:{rules_reference:approval.rules_reference.trim(),attendance_wording:approval.attendance_wording.trim(),pics_version:approval.pics_version,card_version:approval.card_version,eligibility_window:approval.eligibility_window}};
}
const authorityFields=['season','fingerprint','revision','active','registration_open','schedule_public','weekly_enabled','teams','members','active_season_id'];
function authorityCheck(v,season,fingerprint){
 if(!exact(v,authorityFields)||v.season!==season||v.fingerprint!==fingerprint||v.revision!==1||v.active!==false||v.registration_open!==false||v.schedule_public!==false||v.weekly_enabled!==false||v.teams!==0||v.members!==0||v.active_season_id!==activeSeason)fail('新赛季权威回读不符合隔离关闭要求。',503);
 return v;
}
export async function initializationAuthority(env,action,manifest,fingerprint){
 const key=env.OA_SEASON_INITIALIZATION_SECRET,publicKey=env.OA_MAIN_PUBLIC_KEY;
 if(!hash.test(key||'')||typeof publicKey!=='string'||!publicKey)fail('初始化专用授权尚未配置。',503);
 let r;try{r=await fetch(authorityOrigin+'/rest/v1/rpc/pkc_initialize_season_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(6500),headers:{'Content-Type':'application/json',apikey:publicKey,'x-pkc-season-initialize':key},body:JSON.stringify({p_action:action,p_config:manifest,p_fingerprint:fingerprint})});}catch{fail('新赛季权威暂不可用，请在原配置上重试。',503);}
 if(!r.ok||r.redirected||r.status<200||r.status>=300)fail('新赛季权威操作未确认，请刷新后在原配置上重试。',503);
 let v;try{v=await r.json();}catch{fail('新赛季权威回读无效。',503);}
 return authorityCheck(v,manifest.draft.season,fingerprint);
}
function publicReceipt(r){return {season:r.season,fingerprint:r.fingerprint,state:r.state,manifest:JSON.parse(r.manifest_json),requested_at:r.requested_at,verified_at:r.verified_at,authority_revision:r.authority_revision,active:false,activation_ready:false,activation_blockers:activationBlockers};}
export async function initializationRead(env){
 if(!initializationEnabled(env))return {initialization_enabled:false,initializations:[]};
 try{const context=await one(env.DB,'SELECT season,revision FROM oa_season_active_context WHERE singleton=1');if(context?.season!==activeSeason||context.revision!==1)fail('当前赛季权威未能核实。',503);const rows=await all(env.DB,'SELECT * FROM oa_season_initializations ORDER BY requested_at DESC LIMIT 30');return {initialization_enabled:true,initializations:rows.map(publicReceipt)};}catch(e){if(e.status)throw e;fail('新赛季初始化未完成部署，请联系管理员。',503);}
}
// Reserve one immutable manifest locally before making the idempotent remote write.
// No distributed rollback is claimed: a transport failure leaves only an inert
// reservation/remote season. Retry same fingerprint; conflicting configuration is refused.
export async function initializeSeason(env,actor,manifest,revision,dependencies={}){
 if(!initializationEnabled(env)||!env.DB)fail('真实初始化尚未启用。',404);
 if(!Number.isSafeInteger(revision)||revision<0)fail('草案版本无效。',400);
 const db=env.DB,d=manifest.draft,season=d.season,raw=stable(manifest),fingerprint=await digest(raw),at=now();
 const context=await one(db,'SELECT season,revision FROM oa_season_active_context WHERE singleton=1');
 const policy=await one(db,'SELECT start_day,end_day FROM oa_schedule_policy WHERE season=?',activeSeason);
 if(context?.season!==activeSeason||context.revision!==1||!policy||!policy.end_day||d.start_day<=policy.end_day||d.registration_opens_at.slice(0,10)<=policy.end_day)fail('须先核实当前赛季结束日期，新赛季不得重叠。',409);
 if(await one(db,'SELECT 1 FROM oa_season_initializations WHERE season<>? LIMIT 1',season))fail('已有未启用的下一赛季初始化，请先另行处理其启用安排。',409);
 let current=await one(db,'SELECT * FROM oa_season_initializations WHERE season=?',season);
 if(current&&(current.fingerprint!==fingerprint||current.manifest_json!==raw))fail('该赛季已有不同初始化配置，请勿重新覆盖。',409);
 if(!current){
  const prior=await one(db,'SELECT revision FROM oa_season_initialization_drafts WHERE season=? ORDER BY revision DESC LIMIT 1',season);
  if((prior?.revision??0)!==revision)fail('草案已变更，请刷新重试。',409);
  const condition=`EXISTS(SELECT 1 FROM oa_season_active_context WHERE singleton=1 AND season=? AND revision=1) AND EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=? AND start_day=? AND end_day=?) AND NOT EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=?) AND NOT EXISTS(SELECT 1 FROM oa_season_initializations) AND (SELECT COALESCE(max(revision),0) FROM oa_season_initialization_drafts WHERE season=?)=?`;
  await batch(db,[guard(db,actor,'season.initialize.reserve',season,condition,[activeSeason,activeSeason,policy.start_day,policy.end_day,season,season,revision],at),stmt(db,'INSERT INTO oa_season_initializations VALUES(?,?,?,\'pending\',?,?,NULL,NULL)',season,fingerprint,raw,actor.id,at)]);
  current=await one(db,'SELECT * FROM oa_season_initializations WHERE season=?',season);
 }else{
  // A resumed operation still requires a live chair authority, not simply possession of a receipt.
  await batch(db,[guard(db,actor,'season.initialize.resume',season,'EXISTS(SELECT 1 FROM oa_season_initializations WHERE season=? AND fingerprint=?) AND EXISTS(SELECT 1 FROM oa_season_active_context WHERE singleton=1 AND season=? AND revision=1)',[season,fingerprint,activeSeason],at)]);
 }
 const remote=dependencies.initializationAuthority||initializationAuthority;
 if(current.state==='pending')authorityCheck(await remote(env,'prepare',manifest,fingerprint),season,fingerprint);
 const verified=authorityCheck(await remote(env,'status',manifest,fingerprint),season,fingerprint);
 if(current.state==='pending'){
  const condition=`EXISTS(SELECT 1 FROM oa_season_initializations WHERE season=? AND fingerprint=? AND manifest_json=? AND state='pending') AND NOT EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=?) AND EXISTS(SELECT 1 FROM oa_season_active_context WHERE singleton=1 AND season=? AND revision=1) AND EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=? AND start_day=? AND end_day=?)`;
  const finished=now();await batch(db,[guard(db,actor,'season.initialize.verify',season,condition,[season,fingerprint,raw,season,activeSeason,activeSeason,policy.start_day,policy.end_day],finished),stmt(db,'INSERT INTO oa_schedule_policy VALUES(?,?,?,?,?,?,?,?,?,?)',season,1,d.start_day,d.end_day,JSON.stringify(d.breaks),d.bo3_minutes,d.bo5_minutes,d.bo7_minutes,d.format,finished),stmt(db,"UPDATE oa_season_initializations SET state='initialized',verified_at=?,authority_revision=? WHERE season=? AND fingerprint=? AND state='pending'",finished,verified.revision,season,fingerprint)]);
 }
 const local=await one(db,'SELECT start_day,end_day,breaks,bo3_minutes,bo5_minutes,bo7_minutes,format,revision FROM oa_schedule_policy WHERE season=?',season);
 if(!local||local.revision!==1||local.start_day!==d.start_day||local.end_day!==d.end_day||stable(JSON.parse(local.breaks))!==stable(d.breaks)||local.bo3_minutes!==d.bo3_minutes||local.bo5_minutes!==d.bo5_minutes||local.bo7_minutes!==d.bo7_minutes||local.format!==d.format)fail('本地新赛季排期回读不一致，禁止启用。',503);
 current=await one(db,'SELECT * FROM oa_season_initializations WHERE season=?',season);
 if(current?.state!=='initialized'||current.fingerprint!==fingerprint)fail('初始化尚未确认。',503);
 return publicReceipt(current);
}