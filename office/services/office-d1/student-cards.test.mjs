import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fixture,makeForm} from './card-fixture.mjs';
import worker from './worker.mjs';
import {boundedCardBody,cleanPng} from './card-png.mjs';
const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');

async function withBucket(fn){
 const mf=new Miniflare({workers:[{config:{name:'cards-synthetic',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{CARDS:{type:'r2',name:'cards-synthetic-only'}}}}]});
 try{await fn(await mf.getR2Bucket('CARDS'));}
 finally{await mf.dispose();}
}
const nonceHeaders=({caseId,nonce})=>({'X-Card-Case':caseId,'X-Card-Nonce':nonce});
test('private PNG, one-use upload, explicit administrator grant, revocation, recusal and audited deletion',async()=>withBucket(async bucket=>{
 const {call,db,actors,image,service,advance,time,proof}=await fixture(bucket);
 assert.equal((await call('reserve','unknown')).status,403);
 proof.get(actors.player.subject).picsAccepted=false;
 assert.equal((await call('reserve','player')).status,403);
 proof.get(actors.player.subject).picsAccepted=true;
 const ticket=await (await call('reserve','player')).json();
 const headers=nonceHeaders(ticket);
 assert.equal((await call('upload','outsider',makeForm(image),headers)).status,409);
 assert.equal((await call('upload','player',makeForm(image),{...headers,Origin:'https://fake.example'})).status,403);
 const transfers=await Promise.all([call('upload','player',makeForm(image),headers),call('upload','player',makeForm(image),headers)]);
 assert.deepEqual(transfers.map(r=>r.status).sort(),[200,409]);
 assert.equal((await call('review','player',{caseId:ticket.caseId})).status,403);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,403);
 assert.equal((await call('grant','admin',{target:actors.admin.id,enabled:true})).status,403);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 const read=await call('review','admin',{caseId:ticket.caseId});
 assert.equal(read.status,200);
 assert.equal(read.headers.get('cache-control'),'no-store, private');
 const bytes=Buffer.from(await read.arrayBuffer());
 assert.equal(bytes.includes(Buffer.from('tEXt')),false);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);
 db.native.prepare('INSERT INTO oa_card_recusal VALUES(?,?)').run(actors.admin.id,ticket.caseId);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,403);
 db.native.prepare('DELETE FROM oa_card_recusal WHERE person_id=?').run(actors.admin.id);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:false})).status,200);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,403);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,409);
 assert.equal((await call('decision','chair',{caseId:ticket.caseId,result:'approved'})).status,403);
 assert.equal((await call('review','chair',{caseId:ticket.caseId})).status,403);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);
 assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,200);
 assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,409);
 const self=await (await call('reserve','reviewerSelf')).json();
 await call('upload','reviewerSelf',makeForm(image),nonceHeaders(self));
 await call('grant','chair',{target:actors.admin.id,enabled:true});
 assert.equal((await call('review','admin',{caseId:self.caseId})).status,403);
 const objectKey=db.native.prepare('SELECT object_key FROM oa_card_file WHERE id=?').get(ticket.caseId).object_key;
 assert(await bucket.head(objectKey));
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 assert.equal((await call('review','chair',{caseId:ticket.caseId})).status,403);
 assert.equal((await service.cleanup()).removed,2);
 assert.equal(await bucket.head(objectKey),null);
 assert.equal(db.native.prepare('SELECT applicant FROM oa_card_file WHERE id=?').get(ticket.caseId).applicant,null);
 await bucket.put(objectKey,bytes);
 assert.equal((await service.sweep()).removed,1);
 assert.equal(await bucket.head(objectKey),null);
 assert(db.native.prepare("SELECT count(*) n FROM oa_card_audit WHERE action='erase_verified'").get().n>=2);
}));

