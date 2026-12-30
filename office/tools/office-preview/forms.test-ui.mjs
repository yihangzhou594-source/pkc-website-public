import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {users} from './operations.mjs'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const out=new URL('./ux-screens/forms/',import.meta.url)
await mkdir(out,{recursive:true})
const PORT='21137',origin='http://127.0.0.1:'+PORT
const server=spawn(process.execPath,['demo.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT},windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server unavailable')})])
 browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true})
 const page=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Hong_Kong'})
 page.setDefaultTimeout(3200)
 let cancel=false,saves=0,sends=0,dialogs=0,locked=false
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('dialog',d=>{dialogs++;return cancel?d.dismiss():d.accept()})
 await page.route('**/*',async r=>{
  const req=r.request()
  if(new URL(req.url()).origin!==origin){errors.push(req.url());return r.abort()}
  if(req.url().endsWith('/rpc')){
   const action=req.postDataJSON().action
   if(action==='create'){saves++;locked=await page.locator('#content form').evaluate(f=>f.inert);await new Promise(r=>setTimeout(r,160))}
   if(action==='send')sends++
  }
  return r.continue()
 })
 const click=name=>page.getByRole('button',{name,exact:true}).first().click()
 const get=name=>page.getByLabel(name,{exact:true}).first()
 const see=text=>page.getByText(text,{exact:false}).first().waitFor()
 const login=async i=>{
  await page.goto(origin+'/__office/accounts')
  await page.locator('select').selectOption(users[i-1].id)
  await page.locator('button').click()
  await page.locator('.focus,.ops>p').first().waitFor()
 }
 const snap=async key=>{
  for(const width of [1360,375,320]){
   await page.setViewportSize({width,height:850})
   await page.waitForTimeout(90)
   const bad=await page.evaluate(()=>[...document.querySelectorAll('main,nav,form,article,button,select,input,textarea,fieldset')].filter(e=>{
    const b=e.getBoundingClientRect();return b.width&&(b.left< -1||b.right>innerWidth+1)
   }).map(e=>e.tagName+'.'+e.className))
   assert.deepEqual(bad,[],key+': '+bad)
   if(width>320)await page.screenshot({path:fileURLToPath(new URL('after-'+width+'-'+key+'.png',out)),fullPage:true})
  }
 }
 for(const [id,name] of [[15,'referee'],[1,'chair'],[16,'verifier'],[5,'player'],[2,'reviewer'],[18,'member'],[3,'captain']]){
  await login(id);await snap(name);assert.equal(await page.locator('#status.failure').count(),0)
 }
 await click('发起文书')
 const file=page.locator('input[type=file]').first()
 await file.setInputFiles({name:'dummy.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')})
 await get('标题').fill('旧标题')
 cancel=true;await get('场次').selectOption({index:1})
 assert.equal(await get('标题').inputValue(),'旧标题')
 assert.equal(await file.evaluate(i=>i.files.length),1)
 cancel=false;await get('场次').selectOption({index:1})
 assert.equal(await file.evaluate(i=>i.files.length),0)
 assert.notEqual(await get('标题').inputValue(),'旧标题')
 await click('返回本场')
 await get('查找文书或操作').fill('改期')
 await page.keyboard.press('Enter')
 await see('按赛程带入')
 assert.match(await get('标题').inputValue(),/R16-M1.*改期/)
 assert.equal(await get('改期类别').inputValue(),'')
 assert(await get('原开赛时间').evaluate(e=>e.readOnly&&!!e.value))
 await snap('reschedule')
 await click('返回本场')
 await click('提出申诉')
 assert.match(await get('标题').inputValue(),/R16-M1.*申诉/)
 assert.equal(await get('事实与诉求').inputValue(),'')
 await snap('appeal')
 await get('事实与诉求').fill('仅供测试')
 cancel=true;await click('我的工作台');assert.equal(await get('事实与诉求').inputValue(),'仅供测试')
 assert(dialogs>0)
 await page.reload({timeout:2000}).catch(()=>{})
 assert.equal(await get('事实与诉求').inputValue(),'仅供测试')
 cancel=false
 await get('标题').fill('  ');await click('保存草稿');await see('请填写标题')
 assert.equal(saves,0)
 await get('标题').fill('模拟未完稿')
 await page.getByRole('button',{name:'保存草稿'}).evaluate(b=>{b.click();b.click()})
 await see('草稿已保存');assert.equal(saves,1);assert(locked)
 await click('本人签署');await page.getByRole('dialog').getByRole('checkbox').check();await page.locator('[data-confirm]').click();await page.waitForTimeout(180);await click('正式发送')
 await see('发送前还需填写');assert.equal(sends,0)
 await login(15);await click('正式处分')
 assert.equal(await get('种类').inputValue(),'')
 await click('经办签名');await see('请选择涉及队伍')
 await snap('validation')
 await login(19);assert.equal(await page.getByText('正式处分').count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS prefill, keyboard, leave/cancel, incomplete draft, duplicate, manual facts, 320/375/1360')
}finally{await browser?.close();server.kill()}
