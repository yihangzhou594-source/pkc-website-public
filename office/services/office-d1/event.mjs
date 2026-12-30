import {weeklyAvailabilityRead,weeklyAvailabilityWrite,savePolicyWithAvailability} from './weekly-availability.mjs';
import {assertRole,batch,err,guard,id,int,privateText,validUuid} from './common.mjs';
import {readPolicy,groupDraft} from './schedule-policy.mjs';
import {listTeams} from './matches.mjs';
import {availability,release,releaseList,publicMatches} from './event-matches.mjs';

const origin='https://example-project.supabase.invalid';
const season='2027-spring';

export async function eventAuthority(env,action,payload={}){
 const headers={'Content-Type':'application/json',apikey:env.OA_MAIN_PUBLIC_KEY};
 if (!headers.apikey) throw err('赛事设置尚未接通。',503);
 if(action){
  if(!/^[0-9a-f]{64}$/.test(env.OA_EVENT_CONTROL||''))throw err('赛事设置尚未接通。',503);
  headers['x-pkc-control']=env.OA_EVENT_CONTROL;
 }
 const response=await fetch(origin+'/rest/v1/rpc/'+(action?'pkc_event_control_v1':'pkc_event_public_v1'),{
  method:'POST',headers,redirect:'manual',signal:AbortSignal.timeout(6500),
  body:JSON.stringify(action?{p_action:action,p_payload:payload}:{})
 });
 if(response.redirected)throw err('赛事设置暂不可用。',503);
 if(!response.ok){
  if(action==='save'&&response.status===400)throw err('设置未通过校验或已更新。请刷新后核对报名条件。',409);
  throw err('赛事设置暂不可用。',503);
 }
 const value=await response.json();
 if(action!=='lookup'&&value?.id!==season)throw err('未能核实当前赛季。',503);
 return value;
}

export function admitted(state){
 if(state.archived||!Array.isArray(state.team_ids)||state.team_ids.length>20||
 state.team_ids.some(team=>!validUuid(team)))return new Set();
 return new Set(state.team_ids.map(team=>'spring27:'+team));
}

function publicSettings(state){
 const {id,revision,registration_open,closes_at,capacity,archived,schedule_public,rules,announcement,full}=state;
 return {id,revision,registration_open,closes_at,capacity,archived,schedule_public,rules,announcement,full};
}

export async function publicEvent(env){
 let state=await eventAuthority(env,null);
 if(state.schedule_public&&!state.archived)state=await eventAuthority(env,'read');
 const matches=state.schedule_public&&!state.archived
  ? await publicMatches(env,admitted(state)) : [];
 return {...publicSettings(state),matches};
}

function settingsShape(state){
 return {...publicSettings(state),registration_enabled:state.registration_enabled,intake_ready:state.intake_ready};
}

export async function eventRead(path,env,actor){
 if(path==='/api/event/weekly-availability')return weeklyAvailabilityRead(env,actor);
 if(path==='/api/event/schedule-policy'){assertRole(actor,'chair');return {...await readPolicy(env),teams:await listTeams(env,actor)};}
 if(path==='/api/event/settings'){
  assertRole(actor,'chair');
  return settingsShape(await eventAuthority(env,'read'));
 }
 assertRole(actor,...(path.endsWith('/release')?['chair']:['chair','admin','captain','member']));
 const state=await eventAuthority(env,'read').catch(error=>{if(path.endsWith('/release'))return {};throw error;});
 const teams=admitted(state);
 if(path.endsWith('/release')){
  return (await releaseList(env,actor,teams)).map(row=>({...row,main_visible:row.released&&state.schedule_public===true&&state.archived===false}));
 }
 return availability(env,actor,null,teams);
}

export async function eventWrite(path,env,actor,payload){
 if(path==='/api/event/weekly-availability')return weeklyAvailabilityWrite(env,actor,payload);
 if(path==='/api/event/schedule-policy'){assertRole(actor,'chair');if(payload.action==='draft'){const policy=await readPolicy(env);if(policy.format!=='groups'||payload.revision!==policy.revision||payload.confirmed!==true)throw err('先明确保存小组赛制并核对配置版本。',409);const teams=await listTeams(env,actor);return {fixtures:groupDraft(payload.groups,new Set(teams.map(t=>t.id)))};}return savePolicyWithAvailability(env,actor,payload);}
 if(path==='/api/event/release'){
  assertRole(actor,'chair');
  const teams=payload.action==='withdraw'?new Set():admitted(await eventAuthority(env,'read'));
  return release(env,actor,payload,teams);
 }
 if(path==='/api/event/availability'){
  assertRole(actor,'chair','admin','captain','member');
  return availability(env,actor,payload,admitted(await eventAuthority(env,'read')));
 }
 assertRole(actor,'chair');
 if(payload.confirmed!==true)throw err('请勾选确认后保存。');
 const {archived,registration_enabled,schedule_public,rules,closes_at}=payload;
 if([archived,registration_enabled,schedule_public].some(value=>typeof value!=='boolean')||
 archived&&(registration_enabled||schedule_public)||!['preview','hidden'].includes(rules)||
 typeof closes_at!=='string'||!/^202[67]-\d\d-\d\dT\d\d:\d\d\+08:00$/.test(closes_at))throw err('请核对香港时间及赛事状态。');
 const announcement=privateText(payload.announcement,800,false);
 if(/[@<>]|[0-9]{8}/.test(announcement))throw err('公开公告请勿填写个人资料或 HTML。');
 const request_id=id();
 const input={actor:actor.id,request_id,archived,registration_enabled,schedule_public,rules,closes_at,announcement,
  revision:int(payload.revision,1,999999999),capacity:int(payload.capacity,1,20)};
 // Registration controls must not double as an irreversible season switch.
 // A closeout snapshot is separate evidence, not authority to archive/reopen.
 // Compare the upstream revision; its own transaction CAS also prevents a
 // concurrent archive state change between this read and the save.
 const current=await eventAuthority(env,'read');
 if(typeof current.archived!=='boolean'||current.revision!==input.revision)throw err('赛事设置已更新，请刷新核对。',409);
 if(current.archived!==archived)throw err('赛事设置不得直接归档或恢复赛季；请使用收官审查流程。',409);
 await batch(env.DB,[guard(env.DB,actor,'event.settings.request',request_id)]);
 try{return settingsShape(await eventAuthority(env,'save',input));}
 catch(error){
  if(error?.status===409)throw error;
  const found=await eventAuthority(env,'lookup',{actor:actor.id,request_id});
  if(!found?.saved_revision)throw err('暂未确认保存结果。请刷新查看最新版本。',409);
  return settingsShape(await eventAuthority(env,'read'));
 }
}

