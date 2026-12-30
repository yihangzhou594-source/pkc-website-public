import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',root=path.resolve('main-site/site');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
try{
 for(const width of [390,1280]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  const baseState={id:'2027-spring',archived:false,schedule_public:false,matches:[]};
  const match=(code,hour)=>({scheduled_at:'2027-01-25T'+hour+':00:00+08:00',code,round:1,best_of:3,team_a_name:'Synthetic alpha',team_b_name:'Synthetic beta',referee_name:'Synthetic referee'});
  let event=baseState,standingsStatus=404;
  const result={season:'2027-spring',results:[{code:'DEMO-01',team_a_name:'Synthetic alpha',team_b_name:'Synthetic beta',score_a:2,score_b:1,outcome:'a_win',review_pending:false}],stages:[]};let standingsPayload=result;
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===oa){
    assert.equal(req.method(),'GET');assert.equal(req.headers().authorization,undefined);
    const headers={'Access-Control-Allow-Origin':main};
    if(u.pathname==='/api/event/public')return route.fulfill({status:event?200:503,headers,json:event||{}});
    if(u.pathname==='/api/official-results/public')return route.fulfill({status:standingsStatus,headers,json:standingsStatus===200?standingsPayload:{}});
    if(u.pathname==='/api/predictions/public')return route.fulfill({headers,json:{...baseState,server_time:new Date().toISOString()}});
    return route.abort();
   }
   if(u.origin!==main||req.method()!=='GET')return route.abort();
   const routes={'/schedule':'/season2027/schedule.html','/data':'/season2027/data.html','/history':'/season2027/history.html'};
   const f=path.resolve(root,'.'+(routes[u.pathname]||u.pathname));
   if(!f.startsWith(root+path.sep))return route.abort();
   try{return route.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
  });
  const page=await context.newPage(),pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
  const noOverflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(main+'/schedule?lang=zh');
  const status=page.locator('[data-event-view]');
  await page.waitForFunction(()=>document.querySelector('[data-event-view]')?.dataset.eventState==='closed');
  assert.equal(await status.getByText('待公布',{exact:true}).count(),1);
  event={...baseState,schedule_public:true,matches:[]};
  const refresh=page.locator('[data-schedule-refresh]');
  await refresh.click();await status.getByText('暂无已公布场次',{exact:true}).waitFor();
  event={...baseState,schedule_public:true,matches:[match('DEMO-LATE','20'),match('DEMO-EARLY','18')]};
  await refresh.click();await status.getByText('已公布赛程',{exact:true}).waitFor();
  const list=page.locator('[data-spring-matches]');
  await list.getByRole('heading',{name:'已公布比赛 · 2 场',exact:true}).waitFor();
  assert((await list.locator('article').first().innerText()).includes('DEMO-EARLY'));
  assert.equal(await list.locator('time[datetime]').count(),2);
  assert((await page.locator('main .hero p').textContent()).includes('正式公布的比赛'));
  await noOverflow();
  await page.locator('header .language-switch').click();await list.getByRole('heading',{name:'Published matches · 2',exact:true}).waitFor();
  assert((await list.locator('time').first().textContent()).includes('Hong Kong time'));
  assert((await page.locator('footer').textContent()).includes('Official announcements'));
  event=null;
  await refresh.click();await status.getByText('Schedule status unavailable',{exact:true}).waitFor();assert.equal(await list.count(),0);assert(await refresh.isEnabled());
  event={...baseState,schedule_public:true,matches:[match('DEMO-RECOVERY','18')]};
  await refresh.click();await list.getByText(/DEMO-RECOVERY/).waitFor();
  await noOverflow();
  // Disabled feature (404) remains absent; failure is distinguishable and retries.
  const initial=page.waitForResponse(r=>r.url().endsWith('/api/official-results/public'));await page.goto(main+'/data?lang=en');const section=page.locator('[data-official-standings]');await initial;
  assert.equal(await section.isVisible(),false);
  standingsStatus=503;await page.reload();await section.getByText('Official results temporarily unavailable. Refresh to try again.').waitFor();
  const retry=section.getByRole('button',{name:'Refresh results',exact:true});
  standingsStatus=200;await retry.click();await section.getByText('DEMO-01',{exact:true}).waitFor();assert(await retry.isEnabled());
  await noOverflow();
  await page.locator('header .language-switch').click();await section.getByText('正式确认',{exact:true}).waitFor();assert.equal(await retry.count(),0);
  const zhRetry=section.getByRole('button',{name:'刷新正式赛果',exact:true});
  // An HTTP 200 can have an invalid inner result. Do not display a partial
  // official table or convert malformed data to a legitimate empty season.
  standingsPayload={...result,results:[...result.results,null]};await zhRetry.click();
  await section.getByText('正式赛果暂不可查询，请刷新重试。',{exact:true}).waitFor({timeout:3000});
  assert.equal(await section.locator('table').count(),0);assert(await zhRetry.isEnabled());assert.deepEqual(pageErrors,[]);
  await page.locator('header .language-switch').click();await section.getByText('Official results temporarily unavailable. Refresh to try again.',{exact:true}).waitFor();
  standingsPayload={...result,results:[],stages:[{stage:'Synthetic stage',confirmed:false,standings:[{name:'Pool A',standings:[null]}],qualified:[]}]};await retry.click();
  await section.getByText('Official results temporarily unavailable. Refresh to try again.',{exact:true}).waitFor({timeout:3000});assert.equal(await section.locator('table').count(),0);assert.deepEqual(pageErrors,[]);
  standingsPayload={...result,results:[],stages:[]};await retry.click();await section.getByText('No official results or standings published.',{exact:true}).waitFor();assert(await retry.isEnabled());
  standingsPayload={...result,results:[{...result.results[0],review_pending:true},{...result.results[0],code:'VOID-1',outcome:'void',score_a:null,score_b:null},{...result.results[0],code:'FORFEIT-1',outcome:'double_forfeit',score_a:0,score_b:0}],stages:[{stage:'Synthetic stage',confirmed:false,standings:[{name:'Pool A',standings:[{rank:1,tied:false,team_name:'Synthetic alpha',wins:1,losses:0,game_diff:1,points:3}]}],qualified:[]}]};await retry.click();await section.getByText('Source under review',{exact:true}).waitFor();await section.getByText('0:0 · Double forfeit',{exact:true}).waitFor();await section.getByText('Void',{exact:true}).waitFor();await section.getByText('In progress · provisional standings, not final advancement',{exact:true}).waitFor();assert.deepEqual(pageErrors,[]);
  standingsStatus=404;await retry.click();await section.waitFor({state:'hidden'});
  await page.goto(main+'/history?lang=zh');assert.deepEqual(await page.locator('main article a').allTextContents(),['查看 2026 秋季赛档案','查看 2026 春季赛档案','查看 2025 秋季赛档案']);
  await page.locator('header .language-switch').click();assert.deepEqual(await page.locator('main article a').allTextContents(),['View Autumn 2026 archive','View Spring 2026 archive','View Autumn 2025 archive']);
  await noOverflow();
  await context.close();
 }
 console.log('Public schedule, standings errors/retry/404, history labels and two languages at 390/1280: passed.');
}finally{await browser.close();}
