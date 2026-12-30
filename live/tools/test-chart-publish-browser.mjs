// playwright: exercise the real director button, embedded generator and native canvas blobs.
// All data stays in a temporary local fixture. Only the R2 endpoints are simulated.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contextFixture, seedContextFixture, startTestServer, launchBrowser } from './browser-test-fixture.mjs';
import { chartNames } from '../lib/game-chart-storage.mjs';

const data=await fs.mkdtemp(path.join(os.tmpdir(),'pkc-publish-charts-'));
const ctx={...contextFixture,gameId:'synthetic',gameLabel:'第 1 局'};
let server,browser;
try {
  await seedContextFixture(data);
  const game={id:ctx.gameId,matchKey:ctx.matchKey,ourId:ctx.blueId,oppId:ctx.redId,label:ctx.gameLabel,duration:'12:00',ourScore:'10',oppScore:'8',result:'win',dmgBlue:'32',dmgRed:'30',rows:['上单','打野','中路','发育路','游走'].map((pos,i)=>({pos,posOpp:pos,our:{name:'Blue '+i,hero:['亚瑟','赵云','妲己','鲁班七号','庄周'][i],spell:'闪现',k:2,d:1,a:3,gold:6000,gpm:500,rating:8,tankRaw:15000,dmgPct:'25%',tankPct:'20%',kp:'60%',dmgWan:'6'},opp:{name:'Red '+i,hero:['吕布','韩信','小乔','后羿','瑶'][i],spell:'闪现',k:1,d:2,a:2,gold:5500,rating:7,tankRaw:12000,dmgPct:'20%',tankPct:'20%',kp:'50%',dmgWan:'5'}}))};
  await fs.writeFile(path.join(data,'matches.json'),JSON.stringify({games:{[ctx.seriesId]:[game]}}));
  server=await startTestServer(data);
  const base=server.url;
  const setup=await fetch(base+'/api/director/context',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(ctx),
  });
  assert(setup.ok);
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1500,height:950}});
  const events=[],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  const prefix=base+'/api/game-charts/v2/'+ctx.seriesId+'/'+ctx.gameId+'/';
  let index={manifestVersion:2,revision:0,charts:[]},conflict=false,delivery='awaiting_final',invalidReceipt=false;
  await page.route(base+'/api/game-charts**',async route=>{
    const req=route.request(), name=req.url().slice(prefix.length);
    assert(req.url().startsWith(prefix));
    events.push(req.method()+' '+name);
    if(req.method()==='GET')return route.fulfill({json:index});
    if(req.method()==='PUT'){
      const bytes=req.postDataBuffer();
      assert.equal(req.headers()['content-type'],'image/png');
      assert.equal(bytes.readUInt32BE(16),1920);
      assert.equal(bytes.readUInt32BE(20),1080);
      return route.fulfill({json:{sha256:createHash('sha256').update(bytes).digest('hex'),
        width:1920,height:1080,bytes:bytes.length,contentType:'image/png'}});
    }
    assert.equal(req.method(),'POST');
    const {expectedRevision,charts}=req.postDataJSON();
    assert.equal(expectedRevision,index.revision);
    assert.deepEqual(charts.map(c=>c.name),chartNames);
    if(conflict)return route.fulfill({status:409,json:{error:'chart_revision_conflict'}});
    index={...index,revision:1,source:'r2',publishedAt:new Date().toISOString(),charts};
    if(invalidReceipt)return route.fulfill({json:{ok:true}});
    return route.fulfill({json:{...index,springDelivery:delivery,springRetryQueued:true}});
  });
  await page.goto(base+'/director',{waitUntil:'load'});
  await page.waitForFunction(()=>window.__pkDirectorReady);
  await page.locator('[data-scene="chart"]').click();
  async function play(button) {
    events.length=0;
    await page.locator(button).click();
    await page.waitForFunction(()=>document.querySelector('#btnChartPush').getAttribute('aria-busy')==='false');
    return [...events];
  }
  assert.deepEqual(await play('#btnChartPrepare'),[],'Preview cannot publish images');
  const generator=page.frames().find(f=>f.url().includes('/generator'));
  assert(generator,'real generator frame loaded');
  const parity=await generator.evaluate(async()=>{
    const items=PKC.chartItems();
    const full=items.map(item=>({...structuredClone(item),series:[{...structuredClone(item.series[0]),teams:[...item.series[0].teams.map(t=>({...t,players:['PRIVATE_ALIAS'],playerMeta:[{playerId:'PRIVATE_MEMBER'}]})),{id:'private-other',name:'PRIVATE_OTHER_TEAM',acceptedRoster:{members:['PRIVATE_SUBJECT']}}]}],prefs:{...item.prefs,obsAccessToken:'PRIVATE_OBS_TOKEN',apiKey:'PRIVATE_SECRET'},heroPick:{...item.heroPick,unrelated:'PRIVATE_OTHER_PICK'},game:{...item.game,identityDocument:'PRIVATE_DOCUMENT',rows:item.game.rows.map(r=>({...r,our:{...r.our,playerId:'PRIVATE_UID',wechat:'PRIVATE_WECHAT'},opp:{...r.opp,email:'PRIVATE_EMAIL'}}))}}));
    function render(item){const previous={series:DB.series,currentId:DB.currentId,prefs:DB.prefs,heroPick:DB.heroPick};try{DB.series=item.series;DB.currentId=item.seriesId;DB.prefs=item.prefs;DB.heroPick=item.heroPick;return PKC.drawExport(item,1920,1080).toDataURL('image/png');}finally{Object.assign(DB,previous);}}
    // Warm actual renderer image cache before comparing exact pixels; no servers
    // other than the synthetic fixture are reachable.
    render(full[5]);await Promise.race([Promise.allSettled(Object.values(IMG).filter(r=>!r.img.complete).map(r=>r.img.decode())),new Promise(r=>setTimeout(r,2500))]);
    const projected=full.map(PKCChartScope.projectChartItem);
    const six=full.map((v,i)=>render(v)===render(projected[i]));
    // Legacy stored slide without precomputed references uses the previous
    // games. Numeric-only anonymous reference rows must render identically.
    const prior={...structuredClone(full[0].game),id:'PRIVATE_PRIOR_ID',ourId:'PRIVATE_PRIOR_TEAM',rows:full[0].game.rows.map(r=>({...r,our:{...r.our,name:'PRIVATE_PRIOR_NAME',rating:10,gpm:600}}))};
    const legacy={...full[0],laneReferences:undefined,prefs:{...full[0].prefs,chartStyle:'classic'},series:[{...full[0].series[0],games:[prior,full[0].game],current:1}]};
    const safeLegacy=PKCChartScope.projectChartItem(legacy);
    return {six,legacy:render(legacy)===render(safeLegacy),privateLeak:/PRIVATE_/.test(JSON.stringify([projected,safeLegacy])),bytesBefore:JSON.stringify(full).length,bytesAfter:JSON.stringify(projected).length};
  });
  assert.deepEqual(parity.six,[true,true,true,true,true,true]);assert.equal(parity.legacy,true);assert.equal(parity.privateLeak,false);assert(parity.bytesAfter<parity.bytesBefore);console.log('Six-slide actual PNG parity + legacy fallback:',JSON.stringify(parity));
  const first=await play('#btnChartPush');
  assert.deepEqual(first,['GET manifest',...chartNames.map(name=>'PUT '+name+'.png'),'POST manifest']);
  assert.doesNotMatch(await page.locator('#chartStatus').innerText(),/待推送|同步未确认/);
  assert.match(await page.locator('#chartStatus').innerText(),/官网已收到统计图.*待最终赛果/);
  delivery='unavailable';
  const repeat=await play('#btnChartPush');
  assert.deepEqual(repeat,['GET manifest','POST manifest']);
  assert.match(await page.locator('#chartStatus').innerText(),/官网同步待自动重试/);
  conflict=true;
  assert.deepEqual(await play('#btnChartPush'),repeat);
  assert.match(await page.locator('#chartStatus').innerText(),/直播画面已切换，统计图同步未确认。.*其他操作/);
  conflict=false;
  assert.deepEqual(await play('#btnChartPush'),repeat);
  assert.doesNotMatch(await page.locator('#chartStatus').innerText(),/待推送|同步未确认/);
  invalidReceipt=true;
  assert.deepEqual(await play('#btnChartPush'),repeat);
  assert.match(await page.locator('#chartStatus').innerText(),/同步未确认.*回执未确认/);
  if(process.env.PKC_GUIDE_SCREENSHOTS)await page.locator('#chartOps').screenshot({path:path.join(process.env.PKC_GUIDE_SCREENSHOTS,'03_直播已切换但回执未确认.png')});
  invalidReceipt=false;delivery='delivered';
  assert.deepEqual(await play('#btnChartPush'),repeat);
  assert.match(await page.locator('#chartStatus').innerText(),/官网已确认最终赛果及统计图；积分到账以积分流水为准/);
  if(process.env.PKC_GUIDE_SCREENSHOTS)await page.locator('#chartOps').screenshot({path:path.join(process.env.PKC_GUIDE_SCREENSHOTS,'04_官网赛果确认_非积分流水.png')});
  assert.deepEqual(errors,[]);
  console.log('Director preview, six native PNGs, repeat and conflict:',first.length,repeat.length);
} finally {
  await browser?.close();
  await server?.stop();
  await fs.rm(data,{recursive:true,force:true});
}
