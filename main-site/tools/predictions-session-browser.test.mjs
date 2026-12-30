import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const base='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',key='sb-example-project-auth-token';
const user={id:'00000000-0000-4000-8000-000000000002',is_anonymous:false};
const token='synthetic.vote.token';
const match={match_id:'synthetic-match',match_version:1,release_revision:1,code:'TEST-01',round:'第一轮',team_a_name:'合成甲队',team_b_name:'合成乙队',scheduled_at:new Date(Date.now()+3600000).toISOString(),best_of:3,status:'open'};
const event={id:'2027-spring',schedule_public:true,archived:false,server_time:new Date().toISOString(),matches:[match]};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.addInitScript(()=>{window.qaGuestFlash=false;const inspect=()=>{const e=document.querySelector('[data-prediction-login]');if(e&&(!e.hidden))window.qaGuestFlash=true;};new MutationObserver(inspect).observe(document,{subtree:true,childList:true,attributes:true});document.addEventListener('DOMContentLoaded',inspect);});
 await context.addInitScript(([k,u,t])=>{if(!localStorage.getItem('qa-pred-init')){localStorage.setItem(k,JSON.stringify({access_token:t,refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user:u}));localStorage.setItem('qa-pred-init','1');}},[key,user,token]);
 let voteMode="success",votes=0,mine=0,chartCalls=0,boardCalls=0,releaseOldBoard=null,boardMode=false,failMine=false,failPublic=false;
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===oa){
   const headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'content-type,authorization','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(url.pathname.endsWith('/chart')){chartCalls++;return route.fulfill({headers,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4l0AAAAASUVORK5CYII=','base64')});}
   if(url.pathname.endsWith('/public'))return failPublic?route.fulfill({status:503,headers,json:{}}):route.fulfill({headers,json:{...event,server_time:new Date().toISOString()}});
   if(url.pathname.endsWith('/leaderboard')){
    if(!boardMode)return route.fulfill({headers,json:{entries:[]}});
    const call=++boardCalls;
    if(call===1){await new Promise(resolve=>{releaseOldBoard=resolve;});return route.fulfill({headers,json:{entries:[{rank:1,code:'OLD',points:99,exact:1,correct:1}]}});}
    return route.fulfill({headers,json:{entries:[{rank:1,code:'CURRENT',points:1,exact:0,correct:1}]}});
   }
   if(url.pathname.endsWith('/mine')){mine++;assert.equal(req.headers()['authorization'],'Bearer '+token);return failMine?route.fulfill({status:503,headers,json:{}}):route.fulfill({headers,json:{predictions:[],summary:{points:12,rank:2}}});}
   if(url.pathname.endsWith('/vote')){votes++;assert.equal(req.headers()['authorization'],'Bearer '+token);const p=req.postDataJSON();assert.equal(p.match_id,match.match_id);assert.equal(p.winner,'a');await new Promise(r=>setTimeout(r,650));if(voteMode==='error')return route.fulfill({status:503,headers,json:{}});return route.fulfill({headers,json:{prediction:{...match,winner:'a',score_a:null,score_b:null}}});}
  }
  if(url.origin!==base||req.method()!=='GET')return route.abort();
  const pathname=url.pathname==='/predictions'?'/season2027/predictions.html':['/data','/season2027/data'].includes(url.pathname)?'/season2027/data.html':url.pathname;
  const publicRoot=path.resolve(process.env.PKC_CANDIDATE_PUBLIC||'site');const f=path.resolve(publicRoot,'.'+pathname);if(!f.startsWith(publicRoot+path.sep))return route.abort();
  try{return route.fulfill({body:await readFile(f),contentType:mime[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/predictions');await page.locator('.prediction-form').waitFor({timeout:8000});assert.equal(await page.locator('.prediction-form').count(),1);
 assert.equal(await page.evaluate(()=>window.qaGuestFlash),false,'existing signed-in user must never see guest UI during initial navigation');
 const controls=page.locator('.prediction-form select');
 await controls.nth(0).selectOption('score');await controls.nth(1).selectOption('a');await controls.nth(2).selectOption('2:1');
 await page.locator('header .language-switch').click();await page.getByRole('button',{name:'Submit prediction',exact:true}).waitFor();
 assert.equal(await controls.nth(0).inputValue(),'score','language change must preserve unsent prediction type');
 assert.equal(await controls.nth(1).inputValue(),'a','language change must preserve unsent winner');
 assert.equal(await controls.nth(2).inputValue(),'2:1','language change must preserve unsent score');
 assert.equal(votes,0);
 await page.locator('header .language-switch').click();await page.getByRole('button',{name:'提交竞猜',exact:true}).waitFor();
 await controls.nth(0).selectOption('winner');await page.getByRole('button',{name:'提交竞猜',exact:true}).click();
 await page.locator('[data-feedback=pending]').filter({hasText:'正在提交'}).waitFor();
 await page.getByText(/已保存/).waitFor({timeout:8000});assert.equal(votes,1);
 assert.equal(await page.locator('.prediction-form + .prediction-feedback').getAttribute('data-feedback'),'success');
 voteMode='error';await page.getByRole('button',{name:'更新竞猜',exact:true}).click();
 await page.locator('.prediction-feedback[role=alert]').filter({hasText:'未收到提交回执'}).waitFor();
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:844});
  assert(await page.locator('.prediction-feedback[role=alert]').isVisible());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 await page.waitForTimeout(2600);assert(await page.locator('.prediction-feedback[role=alert]').isVisible());
 voteMode='success';await page.getByRole('button',{name:'更新竞猜',exact:true}).click();
 await page.getByText(/已保存/).waitFor({timeout:8000});assert.equal(votes,3);
 await page.locator('header .language-switch').click();await page.getByRole('button',{name:'Submit prediction',exact:true}).waitFor({timeout:8000});assert.equal(await page.locator('.prediction-form').count(),1,'language change must not duplicate match cards');
 // Distinct language refreshes must not let the older leaderboard response overwrite the latest.
 boardMode=true;
 await page.locator('header .language-switch').click();
 await page.waitForFunction(()=>document.querySelector('.prediction-form'));
 for(let n=0;n<80&&!releaseOldBoard;n++)await new Promise(r=>setTimeout(r,25));
 assert(releaseOldBoard,'first leaderboard request reached fixture');
 await page.locator('header .language-switch').click();
 await page.getByText(/CURRENT/).waitFor();
 releaseOldBoard();await page.waitForTimeout(150);
 assert.equal(await page.getByText(/OLD/).count(),0,'stale leaderboard response must be ignored');
 boardMode=false;
 // Kickoff must update the visible timeline without another navigation or any vote.
 const near={...match,match_id:'synthetic-near',code:'TEST-02',scheduled_at:new Date(Date.now()+4500).toISOString(),team_a_name:'长'.repeat(80)};
 event.matches=[near,match];
 await page.reload();await page.locator('.prediction-form').first().waitFor();
 assert.equal(await page.locator('.next-match').count(),1);
 assert.equal(await page.locator('.is-next h3').first().textContent(),near.team_a_name+' vs '+near.team_b_name);
 await page.locator('.prediction-form').nth(1).locator('select').nth(1).selectOption('a');
 for(const width of [390,768,1280,1440]){
  await page.setViewportSize({width,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'long team name overflow at '+width);
 }
 await page.waitForFunction(()=>document.querySelector('.prediction-form button')?.disabled,{},{timeout:8000});
 assert.equal(await page.locator('.is-next h3').textContent(),match.team_a_name+' vs '+match.team_b_name);
 assert.equal(await page.locator('.prediction-form').nth(1).locator('select').nth(1).inputValue(),'a','other match selection must survive cutoff');
 assert.equal(votes,3);
 // A personal-data outage does not mean the signed-in user has logged out.
 failMine=true;await page.locator('header .language-switch').click();
 await page.waitForFunction(()=>document.querySelector('[data-spring-predictions]')?.dataset.personalState==='done');
 assert.equal(await page.locator('[data-prediction-login]').isVisible(),false,'a transient personal prediction API outage must not ask for sign-in');
 assert.equal(await page.locator('.prediction-form').count(),0);
 assert.equal(await page.locator('[data-prediction-summary]').isVisible(),false);
 failMine=false;await page.locator('header .language-switch').click();
 await page.locator('[data-prediction-summary]').getByText(/12/).waitFor();
 failPublic=true;await page.locator('header .language-switch').click();
 await page.waitForFunction(()=>document.querySelector('[data-spring-predictions]')?.dataset.personalState==='done');
 assert.equal(await page.locator('[data-prediction-summary]').isVisible(),false,'failed public schedule refresh must not retain stale private summary');
 failPublic=false;
 await page.evaluate(k=>{localStorage.removeItem(k);dispatchEvent(new StorageEvent('storage',{key:k,newValue:null}));},key);
 await page.waitForFunction(()=>document.querySelectorAll('.prediction-form').length===0);
 await page.locator('[data-prediction-login]').waitFor();
 assert(await page.locator('[data-prediction-login]').evaluate(el=>el.getBoundingClientRect().top<document.querySelector('[data-spring-predictions]').getBoundingClientRect().top),'guest sign-in entry is ahead of the match timeline');
 assert.equal(await page.locator('[data-prediction-login] a').getAttribute('href'),'/login');
 assert.equal(votes,3);assert(mine>=1);assert.deepEqual(errors,[]);
 // Public match data is accessible without a login, and inherits the shared language.
 event.matches=[{...match,status:'settled',charts:[1,2].map(n=>({game_id:'game'+n,revision:1,url:oa+'/api/predictions/chart?match_id='+match.match_id+'&game_id=game'+n+'&revision=1'}))}];
 await page.evaluate(()=>{window.pkcLanguage.set('en');});
 await page.goto(base+'/season2027/data');
 await page.getByRole('heading',{name:'Match Statistics',exact:true}).waitFor({timeout:5000});
 await page.locator('[data-spring-charts] ol li').first().waitFor();assert.equal(await page.locator('[data-spring-charts] ol li').count(),1);
 assert((await page.locator('[data-spring-charts] [role=status]').textContent()).includes('Charts published'));
 assert.equal(chartCalls,0,'initial data page makes no chart requests');
 await page.getByText('View chart 1',{exact:true}).click();
 assert((await page.locator('[data-spring-charts] img').getAttribute('alt')).endsWith('match chart'));
 await page.waitForFunction(()=>document.querySelector('[data-spring-charts] img')?.naturalWidth>0);
 assert.equal(chartCalls,1);
 await page.getByText('View chart 2',{exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-spring-charts] img').length===2&&[...document.querySelectorAll('[data-spring-charts] img')].every(img=>img.naturalWidth>0));
 assert.equal(chartCalls,2);
 for(const width of [390,768,1041,1100,1201,1240,1280,1440]){
  await page.setViewportSize({width,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'data page overflow '+width);
  const separated=await page.evaluate(()=>{const nav=document.querySelector('header.site-header > nav');if(getComputedStyle(nav).display==='none')return true;const brand=document.querySelector('header .brand').getBoundingClientRect(),links=nav.getBoundingClientRect(),actions=document.querySelector('header .header-actions').getBoundingClientRect();return brand.right<=links.left+1&&links.right<=actions.left+1;});
  if(!separated)console.log('header geometry',width,await page.evaluate(()=>Object.fromEntries(['header .brand','header.site-header > nav','header .header-actions'].map(sel=>{const r=document.querySelector(sel).getBoundingClientRect();return [sel,[r.left,r.right,r.width]]}))));assert(separated,'data header overlap at '+width);
 }
 assert.equal(await page.locator('header nav a[href="/data"]').textContent(),'Statistics');
 await page.locator('header .language-switch').click();
 await page.getByRole('heading',{name:'赛事数据',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('[data-spring-charts] [role=status]')?.textContent.includes('已发布'));
 assert.equal(new URL(page.url()).pathname,'/season2027/data');
 await page.locator('[data-spring-charts] ol li').first().waitFor();assert.equal(await page.locator('[data-spring-charts] ol li').count(),1);
 assert.equal(await page.locator('header nav a[href="/data"]').textContent(),'赛事数据');
 assert.deepEqual(errors,[]);
 console.log('Edge: authenticated free vote, unsent draft, language switch, stale leaderboard, automatic kickoff, long names at 4 widths, logout, and bilingual data chart page passed.');
 await context.close();
}finally{await browser.close();}
