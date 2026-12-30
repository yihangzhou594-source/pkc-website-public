import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',oa='https://oa.pkc.example.invalid',site=path.resolve('site');
const cors={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
let app='pending',mode='approved',statusReads=0,writes=0;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
try{
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'zh-HK',serviceWorkers:'block'});
 await c.addInitScript(()=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic.card.token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'synthetic-user',is_anonymous:false}}))});
 await c.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if([provider,oa].includes(u.origin)&&r.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  if(u.origin===provider){
   const rpc=u.pathname.split('/').at(-1);let body,status=200;
   if(rpc==='pkc_event_public_v1')body={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:true};
   else if(rpc==='pkc_spring_application_v2')body={version:1,state:app,real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};
   else if(rpc==='pkc_spring_review_v2')body={state:'no_team'};
   else if(rpc==='pkc_spring_lobby_v2')body={own:null,teams:[],requests:[],free_players:[]};
   else {writes++;console.log('synthetic unexpected RPC',rpc,r.method());status=400;body={message:'unexpected_rpc'};}
   return route.fulfill({status,headers:cors,json:body});
  }
  if(u.origin===oa){if(u.pathname==='/api/notifications'&&r.method()==='GET')return route.fulfill({status:200,headers:cors,json:{items:[],notifications:[]}});
   if(u.pathname!=='/api/cards/status'){writes++;console.log('synthetic unexpected OA',u.pathname,r.method());return route.fulfill({status:400,headers:cors,json:{}});}
   statusReads++;if(mode==='unavailable')return route.fulfill({status:503,headers:cors,json:{message:'unavailable'}});
   const record=mode==='none'?null:{state:'ready',decision:mode==='returned'?'returned':mode==='review'?null:'approved',reason_code:mode==='returned'?'date':'manual_checked'};
   return route.fulfill({status:200,headers:cors,json:{version:mode==='stale'?2:1,pics_version:'pics-20261229',card_version:'card-manual-20261229',case:record}});
  }
  if(u.origin!==main)return route.abort();const rel=u.pathname==='/season2027/my-registration'?'/season2027/my-registration.html':u.pathname;
  try{return route.fulfill({body:await readFile(path.resolve(site,'.'+rel)),contentType:{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'}[path.extname(rel)]||'application/octet-stream'})}catch{return route.fulfill({status:404})}
 });
 const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(main+'/season2027/my-registration?lang=zh');
 const progress=page.locator('#pending-card'),cards=page.locator('#card-upload-card');
 await progress.getByRole('heading',{name:'证件已核验，资格审核待完成'}).waitFor();await page.locator('.rc-registration-progress').getByText(/学生证已通过人工核验，等待参赛资格确认/).waitFor();assert.equal(await page.locator('.rc-registration-progress [aria-current=step] .rc-step-number').innerText(),'1');
 assert.equal(await progress.getByText(/证件提交尚未完成/).count(),0);
 const jump=page.locator('.rc-registration-progress .rc-step-jump').first();assert.equal(await jump.getAttribute('href'),'#pending-card');assert.equal(await jump.innerText(),'查看审核状态');
 await cards.getByText(/参赛资格尚待确认/).waitFor();assert.equal(await page.locator('#team-card').count(),0);assert.equal(await cards.locator('input[type=file]').count(),0);assert.equal(writes,0);
 await page.locator('#lang-toggle').click();await progress.getByRole('heading',{name:'Card verified · Eligibility review pending'}).waitFor();
 app='approved';await progress.getByRole('button',{name:'Refresh eligibility status'}).click();await page.locator('#team-card').waitFor();assert.equal(await progress.count(),0);assert.equal(await cards.locator('input[type=file]').count(),0);
 app='pending';mode='stale';await page.reload();await progress.getByRole('heading',{name:'Waiting for status verification'}).waitFor();assert.equal(await page.locator('#team-card').count(),0);assert.equal(await cards.getByText(/Manual card review: approved/).count(),0);
 mode='approved';await cards.locator('button').first().click();await progress.getByRole('heading',{name:'Card verified · Eligibility review pending'}).waitFor();await page.locator('.rc-registration-progress').getByText(/The student card is verified/).waitFor();
 mode='unavailable';await page.reload();await progress.getByRole('heading',{name:'Waiting for status verification'}).waitFor();assert.equal(await cards.locator('input[type=file]').count(),0);
 assert.equal(writes,0);assert.deepEqual(errors,[]);assert(statusReads>=5);
 console.log('Edge approved card: pending eligibility distinct, no re-upload/team, English, refresh actual app approval, wrong-version and unavailable fail closed; card-only refresh updates summary');
}finally{await browser.close();}
