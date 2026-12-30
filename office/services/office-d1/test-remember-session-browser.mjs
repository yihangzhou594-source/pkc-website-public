import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import oaWorker from './worker.mjs';
import mainWorker from '../../../main-site/tools/pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',subject='11111111-1111-4111-8111-111111111111',key='sb-example-project-auth-token';
const access='aa.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+1800,sub:subject})).toString('base64url')+'.sig';
const browser=await chromium.launch({channel:'msedge',headless:true});
const types={html:'text/html',js:'text/javascript',css:'text/css',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const file=(f,base)=>readFile(new URL(f,base));
const emit=async(route,res)=>route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
try{
 const ctx=await browser.newContext(),page=await ctx.newPage();let refreshed=false,renews=0,challengeCount=0,proofLoads=0,signedOut=false,entryHits=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await ctx.addInitScript(({key,subject,access})=>{if(location.origin==='https://pkc.example.invalid')localStorage.setItem(key,JSON.stringify({access_token:access,user:{id:subject},expires_at:Math.floor(Date.now()/1000)+1800}));},{key,subject,access});
 await ctx.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(u.origin===oa){
   if(p==='/api/dashboard')return refreshed?route.fulfill({json:{user:{id:'fixture',alias:'Synthetic reviewer',role:'admin',enabled:1,version:1},mainLinked:true,rememberEnabled:true,mainEnabled:true,reviewProofEnabled:true,formalEnabled:false,phase2:{},teams:[],matches:[],documents:[],people:[],invites:[]}}):route.fulfill({status:401,json:{}});
   if(p==='/api/auth/main/config')return route.fulfill({json:{rememberEnabled:true,bridgeEnabled:true,registrationAuth:true}});
   if(p==='/oa-bridge/start'){entryHits++;return route.fulfill({body:'<h1>Fixture SSO start</h1>',contentType:'text/html'});}
   if(p==='/api/auth/main/session-challenge'){challengeCount++;if(signedOut)return route.fulfill({status:401,json:{}});const {state}=req.postDataJSON();assert.match(state,/^[a-f0-9]{64}$/);return route.fulfill({json:{accountProof:createHash('sha256').update('pkc-oa-review|'+state+'|'+subject).digest('hex')}});}
   if(p==='/api/auth/main/session-renew'){renews++;assert.deepEqual(req.postDataJSON(),{accessToken:access});refreshed=true;return route.fulfill({json:{ok:true,expiresAt:Math.floor(Date.now()/1000)+900,proofExpiresAt:Math.floor(Date.now()/1000)+300}});}
   if(p.startsWith('/api/'))return route.fulfill({json:{}});
   const rel=p==='/'?'index.html':p.slice(1);try{const b=await file('./public/'+rel,import.meta.url),ctype=types[rel.split('.').pop()]||'application/octet-stream';return emit(route,await oaWorker.fetch(new Request(u.href),{ASSETS:{fetch:()=>new Response(b,{headers:{'Content-Type':ctype}})}}));}catch{return route.abort();}
  }
  if(u.origin===main){
   if(p==='/login')return route.fulfill({contentType:'text/html',body:'<html><head><script src="/registration-return.js"></script></head><body>Fixture login</body></html>'});
   if(p==='/oa-proof'){proofLoads++;const b=await file('../../../main-site/site/oa-proof.html',import.meta.url);const ret=await mainWorker.fetch(new Request(u.href,{headers:{Accept:'text/html','Sec-Fetch-Dest':'iframe'}}),{ASSETS:{fetch:()=>new Response(b,{headers:{'Content-Type':'text/html'}})}});assert.match(ret.headers.get('Content-Security-Policy'),/frame-ancestors https:\/\/oa.pkc.example.invalid/);assert.equal(ret.headers.has('X-Frame-Options'),false);return emit(route,ret);}
   if(p==='/season2027/main-session.js')return route.fulfill({contentType:'text/javascript',body:`export const SESSION_KEY=${JSON.stringify(key)};export async function sessionSnapshot(){return {state:'authenticated',session:JSON.parse(localStorage.getItem(SESSION_KEY))};}`});
   try{const rel=p.slice(1),b=await file('../../../main-site/site/'+rel,import.meta.url);return route.fulfill({body:b,contentType:types[rel.split('.').pop()]||'application/octet-stream'});}catch{return route.abort();}
  }
  return route.abort();
 });
 await page.goto(oa);await page.getByText('Synthetic reviewer',{exact:false}).first().waitFor({timeout:16000});assert.equal(renews,1);assert.equal(challengeCount,1);assert.equal(proofLoads,1);
 assert.equal(await page.locator('iframe').count(),0);assert.equal(await ctx.pages().length,1);assert(!JSON.stringify(await page.evaluate(()=>({local:Object.values(localStorage),session:Object.values(sessionStorage)}))).includes(access));assert.deepEqual(errors,[]);
 signedOut=true;refreshed=false;await page.reload();const sso=page.getByRole('link',{name:'官网登录／进入工作台'});await sso.waitFor();assert.equal(await sso.getAttribute('href'),'/oa-bridge/start');const activation=page.locator('details').filter({hasText:'首次获邀管理员'});assert.equal(await activation.getAttribute('open'),null);await activation.locator('summary').click();assert(await activation.locator('input[autocomplete=one-time-code]').evaluate(e=>e.required&&e.pattern.includes('64')));
 await page.goto(main+'/login?return=oa-workbench');await page.getByText('Fixture SSO start').waitFor();assert.equal(entryHits,1);assert.equal(page.url(),oa+'/oa-bridge/start?view=home');
 await page.goto(main+'/login?return=https%3A%2F%2Fevil.example');await page.getByText('Fixture login').waitFor();assert.equal(entryHits,1);
 await ctx.close();console.log('Real Edge: expired OA lease restored silently; primary ordinary SSO entry and required invite-only fallback, fixed main-login return; no extra tab or persistent access token.');
}finally{await browser.close();}
