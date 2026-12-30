import {one,activePredicate,err,validUuid} from './common.mjs';
const ORIGIN='https://example-project.supabase.invalid';
export const googleLinkReviewEnabled=env=>env.OA_GOOGLE_LINK_REVIEW_ENABLED==='1'&&/^[a-f0-9]{64}$/.test(env.OA_GOOGLE_LINK_REVIEW_KEY||'');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const dates=r=>['requested_at','confirmed_at','expires_at'].every(k=>typeof r[k]==='string'&&Number.isFinite(Date.parse(r[k])));
const allowed=['manual_inventory_required','source_changed','target_changed'];
export async function googleLinkReview(env,actor){
 if(!googleLinkReviewEnabled(env))throw err('Google 人工绑定复核尚未启用。',404);
 if(actor?.role!=='chair'||actor.team_id!==null||!validUuid(actor.subject))throw err('仅主席可查看人工绑定申请。',403);
 const p=activePredicate(actor),active=()=>one(env.DB,'SELECT 1 WHERE '+p.sql,...p.params);
 if(!await active())throw err('当前授权已失效。',401);
 const key=env.OA_MAIN_PUBLIC_KEY;
 if(typeof key!=='string'||!key)throw err('复核服务暂不可用。',503);
 let value;
 try{
  const response=await fetch(ORIGIN+'/rest/v1/rpc/pkc_oa_google_link_queue_v1',{method:'POST',headers:{apikey:key,'Content-Type':'application/json',...(key.split('.').length===3?{Authorization:'Bearer '+key}:{}),'x-pkc-google-link-review':env.OA_GOOGLE_LINK_REVIEW_KEY},redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(6500),body:'{}'});
  if(!response.ok||response.redirected)throw Error();
  const reader=response.body?.getReader();if(!reader)throw Error();const chunks=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;if((size+=value.length)>128*1024){await reader.cancel();throw Error();}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!exact(value,['requests'])||!Array.isArray(value.requests)||value.requests.length>100||!value.requests.every(r=>exact(r,['request_id','source_subject','target_subject','requested_at','confirmed_at','expires_at','state','blockers'])&&validUuid(r.request_id)&&validUuid(r.source_subject)&&validUuid(r.target_subject)&&r.source_subject!==r.target_subject&&dates(r)&&r.state==='awaiting_staff_review'&&Array.isArray(r.blockers)&&r.blockers.includes('manual_inventory_required')&&r.blockers.every(b=>allowed.includes(b))))throw Error();
 }catch{throw err('暂时无法核对人工绑定申请。',503);}
 if(!await active())throw err('当前授权已失效。',401);
 // Exact subject is service-only; do not disclose account UUID or identity proof to OA browser.
 // Recusal applies to both accounts. No execution route or positive release verdict exists.
 return {requests:value.requests.filter(r=>r.source_subject!==actor.subject&&r.target_subject!==actor.subject).map(({request_id,requested_at,confirmed_at,expires_at,state,blockers})=>({request_id,requested_at,confirmed_at,expires_at,state,blockers}))};
}
