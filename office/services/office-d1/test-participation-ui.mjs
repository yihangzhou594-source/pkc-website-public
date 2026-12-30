import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true}),origin='https://oa.pkc.example.invalid',errors=[];
const team='1a1a1a1a-0000-4000-8000-000000000001',event='2b2b2b2b-0000-4000-8000-000000000002';
async function open(role,width,{frozenDual=false}={}){
 const ctx=await browser.newContext({viewport:{width,height:720}}),page=await ctx.newPage();
 await ctx.addInitScript(()=>localStorage.setItem('pkc-language-preference','zh'));
 let mode=role==='admin'?'proposed':null,writes=[];
 const user={id:'synthetic-'+role,alias:'测试角色',role,enabled:true,version:1,...(frozenDual?{dual:true,active_identity:'admin',player_access_blocked:true}:{})};
 const dashboard={user,participationEnabled:['chair','admin'].includes(role),formalEnabled:true,teams:[],matches:[],documents:[],people:[],invites:[]};
 const board=()=>({season:'2027-spring',teams:role==='chair'?[{team_id:team,name:'测试队',authority_status:'active',active:mode==='pending'||mode==='confirmed'?0:1,state:['pending','confirmed'].includes(mode)?mode:null}]:[],decisions:mode?[{id:event,team_id:team,team_name:'测试队',kind:'withdrawn',decision_ref:'REF-X',reason:'<img src=x onerror=alert(1)>',reviewed:['reviewed','pending','confirmed'].includes(mode)?1:0,effective:['pending','confirmed'].includes(mode)?1:0,rejected:0,cancelled:0,freeze_state:['pending','confirmed'].includes(mode)?mode:null}]:[],affected:mode==='pending'||mode==='confirmed'?[{code:'R1-M1',scheduled_at:'2027-02-01T12:00+08:00',disposition:'manual_future_review'}]:[]});
 page.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
  if(u.pathname==='/api/dashboard'||u.pathname==='/api/session')return route.fulfill({json:dashboard});
  if(u.pathname==='/api/participation'){
   assert(['chair','admin'].includes(role));
   if(req.method()==='POST'){
    const p=req.postDataJSON();writes.push(p);
    if(p.action==='propose'){assert.equal(role,'chair');assert.equal(p.confirmed,true);assert.equal(p.team_id,team);mode='reviewed';}
    else if(p.action==='effective'){assert.equal(role,'chair');assert.equal(p.impact_confirmed,true);mode='pending';}
    else if(p.action==='retry'){assert.equal(role,'chair');mode='confirmed';}
    else if(p.action==='review'){assert.equal(role,'admin');mode='reviewed';}
    else assert.fail('unexpected action');
    return route.fulfill({json:{state:mode,event_id:event}});
   }
   return route.fulfill({json:board()});
  }
  if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
  const file=u.pathname==='/'?'./public/index.html':u.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':u.pathname.endsWith('.woff2')?'../../site'+u.pathname:'./public'+u.pathname;
  try{return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':u.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
 });
 await page.goto(origin);await page.locator('#navToggle').waitFor();
 if(width<=980&&await page.locator('#navToggle').getAttribute('aria-expanded')==='false')await page.locator('#navToggle').click();
 if(['chair','admin'].includes(role)){await page.locator('#nav [data-nav=participation]').click();await page.getByRole('heading',{name:'退赛与资格取消',exact:true}).waitFor();}
 return {ctx,page,writes};
}
try{
 for(const width of [1280,390]){
  const {ctx,page:p,writes}=await open('chair',width);
  const form=p.locator('form').filter({has:p.getByRole('heading',{name:'登记待独立复核决定'})});
  await form.locator('[name=decision_ref]').fill('中文 编号');assert.equal(await form.locator('[name=decision_ref]').evaluate(e=>e.validity.patternMismatch),true);assert.equal(writes.length,0);await form.locator('[name=decision_ref]').fill('REF-X/TEAM-A');assert.equal(await form.locator('[name=decision_ref]').evaluate(e=>e.validity.valid),true);await form.locator('[name=reason]').fill('合成决定');
  await form.locator('[type=checkbox]').check();await form.getByRole('button',{name:'送独立复核'}).click();
  const effect=p.locator('form').filter({has:p.getByRole('button',{name:'确认生效并冻结参赛'})});
  await effect.locator('[name=delivery]').fill('DL-X');await effect.locator('[type=checkbox]').check();await effect.getByRole('button',{name:'确认生效并冻结参赛'}).click();
  await p.getByText('本地已冻结，主站待确认',{exact:true}).waitFor();await p.getByText(/未来场次待人工撤回或处理/).waitFor();
  const retry=p.locator('form').filter({has:p.getByRole('button',{name:'重试主站确认'})});await retry.locator('[type=checkbox]').check();await retry.getByRole('button',{name:'重试主站确认'}).click();
  await p.getByText('主站已确认冻结',{exact:true}).waitFor();assert.deepEqual(writes.map(w=>w.action),['propose','effective','retry']);assert.equal(await p.locator('img[src=x]').count(),0);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await ctx.close();
 }
 const {ctx,page:p,writes}=await open('admin',390,{frozenDual:true});assert.equal(await p.locator('.identity-switch').count(),0);
 const review=p.locator('form').filter({has:p.getByRole('button',{name:'独立复核通过'})});await review.locator('[name=reference]').fill('CHECK-X');await review.locator('[type=checkbox]').check();await review.getByRole('button',{name:'独立复核通过'}).click();await p.getByText('已独立复核，待正式生效',{exact:true}).waitFor();assert.deepEqual(writes.map(w=>w.action),['review']);assert.equal(await p.getByRole('button',{name:'确认生效并冻结参赛'}).count(),0);await ctx.close();
 const player=await open('captain',390);assert.equal(await player.page.locator('#nav [data-nav=participation]').count(),0);await player.ctx.close();
 assert.deepEqual(errors,[]);console.log('Real Edge: desktop/mobile chair proposal, effective confirmation, pending retry, independent admin review, no player management, XSS safe text');
}finally{await browser.close();}
