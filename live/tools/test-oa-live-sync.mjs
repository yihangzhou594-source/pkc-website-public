import test from 'node:test';
import assert from 'node:assert/strict';
import {planOaLiveSync,handleOaLiveSync} from '../cloudflare/oa-schedule-sync.mjs';
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const team=n=>({id:uuid(n),name:`Team ${n}`,slot:n,members:Array.from({length:5},(_,j)=>({id:(n*10+j).toString(16).padStart(64,'0'),alias:`P${n}-${j}`,role:j?'member':'captain'}))});
const at=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
const roster=(teams=[team(1),team(2)])=>({schema:'pkc-accepted-roster-v1',season:'2027-spring',as_of:at,team_count:teams.length,member_count:teams.length*5,teams});
const fixture=(patch={})=>({match_id:uuid(501),match_version:1,release_revision:1,action:'publish',code:'S1',round:1,best_of:3,scheduled_at:future,left_id:uuid(1),right_id:uuid(2),...patch});
const envelope=(fixtures=[fixture()],r=roster())=>({schema:'pkc-oa-live-sync-v1',roster:r,fixtures});
const original={currentId:'old',series:[{id:'old',teams:[{id:'historic'}]}]};
const source={matches:{games:{}},context:null,bracket:{}};
test('empty no write; publish, retry, reschedule, withdrawal and restore only in managed season',()=>{
 assert.equal(planOaLiveSync(original,envelope([],roster([])),source).library,original);
 const first=planOaLiveSync(original,envelope(),source);assert.equal(first.library.currentId,'old');assert.deepEqual(first.library.series[0],original.series[0]);assert.equal(first.published,1);
 assert.equal(planOaLiveSync(first.library,envelope(),source).library,first.library);
 const next=planOaLiveSync(first.library,envelope([fixture({match_version:2,release_revision:3,scheduled_at:new Date(Date.now()+172800000).toISOString()})]),source);
 assert.equal(next.published,1);assert.equal(next.library.series[1].oaSchedule.fixtures[0].match_id,uuid(501));
 const withdrawn=planOaLiveSync(next.library,envelope([fixture({match_version:2,release_revision:4,action:'withdraw'})]),source);assert.equal(withdrawn.published,0);
 assert.throws(()=>planOaLiveSync(withdrawn.library,envelope(),source),/stale_fixture/);
 assert.throws(()=>planOaLiveSync(first.library,envelope([]),source),/incomplete_schedule/);
 assert.throws(()=>planOaLiveSync(first.library,envelope([fixture({release_revision:2,action:'withdraw'})]),{...source,matches:{games:{'2027-spring':[{id:'g',matchKey:'oa:'+uuid(501)}]}}}),/started_fixture/);
 assert.throws(()=>planOaLiveSync(first.library,envelope([fixture({release_revision:2,action:'withdraw'})]),{...source,context:{seriesId:'2027-spring',matchKey:'oa:'+uuid(501)}}),/started_fixture/);
 assert.throws(()=>planOaLiveSync(original,envelope([fixture({left_id:uuid(90)})]),source),/invalid_fixture/);
 assert.throws(()=>planOaLiveSync(original,envelope([{...fixture(),uid:'private'}]),source));
});
test('dedicated service authentication, disabled by default, no source mutation on replay',async()=>{
 let library=original,writes=0,reads=0;
 const hooks={readRecord:async(_env,key)=>{reads++;return {revision:7,data:key==='library'?library:source[key]};},writeRecord:async(_env,key,data,expected)=>{assert.equal(key,'library');assert.equal(expected,7);library=data;writes++;return {revision:8};}};
 const key='a'.repeat(64),env={PKC_OA_LIVE_SYNC_ENABLED:'1',PKC_OA_LIVE_SYNC_SECRET:key};
 const invoke=(secret,config=env,body=envelope())=>handleOaLiveSync(new Request('https://live.pkc.example.invalid/api/internal/oa-live-sync',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body)}),config,hooks);
 assert.equal((await invoke(key,{})).status,404);assert.equal((await invoke('b'.repeat(64))).status,403);assert.equal(reads,0);
 assert.equal((await invoke(key,env,envelope([],roster([])))).status,200);assert.equal(writes,0);
 assert.equal((await invoke(key)).status,200);assert.equal(writes,1);assert.equal((await invoke(key)).status,200);assert.equal(writes,1);
 assert.equal((await invoke(key,env,envelope([],roster([])))).status,409);assert.equal(writes,1);
});
import {buildRemoteMatchContext} from '../lib/remote-match-data.mjs';import {listSettledMatches} from '../lib/season-insights.mjs';
test('published OA fixture is the actual remote catalog and stable result key; withdrawn is excluded',()=>{
 const first=planOaLiveSync(original,envelope(),source);const lib={...first.library,currentId:'2027-spring'},key='oa:'+uuid(501);
 const games=[1,2].map(n=>({id:String(n),matchKey:key,ourId:uuid(1),oppId:uuid(2),result:'win'}));
 const catalog=buildRemoteMatchContext({library:lib,matches:{games:{'2027-spring':games}},bracket:{}});
 assert.equal(catalog.matches[0].matchKey,key);assert.equal(catalog.matches[0].matchVersion,1);assert.equal(catalog.matches[0].result.status,'final');
 assert.equal(listSettledMatches({},games,lib.series[1])[0].winnerTeamId,uuid(1));
 const withdrawn=planOaLiveSync(first.library,envelope([fixture({release_revision:2,action:'withdraw'})]),source);
 assert.deepEqual(buildRemoteMatchContext({library:{...withdrawn.library,currentId:'2027-spring'},matches:{games:{}}}).matches,[]);
});
import {publishSpringPredictionChart} from '../cloudflare/spring-predictions-publish.mjs';
test('OA stable key reaches existing chart settlement API with exact current release and result',async()=>{
 const first=planOaLiveSync(original,envelope(),source),key='oa:'+uuid(501),games=[1,2].map(n=>({id:String(n),matchKey:key,ourId:uuid(1),oppId:uuid(2),result:'win'})),mapping={season:'2027-spring',match_id:uuid(501),match_version:1,release_revision:1,series_id:'2027-spring',match_key:key,left_id:uuid(1),right_id:uuid(2),best_of:3};
 const records={library:first.library,matches:{games:{'2027-spring':games}},bracket:{}};let posted;
 const result=await publishSpringPredictionChart({PKC_PREDICTIONS_LIVE_ENABLED:'1',PKC_PREDICTIONS_LIVE_KEY:'a'.repeat(64)},{seriesId:'2027-spring',gameId:'1',index:{manifestVersion:2,source:'r2',revision:1,publishedAt:at,charts:[{name:'overview',png:{sha256:'b'.repeat(64)}}]}},{read:async name=>({data:records[name]}),post:async(url,init)=>{if(url.endsWith('/lookup')){assert.deepEqual(JSON.parse(init.body),{series_id:'2027-spring',match_key:key});return Response.json(mapping);}posted=JSON.parse(init.body);return Response.json({received:true,settled:true});}});
 assert.equal(result.state,'delivered');assert.equal(posted.match_key,key);assert.deepEqual(posted.final,{left:2,right:0});
});
import {pushLiveSchedule} from '../../office/services/office-d1/live-schedule-sync.mjs';
test('sender and real Live receiver agree on exact hash receipt; bad receipt prevents binding',async()=>{
 const r=roster(),state={as_of:r.as_of,team_count:r.team_count,member_count:r.member_count,revision:1};const f=fixture(),row={...f,team_a:'spring27:'+f.left_id,team_b:'spring27:'+f.right_id,valid:1,snapshot:JSON.stringify({...f,team_a_name:'Team 1',team_b_name:'Team 2'})};
 const secret='a'.repeat(64),env={OA_LIVE_SYNC_ENABLED:'1',OA_ROSTER_SYNC_ENABLED:'1',OA_ROSTER_AUTO_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_LIVE_SYNC_SECRET:secret};
 let writes=0,binds=0,library=original;
 const options={snapshot:async()=>({state,teams:r.teams}),rows:async()=>[row],bind:async fixtures=>{assert.equal(fixtures[0].match_id,f.match_id);binds++;return {bound:1,unmapped:0};},post:(url,init)=>handleOaLiveSync(new Request(url,init),{PKC_OA_LIVE_SYNC_ENABLED:'1',PKC_OA_LIVE_SYNC_SECRET:secret},{readRecord:async(_env,key)=>({data:key==='library'?library:source[key],revision:1}),writeRecord:async(_env,key,data)=>{writes++;library=data;return {revision:2};}})};
 assert.equal((await pushLiveSchedule(env,options)).bound,1);assert.equal(writes,1);assert.equal(binds,1);assert.equal((await pushLiveSchedule(env,options)).bound,1);assert.equal(writes,1);
 await assert.rejects(pushLiveSchedule(env,{...options,post:async()=>Response.json({ok:true,season:'2027-spring',projection_hash:'wrong',added:0,published:1,withdrawn:0,revision:1})}));assert.equal(binds,2);
});

