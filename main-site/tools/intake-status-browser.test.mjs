import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import worker from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',hkul='https://example-project.supabase.invalid';
const root=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'main-site/site'),out=process.env.PKC_INTAKE_SCREENSHOTS||'.wrangler/intake-status';
await mkdir(out,{recursive:true});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.pdf':'application/pdf'};
const assets={async fetch(req){const pathname=new URL(req.url).pathname;for(const file of [pathname,pathname+'.html',pathname.replace('/_pkc-public/','/')+'.html']){const f=path.resolve(root,'.'+file);if(!f.startsWith(root+path.sep))continue;try{const bytes=await readFile(f);return new Response(bytes,{headers:{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}});}catch{}}return new Response('',{status:404});}};
const base={id:'2027-spring',capacity:20,closes_at:'2027-01-24T04:00:00Z',revision:1,archived:false,registration_open:true,full:false,schedule_public:false,rules:'public',announcement:'',matches:[]};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1280,1440]){
  const c=await browser.newContext({viewport:{width,height:900},locale:'zh-HK',serviceWorkers:'block'});
  let state=base,fail=false,queries=0,documents=0;
  await c.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url());
   if(u.origin===origin){const response=await worker.fetch(new Request(u,{method:q.method(),headers:q.headers()}),{ASSETS:assets});if(q.resourceType()==='document'){documents++;assert.equal(response.status,200);assert(response.headers.has('X-PKC-Public-HTML'));}return r.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});}
   const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
   if(q.method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
   if(u.href===oa+'/api/event/public'){queries++;return fail?r.abort():r.fulfill({json:state,headers:cors});}
   if(u.origin===hkul)return r.fulfill({json:{},headers:cors});
   return r.abort();
  });
  const page=await c.newPage();const status=page.locator('[data-event-view]');
  const reading=async (tag,zh,en)=>{await page.waitForFunction(s=>document.querySelector('[data-event-view]')?.dataset.eventState===s,tag);assert.equal(await status.locator('strong').innerText(),(await page.evaluate(()=>document.documentElement.lang)).startsWith('en')?en:zh);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);};
  // Verify aliases offline, then navigate the canonical document directly: browser redirect-chain routing can fall through in Playwright.
  for(const alias of ['/register','/schedule']){const redirect=await worker.fetch(new Request(origin+alias),{ASSETS:assets});assert.equal(redirect.status,302);assert(new URL(redirect.headers.get('Location')).pathname.startsWith('/season2027/'));}
  // Actual candidate document via worker, with no browser network redirect.
  await page.goto(origin+'/season2027/registration?lang=zh');await reading('open','正式报名已开放','Official registration is open');assert.match(await page.locator('[data-first-week-notice]').innerText(),/目前尚不能确定首周/);
  assert.equal(await page.locator('a.doc-download').count(),6);
  const entry=page.locator('.participation-commitment .registration-actions').getByRole('link',{name:'进入报名中心',exact:true});
  assert.equal(await entry.count(),1,'registration entry directly follows the mandatory attendance text');
  assert.equal(new URL(await entry.getAttribute('href'),origin).pathname,'/season2027/my-registration');
  if(width>=1280)assert(await entry.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight),'desktop primary registration action must be visible without scrolling');
  await page.screenshot({path:path.join(out,'registration-open-zh-'+width+'.png')});
  await page.locator('header .language-switch').click();await page.getByText('Official registration is open',{exact:true}).waitFor();
  assert.equal(await page.locator('a.doc-download[href$="registration-notice.pdf"]').count(),1);
  await page.screenshot({path:path.join(out,'registration-open-en-'+width+'.png')});
  // Simulated changes in the existing server endpoint while returning to the tab.
  const refresh=async()=>{const before=queries;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(()=>!!document.querySelector('[data-event-view]'));assert(queries>=before);};
  state={...base,full:true,registration_open:false};await refresh();await reading('full','报名名额已满','Registration is full');
  state={...base,archived:true,registration_open:false};await refresh();await reading('archived','本届赛事已归档','This season is archived');
  state={...base,registration_open:false};await refresh();await reading('closed','当前报名未开放','Registration is currently closed');
  fail=true;await refresh();await reading('unavailable','暂时无法核实报名状态','Registration status unavailable');assert.match(await page.locator('[data-first-week-notice]').innerText(),/cannot currently be verified/);
  assert(await page.getByRole('link',{name:'Open registration center',exact:true}).isVisible());
  fail=false;state={...base,schedule_public:false};await page.goto(origin+'/season2027/schedule?lang=en');await reading('closed','待公布','To be announced');assert.match(await page.locator('[data-first-week-notice]').innerText(),/cannot yet be confirmed/);
  state={...base,schedule_public:true,matches:[{code:'M1',round:1,best_of:3,team_a_name:'Synthetic A',team_b_name:'Synthetic B',scheduled_at:'2027-01-25T12:00:00Z',referee_name:'Synthetic referee'}]};
  await refresh();await reading('open','已公布赛程','Published schedule');assert.match(await page.locator('[data-first-week-notice]').innerText(),/Published matches are now available/);
  assert(await page.getByText('Round 1 · Synthetic A vs Synthetic B',{exact:true}).isVisible());
  await page.screenshot({path:path.join(out,'published-schedule-en-'+width+'.png')});
  await page.locator('header .language-switch').click();await page.getByText('已公布赛程',{exact:true}).waitFor();assert(await page.getByText('第 1 轮 · Synthetic A vs Synthetic B',{exact:true}).isVisible());assert.match(await page.locator('[data-first-week-notice]').innerText(),/赛事已有正式公布场次/);
  state={...base,schedule_public:true,matches:[]};await refresh();await page.getByText('暂无已公布场次',{exact:true}).waitFor();assert.equal(await page.locator('[data-spring-matches]').count(),0);assert.match(await page.locator('[data-first-week-notice]').innerText(),/目前尚不能确定首周/);
  assert.equal(documents,2,'both document requests intercepted locally');await c.close();
 }
 console.log('Edge intake status 390/1280/1440: worker-routed open/full/archived/closed/unavailable, in-place bilingual switch, six official PDFs, refresh, published/empty schedule and no overflow passed.');
}finally{await browser.close();}
