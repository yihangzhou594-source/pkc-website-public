import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';
import {adjudicationAct} from './adjudication.mjs';
import {A,B,fixture} from './current-season-business-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const {DB,env,tokens,person,substitute,actors,run}=await fixture();
Object.assign(env,{OA_FORMAL_RULINGS_ENABLED:'1'});
await run("UPDATE matches SET published=1 WHERE id='m'");
const act=(who,action,p={})=>adjudicationAct(env,actors[who],{match_id:'m',match_version:1,action,confirmed:true,...p});
let c=await act('ref','penalty_open',{target_side:'a',game_no:1,deductions:[{count:3,reason:'Synthetic cause'},{count:5,reason:'Synthetic verified cause'}],reason:'Verified incident'});
c=await act('chair','assign_investigator',{case_id:c.id,version:c.version,investigator_id:'review'});c=await act('review','recommend',{case_id:c.id,version:c.version,decision:'max_ban',reason:'Highest applicable',conflict_free:true});c=await act('chair','chair_approve',{case_id:c.id,version:c.version});
const origin='https://oa.pkc.example.invalid';
const priorFetch=globalThis.fetch;
const state={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:true,rules:'preview',registration_enabled:false,registration_open:false,intake_ready:true,announcement:'',closes_at:'2027-01-24T04:00:00.000Z',full:false};
Object.assign(env,{OA_PUBLIC_ORIGIN:origin,OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'b'.repeat(64)});
globalThis.fetch=async(url,opts)=>{const u=new URL(url);assert.equal(u.origin,'https://example-project.supabase.invalid');if(u.pathname.endsWith('/pkc_event_public_v1'))return Response.json(state);assert(u.pathname.endsWith('/pkc_event_control_v1'));assert.equal(opts.headers['x-pkc-control'],'b'.repeat(64));return Response.json({...state,team_ids:[A.slice(9),B.slice(9)]});};
const mime={'.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
env.ASSETS={fetch:async request=>{const path=new URL(request.url).pathname,file=path==='/'?'./public/index.html':path.endsWith('.png')?'../../site/hoks-logo-transparent.png':path.endsWith('.woff2')?'../../site'+path:'./public'+path;try{return new Response(await readFile(new URL(file,import.meta.url)),{headers:{'Content-Type':mime[path.slice(path.lastIndexOf('.'))]||'text/html; charset=utf-8'}});}catch{return new Response('not found',{status:404});}}};
const browser=await chromium.launch({channel:'msedge',headless:true});
const errors=[];
async function pageFor(name,width){const ctx=await browser.newContext({viewport:{width,height:850}});await ctx.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();const headers={...await req.allHeaders(),Cookie:'__Host-pkc_oa='+tokens[name]};const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers,...(req.method()!=='GET'&&req.method()!=='HEAD'?{body:req.postDataBuffer()}: {})}),env);return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});});const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(origin);return {ctx,p};}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const navigation=async(p,name)=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click();await p.getByRole('navigation').getByRole('button',{name,exact:true}).click();};
try{
 const chair=await pageFor('chair',1280),p=chair.p;
 await navigation(p,'裁决准备');await button(p,'查看裁决准备').click();
 await button(p,'签署正式裁决 · 判罚').click();
 await p.getByLabel('适用规程及批准依据').fill('4.8.2');
 await p.getByLabel('正式裁决事实与理由').fill('Synthetic verified evidence');
 await p.locator('[name=conflict_free]').check();await p.locator('[name=confirmed]').check();
 await button(p,'签署正式裁决').click();await p.getByText('正式裁决办理记录已保存。').waitFor();
 await p.getByText(/扣 5 Ban 位（同队同局不累加）/).waitFor();
 assert.equal(await button(p,'确认正式生效').count(),0);
 for(const side of ['A','B']){
  await button(p,'记录 '+side+' 队送达').click();
  await p.getByLabel('实际书面文书送达依据/记录编号（不是公告链接）').fill('Synthetic written delivery '+side);
  await p.getByLabel('实际送达时间（香港时间）').fill(new Date(Date.now()+8*3600000).toISOString().slice(0,19));await p.locator('[name=confirmed]').check();
  await button(p,'记录 '+side+' 队送达').click();await p.getByText('正式裁决办理记录已保存。').waitFor();
 }
 await button(p,'确认正式生效').click();await p.locator('[name=conflict_free]').check();await p.locator('[name=confirmed]').check();await button(p,'确认正式生效').click();await p.getByText('已生效',{exact:true}).waitFor();
 assert.equal(await p.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);await chair.ctx.close();
 const captain=await pageFor('a1',390),q=captain.p;await navigation(q,'裁决准备');await button(q,'查看裁决准备').click();await button(q,'确认本人已收到').click();await q.locator('[name=confirmed]').check();await button(q,'确认本人已收到').click();await q.getByText('A 队已读',{exact:true}).waitFor();
 assert.equal(await q.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);await captain.ctx.close();
 assert.deepEqual(errors,[]);console.log('Real Edge desktop/mobile formal penalty issue, A/B delivery, explicit effective and captain receipt passed against synthetic Worker+SQLite');
}finally{globalThis.fetch=priorFetch;await browser.close();}
