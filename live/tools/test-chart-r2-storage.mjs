import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createLiveChartStorage,chartScope} from '../lib/chart-r2-storage.mjs';
import {chartNames} from '../lib/game-chart-storage.mjs';
import worker from '../cloudflare/worker.mjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkEpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBAgwFbXqxAEAAAAABJRU5ErkJggg==','base64');
const png2=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkFpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBEkgFciYTIbwAAAABJRU5ErkJggg==','base64');
const webp=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvD8ADAAdQiirUo/+BiOh/AAA=','base64');
const rgbaSha256='d8731df5a137c00fdc3a2e3d710ceb1062d138720aa603279211bba708a4a520';
const digest=x=>createHash('sha256').update(x).digest('hex');
class FakeR2{
  objects=new Map();gets=[];puts=[];heads=[];
  response(key,withBody){
    const item=this.objects.get(key);if(!item)return null;
    const {body,...meta}=item;
    return {...meta,...(withBody&&{arrayBuffer:async()=>body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength)})};
  }
  async head(key){this.heads.push(key);return this.response(key,false);}
  async get(key){this.gets.push({key,bytes:this.objects.get(key)?.size||0});return this.response(key,true);}
  async put(key,input,options={}){
    const prior=this.objects.get(key);
    if(options.onlyIf instanceof Headers && options.onlyIf.get('If-None-Match')==='*'&&prior)return null;
    if(options.onlyIf?.etagMatches&&prior?.etag!==options.onlyIf.etagMatches)return null;
    const body=Buffer.from(input);
    if(options.sha256)assert.equal(options.sha256,digest(body));
    this.puts.push(key);
    this.objects.set(key,{body,size:body.length,etag:digest(body),customMetadata:options.customMetadata||{},httpMetadata:options.httpMetadata||{},checksums:{sha256:Buffer.from(digest(body),'hex')}});
    return this.response(key,false);
  }
}
const bucket=new FakeR2();
let legacyReads=0,legacyWrites=0;
const legacy={read:async()=>{legacyReads++;return {publishedAt:'2026-12-01T00:00:00Z',images:Object.fromEntries(chartNames.map(n=>[n,png.toString('base64')]))};},write:async()=>{legacyWrites++;}};
const quotaCalls=[]; const quota={reserve:async details=>quotaCalls.push(details)};
const store=createLiveChartStorage({enabled:true,bucket,legacy,quota});
let index=await store.index('s1','g1');
assert.equal(index.source,'legacy');assert.equal(legacyReads,1);
assert.equal(await store.index('s1','g1',{allowLegacy:false}),null);assert.equal(legacyReads,1);
assert.deepEqual((await store.image('s1','g1','overview')).body,png);assert.equal(legacyReads,2);
const charts=[];
for(const n of chartNames) charts.push({name:n,png:await store.stage('s1','g1',n,'png',png)});
const alternative=await store.stage('s1','g1','overview','webp',webp);
charts.at(-1).webp={...alternative,rgbaSha256};
const migration={publishedAt:'2026-12-01T00:00:00Z',legacySourceSha256:digest('legacy-fixture')};
index=await store.commit('s1','g1',{expectedRevision:0,charts,migration});
assert.equal(index.revision,1);assert.equal(index.source,'r2');assert.equal(index.charts.length,6);assert.equal(index.charts.at(-1).webp.sha256,digest(webp));
assert.equal(index.publishedAt,'2026-12-01T00:00:00.000Z');
assert.equal(legacyWrites,0);
const manifestKey=chartScope('s1','g1')+'/manifest.json';
bucket.gets.length=0;
index=await store.index('s1','g1');assert.deepEqual(bucket.gets.map(x=>x.key),[manifestKey]);assert.equal(legacyReads,2);
bucket.gets.length=0;
const result=await store.image('s1','g1','overview','webp');
assert.equal(result.contentType,'image/webp');assert.deepEqual(result.body,webp);
assert.equal(bucket.gets.length,2,'Only manifest and chosen image may be fetched');
assert.equal(bucket.gets[1].bytes,webp.length);
bucket.gets.length=0;
const notModified=await store.image('s1','g1','overview','webp',{ifNoneMatch:'W/'+result.etag});
assert.equal(notModified.notModified,true);assert.equal(bucket.gets.length,1);
assert.equal(legacyReads,2,'Migrated game must never download legacy JSON');
assert.deepEqual((await store.image('s1','g1','overview','png')).body,png);
await assert.rejects(store.stage('s1','g1','top','png',webp),/invalid_png/);
await assert.rejects(createLiveChartStorage({enabled:true,bucket:null,legacy,quota}).index('s1','g1'),/chart_storage_unavailable/);
const counts=()=>[bucket.gets.length,bucket.heads.length,bucket.puts.length];
const beforeRepeat=counts();
const repeat=await store.commit('s1','g1',{expectedRevision:0,charts,migration});
assert.equal(repeat.revision,1,'identical resumed commit does not create a second revision');
assert.deepEqual(counts().map((n,i)=>n-beforeRepeat[i]),[1,0,0],'identical commit needs only one manifest GET');
const beforeWrite=counts();
const unchanged=await store.write('s1','g1',{images:Object.fromEntries(chartNames.map(n=>[n,png.toString('base64')]))});
assert.equal(unchanged.revision,1);assert.equal(unchanged.publishedAt,index.publishedAt);assert(unchanged.charts.at(-1).webp);
assert.deepEqual(counts().map((n,i)=>n-beforeWrite[i]),[1,0,0],'identical legacy-compatible write preserves migration without extra R2 operations');

