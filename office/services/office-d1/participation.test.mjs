import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';
import {authenticate} from './auth.mjs';
import {batch,guard,activePredicate,digest,one,all,stmt,participationTeamActive} from './common.mjs';
const origin='https://oa.pkc.example.invalid',season='2027-spring',team='1a1a1a1a-0000-4000-8000-000000000001',team2='2b2b2b2b-0000-4000-8000-000000000002',sid='spring27:'+team,other='spring27:'+team2;
const subject='3c3c3c3c-0000-4000-8000-000000000003',at=()=>new Date().toISOString(),plus=ms=>new Date(Date.now()+ms).toISOString();
const raw={chair:'a'.repeat(64),admin:'b'.repeat(64),captain:'c'.repeat(64),dual:'d'.repeat(64),member:'e'.repeat(64),other:'f'.repeat(64)};
const request=(role,path='/api/participation',payload)=>new Request(origin+path,{method:payload?'POST':'GET',headers:{cookie:'__Host-pkc_oa='+raw[role],...(payload?{Origin:origin,'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
async function fixture(real){
 let DB,dispose=()=>{};
 if(real){
  const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');
  const mf=new Miniflare({workers:[{config:{name:'participation-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("ok")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000072'}}}}]});dispose=()=>mf.dispose();
  DB=await mf.getD1Database('DB');
  const folder=new URL('./migrations/',import.meta.url);
  for(const path of [new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>f.endsWith('.sql')).sort().map(f=>new URL(f,folder))]){
   const sql=await readFile(path,'utf8');for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(x=>x.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await DB.prepare(part).run();
  }
 }else DB=await createTestDb();
 const env={DB,OA_PARTICIPATION_FREEZE_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_ROSTER_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_FORMAL_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'1'.repeat(64)};
 const run=(q,...a)=>stmt(DB,q,...a).run();
 await run('UPDATE release_control SET internal_enabled=1 WHERE singleton=1');
 for(const [i,t,name] of [[1,team,'Synthetic A'],[2,team2,'Synthetic B']]){
  await run('INSERT INTO teams VALUES(?,?,1,?,?)','spring27:'+t,name,at(),at());
  await run('INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)',season,t,name,i);
  await run("INSERT INTO oa_team_participation_authority VALUES(?,?,'active',0,?)",season,t,at());
 }
 await run('INSERT INTO oa_team_participation_sync_state VALUES(?,1,?,1)',season,at());
 for(const [i,name,role,tid,s] of [[1,'chair','chair',null,null],[2,'admin','admin',null,null],[3,'captain','captain',sid,subject],[4,'dual','member',sid,'4d4d4d4d-0000-4000-8000-000000000004'],[5,'member','member',sid,'5e5e5e5e-0000-4000-8000-000000000005'],[6,'other','captain',other,'6f6f6f6f-0000-4000-8000-000000000006']]){
  await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',name,name,role,tid,String(i).repeat(64),s?'hkul-main':null,s,at(),at());
  const hash=await digest(raw[name]);await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,name,plus(600000),at());
  if(name==='dual'){await run('INSERT INTO oa_admin_grants VALUES(?,?,?)',name,'chair',at());await run("INSERT INTO oa_session_identities VALUES(?,'admin')",hash);}
 }
 for(const [mid,time] of [['past',plus(-60000)],['future',plus(3600000)]])await run('INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES(?,?,1,\'Synthetic\',?,?,3,?,\'admin\',1,1,1,?,?)',mid,mid,sid,other,time,at(),at());
 return {DB,env,run,dispose};
}
async function flow(real){
 const {DB,env,run,dispose}=await fixture(real),original=globalThis.fetch;
 let calls=0,remote='timeout',eventId;
 globalThis.fetch=async (url,opts)=>{
  assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_oa_accepted_team_status_v1');assert.equal(opts.headers['x-pkc-control'],'1'.repeat(64));
  const p=JSON.parse(opts.body);assert.deepEqual(p,{p_team_id:team,p_event_id:eventId,p_expected_revision:0,p_status:'withdrawn',p_decision_ref:'REF-FINAL-A',p_actor:'chair'});calls++;
  assert.equal((await one(DB,'SELECT state FROM oa_team_participation_freezes WHERE event_id=?',eventId)).state,'pending');
  if(remote==='timeout')throw Error('synthetic timeout after possible commit');
  return Response.json({team_id:team,event_id:remote==='malformed'?team2:eventId,season,status:'withdrawn',revision:1});
 };
 const call=async(role,payload,path)=>{const r=await worker.fetch(request(role,path,payload),env);return [r.status,await r.json()]};
 try{
  const stale=await authenticate(request('captain'),env),before=await all(DB,'SELECT * FROM matches ORDER BY id');
  const propose={action:'propose',confirmed:true,team_id:team,kind:'withdrawn',decision_ref:'REF-FINAL-A',reason:'Synthetic confirmed decision'};
  assert.equal((await call('admin',propose))[0],403);
  assert.equal((await call('captain',propose))[0],403);
  for(const decision_ref of ['中文公告','REF A',' REF-A','REF-A ','X'.repeat(129)]){
   assert.equal((await call('chair',{...propose,decision_ref}))[0],400,'reject incompatible HKUL reference');
  }
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_team_participation_decisions')).n,0);
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_team_participation_freezes')).n,0);
  assert.equal(calls,0);
  const p=await call('chair',propose);assert.equal(p[0],200,JSON.stringify(p));eventId=p[1].event_id;
  assert.equal((await call('chair',{...propose,team_id:team2}))[0],409,'reference already reserved for another team');
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_team_participation_freezes')).n,0);
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_team_participation_decisions')).n,1);
  assert.equal(calls,0);
  const effective={action:'effective',confirmed:true,decision_id:eventId,delivery_reference:'DELIVERY-A',impact_confirmed:true};
  assert.equal((await call('chair',effective))[0],409,'no independent review');
  assert.equal((await call('dual',{action:'review',confirmed:true,decision_id:eventId,reference:'CHECK-A'}))[0],403,'own team conflict');
  const rev=await call('admin',{action:'review',confirmed:true,decision_id:eventId,reference:'CHECK-A'});assert.equal(rev[0],200,JSON.stringify(rev));
  const pending=await call('chair',effective);assert.deepEqual(pending,[200,{state:'pending',event_id:eventId}]);assert.equal(calls,1);
  assert.equal((await call('captain',undefined,'/api/session'))[0],401);assert.equal((await call('member',undefined,'/api/session'))[0],401);
  assert.equal((await call('other',undefined,'/api/session'))[0],200);
  const dual=await call('dual',undefined,'/api/session');assert.equal(dual[0],200);assert.equal(dual[1].user.role,'admin');assert.equal(dual[1].user.player_access_blocked,true);
  assert.equal((await call('dual',{identity:'player'},'/api/auth/identity'))[0],403);
  const a=activePredicate(stale);assert.equal(await one(DB,'SELECT 1 WHERE '+a.sql,...a.params),null);
  await assert.rejects(batch(DB,[guard(DB,stale,'synthetic.stale','x'),stmt(DB,"UPDATE matches SET version=version+1 WHERE id='future'")]));
  assert.deepEqual(await all(DB,'SELECT * FROM matches ORDER BY id'),before);
  const board=await call('chair');assert.equal(board[0],200,JSON.stringify(board));assert.equal(board[1].affected.length,2);assert.deepEqual(new Set(board[1].affected.map(x=>x.disposition)),new Set(['manual_history_review','manual_future_review']));
  assert.equal((await call('dual'))[1].decisions.length,0);
  assert.equal((await call('chair',effective))[0],409,'cannot duplicate effective event');
  remote='malformed';assert.equal((await call('chair',{action:'retry',confirmed:true,decision_id:eventId}))[1].state,'pending');
  remote='ok';assert.deepEqual(await call('chair',{action:'retry',confirmed:true,decision_id:eventId}),[200,{state:'confirmed',event_id:eventId}]);assert.equal(calls,3);
  assert.deepEqual(await call('chair',{action:'retry',confirmed:true,decision_id:eventId}),[200,{state:'confirmed',event_id:eventId}]);assert.equal(calls,3,'confirmed replay no RPC');
  assert.equal((await call('chair',{...propose,team_id:team2}))[0],409,'effective reference cannot be reused');
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_team_participation_freezes')).n,1);
  assert.equal(calls,3);
  assert.equal(await participationTeamActive(env,sid),false);assert.equal(await participationTeamActive(env,other),true);
  assert.equal((await call('chair',{action:'cancel',confirmed:true,decision_id:eventId,reference:'undo'}))[0],409,'effective freeze cannot be cancelled');
  const independent=await call('chair',{...propose,team_id:team2,kind:'disqualified',decision_ref:'REF-FINAL-A/TEAM-B'});
  assert.equal(independent[0],200,JSON.stringify(independent));
  assert.equal((await call('dual',{action:'review',confirmed:true,decision_id:independent[1].event_id,reference:'OTHER-CHECK'}))[0],200,'frozen-team admin can independently review another team');
  assert.equal((await call('dual',{action:'review',confirmed:true,decision_id:eventId,reference:'SELF-CHECK'}))[0],403,'frozen-team admin retains own-team conflict');
  await run("UPDATE oa_team_participation_sync_state SET healthy=0 WHERE season=?",season);assert.equal(await participationTeamActive(env,other),false);assert.equal((await call('other',undefined,'/api/session'))[0],401);
  assert.equal((await call('admin',undefined,'/api/session'))[0],200);
  assert.deepEqual(await all(DB,'SELECT * FROM matches ORDER BY id'),before);
  // Re-login cannot restore a frozen player, even when the upstream read is
  // stale; independent admin remains active with original team conflict.
  const dualSubject='4d4d4d4d-0000-4000-8000-000000000004',memberSubject='5e5e5e5e-0000-4000-8000-000000000005',historicalSubject='7a7a7a7a-0000-4000-8000-000000000007';
  const key=await digest('pkc-roster-v1\0'+season+'\0'+historicalSubject);
  await run('INSERT INTO oa_accepted_roster_members VALUES(?,?,?,?,?)',season,key,team,'Former Player','member');
  await run("INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES('former','Former','admin',NULL,1,1,1,?,'hkul-main',?,?,?)",'8'.repeat(64),historicalSubject,at(),at());
  env.OA_MAIN_PUBLIC_KEY='LOCAL_ONLY_PUBLISHABLE_KEY';
  let loggingSubject;
  globalThis.fetch=async(url)=>{
   if(url.endsWith('/auth/v1/user'))return Response.json({id:loggingSubject});
   if(url.endsWith('pkc_oa_registration_identity_v1'))return Response.json(loggingSubject===historicalSubject?null:{season,team_id:team,team_name:'Synthetic A',role:'member',alias:'Synthetic Player'});
   throw Error('unexpected auth route');
  };
  const login=async(subject)=>{
   loggingSubject=subject;
   const payload=Buffer.from(JSON.stringify({iss:'https://example-project.supabase.invalid/auth/v1',sub:subject,role:'authenticated',exp:Math.floor(Date.now()/1000)+1200})).toString('base64url');
   const response=await worker.fetch(new Request(origin+'/api/auth/main/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({accessToken:'aa.'+payload+'.cc'})}),env);
   return response;
  };
  assert.equal((await login(memberSubject)).status,403);
  for(const sub of [dualSubject,historicalSubject]){
   const loginResponse=await login(sub);assert.equal(loginResponse.status,200,await loginResponse.clone().text());
   const user=(await loginResponse.json()).user;assert.equal(user.role,'admin');assert.equal(user.player_access_blocked,true);
   const cookie=loginResponse.headers.get('Set-Cookie').split(';')[0];
   const actual=await authenticate(new Request(origin+'/api/session',{headers:{cookie}}),env);
   assert.equal(actual.own_team_id,sid);assert.equal(actual.role,'admin');assert.equal(actual.player_access_blocked,true);
  }
 }finally{globalThis.fetch=original;await dispose();}
}
test('formal team participation is independent, fail-closed and idempotent (SQLite)',()=>flow(false));
test('formal team participation is independent, fail-closed and idempotent (real D1)',{skip:process.env.PKC_PARTICIPATION_REAL_D1!=='1'},()=>flow(true));
