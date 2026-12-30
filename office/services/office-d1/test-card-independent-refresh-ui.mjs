import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',main='https://example-project.supabase.invalid';
const html='<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><script defer src="/eligibility-review.js"></script><script defer src="/launch.js"></script></head><body><main id="view"></main></body></html>';
const launch="window.cleanup=pkcEligibilityReview({view:document.getElementById('view'),make:(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt)e.textContent=txt;return e;},notify(){},user:{role:'admin'},token:()=> 'synthetic-in-memory-token'});";
const browser=await chromium.launch({channel:'msedge',headless:true});
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
try{
 for(const race of [false,true]){
  const width=race?390:1280,context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage(),errors=[];
  let reads=0,cardWrites=0,reviewWrites=0,denied=false;
  const original={id:'same',version:2,alias:'Synthetic unchanged'};
  let rows=[{id:'old',version:1,alias:'Synthetic old pending'},original];
  let cards=[{case_id:'case-a',application_version:1,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'pending',delivery_state:'pending',workflow_retry_allowed:1},{case_id:'case-b',application_version:2,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'pending',delivery_state:'pending',workflow_retry_allowed:1}];
  let signalRead,releaseOld;const started=new Promise(r=>signalRead=r),heldRead=new Promise(r=>releaseOld=r);
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===main){
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(u.pathname.endsWith('/pkc_spring_decide_v2')){reviewWrites++;return route.fulfill({json:{},headers:cors});}
    assert(u.pathname.endsWith('/pkc_spring_review_queue_v2'));
    reads++;const snapshot=rows.map(x=>({...x}));if(reads===1&&race){signalRead();await heldRead;}
    if(denied)return route.fulfill({status:403,headers:cors,json:{message:'not authorized'}});
    return route.fulfill({json:snapshot,headers:cors});
   }
   if(u.origin!==origin)return route.abort();
   if(u.pathname==='/'){const r=await worker.fetch(new Request(origin+'/'),{ASSETS:{fetch:()=>new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})}});return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()});}
   if(u.pathname==='/launch.js')return route.fulfill({body:launch,contentType:'text/javascript'});
   if(u.pathname==='/api/auth/main/config')return route.fulfill({json:{url:main,publicKey:'synthetic'}});
   if(u.pathname==='/api/cards/queue')return route.fulfill({json:{review_details_enabled:true,review_workflow_enabled:true,scoped_qualification_enabled:race,cases:cards}});
   if(u.pathname==='/api/cards/workflow'){
    const p=req.postDataJSON(),card=cards.find(x=>x.case_id===p.caseId);assert(card);assert.equal(p.action,'retry');cardWrites++;
    card.workflow_state='finalized';card.delivery_state='sent';card.workflow_retry_allowed=0;
    if(p.caseId==='case-a')rows=[original,{id:'new',version:3,alias:'Synthetic fresh pending'}];else denied=true;
    return route.fulfill({json:{caseId:p.caseId,result:card.decision,state:card.workflow_state,delivery_state:card.delivery_state}});
   }
   if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
   try{return route.fulfill({body:await readFile(new URL('./public'+u.pathname,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const card=v=>page.locator('.card-review-case').filter({has:page.getByRole('heading',{name:'证件核验 · 申请版本 '+v,exact:true})});
  const summary=page.getByText(race?'历史待复核（特殊情况）':'其他独立资格审核',{exact:true});
  const reviewPanel=page.locator('section.panel').filter({has:page.locator('h2').filter({hasText:'预注册资格审核队列'})});
  const reviewRow=name=>reviewPanel.locator('.review-case').filter({has:page.locator('h3').filter({hasText:name})});
  const cardSettled=()=>page.waitForFunction(()=>[...document.querySelectorAll('button')].some(x=>x.textContent==='刷新证件队列'&&!x.disabled));
  const reviewSettled=()=>page.waitForFunction(()=>[...document.querySelectorAll('button')].some(x=>x.textContent==='刷新预注册队列'&&!x.disabled));
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await card(1).getByRole('button',{name:'继续同步'}).waitFor();await cardSettled();
  assert.equal(reads,0,'closed independent queue not fetched on entry');
  await summary.click();
  if(race){
   await started;await summary.click();
   await card(1).getByRole('button',{name:'继续同步'}).click();await cardSettled();
   assert.equal(reads,1,'write cannot fetch independent queue while closed even during old read');
   await reviewPanel.evaluate(panel=>{window.oldRendered=false;new MutationObserver(()=>{if([...panel.querySelectorAll('h3')].some(x=>x.textContent==='Synthetic old pending'))window.oldRendered=true;}).observe(panel,{childList:true,subtree:true});});
   await summary.click();await frame();assert.equal(reads,1,'do not spawn overlapping read');
   releaseOld();await reviewRow('Synthetic fresh pending').waitFor({timeout:5000});await reviewSettled();
   assert.equal(reads,2,'pre-write in-flight response ignored, then one authoritative read');
   assert.equal(await page.evaluate(()=>window.oldRendered),false,'stale pre-write response never rendered');
   assert.equal(await reviewRow('Synthetic old pending').count(),0);assert.equal(cardWrites,1);
  }else{
   const keep=reviewRow('Synthetic unchanged');await keep.waitFor();await reviewSettled();assert.equal(reads,1);
   const note=keep.getByLabel(/身份核验备注/);await note.fill('合成草稿备注');await note.evaluate(e=>e.dataset.testIdentity='original');
   await summary.click();await card(1).getByRole('button',{name:'继续同步'}).click();await cardSettled();
   assert.equal(reads,1,'card workflow must not make hidden independent request');
   assert.equal(await reviewPanel.locator('[aria-busy]').evaluate(e=>e.inert),true,'authoritative write must invalidate closed cached independent actions');
   await summary.click();await reviewRow('Synthetic fresh pending').waitFor({timeout:5000});await reviewSettled();
   assert.equal(reads,2,'next disclosure open makes exactly one fresh queue read');
   assert.equal(await reviewRow('Synthetic old pending').count(),0);
   assert.equal(await note.inputValue(),'合成草稿备注');assert.equal(await note.getAttribute('data-test-identity'),'original');
   await summary.click();await summary.click();await frame();assert.equal(reads,2,'ordinary reopen with no write does not fetch');
   await summary.click();await card(2).getByRole('button',{name:'继续同步'}).click();await cardSettled();assert.equal(reads,2);
   await summary.click();await reviewPanel.getByText('当前官网账号没有本项审核权限。',{exact:true}).waitFor();await reviewSettled();
   assert.equal(reads,3);assert.equal(await reviewPanel.locator('.review-case').count(),0,'403 must clear prior data and actions');assert.equal(cardWrites,2);
  }
  assert.equal(reviewWrites,0,'read refresh must not submit any independent decision');assert.deepEqual(errors,[]);
  console.log('Synthetic Edge width '+width+': hidden queue unchanged after mutation, fresh authorized reopen, '+(race?'pre-write race fenced':'draft preserved and 403 blocks stale actions'));
  await context.close();
 }
}finally{await browser.close();}
