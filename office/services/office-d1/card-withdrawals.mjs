import {all,batch,stmt,id,validUuid} from './common.mjs';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const keyOf=v=>v.subject+'|'+v.version;
export async function withdrawnCardCases(env,cases){
 if(!cases.length)return new Set();
 if(!env.CARD_AUTHORITY?.fetch||cases.length>100||cases.some(x=>!exact(x,['subject','version'])||!validUuid(x.subject)||!Number.isInteger(x.version)||x.version<1||x.version>2147483647)||new Set(cases.map(keyOf)).size!==cases.length)throw Error('Withdrawal authority unavailable');
 const response=await env.CARD_AUTHORITY.fetch('https://spring-authority.internal/v1/card-withdrawal-status',{method:'POST',headers:{'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(6000),body:JSON.stringify({season:'2027-spring',cases})});
 if(!response.ok||response.redirected)throw Error('Withdrawal authority unavailable');
 const reader=response.body?.getReader();if(!reader)throw Error('Withdrawal authority unavailable');const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if((size+=value.length)>24*1024){await reader.cancel();throw Error('Withdrawal authority unavailable');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),requested=new Set(cases.map(keyOf));
 if(!exact(value,['season','cases'])||value.season!=='2027-spring'||!Array.isArray(value.cases)||value.cases.length!==cases.length)throw Error('Withdrawal authority unavailable');
 const cancelled=new Set();
 for(const x of value.cases){
  if(!exact(x,['subject','version','cancelled'])||!validUuid(x.subject)||!Number.isInteger(x.version)||typeof x.cancelled!=='boolean'||!requested.delete(keyOf(x)))throw Error('Withdrawal authority unavailable');
  if(x.cancelled)cancelled.add(keyOf(x));
 }
 if(requested.size)throw Error('Withdrawal authority unavailable');
 return cancelled;
}
// Only cancellation of the exact persisted application version is authority
// to retire the corresponding opaque OA card case. Never infer from absence.
export async function retireWithdrawnCards(env,clock=()=>new Date().toISOString()){
 if(env.OA_CARD_WITHDRAWAL_CLEANUP_ENABLED!=='1')return {retired:0};
 const db=env.DB;let cursor='',retired=0;
 for(let page=0;page<20;page++){
  const rows=await all(db,"SELECT id,applicant,application_version FROM oa_card_file WHERE state IN('reserved','uploading','ready') AND applicant IS NOT NULL AND id>? ORDER BY id LIMIT 100",cursor);
  if(!rows.length)return {retired};
  const cancelled=await withdrawnCardCases(env,rows.map(x=>({subject:x.applicant,version:x.application_version})));
  const affected=rows.filter(x=>cancelled.has(keyOf({subject:x.applicant,version:x.application_version})));
  const state="id=? AND applicant=? AND application_version=? AND state IN('reserved','uploading','ready')";
  for(let i=0;i<affected.length;i+=20){
   const at=clock(),steps=[];
   for(const r of affected.slice(i,i+20)){
    const args=[r.id,r.applicant,r.application_version];
    steps.push(stmt(db,`INSERT INTO oa_card_audit(id,case_id,actor_id,action,at) SELECT ?,id,NULL,'withdrawn_application_retired',? FROM oa_card_file WHERE ${state}`,id(),at,...args),
     stmt(db,`UPDATE oa_card_file SET state='retired',nonce_hash=NULL,status_at=?,next_clear_at=? WHERE ${state}`,at,at,...args),
     stmt(db,"DELETE FROM oa_card_read_proof WHERE case_id=? AND EXISTS(SELECT 1 FROM oa_card_file WHERE id=? AND applicant=? AND application_version=? AND state='retired')",r.id,...args),
     stmt(db,"UPDATE oa_card_result_outbox SET state='stale',lease_at=NULL,applicant=NULL,pics_version=NULL,card_version=NULL,updated_at=? WHERE case_id=? AND applicant=? AND application_version=? AND state IN('pending','sending','manual') AND EXISTS(SELECT 1 FROM oa_card_file WHERE id=? AND applicant=? AND application_version=? AND state='retired')",at,...args,...args));
   }
   const results=await batch(db,steps);retired+=results.filter((_,i)=>i%4===1).reduce((n,r)=>n+(r.meta?.changes||0),0);
  }
  cursor=rows.at(-1).id;if(rows.length<100)return {retired};
 }
 // Abnormal volume: report failure, no implicit deletion of unsurveyed cases.
 throw Error('Withdrawal check requires further review');
}
