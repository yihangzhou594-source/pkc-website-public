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
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','accepted-roster-20261229.sql','accepted-roster-read-credential-20261229.sql','accepted-team-status-20261229.sql','accepted-team-status-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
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

const read=(f,n)=>f.auth(n,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['read','{}']);
const status=(f,headers={'x-pkc-control':key},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_accepted_team_status_snapshot_v1() v',[],headers);
const change=(f,t,event,kind='withdrawn',ref='decision-1',actor='chair-1',revision=0,header={'x-pkc-control':key},role='anon')=>f.run(role,null,'SELECT public.pkc_oa_accepted_team_status_v1($1,$2,$3,$4,$5,$6) v',[t,event,revision,kind,ref,actor],header);
const accepted=async(f,n,slot)=>{
 const team=uid(9000+n);
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,$2,$3,$4,5)`,[team,'Synthetic team '+n,uid(n),slot]);
 for(let i=n;i<n+5;i++)await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,$3)`,[team,uid(i),'Synthetic alias '+i]);
 return team;
};
test('official freeze preserves historic ledger and proof, denies current private team and player identity; exact idempotency and CAS',async()=>{
 const f=await fixture();try{
 await f.open();await f.approve(1);await f.approve(2);await f.approve(11);
 const t=await accepted(f,1,1),rival=await accepted(f,11,2),event=uid(9999);
 const roster=()=>f.run('anon',null,'SELECT public.pkc_oa_accepted_roster_v1() v',[],{'x-pkc-control':key});
 const before=await roster();assert.equal(before.team_count,2);assert.equal(before.member_count,10);
 assert.equal((await f.auth(1,'SELECT public.pkc_oa_registration_identity_v1() v')).role,'captain');
 assert.equal((await f.auth(2,'SELECT public.pkc_spring_team_contacts_v2() v')).members.length,2);
 const dates=(await f.db.query(`SELECT (date_trunc('week',clock_timestamp() AT TIME ZONE 'Asia/Hong_Kong')::date+14)::text a,(date_trunc('week',clock_timestamp() AT TIME ZONE 'Asia/Hong_Kong')::date+27)::text z`)).rows[0];
 await f.db.query(`UPDATE ${ns}.season SET closes_at=($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')-interval '1 minute'`,[dates.a]);
 await f.run('anon',null,'SELECT public.pkc_weekly_availability_control_v1($1,$2) v',['sync',JSON.stringify({revision:1,start_day:dates.a,end_day:dates.z,breaks:[]})],{'x-pkc-control':key});
 await f.auth(1,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['consent',JSON.stringify({version:'weekly-rally-20261229-v1',confirmed:true})]);
 const prev=await read(f,1);assert.equal(prev.enabled,true);
 assert.equal((await status(f)).teams[0].status,'active');
 await assert.rejects(change(f,t,event,'withdrawn','decision-1','chair-1',0,{}));
 await assert.rejects(change(f,t,event,'withdrawn','decision-1','chair-1',0,{'x-pkc-control':key},'authenticated'));
 const receipt=await change(f,t,event);assert.deepEqual(receipt,{team_id:t,event_id:event,season:'2027-spring',status:'withdrawn',revision:1});
 assert.deepEqual(await change(f,t,event),receipt);assert.equal((await status(f)).revision,before.revision+1);
 await assert.rejects(change(f,t,uid(9998)),/team_status_conflict/);await assert.rejects(change(f,t,event,'disqualified'),/team_status_conflict/);
 await assert.rejects(change(f,rival,uid(9997),'active','new-decision'),/team_status_invalid/);
 await assert.rejects(change(f,rival,uid(9996),'disqualified','decision-1'),/team_status_conflict/);
 const after=await roster();assert.deepEqual(after.teams,before.teams);assert.equal(after.member_count,10);
 assert.equal((await status(f)).teams[1].status,'active');assert.equal((await status(f)).teams[0].status,'withdrawn');
 assert.equal(await f.auth(1,'SELECT public.pkc_oa_registration_identity_v1() v'),null);
 assert.equal(await f.auth(2,'SELECT count(*)::int v FROM pkc_oa_enrollment.accepted_members'),0);
 assert.equal((await f.auth(11,'SELECT public.pkc_oa_registration_identity_v1() v')).team_id,rival);
 const own=await f.auth(1,'SELECT public.pkc_spring_review_v2() v');assert.equal(own.state,'accepted');assert.equal(own.team_status,'withdrawn');assert.equal(own.team_status_revision,1);
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'approved');
 assert.deepEqual((await f.auth(2,'SELECT public.pkc_spring_team_contacts_v2() v')).members,[]);
 assert.equal((await read(f,1)).enabled,false);assert.equal((await read(f,1)).context_key,null);
 await assert.rejects(f.auth(1,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['vote',JSON.stringify({week_start:dates.a,policy_revision:1,revision:0,context_key:prev.context_key,slots:[],note:''})]),/availability_closed_or_stale/);
 await assert.rejects(f.lobby(1),/qualification_required/);
 await assert.rejects(f.action(1,'create',{name:'Replacement'}));
 assert.equal((await f.db.query(`SELECT max(slot)::int v FROM ${ns}.accepted_teams`)).rows[0].v,2);
 const control=await f.run('anon',null,'SELECT public.pkc_weekly_availability_control_v1($1,$2) v',['read','{}'],{'x-pkc-control':key});assert(!control.weeks.some(w=>w.teams.some(x=>x.team_id===t)));
 await assert.rejects(f.auth(1,`SELECT * FROM ${ns}.accepted_team_status_events`));
 const readKey='cd'.repeat(32);await f.db.query(`INSERT INTO ${ns}.roster_read_auth VALUES(true,$1,true)`,[createHash('sha256').update(readKey).digest('hex')]);
 assert.deepEqual(await status(f,{'x-pkc-roster-read':readKey}),await status(f));await assert.rejects(status(f,{'x-pkc-roster-read':key}));await assert.rejects(status(f,{'x-pkc-roster-read':readKey,'x-pkc-control':key}));await assert.rejects(change(f,rival,uid(9995),'disqualified','decision-2','chair-1',0,{'x-pkc-roster-read':readKey}));
 assert.equal((await change(f,rival,uid(9995),'disqualified','decision-2')).status,'disqualified');
 }finally{await f.db.close();}
});
test('empty migration rollback restores earlier functions and RLS; never roll back after an official decision',async()=>{
 const f=await fixture();try{
 const rollback=await readFile(new URL('accepted-team-status-rollback-20261229.sql',import.meta.url),'utf8');
 await f.db.exec(rollback);assert.equal((await f.db.query("SELECT to_regprocedure('public.pkc_oa_accepted_team_status_snapshot_v1()') IS NULL v")).rows[0].v,true);
 await f.db.exec(await readFile(new URL('accepted-team-status-20261229.sql',import.meta.url),'utf8'));
 const t=await accepted(f,1,1);await change(f,t,uid(9999));
 await assert.rejects(f.db.exec(rollback),/team_status_rollback_requires_formal_decision/);await f.db.exec('ROLLBACK');assert.equal((await status(f)).teams[0].status,'withdrawn');
 }finally{await f.db.close();}
});
