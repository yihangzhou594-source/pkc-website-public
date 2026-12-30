import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE||'@electric-sql/pglite');
const user=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),session=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),request=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=name=>readFile(new URL('../database/'+name+'.sql',import.meta.url),'utf8');
test('source OAuth + exact legacy password + source confirmation, no transfer; stale and conflicting requests fail closed',async()=>{
 const db=new PGlite();try{
 await db.exec(`
 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims',true),'')::jsonb $$;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,banned_until timestamptz,deleted_at timestamptz,email text);
 CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,not_after timestamptz);
 CREATE TABLE auth.identities(user_id uuid,provider text,provider_id text);
 CREATE TABLE public.site_accounts(user_id uuid,university_id text);
 CREATE SCHEMA pkc_oa_enrollment;CREATE TABLE pkc_oa_enrollment.season(id text,archived boolean);INSERT INTO pkc_oa_enrollment.season VALUES('2027-spring',false);
 CREATE TABLE pkc_oa_enrollment.spring_application(user_id uuid,version int);
 CREATE TABLE pkc_oa_enrollment.spring_prereg_cancellations(season text,user_id uuid,application_version int);
 CREATE TABLE pkc_oa_enrollment.spring_members(user_id uuid);CREATE TABLE pkc_oa_enrollment.spring_teams(captain_id uuid);
 CREATE TABLE pkc_oa_enrollment.accepted_members(season text,user_id uuid);CREATE TABLE pkc_oa_enrollment.spring_join_requests(user_id uuid,action text);
 CREATE TABLE pkc_oa_enrollment.spring_reviewers(user_id uuid,enabled boolean);
 CREATE SCHEMA pkc_points_wallet;CREATE TABLE pkc_points_wallet.cutover(singleton boolean);INSERT INTO pkc_points_wallet.cutover VALUES(true);
 CREATE TABLE pkc_points_wallet.accounts(user_id uuid,balance bigint);
 CREATE SCHEMA pkc_points_shop;CREATE TABLE pkc_points_shop.orders(user_id uuid,status text);
 CREATE FUNCTION pkc_points_shop.historical_balance(actor uuid) RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT balance FROM pkc_points_wallet.accounts WHERE user_id=actor),0) $$;
 `);
 for(let n=1;n<=6;n++){const uid='303000000'+n;await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[user(n),n<=3?'google'+n+'@example.com':uid+'@accounts.legacy.pkc.example.invalid']);await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[session(n),user(n)]);await db.query('INSERT INTO auth.identities VALUES($1,$2,$3)',[user(n),n<=3?'google':'email','synthetic-'+n]);if(n>3)await db.query('INSERT INTO public.site_accounts VALUES($1,$2)',[user(n),uid]);}
 await db.exec(await read('account-closure-request-20261229'));await db.exec(await read('google-legacy-link-request-20261229'));await db.exec(await read('google-legacy-link-request-20261229'));await db.exec(await read('google-legacy-link-review-20261229'));
 const as=async(n,action,id,payload={},opts={})=>{
  const claims={sub:user(n),role:'authenticated',is_anonymous:false,session_id:session(n),amr:[{method:opts.method||(n<=3?'oauth':'password'),timestamp:opts.old?1:Math.floor(Date.now()/1000)}]};
  await db.exec('BEGIN;SET LOCAL ROLE '+(opts.role||'authenticated'));try{
   await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify(claims)]);
   const r=await db.query('SELECT public.pkc_google_link_request_v1($1,$2,$3) v',[action,id,payload]);await db.exec('COMMIT');return r.rows[0].v;
  }catch(e){await db.exec('ROLLBACK');throw e;}
 };
 const begin=(n,id,uid='3030000004',opts)=>as(n,'begin',id,{uid,confirm:'REQUEST ASSISTED LINK'},opts);
 const prove=(n,id,opts)=>as(n,'prove_legacy',id,{confirm:'KEEP MY LEGACY ACCOUNT'},opts);
 const confirm=(n,id,opts)=>as(n,'confirm',id,{confirm:'REVIEW EMPTY GOOGLE ACCOUNT FOR RELEASE'},opts);
 await assert.rejects(begin(1,request(1)),/unavailable/);
 await db.exec('UPDATE pkc_google_link.gate SET enabled=true');
 await assert.rejects(begin(1,request(1),undefined,{role:'anon'}),/permission denied/);await assert.rejects(begin(1,request(1),undefined,{role:'service_role'}),/permission denied/);
 await assert.rejects(begin(1,request(1),undefined,{method:'password'}),/link_proof_required/);
 await assert.rejects(begin(1,request(1),undefined,{old:true}),/recent_auth_required/);
 const before=await db.query('SELECT * FROM auth.identities ORDER BY user_id');
 await db.query('INSERT INTO pkc_points_wallet.accounts VALUES($1,4)',[user(2)]);
 await assert.rejects(begin(2,request(2)),/manual_review/);
 let r=await begin(1,request(1));assert.equal(r.state,'source_proved');assert.deepEqual(Object.keys(r).sort(),['expires_at','request_id','state']);
 assert.deepEqual(await begin(1,request(1)),r);await assert.rejects(begin(1,request(9)),/pending/);
 await assert.rejects(begin(3,request(1)),/invalid/);await assert.rejects(confirm(1,request(1)),/invalid/);
 await assert.rejects(prove(5,request(1)),/invalid/);await assert.rejects(prove(4,request(1),{method:'oauth'}),/proof_required/);
 await assert.rejects(as(5,'read',request(1)),/invalid/);await assert.rejects(as(5,'cancel',request(1)),/invalid/);
 r=await prove(4,request(1));assert.equal(r.state,'legacy_proved');assert.deepEqual(await prove(4,request(1)),r);
 await assert.rejects(confirm(3,request(1)),/invalid/);
 r=await confirm(1,request(1));assert.equal(r.state,'awaiting_staff_review');assert.deepEqual(await confirm(1,request(1)),r);
  assert.equal((await as(4,'read',request(1))).state,'awaiting_staff_review');
 const claims={sub:user(1),role:'authenticated',session_id:session(1),amr:[{method:'oauth',timestamp:Math.floor(Date.now()/1000)}]};
 await db.exec('BEGIN;SET LOCAL ROLE authenticated');await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify(claims)]);
 const own=(await db.query('SELECT public.pkc_google_link_request_status_v1() v')).rows[0].v;await db.exec('COMMIT');assert.equal(own.request_id,request(1));assert.equal(own.enabled,true);
 const reviewKey='1'.repeat(64);const queue=async(key,role='anon')=>{await db.exec('BEGIN;SET LOCAL ROLE '+role);try{await db.query("SELECT set_config('request.headers',$1,true)",[JSON.stringify({'x-pkc-google-link-review':key})]);const r=await db.query('SELECT public.pkc_oa_google_link_queue_v1() v');await db.exec('COMMIT');return r.rows[0].v;}catch(e){await db.exec('ROLLBACK');throw e;}};
 await assert.rejects(queue(reviewKey),/authority_unavailable/);
 await db.query("UPDATE pkc_google_link.review_gate SET enabled=true,key_hash=encode(sha256(convert_to($1,'UTF8')),'hex')",[reviewKey]);
 await assert.rejects(queue('2'.repeat(64)),/authority_unavailable/);await assert.rejects(queue(reviewKey,'authenticated'),/permission denied/);await assert.rejects(queue(reviewKey,'service_role'),/permission denied/);
 const q=await queue(reviewKey);assert.equal(q.requests.length,1);assert.equal(q.requests[0].request_id,request(1));assert.deepEqual(q.requests[0].blockers,['manual_inventory_required']);assert.equal(q.requests[0].source_subject,user(1));assert.equal(q.requests[0].target_subject,user(4));assert(!JSON.stringify(q).includes('synthetic-1'));
 assert.equal((await as(4,'cancel',request(1))).state,'cancelled');await assert.rejects(prove(4,request(1)),/invalid/);await assert.rejects(confirm(1,request(1)),/invalid/);
 await begin(3,request(3));await db.query("UPDATE pkc_google_link.requests SET created_at=clock_timestamp()-interval '10 minutes',expires_at=clock_timestamp()-interval '5 minutes' WHERE request_id=$1",[request(3)]);await assert.rejects(prove(4,request(3)),/invalid/);await begin(3,request(4));await prove(4,request(4));await db.query('INSERT INTO pkc_points_shop.orders VALUES($1,$2)',[user(3),'pending_pickup']);
 await assert.rejects(confirm(3,request(4)),/manual_review/);
 assert.deepEqual((await db.query('SELECT * FROM auth.identities ORDER BY user_id')).rows,before.rows);
 assert.equal((await db.query('SELECT count(*) n FROM auth.users')).rows[0].n,6);
 assert.equal((await db.query('SELECT count(*) n FROM public.site_accounts')).rows[0].n,3);
 }finally{await db.close();}
});
