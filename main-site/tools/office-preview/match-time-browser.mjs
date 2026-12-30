// Run with PLAYWRIGHT_CORE pointing to a local playwright-core installation and EDGE_PATH to Edge.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {createDatabase,accounts} from './database.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root=fileURLToPath(new URL('../../site/',import.meta.url));
const db=await createDatabase();
let mailbox;
const browser=await chromium.launch({executablePath:process.env.EDGE_PATH, headless:true});
try {
 await db.exec(await readFile(new URL('../../database/rallly-bindings.sql',import.meta.url),'utf8'));
 const live = process.env.RALLLY_LIVE_TEST === '1';
 let inviteId='testInvite123', organizer;
 if(live) {
  const require=createRequire(import.meta.url);
  const {SMTPServer}=require(process.env.SMTP_SERVER_PACKAGE || 'smtp-server');
  const {simpleParser}=require(process.env.MAILPARSER_PACKAGE || 'mailparser');
  let receive;
  const verification=new Promise(resolve=>{receive=resolve;});
  mailbox=new SMTPServer({disabledCommands:['AUTH','STARTTLS'],onData(stream,session,cb){
   simpleParser(stream).then(mail=>{const code=mail.text?.match(/\b\d{6}\b/)?.[0] || mail.html?.match(/>\s*(\d{6})\s*</)?.[1]; if(code) receive(code);cb();},cb);
  }});
  await new Promise((resolve,reject)=>{mailbox.once('error',reject);mailbox.listen(1026,'127.0.0.1',resolve);});
  const ctx=await browser.newContext({locale:'en-US',timezoneId:'Asia/Hong_Kong',permissions:['clipboard-read','clipboard-write']});
  organizer=await ctx.newPage();
  await organizer.goto('http://localhost:3130/new',{waitUntil:'domcontentloaded',timeout:60000});
  await organizer.getByPlaceholder('jessie.smith@example.com').fill('local-'+Date.now()+'@example.test');
  await organizer.getByRole('button',{name:'Continue with email'}).click();
  await organizer.waitForURL(/login\/verify/);
  let timer;
  try{const code=await Promise.race([verification,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Local verification mail timed out')),60000);})]);
   await organizer.getByLabel('Enter your 6-digit code').fill(code);
  }finally{clearTimeout(timer);}
  await organizer.waitForURL(/\/setup/);
  await organizer.getByPlaceholder('Jessie Smith').fill('Test Organizer');
  await organizer.getByRole('button',{name:'Continue',exact:true}).click();
  await organizer.waitForURL(url=>!url.pathname.includes('/setup'));
  await organizer.goto('http://localhost:3130/new');
  await organizer.getByLabel(/title|event/i).fill('R16-M1 local verification');
  await organizer.getByTitle('Next month').click();
  for(const day of ['5','7','10']) await organizer.getByText(day,{exact:true}).first().click();
  const email=organizer.getByRole('switch',{name:/require email/i});
  if(await email.isChecked()) await email.click();
  await organizer.getByRole('button',{name:/^create poll$/i}).click();
  const share=organizer.getByRole('dialog',{name:'Share'});
  await share.getByRole('button',{name:'Copy',exact:true}).click();
  const invite=new URL(await organizer.evaluate(()=>navigator.clipboard.readText()));
  assert.equal(invite.origin,'http://localhost:3130');
  assert.match(invite.pathname,/^\/invite\/[A-Za-z0-9_-]+$/);
  inviteId=invite.pathname.split('/').pop();
  await share.getByRole('button',{name:'Close',exact:true}).click();
 }
 await db.query("insert into pkc_rallly.bindings(match_id,invite_id) values($1,$2)",['30000000-0000-4000-8000-000000000001',inviteId]);
 async function player(index,width) {
  const ctx=await browser.newContext({locale:'en-US',timezoneId:'Asia/Hong_Kong',viewport:{width,height:850}});
  await ctx.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin==='http://localhost:3130' && url.pathname==='/invite/'+inviteId+'/vote' && route.request().isNavigationRequest()) {
    assert.equal(route.request().headers().referer,undefined);
    assert.equal(route.request().headers().authorization,undefined);
    if(live) return route.continue();
    return route.fulfill({body:'Isolated navigation test destination'});
   }
   if(live && url.origin==='http://localhost:3130') return route.continue();
   if(url.hostname!=='127.0.0.1') return route.abort();
   if(url.pathname==='/vendor/supabase-2.119.2.js') return route.fulfill({contentType:'text/javascript',body:
    "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{}}})},rpc:async(name,args)=>fetch('/rpc',{method:'POST',body:JSON.stringify(args || {})}).then(r=>r.json())})}"});
   if(url.pathname==='/rpc'){
    assert.equal(JSON.parse(route.request().postData()).p_action,undefined);
    let response;
    try{response=await db.transaction(async tx=>{
     await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[accounts[index].id]);
     await tx.exec('set local role authenticated');
     const r=await tx.query('select public.pkc_rallly_matches() as data');
     return r.rows[0];
    });}catch(e){response={error:{message:e.message}};}
    return route.fulfill({json:response});
   }
   const path=resolve(root,'.'+decodeURIComponent(url.pathname)+(extname(url.pathname)?'':'.html'));
   if(!path.startsWith(resolve(root)+sep))return route.abort();
   try{return await route.fulfill({path});}catch{return route.abort();}
  });
  const page=await ctx.newPage();await page.goto('http://127.0.0.1/schedule');
  if(width<500) await page.getByRole('button',{name:'打开导航菜单'}).click();
  else await page.getByRole('button',{name:/赛程和赛事规则/}).first().hover();
  const entry=page.locator('a[href="/match-time.html"]:visible').first();
  await entry.click({timeout:5000});
  await page.getByRole('heading',{name:'比赛约时',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('#match').selectOption({label:'R16-M1'});
  return page;
 }
 for(const [i,width] of [[2,1200],[3,390]]) {
  const page=await player(i,width);
  await page.getByRole('link',{name:'进入本场 Rallly 投票'}).click();
  assert.equal(new URL(page.url()).pathname,'/invite/'+inviteId+'/vote');
  if(live){
   const yes=page.getByRole('main').getByRole('radio',{name:'Yes',exact:true}).first();
   await yes.focus();
   await page.keyboard.press('Space');
   await page.getByRole('button',{name:'Continue',exact:true}).click();
   await page.getByLabel('Name',{exact:true}).fill('Test team '+i);
   await page.getByRole('button',{name:'Confirm',exact:true}).click();
   await page.getByText('Thanks, Test team '+i).waitFor();
  }
 }
 if(live){
  await organizer.reload();
  for(const i of [2,3]) await organizer.getByText('Test team '+i,{exact:true}).first().waitFor();
  await organizer.getByRole('button',{name:'Manage'}).click();
  await organizer.getByRole('menuitem',{name:'Close',exact:true}).click();
  await organizer.getByText(/closed/i).first().waitFor();
  const visitor=await browser.newPage({locale:'en-US'});
  await visitor.goto('http://localhost:3130/invite/'+inviteId+'/vote');
  await visitor.getByRole('heading',{name:'No more responses are being accepted.'}).waitFor();
  assert.match(await visitor.getByRole('main').innerText(),/2 available/);
  assert.equal(await visitor.getByRole('button',{name:'Continue',exact:true}).count(),0);
  console.log('Source-built Rallly created candidates and persisted both browser votes from the site entry.');
 }else console.log('Desktop and mobile navigation passed with a test destination.');
}finally{if(mailbox)mailbox.close();await browser.close();await db.close();}