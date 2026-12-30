import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import worker from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'site');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.txt':'text/plain','.json':'application/json'};
const origin='https://pkc.example.invalid';
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addInitScript(()=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic',refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'00000000-0000-4000-8000-000000000001',is_anonymous:false}}))});
 const assets={async fetch(request){
  const url=new URL(request.url),base=url.pathname==='/'?'/index.html':url.pathname;
  for(const name of [base,base+'.html']){
   const file=path.resolve(root,'.'+name);
   if(!file.startsWith(root+path.sep))return new Response('',{status:404});
   try{return new Response(request.method==='HEAD'?null:await readFile(file),{headers:{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}});}catch{}
  }
  return new Response('',{status:404});
 }};
 const networkErrors=[],pageErrors=[];
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin){
   if(url.origin==='https://frame-test.invalid')return route.fulfill({status:200,contentType:'text/html',body:'<iframe src="https://pkc.example.invalid/login"></iframe>'});
   if(url.origin==='https://oa.pkc.example.invalid'&&url.pathname==='/api/predictions/public')return route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':origin},json:{id:'2027-spring',schedule_public:false,archived:false,server_time:new Date().toISOString(),matches:[]}});
   return route.abort();
  }
  const response=await worker.fetch(new Request(url,{method:req.method(),headers:req.headers()}),{ASSETS:assets});
  if(response.status>=400)networkErrors.push({path:url.pathname,status:response.status});
  return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
 });
 const page=await context.newPage();page.on('pageerror',e=>pageErrors.push(e.message.slice(0,120)));
 const initial=await page.goto(origin+'/');assert.equal(initial.headers()['x-content-type-options'],'nosniff');assert.match(initial.headers()['content-security-policy'],/frame-ancestors 'none'/);assert.equal(initial.headers()['referrer-policy'],'strict-origin-when-cross-origin');await page.locator('header nav').waitFor();
 // Wait for the actual client startup and its dynamic navigation.
 await page.waitForTimeout(750);
 const prediction=page.locator('header nav a[href="/predictions"],header nav a[href="/season2027/predictions"]').first();
 await prediction.click();
 await page.locator('[data-spring-predictions]').waitFor({timeout:8000});
 assert.equal(new URL(page.url()).pathname,'/predictions');
 await page.locator('header nav a[href="/data"]').click();
 try{await page.locator('[data-spring-charts]').waitFor({timeout:6000});}catch(e){console.log('navigation diagnostic',page.url(),await page.title(),pageErrors,networkErrors.slice(0,15));throw e;}
 assert.equal(new URL(page.url()).pathname,'/data');
 const journey=[
  ['/register','/season2027/my-registration'],['/schedule','/season2027/schedule'],
  ['/rules','/season2027/rules'],['/history','/season2027/history'],['/','/'],
  ['/login','/login']
 ];
 for(const [href,to] of journey){
  if(['/schedule','/rules'].includes(href))await page.locator('header .nav-dropdown > button').hover();
  const target=page.locator(`header a[href="${href}"],header a[href="${to}"]`).filter({visible:true}).first();
  await target.click();await page.waitForURL(url=>url.pathname===to,{timeout:8000});
  await page.locator('header').first().waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'horizontal overflow '+to);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('header.site-header>nav>a,header.site-header .nav-dropdown>button')].every(e=>getComputedStyle(e).whiteSpace==='nowrap')),true,'desktop navigation labels cannot wrap '+to);
 }
 // Only the synthetic worker intercepted by this browser is used.
 assert(!networkErrors.some(e=>e.path.includes('__next._tree.txt')),'hybrid static routes must not trigger Next RSC prefetch');
 // An arbitrary external site must not frame the public account/login page.
 const messages=[];page.on('console',m=>messages.push(m.text()));
 await page.goto('https://frame-test.invalid');
 await page.waitForFunction(()=>document.querySelector('iframe')!==null);
 await page.waitForTimeout(500);
 assert(messages.some(m=>m.includes('frame-ancestors')||m.includes('X-Frame-Options')),'actual Edge must reject external framing');
 console.log('Actual candidate navigation:',journey.map(x=>x[1]).join(' → '), 'page errors',pageErrors,'first failed requests',networkErrors.slice(0,10));
}finally{await browser.close();}