test('participation freeze overlay is not a fabricated withdrawal, blocks new selection and expires without erasing records',async()=>{
 const now=Date.now(),fresh=new Date(now).toISOString(),r=roster(),guarded=(fixtures,checked=fresh)=>({...envelope(fixtures,r),participation_checked_at:checked});
 const first=planOaLiveSync(original,guarded([fixture({frozen:false})]),source,now);const key='oa:'+uuid(501);
 const frozen=planOaLiveSync(first.library,guarded([fixture({frozen:true})]),source,now);const f=frozen.library.series[1].oaSchedule.fixtures[0];assert.equal(f.action,'publish');assert.equal(f.release_revision,1);assert.equal(f.frozen,true);assert.equal(frozen.withdrawn,0);
 const lib={...frozen.library,currentId:'2027-spring'};assert.deepEqual(buildRemoteMatchContext({library:lib,matches:{games:{}}}).matches,[]);
 const games=[1,2].map(n=>({id:String(n),matchKey:key,ourId:uuid(1),oppId:uuid(2),result:'win'}));const historic=buildRemoteMatchContext({library:lib,matches:{games:{'2027-spring':games}}});assert.equal(historic.matches[0].participationFrozen,true);assert.equal(listSettledMatches({},games,lib.series[1])[0].winnerTeamId,uuid(1));assert.equal(frozen.library.series[0],original.series[0]);
 const {assertManagedMatchesUnchanged}=await import('../cloudflare/data-api.mjs');const record={games:{'2027-spring':games}};
 assert.deepEqual(assertManagedMatchesUnchanged(lib,record,structuredClone(record)),[]);
 assert.throws(()=>assertManagedMatchesUnchanged(lib,record,{games:{'2027-spring':[]}}),/fixture_participation_frozen/);
 assert.throws(()=>assertManagedMatchesUnchanged(lib,record,{games:{'2027-spring':games.map(g=>({...g,result:'lose'}))}}),/fixture_participation_frozen/);
 assert.throws(()=>assertManagedMatchesUnchanged(lib,record,{games:{'2027-spring':[...games,{...games[0],id:'3'}]}}),/fixture_participation_frozen/);
 const activeLib=first.library;assert.equal(assertManagedMatchesUnchanged(activeLib,{games:{}},record).length,1);
 assert.throws(()=>planOaLiveSync(frozen.library,envelope([fixture()],r),source,now),/stale_participation/);assert.throws(()=>planOaLiveSync(frozen.library,guarded([fixture({frozen:false})],new Date(now-600001).toISOString()),source,now),/stale_participation/);
 const later=new Date(now+1000).toISOString(),refreshed=planOaLiveSync(frozen.library,guarded([fixture({frozen:true})],later),source,now+1000);assert.equal(refreshed.library.series[1].oaSchedule.participation_checked_at,later);
 const {oaFixtureWritable}=await import('../lib/oa-participation.mjs');assert.equal(oaFixtureWritable(first.library.series[1].oaSchedule,first.library.series[1].oaSchedule.fixtures[0],now+600001),false);assert.equal(oaFixtureWritable(first.library.series[1].oaSchedule,first.library.series[1].oaSchedule.fixtures[0],now),true);
 assert.throws(()=>planOaLiveSync(frozen.library,guarded([fixture({frozen:true,code:'different'})]),source,now),/stale_fixture/);
});

