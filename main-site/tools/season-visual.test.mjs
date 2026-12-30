import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const output=process.env.PKC_SCREENSHOTS;
if(!output)throw Error('Set PKC_SCREENSHOTS to a local output directory');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'};
try{
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:900},locale:'zh-HK'});
  let endpoint='offline';
  await ctx.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='oa.pkc.example.invalid'){
    if(endpoint==='offline')return route.abort();
    return route.fulfill({json:{id:'2027-spring',capacity:19,closes_at:'2027-01-24T04:00:00Z',rules:'preview',archived:false,full:false,registration_open:false,
     schedule_public:endpoint==='released',matches:[{code:'DEMO-1',round:'第一轮',team_a_name:'合成青龙队',
      team_b_name:'合成白虎队',scheduled_at:'2027-01-25T12:00:00Z',best_of:3,referee_name:'合成裁判'}]},
     headers:{'access-control-allow-origin':'https://pkc.example.invalid'}});
   }
   if(url.hostname!=='pkc.example.invalid')return route.abort();
   const file={'/season2027/registration':'/season2027/registration.html','/schedule':'/season2027/schedule.html','/rules':'/season2027/rules.html'}[url.pathname]||url.pathname;
   try{
    return await route.fulfill({body:await readFile(path.resolve('site','.'+file)),contentType:mime[path.extname(file)]});
   }catch{return route.fulfill({status:404});}
  });
  const page=await ctx.newPage();
  const noOverflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto('https://pkc.example.invalid/season2027/registration');
  await page.getByText('暂时无法核实报名状态',{exact:true}).waitFor();
  await noOverflow();
  // The original homepage uses a subtle square grid over its hero. The public season mast
  // reuses that design with a 34px grid over the 118deg mast gradient (pkc-header.css).
  const heroBackground=await page.locator('.hero').evaluate(e=>{const s=getComputedStyle(e);return {image:s.backgroundImage,size:s.backgroundSize}});
  assert(heroBackground.image.includes('linear-gradient(90deg, rgba(255, 255, 255, 0.05) 1px, rgba(0, 0, 0, 0) 1px)'),'vertical grid layer missing');
  assert(heroBackground.image.includes('linear-gradient(rgba(255, 255, 255, 0.035) 1px, rgba(0, 0, 0, 0) 1px)'),'horizontal grid layer missing');
  assert(heroBackground.image.endsWith('linear-gradient(118deg, rgb(17, 30, 50), rgb(28, 60, 103))'),'mast gradient layer missing');
  assert.equal(heroBackground.size,'34px 34px, 34px 34px, auto');
  await page.screenshot({path:path.join(output,'registration-'+width+'.png'),fullPage:true});
  endpoint='draft';
  await page.goto('https://pkc.example.invalid/schedule');
  await page.getByText(/待公布/).first().waitFor();
  assert.equal(await page.getByText(/合成青龙队/).count(),0);
  endpoint='released';
  await page.reload();
  await page.getByText('第一轮 · 合成青龙队 vs 合成白虎队',{exact:true}).waitFor();
  await noOverflow();
  await page.screenshot({path:path.join(output,'schedule-demo-'+width+'.png'),fullPage:true});
  await page.goto('https://pkc.example.invalid/rules');
  await page.getByRole('heading',{name:'赛事规程',exact:true}).waitFor();
  assert.equal(await page.locator('#rules-body table').count(),8);
  assert.equal(await page.locator('#rules-body [id^="rule-"]').count(),314);
  assert.equal(await page.locator('.rules-index a[href^="#rule-"]').count(),0);
  assert.equal(await page.locator('#rules-directory').evaluate(node=>node.open),width===1280);
  if(width===390)await page.getByText('规程目录',{exact:true}).click();
  await page.getByLabel('按条号或关键词查找').fill('3.6.5');
  await page.locator('#rules-results a[href="#rule-3.6.5"]').click();
  await page.waitForURL(url=>url.hash==='#rule-3.6.5');
  assert.equal(new URL(page.url()).hash,'#rule-3.6.5');
  await page.waitForFunction(()=>document.querySelector('.rules-index a[aria-current="location"]')?.hash==='#section-3.6');
  await noOverflow();
  await page.goto('https://pkc.example.invalid/rules#rule-2.1.4');
  await page.waitForFunction(()=>document.getElementById('rule-2.1.4')!==null);
  await page.goto('https://pkc.example.invalid/rules');
  await page.screenshot({path:path.join(output,'rules-'+width+'.png'),fullPage:false});
  await ctx.close();
 }
 console.log('Edge: 390/1280 registration, masthead, closed fallback, draft gate and released schedule passed. Screenshots: '+output);
}finally{await browser.close();}

