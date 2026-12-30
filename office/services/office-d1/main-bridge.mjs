import {digest,err,one,stmt,token,validUuid} from './common.mjs';
import {mainAuthAction} from './main-auth.mjs';
import {authenticate,authAction,rememberEnabled,rememberedIdentity,REMEMBER_SECONDS} from './auth.mjs';

const main='https://pkc.example.invalid';
const scope='pkc.example.invalid-to-oa';
const browserCookiePrefix='__Host-pkc_main_bridge_';
const browserCookie=state=>browserCookiePrefix+state.slice(0,24);
const logoutCookie='__Host-pkc_oa_logout';
const logoutCookieHeader=(value,seconds)=>logoutCookie+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds;
// The cookie itself provides browser binding. A random state salts the account
// proof, so neither the URL nor the response contains a stable user identifier.
export async function issueLogoutTicket(actor,env){
 if(env.OA_MAIN_AUTH_ENABLED!=='1'||actor?.main_linked!==1||!validUuid(actor.subject))return null;
 const state=token(),accountProof=await digest('pkc-oa-logout|'+state+'|'+actor.subject);
 return {state,cookie:logoutCookieHeader(state+'.'+accountProof+'.'+(Date.now()+60000),60)};
}

const exact=/^[a-f0-9]{64}$/;
export const oaBridgeViews=new Set(['home','matches','documents']);
const time="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const secure=(state,value,seconds)=>browserCookie(state)+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds;
const ck=(request,state)=>{
 const prefix=browserCookie(state)+'=';
 const pairs=(request.headers.get('Cookie')||'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(prefix));
 const value=pairs.length===1?pairs[0].slice(prefix.length):'';
 return exact.test(value)?value:null;
};

export async function mainBridge(request,env,body){
 const url=new URL(request.url),from=request.headers.get('Origin');
 const oa=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid';
 const headers=new Headers({'Cache-Control':'private,no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Origin'});
 const send=(data,status=200)=>Response.json(data,{headers,status});
 try{
  if(url.origin!==oa)throw err('官网快捷登入暂不可用。',404);
  if(url.pathname==='/api/auth/main/bridge/logout-ticket'){
   if(env.OA_MAIN_AUTH_ENABLED!=='1')throw err('官网同步退出暂不可用。',404);
   if(from!==main)throw err('请求来源不符。',403);
   headers.set('Access-Control-Allow-Origin',main);headers.set('Access-Control-Allow-Credentials','true');
   if(request.method==='OPTIONS'){headers.set('Access-Control-Allow-Methods','POST');headers.set('Access-Control-Allow-Headers','Content-Type');return new Response(null,{headers,status:204});}
   if(request.method!=='POST')throw err('请求方法不受支持。',405);
   const input=await body(request),prefix=logoutCookie+'=';
   const cookies=(request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(prefix));
   const parts=cookies.length===1?cookies[0].slice(prefix.length).split('.'):[];
   const [state,proof,expires]=parts;
   if(parts.length!==3||!exact.test(state||'')||!exact.test(proof||'')||!/^\d{13}$/.test(expires||'')||
      +expires<=Date.now()||Object.keys(input).length!==1||input.state!==state)throw err('同步退出凭证已失效。',403);
   headers.append('Set-Cookie',logoutCookieHeader('',0));
   return send({accountProof:proof});
  }

  if(env.OA_MAIN_BRIDGE_ENABLED!=='1'||env.OA_MAIN_AUTH_ENABLED!=='1'||!env.DB){
   if(url.pathname==='/oa-bridge/start'&&request.method==='GET'){
    headers.set('Location',oa+'/');
    return new Response(null,{headers,status:303});
   }
   throw err('官网快捷登入暂不可用。',404);
  }
  if(url.pathname==='/oa-bridge/start'){
   if(request.method!=='GET')throw err('请求方法不受支持。',405);
   if(['prefetch','prerender'].some(value=>(request.headers.get('Sec-Purpose')||request.headers.get('Purpose')||'').includes(value)))
    throw err('请通过网页继续登录。',400);
   const view=url.searchParams.get('view')||'home';
   if(!oaBridgeViews.has(view)||[...url.searchParams.keys()].some(key=>key!=='view')||url.searchParams.getAll('view').length>1)
    throw err('无效的工作台入口。');
   if((request.headers.get('Cookie')||'').split(';').filter(x=>x.trim().startsWith(browserCookiePrefix)).length>=5)throw err('请先完成已有的快捷登入请求。',429);
   const state=token(),nonce=token();
   const [stateHash,nonceHash]=await Promise.all([digest(state),digest(nonce)]);
   const rows=await env.DB.batch([
    stmt(env.DB,`DELETE FROM oa_main_bridge_challenges WHERE expires_at<=${time}`),
    stmt(env.DB,`INSERT INTO oa_main_bridge_challenges
     SELECT ?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now','+60 seconds')
     WHERE (SELECT count(*) FROM oa_main_bridge_challenges)<250`,stateHash,nonceHash,scope,view)
   ]);
   if(rows[1].meta?.changes!==1)throw err('官网快捷登入暂时繁忙。',429);
   headers.set('Location',main+'/oa-connect?state='+state);
   headers.append('Set-Cookie',secure(state,nonce,60));
   return new Response(null,{headers,status:303});
  }
  if(from!==main)throw err('请求来源不符。',403);
  headers.set('Access-Control-Allow-Origin',main);
  headers.set('Access-Control-Allow-Credentials','true');
  if(request.method==='OPTIONS'){
   headers.set('Access-Control-Allow-Methods','POST');
   headers.set('Access-Control-Allow-Headers','Authorization, Content-Type');
   return new Response(null,{headers,status:204});
  }
  if(request.method!=='POST')throw err('请求方法不受支持。',405);
  const input=await body(request);
  if(url.pathname==='/api/auth/main/bridge/logout'){
   if(Object.keys(input).length!==1||!exact.test(input.accountProof||''))throw err('请求字段无效。');
   let actor;
   try{actor=await authenticate(request,env);}catch(error){if(error?.status!==401)throw error;}
   let remembered=null;if(!actor&&rememberEnabled(env)){try{remembered=await rememberedIdentity(request,env);}catch(e){if(e?.status!==401)throw e;}}
   const identity=actor||remembered;
   if(identity&&(!validUuid(identity.subject)||await digest('pkc-main-logout|'+identity.subject)!==input.accountProof))throw err('当前工作台账号不同，未同步退出。',409);
   const result=await authAction('/api/auth/logout',{},request,env,actor);
   headers.append('Set-Cookie',result.cookie);
   headers.append('Set-Cookie','pkc_oa_bridge=; Path=/; Secure; SameSite=Strict; Max-Age=0');
   return send({ok:true});
  }
  const nonce=typeof input.state==='string'&&exact.test(input.state)?ck(request,input.state):null,access=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.get('Authorization')||'')?.[1];
  if(!nonce||!access||access.length>12000||Object.keys(input).length!==1||typeof input.state!=='string'||!exact.test(input.state))
   throw err('官网快捷登入已失效，请重新开始。',403);
  const [stateHash,nonceHash]=await Promise.all([digest(input.state),digest(nonce)]);
  const challenge=await one(env.DB,`DELETE FROM oa_main_bridge_challenges
   WHERE state_hash=? AND nonce_hash=? AND audience=? AND expires_at>${time} RETURNING view`,stateHash,nonceHash,scope);
  if(!challenge||!oaBridgeViews.has(challenge.view))throw err('官网快捷登入已用过或过期，请重新开始。',403);
  headers.append('Set-Cookie',secure(input.state,'',0));
  const result=await mainAuthAction('/api/auth/main/login',{accessToken:access},env);
  headers.append('Set-Cookie','pkc_oa_bridge=1; Path=/; Secure; SameSite=Strict; Max-Age='+(rememberEnabled(env)?REMEMBER_SECONDS:43200));
  headers.append('Set-Cookie',result.cookie);
  return send({redirect:oa+'/?view='+challenge.view});
 }catch(error){
  const status=[400,401,403,404,405,409,413,415,429].includes(error?.status)?error.status:503;
  return send({message:status===503?'官网快捷登入暂不可用。':error.message},status);
 }
}

