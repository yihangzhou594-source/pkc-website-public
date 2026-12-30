import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE||'@electric-sql/pglite');
const user=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),session=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),request=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration=await readFile(new URL('../database/account-closure-request-20261229.sql',import.meta.url),'utf8');
test('request-only closure: real Postgres auth, blockers, replay, cancellation and no data mutation',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('./account-closure-fixture.sql',import.meta.url),'utf8'));
 for(let n=1;n<=9;n++){await db.query('INSERT INTO auth.users(id) VALUES($1)',[user(n)]);await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[session(n),user(n)]);await db.query('INSERT INTO public.site_accounts VALUES($1,$2)',[user(n),'Synthetic '+n]);}
 await db.exec(migration);await db.exec(migration);
 const as=async(n,sql,args=[],options={})=>{const claims={sub:user(n),role:'authenticated',is_anonymous:false,session_id:session(n),amr:[{method:'password',timestamp:Math.floor(Date.now()/1000)}],...options.claims};await db.exec('BEGIN;SET LOCAL ROLE '+(options.role||'authenticated'));try{await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify(claims)]);const r=await db.query(sql,args);await db.exec('COMMIT');return r.rows[0]?.v;}catch(e){await db.exec('ROLLBACK');throw e;}};
 const status=(n,opts)=>as(n,'SELECT public.pkc_account_closure_status_v1() v',[],opts);
 const submit=(n,id,opts,confirm='DELETE MY ACCOUNT')=>as(n,'SELECT public.pkc_request_account_closure_v1($1,$2) v',[confirm,id],opts);
 const cancel=(n,id)=>as(n,'SELECT public.pkc_cancel_account_closure_v1($1) v',[id]);
 assert.equal((await status(1)).enabled,false);await assert.rejects(submit(1,request(1)),/closure_unavailable/);
 await db.exec('UPDATE pkc_account_closure.gate SET enabled=true');
 await assert.rejects(status(1,{role:'anon'}),/permission denied/);await assert.rejects(status(1,{role:'service_role'}),/permission denied/);
 await assert.rejects(status(1,{claims:{session_id:session(2)}}),/recent_auth_required/);await assert.rejects(submit(1,request(1),{claims:{amr:[{method:'password',timestamp:1}]}}),/recent_auth_required/);await assert.rejects(submit(1,request(1),{claims:{amr:[{method:'mfa',timestamp:Math.floor(Date.now()/1000)}]}}),/recent_auth_required/);
 await assert.rejects(submit(1,request(1),{},'delete my account'),/closure_confirmation_required/);
 await db.query('INSERT INTO pkc_oa_enrollment.spring_application VALUES($1,1)',[user(2)]);await db.query('INSERT INTO pkc_oa_enrollment.spring_members VALUES($1)',[user(3)]);await db.query("INSERT INTO pkc_oa_enrollment.spring_join_requests VALUES($1,'pending')",[user(4)]);await db.query('INSERT INTO pkc_points_wallet.accounts VALUES($1,10)',[user(5)]);await db.query("INSERT INTO pkc_points_shop.orders VALUES($1,'pending_pickup')",[user(6)]);await db.query('INSERT INTO pkc_oa_enrollment.spring_reviewers VALUES($1,true)',[user(7)]);await db.query("INSERT INTO pkc_oa_enrollment.accepted_members VALUES('2027-spring',$1)",[user(8)]);
 for(const [n,blocker] of [[2,'application_active'],[3,'team_active'],[4,'join_request_pending'],[5,'points_balance'],[6,'order_pending'],[7,'reviewer_grant'],[8,'team_active']]){const r=await submit(n,request(n));assert.equal(r.state,'none');assert(r.blockers.includes(blocker));}
 const first=await submit(1,request(1));assert.equal(first.state,'pending');assert.equal(first.request_id,request(1));assert.equal((await submit(1,request(1))).requested_at,first.requested_at);assert.equal((await submit(1,request(99))).request_id,request(1));
 await assert.rejects(submit(9,request(1)),/closure_request_conflict/);await assert.rejects(cancel(9,request(1)),/closure_request_conflict/);
 assert.equal((await cancel(1,request(1))).state,'none');assert.equal((await cancel(1,request(1))).state,'none');assert.equal((await submit(1,request(1))).state,'none');
 const fresh=await submit(1,request(11),{claims:{amr:[{method:'oauth',timestamp:Math.floor(Date.now()/1000)}]}});assert.equal(fresh.state,'pending');assert.equal((await cancel(1,request(1))).request_id,request(11));
 await db.exec('UPDATE pkc_account_closure.gate SET enabled=false');assert.equal((await cancel(1,request(11))).state,'none');
 assert.equal((await db.query('SELECT count(*) n FROM auth.users')).rows[0].n,9);assert.equal((await db.query('SELECT count(*) n FROM public.site_accounts')).rows[0].n,9);assert.equal((await db.query('SELECT balance FROM pkc_points_wallet.accounts')).rows[0].balance,10);assert.equal((await db.query('SELECT count(*) n FROM pkc_account_closure.requests')).rows[0].n,2);
 await db.exec('DELETE FROM pkc_points_wallet.cutover;UPDATE pkc_account_closure.gate SET enabled=true');assert.deepEqual((await submit(1,request(12))).blockers,['authority_unavailable']);
 await db.query('DELETE FROM auth.sessions WHERE id=$1',[session(1)]);await assert.rejects(status(1),/recent_auth_required/);
 await db.exec(await readFile(new URL('../database/account-closure-review-20261229.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../database/account-closure-review-20261229.sql',import.meta.url),'utf8'));
 assert.equal((await db.query("SELECT to_regprocedure('public.pkc_oa_account_closure_quarantine_v1(uuid,uuid,uuid,uuid)') v")).rows[0].v,null);assert.equal((await db.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname LIKE 'pkc_closure_fence_%'")).rows[0].n,0);
 const readOnly=async(secret)=>{await db.exec('BEGIN;SET LOCAL ROLE anon');try{await db.query("SELECT set_config('request.jwt.claims',$1,true),set_config('request.headers',$2,true)",[JSON.stringify({role:'anon'}),JSON.stringify({'x-pkc-account-closure':secret})]);const r=await db.query('SELECT public.pkc_oa_account_closure_queue_v1() v');await db.exec('COMMIT');return r.rows[0].v;}catch(e){await db.exec('ROLLBACK');throw e;}};
 const reviewKey='a'.repeat(64);await assert.rejects(readOnly(reviewKey),/closure_authority_unavailable/);
 await db.query("UPDATE pkc_account_closure.execution_gate SET review_enabled=true,key_hash=encode(sha256(convert_to($1,'UTF8')),'hex')",[reviewKey]);
 assert.equal((await readOnly(reviewKey)).execution_enabled,false);await assert.rejects(readOnly('b'.repeat(64)),/closure_authority_unavailable/);
 await assert.rejects(as(8,'SELECT public.pkc_oa_account_closure_queue_v1() v'),/permission denied/);
 for(const name of ['reserve','quarantine','release','verify'])assert.equal((await db.query("SELECT count(*)::int n FROM pg_proc WHERE proname=$1",['pkc_oa_account_closure_'+name+'_v1'])).rows[0].n,0);
 // A future full migration must preserve this review-only configuration and not turn execution on.

 await db.exec(await readFile(new URL('../database/account-closure-execution-20261229.sql',import.meta.url),'utf8'));assert.equal((await readOnly(reviewKey)).execution_enabled,false);
 await db.exec('INSERT INTO pkc_points_wallet.cutover VALUES(true)');
 const qid=request(90),fence=request(91),chair=user(1),key='a'.repeat(64);assert.equal((await submit(9,qid)).state,'pending');
 const control=async(sql,args=[],secret=key)=>{await db.exec('BEGIN;SET LOCAL ROLE anon');try{await db.query("SELECT set_config('request.jwt.claims',$1,true),set_config('request.headers',$2,true)",[JSON.stringify({role:'anon'}),JSON.stringify({'x-pkc-account-closure':secret})]);const r=await db.query(sql,args);await db.exec('COMMIT');return r.rows[0]?.v;}catch(e){await db.exec('ROLLBACK');throw e;}};
 const quarantine=()=>control('SELECT public.pkc_oa_account_closure_quarantine_v1($1,$2,$3,$4) v',[qid,user(9),chair,fence]);
 const verify=()=>control('SELECT public.pkc_oa_account_closure_verify_v1($1,$2,$3) v',[qid,user(9),fence]);
 await assert.rejects(quarantine(),/closure_authority_unavailable/);
 await db.query("UPDATE pkc_account_closure.execution_gate SET enabled=true,review_enabled=true,key_hash=encode(sha256(convert_to($1,'UTF8')),'hex'),jwt_lifetime_seconds=3600,configuration_checked_at=clock_timestamp()",[key]);
 await assert.rejects(quarantine(),/closure_authority_unavailable/);assert.equal((await control('SELECT public.pkc_oa_account_closure_queue_v1() v')).execution_enabled,false);await db.exec("ALTER ROLE authenticator SET pgrst.db_pre_request='public.pkc_account_closure_pre_request_v1'");
 await assert.rejects(control('SELECT public.pkc_oa_account_closure_queue_v1() v',[],'b'.repeat(64)),/closure_authority_unavailable/);
 assert.equal((await control('SELECT public.pkc_oa_account_closure_reserve_v1($1,$2,$3,$4) v',[qid,user(9),chair,fence])).state,'reserved');await as(9,'SELECT public.pkc_account_closure_pre_request_v1() v');await assert.rejects(cancel(9,qid),/closure_processing/);assert.equal((await quarantine()).state,'quarantined');assert.equal((await quarantine()).state,'quarantined');
 await assert.rejects(as(9,'SELECT public.pkc_account_closure_pre_request_v1() v'),/account_unavailable/);await as(8,'SELECT public.pkc_account_closure_pre_request_v1() v');
 await assert.rejects(cancel(9,qid),/closure_processing/);assert.equal((await verify()).state,'quarantined');
 // Synthetic evidence emulates the externally supported Auth admin soft-delete; application code never updates auth tables.
 await db.query('UPDATE auth.users SET deleted_at=clock_timestamp() WHERE id=$1',[user(9)]);assert.equal((await verify()).state,'quarantined');await db.query('DELETE FROM auth.sessions WHERE user_id=$1',[user(9)]);
 assert.equal((await verify()).state,'auth_verified');await db.query("UPDATE pkc_account_closure.execution SET verified_auth_at=clock_timestamp()-interval '2 hours' WHERE request_id=$1",[qid]);assert.equal((await verify()).state,'auth_verified','PII still present');
 await db.query('DELETE FROM public.site_accounts WHERE user_id=$1',[user(9)]);assert.equal((await verify()).state,'completed');assert.equal((await verify()).state,'completed');assert.equal((await db.query('SELECT count(*) n FROM auth.users')).rows[0].n,9);

 }finally{await db.close();}
});
