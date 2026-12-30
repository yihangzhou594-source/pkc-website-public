// Strict owner-only recruitment profile DTO. v1 remains supported when the additive v2 RPC is not installed.
const base=['enabled','can_edit','application_version','revision','peak_score','declaration'];
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const safe=(v,max)=>typeof v==='string'&&[...v].length<=max&&!/[<>@\u0000-\u001f\u007f]|\d{8}/.test(v);
const safeLegacy=(v,max)=>typeof v==='string'&&[...v].length<=max&&!/[@\u0000-\u001f\u007f]|\d{8}/.test(v);
const readableHeroes=v=>Array.isArray(v)&&v.length<=3&&v.every(x=>exact(x,['name','power'])&&safeLegacy(x.name,22)&&x.name.trim().length>0&&Number.isSafeInteger(x.power)&&x.power>=0&&x.power<=999999);
const peak=v=>v===null||Number.isSafeInteger(v)&&v>=0&&v<=9999;
export const validRecruitmentRank=v=>safe(v,20);
export const validRecruitmentHeroes=v=>Array.isArray(v)&&v.length<=3&&v.every(x=>exact(x,['name','power'])&&safe(x.name,22)&&x.name.trim().length>0&&Number.isSafeInteger(x.power)&&x.power>=0&&x.power<=999999);
const valid=(v,expected,contract)=>exact(v,contract==='v2'?[...base,'rank','heroes']:base)&&typeof v.enabled==='boolean'&&typeof v.can_edit==='boolean'&&(!v.can_edit||v.enabled)&&v.application_version===expected&&Number.isSafeInteger(v.revision)&&v.revision>=0&&peak(v.peak_score)&&safe(v.declaration,200)&&(contract==='v1'||safeLegacy(v.rank,20)&&readableHeroes(v.heroes));
const invalidResponse=()=>({code:'invalid_response'});
const invalidProfile=()=>({code:'recruitment_profile_invalid'});
export async function readRecruitmentProfile(rpc,expectedVersion,preferred=null){
 const read=async contract=>{
  const result=await rpc('pkc_spring_recruitment_profile_'+contract,{p_action:'read',p_payload:{}},{noCache:true});
  if(!valid(result,expectedVersion,contract))throw invalidResponse();
  return {...result,contract};
 };
 if(preferred==='v1')return read('v1');
 try{return await read('v2');}catch(error){
  // Missing additive endpoint is the only compatible fallback. Denials,
  // timeouts or malformed responses never reopen the old edit authority.
  if(error?.status!==404||error?.providerCode!=='PGRST202'||preferred==='v2'){if([403,404].includes(error?.status)||error?.code==='invalid_response'||preferred==='v2')throw {...error,recruitmentContract:'v2'};throw error;}
  return read('v1');
 }
}
export function recruitmentPayload(profile,values){
 if(!profile?.enabled||profile.can_edit!==true||!peak(values?.peak_score)||!safe(values?.declaration,200))throw invalidProfile();
 const payload={application_version:profile.application_version,revision:profile.revision,peak_score:values.peak_score,declaration:values.declaration};
 if(profile.contract==='v2'){
  if(!validRecruitmentRank(values.rank)||!validRecruitmentHeroes(values.heroes))throw invalidProfile();
  payload.rank=values.rank;payload.heroes=values.heroes.map(x=>({name:x.name,power:x.power}));
 }
 return payload;
}
export function recruitmentReceipt(profile,payload,result){
 if(!valid(result,profile.application_version,profile.contract)||result.enabled!==true||result.revision!==payload.revision+1||result.peak_score!==payload.peak_score||result.declaration!==payload.declaration||(profile.contract==='v2'&&(result.rank!==payload.rank||result.heroes.length!==payload.heroes.length||!result.heroes.every((x,i)=>x.name===payload.heroes[i].name&&x.power===payload.heroes[i].power))))throw invalidResponse();
 return {...result,contract:profile.contract};
}
