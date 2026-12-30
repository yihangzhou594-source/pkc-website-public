import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const base='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',office='https://oa.pkc.example.invalid';
const logoutState='a'.repeat(64);
const proofFor=subject=>createHash('sha256').update('pkc-oa-logout|'+logoutState+'|'+subject).digest('hex');
const SESSION_KEY='sb-example-project-auth-token';
const session={access_token:'synthetic.session.token',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user:{id:'11111111-1111-4111-8111-111111111111',email:'3030000000@accounts.legacy.pkc.example.invalid',is_anonymous:false,user_metadata:{nickname:'合成帳號'},identities:[{provider:'email'}]}};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
async function serveMain(context,revocations=null,{logoutStatus=204,accountProof=proofFor(session.user.id)}={}){
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  const cors={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(url.origin===provider){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   if(url.pathname==='/auth/v1/settings')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({external:{google:false}})});
   if(url.pathname==='/auth/v1/user')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(session.user)});
   if(url.pathname==='/auth/v1/logout'){
    if(revocations)revocations.push({url:url.href,method:request.method(),headers:request.headers(),body:request.postData()});
    return route.fulfill({status:logoutStatus,headers:{...cors,'content-type':logoutStatus>=400?'application/json':'text/plain'},body:logoutStatus>=400?'{"message":"unavailable"}':''});
   }
   return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:'null'});
  }
  if(url.origin===office&&url.pathname==='/api/auth/main/bridge/logout-ticket'){
   const headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
   assert.equal(request.postDataJSON().state,logoutState);
   return route.fulfill({status:200,headers,json:{accountProof}});
  }
  if(url.origin!==base||request.method()!=='GET')return route.abort();
  let pathname=url.pathname;if(pathname==='/season2027/registration')pathname='/season2027/registration.html';if(pathname==='/login')pathname='/login.html';
  const file=path.resolve('site','.'+pathname);
  if(!file.startsWith(path.resolve('site')))return route.fulfill({status:404});
  try{return route.fulfill({status:200,headers:{'content-type':mime[path.extname(file)]||'application/octet-stream'},body:await readFile(file)});}catch{return route.fulfill({status:404});}
 });
}
try{
 // 1. Main site sign-out triggers the OA bridge logout (credentialed), and retries after a failed attempt.
 {
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(([key,value])=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}},[SESSION_KEY,session]);
  await serveMain(context);
  await context.addCookies([{name:'oa_hint',value:'synthetic',url:office,secure:true,sameSite:'Strict'}]);
  const calls=[];
  await context.route(office+'/api/auth/main/bridge/logout',async route=>{
   const request=route.request();calls.push({method:request.method(),headers:request.headers(),body:request.postData()});
   const headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Credentials':'true','Content-Type':'application/json'};
   return route.fulfill({status:calls.length===1?503:200,headers,body:calls.length===1?'{"message":"unavailable"}':'{"ok":true}'});
  });
  const page=await context.newPage();
  await page.goto(base+'/season2027/registration');
  await page.getByRole('heading',{name:'2027 春季赛 · 报名窗口',exact:true}).waitFor();
  assert.equal(calls.length,0);
  await page.evaluate(key=>{localStorage.removeItem(key);window.dispatchEvent(new StorageEvent('storage',{key,newValue:null}));},SESSION_KEY);
  for(let i=0;i<60&&calls.length<1;i++)await page.waitForTimeout(50);
  assert.equal(calls.length,1);
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  for(let i=0;i<60&&calls.length<2;i++)await page.waitForTimeout(50);
  assert.equal(calls.length,2,'failed main->OA logout must retry on the next sync trigger');
  for(const call of calls){
   assert.equal(call.method,'POST');assert.equal(JSON.parse(call.body).accountProof,createHash('sha256').update('pkc-main-logout|'+session.user.id).digest('hex'));
   assert.equal(call.headers['origin'],base);assert.equal(call.headers['content-type'],'application/json');
   assert.match(call.headers['cookie']||'',/oa_hint=synthetic/,'bridge logout must send OA cookies with credentials');
  }
  await context.close();
 }
 // 2. OA-synchronised logout: local scope + access token only, local cleanup, no refresh token in URL/body, failure notice.
 for(const logoutStatus of [204,401,403,503]){
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(([key,value])=>{try{if(!sessionStorage.getItem('skip-seed')){sessionStorage.setItem('skip-seed','1');localStorage.setItem(key,JSON.stringify(value));}}catch{}},[SESSION_KEY,session]);
  const revocations=[];await serveMain(context,revocations,{logoutStatus});
  const page=await context.newPage();
  await page.goto(base+'/login?oa_logout='+logoutState);
  await page.waitForFunction(k=>localStorage.getItem(k)===null,SESSION_KEY);
  await page.getByRole('heading',{name:'账号登录',exact:true}).waitFor();
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),SESSION_KEY),null,'oa_logout must remove the stored Supabase session');
  assert.equal(new URL(page.url()).search,'','oa_logout flag is removed from the address bar');
  assert.equal(new URL(page.url()).pathname,'/login');
  for(let i=0;i<60&&revocations.length<1;i++)await page.waitForTimeout(50);
  assert.equal(revocations.length,1,'server revocation must be requested with the access token');
  const revocation=new URL(revocations[0].url);
  assert.equal(revocation.pathname,'/auth/v1/logout');
  assert.equal(revocation.searchParams.get('scope'),'local','must revoke only this session, not all devices');
  assert.equal(revocations[0].method,'POST');
  assert.equal(revocations[0].headers['authorization'],'Bearer '+session.access_token);
  assert(revocations[0].headers['apikey']);
  assert(!revocation.href.includes(session.refresh_token)&&!revocation.href.includes(session.access_token),'tokens must not appear in URLs');
  assert(!String(revocations[0].body||'').includes(session.refresh_token)&&!String(revocations[0].body||'').includes(session.access_token),'tokens must not be sent in the request body');
  assert.equal(revocations[0].body,null,'logout uses Authorization header only, no body');
  if(logoutStatus===204){
   await page.waitForTimeout(200);
   assert.equal(await page.locator('#oa-logout-notice').count(),0);
  }else{
   await page.locator('#oa-logout-notice').waitFor({state:'visible'});
   assert((await page.locator('#oa-logout-notice').textContent()).includes('未能确认服务器会话撤销'));
  }
  await page.evaluate(([key,value])=>{sessionStorage.setItem('skip-seed','1');localStorage.setItem(key,JSON.stringify(value));},[SESSION_KEY,session]);
  await page.goto(base+'/login');
  await page.getByRole('heading',{name:'个人中心',exact:true}).waitFor();
  assert.notEqual(await page.evaluate(key=>localStorage.getItem(key),SESSION_KEY),null);
  await context.close();
 }
 // A delayed ticket for A must not revoke B. Legacy unverified links are also inert.
 for(const flag of [logoutState,'1']){
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const revocations=[];
  await context.addInitScript(([key,value])=>localStorage.setItem(key,JSON.stringify(value)),[SESSION_KEY,session]);
  await serveMain(context,revocations,{accountProof:proofFor('22222222-2222-4222-8222-222222222222')});
  const page=await context.newPage();await page.goto(base+'/login?oa_logout='+flag);
  await page.waitForTimeout(750);
  assert.equal(JSON.parse(await page.evaluate(k=>localStorage.getItem(k),SESSION_KEY)).user.id,session.user.id);
  assert.equal(revocations.length,0,'wrong-account/legacy ticket cannot revoke current session');
  await context.close();
 }
 // 3. Account-centre sign-out: Supabase local-scope server revocation + OA bridge logout; failure keeps local cleanup and shows a warning.
 for(const logoutStatus of [204,503]){
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(([key,value])=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}},[SESSION_KEY,session]);
  const revocations=[];await serveMain(context,revocations,{logoutStatus});
  const calls=[];
  await context.route(office+'/api/auth/main/bridge/logout',async route=>{
   const request=route.request();calls.push({method:request.method(),headers:request.headers(),body:request.postData()});
   return route.fulfill({status:request.postDataJSON()?.accountProof?200:400,headers:{'Access-Control-Allow-Origin':base,'Access-Control-Allow-Credentials':'true','Content-Type':'application/json'},body:'{"ok":true}'});
  });
  const page=await context.newPage();
  await page.goto(base+'/login');
  await page.getByRole('heading',{name:'个人中心',exact:true}).waitFor();
  await page.getByRole('button',{name:'退出登录',exact:true}).click();
  await page.getByRole('heading',{name:'账号登录',exact:true}).waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  for(let i=0;i<120&&(!calls.some(c=>JSON.parse(c.body).accountProof)||revocations.length<1);i++)await page.waitForTimeout(50);
  const boundCall=calls.find(c=>JSON.parse(c.body).accountProof);
  assert(boundCall,'account-centre sign-out must notify OA with a bound account proof; legacy unbound calls fail closed');
  assert.equal(boundCall.method,'POST');assert.equal(JSON.parse(boundCall.body).accountProof,createHash('sha256').update('pkc-main-logout|'+session.user.id).digest('hex'));assert.equal(boundCall.headers['origin'],base);
  assert.equal(revocations.length,1,'account-centre sign-out must request server-side Supabase revocation');
  const revocation=new URL(revocations[0].url);
  assert.equal(revocation.pathname,'/auth/v1/logout');
  assert.equal(revocation.searchParams.get('scope'),'local','account-centre sign-out must not sign out every device');
  assert.equal(revocations[0].method,'POST');
  assert.equal(revocations[0].headers['authorization'],'Bearer '+session.access_token);
  assert(!revocation.href.includes(session.refresh_token)&&!revocation.href.includes(session.access_token));
  assert.equal(revocations[0].body,null,'supabase-js local signOut sends no refresh token body');
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),SESSION_KEY),null);
  if(logoutStatus===204){await page.waitForTimeout(200);assert.equal(await page.getByText('未能确认服务器会话撤销',{exact:false}).count(),0);}
  else await page.getByText('未能确认服务器会话撤销',{exact:false}).waitFor();
  await context.close();
 }
 console.log('Logout sync Edge: main sign-out calls OA bridge logout with credentials/retry; oa_logout and account centre request Supabase scope=local logout with access token only, no refresh token in URL/body, local cleanup, failure notice, normal visits keep session passed');
}finally{await browser.close();}
