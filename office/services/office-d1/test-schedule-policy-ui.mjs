import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {groupDraft,validatePolicy} from './schedule-policy.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',teams=[{id:'team-a',name:'青龙合成'},{id:'team-b',name:'白虎合成'},{id:'team-c',name:'红队合成'}],people=[{id:'ref',alias:'合成裁判',role:'admin',enabled:true,version:1}];
const state={id:'2027-spring',registration_open:true,registration_enabled:true,capacity:20,archived:false,schedule_public:true,rules:'preview',announcement:'',intake_ready:true,revision:3,closes_at:'2027-01-24T04:00:00Z'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1440]){
  const policy={season:'2027-spring',revision:1,start_day:'2027-01-25',end_day:null,breaks:[{start:'2027-02-06',end:'2027-02-14'}],bo3_minutes:120,bo5_minutes:180,bo7_minutes:240,format:'unconfirmed'};
  const user={id:'chair',alias:'合成主席',role:'chair',enabled:true};let saves=0,drafts=0,matchWrites=0;
  const ctx=await browser.newContext({viewport:{width,height:900},locale:'zh-HK'});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
   if(url.pathname==='/api/event/schedule-policy'){
    if(route.request().method()==='GET')return route.fulfill({json:{...policy,teams}});
    const payload=route.request().postDataJSON();
    if(payload.action==='draft'){drafts++;assert.equal(policy.format,'groups');assert.equal(payload.revision,policy.revision);return route.fulfill({json:{fixtures:groupDraft(payload.groups,new Set(teams.map(t=>t.id)))}});}
    saves++;assert.equal(payload.revision,policy.revision);Object.assign(policy,validatePolicy(payload));policy.revision++;return route.fulfill({json:policy});
   }
   if(url.pathname==='/api/match/save'){matchWrites++;throw Error('Preview must not create a match.');}
   if(url.pathname.startsWith('/api/')){
    const values={'/api/session':{user,formalEnabled:false},'/api/dashboard':{user,formalEnabled:false,teams,matches:[],documents:[],people,invites:[]},'/api/event/settings':state};
    return Object.hasOwn(values,url.pathname)?route.fulfill({json:values[url.pathname]}):route.fulfill({status:404,json:{}});
   }
   const path=url.pathname==='/'?'./public/index.html':url.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':url.pathname.endsWith('.woff2')?'../../site'+url.pathname:'./public'+url.pathname;
   try{return route.fulfill({body:await readFile(new URL(path,import.meta.url)),contentType:url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':url.pathname.endsWith('.png')?'image/png':url.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin+'/');const toggle=page.locator('#navToggle');await toggle.waitFor({state:'visible'});if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await page.getByRole('navigation').getByRole('button',{name:'赛事设置',exact:true}).click();
  const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'赛程编排配置'})});
  await panel.getByRole('heading',{name:'赛程编排配置'}).waitFor();
  assert.equal(await panel.getByLabel('开赛日期（香港）').inputValue(),'2027-01-25');
  assert.equal(await panel.getByLabel('硬性结束日期（可留空）').inputValue(),'');
  await panel.getByLabel('BO3 预留分钟').fill('105');
  await panel.getByLabel('赛制（须经主席明确定案）').selectOption('groups');
  await panel.getByLabel('确认保存本届赛程配置').check();
  await panel.getByRole('button',{name:'保存赛程配置'}).click();
  await panel.getByRole('heading',{name:'组内单循环 BO3 对阵草案'}).waitFor();
  assert.equal(saves,1);assert.equal(policy.bo3_minutes,105);
  for(const t of teams)await panel.getByLabel(t.name,{exact:true}).fill('3');
  await panel.getByLabel('确认分组草案').check();
  await panel.getByRole('button',{name:'生成对阵草案'}).click();
  await panel.getByRole('button',{name:'为本场排期'}).first().waitFor();
  assert.equal(await panel.getByRole('button',{name:'为本场排期'}).count(),3);assert.equal(drafts,1);assert.equal(matchWrites,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await panel.getByRole('button',{name:'为本场排期'}).first().click();
  await page.getByRole('heading',{name:'新增场次'}).waitFor();
  assert.equal(await page.getByLabel('赛事阶段',{exact:false}).inputValue(),'小组 3');
  assert.notEqual(await page.getByLabel('对阵队伍 A',{exact:false}).inputValue(),'');
  assert.notEqual(await page.getByLabel('对阵队伍 B',{exact:false}).inputValue(),'');
  assert.equal(await page.getByLabel('比赛形式',{exact:false}).inputValue(),'3');
  assert.equal(await page.getByLabel('计划预留时长（分钟）',{exact:false}).inputValue(),'');
  assert.equal(matchWrites,0);assert.deepEqual(errors,[]);
  await ctx.close();console.log('Edge '+width+' schedule form and nonpublishing prefilled group draft passed');
 }
}finally{await browser.close();}
