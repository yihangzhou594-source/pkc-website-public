import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',subject='11111111-1111-4111-8111-111111111111',sessionKey='sb-example-project-auth-token';
const token='aa.'+Buffer.from(JSON.stringify({sub:subject,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.sig';
const types={html:'text/html',js:'text/javascript',css:'text/css',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const ctx=await browser.newContext({locale:'zh-HK',viewport:{width:1280,height:850}});
 await ctx.addInitScript(({sessionKey,subject,token})=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem(sessionKey,JSON.stringify({access_token:token,user:{id:subject},expires_at:Math.floor(Date.now()/1000)+3600}));}, {sessionKey,subject,token});
 let role='captain',remember=false,active=true,dashboardStatus=200,postStatus=200,posts=0,dashReads=0,challengeStatus=503,challenges=0,challengeHeld=false,releaseChallenge=null,exchange=401,exchanges=0,logoutCalls=0,overrideUser=null;
 let errors=[];
 const snapshot=()=>({user:overrideUser||{id:'fixture',alias:'Synthetic account',role,active_identity:role==='captain'?'player':'admin',dual:true,enabled:true,version:1,team_id:role==='captain'?'synthetic-team':null},mainLinked:true,mainEnabled:true,rememberEnabled:remember,reviewProofEnabled:false,formalEnabled:false,phase2:{},teams:[],matches:[],documents:[],people:[],invites:[]});
 const serve=async (route,path,base)=>{try{const b=await readFile(new URL(path,base));return route.fulfill({body:b,contentType:types[path.split('.').pop()]||'application/octet-stream'});}catch{return route.fulfill({status:404});}};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(u.origin===oa){
   const headers={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(p==='/api/dashboard'){dashReads++;return route.fulfill({status:active?dashboardStatus:401,json:active&&dashboardStatus===200?snapshot():{},headers});}
   if(p==='/api/auth/identity'){posts++;const requested=req.postDataJSON().identity;assert.notEqual(requested,role==='captain'?'player':'admin');role=requested==='admin'?'admin':'captain';dashboardStatus=503;return route.fulfill({status:postStatus,json:{ok:true},headers});}
   if(p==='/api/auth/main/config')return route.fulfill({json:{rememberEnabled:remember,bridgeEnabled:true,registrationAuth:true},headers});
   if(p==='/api/auth/main/session-challenge'){challenges++;if(challengeHeld)await new Promise(r=>{releaseChallenge=r;});return route.fulfill({status:challengeStatus,json:{},headers});}
   if(p==='/api/auth/logout'){logoutCalls++;active=false;return route.fulfill({json:{ok:true},headers});}
   if(p==='/api/auth/main/bridge/exchange'){exchanges++;return route.fulfill({status:exchange,json:{},headers});}
   if(p.startsWith('/api/'))return route.fulfill({json:{},headers});
   return serve(route,'./public/'+(p==='/'?'index.html':p.slice(1)),import.meta.url);
  }
  if(u.origin===main){
   if(p==='/season2027/main-session.js')return route.fulfill({contentType:'text/javascript',body:`export const SESSION_KEY=${JSON.stringify(sessionKey)};export async function sessionSnapshot(){return {state:'authenticated',session:JSON.parse(localStorage.getItem(SESSION_KEY))};}`});
   return serve(route,'../../../main-site/site/'+(p==='/oa-connect'?'oa-connect.html':p.slice(1)),import.meta.url);
  }
  return route.abort();
 });
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(oa);await page.getByRole('button',{name:'切换至赛事管理',exact:true}).waitFor();
 await page.getByRole('button',{name:'切换至赛事管理',exact:true}).click();
 await page.getByRole('heading',{name:'核对当前工作台身份',exact:true}).waitFor({timeout:3000});
 assert.equal(posts,1);assert.equal(await page.locator('.identity-switch').count(),0);assert.equal(await page.locator('#identity').getByText('Synthetic account',{exact:false}).count(),0);
 dashboardStatus=200;await page.getByRole('button',{name:'重新核对身份',exact:true}).click();await page.getByRole('button',{name:'切换至我的队伍',exact:true}).waitFor();assert.equal(posts,1);
 // Lost write acknowledgement: recover by read only, never reissue the role POST.
 postStatus=503;await page.getByRole('button',{name:'切换至我的队伍',exact:true}).click();await page.getByRole('heading',{name:'核对当前工作台身份',exact:true}).waitFor({timeout:3000});assert.equal(posts,2);dashboardStatus=200;await page.getByRole('button',{name:'重新核对身份',exact:true}).click();await page.getByRole('button',{name:'切换至赛事管理',exact:true}).waitFor();assert.equal(posts,2);
 // An independently revoked admin grant produces a same-account *nondual*
 // publicUser. Malformed dual data stays blocked, exact reduced role recovers.
 postStatus=200;await page.getByRole('button',{name:'切换至赛事管理',exact:true}).click();await page.getByRole('heading',{name:'核对当前工作台身份',exact:true}).waitFor();dashboardStatus=200;
 overrideUser={id:'fixture',alias:'Synthetic account',role:'captain',dual:true,enabled:true,version:2,team_id:'synthetic-team'};await page.getByRole('button',{name:'重新核对身份',exact:true}).click();await page.getByText(/身份暂未核实/).waitFor();assert.equal(await page.locator('.identity-switch').count(),0);
 overrideUser={id:'fixture',alias:'Synthetic account',role:'captain',enabled:true,version:2,team_id:'synthetic-team'};await page.getByRole('button',{name:'重新核对身份',exact:true}).click();await page.getByText('权限已变化，已恢复当前获授权工作区。',{exact:true}).waitFor();assert.equal(await page.locator('.identity-switch').count(),0);assert.equal(posts,3);
 overrideUser=null;role='captain';await page.reload();await page.getByRole('button',{name:'切换至赛事管理',exact:true}).waitFor();await page.getByRole('button',{name:'切换至赛事管理',exact:true}).click();await page.getByRole('heading',{name:'核对当前工作台身份',exact:true}).waitFor();dashboardStatus=200;
 overrideUser={id:'another',alias:'Other account must not appear',role:'captain',enabled:true,version:1,team_id:'synthetic-team'};await page.getByRole('button',{name:'重新核对身份',exact:true}).click();await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();assert.equal(await page.getByText('Other account must not appear',{exact:false}).count(),0);assert.equal(posts,4);
 overrideUser=null;role='captain';
 // Background connection outage does not erase a pending harmless draft.
 remember=true;challengeStatus=503;await page.reload();await page.getByRole('button',{name:'切换至赛事管理',exact:true}).waitFor();for(let i=0;i<100&&challenges===0;i++)await sleep(20);assert(challenges>0);await sleep(120);
 await page.evaluate(()=>{const f=document.createElement('textarea');f.id='synthetic-unsaved';f.value='Unsaved fixture draft';document.querySelector('#view').append(f);});
 const trigger=async status=>{challengeStatus=status;const count=challenges;await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));for(let i=0;i<100&&challenges===count;i++)await sleep(20);assert(challenges>count);await sleep(100);};
 await trigger(503);assert.equal(await page.locator('#synthetic-unsaved').inputValue(),'Unsaved fixture draft');assert.equal(await page.locator('.identity-switch').count(),1);
 await trigger(401);await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor({timeout:3000});assert.equal(await page.locator('#synthetic-unsaved').count(),0);assert.equal(await page.locator('.identity-switch').count(),0);assert.match(await page.locator('#status').textContent(),/登录状态已失效|重新登录/);
 // An old asynchronous renewal cannot repopulate or overwrite a later logout.
 active=true;challengeStatus=503;await page.reload();await page.getByRole('button',{name:'切换至赛事管理',exact:true}).waitFor();await sleep(100);challengeHeld=true;await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));for(let i=0;i<100&&!releaseChallenge;i++)await sleep(20);assert(releaseChallenge);await page.getByRole('button',{name:'退出登录',exact:true}).click();await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();challengeStatus=401;releaseChallenge();await sleep(100);assert.equal(logoutCalls,1);assert.equal(await page.locator('.identity-switch').count(),0);assert.match(await page.locator('#status').textContent(),/已退出登录/);
 // Login connection failure copy and actionable, existing safe paths.
 const authPage=await ctx.newPage();authPage.on('pageerror',e=>errors.push(e.message));
 const connect=async (status,copy)=>{exchange=status;await authPage.goto(main+'/oa-connect?state='+'a'.repeat(64));await authPage.waitForFunction(copy=>document.querySelector('#oa-status')?.textContent.includes(copy),copy,{timeout:3000});assert.equal(await authPage.locator('#oa-retry').isVisible(),true);};
 await connect(401,'官网登录状态未能通过核对');assert.equal(await authPage.locator('#oa-login a').getAttribute('href'),'/login');assert.equal(await authPage.locator('#oa-login').isVisible(),true);
 await connect(403,'当前账号未获工作台授权，或连接已过期');assert.equal(await authPage.locator('a[href="/season2027/my-registration"]').isVisible(),true);
 await connect(429,'连接请求过于频繁');await connect(503,'暂时无法连接工作台');assert.equal(exchanges,4);await authPage.evaluate(()=>window.pkcLanguage.set('en'));await connect(403,'This account is not authorized for the workbench');assert.equal(await authPage.locator('#oa-registration a').textContent(),'Check registration');assert.equal(exchanges,5);assert.deepEqual(errors,[]);
 console.log('Edge OA auth UX: exact role POST/read recovery, outage preserves draft, authoritative401 revokes old projection, late logout, truthful SSO statuses and known links.');
 await ctx.close();
}finally{await browser.close();}