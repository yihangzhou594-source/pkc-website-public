import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18879'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PKC_DEMO:'schedule',PORT:'18879'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 for(const width of [390,1360]){
  const page=await browser.newPage({viewport:{width,height:850}})
  page.setDefaultTimeout(8000)
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  await page.goto(origin+'/')
  const hero=page.locator('.hero-actions').getByRole('link',{name:'进入赛事工作台'})
  await hero.waitFor()
  if(width===1360)await page.locator('.site-header nav').getByRole('link',{name:'赛事工作台',exact:true}).waitFor()
  else{
   const toggle=page.locator('.mobile-nav>button')
   await toggle.click()
   await page.locator('.mobile-nav').getByRole('link',{name:'赛事工作台',exact:true}).waitFor()
   await toggle.click()
  }
  await page.locator('.language-switch').click()
  await page.locator('.hero-actions').getByRole('link',{name:'Open tournament workbench'}).waitFor()
  await page.locator('.language-switch').click()
  await hero.waitFor()
  await hero.click()
  await page.waitForURL('**/documents.html')
  await page.locator('.role-guide').waitFor()
  // Verify a real navigation link from a second main-site page, not merely presence in DOM.
  await page.goto(origin+'/schedule.html')
  const header=page.locator('.site-header');
  if(width===390){await header.locator('.mobile-nav>button').click();await header.locator('.mobile-nav').getByRole('link',{name:'赛事工作台',exact:true}).click()}
  else await header.locator('nav').getByRole('link',{name:'赛事工作台',exact:true}).click()
  await page.waitForURL('**/documents.html')
  await page.locator('.role-guide').waitFor()
  const login=async(i)=>{await page.goto(origin+'/__office/accounts');await page.locator('select').selectOption({index:i});await page.locator('form button').click();await page.locator('.role-guide').waitFor()}
  for(const [i,role] of [[0,'主席'],[1,'管理员'],[2,'队长'],[4,'队员'],[14,'裁判']]){
   await login(i)
   const guide=page.locator('.role-guide')
   assert.match(await guide.innerText(),new RegExp(role))
   assert.equal(await guide.locator('li').count(),3)
   if(i===2||i===4)assert(!/人员授权|工作人员纪律处理|正式赛果核对/.test(await guide.innerText()))
   assert(await page.locator('.ops').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  }
  await page.close();console.log('PASS desktop/mobile main entrance, clickable link and role-specific guide',width)
 }
}finally{await browser?.close();server.kill()}
