import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {closureRead,closureAct} from './account-closure.mjs';
import worker from './worker.mjs';
import {authenticate} from './auth.mjs';
import {verifiedIdentity} from './main-auth.mjs';
import {stmt,one,digest} from './common.mjs';
const req=createRequire(import.meta.url),u=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
test('real D1 account closure: chair-only, exact durable fence, old session and re-provision blocked',async()=>{
 const {Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');const mf=new Miniflare({workers:[{config:{name:'closure-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000987'}}}}]});const original=globalThis.fetch;
 try{
  const DB=await mf.getD1Database('DB'),stamp=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString(),folder=new URL('./migrations/',import.meta.url);
  for(const file of [new URL('./schema.sql',import.meta.url),...(await readdir(folder)).filter(f=>f.endsWith('.sql')).sort().map(f=>new URL(f,folder))])for(const part of (await readFile(file,'utf8')).split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(x=>x.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await DB.prepare(part).run();
  const run=(q,...a)=>stmt(DB,q,...a).run();await run('INSERT INTO teams VALUES(?,?,1,?,?)','synthetic-team','Synthetic',stamp,stamp);
  const tokens={1:'1'.repeat(64),2:'2'.repeat(64),3:'3'.repeat(64)};
  for(const [n,role,team] of [[1,'chair',null],[2,'member','synthetic-team'],[3,'admin',null]]){await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',u(n),'Synthetic '+n,role,team,await digest('key'+n),'hkul-main',u(n+10),stamp,stamp);await run('INSERT INTO sessions VALUES(?,?,1,?,?)',await digest(tokens[n]),u(n),future,stamp);}
  let state='pending',mode='lost',fence=null,controls=0;let subject=u(12),request=u(90);const env={DB,OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_ACCOUNT_CLOSURE_REVIEW_ENABLED:'1',OA_ACCOUNT_CLOSURE_ENABLED:'1',OA_ACCOUNT_CLOSURE_KEY:'a'.repeat(64)};
  globalThis.fetch=async(url,options)=>{if(url.endsWith('/auth/v1/user'))return Response.json({id:subject,is_anonymous:false});assert.equal(options.headers['x-pkc-account-closure'],env.OA_ACCOUNT_CLOSURE_KEY);assert(!('Authorization' in options.headers));const p=JSON.parse(options.body);if(url.endsWith('queue_v1'))return Response.json({execution_enabled:true,requests:[{request_id:request,subject,requested_at:stamp,state,fence_id:fence,chair_id:fence?u(1):null,blockers:[]}]});assert.equal(p.p_request,request);assert.equal(p.p_subject,subject);if(fence)assert.equal(p.p_fence,fence);fence=p.p_fence;controls++;if(url.endsWith('reserve_v1')){assert.equal(p.p_chair,u(1));state='reserved';return Response.json({request_id:request,subject,fence_id:fence,state});}else if(url.endsWith('quarantine_v1')){assert.equal(p.p_chair,u(1));if(mode==='lost')throw Error('Network lost');state='quarantined';}else if(url.endsWith('release_v1'))state='released';else if(url.endsWith('verify_v1'))state=mode==='verified'?'auth_verified':'completed';else throw Error('bad call');return Response.json({request_id:request,subject,fence_id:fence,state});};
  const reqFor=n=>new Request('https://oa.pkc.example.invalid/api/dashboard',{headers:{Cookie:'__Host-pkc_oa='+tokens[n]}}),chair=await authenticate(reqFor(1),env),member=await authenticate(reqFor(2),env),admin=await authenticate(reqFor(3),env);
  for(const a of [member,admin])await assert.rejects(closureRead(env,a),/仅主席/);
  env.OA_ACCOUNT_CLOSURE_ENABLED='0';
  const http=async(method,n,path='/api/account-closure')=>{
   const headers={...(n?{Cookie:'__Host-pkc_oa='+tokens[n]}:{}),...(method==='POST'?{Origin:'https://oa.pkc.example.invalid','Content-Type':'application/json'}:{})};
   const body=method==='POST'?JSON.stringify({action:'quarantine',request_id:request,confirmed:true}):undefined;
   const r=await worker.fetch(new Request('https://oa.pkc.example.invalid'+path,{method,headers,body}),env);return {status:r.status,body:await r.json()};
  };
  assert.equal((await http('GET',null)).status,401);assert.equal((await http('GET',2)).status,403);assert.equal((await http('GET',3)).status,403);
  const read=await http('GET',1);assert.equal(read.status,200);assert.equal(read.body.execution_enabled,false);assert.equal(read.body.requests[0].request_id,request);assert(!JSON.stringify(read).includes(subject));
  assert.equal((await http('POST',null)).status,401);assert.equal((await http('POST',3)).status,403);assert.equal((await http('POST',1)).status,403);
  assert.equal((await http('PATCH',1)).status,405);assert.equal((await http('GET',1,'/api/match/save')).status,405);assert.equal((await http('POST',1,'/api/google-link/review')).status,405);
  assert.equal(controls,0);assert.equal((await one(DB,'SELECT count(*) n FROM oa_account_closures')).n,0);
  assert.equal((await closureRead(env,chair)).execution_enabled,false);await assert.rejects(closureAct(env,chair,{action:'quarantine',request_id:request,confirmed:true}),/仅开放注销申请审查/);env.OA_ACCOUNT_CLOSURE_ENABLED='1';const listing=await closureRead(env,chair);assert.equal(listing.execution_enabled,true);assert.deepEqual(listing.requests[0],{request_id:request,requested_at:stamp,state:'pending',blockers:[]});assert(!JSON.stringify(listing).includes(subject));
  await assert.rejects(closureAct(env,chair,{action:'quarantine',request_id:request,confirmed:false}));await assert.rejects(closureAct(env,chair,{action:'quarantine',request_id:request,confirmed:true}),/Network lost/);
  assert.equal((await one(DB,'SELECT state FROM oa_account_closures WHERE request_id=?',request)).state,'fenced');assert.equal((await one(DB,'SELECT enabled FROM people WHERE id=?',member.id)).enabled,0);
  await assert.rejects(authenticate(reqFor(2),env));const claims=Buffer.from(JSON.stringify({iss:'https://example-project.supabase.invalid/auth/v1',sub:subject,role:'authenticated',exp:Math.floor(Date.now()/1000)+300})).toString('base64url');await assert.rejects(verifiedIdentity({accessToken:'aa.'+claims+'.bb'},env,{requireSiteAccount:false}),/未能确认/);await assert.rejects(run('INSERT INTO oa_prediction_requests VALUES(?,?,?,?)',subject,u(222),'synthetic','{}'),/account unavailable/);await assert.rejects(run('INSERT INTO sessions VALUES(?,?,2,?,?)',await digest('new'),member.id,future,stamp));await assert.rejects(run('UPDATE people SET enabled=1 WHERE id=?',member.id));await assert.rejects(run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',u(98),'Fake reassignment','admin',null,await digest('newer'),'hkul-main',subject,stamp,stamp));
  mode='good';assert.deepEqual(await closureAct(env,chair,{action:'quarantine',request_id:request,confirmed:true}),{request_id:request,state:'quarantined'});assert.equal(controls,3);
  mode='verified';assert.equal((await closureAct(env,chair,{action:'verify',request_id:request,confirmed:true})).state,'auth_verified');mode='complete';assert.equal((await closureAct(env,chair,{action:'verify',request_id:request,confirmed:true})).state,'completed');
  assert.equal((await one(DB,'SELECT count(*) n FROM people')).n,3);assert.equal((await one(DB,'SELECT count(*) n FROM oa_account_closures')).n,1);await assert.rejects(run('DELETE FROM oa_account_closures WHERE request_id=?',request));assert((await authenticate(reqFor(3),env)).role==='admin');
  // New reservation with no D1 fence: durable release intent prevents all future isolation.
  subject=u(77);request=u(91);fence=u(99);state='reserved';assert.equal((await closureRead(env,chair)).requests[0].state,'reserved');assert.equal((await closureAct(env,chair,{action:'release',request_id:request,confirmed:true})).state,'released');assert.equal((await one(DB,'SELECT count(*) n FROM oa_account_closures WHERE subject=?',subject)).n,0);await assert.rejects(run("INSERT INTO oa_account_closures VALUES(?,?,?,?,'fenced',?,?)",request,subject,fence,chair.id,stamp,stamp),/closure release recorded/);await assert.rejects(run('INSERT INTO oa_account_closure_releases VALUES(?,?,?,?,?)',u(95),u(12),u(94),chair.id,stamp),/account already fenced/);
 }finally{globalThis.fetch=original;await mf.dispose();}
});
