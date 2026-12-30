import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';
import {syntheticCard} from './card-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',main='https://example-project.supabase.invalid',id='11111111-1111-4111-8111-000000000101',image=syntheticCard();
const html='<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><script defer src="/eligibility-review.js"></script><script defer src="/launch.js"></script></head><body><main id="view"></main></body></html>';
const js="window.cleanup=pkcEligibilityReview({view:document.getElementById('view'),make:(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt)e.textContent=txt;return e;},notify(){},user:{role:'admin'},token:()=> 'synthetic-in-memory-token'});";
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1280]){
  const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage(),errors=[],decisions=[];let bad=true,badDetail=true,queue=[{id:'synthetic-1',version:3,alias:'合成甲'},{id:'synthetic-2',version:4,alias:'合成乙'}];
  page.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(()=>{window.revoked=[];const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=value=>{window.revoked.push(value);revoke(value);};});
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin===main){
    const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(u.pathname.endsWith('pkc_spring_review_queue_v2'))return route.fulfill({json:queue,headers});
    if(u.pathname.endsWith('pkc_spring_decide_v2')){const p=route.request().postDataJSON();decisions.push(p);queue=queue.filter(r=>r.id!==p.p_evidence);return route.fulfill({json:true,headers});}
    return route.abort();
   }
   if(u.origin!==origin)return route.abort();
   if(u.pathname==='/'){
    const response=await worker.fetch(new Request(origin+'/'),{ASSETS:{fetch:()=>new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}})}});
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
   }
   if(u.pathname==='/launch.js')return route.fulfill({body:js,contentType:'text/javascript'});
   if(u.pathname==='/api/auth/main/config')return route.fulfill({json:{url:main,publicKey:'synthetic'}});
   if(u.pathname==='/api/cards/queue')return route.fulfill({json:{review_details_enabled:true,cases:[{case_id:id,application_version:3,state:'ready',status_at:'synthetic'}]}});
   if(u.pathname==='/api/cards/review')return route.fulfill({status:200,body:bad?Buffer.from('not a png'):image,contentType:'image/png'});
   if(u.pathname==='/api/cards/details')return route.fulfill({json:{caseId:id,application_version:badDetail?99:3,name:'SYNTHETIC STUDENT',uid:'3030000000',from:'2026-09-01',to:'2027-06-30'}});
   if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
   const type=u.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8';try{return route.fulfill({body:await readFile(new URL('./public'+u.pathname,import.meta.url)),contentType:type});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const card=page.locator('.card-review-case'),open=card.getByRole('button',{name:'查阅当前版本证件'}),approve=card.getByRole('button',{name:'证件核验通过'}),reject=card.getByRole('button',{name:'退回补充'}),img=card.locator('img');
  try{await open.click({timeout:5000});}catch(e){console.log('fixture state',await page.locator('body').textContent(),errors);throw e;}await card.getByText('证件图片无法显示，请重新查阅。',{exact:true}).waitFor();
  assert.equal(await img.getAttribute('src'),null);assert(await approve.isDisabled());assert(await reject.isDisabled());assert.equal(await img.isVisible(),false);
  bad=false;await open.click();await card.getByText('无法核实同版申请资料，请重新查阅。',{exact:true}).waitFor();assert(await approve.isDisabled());assert.equal(await img.isVisible(),false);badDetail=false;await open.click();await img.waitFor({state:'visible'});assert(await img.evaluate(e=>e.complete&&e.naturalWidth===360&&e.naturalHeight===180));assert(!(await approve.isDisabled()));assert(await reject.isDisabled());assert.equal(await card.getByText(/证件及申请资料已成功加载/).count(),1);await card.getByText('SYNTHETIC STUDENT',{exact:true}).waitFor();await card.getByText('3030000000',{exact:true}).waitFor();assert.equal(await page.locator('.review-case:not(.card-review-case)').getByText('3030000000',{exact:true}).count(),0);const boxes=await card.locator('.card-preview-pair').evaluate(e=>[e.children[0].getBoundingClientRect().toJSON(),e.children[1].getBoundingClientRect().toJSON()]);if(width>720)assert(boxes[1].x>boxes[0].x);else assert(boxes[1].y>=boxes[0].bottom);
  const first=page.locator('.review-case:not(.card-review-case)').filter({hasText:'合成甲'});
  page.once('dialog',d=>d.accept());await first.getByRole('button',{name:'记录核验决定'}).click();await first.waitFor({state:'detached'});
  assert.deepEqual(decisions[0],{p_evidence:'synthetic-1',p_version:3,p_approve:true,p_identity:'',p_rank:''});
  const second=page.locator('.review-case:not(.card-review-case)').filter({hasText:'合成乙'});
  await second.getByLabel('核验决定',{exact:true}).selectOption('return');await second.getByRole('button',{name:'记录核验决定'}).click();await second.getByText('请选择资格退回原因。',{exact:true}).waitFor();assert.equal(decisions.length,1);
  await second.getByLabel('资格退回原因',{exact:true}).selectOption('date');page.once('dialog',d=>d.accept());await second.getByRole('button',{name:'记录核验决定'}).click();await second.waitFor({state:'detached'});assert.deepEqual(decisions[1],{p_evidence:'synthetic-2',p_version:4,p_approve:false,p_identity:'',p_rank:'date'});
  const objectUrl=await img.getAttribute('src');assert(objectUrl.startsWith('blob:'));await page.evaluate(()=>window.cleanup());assert(await page.evaluate(url=>window.revoked.includes(url),objectUrl));assert.equal(await card.getByText('3030000000',{exact:true}).count(),0);assert.deepEqual(errors,[]);
  await context.close();
 }
 console.log('Actual OA CSP / Edge: malformed PNG fails closed; valid synthetic PNG decodes 360x180 before readiness; preview revoked on disposal, desktop/mobile.');
}finally{await browser.close();}
