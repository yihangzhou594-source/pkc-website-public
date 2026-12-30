import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser-test-fixture.mjs';
const html=await readFile(new URL('../PKC赛后数据图生成器.html',import.meta.url),'utf8');
const core=await readFile(new URL('../assets/pkc-core.js',import.meta.url),'utf8');
const styles=[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(x=>x[1]).join('\n');
const feedback=core.slice(core.indexOf('function toast(msg'),core.indexOf('/* ============================================================',core.indexOf('function toast(msg')));
assert(feedback.includes('function status('));
const browser=await launchBrowser();
try {
 const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 await page.route('**/*',r=>r.abort());
 // Isolated DOM fixture uses the exact shipping JS and inline CSS without unrelated
 // Live data loading, server writes or external network.
 await page.setContent('<style>'+styles+'</style><main><button id="action">Trigger</button><span class="hint" id="status" role="status"></span></main><div class="toast" id="toast"></div>');
 await page.addScriptTag({content:'const $=s=>document.querySelector(s);'+feedback});
 await page.locator('#action').focus();
 await page.evaluate(()=>{status('正在保存…',false,'working');toast('保存失败：请重新核对并重试');});
 assert.equal(await page.locator('#status').getAttribute('role'),'status');
 assert.equal(await page.locator('#status').getAttribute('data-state'),'working');
 assert.equal(await page.locator('#toast [role=alert]').innerText(),'保存失败：请重新核对并重试');
 await page.waitForTimeout(2800);assert(await page.locator('#toast').isVisible());
 for(const width of [390,768,1440]){
  await page.setViewportSize({width,height:844});
  const box=await page.locator('#toast').boundingBox();
  assert(box.x>=0&&box.x+box.width<=width+1&&box.y>=0&&box.y+box.height<=844);
 }
 await page.getByRole('button',{name:'关闭'}).focus();
 await page.keyboard.press('Enter');
 assert.equal(await page.locator('#toast').isVisible(),false);
 assert.equal(await page.locator('#action').evaluate(el=>document.activeElement===el),true);
 await page.evaluate(()=>{status('保存完成',false,'ready');toast('已保存');});
 assert.equal(await page.locator('#toast [role=status]').innerText(),'已保存');
 await page.evaluate(()=>status('网络错误，请重新连接',true));
 assert.equal(await page.locator('#status').getAttribute('role'),'alert');
 assert.equal(await page.locator('#status').getAttribute('aria-live'),'assertive');
 console.log('Edge shared Live exact status component: wait, persistent error, keyboard dismiss/focus restore, success, 390/768/1440 passed.');
}finally{await browser.close();}
