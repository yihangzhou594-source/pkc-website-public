import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid';
const out=process.env.PKC_SCREENSHOTS;
if(out)await mkdir(out,{recursive:true});
const state={id:'2027-spring',registration_open:false,registration_enabled:false,capacity:20,archived:false,schedule_public:false,
 rules:'preview',announcement:'',intake_ready:false,revision:1,closes_at:'2027-01-24T04:00:00Z'};
const row={match_id:'synthetic-1',match_version:1,release_revision:0,poll_revision:1,reply_revision:0,
 round:1,code:'TEST-1',team_a_name:'合成青龙队',team_b_name:'合成白虎队',slots:['2027-01-25T11:00:00Z'],
 choices:[],deadline:'2027-01-24T04:00:00Z'};
const browser=await chromium.launch({channel:'msedge',headless:true});
const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};
try {
 for(const width of [390,1280]){
  for(const role of ['chair','captain']){
   const ctx=await browser.newContext({viewport:{width,height:900}});
   const page=await ctx.newPage();
   const user={id:role,alias:'合成账号',role,enabled:true};
   let writes=0,cardReads=0,cardWrites=0,pollClosed=false;
   let cardEnabled=false,cardClosed=false;
   const cardCutoff='2027-04-05T04:00:00.000Z';
   let cardHealth={pending:1,notification:'failed',last_verified_at:'2027-04-05T03:58:00.000Z'};
   await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/cards/end'){
     assert.equal(role,'chair');
     if(route.request().method()==='GET'){
      cardReads++;
      return cardEnabled?route.fulfill({json:{closed:cardClosed,delete_at:cardCutoff,health:cardHealth}}):route.fulfill({status:404,json:{}});
     }
     assert.equal(route.request().method(),'POST');
     assert.deepEqual(route.request().postDataJSON(),{confirmed:true});
     cardWrites++;cardClosed=true;
     // One transport can report failure after the server saved the closure.
     if(width===390)return route.fulfill({status:503,json:{}});
     return route.fulfill({json:{closed:true,cleanup:'started'}});
    }
    if(url.pathname.startsWith('/api/')){
     const values={'/api/session':{user,formalEnabled:false},'/api/dashboard':{user,pollContext:'a'.repeat(64),formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]},
      '/api/event/settings':state,'/api/event/availability':[role==='chair'?{...row,collecting:!pollClosed,closed:pollClosed,stats:{a:{total:2,counts:[1]},b:{total:0,counts:[0]}}}:row]};
     if(route.request().method()==='POST'){
      writes++;const data=route.request().postDataJSON();
      if(role==='chair'){assert.equal(data.confirmed,true);if(url.pathname==='/api/event/availability'){assert.equal(data.action,'close');pollClosed=true;}}else {assert.deepEqual(data.choices,[0]);assert.equal(data.reply_revision,0);return route.fulfill({json:{reply_revision:1}});}
     }
     return route.fulfill({headers:url.pathname==='/api/event/availability'?{'X-PKC-Poll-Checked':'1'}:{},json:values[url.pathname]??{}});
    }
    const file=url.pathname==='/'?'./public/index.html':url.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':url.pathname.endsWith('.woff2')?'../../site'+url.pathname:'./public'+url.pathname;
    try{return await route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:
     url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':url.pathname.endsWith('.png')?'image/png':url.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}
    catch{return route.fulfill({status:404});}
   });
   await page.goto(origin+'/');
   const nav=page.getByRole('navigation');
   const clickNav=async name=>{await openSidebar(page);await nav.getByRole('button',{name,exact:true}).click()};
   await clickNav(role==='chair'?'赛事设置':'比赛约时');
   if(role==='chair'){
    await page.getByRole('heading',{name:'2027 春季赛',exact:true}).waitFor();
    assert(await page.getByLabel('开启正式报名').isDisabled());
    await page.getByRole('button',{name:'保存设置',exact:true}).click();
    assert.equal(writes,0);

    await page.getByLabel('我已核对本次设置及官网显示内容').check();
    await page.getByRole('button',{name:'保存设置',exact:true}).click();
   }else{
    await page.getByRole('heading',{name:/合成青龙队 vs 合成白虎队/}).waitFor();
    assert.equal(await nav.getByRole('button',{name:'赛事设置'}).count(),0);
    await page.getByRole('checkbox').check();
    if(out)await page.screenshot({path:join(out,'oa-captain-'+width+'.png'),fullPage:true});
    await page.getByRole('button',{name:'保存可赛时间',exact:true}).click();
   }
   if(role==='chair')await page.getByRole('status').getByText('已保存。',{exact:true}).waitFor();
   else await page.locator('.player-status[role=status]').filter({hasText:'已反馈，可在截止前修改。'}).waitFor();
   assert.equal(writes,1);
   if(role==='chair'){
    const settings=nav.getByRole('button',{name:'赛事设置',exact:true});
    const endHeading=page.getByRole('heading',{name:'关闭学生证收集及删除',exact:true});
    assert.equal(await endHeading.count(),0);
    cardEnabled=true;
    await clickNav('赛事设置');await endHeading.waitFor();
    const confirm=page.getByRole('checkbox',{name:'我确认赛事已结束，立即关闭证件收集及查看，并启动删除。',exact:true});
    const close=page.getByRole('button',{name:'关闭并启动删除',exact:true});
    const verify=page.getByRole('button',{name:'重新读取删除状态',exact:true});
    assert(await close.isDisabled());
    assert.equal(await confirm.isChecked(),false);
    if(out)await page.screenshot({path:join(out,'oa-card-close-'+width+'.png'),fullPage:true});
    await confirm.focus();await page.keyboard.press('Space');
    assert(await close.isEnabled());
    const contrast=async locator=>locator.evaluate(el=>{
      const css=getComputedStyle(el);
      const luminance=v=>{const rgb=v.match(/[\d.]+/g).slice(0,3).map(n=>Number(n)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
      const a=luminance(css.color),b=luminance(css.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    assert((await contrast(close))>=4.5,'danger submit foreground contrast');
    await close.hover();
    assert((await contrast(close))>=4.5,'danger submit hovered contrast');

    assert.equal(cardWrites,0);
    await close.click();
    if(width===390){
     await page.getByText('未能确认是否已关闭。请先重新读取状态，再决定下一步。',{exact:true}).waitFor();
     assert.equal(await close.count(),0);
     await verify.click();
    }
    await page.getByText('仍有 1 项待清理或待核实。',{exact:true}).waitFor();
    assert.equal(cardWrites,1);
    assert.equal(await close.count(),0);
    assert.equal(await page.getByText(/系统已核实无待删除/).count(),0);
    await page.getByText('异常告警发送失败，请核查清理任务。',{exact:true}).waitFor();
    cardHealth={...cardHealth,pending:0,notification:'not_needed'};
    await verify.click();
    await page.getByText(/仍待核实/).waitFor();
    assert.equal(await page.getByText(/系统已核实无待删除/).count(),0);
    cardHealth={...cardHealth,last_verified_at:'2027-04-05T04:01:00.000Z'};
    await verify.click();
    await page.getByText(/系统已核实无待删除/).waitFor();
    await clickNav('比赛约时');
    await page.getByText('合成青龙队 已反馈 2 人 · 合成白虎队 已反馈 0 人',{exact:true}).waitFor();
    assert.equal(await page.getByRole('cell',{name:'未反馈',exact:true}).count(),1);
    const endPoll=page.getByRole('button',{name:'结束收集',exact:true});
    await endPoll.click();assert.equal(writes,1);
    await page.getByLabel('确认结束本轮收集（保留已有反馈）').check();await endPoll.click();
    await page.getByText(/已提前结束/).waitFor();assert.equal(writes,2);
    assert.equal(await page.getByRole('cell',{name:'1 / 2',exact:true}).count(),1);
    assert.equal(await page.getByLabel('确认发起新一轮收集（上一轮反馈留存）').isChecked(),false);
   }else assert.equal(cardReads,0);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert(await page.evaluate(async()=>{
    const faces=await document.fonts.load('400 1rem geistSans','2027 PKC');
    const heading=document.querySelector('#view h1');
    return faces.some(face=>face.status==='loaded')&&parseFloat(getComputedStyle(heading).fontSize)<=28;
   }));
   await ctx.close();
  }
 }
 console.log('OA Edge 390/1280: chair settings and card closure, captain availability, confirm-before-write, pending/verified cleanup, scoped navigation, no overflow.');
}finally{await browser.close();}

