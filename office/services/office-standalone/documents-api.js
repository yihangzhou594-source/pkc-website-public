'use strict';
(() => {
 const authorized=async()=>{
  const identity=await window.pkcOfficeIdentity();
  if(!identity.documents_enabled)throw Error('独立工作台正式办理尚未开放。');
  return window.pkcOfficeClient();
 };
 window.pkcDocuments=async(action,payload={})=>{
  const client=await authorized();
  const [namespace,operation]=action.split(':');
  const rpc=namespace==='clock'?'pkc_case_clock':namespace==='discipline'?'pkc_discipline':!operation?'pkc_documents':null;
  if(!rpc)throw Error('该功能未完成正式环境验收，暂不开放。');
  const {data,error}=await client.rpc(rpc,{p_action:operation||action,p_payload:payload});
  if(error)throw Error(error.message||'无法办理此文书。');
  return data;
 };
 window.pkcDocumentSchedule=async()=>{
  const client=await authorized();
  const {data,error}=await client.rpc('get_tournament_schedule');
  if(error)throw Error(error.message||'无法读取赛程。');
  return data;
 };
})();