import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import worker from './worker.mjs';
import {createTestDb} from './test-db.mjs';
const req=createRequire(import.meta.url),{chromium}=req(process.env.PKC_PLAYWRIGHT_MODULE||'playwright'),home=fileURLToPath(new URL('.',import.meta.url)),DB=await createTestDb(),main='https://example-project.supabase.invalid';
const rival='44444444-4444-4444-8444-444444444444',rivalTeam='55555555-5555-4555-8555-555555555555';
const player='11111111-1111-4111-8111-111111111111',admin='22222222-2222-4222-8222-222222222222',team='33333333-3333-4333-8333-333333333333';
const auth=s=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:s,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
const env={DB,OA_BOOTSTRAP_SECRET:'a'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_REGISTRATION_AUTH_ENABLED:'1',ASSETS:{async fetch(request){
 const requested=new URL(request.url).pathname;
 const asset=requested==='/'?'/index.html':requested;
 const brand=asset==='/hoks-logo-transparent.png'||asset.endsWith('.woff2');
 const mime={'.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'};
 return new Response(await fs.readFile(home+(brand?'/../../site':'/public')+asset),{headers:{'Content-Type':mime[path.extname(asset)]||'text/html; charset=utf-8'}});
}}};
globalThis.fetch=async(u,o)=>{const subject=JSON.parse(Buffer.from(o.headers.Authorization.split('.')[1],'base64url')).sub;switch(new URL(u).pathname){case '/auth/v1/user':return Response.json({id:subject});case '/rest/v1/site_accounts':return Response.json([{user_id:subject}]);case '/rest/v1/rpc/pkc_oa_registration_identity_v1':return Response.json(subject===rival?{season:'2027-spring',team_id:rivalTeam,team_name:'对阵测试队',role:'captain',alias:'乙队队长'}:subject===player?{season:'2027-spring',team_id:team,team_name:'测试新赛季队',role:'captain',alias:'测试队长'}:null);default:throw Error('unexpected API')}};
const server=http.createServer(async(q,r)=>{const chunks=[];for await(const chunk of q)chunks.push(chunk);const body=Buffer.concat(chunks);try{if(q.url==='/api/auth/main/login'){const data=JSON.parse(body);assert.ok(Object.keys(data).every(k=>['accessToken','inviteToken'].includes(k)))}const response=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+q.url,{method:q.method,headers:q.headers,...(['GET','HEAD'].includes(q.method)?{}:{body})}),env);r.statusCode=response.status;for(const [k,v] of response.headers)r.setHeader(k,v);r.end(Buffer.from(await response.arrayBuffer()))}catch(e){console.error(e.message);r.statusCode=500;r.end('test fail')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));env.OA_PUBLIC_ORIGIN='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true}),ctx=await browser.newContext({viewport:{width:390,height:844}}),page=await ctx.newPage();
await ctx.route(main+'/**',async route=>{const req=route.request();if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':env.OA_PUBLIC_ORIGIN,'access-control-allow-methods':'POST,OPTIONS','access-control-allow-headers':'apikey,content-type'}});const {email,password}=req.postDataJSON();assert.equal(password,'synthetic-password');const s=email.startsWith('3030000001')?player:admin;return route.fulfill({status:200,headers:{'access-control-allow-origin':env.OA_PUBLIC_ORIGIN,'content-type':'application/json'},body:JSON.stringify({access_token:auth(s)})})});
const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(new URL(r.url()).pathname));
const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};
const sideClick=async name=>{await openSidebar(page);await page.getByRole('button',{name,exact:true}).click()};
const nav=async label=>{await openSidebar(page);await page.getByRole('navigation').getByRole('button',{name:label,exact:true}).click()};
const btn=label=>page.getByRole('button',{name:label,exact:true});
const localPost=async(path,body,cookie='')=>{
 const result=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+path,{method:'POST',headers:{Origin:env.OA_PUBLIC_ORIGIN,'Content-Type':'application/json',cookie},body:JSON.stringify(body)}),env);
 assert.equal(result.status,200,await result.clone().text());return result.json();
};
async function fill(uid){await page.getByLabel('官网 UID',{exact:false}).fill(uid);await page.getByLabel('官网密码',{exact:false}).fill('synthetic-password');}
try{
const bootstrap=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+'/api/auth/bootstrap',{method:'POST',headers:{Origin:env.OA_PUBLIC_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({alias:'主席测试',secret:env.OA_BOOTSTRAP_SECRET})}),env);
const chairKey=(await bootstrap.clone().json()).loginKey;
const captainHome=async()=>{
 await page.getByRole('heading',{name:'我的队伍',exact:true}).waitFor();
 const weekly=page.getByRole('link',{name:'填写并汇总可用时间',exact:true});
 assert.equal(await weekly.getAttribute('href'),'https://pkc.example.invalid/season2027/my-registration#weekly-availability');
 assert.equal(await page.getByRole('link',{name:'填写我的可用时间',exact:true}).count(),0);
};
const c=bootstrap.headers.get('set-cookie').split(';')[0];const inv=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+'/api/invite',{method:'POST',headers:{Origin:env.OA_PUBLIC_ORIGIN,'Content-Type':'application/json',cookie:c},body:JSON.stringify({alias:'测试管理员',role:'admin',team_id:null})}),env);const token=(await inv.json()).token;
let configRequests=0;
await page.route('**/api/auth/main/config',async route=>{configRequests++;if(configRequests===1||configRequests===3)return route.fulfill({status:503,json:{message:'synthetic temporary failure'}});return route.continue()});
await page.goto(env.OA_PUBLIC_ORIGIN);
// A signed-out visit checks renewal before rendering login. Both reads can fail
// independently. Require a separate deliberate retry for each without any login POST.
const reconnect=page.getByRole('button',{name:'重新连接',exact:true});
await reconnect.waitFor({timeout:6500});assert.equal(configRequests,1);
assert.equal(await page.getByRole('button',{name:'重试加载官网登录',exact:true}).count(),0);
await reconnect.click();
const retryLogin=page.getByRole('button',{name:'重试加载官网登录',exact:true});
await retryLogin.waitFor({timeout:6500});assert.equal(configRequests,3);
assert.equal(requests.filter(path=>path==='/api/auth/main/login').length,0);
await retryLogin.click();
await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();
assert.equal(configRequests,4,'each explicit retry loads its own fresh config');
assert.equal(await page.getByRole('button',{name:'重试加载官网登录',exact:true}).count(),0);
assert.equal(await page.locator('form[action="/api/auth/redeem"]').count(),0);
const reset=page.getByRole('link',{name:'忘记密码？',exact:true});
const password=page.getByLabel('官网密码',{exact:false});
const toggle=page.locator('button.password-toggle');
assert.equal(await toggle.getAttribute('aria-label'),'显示密码');
assert.equal(await reset.getAttribute('href'),'https://pkc.example.invalid/login');
assert.equal(await reset.getAttribute('rel'),'noopener noreferrer');
for(const width of [360,1280]){
 await page.setViewportSize({width,height:900});
 const start=await password.boundingBox(),eye=await toggle.boundingBox(),link=await reset.boundingBox();
 assert(start&&eye&&link);
 assert(eye.x>start.x+start.width/2&&eye.x+eye.width<=start.x+start.width&&eye.y>=start.y&&eye.y+eye.height<=start.y+start.height);
 assert(eye.width>=44&&eye.height>=44&&link.y>=start.y+start.height);
 assert.equal(await toggle.getAttribute('type'),'button');
 assert.equal(await toggle.getAttribute('aria-controls'),await password.getAttribute('id'));
 assert.equal(await password.getAttribute('type'),'password');
 assert.equal(await toggle.getAttribute('aria-pressed'),'false');
 const eyePath=await toggle.locator('svg path').getAttribute('d');
 await password.fill('synthetic-password');
 const before=requests.filter(p=>p==='/auth/v1/token'||p==='/api/auth/main/login').length;
 await password.focus();
 await page.keyboard.press('Tab');
 assert(await toggle.evaluate(el=>el===document.activeElement));
 await page.keyboard.press('Space');
 assert.equal(await password.getAttribute('type'),'text');
 assert.equal(await toggle.getAttribute('aria-pressed'),'true');
 assert.equal(await toggle.getAttribute('aria-label'),'隐藏密码');
 assert.notEqual(await toggle.locator('svg path').getAttribute('d'),eyePath);
 assert.equal(await password.inputValue(),'synthetic-password');
 await page.keyboard.press('Enter');
 assert.equal(await password.getAttribute('type'),'password');
 assert.equal(await toggle.getAttribute('aria-pressed'),'false');
 assert.equal(await toggle.getAttribute('aria-label'),'显示密码');
 assert.equal(requests.filter(p=>p==='/auth/v1/token'||p==='/api/auth/main/login').length,before);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await password.fill('');
 if(process.env.PKC_SCREENSHOTS){
  await page.reload();
  await toggle.waitFor({state:'visible'});
  await page.locator('img.brand-mark').evaluate(img=>img.decode());
  await page.evaluate(()=>document.fonts.ready);
  await fs.mkdir(process.env.PKC_SCREENSHOTS,{recursive:true});
  await page.screenshot({path:path.join(process.env.PKC_SCREENSHOTS,'oa-password-'+width+'.png')});
 }
}
await page.setViewportSize({width:390,height:844});
await fill('3030000001');await page.getByRole('button',{name:'使用官网账号登录',exact:true}).click();await captainHome();
assert(!requests.includes('/api/session'));await nav('文书中心');assert.equal(await btn('新建文书').count(),0);
await sideClick('退出登录');await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();await fill('3030000002');await toggle.click();await page.getByRole('button',{name:'使用官网账号登录',exact:true}).click();await page.getByText('尚未确认本届报名成功，或管理员邀请码无效。首次激活请在官网账号登录表单填写邀请码。',{exact:true}).waitFor();
assert.equal(await password.getAttribute('type'),'password');
assert.equal(await toggle.getAttribute('aria-pressed'),'false');
assert.equal(await password.inputValue(),'');
await fill('3030000002');const invite=page.getByLabel('首次管理员激活：一次性邀请码（选填）',{exact:false});
assert(await invite.isVisible());assert(!(await invite.evaluate(el=>el.required)));await invite.fill(token);await page.getByRole('button',{name:'使用官网账号登录',exact:true}).click();await page.getByRole('heading',{name:'管理员工作台',exact:true}).waitFor();
assert.equal(await page.locator('.identity-switch').count(),0);
assert.equal(await page.locator('.identity-note').count(),0);
assert.equal(DB.native.prepare('select count(*) n from people').get().n,3);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
const ref=DB.native.prepare("select id from people where role='admin'").get();
await localPost('/api/auth/main/login',{accessToken:auth(rival)});
const game=await localPost('/api/match/save',{code:'D1',stage:'合成演练',round:2,best_of:3,team_a:'spring27:'+team,team_b:'spring27:'+rivalTeam,referee_id:ref.id,scheduled_at:new Date(Math.max(Date.now()+86400000,Date.parse('2027-03-03T11:00:00Z'))).toISOString()},c);
await sideClick('退出登录');await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();
// Registration mode deliberately hides legacy key sign-in. Authenticate the synthetic
// chair via the real loopback Worker endpoint and keep all grants and switches in the UI.
assert.equal(await page.locator('form[action="/api/auth/login"]').count(),0);
const chairLogin=await ctx.request.post(env.OA_PUBLIC_ORIGIN+'/api/auth/login',{headers:{Origin:env.OA_PUBLIC_ORIGIN},data:{key:chairKey}});
assert.equal(chairLogin.status(),200);assert.equal((await chairLogin.json()).user.role,'chair');await page.reload();await nav('账号与队伍');
assert.equal(await page.locator('form[action="/api/team"]').count(),0);
const playerRow=page.locator('li',{hasText:'测试队长'});
page.once('dialog',dialog=>dialog.accept());
await playerRow.getByRole('button',{name:'授予管理员身份',exact:true}).click();
await page.getByText('管理员身份已授予，对方重新登录后可切换身份。',{exact:true}).waitFor();
assert((await playerRow.textContent()).includes('已授予管理员身份'));
assert.equal(DB.native.prepare('select count(*) n from oa_admin_grants').get().n,1);
await sideClick('退出登录');await fill('3030000001');await btn('使用官网账号登录').click();await captainHome();
const cookieString=async()=>(await ctx.cookies()).map(c=>c.name+'='+c.value).join('; ');
const statusWithCookie=async cookie=>(await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+'/api/dashboard',{headers:{cookie}}),env)).status;
const playerCookie=await cookieString();
assert.equal(await statusWithCookie(playerCookie),200);
assert.equal(await page.locator('.nav-label').textContent(),'我的队伍');
assert.equal(await page.locator('button.identity-switch').count(),1);assert.match(await page.locator('button.identity-switch').textContent(),/切换至赛事管理/);
assert((await page.locator('.identity-note').textContent()).includes('查看本队比赛、文书与可赛时间'));
await nav('文书中心');assert.equal(await btn('新建文书').count(),0);
DB.native.prepare("update matches set published=1,version=2 where id=?").run(game.id);
for(const width of [360,1280]){
 requests.length=0;await page.setViewportSize({width,height:840});await page.reload();await nav('文书中心');await btn('新建文书').click();
 assert.equal(requests.filter(x=>x==='/api/dashboard').length,1);assert(!requests.includes('/api/session'));
 const select=page.getByLabel('关联比赛');assert.equal(await select.inputValue(),game.id);
 assert((await select.locator('option:checked').textContent()).includes('第2轮 · 测试新赛季队 vs 对阵测试队'));
 const locked=page.getByLabel('关联队伍');assert(await locked.isDisabled());assert.equal(await locked.inputValue(),'spring27:'+team);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.getByLabel('文书类型').selectOption('report');await page.getByLabel('标题').fill('报备草稿'+width);await page.getByLabel('摘要与请求事项').fill('本队时间待核实');
 await btn('保存草稿').click();await page.getByText('草稿已保存，尚未正式流转。',{exact:true}).waitFor();
}
assert.equal(DB.native.prepare('select count(*) n from documents where team_id=? and match_version=2').get('spring27:'+team).n,2);
// Dual identity switch: independent admin scope, then back to the player's own team scope.
await sideClick('切换至赛事管理');await page.waitForFunction(()=>document.querySelector('#identity .nav-label')?.textContent==='赛事管理');await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
assert.equal(await statusWithCookie(playerCookie),401);
const adminCookie=await cookieString();
assert.notEqual(adminCookie,playerCookie);
assert.equal(await statusWithCookie(adminCookie),200);
assert.equal(await page.locator('.nav-label').textContent(),'赛事管理');
assert.equal(await page.locator('button.identity-switch').count(),1);assert.match(await page.locator('button.identity-switch').textContent(),/切换至我的队伍/);
assert((await page.locator('.identity-note').textContent()).includes('不可为本队担任裁判或办理本队相关复核'));
assert.equal(await page.getByRole('navigation').getByRole('button',{name:'账号与队伍',exact:true}).count(),0);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
await sideClick('切换至我的队伍');await page.waitForFunction(()=>document.querySelector('#identity .nav-label')?.textContent==='我的队伍');await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
assert.equal(await statusWithCookie(adminCookie),401);
assert.equal(await page.locator('.nav-label').textContent(),'我的队伍');
assert.equal(await page.locator('button.identity-switch').count(),1);assert.match(await page.locator('button.identity-switch').textContent(),/切换至赛事管理/);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
assert.deepEqual(errors,[]);console.log('Edge: password visibility and recovery layout at 360/1280 px, safe failure, registration, single-use invitation, dual identity grant and switching, scoped drafts passed');
}finally{await browser.close();server.close()}
