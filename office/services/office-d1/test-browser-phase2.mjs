import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import worker from './worker.mjs';
import {createTestDb} from './test-db.mjs';
const require=createRequire(import.meta.url);let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require((process.env.PKC_PW_ROOT||'C:/Users/12113/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')+'/playwright'));}
const home=fileURLToPath(new URL('.',import.meta.url));const DB=await createTestDb();const env={DB,OA_BOOTSTRAP_SECRET:'a'.repeat(64),OA_FORMAL_ENABLED:'0',OA_OPERATIONS_ENABLED:'0',OA_ADJUDICATION_ENABLED:'0',OA_STAFF_CASES_ENABLED:'0',ASSETS:{async fetch(req){const p=new URL(req.url).pathname;try{return new Response(await fs.readFile(home+'/public'+(p==='/'?'/index.html':p)),{headers:{'Content-Type':p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html;charset=utf-8'}})}catch{return new Response('not found',{status:404})}}}};
const server=http.createServer(async(req,res)=>{const chunks=[];for await(const x of req)chunks.push(x);try{const response=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'||req.method==='HEAD'?{}:{body:Buffer.concat(chunks)})}),env);res.statusCode=response.status;for(const [k,v] of response.headers)res.setHeader(k,v);res.end(Buffer.from(await response.arrayBuffer()))}catch(e){console.error(e);res.statusCode=500;res.end('error')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));env.OA_PUBLIC_ORIGIN='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});const errors=[];
const origins={Origin:env.OA_PUBLIC_ORIGIN};
async function req(ctx,path,payload){const headers={...origins,Cookie:(await ctx.cookies()).map(c=>c.name+'='+c.value).join('; ')};const r=payload===undefined?await ctx.request.get(env.OA_PUBLIC_ORIGIN+path,{headers}):await ctx.request.post(env.OA_PUBLIC_ORIGIN+path,{headers,data:payload});assert(r.ok(),path+': '+r.status()+' '+await r.text());return r.json()}
async function context(){return browser.newContext({viewport:{width:390,height:844}})}
async function login(ctx,key){await ctx.clearCookies();const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(env.OA_PUBLIC_ORIGIN);await p.getByLabel('登录密钥',{exact:false}).fill(key);await b(p,'登录').click();await p.locator('#navToggle').waitFor({state:'visible'});return p;}
const b=(p,name)=>p.getByRole('button',{name,exact:true});
const cb=(p,txt)=>p.getByRole('checkbox',{name:txt,exact:false});
const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};
const nav=async(p,name)=>{await openSidebar(p);await p.getByRole('navigation').getByRole('button',{name,exact:true}).click()};
const select=(p,name,value)=>p.getByRole('combobox',{name,exact:false}).selectOption(value);
const open=async(p,menu,button)=>{await nav(p,menu);await b(p,button).click()};
const saved=(p,text='现场记录已保存。')=>p.getByText(text,{exact:true}).waitFor();
async function perform(p,label,fill=async()=>{},message='现场记录已保存。'){await b(p,label).click();await fill();await p.locator('input[name="confirmed"]').check();await b(p,label).click();await saved(p,message)}
try{
 const chair=await context(),boot=await req(chair,'/api/auth/bootstrap',{alias:'主席',secret:'a'.repeat(64)});const chairPage=await login(chair,boot.loginKey);
 const a=await req(chair,'/api/team',{name:'甲队'}),bteam=await req(chair,'/api/team',{name:'乙队'});
 const users={};const temp=await context();for(const [name,role,team] of [['裁判','admin',null],['调查员','admin',null],...['甲','乙'].flatMap((name,i)=>Array.from({length:5},(_,j)=>[name+String(j+1),j===0?'captain':'member',i?bteam.id:a.id]))]){
   const invite=await req(chair,'/api/invite',{alias:name,role,team_id:team});const user=await req(temp,'/api/auth/redeem',{token:invite.token});users[name]=user;
 }
 await temp.close();
 const match=await req(chair,'/api/match/save',{code:'P2',round:1,stage:'瑞士轮',team_a:a.id,team_b:bteam.id,best_of:3,scheduled_at:'2030-01-02T12:00:00+08:00',referee_id:users['裁判'].user.id});
 env.OA_FORMAL_ENABLED='1';await DB.prepare('UPDATE release_control SET internal_enabled=1').run();await req(chair,'/api/match/publish',{id:match.id,version:match.version});
 await chairPage.reload();await open(chairPage,'赛事现场','查看本场记录');
 assert.equal(await b(chairPage,'锁定本场名单').count(),0);await chairPage.getByText('赛事现场操作暂未启用',{exact:true}).waitFor();
 env.OA_OPERATIONS_ENABLED=env.OA_ADJUDICATION_ENABLED=env.OA_STAFF_CASES_ENABLED='1';await DB.prepare('UPDATE oa_phase2_control SET operations_enabled=1,adjudication_enabled=1,staff_cases_enabled=1').run();
 await chairPage.reload();await open(chairPage,'赛事现场','查看本场记录');await perform(chairPage,'锁定本场名单');
 const refCtx=await context(),ref=await login(refCtx,users['裁判'].loginKey);await open(ref,'赛事现场','查看本场记录');
 await perform(ref,'记录参赛核验结论',async()=>{await select(ref,'选手公开昵称',users['甲1'].user.id);await select(ref,'参赛资格核验结论','pass');await select(ref,'身份核验结论','pass');});
 const opAct=async(ctx,action,fields={})=>{const detail=await req(ctx,'/api/operations?match_id='+match.id);return req(ctx,'/api/operations/act',{match_id:match.id,version:detail.operation.version,action,...fields})};
 for(const name of ['甲2','甲3','甲4','甲5','乙1','乙2','乙3','乙4','乙5'])await opAct(refCtx,'verify',{person_id:users[name].user.id,eligibility:'pass',identity:'pass'});
 await b(ref,'刷新本场').click();
 await perform(ref,'确认到场',async()=>select(ref,'队伍','a'));await perform(ref,'确认到场',async()=>select(ref,'队伍','b'));
 await perform(ref,'设置比赛房间',async()=>ref.getByLabel('比赛房间记录').fill('比赛房间一'));
 for(const side of ['a','b'])await perform(ref,'登记五人上场名单',async()=>{await select(ref,'队伍',side);for(const v of await ref.locator('input[name^=player_]').all())await v.check()});
 const ac=await context(),bc=await context(),capA=await login(ac,users['甲1'].loginKey),capB=await login(bc,users['乙1'].loginKey);
 for(const p of [capA,capB]){await open(p,'赛事现场','查看本场记录');await perform(p,'确认本队上场名单');}
 await b(ref,'刷新本场').click();await perform(ref,'确认赛前事项',async()=>{for(const x of await ref.locator('input[name^=brief_]').all())await x.check()});
 await perform(ref,'记录开赛');await perform(ref,'记录下一小局开始');await perform(ref,'记录暂停',async()=>{await select(ref,'队伍','a');await select(ref,'暂停类别','bp_reset')});await perform(ref,'记录暂停结束');await perform(ref,'记录中断',async()=>select(ref,'中断类别','technical'));await perform(ref,'确认继续比赛');await perform(ref,'记录小局结果',async()=>select(ref,'本小局获胜队伍','a'));
 assert.equal((await req(refCtx,'/api/operations?match_id='+match.id)).operation.state.score.a,1);
 await nav(capA,'文书中心');await b(capA,'新建文书').click();await select(capA,'文书类型','availability');await select(capA,'关联比赛',match.id);await capA.getByLabel('标题').fill('可赛时间汇总');await capA.getByLabel('收集周期起始日').fill('2030-01-01');await capA.getByLabel('可比赛时段（香港时间）').fill('星期一晚上八时');await capA.getByLabel('摘要与请求事项').fill('整理可赛时间');await b(capA,'保存草稿').click();await saved(capA,'草稿已保存，尚未正式流转。');await b(capA,'查看文书：可赛时间汇总').click();await capA.getByText('星期一晚上八时',{exact:true}).waitFor();
 await open(ref,'裁决准备','查看裁决准备');await perform(ref,'建立拟判罚记录',async()=>{await select(ref,'涉及队伍','a');await ref.getByLabel('涉及小局').fill('1');await ref.getByLabel('拟扣 Ban 位').fill('2');await ref.getByLabel('该项原因').fill('示例规则条款');await ref.getByLabel('事件事实及拟处理依据').fill('内部事实记录')},'内部办理记录已保存。');
 await open(chairPage,'裁决准备','查看裁决准备');await perform(chairPage,'指定独立调查员',async()=>select(chairPage,'独立调查员',users['调查员'].user.id),'内部办理记录已保存。');
 const judgeCtx=await context(),judge=await login(judgeCtx,users['调查员'].loginKey);await open(judge,'裁决准备','查看裁决准备');await perform(judge,'提出内部处理建议',async()=>{await select(judge,'内部处理建议','max_ban');await judge.getByLabel('事实核对及理由').fill('同队同局按最重项记录');await judge.locator('input[name=conflict_free]').check()},'内部办理记录已保存。');
 await b(chairPage,'刷新本场').click();await perform(chairPage,'批准内部拟议',async()=>{},'内部办理记录已保存。');await chairPage.getByText('已批准的是内部拟议。',{exact:false}).waitFor();
 await nav(capA,'比赛安排');await b(capA,'报告工作人员问题').click();await b(capA,'报告工作人员问题').click();await select(capA,'被报告人员',users['裁判'].user.id);await capA.getByLabel('具体事实').fill('记录工作人员处理问题');await capA.locator('input[name=confirmed]').check();await b(capA,'报告工作人员问题').click();await capA.getByRole('heading',{name:'报告已记录'}).waitFor();assert.equal(await capA.getByRole('navigation').getByRole('button',{name:'内部报告'}).count(),0);
 await open(chairPage,'内部报告','查看授权报告');await perform(chairPage,'指定独立调查员',async()=>{await select(chairPage,'独立调查员',users['调查员'].user.id);await select(chairPage,'主席是否涉及其他利害关系或须回避','no')},'内部报告记录已保存。');
 await open(judge,'内部报告','查看授权报告');await perform(judge,'接受独立调查',async()=>{},'内部报告记录已保存。');await perform(judge,'记录内部事实告知',async()=>{await judge.getByLabel('内部告知的事实').fill('内部告知事实');await judge.getByLabel('事实或条款依据').fill('规则附录')},'内部报告记录已保存。');
 await open(ref,'内部报告','查看授权报告');await perform(ref,'提交本人陈述',async()=>ref.getByRole('textbox',{name:'本人陈述',exact:false}).fill('本人说明'),'内部报告记录已保存。');await b(judge,'刷新').click();await perform(judge,'提交内部建议',async()=>{await select(judge,'内部候选建议','no_action');await judge.getByLabel('建议理由').fill('需完成人工核对')},'内部报告记录已保存。');
 // Fresh schedule verifies retirement and reinitialization without replaying old operation versions.
 const second=await req(chair,'/api/match/save',{code:'P2B',round:2,stage:'瑞士轮',team_a:a.id,team_b:bteam.id,best_of:3,scheduled_at:'2030-01-03T12:00:00+08:00',referee_id:users['裁判'].user.id});
 await req(chair,'/api/match/publish',{id:second.id,version:second.version});
 async function openSecond(p,menu,label){await p.reload();await nav(p,menu);await p.getByRole('listitem').filter({hasText:'P2B'}).getByRole('button',{name:label,exact:true}).click();}
 await openSecond(chairPage,'赛事现场','查看本场记录');await perform(chairPage,'锁定本场名单');const firstOp=(await req(chair,'/api/operations?match_id='+second.id)).operation.version;
 await nav(chairPage,'赛程管理');const row=chairPage.getByRole('listitem').filter({hasText:'P2B'});await row.getByText('赛务已锁定；若未开赛',{exact:false}).waitFor();assert.equal(await row.getByRole('button',{name:'编辑排期'}).count(),0);
 await nav(chairPage,'赛事现场');await chairPage.getByRole('listitem').filter({hasText:'P2B'}).getByRole('button',{name:'查看本场记录'}).click();
 await perform(chairPage,'归档本场旧记录并重新核验',async()=>chairPage.getByLabel('归档与重新核验原因').fill('测试重新核验'));
 await chairPage.getByRole('heading',{name:'已归档的旧场次记录'}).waitFor();await perform(chairPage,'锁定本场名单');assert((await req(chair,'/api/operations?match_id='+second.id)).operation.version>firstOp);
 // Two independently submitted prestart requests create a nonformal dual-forfeit candidate.
 for(const p of [capA,capB]){await openSecond(p,'裁决准备','查看裁决准备');await perform(p,'记录本队弃权请求',async()=>p.getByLabel('请求依据与原因').fill('内部测试双方弃权请求'),'内部办理记录已保存。')}
 await openSecond(chairPage,'裁决准备','查看裁决准备');await perform(chairPage,'指定独立调查员',async()=>{await select(chairPage,'独立调查员',users['调查员'].user.id);await select(chairPage,'赛制','swiss');await chairPage.getByLabel('赛制依据').fill('测试瑞士轮规程')},'内部办理记录已保存。');
 await openSecond(judge,'裁决准备','查看裁决准备');await perform(judge,'提出内部处理建议',async()=>{await select(judge,'内部处理建议','both');await judge.getByLabel('事实核对及理由').fill('双方独立请求且 OA 内部时间已核对');await judge.locator('input[name=conflict_free]').check()},'内部办理记录已保存。');
 await b(chairPage,'刷新本场').click();await perform(chairPage,'批准内部拟议',async()=>{},'内部办理记录已保存。');await chairPage.getByText('双方负一场（拟议）',{exact:true}).waitFor();assert.equal((await req(chair,'/api/dashboard')).matches.find(x=>x.id===second.id).published,1);
 assert.equal(errors.length,0,errors.join('\n'));assert(await capA.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('PHASE2 WORKER + EDGE operations, templates, adjudication, restricted staff intake passed');
}finally{await browser.close();server.close();}
