import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import worker,{aliases,prefix} from './pkc-public-html-worker.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');

const root=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'main-site/site');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
const assets={async fetch(req){
 const u=new URL(req.url),name=u.pathname.startsWith(prefix)?u.pathname+'.html':u.pathname;
 for(const target of [path.resolve(root,'.'+name),path.resolve(root,'.'+name.replace(prefix,'/'))]){
  if(!target.startsWith(root+path.sep))continue;
  try{return new Response(await readFile(target),{headers:{'Content-Type':mime[path.extname(target)]||'application/octet-stream'}});}catch{}
 }
 return new Response('',{status:404});
}};
const server=createServer(async(req,res)=>{
 try{
  const response=await worker.fetch(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:req.headers}),{ASSETS:assets});
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const width of [390,1440]){
  const context=await browser.newContext({locale:'en-US',viewport:{width,height:900}});
  // HTTP redirection stays on the loopback worker fixture. No production
  // hostname is ever visited, even during a redirect chain.
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/rules#rule-3.6.5');
  await page.getByRole('heading',{name:'Competition Rules',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,aliases['/rules']);
  assert.equal(new URL(page.url()).hash,'#rule-3.6.5');
  const article=page.locator('#rules-body');
  try{await page.waitForFunction(()=>document.querySelector('#rules-body')?.lang==='en',null,{timeout:5000});}catch(error){console.log(await page.evaluate(async()=>{try{const expected=(await import('/season2027/rules-en.js')).default,actual=[...document.querySelectorAll('#rules-body h2,#rules-body h3,#rules-body p,#rules-body th,#rules-body td')].map(n=>[n.tagName.toLowerCase(),n.id,n.textContent]);return {actual:actual.length,expected:expected.length,first:actual.findIndex((r,i)=>JSON.stringify(r)!==JSON.stringify(expected[i]?.slice(0,3))),note:document.querySelector('.rules-reference-note')?.textContent,examples:actual.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(expected[i]?.slice(0,3))).slice(0,2)}}catch(e){return {error:e.message}}}));throw error;}
  const snapshot=await article.evaluate(e=>({text:[...e.querySelectorAll('h2,h3,p,td,th')].map(x=>x.textContent),ids:[...e.querySelectorAll('[data-rule-anchor]')].map(x=>x.id)}));
  assert.equal(snapshot.text.length,804);
  assert.equal(snapshot.ids.filter(id=>id.startsWith('rule-')).length,314);
  assert.equal(snapshot.text.filter(x=>/[\u3400-\u9fff]/.test(x)).length,0);
  assert.equal(await article.locator('table').count(),8);
  assert.equal(await page.locator('#amendment-120').count(),0);
  assert.equal(await page.locator('.rules-index a[href="#amendment-120"]').count(),0);
  assert.ok(await page.locator('.rules-reference-note').isVisible());
  assert.equal(await page.getByRole('link',{name:'Read the amendment notice',exact:true}).count(),0);
  assert.equal(await page.getByRole('link',{name:'Past seasons and rules',exact:true}).count(),0);
  assert.equal(await page.locator('.rules-index a[href^="#rule-"]').count(),0);
  const englishLinks=await page.locator('.rules-index a').evaluateAll(els=>els.map(x=>[x.hash,x.textContent]));
  assert.ok(englishLinks.every(x=>!/[\u3400-\u9fff]/.test(x[1])));
  assert.deepEqual(await page.locator('.rules-actions a').evaluateAll(els=>els.map(x=>x.getAttribute('href'))),[
   '/season2027/documents/competition-rules.pdf','/season2027/documents/rules-amendments.pdf'
  ]);
  if(width===390)await page.locator('#rules-directory summary').click();
  const search=page.locator('#rules-search');await search.fill('rescheduling');
  await page.locator('#rules-results a').first().waitFor();
  assert.match(await page.locator('#rules-search-status').textContent(),/matches/);
  await search.fill('3.6.5');
  await page.locator('#rules-results a[href="#rule-3.6.5"]').click();
  const beforeHash=new URL(page.url()).hash;
  await page.locator('header .language-switch').click();
  await page.getByRole('heading',{name:'赛事规程',exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,beforeHash);
  assert.equal(await search.inputValue(),'3.6.5');
  assert.equal(await article.getAttribute('lang'),'zh-HK');
  assert.equal(await page.locator('.rules-reference-note').isVisible(),false);
  assert.equal(await page.getByText('实施前检查',{exact:true}).count(),0);
  assert.equal(await page.getByRole('link',{name:'阅读专项修正公告',exact:true}).count(),0);
  assert.equal(await page.getByRole('link',{name:'往届赛况与规程',exact:true}).count(),0);
  const zh=await article.evaluate(e=>[...e.querySelectorAll('[data-rule-anchor]')].map(x=>x.id));
  assert.deepEqual(zh,snapshot.ids);
  await page.locator('header .language-switch').click();
  await page.waitForFunction(()=>document.querySelector('#rules-body')?.lang==='en');
  assert.deepEqual(await article.evaluate(e=>[...e.querySelectorAll('h2,h3,p,td,th')].map(x=>x.textContent)),snapshot.text);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(errors.length,0,errors.join('\n'));
  console.log(width+'px: 804 segments, 314 clauses, eight tables, all anchors, English/Chinese, internal note absent and search passed via /rules.');
  await context.close();
 }
}finally{await browser.close();server.close();}
