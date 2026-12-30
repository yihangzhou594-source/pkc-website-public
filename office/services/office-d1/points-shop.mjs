import {err,validUuid} from './common.mjs';

const SUPABASE='https://example-project.supabase.invalid';
const managerRoles=new Set(['chair','admin']);
const voucherCodes={
  invalid_voucher:404,
  already_used:409,
  cancelled:409,
  rate_limited:429
};

function requireManager(actor){
  if(!actor||actor.enabled===0||actor.enabled===false||!managerRoles.has(actor.role)){
    throw err('仅主席或管理员可管理积分商城。',403);
  }
}

const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function isLegacyAnonKey(key){
  if(typeof key!=='string'||key.split('.').length!==3)return false;
  try{return JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon';}catch{return false;}
}
async function rpc(env,action,payload,actor){
  const key=env.OA_MAIN_PUBLIC_KEY,secret=env.PKC_POINTS_SHOP_ADMIN_SECRET;
  // Never permit broad service_role access. The shop bridge uses its own
  // distinct credential, separate from all season/award/roster secrets.
  if(typeof key!=='string'||!(key.startsWith('sb_publishable_')||isLegacyAnonKey(key))||
     typeof secret!=='string'||! /^[a-f0-9]{64}$/.test(secret))throw err('积分商城服务端授权尚未配置。',503);
  let response;
  try{
    response=await fetch(SUPABASE+'/rest/v1/rpc/pkc_points_shop_manage_bridge_v1',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',apikey:key,...(isLegacyAnonKey(key)?{Authorization:'Bearer '+key}:{}),'x-pkc-points-shop-admin':secret},
      body:JSON.stringify({p_action:action,p_payload:payload,...actor})
    });
  }catch{
    throw err('积分商城服务暂时无法连接，请稍后重试。',503);
  }
  // Workerd supports manual redirects. Don't inspect/follow redirected bodies.
  if(response.redirected||response.status<200||response.status>=300||!response.ok){
    const conflict=!response.redirected&&[400,409,422].includes(response.status);
    throw err(conflict?'记录已变更或操作不符合当前状态，请刷新后重试。':'积分商城服务暂时无法处理请求，请稍后重试。',conflict?409:503);
  }
  let data;
  try{data=await response.json();}catch{throw err('商城服务回复异常，无法确认操作是否完成，请刷新核对。',503);}
  if(!isObject(data))throw err('商城服务回复异常，无法确认操作是否完成，请刷新核对。',503);
  return data;
}

function voucherResponse(result,json){
  if(result?.ok===true&&isObject(result.order))return json(result.order);
  if(result?.ok!==false||!Object.hasOwn(voucherCodes,result.code))throw err('商城服务回复异常，无法确认操作是否完成，请刷新核对。',503);
  const code=result.code;
  const messages={
    invalid_voucher:'核销凭证无效。',
    already_used:'凭证已核销，不能重复使用。',
    cancelled:'订单已取消，凭证失效。',
    rate_limited:'核销尝试过于频繁，请稍后再试。'
  };
  return json({error:code,message:messages[code]||'核销凭证无效。'},voucherCodes[code]||404);
}

function nonEmpty(value,max){
  if(typeof value!=='string')return '';
  const text=value.trim();
  return text&&text.length<=max&&!/[\u0000-\u001f\u007f]/.test(text)?text:'';
}

