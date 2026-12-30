import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid',browser=await chromium.launch({channel:'msedge',headless:true});
const future=new Date(Date.now()+86400000).toISOString(),past=new Date(Date.now()-86400000).toISOString(),base={id:'2027-spring',registration_open:true,registration_enabled:true,full:false,intake_ready:true,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'Synthetic event announcement',revision:5,closes_at:future};
const cases=[
 [ {},'当前报名状态：开放。','Registration status: open.' ],
 [ {registration_open:false,registration_enabled:false},'已保存的报名开关为关闭。','The saved registration switch is off.' ],
 [ {registration_open:false,full:true},'成功报名队伍名额已满。','The registered-team capacity has been reached.' ],
 [ {registration_open:false,closes_at:past},'已过页面显示的报名截止时间。','The displayed registration deadline has passed.' ],
 [ {registration_open:false,registration_enabled:false,intake_ready:false},'资格核验尚未接通。','Eligibility review is unavailable.' ],
 [ {registration_open:false,registration_enabled:false,archived:true},'本届已归档。','This season is archived.' ],
 [ {registration_open:false},'关闭原因尚未确认。','the reason is unconfirmed.' ],
 [ {registration_open:false,intake_ready:null},'关闭原因尚未确认。','the reason is unconfirmed.' ],
 [ {registration_open:null},'当前报名状态：尚未确认。','Registration status: unconfirmed.' ],
 // Even if local clock indicates past, never override a server affirmative.
 [ {registration_open:true,closes_at:past},'当前报名状态：开放。','Registration status: open.' ]
];
const dashboard={user:{id:'synth-chair',alias:'Synthetic Chair',role:'chair',enabled:true},formalEnabled:true,registrationAuth:true,teams:[],matches:[],documents:[],people:[],invites:[]};
const content=p=>p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':'text/html; charset=utf-8';
try{
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage(),writes=[],errors=[];let state=base;
  try{
   p.on('pageerror',e=>errors.push(e.message));await ctx.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
    if(['/api/session','/api/dashboard'].includes(u.pathname))return route.fulfill({json:dashboard});
    if(u.pathname==='/api/event/settings'){if(req.method()==='POST')writes.push(req.postDataJSON());return route.fulfill({json:state});}
    if(u.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{}});
    const f=u.pathname==='/'?'/index.html':u.pathname;if(f.includes('..'))return route.abort();try{return route.fulfill({body:await readFile(new URL('public'+f,import.meta.url)),contentType:content(f)});}catch{return route.fulfill({status:404});}
   });
   await p.goto(origin+'/?lang=zh');const nav=async()=>{const t=p.locator('#navToggle');await t.waitFor();if(await t.getAttribute('aria-expanded')==='false')await t.click();await p.locator('#nav [data-nav=event-settings]').click();};
   for(const [patch,zh,en] of cases){
    state={...base,...patch};await p.evaluate(()=>window.pkcLanguage.set('zh'));await nav();const actual=p.locator('[data-registration-status]');await actual.waitFor();assert((await actual.innerText()).includes(zh),await actual.innerText());
    const switchInput=p.getByLabel('开启正式报名',{exact:true}),deadline=p.getByLabel('截止（香港时间）',{exact:true});assert(await switchInput.evaluate((el)=>!!(el.compareDocumentPosition(document.querySelector('input[type=datetime-local]'))&Node.DOCUMENT_POSITION_FOLLOWING)));assert.ok(await deadline.isVisible());
    assert.equal(await switchInput.isChecked(),state.registration_enabled&&!state.archived);assert.equal(await switchInput.isDisabled(),(!state.intake_ready&&!state.registration_enabled)||state.archived);
    if(width===1280&&process.env.PKC_QA_SCREENSHOT_DIR&&state.full===true){const dir=process.env.PKC_QA_SCREENSHOT_DIR;await mkdir(dir,{recursive:true});await p.locator('main form').first().screenshot({path:dir+'/admin-settings-full.png'});}
    await p.evaluate(()=>window.pkcLanguage.set('en'));await p.waitForFunction(expected=>document.querySelector('[data-registration-status]')?.textContent.includes(expected),en);assert((await actual.innerText()).includes(en));
   }
   state={...base,registration_open:false,registration_enabled:false};await p.evaluate(()=>window.pkcLanguage.set('zh'));await nav();await p.getByLabel('开启正式报名',{exact:true}).check();await p.getByRole('button',{name:'保存设置',exact:true}).click();assert.equal(writes.length,0);
   await p.getByLabel('我已核对本次设置及官网显示内容',{exact:true}).check();await p.getByRole('button',{name:'保存设置',exact:true}).click();await p.getByText('已保存。',{exact:true}).waitFor();
   assert.deepEqual(writes,[{confirmed:true,revision:5,capacity:20,closes_at:new Date(Date.parse(future)+28800000).toISOString().slice(0,16)+'+08:00',announcement:base.announcement,archived:false,registration_enabled:true,schedule_public:false,rules:'preview'}]);
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
 }
 console.log('OA settings Edge: 10 authoritative statuses x both live locales x mobile/desktop, preserved controls and exact confirmed save payload passed.');
}finally{await browser.close();}
