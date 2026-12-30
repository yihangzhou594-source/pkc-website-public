import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import path from 'node:path';
import worker,{prefix} from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'main-site/site');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml','.json':'application/json'};
const assets={async fetch(req){
 const u=new URL(req.url),name=u.pathname.startsWith(prefix)?u.pathname+'.html':u.pathname;
 for(const target of [path.resolve(root,'.'+name),path.resolve(root,'.'+name.replace(prefix,'/'))]){
  if(!target.startsWith(root+path.sep))continue;
  try{return new Response(await readFile(target),{headers:{'Content-Type':mime[path.extname(target)]||'application/octet-stream'}});}catch{}
 }
 return new Response('',{status:404});
}};
const server=createServer(async(req,res)=>{
 try{const response=await worker.fetch(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:req.headers}),{ASSETS:assets});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}
 catch{res.writeHead(500);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});
const archive=JSON.parse(await readFile(path.join(root,'season2027/2026-autumn-matches.json'),'utf8'));
try{
 for(const width of [390,1440]){
  const context=await browser.newContext({locale:'en-US',viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/history/2026-autumn?lang=en');
  await page.getByRole('heading',{name:'Knockout bracket',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/season2027/autumn-2026');
  const back=page.getByRole('link',{name:'← Back to past seasons',exact:true});
  assert.equal(await back.getAttribute('href'),'/history?lang=en');
  assert.ok(await back.isVisible());
  const geometry=await back.boundingBox();assert.ok(geometry.x<width/3&&geometry.y<200&&geometry.height>=44);
  await page.waitForFunction(()=>document.querySelectorAll('.bracket-connectors path').length===20);
  assert.equal(await page.locator('.bracket-match').count(),22);
  assert.equal(await page.locator('.bracket-teams').first().evaluate(e=>getComputedStyle(e).flexDirection),'column');
  assert.equal(await page.locator('.bracket-match').first().evaluate(e=>getComputedStyle(e,'::after').content),'none');
  assert.equal(await page.locator('tr[data-match-code]').count(),120);
  for(const m of archive.matches.filter(m=>m.stage==='knockout')){
   const c=page.locator('[data-bracket-code="'+m.code+'"]');
   const teams=await c.locator('.bracket-team').evaluateAll(els=>els.map(e=>[e.dataset.team,Number(e.querySelector('.bracket-score').textContent),e.classList.contains('bracket-winner')]));
   assert.deepEqual(teams,[[m.teamA,m.score[0],m.score[0]>m.score[1]],[m.teamB,m.score[1],m.score[1]>m.score[0]]]);
  }
  for(const old of ['Original schedule','Previous regulations','Match statistics and charts','Download complete results'])assert.equal(await page.getByRole('link',{name:old,exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const upper=page.locator('.bracket-scroll').first();
  if(width===390){
   assert.ok(await upper.evaluate(e=>e.scrollWidth>e.clientWidth));
   await upper.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>document.querySelector('.bracket-scroll').scrollLeft>0);
  }
  await page.locator('#bracket-R16-1 .bracket-win-route').click();
  assert.equal(new URL(page.url()).hash,'#bracket-WB1-1');
  await page.locator('header .language-switch').click();
  await page.getByRole('heading',{name:'淘汰赛对阵图',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'← 返回往届赛况',exact:true}).getAttribute('href'),'/history?lang=zh');
  for(const old of ['原赛程页面','旧规程','原赛事统计及图表','下载完整赛况'])assert.equal(await page.getByRole('link',{name:old,exact:true}).count(),0);
  assert.equal(await page.locator('.bracket-match').count(),22);
  assert.equal(await page.locator('tr[data-match-code]').count(),120);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.PKC_SCREENSHOTS){await mkdir(process.env.PKC_SCREENSHOTS,{recursive:true});const snapshotCSS=await page.addStyleTag({content:'header.site-header{position:static!important}'});await page.evaluate(()=>{history.replaceState(history.state,'',location.pathname+location.search);document.activeElement?.blur();});await page.locator('.archive-bracket').screenshot({path:path.join(process.env.PKC_SCREENSHOTS,'autumn-bracket-'+width+'.png')});await snapshotCSS.evaluate(e=>e.remove());}
  await page.getByRole('link',{name:'← 返回往届赛况',exact:true}).click();
  await page.waitForURL(u=>u.pathname==='/season2027/history'&&u.searchParams.get('lang')==='zh');
  const appErrors=errors.filter(e=>e!=='Transition was aborted because of invalid state. ViewTransition opt-in disabled');
  assert.equal(appErrors.length,0,appErrors.join('\n'));
  if(errors.length)console.log('Native cross-document transition fell back to ordinary navigation; return route verified.');
  console.log(width+'px: 22 bracket cards, 120 original rows, 20 connector paths, progression jump, bilingual return control + locale query, four obsolete links absent, no page overflow.');
  await context.close();
 }
}finally{await browser.close();server.close();}
