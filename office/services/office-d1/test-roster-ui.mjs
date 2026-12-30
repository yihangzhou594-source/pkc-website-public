import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=fileURLToPath(new URL('./public/',import.meta.url));
const origin='http://127.0.0.1:48981';
const codes={'.js':'text/javascript','.html':'text/html; charset=utf-8','.css':'text/css'};
const empty={season:'2027-spring',synced:false,as_of:null,team_count:0,member_count:0,teams:[]};
const full={season:'2027-spring',synced:true,as_of:'2026-12-29T01:23:45Z',team_count:1,member_count:2,teams:[{id:'11111111-1111-4111-8111-111111111111',name:'合成测试队',slot:1,members:[{id:'a'.repeat(64),alias:'SYNTHETIC CAPTAIN',role:'captain'},{id:'b'.repeat(64),alias:'SYNTHETIC MEMBER',role:'member'}]}]};
const calls=[];
const browser=await chromium.launch({channel:'msedge',headless:true});
let synced=false,failSync=true,exportStale=true,downloadCount=0;
const context=async(role,enabled=true)=>{
 const ctx=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
 await ctx.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin)throw Error('Unexpected external request: '+url.origin);
  const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(url.pathname==='/api/dashboard')return json({user:{id:'synthetic-'+role,alias:'Synthetic '+role,role},rosterEnabled:enabled,registrationAuth:true,teams:[],matches:[],documents:[],people:[]});
  if(url.pathname.startsWith('/api/roster/')){
   calls.push({role,path:url.pathname,method:request.method(),body:request.postDataJSON()});
   assert.equal(role,'chair');assert.equal(enabled,true);
   if(url.pathname.endsWith('/status'))return json(synced?full:empty);
   if(url.pathname.endsWith('/sync')){
    assert.equal(request.method(),'POST');assert.deepEqual(request.postDataJSON(),{confirmed:true});
    if(failSync){failSync=false;return json({message:'private backend diagnostic MUST NOT DISPLAY'},503);}
    synced=true;return json(full);
   }
   if(url.pathname.endsWith('/export')&&exportStale){exportStale=false;return json({message:'private backend diagnostic MUST NOT DISPLAY'},409);}
   if(url.pathname.endsWith('/live-export'))return route.fulfill({status:200,contentType:'application/json',headers:{'Content-Disposition':'attachment; filename="spring-live.json"'},body:JSON.stringify({schema:'pkc-accepted-roster-v1',season:full.season,teams:full.teams})});
   if(url.pathname.endsWith('/export'))return route.fulfill({status:200,contentType:'text/csv; charset=utf-8',headers:{'Content-Disposition':'attachment; filename="spring-roster.csv"'},body:'Team (English),Name as registered,Role,HKU UID,Full name in English\nSynthetic,SYNTHETIC CAPTAIN,captain,3030000000,SYNTHETIC LEGAL NAME\n'});
  }
  if(url.pathname.startsWith('/api/'))return json({},404);
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  try{return route.fulfill({status:200,contentType:codes[path.extname(name)]||'application/octet-stream',body:await fs.readFile(path.join(root,name))})}catch{return route.fulfill({status:404,body:'not found'})}
 });
 return ctx;
};
const openNav=async page=>{if(await page.locator('#navToggle').getAttribute('aria-expanded')==='false')await page.locator('#navToggle').click();};
const waitText=async(page,value)=>page.getByText(value,{exact:true}).waitFor();
try{
 const chair=await context('chair');const page=await chair.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/?lang=zh');await page.getByRole('heading',{name:'主席工作台',exact:true}).waitFor();
 await openNav(page);await page.getByRole('navigation').getByRole('button',{name:'赛事名册',exact:true}).click();
 await page.getByRole('heading',{name:'赛事名册',exact:true}).waitFor();
 await waitText(page,'尚未完成同步。');
 assert(await page.getByRole('button',{name:'下载保密 CCSO 名册草稿 CSV',exact:true}).isDisabled());
 assert(await page.getByRole('button',{name:'下载直播名册 JSON',exact:true}).isDisabled());
 page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'同步正式名单',exact:true}).click();
 assert.equal(calls.filter(c=>c.path.endsWith('/sync')).length,0,'cancel must not send request');
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'同步正式名单',exact:true}).click();
 await waitText(page,'同步失败，请重试。');
 assert(await page.getByRole('button',{name:'下载保密 CCSO 名册草稿 CSV',exact:true}).isDisabled());
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'同步正式名单',exact:true}).click();
 await waitText(page,'已完成同步。');
 await waitText(page,'SYNTHETIC CAPTAIN');await waitText(page,'SYNTHETIC MEMBER');
 const content=await page.locator('main').textContent();for(const secret of [full.teams[0].id,full.teams[0].members[0].id,full.teams[0].members[1].id,'private backend diagnostic'])assert(!content.includes(secret));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'下载保密 CCSO 名册草稿 CSV',exact:true}).click();await waitText(page,'名册已变更，请重新同步后再导出。');
 assert(await page.getByRole('button',{name:'下载保密 CCSO 名册草稿 CSV',exact:true}).isDisabled());
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'同步正式名单',exact:true}).click();await waitText(page,'已完成同步。');
 page.once('dialog',d=>d.accept());const [csv]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载保密 CCSO 名册草稿 CSV',exact:true}).click()]);
 const csvText=await fs.readFile(await csv.path(),'utf8');assert(csvText.includes('SYNTHETIC CAPTAIN'));assert(csvText.includes('3030000000'));assert(!(await page.locator('main').textContent()).includes('3030000000'));assert(!csvText.includes(full.teams[0].id));downloadCount++;
 await page.locator('.workspacebar [data-pkc-language-toggle]').click();await page.getByRole('heading',{name:'Tournament roster',exact:true}).waitFor();
 await waitText(page,'Synchronization complete.');
 const [live]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download Live roster JSON',exact:true}).click()]);
 const liveData=JSON.parse(await fs.readFile(await live.path(),'utf8'));assert.equal(liveData.schema,'pkc-accepted-roster-v1');assert.deepEqual(liveData.teams,full.teams);downloadCount++;
 assert.equal(downloadCount,2);assert.deepEqual(errors,[]);
 assert.equal(await page.evaluate(()=>[...Object.values(localStorage),...Object.values(sessionStorage)].some(v=>v.includes('SYNTHETIC')||v.includes('11111111-1111-4111-8111-111111111111'))),false);
 await chair.close();
 for(const [role,enabled] of [['admin',true],['member',true],['chair',false]]){
  const ctx=await context(role,enabled);const p=await ctx.newPage();await p.goto(origin+'/?lang=zh');await p.locator('#navToggle').waitFor();await openNav(p);
  assert.equal(await p.getByRole('navigation').getByRole('button',{name:'赛事名册',exact:true}).count(),0);
  assert(!calls.some(c=>c.role!== 'chair'));await ctx.close();
 }
 console.log('OA roster UI Edge: chair-only gate, initial empty, cancel, failure and retry, stale export, CSV/Live JSON downloads, English, mobile width, no internal IDs or browser persistence passed.');
}finally{await browser.close();}