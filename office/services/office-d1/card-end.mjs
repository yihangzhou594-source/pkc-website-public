import {assertRole,batch,err,guard,one,stmt} from './common.mjs';
import {runCardOperations} from './card-operations-worker.mjs';

const currentTime="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const scope=db=>one(db,`SELECT delete_at,${currentTime} AS checked_at FROM oa_card_scope WHERE singleton=1 AND jurisdiction='2027-spring'`);

export async function cardEnd(request,env,context,{authenticate,body,json}){
 if(env.OA_CARD_END_ENABLED!=='1'||!env.DB)throw err('闭赛清理入口尚未启用。',404);
 const url=new URL(request.url),origin=request.headers.get('Origin');
 if(url.origin!==(env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid')||(origin&&origin!==url.origin))throw err('请求来源不符。',403);
 const actor=await authenticate(request,env);
 assertRole(actor,'chair');
 const db=env.DB,current=await scope(db);
 if(!current)throw err('尚未配置本届证件期限。',503);
 if(request.method==='GET'){
  const health=await one(db,'SELECT pending,notification,last_verified_at FROM oa_card_operations_health WHERE singleton=1');
  const latest=await authenticate(request,env);
  if(latest.id!==actor.id||latest.role!=='chair'||latest.epoch!==actor.epoch||latest.version!==actor.version)throw err('授权已更新。',403);
  return json({closed:current.delete_at<=current.checked_at,delete_at:current.delete_at,health});
 }
 if(request.method!=='POST'||origin!==url.origin)throw err('请求来源不符。',403);
 const input=await body(request);
 if(input.confirmed!==true||Object.keys(input).length!==1)throw err('请确认赛事已结束，并开始删除证件。');
 if(current.delete_at>current.checked_at){
  const expected=`EXISTS(SELECT 1 FROM oa_card_scope WHERE singleton=1 AND jurisdiction='2027-spring' AND delete_at>?)`;
  try{
   await batch(db,[guard(db,actor,'student_cards_event_ended','2027-spring',expected,[current.checked_at]),
    stmt(db,"UPDATE oa_card_scope SET delete_at=MIN(delete_at,?) WHERE singleton=1 AND jurisdiction='2027-spring'",current.checked_at)]);
  }catch(error){
   const latest=await authenticate(request,env);
   const after=await scope(db);
   if(latest.id!==actor.id||latest.role!=='chair'||latest.epoch!==actor.epoch||latest.version!==actor.version||!after||after.delete_at>current.checked_at)throw error;
  }
 }
 // The cutoff above remains committed regardless of storage or monitoring errors.
 if(env.OA_CARD_ERASE_ENABLED!=='1')return json({closed:true,cleanup:'pending'});
 const cleanup=runCardOperations(env,()=>{
  const now=new Date().toISOString();
  return now<current.checked_at?current.checked_at:now;
 }).catch(()=>null);
 if(context?.waitUntil)context.waitUntil(cleanup);
 else await cleanup;
 return json({closed:true,cleanup:'started'});
}

