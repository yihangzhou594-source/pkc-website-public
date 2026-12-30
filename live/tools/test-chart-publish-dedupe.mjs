// Exercise the actual browser publisher, quota reservations and manifest CAS.
// Synthetic PNGs only. No network, browser profile or production R2 access.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { chartScope, createLiveChartStorage } from '../lib/chart-r2-storage.mjs';
import { chartNames } from '../lib/game-chart-storage.mjs';

const source = await readFile(new URL('../assets/pkc-export.js', import.meta.url), 'utf8');
const start = source.indexOf('async function publishLiveCharts(');
const end = source.indexOf('function drawExport(', start);
assert(start >= 0 && end > start);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkEpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBAgwFbXqxAEAAAAABJRU5ErkJggg==', 'base64');
const other = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkFpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBEkgFciYTIbwAAAABJRU5ErkJggg==', 'base64');
const files = new Map(), usage = [];
const bucket = {
  async get(key) { return files.get(key) || null; },
  async head(key) { return files.get(key) || null; },
  async put(key, input, opts) {
    const prior = files.get(key);
    if (opts.onlyIf instanceof Headers ? prior : opts.onlyIf?.etagMatches !== prior?.etag) return null;
    const bytes = Buffer.from(input);
    const row = { size: bytes.length, etag: opts.sha256, customMetadata: opts.customMetadata,
      httpMetadata: opts.httpMetadata, arrayBuffer: async () => bytes };
    files.set(key, row);
    return row;
  }
};
const store = createLiveChartStorage({enabled: true, bucket, quota:{reserve:async x => usage.push(x)}});
const items = chartNames.map((name, idx) => ({
  seriesId:'synthetic', game:{id:'one'}, series:[], name, idx, kind:name === 'overview' ? 'overview' : 'card'
}));
async function publish({changed = '', game = 'one', series = 'synthetic', crypto = webcrypto,
                        changeIndex, failCommit, failGet, failPut, malformed, alterReceipt, dropStaged} = {}) {
  usage.length = 0;
  const methods = [], puts = [];
  const context = {crypto, DB:{}, IMG:{}, setTimeout(){},
    drawExport(item) {
      return {width:16, height:16, toBlob(cb){cb(new Blob([changed === item.name ? other : png], {type:'image/png'}));}};
    },
    async fetch(path, options = {}) {
      const base = '/api/game-charts/v2/' + series + '/' + game + '/';
      assert(path.startsWith(base), 'A failed v2 commit must never write legacy data');
      const name = path.slice(base.length), method = options.method || 'GET';
      methods.push(method);
      if (method === 'GET') {
        assert.equal(name,'manifest');
        assert.equal(options.cache,'no-store');
        if (failGet) return Response.json({error:'quota'}, {status:429});
        const manifest = await store.index(series, game, {allowLegacy:false}) || {manifestVersion:2,revision:0,charts:[]};
        changeIndex?.(manifest);
        return Response.json(manifest);
      }
      if (method === 'PUT') {
        puts.push(name);
        if(failPut)return Response.json({error:'access_denied'},{status:403});
        const descriptor=await store.stage(series,game,name.split('.')[0],'png',new Uint8Array(await options.body.arrayBuffer()));
        if(dropStaged)files.delete(chartScope(series,game)+'/'+name.split('.')[0]+'/'+descriptor.sha256+'.png');
        return Response.json(descriptor);
      }
      assert.equal(method,'POST');assert.equal(name,'manifest');
      const body=JSON.parse(options.body);
      assert.deepEqual(body.charts.map(c=>c.name), chartNames);
      assert(!body.migration && !body.charts.some(c => c.webp), 'Ordinary publishers cannot assert migration provenance');
      if (failCommit) return Response.json({error:'stale'}, {status:failCommit});
      const saved=await store.commit(series,game,body);
      return alterReceipt?alterReceipt(saved):Response.json(saved);
    }
  };
  const run = runInNewContext(source.slice(start,end)+'\npublishLiveCharts',context);
  const playlist=items.map(item => ({...item,seriesId:series,game:{id:game}}));
  await run(malformed?malformed(playlist):playlist);
  const total = key => usage.reduce((sum,u)=>sum+(u[key]||0),0);
  assert.equal(methods[0],'GET');assert.equal(methods.at(-1),'POST');
  assert.equal(total('calls'), methods.length);
  return {puts, requests:methods.length, reads:total('classB'), writes:total('classA')};
}
const first=await publish();
assert.equal(first.puts.length,6);
const repeat=await publish();
assert.deepEqual(repeat,{puts:[],requests:2,reads:2,writes:0});
const changed=await publish({changed:'mid'});
assert.deepEqual(changed,{puts:['mid.png'],requests:3,reads:4,writes:2});
const current=await store.index('synthetic','one');
assert.equal(current.revision,2);
for(const c of current.charts){const image=await store.image('synthetic','one',c.name,'png');assert.equal(image.sha256,c.png.sha256);assert.deepEqual(image.body,c.name==='mid'?other:png);}
const topKey=chartScope('synthetic','one')+'/top/'+current.charts[0].png.sha256+'.png';
const top=files.get(topKey);files.delete(topKey);
await assert.rejects(store.image('synthetic','one','top','png'),/chart_object_unverified/,'Read must never serve missing immutable image');
files.set(topKey,top);
// Existing checksummed manifest descriptors are trusted by the current quota
// optimization. A newly staged image still must exist before pointer commit.
await assert.rejects(publish({changed:'top',dropStaged:true}),/chart_object_unverified/,'New PNG must still pass HEAD');
await assert.rejects(publish({changed:'top',failPut:true}),/上传失败/);
assert.deepEqual(await store.index('synthetic','one'),current);
assert.equal((await publish({game:'two'})).puts.length,6);
assert.equal((await publish({series:'second'})).puts.length,6);
for(const crypto of [null,{subtle:{digest(){throw Error('unavailable')}}}])
  assert.equal((await publish({changed:'mid',crypto})).puts.length,6);
