// Real account selector and local server, fresh synthetic data for each viewport.
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {users} from './operations.mjs'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const out=new URL('./ux-screens/',import.meta.url)
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true})
try{
for(const width of [390,1360]){
 const PORT=String(21000+width)
 const origin='http://127.0.0.1:'+PORT
 const server=spawn(process.execPath,['demo.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT},windowsHide:true,stdio:['ignore','pipe','inherit']})
 try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server unavailable')})])
  let cancel=false,writes=0
  const errors=[]
  async function login(i){
   const p=await browser.newPage({viewport:{width,height:width===390?844:900},locale:'zh-CN',timezoneId:'Asia/Hong_Kong'})
   p.setDefaultTimeout(5000)
   p.on('pageerror',err=>errors.push(err.message))
   p.on('dialog',d=>cancel?d.dismiss():d.accept())
   await p.route('**/*',r=>{
    const req=r.request()
    if(new URL(req.url()).origin!==origin){errors.push('external');return r.abort()}
    if(req.url().endsWith('/rpc')&&req.postDataJSON().action==='ops:sign')writes++
    return r.continue()
   })
   await p.goto(origin+'/__office/accounts')
   await p.locator('select').selectOption(users[i-1].id)
   await Promise.all([p.waitForURL('**/documents.html'),p.locator('button').click()])
   await p.locator('.focus,.ops>p').first().waitFor()
   return p
  }
  let page=await login(3)
  const click=async title=>{
   if(title==='工作人员纪律处理'&&width===390)await page.locator('.more').click()
   await page.getByRole('button',{name:title,exact:true}).first().click()
   if(!['本人签认本队名单','工作人员签认签到 · 不确认赛果','经办签名','独立复核签署','批准处分','确认知悉（不代表同意）','本人签署'].includes(title))return
   const panel=page.getByRole('dialog'),box=panel.getByRole('checkbox'),submit=panel.locator('[data-confirm]')
   await panel.waitFor({timeout:1800})
   assert(!await box.isChecked()&&await submit.isDisabled())
   if(title.startsWith('确认知悉'))assert.match(await panel.innerText(),/不代表同意/)
   await box.press('Enter')
   assert(await submit.isDisabled())
   await panel.screenshot({path:fileURLToPath(new URL(width+'-confirm-'+title+'.png',out))})
   await box.check()
   if(cancel){await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});return}
   await submit.evaluate(b=>{b.click();b.click()})
   await panel.waitFor({state:'hidden'})
  }
  const see=text=>page.getByText(text,{exact:false}).first().waitFor()
  const fill=(label,val)=>page.getByLabel(label).first().fill(val)
  async function shot(name){
   await page.evaluate(()=>window.scrollTo(0,0))
   await page.waitForTimeout(130)
   const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('body,main,nav,#content,.ops,article,form,fieldset,button,select,input,textarea,.shortcuts')).filter(n=>{
    const r=n.getBoundingClientRect()
    return r.width>0&&(r.right>innerWidth+1||r.left< -1||(!n.matches('input,select,textarea')&&n.scrollWidth>n.clientWidth+2))
   }).map(n=>n.tagName+' '+n.className+' '+n.clientWidth+'/'+n.scrollWidth))
   assert.deepEqual(overflow,[],name+': '+overflow)
   await page.screenshot({path:fileURLToPath(new URL(width+'-'+name+'.png',out)),fullPage:true})
  }
  async function act(title){
   const result=page.waitForResponse(r=>r.url()===origin+'/__office/rpc'&&r.request().postDataJSON().action.startsWith('ops:')&&!['ops:view','ops:list','ops:staffList'].includes(r.request().postDataJSON().action))
   await click(title)
   const response=await result;assert(response.ok(),await response.text())
   await page.locator('#status').getByText('已登记 · '+title,{exact:true}).waitFor()
  }
  await shot('captain');assert.equal(await page.locator('nav [aria-current]').count(),1)
  const second=await login(4)
  cancel=true;await click('本人签认本队名单');cancel=false;assert.equal(writes,0)
  await act('本人签认本队名单');await shot('signed-A');assert.equal(writes,1)
  page=second
  await click('本人签认本队名单');await see('版本已失效')
  await click('刷新');await see('核对本队上场名单');await act('本人签认本队名单')
  await shot('signed-B')
  page=await login(1);await shot('committee')
  page=await login(15);await shot('referee')
  await click('开始宣读');await shot('brief')
  await page.getByLabel('巅峰对决',{exact:true}).selectOption('无巅峰')
  await page.getByLabel('指定房间',{exact:true}).selectOption('线上房间已核对')
  await fill('适用判罚','无')
  for(const c of await page.locator('.ops input[type=checkbox]').all())await c.check()
  await act('确认八项均已宣读');await shot('checkin')
  await act('工作人员签认签到 · 不确认赛果');await act('开始下一局');await shot('live')
  await click('普通提醒');await page.getByLabel('队伍',{exact:true}).selectOption('A');await fill('脱敏事实','设备调试');await shot('reminder')
  await act('记录事项')
  await click('正式处分');await page.getByLabel('涉及队伍',{exact:true}).selectOption('A');await page.getByLabel('种类',{exact:true}).selectOption('黄牌');await fill('独立事件','E1');await fill('条款，例如','8.5');await fill('事实、执行','模拟本场')
  await shot('sanction');await act('经办签名')
  page=await login(2);await click('进入审核');await shot('review');await act('独立复核签署')
  page=await login(1);await click('进入审核');await act('批准处分');await click('进入审核');await act('送达双方队长')
  page=await login(3);await click('处置与回执');await shot('receipt');await act('确认知悉（不代表同意）')
  await click('提出申诉');await see('文书类型')
  assert.equal(await page.getByLabel('文书类型').inputValue(),'appeal')
  await fill('标题','合成申诉')
  await page.getByLabel('争议类别').selectOption('其他违规')
  await fill('事发时间','2026-12-01T12:00')
  await fill('适用条款','8.1.3')
  await fill('事实与诉求','请求复核值班记录')
  await shot('appeal')
  await click('保存草稿');await see('此版本的固定链接');await click('本人签署')
  await page.waitForTimeout(260);await click('正式发送');await see('已发送')
  await click('返回本场');await page.locator('details.secondary summary').click();await click('报告工作人员问题');await page.getByLabel('报告对象',{exact:true}).selectOption('裁判');await fill('脱敏事实','未申报回避')
  await shot('staff-report');await act('提交违规报告')
  page=await login(1);await click('文书与案件');await see('合成申诉');await shot('cases')
  await page.locator('.entry').first().click()
  await click('起草受理通知')
  await page.waitForFunction(()=>document.querySelector('[aria-label="关联原案编号"]')?.value)
  assert.equal(await page.getByLabel('通知类别',{exact:true}).inputValue(),'')
  await shot('linked-notice')
  await click('工作人员纪律处理');await see('裁判 · 报告');await shot('staff-list')
  await page.locator('.entry').first().click();await see('指定未涉事调查员');await shot('staff-detail')
  await page.getByLabel('指定未涉事调查员').selectOption('委员');await act('指定经办')
  page=await login(18);await click('工作人员纪律处理');await page.locator('.entry').first().click()
  await fill('拟认定事实','未申报回避');await fill('依据条款','第十六条');await act('书面告知并开启陈述期')
  page=await login(15);await click('工作人员纪律处理');await page.locator('.entry').first().click()
  assert.equal(await page.getByText('未涉事共同决定成员',{exact:false}).count(),0)
  await fill('本人陈述','已说明情况');await shot('statement');await act('提交陈述')
  page=await login(19);await see('没有可办理');assert.equal(await page.getByRole('button',{name:'工作人员纪律处理'}).count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS',width,'role homes, cancellation, stale signature, live, sanction, appeal, staff')
 }finally{server.kill()}
}
}finally{await browser.close()}
