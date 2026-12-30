import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true}),origin='https://oa.pkc.example.invalid';
try{
 for(const [width,role] of [[1280,'chair'],[390,'admin'],[390,'member']]){
  const ctx=await browser.newContext({viewport:{width,height:720}}),page=await ctx.newPage(),errors=[];let reads=0;
  await ctx.addInitScript(()=>localStorage.setItem('pkc-language-preference','zh'));
  page.on('pageerror',e=>errors.push(e.message));
  const allowed=role!=='member',user={id:'synthetic-'+role,alias:'Synthetic',role,enabled:true,version:1},dashboard={user,recruitmentProfilesEnabled:allowed,formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]};
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
   if(['/api/dashboard','/api/session'].includes(u.pathname))return route.fulfill({json:dashboard});
   if(u.pathname==='/api/recruitment/profiles'){assert(allowed);reads++;assert.equal(req.method(),'GET');return route.fulfill({json:{season:'2027-spring',profiles:[{alias:'Synthetic Applicant',peak_score:1800,declaration:'Synthetic comment'},{alias:'Another',peak_score:null,declaration:''}]}});}
   if(u.pathname.startsWith('/api/'))return route.fulfill({status:404});
   const file=u.pathname==='/'?'./public/index.html':u.pathname.endsWith('.png')?'../../site/hoks-logo-transparent.png':u.pathname.endsWith('.woff2')?'../../site'+u.pathname:'./public'+u.pathname;
   try{return route.fulfill({body:await readFile(new URL(file,import.meta.url)),contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':u.pathname.endsWith('.woff2')?'font/woff2':'text/html; charset=utf-8'});}catch{return route.fulfill({status:404});}
  });
  await page.goto(origin);await page.locator('#navToggle').waitFor();
  if(width<=980&&await page.locator('#navToggle').getAttribute('aria-expanded')==='false')await page.locator('#navToggle').click();
  if(allowed){
   await page.locator('#nav [data-nav=recruitment]').click();await page.getByRole('heading',{name:'招募声明',exact:true}).waitFor();
   await page.getByText('Synthetic Applicant',{exact:true}).waitFor();await page.getByText('巅峰赛分数：1800',{exact:true}).waitFor();await page.getByText('Synthetic comment',{exact:true}).waitFor();await page.getByText('未填写声明',{exact:true}).waitFor();
   await page.evaluate(()=>window.pkcLanguage.set('en'));await page.getByRole('heading',{name:'Recruitment profiles',exact:true}).waitFor();await page.getByText('Peak score: 1800',{exact:true}).waitFor();assert.equal(reads,2);
  }else{assert.equal(await page.locator('#nav [data-nav=recruitment]').count(),0);assert.equal(reads,0);}
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await ctx.close();
 }
 console.log('Real Edge: desktop chair/mobile admin recruitment profiles, language, score/no declaration, member has no access');
}finally{await browser.close();}