const changed=charts.map(c=>({name:c.name,png:c.png}));
changed[0].png=await store.stage('s1','g1','top','png',png2);
const beforeStale=counts();
await assert.rejects(store.commit('s1','g1',{expectedRevision:0,charts:changed}),/chart_revision_conflict/);
assert.deepEqual(counts().map((n,i)=>n-beforeStale[i]),[1,0,0],'stale conflict should not verify chart objects');
const newer=await store.commit('s1','g1',{expectedRevision:1,charts:changed});
assert.equal(newer.revision,2);assert.equal(newer.charts[0].png.revision,2);assert.equal(newer.charts[1].png.revision,1);
assert.equal(await store.image('s1','g1','overview','webp'),null,'New PNG-only revision cannot advertise stale WebP');
const corrupt={...bucket.objects.get(manifestKey),body:Buffer.from('broken')};
const saved=bucket.objects.get(manifestKey);bucket.objects.set(manifestKey,corrupt);
await assert.rejects(store.index('s1','g1'),/chart_manifest/);
bucket.objects.set(manifestKey,saved);
const missingKey=chartScope('s1','g1')+'/top/'+digest(png2)+'.png';const missing=bucket.objects.get(missingKey);bucket.objects.delete(missingKey);
await assert.rejects(store.image('s1','g1','top','png'),/chart_object_unverified/);
bucket.objects.set(missingKey,missing);
assert.equal(legacyReads,2);
assert(quotaCalls.some(x=>x.classA===1&&x.bytes>0));assert(quotaCalls.some(x=>x.classB===1));
await assert.rejects(createLiveChartStorage({enabled:true,bucket,legacy}).index('s1','g1'),/chart_quota_binding_missing/);

// Full Worker authorization contract, fake private storage + fake record API.
const originalFetch=globalThis.fetch;
let remoteCalls=0,matchesReads=0,libraryReads=0;const apiKey='synth-key';
const springKey='2'.repeat(64);
const mapping={season:'2027-spring',match_id:'b3b53fa2-1c5a-4a85-a202-cf77a0db9374',
  match_version:1,release_revision:1,series_id:'s1',match_key:'R16-1',left_id:'a',right_id:'b',best_of:3};
