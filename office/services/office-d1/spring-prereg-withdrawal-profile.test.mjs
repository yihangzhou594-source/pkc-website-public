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
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','accepted-roster-20261229.sql','accepted-roster-read-credential-20261229.sql','accepted-team-status-20261229.sql','spring-prereg-withdrawal-profile-20261229.sql','spring-prereg-withdrawal-profile-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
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

const profile=(f,n,action='read',p={})=>f.auth(n,'SELECT public.pkc_spring_recruitment_profile_v1($1,$2) v',[action,JSON.stringify(p)]);
const application=(f,n)=>f.auth(n,'SELECT public.pkc_spring_application_v2() v');
const cancel=(f,n,v,confirm=true,membership=null)=>f.auth(n,'SELECT public.pkc_spring_cancel_prereg_v1($1,$2,$3) v',[v,confirm,membership]);
const captainTeam=async(f,n,team=uid(9000+n))=>{
 await f.db.query(`INSERT INTO ${ns}.spring_teams(id,name,captain_id) VALUES($1,$2,$3)`,[team,'Synthetic '+n,uid(n)]);await f.db.query(`INSERT INTO ${ns}.spring_members(team_id,user_id) VALUES($1,$2)`,[team,uid(n)]);return team;
};
test('recruitment declaration visibility, privacy, version CAS, full draft captain, own edits and authorized OA',async()=>{
 const f=await fixture();try{
 await f.open();await f.apply(4);
 const first=await profile(f,4);assert.equal(first.can_edit,true);assert.equal(first.application_version,1);
 const saved=await profile(f,4,'save',{application_version:1,revision:0,peak_score:2000,declaration:'Teamwork matters'});
 assert.equal(saved.revision,1);assert.equal(saved.peak_score,2000);
 await assert.rejects(profile(f,4,'save',{application_version:1,revision:0,peak_score:2000,declaration:''}),/recruitment_profile_stale/);
 await assert.rejects(profile(f,4,'save',{application_version:1,revision:1,peak_score:2000,declaration:'<unsafe>'}));
 await assert.rejects(profile(f,4,'save',{application_version:1,revision:1,peak_score:2000.5,declaration:''}));
 await f.card(4,1,'decision');const item=(await f.queue(9)).find(x=>x.alias===fields(4).alias);await f.auth(9,'SELECT public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',[item.id,item.version,'fixture','']);
 await f.approve(1);await f.approve(2);await f.approve(3);const t=await captainTeam(f,1);
 await f.db.query(`INSERT INTO ${ns}.spring_members(team_id,user_id) VALUES($1,$2)`,[t,uid(2)]);
 // Fill to six without granting any extra users data access; synthesis only.
 for(let i=20;i<24;i++){await f.db.query(`INSERT INTO ${ns}.spring_profiles(user_id,alias) VALUES($1,$2)`,[uid(i),'Synthetic '+i]);await f.db.query(`INSERT INTO ${ns}.spring_members(team_id,user_id) VALUES($1,$2)`,[t,uid(i)]);}
 const players=(await f.lobby(1)).free_players;const player=players.find(x=>x.alias===fields(4).alias);assert(player);assert.equal(player.declaration,'Teamwork matters');assert.equal(player.peak_score,2000);assert.equal(player.contact,fields(4).wechat);
 assert.deepEqual(Object.keys(player).sort(),['alias','contact','declaration','heroes','peak_score','primary','rank','secondary']);
 assert.deepEqual((await f.lobby(2)).free_players,[]);assert.deepEqual((await f.lobby(3)).free_players,[]);
 assert.equal((await profile(f,3)).declaration,'');await assert.rejects(f.auth(2,`SELECT * FROM ${ns}.spring_recruitment_profile`));
 // Require observable transaction-level lock on season before projecting private recruitment fields.
 await f.db.exec('BEGIN;SET LOCAL ROLE authenticated');
 try{
  await f.db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid(1),role:'authenticated',is_anonymous:false})]);
  await f.db.query('SELECT public.pkc_spring_lobby_v2()');
  const locks=(await f.db.query("SELECT mode FROM pg_locks WHERE pid=pg_backend_pid() AND relation='pkc_oa_enrollment.season'::regclass AND granted")).rows.map(r=>r.mode);
  assert(locks.includes('RowShareLock'),'private directory must share season mutation fence');
 }finally{await f.db.exec('ROLLBACK');}
 const oa=await f.run('anon',null,'SELECT public.pkc_oa_spring_recruitment_profiles_v1() v',[],{'x-pkc-control':key});assert(oa.profiles.some(p=>p.declaration==='Teamwork matters'));await assert.rejects(f.run('anon',null,'SELECT public.pkc_oa_spring_recruitment_profiles_v1() v'));
 const locked=uid(7777);await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'Locked',$2,1,5)`,[locked,uid(4)]);await f.db.query(`INSERT INTO ${ns}.accepted_members VALUES('2027-spring',$1,$2,'Alias')`,[locked,uid(4)]);assert(!(await f.lobby(1)).free_players.some(x=>x.alias===fields(4).alias));assert.deepEqual((await f.lobby(4)).free_players,[]);assert.equal((await profile(f,4)).can_edit,false);await f.close();assert.deepEqual((await f.lobby(1)).free_players,[]);
 }finally{await f.db.close();}
});
test('confirm cancellation, stale membership guard, exact retry, member leaves at deadline, new application has no old authorization',async()=>{
 const f=await fixture();try{
 await f.open();await f.approve(1);await f.approve(2);await f.approve(3);const t=await captainTeam(f,1);
 await f.db.query(`INSERT INTO ${ns}.spring_members(team_id,user_id) VALUES($1,$2)`,[t,uid(2)]);
 const captain=await application(f,1);assert.equal(captain.can_cancel,false);assert.equal(captain.cancel_block,'captain_has_team');await assert.rejects(cancel(f,1,1,true,captain.cancel_membership),/cancel_team_unavailable/);
 const member=await application(f,2);assert.equal(member.can_cancel,true);assert.equal(member.cancel_leaves_team,true);assert(member.cancel_membership);
 await assert.rejects(cancel(f,2,1,false,member.cancel_membership),/cancel_confirmation_required/);await assert.rejects(cancel(f,2,1,true,null),/cancel_stale/);
 await profile(f,2,'save',{application_version:1,revision:0,peak_score:1900,declaration:'Old declaration'});
 await f.db.query(`INSERT INTO ${ns}.spring_join_requests(team_id,user_id,eligibility_version,team_revision) SELECT $1,$2,eligibility_version,1 FROM ${ns}.spring_profiles WHERE user_id=$2`,[t,uid(3)]);
 await f.close();const result=await cancel(f,2,1,true,member.cancel_membership);assert.equal(result.state,'returned');assert.equal(result.cancelled,true);assert.equal(result.can_cancel,false);
 assert.deepEqual(await cancel(f,2,1,true,member.cancel_membership),result);
 assert.equal((await profile(f,2)).enabled,false);assert.equal((await profile(f,2)).declaration,'');
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_members WHERE user_id=$1`,[uid(2)])).rows[0].v,0);
 assert.equal((await f.db.query(`SELECT action v FROM ${ns}.spring_join_requests WHERE user_id=$1`,[uid(3)])).rows[0].v,'cancelled');
 assert.equal((await f.db.query(`SELECT count(*)::int v FROM ${ns}.spring_prereg_cancellations`)).rows[0].v,1);
 await assert.rejects(f.lobby(2),/qualification_required/);assert(['stale','closed'].includes((await f.card(2,1,'decision')).outcome));assert.equal((await f.card(2,1,'proof')).available,false);
 await f.open();await f.apply(2,1);assert.equal((await application(f,2)).cancelled,false);assert.equal((await profile(f,2)).application_version,2);assert.equal((await profile(f,2)).declaration,'');await assert.rejects(profile(f,2,'save',{application_version:1,revision:0,peak_score:1900,declaration:'Old draft'}));await assert.rejects(cancel(f,2,1,true,member.cancel_membership));await assert.rejects(f.lobby(2),/qualification_required/);
 const cleanupKey='cd'.repeat(32);await f.db.query(`UPDATE ${ns}.spring_card_authority SET key_hash=$1,enabled=false`,[createHash('sha256').update(cleanupKey).digest('hex')]);
 const cases=[{subject:uid(2),version:1},{subject:uid(2),version:2},{subject:uid(3),version:1}];
 const cleanup=(header,role='anon',items=cases)=>f.run(role,null,'SELECT public.pkc_oa_withdrawn_application_status_v1($1) v',[JSON.stringify(items)],header);
 assert.deepEqual((await cleanup({'x-pkc-card-authority':cleanupKey})).cases,cases.map((c,i)=>({...c,cancelled:i===0})));
 await assert.rejects(cleanup({'x-pkc-control':key}));await assert.rejects(cleanup({'x-pkc-card-authority':key}));await assert.rejects(cleanup({'x-pkc-card-authority':cleanupKey},'authenticated'));await assert.rejects(cleanup({'x-pkc-card-authority':cleanupKey},'anon',[{subject:uid(2),version:0}]));
 const acceptedTeam=uid(7777);await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'Accepted',$2,1,5)`,[acceptedTeam,uid(3)]);await f.db.query(`INSERT INTO ${ns}.accepted_members VALUES('2027-spring',$1,$2,'Alias')`,[acceptedTeam,uid(3)]);assert.equal((await application(f,3)).cancel_block,'accepted');await assert.rejects(cancel(f,3,1),/cancel_unavailable/);
 }finally{await f.db.close();}
});
test('empty rollback safe; real cancellation prevents destructive rollback',async()=>{
 const f=await fixture();try{
 const rollback=await readFile(new URL('spring-prereg-withdrawal-profile-rollback-20261229.sql',import.meta.url),'utf8');
 await f.db.exec(rollback);
 await f.db.exec(await readFile(new URL('spring-prereg-withdrawal-profile-20261229.sql',import.meta.url),'utf8'));
 await f.open();await f.apply(1);await cancel(f,1,1);
 await assert.rejects(f.db.exec(rollback),/prereg_rollback_requires_reconciliation/);await f.db.exec('ROLLBACK');
 assert.equal((await application(f,1)).cancelled,true);
 }finally{await f.db.close();}
});

test('join request status is private to applicant and exact current request is idempotent',async()=>{
 const f=await fixture();try{
 await f.open();await f.approve(1);await f.approve(2);await f.approve(3);const t=await captainTeam(f,1);
 await f.action(1,'recruit',{team:t,revision:1,lanes:['中路']});
 const migration=await readFile(new URL('spring-join-request-status-20261229.sql',import.meta.url),'utf8');await f.db.exec(migration);await f.db.exec(migration);
 const initial=(await f.lobby(2)).teams.find(x=>x.team===t);assert.equal(initial.request_pending,false);
 const payload={team:t,revision:initial.revision};
 const first=await f.action(2,'request',payload);assert.equal(first.teams.find(x=>x.team===t).request_pending,true);
 const captain=(await f.lobby(1)).requests;assert.equal(captain.length,1);const requestId=captain[0].request;
 assert.equal((await f.lobby(3)).teams.find(x=>x.team===t).request_pending,false);
 assert.deepEqual(Object.keys(first.teams.find(x=>x.team===t)).sort(),['contact','lanes','name','request_pending','revision','team']);
 assert.equal(first.requests.length,0);assert(!JSON.stringify(first).includes(requestId));
 const old=(await f.db.query('SELECT id,action,requested_at FROM '+ns+'.spring_join_requests WHERE user_id=$1',[uid(2)])).rows;
 for(let i=0;i<3;i++)assert.equal((await f.action(2,'request',payload)).teams.find(x=>x.team===t).request_pending,true);
 assert.deepEqual((await f.db.query('SELECT id,action,requested_at FROM '+ns+'.spring_join_requests WHERE user_id=$1',[uid(2)])).rows,old);
 await f.action(1,'recruit',{team:t,revision:initial.revision,lanes:['打野']});
 const changed=(await f.lobby(2)).teams.find(x=>x.team===t);assert.equal(changed.request_pending,false);assert.notEqual(changed.revision,initial.revision);
 await assert.rejects(f.action(2,'request',payload),/team_unavailable/);
 await f.action(2,'request',{team:t,revision:changed.revision});
 const now=(await f.lobby(1)).requests;assert.equal(now.length,1);assert.notEqual(now[0].request,requestId);
 assert.equal((await f.db.query('SELECT count(*)::int n FROM '+ns+'.spring_join_requests WHERE user_id=$1',[uid(2)])).rows[0].n,2);
 await f.action(1,'accept',{request:now[0].request});assert.equal((await f.lobby(2)).own.team,t);assert(!JSON.stringify((await f.lobby(2))).includes('request_pending'));
 await assert.rejects(f.action(2,'request',{team:t,revision:changed.revision}),/team_unavailable/);
 await f.close();const closed=await f.lobby(3);assert(!JSON.stringify(closed).includes('request_pending'));assert(!JSON.stringify(closed).includes('synthetic_contact'));
 await assert.rejects(f.run('anon',null,'SELECT public.pkc_spring_lobby_v2() v'));
 }finally{await f.db.close();}
});
