import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.env.PKC_EMBEDDED_PG_ROOT,key='a'.repeat(64),u=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),r=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),f=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const chair=u(999),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){const s=createServer();await new Promise((resolve,reject)=>s.listen(0,'127.0.0.1',resolve).once('error',reject));const port=s.address().port;await new Promise(resolve=>s.close(resolve));return port;}
test('real PostgreSQL two-client serialization: user and proxy writes vs quarantine in both orders',{skip:!root},async()=>{
 const localRequire=createRequire(path.join(root,'package.json')),{Client}=localRequire('pg'),{default:EmbeddedPostgres}=await import(pathToFileURL(path.join(root,'node_modules/embedded-postgres/dist/index.js')).href),dir=await mkdtemp(path.join(os.tmpdir(),'pkc-closure-concurrency-')),port=await freePort(),clients=[];
 const server=new EmbeddedPostgres({databaseDir:dir,user:'postgres',password:'synthetic-only-password',port,host:'127.0.0.1',persistent:false,autoRehydrateSymlinks:true,onLog:()=>{},onError:e=>console.error(e.message)});let started=false;
 const connect=async()=>{const c=new Client({host:'127.0.0.1',port,user:'postgres',password:'synthetic-only-password',database:'postgres'});await c.connect();clients.push(c);return c;};
 try{
  await server.initialise();await server.start();started=true;const owner=await connect(),a=await connect(),b=await connect();
  await owner.query(await readFile(new URL('./account-closure-fixture.sql',import.meta.url),'utf8'));for(const file of ['account-closure-request-20261229.sql','account-closure-execution-20261229.sql'])await owner.query(await readFile(new URL('../database/'+file,import.meta.url),'utf8'));
  await owner.query(`ALTER ROLE authenticator SET pgrst.db_pre_request='public.pkc_account_closure_pre_request_v1'; UPDATE pkc_account_closure.gate SET enabled=true;UPDATE pkc_account_closure.execution_gate SET enabled=true,review_enabled=true,key_hash=encode(sha256(convert_to('${key}','UTF8')),'hex'),jwt_lifetime_seconds=3600,configuration_checked_at=clock_timestamp();
   CREATE FUNCTION public.synthetic_apply() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ INSERT INTO pkc_oa_enrollment.spring_application VALUES(auth.uid(),1) $$;GRANT EXECUTE ON FUNCTION public.synthetic_apply() TO authenticated;
  `);
  for(let n=1;n<=6;n++)await owner.query('INSERT INTO pkc_account_closure.requests(request_id,user_id) VALUES($1,$2)',[r(n),u(n)]);
  const beginActor=async(c,n)=>{await c.query('BEGIN;SET LOCAL ROLE authenticated');await c.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({role:'authenticated',sub:u(n)})]);};
  const beginControl=async(c)=>{await c.query('BEGIN;SET LOCAL ROLE anon');await c.query("SELECT set_config('request.jwt.claims',$1,true),set_config('request.headers',$2,true)",[JSON.stringify({role:'anon'}),JSON.stringify({'x-pkc-account-closure':key})]);};
  const action=(c,n,kind)=>c.query('SELECT public.pkc_oa_account_closure_'+kind+'_v1($1,$2,$3,$4) v',[r(n),u(n),chair,f(n)]).then(x=>x.rows[0].v.state);
  const reserve=async n=>{await beginControl(b);assert.equal(await action(b,n,'reserve'),'reserved');await b.query('COMMIT');};
  const lockWait=async c=>{for(let i=0;i<150;i++){const {rows}=await owner.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='advisory' AND NOT granted) waiting",[c.processID]);if(rows[0].waiting)return;await wait(20);}assert.fail('expected blocked independent connection at advisory lock');};
  // A passes pre-request, B must wait for A's subsequent mutation + commit, then see new blocker.
  await reserve(1);await beginActor(a,1);await a.query('SELECT public.pkc_account_closure_pre_request_v1()');await beginControl(b);let quarantine=action(b,1,'quarantine');await lockWait(b);await a.query('SELECT public.synthetic_apply()');await a.query('COMMIT');assert.equal(await quarantine,'blocked');await b.query('COMMIT');
  // Reverse: B takes quarantine fence, A may already possess a valid token but cannot pass pre-request after B commit.
  await reserve(2);await beginControl(b);assert.equal(await action(b,2,'quarantine'),'quarantined');await beginActor(a,2);let denied=a.query('SELECT public.pkc_account_closure_pre_request_v1()').then(()=>null,e=>e);await lockWait(a);await b.query('COMMIT');assert.match((await denied).message,/account_unavailable/);await a.query('ROLLBACK');
  // No-auth service award writer touches subject wallet. Trigger must hold same fence until its transaction commits.
  await reserve(3);await a.query('BEGIN;SET LOCAL ROLE postgres');await a.query('INSERT INTO pkc_points_wallet.accounts VALUES($1,5)',[u(3)]);await beginControl(b);quarantine=action(b,3,'quarantine');await lockWait(b);await a.query('COMMIT');assert.equal(await quarantine,'blocked');await b.query('COMMIT');
  // Reverse: even direct service/proxy INSERT cannot leak a credit into a quarantined account.
  await reserve(4);await beginControl(b);assert.equal(await action(b,4,'quarantine'),'quarantined');await a.query('BEGIN;SET LOCAL ROLE postgres');denied=a.query('INSERT INTO pkc_points_wallet.accounts VALUES($1,5)',[u(4)]).then(()=>null,e=>e);await lockWait(a);await b.query('COMMIT');assert.match((await denied).message,/account_unavailable/);await a.query('ROLLBACK');
  await reserve(6);await beginControl(b);assert.equal(await action(b,6,'release'),'released');assert.equal(await action(b,6,'release'),'released');await b.query('COMMIT');await beginControl(b);await assert.rejects(action(b,6,'quarantine'),/closure_conflict/);await b.query('ROLLBACK');
  await beginControl(b);await assert.rejects(action(b,4,'release'),/closure_conflict/);await b.query('ROLLBACK');
  // Unrelated account is not serialized behind another account's held lock.
  await beginActor(a,5);await a.query('SELECT public.pkc_account_closure_pre_request_v1()');await beginActor(b,1);await b.query('SELECT public.pkc_account_closure_pre_request_v1()');await b.query('COMMIT');await a.query('COMMIT');
  assert.equal((await owner.query('SELECT count(*)::int n FROM pkc_oa_enrollment.spring_application WHERE user_id=$1',[u(2)])).rows[0].n,0);assert.equal((await owner.query('SELECT count(*)::int n FROM pkc_points_wallet.accounts WHERE user_id=$1',[u(4)])).rows[0].n,0);
  // 101 completed older records must not crowd active/blocked requests out of the bounded queue.
  await owner.query(`INSERT INTO pkc_account_closure.requests(request_id,user_id,requested_at) SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,clock_timestamp()-interval '3 days' FROM generate_series(100,200) n;INSERT INTO pkc_account_closure.execution(request_id,user_id,chair_id,fence_id,quarantined_at,verified_auth_at,completed_at) SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${chair}',('30000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,clock_timestamp()-interval '3 days',clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day' FROM generate_series(100,200) n`);
  await beginControl(b);const queue=(await b.query('SELECT public.pkc_oa_account_closure_queue_v1() v')).rows[0].v.requests;await b.query('COMMIT');assert.equal(queue.length,100);for(const n of [1,2,3,4,5])assert(queue.some(x=>x.request_id===r(n)));assert(!queue.some(x=>x.request_id===r(6)));
  console.log('Deterministic pg_locks observation: user-first/reverse and proxy-first/reverse all serialized; unrelated actor not blocked');
 }finally{for(const c of clients)await c.end().catch(()=>{});if(started)await server.stop().catch(()=>{});await rm(dir,{recursive:true,force:true}).catch(()=>{});}
});
