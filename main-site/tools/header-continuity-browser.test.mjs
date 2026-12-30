import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://pkc.example.invalid';
const routes={'/':'index.html','/login':'login.html','/register':'season2027/my-registration.html','/season2027/registration':'season2027/registration.html','/schedule':'season2027/schedule.html','/rules':'season2027/rules.html','/history':'season2027/history.html','/predictions':'season2027/predictions.html','/data':'season2027/data.html','/points-shop.html':'points-shop.html','/season2027/autumn-2026':'season2027/autumn-2026.html','/history/2025-autumn':'history/2025-autumn.html','/history/2026-spring':'history/2026-spring.html','/privacy':'privacy.html','/terms':'terms.html','/season2027/my-registration':'season2027/my-registration.html'};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml','.jpg':'image/jpeg','.txt':'text/plain'};
const canonical={'/season2027/my-registration':'/register','/season2027/registration':'/register','/season2027/schedule':'/schedule','/season2027/rules':'/rules','/season2027/history':'/history','/season2027/data':'/data','/season2027/predictions':'/predictions'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1210,1280,1440,1920]){
  const context=await browser.newContext({viewport:{width,height:850},locale:'en-US',reducedMotion:'no-preference'});
  const requests=[];
  await context.route('**/*',async handler=>{
   const req=handler.request(),u=new URL(req.url());
   if(u.origin!==origin||!['GET','HEAD'].includes(req.method()))return handler.abort();
   requests.push(u.pathname);
   const file=routes[u.pathname]||routes[canonical[u.pathname]||u.pathname]||u.pathname.slice(1);
   const base=path.resolve('main-site/site'),filename=path.resolve(base,file);
   if(!filename.startsWith(base+path.sep))return handler.abort();
   try{return handler.fulfill({body:await readFile(filename),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return handler.fulfill({status:404});}
  });
  await context.addInitScript(()=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic',refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'00000000-0000-4000-8000-000000000001',is_anonymous:false}}));window.__pkcNativeTransition=false;window.addEventListener('pagereveal',event=>{window.__pkcNativeTransition=Boolean(event.viewTransition);});});
  const p=await context.newPage();
  let baseline;
  for(const lang of ['zh','en']){
   for(const route of Object.keys(routes)){
    await p.goto(origin+route+'?lang='+lang);
    await p.waitForFunction(()=>document.querySelector('header.site-header nav a[href="/points-shop.html"]')&&document.querySelector('header.site-header .pkc-oa-entry'));
    await p.evaluate(()=>document.fonts.ready); await p.waitForTimeout(180);
    const h=await p.locator('header.site-header').evaluate(e=>{
     const rect=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round);};
     const nav=e.querySelector('nav');
     const items=[...nav.children];
     const active=nav.querySelector(':scope > a[aria-current="page"], .pkc-current-group > button');
     const section=el=>el.matches('a')?new URL(el.href).pathname:'group';
     // A fixed element box can remain stable while glyphs spill into its neighbours.
     const textViolations=[];
     if(nav.getBoundingClientRect().width){
      const visible=items.map(el=>el.matches('a')?el:el.querySelector('button'));
      const navBox=nav.getBoundingClientRect(),brandBox=e.querySelector('.brand').getBoundingClientRect(),actionsBox=e.querySelector('.header-actions').getBoundingClientRect();
      if(brandBox.right>navBox.left+1||navBox.right>actionsBox.left+1)textViolations.push('navigation overlaps brand/actions');
      for(const item of visible){
       const b=item.getBoundingClientRect(),walker=document.createTreeWalker(item,NodeFilter.SHOW_TEXT);
       while(walker.nextNode()){const n=walker.currentNode;if(!n.textContent.trim())continue;const range=document.createRange();range.selectNodeContents(n);
        for(const r of range.getClientRects())if(r.width>0&&(r.left<b.left+1||r.right>b.right-1||r.top<b.top||r.bottom>b.bottom))textViolations.push(item.textContent.trim()+': '+[r.left,b.left,r.right,b.right].map(Math.round).join('/'));
       }
      }
     }
     return {layout:[rect(e),rect(e.querySelector('.brand img')),rect(e.querySelector('.header-actions')),...items.map(rect)],paths:items.map(section),oa:e.querySelectorAll('.pkc-oa-entry').length,overflow:document.documentElement.scrollWidth>innerWidth,
       active:active?{background:getComputedStyle(active).backgroundImage,after:getComputedStyle(active,'::after').content}:null,
       groupAfter:getComputedStyle(e.querySelector('.nav-dropdown'),'::after').content,
       textViolations,transition:getComputedStyle(e).viewTransitionName};
    });
    assert.deepEqual(h.paths.map(x=>canonical[x]||x),['/','/register','group','/predictions','/data','/points-shop.html','/history'],route+' order');
    assert.equal(h.oa,1,route+' duplicate OA');
    assert.equal(h.overflow,false,route+' viewport '+width);
    assert.deepEqual(h.textViolations,[],route+' '+lang+' '+width+' text stays inside each item');
    if(width>1200&&!['/login','/privacy','/terms'].includes(route)){
     assert.ok(h.active?.background.includes('linear-gradient'),route+' active underline');
     assert.equal(h.active.after,'none');assert.equal(h.groupAfter,'none');
    }
    if(!baseline)baseline=h.layout;
    assert.deepEqual(h.layout,baseline,route+' '+lang+' '+width+' geometry');
    if(width===390){
     const button=p.locator('.mobile-nav > button');await button.click();
     const menu=p.locator('.mobile-nav > div a');const links=await menu.evaluateAll(els=>els.map(e=>new URL(e.href).pathname));
     assert.deepEqual(links.map(x=>canonical[x]||x),['/','/register','/schedule','/rules','/predictions','/data','/points-shop.html','/history'],route+' mobile order');
     await button.click();
    }
    await p.evaluate(()=>scrollTo(0,Math.min(300,document.documentElement.scrollHeight-innerHeight)));
    assert.equal(await p.locator('header.site-header').evaluate(e=>Math.round(e.getBoundingClientRect().y)),0);
   }
  }
  // The links remain real navigation, including repeat back/forward visits.
  await p.goto(origin+'/points-shop.html?lang=en');await p.waitForTimeout(500);
  if(width===390)await p.locator('.mobile-nav > button').click();
  const link=p.locator('header a[href="/register"],header a[href="/season2027/my-registration"]').filter({visible:true}).first();
  await link.click();
  await p.waitForURL(u=>canonical[u.pathname]==='/register'||u.pathname==='/register');
  await p.locator('main').waitFor({timeout:5000});
  const timing=await p.evaluate(()=>({documentReadyMs:Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd||0),nativeTransition:window.__pkcNativeTransition}));
  assert.equal(await p.locator('head link[rel=prefetch]').evaluateAll(els=>els.every(el=>new URL(el.href).origin===location.origin&&/\.(js|css)$/.test(new URL(el.href).pathname))),true);
  await p.goBack();await p.waitForURL(u=>u.pathname==='/points-shop.html');
  console.log(width+'px: 30 route/language checks; full header geometry, matching nav order, single underline, scroll, normal navigation/back.',timing);
  await context.close();
 }
}finally{await browser.close();}