test('unauthorised reviewers cannot distinguish existing card cases from missing cases',async()=>withBucket(async bucket=>{
 const {call,actors,image}=await fixture(bucket);
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 const absent='00000000-0000-4000-8000-000000000000';
 for(const actor of ['unknown','player','admin','chair']){
  for(const action of ['review','decision']){
   const body=caseId=>({caseId,...(action==='decision'?{result:'approved'}:{})});
   assert.equal((await call(action,actor,body(ticket.caseId))).status,403);
   assert.equal((await call(action,actor,body(absent))).status,403);
  }
 }
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 assert.equal((await call('review','admin',{caseId:absent})).status,404);
 assert.equal((await call('review','admin',{})).status,404);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);
}));
test('chair card-review capability is explicit, audited and never permits self-review',async()=>withBucket(async bucket=>{
 const {call,env,actors,db,image}=await fixture(bucket);
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 assert.equal((await call('queue','chair',{})).status,403);
 assert.equal((await call('review','chair',{caseId:ticket.caseId})).status,403);
 const own=await (await call('reserve','chair')).json();
 assert.equal((await call('upload','chair',makeForm(image),nonceHeaders(own))).status,200);
 env.OA_CARD_CHAIR_REVIEW_ENABLED='1';
 const response=await call('queue','chair',{}); assert.equal(response.status,200); const queue=await response.json();
 assert(queue.cases.some(c=>c.case_id===ticket.caseId));
 assert(!queue.cases.some(c=>c.case_id===own.caseId));
 assert.equal((await call('review','chair',{caseId:own.caseId})).status,403);
 assert.equal((await call('decision','chair',{caseId:own.caseId,result:'approved'})).status,403);
 assert.equal((await call('decision','chair',{caseId:ticket.caseId,result:'approved'})).status,409);
 assert.equal((await call('review','chair',{caseId:ticket.caseId})).status,200);
 assert.equal((await call('decision','chair',{caseId:ticket.caseId,result:'approved'})).status,200);
 assert.equal(db.native.prepare("SELECT count(*) n FROM oa_card_audit WHERE actor_id=? AND action='read_returned'").get(actors.chair.id).n,1);
 env.OA_CARD_CHAIR_REVIEW_ENABLED='0';
 assert.equal((await call('review','chair',{caseId:ticket.caseId})).status,403);
}));
test('required maintenance heartbeat prevents collection while unhealthy and preserves pending status',async()=>withBucket(async bucket=>{
 const f=await fixture(bucket,undefined,{OA_CARD_HEALTH_REQUIRED:'1'});
 const {call,db,time,advance,image}=f;
 assert.equal((await call('reserve','player')).status,503);
 assert.equal((await call('status','player')).status,200);
 db.native.prepare('INSERT INTO oa_card_operations_health VALUES(1,0,NULL,?,?,0,NULL,?)').run(time(),time(),'not_needed');
 const response=await call('reserve','player');assert.equal(response.status,200);const ticket=await response.json();
 db.native.prepare("UPDATE oa_card_operations_health SET incident_since=?,notification='not_configured'").run(time());
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,503);
 assert.equal((await bucket.list()).objects.length,0);
 db.native.prepare("UPDATE oa_card_operations_health SET incident_since=NULL,notification='not_needed'").run();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 advance(13*60000);
 assert.equal((await call('reserve','outsider')).status,503);
 assert.equal((await call('status','player')).status,200);
}));
test('public maintenance liveness exposes only health and fails closed on preview or stale heartbeat',async()=>withBucket(async bucket=>{
 const f=await fixture(bucket,undefined,{OA_CARD_HEALTH_REQUIRED:'1',OA_PUBLIC_ORIGIN:'https://oa.pkc.example.invalid'});
 const route='https://oa.pkc.example.invalid/api/health/card-maintenance';
 const call=(url=route,method='GET')=>worker.fetch(new Request(url,{method}),f.env);
 const missing=await call();assert.equal(missing.status,503);assert.deepEqual(await missing.json(),{ok:false});
 f.db.native.prepare('INSERT INTO oa_card_operations_health VALUES(1,0,NULL,?,?,0,NULL,?)').run(f.time(),f.time(),'not_needed');
 const healthy=await call();assert.equal(healthy.status,200);assert.deepEqual(await healthy.json(),{ok:true});
 assert.equal((await call('https://preview.pages.dev/api/health/card-maintenance')).status,404);
 assert.equal((await call(route,'POST')).status,405);
 f.db.native.prepare('UPDATE oa_card_operations_health SET last_verified_at=?').run(new Date(Date.now()-13*60000).toISOString());
 assert.equal((await call()).status,503);
 f.env.OA_CARD_HEALTH_REQUIRED='0';assert.equal((await call()).status,404);
}));
test('invalid data, changed version, expired nonce, audit outage, storage outage and retry',async()=>withBucket(async bucket=>{
 let refuseRead=false,refuseWrite=false,refuseDelete=false,reads=0;
 const wrapped={
  put:(...x)=>refuseWrite?Promise.reject(Error('unavailable')):bucket.put(...x),
  head:(...x)=>bucket.head(...x),list:(...x)=>bucket.list(...x),
  get:(...x)=>{reads++;return refuseRead?Promise.reject(Error('unavailable')):bucket.get(...x);},
  delete:(...x)=>refuseDelete?Promise.reject(Error('unavailable')):bucket.delete(...x)
 };
 const {call,db,actors,image,service,advance,proof,time}=await fixture(wrapped);
 const owner=proof.get(actors.player.subject);
 const makeTicket=async version=>{
  owner.version=version;
  const response=await call('reserve','player');
  assert.equal(response.status,200);
  return await response.json();
 };
 const bad=await makeTicket(1);
 assert.equal((await call('upload','player',makeForm(Buffer.from('<svg/>'),'bad.png'),nonceHeaders(bad))).status,400);
 assert.equal((await service.cleanup()).removed,1);
 assert.equal((await call('reserve','player')).status,409);
 const demo=Buffer.from(image);demo[40]^=1;
 await assert.rejects(cleanPng(demo));
 const stale=await makeTicket(2);owner.version=3;
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(stale))).status,409);
 advance(6*60000);
 owner.version=2;
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(stale))).status,409);
 const write=await makeTicket(3);refuseWrite=true;
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(write))).status,503);
 refuseWrite=false;
 const good=await makeTicket(4);
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(good))).status,200);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 db.native.exec(`CREATE TRIGGER deny_demo_audit BEFORE INSERT ON oa_card_audit WHEN NEW.action='read_authorised'
  BEGIN SELECT RAISE(ABORT,'audit unavailable'); END`);
 assert.equal((await call('review','admin',{caseId:good.caseId})).status,503);
 assert.equal(reads,0);
 db.native.exec('DROP TRIGGER deny_demo_audit');
 refuseRead=true;assert.equal((await call('review','admin',{caseId:good.caseId})).status,503);
 refuseRead=false;
 assert.equal(db.native.prepare("SELECT count(*) n FROM oa_card_audit WHERE action='read_failed'").get().n,1);
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 refuseDelete=true;
 assert((await service.cleanup()).failed>=1);
 refuseDelete=false;advance(61000);
 assert((await service.cleanup()).removed>=1);
}));


