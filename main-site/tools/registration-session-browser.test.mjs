import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://pkc.example.invalid',provider='https://example-project.supabase.invalid';
const key='sb-example-project-auth-token',user={id:'00000000-0000-4000-8000-000000000001',is_anonymous:false,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const jwt=(exp,subject=user.id)=>Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:subject,aud:'authenticated',role:'authenticated',exp})).toString('base64url')+'.syntheticsignature';
const session=(exp,identity=user)=>({access_token:jwt(exp,identity.id),refresh_token:'synthetic-refresh-token',expires_at:exp,expires_in:3600,token_type:'bearer',user:identity});
const now=()=>Math.floor(Date.now()/1000);
const state={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T04:00:00Z',full:false,registration_open:true};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:390,height:844}});
 let refreshes=0,mine=0,authUsers=0,mode='normal',returned=null,holdReserve=false,releaseReserve=null;
 await context.addInitScript(()=>{window.qaGuestFlash=false;const inspect=()=>{const e=document.querySelector('[data-registration-signin]');if(e&&(!e.hidden))window.qaGuestFlash=true;};new MutationObserver(inspect).observe(document,{subtree:true,childList:true,attributes:true});document.addEventListener('DOMContentLoaded',inspect);});
 await context.addInitScript(([key,s])=>{if(!localStorage.getItem('qa-initialized')){localStorage.setItem(key,JSON.stringify(s));localStorage.setItem('qa-initialized','1');}},[key,session(now()-120)]);
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Content-Type':'application/json'};
  if(u.origin===provider){
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token'){
    refreshes++;returned=session(now()+3600);if(mode==='transient')return route.fulfill({status:503,headers,json:{message:'temporary unavailable'}});return route.fulfill({status:200,headers,json:returned});
   }
   if(u.pathname==='/auth/v1/user'){authUsers++;return route.fulfill({status:200,headers,json:user});}
   if(u.pathname.endsWith('/pkc_event_public_v1'))return route.fulfill({status:200,headers,json:state});
   if(u.pathname.endsWith('/pkc_spring_application_v2')){mine++;assert.equal(req.headers()['authorization'],'Bearer '+returned.access_token);return route.fulfill({status:200,headers,json:{version:0,state:mode==='lobby-fail'?'approved':['pending','bad-card','card-timeout'].includes(mode)?'pending':'not_started',real_intake:['pending','bad-card','card-timeout'].includes(mode),pics_version:mode==='normal'?'p':'pics-20261229',card_version:mode==='normal'?'c':'card-manual-20261229'}});}
   if(u.pathname.endsWith('/pkc_spring_review_v2'))return route.fulfill({status:200,headers,json:{state:'no_team'}});
   if(u.pathname.endsWith('/pkc_spring_lobby_v2'))return route.fulfill({status:503,headers,json:{}});
   return route.fulfill({status:404,headers,json:{}});
  }
  if(u.origin==='https://oa.pkc.example.invalid'){
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(u.pathname==='/api/cards/status'){if(mode==='bad-card')return route.fulfill({status:200,headers:{...headers,'Content-Type':'text/html'},body:'<html>unavailable</html>'});if(mode==='card-timeout')return route.fulfill({status:503,headers,json:{}});return route.fulfill({status:200,headers,json:{version:0,case:null}});}
   if(u.pathname==='/api/cards/reserve'){if(holdReserve)await new Promise(resolve=>{releaseReserve=resolve;});return route.fulfill({status:503,headers,json:{message:'temporary failure'}});}
   return route.fulfill({status:200,headers,json:state});
  }
  if(u.origin!==origin||req.method()!=='GET')return route.abort();
  let pagePath={'/season2027/registration':'/season2027/registration.html','/season2027/my-registration':'/season2027/my-registration.html'}[u.pathname]||u.pathname;
  const file=path.resolve('site','.'+pagePath);if(!file.startsWith(path.resolve('site')))return route.abort();
  try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/season2027/registration');
 await page.waitForFunction(()=>document.querySelector('header .header-cta')?.dataset.authStatus==='authenticated',null,{timeout:10000});
 assert.equal(refreshes,1,'expired token refreshed once');assert.equal(authUsers,1,'server verified registration entry');
 assert.equal(await page.locator('[data-registration-signin]').isVisible(),false);
 assert.equal(await page.evaluate(()=>window.qaGuestFlash),false,'existing signed-in user must never see guest UI during initial navigation');
 await page.goto(origin+'/season2027/my-registration');
 await page.locator('#application-card form').waitFor({timeout:10000});
 assert.equal(mine,1);assert.equal(refreshes,1,'persisted refreshed session reused');
 assert.equal(await page.getByRole('button',{name:'提交预注册',exact:true}).isDisabled(),true,'mismatched PICS versions fail closed');
 await page.getByText('声明版本不匹配，暂不能提交。',{exact:true}).waitFor();
 assert.equal(await page.locator('header .header-cta').textContent(),'账号中心');
 const other=await context.newPage();await other.goto(origin+'/season2027/registration');
 await other.evaluate(k=>localStorage.removeItem(k),key);
 await page.locator('#sign-in-card').waitFor({timeout:10000});
 assert.equal(await page.locator('#application-card').count(),0,'logout removes protected form in another tab');
 assert.equal(await page.locator('header .header-cta').textContent(),'账号中心');
 assert.equal(await page.locator('header .header-cta').getAttribute('data-auth-status'),'signed-out');

 // A transient failure retains a local card for retry only for the original account.
 mode='pending';returned=session(now()+3600);
 await other.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,returned]);
 const panel=page.locator('#card-upload-card');
 await panel.locator('input[type=file]').waitFor();
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=900;c.height=560;const x=c.getContext('2d');x.fillStyle='#ddd';x.fillRect(0,0,900,560);x.fillStyle='#111';x.font='30px sans-serif';x.fillText('SYNTHETIC TEST CARD',40,60);return c.toDataURL('image/png').split(',')[1];});
 await panel.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await panel.locator('input[type=checkbox]').check();
 await panel.getByRole('button',{name:/上传学生证（申请版本/}).click();
 await panel.getByRole('button',{name:'重试上传',exact:true}).waitFor();
 // Change identity in the other browser tab. No previous account file or retry consent may survive.
 const identityB={...user,id:'00000000-0000-4000-8000-000000000003'};
 returned=session(now()+3600,identityB);
 await other.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,returned]);
 await page.waitForFunction(()=>document.querySelector('#registration-center')?.getAttribute('aria-busy')==='true'||!document.querySelector('#card-upload-card'));
 await panel.getByRole('heading').waitFor();
 assert.equal(await panel.getByRole('button',{name:'重试上传',exact:true}).count(),0,'previous account card retry survives identity switch');
 assert.equal(await panel.locator('input[type=file]').count(),1);
 assert.equal(await panel.locator('input[type=checkbox]').isChecked(),false);
 // A late failure from an already-dispatched upload reservation must also be ignored.
 holdReserve=true;
 await panel.locator('input[type=file]').setInputFiles({name:'synthetic-b.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await panel.locator('input[type=checkbox]').check();
 await panel.getByRole('button',{name:/上传学生证（申请版本/}).click();
 for(let i=0;i<100&&!releaseReserve;i++)await new Promise(r=>setTimeout(r,50));
 assert(releaseReserve,'reservation reached the synthetic endpoint');
 const identityC={...user,id:'00000000-0000-4000-8000-000000000004'};
 returned=session(now()+3600,identityC);
 await other.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,returned]);
 await panel.locator('input[type=file]').waitFor();
 releaseReserve();await page.waitForTimeout(500);
 assert.equal(await panel.getByRole('button',{name:'重试上传',exact:true}).count(),0,'late previous-account upload failure must not create a retry');
 assert.equal(await panel.locator('input[type=file]').count(),1);
 assert.equal(await panel.locator('input[type=checkbox]').isChecked(),false);



 // Malformed success and failed network status must not expose a fresh upload form.
 for(const scenario of ['bad-card','card-timeout']){
  mode=scenario;await page.reload();await panel.getByRole('heading').waitFor();
  assert.equal(await panel.locator('input[type=file]').count(),0,scenario+' must fail closed');
  assert.equal(await panel.getByRole('button',{name:'重新查询',exact:true}).count(),1,scenario+' must allow a retry');
 }
 // An unavailable team lobby is not the same as having no team.
 mode='lobby-fail';await page.reload();await page.locator('#team-card').waitFor();
 assert.equal(await page.locator('#team-card form').count(),0,'failed lobby cannot offer team creation');
 assert.equal(await page.locator('#team-card').getByRole('button',{name:'重新查询',exact:true}).count(),1);
 assert.deepEqual(errors,[]);
 await other.close();await context.close();
 console.log('Real Edge: expired SDK token refresh, verified header, same-origin registration, cross-tab sign-out, account-bound card retries and delayed failures pass.');
}finally{await browser.close();}
