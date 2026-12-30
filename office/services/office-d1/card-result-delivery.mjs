import {all,one,stmt} from './common.mjs';

const paths={record:'https://spring-authority.internal/v1/card-result'};
const endStates={applied:'sent',stale:'stale',closed:'closed',conflict:'conflict'};
const add=(time,millis)=>new Date(Date.parse(time)+millis).toISOString();

// Candidate for an authorised scheduler. It is separate from deletion, so a
// failure here cannot hold a photo past its deadline.
export async function deliverCardResults(env,clock=()=>new Date().toISOString(),onlyCase=null){
 if(env.OA_CARD_RESULT_DELIVERY_ENABLED!=='1')return {enabled:false,pending:0,sent:0,failed:0};
 if(!env.CARD_AUTHORITY?.fetch)throw Error('Card-result authority binding absent');
 const db=env.DB,now=clock(),hasWorkflow=!!await one(db,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_card_review_workflow'"),gate=await one(db,'SELECT delete_at FROM oa_card_scope WHERE singleton=1');
 if(!gate||env.OA_CARD_REVIEW_WORKFLOW_ENABLED==='1'&&!hasWorkflow)throw Error('Card-result deadline or workflow migration unavailable');
 if(now>=gate.delete_at){
  if(onlyCase)return {enabled:true,pending:0,sent:0,failed:0};
  await stmt(db,`UPDATE oa_card_result_outbox SET state='closed',lease_at=NULL,applicant=NULL,
    pics_version=NULL,card_version=NULL,updated_at=? WHERE state IN ('pending','sending')`,now).run();
  return {enabled:true,pending:0,sent:0,failed:0};
 }
 const rows=await all(db,`SELECT o.*${hasWorkflow?',w.reviewer_subject AS bound_reviewer,w.reason_code AS bound_reason':''} FROM oa_card_result_outbox o ${hasWorkflow?'LEFT JOIN oa_card_review_workflow w ON w.decision_id=o.decision_id':''} WHERE o.next_at<=? AND
   (o.state='pending' OR (o.state='sending' AND o.lease_at<=?))${onlyCase?' AND o.case_id=?':''} ORDER BY o.next_at LIMIT 16`,now,now,...(onlyCase?[onlyCase]:[]));
 let sent=0,failed=0;
 for(const row of rows){
  const when=clock();if(when>=gate.delete_at)break;
  const attempt=row.attempts+1,lease=add(when,30000);
  const claim=await stmt(db,`UPDATE oa_card_result_outbox SET state='sending',lease_at=?,attempts=?,updated_at=?
   WHERE decision_id=? AND attempts=? AND (state='pending' OR (state='sending' AND lease_at<=?))
   AND EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1 AND delete_at>?)`,
  lease,attempt,when,row.decision_id,row.attempts,when,when).run();
  if(claim.meta?.changes!==1)continue;
  let terminal;
  try{
   const res=await env.CARD_AUTHORITY.fetch(row.bound_reviewer?'https://spring-authority.internal/v1/card-review-result':paths.record,{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(5000),
    body:JSON.stringify({season:'2027-spring',subject:row.applicant,version:row.application_version,
     pics:row.pics_version,card:row.card_version,decision:row.decision_id,result:row.result,...(row.bound_reviewer?{reviewer:row.bound_reviewer,reason:row.bound_reason==='manual_checked'?'':row.bound_reason}:{})})
   });
   if(res.redirected||!res.ok)throw Error('Card-result failed');
   const receipt=await res.json();
   if(receipt?.decision!==row.decision_id||!Object.hasOwn(endStates,receipt.outcome))throw Error('Unrecognised receipt');
   terminal=endStates[receipt.outcome];
  }catch{failed++;if(attempt>=8)terminal='manual';}
  const end=clock();
  if(terminal){
   const update=await stmt(db,`UPDATE oa_card_result_outbox SET state=?,lease_at=NULL,applicant=NULL,pics_version=NULL,
    card_version=NULL,updated_at=? WHERE decision_id=? AND state='sending' AND attempts=?`,
   terminal,end,row.decision_id,attempt).run();
   if(terminal==='sent'&&update.meta?.changes===1)sent++;
  }else{
   await stmt(db,`UPDATE oa_card_result_outbox SET state='pending',lease_at=NULL,next_at=?,updated_at=?
    WHERE decision_id=? AND state='sending' AND attempts=?`,add(end,Math.min(900000,30000*(2**(attempt-1)))),end,row.decision_id,attempt).run();
  }
 }
 const progress=await one(db,"SELECT count(*) pending FROM oa_card_result_outbox WHERE state IN('pending','sending')");
 return {enabled:true,pending:progress.pending,sent,failed};
}