test('upload already in flight at expiry cannot become readable and is cleaned',async()=>withBucket(async bucket=>{
 let started;const putting=new Promise(resolve=>{started=resolve;});
 let release;const wait=new Promise(resolve=>{release=resolve;});
 const wrapped={put:async(...args)=>{started();await wait;return bucket.put(...args);},
  get:(...args)=>bucket.get(...args),head:(...args)=>bucket.head(...args),
  delete:(...args)=>bucket.delete(...args),list:(...args)=>bucket.list(...args)};
 const {call,service,image,db,time}=await fixture(wrapped);
 const t=await (await call('reserve','player')).json();
 const upload=call('upload','player',makeForm(image),nonceHeaders(t));
 await putting;
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 assert.equal((await service.cleanup()).removed,1);
 release();
 assert.equal((await upload).status,403);
 assert.equal((await call('review','chair',{caseId:t.caseId})).status,403);
 assert.equal((await service.sweep()).removed,1);
 assert.equal((await bucket.list({prefix:'spring27/cards/'})).objects.length,0);
}));

test('erase-only schedule runs while upload and review are switched off',async()=>withBucket(async bucket=>{
 const {db,call,image,time}=await fixture(bucket);
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 const {runCardMaintenance}=await import('./card-maintenance.mjs');
 const result=await runCardMaintenance({DB:db,CARD_BUCKET:bucket,OA_CARD_ENABLED:'0',OA_CARD_ERASE_ENABLED:'1'},time);
 assert.deepEqual(result,{removed:1,errors:0,paginationPending:false});
 assert.equal(db.native.prepare('SELECT errors FROM oa_card_purge_checkpoint WHERE singleton=1').get().errors,0);
 assert.equal((await bucket.list({prefix:'spring27/cards/'})).objects.length,0);
}));

test('maintenance keeps deletion failure visible after a successful retry',async()=>withBucket(async bucket=>{
 let fail=true;
 const wrapper={put:(...a)=>bucket.put(...a),head:(...a)=>bucket.head(...a),get:(...a)=>bucket.get(...a),
  list:(...a)=>bucket.list(...a),delete:(...a)=>fail?Promise.reject(Error('synthetic storage failure')):bucket.delete(...a)};
 const {call,db,image,time,advance}=await fixture(wrapper);
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 const {runCardMaintenance}=await import('./card-maintenance.mjs');
 const env={DB:db,CARD_BUCKET:wrapper,OA_CARD_ENABLED:'0',OA_CARD_ERASE_ENABLED:'1'};
 const first=await runCardMaintenance(env,time);
 assert.equal(first.removed,0);
 assert.equal(first.errors,1);
 assert.equal(db.native.prepare('SELECT errors FROM oa_card_purge_checkpoint WHERE singleton=1').get().errors,1);
 assert.equal((await bucket.list({prefix:'spring27/cards/'})).objects.length,1);
 fail=false;advance(61000);
 assert.equal((await runCardMaintenance(env,time)).removed,1);
 assert.equal(db.native.prepare('SELECT errors FROM oa_card_purge_checkpoint WHERE singleton=1').get().errors,1);
 assert.equal((await bucket.list({prefix:'spring27/cards/'})).objects.length,0);
}));

test('result and outbox commit together and retry the same id after ambiguous timeout',async()=>withBucket(async bucket=>{
 const receipts=new Map();let sends=0;
 const authority={async fetch(_url,request){
  const body=JSON.parse(request.body);sends++;
  if(receipts.has(body.decision))assert.deepEqual(body,receipts.get(body.decision));
  else receipts.set(body.decision,body);
  if(sends===1)throw Error('simulated response loss after commit');
  return Response.json({outcome:'applied',decision:body.decision});
 }};
 const {db,env,call,actors,image,time,advance}=await fixture(bucket,undefined,{
  OA_CARD_RESULT_DELIVERY_ENABLED:'1',CARD_AUTHORITY:authority
 });
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);
 db.native.exec("CREATE TRIGGER demo_outbox_failure BEFORE INSERT ON oa_card_result_outbox BEGIN SELECT RAISE(ABORT,'fixture'); END");
 assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,503);
 assert.equal(db.native.prepare('SELECT decision FROM oa_card_file WHERE id=?').get(ticket.caseId).decision,null);
 db.native.exec('DROP TRIGGER demo_outbox_failure');
 assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,200);
 const {deliverCardResults}=await import('./card-result-delivery.mjs');
 await Promise.all([deliverCardResults(env,time),deliverCardResults(env,time)]);
 assert.equal(sends,1);
 advance(31000);
 await Promise.all([deliverCardResults(env,time),deliverCardResults(env,time)]);
 assert.equal(sends,2);assert.equal(receipts.size,1);
 assert.equal(db.native.prepare('SELECT state FROM oa_card_result_outbox').get().state,'sent');
 assert.equal(db.native.prepare('SELECT applicant FROM oa_card_result_outbox').get().applicant,null);
}));

test('deletion failure survives an empty run and shows an unconfigured alert channel',async()=>withBucket(async bucket=>{
 let fail=true;
 const wrapper={put:(...a)=>bucket.put(...a),head:(...a)=>bucket.head(...a),get:(...a)=>bucket.get(...a),
  list:(...a)=>bucket.list(...a),delete:(...a)=>fail?Promise.reject(Error('fixture outage')):bucket.delete(...a)};
 const {db,env,call,image,time,advance}=await fixture(wrapper,undefined,{OA_CARD_ERASE_ENABLED:'1'});
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 const {runCardOperations}=await import('./card-operations-worker.mjs');
 await runCardOperations(env,time);
 const get=()=>db.native.prepare('SELECT * FROM oa_card_operations_health WHERE singleton=1').get();
 assert.equal(get().notification,'not_configured');assert(get().incident_since);
 await runCardOperations(env,time);assert(get().incident_since);
 fail=false;advance(61000);
 await runCardOperations(env,time);
 assert.equal(get().incident_since,null);assert.equal(get().failed_attempts,1);assert(get().last_verified_at);
 assert.equal((await bucket.list({prefix:'spring27/cards/'})).objects.length,0);
}));


