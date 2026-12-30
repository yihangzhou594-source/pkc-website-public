import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import worker from './worker.mjs';
import {A,B,fixture} from './current-season-business-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const {DB,env,tokens,person,substitute}=await fixture();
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
 await navigation(p,'赛程管理');await button(p,'前往正式发布').click();await p.getByRole('heading',{name:/合成队0 vs 合成队1/}).waitFor();
 await p.getByRole('checkbox',{name:'我确认公开本场时间和岗位昵称，并同步启用工作台本场办理'}).check();await button(p,'发布场次').click();await p.getByText('已正式发布，主站与工作台均可查看。',{exact:true}).waitFor();
 assert.deepEqual({...DB.native.prepare('SELECT published,version FROM matches WHERE id=?').get('m')},{published:1,version:1});
 await navigation(p,'赛事现场');await button(p,'查看本场记录').click();await p.getByText(/甲队已登录 5 \/ 6/).waitFor();assert.equal(await button(p,'锁定本场名单').count(),0);
 await person(substitute.name,substitute.role,substitute.t,substitute.subject);
 await button(p,'刷新本场').click();await button(p,'锁定本场名单').waitFor();
 assert.equal(await p.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);
 await chair.ctx.close();
 const captain=await pageFor('a1',390),q=captain.p;await navigation(q,'比赛安排');await q.getByText('已正式发布',{exact:true}).waitFor();await navigation(q,'文书中心');await button(q,'新建文书').waitFor();await button(q,'新建文书').click();await q.getByRole('heading',{name:'新建文书草稿',exact:true}).waitFor();assert.equal(await q.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);await captain.ctx.close();
 assert.deepEqual(errors,[]);console.log('Real Edge 1280 and 390: unified publication, authoritative workbench visibility, 5/6 roster readiness and captain document entry passed against synthetic Worker + SQLite.');
}finally{globalThis.fetch=priorFetch;await browser.close();}
