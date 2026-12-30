import {createLiveChartStorage} from '../lib/chart-r2-storage.mjs';
import {createChartStorage} from '../lib/game-chart-storage.mjs';
import {publishSpringPredictionChart} from './spring-predictions-publish.mjs';

const SEASON='2027-spring',KEY='pending-v1',MAX=512,INTERVAL=5*60*1000;
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);
export const springQueueEnabled=env=>env.PKC_PREDICTIONS_QUEUE_ENABLED==='1'&&env.PKC_PREDICTIONS_LIVE_ENABLED==='1';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function stub(env){if(!env.SPRING_DELIVERY)throw Error('spring_delivery_binding_missing');return env.SPRING_DELIVERY.get(env.SPRING_DELIVERY.idFromName(SEASON));}
export async function enqueueSpringDelivery(env,seriesId,gameId){
 if(!springQueueEnabled(env)||seriesId!==SEASON)return;
 const response=await stub(env).fetch(new Request('https://spring-delivery.internal/enqueue',{method:'POST',body:JSON.stringify({seriesId,gameId})}));
 if(!response.ok)throw Error('spring_delivery_enqueue_failed');
}
export async function wakeSpringDelivery(env){
 if(!springQueueEnabled(env))return;
 const response=await stub(env).fetch(new Request('https://spring-delivery.internal/wake',{method:'POST',body:'{}'}));
 if(!response.ok)throw Error('spring_delivery_wake_failed');
}

// Private Durable Object, never forwarded by the public HTTP Worker. Each game
// is one durable intent written before committing its chart pointer. Alarms
// recover interrupted posts, including chart-first/result-later, without any
// legacy scan, re-upload, direct R2 access or fabricated final result.
export class SpringDeliveryQueue {
 constructor(ctx,env,hooks={}){
  this.storage=ctx.storage;this.env=env;this.tail=Promise.resolve();
  this.clock=hooks.now||Date.now;
  this.index=hooks.index||((seriesId,gameId)=>createLiveChartStorage({env,legacy:createChartStorage({cloud:true,env})}).index(seriesId,gameId,{allowLegacy:false}));
  this.publish=hooks.publish||((job,index)=>publishSpringPredictionChart(env,{seriesId:SEASON,gameId:job.gameId,index,skipInterim:job.ackRevision===index?.revision}));
 }
 serial(fn){const task=this.tail.then(fn);this.tail=task.catch(()=>{});return task;}
 async jobs(){return (await this.storage.get(KEY))||[];}
 async persist(jobs){
  await this.storage.put(KEY,jobs);
  if(jobs.length)await this.storage.setAlarm(Math.max(this.clock()+1000,Math.min(...jobs.map(j=>j.due))));
  else await this.storage.deleteAlarm();
 }
 async fetch(request){return this.serial(async()=>{
  if(!springQueueEnabled(this.env))return json({error:'disabled'},404);
  const url=new URL(request.url);if(url.origin!=='https://spring-delivery.internal'||request.method!=='POST')return json({error:'not_found'},404);
  const jobs=await this.jobs(),at=this.clock();
  if(url.pathname==='/enqueue'){
   const b=await request.json().catch(()=>null);
   if(!b||b.seriesId!==SEASON||!validId(b.gameId)||Object.keys(b).length!==2)return json({error:'invalid_game'},400);
   const old=jobs.find(j=>j.gameId===b.gameId);
   if(!old&&jobs.length>=MAX)return json({error:'queue_full'},503);
   const entry={gameId:b.gameId,due:at+INTERVAL,notBefore:at+15000,tries:0,ackRevision:null};
   const next=old?jobs.map(j=>j===old?entry:j):[...jobs,entry];
   await this.persist(next);return json({queued:true});
  }
  if(url.pathname==='/wake'){
   if(jobs.length)await this.persist(jobs.map(j=>({...j,due:Math.max(at+1000,j.notBefore)})));
   return json({ok:true});
  }
  return json({error:'not_found'},404);
 });}
 async alarm(){return this.serial(async()=>{
  if(!springQueueEnabled(this.env)){await this.storage.deleteAlarm();return;}
  const at=this.clock(),jobs=await this.jobs(),due=jobs.filter(j=>j.due<=at).sort((a,b)=>a.due-b.due).slice(0,8);
  let failed=0;
  for(const job of due){
   let state='unavailable',index;
   try{index=await this.index(SEASON,job.gameId);state=index? (await this.publish(job,index)).state:'no_chart';}catch{}
   if(state==='delivered'||['correction_pending','correction_accepted','correction_rejected','correction_superseded'].includes(state)){
    jobs.splice(jobs.indexOf(job),1);continue;
   }
   // Acknowledged chart without a corroborated final: no duplicate interim
   // report for the same manifest revision. Incomplete mappings remain retryable.
   if(state==='awaiting_final')job.ackRevision=index?.revision??null;
   else if(state==='unavailable')failed++;
   job.tries=Math.min(job.tries+1,16);
   job.notBefore=at;
   job.due=at+(state==='awaiting_final'?INTERVAL:Math.min(60*60*1000,INTERVAL*2**Math.min(job.tries-1,4)));
  }
  await this.persist(jobs);
  if(failed)console.warn(JSON.stringify({event:'spring_delivery_retry',pending:failed}));
 });}
}
