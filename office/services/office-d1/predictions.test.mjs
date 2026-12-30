import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,createHmac} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {SpringDeliveryQueue} from '../../../live/cloudflare/spring-delivery-queue.mjs';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';
import {publishSpringPredictionChart} from '../../../live/cloudflare/spring-predictions-publish.mjs';

const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',auth='https://example-project.supabase.invalid';
const match='b3b53fa2-1c5a-4a85-a202-cf77a0db9374';
const subjects=['40d390b0-8e63-4d53-9d16-d120ad15dd4b','cf2f5ef3-ba7f-4e5b-9a2c-39ce2268c5e8'];
const teams=subjects.map(id=>'spring27:'+id);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4l0AAAAASUVORK5CYII=','base64');
const key='7'.repeat(64),hash=createHash('sha256').update(png).digest('hex');
const chairToken='1'.repeat(64),refToken='2'.repeat(64);
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const testStart=Math.max(Date.parse('2027-03-03T11:00:00.000Z'),Date.now()+3600000);
const token=subject=>encode({alg:'test'})+'.'+encode({iss:auth+'/auth/v1',sub:subject,role:'authenticated',exp:Math.floor(testStart/1000)+7200})+'.test';

async function fixture(){
 const DB=await createTestDb();
 const env={DB,OA_PREDICTIONS_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',
  OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_EVENT_CONTROL:'1'.repeat(64),PKC_PREDICTIONS_LIVE_KEY:key,
  PKC_PREDICTIONS_CHART_READ_KEY:'2'.repeat(64)};
 const current={id:'2027-spring',schedule_public:true,archived:false,team_ids:subjects};
 const run=(sql,...args)=>DB.native.prepare(sql).run(...args);
 const query=(sql,...args)=>DB.native.prepare(sql).get(...args);
 const at=new Date(Date.now()-60000).toISOString();
 const releaseStart=new Date(testStart).toISOString();
 for(const [i,team] of teams.entries())run('INSERT INTO teams VALUES(?,?,1,?,?)',team,['合成青队','合成白队'][i],at,at);
 for(const [id,role,hashValue] of [['chair','chair',chairToken],['ref','admin',refToken]]){
  const hex=await (await import('./common.mjs')).digest(hashValue);
  run('INSERT INTO people VALUES(?,?,?,NULL,1,1,1,?,?,?,?,?)',id,id,role,hex,'hkul-main',crypto.randomUUID(),at,at);
  run('INSERT INTO sessions VALUES(?,?,1,?,?)',hex,id,new Date(testStart+86400000).toISOString(),at);
  run('INSERT INTO audit VALUES(?,NULL,?,?,?,1)',crypto.randomUUID(),'registration_login',id,at);
 }
 run('INSERT INTO matches VALUES(?,?,?,?,?,?,3,?,?,1,NULL,NULL,NULL,NULL,0,1,?,?)',match,'R1-M1',1,'合成草稿',...teams,releaseStart,'ref',at,at);
 const transport=async(path,body,headers={})=>worker.fetch(new Request(oa+path,{
  method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers},...(body&&{body:JSON.stringify(body)})
 }),env);
 const local=(path,body,who=chairToken)=>transport(path,body,{Origin:oa,Cookie:'__Host-pkc_oa='+who});
 const mainCall=(path,body,subject=subjects[0],origin=main)=>transport('/api/predictions/'+path,body,{
  Origin:origin,...(subject&&{Authorization:'Bearer '+token(subject)})
 });
 const liveCall=(path,body,k=key)=>transport('/api/predictions/live'+path,body,{Authorization:'Bearer '+k});
 const base={match_id:match,match_version:1,release_revision:1};
 const source={series_id:'2027-spring',match_key:'R16-1',left_id:subjects[0],right_id:subjects[1]};
 let chartBytes=png,chartReads=0;
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(url===auth+'/rest/v1/rpc/pkc_event_control_v1'){
   assert.equal(init.headers['x-pkc-control'],env.OA_EVENT_CONTROL);
   return Response.json(current);
  }
  if(url===auth+'/auth/v1/user'){
   const who=subjects.find(id=>init.headers.Authorization==='Bearer '+token(id));
   assert(who);
   return Response.json({id:who,is_anonymous:false});
  }
  if(/^https:\/\/live\.pkchku\.com\/api\/v2\/series\/2027-spring\/games\/(game1|game2)\/charts\/overview\.png$/.test(url)){
   chartReads++;assert.equal(init.headers.Authorization,'Bearer '+env.PKC_PREDICTIONS_CHART_READ_KEY);
   return new Response(new Uint8Array(chartBytes),{headers:{'Content-Type':'image/png',ETag:'"sha256-'+hash+'"'}});
  }
  assert.fail('Unexpected local test transport '+url);
 };
 const advance=(delta=4000)=>{
  // Step the disposable SQLite clock past the immutable event release.
  const simulated=new Date(Date.parse(releaseStart)+delta).toISOString();
  const fmt=(pattern,value)=>{
   assert.equal(pattern,'%Y-%m-%dT%H:%M:%fZ');
   assert.equal(value,'now');
   return simulated;
  };
  DB.native.function('strftime',fmt);
  DB.native.function('unixepoch',value=>Math.floor(Date.parse(value==='now'?simulated:value)/1000));
  return simulated;
 };
 return {DB,env,current,base,source,mainCall,liveCall,local,query,run,advance,releaseStart,chartReads:()=>chartReads,setChartBytes(value){chartBytes=value;},restore(){globalThis.fetch=realFetch;}};
}
const ok=async (response,status=200)=>{
 assert.equal(response.status,status,await response.clone().text());
 return response.json();
};
test('OA release → HKUL viewer vote → committed Live chart → final result and idempotent settlement',async()=>{
 const f=await fixture();
 const {mainCall,liveCall,local,base,source,query}=f;
 try{
  assert.deepEqual((await ok(await mainCall('public'))).matches,[]);
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'open');
  const binding={...base,...source,action:'bind',confirmed:true};
  await ok(await local('/api/predictions/manage',binding,refToken),403);
  await ok(await local('/api/predictions/manage',binding));
  const payload={...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0};
  await ok(await mainCall('vote',payload,null),401);
  await ok(await mainCall('vote',payload,subjects[0],'https://foreign.test'),403);
  await ok(await mainCall('vote',{...payload,score_a:3}),400);
  const pair=await Promise.all([mainCall('vote',payload),mainCall('vote',payload)]).then(res=>Promise.all(res.map(r=>ok(r))));
  assert.deepEqual(pair[0],pair[1]);
  await ok(await mainCall('vote',{...payload,score_b:1}),409);
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_votes').n,1);
  assert.deepEqual((await ok(await mainCall('mine',{},subjects[1]))).predictions,[]);
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,
   chart_hash:hash,chart_published_at:new Date().toISOString(),final:null};
  await ok(await liveCall('',raw,'0'.repeat(64)),403);
  await ok(await liveCall('',raw),409);
  const chartAt=f.advance();
  await ok(await mainCall('vote',{...payload,request_id:crypto.randomUUID()}),409);
  assert.deepEqual(await ok(await mainCall('vote',payload)),pair[0]);
  const records={matches:{games:{'2027-spring':[{id:'game1',ourId:subjects[0],oppId:subjects[1],matchKey:'R16-1',result:'win'}]}},
   bracket:{'2027-spring':{draw:[{a:subjects[0],b:subjects[1]},{a:'c',b:'d'}],bestOf:{'R16-1':3}}},
   library:{series:[{id:'2027-spring',teams:[...subjects,'c','d'].map(id=>({id,name:id}))}]}};
  const index={manifestVersion:2,source:'r2',revision:1,publishedAt:chartAt,charts:[{name:'overview',png:{sha256:hash}}]};
  const publish=()=>publishSpringPredictionChart({...f.env,PKC_PREDICTIONS_LIVE_ENABLED:'1'},{seriesId:'2027-spring',gameId:'game1',index},{
   read:async name=>({data:records[name]}),post:(url,init)=>worker.fetch(new Request(url,init),f.env)
  });
  assert.equal((await publish()).state,'awaiting_final');
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'waiting');
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,0);
  const image=await mainCall('chart?match_id='+match);
  assert.equal(image.status,200);
  assert.equal(image.headers.get('Content-Type'),'image/png');
  assert.equal(image.headers.get('Access-Control-Allow-Origin'),main);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  f.setChartBytes(Buffer.from('not the declared chart'));
  await ok(await mainCall('chart?match_id='+match),409);
  f.setChartBytes(png);
  await ok(await liveCall('',{...raw,chart_published_at:new Date(Date.parse(f.releaseStart)-60000).toISOString()}),409);
  records.matches.games['2027-spring'].push({id:'game2',ourId:subjects[1],oppId:subjects[0],matchKey:'R16-1',result:'lose'});
  assert.equal((await publish()).state,'delivered');
  assert.equal((await publish()).state,'delivered');
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,1);
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_charts').n,1);
  const publicResult=(await ok(await mainCall('public'))).matches[0];
  assert.equal(publicResult.status,'settled');
  assert.deepEqual(publicResult.result,{a:2,b:0});
  assert(!JSON.stringify(publicResult).includes(subjects[0]));
  assert.equal((await ok(await mainCall('mine',{}))).predictions[0].outcome,'exact');
  const firstMine=await ok(await mainCall('mine',{}));
  assert.equal(firstMine.summary.points,3);assert.equal(firstMine.summary.rank,1);assert.equal(firstMine.summary.exact,1);
  assert.match(firstMine.summary.code,/^[A-F0-9]{10}$/);
  assert.equal(firstMine.summary.code,createHmac('sha256',key).update('pkc-predictions-rank|2027-spring|'+subjects[0]).digest('hex').slice(0,10).toUpperCase());
  const firstBoard=await ok(await mainCall('leaderboard'));
  assert.equal(firstBoard.entries.length,1);assert.deepEqual({...firstBoard.entries[0]},{rank:1,code:firstMine.summary.code,points:3,exact:1,correct:0,missed:0,settled:1});
  assert(!JSON.stringify(firstBoard).includes(subjects[0]),'leaderboard must not expose account UUID');
  const report={...raw,chart_published_at:index.publishedAt,final:{left:0,right:2}};
  await ok(await liveCall('',{...report,match_key:'wrong-match'}),409);
  await ok(await liveCall('',{...report,chart_hash:'6'.repeat(64)}),409);
  const correction=await ok(await liveCall('',report));
  assert.equal(correction.correction,'pending');
  assert.deepEqual(await ok(await liveCall('',report)),correction);
  const second=await ok(await liveCall('',{...report,final:{left:2,right:1}}));
  assert.equal(second.correction,'pending');
  const pending=(await ok(await mainCall('public'))).matches[0];
  assert.equal(pending.correction_pending,true);
  assert.deepEqual(pending.result,{a:2,b:0});
  assert.equal(pending.result_revision,1);
  assert.equal(pending.corrections,undefined);
  const managePath='/api/predictions/manage';
  const management=(await ok(await local(managePath))).matches[0];
  assert.deepEqual(management.corrections.map(c=>c.status),['pending','pending']);
  await ok(await local(managePath,null,refToken),403);
  const decision={...base,action:'correction',correction_id:correction.correction_id,
   result_revision:1,decision:'accepted',confirmed:true};
  await ok(await local(managePath,decision,refToken),403);
  await ok(await local(managePath,{...decision,confirmed:false}),400);
  await ok(await local(managePath,{...decision,result_revision:2}),409);
  const races=await Promise.all([local(managePath,decision),local(managePath,decision)]);
  assert.deepEqual(races.map(response=>response.status).sort(),[200,409]);
  assert.equal((await ok(races.find(response=>response.status===200))).result_revision,2);
  await ok(await local(managePath,{...decision,correction_id:second.correction_id}),409);
  const corrected=(await ok(await mainCall('public'))).matches[0];
  assert.equal(corrected.correction_pending,false);
  assert.equal(corrected.result_revision,2);
  assert.deepEqual(corrected.result,{a:0,b:2});
  assert.deepEqual({...query('SELECT score_a,score_b FROM oa_prediction_results')},{score_a:2,score_b:0});
  const correctedMine=await ok(await mainCall('mine',{}));
  const mine=correctedMine.predictions[0];
  assert.equal(mine.outcome,'missed');
  assert.equal(correctedMine.summary.points,0);assert.equal(correctedMine.summary.missed,1);
  const correctedBoard=await ok(await mainCall('leaderboard'));
  assert.equal(correctedBoard.entries[0].points,0);assert.equal(correctedBoard.entries[0].missed,1);
  assert.deepEqual([mine.score_a,mine.score_b],[2,0]);
  assert.deepEqual(await ok(await mainCall('vote',payload)),pair[0]);
  assert.equal((await ok(await liveCall('',report))).correction,'accepted');
  assert.equal((await ok(await liveCall('',{...report,final:{left:2,right:1}}))).correction,'superseded');
  assert.equal((await ok(await liveCall('',{...report,final:{left:2,right:0}}))).correction,null);
  assert.equal((await ok(await mainCall('public'))).matches[0].correction_pending,false);
  const thirdReport={...report,final:{left:1,right:2}};
  const third=await ok(await liveCall('',thirdReport));
  await ok(await local(managePath,{...decision,correction_id:third.correction_id,result_revision:2,decision:'rejected'}));
  assert.equal((await ok(await liveCall('',thirdReport))).correction,'rejected');
  const reviewAudits=query("SELECT COUNT(*) n FROM audit WHERE action='prediction_correction_accepted'");
  assert.equal(reviewAudits.n,1);
  assert.equal((await ok(await mainCall('public'))).matches[0].result_revision,2);
  await ok(await local(managePath,{...base,action:'cancel',reason:'双弃权',confirmed:true}),409);
  await ok(await local('/api/event/release',{...base,action:'withdraw',confirmed:true}));
  assert.deepEqual((await ok(await mainCall('public'))).matches,[]);
  assert.deepEqual((await ok(await mainCall('leaderboard'))).entries,[]);
  await ok(await liveCall('',thirdReport),409);
  await ok(await local(managePath,{...decision,correction_id:third.correction_id,result_revision:2}),409);
  assert.equal((await ok(await mainCall('mine',{}))).predictions[0].outcome,'missed');
 }finally{f.restore();}
});

