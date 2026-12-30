import {createHash,timingSafeEqual} from "node:crypto";
import {chartPilot} from './chart-pilot.mjs';
import {createChartQuotaClient} from '../lib/chart-quota.mjs';
import { chartBundleLimit, createChartStorage, validChartBundle, chartNames } from "../lib/game-chart-storage.mjs";
import { createLiveChartStorage, chartR2Enabled, chartImageLimit, chartManifestLimit, matchesEtag } from "../lib/chart-r2-storage.mjs";
import { createMatchReadApi } from "../lib/match-read-api.mjs";
import { readRecord } from "./data-api.mjs";
import {unsupportedOaManagedSeries} from "../lib/oa-participation.mjs";
import { readBoundedJson } from "./ocr.mjs";
import { publishSpringPredictionChart } from "./spring-predictions-publish.mjs";
import {enqueueSpringDelivery,springQueueEnabled} from "./spring-delivery-queue.mjs";

const adapter = env => createLiveChartStorage({env,legacy:createChartStorage({cloud:true,env})});
export async function readPublishedMatch(request, env) {
  const headers = new Headers({"Cache-Control":"private, no-store"});
  let response;
  const url=new URL(request.url),scope=env.PKC_PREDICTIONS_LIVE_ENABLED==='1'&&url.origin==='https://live.pkc.example.invalid'&&request.method==='GET'&&
   /^\/api\/v2\/series\/2027-spring\/games\/[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\/charts\/overview\.png$/.test(url.pathname)&&!url.search;
  const chartHash=env.PKC_PREDICTIONS_CHART_READ_HASH;
  const token=/^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization')||'')?.[1];
  const dedicated=scope&&typeof chartHash==='string'&&/^[a-f0-9]{64}$/.test(chartHash)&&token&&
   timingSafeEqual(createHash('sha256').update(token).digest(),Buffer.from(chartHash,'hex'));
  const store=adapter(env);
  const handle = createMatchReadApi({
    keyHashes:dedicated?chartHash:env.PKC_MATCH_API_KEY_HASHES,
    readData:async (key, fallback) => (await readRecord(env, key)).data ?? fallback,
    chartStorage:dedicated?{index:(s,g,o)=>store.index(s,g,{...o,allowLegacy:false}),image:(s,g,n,f,o)=>store.image(s,g,n,f,{...o,allowLegacy:false})}:store,
    sendJson:(_, body, status) => { if(status!==200)headers.set("Cache-Control","private, no-store");response = Response.json(body, {status, headers}); },
    sendImage:(_, body, mime) => {
      headers.set("Content-Type", mime);
      response = new Response(body, {headers});
    },
    sendNotModified:()=>{response=new Response(null,{status:304,headers});},
  });
  try {
    await handle({method:request.method, headers:{authorization:request.headers.get("Authorization"),"if-none-match":request.headers.get("If-None-Match")}},
      {setHeader:(key, value) => headers.set(key, value)}, new URL(request.url));
    return response || Response.json({error:"not_found"}, {status:404,headers:{"Cache-Control":"private, no-store"}});
  } catch {
    return Response.json({error:"data_service_failed"}, {status:502,headers:{"Cache-Control":"private, no-store"}});
  }
}
const reply=(body,status=200,headers={})=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store",...headers}});
const snapshotRead=(env,record)=>name=>name==='matches'?record:readRecord(env,name);
async function springDelivery(env,request,seriesId,gameId,index,record){
  if(env.PKC_PREDICTIONS_LIVE_ENABLED!=='1'||new URL(request.url).origin!=='https://live.pkc.example.invalid')return {};
  const {state}=await publishSpringPredictionChart(env,{seriesId,gameId,index},{read:snapshotRead(env,record)});
  return {springDelivery:state,springRetryQueued:seriesId==='2027-spring'&&springQueueEnabled(env)};
}
async function gameRecord(env,seriesId,gameId) {
  if(typeof seriesId!=='string'||typeof gameId!=='string'||!seriesId.length||!gameId.length||seriesId.length>256||gameId.length>256)return null;
  const record=await readRecord(env,"matches");
  const games=record.data?.games;
  return games&&Object.hasOwn(games,seriesId)&&Array.isArray(games[seriesId])&&games[seriesId].some(game=>String(game.id)===gameId)?record:null;
}
async function gameExists(env,seriesId,gameId){return Boolean(await gameRecord(env,seriesId,gameId));}
// Mutation only: old/historical images remain readable. Never interpret an
// unsupported managed scope as an ordinary writable local series.
async function unsupportedChartWrite(env,seriesId){
  const record=await readRecord(env,"library");
  return (record.data?.series||[]).some(series=>String(series.id)===seriesId&&unsupportedOaManagedSeries(series));
}
export async function savePublishedCharts(request, env) {
  if (request.method !== "POST") return reply({error:"method_not_allowed"},405);
  try {
    const { seriesId, gameId, images } = await readBoundedJson(request, chartBundleLimit);
    const record=await gameRecord(env,seriesId,gameId);
    if (!record) return reply({error:"game_not_found"},404);
    if (!validChartBundle(images)) return reply({error:"invalid_charts"},400);
    if(await unsupportedChartWrite(env,seriesId))return reply({error:"unsupported_managed_season"},409);
    if(new URL(request.url).origin==='https://live.pkc.example.invalid'&&chartR2Enabled(env))await enqueueSpringDelivery(env,seriesId,gameId);
    const publishedAt = new Date().toISOString();
    const result=await adapter(env).write(seriesId, gameId, {images, publishedAt});
    const delivery=result?.manifestVersion===2?await springDelivery(env,request,seriesId,gameId,result,record):{};
    return reply({publishedAt:result?.publishedAt??publishedAt,...(result?.revision&&{revision:result.revision}),...delivery});
  } catch (error) {
    if (error.status === 413) return reply({error:"charts_too_large"},413);
    if (error instanceof SyntaxError) return reply({error:"invalid_json"},400);
    if(error.status===409)return reply({error:"chart_revision_conflict"},409);
    if(error.status===429)return reply({error:'chart_quota_exhausted'},429);
    return reply({error:"chart_storage_unavailable"},503);
  }
}
async function boundedBinary(request) {
  const advertised=request.headers.get('Content-Length');
  if(advertised!==null && (!/^\d+$/.test(advertised)||Number(advertised)>chartImageLimit))throw Object.assign(new Error("chart_image_too_large"),{status:413});
  const reader=request.body?.getReader();
  if(!reader)throw Object.assign(new Error('image_required'),{status:400});
  const chunks=[];let size=0;
  try {
    for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>chartImageLimit)throw Object.assign(new Error('chart_image_too_large'),{status:413});
      chunks.push(Buffer.from(value));
    }
  } catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  return Buffer.concat(chunks,size);
}
function cacheHeaders(etag,mime) {
  return {'Cache-Control':'private, no-cache, max-age=0, must-revalidate','Vary':'Cookie','X-Content-Type-Options':'nosniff',
    ...(etag&&{'ETag':etag}),...(mime&&{'Content-Type':mime})};
}
/** Called only after the existing Worker auth/allowed-email gate. */
export async function handleChartV2(request,env,actor) {
  if(!actor)return reply({error:'auth_required'},401);
  const url=new URL(request.url),path=url.pathname;
  const isMigrationAdmin=!!env.PKC_MIGRATION_ADMIN&&String(actor).toLowerCase()===String(env.PKC_MIGRATION_ADMIN).toLowerCase();
  if(['/chart-storage-migration','/chart-storage-migration.js','/api/game-charts/v2/pilot/source'].includes(path))return chartPilot(request,env,{admin:isMigrationAdmin,store:adapter(env),gameExists});
  if(path==='/chart-storage-admin'){
    if(!isMigrationAdmin||String(env.PKC_CHARTS_QUOTA_INIT_ALLOWED)!=='1')return reply({error:'access_denied'},403);
    if(request.method!=='GET')return reply({error:'method_not_allowed'},405);
    return new Response(`<!doctype html><html lang="zh-Hans"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>统计图存储额度初始化</title><body><main><h1>统计图存储额度初始化</h1><p>仅在新建的专用 R2 存储桶为空时初始化。初始化服务器将检查存储桶，不会上传或删除图片。</p><p>应用上限：8 GB 累计保留量、每月 80 万次 A 类操作与 800 万次 B 类操作、每日 5000 次应用调用。此功能不是 Cloudflare 全账户收费上限。</p><form action="/api/game-charts/v2/quota/initialize" method="post"><button type="submit">确认初始化额度保护</button></form><p><a href="/api/game-charts/v2/quota/status">查看当前保护状态（JSON）</a></p></main></body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
  }
  if(path==='/api/game-charts/v2/quota/status'||path==='/api/game-charts/v2/quota/initialize'){
    if(!isMigrationAdmin)return reply({error:'access_denied'},403);
    if(path.endsWith('/status')&&request.method==='GET'){try{return reply(await createChartQuotaClient(env).status());}catch{return reply({error:'chart_quota_unavailable'},503);}}
    if(path.endsWith('/initialize')&&request.method==='POST'){if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'origin_rejected'},403);if(String(env.PKC_CHARTS_QUOTA_INIT_ALLOWED)!=='1')return reply({error:'quota_init_not_allowed'},403);try{return reply(await createChartQuotaClient(env).initialize());}catch(e){return reply({error:e.message},e.status||503);}}
    return reply({error:'method_not_allowed'},405);
  }
  if(!chartR2Enabled(env))return reply({error:'r2_not_enabled'},409);
  const parts=/^\/api\/game-charts\/v2\/([^/]+)\/([^/]+)\/(manifest|spring-retry|([a-z]+)\.(png|webp))$/.exec(new URL(request.url).pathname);
  if(!parts)return reply({error:'not_found'},404);
  let seriesId,gameId;try{seriesId=decodeURIComponent(parts[1]);gameId=decodeURIComponent(parts[2]);}catch{return reply({error:'invalid_id'},400);}
  const manifest=parts[3]==='manifest',retry=parts[3]==='spring-retry',name=parts[4],format=parts[5],method=request.method;
  if(retry){
    if(env.PKC_PREDICTIONS_LIVE_ENABLED!=='1'||url.origin!=='https://live.pkc.example.invalid')return reply({error:'not_found'},404);
    if(method!=='POST')return reply({error:'method_not_allowed'},405);
    if(request.headers.get('Origin')!==url.origin)return reply({error:'origin_rejected'},403);
    try{
      const record=await gameRecord(env,seriesId,gameId);
      if(!record)return reply({error:'game_not_found'},404);
      if(await unsupportedChartWrite(env,seriesId))return reply({error:'unsupported_managed_season'},409);
      const index=await adapter(env).index(seriesId,gameId,{allowLegacy:false});
      const {state,status}=await publishSpringPredictionChart(env,{seriesId,gameId,index},{read:snapshotRead(env,record)});
      return reply({springDelivery:state,springRetryQueued:seriesId==='2027-spring'&&springQueueEnabled(env)},status);
    }catch{return reply({springDelivery:'unavailable'},503);}
  }
  if(!manifest&&!chartNames.includes(name))return reply({error:'chart_not_found'},404);
  if (!(manifest?['GET','POST']:['GET','PUT']).includes(method))return reply({error:'method_not_allowed'},405);
  const migrationAdmin=!!env.PKC_MIGRATION_ADMIN&&String(actor).toLowerCase()===String(env.PKC_MIGRATION_ADMIN).toLowerCase();
  if(method==='PUT'&&format==='webp'&&!migrationAdmin)return reply({error:'access_denied'},403);
  try{
    const record=await gameRecord(env,seriesId,gameId);
    if(!record)return reply({error:'game_not_found'},404);
    if(method!=='GET'&&await unsupportedChartWrite(env,seriesId))return reply({error:'unsupported_managed_season'},409);
    const store=adapter(env);
    if(manifest&&method==='GET'){
      const index=await store.index(seriesId,gameId,{allowLegacy:false});
      if(!index)return reply({manifestVersion:2,revision:0,charts:[]});
      const headers=cacheHeaders(index.etag);
      if(matchesEtag(request.headers.get('If-None-Match'),index.etag))return new Response(null,{status:304,headers});
      return reply(index,200,headers);
    }
    if(manifest){
      const body=await readBoundedJson(request,chartManifestLimit);
      if((body?.migration||(Array.isArray(body?.charts)&&body.charts.some(c=>c?.webp)))&&!migrationAdmin)return reply({error:'access_denied'},403);
      if(!body.migration&&url.origin==='https://live.pkc.example.invalid')await enqueueSpringDelivery(env,seriesId,gameId);
      const index=await store.commit(seriesId,gameId,body);
      const delivery=body.migration?{}:await springDelivery(env,request,seriesId,gameId,index,record);
      return reply({...index,...delivery});
    }
    if(method==='PUT'){
      if(request.headers.get('Content-Type')?.split(';')[0]!==('image/'+format))return reply({error:'invalid_image_content_type'},415);
      return reply(await store.stage(seriesId,gameId,name,format,await boundedBinary(request)));
    }
    const image=await store.image(seriesId,gameId,name,format,{allowLegacy:false,ifNoneMatch:request.headers.get('If-None-Match')});
    if(!image)return reply({error:'chart_not_found'},404);
    const headers=cacheHeaders(image.etag,image.contentType);
    return new Response(image.notModified?null:image.body,{status:image.notModified?304:200,headers});
  }catch(error){
    if(error instanceof SyntaxError)return reply({error:'invalid_json'},400);
    const status=[400,409,413,415,429].includes(error.status)?error.status:503;
    return reply({error:status===503?'chart_storage_unavailable':status===413?'chart_too_large':error.message},status);
  }
}
