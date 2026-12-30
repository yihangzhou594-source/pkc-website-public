import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTestDb} from './test-db.mjs';
import {registrationItems} from './notifications.mjs';
import worker from './worker.mjs';
const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',auth='https://example-project.supabase.invalid';
const A='40d390b0-8e63-4d53-9d16-d120ad15dd4b', B='cf2f5ef3-ba7f-4e5b-9a2c-39ce2268c5e8',team='b8f7a8a1-ec33-42ce-a5f9-431ee30e84ba',join='b2aa6ce8-fb48-4980-8d65-09822c5ae3a3';
const token=subject=>['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({sub:subject,iss:auth+'/auth/v1',role:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'synthetic'].join('.');
test('registration projection is version-scoped, no PII or other team entries',()=>{
 const project=registrationItems({application:{state:'approved',version:2,uid:'3012345678'},review:{state:'ready',role:'captain',team_id:team,revision:'b'.repeat(64)},lobby:{own:{team,captain:true,revision:7},requests:[{request:join,alias:'Private name',contact:'private-wechat'}]}});
 assert.deepEqual(project.map(i=>i.kind),['registration_approved','team_submit','team_join_request']);
 assert(!JSON.stringify(project).includes('Private'));assert(!JSON.stringify(project).includes('3012345678'));
 assert.deepEqual(registrationItems({application:{state:'approved',version:1},review:{state:'no_team'},lobby:{own:null,requests:[{request:join}]}}).map(x=>x.kind),['registration_approved','team_create']);
});
test('registration notices respect withdrawal, accepted history and actual commitment capability',()=>{
 const project=value=>registrationItems(value).map(x=>[x.kind,x.action]);
 assert.deepEqual(project({application:{state:'returned',version:3,cancelled:true}}),[['registration_cancelled',false]]);
 assert.deepEqual(project({application:{state:'pending',version:3}}),[['registration_pending',false]]);
 for(const status of ['withdrawn','disqualified'])assert.deepEqual(project({application:{state:'approved',version:3},review:{state:'accepted',team_status:status,team_status_revision:2,accepted_at:'2027-01-03T00:00Z'}}),[['registration_'+status,false]]);
 const member={state:'incomplete',team_id:team,role:'member',membership_id:A,confirmed_at:null,version:'v1'};
 assert.deepEqual(project({application:{state:'approved',version:3},review:{...member,can_confirm:false}}),[['registration_approved',false]]);
 assert.deepEqual(project({application:{state:'approved',version:3},review:{...member,can_confirm:true}}),[['registration_approved',false],['team_commitment',true]]);
 assert.deepEqual(project({application:{state:'approved',version:3},review:{state:'accepted',team_status:'active',accepted_at:'2027-01-03T00:00Z'}}),[['registration_approved',false],['registration_accepted',false]]);
});
test('main read receipts are authorized, cross-user isolated, monotonic, idempotent and version scoped',async()=>{
 const DB=await createTestDb(),env={DB,OA_PUBLIC_ORIGIN:oa,OA_NOTIFICATIONS_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
 let version=1,returned=false,cancelled=false,terminal=false,contradictIdentity=false,real=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  const path=new URL(url).pathname;
  if(path.endsWith('/pkc_event_public_v1'))return Response.json({id:'2027-spring',registration_open:true,archived:false,schedule_public:false});
  const raw=options.headers.Authorization.split(' ')[1],subject=JSON.parse(Buffer.from(raw.split('.')[1],'base64url')).sub;
  if(path==='/auth/v1/user')return Response.json({id:subject,is_anonymous:false});
  if(path.endsWith('/pkc_spring_application_v2'))return Response.json({state:subject===A&&terminal?'approved':returned&&subject===A?'returned':'pending',cancelled:subject===A&&cancelled,version:subject===A?version:1,uid:'3012345678',name:'PRIVATE'});
  if(path.endsWith('/pkc_spring_review_v2'))return Response.json({state:'accepted',team_status:'withdrawn',team_status_revision:2,accepted_at:'2027-01-03T00:00Z'});
  if(path.endsWith('/pkc_oa_registration_identity_v1'))return Response.json(contradictIdentity?{season:'2027-spring',team_id:team,role:'captain'}:null);
  throw Error('unexpected upstream '+path);
 };
 const call=(subject,path='',payload,origin=main)=>worker.fetch(new Request(oa+'/api/notifications'+path,{method:payload?'POST':'GET',headers:{Origin:origin,...(subject?{Authorization:'Bearer '+token(subject)}:{}),...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})}),env);
 try{
  const res=await call(A),before=await res.json();assert.equal(res.status,200);assert.equal(res.headers.get('Access-Control-Allow-Origin'),main);assert.match(res.headers.get('Cache-Control'),/no-store/);
  assert.equal(before.unread,1);assert.equal(before.items[0].kind,'registration_pending');assert(!JSON.stringify(before).includes('PRIVATE'));
  const key=before.items[0].key;
  assert.equal((await call(null)).status,401);assert.equal((await call(A,'',undefined,'https://evil.example')).status,403);
  assert.equal((await call(A,'/read',{key:'a'.repeat(64)})).status,404);
  assert.equal((await call(A,'/read',{key,subject:B})).status,404);
  const [first,second]=await Promise.all([call(A,'/read',{key}),call(A,'/read',{key})]);
  assert.equal(first.status,200);assert.deepEqual(await first.json(),await second.json());
  assert.equal((await (await call(A)).json()).unread,0);assert.equal((await (await call(B)).json()).unread,1);
  returned=true;version=2;const latest=await(await call(A)).json();assert.notEqual(latest.items[0].key,key);assert.equal(latest.unread,1);assert.equal(latest.action_count,1);
  assert.equal((await call(A,'/read',{key})).status,404);
  cancelled=true;const cancelledProjection=await (await call(A)).json();assert.equal(cancelledProjection.items[0].kind,'registration_cancelled');assert.equal(cancelledProjection.action_count,0);assert.equal((await call(A,'/read',{key:latest.items[0].key})).status,404);
  cancelled=false;terminal=true;const past=await(await call(A)).json();assert.deepEqual(past.items.map(x=>x.kind),['registration_withdrawn']);assert.equal(past.action_count,0);assert.equal(past.items[0].time,null);contradictIdentity=true;assert.equal((await call(A)).status,503);contradictIdentity=false;
  const off=await worker.fetch(new Request(oa+'/api/notifications',{headers:{Origin:main,Authorization:'Bearer '+token(A)}}),{...env,OA_NOTIFICATIONS_ENABLED:'0'});assert.equal(off.status,404);
  assert.equal(DB.native.prepare('SELECT COUNT(*) AS n FROM oa_notification_receipts').get().n,1);
 }finally{globalThis.fetch=real;}
});
import {formalReceiptItems} from './notifications.mjs';
import {readFile} from 'node:fs/promises';
test('formal notifications require exact current recipient and actual delivery event; no ruling content',async()=>{
 const DB=await createTestDb({phase2:false}),db=DB.native;
 for(const name of ['002-phase2-control.sql','011-dual-identity.sql'])db.exec(await readFile(new URL('./migrations/'+name,import.meta.url),'utf8'));
 // Minimal agreed 017 read projection fixture; independent of 017 write implementation.
 db.exec(`CREATE TABLE oa_formal_rulings(id TEXT,match_id TEXT,match_version INTEGER,source_kind TEXT,cap_a TEXT,cap_a_epoch INTEGER,cap_b TEXT,cap_b_epoch INTEGER,subject_id TEXT,subject_epoch INTEGER,reason TEXT);
 CREATE TABLE oa_formal_ruling_events(ruling_id TEXT,action TEXT,at TEXT);
 UPDATE release_control SET internal_enabled=1;UPDATE oa_phase2_control SET adjudication_enabled=1,staff_cases_enabled=1;`);
 const at=new Date().toISOString(),expires=new Date(Date.now()+3600000).toISOString(),run=(sql,...args)=>db.prepare(sql).run(...args);
 for(const [id,name] of [['ta','Team A'],['tb','Team B']])run('INSERT INTO teams VALUES(?,?,1,?,?)',id,name,at,at);
 const actors={};
 for(const [i,id,role,t] of [[1,'cap-a','captain','ta'],[2,'cap-b','captain','tb'],[3,'ref','admin',null],[4,'subject','admin',null],[5,'chair','chair',null]]){
  const hash=String(i).repeat(64);run('INSERT INTO people VALUES(?,?,?, ?,1,1,1,?,NULL,NULL,?,?)',id,id,role,t,hash,at,at);
  run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,id,expires,at);
  actors[id]={id,role,team_id:t,epoch:1,version:1,session_hash:hash};
 }
 run('INSERT INTO matches VALUES(?,?,?,?,?,?,3,?,?,1,NULL,NULL,NULL,NULL,1,1,?,?)','match','M1',1,'Round','ta','tb',expires,'ref',at,at);
 run('INSERT INTO oa_formal_rulings VALUES(?,?,?,?,?,?,?,?,?,?,?)','ruling-a','match',1,'adjudication','cap-a',1,'cap-b',1,null,null,'PRIVATE REASON');
 run('INSERT INTO oa_formal_rulings VALUES(?,?,?,?,?,?,?,?,?,?,?)','ruling-staff','match',1,'staff',null,null,null,null,'subject',1,'PRIVATE STAFF');
 for(const [id,action] of [['ruling-a','issued'],['ruling-a','delivered_a'],['ruling-staff','issued'],['ruling-staff','delivered_subject']])run('INSERT INTO oa_formal_ruling_events VALUES(?,?,?)',id,action,at);
 const env={DB,OA_FORMAL_RULINGS_ENABLED:'1',OA_FORMAL_ENABLED:'1',OA_ADJUDICATION_ENABLED:'1',OA_STAFF_CASES_ENABLED:'1'};
 const result=await formalReceiptItems(env,actors['cap-a']);assert.equal(result.length,1);assert.equal(result[0].section,'adjudications');assert.equal(result[0].action,true);assert(!JSON.stringify(result).includes('PRIVATE'));
 assert.deepEqual(await formalReceiptItems(env,actors['cap-b']),[]);
 assert.deepEqual(await formalReceiptItems(env,actors.ref),[]);
 assert.deepEqual(await formalReceiptItems(env,actors.chair),[]);
 assert.equal((await formalReceiptItems(env,actors.subject))[0].section,'staff-cases');
 run('INSERT INTO oa_formal_ruling_events VALUES(?,?,?)','ruling-a','ack_a',at);
 assert.equal((await formalReceiptItems(env,actors['cap-a']))[0].action,false);
 assert.deepEqual(await formalReceiptItems(env,{...actors['cap-a'],epoch:2}),[]);
 assert.deepEqual(await formalReceiptItems({...env,OA_FORMAL_RULINGS_ENABLED:'0'},actors['cap-a']),[]);
});
