import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid', main='https://example-project.supabase.invalid';
const html='<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><script defer src="/eligibility-review.js"></script><script defer src="/launch.js"></script></head><body><main id="view"></main></body></html>';
const launch="window.cleanup=pkcEligibilityReview({view:document.getElementById('view'),make:(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt)e.textContent=txt;return e;},notify(){},user:{role:'admin'},token:()=> 'synthetic-in-memory-token'});";
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1280]){
  const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
  const errors=[],calls=[],counts=new Map();let queueCalls=0,denied=false;
  let cards=[{case_id:'sync',application_version:1,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'pending',delivery_state:'pending',workflow_retry_allowed:1},{case_id:'handoff',application_version:2,state:'ready',status_at:'synthetic',decision:'returned',workflow_state:'awaiting_reviewer',delivery_state:'sent',workflow_retry_allowed:1},{case_id:'revoked',application_version:3,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'pending',delivery_state:'pending',workflow_retry_allowed:1},{case_id:'denied',application_version:4,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'pending',delivery_state:'pending',workflow_retry_allowed:1}];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===main)return route.fulfill({json:[],headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'}});
   if(u.origin!==origin)return route.abort();
   if(u.pathname==='/'){const response=await worker.fetch(new Request(origin+'/'),{ASSETS:{fetch:()=>new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})}});return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});}
   if(u.pathname==='/launch.js')return route.fulfill({body:launch,contentType:'text/javascript'});
   if(u.pathname==='/api/auth/main/config')return route.fulfill({json:{url:main,publicKey:'synthetic'}});
   if(u.pathname==='/api/cards/queue'){
    queueCalls++;if(denied)return route.fulfill({status:403,json:{message:'核验授权已变化，请重新登录。'}});
    return route.fulfill({json:{review_details_enabled:true,review_workflow_enabled:true,scoped_qualification_enabled:width===390,cases:cards}});
   }
   if(u.pathname==='/api/cards/workflow'){
    const p=req.postDataJSON(),card=cards.find(x=>x.case_id===p.caseId);assert(card);calls.push(p);
    const count=(counts.get(p.caseId)||0)+1;counts.set(p.caseId,count);
    assert.equal(p.action,'retry');
    if(p.caseId==='handoff')assert.equal(p.note,'原核验备注');else assert.deepEqual(Object.keys(p).sort(),['action','caseId']);
    if(['sync','handoff'].includes(p.caseId)&&count===2){card.workflow_state='finalized';card.delivery_state='sent';card.workflow_retry_allowed=0;}
    if(p.caseId==='revoked')card.workflow_retry_allowed=0;
    if(p.caseId==='denied')denied=true;
    return route.fulfill({json:{caseId:p.caseId,result:card.decision,state:card.workflow_state,delivery_state:card.delivery_state}});
   }
   if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
   try{return route.fulfill({body:await readFile(new URL('./public'+u.pathname,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const card=v=>page.locator('.card-review-case').filter({has:page.getByRole('heading',{name:'证件核验 · 申请版本 '+v,exact:true})});
  const refresh=page.getByRole('button',{name:'刷新证件队列'});
  const settled=()=>page.waitForFunction(()=>[...document.querySelectorAll('button')].some(x=>x.textContent==='刷新证件队列'&&!x.disabled)&&!document.querySelector('[aria-busy=true]'));
  const retry=card(1).getByRole('button',{name:'继续同步'});await retry.waitFor();await settled();
  await retry.evaluate(e=>e.dataset.testIdentity='same');
  await retry.click();await settled();
  assert.equal(counts.get('sync'),1,'pending response must not automatically trigger another POST');
  assert.equal(await retry.getAttribute('data-test-identity'),'same','unchanged authenticated row is reused');
  assert.equal(await retry.isEnabled(),true,'unchanged pending row must remain actionable after fresh queue read');
  assert.equal(await card(1).getByText('正在确认原核验决定…',{exact:true}).count(),0,'row must not say loading once the response and queue have settled');
  assert.equal(await card(1).getByText('证件结论已记录，正在等待同步；不必重新核验。',{exact:true}).count(),1,'unchanged actionable row explains why it is still pending');
  const beforeManual=queueCalls;await refresh.click();await settled();assert.equal(queueCalls,beforeManual+1);assert.equal(await retry.isEnabled(),true);
  await retry.click();await settled();assert.equal(counts.get('sync'),2);assert.equal(await card(1).count(),0,'finalized decision no longer has actionable row');
  const note=card(2).getByLabel(/原备注/);await note.fill('原核验备注');await note.evaluate(e=>e.dataset.testIdentity='same');
  const handoff=card(2).getByRole('button',{name:'继续原资格审批'});await handoff.click();await settled();
  assert.equal(counts.get('handoff'),1);assert.equal(await note.inputValue(),'原核验备注');assert.equal(await note.getAttribute('data-test-identity'),'same');assert.equal(await handoff.isEnabled(),true,'unchanged handoff can be explicitly continued');
  await handoff.click();await settled();assert.equal(counts.get('handoff'),2);assert.equal(await card(2).count(),0);
  await card(3).getByRole('button',{name:'继续同步'}).click();await settled();assert.equal(counts.get('revoked'),1);assert.equal(await card(3).getByRole('button',{name:'继续同步'}).count(),0,'revoked row must not restore the old button');
  await card(4).getByRole('button',{name:'继续同步'}).click();await settled();assert.equal(counts.get('denied'),1);assert.equal(await page.locator('.card-review-case').count(),0,'403 queue removes all stale actionable rows');
  assert.deepEqual(calls,[{action:'retry',caseId:'sync'},{action:'retry',caseId:'sync'},{action:'retry',caseId:'handoff',note:'原核验备注'},{action:'retry',caseId:'handoff',note:'原核验备注'},{action:'retry',caseId:'revoked'},{action:'retry',caseId:'denied'}]);assert.deepEqual(errors,[]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('Synthetic Edge width '+width+': one explicit retry, unchanged pending+note reused, finalized and authority-denied rows blocked');
  await context.close();
 }
}finally{await browser.close();}
