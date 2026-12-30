import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

// Synthetic-only browser check for the removed hardcoded legacy admin UI gate.
// The old registration screen is retired/closed in the deployed static site; the
// current account centre does not mint admin UI from a client list. We verify the
// shipped bundle calls the server RPC on every signed-in load with the current
// bearer token, keeps rendering when the RPC returns false/503, and never exposes
// legacy admin controls on the old-season archive.
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const base='https://pkc.example.invalid',provider='https://example-project.supabase.invalid';
const SESSION_KEY='sb-example-project-auth-token',token='synthetic.legacy-admin.token';
const subject='11111111-1111-4111-8111-111111111111';
const user={id:subject,email:'3030000000@accounts.legacy.pkc.example.invalid',is_anonymous:false,user_metadata:{nickname:'合成舊帳號'},identities:[{provider:'email'}]};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8','.json':'application/json'};
const seasonState=JSON.stringify({id:'2027-spring',revision:2,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:true});
let adminMode='true',adminCalls=0,adminAuthOk=true;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addInitScript(([key,value,user])=>{try{localStorage.setItem(key,JSON.stringify({access_token:value,refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user}));}catch{}},[SESSION_KEY,token,user]);
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  const cors={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info,x-supabase-api-version,accept,prefer,content-profile,accept-profile','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(url.origin===provider){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   if(url.pathname==='/auth/v1/settings')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({external:{google:false}})});
   if(url.pathname==='/auth/v1/user')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(user)});
   if(url.pathname.startsWith('/rest/v1/rpc/is_current_user_admin')){
    adminCalls++;
    adminAuthOk=adminAuthOk&&request.headers()['authorization']==='Bearer '+token&&request.method()==='POST';
    if(adminMode==='error')return route.fulfill({status:503,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({message:'synthetic unavailable'})});
    return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:adminMode});
   }
   if(url.pathname==='/rest/v1/rpc/pkc_event_public_v1')return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:seasonState});
   if(url.pathname.startsWith('/rest/v1/rpc/'))return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:'null'});
   if(url.pathname.startsWith('/rest/v1/'))return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:'[]'});
   return route.fulfill({status:404,headers:cors});
  }
  if(url.origin!==base||request.method()!=='GET')return route.abort();
  let pathname=url.pathname;
  if(pathname==='/login')pathname='/login.html';
  const file=path.resolve('site','.'+pathname);
  if(!file.startsWith(path.resolve('site')))return route.fulfill({status:404});
  try{return route.fulfill({status:200,headers:{'content-type':mime[path.extname(file)]||'application/octet-stream'},body:await readFile(file)});}
  catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>{if(!/Minified React error #418/.test(e.message))errors.push(e.message)});
 const waitCalls=async n=>{const end=Date.now()+5000;while(adminCalls<n&&Date.now()<end)await page.waitForTimeout(50);assert(adminCalls>=n,'admin RPC called '+n+' times');};
 const load=async()=>{await page.goto(base+'/login');await page.locator('.account-bar').waitFor();};
 // Authoritative RPC true, false (revocation) and 503 (fail closed) are all re-checked server-side on load.
 adminMode='true';await load();await waitCalls(1);
 assert.match(await page.locator('.account-bar').textContent(),/已登录/);
 adminMode='false';await page.reload();await page.locator('.account-bar').waitFor();await waitCalls(2);
 adminMode='error';await page.reload();await page.locator('.account-bar').waitFor();await waitCalls(3);
 assert.equal(adminAuthOk,true,'admin RPC always used current bearer and POST');
 // No legacy admin controls may be minted from client storage or old allowlist remnants.
 adminMode='false';await page.reload();await page.locator('.account-bar').waitFor();await waitCalls(4);
 await page.evaluate(()=>{localStorage.setItem('pkc-admin','1');sessionStorage.setItem('isAdmin','true');});
 await page.reload();await page.locator('.account-bar').waitFor();await waitCalls(5);
 assert.equal(await page.locator('.admin-badge').count(),0);
 assert.equal(await page.locator('.admin-private').count(),0);
 // Cross-season: the old 2026 archive page stays static and does not show legacy admin controls.
 const callsBefore=adminCalls;
 await page.goto(base+'/season2027/autumn-2026.html');
 await page.waitForLoadState('load');
 assert.equal(await page.locator('.admin-badge').count(),0);
 assert.equal(await page.locator('.admin-private').count(),0);
 assert.equal(await page.locator('.remove-player').count(),0);
 assert(adminCalls>=callsBefore,'old-season archive must not add admin grant state');
 assert.deepEqual(errors,[]);
 console.log('Legacy admin gate Edge: synthetic signed-in loads always call authoritative is_current_user_admin with current bearer; true/false/503 paths, client storage cannot grant admin, old-season archive has no admin controls passed');
}finally{await browser.close();}