test('managed write proof fails closed on network, old fixture, wrong version, or no opt-in',async()=>{
 const {verifyManagedFixture}=await import('../cloudflare/data-api.mjs');const f=fixture({frozen:false}),series={id:'2027-spring',oaSchedule:{participation_checked_at:new Date().toISOString(),fixtures:[f]}},env={PKC_PREDICTIONS_LIVE_KEY:'a'.repeat(64)};
 const proof={...f,series_id:series.id,season:series.id,match_key:'oa:'+f.match_id,write_allowed:true};
 const post=async(url,init)=>{assert.equal(url,'https://oa.pkc.example.invalid/api/predictions/live/lookup');assert.equal(init.headers.Authorization,'Bearer '+env.PKC_PREDICTIONS_LIVE_KEY);assert.deepEqual(JSON.parse(init.body),{series_id:series.id,match_key:proof.match_key,write_check:true});return Response.json(proof);};
 await verifyManagedFixture(env,series,f,post);
 await assert.rejects(verifyManagedFixture({},series,f,post),/fixture_participation_frozen/);
 await assert.rejects(verifyManagedFixture(env,series,f,async()=>{throw Error('offline');}),/fixture_participation_frozen/);
 for(const mismatch of [{write_allowed:false},{match_id:uuid(999)},{release_revision:2},{match_version:2},{left_id:uuid(998)}])await assert.rejects(verifyManagedFixture(env,series,f,async()=>Response.json({...proof,...mismatch})),/fixture_participation_frozen/);
 await assert.rejects(verifyManagedFixture(env,series,{...f,frozen:true},post),/fixture_participation_frozen/);
});