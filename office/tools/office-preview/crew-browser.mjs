import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18874'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:'18874',PKC_DEMO:'schedule'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let b
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 for(const width of [390,1360]){
  const context=await b.newContext({viewport:{width,height:900},timezoneId:'America/New_York'})
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  const p=await context.newPage()
  p.setDefaultTimeout(6500)
  const click=name=>p.getByRole('button',{name,exact:true}).click()
  const see=text=>p.getByText(text,{exact:false}).first().waitFor()
  const shot=async(page,name)=>page.screenshot({path:'tools/office-preview/ux-screens/'+width+'-schedule-'+name+'.png',fullPage:true})
  const login=async i=>{
   await p.goto(origin+'/__office/accounts')
   await p.locator('select').selectOption({index:i-1})
   await p.locator('button').click()
   await p.locator('.focus').waitFor()
  }
  const confirm=async()=>{
   const d=p.getByRole('dialog')
   await d.getByRole('checkbox').check()
   await d.locator('[data-confirm]').click()
  }
  const check=async()=>{
   const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
   assert(overflow<=1)
  }
  try{
   await login(1)
   await click('人员与权限')
   await click('授予管理员权限')
   await confirm();await see('晴川 · 已授予')
   await check();await shot(p,'permissions')
   await login(17)
   await click('赛程管理');await see('R16-M1')
   assert.equal(await p.getByText('人员与权限').count(),0)
   await login(1);await click('赛程管理')
   await p.getByRole('button',{name:/R16-M1/}).click()
   await click('修改人员安排')
   const ref=p.getByLabel('裁判（必选）',{exact:true})
   await ref.selectOption({label:'晴川 · 裁判'})
   await p.locator('summary').filter({hasText:'导播与解说'}).click()
   await p.locator('fieldset').first().getByLabel(/石榴/).check()
   await p.locator('fieldset').last().getByLabel(/海星/).check()
   await check();await shot(p,'crew')
   await click('更新人员安排');await confirm();await see('人员安排已更新')
   const q=await context.newPage()
   q.setDefaultTimeout(10500)
   await q.goto(origin+'/schedule?match=R16-M1')
   const timing=q.locator('.pkc-match-timing')
   await timing.filter({hasText:/裁判 晴川.*导播 石榴.*解说 海星/}).waitFor()
   await timing.screenshot({path:'tools/office-preview/ux-screens/'+width+'-public-crew.png'})
   const result=await q.request.get(origin+'/__office/schedule')
   const data=(await result.json()).matches.find(m=>m.match_code==='R16-M1').crew
   assert.deepEqual(data,{ref:'晴川',production:['石榴'],commentary:['海星']})
   await login(1);await click('人员与权限')
   await p.locator('.row').filter({hasText:'晴川'}).getByRole('button',{name:'撤销管理员权限'}).click()
   await confirm();await see('晴川 · 已撤销')
   await timing.filter({hasText:'待改派'}).waitFor()
   await login(17)
   await p.waitForTimeout(400)
   assert.equal(await p.getByRole('button',{name:'赛程管理'}).count(),0)
   console.log('PASS',width,'permissions, crew select, visibility, revoke and public refresh')
   if(width===390){
    await login(1);await click('赛程管理')
    await p.getByRole('button',{name:/R16-M1/}).click()
    await click('修改人员安排')
    await ref.selectOption({label:'青松 · 裁判'})
    await p.locator('summary').filter({hasText:'导播与解说'}).click()
    while(await p.locator('fieldset input:checked').count())await p.locator('fieldset input:checked').first().uncheck()
    await click('更新人员安排');await confirm();await see('人员安排已更新')
   }
  }catch(e){console.log((await p.locator('body').innerText()).slice(-530));throw e}
  finally{await context.close()}
 }
}finally{await b?.close();server.kill()}
