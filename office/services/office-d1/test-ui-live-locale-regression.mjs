import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',A='spring27:11111111-1111-4111-8111-111111111111',B='spring27:22222222-2222-4222-8222-222222222222';
const teams=[{id:A,name:'Synthetic Red'},{id:B,name:'Synthetic Blue'}],time=new Date(Date.now()+86400000).toISOString();
const match={id:'m',code:'M1',round:1,stage:'Final',team_a:A,team_b:B,team_a_name:'Synthetic Red',team_b_name:'Synthetic Blue',best_of:3,scheduled_at:time,duration_minutes:90,published:1,event_release_active:1,participation_frozen:0,version:1};
const authority={...match,match_version:1,release_revision:1,official_revision:0,official:null,fresh:false,candidate:{source_kind:'live',source_revision:1,source_ref:'live:1',outcome:'a_win',score_a:2,score_b:1}};
const pred={match_id:'m',match_version:1,release_revision:1,code:'M1',team_a_name:match.team_a_name,team_b_name:match.team_b_name,best_of:3,scheduled_at:time,status:'open',can_bind:true};
let role='captain',writes=0;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
const context=await browser.newContext({viewport:{width:390,height:900},locale:'zh-HK'});
const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await context.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
 if(req.method()!=='GET'&&req.method()!=='HEAD'){writes++;return route.fulfill({status:403,json:{}});}
 if(['/api/session','/api/dashboard'].includes(u.pathname))return route.fulfill({json:{user:{id:role,alias:'Synthetic',role,enabled:true,team_id:role==='captain'?A:null},registrationAuth:true,formalEnabled:true,officialResultsEnabled:true,predictionsEnabled:true,teams,matches:[match],people:[],documents:[],invites:[]}});
 if(u.pathname==='/api/official-results')return route.fulfill({json:{season:'2027-spring',teams,matches:[authority],stages:[]}});
 if(u.pathname==='/api/predictions/manage')return route.fulfill({json:{matches:[pred,{...pred,match_id:'m2',code:'M2',can_bind:false,binding:{series_id:'series',match_key:'key',left_id:'left',right_id:'right'}}]}});
 if(u.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{}});
 const p=u.pathname==='/'?'/index.html':u.pathname;
 if(p.includes('..'))return route.abort();
 const f=p.endsWith('.png')?'../../site/hoks-logo-transparent.png':p.endsWith('.woff2')?'../../site'+p:'public'+p;
 try{return route.fulfill({body:await readFile(new URL(f,import.meta.url)),contentType:p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.woff2')?'font/woff2':p.endsWith('.png')?'image/png':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
});
const nav=async key=>{const t=page.locator('#navToggle');await t.waitFor();if(await t.getAttribute('aria-expanded')==='false')await t.click();await page.locator('#nav [data-nav='+key+']').click();};
const switchLang=lang=>page.evaluate(v=>window.pkcLanguage.set(v),lang);
const visible=async text=>page.getByText(text,{exact:true}).waitFor({state:'visible'});
try{
 await page.goto(origin+'/?lang=zh');
 await visible('预留 90 分钟');await switchLang('en');await visible('90 min reserved');await switchLang('zh');
 await nav('matches');
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:900});await visible('预留 90 分钟');await switchLang('en');await visible('90 min reserved');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await switchLang('zh');
 }
 role='chair';await page.goto(origin+'/?lang=zh');await nav('official-results');await visible('待批准 1 场 · 待复核 0 场 · 其他 0 场');
 const reason=page.getByLabel('审批核对依据/更正理由');await reason.fill('Synthetic draft');
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:900});await switchLang('en');await visible('Awaiting approval: 1 · Under review: 0 · Other: 0');await visible('Configure stage rules and groups');assert.equal(await reason.inputValue(),'Synthetic draft');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await switchLang('zh');await visible('设置阶段规则与分组');
 }
 await nav('predictions');await visible('共 2 场 · 1 场需处理');const record=page.locator('details[name="prediction-matches"]').filter({hasText:'M2'});await record.locator(':scope>summary').click();await visible('直播绑定详情');
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:900});await switchLang('en');await visible('2 fixtures · 1 need attention');await visible('Live binding details');assert(await record.evaluate(el=>el.open));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await switchLang('zh');await visible('直播绑定详情');
 }
 await nav('reviews');await visible('核对 HKU 在读身份、姓名、学号与有效期。不设段位门槛，不要求王者赛宝凭证。仅限获授权人员审核。');
 await switchLang('en');await visible('Verify HKU enrollment, name, student ID and validity. No rank or SaiBao credential is required. Authorized reviewers only.');
 await switchLang('zh');await visible('核对 HKU 在读身份、姓名、学号与有效期。不设段位门槛，不要求王者赛宝凭证。仅限获授权人员审核。');
 assert.equal(writes,0);assert.deepEqual(errors,[]);console.log('Real Edge OA regression: duration on home/matches, live admin locale counts/details, draft intact, 390/1280, no writes or page errors.');
}finally{await context.close();await browser.close();}
