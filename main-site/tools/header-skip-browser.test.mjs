import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import worker,{pages} from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const stage=process.env.PKC_CANDIDATE_PUBLIC;
const base='https://pkc.example.invalid',site=path.resolve(stage||process.env.PKC_SKIP_TEST_SITE_ROOT||'site');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg','.woff2':'font/woff2'};
const assets={async fetch(req){const pathname=new URL(req.url).pathname;for(const file of [pathname,pathname+'.html']){const f=path.resolve(site,'.'+file);if(!f.startsWith(site+path.sep))continue;try{return new Response(await readFile(f),{headers:{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}});}catch{}}return new Response(null,{status:404});}};
const synthetic=(main='')=>`<!doctype html><html lang="zh-HK"><head><meta charset="utf-8"><script src="/pkc-language.js"></script><link rel="stylesheet" href="/pkc-header.css"><script defer src="/pkc-header.js"></script></head><body><header class="site-header pkc-static-header"><a class="brand" href="/">Home</a></header>${main}</body></html>`;
const routes=['/','/season2027/schedule','/season2027/rules','/season2027/history','/predictions','/data','/points-shop.html'];
const browser=await chromium.launch({channel:'msedge',headless:true});
try{for(const width of [390,1280])for(const lang of ['zh','en']){
 const context=await browser.newContext({viewport:{width,height:850},locale:lang==='en'?'en-US':'zh-HK',serviceWorkers:'block'});
 await context.addInitScript(lang=>{localStorage.setItem('hoks-language',lang);},lang);
 await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!==base||route.request().method()!=='GET')return route.abort();
  if(u.pathname==='/fixture-no-main')return route.fulfill({body:synthetic(),contentType:mime['.html']});
  if(u.pathname==='/fixture-collision')return route.fulfill({body:synthetic('<div id="pkc-main-content">Existing ID</div><main><h1>Content</h1><button>Action</button></main>'),contentType:mime['.html']});
  if(stage){const q=route.request(),r=await worker.fetch(new Request(u,{method:q.method(),headers:q.headers()}),{ASSETS:assets});if(q.resourceType()==='document'&&Object.hasOwn(pages,u.pathname)){assert.equal(r.status,200);assert(r.headers.has('X-PKC-Public-HTML'));}return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});}
  const f=path.resolve(site,pages[u.pathname]||u.pathname.slice(1));if(!f.startsWith(site+path.sep))return route.abort();try{return route.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const p=await context.newPage();
 for(const route of [...routes,'/fixture-collision']){
  await p.goto(base+route+'?lang='+lang);const skip=p.getByRole('link',{name:lang==='en'?'Skip to main content':'跳至正文',exact:true});
  await skip.waitFor({state:'attached',timeout:5000});assert.equal(await skip.count(),1,route+' one skip link');
  const before=await p.locator('header.site-header').evaluate(e=>{const r=e.getBoundingClientRect(),s=e.querySelector('[data-pkc-skip-link]').getBoundingClientRect();return{header:[r.x,r.y,r.width,r.height],skip:s.width};});
  assert(before.skip<=2,route+' skip control visually hidden until keyboard focus');
  await p.keyboard.press('Tab');assert(await skip.evaluate(e=>document.activeElement===e&&e.matches(':focus-visible')),route+' skip is first tab stop');
  const visible=await skip.boundingBox();assert(visible.width>=44&&visible.height>=44,route+' focus reveals a usable 44px control: '+JSON.stringify(visible));
  const href=await skip.getAttribute('href');const id=decodeURIComponent(href.slice(1));
  assert.equal(await p.evaluate(id=>document.getElementById(id)===document.querySelector('main')&&document.querySelectorAll('[id]').length>=1,id),true,route+' unique main target');
  assert.equal(await p.evaluate(id=>[...document.querySelectorAll('[id]')].filter(e=>e.id===id).length,id),1,route+' no ID collision');
  await p.keyboard.press('Enter');assert(await p.locator('main').evaluate(e=>document.activeElement===e),route+' actual keyboard focus moves to main');
  assert.equal(new URL(p.url()).pathname,route);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const after=await p.locator('header.site-header').evaluate(e=>{const r=e.getBoundingClientRect();return[r.x,r.y,r.width,r.height]});assert.deepEqual(after,before.header,route+' no geometry reflow');
 }
 await p.goto(base+'/fixture-no-main?lang='+lang);await p.waitForTimeout(150);assert.equal(await p.locator('[data-pkc-skip-link]').count(),0,'no main target means no dead control');
 await p.keyboard.press('Tab');assert(await p.locator('header .brand').evaluate(e=>document.activeElement===e),'existing first tab preserved without main');
 console.log(width+'px '+lang+': actual keyboard skip 7 public pages, collision and no-target fallback');await context.close();
}}finally{await browser.close();}
