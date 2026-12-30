import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true});
const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',A='spring27:11111111-1111-4111-8111-111111111111',B='spring27:22222222-2222-4222-8222-222222222222';
const teams=[{id:A,name:'Synthetic Red'},{id:B,name:'Synthetic Blue'}];
const standings=[{team_id:A,team_name:'Synthetic Red',rank:1,tied:false,wins:1,losses:0,game_diff:1,points:3},{team_id:B,team_name:'Synthetic Blue',rank:2,tied:false,wins:0,losses:1,game_diff:-1,points:0}];
const initial={season:'2027-spring',teams,matches:[{id:'m',code:'M1',stage:'Final',round:1,team_a_name:teams[0].name,team_b_name:teams[1].name,match_version:1,release_revision:1,official_revision:0,official:null,fresh:false,candidate:{source_kind:'live',source_revision:1,source_ref:'live:1',outcome:'a_win',score_a:2,score_b:1}}],stages:[{config:{stage:'Final',format:'knockout',pools:[{name:'G1',teams:[A,B],qualify:0}],rounds:1,criteria:['points'],win_points:3,loss_points:0,terminal:true},revision:1,evidence_hash:'f'.repeat(64),calculation:{blockers:[],pools:[{name:'G1',qualify:0,standings,knockout_winners:[A],confirmed:1,fixtures:1}]},advancement_revision:0,approved_snapshot:null,pairs:[]}]};
const type=p=>p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.html')?'text/html; charset=utf-8':p.endsWith('.svg')?'image/svg+xml':p.endsWith('.woff2')?'font/woff2':'application/octet-stream';
async function testOA(width,lang,role,enabled){
 const context=await browser.newContext({viewport:{width,height:950},locale:lang==='en'?'en-US':'zh-HK'});
 const p=await context.newPage(),data=structuredClone(initial),writes=[];
 const dashboard={user:{id:role,alias:'Synthetic Chair',role,enabled:true},officialResultsEnabled:enabled,formalEnabled:true,teams,people:[],matches:[],documents:[],invites:[]};
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==oa)return route.abort();
  if(['/api/session','/api/dashboard'].includes(u.pathname))return route.fulfill({json:dashboard});
  if(u.pathname==='/api/official-results'){
   assert.equal(role,'chair');assert.equal(enabled,true);
   if(req.method()==='GET')return route.fulfill({json:data});
   const body=req.postDataJSON();writes.push(body);
   if(body.action==='approve'){data.matches[0].official={score_a:2,score_b:1,outcome:'a_win'};data.matches[0].fresh=true;data.matches[0].official_revision=1;}
   return route.fulfill({json:{saved:true}});
  }
  const path=u.pathname==='/'?'/index.html':u.pathname;
  if(!/^\/[a-zA-Z0-9_.~/-]+$/.test(path)||path.includes('..'))return route.fulfill({status:404});
  try{return route.fulfill({body:await readFile(new URL('public'+path,import.meta.url)),contentType:type(path)});}catch{return route.fulfill({status:404});}
 });
 try{
  await p.goto(oa+'/?lang='+lang);const toggle=p.locator('#navToggle');await toggle.waitFor({state:'visible'});if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  const entry=p.locator('[data-nav=official-results]');if(!enabled||role!=='chair'){await p.waitForTimeout(150);assert.equal(await entry.count(),0);return;}
  await entry.click();const reason=p.getByLabel(lang==='en'?'Review reference or correction reason':'审批核对依据/更正理由');await reason.fill('Reviewed synthetic source');
  const ack=p.getByLabel(lang==='en'?'I checked the fixture, sides and candidate revision':'已核对比赛、双方及候选版本');
  const approve=p.getByRole('button',{name:lang==='en'?'Approve official result':'确认正式赛果',exact:true});
  await approve.click();assert.equal(writes.length,0);
  await ack.check();await approve.click();const history=p.locator('details').filter({has:p.locator('summary').getByText(lang==='en'?'Other fixtures and confirmed results (1)':'其他场次与已确认赛果（1）',{exact:true})});await history.waitFor();assert.equal(await history.getAttribute('open'),null);await history.locator('summary').click();await p.getByText(lang==='en'?'Current source approved.':'此版本已批准。').waitFor();
  assert.equal(writes.length,1);assert.equal(writes[0].source_ref,'live:1');assert(!Object.hasOwn(writes[0],'score_a'));
  const seal=p.getByRole('button',{name:lang==='en'?'Seal final standings':'封存最终排名'});
  await p.getByLabel(lang==='en'?'Confirm rankings, tie resolutions and advancement; no fixtures are published':'确认排名、同分处理及晋级，本操作不会发布赛程').check();await seal.click();
  await p.waitForFunction(()=>!!document.querySelector('[data-nav=official-results]'));
  assert.equal(writes.length,2);assert.deepEqual(writes[1].pairs,[]);assert.equal(writes[1].next_stage,null);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }finally{await context.close();}
}
async function testPublic(width,lang){
 const context=await browser.newContext({viewport:{width,height:860},locale:lang==='en'?'en-US':'zh-HK'}),p=await context.newPage();
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin===oa){const cors={'Access-Control-Allow-Origin':main};if(u.pathname==='/api/official-results/public')return route.fulfill({headers:cors,json:{season:'2027-spring',results:[{code:'M1',team_a_name:teams[0].name,team_b_name:teams[1].name,outcome:'a_win',score_a:2,score_b:1,review_pending:false}],stages:[{stage:'Final',format:'knockout',confirmed:false,standings:[{name:'G1',standings}],qualified:[],pairs:[]}]}});return route.fulfill({headers:cors,json:{id:'2027-spring',matches:[]}});}
  if(u.origin!==main)return route.abort();
  const path=u.pathname==='/data'?'/season2027/data.html':u.pathname;
  if(path.includes('..'))return route.fulfill({status:404});
  try{return route.fulfill({body:await readFile(new URL('../../../main-site/site'+path,import.meta.url)),contentType:type(path)});}catch{return route.fulfill({status:404});}
 });
 try{await p.goto(main+'/data?lang='+lang);const section=p.locator('[data-official-standings]');await section.getByText('Synthetic Red — Synthetic Blue',{exact:true}).waitFor();assert((await section.innerText()).includes(lang==='en'?'provisional standings':'非最终排名'));assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}finally{await context.close();}
}
try{
 await testOA(390,'zh','chair',true);await testOA(1440,'en','chair',true);await testOA(390,'zh','member',true);await testOA(1440,'en','chair',false);
 await testPublic(390,'zh');await testPublic(1440,'en');console.log('Official results Edge: 6 synthetic role/gate and bilingual mobile/desktop workflows passed.');
}finally{await browser.close();}