export async function pointsShopRoute(request,env,{authenticate,body,json}){
  const url=new URL(request.url),path=url.pathname;
  const origin=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid';
  if(url.origin!==origin)return json({error:'origin_rejected',message:'请求来源不符。'},403);
  if(env.PKC_POINTS_SHOP_ENABLED!=='1')return json({error:'not_found',message:'积分商城管理尚未启用。'},404);
  if(!env.DB)return json({error:'database_not_configured',message:'工作台数据库尚未配置。'},503);

  const reads=new Set(['/api/points-shop/dashboard','/api/points-shop/orders']);
  const writes=new Set(['/api/points-shop/settings','/api/points-shop/product','/api/points-shop/verify','/api/points-shop/pickup','/api/points-shop/cancel']);
  if(!reads.has(path)&&!writes.has(path))return json({error:'not_found',message:'接口不存在。'},404);
  if(reads.has(path)&&request.method!=='GET')return json({error:'method_not_allowed',message:'请求方法不支持。'},405);
  if(writes.has(path)&&request.method!=='POST')return json({error:'method_not_allowed',message:'请求方法不支持。'},405);
  if(writes.has(path)&&request.headers.get('Origin')!==url.origin)return json({error:'origin_rejected',message:'请求来源不符。'},403);

  const actor=await authenticate(request,env);
  requireManager(actor);
  const actorArgs={p_actor_id:actor.id,p_actor_label:actor.alias};

  if(reads.has(path)){
    const status=url.searchParams.get('status');
    if(status&&!['pending_pickup','picked_up','cancelled'].includes(status))return json({error:'invalid_status',message:'订单状态筛选无效。'},400);
    const result=await rpc(env,'dashboard',{status:status||null},actorArgs);
    if(!Array.isArray(result.orders))throw err('商城服务回复异常，请刷新核对。',503);
    return json(path.endsWith('/orders')?{orders:result.orders}:result);
  }

  const payload=await body(request);
  if(path==='/api/points-shop/settings'){
    if(!Number.isSafeInteger(payload.version)||payload.version<1||typeof payload.store_enabled!=='boolean'){
      return json({error:'invalid_request',message:'设置版本或商城开关无效。'},400);
    }
    const result=await rpc(env,'settings',{
      version:payload.version,store_enabled:payload.store_enabled,
      redemption_opens_at:payload.redemption_opens_at||null,
      redemption_closes_at:payload.redemption_closes_at||null
    },actorArgs);
    return json(result);
  }
  if(path==='/api/points-shop/product'){
    const clean={};
    if(payload.id!==undefined&&payload.id!==null){
      if(!validUuid(payload.id)||!Number.isSafeInteger(payload.version)||payload.version<1){
        return json({error:'invalid_request',message:'商品编号或版本无效。'},400);
      }
      clean.id=payload.id;clean.version=payload.version;
    }
    for(const [key,max,required] of [
      ['name_zh',80,true],['name_en',80,true],['description_zh',1000,false],['description_en',1000,false],
      ['image_url',1000,false]
    ]){
      const value=nonEmpty(payload[key],max);
      if(required&&!value)return json({error:'invalid_request',message:'请填写完整的中英文商品名称。'},400);
      clean[key]=value||null;
    }
    if(!clean.description_zh)clean.description_zh='';
    if(!clean.description_en)clean.description_en='';
    const nullableInteger=key=>payload[key]===null||payload[key]===undefined||payload[key]===''?null:payload[key];
    clean.points_price=nullableInteger('points_price');
    clean.stock_total=payload.stock_total;
    clean.stock_remaining=payload.stock_remaining;
    if(clean.points_price!==null&&(!Number.isSafeInteger(clean.points_price)||clean.points_price<1||clean.points_price>10000000)){
      return json({error:'invalid_request',message:'积分价格无效。'},400);
    }
    if(!Number.isSafeInteger(clean.stock_total)||!Number.isSafeInteger(clean.stock_remaining)
      ||clean.stock_total<0||clean.stock_total>10000000||clean.stock_remaining<0||clean.stock_remaining>clean.stock_total){
      return json({error:'invalid_request',message:'库存总数与剩余库存无效。'},400);
    }
    if(typeof payload.is_active!=='boolean')return json({error:'invalid_request',message:'上下架状态无效。'},400);
    clean.is_active=payload.is_active;
    clean.available_from=payload.available_from||null;
    clean.available_until=payload.available_until||null;
    const result=await rpc(env,'product',clean,actorArgs);
    return json(result);
  }
  if(path==='/api/points-shop/verify'||path==='/api/points-shop/pickup'){
    const token=typeof payload.token==='string'?payload.token.trim():'';
    if(!token||token.length>200)return json({error:'invalid_voucher',message:'核销凭证无效。'},404);
    const action=path.endsWith('/verify')?'verify':'pickup';
    const result=await rpc(env,action,{token},actorArgs);
    return voucherResponse(result,json);
  }
  if(path==='/api/points-shop/cancel'){
    if(!validUuid(payload.order_id)||!validUuid(payload.request_id)){
      return json({error:'invalid_request',message:'订单或请求编号无效。'},400);
    }
    const reason=nonEmpty(payload.reason,300);
    if(!reason)return json({error:'invalid_request',message:'请填写取消与退款原因。'},400);
    const result=await rpc(env,'cancel',{
      order_id:payload.order_id,reason,request_id:payload.request_id
    },actorArgs);
    return json(result);
  }
  throw err('接口不存在。',404);
}
