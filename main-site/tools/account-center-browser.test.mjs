import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile, mkdir} from 'node:fs/promises';
import path from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const output=process.env.PKC_ACCOUNT_SCREENSHOTS||'.wrangler/qa-account-center';
await mkdir(output,{recursive:true});
const base='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',office='https://oa.pkc.example.invalid';
const SESSION_KEY='sb-example-project-auth-token';
const token='synthetic.session.token',subject='11111111-1111-4111-8111-111111111111';
const user={id:subject,email:'3030000000@accounts.legacy.pkc.example.invalid',is_anonymous:false,user_metadata:{nickname:'合成帳號'},identities:[{provider:'email'}]};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8','.json':'application/json'};
const seasonState={id:'2027-spring',revision:2,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:true};
const schedule={id:'2027-spring',schedule_public:true,archived:false,server_time:'2027-01-25T10:00:00.000Z',matches:[{match_id:'m-one',match_version:1,release_revision:1,code:'R1-M1',round:'第一轮',team_a_name:'合成青龍隊',team_b_name:'合成白虎隊',scheduled_at:'2027-01-25T12:00:00.000Z',best_of:3,status:'open',referee_name:'合成裁判'}]};
const rpcCalls=[];let mineAuth=null,mineCalls=0;
let blockPredictions=true,releasePredictions;const predictionGate=new Promise(resolve=>releasePredictions=resolve);
let failRpc=null,failMode="http",failPrediction=false,appState="approved",appCancelled=false,reviewState="ready",acceptedTeamStatus="active",blockedRegistrationToken=null,unblockRegistration=null,registrationGate=null,blockedRequests=0;
const refreshedToken="synthetic.refreshed.token",anotherToken="synthetic.another.token";
const anotherUser={...user,id:"22222222-2222-4222-8222-222222222222",email:"synthetic@example.invalid",user_metadata:{nickname:"Another Google"},identities:[{provider:"google"}]};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({locale:'zh-HK',viewport:{width:390,height:844}});
 await context.addInitScript(()=>{window.qaGuestFlash=false;const inspect=()=>{const e=document.querySelector('.login-layout');if(e&&(true))window.qaGuestFlash=true;};new MutationObserver(inspect).observe(document,{subtree:true,childList:true,attributes:true});document.addEventListener('DOMContentLoaded',inspect);});
 await context.addInitScript(([key,value,user])=>{try{localStorage.setItem(key,JSON.stringify({access_token:value,refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user}));}catch{}},[SESSION_KEY,token,user]);
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  const cors={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(url.origin===provider){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   if(url.pathname==='/auth/v1/settings')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({external:{google:false}})});
   if(url.pathname==='/auth/v1/user')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(request.headers().authorization==='Bearer '+anotherToken?anotherUser:user)});
   if(url.pathname.startsWith('/rest/v1/rpc/')){
    const name=url.pathname.slice('/rest/v1/rpc/'.length);rpcCalls.push(name);
    if(name===failRpc){if(failMode==='offline')return route.abort('internetdisconnected');return route.fulfill({status:failMode==='login'?401:503,headers:cors,body:'{}'});}
    const bearer=request.headers()['authorization'];assert([token,refreshedToken,anotherToken].some(x=>bearer==='Bearer '+x),'2027 RPC must use a synthetic HKUL session');
    if(name==='pkc_spring_application_v2'&&bearer==='Bearer '+blockedRegistrationToken){blockedRequests++;await registrationGate;}
    const args=request.postData()?JSON.parse(request.postData()):{};
    assert.deepEqual(args,{});
    let body=null;
    if(name==='pkc_event_public_v1')body=seasonState;
    else if(name==='pkc_spring_application_v2')body={version:2,state:bearer==='Bearer '+anotherToken?'not_started':appState,cancelled:appCancelled,real_intake:false,pics_version:'pics-v1',card_version:'card-v1'};
    else if(name==='pkc_spring_review_v2')body={state:reviewState,team_status:acceptedTeamStatus,slot:3,team_id:'team-uuid',role:'captain',team_name:'青龍隊',version:'att-v1',terms:'合成承诺原文',membership_id:'membership-uuid',confirmed_at:'2027-01-10T02:00:00Z',can_confirm:true,members:[{alias:'合成隊長',confirmed:true,self:true}],revision:'a'.repeat(64)};
    else if(name==='pkc_spring_lobby_v2')body={teams:[],free_players:[],requests:[],own:{name:'青龍隊',revision:3,captain:true,lanes:['中路']}};
    else if(name==='get_prediction_dashboard')body={my_summary:{group_points:999,knockout_points:0,group_submissions:9,knockout_submissions:9}};
    return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});
   }
   if(url.pathname.startsWith('/rest/v1/'))return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:'[]'});
   return route.fulfill({status:404,headers:cors});
  }
  if(url.origin===office){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   if(url.pathname==='/api/predictions/public'){if(blockPredictions)await predictionGate;if(failPrediction)return route.fulfill({status:503,headers:cors,body:'{}'});return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(schedule)});}
   if(url.pathname==='/api/predictions/mine'){
    assert.equal(request.method(),'POST');mineCalls++;mineAuth=request.headers()['authorization'];
    return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({predictions:[{match_id:'m-one',match_version:1,release_revision:1,winner:'a',score_a:null,score_b:null}]})});
   }
   return route.fulfill({status:404,headers:cors});
  }
  if(url.origin!==base||request.method()!=='GET')return route.abort();
  let pathname=url.pathname;
  if(pathname==='/login')pathname='/login.html';
  if(pathname==='/register')pathname='/season2027/registration.html';
  if(pathname==='/predictions')pathname='/predictions.html';
  if(pathname==='/history')pathname='/season2027/history.html';
  if(pathname==='/rules')pathname='/season2027/rules.html';
  const file=path.resolve('site','.'+pathname);
  if(!file.startsWith(path.resolve('site')))return route.fulfill({status:404});
  try{return route.fulfill({status:200,headers:{'content-type':mime[path.extname(file)]||'application/octet-stream'},body:await readFile(file)});}
  catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>{if(!/Minified React error #418/.test(e.message))errors.push(e.message)});
 await page.goto(base+'/login');
 await page.getByRole('heading',{name:'个人中心',exact:true}).waitFor();
 await page.getByRole('heading',{name:'2027 春季赛 · 当前赛季',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.qaGuestFlash),false,'existing signed-in user must never see guest UI during initial navigation');
 const account=page.locator('.spring-account');
 // The observable registration result must not wait for the slow predictions endpoint.
 await account.getByText('待队长提交正式报名',{exact:false}).waitFor({timeout:4000});
 blockPredictions=false;releasePredictions();
 await account.getByText('已公布 1 场 · 我的竞猜记录 1 条',{exact:false}).waitFor();
 const text=await account.textContent();
 for(const expected of ['正式报名已开放','待队长提交正式报名','队伍：青龍隊','队长','已确认参赛时间承诺','申请版本 2','未使用的账户积分跨赛季继承。'])assert(text.includes(expected),'missing '+expected+' in '+text);
 assert.equal(await page.getByRole('link',{name:'查看我的 2027 报名状态',exact:true}).getAttribute('href'),'/season2027/my-registration.html');
 assert.equal(await account.locator('article').count(),2);
 assert.equal(await account.locator('.spring-account-actions a').count(),3);
 assert.equal(await page.getByRole('link',{name:'通知与待办',exact:true}).getAttribute('href'),'/season2027/notifications');
 assert.equal(await page.getByRole('link',{name:'查看赛程与竞猜本人记录 →',exact:true}).getAttribute('href'),'/predictions');
 const mainText=await page.locator('main').textContent();
 for(const old of ['我的比赛信息','队伍与邀请码','赛宝报名','上屆舊隊','OLD_GAME_ID','999 组','999 场'])assert(!mainText.includes(old),'previous-season information still shown: '+old);
 for(const name of ['pkc_event_public_v1','pkc_spring_application_v2','pkc_spring_review_v2'])assert(rpcCalls.includes(name),'missing RPC '+name);
 assert(!rpcCalls.includes('pkc_spring_lobby_v2'),'account summary needs no recruitment contacts');
 assert(!rpcCalls.includes('get_prediction_dashboard'),'old-season prediction dashboard must not be loaded');
 assert(!rpcCalls.includes('update_tournament_identity'));
 assert.equal(mineCalls,1);assert.equal(mineAuth,'Bearer '+token);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.screenshot({path:path.join(output,'account-center-390.png'),fullPage:true});
 // Shared language state: the existing header switch also switches the 2027 account block and is stored for other pages.
 await page.locator('button.language-switch').click();
 await page.getByRole('heading',{name:'Spring 2027 · Current Season',exact:true}).waitFor();
 const enText=await account.textContent();
 for(const expected of ['Registration open','Ready for the captain to submit','Team: 青龍隊','Attendance commitment confirmed','Application version 2','Published matches: 1 · My predictions: 1'])assert(enText.includes(expected),'missing EN '+expected+' in '+enText);
 assert.equal(await page.getByRole('link',{name:'Open My Spring 2027 Registration',exact:true}).getAttribute('href'),'/season2027/my-registration.html');
 assert.equal(await page.evaluate(()=>localStorage.getItem('hoks-language')),'en');
 await page.setViewportSize({width:1280,height:900});
 await page.reload();
 await page.getByRole('heading',{name:'Spring 2027 · Current Season',exact:true}).waitFor();
 await page.locator('.spring-account').getByText(/Registration open/).waitFor();
 assert((await page.locator('.spring-account').textContent()).includes('Registration open'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.screenshot({path:path.join(output,'account-center-en-1280.png'),fullPage:true});
 // Each independent failure is explicit; a retry reads only that section.
 failRpc='pkc_spring_application_v2';await page.reload();
 await account.getByText('Registration status could not be confirmed.',{exact:false}).waitFor();
 assert(!((await account.locator('.spring-account-current').textContent()).includes('Registration open')));
 await account.getByText('Published matches: 1 · My predictions: 1',{exact:false}).waitFor();
 failRpc=null;await account.getByRole('button',{name:'Retry registration status'}).click();await account.getByText('Ready for the captain to submit',{exact:false}).waitFor();
 failRpc='pkc_spring_review_v2';await page.reload();await account.getByText('Registration status could not be confirmed.',{exact:false}).waitFor();assert(!(await account.locator('.spring-account-current').textContent()).includes('Not in a team yet'));
 failRpc=null;reviewState='accepted';await account.getByRole('button',{name:'Retry registration status'}).click();await account.getByText('Accepted — roster locked',{exact:false}).waitFor();await account.getByText('Team: 青龍隊 · Slot: 3',{exact:false}).waitFor();
 acceptedTeamStatus='withdrawn';await page.reload();await account.getByText('Team withdrawn',{exact:false}).waitFor();assert(!(await account.locator('.spring-account-current').textContent()).includes('Accepted — roster locked'));acceptedTeamStatus='active';
 failPrediction=true;await page.reload();await account.getByText('Prediction records could not be confirmed.',{exact:false}).waitFor();await account.getByText('Accepted — roster locked',{exact:false}).waitFor();
 failPrediction=false;await account.getByRole('button',{name:'Retry prediction status'}).click();await account.getByText('Published matches: 1 · My predictions: 1',{exact:false}).waitFor();
 failRpc='pkc_spring_application_v2';failMode='offline';await page.reload();await account.getByText('Registration status could not be confirmed.',{exact:false}).waitFor();
 failMode='login';await account.getByRole('button',{name:'Retry registration status'}).click();await account.getByText('Could not verify sign-in for registration.',{exact:false}).waitFor();
 failRpc=null;failMode='http';appCancelled=true;appState='returned';await account.getByRole('button',{name:'Retry registration status'}).click();await account.getByText('Pre-registration withdrawn',{exact:false}).waitFor();assert(!(await account.locator('.spring-account-current').textContent()).includes('Pre-registration returned'));appCancelled=false;
 appState='not_started';await page.reload();await account.getByText('Pre-registration not submitted',{exact:false}).waitFor();
 // Reverse direction: slow registration doesn't block predictions. Then refresh the same subject's token while old read remains in flight.
 appState='approved';reviewState='ready';blockedRegistrationToken=token;registrationGate=new Promise(resolve=>unblockRegistration=resolve);await page.reload();
 await account.getByText('Published matches: 1 · My predictions: 1',{exact:false}).waitFor();assert.equal(blockedRequests,1);await account.getByText('Loading Spring 2027 status…',{exact:false}).waitFor();
 const broadcast=async (activeUser,activeToken,event)=>page.evaluate(({key,user,token,event})=>{const value={access_token:token,refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user};localStorage.setItem(key,JSON.stringify(value));const c=new BroadcastChannel(key);c.postMessage({event,session:value});c.close()}, {key:SESSION_KEY,user:activeUser,token:activeToken,event});
 await broadcast(user,refreshedToken,'TOKEN_REFRESHED');await account.getByText('Ready for the captain to submit',{exact:false}).waitFor();
 unblockRegistration();blockedRegistrationToken=null;await page.waitForTimeout(150);assert((await account.locator('.spring-account-current').textContent()).includes('Team: 青龍隊'));
 // New subject is a Google-only site account. An abandoned old-subject request must never paint the old team after switching.
 blockedRegistrationToken=refreshedToken;registrationGate=new Promise(resolve=>unblockRegistration=resolve);
 await broadcast(user,token,'TOKEN_REFRESHED');await account.getByText('Ready for the captain to submit',{exact:false}).waitFor();
 await broadcast(user,refreshedToken,'TOKEN_REFRESHED');await account.getByText('Loading Spring 2027 status…',{exact:false}).waitFor();
 await broadcast(anotherUser,anotherToken,'SIGNED_IN');await account.getByText('Pre-registration not submitted',{exact:false}).waitFor();
 unblockRegistration();await page.waitForTimeout(250);assert(!(await account.locator('.spring-account-current').textContent()).includes('青龍隊'));assert((await account.locator('.spring-account-current').textContent()).includes('Pre-registration not submitted'));

 assert.deepEqual(errors,[]);
 console.log('Account centre Edge: independent slow calls, 503/offline/401, exact retry, withdrawn/accepted/cancelled/no application, token refresh, changed Google subject and stale response, bilingual 390/1280 passed');
}finally{await browser.close();}
