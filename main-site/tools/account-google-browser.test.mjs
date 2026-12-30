import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {publicSecurityHeaders} from './pkc-public-html-worker.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png'};
const browser=await chromium.launch({channel:'msedge'});
try{
 for(const google of [false,true]){
  const context=await browser.newContext({locale:'zh-HK',viewport:{width:390,height:844}});
  let authorization,normalCallbackCount=0;
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='example-project.supabase.invalid'){
    assert(!url.pathname.endsWith('/reset_uid_password'),'retired recovery endpoint must never be invoked');
    if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='pkce'){normalCallbackCount++;return route.fulfill({status:400,json:{code:'synthetic_test',message:'Synthetic callback test'},headers:{'access-control-allow-origin':'https://pkc.example.invalid'}});}
    if(url.pathname==='/auth/v1/authorize'){authorization=url;return route.fulfill({status:200,body:'Synthetic Google mock'});}
    if(url.pathname==='/auth/v1/settings')return route.fulfill({json:{external:{google}},headers:{'access-control-allow-origin':'https://pkc.example.invalid'}});
    return route.fulfill({status:400,json:{message:'Synthetic fixture'},headers:{'access-control-allow-origin':'https://pkc.example.invalid'}});
   }
   if(url.hostname!=='pkc.example.invalid')return route.abort();
   const file=url.pathname==='/login'?'/login.html':url.pathname;
   try{return await route.fulfill({body:await readFile(path.resolve('site','.'+file)),contentType:mime[path.extname(file)],headers:publicSecurityHeaders});}
   catch{return route.fulfill({status:404});}
  });
  const page=await context.newPage();
  const settings=page.waitForResponse(response=>response.url().endsWith('/auth/v1/settings'));
  await page.goto('https://pkc.example.invalid/login');
  await settings;
  await page.getByText('用 UID 和密码登录',{exact:true}).waitFor();
  // Regression: old dark identity-card theme must not override the white login panel or text inputs.
  const card=page.locator('.account-login-card');
  const modes=card.locator('.auth-tabs');assert.equal(await modes.getByRole('button').count(),2);assert.equal(await modes.getByRole('button',{name:'登录',exact:true}).getAttribute('aria-pressed'),'true');
  const recovery=card.getByRole('button',{name:'忘记密码',exact:true});assert.equal(await recovery.locator('xpath=ancestor::*[contains(@class,"auth-tabs")]').count(),0);
  const style=await card.evaluate(e=>({background:getComputedStyle(e).backgroundColor,foreground:getComputedStyle(e).color,input:getComputedStyle(e.querySelector('input')).color}));
  assert.equal(style.background,'rgb(255, 255, 255)');
  assert.equal(style.foreground,'rgb(23, 35, 56)');
  assert.equal(style.input,'rgb(23, 35, 56)');
  const uid=page.locator('main input[inputmode=numeric]'),password=page.locator('main input[type=password]');
  await uid.fill('3030000000');await password.fill('synthetic-password');
  await page.locator('button.language-switch').click();await page.getByText('Sign in with UID and password',{exact:true}).waitFor();
  assert.equal(await modes.getByRole('button',{name:'Sign In',exact:true}).getAttribute('aria-pressed'),'true');await card.getByRole('button',{name:'Forgot Password',exact:true}).waitFor();
  assert.equal(await uid.inputValue(),'3030000000');assert.equal(await password.inputValue(),'synthetic-password');
  await page.locator('button.language-switch').click();await page.getByText('用 UID 和密码登录',{exact:true}).waitFor();
  assert.equal(await uid.inputValue(),'3030000000');assert.equal(await password.inputValue(),'synthetic-password');
  // The retired UID + nickname recovery flow must not collect credentials or call an RPC.
  await recovery.focus();await page.keyboard.press('Enter');
  await page.getByText('联系工作人员找回密码',{exact:true}).waitFor({timeout:10000});
  await page.waitForFunction(()=>document.activeElement?.classList.contains('auth-recovery-heading'));
  assert.equal(await modes.locator('[aria-pressed=true]').count(),0);
  assert.match(await page.locator('main').innerText(),/CONTACT_PLACEHOLDER/);
  assert.equal(await page.locator('main input[type=password]').count(),0);
  assert.equal(await page.locator('main form:not(.pkc-google-form)').count(),0);
  await page.locator('button.language-switch').click();
  await page.getByText('Contact staff to recover your password',{exact:true}).waitFor({timeout:10000});
  assert.match(await page.locator('main').innerText(),/CONTACT_PLACEHOLDER/);
  await page.locator('button.language-switch').click();
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByText('用 UID 和密码登录',{exact:true}).waitFor();
  assert.equal(await page.locator('main input[type=password]').count(),1);assert.equal(await password.inputValue(),'');
  await modes.getByRole('button',{name:'首次注册',exact:true}).click();
  assert.equal(await modes.getByRole('button',{name:'首次注册',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await card.getByRole('button',{name:'忘记密码',exact:true}).count(),0);
  assert.equal(await card.locator('input[name=password]').getAttribute('autocomplete'),'new-password');
  await page.getByText(/所有选手参加 2027 春季赛均须重新提交学生证/).waitFor();
  assert.equal(await page.getByText(/自动恢复原昵称/).count(),0);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const button=page.getByRole('button',{name:'使用 Google 继续'});
  if(google){
   await page.evaluate(()=>{const old={expected:'synthetic-old-account',expires:Date.now()-1000,flowId:'synthetic-old-flow'};sessionStorage.setItem('pkc-google-link-pending',JSON.stringify(old));sessionStorage.setItem('pkc-google-link-return',JSON.stringify(old));});
   await button.click();
   await page.waitForURL('https://example-project.supabase.invalid/auth/v1/authorize?**');
   assert.equal(authorization.searchParams.get('provider'),'google');
   assert.equal(authorization.searchParams.get('redirect_to'),'https://pkc.example.invalid/login');
   assert.equal(authorization.searchParams.get('code_challenge_method'),'s256');
   assert(authorization.searchParams.get('code_challenge'));
   await page.goto('https://pkc.example.invalid/login?code=synthetic-normal-callback');await page.waitForFunction(()=>sessionStorage.getItem('pkc-google-link-pending')===null&&sessionStorage.getItem('pkc-google-link-return')===null);await page.waitForTimeout(500);assert.equal(normalCallbackCount,1,'expired manual-link state must not intercept ordinary SDK sign-in callback');
  }else assert.equal(await button.count(),0);
  await context.close();
 }
 console.log('Edge login: offline Google hides its button, enabled mock starts PKCE, UID entry stays available.');
}finally{await browser.close();}

