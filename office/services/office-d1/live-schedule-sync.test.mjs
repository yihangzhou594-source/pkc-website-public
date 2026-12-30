import test from 'node:test';import assert from 'node:assert/strict';
import {buildLiveEnvelope,pushLiveSchedule} from './live-schedule-sync.mjs';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,as_of=new Date().toISOString();
const teams=[1,2].map(n=>({id:id(n),name:`Team ${n}`,slot:n,members:Array.from({length:5},(_,i)=>({id:(n*10+i).toString(16).padStart(64,'0'),alias:`P${n}-${i}`,role:i?'member':'captain'}))}));
const snapshot={state:{as_of,revision:1,team_count:2,member_count:10},teams};
const fixture={team_a:'spring27:'+id(1),team_b:'spring27:'+id(2),match_id:id(7),match_version:1,release_revision:1,action:'publish',valid:1,snapshot:JSON.stringify({code:'S1',round:1,best_of:3,scheduled_at:new Date(Date.now()+86400000).toISOString(),team_a_name:'Team 1',team_b_name:'Team 2',referee_name:'PRIVATE PERSON'})};
test('minimal envelope filters staff and uses historical release snapshot for tombstone',()=>{
 const data=buildLiveEnvelope(snapshot,[fixture]);assert.equal(data.fixtures[0].left_id,id(1));assert.ok(!JSON.stringify(data).includes('PRIVATE PERSON'));
 assert.equal(buildLiveEnvelope(snapshot,[{...fixture,action:'withdraw',valid:0,release_revision:2}]).fixtures[0].action,'withdraw');
 assert.throws(()=>buildLiveEnvelope(snapshot,[{...fixture,valid:0}]),/release/);
});
test('fixture identity is stable ID, not a mutable or ambiguous display name',()=>{
 const reversed={...fixture,team_a:'spring27:'+id(2),team_b:'spring27:'+id(1)};
 assert.throws(()=>buildLiveEnvelope(snapshot,[reversed]),/identity/);
 const duplicate={...snapshot,teams:[teams[0],{...teams[1],name:teams[0].name}]};
 assert.throws(()=>buildLiveEnvelope(duplicate,[fixture]),/identity/);
 const renamed={...snapshot,teams:[{...teams[0],name:'Renamed team'},teams[1]]};
 assert.throws(()=>buildLiveEnvelope(renamed,[fixture]),/identity/);
 assert.throws(()=>buildLiveEnvelope(snapshot,[{...fixture,team_a:id(1)}]),/identity/);
 assert.throws(()=>buildLiveEnvelope(snapshot,[{...fixture,team_a:'spring27:'+id(99)}]),/identity/);
});
test('sender gates empty and disabled, rejects redirect without reading or following',async()=>{
 let sent=0;const secret='a'.repeat(64),env={OA_LIVE_SYNC_ENABLED:'1',OA_ROSTER_SYNC_ENABLED:'1',OA_ROSTER_AUTO_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_LIVE_SYNC_SECRET:secret};
 const hooks={snapshot:async()=>snapshot,rows:async()=>[fixture],post:async(url,init)=>{sent++;assert.equal(url,'https://live.pkc.example.invalid/api/internal/oa-live-sync');assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer '+secret);return new Response('',{status:302,headers:{Location:'https://invalid.example'}});}};
 assert.equal((await pushLiveSchedule({},hooks)).state,'disabled');assert.equal(sent,0);
 assert.equal((await pushLiveSchedule(env,{...hooks,snapshot:async()=>({state:{...snapshot.state,team_count:0,member_count:0},teams:[]})})).state,'empty');assert.equal(sent,0);
 await assert.rejects(pushLiveSchedule(env,hooks));assert.equal(sent,1);
});
import {createTestDb} from './test-db.mjs';import {release} from './event-matches.mjs';import {readReleasedFixtures,bindConfirmedFixtures} from './live-schedule-sync.mjs';
test('real D1 release, withdraw tombstone and republish use immutable published data',async()=>{
 const DB=await createTestDb(),env={DB,OA_ROSTER_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1'},at='2026-12-01T00:00:00.000Z',start='2027-03-03T11:00:00.000Z';
 const run=(sql,...args)=>DB.native.prepare(sql).run(...args),a='spring27:'+id(1),b='spring27:'+id(2),mid=id(7),hash='a'.repeat(64),actor={id:'chair',role:'chair',team_id:null,version:1,epoch:1,session_hash:hash},admitted=new Set([a,b]);
 try{
  for(const [name,role] of [['chair','chair'],['ref','admin']])run('INSERT INTO people(id,alias,role,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,1,1,1,?,?,?)',name,name,role,name==='chair'?hash:'b'.repeat(64),at,at);
  run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,'chair','2030-01-01T00:00:00.000Z',at);
  for(const t of teams){run('INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)','2027-spring',t.id,t.name,t.slot);run('INSERT INTO teams VALUES(?,?,1,?,?)','spring27:'+t.id,t.name,at,at);}
  run("INSERT INTO matches VALUES(?, 'S1',1,'Draft',?,?,3,?,'ref',1,NULL,NULL,NULL,NULL,0,1,?,?)",mid,a,b,start,at,at);
  assert.deepEqual(await readReleasedFixtures(env),[]);
  await release(env,actor,{match_id:mid,match_version:1,release_revision:0,action:'publish',confirmed:true},admitted);
  let result=buildLiveEnvelope(snapshot,await readReleasedFixtures(env));assert.equal(result.fixtures[0].action,'publish');assert.equal(result.fixtures[0].scheduled_at,start);
  const activeEnv={...env,OA_LIVE_AUTO_BIND_ENABLED:'1',OA_PREDICTIONS_ENABLED:'1'};
  assert.deepEqual(await bindConfirmedFixtures(env,result.fixtures),{bound:0,unmapped:1});
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,result.fixtures),{bound:1,unmapped:0});
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,result.fixtures),{bound:1,unmapped:0});
  assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_prediction_bindings').get().n,1);
  await release(env,actor,{match_id:mid,match_version:1,release_revision:1,action:'withdraw',confirmed:true},admitted);
  run('UPDATE matches SET version=2,scheduled_at=? WHERE id=?','2027-03-04T11:00:00.000Z',mid);
  result=buildLiveEnvelope(snapshot,await readReleasedFixtures(env));assert.equal(result.fixtures[0].action,'withdraw');assert.equal(result.fixtures[0].scheduled_at,start);assert.equal(result.fixtures[0].match_version,1);
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,[{...result.fixtures[0],action:'publish',release_revision:1}]),{bound:0,unmapped:1});
  await release(env,actor,{match_id:mid,match_version:2,release_revision:2,action:'publish',confirmed:true},admitted);
  result=buildLiveEnvelope(snapshot,await readReleasedFixtures(env));assert.equal(result.fixtures[0].release_revision,3);assert.equal(result.fixtures[0].match_version,2);
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,result.fixtures),{bound:1,unmapped:0});
  assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_prediction_bindings').get().n,2);
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,[{...result.fixtures[0],release_revision:99}]),{bound:0,unmapped:1});
  await release(env,actor,{match_id:mid,match_version:2,release_revision:3,action:'withdraw',confirmed:true},admitted);
  run('UPDATE matches SET version=3,scheduled_at=? WHERE id=?','2027-03-05T11:00:00.000Z',mid);
  await release(env,actor,{match_id:mid,match_version:3,release_revision:4,action:'publish',confirmed:true},admitted);
  result=buildLiveEnvelope(snapshot,await readReleasedFixtures(env));
  run("INSERT INTO oa_prediction_bindings VALUES(?,3,5,'2027-spring','manual:old-key',?,?)",mid,id(1),id(2));
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,result.fixtures),{bound:0,unmapped:1});
  assert.equal(DB.native.prepare('SELECT match_key FROM oa_prediction_bindings WHERE release_revision=5').get().match_key,'manual:old-key');
  const old=id(8),past='2026-12-01T11:00:00.000Z';
  run("INSERT INTO matches VALUES(?, 'OLD',1,'Draft',?,?,3,?,'ref',1,NULL,NULL,NULL,NULL,1,1,?,?)",old,a,b,past,at,at);
  run("INSERT INTO oa_event_releases VALUES(?,1,1,'publish',?,'chair',1,?)",old,JSON.stringify({code:'OLD',round:1,best_of:3,scheduled_at:past,team_a_name:'Team 1',team_b_name:'Team 2',referee_name:'ref',director_name:null,commentator_name:null}),at);
  const oldFixture=buildLiveEnvelope(snapshot,await readReleasedFixtures(env)).fixtures.find(f=>f.match_id===old);
  assert.deepEqual(await bindConfirmedFixtures(activeEnv,[oldFixture]),{bound:0,unmapped:1});
  assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_prediction_bindings WHERE match_id=?').get(old).n,0);
 }finally{DB.native.close();}
});
