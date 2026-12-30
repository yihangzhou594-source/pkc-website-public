import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',browser=await chromium.launch({channel:'msedge',headless:true}),context=await browser.newContext({viewport:{width:390,height:850}}),page=await context.newPage(),errors=[];
let role='captain',emptyFixture=false,availabilityFailure=false,availabilityReads=0,requests=[];
let dual=false,holdPoll=null;const writes=[];
const prior=new Date(Date.now()-3*86400000).toISOString(),future=new Date(Date.now()+86400000).toISOString(),later=new Date(Date.now()+3*86400000).toISOString();
const match=(id,time,opp,active=true)=>({id,code:id.toUpperCase(),round:1,stage:'小组赛',team_a:'team-me',team_b:'team-'+opp,team_a_name:'合成队伍',team_b_name:opp,best_of:3,scheduled_at:time,duration_minutes:90,referee_id:'ref',referee_name:'合成裁判',published:1,event_release_active:active?1:0,crew_valid:1,version:1});
const dashboard=()=>({user:{id:'synthetic-player',alias:'合成选手',role,enabled:true,version:1,team_id:role==='admin'?null:'team-me',...(dual?{dual:true,active_identity:role==='admin'?'admin':'player'}:{})},formalEnabled:true,registrationAuth:true,mainEnabled:false,teams:[{id:'team-me',name:'合成队伍'}],matches:emptyFixture?[]:[match('late',later,'稍后队伍'),match('old',prior,'往日队伍'),match('next',future,'下一场队伍'),match('hold',new Date(Date.now()+3600000).toISOString(),'待核对队伍',false)],documents:emptyFixture?[]:[{id:'doc1',kind:'report',title:'合成文书',match_id:'next',state:'draft',updated_at:future}],people:[],invites:[]});
const notices=[{key:'read',kind:'match',action:false,section:'schedule',time:prior,seen_at:prior},{key:'task',kind:'availability',action:true,section:'event-availability',time:future,seen_at:null},{key:'new',kind:'document',action:false,section:'documents',time:later,seen_at:null}];
const poll={match_id:'next',match_version:1,release_revision:1,team_a_name:'合成队伍',team_b_name:'下一场队伍',round:'第1轮',code:'NEXT',deadline:new Date(Date.now()+12*3600000).toISOString(),slots:[future,later],reply_revision:0,choices:[],poll_revision:1};
await context.addInitScript(()=>localStorage.setItem('pkc-language-preference','zh'));page.on('pageerror',e=>errors.push(e.message));
await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
 if(req.method()==='POST')writes.push(u.pathname);
 if(u.pathname==='/api/auth/identity'&&dual&&req.method()==='POST'){role=req.postDataJSON().identity==='admin'?'admin':'member';return route.fulfill({json:{}});}
 if(['/api/dashboard','/api/session'].includes(u.pathname))return route.fulfill({json:dashboard()});
 if(u.pathname==='/api/notifications')return route.fulfill({json:{items:emptyFixture?[]:notices}});
 if(u.pathname==='/api/notifications/read'){const x=req.postDataJSON();requests.push(x);notices.find(y=>y.key===x.key).seen_at=new Date().toISOString();return route.fulfill({json:{seen_at:notices.find(y=>y.key===x.key).seen_at}});}
 if(u.pathname==='/api/event/availability'){
  availabilityReads++;
  // Bind the response to the requesting identity, not the identity at delivery.
  const rows=emptyFixture||role==='admin'?[]:[poll];
  if(holdPoll){const wait=holdPoll;holdPoll=null;await wait;}
  if(availabilityFailure)return route.fulfill({status:availabilityFailure===401?401:503});
  if(req.method()==='POST'){const p=req.postDataJSON();requests.push(p);poll.reply_revision=1;poll.choices=p.choices;}
  return route.fulfill({json:rows});
 }
 if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
 const file=u.pathname==='/'?'./public/index.html':u.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':u.pathname.endsWith('.woff2')?'../../site'+u.pathname:'./public'+u.pathname;
 try{return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':u.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
});
async function nav(key){const t=page.locator('#navToggle');if(await t.getAttribute('aria-expanded')==='false')await t.click();await page.locator('#nav [data-nav='+key+']').click();await page.waitForFunction(()=>!document.documentElement.classList.contains('oa-drawer-open'));}
const shot=async name=>{const dir=process.env.PKC_QA_SCREENSHOT_DIR;if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png',fullPage:true,animations:'disabled'});}};
async function checkPlayerRoutes(){
 const work=page.locator('#view'),weekly='https://pkc.example.invalid/season2027/my-registration#weekly-availability';
 const single=work.locator('.player-weekly-action button'),schedule=work.locator('.player-next-match button');
 const focus=el=>el.evaluate(node=>node===document.activeElement);
 const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 async function openAs(next,isDual=false){
  role=next;dual=isDual;emptyFixture=false;availabilityFailure=false;
  // The original notification scenario saved a vote. Each role here starts with a fresh poll.
  poll.reply_revision=0;poll.choices=[];
  await page.goto(origin);await work.locator(next==='admin'?'.metric':'.player-overview').first().waitFor();
  await page.evaluate(()=>window.pkcLanguage.set('zh'));
 }
 async function changeIdentity(){
  const toggle=page.locator('#navToggle');
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await page.locator('.identity-switch').click();
 }
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:850});
  const beforeWrites=writes.length;
  for(const who of ['captain','member']){
   await openAs(who);
   const action=work.locator('.player-weekly-action a');
   assert.equal(await action.textContent(),who==='captain'?'填写并汇总可用时间':'填写我的可用时间');
   assert.equal(await action.getAttribute('href'),weekly);
   assert((await action.boundingBox()).height>=44);await fits();await shot(who+'-'+width);
   await schedule.press('Enter');
   const back=work.getByRole('button',{name:'返回我的队伍',exact:true});
   await back.waitFor();assert((await back.boundingBox()).height>=44);await fits();
   if(who==='captain')await shot('matches-'+width);
   await back.press('Enter');assert(await focus(schedule));
   const n=availabilityReads;
   await single.press('Enter');await work.locator('input[type=checkbox]').first().waitFor();
   const heading=work.locator('.player-poll-heading h2'),summary=work.locator('details > summary');
   assert(await focus(heading));assert.equal(availabilityReads,n+1);
   assert.equal(await work.locator('input:checked').count(),0);assert.equal(await work.locator('.weekly-main-link').isVisible(),false);
   assert(await summary.isVisible());await fits();if(who==='captain')await shot('direct-'+width);
   await page.keyboard.press('Tab');assert(await focus(work.locator('input[type=checkbox]').first()));
   await summary.press('Enter');assert(await work.locator('.weekly-main-link').isVisible());
   assert.equal(await work.locator('.weekly-main-link').getAttribute('href'),weekly);
   await page.evaluate(()=>window.pkcLanguage.set('en'));
   assert.match(await summary.innerText(),/weekly availability/i);await fits();
   await nav('home');assert.equal(await action.textContent(),who==='captain'?'Vote and submit team availability':'Vote on my availability');
   await schedule.click();await work.getByRole('button',{name:'Back to my team',exact:true}).click();assert(await focus(schedule));await fits();
  }
  await openAs('admin');assert.equal(await work.locator('.player-weekly-action').count(),0);await shot('admin-'+width);
  await openAs('admin',true);assert.equal(await single.count(),0);assert.equal(writes.length,beforeWrites);
  await changeIdentity();await single.waitFor();assert.equal(await work.locator('.player-weekly-action a').textContent(),'填写我的可用时间');
  const delayed=Promise.withResolvers();holdPoll=delayed.promise;
  const finished=page.waitForEvent('requestfinished',r=>r.url()===origin+'/api/event/availability');
  await single.click();await work.locator('.player-poll-heading h2').waitFor();
  await nav('home');await single.waitFor();await schedule.focus();
  delayed.resolve();await finished;await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert(await focus(schedule));assert.equal(await work.locator('form,.player-poll-heading').count(),0);
  // Keep the member response in flight across an actual switch on this shared route.
  const switching=Promise.withResolvers(),priorReads=availabilityReads;
  holdPoll=switching.promise;
  const pending=page.waitForRequest(r=>r.method()==='GET'&&r.url()===origin+'/api/event/availability');
  await single.click();const memberGet=await pending;
  await work.locator('.player-poll-heading h2').waitFor();
  const oldFinished=page.waitForEvent('requestfinished',r=>r===memberGet);
  await changeIdentity();
  const adminEmpty=work.getByText(/暂无可约时场次/);await adminEmpty.waitFor();
  assert.equal(await page.locator('#identity .nav-label').textContent(),'赛事管理');
  const adminTitle=work.locator('h1');await adminTitle.focus();
  switching.resolve();await oldFinished;
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert(await focus(adminTitle));assert(await adminEmpty.isVisible());assert.equal(availabilityReads,priorReads+2);
  assert.equal(await work.locator('form,.player-poll-heading,.weekly-main-link').count(),0);
  await nav('home');await work.locator('.metric').first().waitFor();assert.equal(await single.count(),0);
  assert.deepEqual(writes.slice(beforeWrites),['/api/auth/identity','/api/auth/identity']);await fits();
 }
 await openAs('captain');
 const reads=availabilityReads,changes=writes.length;
 availabilityFailure=503;await single.click();await work.getByText(/暂时无法读取单场比赛约时/).waitFor();
 assert.equal(await work.locator('form').count(),0);assert.equal(availabilityReads,reads+1);
 availabilityFailure=false;await work.getByRole('button',{name:'重新读取单场约时'}).click();
 await work.locator('input[type=checkbox]').first().waitFor();assert.equal(availabilityReads,reads+2);
 assert(await work.locator('.weekly-main-link').isVisible());assert.equal(writes.length,changes);
 await nav('home');availabilityFailure=401;await single.click();
 await page.getByText('登录状态已失效，请重新登录。',{exact:true}).waitFor();
 assert.equal(await work.getByRole('button',{name:'重新读取单场约时'}).count(),0);
 assert.equal(await work.locator('.weekly-main-link').count(),0);assert.equal(availabilityReads,reads+3);assert.equal(writes.length,changes);
 await openAs('captain');await page.evaluate(()=>{window.pkcEvent=undefined;});await single.click();
 await work.getByRole('button',{name:'重新加载',exact:true}).waitFor();
 assert.equal(await work.locator('.player-poll-heading,details').count(),0);assert.equal(availabilityReads,reads+3);
 console.log('Edge 390/1280: player actions, keyboard return, collapsed weekly link, bilingual, identity switch during late GET, 503 retry, 401 and absent module passed');
}
try{
 await page.goto(origin);await page.locator('#navToggle').waitFor();await shot('home');
 if(process.env.PKC_UI_AUDIT_BEFORE==='1'){await nav('matches');await shot('matches');await nav('event-availability');await page.getByText('尚未反馈。',{exact:true}).waitFor();await shot('availability');console.log('Baseline real Edge screenshots recorded');}
 else{
  const home=page.locator('#view');await page.getByRole('heading',{name:'我的队伍',exact:true}).waitFor();assert(await home.getByText('合成队伍',{exact:true}).isVisible());const next=home.locator('.player-next-match');assert(await next.getByText(/下一场队伍/).isVisible());assert.equal(await next.getByText(/待核对队伍/).count(),0);assert.equal(await home.getByRole('link',{name:'填写并汇总可用时间'}).getAttribute('href'),'https://pkc.example.invalid/season2027/my-registration#weekly-availability');assert.equal(await home.getByText('可见比赛',{exact:true}).count(),0);
  await home.getByRole('button',{name:'查看比赛安排',exact:true}).click();await page.getByRole('heading',{name:'即将举行'}).waitFor();const groups=home.locator('.player-match-group');assert.match(await groups.nth(0).locator('.player-match-list li').nth(0).innerText(),/下一场队伍/);assert.match(await groups.nth(0).locator('.player-match-list li').nth(1).innerText(),/稍后队伍/);assert.equal(await groups.nth(0).getByText(/待核对队伍/).count(),0);assert(await groups.nth(1).getByText(/待核对队伍/).isVisible());assert.equal(await home.locator('button.primary').filter({hasText:'报告工作人员问题'}).count(),0);await shot('matches');
  await nav('documents');await page.getByRole('button',{name:'新建文书',exact:true}).waitFor();const search=page.getByRole('searchbox',{name:'搜索文书'});await search.fill('missing');await page.getByText('未找到符合搜索条件的文书。',{exact:true}).waitFor();await page.getByRole('button',{name:'清除搜索'}).click();assert.equal(await search.inputValue(),'');assert(await page.getByRole('button',{name:'查看文书：合成文书'}).isVisible());await shot('documents');
  await nav('notifications');await page.getByRole('heading',{name:'待办事项',exact:true}).waitFor();await page.getByRole('heading',{name:'未读通知',exact:true}).waitFor();await page.getByRole('heading',{name:'已阅通知',exact:true}).waitFor();assert.match(await home.locator('.notice-items .notice-item').first().innerText(),/待办理/);await home.getByRole('button',{name:'前往办理',exact:true}).click();await page.getByRole('heading',{name:'单场比赛约时',exact:true}).waitFor();await page.getByText('尚未反馈。',{exact:true}).waitFor();assert.equal(await home.getByRole('link',{name:'前往队内投票及正式提交'}).getAttribute('href'),'https://pkc.example.invalid/season2027/my-registration#weekly-availability');await home.locator('form input[type=checkbox]').first().check();await home.getByRole('button',{name:'保存可赛时间'}).click();await page.getByText('已反馈，可在截止前修改。',{exact:true}).waitFor();assert.deepEqual(requests.at(-1).choices,[0]);assert.equal(requests.at(-1).action,'reply');await shot('availability');
  availabilityFailure=true;await nav('event-availability');await home.getByText(/暂时无法读取单场比赛约时/).waitFor();assert.equal(await home.getByText(/暂无单场约时待反馈/).count(),0);availabilityFailure=false;await home.getByRole('button',{name:'重新读取单场约时'}).click();await home.getByText('已反馈，可在截止前修改。',{exact:true}).waitFor();assert(availabilityReads>=3);
  role='member';emptyFixture=true;await page.goto(origin);await page.getByRole('heading',{name:'我的队伍',exact:true}).waitFor();assert(await home.getByRole('link',{name:'填写我的可用时间'}).isVisible());assert.equal(await home.getByRole('link',{name:'填写并汇总可用时间'}).count(),0);assert(await home.getByText(/本队暂无已正式发布的未来比赛/).isVisible());await nav('documents');await home.getByText(/暂无本队可查看的文书/).waitFor();assert.equal(await home.getByRole('searchbox').count(),0);assert.equal(await home.getByRole('button',{name:'新建文书'}).count(),0);await nav('event-availability');await home.getByText(/暂无单场约时待反馈/).waitFor();assert(await home.getByRole('link',{name:'前往队内投票',exact:true}).isVisible());await shot('member-empty');
  await nav('home');await page.evaluate(()=>window.pkcLanguage.set('en'));await page.getByRole('heading',{name:'My Team',exact:true}).waitFor();assert(await home.getByRole('link',{name:'Vote on my availability'}).isVisible());assert(await home.getByText('合成队伍',{exact:true}).isVisible());
  await checkPlayerRoutes();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.setViewportSize({width:1280,height:850});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('Real Edge player workbench: role-specific first action, upcoming confirmed ordering, documents search/empty, grouped notifications, exact original poll submission/retry, English and mobile/desktop layout');
 }
 assert.deepEqual(errors,[]);
}finally{await context.close();await browser.close();}
