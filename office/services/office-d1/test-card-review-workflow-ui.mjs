import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';
import {syntheticCard} from './card-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',main='https://example-project.supabase.invalid',image=syntheticCard();
const html='<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><script defer src="/eligibility-review.js"></script><script defer src="/launch.js"></script></head><body><main id="view"></main></body></html>';
const js="window.cleanup=pkcEligibilityReview({view:document.getElementById('view'),make:(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt)e.textContent=txt;return e;},notify(){},user:{role:'admin'},token:()=> 'synthetic-in-memory-token'});";
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1280]){
  const scoped=width===390;
  const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage(),errors=[],calls=[];
  let cards=[{case_id:'case-a',application_version:3,state:'ready',status_at:'synthetic'},{case_id:'case-b',application_version:4,state:'ready',status_at:'synthetic'},{case_id:'case-old',application_version:2,state:'ready',status_at:'synthetic',decision:'approved',workflow_state:'finalized'}];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===main)return route.fulfill({json:[],headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'}});
   if(u.origin!==origin)return route.abort();
   if(u.pathname==='/'){const response=await worker.fetch(new Request(origin+'/'),{ASSETS:{fetch:()=>new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})}});return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});}
   if(u.pathname==='/launch.js')return route.fulfill({body:js,contentType:'text/javascript'});
   if(u.pathname==='/api/auth/main/config')return route.fulfill({json:{url:main,publicKey:'synthetic'}});
   if(u.pathname==='/api/cards/queue')return route.fulfill({json:{review_details_enabled:true,review_workflow_enabled:true,scoped_qualification_enabled:scoped,cases:cards}});
   if(u.pathname==='/api/cards/review-bundle'){
    const p=req.postDataJSON(),c=cards.find(x=>x.case_id===p.caseId);calls.push({bundle:p.caseId});const form=new FormData();
    form.append('metadata',JSON.stringify({caseId:p.caseId,application_version:c.application_version,name:'SYNTHETIC STUDENT',uid:'3030000000',from:'2026-09-01',to:'2027-06-30'}));form.append('card',new Blob([image],{type:'image/png'}),'student-card.png');
    const r=new Response(form);return route.fulfill({status:200,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});
   }
   if(u.pathname==='/api/cards/workflow'){
    const p=req.postDataJSON(),c=cards.find(x=>x.case_id===p.caseId);calls.push(p);
    if(p.caseId==='case-a'){assert.equal(p.action,'start');assert.equal(p.note,'');c.decision='approved';c.workflow_state='finalized';c.delivery_state='sent';}
    else if(p.action==='start'){assert.equal(p.result,'returned');assert.equal(p.reason,'date');c.decision='returned';c.workflow_state='pending';c.delivery_state='pending';c.workflow_retry_allowed=1;}
    else if(c.workflow_state==='pending'){assert.deepEqual(p,{action:'retry',caseId:'case-b'});c.workflow_state=scoped?'finalized':'awaiting_reviewer';c.delivery_state='sent';c.workflow_retry_allowed=scoped?0:1;}else{assert.deepEqual(p,{action:'retry',caseId:'case-b',note:''});c.workflow_state='completed_independently';c.qualification_disposition='returned';c.workflow_retry_allowed=0;}
    return route.fulfill({json:{caseId:p.caseId,result:c.decision,state:c.workflow_state,delivery_state:c.delivery_state}});
   }
   if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
   const type=u.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8';try{return route.fulfill({body:await readFile(new URL('./public'+u.pathname,import.meta.url)),contentType:type});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});const card=v=>page.locator('.card-review-case').filter({hasText:'证件核验 · 申请版本 '+v});
  await card(3).getByRole('button',{name:'查阅当前版本证件'}).waitFor();assert.equal(await card(2).isVisible(),false);assert.equal(await page.getByText(scoped?'历史待复核（特殊情况）':'其他独立资格审核',{exact:true}).count(),1);
  await card(3).getByRole('button',{name:'查阅当前版本证件'}).click();await card(3).getByText('SYNTHETIC STUDENT',{exact:true}).waitFor();assert(await card(3).locator('img').evaluate(e=>e.naturalWidth===360));
  page.once('dialog',d=>{assert(d.message().includes(scoped?'批准本届参赛资格':'独立资格审批'));return d.accept();});await card(3).getByRole('button',{name:scoped?'核验并批准资格':'证件核验通过'}).click();await page.getByText('已办理证件（2）',{exact:true}).waitFor();assert.equal(await card(3).isVisible(),false);
  await card(4).getByRole('button',{name:'查阅当前版本证件'}).click();await card(4).getByText('SYNTHETIC STUDENT',{exact:true}).waitFor();await card(4).getByLabel('退回原因',{exact:true}).selectOption('date');page.once('dialog',d=>d.accept());await card(4).getByRole('button',{name:scoped?'核验并退回补充':'退回补充'}).click();await card(4).getByRole('button',{name:'继续同步'}).waitFor();assert.equal(await card(4).getByRole('button',{name:'查阅当前版本证件'}).count(),0);
  await card(4).getByRole('button',{name:'继续同步'}).click();if(!scoped){await card(4).getByText(/待资格审核/).waitFor();assert.equal(await card(4).getByRole('button',{name:'继续同步'}).count(),0);await card(4).getByRole('button',{name:'继续原资格审批'}).click();}await page.getByText('已办理证件（3）',{exact:true}).waitFor();
  assert.deepEqual(calls,[{bundle:'case-a'},{action:'start',caseId:'case-a',result:'approved',reason:'manual_checked',note:''},{bundle:'case-b'},{action:'start',caseId:'case-b',result:'returned',reason:'date',note:''},{action:'retry',caseId:'case-b'},...(!scoped?[{action:'retry',caseId:'case-b',note:''}]:[])]);assert.deepEqual(errors,[]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await context.close();
 }
 console.log('Real Edge desktop/mobile: historical collapsed, one parallel bundle request, one confirmation, immediate completion and same-case pending retry with awaiting reviewer');
}finally{await browser.close();}
