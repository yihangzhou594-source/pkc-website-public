import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {Readable} from 'node:stream';
const require=createRequire(import.meta.url);
let pilot=await import('../cloudflare/chart-pilot.mjs');
if(process.env.PKC_PILOT_TEST_BUNDLED==='1'){
 const {build}=require(process.env.PKC_ESBUILD_MODULE||'D:/Desktop/薄扶林王者杯/pkc-event-workbench/node_modules/esbuild');
 const bundled=await build({entryPoints:['cloudflare/chart-pilot.mjs'],bundle:true,write:false,format:'esm',platform:'browser',external:['node:*'],minify:true});
 pilot=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
}
const {chartPilot,PILOT_BYTES}=pilot;
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.PKC_PW_ROOT||'C:/Users/12113/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright')));}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkEpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBAgwFbXqxAEAAAAABJRU5ErkJggg==','base64');
const names=['top','jungle','mid','bottom','support','overview'];
const json=Buffer.from(JSON.stringify({publishedAt:'2026-12-01T00:00:00Z',images:Object.fromEntries(names.map(n=>[n,png.toString('base64')]))}));
const source=Buffer.concat([json,Buffer.alloc(PILOT_BYTES-json.length,32)]),digest=createHash('sha256').update(source).digest('hex');
const descriptor={sha256:createHash('sha256').update(png).digest('hex'),bytes:png.length,width:16,height:16,contentType:'image/png'};
let manifest={revision:0,charts:[]},sourceReads=0,puts=0,gets=0,commits=0,charges=0;
const env={PKC_CHARTS_PILOT_ALLOWED:'1',PKC_CHARTS_R2_ENABLED:'1',SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',PKC_CHARTS_QUOTA:{idFromName:x=>x,get:()=>({fetch:async()=>{charges++;return Response.json({ok:true});}})}};
const original=globalThis.fetch;
globalThis.fetch=async(url)=>{assert.match(String(url),/^https:\/\/fixture\.invalid\/storage\/v1\/object\//);sourceReads++;return new Response(source,{headers:{'Content-Length':String(PILOT_BYTES)}});};
const server=http.createServer(async(req,res)=>{try{
  const full='http://127.0.0.1:'+server.address().port+req.url;
  const data=[];for await(const c of req)data.push(c);const body=Buffer.concat(data);
  const request=new Request(full,{method:req.method,headers:req.headers,...(body.length&&{body})});
  let response;
  if(['/chart-storage-migration','/chart-storage-migration.js','/api/game-charts/v2/pilot/source'].includes(req.url))response=await chartPilot(request,env,{admin:true,gameExists:async()=>true,store:{index:async()=>manifest.revision?manifest:null}});
  else if(req.url.startsWith('/api/game-charts/v2/nb24ulp/mw7bqpj/')){
    const item=req.url.split('/').pop();if(item==='manifest'){
      if(req.method==='POST'){commits++;const b=JSON.parse(body);assert.equal(b.expectedRevision,0);assert.equal(b.migration.legacySourceSha256,digest);manifest={revision:1,source:'r2',legacySourceSha256:b.migration.legacySourceSha256,publishedAt:b.migration.publishedAt,charts:b.charts};}
      response=Response.json(manifest);
    }else if(req.method==='PUT'){puts++;assert.deepEqual(body,png);response=Response.json(descriptor);}
    else{gets++;response=new Response(png,{headers:{'Content-Type':'image/png'}});}
  }else response=new Response(null,{status:404});
  res.writeHead(response.status,Object.fromEntries(response.headers));if(response.body)Readable.fromWeb(response.body).pipe(res);else res.end();
}catch(e){res.writeHead(500);res.end(e.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({acceptDownloads:true});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',msg=>{if(msg.type()==='error'&&msg.text().includes('Content Security Policy'))errors.push(msg.text());});
 const url='http://127.0.0.1:'+server.address().port+'/chart-storage-migration';await page.goto(url);
 assert(await page.locator('#upload').isDisabled());
 const dl=page.waitForEvent('download');await page.locator('#download').click();const archive=await dl;const archivePath=await archive.path();assert.equal(createHash('sha256').update(await fs.readFile(archivePath)).digest('hex'),digest);
 await page.waitForFunction(()=>sessionStorage.getItem('pkc-chart-pilot-source-v1'));assert.equal(await page.evaluate(()=>sessionStorage.getItem('pkc-chart-pilot-source-v1')),digest);
 assert.equal(sourceReads,1);assert.equal(charges,1);
 await page.locator('#archive').setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from('wrong')});await page.locator('#confirm').check();await page.locator('#upload').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Archive size'));
 assert.equal(puts,0);
 await page.locator('#archive').setInputFiles(archivePath);assert(await page.locator('#upload').isDisabled());await page.locator('#confirm').check();const receiptEvent=page.waitForEvent('download');await page.locator('#upload').click();const receipt=await receiptEvent;await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('校验成功'));
 const saved=JSON.parse(await fs.readFile(await receipt.path(),'utf8'));assert.equal(saved.legacySourceSha256,digest);assert.equal(saved.charts.length,6);assert.deepEqual([puts,gets,commits,sourceReads],[6,6,1,1]);
 await page.reload();assert(await page.locator('#download').isDisabled());await page.locator('#archive').setInputFiles(archivePath);await page.locator('#confirm').check();const receipt2=page.waitForEvent('download');await page.locator('#upload').click();await receipt2;await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('校验成功'));assert.deepEqual([puts,gets,commits,sourceReads],[6,12,1,1]);assert.deepEqual(errors,[]);
 console.log('Actual Edge pilot: script and CSP; original Blob download and reselect; wrong file rejected; exact receipt; sessionStorage resume without second download; verified');
}finally{await browser.close();await new Promise(r=>server.close(r));globalThis.fetch=original;}
