import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=fileURLToPath(new URL('./public/',import.meta.url)),origin='http://127.0.0.1:48989';
const codes={'.js':'text/javascript','.html':'text/html; charset=utf-8','.css':'text/css'};
const fingerprint='a'.repeat(64);
const snapshot={schema:'pkc-season-archive-v1',season:'2027-spring',teams:[{name:'Red',slot:1},{name:'Blue',slot:2}],matches:[{code:'A01',stage:'Group A',team_a_name:'Red',team_b_name:'Blue',score_a:2,score_b:1,outcome:'a_win',round:1}],stages:[]};
let ready=false,archives=[],drafts=[],initializations=[],archiveCalls=0,draftCalls=0,exportCalls=0,initCalls=0,initReads=0,initMode='ok';
const browser=await chromium.launch({channel:'msedge',headless:true});
async function setup(role,enabled=true,width=390){
 const ctx=await browser.newContext({viewport:{width,height:844},acceptDownloads:true});
 await ctx.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());if(url.origin!==origin)return route.abort();
  const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(url.pathname==='/api/dashboard')return json({user:{id:'synthetic-'+role,alias:'Synthetic '+role,role},seasonLifecycleEnabled:enabled,registrationAuth:true,teams:[],matches:[],documents:[],people:[]});
  if(url.pathname==='/api/season-lifecycle'){
   assert.equal(role,'chair');
   if(request.method()==='POST'){
    const p=request.postDataJSON();
    if(p.action==='archive'){archiveCalls++;assert.equal(p.confirmed,true);assert.equal(p.fingerprint,fingerprint);assert.equal(p.revision,0);const row={season:snapshot.season,revision:1,fingerprint,recorded_at:'2027-04-10T10:00:00Z',snapshot,checks:{teams:2}};archives=[row];return json(row);}
    if(p.action==='initialize'){initCalls++;assert.equal(p.confirmed,true);assert.equal(p.draft.format,'groups');assert.equal(p.approval.rules_reference,'Synthetic rules approval');if(initMode==='400')return json({error:'request_rejected',message:'赛程预留时长应随赛制增加。'},400);if(initMode==='pending'){initializations=[{season:p.draft.season,state:'pending',active:false,activation_ready:false,manifest:{draft:p.draft,approval:p.approval}}];return json({error:'service_unavailable'},503);}const r={season:p.draft.season,state:'initialized',active:false,activation_ready:false,manifest:{draft:p.draft,approval:p.approval}};initializations=[r];return json(r);}
    if(p.action==='draft'){draftCalls++;assert.equal(p.confirmed,true);assert.equal(p.draft.season,'2027-autumn');assert.equal(p.draft.registration_opens_at,'2027-09-01T10:00+08:00');assert.equal(p.draft.format,'unconfirmed');const d={season:p.draft.season,revision:p.revision+1,draft:p.draft,active:false};drafts=[d];return json(d);}
   }
   initReads++;return json({season:'2027-spring',ready,blockers:ready?[]:[{code:'unresolved_orders',count:1}],checks:{teams:2,matches:1,documents:0,pending_orders:ready?0:1},
    fingerprint:ready?fingerprint:null,archive_revision:archives.length,snapshot:ready?snapshot:null,archives,drafts,initialization_enabled:true,initializations});
  }
  if(url.pathname==='/api/season-lifecycle/archive'){exportCalls++;return json(archives[0]);}
  if(url.pathname.startsWith('/api/'))return json({},404);
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  try{return route.fulfill({status:200,contentType:codes[path.extname(name)]||'application/octet-stream',body:await fs.readFile(path.join(root,name))})}catch{return route.fulfill({status:404,body:'not found'})}
 });
 return ctx;
}
const openNav=async page=>{if(await page.locator('#navToggle').getAttribute('aria-expanded')==='false')await page.locator('#navToggle').click();};
const nav=async(page,name)=>{await openNav(page);await page.getByRole('navigation').getByRole('button',{name,exact:true}).click();};
try{
 const ctx=await setup('chair'),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin+'/?lang=zh');await p.getByRole('heading',{name:'主席工作台',exact:true}).waitFor();
 await nav(p,'赛季收官与初始化');
 await p.getByText('积分商城仍有待领取订单',{exact:true}).waitFor();
 assert(await p.getByRole('button',{name:'确认封存归档快照',exact:true}).isDisabled());
 ready=true;await p.getByRole('button',{name:'刷新收官核验',exact:true}).click();await p.getByText('A01 · Red / Blue',{exact:true}).waitFor();
 assert(await p.getByRole('button',{name:'确认封存归档快照',exact:true}).isDisabled());
 await p.getByLabel('已核对当前公开归档预览及未结业务，确认仅封存快照，不切换赛季。',{exact:true}).check();
 await p.getByRole('button',{name:'确认封存归档快照',exact:true}).click();
 await p.getByText('2027-spring · v1',{exact:true}).waitFor();
 assert.equal(archiveCalls,1);
 const downloaded=p.waitForEvent('download');await p.getByRole('button',{name:'下载公开归档 JSON',exact:true}).click();
 const file=await downloaded;assert.equal(file.suggestedFilename(),'2027-spring-archive-v1.json');const body=JSON.parse(await fs.readFile(await file.path(),'utf8'));assert.deepEqual(body,snapshot);assert.equal(exportCalls,1);
 await p.getByLabel('新赛季编号',{exact:true}).fill('2027-autumn');await p.getByLabel('报名开始（香港时间）',{exact:true}).fill('2027-09-01T10:00');await p.getByLabel('报名截止（香港时间）',{exact:true}).fill('2027-09-20T12:00');
 await p.getByLabel('赛事开始日',{exact:true}).fill('2027-09-21');await p.getByLabel('学生证最迟清理时间（香港时间）',{exact:true}).fill('2027-12-31T23:59');const zhBo3=p.getByLabel('BO3 时长（分钟）',{exact:true}),zhBo5=p.getByLabel('BO5 时长（分钟）',{exact:true}),zhDraft=p.getByRole('button',{name:'保存初始化草案',exact:true});await zhBo3.fill('240');await zhBo5.fill('120');await p.getByText('BO3、BO5、BO7 预留时长须在15–720分钟，且后者不可短于前者。',{exact:true}).waitFor();assert(await zhDraft.isDisabled());assert(await p.getByRole('button',{name:'确认一键初始化',exact:true}).isDisabled());assert.equal(draftCalls,0);assert.equal(initCalls,0);await zhBo3.fill('120');await zhBo5.fill('180');await p.getByLabel('确认这些仅是新赛季配置草案，不会开启报名或更改现有赛季。',{exact:true}).check();
 await p.getByRole('button',{name:'保存初始化草案',exact:true}).click();await p.getByText('已保存未启用草案。',{exact:true}).waitFor();assert.equal(draftCalls,1);
 await p.getByLabel('赛事结束日（可留空）',{exact:true}).fill('2027-12-15');await p.locator('label').filter({hasText:'拟议赛制'}).locator('select').selectOption('groups');await p.getByLabel('规程审定依据（文件/编号）',{exact:true}).fill('Synthetic rules approval');await p.getByLabel('已审定参赛时间承诺（全文）',{exact:true}).fill('Synthetic approved attendance wording and confirmed schedule.');await p.getByLabel('本赛季报名资料声明版本',{exact:true}).fill('pics-synthetic-v1');await p.getByLabel('本赛季学生证资料声明版本',{exact:true}).fill('card-synthetic-v1');await p.getByLabel('资格覆盖起始日',{exact:true}).fill('2027-09-01');await p.getByLabel('资格覆盖结束日',{exact:true}).fill('2027-12-31');const init=p.getByRole('button',{name:'确认一键初始化',exact:true});assert(await init.isDisabled());const confirmation=p.getByLabel('我已核对审定规则、日期及资格，仅创建独立停用的新赛季，不切换当前赛季、不重置积分。',{exact:true});await confirmation.check();await zhBo5.fill('250');assert(await init.isDisabled());assert(!(await confirmation.isChecked()));assert.equal(initCalls,0);await zhBo5.fill('180');await confirmation.check();const readsBefore=initReads;initMode='400';await init.click();await p.getByText('赛程预留时长应随赛制增加。',{exact:true}).waitFor();assert.equal(initReads,readsBefore);assert.equal(initializations.length,0);assert.equal(initCalls,1);await confirmation.check();initMode='pending';await init.click();await p.getByText('已有待跨库核验凭证。请载入原配置重试，不得切换赛季。',{exact:true}).waitFor();assert.equal(initCalls,2);assert.equal(initializations[0].state,'pending');await p.getByRole('button',{name:'载入初始化配置',exact:true}).click();await confirmation.check();initMode='ok';await init.click();await p.getByText('独立赛季已初始化并经跨库核验，当前赛季不变；禁止激活。',{exact:true}).waitFor();assert.equal(initCalls,3);await p.getByText('已初始化 · 禁止激活',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'激活赛季',exact:true}).count(),0);
 assert.equal(await p.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);
 assert.deepEqual(errors,[]);await ctx.close();
 const en=await setup('chair',true,1280),q=await en.newPage();await q.goto(origin+'/?lang=en');await q.getByRole('navigation').waitFor();
 await nav(q,'Season closure & setup');await q.getByRole('heading',{name:'Season closure & setup',exact:true}).waitFor();
 await q.getByRole('heading',{name:'Future-season setup draft',exact:true}).waitFor();await q.getByLabel('BO5 duration (minutes)',{exact:true}).fill('250');await q.getByText('BO3, BO5 and BO7 reservations must be 15–720 minutes, in nondecreasing order.',{exact:true}).waitFor();assert(await q.getByRole('button',{name:'Save setup draft',exact:true}).isDisabled());assert(await q.getByRole('button',{name:'Confirm one-click initialization',exact:true}).isDisabled());assert.equal(initCalls,3);await q.getByLabel('BO7 duration (minutes)',{exact:true}).fill('250');assert(!(await q.getByRole('button',{name:'Save setup draft',exact:true}).isDisabled()));await q.getByRole('button',{name:'Load initialization configuration',exact:true}).click();await q.locator('.lifecycle-admin section').filter({has:q.getByRole('heading',{name:'Initialize a separate inactive season',exact:true})}).getByRole('checkbox').check();const enReads=initReads;initMode='400';await q.getByRole('button',{name:'Confirm one-click initialization',exact:true}).click();await q.getByText('Reservation durations must be in nondecreasing BO order.',{exact:true}).waitFor();assert.equal(initReads,enReads);assert.equal(initCalls,4);await q.getByText('Initialized · activation blocked',{exact:true}).waitFor();assert.equal(await q.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth),true);await en.close();
 const member=await setup('member',true),m=await member.newPage();await m.goto(origin+'/?lang=zh');await m.getByRole('heading',{name:'我的队伍',exact:true}).waitFor();await openNav(m);assert.equal(await m.getByRole('navigation').getByRole('button',{name:'赛季收官与初始化',exact:true}).count(),0);await member.close();
 console.log('Edge zh mobile + English desktop, preview confirmation, archive download, inactive draft and member gate passed against synthetic routes.');
}finally{await browser.close();}
