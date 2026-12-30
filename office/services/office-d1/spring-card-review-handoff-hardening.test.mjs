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
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','accepted-roster-20261229.sql','accepted-roster-read-credential-20261229.sql','accepted-team-status-20261229.sql','spring-prereg-withdrawal-profile-20261229.sql','spring-card-review-details-20261229.sql','spring-card-review-finish-20261229.sql','spring-card-review-handoff-hardening-20261229.sql','spring-card-review-handoff-hardening-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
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
const statuses=(f,decisions,headers={'x-pkc-card-authority':cardKey},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_card_review_handoff_status_v1($1) v',[JSON.stringify(decisions)],headers);
test('NFKC contact/PII note constraints shared by direct and one-click review; awaiting intent pins note digest and can resume after lawful grant',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);const d=crypto.randomUUID();assert.equal((await result(f,1,d,7)).outcome,'applied');const item=(await f.queue(9))[0];
 for(const note of ['user＠example.com','微 信：abc','We-Chat account','联系方式','手機號碼','电子邮件','1234-5678','１２３４ ５６７８','1-2-3-4-5-6-7-8','Synthetic Student']){
  await assert.rejects(decide(f,9,item,true,note),/review_note_invalid/,note);
  await assert.rejects(finish(f,7,d,1,true,note),/review_note_invalid/,note);
 }
 assert.equal((await application(f,1)).state,'pending');
 const good='核对清晰';
 assert.equal((await finish(f,7,d,1,true,good)).outcome,'awaiting_reviewer');
 assert.equal((await application(f,1)).state,'pending');
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_card_qualification_intents WHERE decision_id=$1`,[d])).rows[0].v,1);
 assert.equal((await finish(f,7,d,1,true,'不同备注')).outcome,'conflict');
 assert.equal((await finish(f,7,d,1,true,good)).outcome,'awaiting_reviewer');
 assert.deepEqual(await statuses(f,[{decision:d,version:1}]),{cases:[{decision:d,version:1,outcome:'pending',disposition:null}]});
 await f.db.query(`INSERT INTO ${ns}.spring_reviewers VALUES($1,true,clock_timestamp(),'fresh independent grant')`,[uid(7)]);
 assert.equal((await finish(f,7,d,1,true,'不同备注')).outcome,'conflict');assert.equal((await finish(f,7,d,1,true,good)).outcome,'applied');
 assert.equal((await finish(f,7,d,1,true,good)).outcome,'applied');assert.equal((await application(f,1)).state,'approved');
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_review_log WHERE applicant_id=$1`,[uid(1)])).rows[0].v,1);
 assert.deepEqual(await statuses(f,[{decision:d,version:1}]),{cases:[{decision:d,version:1,outcome:'completed',disposition:'approved'}]});
 }finally{await f.db.close();}
});
test('handoff status is exact private credential, reports independent qualification disposition not false own applied, rejects stale reapplication',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);await f.apply(2);const d=crypto.randomUUID(),e=crypto.randomUUID();
 assert.equal((await result(f,1,d,7)).outcome,'applied');assert.equal((await result(f,2,e,7)).outcome,'applied');
 assert.equal((await finish(f,7,d,1,true,'')).outcome,'awaiting_reviewer');const item=(await f.queue(9)).find(x=>x.alias===fields(1).alias);
 assert.equal(await decide(f,9,item,false,'','date'),false);
 assert.equal((await finish(f,7,d,1,true,'')).outcome,'already_returned');assert.equal((await finish(f,9,d,1,true,'')).outcome,'stale');assert.equal((await finish(f,8,d,1,true,'')).outcome,'awaiting_reviewer');
 const list=[{decision:d,version:1},{decision:e,version:1},{decision:e,version:2}];
 assert.deepEqual(await statuses(f,list),{cases:[{decision:d,version:1,outcome:'completed',disposition:'returned'},{decision:e,version:1,outcome:'pending',disposition:null},{decision:e,version:2,outcome:'stale',disposition:null}]});
 await assert.rejects(statuses(f,list,{'x-pkc-control':key}),/denied/);await assert.rejects(statuses(f,list,{'x-pkc-card-authority':key}),/denied/);await assert.rejects(statuses(f,list,{'x-pkc-card-authority':cardKey},'authenticated'),/permission denied/);
 await assert.rejects(statuses(f,[list[0],list[0]]),/invalid/);
 await f.apply(1,1);assert.equal((await finish(f,7,d,1,true,'')).outcome,'stale');assert.deepEqual(await statuses(f,[list[0]]),{cases:[{decision:d,version:1,outcome:'stale',disposition:null}]});
 await f.auth(2,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[1,true,null]);assert.deepEqual(await statuses(f,[list[1]]),{cases:[{decision:e,version:1,outcome:'stale',disposition:null}]});
 }finally{await f.db.close();}
});

