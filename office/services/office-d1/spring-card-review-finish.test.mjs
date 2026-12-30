import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE);
const ns='pkc_oa_enrollment',uid=n=>'10000000-1111-4222-8333-'+String(n).padStart(12,'0');
const key='ab'.repeat(32),hash=createHash('sha256').update(key).digest('hex');
const fields=n=>({name:'Synthetic Student',uid:String(9900000000+n),from:'2026-09-01',to:'2028-06-30',alias:'合成'+n,english_alias:'',wechat:'synthetic_contact_'+n,rank:'',primary:'中路',secondary:'',heroes:[]});
async function fixture(){
 const db=new PGlite();await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims',true),'')::jsonb $$;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;GRANT USAGE ON SCHEMA auth TO authenticated;CREATE TABLE public.site_accounts(user_id uuid PRIMARY KEY,nickname text NOT NULL);CREATE TABLE public.teams(id uuid PRIMARY KEY,name text NOT NULL,captain_id uuid NOT NULL);CREATE TABLE public.team_members(team_id uuid,user_id uuid,PRIMARY KEY(team_id,user_id));`);
 for(const f of ['registration-ledger-main.sql','season-control.sql','spring-preregistration.sql','spring-card-authority.sql','spring-recruitment.sql']) await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('spring-intake-hardening-20261229.sql',import.meta.url),'utf8'));
 const migration=await readFile(new URL('spring-team-disband-20261229.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 await db.exec(await readFile(new URL('spring-team-contacts-20261229.sql',import.meta.url),'utf8'));
 const management=await readFile(new URL('spring-team-management-20261229.sql',import.meta.url),'utf8');
 await db.exec(management);await db.exec(management);
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','accepted-roster-20261229.sql','accepted-roster-read-credential-20261229.sql','accepted-team-status-20261229.sql','spring-prereg-withdrawal-profile-20261229.sql','spring-card-review-details-20261229.sql','spring-card-review-finish-20261229.sql','spring-card-review-finish-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
 await db.query(`INSERT INTO ${ns}.control_auth(singleton,key_hash,intake_ready) VALUES(true,$1,true)`,[hash]);
 await db.exec(`INSERT INTO ${ns}.spring_intake_gate VALUES(true,true,'fixture-pics','fixture-card','2027-01-25','2027-04-06');INSERT INTO ${ns}.spring_card_authority VALUES(true,true,'${hash}','fixture-pics','fixture-card','2027-04-06T00:00+08');`);
 const run=async(role,subject,sql,args=[],header=null)=>{
  await db.exec('BEGIN;SET LOCAL ROLE '+role);try{
   await db.query("SELECT set_config('request.jwt.claims',$1,true),set_config('request.headers',$2,true)",[JSON.stringify({sub:subject,role:'authenticated',is_anonymous:false}),JSON.stringify(header||{})]);
   const result=await db.query(sql,args);await db.exec('COMMIT');return result.rows[0]?.v;
  }catch(error){await db.exec('ROLLBACK');throw error;}
 };
 const auth=(n,sql,args=[])=>run('authenticated',uid(n),sql,args);
 const apply=(n,v=0,data=fields(n))=>auth(n,'SELECT public.pkc_spring_apply_v2($1,$2,$3,$4,true,true) v',[v,JSON.stringify(data),'fixture-pics','fixture-card']);
 const lobby=n=>auth(n,'SELECT public.pkc_spring_lobby_v2() v');const queue=n=>auth(n,'SELECT public.pkc_spring_review_queue_v2() v');
 const action=(n,name,payload)=>auth(n,'SELECT public.pkc_spring_team_action_v2($1,$2) v',[name,JSON.stringify(payload)]);
 const card=(n,version,kind='proof')=>run('anon',uid(n),'SELECT public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',[kind,uid(n),version,'fixture-pics','fixture-card',crypto.randomUUID(),'approved'],{'x-pkc-card-authority':key});
 const open=()=>db.exec(`UPDATE ${ns}.season SET opened_at=clock_timestamp()-interval '5 seconds'`);
 const close=()=>db.exec(`UPDATE ${ns}.season SET opened_at=NULL`);
 const approve=async n=>{await apply(n);await card(n,1,'decision');const item=(await queue(9)).find(x=>x.alias===fields(n).alias);assert(item);await auth(9,'SELECT public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',[item.id,item.version,'fixture','']);};
 await db.query(`INSERT INTO ${ns}.spring_reviewers VALUES($1,true,clock_timestamp(),'synthetic review')`,[uid(9)]);
 return {db,auth,apply,lobby,queue,action,card,open,close,approve,run};
}

const cardKey='cd'.repeat(32);
const detail=(f,n,v=1,pics='fixture-pics',card='fixture-card',headers={'x-pkc-card-authority':cardKey},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_card_review_details_v1($1,$2,$3,$4) v',[uid(n),v,pics,card],headers);
const card=(f,n,v=1,result='approved')=>f.run('anon',null,'SELECT public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',['decision',uid(n),v,'fixture-pics','fixture-card',crypto.randomUUID(),result],{'x-pkc-card-authority':cardKey});
const decide=(f,n,item,approved,note,reason='')=>f.auth(n,'SELECT public.pkc_spring_decide_v2($1,$2,$3,$4,$5) v',[item.id,item.version,approved,note,reason]);
const setup=async f=>{await f.open();await f.db.query(`UPDATE ${ns}.spring_card_authority SET key_hash=$1`,[createHash('sha256').update(cardKey).digest('hex')]);};
const result=(f,n,decision,reviewer=9,v=1,outcome='approved',reason='',headers={'x-pkc-card-authority':cardKey},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_record_card_review_result_v1($1,$2,$3,$4,$5,$6,$7,$8) v',[uid(n),v,'fixture-pics','fixture-card',decision,outcome,uid(reviewer),reason],headers);
const finish=(f,reviewer,decision,v=1,approved=true,note='',reason='')=>f.auth(reviewer,'SELECT public.pkc_spring_finish_card_review_v1($1,$2,$3,$4,$5) v',[decision,v,approved,note,reason]);
const application=(f,n)=>f.auth(n,'SELECT public.pkc_spring_application_v2() v');
test('card result binds exact original reviewer and structured reason; qualification permission independently checked, exact receipt idempotent',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);await f.apply(2);await f.apply(3);
 await f.db.query(`INSERT INTO ${ns}.spring_reviewers VALUES($1,true,clock_timestamp(),'synthetic second reviewer')`,[uid(8)]);
 const d=crypto.randomUUID(),d2=crypto.randomUUID(),d3=crypto.randomUUID();
 await assert.rejects(result(f,1,d,1),/card_review_result_invalid/);
 await assert.rejects(result(f,1,d,9,1,'approved','',{'x-pkc-card-authority':key}),/denied/);
 await assert.rejects(result(f,1,d,9,1,'approved','',{'x-pkc-card-authority':cardKey},'authenticated'),/permission denied/);
 assert.equal((await result(f,1,d,9,2)).outcome,'stale');
 assert.deepEqual(await result(f,1,d),{decision:d,outcome:'applied'});
 assert.deepEqual(await result(f,1,d),{decision:d,outcome:'applied'});assert.equal((await result(f,1,d,8)).outcome,'conflict');
 assert.equal((await finish(f,8,d)).outcome,'stale');
 assert.equal((await finish(f,7,d)).outcome,'awaiting_reviewer');
 assert.equal((await finish(f,9,d,2)).outcome,'stale');
 assert.equal((await finish(f,9,d,1,false,'','date')).outcome,'conflict');
 assert.equal((await application(f,1)).state,'pending');
 assert.equal((await finish(f,9,d,1,true,'  Verified  ')).outcome,'applied');assert.equal((await application(f,1)).state,'approved');
 assert.equal((await finish(f,9,d,1,true,'Verified')).outcome,'applied');assert.equal((await finish(f,9,d,1,true,'changed')).outcome,'conflict');
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_review_log WHERE applicant_id=$1`,[uid(1)])).rows[0].v,1);
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_card_qualification_receipts WHERE decision_id=$1`,[d])).rows[0].v,1);
 await assert.rejects(f.db.query(`UPDATE ${ns}.spring_card_reviewer_bindings SET reviewer_subject=$1 WHERE decision_id=$2`,[uid(8),d]),/immutable/);
 await assert.rejects(f.db.query(`DELETE FROM ${ns}.spring_card_qualification_receipts WHERE decision_id=$1`,[d]),/immutable/);
 assert.equal((await result(f,2,d2,7,1,'returned','date')).outcome,'applied');assert.equal((await finish(f,7,d2,1,false,'','date')).outcome,'awaiting_reviewer');assert.equal((await application(f,2)).state,'pending');
 assert.equal((await finish(f,9,d2,1,false,'','date')).outcome,'stale');assert.equal((await result(f,2,d2,9,1,'returned','date')).outcome,'conflict');
 assert.equal((await result(f,3,d3,9,1,'returned','mismatch')).outcome,'applied');assert.equal((await finish(f,9,d3,1,false,'','date')).outcome,'conflict');
 assert.equal((await finish(f,9,d3,1,false,'','mismatch')).outcome,'applied');assert.equal((await application(f,3)).state,'returned');assert.equal((await finish(f,9,d3,1,false,'','mismatch')).outcome,'applied');
 // Old version is obsolete after a new application; same exact retry must not
 // make the new application appear approved/returned.
 await f.apply(3,1);assert.equal((await finish(f,9,d3,1,false,'','mismatch')).outcome,'stale');
 await assert.rejects(f.auth(1,`SELECT * FROM ${ns}.spring_card_reviewer_bindings`),/permission denied/);
 await assert.rejects(f.run('anon',null,'SELECT public.pkc_spring_finish_card_review_v1($1,1,true,\'\',\'\') v',[d]),/permission denied/);
 }finally{await f.db.close();}
});
test('legacy decisions are never retroactively bound; canceled and independently adjudicated applications cannot auto-finalize',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);await f.apply(2);await f.apply(3);
 const legacy=crypto.randomUUID(),pending=crypto.randomUUID(),manual=crypto.randomUUID();
 assert.equal((await f.run('anon',null,'SELECT public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',['decision',uid(1),1,'fixture-pics','fixture-card',legacy,'approved'],{'x-pkc-card-authority':cardKey})).outcome,'applied');
 assert.equal((await result(f,1,legacy)).outcome,'conflict');assert.equal((await finish(f,9,legacy)).outcome,'stale');assert.equal((await application(f,1)).state,'pending');
 assert.equal((await result(f,2,pending)).outcome,'applied');await f.auth(2,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[1,true,null]);assert.equal((await finish(f,9,pending)).outcome,'stale');
 assert.equal((await result(f,3,manual)).outcome,'applied');const item=(await f.queue(9)).find(x=>x.alias===fields(3).alias);
 assert.equal(await decide(f,9,item,true,'',''),true);assert.equal((await finish(f,9,manual)).outcome,'stale');
 // Same season row lock is held by actual finish RPC for transaction exclusion.
 await f.db.exec('BEGIN;SET LOCAL ROLE authenticated');
 try{
  await f.db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid(9),role:'authenticated',is_anonymous:false})]);
  await f.db.query("SELECT public.pkc_spring_finish_card_review_v1($1,1,true,'','')",[manual]);
  const locks=(await f.db.query("SELECT mode FROM pg_locks WHERE pid=pg_backend_pid() AND relation='pkc_oa_enrollment.season'::regclass AND granted")).rows.map(x=>x.mode);
  assert(locks.includes('RowShareLock'),'card finish serializes against concurrent decisions and withdrawal');
 }finally{await f.db.exec('ROLLBACK');}
 }finally{await f.db.close();}
});
