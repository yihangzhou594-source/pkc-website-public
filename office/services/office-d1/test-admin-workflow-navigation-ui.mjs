import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
const mime=p=>p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':'text/html; charset=utf-8';
const date=new Date(Date.now()+86400000).toISOString(),user={id:'synthetic-chair',alias:'Synthetic Chair',role:'chair',enabled:true};
const teams=[{id:'a',name:'Synthetic A'},{id:'b',name:'Synthetic B'}];
const fixture=(id,code,published=false)=>({id,version:1,code,stage:'Synthetic round',round:1,team_a:'a',team_b:'b',team_a_name:'Synthetic A',team_b_name:'Synthetic B',scheduled_at:date,best_of:3,crew_valid:1,published:published?1:0,event_release_active:published?1:0,referee_id:'synthetic-ref',referee_name:'Synthetic Ref'});
const m1=fixture('m1','DRAFT-1'),m2=fixture('m2','DRAFT-2'),old=fixture('old','PUBLISHED',true);
const release=m=>({match_id:m.id,match_version:m.version,release_revision:m.id==='old'?1:0,code:m.code,round:m.round,team_a_name:m.team_a_name,team_b_name:m.team_b_name,scheduled_at:date,referee_name:m.referee_name,released:m.id==='old',main_visible:m.id==='old',can_publish:m.id!=='old',can_withdraw:m.id==='old'});
const docs=[{id:'d1',kind:'notice',title:'Synthetic draft',state:'draft',match_id:'old',updated_at:date},{id:'d2',kind:'notice',title:'Synthetic sent',state:'sent',match_id:'old',updated_at:date},{id:'d3',kind:'notice',title:'Synthetic third',state:'approved',match_id:'old',updated_at:date}];
const data={user,formalEnabled:true,registrationAuth:true,phase2:{adjudicationEnabled:true,staffCasesEnabled:true,operationsEnabled:true},teams,matches:[old,m1,m2],documents:docs,people:[],invites:[]};
try{
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage();let writes=[],delay=null,detailReads=0;
  try{
   await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/session')return route.fulfill({json:data});
    if(url.pathname==='/api/dashboard'){if(delay){const pending=delay;delay=null;pending.started();await pending.wait;}return route.fulfill({json:data});}
    if(url.pathname==='/api/event/release'){
     if(req.method()==='POST'){writes.push(req.postDataJSON());return route.fulfill({json:{ok:true}});}
     return route.fulfill({json:[release(old),release(m1),release(m2)]});
    }
    if(url.pathname==='/api/adjudications'||url.pathname==='/api/staff-cases'){detailReads++;return route.fulfill({json:{enabled:true,actions:[],cases:[],reportable:[],rulings:[]}});}
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{}});
    const file=url.pathname==='/'?'/index.html':url.pathname;if(file.includes('..'))return route.abort();
    try{return route.fulfill({body:await readFile(new URL('public'+file,import.meta.url)),contentType:mime(file)});}catch{return route.fulfill({status:404});}
   });
   await p.goto(origin+'/');
   const nav=async name=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click();await p.getByRole('navigation').getByRole('button',{name,exact:true}).click();};
   await nav('赛程管理');await p.getByRole('listitem').filter({hasText:'DRAFT-2'}).getByRole('button',{name:'前往正式发布'}).click();
   await p.getByText('待发布 2 场 · 共 3 场',{exact:true}).waitFor();const headings=await p.locator('main form h2').allTextContents();assert(headings[0].includes('DRAFT-1')&&headings[1].includes('DRAFT-2')&&headings[2].includes('PUBLISHED'));
   await p.waitForFunction(()=>document.activeElement?.tagName==='H2'&&document.activeElement.textContent.includes('DRAFT-2'));
   const selected=p.locator('main form').filter({hasText:'DRAFT-2'});await selected.getByRole('button',{name:'发布场次'}).click();assert.equal(writes.length,0);
   await selected.getByRole('checkbox').check();await selected.getByRole('button',{name:'发布场次'}).click();await p.getByText('已保存。',{exact:true}).waitFor();assert.deepEqual(writes,[{match_id:'m2',match_version:1,release_revision:0,action:'publish',confirmed:true}]);
   await p.waitForFunction(()=>document.activeElement?.tagName==='H2'&&document.activeElement.textContent.includes('DRAFT-2'));
   await nav('文书中心');const filter=p.locator('#view select').first();await filter.selectOption('sent');assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic draft'}).count(),0);assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic sent'}).count(),1);
   await filter.focus();await p.evaluate(()=>window.pkcLanguage.set('en'));await p.getByLabel('Document status').waitFor();assert.equal(await filter.inputValue(),'sent');assert.equal(await filter.locator('option[value=sent]').textContent(),'Sent');assert(await filter.evaluate(el=>document.activeElement===el));
   await filter.selectOption('');const search=p.getByRole('searchbox');await search.fill('Approved');assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic third'}).count(),1);assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic draft'}).count(),0);await p.evaluate(()=>window.pkcLanguage.set('zh'));await p.getByLabel('文书状态').waitFor();assert.equal(await search.inputValue(),'Approved');await search.fill('已批准');assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic third'}).count(),1);
   await p.getByLabel('搜索文书').fill('missing');await p.getByRole('button',{name:'清除筛选'}).click();assert.equal(await filter.inputValue(),'');assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic draft'}).count(),1);assert.equal(await p.getByRole('button',{name:'查看文书：Synthetic sent'}).count(),1);
   if(width===1280&&process.env.PKC_ADMIN_DOCS_SCREENSHOT)await p.screenshot({path:process.env.PKC_ADMIN_DOCS_SCREENSHOT,fullPage:true});
   for(const [menu,open,refresh] of [['裁决准备','查看裁决准备','刷新本场'],['内部报告','查看授权报告','刷新']]){
    await nav(menu);await p.getByRole('button',{name:open,exact:true}).click();await p.getByRole('button',{name:refresh,exact:true}).waitFor();const before=detailReads;
    let unblock,signal;const wait=new Promise(resolve=>{unblock=resolve}),started=new Promise(resolve=>{signal=resolve});delay={wait,started:signal};
    await p.getByRole('button',{name:refresh,exact:true}).click();await started;await nav('工作台');unblock();await p.waitForTimeout(150);assert.equal(await p.getByRole('heading',{name:'主席工作台'}).count(),1);assert.equal(detailReads,before,'obsolete refresh must not reopen detail');
   }
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }finally{await ctx.close();}
 }
 console.log('OA admin workflow Edge: selected release focus, pending-first ordering, exact confirmed payload, local document filter, stale detail refresh guard (mobile + desktop) passed.');
}finally{await browser.close();}