test('chair event-end closes intake immediately even on R2 outage, then audited retry verifies deletion',async()=>withBucket(async bucket=>{
 let unavailable=true;
 const failing={
  put: (...x)=>bucket.put(...x),get:(...x)=>bucket.get(...x),head:(...x)=>bucket.head(...x),
  list:(...x)=>bucket.list(...x),delete:(...x)=>unavailable?Promise.reject(Error('synthetic R2 outage')):bucket.delete(...x)
 };
 const {default:worker}=await import('./worker.mjs');
 const {runCardOperations}=await import('./card-operations-worker.mjs');
 const f=await fixture(failing,'https://oa.pkc.example.invalid',{OA_CARD_END_ENABLED:'1',OA_CARD_ERASE_ENABLED:'1'});
 const {actors,call,env,db}=f;
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(f.image),nonceHeaders(ticket))).status,200);
 const object=db.native.prepare('SELECT object_key FROM oa_card_file WHERE id=?').get(ticket.caseId).object_key;
 assert(await bucket.head(object));
 const response=(role='chair',confirmed=true,origin='https://oa.pkc.example.invalid')=>worker.fetch(new Request('https://oa.pkc.example.invalid/api/cards/end',{
  method:'POST',headers:{Cookie:'__Host-pkc_oa='+raw[role],Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({confirmed})
 }),env);
 const raw={chair:'a'.repeat(64),admin:'b'.repeat(64)};
 const {digest}=await import('./common.mjs');
 for(const actor of [actors.chair,actors.admin]){
  const hashed=await digest(raw[actor.role]);
  db.native.prepare('UPDATE sessions SET hash=? WHERE person_id=?').run(hashed,actor.id);
 }
 const before=db.native.prepare('SELECT delete_at FROM oa_card_scope').get().delete_at;
 assert.equal((await response('admin')).status,403);
 assert.equal((await response('chair',false)).status,400);
 assert.equal((await response('chair',true,'https://foreign.example')).status,403);
 assert.equal(db.native.prepare('SELECT delete_at FROM oa_card_scope').get().delete_at,before);
 env.OA_CARD_ENABLED='0'; // Emergency closure cannot depend on the upload flag.
 const closed=await response();
 assert.equal(closed.status,200);
 assert.deepEqual(await closed.json(),{closed:true,cleanup:'started'});
 const deadline=db.native.prepare('SELECT delete_at FROM oa_card_scope').get().delete_at;
 assert(deadline<before);
 assert(await bucket.head(object));
 assert.equal(db.native.prepare('SELECT notification FROM oa_card_operations_health').get().notification,'not_configured');
 f.advance(1000);
 assert.equal((await call('reserve','player')).status,403);
 assert.equal((await response()).status,200);
 assert.equal(db.native.prepare("SELECT count(*) n FROM audit WHERE action='student_cards_event_ended'").get().n,1);
 unavailable=false;
 f.advance(120000);
 const result=await runCardOperations(env,f.time);
 assert.equal(result.erased.errors,0);
 assert.equal(await bucket.head(object),null);
 assert.equal(db.native.prepare('SELECT pending FROM oa_card_operations_health').get().pending,0);
 assert.equal(db.native.prepare("SELECT count(*) n FROM oa_card_audit WHERE action='erase_verified'").get().n,1);
 db.native.close();
}));

test('reviewer card queue lists only permitted current cases without applicant identity',async()=>withBucket(async bucket=>{
 const {call,db,actors,image,time}=await fixture(bucket);
 const ticket=await (await call('reserve','player')).json();
 await call('upload','player',makeForm(image),nonceHeaders(ticket));
 const own=await (await call('reserve','reviewerSelf')).json();
 await call('upload','reviewerSelf',makeForm(image),nonceHeaders(own));
 const queue=async actor=>{const r=await call('queue',actor,{});return {status:r.status,body:await r.json()};};
 assert.equal((await queue('player')).status,403);
 assert.equal((await queue('chair')).status,403);
 assert.equal((await queue('admin')).status,403);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 let q=await queue('admin');
 assert.equal(q.status,200);
 assert.equal(q.body.cases.length,1);
 assert.deepEqual(Object.keys(q.body.cases[0]).sort(),['application_version','case_id','decision','expires_at','read_current','reason_code','state','status_at']);
 assert.equal(q.body.cases[0].case_id,ticket.caseId);
 assert.equal(q.body.cases[0].read_current,false);
 assert(!JSON.stringify(q.body).includes(actors.player.subject));
 assert.equal(q.body.cases.some(c=>c.case_id===own.caseId),false);
 db.native.prepare('INSERT INTO oa_card_recusal VALUES(?,?)').run(actors.admin.id,ticket.caseId);
 q=await queue('admin');assert.equal(q.body.cases.length,0);
 db.native.prepare('DELETE FROM oa_card_recusal WHERE person_id=?').run(actors.admin.id);
 assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);
 q=await queue('admin');assert.equal(q.body.cases[0].read_current,true);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:false})).status,200);
 assert.equal((await queue('admin')).status,403);
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
 assert.equal((await queue('admin')).status,403);
}));

