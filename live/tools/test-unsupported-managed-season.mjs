import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {unsupportedOaManagedSeries} from '../lib/oa-participation.mjs';
import {publishedOaFixtures,listSettledMatches,buildSeasonInsights} from '../lib/season-insights.mjs';
import {buildGroupSchedule} from '../lib/group-schedule.mjs';
import {projectBpMatchData} from '../lib/bp-match-data.mjs';
import {gameLiveSelectionKey} from '../lib/game-live.mjs';
import {DirectorState} from '../cloudflare/director-state.mjs';
import {handleAnalytics} from '../cloudflare/analytics-api.mjs';
import {buildRemoteMatchContext} from '../lib/remote-match-data.mjs';
import {assertManagedMatchesUnchanged,assertUnsupportedManagedUnchanged,verifyManagedFixture,handleDataApi} from '../cloudflare/data-api.mjs';
const id='2027-autumn',key='oa:00000001-0000-4000-8000-000000000001';
const teams=[{id:'a',name:'Synthetic A',group:'A'},{id:'b',name:'Synthetic B',group:'A'}];
const fixture={match_id:key.slice(3),action:'publish',best_of:3,code:'M1',round:1,match_version:1,release_revision:1,scheduled_at:'2027-10-01T00:00:00.000Z',left_id:'a',right_id:'b',frozen:true};
const series={id,name:'Synthetic closed future',teams,oaSchedule:{source:'pkc-oa-live-sync-v1',fixtures:[fixture],participation_checked_at:new Date().toISOString()}};
const current={...series,id:'2027-spring'},local={id:'local',name:'Synthetic local',teams};
const games=[{id:'g',matchKey:key,ourId:'a',oppId:'b',result:'win'}];
const previous={games:{[id]:games,local:[{id:'l',result:'win'}]},bpGames:{future:{seriesId:id,result:'win'}}};
const changed=clone=>({...clone,games:{...clone.games,[id]:games.map(g=>({...g,result:'lose'}))}});
const library={currentId:id,series:[series,local]};
const bracket={draw:[{a:'a',b:'b'}],bestOf:{'R16-1':3},win:{'R16-1':'a'}};

test('future managed marker is never inferred as local schedule or official result',()=>{
 assert(unsupportedOaManagedSeries(series));assert(unsupportedOaManagedSeries({...current,oaSchedule:{source:'pkc-oa-live-sync-v2'}}));assert(!unsupportedOaManagedSeries(current));assert(!unsupportedOaManagedSeries(local));
 assert.deepEqual(publishedOaFixtures(series),[]);assert.deepEqual(publishedOaFixtures(current),[fixture]);assert.equal(publishedOaFixtures(local),null);
 assert.deepEqual(listSettledMatches(bracket,games,series),[]);
 assert.deepEqual(buildGroupSchedule({library,seriesId:id}).matches,[]);assert(buildGroupSchedule({library,seriesId:id}).unsupported);assert(buildGroupSchedule({library,seriesId:'local'}).matches.length>0);
 assert.deepEqual(buildRemoteMatchContext({library,matches:previous,bracket:{[id]:bracket}}).matches,[]);
 const stats=buildSeasonInsights({library,matches:previous,bracket:{[id]:bracket},seriesId:id});
 assert.deepEqual(stats.officialMatches,[]);assert.deepEqual(stats.settledMatches,[]);assert.equal(stats.meta.champion,'');assert(stats.warnings.some(w=>w.code==='unsupported_managed_season'));
});

test('unsupported raw changes, deletion, creation, BP and bracket fail closed; local edits remain',async()=>{
 assert.deepEqual(assertManagedMatchesUnchanged(library,previous,structuredClone(previous)),[]);
 const reordered={...previous,games:{...previous.games,[id]:[Object.fromEntries(Object.entries(games[0]).reverse())]}};
 assert.deepEqual(assertManagedMatchesUnchanged(library,previous,reordered),[]);
 await assert.rejects(verifyManagedFixture({},series,fixture,()=>{throw Error('must not send')}),/unsupported_managed_season/);
 for(const next of [changed(previous),{...previous,games:{local:previous.games.local}},{...previous,games:{...previous.games,[id]:[...games,{...games[0],id:'new'}]}},{...previous,bpGames:{}}])assert.throws(()=>assertManagedMatchesUnchanged(library,previous,next),/unsupported_managed_season/);
 assert.deepEqual(assertManagedMatchesUnchanged(library,previous,{...previous,games:{...previous.games,local:[{id:'l',result:'lose'}]}}),[]);
 assert.throws(()=>assertUnsupportedManagedUnchanged(library,{[id]:bracket},{},'bracket'),/unsupported_managed_season/);
 assert.doesNotThrow(()=>assertUnsupportedManagedUnchanged(library,{[id]:bracket},{[id]:bracket,local:{other:true}},'bracket'));
 assert.throws(()=>assertManagedMatchesUnchanged({series:[current]},{games:{'2027-spring':games}},{games:{'2027-spring':[]}}),/fixture_participation_frozen/);
});

