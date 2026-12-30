// Edge/Playwright: dark director sidebar on the real console shell, production-like lite projection.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {launchBrowser,seedContextFixture,startTestServer} from './browser-test-fixture.mjs';
import {projectLiteSnapshot,LITE_UI_STYLE,LITE_SHORTCUT_GUARD,LITE_UI_NOTE} from '../lib/live-lite-mode.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const out=process.env.PKC_SCREENSHOTS||'docs/sidebar-20261228/screenshots';
await fs.mkdir(out,{recursive:true});
const data=await fs.mkdtemp(path.join(os.tmpdir(),'pkc-live-sidebar-'));
let browser,server;
try{
 await seedContextFixture(data);
 server=await startTestServer(data,{PKC_LIVE_LITE_MODE:'1'});
 const api=server.url;
 browser=await chromium.launch({channel:'msedge',headless:true});
 const errors=[];
 async function openPage(width){
  const page=await browser.newPage({viewport:{width,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(api+'/')?r.continue():r.abort());
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(!(u.pathname==='/director'||u.pathname==='/'))return r.fallback();
   const response=await r.fetch();
   let html=await response.text();
   html=html.replace('</head>',LITE_UI_STYLE+LITE_SHORTCUT_GUARD+'</head>')
    .replace('<section class="wk-pane" id="pane-director">','<section class="wk-pane" id="pane-director">'+LITE_UI_NOTE)
    .replace(/<button class="wk-item" data-view="(?:bp|spotlight)"[^>]*>/g,m=>m.replace(/>$/,' hidden inert>'));
   await r.fulfill({response,body:html});
  });
  async function projected(r){
   const response=await r.fetch();const json=await response.json();
   await r.fulfill({response,json:json.scenes&&json.preview?projectLiteSnapshot(json):json});
  }
  await page.route('**/api/director/state',projected);
  await page.route('**/api/director/scene',projected);
  for(const route of ['**/api/director/stream','**/api/obs/stream']){
   await page.route(route,async r=>{
    const state=projectLiteSnapshot(await (await fetch(api+'/api/director/state')).json());
    await r.fulfill({headers:{'Content-Type':'text/event-stream'},body:'event: hello\ndata: '+JSON.stringify(state)+'\n\n'});
   });
  }
  await page.goto(api+'/director',{waitUntil:'load'});
  await page.waitForFunction(()=>window.__pkDirectorReady);
  return page;
 }
 const caps=()=>page=>page.locator('#wkRail .wk-cap').evaluateAll(els=>els.map(e=>e.textContent.trim()));
 for(const width of [1280,1440,768,390]){
  const page=await openPage(width);
  try{
   assert.deepEqual(await caps()(page),['总览','导播','数据与赛果','资料','内容与输出'],width+' groups');
   const toggle=page.locator('#wkNavToggle');
   assert.equal(await toggle.isVisible(),true,'toggle visible at '+width);
   assert.equal(await page.locator('[data-view="bp"]').getAttribute('aria-hidden'),null);
   assert.equal(await page.locator('[data-view="bp"]').evaluate(el=>el.hidden&&el.inert),true);
   assert.equal(await page.locator('[data-view="spotlight"]').evaluate(el=>el.hidden&&el.inert),true);
   assert.equal(await page.getByRole('navigation').getByRole('button',{name:'BP 操作台',exact:true}).count(),0);
   assert.equal(await page.getByRole('navigation').getByRole('button',{name:'宣传轮播',exact:true}).count(),0);
   assert.equal(await page.locator('#wkRail').getAttribute('aria-label'),'导播侧栏');
   const badItems=await page.locator('#wkRail .wk-item').evaluateAll(els=>els.filter(el=>!el.hidden&&!(el.getAttribute('aria-label')&&el.querySelector('.wk-ico svg'))).map(el=>({view:el.dataset.view,label:el.getAttribute('aria-label'),svg:!!el.querySelector('.wk-ico svg'),text:el.textContent})));
   assert.equal(badItems.length,0,'thin icons + accessible names '+JSON.stringify(badItems));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no overflow '+width);

   if(width>=1280){
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.match(await toggle.getAttribute('aria-label'),/收起侧栏导航/);
    const expandedW=await page.locator('#wkRail').evaluate(el=>el.getBoundingClientRect().width);
    assert(expandedW>=220&&expandedW<=245,'expanded live rail '+expandedW);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.match(await toggle.getAttribute('aria-label'),/展开侧栏导航/);
    assert.equal(await page.locator('.wk-shell').evaluate(el=>el.classList.contains('nav-collapsed')),true);
    const collapsedW=await page.locator('#wkRail').evaluate(el=>el.getBoundingClientRect().width);
    assert(collapsedW>=60&&collapsedW<=76,'collapsed live rail '+collapsedW);
    const nameBtn=page.getByRole('navigation').getByRole('button',{name:'导播台',exact:true});
    assert.equal(await nameBtn.isVisible(),true,'collapsed item keeps accessible name');
    await page.screenshot({path:path.join(out,`live-sidebar-${width}-collapsed.png`)});
    await nameBtn.click();
    await page.waitForFunction(()=>window.__wkView==='director');
    await page.reload();await page.waitForFunction(()=>window.__pkDirectorReady);
    assert.equal(await page.locator('#wkNavToggle').getAttribute('aria-expanded'),'false','desktop collapse persists');
    await page.locator('#wkNavToggle').click();
    assert.equal(await page.locator('#wkNavToggle').getAttribute('aria-expanded'),'true');
   }else if(width===768){
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    const compactW=await page.locator('#wkRail').evaluate(el=>el.getBoundingClientRect().width);
    assert(compactW>=66&&compactW<=80,'tablet icon rail '+compactW);
    assert.equal(await page.locator('#wkRail').evaluate(el=>el.inert),false,'tablet rail not inert');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await page.waitForFunction(()=>document.querySelector('.wk-shell').classList.contains('nav-expanded'));
    assert(await page.locator('#wkRail').evaluate(el=>el.getBoundingClientRect().width>=220));
    await page.screenshot({path:path.join(out,`live-sidebar-${width}-nav.png`)});
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('.wk-shell').classList.contains('nav-expanded'));
    assert.equal(await page.locator('#wkNavToggle').getAttribute('aria-expanded'),'false');
   }else{
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('#wkRail').evaluate(el=>el.inert),true);
    await toggle.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('.wk-shell').classList.contains('nav-expanded'));
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await page.waitForFunction(()=>{const r=document.querySelector('#wkRail').getBoundingClientRect();return r.left>=0&&r.width>=230&&getComputedStyle(document.querySelector('#wkRail')).visibility==='visible'});
    await page.screenshot({path:path.join(out,`live-sidebar-${width}-nav.png`)});
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('.wk-shell').classList.contains('nav-expanded'));
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'wkNavToggle','Escape returns focus to toggle');
    await toggle.click();
    await page.waitForFunction(()=>document.querySelector('.wk-shell').classList.contains('nav-expanded'));
   }
   // Real navigation: director is reachable quickly, active state and drawer closing stay in sync.
   if(width<=768){
    if(await page.locator('#wkNavToggle').getAttribute('aria-expanded')==='false')await page.locator('#wkNavToggle').click();
   }
   await page.getByRole('navigation').getByRole('button',{name:'导播台',exact:true}).click();
   await page.waitForFunction(()=>window.__wkView==='director');
   assert.equal(await page.locator('#wkRail .wk-item[data-view="director"]').getAttribute('aria-current'),'page');
   assert.equal(await page.locator('#wkRail .wk-item[data-view="overview"]').getAttribute('aria-current'),null);
   assert.equal(await page.locator('#pane-overview').evaluate(el=>getComputedStyle(el).visibility),'hidden','old pane must be hidden immediately; no crossfade ghost');
   assert.equal(await page.locator('#pane-director').evaluate(el=>getComputedStyle(el).transitionDuration),'0s','direct workspace switch');
   if(width<=768){assert.equal(await page.locator('#wkNavToggle').getAttribute('aria-expanded'),'false','navigation closes compact rail/drawer');await page.waitForTimeout(260);if(width===390)await page.waitForFunction(()=>getComputedStyle(document.querySelector('#wkRail')).visibility==='hidden');}
   await page.screenshot({path:path.join(out,`live-sidebar-${width}-director.png`)});
   if(width<=768){
    const t0=Date.now();
    await page.locator('#wkNavToggle').click();
    await page.getByRole('navigation').getByRole('button',{name:'导播台',exact:true}).click();
    await page.waitForFunction(()=>window.__wkView==='director');
    assert(Date.now()-t0<2000,'director quick switch');
   }else{
    await page.getByRole('navigation').getByRole('button',{name:'导播台',exact:true}).click();
    await page.waitForFunction(()=>window.__wkView==='director');
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no overflow after nav '+width);
  }finally{await page.close()}
 }
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('Live Edge sidebar 390/768/1280/1440: lite-mode hidden BP/spotlight, grouped real modules, active state, desktop collapse/persist, tablet rail, mobile drawer + Escape focus, director switch, no overflow passed');
}finally{
 if(browser)await browser.close();
 if(server)await server.stop();
 await fs.rm(data,{recursive:true,force:true});
}
