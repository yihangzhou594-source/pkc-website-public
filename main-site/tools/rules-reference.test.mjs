import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
const html=await readFile(new URL('../site/season2027/rules.html',import.meta.url),'utf8');
const raw=await readFile(new URL('../site/season2027/rules-en.js',import.meta.url),'utf8');
const reference=(await import('data:text/javascript;base64,'+Buffer.from(raw).toString('base64'))).default;
const article=html.split(/<article\b[^>]+id="rules-body"[^>]*>/)[1].split('</article>')[0];
const blocks=[...article.matchAll(/<(h2|h3|p|th|td)\b([^>]*)>([\s\S]*?)<\/\1>/g)].map(([,tag,attrs,inner])=>[tag,/\bid="([^"]+)"/.exec(attrs)?.[1]||'',inner.replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')]);
test('Every public Chinese rules block has a matching English reference',()=>{
 assert.equal(blocks.length,804);assert.equal(reference.length,804);
 assert.equal(blocks.filter(row=>row[1].startsWith('rule-')).length,314);
 assert.equal([...article.matchAll(/<table>/g)].length,8);
 for(const [i,row] of reference.entries()){
  assert.deepEqual(row.slice(0,3),blocks[i],'source mismatch '+i);
  assert.equal(typeof row[3],'string');assert.ok(row[3].trim(),'missing translation '+i);
  assert.ok(!/[\u3400-\u9fff]/.test(row[3]),'untranslated Chinese '+i);
  if(row[1].startsWith('rule-'))assert.ok(row[3].startsWith(row[1].slice(5)+' '),'clause number '+i);
 }
 assert.ok(!html.includes('阅读专项修正公告')&&!html.includes('往届赛况与规程'));
 assert.ok(!html.includes('实施前检查')&&!html.includes('amendment-120')&&!html.includes('双弃权和续赛不等同普通完赛'));
 assert.ok(!raw.includes('实施前检查')&&!raw.includes('amendment-120')&&!/Pre-implementation check/i.test(raw));
});
test('Each English block preserves the exact decimal clause/section references',()=>{
 const refs=text=>[...text.matchAll(/(?<!\d)\d+\.\d+(?:\.\d+)?(?!\d)/g)].map(m=>m[0]).sort();
 for(const [i,[,id,zh,en]] of reference.entries())assert.deepEqual(refs(en),refs(zh),'reference mismatch '+i+' '+id);
});
