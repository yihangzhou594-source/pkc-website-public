import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {users} from './operations.mjs'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const PORT=process.env.OFFICE_TEST_PORT||'18864'
const origin='http://127.0.0.1:'+PORT
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{PKC_DEMO:'authorized',...process.env,PORT},windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true})
 const page=await browser.newPage()
 page.setDefaultTimeout(4500)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('dialog',d=>d.accept())
 await page.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();errors.push('external request');return r.abort()})
 const click=async name=>{
  if(['工作人员纪律处理','处分公示'].includes(name)&&await page.locator('.more').isVisible())await page.locator('.more').click()
  await page.getByRole('button',{name,exact:true}).first().click()
  if(['本人签认本队名单','工作人员签认签到 · 不确认赛果','本人签署'].includes(name)){
   await page.getByRole('dialog').getByRole('checkbox').check()
   await page.locator('[data-confirm]').click()
   await page.getByRole('dialog').waitFor({state:'hidden'})
  }
 }
 const see=text=>page.getByText(text,{exact:false}).first().waitFor()
 const as=async(i,tab)=>{
  await page.goto(origin+'/__office/accounts')
  await page.locator('select').selectOption(users[i-1].id)
  await Promise.all([page.waitForURL('**/documents.html'),click('进入文书办理')])
  await page.locator('.ops .focus, .ops > p').first().waitFor()
 }
 if(process.env.PKC_DEMO==='lineup'){
  const act=async title=>{
   const result=page.waitForResponse(r=>r.url()===origin+'/__office/rpc'&&r.request().postDataJSON().action.startsWith('ops:')&&!['ops:view','ops:list','ops:staffList'].includes(r.request().postDataJSON().action))
   await click(title)
   const response=await result
   assert(response.ok(),await response.text())
   await page.locator('#status').getByText('已登记 · '+title,{exact:true}).waitFor()
  }
  for(const i of [3,4]){
   await as(i,'选手中心')
   await act('本人签认本队名单')
  }
  await as(15,'场次工作台')
  await click('开始宣读')
  await page.getByLabel('巅峰对决',{exact:true}).selectOption('无巅峰')
  await page.getByLabel('指定房间',{exact:true}).selectOption('线上房间已核对')
  await page.getByLabel('适用判罚及选边').fill('无')
  for(const input of await page.locator('.ops input[type=checkbox]').all())await input.check()
  await act('确认八项均已宣读')
  await act('工作人员签认签到 · 不确认赛果')
  for(let n=0;n<3;n++){
   await act('开始下一局')
   if(!n){
    await page.getByLabel('队伍',{exact:true}).selectOption('A');await page.getByLabel('暂停事由').selectOption('网络');await act('裁判许可暂停');await act('裁判许可恢复')
    await click('普通提醒');await page.getByLabel('队伍',{exact:true}).selectOption('A');await page.getByLabel('值班事项').selectOption('提醒')
    await page.getByLabel('脱敏事实、条款').fill('设备')
    await act('记录事项')
   }
   await page.getByLabel('队伍',{exact:true}).selectOption('A');await act('记录本局获胜队（草记）')
  }
  await act('归档场次记录')
  await see('已归档')
  assert.deepEqual(errors,[])
  console.log('PASS UI dual signature, check-in, pause, reminder, three games, archive')
 }else for(const width of [390,1360]){
  await page.setViewportSize({width,height:900})
  await as(3,'选手中心');await see('我的比赛')
  if(width===390){
   await click('报名与核验');await see('https://legacy.pkc.example.invalid/')
   assert.equal(await page.locator('.ops input[type=checkbox]').count(),0)
   assert.equal((await page.request.get(origin+'/__office/pics')).status(),404)
   assert(await page.evaluate(()=>window.pkcDocuments('ops:consent',{}).then(()=>false,()=>true)))
  }
  assert(await page.locator('.ops').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  await as(16,'组委会后台');await click('审核与排班');await see('参赛资格')
  if(width===390){await click('通过');await see('已登记')}
  await as(15,'场次工作台');await click('到场与名单')
  if(width===390){await click('登记到场');await see('已登记')}
  assert(await page.locator('.ops').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  await as(1,'组委会后台');await click('工作人员纪律处理');await see('报告工作人员违规')
  await as(19,'场次工作台');await see('没有可办理')
  await as(5,'组委会后台');await see('我的比赛');assert.equal(await page.getByText('审核与排班').count(),0)
  await as(4,'选手中心');await see('我的比赛')
  await click('发起文书');await see('文书类型')
  await page.getByLabel('文书类型').selectOption('availability')
  await page.getByLabel('双周收集期').fill('2099-01-01')
  assert.equal(await page.locator('fieldset input[type=checkbox]').count(),18)
  await page.getByLabel('标题',{exact:true}).fill('合成可赛表')
  await page.getByLabel('截止时间',{exact:true}).fill('2098-12-28T12:00')
  await page.locator('fieldset input[type=checkbox]').first().check()
  await click('保存草稿');await see('此版本的固定链接')
  await click('本人签署');await see('正式发送')
  await page.emulateMedia({media:'print'})
  assert((await page.pdf({format:'A4'})).byteLength>10000)
  await page.emulateMedia({media:'screen'})
  await click('处分公示');await see('暂无已发布处分')
 }
 assert.deepEqual(errors,[])
 console.log('PASS documents.html: local requests only')
}finally{await browser?.close();server.kill()}
