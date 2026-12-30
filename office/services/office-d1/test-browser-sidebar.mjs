import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid';
const out=process.env.PKC_SCREENSHOTS;
if(out)await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const errors=[];
const ROLE_LABELS={chair:'主席',admin:'管理员',captain:'队长',member:'队员'};
const ALLOWED={
 chair:['工作台','通知与待办','赛程管理','资格审核','赛事现场','竞猜管理','文书中心','比赛约时','裁决准备','内部报告','赛事设置','主站赛程','账号与队伍'],
 admin:['工作台','通知与待办','比赛安排','资格审核','赛事现场','文书中心','比赛约时','裁决准备','内部报告'],
 captain:['工作台','通知与待办','比赛安排','赛事现场','文书中心','比赛约时','裁决准备'],
 member:['工作台','通知与待办','比赛安排','赛事现场','文书中心','比赛约时']
};
const GROUP_EXPECT={
 chair:['总览','赛事事务','文书与裁决','设置与权限'],
 admin:['总览','赛事事务','文书与裁决'],
 captain:['总览','赛事事务','文书与裁决'],
 member:['总览','赛事事务','文书与裁决']
};
async function scenario(width,role,{dual=false,selectors=false,shortScroll=false}={}){
 const ctx=await browser.newContext({viewport:{width,height:shortScroll?500:900}});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
 const baseRole=dual?'admin':role, initialRole=baseRole;
 const user={id:'syn-'+role,alias:dual?'合成双身份':'合成'+ROLE_LABELS[role],role:baseRole,enabled:true,version:1,dual, ...(dual?{active_identity:'admin'}:{})};
 const doc={id:'synthetic-doc-1',title:'合成测试文书',kind:'duty',state:'draft',updated_at:'2027-01-19T04:00:00Z',version:1,body:{summary:'仅用于测试'}};
 const dashboard=()=>({user:{...user},predictionsEnabled:user.role==='chair'||dual,formalEnabled:false,teams:[],matches:[],documents:selectors?[doc]:[],people:[],invites:[]});
 await ctx.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/api/dashboard')return route.fulfill({json:dashboard()});
  if(url.pathname==='/api/session')return route.fulfill({json:{user:{...user},formalEnabled:false}});
  if(url.pathname==='/api/auth/identity'){
   const to=req.postDataJSON().identity;
   assert.equal(user.dual,true);
   user.active_identity=to;user.role=to==='admin'?'admin':'captain';
   return route.fulfill({json:{ok:true}});
  }
  if(url.pathname==='/api/document'&&url.searchParams.get('id')===doc.id&&selectors)return route.fulfill({json:{document:doc,actions:[],receipts:[],audit:[]}});
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{}});
  const file=url.pathname==='/'?'./public/index.html':url.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':url.pathname.endsWith('.woff2')?'../../site'+url.pathname:'./public'+url.pathname;
  try{return await route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:
   url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':url.pathname.endsWith('.png')?'image/png':url.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}
  catch{return route.fulfill({status:404});}
 });
 const shot=async name=>{if(out)await page.screenshot({path:join(out,name+'.png')})};
 const toggle=()=>page.locator('#navToggle');
 const openDrawer=async()=>{await toggle().waitFor({state:'visible'});if(await toggle().getAttribute('aria-expanded')==='false')await toggle().click()};
 const navClick=async label=>{if(width<=980)await openDrawer();await page.getByRole('navigation',{name:'工作台导航'}).getByRole('button',{name:label,exact:true}).click()};
 try{
  await page.goto(origin+'/');
  const player=['captain','member'].includes(initialRole);
  await page.getByRole('heading',{name:player?'我的队伍':ROLE_LABELS[initialRole]+'工作台',exact:true}).waitFor();
  if(player)assert.equal(await page.locator('.player-team-meta span').textContent(),ROLE_LABELS[initialRole]);
  const expected=ALLOWED[initialRole];
  const actual=await page.locator('#nav .nav-item').evaluateAll(els=>els.map(e=>e.getAttribute('aria-label')));
  assert.deepEqual(actual,expected,role+' menu');
  const groups=await page.locator('#nav .nav-cap').evaluateAll(els=>els.map(e=>e.textContent));
  assert.deepEqual(groups,GROUP_EXPECT[initialRole],role+' groups');
  assert.equal(await page.locator('#nav .nav-item svg').count(),expected.length,'each item has an inline icon');
  assert(await page.locator('#nav [aria-current]').evaluate(b=>b.offsetWidth>=b.closest('aside').clientWidth-44&&b.offsetHeight>=36&&b.offsetHeight<=40),'active item spans sidebar and keeps compact height');
  assert.equal(await page.locator('#nav [aria-current="page"]').getAttribute('aria-label'),'工作台');
  assert.equal(await page.locator('img').evaluateAll(imgs=>imgs.every(i=>i.src.startsWith(location.origin)||i.src.startsWith('data:'))),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no overflow '+width);

  if(width<=980){
   assert.equal(await toggle().getAttribute('aria-expanded'),'false');
   assert.equal(await page.locator('#sidebar').evaluate(el=>el.inert),true);
   await shot(`oa-sidebar-${width}-${role}-closed`);
   // Inspect visibility and focus directly after the real keyboard-triggered
   // click handler. A fixed delay can mask a lost focus call while CSS is hidden.
   await page.evaluate(()=>{document.addEventListener('click',event=>{if(event.target.closest('#navToggle'))window.__drawerOpenState={visible:getComputedStyle(document.querySelector('#sidebar')).visibility==='visible',focus:document.activeElement?.getAttribute('aria-current')==='page'};},{once:true});});
   await toggle().focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.querySelector('#shell').classList.contains('sidebar-open'));
   assert.equal(await toggle().getAttribute('aria-expanded'),'true');
   assert.equal(await page.locator('#sidebar').evaluate(el=>el.inert),false);
   await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-current')==='page');
   assert.deepEqual(await page.evaluate(()=>window.__drawerOpenState),{visible:true,focus:true},'drawer accepts focus in the opening event, before animation');
   await page.waitForFunction(()=>{const r=document.querySelector('#sidebar').getBoundingClientRect();return r.left>=0&&r.width>=270&&getComputedStyle(document.querySelector('#sidebar')).visibility==='visible'});
   await shot(`oa-sidebar-${width}-${role}-drawer`);
   await page.keyboard.press('Escape');
   await page.waitForFunction(()=>!document.querySelector('#shell').classList.contains('sidebar-open'));
   assert.equal(await toggle().getAttribute('aria-expanded'),'false');
   assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('#navToggle')),true,'Escape returns focus to toggle');
   assert.equal(await page.locator('#sidebar').evaluate(el=>el.inert),true);
   await navClick(role==='member'?'比赛安排':'文书中心');
   await page.waitForFunction(()=>document.querySelector('#shell')&&!document.querySelector('#shell').classList.contains('sidebar-open'));
   assert.equal(await toggle().getAttribute('aria-expanded'),'false');
   assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'H1','navigation closes drawer and focuses page heading');
  }else{
   assert.equal(await toggle().getAttribute('aria-expanded'),'true');
   const width0=await page.locator('#sidebar').evaluate(el=>el.getBoundingClientRect().width);
   assert(width0>=230&&width0<=270,'expanded rail '+width0);
   if(selectors){
    await toggle().click();
    assert.equal(await toggle().getAttribute('aria-expanded'),'false');
    assert.match(await toggle().getAttribute('aria-label'),/展开侧栏导航/);
    assert.match(await toggle().getAttribute('title'),/展开侧栏导航/);
    const collapsed=await page.locator('#sidebar').evaluate(el=>el.getBoundingClientRect().width);
    assert(collapsed>=60&&collapsed<=76,'collapsed rail '+collapsed);
    assert.equal(await page.locator('#nav .nav-text').first().evaluate(el=>getComputedStyle(el).display),'none');
    const byName=page.getByRole('navigation',{name:'工作台导航'}).getByRole('button',{name:'文书中心',exact:true});
    assert.equal(await byName.count(),1);
    assert.equal(await byName.isVisible(),true);
    await shot(`oa-sidebar-${width}-${role}-collapsed`);
    await byName.click();
    await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
    const docRow=page.getByRole('button',{name:'查看文书：合成测试文书',exact:true});
    assert.equal(await docRow.count(),1);assert(await docRow.evaluate(b=>b.offsetWidth>=b.parentElement.clientWidth-2));
    await docRow.focus();await page.keyboard.press('Enter');await page.getByRole('heading',{name:doc.title,exact:true}).waitFor();
    await page.getByRole('button',{name:'返回文书列表',exact:true}).click();
    await docRow.locator('.document-row-title').click();await page.getByRole('heading',{name:doc.title,exact:true}).waitFor();
    await page.reload();await page.getByRole('heading',{name:'主席工作台'}).waitFor();
    assert.equal(await page.locator('#shell').evaluate(el=>el.classList.contains('sidebar-collapsed')),true,'collapse preference persists');
    await toggle().click();
    assert.equal(await toggle().getAttribute('aria-expanded'),'true');
    assert.equal(await page.locator('#shell').evaluate(el=>el.classList.contains('sidebar-collapsed')),false);
   }
  }
  if(width<=980)await openDrawer();
  const target=role==='member'?'比赛安排':'文书中心';
  await page.getByRole('navigation',{name:'工作台导航'}).getByRole('button',{name:target,exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#nav [aria-current="page"]')?.getAttribute('aria-label')===document.querySelector('#view h1')?.textContent||document.querySelector('#nav [aria-current="page"]'));
  assert.equal(await page.locator('#nav [aria-current="page"]').getAttribute('aria-label'),target);
  if(width>980)await shot(`oa-sidebar-${width}-${role}`);
  else {await page.waitForTimeout(260);await shot(`oa-sidebar-${width}-${role}-active`);}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no overflow after nav '+width);
  if(shortScroll){
   if(width<=980)await openDrawer();
   const nav=page.locator('#nav'),last=nav.locator('.nav-item').last();
   const bottom=await nav.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});
   assert(bottom>0,'short viewport has overflow');
   const key=await last.getAttribute('data-nav');
   await last.click();
   await page.waitForFunction(k=>document.querySelector('#nav [aria-current]')?.dataset.nav===k,key);
   assert.equal(await nav.evaluate(el=>el.scrollTop),bottom,'clicking a bottom navigation item preserves sidebar scroll');
   if(width<=980){await openDrawer();assert.equal(await nav.evaluate(el=>el.scrollTop),bottom,'reopening mobile drawer preserves bottom scroll');await page.keyboard.press('Escape');}
   await navClick('通知与待办');
   const retry=page.getByRole('button',{name:'刷新',exact:true});await retry.waitFor();
   if(width<=980)await openDrawer();
   const offscreen=await nav.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});
   if(width<=980)await page.keyboard.press('Escape');
   await retry.click();await retry.waitFor();
   assert.equal(await nav.evaluate(el=>el.scrollTop),offscreen,'refresh retains manual scroll even when active item is offscreen');
   if(width<=980){await openDrawer();assert.equal(await nav.evaluate(el=>el.scrollTop),offscreen,'opening drawer with offscreen active item retains manual scroll');assert.equal(await page.locator('#sidebar').evaluate(el=>el.contains(document.activeElement)),true);await page.keyboard.press('Escape');}
   await page.evaluate(()=>window.pkcLanguage.set('en'));
   assert.equal(await nav.evaluate(el=>el.scrollTop),offscreen,'language change retains scroll');
   if(width>980){
    await toggle().click();const collapsed=await nav.evaluate(el=>el.scrollTop);
    assert(collapsed>0,'collapse clamps without losing scroll');await toggle().click();assert(await nav.evaluate(el=>el.scrollTop)>0,'expand preserves scroll');
   }
   return;
  }
  if(dual){
   // Dual identity: valid shared route stays in place; switching must not expose admin-only entries.
   await navClick('文书中心');
   await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
   if(width<=980)await openDrawer();
   assert.equal(await page.locator('#identity .nav-label').textContent(),'赛事管理');
   if(width>980){
    await toggle().click();
    assert.equal(await toggle().getAttribute('aria-expanded'),'false');
    const collapsedSwitch=page.locator('.identity-switch');
    assert.equal(await collapsedSwitch.isVisible(),true,'identity switch must remain visible in collapsed sidebar');
    assert.match(await collapsedSwitch.getAttribute('title'),/切换至我的队伍/);
   }
   await page.locator('.identity-switch').click();
   await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
   await page.waitForFunction(()=>document.querySelector('#identity .nav-label')?.textContent==='我的队伍');
   if(width>980){await toggle().click();assert.equal(await toggle().getAttribute('aria-expanded'),'true');}
   assert.equal(await page.locator('#nav [data-nav="reviews"]').count(),0);
   assert.equal(await page.locator('#nav [data-nav="people"]').count(),0);
   assert.equal(await page.locator('#nav [data-nav="staff-cases"]').count(),0);
   assert.equal(await page.locator('#nav [data-nav="documents"]').count(),1);
   if(out&&width===1440)await shot('oa-sidebar-1440-dual-player');
   if(width<=980)await openDrawer();
   await page.locator('.identity-switch').click();
   await page.getByRole('heading',{name:'文书中心',exact:true}).waitFor();
   await page.waitForFunction(()=>document.querySelector('#identity .nav-label')?.textContent==='赛事管理');
   if(width<=980)await openDrawer();
   await page.getByRole('navigation',{name:'工作台导航'}).getByRole('button',{name:'内部报告',exact:true}).click();
   await page.getByRole('heading',{name:'内部报告',exact:true}).waitFor();
   if(width<=980)await openDrawer();
   await page.locator('.identity-switch').click();
   await page.getByRole('heading',{name:'我的队伍',exact:true}).waitFor();
   assert.equal(await page.locator('.player-team-meta span').textContent(),ROLE_LABELS.captain);
   assert.equal(await page.locator('#identity .nav-label').textContent(),'我的队伍');
   assert.equal(await page.locator('#nav [data-nav="staff-cases"]').count(),0,'revoked admin route falls back to home');
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }finally{await ctx.close()}
}
try{
 for(const width of [390,1280])await scenario(width,'chair',{shortScroll:true});
 if(!process.env.PKC_SCROLL_ONLY){
 for(const width of [390,768,1280,1440]){
  for(const role of ['chair','admin','captain','member'])await scenario(width,role);
 }
 await scenario(1280,'chair',{selectors:true});
 await scenario(1440,'captain',{dual:true});
 await scenario(390,'captain',{dual:true});
 }
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('OA Edge sidebar 390/768/1280/1440: role-scoped groups/icons, active state, desktop collapse persistence, mobile drawer focus/Escape, dual identity route preservation/fallback, no overflow passed');
}finally{await browser.close();}

