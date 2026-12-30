import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import worker from './worker.mjs';
import {createTestDb} from './test-db.mjs';
const req=createRequire(import.meta.url),{chromium}=req(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const home=fileURLToPath(new URL('.',import.meta.url)), DB=await createTestDb();
const main='https://example-project.supabase.invalid', subject='11111111-1111-4111-8111-111111111111';
const access='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:subject,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
const env={DB,OA_BOOTSTRAP_SECRET:'a'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',ASSETS:{async fetch(request){const pathname=new URL(request.url).pathname,filename=pathname==='/'?'/index.html':pathname;return new Response(await fs.readFile(home+'/public'+filename),{headers:{'Content-Type':filename.endsWith('.js')?'text/javascript':filename.endsWith('.css')?'text/css':'text/html; charset=utf-8'}})}}};
globalThis.fetch=async (url,opts)=>{assert.equal(new URL(url).origin,main);assert.equal(opts.headers.Authorization,'Bearer '+access);switch(new URL(url).pathname){case '/auth/v1/user':return Response.json({id:subject});case '/rest/v1/site_accounts':return Response.json([{user_id:subject}]);case '/rest/v1/rpc/is_current_user_admin':return Response.json(true);default:throw Error('unexpected upstream')}};
const observed=[];
const server=http.createServer(async(request,res)=>{const chunks=[];for await(const chunk of request)chunks.push(chunk);try{const body=Buffer.concat(chunks);if(request.url.startsWith('/api/auth/main/')&&body.length){const parsed=JSON.parse(body.toString());assert.deepEqual(Object.keys(parsed),['accessToken']);assert.equal(parsed.accessToken,access);observed.push(request.url)}const reply=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+request.url,{method:request.method,headers:request.headers,...(['GET','HEAD'].includes(request.method)?{}:{body})}),env);res.statusCode=reply.status;for(const [k,v] of reply.headers)res.setHeader(k,v);res.end(Buffer.from(await reply.arrayBuffer()))}catch(e){res.statusCode=500;res.end('test server rejected request');console.error(e.message)}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));env.OA_PUBLIC_ORIGIN='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true}), context=await browser.newContext({viewport:{width:390,height:844}}), page=await context.newPage();
let authCalls=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
await context.route(main+'/**',async route=>{const r=route.request();if(r.method()==='OPTIONS'){return route.fulfill({status:204,headers:{'access-control-allow-origin':env.OA_PUBLIC_ORIGIN,'access-control-allow-methods':'POST,OPTIONS','access-control-allow-headers':'apikey,content-type'}})}assert.equal(r.url(),main+'/auth/v1/token?grant_type=password');assert.equal(r.method(),'POST');assert.deepEqual(r.postDataJSON(),{email:'3030000000@accounts.legacy.pkc.example.invalid',password:'synthetic-only-password'});authCalls++;return route.fulfill({status:200,headers:{'access-control-allow-origin':env.OA_PUBLIC_ORIGIN,'content-type':'application/json'},body:JSON.stringify({access_token:access,refresh_token:'do-not-store'})})});
const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};
async function onlyLanguagePreferences(){
 // Fresh mobile context, no explicit language selection. The shared language
 // module writes exactly two locale codes even before the user signs in.
 const safe=await page.evaluate(()=>{
  const lang=window.pkcLanguage.get();
  return ['zh','en'].includes(lang)&&sessionStorage.length===0&&localStorage.length===2&&
   ['pkc-language-auto','hoks-language'].every(k=>localStorage.getItem(k)===lang);
 });
 assert.equal(safe,true,'only automatic language codes may be stored; never identity or credentials');
}
async function mainFill(label){await page.getByLabel('官网 UID',{exact:false}).fill('3030000000');await page.getByLabel('官网密码',{exact:false}).fill('synthetic-only-password');assert.equal(await page.getByLabel('官网密码',{exact:false}).getAttribute('type'),'password');await page.getByRole('button',{name:'显示密码',exact:true}).click();assert.equal(await page.getByLabel('官网密码',{exact:false}).getAttribute('type'),'text');await page.getByRole('button',{name:'隐藏密码',exact:true}).click();if(label==='验证并关联')await page.getByText('我确认使用自己的官网账号与当前已登录的工作台账号关联。',{exact:true}).click();await page.getByRole('button',{name:label,exact:true}).click()}
try{
 await page.goto(env.OA_PUBLIC_ORIGIN);await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();await onlyLanguagePreferences();
 await page.getByText('仅限初始部署：主席初始化',{exact:true}).click();await page.getByLabel('工作台昵称',{exact:false}).fill('主席测试');await page.getByLabel('主席初始化密钥',{exact:false}).fill('a'.repeat(64));await page.getByRole('button',{name:'初始化主席账号'}).click();
 await page.getByRole('heading',{name:'请保存主席登录密钥'}).waitFor();const key=await page.locator('code').textContent();
 await page.getByText('我已保存，知道离开后不能再次查看。').click();await page.getByRole('button',{name:'已保存，继续'}).click();await page.getByRole('heading',{name:'主席工作台'}).waitFor();
 await openSidebar(page);await page.getByRole('button',{name:'关联官网账号',exact:true}).click();await page.getByRole('heading',{name:'关联官网账号',exact:true}).waitFor();await mainFill('验证并关联');await page.getByText('官网账号已关联。今后可以使用官网 UID 登录。',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'关联官网账号',exact:true}).count(),0);
 await openSidebar(page);await page.getByRole('button',{name:'退出登录',exact:true}).click();await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();await mainFill('使用官网账号登录');await page.getByRole('heading',{name:'主席工作台',exact:true}).waitFor();
 assert.equal(authCalls,2);assert.deepEqual(observed,['/api/auth/main/link','/api/auth/main/login']);
 await onlyLanguagePreferences();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
 await openSidebar(page);await page.getByRole('button',{name:'退出登录',exact:true}).click();await page.getByLabel('登录密钥',{exact:false}).fill(key);await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('heading',{name:'主席工作台',exact:true}).waitFor();
 await onlyLanguagePreferences();
 console.log('Edge browser main login, dual proof, no credentials in OA request/storage, mobile layout and key fallback passed');
}finally{await browser.close();server.close()}