test('scoped card verifier finishes only the exact granted decision, without a general qualification role',async()=>{
 const f=await fixture();try{
 await setup(f);const migration=await readFile(new URL('spring-card-scoped-qualification-20261229.sql',import.meta.url),'utf8');await f.db.exec(migration);await f.db.exec(migration);
 await f.apply(1);const d=crypto.randomUUID(),note='核对清晰';assert.equal((await result(f,1,d,7)).outcome,'applied');
 // Real old awaiting case: exact prior intent must survive the permission model change.
 assert.equal((await finish(f,7,d,1,true,note)).outcome,'awaiting_reviewer');
 const proof=(reviewer=7,remark=note)=>({case_id:uid(110),actor_id:uid(120),reviewer:uid(reviewer),actor_epoch:1,actor_version:1,grant_revision:2,note_hash:createHash('sha256').update(remark).digest('hex'),checked_at:new Date().toISOString()});
 const call=(reviewer,dec=d,v=1,approve=true,remark=note,reason='',p=proof(reviewer,remark),header={'x-pkc-card-authority':cardKey},role='authenticated')=>f.run(role,uid(reviewer),'SELECT public.pkc_spring_finish_scoped_card_review_v1($1,$2,$3,$4,$5,$6) v',[dec,v,approve,remark,reason,JSON.stringify(p)],header);
 await assert.rejects(call(7),/card_scope_denied/);await f.db.exec(`UPDATE ${ns}.spring_card_scoped_gate SET enabled=true`);
 await assert.rejects(call(7,d,1,true,note,'',proof(),{}),/card_scope_denied/);await assert.rejects(call(7,d,1,true,note,'',proof(),{'x-pkc-card-authority':key}),/card_scope_denied/);await assert.rejects(call(7,d,1,true,note,'',proof(),{'x-pkc-card-authority':cardKey},'anon'),/permission denied/);
 await assert.rejects(call(7,d,1,true,note,'',{...proof(),checked_at:'2020-01-01T00:00:00.000Z'}),/card_scope_expired/);await assert.rejects(call(7,d,1,true,note,'',{...proof(),note_hash:'0'.repeat(64)}),/card_scope_invalid/);
 assert.equal((await call(8)).outcome,'stale');assert.equal((await call(7,d,2)).outcome,'stale');assert.equal((await call(7,d,1,false,note,'date')).outcome,'conflict');assert.equal((await call(7,d,1,true,'其他备注')).outcome,'conflict');
 // No broad independent qualification grant was created; normal queue/decide remain denied.
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_reviewers WHERE user_id=$1`,[uid(7)])).rows[0].v,0);
 const item=(await f.queue(9)).find(x=>x.alias===fields(1).alias);await assert.rejects(decide(f,7,item,true,note),/review_denied/);
 assert.equal((await application(f,1)).state,'pending');assert.equal((await call(7)).outcome,'applied');assert.equal((await call(7)).outcome,'applied');
 assert.equal((await application(f,1)).state,'approved');assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_review_log WHERE applicant_id=$1 AND reviewer_authority=$2`,[uid(1),'oa-card-scoped:'+d])).rows[0].v,1);assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_card_scope_receipts WHERE decision_id=$1`,[d])).rows[0].v,1);assert.equal((await call(7,d,1,true,note,'',{...proof(),grant_revision:3})).outcome,'conflict');
 // A second case: original reviewer can return with matching structured reason, no general grant.
 await f.apply(2);const e=crypto.randomUUID();assert.equal((await result(f,2,e,7,1,'returned','date')).outcome,'applied');const ep={...proof(7,''),case_id:uid(111)};assert.equal((await call(7,e,1,false,'','date',ep)).outcome,'applied');assert.equal((await application(f,2)).state,'returned');
 // A separately authorized reviewer completed another exact version: report it, don't overwrite.
 await f.apply(3);const g=crypto.randomUUID();await result(f,3,g,7);const other=(await f.queue(9)).find(x=>x.alias===fields(3).alias);assert.equal(await decide(f,9,other,false,'','date'),false);assert.equal((await call(7,g,1,true,'','',{...proof(7,''),case_id:uid(112)})).outcome,'already_returned');
 await f.apply(4);const h=crypto.randomUUID();await result(f,4,h,7);await f.auth(4,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[1,true,null]);assert.equal((await call(7,h,1,true,'','',{...proof(7,''),case_id:uid(113)})).outcome,'stale');
 await f.db.exec(`UPDATE ${ns}.spring_card_scoped_gate SET enabled=false`);await assert.rejects(call(7),/card_scope_denied/);
 }finally{await f.db.close();}
});
