import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
const base=new URL('../site/season2027/',import.meta.url);
const page=await readFile(new URL('autumn-2026.html',base),'utf8');
const {matches}=JSON.parse(await readFile(new URL('2026-autumn-matches.json',base),'utf8'));
const knockouts=matches.filter(m=>m.stage==='knockout');
const decode=s=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(([,key,value])=>[key,decode(value)]));
test('Autumn archive keeps all 120 original records and exactly 22 result cards',()=>{
 assert.equal(matches.length,120);assert.equal(matches.filter(m=>m.stage==='group').length,98);
 assert.equal(knockouts.length,22);
 const table=[...page.matchAll(/<tr data-match-code="([^"]+)">([\s\S]*?)<\/tr>/g)];
 assert.equal(table.length,120);
 for(const [i,[,code,body]] of table.entries()){
  const m=matches[i];assert.equal(code,m.code);
  const values=[...body.matchAll(/<td(?:\s[^>]*)?>([^<]*)<\/td>/g)].map(x=>decode(x[1]));
  assert.equal(values[1],m.teamA);assert.equal(values[2],m.teamB);
  if(m.score)assert.equal(values[3],m.score.join(' : '));
 }
 const cards=[...page.matchAll(/<li\s([^>]*data-bracket-code="[^"]+"[^>]*)>([\s\S]*?)<\/li>/g)];
 assert.equal(cards.length,22);assert.deepEqual(cards.map(([,a])=>attrs(a)['data-bracket-code']).sort(),knockouts.map(m=>m.code).sort());
 const byCode=new Map(knockouts.map(m=>[m.code,m]));
 let winnerPaths=0,loserPaths=0;
 for(const [,a,body] of cards){
  const attr=attrs(a),m=byCode.get(attr['data-bracket-code']);
  const teams=[...body.matchAll(/<div class="bracket-team([^"]*)" data-team="([^"]+)">([\s\S]*?)<\/div>/g)];
  assert.equal(teams.length,2);
  assert.equal(decode(teams[0][2]),m.teamA);assert.equal(decode(teams[1][2]),m.teamB);
  const high=m.score[0]>m.score[1]?0:1;
  for(const [i,team] of teams.entries()){
   assert.equal(team[1].includes('bracket-winner'),i===high);
   assert.equal(Number(/<strong class="bracket-score">(\d+)<\/strong>/.exec(team[3])[1]),m.score[i]);
  }
  for(const [type,team] of [['winner',decode(teams[high][2])],['loser',decode(teams[1-high][2])]]){
   const target=attr['data-'+type+'-next'];if(!target)continue;
   assert.ok(byCode.has(target));assert.ok([byCode.get(target).teamA,byCode.get(target).teamB].includes(team));
   assert.ok(body.includes('href="#bracket-'+target+'"'));
   if(type==='winner')winnerPaths++;else loserPaths++;
  }
 }
 assert.equal(winnerPaths,21);assert.equal(loserPaths,7);
 assert.ok(page.includes('href="/history" class="archive-back"')||page.includes('class="archive-back" href="/history"'));
 for(const old of ['原赛程页面','旧规程','原赛事统计及图表','下载完整赛况','Original schedule','Previous regulations','Match statistics and charts','Download complete results'])assert.ok(!page.includes(old),old);
});
