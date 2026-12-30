import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chartPilot,PILOT_BYTES,PILOT_SERIES,PILOT_GAME} from '../cloudflare/chart-pilot.mjs';
import {hashBytes,preparePilotArchive,migratePilotArchive,pilotBrowserScript} from '../cloudflare/chart-pilot-browser.mjs';
import {CHART_QUOTA,reserveChartQuota} from '../lib/chart-quota.mjs';
import {createLiveChartStorage} from '../lib/chart-r2-storage.mjs';
import vm from 'node:vm';
const png='iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkEpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBAgwFbXqxAEAAAAABJRU5ErkJggg==';
const names=['top','jungle','mid','bottom','support','overview'];
const src=new Blob([JSON.stringify({publishedAt:'2026-12-01T00:00:00Z',images:Object.fromEntries(names.map(n=>[n,png]))})]);
const digest=await hashBytes(await src.arrayBuffer());
const prepared=await preparePilotArchive(src,src.size,digest);assert.equal(prepared.images.length,6);
await assert.rejects(preparePilotArchive(src,src.size,'0'.repeat(64)),/SHA-256/);
new vm.Script(pilotBrowserScript());
let current={revision:0,charts:[]},puts=0,gets=0,commits=0;
const req=async(path,opt)=>{const name=path.split('/').pop();if(name==='manifest'){
  if(opt.method==='POST'){commits++;const b=JSON.parse(opt.body);assert.equal(b.expectedRevision,0);current={source:'r2',revision:1,legacySourceSha256:b.migration.legacySourceSha256,publishedAt:b.migration.publishedAt,charts:b.charts};}
  return Response.json(current);
}const i=prepared.images.find(i=>i.name+'.png'===name);if(opt.method==='PUT'){puts++;assert.equal(await hashBytes(await opt.body.arrayBuffer()),i.descriptor.sha256);return Response.json(i.descriptor);}gets++;return new Response(i.blob,{headers:{'Content-Type':'image/png'}});};
const receipt=await migratePilotArchive(prepared,'/test',req);assert.equal(receipt.verified,true);assert.equal(puts,6);assert.equal(gets,6);assert.equal(commits,1);
await migratePilotArchive(prepared,'/test',req);assert.equal(puts,6);assert.equal(gets,12);assert.equal(commits,1);
current.legacySourceSha256='0'.repeat(64);await assert.rejects(migratePilotArchive(prepared,'/test',req),/Different published manifest/);assert.equal(puts,6);
let read=0,quotaCalls=0,manifestReads=0,gameChecks=0;
const env={PKC_CHARTS_PILOT_ALLOWED:'1',PKC_CHARTS_R2_ENABLED:'1',SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',PKC_CHARTS_QUOTA:{idFromName:x=>x,get:()=>({fetch:async r=>{const b=await r.json();assert.equal(b.legacyPilotRead,1);quotaCalls++;return Response.json({ok:true});}})}};
const store={index:async(s,g,o)=>{assert.equal(s,PILOT_SERIES);assert.equal(g,PILOT_GAME);assert.equal(o.allowLegacy,false);manifestReads++;return null;}};
const gameExists=async(e,s,g)=>{assert.equal(s,PILOT_SERIES);assert.equal(g,PILOT_GAME);gameChecks++;return true;};
const call=(path,opt={},admin=true)=>chartPilot(new Request('https://live.pkc.example.invalid'+path,opt),env,{admin,store,gameExists});
const original=globalThis.fetch;
try{globalThis.fetch=async(url,opt)=>{read++;const key=createHash('sha256').update(JSON.stringify([PILOT_SERIES,PILOT_GAME])).digest('hex')+'.json';assert.equal(url,'https://fixture.invalid/storage/v1/object/pkc-game-charts/'+key);assert.equal(opt.redirect,'manual');return new Response(new Uint8Array(PILOT_BYTES),{headers:{'Content-Length':String(PILOT_BYTES)}});};
assert.equal((await call('/chart-storage-migration',{},false)).status,403);assert.equal((await call('/chart-storage-migration.js',{},false)).status,403);
assert.equal((await call('/chart-storage-migration')).status,200);assert.equal((await call('/chart-storage-migration.js')).status,200);
const endpoint='/api/game-charts/v2/pilot/source';
assert.equal((await call(endpoint,{method:'POST'})).status,403);assert.equal(read,0);assert.equal(quotaCalls,0);assert.equal(gameChecks,0);
const opt={method:'POST',headers:{Origin:'https://live.pkc.example.invalid'}};
const r=await call(endpoint,opt);assert.equal(r.status,200);assert.equal((await r.arrayBuffer()).byteLength,PILOT_BYTES);assert.equal(read,1);assert.equal(quotaCalls,1);assert.equal(manifestReads,1);
store.index=async()=>({revision:1});assert.equal((await call(endpoint,opt)).status,409);assert.equal(read,1);
store.index=async()=>{throw Object.assign(Error('quota'),{status:429});};assert.equal((await call(endpoint,opt)).status,429);assert.equal(read,1);
const noFallback=createLiveChartStorage({enabled:true,bucket:{get:async()=>{throw Error('unexpected R2');}},legacy:{read:async()=>{throw Error('unexpected legacy');}},quota:{reserve:async()=>{throw Object.assign(Error('quota'),{status:429});}}});
await assert.rejects(noFallback.index('a','b'),/quota/);await assert.rejects(noFallback.image('a','b','top'),/quota/);
store.index=async()=>null;
for(const redirected of [false,true]){
 let requests=0,cancelled=0;
 globalThis.fetch=async(url,init)=>{requests++;assert.equal(new URL(url).origin,'https://fixture.invalid');assert.equal(init.redirect,'manual');const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1]));},cancel(){cancelled++;}});const response=new Response(body,{status:redirected?200:302,headers:{Location:'https://redirect.invalid/secret','Content-Length':String(PILOT_BYTES)}});if(redirected)Object.defineProperty(response,'redirected',{value:true});return response;};
 const denied=await call(endpoint,opt);assert.equal(denied.status,503);assert.deepEqual(await denied.json(),{error:'source_unavailable'});assert.equal(requests,1);assert.equal(cancelled,1);
}
env.PKC_CHARTS_PILOT_ALLOWED='0';assert.equal((await call(endpoint,opt)).status,403);assert.equal(read,1);
}finally{globalThis.fetch=original;}
const old={version:1,status:'active',month:'2026-12',day:'2026-12-26',storedBytes:100,classA:5,classB:5,dailyCalls:5};
let quota=old;for(let n=0;n<CHART_QUOTA.legacyPilotReads;n++)quota=reserveChartQuota(quota,{calls:1,legacyPilotRead:1},new Date('2026-12-26T00:00:00Z'));
assert.equal(quota.legacyPilotReads,3);assert.throws(()=>reserveChartQuota(quota,{calls:1,legacyPilotRead:1},new Date('2027-01-01T00:00:00Z')),/chart_quota_exhausted/);
assert.equal(reserveChartQuota(quota,{classB:1},new Date('2027-01-01T00:00:00Z')).classB,1);
console.log('Browser pilot archive checksum, no overwrite, exact source, owner/origin gate and quota no fallback: pass');