test('actual data API preserves unsupported scope against raw/restore/context/remote writes',async()=>{
 const originalFetch=globalThis.fetch;const store={library:structuredClone(library),matches:structuredClone(previous),bracket:{[id]:bracket},context:{seriesId:'local',revision:0}};const writes=[],reads=[];let backup={key:'matches',data:changed(previous),revision:1};
 globalThis.fetch=async(url,opts={})=>{
  const u=new URL(url);assert.equal(u.origin,'https://synthetic.invalid');
  if(u.pathname.endsWith('/pkc_records')){const key=u.searchParams.get('key').slice(3);reads.push(key);return Response.json([{data:structuredClone(store[key]),revision:1}]);}
  if(u.pathname.endsWith('/pkc_backups'))return Response.json([{id:1,created_at:new Date().toISOString(),...backup}]);
  if(u.pathname.endsWith('/rpc/pkc_write_record')){const payload=JSON.parse(opts.body);writes.push(payload);store[payload.p_key]=payload.p_data;return Response.json({revision:2});}
  throw Error('unexpected synthetic route '+u.pathname);
 };
 const env={SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic'},send=(path,body,method='POST')=>handleDataApi(new Request('https://live.invalid'+path,{method,headers:{'Content-Type':'application/json','X-PKC-Base-Rev':'1'},body:JSON.stringify(body)}),env,{actor:'synthetic'});
 async function denied(path,body,method){const res=await send(path,body,method);assert.equal(res.status,409);assert.match((await res.json()).error,/unsupported_managed_season|managed_library_restore_requires_review/);}
 try{
  await denied('/api/store/matches',changed(store.matches));
  await denied('/api/store/restore',{key:'matches',name:'1',baseRev:'1'});
  reads.length=0;await denied('/api/store/bracket',{});assert.deepEqual(reads,['bracket','library']);
  backup={key:'bracket',data:{},revision:1};reads.length=0;await denied('/api/store/restore',{key:'bracket',name:'1',baseRev:'1'});assert.deepEqual(reads,['bracket','library']);
  await denied('/api/competition/context',{context:{seriesId:id,matchKey:key,gameId:'g',blueId:'a',redId:'b'},revision:0});
  store.context={seriesId:id,revision:0}; // simulate existing context, not a real activation
  await denied('/api/remote/match-data',{seriesId:id,matchKey:key,gameId:'g',activateOnly:true});
  store.context={seriesId:'local',revision:0};
  await denied('/api/store/library',{currentId:'local',series:[local]});assert.equal(writes.length,0);
  const save=await send('/api/store/library',{currentId:'local',series:[{id,name:'changed',teams:[]},{...local,name:'updated local'}]});assert.equal(save.status,200);assert.deepEqual(store.library.series[0],series);assert.equal(store.library.series[1].name,'updated local');
  reads.length=0;const bracketLocal=await send('/api/store/bracket',{...store.bracket,local:{title:'Local only'}});assert.equal(bracketLocal.status,200);assert.deepEqual(reads,['bracket','library']);
  const localEdit=await send('/api/store/matches',{...store.matches,games:{...store.matches.games,local:[{id:'l',result:'lose'}]}});assert.equal(localEdit.status,200);assert.deepEqual(store.matches.games[id],games);
 }finally{globalThis.fetch=originalFetch;}
});

test('actual browser helper unknown managed history is read-only, never inferred',async()=>{
 const data=await readFile(new URL('../assets/pkc-data.js',import.meta.url),'utf8');const from=data.indexOf('function unsupportedManagedSeries'),to=data.indexOf('function syncFrozenGameControls',from);assert(from>=0&&to>from);
 const ctx={S:{series:{...structuredClone(series),games,current:0},game:games[0]},document:{addEventListener(){}},window:{},bkTeamName:x=>x,bkTree:()=>({list:[{key:'local-inferred',a:'a',b:'b'}],map:{}})};
 const run=runInNewContext(data.slice(from,to)+'\n({oaPublishedMatchList,bkMatchList,currentMatchReadOnly})',ctx);
 assert.equal(run.oaPublishedMatchList().length,0);assert.equal(run.bkMatchList().length,1);assert.equal(run.bkMatchList()[0].key,key);assert(run.bkMatchList()[0].frozen);assert(run.currentMatchReadOnly());
 ctx.S.series={...local,games:[],current:0};ctx.S.game=null;assert.equal(run.oaPublishedMatchList(),null);assert.equal(run.bkMatchList()[0].key,'local-inferred');assert.equal(run.currentMatchReadOnly(),false);
});


test('direct BP persistence denies unsupported marker from existing context without matches write',async()=>{
 const context={seriesId:id,matchKey:key,gameId:'g',blueId:'a',redId:'b'};
 const bp={selectionKey:gameLiveSelectionKey(context),teamIds:{blue:'a',red:'b'},picks:{blue:[],red:[]},bans:{blue:[],red:[]},finished:true};
 assert.equal(projectBpMatchData(previous,library,context,bp),null);
 const old={...previous,games:{local:games,'2027-spring':games}};
 for(const active of [current,local])assert(projectBpMatchData(old,{series:[active]},{...context,seriesId:active.id},bp));
 const originalFetch=globalThis.fetch,reads=[];globalThis.fetch=async(url)=>{const u=new URL(url);assert.equal(u.pathname,'/rest/v1/pkc_records');const key=u.searchParams.get('key').slice(3);reads.push(key);assert.equal(key,'library');return Response.json([{data:library,revision:1}]);};
 try{const state={env:{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic'},store:{snapshot:()=>({live:{bp,context}})}};
 assert.equal(await DirectorState.prototype.saveBpMatch.call(state),'unlinked');assert.deepEqual(reads,['library']);}finally{globalThis.fetch=originalFetch;}
});

test('unsupported season-linked analytics overlays cannot be edited, reset, restored or inferred',async()=>{
 const originalFetch=globalThis.fetch,reads=[],writes=[];
 const overlay={series:[{id:'future-series',sourceSeriesId:id,teams:['Synthetic A','Synthetic B'],stage:'循环赛',group:'A',round:'1',games:[],opaque:'preserve'}],banGames:{[id+'::g']:{seriesId:id,gameId:'g',left:['hero-a'],right:[],opaque:'preserve'}}};
 const store={library,matches:previous,heroStats:overlay};
 globalThis.fetch=async(url,opts={})=>{const u=new URL(url);assert.equal(u.origin,'https://synthetic.invalid');if(u.pathname.endsWith('/pkc_records')){const key=u.searchParams.get('key').slice(3);reads.push(key);return Response.json([{data:store[key],revision:1}]);}if(u.pathname.endsWith('/pkc_backups'))return Response.json([{id:1,key:'heroStats',data:{series:[],banGames:{}},revision:1}]);if(u.pathname.endsWith('/rpc/pkc_write_record')){const data=JSON.parse(opts.body);writes.push(data);store[data.p_key]=data.p_data;return Response.json({revision:2});}throw Error('unexpected '+u.pathname);};
 const env={SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic'},req=(path,body)=>new Request('https://live.invalid'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-PKC-Base-Rev':'1'},body:JSON.stringify(body)});
 try{
  const group=await handleAnalytics(req('/api/hero-stats/schedule?seriesId='+id),env,'synthetic');assert.equal(group.status,200);assert.deepEqual((await group.json()).matches,[]);assert.deepEqual(reads,['library']);
  reads.length=0;let deny=await handleAnalytics(req('/api/hero-stats/bans',{seriesId:id,gameId:'g',left:[],right:[]}),env,'synthetic');assert.equal(deny.status,409);assert.equal(reads.filter(k=>k==='library').length,1);
  for(const scope of ['bans','all']){deny=await handleAnalytics(req('/api/hero-stats/reset',{scope,confirm:'清除'}),env,'synthetic');assert.equal(deny.status,409);}
  deny=await handleDataApi(req('/api/store/heroStats',{series:[],banGames:{}}),env,{actor:'synthetic'});assert.equal(deny.status,409);
  deny=await handleDataApi(req('/api/store/restore',{key:'heroStats',name:'1',baseRev:'1'}),env,{actor:'synthetic'});assert.equal(deny.status,409);assert.equal(writes.length,0);
  // Existing global manual operation distinct from the linked future row still succeeds and preserves it exactly.
  const manual=await handleAnalytics(req('/api/hero-stats/manual',{teamLeft:'Local X',teamRight:'Local Y',stage:'循环赛',group:'B',round:'2',winner:'left',left:{picks:['a','b','c','d','e']},right:{picks:['f','g','h','i','j']}}),env,'synthetic');assert.equal(manual.status,200);assert.equal(writes.length,1);assert.deepEqual(store.heroStats.banGames,overlay.banGames);assert.deepEqual(store.heroStats.series.find(g=>g.sourceSeriesId===id),overlay.series[0]);
 }finally{globalThis.fetch=originalFetch;}
});