for(const prop of ['width','height','contentType','bytes','sha256']) {
  const check=await publish({changed:'mid',changeIndex:m=>{m.charts[0].png[prop]='broken';}});
  assert.deepEqual(check.puts,[chartNames[0]+'.png'],prop);
}
assert((await publish({changed:'mid',changeIndex:m=>{m.charts[0].name='unknown';}})).puts.includes(chartNames[0]+'.png'));
assert.equal((await publish({changed:'mid',changeIndex:m=>{m.source='legacy';}})).puts.length,6);
await assert.rejects(publish({changed:'mid',failGet:true}),/不可用/);
await assert.rejects(publish({changed:'mid',failCommit:409}),/其他操作/);
await assert.rejects(publish({changed:'mid',failCommit:429}),/提交失败/);
for(const malformed of [a=>a.slice(0,5),a=>[...a.slice(0,5),a[0]],a=>a.map((i,n)=>n===1?{...i,game:{id:'wrong'}}:i)]){
  await assert.rejects(publish({malformed}),/不完整|不一致/);
  assert.equal(usage.length,0,'Invalid playlist must not call storage');
}
for(const alterReceipt of [()=>new Response('<html>login</html>'),()=>Response.json({ok:true}),s=>Response.json({...s,revision:0}),s=>Response.json({...s,charts:s.charts.slice(0,5)}),s=>Response.json({...s,charts:s.charts.map((c,i)=>i===0?{...c,png:{...c.png,sha256:'a'.repeat(64)}}:c)})])
  await assert.rejects(publish({alterReceipt}),/回执未确认/);
// Re-publishing a migrated game must preserve the owner-only source digest,
// original publication time and verified lossless version, even without Web Crypto.
const legacyCharts=[];
for(const name of chartNames) legacyCharts.push({name,png:await store.stage('synthetic','legacy',name,'png',png)});
const webp=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvD8ADAAdQiirUo/+BiOh/AAA=','base64');
legacyCharts.at(-1).webp={...await store.stage('synthetic','legacy','overview','webp',webp),
  rgbaSha256:'d8731df5a137c00fdc3a2e3d710ceb1062d138720aa603279211bba708a4a520'};
const original=await store.commit('synthetic','legacy',{expectedRevision:0,charts:legacyCharts,
  migration:{publishedAt:'2026-12-01T00:00:00Z',legacySourceSha256:'a'.repeat(64)}});
for(const crypto of [webcrypto,null]) {
  const saved=await publish({game:'legacy',crypto});
  assert.equal(saved.writes,0);
  assert.equal(saved.puts.length,crypto ? 0 : 6);
  assert.deepEqual(await store.index('synthetic','legacy'),original);
}
await assert.rejects(publish({game:'legacy',changeIndex:m=>m.revision=0}),/chart_revision_conflict/);
const webpKey=chartScope('synthetic','legacy')+'/overview/'+legacyCharts.at(-1).webp.sha256+'.webp';
const savedWebp=files.get(webpKey);files.delete(webpKey);
await assert.rejects(store.image('synthetic','legacy','overview','webp'),/chart_object_unverified/);
files.set(webpKey,savedWebp);
assert.deepEqual((await store.image('synthetic','legacy','overview','webp')).body,webp);
const update=await publish({game:'legacy',changed:'mid'});
assert.deepEqual(update.puts,['mid.png']);
const next=await store.index('synthetic','legacy');
assert.equal(next.revision,2);
assert(!next.legacySourceSha256 && !next.charts.some(c=>c.webp));
console.log('Verified synthetic chart publishing:',JSON.stringify({first,repeat,changed}));