test('publication withdrawal, republish and cancellation preserve old receipts and reject old reports',async()=>{
 const f=await fixture();
 const {base,source,local,mainCall,liveCall,run}=f;
 try{
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  const vote={...base,request_id:crypto.randomUUID(),winner:'b',score_a:null,score_b:null};
  await ok(await mainCall('vote',vote));
  await ok(await local('/api/event/release',{...base,action:'withdraw',confirmed:true}));
  assert.deepEqual((await ok(await mainCall('public'))).matches,[]);
  run('UPDATE matches SET scheduled_at=?,version=2 WHERE id=?','2027-03-04T11:00:00.000Z',match);
  const newer={...base,match_version:2,release_revision:3};
  await ok(await local('/api/event/release',{...newer,release_revision:2,action:'publish',confirmed:true}));
  await ok(await mainCall('vote',{...vote,request_id:crypto.randomUUID()}),409);
  assert.equal((await ok(await mainCall('mine',{}))).predictions.length,1);
  const old={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,
   chart_hash:hash,chart_published_at:new Date().toISOString(),final:{left:2,right:0}};
  await ok(await liveCall('',old),409);
  await ok(await local('/api/predictions/manage',{...newer,action:'cancel',reason:'双弃权',confirmed:true}));
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'cancelled');
  await ok(await local('/api/predictions/manage',{...newer,...source,action:'bind',confirmed:true}),409);
  await ok(await mainCall('vote',{...vote,...newer,request_id:crypto.randomUUID()}),409);
  await ok(await liveCall('/lookup',{series_id:source.series_id,match_key:source.match_key}),404);
 }finally{f.restore();}
});

