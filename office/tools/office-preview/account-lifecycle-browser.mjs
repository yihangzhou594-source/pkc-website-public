import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve('office/services/office-d1/public'),base='https://oa.pkc.example.invalid';
const out=process.env.PKC_ACCOUNT_SCREENSHOTS||'.wrangler/qa-oa-account-lifecycle';await mkdir(out,{recursive:true});
const requestId='10000000-0000-4000-8000-000000000020',closureId='10000000-0000-4000-8000-000000000021',at='2026-12-29T12:00:00Z';
let role='chair',reads=[],writes=0;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-extensions','--disable-background-networking']});
try{
 const context=await browser.newContext({viewport:{width:1280,height:900},locale:'zh-HK'});
 await context.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());if(u.origin!==base)return route.abort();
 if(u.pathname.startsWith('/api/')){
  if(req.method()!=='GET'){writes++;return route.fulfill({status:405,json:{error:'read_only_fixture'}});}
  const user={id:'synthetic-staff',alias:'Synthetic staff',role,team_id:null,enabled:true,version:1};
  if(u.pathname==='/api/dashboard')return route.fulfill({json:{user,accountClosureEnabled:role==='chair',googleLinkReviewEnabled:role==='chair',mainLinked:true,mainEnabled:true,formalEnabled:false,phase2:{},teams:[],matches:[],documents:[],people:[],invites:[]}});
  if(u.pathname==='/api/google-link/review'){reads.push('link');return route.fulfill({json:{requests:[{request_id:requestId,requested_at:at,confirmed_at:at,expires_at:'2026-12-30T12:00:00Z',state:'awaiting_staff_review',blockers:['manual_inventory_required']}]}});}
  if(u.pathname==='/api/account-closure'){reads.push('closure');return route.fulfill({json:{requests:[{request_id:closureId,requested_at:at,state:'pending',blockers:['points_balance']}]}});}
  return route.fulfill({json:{items:[],notifications:[],requests:[]}});
 }
 const file=u.pathname==='/'?'index.html':u.pathname.slice(1),mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
 try{return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:await readFile(path.join(root,file))})}catch{return route.fulfill({status:404})}
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
 const view=page.locator('#view'),link=page.locator('[data-nav=google-link-review]'),closure=page.locator('[data-nav=account-closure]');
 await link.click();await view.getByText(requestId,{exact:true}).waitFor();await view.getByText(/尚未绑定/).waitFor();assert.equal(await view.getByRole('button',{name:/释放|删除|隔离|批准/}).count(),0);assert.equal(await view.getByText(/必须人工核对所有历史/).count(),1);
 await view.screenshot({path:path.join(out,'oa-assisted-review.png')});
 await closure.click();await view.getByText('申请 '+closureId,{exact:true}).waitFor();await view.getByText(/积分仍有余额/).waitFor();assert.equal(await view.getByRole('button',{name:/批准并隔离/}).count(),0);
 await view.screenshot({path:path.join(out,'oa-closure-review.png')});
 await link.click();await view.getByText(requestId,{exact:true}).waitFor();assert.equal(await view.getByText(closureId,{exact:false}).count(),0);
 assert.deepEqual(reads,['link','closure','link']);assert.equal(writes,0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.locator('[data-pkc-language-toggle]:visible').first().click();await view.getByText(/Awaiting staff review/).waitFor();assert.equal(await view.getByText(/Not linked/).count(),1);
 role='admin';await page.reload();await page.locator('#nav').waitFor();assert.equal(await link.count(),0);assert.equal(await closure.count(),0);assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('Edge OA same context: chair link review and closure review coexist; blocked closure no execution; English link view; admin no entries, no writes');
}finally{await browser.close()}
