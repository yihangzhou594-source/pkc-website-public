import test from 'node:test';
import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import {syncRoster} from './accepted-roster.mjs';
import {saveMatch,listTeams} from './matches.mjs';
import {eventRead} from './event.mjs';
import {digest} from './common.mjs';
import worker from './worker.mjs';
const season='2027-spring',uid=n=>n.toString(16).padStart(8,'0')+'-0000-4000-8000-000000000000';
const team=n=>({team_id:uid(n),team_name:'Team '+n,slot:n,roster_size:5,members:Array.from({length:5},(_,i)=>({subject:uid(100*n+i),alias:'Player '+n+'-'+i,role:i?'member':'captain'}))});
const teamId=n=>'spring27:'+uid(n);
test('synced accepted teams schedule without player OA logins; interval and authority protections remain active, no public release',async()=>{
 const DB=await createTestDb(),at=new Date().toISOString(),run=(q,...v)=>DB.native.prepare(q).run(...v),read=(q,...v)=>DB.native.prepare(q).all(...v);
 const env={DB,OA_ROSTER_SYNC_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'a'.repeat(64),OA_PUBLIC_ORIGIN:'https://oa.pkc.example.invalid'};
 const hash=await digest('d'.repeat(64));
 for(const [id,role,key] of [['chair','chair','b'],['ref','admin','c'],['other','admin','e']])run('INSERT INTO people(id,alias,role,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,1,1,1,?,?,?)',id,id,role,key.repeat(64),at,at);
 run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,'chair','2090-01-01T00:00:00.000Z',at);
 const actor={id:'chair',role:'chair',team_id:null,version:1,epoch:1,session_hash:hash};
 const teams=[team(1),team(2),team(3),team(4)]; let archived=false,admitted=teams.map(t=>t.team_id);
 const realFetch=globalThis.fetch;globalThis.fetch=async(url,opts)=>{
  assert.equal(opts.headers['x-pkc-control'],'a'.repeat(64));
  if(url.endsWith('pkc_oa_accepted_roster_v1'))return Response.json({season,archived,revision:1,as_of:new Date().toISOString(),team_count:4,member_count:20,teams});
  if(url.endsWith('pkc_event_control_v1')){assert.equal(JSON.parse(opts.body).p_action,'read');return Response.json({id:season,archived,team_ids:admitted});}
  throw Error('unexpected remote operation');
 };
 try{
  const initial=await syncRoster(env,actor,{confirmed:true});assert.equal(initial.team_count,4);assert.equal(initial.member_count,20);
  assert.equal(read('SELECT count(*) n FROM people')[0].n,3);assert.equal(read("SELECT count(*) n FROM people WHERE role IN ('captain','member')")[0].n,0);
  assert.equal((await listTeams(env,actor)).length,4);assert.equal((await eventRead('/api/event/schedule-policy',env,actor)).teams.length,4);
  const asset=await worker.fetch(new Request('https://oa.pkc.example.invalid/roster-admin.js'),{ASSETS:{fetch:()=>new Response('fixture-script',{headers:{'Content-Type':'text/javascript'}})}});
  assert.equal(asset.status,200);assert.equal(await asset.text(),'fixture-script');
  const response=await worker.fetch(new Request('https://oa.pkc.example.invalid/api/event/schedule-policy',{headers:{Cookie:'__Host-pkc_oa='+'d'.repeat(64)}}),env);assert.equal(response.status,200);assert.equal((await response.json()).teams.length,4);
  const payload={code:'X1',round:1,stage:'Draft',team_a:teamId(1),team_b:teamId(2),best_of:3,scheduled_at:'2027-03-03T18:00+08:00',duration_minutes:120,referee_id:'ref'};
  await saveMatch(env,actor,payload);
  await assert.rejects(saveMatch(env,actor,{...payload,code:'X2',team_b:teamId(3),scheduled_at:'2027-03-03T19:59+08:00',referee_id:'other'}),e=>e.status===409);
  admitted=admitted.filter(x=>x!==uid(4));assert.equal((await listTeams(env,actor)).length,3);
  await assert.rejects(saveMatch(env,actor,{...payload,code:'X3',team_a:teamId(3),team_b:teamId(4),scheduled_at:'2027-03-04T18:00+08:00',referee_id:'other'}),e=>e.status===409);
  archived=true;assert.equal((await listTeams(env,actor)).length,0);await assert.rejects(saveMatch(env,actor,{...payload,code:'X4',scheduled_at:'2027-03-05T18:00+08:00'}),e=>e.status===409);
  assert.equal(read('SELECT count(*) n FROM matches')[0].n,1);assert.equal(read('SELECT count(*) n FROM oa_event_releases')[0].n,0);assert.equal(read('SELECT count(*) n FROM matches WHERE published=1')[0].n,0);
 } finally {globalThis.fetch=realFetch;DB.native.close();}
});