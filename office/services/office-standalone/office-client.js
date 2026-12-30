'use strict';
(() => {
 const cfg=window.PKC_OFFICE_CONFIG||{};
 const oldProjects=new Set(['example-project','hvdgwxtjkojxbvqjbwor','kydrbqpybzkroiwtcffr']);
 const match=typeof cfg.projectUrl==='string'&&cfg.projectUrl.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co$/);
 const valid=!!(match&&!oldProjects.has(match[1])&&typeof cfg.publishableKey==='string'&&cfg.publishableKey.startsWith('sb_publishable_'));
 let instance;
 window.pkcOfficeConfigured=()=>valid;
 window.pkcOfficeClient=()=>{
  if(!valid||!window.supabase)throw Error('独立工作台数据库尚未接通。');
  if(!instance)instance=window.supabase.createClient(cfg.projectUrl,cfg.publishableKey,{auth:{storageKey:'pkc-office-'+match[1]}});
  return instance;
 };
 window.pkcOfficeIdentity=async()=>{
  const client=window.pkcOfficeClient();
  const {data:{user},error:authError}=await client.auth.getUser();
  if(authError||!user)throw Error('请先登录独立工作台。');
  const {data,error}=await client.rpc('pkc_office_identity');
  if(error)throw Error(error.code==='42501'?'此账号尚未获得赛事工作台授权。':'暂时无法核对工作台授权。');
  if(!data)throw Error('暂时无法核对工作台授权。');
  return data;
 };
})();