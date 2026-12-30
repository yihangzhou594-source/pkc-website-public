import {googleLinkReviewEnabled,googleLinkReview} from './google-link-review.mjs';
import {closureEnabled,closureRead,closureAct} from './account-closure.mjs';
import {recruitmentProfilesEnabled,recruitmentProfiles} from './recruitment-profiles.mjs';
import {participationRead,participationAct} from './participation.mjs';
import {notificationRoute} from './notifications.mjs';
import {seasonLifecycleEnabled,seasonLifecycleRoute} from './season-lifecycle.mjs';
import {rosterEnabled,syncRoster,rosterRead} from './accepted-roster.mjs';
import {cardHttp} from './card-http.mjs';
import {cardEnd} from './card-end.mjs';
import {predictionRoute} from './predictions.mjs';
import {officialRoute,officialResultsEnabled,officialArchiveSnapshot} from './official-results.mjs';
import {pointsShopRoute} from './points-shop.mjs';
import {mainBridge,issueLogoutTicket} from './main-bridge.mjs';
import {cardService,cardMaintenanceHealthy} from './student-cards.mjs';
import {cardAuthority} from './card-authority.mjs';
import {eventRead,eventWrite,publicEvent} from './event.mjs';
import {authenticate,authAction,rememberEnabled,rememberedIdentity} from './auth.mjs';
import {mainConfig,mainAuthAction} from './main-auth.mjs';
import {documentList,documentDetail,documentSave,documentAct} from './documents.mjs';
import {listTeams,listMatches,saveMatch,publishMatch} from './matches.mjs';
import {err,publicUser,internalEnabled,all,activePredicate,text,participationEnabled,digest} from './common.mjs';
import {phase2Flags} from './phase2.mjs';
import {operationsRead,operationsAction} from './operations.mjs';
import {adjudicationList,adjudicationAct} from './adjudication.mjs';
import {staffCasesList,staffCasesAct} from './staff-cases.mjs';
const assets=new Set(['/','/index.html','/app.css','/pkc-language.js','/app.js','/event.js','/prediction-admin.js','/points-shop-admin.js','/eligibility-review.js','/roster-admin.js','/season-lifecycle-admin.js','/official-results-admin.js','/favicon.svg','/hoks-logo-transparent.png','/_next/static/media/geist_latin-s.p.09~u27dqhyhd6.woff2']);
const authOpen=new Set(['/api/auth/bootstrap','/api/auth/redeem','/api/auth/login','/api/auth/main/login','/api/auth/main/session-challenge','/api/auth/main/session-renew']);
const management=new Set(['/api/auth/logout','/api/auth/main/link','/api/auth/identity','/api/team','/api/invite','/api/invite/revoke','/api/person/update','/api/person/admin']);
const eventPaths=new Set(['/api/event/settings','/api/event/availability','/api/event/release','/api/event/schedule-policy','/api/event/weekly-availability','/api/participation']);
const writes=new Set([...authOpen,...management,'/api/auth/main/review-challenge','/api/auth/main/review-proof','/api/match/save','/api/match/publish','/api/document/save','/api/document/act','/api/operations/act','/api/adjudications/act','/api/staff-cases/act','/api/roster/sync','/api/account-closure']);
const reads=new Set(['/api/auth/main/config','/api/session','/api/dashboard','/api/document','/api/operations','/api/adjudications','/api/staff-cases','/api/roster/status','/api/roster/export','/api/roster/live-export','/api/recruitment/profiles','/api/account-closure','/api/google-link/review']);
const safeHeaders={'Cache-Control':'private,no-store','Content-Security-Policy':"default-src 'self'; connect-src 'self' https://example-project.supabase.invalid; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-src https://pkc.example.invalid; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()'};
function json(body,status=200,cookie){return Response.json(body,{status,headers:{...safeHeaders,...(cookie&&{'Set-Cookie':cookie})}});}
async function body(request){const MAX=24*1024,len=request.headers.get('Content-Length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>MAX))throw err('请求过大。',413);if((request.headers.get('Content-Type')||'').split(';')[0].trim()!=='application/json')throw err('仅支持 JSON。',415);
 const reader=request.body?.getReader();if(!reader)throw err('缺少请求内容。');let bytes=0;const chunks=[];try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>MAX){await reader.cancel().catch(()=>{});throw err('请求过大。',413);}chunks.push(value);}}finally{reader.releaseLock();}
 const combined=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){combined.set(chunk,offset);offset+=chunk.length;}let input;try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(combined));}catch{throw err('请求格式不正确。');}if(!input||typeof input!=='object'||Array.isArray(input))throw err('请求格式不正确。');return input;
}
// A consistency condition only. It never selects an actor, grants access or
// replaces authentication, current membership or the transactional scope checks.
const pollHeader='X-PKC-Poll-Context';
const pollParticipant=a=>a.role==='captain'||a.role==='member';
const pollContext=a=>digest(JSON.stringify(['pkc-oa-poll-v1',a.id,a.role,a.team_id,a.version,a.epoch,a.active_identity,!!a.admin_grant]));
async function pollMatches(request,actor){
 const value=request.headers.get(pollHeader);
 return pollParticipant(actor)&&typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)&&value===await pollContext(actor);
}
const pollChanged=()=>json({error:'poll_context_changed'},412);
async function dashboard(env,actor){
 const active=activePredicate(actor),chair=actor.role==='chair';
 const [formalEnabled,phase2,teams,matches,documents,people,invites]=await Promise.all([internalEnabled(env),phase2Flags(env),listTeams(env,actor),listMatches(env,actor),documentList(env,actor),
 chair?all(env.DB,`SELECT id,alias,role,team_id,enabled,version,(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=people.id) AS admin_grant FROM people WHERE ${active.sql} ORDER BY role,alias`,...active.params):[],
 chair?all(env.DB,`SELECT id,alias,role,team_id,expires_at,used_at,revoked_at,version FROM invites WHERE ${active.sql} ORDER BY created_at DESC LIMIT 200`,...active.params):[]]);
 return {user:publicUser(actor),...(pollParticipant(actor)?{pollContext:await pollContext(actor)}:{}),accountClosureEnabled:chair&&closureEnabled(env),googleLinkReviewEnabled:chair&&googleLinkReviewEnabled(env),recruitmentProfilesEnabled:['chair','admin'].includes(actor.role)&&recruitmentProfilesEnabled(env),participationEnabled:['chair','admin'].includes(actor.role)&&participationEnabled(env)&&formalEnabled,seasonLifecycleEnabled:chair&&seasonLifecycleEnabled(env),rosterEnabled:chair&&rosterEnabled(env),officialResultsEnabled:chair&&officialResultsEnabled(env)&&formalEnabled,predictionsEnabled:chair&&env.OA_PREDICTIONS_ENABLED==='1',pointsShopEnabled:['chair','admin'].includes(actor.role)&&env.PKC_POINTS_SHOP_ENABLED==='1',mainLinked:actor.main_linked===1,rememberEnabled:rememberEnabled(env),mainEnabled:env.OA_MAIN_AUTH_ENABLED==='1',reviewProofEnabled:env.OA_MAIN_AUTH_ENABLED==='1'&&env.OA_MAIN_BRIDGE_ENABLED==='1',registrationAuth:env.OA_REGISTRATION_AUTH_ENABLED==='1',formalEnabled,phase2,teams,matches,documents,people,invites};
}
export default {async fetch(request,env,context){
 try{const url=new URL(request.url),path=url.pathname;
  if(['/oa-bridge/start','/api/auth/main/bridge/exchange','/api/auth/main/bridge/logout','/api/auth/main/bridge/logout-ticket'].includes(path))return await mainBridge(request,env,body);
  if(path==='/api/notifications'||path.startsWith('/api/notifications/'))return await notificationRoute(request,env,{authenticate,body});
  if(path==='/api/official-results'||path.startsWith('/api/official-results/'))return await officialRoute(request,env,{body,authenticate,json});
  if(path.startsWith('/api/predictions/'))return await predictionRoute(request,env,{body,authenticate,json});
  if(path==='/api/season-lifecycle'||path==='/api/season-lifecycle/archive')return await seasonLifecycleRoute(request,env,{authenticate,body,json,officialArchiveSnapshot});
  if(path.startsWith('/api/points-shop/'))return await pointsShopRoute(request,env,{authenticate,body,json});
  if(path==='/api/health/card-maintenance'){
   if(url.origin!==(env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid')||env.OA_CARD_HEALTH_REQUIRED!=='1')
    return new Response(null,{status:404,headers:safeHeaders});
   if(request.method!=='GET')return new Response(null,{status:405,headers:safeHeaders});
   // Public liveness only: no account, record, counts, object keys, timestamps or error details.
   const key=new Request(url.origin+'/api/health/card-maintenance');
   const cache=globalThis.caches?.default;
   try{const cached=await cache?.match(key);if(cached)return cached;}catch{}
   const healthy=await cardMaintenanceHealthy(env);
   const response=Response.json({ok:healthy},{status:healthy?200:503,headers:{...safeHeaders,'Cache-Control':healthy?'public,max-age=20':'no-store'}});
   if(healthy&&cache&&context?.waitUntil)context.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
   return response;
  }
  if(path==='/api/cards/end')return await cardEnd(request,env,context,{authenticate,body,json});
  if(path.startsWith('/api/cards/')){
   const origin=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid',requestOrigin=request.headers.get('Origin');
   const applicantMain=requestOrigin==='https://pkc.example.invalid'&&['/api/cards/reserve','/api/cards/upload','/api/cards/status','/api/cards/self-preview'].includes(path);
   const mainHeaders=applicantMain?{'Access-Control-Allow-Origin':'https://pkc.example.invalid',Vary:'Origin'}:{};
   if(url.origin!==origin||(requestOrigin!==origin&&!applicantMain))return json({error:'origin_rejected'},403);
   if(env.OA_CARD_ENABLED!=='1')return applicantMain?Response.json({error:'not_found',message:'学生证功能未启用。'},{status:404,headers:{...mainHeaders,'Cache-Control':'no-store'}}):json({error:'not_found'},404);
   try{return await cardHttp(request,cardService({env,authority:cardAuthority(env)}),origin);}
   catch(error){
    if(!applicantMain)throw error;
    const status=[400,401,403,404,408,409,413,415,429].includes(error?.status)?error.status:503;
    return Response.json({error:status===503?'service_unavailable':'request_rejected',message:status===503?'学生证服务暂不可用，请稍后重试。':error.message},{status,headers:{...mainHeaders,'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
   }
  }
  if(path==='/api'||path.startsWith('/api/')){
   if(!reads.has(path)&&!writes.has(path)&&!eventPaths.has(path)&&path!=='/api/event/public')return json({error:'not_found',message:'接口不存在。'},404);
   if(url.origin!==(env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid'))return json({error:'origin_rejected',message:'此环境不处理业务数据。'},403);
   if(!env.DB)return json({error:'database_not_configured',message:'独立工作台尚未完成数据库配置。'},503);
   if(path==='/api/event/public'){
    const origin=request.headers.get('Origin');
    if(origin&&origin!=='https://pkc.example.invalid')return json({error:'origin_rejected'},403);
    if(request.method!=='GET')return json({error:'method_not_allowed'},405);
    return Response.json(await publicEvent(env),{headers:{...safeHeaders,
     'Access-Control-Allow-Origin':'https://pkc.example.invalid',Vary:'Origin','Cache-Control':'public,max-age=15'}});
   }
   // Method is part of the route: a shared GET/POST path must not be trapped by the write set.
   if(request.method==='POST'&&(writes.has(path)||eventPaths.has(path))){
    if(request.headers.get('Origin')!==url.origin)return json({error:'origin_rejected',message:'请求来源不符。'},403);
    const payload=await body(request);let actor=null,logoutIdentity=null;if(!authOpen.has(path)){try{actor=await authenticate(request,env);}catch(e){if(path!=='/api/auth/logout'||e?.status!==401||!rememberEnabled(env))throw e;/* Expired remembered cookie is revoked by logout, never treated as business actor. */try{const r=await rememberedIdentity(request,env);logoutIdentity={main_linked:1,subject:r.subject};}catch(error){if(error?.status!==401)throw error;}}}
    // The explicit body marker makes old servers reject a new client's write
    // rather than silently ignoring an unrecognised conditional request header.
    if(path==='/api/event/availability'&&(request.headers.has(pollHeader)||Object.hasOwn(payload,'requires_poll_context'))){
     if(payload.requires_poll_context!==true||payload.action!=='reply'||!await pollMatches(request,actor))return pollChanged();
     delete payload.requires_poll_context;
    }
    let result;
    if(path.startsWith('/api/auth/main/')){result=await mainAuthAction(path,payload,env,actor,request);return json(result.body??{},result.status??200,result.cookie);}
    if(authOpen.has(path)||management.has(path)){
     result=await authAction(path,payload,request,env,actor);
     if(path==='/api/auth/logout'&&payload.syncMain===true){
      const ticket=await issueLogoutTicket(logoutIdentity||actor,env);
      if(ticket){const response=json({...result.body,syncState:ticket.state},result.status??200,result.cookie);response.headers.append('Set-Cookie',ticket.cookie);return response;}
     }
     return json(result.body??{},result.status??200,result.cookie);
    }
    if(path==='/api/roster/sync'){result=await syncRoster(env,actor,payload);const latest=await authenticate(request,env);if(latest.role!=='chair'||latest.id!==actor.id||latest.epoch!==actor.epoch||latest.version!==actor.version||latest.session_hash!==actor.session_hash)throw err('授权已更新，请重新登入。',401);}
    else if(path==='/api/account-closure')result=await closureAct(env,actor,payload);
    else if(path==='/api/participation')result=await participationAct(env,actor,payload);
    else if(eventPaths.has(path))result=await eventWrite(path,env,actor,payload);
    else if(path==='/api/match/save')result=await saveMatch(env,actor,payload);
    else if(path==='/api/match/publish')result=await publishMatch(env,actor,payload);
    else if(path==='/api/document/save')result=await documentSave(env,actor,payload);
    else if(path==='/api/document/act')result=await documentAct(env,actor,payload);
    else if(path==='/api/operations/act')result=await operationsAction(payload,env,actor);
    else if(path==='/api/adjudications/act')result=await adjudicationAct(env,actor,payload);
    else if(path==='/api/staff-cases/act')result=await staffCasesAct(env,actor,payload);
    return json(result);
   }
   if(request.method!=='GET'||!(reads.has(path)||eventPaths.has(path)))return json({error:'method_not_allowed'},405);
   if(path==='/api/auth/main/config')return json(mainConfig(env));
   const actor=await authenticate(request,env);let result;
   const checkPoll=path==='/api/event/availability'&&request.headers.has(pollHeader);
   if(checkPoll&&!await pollMatches(request,actor))return pollChanged();
   if(path.startsWith('/api/roster/')){
    if((request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)||(request.headers.has('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='same-origin'))throw err('请求来源不符。',403);
    result=await rosterRead(path,env,actor);
   }else if(path==='/api/recruitment/profiles')result=await recruitmentProfiles(env,actor);
   else if(path==='/api/account-closure')result=await closureRead(env,actor);
   else if(path==='/api/google-link/review')result=await googleLinkReview(env,actor);
   else if(path==='/api/participation')result=await participationRead(env,actor);
   else if(eventPaths.has(path))result=await eventRead(path,env,actor);
   else if(path==='/api/session')result={user:publicUser(actor),mainLinked:actor.main_linked===1,formalEnabled:await internalEnabled(env),phase2:await phase2Flags(env)};
   else if(path==='/api/dashboard')result=await dashboard(env,actor);
   else if(path==='/api/document')result=await documentDetail(env,actor,text(url.searchParams.get('id'),80));
   else if(path==='/api/operations')result=await operationsRead(text(url.searchParams.get('match_id'),80),env,actor);
   else if(path==='/api/adjudications')result=await adjudicationList(env,actor,text(url.searchParams.get('match_id'),80));
   else if(path==='/api/staff-cases')result=await staffCasesList(env,actor,text(url.searchParams.get('match_id'),80));
   // Revalidate before disclosure, including concurrent logout/role changes.
   const latest=await authenticate(request,env);if(latest.epoch!==actor.epoch||latest.version!==actor.version||latest.id!==actor.id||latest.role!==actor.role)throw err('授权已更新，请重新登入。',401);
   if(path.startsWith('/api/roster/')&&(latest.role!=='chair'||latest.session_hash!==actor.session_hash))throw err('授权已更新，请重新登入。',401);
   if(result?.attachment)return new Response(result.body,{status:200,headers:{...safeHeaders,'Content-Type':result.type,'Content-Disposition':`attachment; filename="${result.name}"`}});
   const response=json(result);
   if(checkPoll)response.headers.set('X-PKC-Poll-Checked','1');
   return response;
  }
  if(!assets.has(path))return new Response('Not found',{status:404,headers:safeHeaders});
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:safeHeaders});
  if(!env.ASSETS)return new Response('Office service not configured',{status:503,headers:safeHeaders});
  const response=await env.ASSETS.fetch(request);const headers=new Headers(response.headers);for(const [k,v] of Object.entries(safeHeaders))headers.set(k,v);return new Response(response.body,{status:response.status,headers});
 }catch(e){const status=[400,401,403,404,409,413,415,429].includes(e?.status)?e.status:503;return json({error:status===503?'service_unavailable':'request_rejected',message:status===503?'工作台暂时无法处理请求，请稍后重试。':e.message},status);}
}};
