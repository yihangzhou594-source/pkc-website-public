import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {teams,match} from './database.mjs'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const origin='http://127.0.0.1:18885'
const server=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,PKC_DEMO:'schedule',PORT:'18885'},windowsHide:true,stdio:['ignore','pipe','inherit']})
let browser
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server stopped')})])
 browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
 const staff=await browser.newPage()
 const login=async(p,index)=>{await p.goto(origin+'/__office/accounts');await p.locator('select').selectOption({index});await p.locator('form button').click();await p.locator('.focus').waitFor()}
 const rpc=(p,action,payload)=>p.evaluate(({action,payload})=>window.pkcDocuments(action,payload),{action,payload})
 await staff.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
 await login(staff,1)
 const d=await rpc(staff,'create',{title:'PRIVATE-INTERNAL-TITLE',kind:'violation',match_id:match,team_id:teams[0],body:{'事件及事实':'合成正式告知事实','适用条款':'8.5.5','累计档位':'首次','处置对象及执行起止':'甲队，送达即生效','执行方式':'仅书面决定','内部复核意见':'PRIVATE-REVIEW'}})
 await rpc(staff,'sign',{...d,confirmed:true});await rpc(staff,'send',d);await rpc(staff,'discipline:handle',{...d,notation:'PRIVATE-HANDLE',confirmed:true})
 await login(staff,15);await rpc(staff,'discipline:review',{...d,notation:'PRIVATE-REVIEWER',confirmed:true})
 await login(staff,0);await rpc(staff,'discipline:authorize',{...d,notation:'PRIVATE-CHAIR',confirmed:true})
 await staff.goto(origin+'/documents.html?doc='+d.id)
 await staff.getByRole('heading',{name:'纪律处理签认'}).waitFor()
 for(const width of [390,1360]){
  const p=await browser.newPage({viewport:{width,height:850}})
  const calls=[];await p.route('**/*',r=>{if(!r.request().url().startsWith(origin+'/'))return r.abort();if(r.request().url().endsWith('/__office/rpc'))calls.push(r.request().postDataJSON().action);return r.continue()})
  for(const index of [2,3]){
   await login(p,index);calls.length=0
   await p.goto(origin+'/documents.html?doc='+d.id)
   await p.getByText('合成正式告知事实',{exact:false}).first().waitFor()
   assert.match(await p.locator('#content').innerText(),/收件副本/)
   assert(!/PRIVATE-|纪律处理签认/.test(await p.locator('#content').innerText()))
   assert(!calls.includes('discipline:view'))
   await assert.rejects(rpc(p,'discipline:view',d))
  }
  await p.close();console.log('PASS recipient captain A/B detail and direct RPC',width)
 }
}finally{await browser?.close();server.kill()}
