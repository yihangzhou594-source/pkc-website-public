import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import path from 'node:path';
import {createRequire} from 'node:module';
import worker from './worker.mjs';
import {createTestDb} from './test-db.mjs';
import mainWorker,{prefix} from '../../../main-site/tools/pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',auth='https://example-project.supabase.invalid';
const a=crypto.randomUUID(),b=crypto.randomUUID(),c=crypto.randomUUID(),reviewerId=crypto.randomUUID(),chairId=crypto.randomUUID(),key='LOCAL_ONLY_PUBLISHABLE_KEY',exp=Math.floor(Date.now()/1000)+1800;
const authToken=id=>Buffer.from(JSON.stringify({alg:'fixture'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({iss:auth+'/auth/v1',sub:id,role:'authenticated',exp})).toString('base64url')+'.fixture';
const user=id=>({id,role:'authenticated',aud:'authenticated',is_anonymous:false,app_metadata:{provider:'google',providers:['google']}});
const session=id=>({access_token:authToken(id),refresh_token:'fixture-NEVER-send-refresh',token_type:'bearer',expires_at:exp,expires_in:1800,user:user(id)});
const DB=await createTestDb(),at=new Date().toISOString();DB.native.prepare('INSERT INTO people VALUES(?,?,?,NULL,1,1,1,?,?,?,?,?)').run(reviewerId,'合成审核员','admin','a'.repeat(64),'hkul-main',a,at,at);
DB.native.prepare('INSERT INTO people VALUES(?,?,?,NULL,1,1,1,?,?,?,?,?)').run(chairId,'合成主席','chair','b'.repeat(64),'hkul-main',c,at,at);
DB.native.prepare('INSERT INTO oa_card_scope VALUES(1,?,?,?,?)').run('2027-spring',new Date(Date.now()+86400000).toISOString(),'synthetic-pics','synthetic-card');
const ownRoot=new URL('./public/',import.meta.url),mainRoot=new URL('../../../main-site/site/',import.meta.url);
const mime={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
async function serve(base,path){const ext=path.split('.').at(-1);try{return new Response(await readFile(new URL(path,base)),{headers:{'Content-Type':mime[ext]||'application/octet-stream'}});}catch{return new Response('',{status:404});}}
const env={DB,OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_BRIDGE_ENABLED:'1',OA_MAIN_PUBLIC_KEY:key,OA_PUBLIC_ORIGIN:oa,OA_CARD_ENABLED:'1',CARD_BUCKET:{},CARD_AUTHORITY:{fetch:async()=>{throw Error('private evidence is not needed for grants');}},ASSETS:{fetch:req=>serve(ownRoot,new URL(req.url).pathname==='/'?'index.html':new URL(req.url).pathname.slice(1))}};
const oldFetch=globalThis.fetch;
function sub(token){return JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub;}
globalThis.fetch=async (input,options)=>{const url=new URL(typeof input==='string'?input:input.url),header=new Headers(options?.headers).get('Authorization');assert.equal(url.origin,auth);const id=sub(header.slice(7));if(url.pathname==='/auth/v1/user')return Response.json(user(id));if(url.pathname==='/rest/v1/rpc/pkc_oa_registration_identity_v1')return Response.json(null);if(url.pathname==='/rest/v1/rpc/is_current_user_admin')return Response.json(id===c);throw new Error('unexpected upstream path '+url.pathname);};
const logged=await worker.fetch(new Request(oa+'/api/auth/main/login',{method:'POST',headers:{Origin:oa,'Content-Type':'application/json'},body:JSON.stringify({accessToken:authToken(a)})}),env);
assert.equal(logged.status,200);const pair=logged.headers.getSetCookie().find(x=>x.startsWith('__Host-pkc_oa=')).split(';')[0];const cookie=pair.slice(pair.indexOf('=')+1);
const chairLogged=await worker.fetch(new Request(oa+'/api/auth/main/login',{method:'POST',headers:{Origin:oa,'Content-Type':'application/json'},body:JSON.stringify({accessToken:authToken(c)})}),env);assert.equal(chairLogged.status,200);const chairPair=chairLogged.headers.getSetCookie().find(x=>x.startsWith('__Host-pkc_oa=')).split(';')[0],chairCookie=chairPair.slice(chairPair.indexOf('=')+1);
const browser=await chromium.launch({channel:'msedge',headless:true});const output=process.env.PKC_SPACING_SCREENSHOTS||'.wrangler/qa-spacing';await mkdir(output,{recursive:true});const baseline=process.env.PKC_SPACING_BASELINE_REF;const oldCSS=baseline?execFileSync('git',['show',baseline+':office/services/office-d1/public/app.css']):null;const measurements={};
try{
 for(const before of (baseline?[true,false]:[false]))for(const width of [390,1280]){const subject=a,mode='ok';
  const chairMode=mode.startsWith('chair'); env.OA_CARD_CHAIR_REVIEW_ENABLED=mode==='chair-enabled'?'1':'0';
  const context=await browser.newContext({viewport:{width,height:900}});
  await context.addCookies([{name:'__Host-pkc_oa',value:chairMode?chairCookie:cookie,domain:'oa.pkc.example.invalid',path:'/',secure:true,httpOnly:true,sameSite:'Strict'}]);
  await context.addInitScript(({session})=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem('sb-example-project-auth-token',JSON.stringify(session));},{session:session(subject)});
  let proofs=0,reviewCalls=0,wrongTokens=0;const requested=[];
  let authSeen,releaseAuth;const authEntered=new Promise(r=>authSeen=r),authGate=new Promise(r=>releaseAuth=r);
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),headers=await req.allHeaders(),body=req.postDataBuffer();requested.push(req.url());
   if(url.origin===oa){if(url.pathname==='/app.css'&&before)return route.fulfill({body:oldCSS,contentType:'text/css'});if(url.pathname==='/api/auth/main/review-proof'){proofs++;if(sub(req.postDataJSON().accessToken)!==(chairMode?c:a))wrongTokens++;}
    const result=await worker.fetch(new Request(url,{method:req.method(),headers,...(body?{body}:{})}),env);return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});}
   if(url.origin===main){const assets={fetch(r){const path=new URL(r.url).pathname;if(path.startsWith(prefix))return serve(mainRoot,path.slice(prefix.length)+'.html');return serve(mainRoot,path.slice(1));}};const result=await mainWorker.fetch(new Request(url,{method:req.method(),headers}),{ASSETS:assets});return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});}
   if(url.origin===auth){const cors={'Access-Control-Allow-Origin':headers.origin||main,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info,x-supabase-api-version','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    if(url.pathname==='/auth/v1/user'){if(['race','cancel'].includes(mode)){authSeen();await authGate;}return route.fulfill({json:user(sub(headers.authorization.slice(7))),headers:cors}).catch(()=>{});}
    if(url.pathname==='/rest/v1/rpc/pkc_spring_review_queue_v2'){reviewCalls++;assert.equal(headers.authorization,'Bearer '+authToken(chairMode?c:a));return route.fulfill({json:[],headers:cors});}
    return route.fulfill({status:404,headers:cors});}
   return route.abort();
  });
  const page=await context.newPage();await page.clock.install({time:new Date()});await page.goto(oa+'/');await page.getByRole('heading',{name:chairMode?'主席工作台':'管理员工作台',exact:true}).waitFor();
  if(width===390)await page.locator('#navToggle').click();await page.getByRole('navigation').getByRole('button',{name:'资格审核',exact:true}).click();
  const action=page.getByRole('button',{name:'核对官网身份',exact:true});await action.waitFor();
  const opened=context.waitForEvent('page');await action.click();const popup=await opened;
  await page.getByText('当前没有待审核的预注册申请。',{exact:true}).waitFor();const gaps=await page.evaluate(()=>{const rows=[...document.querySelectorAll('#view>.panel')].filter(e=>e.getBoundingClientRect().height>0);return rows.slice(1).map((el,i)=>Math.round(el.getBoundingClientRect().top-rows[i].getBoundingClientRect().bottom))});assert(gaps.length>0);if(before)measurements[width]=gaps[0];else{assert(gaps[0]>=(width===390?20:24));if(baseline)assert(gaps[0]>measurements[width]);console.log('OA',width,measurements[width]??'measured','->',gaps[0])}assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(output,`oa-${width}-${before?'before':'after'}.png`)});assert.equal(proofs,1);assert.equal(reviewCalls,1);assert.equal(wrongTokens,0);assert(await page.evaluate(()=>[localStorage,sessionStorage].every(storage=>Object.keys(storage).every(key=>!/(access|refresh)[_-]?token|sb-.*auth-token/i.test(key)))));
   await page.clock.fastForward(301000);await action.waitFor();assert.equal(reviewCalls,1,'expiry must destroy temporary proof');
   if(width===390)await page.locator('#navToggle').click();await page.getByRole('navigation').getByRole('button',{name:'工作台',exact:true}).click();if(width===390)await page.locator('#navToggle').click();await page.getByRole('navigation').getByRole('button',{name:'资格审核',exact:true}).click();await action.waitFor();assert.equal(reviewCalls,1,'exiting view must destroy temporary proof');
  assert(requested.every(url=>!url.includes('fixture-NEVER-send-refresh')&&!url.includes(authToken(subject))));
  await context.close();
 }
 console.log('Real Edge OA module spacing at 390px and 1280px: no overflow and authorized review retains original security behavior.');
}finally{await browser.close();globalThis.fetch=oldFetch;DB.native.close();}
