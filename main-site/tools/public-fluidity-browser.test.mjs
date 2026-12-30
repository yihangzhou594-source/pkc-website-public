import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import worker,{pages} from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid';
const stage=process.env.PKC_CANDIDATE_PUBLIC,root=path.resolve(stage||'main-site/site');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4l0AAAAASUVORK5CYII=','base64');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const base={id:'2027-spring',archived:false,schedule_public:true,matches:[]};
const match={match_id:'synthetic-match',match_version:1,release_revision:1,code:'DEMO-01',round:1,best_of:3,team_a_name:'Synthetic alpha',team_b_name:'Synthetic beta',referee_name:'Synthetic referee',scheduled_at:'2027-01-25T18:00:00+08:00'};
const chartMatch={...match,scheduled_at:'2027-01-25T10:00:00.000Z',status:'settled',charts:[1,2].map(n=>({game_id:'game'+n,revision:1,url:oa+'/api/predictions/chart?match_id='+match.match_id+'&game_id=game'+n+'&revision=1'}))};
const assets={async fetch(req){
 const pathname=new URL(req.url).pathname;
 for(const file of [pathname,pathname+'.html']){
  const f=path.resolve(root,'.'+file);if(!f.startsWith(root+path.sep))continue;
  try{return new Response(await readFile(f),{headers:{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}});}catch{}
 }
 return new Response(null,{status:404});
}};
const cases=process.argv.slice(2).length?process.argv.slice(2):['chart-pending','chart-open','schedule-invalid','schedule-focus','schedule-same'];
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
try{
 for(const test of cases){
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  let chartCalls=0,publicCalls=0,scheduleCalls=0,holdPublic=test==='chart-pending',holdSchedule=test==='schedule-focus',chartError=test==='chart-open',publicFailure=false;
  let schedule={...base,matches:[match]};
  const publicGates=[],scheduleGates=[];let firstPublicResolve,firstScheduleResolve;const firstPublic=new Promise(r=>{firstPublicResolve=r;}),firstSchedule=new Promise(r=>{firstScheduleResolve=r;});
  const releasePublic=()=>{holdPublic=false;for(const release of publicGates.splice(0))release();};
  const releaseSchedule=()=>{holdSchedule=false;for(const release of scheduleGates.splice(0))release();};
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===oa){
    assert.equal(req.method(),'GET');assert.equal(req.headers().authorization,undefined);
    const headers={'Access-Control-Allow-Origin':main};
    if(u.pathname==='/api/predictions/public'){
     publicCalls++;firstPublicResolve();if(holdPublic)await new Promise(resolve=>publicGates.push(resolve));
     return route.fulfill({status:publicFailure?503:200,headers,json:publicFailure?{}:{...base,server_time:new Date().toISOString(),matches:[chartMatch]}});
    }
    if(u.pathname==='/api/predictions/chart'){
     chartCalls++;
     if(u.searchParams.get('game_id')==='game2'&&chartError)return route.fulfill({status:503,headers,body:'unavailable'});
     return route.fulfill({headers,contentType:'image/png',body:png});
    }
    if(u.pathname==='/api/event/public'){
     scheduleCalls++;firstScheduleResolve();if(holdSchedule)await new Promise(resolve=>scheduleGates.push(resolve));
     return route.fulfill({headers,json:schedule});
    }
    if(u.pathname==='/api/official-results/public')return route.fulfill({status:404,headers,json:{}});
    return route.abort();
   }
   if(u.origin!==main||req.method()!=='GET')return route.abort();
   if(stage){
    const r=await worker.fetch(new Request(u,{method:req.method(),headers:req.headers()}),{ASSETS:assets});
    if(req.resourceType()==='document'&&Object.hasOwn(pages,u.pathname)){assert.equal(r.status,200);assert(r.headers.has('X-PKC-Public-HTML'));}
    return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});
   }
   const routes={'/data':'/season2027/data.html','/season2027/data':'/season2027/data.html','/schedule':'/season2027/schedule.html','/season2027/schedule':'/season2027/schedule.html'};
   const f=path.resolve(root,'.'+(routes[u.pathname]||u.pathname));
   if(!f.startsWith(root+path.sep))return route.abort();
   try{return route.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const switchLocale=()=>page.locator('header .language-switch').click();
  if(test==='chart-pending'){
   await page.goto(main+'/data?lang=en');
   await page.waitForFunction(()=>document.querySelector('[data-spring-charts] [role=status]')?.textContent.includes('Checking'));
   await firstPublic;assert.equal(publicCalls,1,'initial charts request');
   await switchLocale();
   releasePublic();
   await page.getByText('查看统计图 1',{exact:true}).waitFor();
   assert.equal(publicCalls,1,'language switch while loading must share the same public chart query');
   assert.equal(chartCalls,0,'opening data page never requests chart images');
  }else if(test==='chart-open'){
   await page.goto(main+'/data?lang=en');
   const charts=page.locator('[data-spring-charts]');
   await charts.getByText('View chart 1',{exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('[data-spring-charts] img')?.naturalWidth>0);
   await charts.getByText('View chart 2',{exact:true}).click();
   await charts.getByRole('button',{name:'Retry',exact:true}).waitFor();
   await page.evaluate(()=>{window.qaChartNodes=[...document.querySelectorAll('[data-spring-charts] details,[data-spring-charts] img,[data-spring-charts] .chart-detail button')];});
   assert.equal(chartCalls,2);
   assert.equal(publicCalls,1);
   await switchLocale();
   await charts.getByText('查看统计图 1',{exact:true}).waitFor();
   assert.equal(await charts.locator('details[open]').count(),2,'language switch preserves both expanded charts');await charts.getByRole('button',{name:'重试',exact:true}).waitFor({timeout:3000});
   assert(await page.evaluate(()=>window.qaChartNodes.every(node=>node.isConnected)),'same expanded details/image/retry DOM retained across language switch');
   assert.equal(await charts.locator('details[open]').count(),2);
   assert.equal(await charts.getByText('打开原图',{exact:true}).count(),1);
   assert((await charts.locator('img').getAttribute('alt')).endsWith('比赛统计图'));
   assert.equal(publicCalls,1,'language switch must not re-query authoritative chart data');
   assert.equal(chartCalls,2,'language switch must not reload already selected charts');
   chartError=false;
   await charts.getByRole('button',{name:'重试',exact:true}).click();
   await page.waitForFunction(()=>[...document.querySelectorAll('[data-spring-charts] img')].length===2&&[...document.querySelectorAll('[data-spring-charts] img')].every(img=>img.naturalWidth>0));
   assert.equal(chartCalls,3,'explicit failed image retry still requests once');
   // Reopening the document still requests authoritative public state and shows failure faithfully.
   publicFailure=true;await page.reload();
   await charts.getByText('暂时无法读取赛事数据，请稍后再试。',{exact:true}).waitFor();
   const failureCount=publicCalls;
   await switchLocale();
   await charts.getByText('Match data is temporarily unavailable. Please try again later.',{exact:true}).waitFor();
   assert.equal(publicCalls,failureCount,'translation of unverified data must not auto-retry');
   publicFailure=false;await page.reload();
   await charts.getByText('View chart 1',{exact:true}).waitFor();
   assert.equal(publicCalls,failureCount+1,'document reload remains the authoritative refresh');
  }else if(test==='schedule-invalid'){
   await page.goto(main+'/schedule?lang=zh');
   const status=page.locator('[data-event-view]'),list=page.locator('[data-spring-matches]'),refresh=page.locator('[data-schedule-refresh]');
   await list.getByText('DEMO-01 · BO3',{exact:true}).waitFor();
   schedule={...base,matches:[{...match,code:null}]};
   await refresh.click();
   await page.waitForFunction(()=>document.querySelector('[data-event-view]')?.dataset.eventState!=='open');
   assert.equal(await status.getByText('暂时无法核实赛程',{exact:true}).count(),1,'nonempty malformed schedule cannot mean no published matches');
   assert.equal(await list.count(),0);
   schedule={...base,matches:[match,{...match,code:'DEMO-02',best_of:null}]};
   await refresh.click();await page.waitForFunction(()=>!document.querySelector('[data-schedule-refresh]')?.disabled);await status.getByText('暂时无法核实赛程',{exact:true}).waitFor();
   assert.equal(await list.count(),0,'mixed malformed snapshot must not display partial official rows or fabricated BO');
   await switchLocale();await status.getByText('Schedule status unavailable',{exact:true}).waitFor();
   schedule={...base,matches:[]};await refresh.click();await status.getByText('No published matches yet',{exact:true}).waitFor();
   schedule={...base,matches:[match]};await refresh.click();await list.getByText('DEMO-01 · BO3',{exact:true}).waitFor();
  }else if(test==='schedule-focus'){
   await page.goto(main+'/schedule?lang=en');
   const refresh=page.locator('[data-schedule-refresh]'),list=page.locator('[data-spring-matches]');
   await page.waitForFunction(()=>document.querySelector('[data-schedule-refresh]')?.disabled);
   await firstSchedule;assert.equal(scheduleCalls,1);
   await page.evaluate(()=>{for(let i=0;i<4;i++)window.dispatchEvent(new Event('focus'));});
   releaseSchedule();await list.getByText('DEMO-01 · BO3',{exact:true}).waitFor();
   assert.equal(scheduleCalls,1,'overlapping focus signals share one in-flight schedule request');
   assert(await refresh.isEnabled());
   schedule={...base,matches:[{...match,code:'DEMO-NEW'}]};
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await list.getByText('DEMO-NEW · BO3',{exact:true}).waitFor();
   assert.equal(scheduleCalls,2,'later focus refreshes from authority');
   holdSchedule=true;
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.waitForFunction(()=>document.querySelector('[data-schedule-refresh]')?.disabled);
   await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
   releaseSchedule();await list.getByText('DEMO-NEW · BO3',{exact:true}).waitFor();
   await page.waitForFunction(()=>!document.querySelector('[data-schedule-refresh]')?.disabled);
   assert.equal(scheduleCalls,4,'restored BFCache explicitly rechecks a potentially suspended prior request');
  }else if(test==='schedule-same'){
   await page.goto(main+'/schedule?lang=zh');
   const list=page.locator('[data-spring-matches]');
   await list.getByText('DEMO-01 · BO3',{exact:true}).waitFor();
   await page.evaluate(()=>{window.qaScheduleNode=document.querySelector('[data-spring-matches]');window.dispatchEvent(new Event('focus'));});
   await page.waitForFunction(()=>!document.querySelector('[data-schedule-refresh]')?.disabled);
   assert.equal(scheduleCalls,2,'later focus still revalidates the authoritative schedule');
   assert(await page.evaluate(()=>window.qaScheduleNode===document.querySelector('[data-spring-matches]')),'identical authoritative snapshot must not reconstruct current schedule DOM');
   schedule={...base,matches:[{...match,code:'DEMO-NEW'}]};
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await list.getByText('DEMO-NEW · BO3',{exact:true}).waitFor();
  }else throw Error('unknown case '+test);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no overflow');
  await page.setViewportSize({width:1280,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'desktop no overflow');
  assert.deepEqual(errors,[]);
  releasePublic();releaseSchedule();await context.close();console.log(test+': PASS');
 }
}finally{await browser.close();}