test('main-site applicant origin can only reserve/upload/status with its own current proof and no OA cookie',async()=>withBucket(async bucket=>{
 const f=await fixture(bucket);const {origin,service,image,proof,actors,db}=f;
 const {cardHttp}=await import('./card-http.mjs');
 const mainOrigin='https://pkc.example.invalid';
 const mainCall=async(action,actor,body={},headers={})=>{
  const request=new Request(origin+'/api/cards/'+action,{method:'POST',headers:{Origin:mainOrigin,'X-Demo-Actor':actor,Authorization:'Bearer synthetic.token',...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...headers},body:body instanceof FormData?body:JSON.stringify(body)});
  try{return await cardHttp(request,service,origin);}catch(e){return Response.json({message:e.message},{status:e.status||503});}
 };
 const preflight=await cardHttp(new Request(origin+'/api/cards/upload',{method:'OPTIONS',headers:{Origin:mainOrigin}}),service,origin);
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),mainOrigin);
 assert.match(preflight.headers.get('Access-Control-Allow-Headers'),/X-Card-Case/);assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'),null);
 const reserved=await mainCall('reserve','player',{});
 assert.equal(reserved.status,200);assert.equal(reserved.headers.get('Access-Control-Allow-Origin'),mainOrigin);
 const ticket=await reserved.json();assert(ticket.caseId&&ticket.nonce);
 const uploaded=await mainCall('upload','player',makeForm(image),{'X-Card-Case':ticket.caseId,'X-Card-Nonce':ticket.nonce});
 assert.equal(uploaded.status,200);assert.equal(uploaded.headers.get('Access-Control-Allow-Origin'),mainOrigin);
 const status=await mainCall('status','player',{});
 assert.equal(status.status,200);const statusBody=await status.json();
 assert.equal(statusBody.available,true);assert.equal(statusBody.version,1);assert.equal(statusBody.case.state,'ready');assert.equal(statusBody.case.decision,null);
 const text=JSON.stringify(statusBody);for(const secret of [actors.player.subject,ticket.caseId,'spring27/cards/'])assert(!text.includes(secret));
 for(const action of ['queue']){const denied=await mainCall(action,'admin',{});assert.equal(denied.status,403);}
 for(const action of ['review','decision','grant']){const denied=await mainCall(action,'chair',{});assert.equal(denied.status,403);}
 const fake=await cardHttp(new Request(origin+'/api/cards/reserve',{method:'POST',headers:{Origin:'https://foreign.example','Content-Type':'application/json'},body:'{}'}),service,origin).catch(e=>e);
 assert.equal(fake.status,403);
 proof.get(actors.player.subject).version=9;
 const stale=await mainCall('status','player',{});
 assert.equal(stale.status,200);const staleBody=await stale.json();
 assert.equal(staleBody.version,9);assert.equal(staleBody.case,null,'status only reads the proof version and never leaks an older case');
 const staleUpload=await mainCall('upload','player',makeForm(image),{'X-Card-Case':ticket.caseId,'X-Card-Nonce':ticket.nonce});
 assert.equal(staleUpload.status,409);
 assert.equal(db.native.prepare('SELECT count(*) n FROM oa_card_audit WHERE action=\'read_returned\'').get().n,0);
}));


test('pending card work is not hidden behind more than 50 decided records',async()=>withBucket(async bucket=>{
 const {call,db,image,time}=await fixture(bucket);
 const ticket=await (await call('reserve','player')).json();
 assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 const at=time(),later=new Date(Date.parse(at)+1000).toISOString(),expire=new Date(Date.parse(at)+86400000).toISOString();
 for(let i=0;i<51;i++){const id=crypto.randomUUID();db.native.prepare(`INSERT INTO oa_card_file(id,applicant,application_version,object_key,state,expires_at,status_at,next_clear_at,decision,reason_code) VALUES(?,?,1,?,'ready',?,?,?,'approved','manual_checked')`).run(id,crypto.randomUUID(),'spring27/cards/'+id+'.png',expire,later,expire);}
 await call('grant','chair',{target:'11111111-1111-4111-8111-000000000002',enabled:true});
 const page0=await (await call('queue','admin',{})).json();
 assert.equal(page0.cases[0]?.case_id,ticket.caseId,'pending case must take priority');
 assert.equal(page0.cases.length,50);assert.equal(page0.hasMore,true);
 const page1=await (await call('queue','admin',{page:1})).json();
 assert.equal(page1.cases.length,2);assert.equal(page1.hasMore,false);
 assert(!page1.cases.some(x=>page0.cases.some(y=>x.case_id===y.case_id)));
 assert.equal((await call('queue','admin',{page:-1})).status,400);
}));


test('a stalled request cannot be accepted as a complete PNG after the upload timeout',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const bytes=await import('./card-fixture.mjs').then(m=>m.syntheticCard());
 const request=new Request('https://example.test/card',{method:'POST',headers:{'Content-Type':'image/png'},duplex:'half',body:new ReadableStream({start(controller){controller.enqueue(bytes);}})});
 const pending=boundedCardBody(request);
 const rejected=assert.rejects(pending,e=>e.status===408);
 await Promise.resolve();await Promise.resolve();t.mock.timers.tick(10001);
 await rejected;
});


