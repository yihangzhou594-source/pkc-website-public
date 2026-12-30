/**
 * Application-only, conservative R2 allowance guard. No provider billing cap.
 * A dedicated private SQLite DO makes reserve-before-operation atomic.
 */
export const CHART_QUOTA = Object.freeze({storedBytes:8_000_000_000,classA:800_000,classB:8_000_000,dailyCalls:5_000,legacyPilotReads:3});
export const CHART_QUOTA_NAME = 'pkc-live-chart-quota-v1';
const KEY='quota-v1';
const err=(code,status=503)=>Object.assign(new Error(code),{status});
const periods=now=>({month:now.toISOString().slice(0,7),day:now.toISOString().slice(0,10)});
function initial(now){return {version:1,status:'initializing',...periods(now),storedBytes:0,classA:1,classB:0,dailyCalls:1,legacyPilotReads:0};}
function validRecord(r){
  return r?.version===1 && ['active','initializing','blocked'].includes(r.status)
    && ['storedBytes','classA','classB','dailyCalls'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)
    && (r.legacyPilotReads===undefined||(Number.isSafeInteger(r.legacyPilotReads)&&r.legacyPilotReads>=0))
    && /^\d{4}-\d{2}$/.test(r.month) && /^\d{4}-\d{2}-\d{2}$/.test(r.day);
}
export function reserveChartQuota(record,request,now=new Date()){
  if(!validRecord(record)||record.status!=='active')throw err('chart_quota_uninitialized');
  const {month,day}=periods(now);
  if(month<record.month||day<record.day)throw err('chart_quota_clock_invalid');
  const a=request?.classA??0,b=request?.classB??0,calls=request?.calls??0,bytes=request?.bytes??0,pilot=request?.legacyPilotRead??0;
  if(![a,b,calls,bytes,pilot].every(Number.isSafeInteger)||[a,b,calls,bytes,pilot].some(n=>n<0)
     ||a>1||b>1||calls>1||pilot>1||(pilot&&calls!==1)||bytes>24*1024*1024||(!a&&bytes)||!(a||b||calls))throw err('invalid_chart_quota_request',400);
  const next={...record,month,day,
    storedBytes:record.storedBytes+bytes,legacyPilotReads:(record.legacyPilotReads??0)+pilot,
    classA:(month===record.month?record.classA:0)+a,
    classB:(month===record.month?record.classB:0)+b,
    dailyCalls:(day===record.day?record.dailyCalls:0)+calls};
  if(Object.keys(CHART_QUOTA).some(k=>next[k]>CHART_QUOTA[k]))throw err('chart_quota_exhausted',429);
  return next;
}
function json(body,status=200){return Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});}
export class ChartQuota{
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  async fetch(request){
    const path=new URL(request.url).pathname;
    try{
      if(path==='/status'&&request.method==='GET'){
        const value=await this.ctx.storage.get(KEY);
        return json({quota:validRecord(value)?value:null,limits:CHART_QUOTA});
      }
      if(path==='/initialize'&&request.method==='POST'){
        if(String(this.env.PKC_CHARTS_QUOTA_INIT_ALLOWED)!=='1'||!this.env.PKC_CHARTS_R2)throw err('quota_init_not_allowed',403);
        // Claim the initialization ONCE before the only permitted list call.
        // If a crash/list failure occurs, leave it blocked/initializing rather
        // than silently resetting counters or repeating unmetered operations.
        const claimed=await this.ctx.storage.transaction(async tx=>{
          const previous=await tx.get(KEY);
          if(previous!==undefined)return false;
          await tx.put(KEY,initial(new Date()));return true;
        });
        if(!claimed){
          const existing=await this.ctx.storage.get(KEY);
          if(validRecord(existing)&&existing.status==='active')return json({quota:existing,limits:CHART_QUOTA});
          throw err('chart_quota_initialization_requires_review',409);
        }
        let clean=false;
        try{
          const listed=await this.env.PKC_CHARTS_R2.list({limit:1});
          clean=Array.isArray(listed.objects)&&listed.objects.length===0&&listed.truncated===false;
        }catch{}
        const saved=await this.ctx.storage.transaction(async tx=>{
          const value=await tx.get(KEY);
          if(!validRecord(value)||value.status!=='initializing')throw err('chart_quota_initialization_conflict');
          const next={...value,status:clean?'active':'blocked'};
          await tx.put(KEY,next);return next;
        });
        if(!clean)throw err('chart_quota_bucket_not_verified_empty',409);
        return json({quota:saved,limits:CHART_QUOTA});
      }
      if(path==='/reserve'&&request.method==='POST'){
        const requestData=await request.json();
        const next=await this.ctx.storage.transaction(async tx=>{
          const record=await tx.get(KEY),advanced=reserveChartQuota(record,requestData,new Date());
          await tx.put(KEY,advanced);return advanced;
        });
        return json({ok:true,quota:next});
      }
      return json({error:'not_found'},404);
    }catch(e){return json({error:e.status?e.message:'chart_quota_unavailable'},e.status||503);}
  }
}
export function createChartQuotaClient(env={}){
  function stub(){
    if(!env.PKC_CHARTS_QUOTA)throw err('chart_quota_binding_missing');
    return env.PKC_CHARTS_QUOTA.get(env.PKC_CHARTS_QUOTA.idFromName(CHART_QUOTA_NAME));
  }
  async function request(path,body){
    const response=await stub().fetch(new Request('https://chart-quota.internal/'+path,
      body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result)throw err(result?.error||'chart_quota_unavailable',response.status===429?429:response.status===409?409:response.status===403?403:503);
    return result;
  }
  return {async reserve(details){const result=await request('reserve',details);if(result.ok!==true)throw err('chart_quota_unavailable');},
    status:()=>request('status'),initialize:()=>request('initialize',{})};
}
