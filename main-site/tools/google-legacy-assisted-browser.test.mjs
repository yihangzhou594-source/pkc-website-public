import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const base='https://pkc.example.invalid',auth='https://example-project.supabase.invalid',key='sb-example-project-auth-token';
const google={id:'11111111-1111-4111-8111-111111111111',email:'synthetic@example.invalid',role:'authenticated',is_anonymous:false,user_metadata:{nickname:'Synthetic Google'},identities:[{provider:'google'}]};
const legacy={id:'22222222-2222-4222-8222-222222222222',email:'3030000001@accounts.legacy.pkc.example.invalid',role:'authenticated',is_anonymous:false,identities:[{provider:'email'}]};
const session=(user,access_token)=>({user,access_token,refresh_token:'synthetic-refresh-'+user.id,token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600});
const primary=session(google,'synthetic-google'),old=session(legacy,'synthetic-uid');
let enabled=false,state='none',requestId=null,expires=null,proofs=0,logout=0,writes=[],stale=true,loseConfirmAck=false,loseCancelAck=false,statusReads=0,failStatus=false,holdStatus=null,statusEntered=null;
const out=process.env.PKC_ACCOUNT_SCREENSHOTS||'.wrangler/qa-account-assisted';await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},locale:'zh-HK'});
 await context.addInitScript(({key,primary})=>{if(location.origin==='https://pkc.example.invalid'&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(primary))},{key,primary});
 await context.route('**/*',async route=>{
 const r=route.request(),u=new URL(r.url()),headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 const reply=(json,status=200)=>route.fulfill({status,json,headers});
 if(u.origin===auth){
 if(r.method()==='OPTIONS')return route.fulfill({status:204,headers});
 const bearer=r.headers().authorization;
 if(u.pathname==='/auth/v1/settings')return reply({external:{google:true}});
 if(u.pathname==='/auth/v1/user')return reply(bearer==='Bearer synthetic-uid'?legacy:google);
 if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password'){proofs++;assert.equal(r.postDataJSON().email,legacy.email);return r.postDataJSON().password==='synthetic-password'?reply(old):reply({message:'Invalid login'},400)}
 if(u.pathname==='/auth/v1/logout'){assert.equal(bearer,'Bearer synthetic-uid');assert.equal(u.searchParams.get('scope'),'local');logout++;return route.fulfill({status:204,headers})}
 if(u.pathname==='/rest/v1/site_accounts')return reply(bearer==='Bearer synthetic-uid'?[{user_id:legacy.id,university_id:'3030000001'}]:[]);
 if(u.pathname.startsWith('/rest/v1/rpc/')){const name=u.pathname.split('/').pop(),args=r.postDataJSON();
  if(name==='pkc_google_link_request_status_v1'){assert.equal(bearer,'Bearer synthetic-google');statusReads++;if(failStatus)return reply({message:'synthetic_unavailable'},503);if(holdStatus){statusEntered?.resolve();await holdStatus.promise;}return reply({enabled,state,request_id:requestId,expires_at:expires})}
  if(name==='pkc_google_link_request_v1'){
   const {p_action,p_request_id,p_payload}=args;writes.push(p_action);
   if(p_action==='begin'){assert.equal(bearer,'Bearer synthetic-google');assert.equal(p_payload.uid,'3030000001');assert.equal(p_payload.confirm,'REQUEST ASSISTED LINK');assert.match(p_request_id,/^[0-9a-f-]{36}$/);if(stale)return reply({message:'recent_auth_required'},400);assert(enabled);requestId=p_request_id;expires=new Date(Date.now()+300000).toISOString();state='source_proved';}
   else{assert.equal(p_request_id,requestId);if(p_action==='prove_legacy'){assert.equal(bearer,'Bearer synthetic-uid');assert.deepEqual(p_payload,{confirm:'KEEP MY LEGACY ACCOUNT'});state='legacy_proved';}
    else if(p_action==='confirm'){assert.equal(bearer,'Bearer synthetic-google');assert.deepEqual(p_payload,{confirm:'REVIEW EMPTY GOOGLE ACCOUNT FOR RELEASE'});state='awaiting_staff_review';expires=new Date(Date.now()+86400000).toISOString();if(loseConfirmAck)return reply({message:'synthetic_lost_ack'},503);}
    else if(p_action==='cancel'){assert.equal(bearer,'Bearer synthetic-google');const res={state:'cancelled',request_id:requestId,expires_at:expires};state='none';requestId=null;expires=null;return loseCancelAck?reply({message:'synthetic_lost_ack'},503):reply(res);}else throw Error('unexpected action');}
   return reply({state,request_id:requestId,expires_at:expires});
  }
  if(name==='pkc_account_closure_status_v1')return reply({enabled:false,state:'none',request_id:null,blockers:[]});
  if(name==='pkc_event_public_v1')return reply({id:'2027-spring',registration_open:true});if(name==='is_current_user_admin')return reply(false);return reply(null);
 }
 return reply([]);}
 if(u.origin!==base)return route.abort();const pathname=u.pathname==='/login'?'/login.html':u.pathname;
 const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2'};
 try{return route.fulfill({status:200,contentType:mime[path.extname(pathname)]||'application/octet-stream',body:await readFile(path.resolve('site','.'+pathname))})}catch{return route.fulfill({status:404})}});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>{if(!/Minified React error #418/.test(e.message))errors.push(e.message)});await page.goto(base+'/login');
 const box=page.locator('.pkc-assisted-link');await box.getByRole('button',{name:/人工绑定暂未开放/}).waitFor();assert.equal(writes.length,0);
 enabled=true;await box.getByRole('button',{name:/人工绑定暂未开放/}).click();await box.getByRole('button',{name:'申请人工绑定当前 Google'}).click();
 const uid=box.locator('[name=assisted-legacy-uid]'),pass=box.locator('[name=assisted-legacy-password]');
 await uid.fill('3030000001');await pass.fill('synthetic-password');assert(await box.getByRole('button',{name:'核对并继续'}).isDisabled());
 await box.getByRole('checkbox').check();await box.getByRole('button',{name:'核对并继续'}).click();await box.getByRole('alert').filter({hasText:'重新登录同一个 Google'}).waitFor();
 assert.equal(await pass.inputValue(),'');assert.deepEqual(writes,['begin']);assert.equal(logout,1);
 stale=false;await pass.fill('wrong-synthetic-password');await box.getByRole('button',{name:'核对并继续'}).click();await box.getByRole('alert').filter({hasText:'原 UID 或密码未通过核对'}).waitFor();assert.deepEqual(writes,['begin']);
 await pass.fill('synthetic-password');await box.getByRole('button',{name:'核对并继续'}).click();await box.getByText(/两账号已核对，尚未绑定/).waitFor();
 assert.deepEqual(writes,['begin','begin','prove_legacy']);assert(await box.getByRole('button',{name:'确认提交人工绑定申请'}).isDisabled());assert.equal(await pass.count(),0);
 await box.getByRole('checkbox').check();loseConfirmAck=true;await box.getByRole('button',{name:'确认提交人工绑定申请'}).click();await box.getByText(/人工绑定申请已提交/).waitFor();await box.getByText(/已核对原申请，待组委会审核/).waitFor({timeout:5000});await box.getByText(/有效期至.*香港时间/).waitFor();assert.equal(await box.getByRole('alert').count(),0);assert.deepEqual(writes,['begin','begin','prove_legacy','confirm']);assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).user.id,key),google.id);
 await box.screenshot({path:path.join(out,'assisted-mobile.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.locator('button.language-switch').click();await box.getByText(/Assisted linking request submitted/).waitFor();await page.reload();await box.getByText(/Assisted linking request submitted/).waitFor();
 await page.setViewportSize({width:1280,height:900});await box.getByText(/Expires.*HKT/).waitFor();failStatus=true;await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await box.getByText(/Last known state: awaiting committee review/).waitFor();assert(await box.getByRole('button',{name:'Withdraw assisted linking request'}).isDisabled());assert.equal(writes.length,4);failStatus=false;const beforeReads=statusReads;await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await page.waitForFunction(()=>document.querySelector('.pkc-assisted-link button[aria-label="Refresh assisted linking status"]')?.disabled===false);assert(statusReads>beforeReads);const exactRequest=requestId;requestId='44444444-4444-4444-8444-444444444444';await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await box.getByText(/The active request changed/).waitFor();assert.equal(writes.length,4);requestId=exactRequest;await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await page.waitForFunction(()=>document.querySelector('.pkc-assisted-link button[aria-label="Refresh assisted linking status"]')?.disabled===false);loseCancelAck=true;await box.getByRole('button',{name:'Withdraw assisted linking request'}).click();await box.getByText(/No active assisted linking request was found/).waitFor();assert.deepEqual(writes,['begin','begin','prove_legacy','confirm','cancel']);assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).user.id,key),google.id);assert.equal(proofs,3);assert.equal(logout,2);await box.screenshot({path:path.join(out,'assisted-desktop.png')});// An externally changed/expired request is only discovered by a read, never by auto-confirming or re-proving.
 state='awaiting_staff_review';requestId='33333333-3333-4333-8333-333333333333';expires=new Date(Date.now()-1000).toISOString();await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await box.getByText(/Assisted linking request submitted/).waitFor();await box.getByText(/Expiry time has passed/).waitFor();state='none';requestId=null;expires=null;await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await box.getByText(/No active assisted linking request was found/).waitFor();assert.equal(writes.length,5);
 holdStatus=Promise.withResolvers();statusEntered=Promise.withResolvers();await box.getByRole('button',{name:'Refresh assisted linking status'}).click();await statusEntered.promise;await page.evaluate(({key,old})=>{localStorage.setItem(key,JSON.stringify(old));const ch=new BroadcastChannel(key);ch.postMessage({event:'SIGNED_IN',session:old});ch.close()},{key,old});await page.locator('.pkc-lifecycle').waitFor();await page.waitForFunction(()=>!document.querySelector('.pkc-assisted-link'));holdStatus.resolve();await page.waitForTimeout(200);assert.equal(await page.locator('.pkc-assisted-link').count(),0);assert.deepEqual(errors,[]);
 console.log('Edge assisted link: exact lost confirmation/cancel ACK recovery; stale and changed request ID, HKT expiry, no duplicate proof/write, session switch, default off, bilingual mobile/desktop passed');
}finally{await browser.close()}