test('authenticated final report cannot settle before actual kickoff even within clock skew tolerance',async()=>{
 const f=await fixture();const {base,source,mainCall,liveCall,local,query}=f;
 try{
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  f.advance(-3000);
  const report={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:f.releaseStart,final:{left:2,right:0}};
  await ok(await liveCall('',report),409);
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,0);
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'open');
  const vote={...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0};
  await ok(await mainCall('vote',vote));
  f.advance(0);
  await ok(await mainCall('vote',{...vote,request_id:crypto.randomUUID()}),409);
  assert.equal((await ok(await liveCall('',report))).settled,true);
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,1);
 }finally{f.restore();}
});

test('late older chart revision never replaces the current chart for a game',async()=>{
 const f=await fixture();const {base,source,mainCall,liveCall,local}=f;
 try{
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  const at=f.advance();
  const report={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:2,chart_hash:hash,chart_published_at:at,final:null};
  await ok(await liveCall('',report));
  f.advance(8000);
  await ok(await liveCall('',{...report,chart_revision:1,chart_hash:'4'.repeat(64)}));
  const published=(await ok(await mainCall('public'))).matches[0];
  assert.equal(published.chart.revision,2);
  const image=await mainCall('chart?match_id='+match);
  assert.equal(image.status,200);
 }finally{f.restore();}
});

