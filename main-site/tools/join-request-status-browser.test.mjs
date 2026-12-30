import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',site=path.resolve('site');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const names=['Synthetic Alpha','Synthetic Beta','Synthetic Gamma'],pending=new Set(),writes=[],failed=[],cors={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
let missing=false;
let releaseFirst,firstGate=new Promise(resolve=>releaseFirst=resolve),oldProjection=false,own=null;
const lobby=()=>({own,teams:ids.filter(id=>!missing||id!==ids[2]).map((id,i)=>({team:id,name:names[i],lanes:[i===1?'打野':'中路'],contact:'synthetic_contact_'+i,revision:2,...(oldProjection?{}:{request_pending:pending.has(id)})})),requests:[],free_players:[]});
const out=process.env.PKC_ACCOUNT_SCREENSHOTS||'.wrangler/qa-join-request';await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
try{
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'zh-HK',serviceWorkers:'block'});
 await c.addInitScript(()=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic.join.token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'synthetic-user',is_anonymous:false}}))});
 await c.route('**/*',async route=>{
 const r=route.request(),u=new URL(r.url());if(u.origin===provider){
  if(r.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const rpc=u.pathname.split('/').at(-1),a=r.postDataJSON()||{};let body,status=200;
  if(rpc==='pkc_event_public_v1')body={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:true};
  else if(rpc==='pkc_spring_application_v2')body={version:2,state:'approved',real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};
  else if(rpc==='pkc_spring_review_v2')body=own?{state:'pending',team_id:own.team,role:'member',team_name:own.name,members:[]}:{state:'no_team'};
  else if(rpc==='pkc_spring_lobby_v2')body=lobby();
  else if(rpc==='pkc_spring_team_action_v2'){
   assert.equal(r.headers().authorization,'Bearer synthetic.join.token');assert.equal(a.p_action,'request');assert.deepEqual(Object.keys(a.p_payload).sort(),['revision','team']);assert.equal(a.p_payload.revision,2);assert(ids.includes(a.p_payload.team));writes.push(a.p_payload.team);
   if(a.p_payload.team===ids[0]){await firstGate;pending.add(ids[0]);body=lobby();}
   else if(a.p_payload.team===ids[1]){status=400;body={message:'team_unavailable'};}
   else if(a.p_payload.team===ids[2]){if(oldProjection)missing=true;pending.add(ids[2]);return route.abort('failed');}
  }else{body={};status=404;failed.push(rpc);}
  return route.fulfill({status,headers:cors,json:body});
 }
 if(u.origin==='https://oa.pkc.example.invalid')return route.fulfill({status:404,headers:cors,json:{}});
 if(u.origin!==main)return route.abort();
 const rel=u.pathname==='/season2027/my-registration'?'/season2027/my-registration.html':u.pathname;
 try{return route.fulfill({body:await readFile(path.resolve(site,'.'+rel)),contentType:{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'}[path.extname(rel)]||'application/octet-stream'})}catch{return route.fulfill({status:404})}});
 const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(main+'/season2027/my-registration?lang=zh');
 const dir=page.locator('#join-team-directory'),row=i=>dir.locator('li').filter({hasText:names[i]});
 await row(0).getByRole('button',{name:'申请加入'}).waitFor();
 const search=dir.getByRole('searchbox');
 assert.equal(await search.count(),1);
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:850});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===390)assert((await row(0).boundingBox()).height<175);
  await page.locator('#registration-stage-2').screenshot({style:'.site-header{opacity:0!important}',path:path.join(out,'teams-'+width+'.png')});
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('#join-team-directory .rc-create-jump').click();
 assert(await page.locator('#create-team input').evaluate(el=>document.activeElement===el));
 await search.fill('打野');assert(await row(1).isVisible());assert.equal(await dir.locator('li:visible').count(),1);
 await search.fill('synthetic_contact_0');assert.equal(await dir.locator('li:visible').count(),0);
 await dir.getByRole('button',{name:'清除筛选'}).click();assert.equal(await dir.locator('li:visible').count(),3);
 await search.fill('ALPHA');assert.equal(await row(0).getByRole('button').getAttribute('aria-describedby'),await row(0).locator('strong').getAttribute('id'));assert.equal(await dir.locator('li:visible').count(),1);assert.deepEqual(writes,[]);
 await row(0).getByRole('button',{name:'申请加入'}).click();
 await row(0).getByRole('button',{name:'正在提交…'}).waitFor();assert(await row(0).getByRole('button').isDisabled());assert(await row(1).locator('button').isDisabled());
 await row(0).getByRole('button').evaluate(b=>b.click());assert.deepEqual(writes,[ids[0]]);releaseFirst();
 await row(0).getByRole('button',{name:'已申请 · 待队长审批'}).waitFor();assert(await row(0).getByRole('button').isDisabled());await row(0).getByText('申请已送达队长，无需重复提交。').waitFor();
 assert.equal(await search.inputValue(),'ALPHA');await search.fill('');
 await row(1).getByRole('button',{name:'申请加入'}).click();await row(1).getByRole('alert').filter({hasText:'申请未成功'}).waitFor();assert.deepEqual(writes,[ids[0],ids[1]]);
 await search.fill('Gamma');assert(await row(1).getByRole('alert').isVisible());
 await row(2).getByRole('button',{name:'申请加入'}).click();await row(2).getByRole('button',{name:'已申请 · 待队长审批'}).waitFor();assert.deepEqual(writes,ids);
 await search.fill('');await page.screenshot({path:path.join(out,'join-pending-mobile.png')});
 await page.reload();await row(0).getByRole('button',{name:'已申请 · 待队长审批'}).waitFor();await row(2).getByRole('button',{name:'已申请 · 待队长审批'}).waitFor();assert.deepEqual(writes,ids);
 await page.locator('#lang-toggle').click();await dir.getByRole('searchbox',{name:'Search by team or lane'}).fill('alpha');await row(0).getByRole('button',{name:'Requested · Awaiting captain'}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);
 // Prior backend compatibility: successful request without pending projection gives immediate local sent status.
 oldProjection=true;pending.clear();await page.reload();await row(0).getByRole('button',{name:'Request to join'}).click();await row(0).getByRole('button',{name:'Requested · Awaiting captain'}).waitFor();assert.equal(writes.length,4);
 await row(2).getByRole('button',{name:'Request to join'}).click();
 await dir.getByRole('alert').filter({hasText:'Your request is unconfirmed'}).waitFor();
 assert.equal(await row(2).count(),0);assert.equal(writes.length,5);assert.equal(await dir.getByText('synthetic_contact_2',{exact:false}).count(),0);
 console.log('Edge join: immediate row pending, no duplicate while waiting or after success, inline error, lost response reconciled from pending read, reload and bilingual status, old-server fallback');
}finally{releaseFirst();await browser.close();}
