import {one,stmt} from './common.mjs';
import {runCardMaintenance} from './card-maintenance.mjs';
import {deliverCardResults} from './card-result-delivery.mjs';

const now=()=>new Date().toISOString();

export async function runCardOperations(env,clock=now){
 const db=env.DB;
 const time=clock();
 let erased=null;
 if(env.OA_CARD_ERASE_ENABLED==='1'){
  try{erased=await runCardMaintenance(env,clock);}
  catch{erased={removed:0,errors:1,paginationPending:true};}
  const state=await one(db,`SELECT count(*) pending,min(next_clear_at) oldest FROM oa_card_file WHERE state IN('purging','retired')
   OR (state<>'deleted' AND (next_clear_at<=? OR EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1 AND delete_at<=?)))`,time,time);
  const prior=await one(db,'SELECT * FROM oa_card_operations_health WHERE singleton=1');
  const remaining=state.pending>0||erased.paginationPending;
  const error=erased.errors>0;
  // Keep the incident until there is a fully verified pass after the failure.
  const incident=error||remaining?prior?.incident_since||time:null;
  let notification=incident?(prior?.incident_since===incident?prior.notification:'not_configured'):'not_needed';
  if(incident&&notification!=='sent'&&env.CARD_ALERTS?.fetch){
   try{
    const response=await env.CARD_ALERTS.fetch('https://card-alerts.internal/v1/card-health',{
     method:'POST',headers:{'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(3000),
     body:JSON.stringify({season:'2027-spring',incidentSince:incident,pending:state.pending,oldestDue:state.oldest,failed:erased.errors})
    });
    notification=response.ok&&!response.redirected?'sent':'failed';
   }catch{notification='failed';}
  }
  await stmt(db,`INSERT INTO oa_card_operations_health VALUES(1,?,?,?,?,?,?,?)
   ON CONFLICT(singleton) DO UPDATE SET pending=excluded.pending,oldest_due_at=excluded.oldest_due_at,
    last_attempt=excluded.last_attempt,last_verified_at=excluded.last_verified_at,failed_attempts=excluded.failed_attempts,
    incident_since=excluded.incident_since,notification=excluded.notification`,
   state.pending,state.oldest,time,incident?prior?.last_verified_at??null:time,
   (prior?.failed_attempts||0)+erased.errors,incident,notification).run();
 }
 let delivery=null;
 if(env.OA_CARD_RESULT_DELIVERY_ENABLED==='1'){
  try{delivery=await deliverCardResults(env,clock);}
  catch{delivery={enabled:true,unavailable:true};}
 }
 return {erased,delivery};
}
// A resolved retry status must still be visible to platform error monitoring.
// Never propagate upstream error messages, request bodies, object keys or account IDs.
export async function runScheduledCardOperations(env,run=runCardOperations){
 let result;
 try{result=await run(env);}catch{throw Error('Card maintenance failed');}
 if(result?.erased?.errors>0||result?.delivery?.unavailable||result?.delivery?.failed>0)throw Error('Card maintenance failed');
 return result;
}
export default {
 fetch(){return new Response(null,{status:404});},
 scheduled(_event,env,context){context.waitUntil(runScheduledCardOperations(env));}
};