test('public statistics retains both games and latest revisions, rejects foreign game/revision',async()=>{
 const f=await fixture();try{
  const {mainCall,liveCall,base,source,local}=f;
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  // The existing fixture exposes a match release through its binding. Publish two charts under the same release.
  const one={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:f.advance(),final:null};
  await ok(await liveCall('',one));
  const two={...one,game_id:'game2',chart_published_at:f.advance(8000)};await ok(await liveCall('',two));
  const revised={...one,chart_revision:2,chart_published_at:f.advance(12000)};await ok(await liveCall('',revised));
  const [row]=(await ok(await mainCall('public'))).matches;
  assert.deepEqual(row.charts.map(c=>[c.game_id,c.revision]),[['game1',2],['game2',1]]);
  assert.equal((await mainCall('chart?match_id='+row.match_id+'&game_id=game1&revision=1')).status,404);
  assert.equal((await mainCall('chart?match_id='+row.match_id+'&game_id=foreign&revision=1')).status,404);
  assert.equal(f.chartReads(),0);
  const url='chart?match_id='+row.match_id+'&game_id=game2&revision=1';
  const image=await mainCall(url);assert.equal(image.status,200);assert.equal(f.chartReads(),1);
  const cached=await worker.fetch(new Request(oa+'/api/predictions/'+url,{headers:{Origin:main,'If-None-Match':image.headers.get('ETag')}}),f.env);
  assert.equal(cached.status,304);assert.equal(f.chartReads(),1,'unchanged validated chart needs no R2 reads');
 }finally{f.restore();}
});

