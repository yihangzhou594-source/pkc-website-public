// playwright: local synthetic DOM only; optional guide screenshots.
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser-test-fixture.mjs';
const html=await readFile(new URL('../PKC赛后数据图生成器.html',import.meta.url),'utf8');
const data=await readFile(new URL('../assets/pkc-data.js',import.meta.url),'utf8');
const season=await readFile(new URL('../assets/pkc-season.js',import.meta.url),'utf8');
const css=[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m=>m[1]).join('\n');
const part=(source,start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const matchFunctions=part(data,'function unsupportedManagedSeries','async function prepareNextBpGame')+part(data,'function renderGameBar','/** 队伍下拉');
const browser=await launchBrowser();
try{
 const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});await page.route('**/*',r=>r.abort());
 await page.setContent('<style>body{margin:0}'+css+' .tbl-wrap{width:330px}.g td{height:36px;min-width:100px}</style><select id="selMatch"></select><button id="btnMatchData"></button><details><summary>Manage</summary><button id="btnClearMatch">Clear</button></details><div id="gameBar"></div><button id="btnSwapTop">Swap</button><span id="gameHint"></span><div id="matchWarn"></div><div id="matchReadonlyNotice" hidden></div><section id="panel-data"><div class="match-form"><input id="score" value="10"><select id="independent" disabled><option>Test</option></select></div><div id="importCard">Import</div><button id="btnHeroLanes">lanes</button><button id="btnLanes">lanes</button><div id="tables" class="tbl-wrap"><table class="g"><thead><tr><th>Lane</th><th>Metrics</th><th>Metrics</th><th>Metrics</th><th>Metrics</th><th>Metrics</th></tr></thead><tbody><tr><td class="pos">Top</td><td><input value="7"></td><td>0</td><td>0</td><td>0</td><td>0</td></tr></tbody></table></div><button id="export">Export</button></section>');
 await page.addScriptTag({content:`
  const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],esc=s=>String(s).replace(/[<&"]/g,'');
  let lang='zh';window.pkcLanguage={get:()=>lang};
  const fixture={match_id:'m1',action:'publish',code:'M1',best_of:3,scheduled_at:new Date().toISOString(),left_id:'a',right_id:'b',frozen:false};
  const series={id:'2027-spring',oaSchedule:{source:'pkc-oa-live-sync-v1',fixtures:[fixture],participation_checked_at:new Date().toISOString()},games:[{matchKey:'oa:m1',label:'Game 1',ourId:'a',oppId:'b'},{matchKey:'oa:m1',label:'Game 2',ourId:'b',oppId:'a'}],current:1};
  const localFixture={key:'local-inferred',round:'local',a:'a',b:'b',code:'Local match'};const BK_ORDER=['local'],BK_ROUNDS={local:{name:'Local'}};const bkTree=()=>({list:[localFixture],map:{'local-inferred':localFixture}});
  let publishCalls=0,saveCalls=0;window.calls=()=>({publishCalls,saveCalls});
  const S={series,get game(){return series.games[series.current]}},bkTeamName=id=>id,matchHasData=()=>true,toast=()=>{},renderGameForm=()=>{},renderTables=()=>{},renderPreview=()=>{},renderMgInfo=()=>{},publishContext=()=>{publishCalls++},scheduleSave=()=>{saveCalls++},switchTab=()=>{},newGame=(label,matchKey)=>({label,matchKey});
  ${matchFunctions}
  window.fixture=fixture;window.series=series;window.update=renderGameBar;window.setLanguage=v=>{lang=v;document.dispatchEvent(new Event('pkc:language'));};window.openMatch=openMatch;renderGameBar();`});
 assert.equal(await page.locator('#btnMatchData').isVisible(),false);
 assert.equal(await page.locator('#score').isEnabled(),true);
 await page.evaluate(()=>{series.current=0;update()});
 assert.equal(await page.locator('#btnMatchData').isVisible(),true);
 await page.evaluate(()=>{fixture.frozen=true;update()});
 assert.equal(await page.locator('#matchReadonlyNotice').isVisible(),true);
 assert.equal(await page.locator('#score').isDisabled(),true);
 assert.equal(await page.locator('#tables input').isDisabled(),true);
 assert.equal(await page.locator('#btnSwapTop').isDisabled(),true);
 assert.equal(await page.locator('#importCard').isVisible(),false);
 assert.equal(await page.locator('#btnDeleteGame').count(),0);
 assert.equal(await page.locator('#gameBar button').last().isDisabled(),true);
 assert.equal(await page.locator('#export').isEnabled(),true);
 assert.equal(await page.locator('#btnMatchData').isEnabled(),true);
 if(process.env.PKC_GUIDE_SCREENSHOTS)await page.screenshot({path:path.join(process.env.PKC_GUIDE_SCREENSHOTS,'01_历史场次仅查看_合成界面.png')});
 await page.evaluate(()=>openMatch('oa:m1'));
 assert.equal(await page.locator('#btnMatchData').isVisible(),false);
 assert.equal(await page.evaluate(()=>series.games.length),2);
 await page.evaluate(()=>setLanguage('en'));
 assert.match(await page.locator('#matchReadonlyNotice').innerText(),/awaiting organizer review/);
 await page.evaluate(()=>{fixture.frozen=false;series.oaSchedule.participation_checked_at=new Date(Date.now()-660000).toISOString();update()});
 assert.equal(await page.locator('#score').isDisabled(),true);
 await page.evaluate(()=>{series.oaSchedule.participation_checked_at=new Date().toISOString();update()});
 assert.equal(await page.locator('#score').isEnabled(),true);
 assert.equal(await page.locator('#independent').isDisabled(),true);
 assert.equal(await page.locator('#importCard').isVisible(),true);
 assert.equal(await page.locator('#gameBar button').last().isEnabled(),true);
 // A withdrawn/missing fixture is historical only, including after the schedule itself disappears.
 await page.evaluate(()=>{fixture.action='withdraw';update()});
 assert.equal(await page.locator('#score').isDisabled(),true);
 assert.equal(await page.locator('#selMatch').inputValue(),'oa:m1');
 await page.evaluate(()=>openMatch('oa:m1'));
 assert.equal(await page.evaluate(()=>series.games.length),2);
 assert.equal(await page.locator('#export').isEnabled(),true);
 await page.evaluate(()=>{window.savedSchedule=series.oaSchedule;delete series.oaSchedule;update()});
 assert.equal(await page.locator('#score').isDisabled(),true);
 assert.equal(await page.locator('#selMatch').inputValue(),'oa:m1');
 await page.evaluate(()=>{series.oaSchedule=savedSchedule;fixture.action='publish';series.oaSchedule.participation_checked_at=new Date(Date.now()-598000).toISOString();update()});
 assert.equal(await page.locator('#score').isEnabled(),true);
 await page.waitForFunction(()=>document.querySelector('#score').disabled);
 assert.equal(await page.locator('#gameBar button').last().isDisabled(),true);
 await page.evaluate(()=>{series.oaSchedule.participation_checked_at=new Date().toISOString();document.dispatchEvent(new Event('visibilitychange'))});
 assert.equal(await page.locator('#score').isEnabled(),true);
 // Known OA marker in an unsupported future season: no local bracket inference,
 // no global context/save on historical navigation, but existing games remain browsable.
 await page.evaluate(()=>{series.id='2027-autumn';update()});
 assert.match(await page.locator('#matchReadonlyNotice').innerText(),/not active/);
 assert.equal(await page.locator('#score').isDisabled(),true);
 assert.equal(await page.locator('#btnSwapTop').isDisabled(),true);
 assert.equal(await page.locator('#gameBar button').last().isDisabled(),true);
 assert.equal(await page.locator('#btnDeleteGame').count(),0);
 assert.equal(await page.locator('#selMatch').inputValue(),'oa:m1');
 assert.equal(await page.locator('#selMatch option[value="local-inferred"]').count(),0);
 assert.equal(await page.locator('#export').isEnabled(),true);
 const beforeNav=await page.evaluate(()=>calls());
 await page.evaluate(()=>openMatch('oa:m1'));
 assert.deepEqual(await page.evaluate(()=>calls()),beforeNav);
 assert.equal(await page.evaluate(()=>series.games.length),2);
 // Unrecognized OA schema also fails closed even in the legacy year.
 await page.evaluate(()=>{series.id='2027-spring';series.oaSchedule.source='pkc-oa-live-sync-v2';update()});
 assert.equal(await page.locator('#score').isDisabled(),true);
 assert.equal(await page.locator('#selMatch option[value="local-inferred"]').count(),0);
 await page.evaluate(()=>{series.oaSchedule.source='pkc-oa-live-sync-v1';update()});
 assert.equal(await page.locator('#score').isEnabled(),true);
 // Genuine unmanaged local historical series has no authority marker.
 await page.evaluate(()=>{series.id='local-demo';delete series.oaSchedule;series.games[series.current].matchKey='';update()});
 assert.equal(await page.locator('#selMatch option[value="local-inferred"]').count(),1);
 assert.equal(await page.locator('#score').isEnabled(),true);
 assert.equal(await page.locator('#gameBar button').last().isEnabled(),true);
 const before=await page.locator('td.pos').boundingBox();await page.locator('.tbl-wrap').evaluate(e=>{e.scrollLeft=250});const after=await page.locator('td.pos').boundingBox();assert.equal(after.x,before.x);

 await page.goto('about:blank');await page.setContent('<select id="seasonSeries"><option value="demo">demo</option></select><select id="seasonStage"></select><select id="seasonLeft"></select><select id="seasonRight"></select><div id="seasonStatus" role="status"></div><button id="btnSeasonZip">download</button><button id="btnSeasonText">copy</button><button data-download="overview">one</button>');
 const readFunctions=part(season,'function exportReady','function blobOf')+part(season,'async function copySummary','async function init');
 await page.addScriptTag({content:`
   const $=id=>document.getElementById(id);let insights=null,requestVersion=0,readyVersion=-1,exporting=false;const library={currentId:'demo'};
   let resolveFetch, rejectFetch;window.fetch=()=>new Promise((res,rej)=>{resolveFetch=res;rejectFetch=rej});
   const renderTeamOptions=()=>{},drawAll=()=>{},pctText=v=>v;
   ${readFunctions}
   window.refresh=refresh;window.success=()=>resolveFetch({ok:true,json:async()=>({meta:{seriesName:'Synthetic',officialMatches:1},dataQuality:{validGames:1},teams:[],heroes:[]})});window.fail=()=>rejectFetch(Error('network'));
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('denied')}}});window.copySummary=copySummary;refreshExportControls();`});
 assert.equal(await page.locator('#btnSeasonZip').isDisabled(),true);
 await page.evaluate(()=>{window.pending=refresh();success()});await page.evaluate(()=>pending);
 assert.equal(await page.locator('#btnSeasonZip').isEnabled(),true);
 await page.evaluate(()=>{window.pending=refresh()});
 assert.equal(await page.locator('#btnSeasonZip').isDisabled(),true);assert.match(await page.locator('#seasonStatus').innerText(),/上次结果/);
 if(process.env.PKC_GUIDE_SCREENSHOTS)await page.screenshot({path:path.join(process.env.PKC_GUIDE_SCREENSHOTS,'02_旧图表待刷新_导出暂停_合成界面.png')});
 await page.evaluate(()=>fail());await page.evaluate(()=>pending);
 assert.equal(await page.locator('#btnSeasonText').isDisabled(),true);assert.equal(await page.locator('#seasonStatus').getAttribute('role'),'alert');
 await page.evaluate(()=>{window.pending=refresh();success()});await page.evaluate(()=>pending);
 assert.equal(await page.locator('#btnSeasonText').isEnabled(),true);
 await page.evaluate(()=>copySummary());assert.match(await page.locator('#seasonStatus').innerText(),/复制未完成/);
 console.log('PASS Live exact UI functions: freeze/expired read-only, historical latest navigation, writable recovery, preserved independent disabled control, sticky lane, stale export denied and retry/copy failure on synthetic Edge DOM.');
}finally{await browser.close();}