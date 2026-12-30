import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',endpoint='/api/event/weekly-availability';
const team=(team_name,team_id,status,mode,intervals=[],accepted=true)=>({team_name,team_id,status,mode,intervals,accepted,submitted_at:mode?'2026-12-28T08:00+08:00':null});
const fixture={policy:{revision:2,start_day:'2027-01-25',end_day:'2027-04-10',breaks:[{start:'2027-02-06',end:'2027-02-14'}]},policy_synced:false,weeks:[
 {week_start:'2027-01-25',deadline:'2026-12-28T12:00+08:00',first:true,available_days:['2027-01-25','2027-01-26'],teams:[team('未报队','a','closed_missing',null),team('可赛队','b','submitted','all'),{...team('待复核队','c','needs_review','ranges',[{start:'2027-01-25T22:00+08:00',end:'2027-01-26T00:00+08:00'}]),note:'正式备注 <img src=x onerror=alert(1)>',votes:[{note:'私下备注不得展示'}],internal_note:'队内资料不得展示'}]},
 {week_start:'2027-02-01',deadline:'2027-01-18T12:00+08:00',first:false,available_days:['2027-02-01','2027-02-02','2027-02-03'],teams:[team('尚未完成报名队','d','missing',null,[],false),team('不可赛队','e','submitted','none')]}
]};
const browser=await chromium.launch({channel:'msedge',headless:true}),errors=[];
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const navigate=async p=>{const t=p.locator('#navToggle');if(await t.getAttribute('aria-expanded')==='false')await t.click();await p.getByRole('navigation').getByRole('button',{name:'比赛约时',exact:true}).click();};
async function open(role,width){
 const ctx=await browser.newContext({viewport:{width,height:900},locale:'zh-HK'});
 await ctx.addInitScript(()=>localStorage.setItem('pkc-language-preference','zh'));
 let reads=0,writes=0,malformed=false,synced=false;
 const user={id:'synthetic-'+role,alias:'合成用户',role,enabled:true,version:1,team_id:role==='chair'||role==='admin'?null:'synthetic-team'};
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
  if(u.pathname===endpoint){assert.equal(role,'chair');if(req.method()==='POST'){writes++;assert.deepEqual(req.postDataJSON(),{action:'sync',confirmed:true});synced=true;return route.fulfill({json:{...fixture,policy_synced:true}});}reads++;return route.fulfill({json:malformed?{policy_synced:true,weeks:[]}: {...fixture,policy_synced:synced}});}
  if(u.pathname.startsWith('/api/')){
   assert.equal(req.method(),'GET');const states={'/api/session':{user,formalEnabled:false},'/api/dashboard':{user,pollContext:'a'.repeat(64),formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]},'/api/event/availability':[]};return route.fulfill({headers:u.pathname==='/api/event/availability'?{'X-PKC-Poll-Checked':'1'}:{},json:states[u.pathname]??{}});
  }
  const file=u.pathname==='/'?'./public/index.html':u.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':u.pathname.endsWith('.woff2')?'../../site'+u.pathname:'./public'+u.pathname;
  try{return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':u.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
 });
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin);await page.locator('#navToggle').waitFor();
 await navigate(page);return {ctx,page,counts:()=>({reads,writes}),invalidate:()=>{malformed=true;}};
}
try{
 for(const width of [1280,390]){
  const {ctx,page:p,counts,invalidate}=await open('chair',width);
  const panel=p.locator('.weekly-availability');await panel.getByText('当前 OA 排期政策尚未同步。',{exact:false}).waitFor();
  const pick=panel.getByLabel('选择周次（香港日期）');await pick.waitFor();
  await pick.selectOption('2027-01-25');await panel.getByText('截止仍未提交',{exact:true}).waitFor();
  await panel.getByText('已提交 1 / 3 · 缺报 1 · 待复核 1',{exact:true}).waitFor();
  await panel.getByText('政策变更，需复核',{exact:true}).waitFor();
  await panel.getByText(/旧提交保留/).waitFor();await panel.getByText('队长提交的备注：',{exact:true}).waitFor();await panel.getByText('正式备注 <img src=x onerror=alert(1)>',{exact:true}).waitFor();assert.equal(await panel.locator('.weekly-final-note img').count(),0);assert.equal(await panel.getByText('私下备注不得展示').count(),0);assert.equal(await panel.getByText('队内资料不得展示').count(),0);await panel.getByText('2027-01-25 22:00 – 24:00',{exact:true}).waitFor();await panel.getByText('本周提交已截止',{exact:true}).waitFor();
  assert.equal(await panel.getByText('2027-01-25 起始周（首周）',{exact:true}).count(),1);
  const sync=panel.getByRole('button',{name:'同步周度可赛政策',exact:true});assert(await sync.isDisabled());assert.equal(counts().writes,0);
  await panel.getByLabel('确认同步已保存的周度排期政策（不会自动排赛）').check();await sync.click();
  await panel.getByText('周度政策已同步。',{exact:true}).waitFor();assert.equal(counts().writes,1);assert.equal(counts().reads,1);
  await pick.selectOption('2027-02-01');await panel.getByText('未提交',{exact:true}).waitFor();await panel.getByText('本周无可赛时段',{exact:true}).waitFor();await panel.getByText('报名尚未完成',{exact:true}).waitFor();
  await p.getByText('暂无可约时场次。',{exact:false}).waitFor();assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.evaluate(()=>window.pkcLanguage.set('en'));await panel.getByRole('heading',{name:'Weekly team availability',exact:true}).waitFor();await panel.getByText('Registration not yet completed',{exact:true}).waitFor();
  invalidate();await panel.getByRole('button',{name:'Refresh weekly status',exact:true}).click();await panel.getByText('Weekly status is unavailable; try again.',{exact:true}).waitFor();assert.equal(counts().writes,1);assert.equal(await panel.locator('.weekly-team-list').count(),0);await ctx.close();
 }
 for(const role of ['captain','member','admin']){
  const {ctx,page:p,counts}=await open(role,390);
  if(role==='admin')assert.equal(await p.locator('.weekly-availability').count(),0);
  else{const link=p.locator('.weekly-main-link');await link.waitFor();assert.equal(await link.getAttribute('href'),'https://pkc.example.invalid/season2027/my-registration#weekly-availability');await p.getByText(role==='captain'?'队长与队员均可在队内选择可赛时段':'队员可在队内选择可赛时段',{exact:false}).waitFor();}
  assert.deepEqual(counts(),{reads:0,writes:0});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await ctx.close();
 }
 assert.deepEqual(errors,[]);console.log('Real Edge desktop/mobile: weekly policy sync, explicit confirmation, first-week + later-week status, draft, missing/closed/review, bilingual, unavailable and captain/member internal-voting links and final-only committee view passed');
}finally{await browser.close()}
