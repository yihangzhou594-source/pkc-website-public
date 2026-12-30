import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18872'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:'18872',PKC_DEMO:'schedule'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let b
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 for(const width of [390,1360]){
  const context=await b.newContext({viewport:{width,height:900},timezoneId:'America/New_York'})
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  const p=await context.newPage()
  p.setDefaultTimeout(4500)
  const click=name=>p.getByRole('button',{name,exact:true}).click()
  const see=text=>p.getByText(text,{exact:false}).first().waitFor()
  const shot=async(page,name)=>page.screenshot({path:'tools/office-preview/ux-screens/'+width+'-schedule-'+name+'.png',fullPage:true})
  const code=width===390?'R16-M2':'R16-M3'
  async function read(expected){
   const q=await context.newPage()
   q.setDefaultTimeout(6000)
   await q.goto(origin+'/schedule?match='+code)
   try{
    await q.locator('.pkc-match-timing').filter({hasText:expected}).waitFor()
    if(expected!=='未排期')assert.match(await q.locator('.pkc-match-timing').first().innerText(),/青松/)
    assert.match(await q.locator('h1').first().innerText(),/2027/)
    assert(!(await q.locator('body').innerText()).includes('内部依据'))
    await shot(q,expected==='未排期'?'unpublished':'published')
   }catch(e){console.log((await q.locator('body').innerText()).slice(-450));throw e}
   await q.close()
  }
  try{
   await p.goto(origin+'/__office/accounts')
   await p.locator('select').selectOption({index:0})
   await p.locator('button').click()
   await click('赛程管理')
   await p.getByLabel('筛选场次').fill(code)
   await p.getByRole('button',{name:new RegExp(code)}).click()
   const fill=async at=>{
    await p.getByLabel('开赛时间').fill(at)
    const ref=p.getByLabel('裁判（必选）',{exact:true})
    if(!await ref.inputValue()){
     assert(!await ref.evaluate(s=>s.checkValidity()))
     await click('保存草稿并预览')
     assert.equal(await p.getByText('发布比赛时间').count(),0)
    }
    await ref.selectOption({label:'青松 · 裁判'})
    await p.getByLabel('比赛形式').selectOption('线上')
    await p.getByLabel('场地或房间').fill('合成房间')
    await p.getByLabel('排期依据').fill('内部依据')
    await click('保存草稿并预览');await see('尚未发布')
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await shot(p,'draft')
   }
   async function publish(cancel){
    await click('发布比赛时间')
    const d=p.getByRole('dialog')
    assert(await d.getByText('确认发布',{exact:true}).isDisabled())
    await d.getByRole('checkbox').check()
    if(cancel){await click('取消');return}
    await click('确认发布');await see('已发布至本地赛程页')
   }
   const hh=width===390?'19':'20'
   await fill('2027-01-26T'+hh+':30')
   await publish(true);await read('未排期')
   await publish(false);await read('2027-01-26 '+hh+':30 HK')
   await click('重新排期');await fill('2027-03-28T'+hh+':00')
   await read('2027-01-26 '+hh+':30 HK')
   await publish(false);await read('2027-03-28 '+hh+':00 HK')
   console.log('PASS',width,'draft, cancel, publish, reschedule and main match detail')
  }catch(e){console.log((await p.locator('body').innerText()).slice(-450));throw e}
  finally{await context.close()}
 }
}finally{await b?.close();server.kill()}
