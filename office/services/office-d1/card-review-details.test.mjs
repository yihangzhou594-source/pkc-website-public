import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {cardService} from './student-cards.mjs';
import {cardHttp} from './card-http.mjs';
import {syntheticCard} from './card-fixture.mjs';
import {stmt,one,all,digest} from './common.mjs';
const req=createRequire(import.meta.url),origin='https://oa.pkc.example.invalid',uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0'),subject=uuid(33),caseId=uuid(101);
test('same-version comparison details require independent current card grant and image proof (D1 + R2)',async()=>{
 const {Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
 const mf=new Miniflare({workers:[{config:{name:'card-details-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000973'},CARDS:{type:'r2',name:'synthetic-card-details'}}}}]});
 try{
  const DB=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('CARDS'),folder=new URL('./migrations/',import.meta.url),stamp=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
  for(const file of [new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>f.endsWith('.sql')).sort().map(f=>new URL(f,folder))])for(const part of (await readFile(file,'utf8')).split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(x=>x.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await DB.prepare(part).run();
  const run=(q,...a)=>stmt(DB,q,...a).run(),actors={};
  await run('INSERT INTO teams VALUES(?,?,1,?,?)','synthetic-team','Synthetic team',stamp,stamp);
  for(const [i,role,alias,sub,team] of [[1,'chair','Chair',uuid(11),null],[2,'admin','Approved admin',uuid(22),null],[3,'admin','Ordinary admin',uuid(23),null],[4,'admin','Self reviewer',subject,null],[5,'member','Player',uuid(55),'synthetic-team']]){
   const id=uuid(i),hash=await digest('synthetic-session-'+i);actors[i]={id,role,team_id:team,epoch:1,version:1,subject:sub,session_hash:hash};
   await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',id,alias,role,team,await digest('synthetic-key-'+i),'hkul-main',sub,stamp,stamp);
   await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,id,future,stamp);
   if([2,4].includes(i))await run('INSERT INTO oa_card_operator(person_id,person_epoch,revision,enabled,granted_by,changed_at) VALUES(?,1,1,1,?,?)',id,uuid(1),stamp);
  }
  await run('INSERT INTO oa_card_scope VALUES(1,?,?,?,?)','2027-spring',future,'pics-v','card-v');
  const image=syntheticCard(),key='spring27/cards/'+caseId+'.png';await bucket.put(key,image,{httpMetadata:{contentType:'image/png'}});
  await run("INSERT INTO oa_card_file(id,applicant,application_version,pics_version,card_version,object_key,state,expires_at,status_at,next_clear_at,byte_count) VALUES(?,?,?,?,?,?,'ready',?,?,?,?)",caseId,subject,3,'pics-v','card-v',key,future,stamp,future,image.length);
  const env={DB,CARD_BUCKET:bucket,OA_CARD_ENABLED:'1',OA_CARD_REVIEW_DETAILS_ENABLED:'1',OA_CARD_CHAIR_REVIEW_ENABLED:'1'};
  let mode='good',calls=0;
  const proof={subject,season:'2027-spring',version:3,picsVersion:'pics-v',cardVersion:'card-v',picsAccepted:true,cardAccepted:true,available:true};
  const comparison={subject,season:'2027-spring',version:3,picsVersion:'pics-v',cardVersion:'card-v',name:'SYNTHETIC STUDENT',uid:'3030000000',from:'2026-09-01',to:'2027-06-30'};
  const authority={current:async()=>proof,reviewer:async request=>actors[request.headers.get('X-Synthetic-Actor')],details:async(s,v,p,c)=>{
   calls++;assert.deepEqual([s,v,p,c],[subject,proof.version,'pics-v','card-v']);
   if(mode==='revoked')await run('UPDATE oa_card_operator SET enabled=0 WHERE person_id=?',uuid(2));
   return mode==='wrong'?{...comparison,version:4}:mode==='extra'?{...comparison,email:'synthetic-invalid'}:comparison;
  }};
  let service=cardService({env,authority});
  const call=async(i,action,payload={caseId})=>{try{return await cardHttp(new Request(origin+'/api/cards/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Synthetic-Actor':String(i)},body:JSON.stringify(payload)}),service,origin);}catch(e){return Response.json({error:e.status||503},{status:e.status||503});}};
  for(const i of [3,4,5])assert.equal((await call(i,'details')).status,403);
  assert.equal((await call(2,'details')).status,409);assert.equal(calls,0);
  assert.equal((await call(2,'review')).status,200);
  assert.equal((await call(2,'decision',{caseId,result:'approved',reason:'manual_checked'})).status,409,'cannot approve before exact comparison details');
  mode='wrong';assert.equal((await call(2,'details')).status,409);mode='extra';assert.equal((await call(2,'details')).status,409);
  mode='revoked';assert.equal((await call(2,'details')).status,403,'concurrent grant revocation suppresses private response');
  await run('UPDATE oa_card_operator SET enabled=1 WHERE person_id=?',uuid(2));mode='good';
  await run('INSERT INTO oa_card_recusal VALUES(?,?)',uuid(2),caseId);assert.equal((await call(2,'details')).status,403);await run('DELETE FROM oa_card_recusal WHERE person_id=?',uuid(2));
  const good=await call(2,'details');assert.equal(good.status,200,await good.clone().text());assert.equal(good.headers.get('cache-control'),'no-store, private');
  assert.deepEqual(await good.json(),{caseId,application_version:3,name:'SYNTHETIC STUDENT',uid:'3030000000',from:'2026-09-01',to:'2027-06-30'});
  assert.equal((await call(1,'details')).status,409);assert.equal((await call(1,'review')).status,200);assert.equal((await call(1,'details')).status,200,'explicitly enabled chair allowed');
  assert.equal((await call(2,'decision',{caseId,result:'approved',reason:'manual_checked'})).status,200);
  assert.equal((await one(DB,'SELECT decision FROM oa_card_file WHERE id=?',caseId)).decision,'approved');
  env.OA_CARD_REVIEW_WORKFLOW_ENABLED='1';env.OA_CARD_RESULT_DELIVERY_ENABLED='1';
  const delivered=[],finished=[];let deliveryMode='good',finishMode='applied',tick=Date.now();
  env.CARD_AUTHORITY={async fetch(url,opts){assert.equal(url,'https://spring-authority.internal/v1/card-review-result');const p=JSON.parse(opts.body);assert.equal(p.reviewer,actors[2].subject);assert.equal(p.subject,subject);delivered.push(p);if(deliveryMode==='timeout')throw Error('synthetic timeout');return Response.json({decision:p.decision,outcome:'applied'});}};
  authority.finishReview=async(request,decision,version,approve,note,reason,scope)=>{assert.equal(request.headers.get('X-Synthetic-Actor'),'2');finished.push({decision,version,approve,note,reason,scope});if(finishMode==='timeout')throw Error('synthetic ambiguous finish');return {decision,version,outcome:finishMode};};
  service=cardService({env,authority,clock:()=>new Date(tick).toISOString()});
  env.OA_CARD_HISTORICAL_REVIEW_ENABLED='1';
  authority.historyAvailability=async list=>({cases:list.map(x=>({subject:x.subject,version:x.version,available:x.version===3&&x.result==='approved'}))});
  authority.historyDetails=async(s,v,p,c,result)=>{assert.deepEqual([s,v,p,c,result],[subject,3,'pics-v','card-v','approved']);return {...comparison,version:3};};
  service=cardService({env,authority,clock:()=>new Date(tick).toISOString()});
  proof.available=false;
  let historyQueue=await (await call(2,'queue',{})).json();assert.equal(historyQueue.cases.find(c=>c.case_id===caseId).review_readonly_available,true);
  await run('DELETE FROM oa_card_read_proof WHERE case_id=?',caseId);
  const hist=await call(2,'review-bundle',{caseId});assert.equal(hist.status,200,await hist.clone().text());
  const histParts=await hist.formData();assert.equal(JSON.parse(histParts.get('metadata')).uid,comparison.uid);assert.equal(histParts.get('card').type,'image/png');
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_card_read_proof WHERE case_id=?',caseId)).n,0,'historical disclosure never generates approval proof');
  assert.equal((await one(DB,"SELECT count(*) n FROM oa_card_audit WHERE case_id=? AND action='history_read_returned'",caseId)).n,1);
  assert([403,409].includes((await call(2,'workflow',{action:'start',caseId,result:'approved',reason:'manual_checked',note:''})).status));
  await run('INSERT INTO oa_card_recusal VALUES(?,?)',uuid(2),caseId);assert.equal((await call(2,'review-bundle',{caseId})).status,403);await run('DELETE FROM oa_card_recusal WHERE person_id=?',uuid(2));
  assert.equal((await call(4,'review-bundle',{caseId})).status,403);
  proof.available=true;

  async function newCase(version){
   proof.version=comparison.version=version;const id=uuid(100+version),k='spring27/cards/'+id+'.png';await bucket.put(k,image,{httpMetadata:{contentType:'image/png'}});
   await run("INSERT INTO oa_card_file(id,applicant,application_version,pics_version,card_version,object_key,state,expires_at,status_at,next_clear_at,byte_count) VALUES(?,?,?,?,?,?,'ready',?,?,?,?)",id,subject,version,'pics-v','card-v',k,future,stamp,future,image.length);
   const b=await call(2,'review-bundle',{caseId:id});assert.equal(b.status,200,await b.clone().text());const parts=await b.formData();assert.equal(parts.get('card').type,'image/png');assert.equal(JSON.parse(parts.get('metadata')).application_version,version);return id;
  }
  const aCase=await newCase(4),aPayload={action:'start',caseId:aCase,result:'approved',reason:'manual_checked',note:''};
  assert.equal((await call(2,'decision',{caseId:aCase,result:'approved',reason:'manual_checked'})).status,409,'legacy decision disabled under unified flow');
  let flow=await call(2,'workflow',aPayload);assert.equal(flow.status,200,await flow.clone().text());assert.deepEqual(await flow.json(),{caseId:aCase,result:'approved',state:'finalized',delivery_state:'sent'});
  assert.equal(delivered.length,1);assert.equal(finished.length,1);assert.equal(delivered[0].decision,finished[0].decision);assert.equal(delivered[0].reason,'');assert.equal(finished[0].note,'');assert.equal(finished[0].approve,true);
  assert.equal((await call(2,'workflow',aPayload)).status,200);assert.equal(delivered.length,1);assert.equal(finished.length,1);
  const bCase=await newCase(5),bPayload={action:'start',caseId:bCase,result:'returned',reason:'date',note:'需补正资料'};
  deliveryMode='timeout';flow=await call(2,'workflow',bPayload);assert.equal(flow.status,200,await flow.clone().text());assert.equal((await flow.json()).delivery_state,'pending');assert.equal(finished.length,1);
  const saved=await one(DB,'SELECT * FROM oa_card_review_workflow WHERE case_id=?',bCase);assert.equal(saved.note,'需补正资料');
  assert.equal((await call(2,'workflow',{...bPayload,note:'不同备注'})).status,409);assert.equal((await call(1,'workflow',{action:'retry',caseId:bCase})).status,403);
  deliveryMode='good';finishMode='awaiting_reviewer';tick+=31000;
  flow=await call(2,'workflow',{action:'retry',caseId:bCase});assert.equal(flow.status,200,await flow.clone().text());assert.deepEqual(await flow.json(),{caseId:bCase,result:'returned',state:'awaiting_reviewer',delivery_state:'sent'});
  assert.equal(delivered.at(-1).decision,saved.decision_id);assert.equal(delivered.at(-1).reason,'date');assert.equal(finished.at(-1).note,'需补正资料');assert.equal(finished.at(-1).reason,'date');assert.equal((await one(DB,'SELECT note FROM oa_card_review_workflow WHERE case_id=?',bCase)).note,'');
  authority.handoffStatus=async cases=>({cases:cases.map(x=>({...x,outcome:'completed',disposition:'returned'}))});
  let handoffQueue=await (await call(2,'queue',{})).json();assert.equal(handoffQueue.cases.find(c=>c.case_id===bCase).workflow_state,'completed_independently');assert.equal(handoffQueue.cases.find(c=>c.case_id===bCase).qualification_disposition,'returned');assert(!JSON.stringify(handoffQueue).includes(saved.decision_id));
  assert.equal((await call(2,'workflow',{action:'retry',caseId:bCase,note:'不同备注'})).status,409);
  finishMode='already_returned';flow=await call(2,'workflow',{action:'retry',caseId:bCase,note:'需补正资料'});assert.equal(flow.status,200,await flow.clone().text());assert.equal((await flow.json()).state,'completed_independently');assert.equal(finished.at(-1).decision,saved.decision_id);
  const cCase=await newCase(6),cPayload={action:'start',caseId:cCase,result:'approved',reason:'manual_checked',note:''};
  for(const note of ['微信联系','name@example.com','３ ０ ３-０ ０ ０-０ ０ ０ ０'])assert.equal((await call(2,'workflow',{...cPayload,note})).status,400);
  finishMode='timeout';flow=await call(2,'workflow',cPayload);assert.equal(flow.status,200,await flow.clone().text());assert.deepEqual(await flow.json(),{caseId:cCase,result:'approved',state:'pending',delivery_state:'sent'});
  const lastDecision=finished.at(-1).decision,priorDeliveryCount=delivered.length;proof.version=99;finishMode='applied';
  flow=await call(2,'workflow',{action:'retry',caseId:cCase});assert.equal(flow.status,200,await flow.clone().text());assert.equal((await flow.json()).state,'finalized');assert.equal(delivered.length,priorDeliveryCount);assert.equal(finished.at(-1).decision,lastDecision);
  // New combined permission can resume an old awaiting row only while exact D1 actor, current grant and recusal still match.
  const dCase=await newCase(7),dPayload={action:'start',caseId:dCase,result:'approved',reason:'manual_checked',note:'核对清晰'};finishMode='awaiting_reviewer';flow=await call(2,'workflow',dPayload);assert.equal((await flow.json()).state,'awaiting_reviewer');
  const dSaved=await one(DB,'SELECT * FROM oa_card_review_workflow WHERE case_id=?',dCase);env.OA_CARD_SCOPED_QUALIFICATION_ENABLED='1';service=cardService({env,authority,clock:()=>new Date(tick).toISOString()});finishMode='applied';const finishCount=finished.length;
  await run('UPDATE oa_card_operator SET enabled=0 WHERE person_id=?',uuid(2));assert.equal((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status,403);assert.equal(finished.length,finishCount);await run('UPDATE oa_card_operator SET enabled=1 WHERE person_id=?',uuid(2));
  await run('INSERT INTO oa_card_recusal VALUES(?,?)',uuid(2),dCase);assert.equal((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status,403);assert.equal(finished.length,finishCount);await run('DELETE FROM oa_card_recusal WHERE person_id=? AND case_id=?',uuid(2),dCase);
  await run('UPDATE oa_card_operator SET revision=2 WHERE person_id=?',uuid(2));assert.equal((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status,403);await run('UPDATE oa_card_operator SET revision=1 WHERE person_id=?',uuid(2));
  // Exact race: after the recordedOnly reviewer read, mutate file to retired immediately before the guard batch.
  let raced=false;const racingDb={prepare:DB.prepare.bind(DB),batch:async statements=>{if(!raced){raced=true;await run("UPDATE oa_card_file SET state='retired' WHERE id=?",dCase);}return DB.batch(statements);}};
  service=cardService({env:{...env,DB:racingDb},authority,clock:()=>new Date(tick).toISOString()});assert.equal((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status,409);assert(raced);assert.equal(finished.length,finishCount,'retirement immediately before guard cannot mint scoped proof');await run("UPDATE oa_card_file SET state='ready' WHERE id=?",dCase);service=cardService({env,authority,clock:()=>new Date(tick).toISOString()});
  await run("UPDATE oa_card_scope SET pics_version='new-pics' WHERE singleton=1");assert([403,409,503].includes((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status));assert.equal(finished.length,finishCount,'scope drift must deny new proof');await run("UPDATE oa_card_scope SET pics_version='pics-v' WHERE singleton=1");
  await run("UPDATE people SET external_subject=? WHERE id=?",uuid(999),uuid(2));assert.equal((await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'})).status,403);assert.equal(finished.length,finishCount);await run("UPDATE people SET external_subject=? WHERE id=?",actors[2].subject,uuid(2));
  flow=await call(2,'workflow',{action:'retry',caseId:dCase,note:'核对清晰'});assert.equal(flow.status,200,await flow.clone().text());assert.equal((await flow.json()).state,'finalized');assert.equal(finished.at(-1).decision,dSaved.decision_id);assert.deepEqual(finished.at(-1).scope,{case_id:dCase,actor_id:actors[2].id,reviewer:actors[2].subject,actor_epoch:actors[2].epoch,actor_version:actors[2].version,grant_revision:1,note_hash:dSaved.note_hash,checked_at:new Date(tick).toISOString()});
  // Lost scoped result: read-only authoritative projection recognizes completed state without another mutation.
  const eCase=await newCase(8),ePayload={action:'start',caseId:eCase,result:'approved',reason:'manual_checked',note:''};finishMode='timeout';flow=await call(2,'workflow',ePayload);assert.equal((await flow.json()).state,'pending');const eSaved=await one(DB,'SELECT * FROM oa_card_review_workflow WHERE case_id=?',eCase),countAtLoss=finished.length;authority.handoffStatus=async cases=>({cases:cases.map(x=>({...x,outcome:x.decision===eSaved.decision_id?'completed':'pending',disposition:x.decision===eSaved.decision_id?'approved':null}))});const projected=await(await call(2,'queue',{})).json();assert.equal(projected.cases.find(c=>c.case_id===eCase).workflow_state,'completed_authoritatively');assert.equal(projected.cases.find(c=>c.case_id===eCase).workflow_retry_allowed,0);assert.equal(finished.length,countAtLoss);assert.equal((await one(DB,'SELECT state FROM oa_card_review_workflow WHERE case_id=?',eCase)).state,'pending','read-only status must not fabricate local final receipt');
  const queue=await call(2,'queue',{});assert.equal(queue.status,200,await queue.clone().text());const q=await queue.json();assert.equal(q.review_workflow_enabled,true);assert.equal(q.cases.find(c=>c.case_id===cCase).workflow_state,'finalized');assert(!JSON.stringify(q).includes(subject));
  assert.equal((await one(DB,'SELECT count(*) n FROM oa_card_review_workflow')).n,5);
  const auditing=JSON.stringify(await all(DB,'SELECT * FROM audit'))+JSON.stringify(await all(DB,'SELECT * FROM oa_card_audit'));
  assert(!auditing.includes(comparison.name)&&!auditing.includes(comparison.uid)&&!auditing.includes(comparison.from));
 }finally{await mf.dispose();}
});

test('private authority binding forwards only exact detail proof with dedicated credential',async()=>{
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs');
 const original=globalThis.fetch,secret='a'.repeat(64);
 const env={OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_REVIEW_DETAILS_ENABLED:'1',OA_CARD_AUTHORITY_KEY:secret,OA_MAIN_PUBLIC_KEY:'synthetic-public'};
 const body={season:'2027-spring',subject,version:3,pics:'pics-v',card:'card-v'};
 const receipt={subject,season:'2027-spring',version:3,picsVersion:'pics-v',cardVersion:'card-v',name:'SYNTHETIC STUDENT',uid:'3030000000',from:'2026-09-01',to:'2027-06-30'};
 let calls=0,mode='good';
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_oa_card_review_details_v1');assert.equal(opts.headers['x-pkc-card-authority'],secret);assert(!Object.hasOwn(opts.headers,'x-pkc-control'));assert.equal(opts.redirect,'manual');assert.deepEqual(JSON.parse(opts.body),{p_subject:subject,p_version:3,p_pics:'pics-v',p_card:'card-v'});return Response.json(mode==='wrong'?{...receipt,version:4}:receipt);};
 const call=(data,e=env)=>springWorker.fetch(new Request('https://spring-authority.internal/v1/card-review-details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),e);
 try{
  assert.equal((await call(body,{...env,OA_CARD_REVIEW_DETAILS_ENABLED:'0'})).status,503);
  assert.equal((await call({...body,extra:'x'})).status,400);assert.equal(calls,0);
  const r=await call(body);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.deepEqual(await r.json(),receipt);
  mode='wrong';assert.equal((await call(body)).status,409);assert.equal(calls,2);
 }finally{globalThis.fetch=original;}
});

test('bound result service uses exact reviewer and reason; finish uses only current reviewer bearer',async()=>{
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs'),{cardAuthority}=await import('./card-authority.mjs'),old=globalThis.fetch;
 const decision=uuid(201),reviewer=uuid(202),key='a'.repeat(64),env={OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_REVIEW_WORKFLOW_ENABLED:'1',OA_CARD_AUTHORITY_KEY:key,OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',CARD_AUTHORITY:{fetch:()=>{throw Error('not used for final');}}},body={season:'2027-spring',subject,version:3,pics:'pics-v',card:'card-v',decision,result:'returned',reviewer,reason:'date'};
 let calls=0;
 globalThis.fetch=async(url,options)=>{
  calls++;
  if(url.endsWith('pkc_oa_record_card_review_result_v1')){assert.equal(options.headers['x-pkc-card-authority'],key);assert(!Object.hasOwn(options.headers,'Authorization'));assert.deepEqual(JSON.parse(options.body),{p_subject:subject,p_version:3,p_pics:'pics-v',p_card:'card-v',p_decision:decision,p_result:'returned',p_reviewer:reviewer,p_reason:'date'});return Response.json({decision,outcome:'applied'});}
  assert(url.endsWith('pkc_spring_finish_card_review_v1'));assert.equal(options.headers.Authorization,'Bearer aa.bb.cc');assert(!Object.hasOwn(options.headers,'x-pkc-card-authority'));assert(!Object.hasOwn(options.headers,'x-pkc-control'));assert.deepEqual(JSON.parse(options.body),{p_decision:decision,p_version:3,p_approve:false,p_note:'',p_reason:'date'});return Response.json({decision,version:3,outcome:'awaiting_reviewer'});
 };
 const result=(p)=>springWorker.fetch(new Request('https://spring-authority.internal/v1/card-review-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env);
 try{
  assert.equal((await result({...body,reviewer:subject})).status,400);assert.equal((await result({...body,reason:''})).status,400);assert.equal(calls,0);
  const r=await result(body);assert.equal(r.status,200);assert.deepEqual(await r.json(),{decision,outcome:'applied'});
  const final=await cardAuthority(env).finishReview(new Request(origin+'/api/cards/workflow',{headers:{Authorization:'Bearer aa.bb.cc'}}),decision,3,false,'','date');
  assert.deepEqual(final,{decision,version:3,outcome:'awaiting_reviewer'});assert.equal(calls,2);
 }finally{globalThis.fetch=old;}
});

test('scoped finish private bridge forwards current bearer and dedicated card credential together, only exact fresh proof',async()=>{
 const {default:springWorker}=await import('./spring-card-authority-worker.mjs'),{cardAuthority}=await import('./card-authority.mjs'),old=globalThis.fetch;const decision=uuid(210),reviewer=uuid(211),secret='a'.repeat(64),proof={case_id:uuid(212),actor_id:uuid(213),reviewer,actor_epoch:1,actor_version:2,grant_revision:3,note_hash:await digest(''),checked_at:new Date().toISOString()};let calls=0;
 const env={OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_REVIEW_WORKFLOW_ENABLED:'1',OA_CARD_REVIEW_DETAILS_ENABLED:'1',OA_CARD_SCOPED_QUALIFICATION_ENABLED:'1',OA_CARD_AUTHORITY_KEY:secret,OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
 env.CARD_AUTHORITY={fetch:(url,options)=>springWorker.fetch(new Request(url,options),env)};
 globalThis.fetch=async(url,opts)=>{calls++;assert(url.endsWith('pkc_spring_finish_scoped_card_review_v1'));assert.equal(opts.headers.Authorization,'Bearer aa.bb.cc');assert.equal(opts.headers['x-pkc-card-authority'],secret);assert(!Object.hasOwn(opts.headers,'x-pkc-control'));assert.deepEqual(JSON.parse(opts.body),{p_decision:decision,p_version:3,p_approve:true,p_note:'',p_reason:'',p_proof:proof});return Response.json({decision,version:3,outcome:'applied'});};
 const body={decision,version:3,approve:true,note:'',reason:'',proof};const invoke=(p=body,h='Bearer aa.bb.cc',e=env)=>springWorker.fetch(new Request('https://spring-authority.internal/v1/card-review-scoped-finish',{method:'POST',headers:{'Content-Type':'application/json',Authorization:h},body:JSON.stringify(p)}),e);
 try{assert.equal((await invoke(body,'')).status,400);assert.equal((await invoke({...body,proof:{...proof,checked_at:'2020-01-01T00:00:00.000Z'}})).status,400);assert.equal((await invoke(body,'Bearer aa.bb.cc',{...env,OA_CARD_SCOPED_QUALIFICATION_ENABLED:'0'})).status,503);assert.equal(calls,0);const receipt=await cardAuthority(env).finishReview(new Request(origin+'/api/cards/workflow',{headers:{Authorization:'Bearer aa.bb.cc'}}),decision,3,true,'','',proof);assert.deepEqual(receipt,{decision,version:3,outcome:'applied'});assert.equal(calls,1);}finally{globalThis.fetch=old;}
});
