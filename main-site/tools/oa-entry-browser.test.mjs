import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

// Synthetic Edge check: main-site header handoff for both self and target=_blank OA entries.
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const site='https://pkc.example.invalid',office='https://oa.pkc.example.invalid',key='sb-example-project-auth-token';
const html='<!doctype html><meta charset="utf-8"><a id="blank" target="_blank" rel="noopener noreferrer" href="https://oa.pkc.example.invalid/">OA blank</a><a id="self" href="https://oa.pkc.example.invalid/">OA self</a><script src="/pkc-header.js"></script>';
const browser=await chromium.launch({channel:'msedge',headless:true});
async function makeContext(signedIn,expired=false,refresh=false){
 const context=await browser.newContext({viewport:{width:390,height:840}});
 await context.addInitScript(({signedIn,key,expired,refresh})=>{
  window.__opened=[];
  window.open=(url)=>{window.__opened.push(String(url));return null;};
  try{if(signedIn)localStorage.setItem(key,JSON.stringify({access_token:'fixture.header.signature',expires_at:expired?1:Date.now()/1000+300,refresh_token:refresh?'synthetic-refresh':null,user:{id:'synthetic-user',is_anonymous:false}}));else localStorage.removeItem(key);}catch{}
 },{signedIn,key,expired,refresh});
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===site&&url.pathname==='/pkc-header.js')return route.fulfill({body:await readFile('site/pkc-header.js'),contentType:'text/javascript'});
  if(url.origin===site&&url.pathname==='/sso-fixture')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
  if(url.origin===office)return route.fulfill({body:'<!doctype html><title>OA fixture</title><h1>OA fixture</h1>',contentType:'text/html; charset=utf-8'});
  return route.abort();
 });
 return context;
}
try{
 const signed=await makeContext(true),page=await signed.newPage();
 await page.goto(site+'/sso-fixture');
 await page.locator('#blank').click();
 assert.deepEqual(await page.evaluate(()=>window.__opened),[office+'/oa-bridge/start'],'target=_blank signed-in OA entry starts bridge handoff in new tab');
 assert.equal(page.url(),site+'/sso-fixture');
 await page.locator('#self').click();
 await page.waitForURL(office+'/oa-bridge/start');
 await signed.close();
 const refreshable=await makeContext(true,true,true),refreshPage=await refreshable.newPage();await refreshPage.goto(site+'/sso-fixture');await refreshPage.locator('#self').click();await refreshPage.waitForURL(office+'/oa-bridge/start');await refreshable.close();
 const expired=await makeContext(true,true,false),expiredPage=await expired.newPage();await expiredPage.goto(site+'/sso-fixture');await expiredPage.locator('#self').click();await expiredPage.waitForURL(office+'/');await expired.close();
 const anon=await makeContext(false),anonPage=await anon.newPage();
 await anonPage.goto(site+'/sso-fixture');
 await anonPage.locator('#self').click();
 await anonPage.waitForURL(office+'/');
 assert.deepEqual(await anonPage.evaluate(()=>window.__opened),[],'signed-out OA entry stays normal');
 await anon.close();
 console.log('Edge: main header OA handoff covers target=_blank and same-tab links only when signed in; signed-out links stay normal.');
}finally{await browser.close();}