test('automatic spendable points: immutable score policy, durable retries, correction holds and no double credit',async()=>{
 const f=await fixture();
 const {mainCall,liveCall,local,base,source,query,run,env}=f;
 const transport=globalThis.fetch,credits=new Map(),holds=new Set();
 let calls=0,failHold=true,failRelease=true;
 env.OA_POINTS_AWARDS_ENABLED='1';
 env.PKC_POINTS_AWARD_SECRET='9'.repeat(64);
 globalThis.fetch=async(url,init)=>{
  if(url===auth+'/rest/v1/rpc/pkc_points_hold_bridge_v1'){
   const p=JSON.parse(init.body);
   if(p.p_action==='hold'){
    if(failHold){failHold=false;throw Error('synthetic hold failure');}
    assert.equal(query('SELECT count(*) n FROM oa_prediction_corrections WHERE correction_id=?',p.p_correction_id).n,0);
    holds.add(p.p_correction_id);return Response.json({ok:true,active:true});
   }
   if(failRelease){failRelease=false;throw Error('synthetic release failure');}
   holds.delete(p.p_correction_id);return Response.json({ok:true,active:false});
  }
  if(url!==auth+'/rest/v1/rpc/pkc_points_award_bridge_v1')return transport(url,init);
  assert.equal(init.headers['x-pkc-points-award'],env.PKC_POINTS_AWARD_SECRET);assert.equal(init.headers.apikey,env.OA_MAIN_PUBLIC_KEY);assert.equal(init.headers.Authorization,undefined);
  const p=JSON.parse(init.body);
  assert.equal(p.p_match_id,base.match_id);assert.equal(p.p_season,'2027-spring');
  assert.equal(p.p_result_revision,1);
  for(const award of p.p_awards){
   if(credits.has(award.subject))assert.equal(credits.get(award.subject),award.points);
   else credits.set(award.subject,award.points);
  }
  calls++;
  if(calls===1)throw Error('synthetic acknowledgement loss');
  return Response.json({ok:true,count:p.p_awards.length});
 };
 try{
  const operations=(await import('./points-operations-worker.mjs')).default;
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  run('UPDATE oa_prediction_scoring_defaults SET exact_points=2 WHERE singleton=1');
  assert.deepEqual((await ok(await mainCall('public'))).matches[0].scoring,{exact:3,winner:1});
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  await ok(await mainCall('vote',{...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0},subjects[0]));
  await ok(await mainCall('vote',{...base,request_id:crypto.randomUUID(),winner:'a',score_a:null,score_b:null},subjects[1]));
  const at=f.advance();
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:at,final:null};
  await ok(await liveCall('',raw));
  assert.equal(credits.size,0);
  assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox').n,0);
  const final={...raw,final:{left:2,right:0}};
  await ok(await liveCall('',final));
  // Initial final report automatically creates both ranking and permanent credit outbox.
  assert.equal((await ok(await mainCall('mine',{}))).summary.points,3);
  assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox WHERE delivered_at IS NULL').n,2);
  assert.equal(credits.get(subjects[0]),3);assert.equal(credits.get(subjects[1]),1);assert.equal(calls,1);
  const retry={...base,result_revision:1,confirmed:true,action:'retry_points'};
  await ok(await local('/api/predictions/manage',retry,refToken),403);
  // Independent Cron Worker recovers durable outbox without an OA or Live visit.
  await operations.scheduled({},env);
  assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox WHERE delivered_at IS NULL').n,0);
  assert.equal(calls,2);
  await ok(await liveCall('',final));assert.equal(calls,2);
  assert.equal((await ok(await local('/api/predictions/manage',retry))).pending,0);
  const correction={...raw,chart_revision:2,final:{left:0,right:2}};
  await ok(await liveCall('',correction),503);
  assert.equal(query("SELECT count(*) n FROM oa_prediction_corrections WHERE status='pending'").n,0);
  const conflict=await ok(await liveCall('',correction));
  assert.equal(conflict.correction,'pending');assert(holds.has(conflict.correction_id));
  await ok(await local('/api/predictions/manage',{...base,result_revision:1,action:'correction',confirmed:true,decision:'accepted',correction_id:conflict.correction_id}),409);
  await ok(await local('/api/event/release',{...base,action:'withdraw',confirmed:true}),409);
  const rejection=await ok(await local('/api/predictions/manage',{...base,result_revision:1,action:'correction',confirmed:true,decision:'rejected',correction_id:conflict.correction_id}));
  assert.equal(rejection.hold_pending,true);assert(holds.has(conflict.correction_id));
  await operations.scheduled({},env);
  assert.equal(holds.size,0);assert.equal(query('SELECT count(*) n FROM oa_prediction_reconciliation WHERE hold_released_at IS NULL').n,0);
  assert.equal((await ok(await mainCall('mine',{}))).summary.points,3);
  assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox').n,2);
  assert.equal(calls,2);
 }finally{f.restore();f.DB.native.close();}
});

// Imported current-season teams use UUIDs; round-robin key uses colon-delimited IDs.
test('current Spring group binding accepts real compound match keys and rejects a historical series/team order',async()=>{
 const f=await fixture();try{
  await ok(await f.local('/api/event/release',{...f.base,release_revision:0,action:'publish',confirmed:true}));
  const groupKey=`2027-spring:A:r1:${subjects[0]}-${subjects[1]}`;
  const source={series_id:'2027-spring',match_key:groupKey,left_id:subjects[0],right_id:subjects[1]};
  const bind={...f.base,...source,action:'bind',confirmed:true};
  await ok(await f.local('/api/predictions/manage',{...bind,series_id:'2026-autumn'}),409);
  await ok(await f.local('/api/predictions/manage',{...bind,left_id:subjects[1],right_id:subjects[0]}),409);
  await ok(await f.local('/api/predictions/manage',bind));
  assert.equal((await ok(await f.liveCall('/lookup',{series_id:source.series_id,match_key:source.match_key}))).match_key,groupKey);
  const records={matches:{games:{'2027-spring':[
   {id:'game1',ourId:subjects[0],oppId:subjects[1],matchKey:groupKey,result:'win'},
   {id:'game2',ourId:subjects[1],oppId:subjects[0],matchKey:groupKey,result:'lose'}]}},
   bracket:{'2027-spring':{groupBestOf:3}},library:{series:[{id:'2027-spring',teams:subjects.map(id=>({id,name:id,group:'A'}))}]}};
  const index={manifestVersion:2,source:'r2',revision:1,publishedAt:f.advance(),charts:[{name:'overview',png:{sha256:hash}}]};
  const answer=await publishSpringPredictionChart({...f.env,PKC_PREDICTIONS_LIVE_ENABLED:'1'},{seriesId:'2027-spring',gameId:'game1',index},{read:async n=>({data:records[n]}),post:(url,init)=>worker.fetch(new Request(url,init),f.env)});
  assert.equal(answer.state,'delivered');
  assert.deepEqual((await ok(await f.mainCall('public'))).matches[0].result,{a:2,b:0});
 }finally{f.restore();}
});

