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
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','accepted-roster-20261229.sql','accepted-roster-read-credential-20261229.sql','accepted-team-status-20261229.sql','spring-prereg-withdrawal-profile-20261229.sql','spring-card-review-details-20261229.sql','spring-card-review-details-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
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
test('exact details require dedicated private card credential, current pending real consent and application version; no other PII',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);const expected=fields(1);assert.deepEqual(Object.keys((await f.queue(9))[0]).sort(),['alias','id','version']);await assert.rejects(f.queue(8),/review_denied/);
 assert.deepEqual(await detail(f,1),{subject:uid(1),season:'2027-spring',version:1,picsVersion:'fixture-pics',cardVersion:'fixture-card',name:expected.name,uid:expected.uid,from:expected.from,to:expected.to});
 await assert.rejects(detail(f,1,1,'fixture-pics','fixture-card',{}),/denied/);
 await assert.rejects(detail(f,1,1,'fixture-pics','fixture-card',{'x-pkc-card-authority':key}),/denied/);
 await assert.rejects(detail(f,1,1,'fixture-pics','fixture-card',{'x-pkc-card-authority':cardKey},'authenticated'),/permission denied/);
 await assert.rejects(detail(f,1,2),/unavailable/);await assert.rejects(detail(f,1,1,'bad-pics'),/unavailable/);await assert.rejects(detail(f,3),/unavailable/);
 await f.apply(1,1);await assert.rejects(detail(f,1),/unavailable/);assert.equal((await detail(f,1,2)).version,2);
 await f.auth(1,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[2,true,null]);await assert.rejects(detail(f,1,2),/unavailable/);
 await f.apply(1,2);await assert.rejects(detail(f,1,2),/unavailable/);assert.equal((await detail(f,1,3)).version,3);
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET enabled=false`);await assert.rejects(detail(f,1,3),/unavailable/);
 }finally{await f.db.close();}
});
test('optional reviewer note never substitutes for real card proof; structured returns mandatory and exact notes audited',async()=>{
 const f=await fixture();try{
 await setup(f);await f.apply(1);await f.apply(2);await f.apply(3);
 const item=async n=>(await f.queue(9)).find(x=>x.alias===fields(n).alias);
 let a=await item(1),b=await item(2),c=await item(3);
 await assert.rejects(decide(f,9,a,true,''),/card_proof_required/);
 await assert.rejects(decide(f,8,a,true,''),/review_denied/);
 await assert.rejects(decide(f,9,a,true,'x'),/review_note_invalid/);
 await assert.rejects(decide(f,9,a,true,'UID 1234567890'),/review_note_invalid/);
 assert.equal((await card(f,1)).outcome,'applied');
 assert.equal(await decide(f,9,a,true,'  '),true);await assert.rejects(detail(f,1),/unavailable/);
 const row=(await f.db.query(`SELECT identity_evidence,reviewer_note,return_reason,rank_evidence FROM ${ns}.spring_review_log WHERE applicant_id=$1`,[uid(1)])).rows[0];
 assert.match(row.identity_evidence,/^card-decision:[0-9a-f-]{36}$/);assert.equal(row.reviewer_note,null);assert.equal(row.return_reason,null);assert.equal(row.rank_evidence,null);
 await assert.rejects(decide(f,9,b,false,''),/review_reason_required/);await assert.rejects(decide(f,9,b,false,'note','unknown'),/review_reason_required/);assert.equal(await decide(f,9,b,false,'','date'),false);
 const ret=(await f.db.query(`SELECT identity_evidence,reviewer_note,return_reason,rank_evidence FROM ${ns}.spring_review_log WHERE applicant_id=$1`,[uid(2)])).rows[0];
 assert.deepEqual(ret,{identity_evidence:'manual-return',reviewer_note:null,return_reason:'date',rank_evidence:null});
 assert.equal((await card(f,3)).outcome,'applied');assert.equal(await decide(f,9,c,true,'  Text verified  '),true);
 const recorded=(await f.db.query(`SELECT identity_evidence,reviewer_note FROM ${ns}.spring_review_log WHERE applicant_id=$1`,[uid(3)])).rows[0];assert.match(recorded.identity_evidence,/^card-decision:/);assert.equal(recorded.reviewer_note,'Text verified');
 await assert.rejects(f.auth(1,`SELECT reviewer_note FROM ${ns}.spring_review_log`),/permission denied/);
 }finally{await f.db.close();}
});


test('historical exact read-only authority: approved same version during retention, even after intake closes; no closed or revoked version',async()=>{
 const f=await fixture();try{
  await setup(f);await f.db.exec(await readFile(new URL('spring-card-history-readonly-20261229.sql',import.meta.url),'utf8'));
  const history=(n,v=1,pics='fixture-pics',result='approved',header={'x-pkc-card-authority':cardKey},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_card_history_details_v1($1,$2,$3,$4,$5) v',[uid(n),v,pics,'fixture-card',result],header);
  const caps=cases=>f.run('anon',null,'SELECT public.pkc_oa_card_history_availability_v1($1) v',[JSON.stringify(cases)],{'x-pkc-card-authority':cardKey});
  const item=n=>({subject:uid(n),version:1,pics:'fixture-pics',card:'fixture-card',result:'approved'});
  await assert.rejects(history(1),/denied/);await f.db.exec('UPDATE '+ns+'.spring_card_history_gate SET enabled=true WHERE singleton');
  await f.apply(1);await assert.rejects(history(1),/unavailable/);await card(f,1);const review=(await f.queue(9)).find(x=>x.alias===fields(1).alias);await decide(f,9,review,true,'');
  assert.equal((await history(1)).uid,fields(1).uid);await assert.rejects(detail(f,1),/unavailable/);
  assert.deepEqual(await caps([item(1),item(2)]),{cases:[{subject:uid(1),version:1,available:true},{subject:uid(2),version:1,available:false}]});
  await assert.rejects(history(1,2),/unavailable/);await assert.rejects(history(1,1,'bad'),/unavailable/);await assert.rejects(history(1,1,'fixture-pics','returned'),/unavailable/);
  await assert.rejects(history(1,1,'fixture-pics','approved',{}),/denied/);
  await assert.rejects(history(1,1,'fixture-pics','approved',{'x-pkc-card-authority':key}),/denied/);
  await assert.rejects(history(1,1,'fixture-pics','approved',{'x-pkc-card-authority':cardKey},'authenticated'),/permission denied/);
  await f.apply(2);await card(f,2);assert.equal((await history(2)).version,1);await f.auth(2,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[1,true,null]);await assert.rejects(history(2),/unavailable/);
  await f.close();assert.equal((await history(1)).version,1,'normal intake closure is not tournament deletion deadline');
  await f.db.exec(`UPDATE ${ns}.spring_card_authority SET closes_at=clock_timestamp()-interval '1 second'`);await assert.rejects(history(1),/unavailable/);
 }finally{await f.db.close();}
});
