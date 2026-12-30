import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile, mkdir} from 'node:fs/promises';
import path from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const output=process.env.PKC_BILINGUAL_SCREENSHOTS||'.wrangler/qa-season-bilingual';
await mkdir(output,{recursive:true});
const base='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',office='https://oa.pkc.example.invalid/api/event/public';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const eventState={id:'2027-spring',revision:2,capacity:19,archived:false,schedule_public:true,rules:'preview',announcement:'',closes_at:'2027-01-24T04:00:00Z',full:false,registration_open:false,
 matches:[{code:'DEMO-1',round:1,team_a_name:'合成青龙队',team_b_name:'合成白虎队',scheduled_at:'2027-01-25T12:00:00Z',best_of:3,referee_name:'合成裁判'}]};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({locale:'zh-HK',viewport:{width:390,height:844}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  const cors={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(url.href.startsWith(office))return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(eventState)});
  if(url.origin===provider){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   let body=null;if(url.pathname.endsWith('/pkc_event_public_v1'))body={...eventState,matches:undefined,registration_open:false};
   return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});
  }
  if(url.origin!==base||request.method()!=='GET')return route.abort();
  let pathname=url.pathname;
  if(pathname==='/season2027/registration')pathname='/season2027/registration.html';
  if(pathname==='/schedule')pathname='/season2027/schedule.html';
  if(pathname==='/rules')pathname='/season2027/rules.html';
  const file=path.resolve('site','.'+pathname);
  if(!file.startsWith(path.resolve('site')))return route.fulfill({status:404});
  try{return route.fulfill({status:200,headers:{'content-type':mime[path.extname(file)]||'application/octet-stream'},body:await readFile(file)});}
  catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const noOverflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const mainText=()=>page.locator('main').textContent();
 // 1. Registration starts in Chinese with the live server cutoff/capacity.
 await page.goto(base+'/season2027/registration');
 await page.getByRole('heading',{name:'2027 春季赛 · 报名窗口',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('#spring-capacity')?.textContent.includes('19'));
 assert((await page.locator('#spring-cutoff').textContent()).includes('24'));
 assert((await page.locator('#spring-cutoff-exact').textContent()).includes('香港时间'));
 assert((await mainText()).includes('报名前必读 · 参赛时间承诺'));
 assert.equal(await page.evaluate(()=>document.documentElement.lang),'zh-HK');
 await noOverflow();
 assert.equal(await page.locator('header .language-switch').count(),1);
 assert.equal(await page.locator('main [data-language-toggle]').count(),0);
 const downloads=page.locator('a.doc-download');assert.equal(await downloads.count(),6);
 const file=page.waitForEvent('download');await downloads.first().getByRole('heading').click();
 const download=await file;assert.equal(download.suggestedFilename(),'registration-notice.pdf');await download.cancel();
 // Mobile header menu still works with the shared scripts.
 const menuButton=page.locator('.mobile-nav > button').first();await menuButton.click();
 assert.equal(await menuButton.getAttribute('aria-expanded'),'true');
 assert(await page.locator('#pkc-mobile-links').isVisible());
 await menuButton.click();assert.equal(await menuButton.getAttribute('aria-expanded'),'false');
 // 2. A single header switch -> English and shared preference.
 await page.locator('header .language-switch').click();
 await page.getByRole('heading',{name:'Spring 2027 · Registration',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.lang),'en');
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'en');
 assert((await page.locator('#spring-capacity').textContent()).includes('19 teams'));
 assert((await page.locator('#spring-cutoff-exact').textContent()).includes('Hong Kong time'));
 const enRegister=await mainText();
 for(const expected of ['Registration is currently closed','Before registering · Attendance commitment','Key registration information','Sign in with your existing website account','Open registration center','Official tournament documents','Download PDF','Maximum accepted teams','5 starters and at most 1 substitute'])assert(enRegister.includes(expected),'missing '+expected);
 assert(!enRegister.includes('报名前必读'),'Chinese draft text still shown in English mode');
 assert.match(await page.locator('header .language-switch').getAttribute('aria-label'),/中文|Chinese/);
 await noOverflow();
 await page.screenshot({path:path.join(output,'registration-en-390.png'),fullPage:true});
 // 3. Schedule inherits English from the shared state and formats released matches in English.
 await page.goto(base+'/schedule');
 await page.getByRole('heading',{name:'Spring 2027 Schedule',exact:true}).waitFor();
 await page.locator('[data-spring-matches]').getByText('Round 1 · 合成青龙队 vs 合成白虎队',{exact:true}).waitFor();
 const enSchedule=await mainText();
 for(const expected of ['Spring 2027 Schedule','Published schedule','Provisional tournament calendar','Lunar New Year break','Target finish','View the Autumn 2026 archive','(Hong Kong time)','BO3','Referee 合成裁判'])assert(enSchedule.includes(expected),'missing '+expected);
 assert(!enSchedule.includes('暂定赛事日历'),'Chinese schedule still shown in English mode');
 await noOverflow();
 await page.screenshot({path:path.join(output,'schedule-en-390.png'),fullPage:true});
 // 4. Header language link on bilingual pages switches in place (does not navigate to the homepage).
 await page.locator('header .language-switch').click();
 await page.getByRole('heading',{name:'2027 春季赛赛程',exact:true}).waitFor();
 assert(new URL(page.url()).pathname==='/schedule');
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'zh');
 await page.locator('[data-spring-matches]').getByText('第 1 轮 · 合成青龙队 vs 合成白虎队',{exact:true}).waitFor();
 assert((await page.locator('[data-spring-matches]').textContent()).includes('香港时间'));
 assert(!(await page.locator('[data-spring-matches]').textContent()).includes('Round'));
 // 5. "My registration" shares the same language key in both directions.
 await page.goto(base+'/season2027/my-registration.html');
 await page.getByRole('heading',{name:'我的 2027 春季赛报名',exact:true}).waitFor();
 assert.equal(await page.locator('main #lang-toggle').count(),0);await page.locator('header #lang-toggle').click();
 await page.getByRole('heading',{name:'My Spring 2027 Registration',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'en');
 await page.goto(base+'/schedule');
 await page.getByRole('heading',{name:'Spring 2027 Schedule',exact:true}).waitFor();
 await page.locator('[data-spring-matches]').getByText('Round 1 · 合成青龙队 vs 合成白虎队',{exact:true}).waitFor();
 await page.setViewportSize({width:1280,height:900});await noOverflow();
 await page.goto(base+'/season2027/registration');
 await page.getByRole('heading',{name:'Spring 2027 · Registration',exact:true}).waitFor();
 await page.getByText('Registration is currently closed',{exact:true}).waitFor();
 const desktopEn=await mainText();assert(desktopEn.includes('Registration is currently closed'));
 await page.waitForFunction(()=>document.querySelector('header nav a[href="/points-shop.html"]')?.textContent==='Points Shop');
 // Explicit query language overrides the stored preference for this view.
 await page.goto(base+'/season2027/registration?lang=zh');
 await page.getByRole('heading',{name:'2027 春季赛 · 报名窗口',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.lang),'zh-HK');
 await page.waitForFunction(()=>document.querySelector('header nav a[href="/points-shop.html"]')?.textContent==='积分商城');
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'en','query language affects page without overwriting saved preference');
 await page.goto(base+'/schedule?lang=invalid');
 await page.getByRole('heading',{name:'Spring 2027 Schedule',exact:true}).waitFor({timeout:5000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'en');
 await page.goto(base+'/schedule?lang=zh');
 await page.getByRole('heading',{name:'2027 春季赛赛程',exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Season bilingual Edge: shared ZH/EN across registration, schedule, my-registration and header switch, live cutoff/capacity/released schedule formats, mobile menu, 390/1280 no overflow passed');
}finally{await browser.close();}
