import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import worker,{pages} from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const site=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'site'),staged=Boolean(process.env.PKC_CANDIDATE_PUBLIC),base='https://pkc.example.invalid';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg','.woff2':'font/woff2'};
const assets={async fetch(req){const pathname=new URL(req.url).pathname;for(const file of [pathname,pathname+'.html']){const f=path.resolve(site,'.'+file);if(!f.startsWith(site+path.sep))continue;try{return new Response(await readFile(f),{headers:{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}});}catch{}}return new Response(null,{status:404});}};
const expected=['/season2027/predictions.css','/season2027/predictions.js','/season2027/official-standings.js'].sort();
const html=await readFile(path.join(site,'season2027/data.html'),'utf8');
for(const asset of expected)assert(html.includes('"' + asset + '"'),'Test expectation must follow actual data page dependencies');
assert(!html.includes('/season2027/event-status.js'),'Data page does not depend on public schedule module');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{for(const width of [390,1280]){
 const c=await browser.newContext({viewport:{width,height:850},locale:'zh-HK',serviceWorkers:'block'});
 try{
  const prefetchRequests=[];
  await c.route('**/*',async route=>{const q=route.request(),u=new URL(q.url());if(Object.values(q.headers()).some(v=>v==='prefetch'))prefetchRequests.push(u.href);if(u.origin!==base||q.method()!=='GET')return route.abort();
   if(staged){const r=await worker.fetch(new Request(u,{method:q.method(),headers:q.headers()}),{ASSETS:assets});if(q.resourceType()==='document'){assert.equal(r.status,200);assert(r.headers.has('X-PKC-Public-HTML'));}return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});}
   const f=path.resolve(site,pages[u.pathname]||u.pathname.slice(1));if(!f.startsWith(site+path.sep))return route.abort();try{return route.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
  });
  const p=await c.newPage();
  const connection=(saveData,effectiveType)=>p.evaluate(({saveData,effectiveType})=>{Object.defineProperty(navigator.connection,'saveData',{value:saveData,configurable:true});Object.defineProperty(navigator.connection,'effectiveType',{value:effectiveType,configurable:true});},{saveData,effectiveType});
  const links=()=>p.locator('head link[rel=prefetch]').evaluateAll(nodes=>nodes.map(el=>new URL(el.href).pathname).sort());
  await p.goto(base+'/season2027/history?lang=zh');await p.locator('header.site-header').waitFor();
  await connection(true,'4g');
  if(width===390)await p.locator('header .mobile-nav button').click();
  const statistics=p.locator(width===390?'header .mobile-nav':'header > nav').getByRole('link',{name:'赛事数据',exact:true});
  if(width===390)await statistics.evaluate(e=>e.setAttribute('href','/season2027/data'));
  await statistics.focus();assert.deepEqual(await links(),[],'Save-Data suppresses data warming');
  await statistics.blur();await connection(false,'2g');await statistics.focus();assert.deepEqual(await links(),[],'2G suppresses data warming');
  await statistics.blur();await connection(false,'4g');await statistics.focus();assert.deepEqual(await links(),expected,'statistics focus must warm only its actual not-yet-loaded static assets');
  assert(!prefetchRequests.some(href=>!href.startsWith(base+'/')||!/[.](js|css)$/.test(href)),'No external, HTML, private API or credential prefetch');
  // Existing aliases use the same target asset set; no new requests for repeated interest.
  await statistics.blur();await statistics.evaluate((e,href)=>e.setAttribute('href',href),width===390?'/data':'/season2027/data');await statistics.focus();assert.deepEqual(await links(),expected,'Alias focus must not duplicate already warmed static assets');
  console.log(width+'px actual statistics intent warms exact three remaining dependencies, Save-Data/2g and alias fences');
 }finally{await c.close();}
}}finally{await browser.close();}
