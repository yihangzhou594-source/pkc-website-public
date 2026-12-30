import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18875'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:'18875',PKC_DEMO:'schedule'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let b
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 for(const width of [375,1360]){
  const context=await b.newContext({viewport:{width,height:900},timezoneId:'America/New_York'})
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  const p=await context.newPage()
  p.setDefaultTimeout(5500)
  const click=name=>p.getByRole('button',{name,exact:true}).click()
  const see=text=>p.getByText(text,{exact:false}).first().waitFor()
  const shot=async(page,name)=>page.screenshot({path:'tools/office-preview/ux-screens/'+width+'-matches-'+name+'.png',fullPage:true})
  const get=name=>p.getByLabel(name,{exact:true}).first()
  const login=async index=>{
   await p.goto(origin+'/__office/accounts')
   await p.locator('select').selectOption({index})
   await p.locator('button').click()
   await p.locator('.focus').waitFor()
  }
  p.on('dialog',d=>d.accept())
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  try{
   await login(2)
   if(width<500)await click('更多');assert.equal(await p.getByRole('button',{name:'本场记录',exact:true}).count(),0);assert.equal(await p.getByRole('button',{name:'工作人员纪律处理',exact:true}).count(),0);if(width<500)await click('收起');
   const privateView=await p.evaluate(async()=>await (await fetch('/__office/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ops:view',payload:{match:'30000000-0000-4000-8000-000000000001'}})})).json());assert(!('history' in privateView));
   await click('发起文书')
   const select=get('场次'),actor=get('实际确认人')
   await select.waitFor()
   const options=await select.locator('option').allTextContents()
   assert(options.includes('第1轮 · 甲队 vs 乙队（R16-M1）'),options.join(' / '))
   assert(!options.some(t=>t.includes('QF-DEMO-L1')||t.includes('不关联场次')))
   assert.match(await actor.inputValue(),/队长/)
   assert(await actor.evaluate(i=>i.readOnly))
   assert.equal(await select.inputValue(),'30000000-0000-4000-8000-000000000001')
   await shot(p,'report')
   const id=await select.locator('option').filter({hasText:'R16-M2'}).getAttribute('value')
   await select.selectOption(id)
   assert.match(await get('标题').inputValue(),/R16-M2/)
   await get('文书类型').selectOption('availability')
   assert.equal(await select.locator('option').first().textContent(),'不关联场次')
   await get('文书类型').selectOption('report')
   await actor.evaluate(i=>{i.value='冒名者'})
   const create=p.waitForRequest(r=>r.url().endsWith('/rpc')&&r.postDataJSON().action==='create')
   await click('保存草稿')
   const payload=(await create).postDataJSON().payload
   assert.equal(payload.match_id,id);assert(!('实际确认人' in payload.body))
   await see('尚未签署')
   await click('本人签署');await click('取消');await see('尚未签署')
   await click('本人签署');await p.getByRole('dialog').getByRole('checkbox').check()
   await click('确认签署');await see('实际确认人 · 报备方队长')
   await shot(p,'signed')
   await login(0);await click('赛程管理')
   for(const text of ['第1轮','甲队','R16-M2']){
    await get('筛选场次').fill(text)
    await p.getByRole('button',{name:/乙队 vs 甲队.*R16-M2/}).waitFor()
   }
   await shot(p,'admin')
   await login(2)
   await p.route('**/__office/schedule',async route=>{
    const response=await route.fetch(),data=await response.json()
    const m=data.matches.find(x=>x.match_code==='R16-M1')
    m.team_one.name='很长的中文测试队伍名称跨越单行宽度'
    m.team_two=null;m.round_no=null
    await route.fulfill({response,json:data})
   })
   await click('发起文书')
   const label=await select.locator('option:checked').textContent()
   assert.equal(label,'很长的中文测试队伍名称跨越单行宽度 vs 待定（R16-M1）')
   await p.setViewportSize({width:320,height:860})
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await shot(p,'pending')
   assert.deepEqual(errors,[])
   console.log('PASS',width,'round, names, filtering, stable id, report, signature, search, pending')
  }catch(e){console.log((await p.locator('body').innerText()).slice(-440));throw e}
  finally{await context.close()}
 }
}finally{await b?.close();server.kill()}
