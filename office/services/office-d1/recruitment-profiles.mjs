import {one,activePredicate,assertRole,err} from './common.mjs';
const ORIGIN='https://example-project.supabase.invalid';
export const recruitmentProfilesEnabled=env=>env.OA_RECRUITMENT_PROFILES_ENABLED==='1';
const safe=(v,max)=>typeof v==='string'&&v.length<=max&&!/[@<>\u0000-\u001f\u007f]|\d{8}/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export async function recruitmentProfiles(env,actor){
 assertRole(actor,'chair','admin');if(!recruitmentProfilesEnabled(env))throw err('招募声明查询尚未启用。',404);
 const p=activePredicate(actor),valid=()=>one(env.DB,'SELECT 1 WHERE '+p.sql,...p.params);
 if(!await valid())throw err('当前授权已失效。',401);
 const key=env.OA_MAIN_PUBLIC_KEY,secret=env.OA_EVENT_CONTROL;
 if(typeof key!=='string'||!key||!/^[a-f0-9]{64}$/.test(secret||''))throw err('查询服务暂不可用。',503);
 let result;
 try{
  const response=await fetch(ORIGIN+'/rest/v1/rpc/pkc_oa_spring_recruitment_profiles_v1',{method:'POST',headers:{'Content-Type':'application/json',apikey:key,...(key.split('.').length===3?{Authorization:'Bearer '+key}:{}),'x-pkc-control':secret},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(6500),body:'{}'});
  if(!response.ok||response.redirected)throw Error();
  const reader=response.body?.getReader();if(!reader)throw Error();const chunks=[];let n=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;if((n+=value.length)>512*1024){await reader.cancel();throw Error();}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!exact(result,['season','profiles'])||result.season!=='2027-spring'||!Array.isArray(result.profiles)||result.profiles.length>2000||!result.profiles.every(r=>exact(r,['alias','peak_score','declaration'])&&safe(r.alias,40)&&r.alias.trim().length>0&&(r.peak_score===null||Number.isInteger(r.peak_score)&&r.peak_score>=0&&r.peak_score<=9999)&&safe(r.declaration,200)))throw Error();
 }catch{throw err('招募声明资料暂无法核实。',503);}
 if(!await valid())throw err('当前授权已失效。',401);
 return result;
}
