import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png'};
const browser=await chromium.launch({channel:'msedge'});
const main='https://pkc.example.invalid';
const auth='https://example-project.supabase.invalid';
const google='https://google-oauth.example.test';
const storageKey='sb-example-project-auth-token';
const mainToken='synthetic-active-main';
const oldId='624d927c-8f2d-4a21-b890-94cc03d48766';
const original={id:oldId,aud:'authenticated',role:'authenticated',email:'3030000001@accounts.legacy.pkc.example.invalid',is_anonymous:false,
 app_metadata:{provider:'email',providers:['email']},user_metadata:{nickname:'合成旧账号'},identities:[{provider:'email',id:oldId}]};
const session=(user=original,access=mainToken)=>({access_token:access,refresh_token:'synthetic-refresh',token_type:'bearer',
 expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user});
try{
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.addInitScript(({key,old})=>{if(location.origin==='https://pkc.example.invalid'&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(old));},
  {key:storageKey,old:session()});
 let stage='wrong-uuid',linkCount=0,pkceRequests=0,challenge=null,afterExchange=0;
 const different={...original,id:'c8e7a209-09c3-4fed-87a3-66255620a785'};
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin===auth){
   const reply=(data,status=200)=>route.fulfill({status,json:data,headers:{'Access-Control-Allow-Origin':main}});
   if(url.pathname==='/auth/v1/settings')return reply({external:{google:true}});
   if(url.pathname==='/auth/v1/user'){
    if(request.headers().authorization==='Bearer synthetic-other')return reply(different);
    assert.equal(request.headers().authorization,'Bearer '+mainToken);
    if(stage==='delayed'&&afterExchange>0){afterExchange++;if(afterExchange>=4)stage='linked';}return reply(stage==='linked'?{...original,identities:[...original.identities,{provider:'google',id:'synthetic-google'}]}:original);
   }
   if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='pkce'){pkceRequests++;const body=request.postDataJSON();assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'),challenge,'exact isolated verifier must bind to authorized challenge');if(stage==='expired')return reply({code:'bad_code_verifier',message:'synthetic expired'},400);if(stage==='wrong-exchange')return reply(session(different,'synthetic-foreign-token'));if(stage==='callback-conflict')return reply({code:'identity_already_exists',message:'synthetic identity conflict'},409);if(stage==='delayed'||stage==='awaiting'){afterExchange=1;return reply(session(original,'synthetic-linked-exchange'));}return reply({message:'fixture unexpected callback'},400);}
   if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password'){
    const credentials=request.postDataJSON();
    assert.equal(credentials.email,original.email);
    assert.equal(credentials.password,'synthetic-password');
    const user=stage==='wrong-uuid'?{...original,id:'c8e7a209-09c3-4fed-87a3-66255620a785'}:original;
    return reply(session(user,'synthetic-reauth'));
   }
   if(url.pathname==='/auth/v1/user/identities/authorize'){
    linkCount++;
    assert.equal(request.headers().authorization,'Bearer synthetic-reauth');
    assert.equal(url.searchParams.get('provider'),'google');
    assert.equal(url.searchParams.get('redirect_to'),main+'/login');
    assert.equal(url.searchParams.get('code_challenge_method'),'s256');challenge=url.searchParams.get('code_challenge');
    assert.equal(url.searchParams.get('scopes'),'openid email profile');
    if(stage==='conflict')return reply({code:'identity_already_exists',msg:'Synthetic identity exists'},422);
    return reply({url:google+'/authorize'});
   }
   if(url.pathname==='/rest/v1/site_accounts')return reply([{nickname:'Synthetic database nickname'}]);
   if(url.pathname==='/rest/v1/rpc/is_current_user_admin')return reply(false);
   return reply([]);
  }
  if(url.origin===google)return route.fulfill({status:200,body:'Synthetic OAuth destination'});
  if(url.origin!==main)return route.abort();
  const file=url.pathname==='/login'?'/login.html':url.pathname;
  try{return await route.fulfill({body:await readFile(path.resolve('site','.'+file)),contentType:mime[path.extname(file)]});}
  catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();
 await page.goto(main+'/login');
 await page.getByRole('button',{name:'账号设置',exact:true}).click();
 const disclosure=page.getByRole('button',{name:'绑定 Google 账号',exact:true});
 await disclosure.waitFor();
 assert.equal(await page.getByLabel('原账号密码').count(),0);
 await disclosure.click();
 const password=page.getByLabel('原账号密码');
 const bind=page.getByRole('button',{name:'绑定 Google 登录'});
 await bind.waitFor();
 const stored=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).user.id,storageKey);
 // UI-only regression: focus and HKUL TOKEN_REFRESHED for the same subject do not reset account inputs.
 const nickname=page.locator('#pkc-profile-edit input').first();
 const newPassword=page.locator('#pkc-profile-edit input[name="new-password"]');
 await nickname.fill('Draft nickname');
 await newPassword.fill('synthetic-new-password');
 await password.fill('synthetic-password');
 await page.evaluate(()=>{dispatchEvent(new Event('focus'));dispatchEvent(new Event('pageshow'));});
 await page.evaluate(({key,value})=>{const channel=new BroadcastChannel(key); channel.postMessage({event:'TOKEN_REFRESHED',session:value});channel.close();},{key:storageKey,value:session({...original,user_metadata:{nickname:'Alternate auth metadata'}})});
 await page.waitForTimeout(400);
 assert.equal(await nickname.inputValue(),'Draft nickname');
 assert.equal(await newPassword.inputValue(),'synthetic-new-password');
 assert.equal(await password.inputValue(),'synthetic-password');
 await bind.click();
 await page.getByText('无法确认原账号密码。',{exact:true}).waitFor();
 assert.equal(linkCount,0);
 assert.equal(await stored(),oldId);
 stage='conflict';
 await password.fill('synthetic-password');
 await bind.click();
 await page.getByText(/无法绑定此 Google 账号/).first().waitFor();
 assert.equal(linkCount,1);
 assert.equal(await stored(),oldId);
 stage='success';
 await password.fill('synthetic-password');
 await bind.click();
 await page.waitForURL(google+'/authorize');
 assert.equal(linkCount,2);
 const state=await context.storageState();
 const entries=state.origins.find(o=>o.origin===main).localStorage;
 const originalStored=JSON.parse(entries.find(e=>e.name===storageKey).value);
 assert.equal(originalStored.user.id,oldId);
 assert.equal(originalStored.access_token,mainToken,'reauth access token is never persisted in primary session');
 assert(!entries.some(e=>e.name.startsWith(storageKey+'-flow-')&&e.name.endsWith('-code-verifier')),'manual link does not populate primary SDK verifier slots');
 assert(!entries.some(e=>e.name.startsWith('pkc-google-link-isolated-')),'isolated session is not persisted');
 // The user switched accounts while Google authorization was in progress.
 await context.addInitScript(([key,other])=>{if(location.origin==='https://pkc.example.invalid'&&new URLSearchParams(location.search).get('code')==='synthetic-wrong-callback')localStorage.setItem(key,JSON.stringify(other));},[storageKey,session(different,'synthetic-other')]);
 await page.goto(main+'/login?code=synthetic-wrong-callback');
 await page.getByText('登录账号已变化，未完成 Google 绑定回调。请使用原账号重新操作。',{exact:true}).waitFor();
 assert.equal(await stored(),different.id,'callback must preserve new active account');
 assert.equal(pkceRequests,0,'different-account callback must never exchange the authorization code');
 assert.equal(new URL(page.url()).search,'');

 // Real PKCE exchange cases, never persisting a returned session or a different UUID.
 await page.evaluate(([key,value])=>localStorage.setItem(key,JSON.stringify(value)),[storageKey,session()]);
 stage='success';await page.reload();
 const openSettings=async()=>{if(await page.getByRole('button',{name:'绑定 Google 登录'}).count()===0)await page.getByRole('button',{name:'绑定 Google 账号',exact:true}).click();await page.getByRole('button',{name:'绑定 Google 登录'}).waitFor();};
 async function begin(){await openSettings();await page.getByLabel('原账号密码').fill('synthetic-password');await page.getByRole('button',{name:'绑定 Google 登录'}).click();await page.waitForURL(google+'/authorize');}
 async function returnCode(code){await page.goto(main+'/login?code='+code);if(await page.getByRole('button',{name:'账号设置',exact:true}).count())await page.getByRole('button',{name:'账号设置',exact:true}).click();}
 await begin();stage='expired';await returnCode('synthetic-expired');await page.getByText(/Google 绑定验证已失效或不完整/).waitFor();assert.equal(pkceRequests,1);assert.equal(await stored(),oldId);assert.equal(new URL(page.url()).search,'');
 stage='success';await begin();stage='wrong-exchange';await returnCode('synthetic-wrong-exchange');await page.getByText(/账号已变化，绑定结果未确认/).waitFor();assert.equal(pkceRequests,2);assert.equal(await stored(),oldId);
 stage='success';await begin();stage='callback-conflict';await returnCode('synthetic-conflict');await page.getByText(/此 Google 账号已经关联其他账号/).waitFor();assert.equal(pkceRequests,3);assert.equal(await stored(),oldId);
 stage='success';await begin();await returnCode('synthetic-mismatch&sb_flow_id=wrong-flow');await page.getByText(/Google 授权已取消或失败/).waitFor();assert.equal(pkceRequests,3);assert.equal(await stored(),oldId);
 stage='success';await begin();await context.addInitScript(key=>{if(location.origin==='https://pkc.example.invalid'&&new URLSearchParams(location.search).get('code')==='synthetic-session-expired')localStorage.removeItem(key);},storageKey);await page.goto(main+'/login?code=synthetic-session-expired');await page.getByText(/原账号登录状态已失效/).waitFor();assert.equal(await page.getByRole('button',{name:'使用 Google 继续'}).count(),0);assert.equal(pkceRequests,3,'lost original session must never exchange or use Google sign-in fallback');assert.equal(new URL(page.url()).search,'');
 await page.evaluate(([key,value])=>localStorage.setItem(key,JSON.stringify(value)),[storageKey,session()]);await page.reload();
 stage='success';await begin();stage='awaiting';await returnCode('synthetic-success');await page.getByText('绑定结果待核对',{exact:true}).waitFor();assert.equal(pkceRequests,4);assert.equal(await stored(),oldId);assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).access_token,storageKey),mainToken);
 stage='linked';await page.getByRole('button',{name:'重新核对绑定状态'}).click();await page.getByText('已绑定',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'绑定 Google 登录'}).count(),0);assert.equal(pkceRequests,4);assert.equal(await stored(),oldId);
 console.log('Edge: same UID actual isolated PKCE exchange, exact verifier challenge, wrong returned subject and conflict and expired failures, delayed/manual confirmation, no replacement of original session.');
}finally{await browser.close();}