test('only the linked chair lists and changes current card-operator grants without exposing account subjects',async()=>withBucket(async bucket=>{
 const {call,actors}=await fixture(bucket);
 assert.equal((await call('operators','admin',{})).status,403);
 assert.equal((await call('operators','player',{})).status,403);
 const list=async()=>{const res=await call('operators','chair',{});assert.equal(res.status,200);return res.json();};
 let result=await list();assert.deepEqual(result.operators,[{id:actors.admin.id,alias:'admin',enabled:false}]);
 assert(!JSON.stringify(result).includes(actors.admin.subject));
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
 result=await list();assert.equal(result.operators[0].enabled,true);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:false})).status,200);
 result=await list();assert.equal(result.operators[0].enabled,false);
}));


test('card authority boundaries reject manual redirects before proof or receipt parsing',async()=>{
 const {cardAuthority}=await import('./card-authority.mjs');
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs');
 const subject='11111111-1111-4111-8111-000000000013',decision='11111111-1111-4111-8111-000000000014';
 const original=globalThis.fetch;let bindingCalls=0,fetchCalls=0;
 const redirect=()=>new Response(JSON.stringify({subject,decision,outcome:'applied'}),{status:302,headers:{Location:'https://foreign.example/never'}});
 const env={OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_AUTHORITY_KEY:'a'.repeat(64),
  CARD_AUTHORITY:{async fetch(url,options){bindingCalls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://spring-authority.internal/v1/card-proof');return redirect();}}};
 try{
  globalThis.fetch=async(url,options)=>{fetchCalls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://example-project.supabase.invalid/auth/v1/user');return redirect();};
  const auth=cardAuthority(env),request=new Request('https://oa.pkc.example.invalid/api/cards/reserve',{headers:{Authorization:'Bearer aa.bb.cc'}});
  await assert.rejects(auth.applicant(request),{status:503});assert.equal(fetchCalls,1);assert.equal(bindingCalls,0);
  await assert.rejects(auth.current(subject),{status:503});assert.equal(bindingCalls,1);
  globalThis.fetch=async(url,options)=>{fetchCalls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_spring_card_authority_v1');return redirect();};
  for(const path of ['card-proof','card-result']){
   const r=await springWorker.fetch(new Request('https://spring-authority.internal/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({season:'2027-spring',subject,decision,version:1,pics:'synthetic',card:'synthetic',result:'approved'})}),env);
   assert.equal(r.status,503);assert.equal(await r.text(),'');
  }
  assert.equal(fetchCalls,3);
  globalThis.fetch=async()=>Object.assign({status:200,ok:true,redirected:true,json(){throw Error('redirected body parsed');}});
  await assert.rejects(auth.applicant(request),{status:503});
  const redirected=await springWorker.fetch(new Request('https://spring-authority.internal/v1/card-proof',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({season:'2027-spring',subject})}),env);
  assert.equal(redirected.status,503);
 }finally{globalThis.fetch=original;}
});

test('redirected card result is retried without receipt or private data clearing; alert remains failed',async()=>withBucket(async bucket=>{
 const {deliverCardResults}=await import('./card-result-delivery.mjs');
 const {runCardOperations}=await import('./card-operations-worker.mjs');
 let attempts=0,mode='redirect';
 const authority={async fetch(url,options){attempts++;assert.equal(options.redirect,'manual');assert.equal(url,'https://spring-authority.internal/v1/card-result');const body=JSON.parse(options.body);
  if(mode==='redirect')return new Response(JSON.stringify({outcome:'applied',decision:body.decision}),{status:302,headers:{Location:'https://foreign.example/never'}});
  if(mode==='already_redirected')return {status:200,ok:true,redirected:true,json(){throw Error('redirected receipt parsed');}};
  return Response.json({outcome:'applied',decision:body.decision});}};
 const {db,env,call,actors,image,time,advance}=await fixture(bucket,undefined,{OA_CARD_RESULT_DELIVERY_ENABLED:'1',CARD_AUTHORITY:authority});
 const ticket=await (await call('reserve','player')).json();assert.equal((await call('upload','player',makeForm(image),nonceHeaders(ticket))).status,200);
 assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);assert.equal((await call('review','admin',{caseId:ticket.caseId})).status,200);assert.equal((await call('decision','admin',{caseId:ticket.caseId,result:'approved'})).status,200);
 const get=()=>db.native.prepare('SELECT * FROM oa_card_result_outbox').get();
 let r=await deliverCardResults(env,time);assert.equal(attempts,1);assert.equal(r.sent,0);assert.equal(r.failed,1);assert.equal(get().state,'pending');assert(get().applicant);
 mode='already_redirected';advance(31000);r=await deliverCardResults(env,time);assert.equal(r.sent,0);assert.equal(r.failed,1);assert.equal(get().state,'pending');assert(get().applicant);
 mode='ok';advance(61000);r=await deliverCardResults(env,time);assert.equal(r.sent,1);assert.equal(get().state,'sent');assert.equal(get().applicant,null);
 // Force a real cleanup incident and verify that an alert redirect is never "sent".
 env.OA_CARD_ERASE_ENABLED='1';env.OA_CARD_RESULT_DELIVERY_ENABLED='0';env.CARD_BUCKET={put:(...a)=>bucket.put(...a),head:(...a)=>bucket.head(...a),get:(...a)=>bucket.get(...a),list:(...a)=>bucket.list(...a),delete:()=>Promise.reject(Error('fixture outage'))};
 db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());let alertCalls=0,alertMode='redirect';
 env.CARD_ALERTS={async fetch(url,options){alertCalls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://card-alerts.internal/v1/card-health');return alertMode==='redirect'?new Response(null,{status:302,headers:{Location:'https://foreign.example/never'}}):{ok:true,status:200,redirected:true};}};
 await runCardOperations(env,time);assert.equal(db.native.prepare('SELECT notification FROM oa_card_operations_health').get().notification,'failed');assert.equal(alertCalls,1);
 alertMode='already_redirected';await runCardOperations(env,time);assert.equal(db.native.prepare('SELECT notification FROM oa_card_operations_health').get().notification,'failed');assert.equal(alertCalls,2);
 db.native.close();
}));

test('exact withdrawn application version closes queue and erases old synthetic R2 object only',async()=>withBucket(async bucket=>{
 const {runCardMaintenance}=await import('./card-maintenance.mjs');
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs');
 const {call,db,env,actors,proof,image,time}=await fixture(bucket);
 env.OA_CARD_ERASE_ENABLED='1';env.OA_CARD_RESULT_DELIVERY_ENABLED='1';
 const key='c'.repeat(64),oldFetch=globalThis.fetch;
 const authorityEnv={OA_CARD_AUTHORITY_ENABLED:'0',OA_CARD_WITHDRAWAL_CLEANUP_ENABLED:'1',OA_CARD_AUTHORITY_KEY:key,OA_MAIN_PUBLIC_KEY:'synthetic-public'};
 let mode='bad',calls=0;
 env.CARD_AUTHORITY={fetch:(url,options)=>springWorker.fetch(new Request(url,options),authorityEnv)};
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_oa_withdrawn_application_status_v1');assert.equal(options.headers['x-pkc-card-authority'],key);assert(!Object.hasOwn(options.headers,'x-pkc-control'));
  calls++;const {p_cases}=JSON.parse(options.body);
  if(mode==='offline')throw Error('synthetic unavailable');
  return Response.json({season:'2027-spring',cases:p_cases.map(x=>({...x,version:mode==='bad'?3:x.version,cancelled:x.subject===actors.player.subject&&x.version===1}))});
 };
 try{
  const old=await (await call('reserve','player')).json();assert.equal((await call('upload','player',makeForm(image),nonceHeaders(old))).status,200);
  assert.equal((await call('grant','chair',{target:actors.admin.id,enabled:true})).status,200);
  assert.equal((await call('review','admin',{caseId:old.caseId})).status,200);
  assert.equal((await call('decision','admin',{caseId:old.caseId,result:'approved'})).status,200);
  proof.get(actors.player.subject).version=2;
  const newer=await (await call('reserve','player')).json();assert.equal((await call('upload','player',makeForm(image),nonceHeaders(newer))).status,200);
  const keys=db.native.prepare('SELECT id,object_key FROM oa_card_file').all(),object=x=>keys.find(k=>k.id===x.caseId).object_key;
  const oldKey=object(old),newKey=object(newer);assert(await bucket.head(oldKey));assert(await bucket.head(newKey));
  env.OA_CARD_WITHDRAWAL_CLEANUP_ENABLED='1';
  assert.equal((await call('queue','admin',{})).status,503,'malformed authority denies queue');
  let result=await runCardMaintenance(env,time);assert.equal(result.errors,1);assert(await bucket.head(oldKey));assert(await bucket.head(newKey));
  mode='good';
  const queue=await (await call('queue','admin',{})).json();assert.deepEqual(queue.cases.map(c=>c.case_id),[newer.caseId]);assert(!JSON.stringify(queue).includes(actors.player.subject));
  assert.equal((await call('review','admin',{caseId:old.caseId})).status,409);
  result=await runCardMaintenance(env,time);assert.equal(result.removed,1);assert.equal(result.errors,0);assert.equal(await bucket.head(oldKey),null);assert(await bucket.head(newKey));
  const rows=db.native.prepare('SELECT id,applicant,application_version,state FROM oa_card_file ORDER BY application_version').all();
  assert.deepEqual({...rows.find(x=>x.id===old.caseId)},{id:old.caseId,applicant:null,application_version:null,state:'deleted'});
  assert.equal(rows.find(x=>x.id===newer.caseId).application_version,2);assert.equal(rows.find(x=>x.id===newer.caseId).state,'ready');
  const audit=db.native.prepare("SELECT case_id,actor_id FROM oa_card_audit WHERE action='withdrawn_application_retired'").all();assert.equal(audit.length,1);assert.equal(audit[0].case_id,old.caseId);assert.equal(audit[0].actor_id,null);
  const outbox=db.native.prepare('SELECT applicant,state FROM oa_card_result_outbox WHERE case_id=?').get(old.caseId);assert.equal(outbox.state,'stale');assert.equal(outbox.applicant,null);
  assert.equal((await runCardMaintenance(env,time)).removed,0);assert(await bucket.head(newKey));
  // Failure in the cancellation RPC must not postpone an already due erasure.
  mode='offline';db.native.prepare("UPDATE oa_card_file SET state='retired',next_clear_at=? WHERE id=?").run(time(),newer.caseId);
  // Keep a third ready case to exercise the authority failure and the normal due path together.
  proof.get(actors.player.subject).version=3;const third=await (await call('reserve','player')).json();await call('upload','player',makeForm(image),nonceHeaders(third));
  result=await runCardMaintenance(env,time);assert.equal(result.removed,1);assert.equal(result.errors,1);assert.equal(await bucket.head(newKey),null);assert(calls>=5);
 }finally{globalThis.fetch=oldFetch;}
}));

test('owner self-preview uses real D1/R2 and verified main Bearer via internal card proof; stale, withdrawn, deleted denied',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {syntheticCard}=await import('./card-fixture.mjs');
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs');
 const mf=new Miniflare({workers:[{config:{name:'self-preview-synthetic',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{CARDS:{type:'r2',name:'cards-self-preview-synthetic'},DB:{type:'d1',id:'00000000-0000-4000-8000-000000000013'}}}}]});
 const original=globalThis.fetch;
 try{
  const db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('CARDS');
  for(const f of ['./schema.sql','./migrations/007-cards.sql']){
   const sql=await readFile(new URL(f,import.meta.url),'utf8');
   for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await db.prepare(part).run();
  }
  const run=(sql,...params)=>db.prepare(sql).bind(...params).run(),row=(sql,...params)=>db.prepare(sql).bind(...params).first();
  const deadline=new Date(Date.now()+86400000).toISOString();await run('INSERT INTO oa_card_scope VALUES(1,?,?,?,?)','2027-spring',deadline,'pics-demo','card-demo');
  const owner='11111111-1111-4111-8111-000000000013',outsider='11111111-1111-4111-8111-000000000014',key='c'.repeat(64);
  let version=1,available=true,proofCalls=0,authCalls=0;
  const authEnv={OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_AUTHORITY_KEY:key,OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
  const env={DB:db,CARD_BUCKET:bucket,OA_CARD_ENABLED:'1',OA_CARD_LEDGER_KEY:'b'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:authEnv.OA_MAIN_PUBLIC_KEY,CARD_AUTHORITY:{fetch:(url,init)=>springWorker.fetch(new Request(url,init),authEnv)}};
  globalThis.fetch=async(url,options)=>{
   assert.equal(options.redirect,'manual');
   if(url.endsWith('/auth/v1/user')){authCalls++;const token=options.headers.Authorization;return token==='Bearer aa.bb.cc'?Response.json({id:owner}):token==='Bearer xx.yy.zz'?Response.json({id:outsider}):new Response(null,{status:401});}
   assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_spring_card_authority_v1');assert.equal(options.headers['x-pkc-card-authority'],key);const p=JSON.parse(options.body);assert.equal(p.p_action,'proof');proofCalls++;
   return Response.json({subject:p.p_subject,season:'2027-spring',version,picsVersion:'pics-demo',cardVersion:'card-demo',picsAccepted:available,cardAccepted:available,available});
  };
  const call=(action,body={},headers={},method='POST')=>worker.fetch(new Request('https://oa.pkc.example.invalid/api/cards/'+action,{method,headers:{Origin:'https://pkc.example.invalid',Authorization:'Bearer aa.bb.cc','Content-Type':'application/json',...headers},...(method==='OPTIONS'?{}:{body:body instanceof Uint8Array?body:JSON.stringify(body)})}),env);
  const payload={application_version:1};
  assert.equal((await call('self-preview',payload)).status,404);
  const reserved=await call('reserve');assert.equal(reserved.status,200);const ticket=await reserved.json();
  assert.equal((await call('self-preview',payload)).status,404);
  const uploaded=await call('upload',syntheticCard(),{'Content-Type':'image/png',...nonceHeaders(ticket)});assert.equal(uploaded.status,200);
  const status=await (await call('status')).json();assert.equal(status.case.preview_available,true);assert(!JSON.stringify(status).includes('object_key'));
  assert.equal((await call('reserve')).status,409);
  const preflight=await call('self-preview',{},{} ,'OPTIONS');assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),'https://pkc.example.invalid');
  const image=await call('self-preview',payload);assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');assert.equal(image.headers.get('cache-control'),'no-store, private');assert.equal(image.headers.get('access-control-allow-origin'),'https://pkc.example.invalid');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),Buffer.from(await cleanPng(syntheticCard())));
  assert.equal((await row("SELECT count(*) n FROM oa_card_audit WHERE action='self_preview_returned'")).n,1);assert.equal((await row('SELECT count(*) n FROM oa_card_read_proof')).n,0);
  for(const headers of [{Authorization:'Bearer xx.yy.zz'},{Authorization:'Bearer invalid'},{Origin:'https://foreign.example'},{Origin:'https://oa.pkc.example.invalid'}])assert.notEqual((await call('self-preview',payload,headers)).status,200);
  for(const body of [{...payload,caseId:ticket.caseId},{application_version:0},{application_version:2}])assert.notEqual((await call('self-preview',body)).status,200);
  version=2;assert.equal((await call('self-preview',payload)).status,409);version=1;
  available=false;assert.equal((await call('self-preview',payload)).status,403);available=true;
  const objectKey=(await row('SELECT object_key FROM oa_card_file WHERE id=?',ticket.caseId)).object_key;
  // Revoke during image retrieval, after the first successful proof. No bytes may return.
  env.CARD_BUCKET={get:async k=>{const result=await bucket.get(k);available=false;return result;}};
  assert.equal((await call('self-preview',payload)).status,403);available=true;env.CARD_BUCKET=bucket;
  await run("UPDATE oa_card_file SET decision='approved' WHERE id=?",ticket.caseId);
  assert.equal((await (await call('status')).json()).case.preview_available,false);assert.equal((await call('self-preview',payload)).status,404);
  await run('UPDATE oa_card_file SET decision=NULL WHERE id=?',ticket.caseId);await bucket.delete(objectKey);assert.equal((await call('self-preview',payload)).status,404);
  await run('UPDATE oa_card_scope SET delete_at=?',new Date(Date.now()-1000).toISOString());assert.equal((await call('self-preview',payload)).status,403);
  assert(proofCalls>5&&authCalls>5);
 }finally{globalThis.fetch=original;await mf.dispose();}
});