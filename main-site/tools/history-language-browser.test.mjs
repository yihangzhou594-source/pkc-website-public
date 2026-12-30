import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve('main-site/site'),origin='https://pkc.example.invalid';
const routes={'/history':'season2027/history.html','/season2027/history':'season2027/history.html','/history/2026-autumn':'season2027/autumn-2026.html'};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1440]){
  const c=await browser.newContext({viewport:{width,height:850},locale:'zh-HK'});
  await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==origin||r.request().method()!=='GET')return r.abort();const f=path.resolve(root,routes[u.pathname]||u.pathname.slice(1));if(!f.startsWith(root+path.sep))return r.abort();try{return r.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return r.fulfill({status:404});}});
  const page=await c.newPage();
  for(const route of ['/history','/season2027/history']){
   await page.goto(origin+route+'?lang=en');
   await page.getByRole('heading',{name:'Past Seasons',exact:true}).waitFor({timeout:5000});
   assert.ok((await page.title()).startsWith('Past Seasons'));
   assert.deepEqual(await page.locator('main article h2').allTextContents(),['Autumn 2026','Spring 2026','Autumn 2025']);
   assert.deepEqual(await page.locator('main article a').allTextContents(),['View Autumn 2026 archive','View Spring 2026 archive','View Autumn 2025 archive']);
   assert.ok((await page.locator('footer').innerText()).includes('Official website'));
   assert.ok((await page.locator('main').innerText()).includes('香港狠队'),'registered team name is unchanged');
   const links=await page.locator('main article a').evaluateAll(es=>es.map(e=>new URL(e.href).pathname));
   assert.deepEqual(links,['/history/2026-autumn','/history/2026-spring','/history/2025-autumn']);
   await page.locator('header .language-switch').click();await page.getByRole('heading',{name:'往届赛况',exact:true}).waitFor();
   assert.deepEqual(await page.locator('main article h2').allTextContents(),['2026 秋季赛','2026 春季赛','2025 秋季赛']);
   await page.locator('header .language-switch').click();await page.getByRole('heading',{name:'Past Seasons',exact:true}).waitFor();
  }
  await page.locator('main article a').first().click();await page.getByRole('heading',{name:"Pokfulam King's Cup · Autumn 2026"}).waitFor();
  const rows=await page.locator('tbody tr').count();assert.equal(rows,120);assert.equal(await page.locator('thead th').first().innerText(),'Match');
  const enRows=await page.locator('tbody td').allTextContents();
  assert.ok(enRows.includes('Confirmed')&&enRows.includes('Both teams ruled to have lost')&&enRows.includes('香港狠队'));
  const matchCodes=await page.locator('tbody tr').evaluateAll(rs=>rs.map(r=>r.dataset.matchCode));
  assert.equal(new Set(matchCodes).size,120);
  assert.equal(await page.locator('tr[data-match-code=GF] td').nth(3).innerText(),'0 : 4');
  assert.equal(await page.locator('tr[data-match-code=LBF] td').nth(3).innerText(),'4 : 1');
  assert.ok(!enRows.some(x=>x.includes('nb24ulp')||x==='Team name not recorded'));
  await page.locator('header .language-switch').click();await page.getByRole('heading',{name:'2026 薄扶林王者杯秋季赛'}).waitFor();
  assert.equal(await page.locator('tbody tr').count(),rows);
  assert.equal(await page.locator('thead th').first().innerText(),'场次');
  assert.deepEqual(await page.locator('tbody tr').evaluateAll(rs=>rs.map(r=>r.dataset.matchCode)),matchCodes,'match identifiers preserved');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await c.close();
 }
 console.log('History index + autumn archive: English/Chinese, links, original team names and match identifiers preserved at two widths.');
}finally{await browser.close();}