const liveGames=[{id:'g1',matchKey:'R16-1',ourId:'a',oppId:'b',result:'win'}];
const reports=[];
globalThis.fetch=async(url,opts)=>{
  remoteCalls++;url=new URL(url);
  if(url.pathname==='/auth/v1/user')return Response.json({id:'fixture',email:String(opts.headers.Authorization).includes('manager')?'manager@example.test':'staff@example.test'});
  if(url.pathname==='/rest/v1/pkc_records'){
    const key=url.searchParams.get('key').replace(/^eq\./,'');
    if(key==='matches')matchesReads++;if(key==='library')libraryReads++;
    const records={library:{series:[{id:'s1',name:'Synthetic',teams:[{id:'a'},{id:'b'}]},{id:'2027-spring',name:'Spring',teams:[{id:'a'},{id:'b'}],oaSchedule:{source:'pkc-oa-live-sync-v1',fixtures:[{frozen:true}]}},{id:'2027-autumn',name:'Synthetic future',teams:[{id:'a'},{id:'b'}],oaSchedule:{source:'pkc-oa-live-sync-v1',fixtures:[]}}]},
      bracket:{s1:{draw:[{a:'a',b:'b'}],bestOf:{'R16-1':3}}},matches:{games:{s1:liveGames,'2027-spring':liveGames,'2027-autumn':liveGames}}};
    return Response.json([{data:records[key],revision:1}]);
  }
  if(url.origin==='https://oa.pkc.example.invalid'){
    assert.equal(opts.headers.Authorization,'Bearer '+springKey);
    const body=JSON.parse(opts.body);
    if(url.pathname.endsWith('/lookup')){
      assert.deepEqual(body,{series_id:'s1',match_key:'R16-1'});
      return Response.json(mapping);
    }
    assert.equal(url.pathname,'/api/predictions/live');
    reports.push(body);
    return Response.json({received:true,settled:!!body.final,correction:null});
  }
  throw Error('Unexpected request '+url.pathname);
};
const env={PKC_CHARTS_R2_ENABLED:'1',PKC_CHARTS_R2:bucket,PKC_CHARTS_QUOTA:{idFromName:x=>x,get:()=>({fetch:async req=>{quotaCalls.push(await req.json());return Response.json({ok:true});}})},PKC_MATCH_API_KEY_HASHES:digest(apiKey),PKC_MIGRATION_ADMIN:'manager@example.test',PKC_ALLOWED_EMAILS:'staff@example.test,manager@example.test',
  SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',DIRECTOR:{idFromName:x=>x,get:()=>({})}};
const call=(p,options={})=>worker.fetch(new Request('https://live.pkc.example.invalid'+p,options),env);
const url='/api/v2/series/s1/games/g1/charts';
const auth={Authorization:'Bearer '+apiKey};
try{
  bucket.gets.length=0;remoteCalls=0;const unauthQuotaCount=quotaCalls.length;
  let response=await call(url);assert.equal(response.status,401);assert.equal(remoteCalls,0);assert.equal(bucket.gets.length,0);assert.equal(quotaCalls.length,unauthQuotaCount);
  response=await call(url,{headers:auth});assert.equal(response.status,200);assert.equal(bucket.gets.length,1);
  const readIndex=await response.json();assert.equal(readIndex.revision,2);assert.equal(readIndex.charts.length,6);
  assert.equal(readIndex.charts[0].url,url+'/top.png');
  bucket.gets.length=0;
  response=await call(url+'/top.png',{headers:auth});assert.equal(response.status,200);assert.equal(response.headers.get('Content-Type'),'image/png');
  const tag=response.headers.get('ETag');assert.deepEqual(Buffer.from(await response.arrayBuffer()),png2);assert.equal(bucket.gets.length,2);
  bucket.gets.length=0;remoteCalls=0;
  response=await call(url+'/top.png',{headers:{...auth,'If-None-Match':tag}});assert.equal(response.status,304);assert.equal(bucket.gets.length,1);
  bucket.gets.length=0;remoteCalls=0;const quotaBeforeDeniedConditional=quotaCalls.length;
  response=await call(url+'/top.png',{headers:{'If-None-Match':tag}});assert.equal(response.status,401);assert.equal(bucket.gets.length,0);assert.equal(remoteCalls,0);assert.equal(quotaCalls.length,quotaBeforeDeniedConditional);
  response=await call('/chart-storage-admin');assert.equal(response.status,302);
  response=await call('/chart-storage-admin',{headers:{Cookie:'pkc_auth_access=staff'}});assert.equal(response.status,403);
  response=await call('/chart-storage-admin',{headers:{Cookie:'pkc_auth_access=manager'}});assert.equal(response.status,403);
  env.PKC_CHARTS_QUOTA_INIT_ALLOWED='1';env.PKC_CHARTS_R2_ENABLED='0';
  response=await call('/chart-storage-admin',{headers:{Cookie:'pkc_auth_access=manager'}});assert.equal(response.status,200);assert.match(await response.text(),/quota\/initialize/);
  response=await call('/api/game-charts/v2/quota/initialize',{method:'POST',headers:{Cookie:'pkc_auth_access=manager'}});assert.equal(response.status,403);
  response=await call('/api/game-charts/v2/quota/initialize',{method:'POST',headers:{Cookie:'pkc_auth_access=staff',Origin:'https://live.pkc.example.invalid'}});assert.equal(response.status,403);
  response=await call('/api/game-charts/v2/quota/initialize',{method:'POST',headers:{Cookie:'pkc_auth_access=manager',Origin:'https://live.pkc.example.invalid'}});assert.equal(response.status,200);
  env.PKC_CHARTS_QUOTA_INIT_ALLOWED='0';env.PKC_CHARTS_R2_ENABLED='1';
  const upload='/api/game-charts/v2/s1/g1/top.png';
  response=await call(upload,{method:'PUT',headers:{'Content-Type':'image/png'},body:png});assert.equal(response.status,401);
  response=await call(upload.replace('.png','.webp'),{method:'PUT',headers:{Cookie:'pkc_auth_access=staff','Content-Type':'image/webp'},body:webp});assert.equal(response.status,403);
  response=await call(upload,{method:'PUT',headers:{Cookie:'pkc_auth_access=staff','Content-Type':'image/png',Origin:'https://bad.example'},body:png});assert.equal(response.status,403);
  response=await call(upload,{method:'PUT',headers:{Cookie:'pkc_auth_access=staff','Content-Type':'image/png'},body:png});assert.equal(response.status,200);
  response=await call('/api/game-charts/v2/s1/g1/manifest',{headers:{Cookie:'pkc_auth_access=staff'}});assert.equal(response.status,200);
  assert.equal((await response.json()).revision,2);
  Object.assign(env,{PKC_PREDICTIONS_LIVE_ENABLED:'1',PKC_PREDICTIONS_LIVE_KEY:springKey});
  const manifest='/api/game-charts/v2/s1/g1/manifest';
  const retry='/api/game-charts/v2/s1/g1/spring-retry';
  const staffPost={method:'POST',headers:{Cookie:'pkc_auth_access=staff',Origin:'https://live.pkc.example.invalid',
    'Content-Type':'application/json'}};
  const retryOps=counts();
  const beforeUnknownReports=reports.length;
  response=await call(retry.replace('/g1/','/unknown-game/'),staffPost);
  assert.equal(response.status,404);
  assert.deepEqual(counts(),retryOps,'unknown game retry must consume no R2 operations');
  assert.equal(reports.length,beforeUnknownReports);
  const writesBefore=bucket.puts.length;
  const beforePublishMatches=matchesReads;
  response=await call(manifest,{...staffPost,body:JSON.stringify({expectedRevision:2,charts:changed})});
  assert.equal(matchesReads-beforePublishMatches,1,'one matches read per authenticated publication');
  assert.equal(response.status,200);
  const committed=await response.json();
  assert.equal(committed.springDelivery,'awaiting_final');
  assert.equal(reports.length,1);
  assert.equal(reports[0].final,null);
  assert.equal(reports[0].chart_published_at,committed.publishedAt);
  assert.equal(reports[0].chart_hash,digest(png));
  await call(retry,{method:'POST',headers:{Origin:'https://live.pkc.example.invalid'}});
  assert.equal(reports.length,1,'Anonymous requests must never re-send a report');
  liveGames.push({id:'g2',matchKey:'R16-1',ourId:'b',oppId:'a',result:'lose'});
  const beforeRetryMatches=matchesReads;
  response=await call(retry,{...staffPost,body:JSON.stringify({final:{left:0,right:2}})});
  assert.equal(matchesReads-beforeRetryMatches,1,'one matches read per retry');
  assert.equal(response.status,200);
  assert.equal((await response.json()).springDelivery,'delivered');
  assert.deepEqual(reports[1],{...reports[0],final:{left:2,right:0}});
  assert.equal(bucket.puts.length,writesBefore,'Identical commit and explicit retry must not write chart objects');
  // New OA chart-read key cannot see any player data, other season, chart manifest or non-overview image.
  const scopedKey='8'.repeat(64);env.PKC_PREDICTIONS_CHART_READ_HASH=digest(scopedKey);
  const scopedAuth={Authorization:'Bearer '+scopedKey};
  await store.write('2027-spring','g1',{images:Object.fromEntries(chartNames.map(n=>[n,png.toString('base64')]))});
  const scoped='/api/v2/series/2027-spring/games/g1/charts/overview.png';
  response=await call(scoped,{headers:scopedAuth});assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
  for(const denied of [url+'/overview.png',scoped.replace('/overview.png',''),scoped.replace('/overview.png','/top.png'),'/api/v2/series/2027-spring/games/g1','/api/v2/series/2027-spring/matches'])assert.equal((await call(denied,{headers:scopedAuth})).status,401);
  assert.equal((await call(url+'/overview.png',{headers:auth})).status,200,'existing read clients retain their key');
  env.PKC_PREDICTIONS_LIVE_ENABLED='0';assert.equal((await call(scoped,{headers:scopedAuth})).status,401,'disabled feature refuses its dedicated read key');
  // Unknown managed season cannot mutate/retry an already existing chart. The
  // real Worker auth gate and chart handlers reject before quota/R2/delivery.
  const bundle=Object.fromEntries(chartNames.map(n=>[n,png.toString('base64')]));
  await store.write('2027-autumn','g1',{images:bundle});
  const future='/api/game-charts/v2/2027-autumn/g1/';
  const savedFuture=await store.index('2027-autumn','g1');
  env.PKC_PREDICTIONS_LIVE_ENABLED='1';
  const attempts=[
    [future+'top.png',{method:'PUT',headers:{'Content-Type':'image/png'},body:png2}],
    [future+'manifest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:1,charts:savedFuture.charts})}],
    [future+'spring-retry',{method:'POST',headers:{Origin:'https://live.pkc.example.invalid'}}],
    ['/api/game-charts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({seriesId:'2027-autumn',gameId:'g1',images:bundle})}],
  ];
  for(const [route,options] of attempts){
    const ops=counts(),quota=quotaCalls.length,sends=reports.length,reads=libraryReads;
    assert.equal((await call(route,options)).status,401);assert.equal(libraryReads,reads);
    const denied=await call(route,{...options,headers:{...options.headers,Cookie:'pkc_auth_access=staff'}});
    assert.equal(denied.status,409);assert.equal((await denied.json()).error,'unsupported_managed_season');
    assert.deepEqual(counts(),ops);assert.equal(quotaCalls.length,quota);assert.equal(reports.length,sends);assert.equal(libraryReads-reads,1);
  }
  const readCount=libraryReads;
  response=await call(future+'manifest',{headers:{Cookie:'pkc_auth_access=staff'}});assert.equal(response.status,200);assert.deepEqual(await response.json(),savedFuture);
  response=await call(future+'top.png',{headers:{Cookie:'pkc_auth_access=staff'}});assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);assert.equal(libraryReads,readCount);
  // This patch does not change the existing supported spring chart policy.
  env.PKC_PREDICTIONS_LIVE_ENABLED='0';
  response=await call('/api/game-charts/v2/2027-spring/g1/top.png',{method:'PUT',headers:{Cookie:'pkc_auth_access=staff','Content-Type':'image/png'},body:png});assert.equal(response.status,200);
  response=await call('/api/game-charts',{method:'POST',headers:{Cookie:'pkc_auth_access=staff','Content-Type':'application/json'},body:JSON.stringify({seriesId:'s1',gameId:'g1',images:bundle})});assert.equal(response.status,200);


}finally{globalThis.fetch=originalFetch;}
console.log('R2 versioned index/selected reads, CAS, conditional auth and legacy fallback: pass');
