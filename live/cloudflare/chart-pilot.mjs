import {createHash} from 'node:crypto';
import {createChartQuotaClient} from '../lib/chart-quota.mjs';
import {pilotBrowserScript} from './chart-pilot-browser.mjs';
export const PILOT_SERIES='nb24ulp',PILOT_GAME='mw7bqpj',PILOT_BYTES=19501682;
const send=(body,status=200,headers={})=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',...headers}});
export async function chartPilot(request,env,{admin,store,gameExists}){
  const url=new URL(request.url),path=url.pathname;
  if(!admin||String(env.PKC_CHARTS_PILOT_ALLOWED)!=='1'||String(env.PKC_CHARTS_R2_ENABLED)!=='1')return send({error:'access_denied'},403);
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
  if(path==='/chart-storage-migration'&&request.method==='GET')return new Response(`<!doctype html><html lang="zh-Hans"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>统计图迁移试点</title><main><h1>统计图迁移试点</h1><p>仅限指定比赛 nb24ulp / mw7bqpj，原始 JSON 约 19.5 MB；本次仅迁移原始 PNG，不转换或删改旧数据。</p><ol><li>下载原始文件并保存于私人本地目录。<button id="download" type="button">下载原始统计图归档</button></li><li>重新选择刚才保存的文件，以校验 SHA-256。<input id="archive" type="file" accept=".json,application/json"></li><li><label><input id="confirm" type="checkbox">我已将原始文件保存在本地，并确认只迁移本场统计图。</label> <button id="upload" type="button" disabled>迁移并校验 6 张 PNG</button></li></ol><p id="status" role="status" aria-live="polite"></p><p><a href="/api/game-charts/v2/quota/status">查看额度状态</a></p></main><script src="/chart-storage-migration.js" defer></script></html>`,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
  if(path==='/chart-storage-migration.js'&&request.method==='GET')return new Response(pilotBrowserScript(),{headers:{...headers,'Content-Type':'text/javascript; charset=utf-8'}});
  if(path!=='/api/game-charts/v2/pilot/source'||request.method!=='POST')return send({error:'method_not_allowed'},405);
  if(request.headers.get('Origin')!==url.origin)return send({error:'origin_rejected'},403);
  try{
    if(!await gameExists(env,PILOT_SERIES,PILOT_GAME))return send({error:'game_not_found'},404);
    if(await store.index(PILOT_SERIES,PILOT_GAME,{allowLegacy:false}))return send({error:'already_migrated'},409);
    // Backward-compatible persisted lifetime cap; one explicit source download per
    // click, at most three even if requests race, accounting conservatively on failure.
    await createChartQuotaClient(env).reserve({calls:1,legacyPilotRead:1});
    const object=createHash('sha256').update(JSON.stringify([PILOT_SERIES,PILOT_GAME])).digest('hex')+'.json';
    const base=(env.SUPABASE_URL||'').replace(/\/$/,''),key=env.SUPABASE_SERVICE_ROLE_KEY;
    if(!base||!key)return send({error:'chart_storage_unavailable'},503);
    const bucket=env.PKC_CHART_STORAGE_BUCKET||'pkc-game-charts';
    const r=await fetch(base+'/storage/v1/object/'+encodeURIComponent(bucket)+'/'+object,{redirect:'manual',headers:{apikey:key,...(!key.startsWith('sb_secret_')&&{Authorization:'Bearer '+key})}});
    if(r.redirected||(r.status>=300&&r.status<400)||!r.ok||!r.body){await r.body?.cancel();return send({error:'source_unavailable'},503);}
    const length=r.headers.get('Content-Length');
    if(length!==null&&Number(length)!==PILOT_BYTES){await r.body.cancel();return send({error:'source_size_changed'},409);}
    // Stream the original bytes; no server-side JSON parsing or base64 decoding.
    let total=0;
    const bound=new TransformStream({transform(chunk,controller){total+=chunk.byteLength;if(total>PILOT_BYTES){controller.error(Error('source_size_changed'));return;}controller.enqueue(chunk);},flush(controller){if(total!==PILOT_BYTES)controller.error(Error('source_size_changed'));}});
    return new Response(r.body.pipeThrough(bound),{headers:{...headers,'Content-Type':'application/json','Content-Disposition':'attachment; filename="'+object+'"'}});
  }catch(e){return send({error:e.status===429?'chart_quota_exhausted':'chart_storage_unavailable'},e.status===429?429:503);}
}
