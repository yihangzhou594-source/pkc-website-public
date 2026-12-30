import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18876'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:'18876',PKC_DEMO:'schedule'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let b
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 for(const width of [390,1360]){
  const p=await b.newPage({viewport:{width,height:850}})
  p.setDefaultTimeout(6500)
  await p.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  for(const [index,expected] of [[0,'主席'],[1,'管理员'],[2,'队长'],[4,'队员'],[14,'管理员'],[15,'管理员'],[17,'管理员']]){
   await p.goto(origin+'/__office/accounts')
   await p.locator('select').selectOption({index})
   await p.locator('button').click()
   await p.locator('.focus').waitFor()
   assert.match(await p.locator('main h1').innerText(),new RegExp(expected))
   if(expected==='管理员'){
    assert.equal(await p.getByRole('button',{name:'赛程管理',exact:true}).count(),1)
    assert.equal(await p.getByRole('button',{name:'人员与权限',exact:true}).count(),0)
   }
   if(expected==='队长'||expected==='队员'){
    assert.equal(await p.getByRole('button',{name:'本场记录',exact:true}).count(),0)
    assert.equal(await p.getByRole('button',{name:'工作人员纪律处理',exact:true}).count(),0)
   }
   if(expected==='主席'){
    await p.getByRole('button',{name:'人员与权限',exact:true}).click()
    await p.getByText('管理员', {exact:false}).first().waitFor()
    await p.screenshot({path:'tools/office-preview/ux-screens/'+width+'-role-levels.png',fullPage:true})
   }
  }
  await p.close()
  console.log('PASS role labels and four-level interface',width)
 }
}finally{await b?.close();server.kill()}