test('persistent Live queue → OA actual D1 → HKUL SQL actual wallet: eventual final and lost credit acknowledgement',async()=>{
 const f=await fixture(),transport=globalThis.fetch;let pg;
 const require=createRequire(process.env.PKC_PGLITE_MODULE?join(process.env.PKC_PGLITE_MODULE,'package.json'):import.meta.url);
 const {PGlite}=require('@electric-sql/pglite');const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
 try{
  pg=new PGlite({extensions:{pgcrypto}});
  const root=new URL('../../../main-site/',import.meta.url);
  await pg.exec(await readFile(new URL('tools/office-preview/points-shop-fixture.sql',root),'utf8'));
  await pg.exec(`create table auth.users(id uuid primary key);
    insert into auth.users values ('${subjects[0]}'),('${subjects[1]}');
    create table public.r16_wallets(user_id uuid primary key,balance integer not null);
    create table public.r16_entries(status text not null);create table public.r16_ledger(user_id uuid,amount integer);
    insert into public.r16_wallets values ('${subjects[0]}',17);insert into public.r16_ledger values ('${subjects[0]}',17);`);
  await pg.exec(await readFile(new URL('database/points-wallet-continuity.sql',root),'utf8'));
  await pg.exec(await readFile(new URL('database/points-award-bridge-credential.sql',root),'utf8'));
  const secret='9'.repeat(64);
  await pg.query("insert into pkc_points_wallet.award_bridge_auth(season,key_hash,enabled) values('2027-spring',encode(sha256(convert_to($1,'UTF8')),'hex'),true)",[secret]);
  f.env.OA_POINTS_AWARDS_ENABLED='1';f.env.PKC_POINTS_AWARD_SECRET=secret;
  let awardCalls=0;
  globalThis.fetch=async(url,init)=>{
   if(url!==auth+'/rest/v1/rpc/pkc_points_award_bridge_v1')return transport(url,init);
   assert.equal(init.headers.apikey,f.env.OA_MAIN_PUBLIC_KEY);const p=JSON.parse(init.body);
   await pg.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-pkc-points-award':init.headers['x-pkc-points-award']})]);
   await pg.exec('set role anon');let ack;try{ack=(await pg.query('select public.pkc_points_award_bridge_v1($1,$2,$3,$4,$5,$6::jsonb) v',[p.p_season,p.p_match_id,p.p_match_version,p.p_release_revision,p.p_result_revision,JSON.stringify(p.p_awards)])).rows[0].v;}finally{await pg.exec('reset role');}
   if(++awardCalls===1)throw Error('deliberately lost wallet acknowledgement');return Response.json(ack);
  };
  await ok(await f.local('/api/event/release',{...f.base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await f.local('/api/predictions/manage',{...f.base,...f.source,action:'bind',confirmed:true}));
  await ok(await f.mainCall('vote',{...f.base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0},subjects[0]));
  await ok(await f.mainCall('vote',{...f.base,request_id:crypto.randomUUID(),winner:'a',score_a:null,score_b:null},subjects[1]));
  const at=f.advance();
  const game=(id,ourId=subjects[0],oppId=subjects[1],result='win')=>({id,matchKey:'R16-1',ourId,oppId,result});
  const records={matches:{games:{'2027-spring':[game('game1')]}},bracket:{'2027-spring':{draw:[{a:subjects[0],b:subjects[1]},{a:'c',b:'d'}],bestOf:{'R16-1':3}}},library:{series:[{id:'2027-spring',teams:[...subjects,'c','d'].map(id=>({id,name:id}))}]}};
  const index={manifestVersion:2,source:'r2',revision:1,publishedAt:at,charts:[{name:'overview',png:{sha256:hash}}]};
  let now=Date.parse(at),alarm=null;const saved=new Map();const storage={get:async k=>structuredClone(saved.get(k)),put:async(k,v)=>saved.set(k,structuredClone(v)),setAlarm:async a=>{alarm=a;},deleteAlarm:async()=>{alarm=null;}};
  const liveEnv={...f.env,PKC_PREDICTIONS_LIVE_ENABLED:'1',PKC_PREDICTIONS_QUEUE_ENABLED:'1'};
  const hooks={now:()=>now,index:async()=>index,publish:(job,i)=>publishSpringPredictionChart(liveEnv,{seriesId:'2027-spring',gameId:job.gameId,index:i,skipInterim:job.ackRevision===i.revision},{read:async n=>({data:records[n]}),post:(url,init)=>worker.fetch(new Request(url,init),f.env)})};
  let queue=new SpringDeliveryQueue({storage},liveEnv,hooks);
  const req=(action,body)=>new Request('https://spring-delivery.internal/'+action,{method:'POST',body:JSON.stringify(body)});
  assert.equal((await queue.fetch(req('enqueue',{seriesId:'2027-spring',gameId:'game1'}))).status,200);
  now=alarm;await queue.alarm();assert.equal((await ok(await f.mainCall('public'))).matches[0].status,'waiting');assert.equal(awardCalls,0);
  const chart=await f.mainCall('chart?match_id='+match);assert.equal(chart.status,200);assert.deepEqual(Buffer.from(await chart.arrayBuffer()),png);
  records.matches.games['2027-spring'].push(game('game2',subjects[1],subjects[0],'lose'));
  queue=new SpringDeliveryQueue({storage},liveEnv,hooks);await queue.fetch(req('wake',{}));now=alarm;await queue.alarm();assert.equal(alarm,null);
  assert.equal((await ok(await f.mainCall('public'))).matches[0].status,'settled');assert.equal(awardCalls,1);
  assert.equal(f.query('SELECT count(*) n FROM oa_prediction_point_outbox WHERE delivered_at IS NULL').n,2);
  const {default:retryWorker}=await import('./points-operations-worker.mjs');await retryWorker.scheduled({},f.env);assert.equal(awardCalls,2);
  assert.equal(f.query('SELECT count(*) n FROM oa_prediction_point_outbox WHERE delivered_at IS NULL').n,0);
  const balances=Object.fromEntries((await pg.query('select user_id,balance from pkc_points_wallet.accounts')).rows.map(r=>[r.user_id,Number(r.balance)]));
  assert.deepEqual(balances,{[subjects[0]]:20,[subjects[1]]:1});
  assert.equal(Number((await pg.query('select count(*) n from pkc_points_wallet.entries')).rows[0].n),3);
 }finally{f.restore();f.DB.native.close();await pg?.close();}
});

test('prediction points bridge never commits redirect acknowledgements or follows credentials',async()=>{
 const f=await fixture();f.env.OA_POINTS_AWARDS_ENABLED='1';f.env.PKC_POINTS_AWARD_SECRET='f'.repeat(64);
 const {deliverPredictionPoints,holdPredictionCorrection}=await import('./prediction-points.mjs');
 try{
  f.run('INSERT INTO oa_prediction_point_releases VALUES(?,?,?,?,?,?,?,?,?,?,?)','2027-spring',match,1,1,1,2,0,3,1,'live',f.releaseStart);
  f.run('INSERT INTO oa_prediction_point_outbox VALUES(?,?,?,?,NULL)',match,subjects[0],3,f.releaseStart);
  let calls=0,reads=0;globalThis.fetch=async(url,init)=>{calls++;assert(url.startsWith(auth+'/rest/v1/rpc/pkc_points_'));assert.equal(init.redirect,'manual');
    const response=new Response(JSON.stringify({ok:true,count:1,active:true}),{status:302,headers:{Location:'https://foreign.invalid/steal'}});response.json=async()=>{reads++;throw Error('must not parse redirect');};return response;};
  assert.deepEqual(await deliverPredictionPoints(f.env,match),{delivered:0,pending:1});assert.equal(calls,1);assert.equal(reads,0);
  assert.equal(f.query('SELECT delivered_at FROM oa_prediction_point_outbox WHERE match_id=?',match).delivered_at,null);
  await assert.rejects(holdPredictionCorrection(f.env,'2027-spring',match,'9'.repeat(64)),e=>e.status===503);assert.equal(calls,2);assert.equal(reads,0);
 }finally{f.restore();}
});

test('prediction chart proxy rejects a redirect rather than exposing an unverified chart',async()=>{
 const f=await fixture(),{mainCall,liveCall,local,base,source,query}=f;
 try{
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:f.advance(),final:null};
  await ok(await liveCall('',raw));const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,init)=>{
   if(!url.startsWith('https://live.pkc.example.invalid/'))return original(url,init);
   calls++;assert.equal(init.redirect,'manual');return new Response(png,{status:302,headers:{Location:'https://foreign.invalid/steal','Content-Type':'image/png',ETag:'"sha256-'+hash+'"'}});
  };
  const response=await mainCall('chart?match_id='+match);assert.equal(response.status,409);assert.equal(calls,1);
  assert.equal(query('SELECT count(*) n FROM oa_prediction_charts').n,1);
 }finally{f.restore();}
});

