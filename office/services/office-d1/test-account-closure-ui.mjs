import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true}),origin='https://oa.pkc.example.invalid';
try{
 const context=await browser.newContext({viewport:{width:1280,height:720}}),page=await context.newPage(),errors=[],actions=[];let role='chair',execution=true,reads=0,denials=0,verifyCount=0;
 await context.addInitScript(()=>localStorage.setItem('pkc-language-preference','zh'));page.on('pageerror',e=>errors.push(e.message));
 const requests=[{request_id:'synthetic-1',requested_at:'2026-12-29T00:00:00Z',state:'pending',blockers:[]},{request_id:'synthetic-2',requested_at:'2026-12-29T00:00:00Z',state:'pending',blockers:['order_pending','points_balance']},{request_id:'synthetic-3',requested_at:'2026-12-29T00:00:00Z',state:'auth_verified',blockers:[]}];
 await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
  if(['/api/dashboard','/api/session'].includes(u.pathname))return route.fulfill({json:{user:{id:'synthetic-'+role,alias:'Synthetic',role,enabled:true,version:1},accountClosureEnabled:role==='chair',formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]}});
  if(u.pathname==='/api/account-closure'){
   if(role!=='chair'){denials++;return route.fulfill({status:403,json:{error:'forbidden'}});}
   if(req.method()==='GET'){reads++;return route.fulfill({json:{requests,execution_enabled:execution}});}
   const x=req.postDataJSON();actions.push(x);assert.equal(x.request_id,'synthetic-1');assert.equal(x.confirmed,true);
   if(x.action==='quarantine')requests[0].state='quarantined';else if(x.action==='verify')requests[0].state=++verifyCount===1?'auth_verified':'completed';else assert.fail('Unexpected action');
   return route.fulfill({json:{request_id:x.request_id,state:requests[0].state}});
  }
  if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
  const file=u.pathname==='/'?'./public/index.html':u.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':u.pathname.endsWith('.woff2')?'../../site'+u.pathname:'./public'+u.pathname;
  try{return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':u.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
 });
 await page.goto(origin);await page.locator('#nav [data-nav=account-closure]').click();await page.getByRole('heading',{name:'账号注销审核',exact:true}).waitFor();
 const item=n=>page.locator('article.review-case').filter({hasText:'申请 synthetic-'+n});
 await item(1).getByRole('button',{name:'批准并隔离（不可自动解冻）'}).waitFor();await item(2).getByText(/订单尚待领取、积分仍有余额/).waitFor();assert.equal(await item(2).getByRole('button').count(),0);
 await item(3).getByText(/登录凭据已处理.*等待期限和资料清理核实/).waitFor();
 page.once('dialog',d=>{assert(d.message().includes('此操作不是实际注销'));return d.dismiss();});await item(1).getByRole('button',{name:'批准并隔离（不可自动解冻）'}).click();assert.equal(actions.length,0);
 page.once('dialog',d=>d.accept());await item(1).getByRole('button',{name:'批准并隔离（不可自动解冻）'}).click();await item(1).getByText(/已隔离.*待官方账号处理/).waitFor();
 page.once('dialog',d=>{assert(d.message().includes('没有证据不会标记完成'));return d.accept();});await item(1).getByRole('button',{name:'核验官方办理回执'}).click();await item(1).getByText(/等待期限和资料清理核实/).waitFor();
 page.once('dialog',d=>d.accept());await item(1).getByRole('button',{name:'核验官方办理回执'}).click();await item(1).getByText('已完成',{exact:true}).waitFor();assert.equal(await item(1).getByRole('button').count(),0);assert.deepEqual(actions.map(x=>x.action),['quarantine','verify','verify']);assert(reads>=4);
 execution=false;await page.getByRole('button',{name:'刷新申请'}).click();await page.getByText(/当前仅开放申请审查/).waitFor();assert.equal(await item(3).getByRole('button').count(),0);await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 for(const next of ['admin','member']){role=next;await page.goto(origin+'/?view=account-closure');await page.locator('#navToggle').waitFor();assert.equal(await page.locator('#nav [data-nav=account-closure]').count(),0);assert.equal(await page.getByRole('heading',{name:'账号注销审核',exact:true}).count(),0);assert.equal(await page.evaluate(async()=>{const r=await fetch('/api/account-closure');return r.status;}),403);}
 assert.equal(denials,2);assert.deepEqual(errors,[]);await context.close();console.log('Real Edge closure UI: chair queue, blocker, confirmation dismiss/accept, fenced/auth-verified/completed labels, admin/member no entry and denied');
}finally{await browser.close();}
