// playwright browser smoke; run separately from fast Node regression.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {launchBrowser,seedContextFixture,startTestServer} from './browser-test-fixture.mjs';
import {projectLiteSnapshot,LITE_UI_STYLE,LITE_SHORTCUT_GUARD,LITE_UI_NOTE} from '../lib/live-lite-mode.mjs';
const data = await fs.mkdtemp(path.join(os.tmpdir(),'pkc-lite-ui-'));
let browser,server;
try{
  await seedContextFixture(data);
  server=await startTestServer(data);
  const api=server.url;
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1360,height:850}});
  await page.route('**/*',r=>r.request().url().startsWith(api+'/')?r.continue():r.abort());
  const errors=[];
  const retired=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{ if(/\/api\/director\/(?:bp|spotlight)(?:\/|$)/.test(r.url())) retired.push(r.url()); });
  // Actual legacy console HTML/JS, with the same server-side projection and
  // exact Lite CSS+shortcut guard as Worker HTMLRewriter. No network to production.
  await page.route(api+'/director',async r=>{
    const response=await r.fetch();
    const html=(await response.text()).replace('</head>',LITE_UI_STYLE+LITE_SHORTCUT_GUARD+'</head>').replace('<section class="wk-pane" id="pane-director">','<section class="wk-pane" id="pane-director">'+LITE_UI_NOTE);
    await r.fulfill({response,body:html});
  });
  async function projectedResponse(r){
    const response=await r.fetch();
    const json=await response.json();
    await r.fulfill({response,json:json.scenes&&json.preview ? projectLiteSnapshot(json):json});
  }
  await page.route('**/api/director/state',projectedResponse);
  await page.route('**/api/director/scene',projectedResponse);
  await page.route('**/api/director/stream',async r=>{
    const state=projectLiteSnapshot(await (await fetch(api+'/api/director/state')).json());
    await r.fulfill({headers:{'Content-Type':'text/event-stream'},body:'event: hello\ndata: '+JSON.stringify(state)+'\n\n'});
  });
  await page.route('**/api/obs/stream',async r=>{
    const state=projectLiteSnapshot(await (await fetch(api+'/api/director/state')).json());
    await r.fulfill({headers:{'Content-Type':'text/event-stream'},body:'event: hello\ndata: '+JSON.stringify(state)+'\n\n'});
  });
  await page.goto(api+'/director',{waitUntil:'load'});
  await page.waitForFunction(()=>window.__pkDirectorReady);
  assert.equal(await page.locator('[data-view="bp"]').isVisible(),false);
  assert.equal(await page.locator('[data-view="spotlight"]').isVisible(),false);
  assert.equal(await page.locator('[data-scene="bp"]').count(),0);
  assert.equal(await page.locator('[data-scene="spotlight"]').count(),0);
  assert.equal(await page.locator('[data-scene="commentary"]').isVisible(),true);
  assert.equal(await page.locator('[data-scene="chart"]').isVisible(),true);
  await page.locator('[data-scene="commentary"]').click();
  await page.locator('body').click({position:{x:8,y:8}});
  await page.keyboard.press('3');
  await page.waitForTimeout(500);
  assert.equal(retired.length,0,'retired shortcut must not make BP/spotlight request');
  // The candidate UI and actual Node API share the version guard. A second
  // operator switches preview after the first presses Push, before delivery.
  let delayed,release;
  const held=new Promise(resolve=>release=resolve);
  await page.route('**/api/director/push',async r=>{delayed=r;await held;await r.continue();});
  const pushButton=page.locator('#btnPush');
  await pushButton.click();
  await page.waitForFunction(()=>document.querySelector('#btnPush').disabled);
  for(let i=0;i<100&&!delayed;i++)await new Promise(r=>setTimeout(r,20));
  assert(delayed,'push request captured');
  const initial=JSON.parse(delayed.request().postData());
  assert.equal(typeof initial.expected,'string');
  const changed=await fetch(api+'/api/director/scene',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'bracket'})});
  assert.equal(changed.status,200);
  const rejected=page.waitForResponse(r=>r.url().endsWith('/api/director/push'));
  release();assert.equal((await rejected).status(),409);
  const untouched=await (await fetch(api+'/api/director/state')).json();
  assert.equal(untouched.onAir.scene,'blank');
  await page.unroute('**/api/director/push');
  await page.waitForFunction(()=>!document.querySelector('#btnPush').disabled);
  const selected=page.waitForResponse(r=>r.url().endsWith('/api/director/scene'));
  await page.locator('[data-scene="bracket"]').click();
  await selected;
  const accepted=page.waitForResponse(r=>r.url().endsWith('/api/director/push'));
  await pushButton.click();
  const acceptedResponse=await accepted;assert.equal(acceptedResponse.status(),200,await acceptedResponse.text());
  const actual=await (await fetch(api+'/api/director/state')).json();
  assert.equal(actual.onAir.scene,'bracket');

  async function checkSiteLinks() {
    for (const [name,href] of [['赛事官网','https://pkc.example.invalid/'],['赛事 OA','https://oa.pkc.example.invalid/']]) {
      const link=page.getByRole('link',{name,exact:true});
      assert(await link.isVisible(),name);
      assert.equal(await link.getAttribute('href'),href);
      assert.match(await link.getAttribute('rel'),/noreferrer/);
      await link.focus();
      assert(await link.evaluate(a => document.activeElement===a && a.clientWidth>=24 && a.clientHeight>=24));
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await checkSiteLinks();
  await page.setViewportSize({width:375,height:812});
  await page.locator('#wkNavToggle').click();
  await checkSiteLinks();
  // Serve the same login document the production Worker sends to guests.
  await page.route(api+'/login',r=>r.fulfill({contentType:'text/html',path:'director/login.html'}));
  await page.goto(api+'/login');
  await checkSiteLinks();
  await page.setViewportSize({width:1360,height:850});
  await checkSiteLinks();
  assert.equal(errors.length,0,errors.join('; '));
  console.log('actual console scripts with projected state: passed');
}finally{
  if(browser)await browser.close();
  if(server)await server.stop();
  await fs.rm(data,{recursive:true,force:true});
}