test('actual early kickoff immediately closes prediction changes and accepts its valid post-kickoff chart',async()=>{
 const f=await fixture();
 try{
  f.env.OA_FORMAL_RULINGS_ENABLED='1';
  const {base,source,local,mainCall,liveCall,run,query}=f;
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  const payload={...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0};
  await ok(await mainCall('vote',payload));
  const early=new Date(Date.now()-60000).toISOString(),chartAt=new Date().toISOString();
  run("INSERT INTO oa_match_operations(id,match_id,match_version,snapshot_json,state_json,version,created_at,updated_at,started_at) VALUES('early',?,1,'{}','{}',1,?,?,?)",match,early,early,early);
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'closed');
  await ok(await mainCall('vote',{...payload,request_id:crypto.randomUUID(),winner:'b',score_a:0,score_b:2}),409);
  assert.equal(query('SELECT winner FROM oa_prediction_votes').winner,'a');
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:chartAt,final:null};
  await ok(await liveCall('',{...raw,chart_published_at:new Date(Date.parse(early)-1).toISOString()}),409);
  await ok(await liveCall('',raw));
  assert.equal((await ok(await mainCall('public'))).matches[0].status,'waiting');
  const final={...raw,final:{left:2,right:0}};
  await ok(await liveCall('',final),409);
  run("UPDATE oa_match_operations SET state_json=?,version=version+1 WHERE id='early'",JSON.stringify({phase:'complete',score:{a:0,b:2},game:null}));
  await ok(await liveCall('',final),409);
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,0);
  run("UPDATE oa_match_operations SET state_json=?,version=version+1 WHERE id='early'",JSON.stringify({phase:'complete',score:{a:2,b:0},game:null}));
  await ok(await liveCall('',final));
  assert.equal(query('SELECT COUNT(*) n FROM oa_prediction_results').n,1);
 }finally{f.restore();}
});

