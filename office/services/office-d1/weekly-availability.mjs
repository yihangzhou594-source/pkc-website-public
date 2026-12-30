import {assertRole,batch,guard,err} from './common.mjs';
import {readPolicy,validatePolicy,savePolicy} from './schedule-policy.mjs';
const season='2027-spring',origin='https://example-project.supabase.invalid';
export const weeklyAvailabilityEnabled=env=>env.OA_WEEKLY_AVAILABILITY_ENABLED==='1';
async function authority(env,action,payload={}){
 if(!env.OA_MAIN_PUBLIC_KEY||! /^[a-f0-9]{64}$/.test(env.OA_EVENT_CONTROL||''))throw err('每周可赛时间尚未接通。',503);
 let response;
 try{response=await fetch(origin+'/rest/v1/rpc/pkc_weekly_availability_control_v1',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{apikey:env.OA_MAIN_PUBLIC_KEY,'Content-Type':'application/json','x-pkc-control':env.OA_EVENT_CONTROL},body:JSON.stringify({p_action:action,p_payload:payload})});}catch{throw err('无法核实可赛时间服务。',503);}
 if(response.redirected||!response.ok)throw err(response.status===400?'赛期、截止或同步版本不符合要求，请核对设置。':'可赛时间服务暂不可用。',response.status===400?409:503);
 const result=await response.json();if(!result||!Object.hasOwn(result,'mirrored_policy')||!Array.isArray(result.weeks))throw err('可赛时间服务返回无效。',503);return result;
}
const shape=p=>({revision:p.revision,start_day:p.start_day,end_day:p.end_day,breaks:p.breaks});
const same=(a,b)=>a&&b&&a.revision===b.revision&&a.start_day===b.start_day&&a.end_day===b.end_day&&JSON.stringify(a.breaks.map(x=>[x.start,x.end]))===JSON.stringify(b.breaks.map(x=>[x.start,x.end]));
const result=(policy,remote)=>{const synced=!!(remote.mirrored_policy?.enabled&&same(policy,remote.mirrored_policy));return {policy:{...shape(policy),effective_end_day:synced?remote.mirrored_policy.effective_end_day:null},policy_synced:synced,weeks:synced?remote.weeks:[]};};
function gate(env,actor){assertRole(actor,'chair');if(!weeklyAvailabilityEnabled(env))throw err('每周可赛时间尚未启用。',404);}
async function audited(env,actor,label,p){await batch(env.DB,[guard(env.DB,actor,label,season,'EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=? AND revision=?)',[season,p.revision])]);}
export async function weeklyAvailabilityRead(env,actor){gate(env,actor);const p=await readPolicy(env),remote=await authority(env,'read');return result(p,remote);}
export async function weeklyAvailabilityWrite(env,actor,payload){gate(env,actor);if(payload?.action!=='sync'||payload.confirmed!==true||Object.keys(payload).length!==2)throw err('请确认同步当前赛程政策。');const p=await readPolicy(env);await audited(env,actor,'weekly_availability_sync',p);const remote=await authority(env,'sync',shape(p));return result(await readPolicy(env),remote);}
// If the authoritative OA policy changes, close the old availability window
// first. A failed cross-service update leaves it closed, never stale-open.
// Re-saving the next OA revision or the explicit chair sync safely recovers.
export async function savePolicyWithAvailability(env,actor,payload){
 if(!weeklyAvailabilityEnabled(env))return savePolicy(env,actor,payload);
 gate(env,actor);const proposed=validatePolicy(payload),current=await readPolicy(env);if(proposed.revision!==current.revision)throw err('赛程政策版本已更新。',409);
 await audited(env,actor,'weekly_availability_invalidate',current);await authority(env,'invalidate',{revision:current.revision});
 const saved=await savePolicy(env,actor,payload);
 try{await audited(env,actor,'weekly_availability_sync',saved);const remote=await authority(env,'sync',shape(saved));return {...saved,weekly_availability_synced:result(saved,remote).policy_synced};}
 catch{return {...saved,weekly_availability_synced:false};}
}