test('first spendable award after points-off result must recheck current OA evidence',async()=>{
 const f=await fixture();try{
  const {base,source,local,mainCall,liveCall,run,query,env}=f;
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  await ok(await mainCall('vote',{...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0}));
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:f.advance(),final:{left:2,right:0}};
  await ok(await liveCall('',raw));
  assert.equal(query('SELECT count(*) n FROM oa_prediction_results').n,1);assert.equal(query('SELECT count(*) n FROM oa_prediction_point_releases').n,0);
  const conflicting=JSON.stringify({phase:'complete',score:{a:0,b:2},game:null});
  run("INSERT INTO oa_match_operations(id,match_id,match_version,snapshot_json,state_json,version,created_at,updated_at,started_at) VALUES('late-proof',?,1,'{}',?,1,?,?,?)",match,conflicting,raw.chart_published_at,raw.chart_published_at,raw.chart_published_at);
  env.OA_POINTS_AWARDS_ENABLED='1';env.OA_FORMAL_RULINGS_ENABLED='1';
  const revised={...raw,chart_revision:2,chart_published_at:f.advance(8000)};
  await ok(await liveCall('',raw),409); // exact replay cannot mint either
  await ok(await liveCall('',revised),409);assert.equal(query('SELECT count(*) n FROM oa_prediction_point_releases').n,0);assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox').n,0);
  run("UPDATE oa_match_operations SET state_json=?,version=version+1 WHERE id='late-proof'",JSON.stringify({phase:'complete',score:{a:2,b:0},game:null}));
  await ok(await liveCall('',revised));assert.equal(query('SELECT count(*) n FROM oa_prediction_point_releases').n,1);assert.equal(query('SELECT points FROM oa_prediction_point_outbox').points,3);
  await ok(await liveCall('',revised));assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox').n,1);
 }finally{f.restore();f.DB.native.close();}
});

test('points-off pending or previously accepted correction cannot automatically mint raw revision one',async()=>{
 const f=await fixture();try{
  const {base,source,local,mainCall,liveCall,query,env}=f;
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  await ok(await local('/api/predictions/manage',{...base,...source,action:'bind',confirmed:true}));
  await ok(await mainCall('vote',{...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0}));
  const raw={...base,...source,season:'2027-spring',game_id:'game1',chart_revision:1,chart_hash:hash,chart_published_at:f.advance(),final:{left:2,right:0}};
  await ok(await liveCall('',raw));
  const correction=await ok(await liveCall('',{...raw,chart_revision:2,chart_published_at:f.advance(8000),final:{left:0,right:2}}));assert.equal(correction.correction,'pending');
  env.OA_POINTS_AWARDS_ENABLED='1';const later={...raw,chart_revision:3,chart_published_at:f.advance(12000)};
  await ok(await liveCall('',later),409);assert.equal(query('SELECT count(*) n FROM oa_prediction_point_releases').n,0);
  env.OA_POINTS_AWARDS_ENABLED='0';await ok(await local('/api/predictions/manage',{...base,result_revision:1,action:'correction',confirmed:true,decision:'accepted',correction_id:correction.correction_id}));
  env.OA_POINTS_AWARDS_ENABLED='1';await ok(await liveCall('',{...later,final:{left:0,right:2}}),409);assert.equal(query('SELECT count(*) n FROM oa_prediction_point_outbox').n,0);
 }finally{f.restore();f.DB.native.close();}
});

test('current-season viewer history and duplicate request replay retain same-season records but exclude a different season',async()=>{
 const f=await fixture();const {mainCall,local,base,query,run}=f;
 try{
  await ok(await local('/api/event/release',{...base,release_revision:0,action:'publish',confirmed:true}));
  const own={...base,request_id:crypto.randomUUID(),winner:'a',score_a:2,score_b:0};
  await ok(await mainCall('vote',own));
  const oldMatch=crypto.randomUUID(),otherTeams=subjects.map(id=>'season:2027-autumn:'+id),at=new Date(Date.now()-60000).toISOString();
  for(const team of otherTeams)run('INSERT INTO teams VALUES(?,?,1,?,?)',team,team,at,at);
  run('INSERT INTO matches VALUES(?,?,?,?,?,?,3,?,?,1,NULL,NULL,NULL,NULL,0,1,?,?)',oldMatch,'other-r1',1,'Synthetic future',...otherTeams,f.releaseStart,'ref',at,at);
  run('INSERT INTO oa_prediction_votes VALUES(?,?,?,?,?,?,?,?)',oldMatch,1,1,subjects[0],'a',2,0,at);
  const other={...own,match_id:oldMatch,request_id:crypto.randomUUID()};
  const otherKeys=[oldMatch,1,1,'a',2,0];
  const digest=await (await import('./common.mjs')).digest(JSON.stringify(otherKeys));
  run('INSERT INTO oa_prediction_requests VALUES(?,?,?,?)',subjects[0],other.request_id,digest,JSON.stringify({prediction:{match_id:oldMatch,match_version:1,release_revision:1,winner:'a',score_a:2,score_b:0}}));
  const current=await ok(await mainCall('mine',{}));assert.equal(current.predictions.length,1);assert.equal(current.predictions[0].match_id,match);
  await ok(await mainCall('vote',other),409);
  assert.deepEqual(await ok(await mainCall('vote',own)),{prediction:{match_id:match,match_version:1,release_revision:1,winner:'a',score_a:2,score_b:0}});
  assert.equal(query('SELECT count(*) n FROM oa_prediction_votes').n,2,'both historical rows remain stored');
 }finally{f.restore();}
});
