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

const review=(f,n)=>f.auth(n,'SELECT public.pkc_spring_review_v2() v');
const confirm=(f,n,r)=>f.auth(n,'SELECT public.pkc_spring_confirm_v2($1,$2,true) v',[r.membership_id,r.version]);
const submit=(f,n,r)=>f.auth(n,'SELECT public.pkc_spring_submit_v2($1,$2,true) v',[r.team_id,r.revision]);
const payload=own=>({team:own.team,revision:own.revision,roster_revision:own.disband_revision,confirm:true});
const recruit=(f,n,own)=>f.action(n,'recruit',{team:own.team,revision:own.revision,lanes:['中路']});
async function create(f,n,name){
 const result=await f.action(n,'create',{name});assert.ok(result.own.team);assert.equal(result.own.captain,true);
 assert.equal(typeof result.own.disband_revision,'string');assert.ok(result.own.disband_revision.length>0);
 return recruit(f,n,result.own);
}
async function request(f,n,target){
 await f.action(n,'request',{team:target.team,revision:target.revision});
}
async function join(f,captain,n){
 const own=(await f.lobby(captain)).own;
 await request(f,n,own);
 const r=(await f.lobby(captain)).requests.find(x=>x.alias===fields(n).alias);
 assert.ok(r);
 await f.action(captain,'accept',{request:r.request});
 return r.request;
}
async function setup(f,players){await f.open();for(const n of players)await f.approve(n);}
const q=(f,sql,args=[])=>f.db.query(sql,args).then(r=>r.rows);

test('only the owning captain can disband an open draft with fresh team and roster revisions',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4]);
 await create(f,1,'合成队甲');await create(f,4,'合成队乙');
 const original=payload((await f.lobby(1)).own);
 await assert.rejects(f.action(3,'disband',original));
 await assert.rejects(f.action(4,'disband',original));
 await assert.rejects(f.action(1,'disband',{...original,confirm:false}));
 await assert.rejects(f.action(1,'disband',{...original,roster_revision:''}));
 await recruit(f,1,(await f.lobby(1)).own);
 await assert.rejects(f.action(1,'disband',original),'recruitment revision changed');
 const beforeJoin=payload((await f.lobby(1)).own);
 await join(f,1,2);
 assert.equal((await f.lobby(2)).own.captain,false);
 assert.equal((await f.lobby(2)).own.disband_revision==null,true);
 await assert.rejects(f.action(2,'disband',payload((await f.lobby(1)).own)),'member cannot disband');
 await assert.rejects(f.action(1,'disband',beforeJoin),'roster membership changed');
 const beforeCommitment=payload((await f.lobby(1)).own);
 await confirm(f,2,await review(f,2));
 await assert.rejects(f.action(1,'disband',beforeCommitment),'team commitment changed');
 const fresh=payload((await f.lobby(1)).own);
 await f.close();
 await assert.rejects(f.action(1,'disband',fresh));
 assert.equal((await f.lobby(1)).own.disband_revision==null,true);
 await f.open();
 await f.db.exec(`UPDATE ${ns}.season SET closes_at=clock_timestamp()-interval '1 second'`);
 await assert.rejects(f.action(1,'disband',payload((await f.lobby(1)).own)));
 assert.equal((await q(f,`SELECT count(*)::int n FROM ${ns}.spring_members WHERE team_id=$1`,[original.team]))[0].n,2);
}finally{await f.db.close();}});

test('disband cancels pending requests, retains audit and eligibility, frees roster and prevents stale reuse',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6,7]);
 await create(f,1,'合成可重建队');await create(f,7,'合成其他队');
 const accepted=[];
 for(const n of [2,3,4,5])accepted.push(await join(f,1,n));
 await request(f,6,(await f.lobby(1)).own);
 const pending=(await f.lobby(1)).requests.find(x=>x.alias===fields(6).alias).request;
 const before={};
 for(const n of [1,2,3,4,5]){before[n]=await review(f,n);await confirm(f,n,before[n]);}
 const ready=await review(f,1);assert.equal(ready.state,'ready');
 const current=(await f.lobby(1)).own;
 const oldPayload=payload(current),oldTeam=current.team;
 const other=(await f.lobby(7)).own;
 // Forged legacy data from an earlier deployment; disband must cancel any
 // abandoned outgoing pending rows instead of reviving them when users become free.
 await f.db.query(`INSERT INTO ${ns}.spring_join_requests(team_id,user_id,eligibility_version,team_revision)
 SELECT $1,user_id,eligibility_version,$2 FROM ${ns}.spring_profiles WHERE user_id IN ($3,$4)`,[other.team,other.revision,uid(1),uid(2)]);
 const profilesBefore=await q(f,`SELECT user_id,alias,eligible,eligibility_version FROM ${ns}.spring_profiles ORDER BY user_id`);
 const confirmationsBefore=await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`);
 const outcome=await f.action(1,'disband',oldPayload);
 assert.equal(outcome.own,null);
 for(const n of [1,2,3,4,5]){
  assert.equal((await f.lobby(n)).own,null);
  assert.equal((await review(f,n)).state,'no_team');
 }
 assert.equal((await q(f,`SELECT dissolved_at FROM ${ns}.spring_teams WHERE id=$1`,[oldTeam]))[0].dissolved_at!=null,true);
 assert.equal((await q(f,`SELECT count(*)::int n FROM ${ns}.spring_members WHERE team_id=$1`,[oldTeam]))[0].n,0);
 const requests=await q(f,`SELECT id,action FROM ${ns}.spring_join_requests WHERE team_id=$1 ORDER BY id`,[oldTeam]);
 assert.equal(requests.find(r=>r.id===pending).action,'cancelled');
 for(const id of accepted)assert.equal(requests.find(r=>r.id===id).action,'accepted');
 const abandoned=await q(f,`SELECT action FROM ${ns}.spring_join_requests WHERE team_id=$1 AND user_id IN ($2,$3)`,[other.team,uid(1),uid(2)]);
 assert.equal(abandoned.length,2);assert.ok(abandoned.every(r=>r.action==='cancelled'));
 assert.deepEqual(await q(f,`SELECT user_id,alias,eligible,eligibility_version FROM ${ns}.spring_profiles ORDER BY user_id`),profilesBefore);
 assert.deepEqual(await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`),confirmationsBefore);
 assert.equal((await f.lobby(7)).teams.some(t=>t.name==='合成可重建队'),false);
 assert.ok((await f.lobby(7)).free_players.some(p=>p.alias===fields(2).alias));
 await assert.rejects(f.action(6,'request',{team:oldTeam,revision:current.revision}));
 await assert.rejects(submit(f,1,ready));
 await create(f,1,'合成可重建队');
 const recreated=(await f.lobby(1)).own;
 assert.notEqual(recreated.team,oldTeam);
 await assert.rejects(f.action(1,'disband',oldPayload));
 await assert.rejects(recruit(f,1,current));
 await assert.rejects(f.action(1,'accept',{request:pending}));
 const newCaptain=await review(f,1);assert.notEqual(newCaptain.membership_id,before[1].membership_id);
 await assert.rejects(confirm(f,1,before[1]));
 assert.equal((await review(f,1)).confirmed_at==null,true);
 await join(f,1,2);
 const newMember=await review(f,2);assert.notEqual(newMember.membership_id,before[2].membership_id);
 assert.equal(newMember.confirmed_at==null,true);
 await assert.rejects(f.action(2,'leave',{team:oldTeam,membership_id:before[2].membership_id}));
 await assert.rejects(f.action(2,'leave',{team:recreated.team,membership_id:before[2].membership_id}));
 await assert.rejects(confirm(f,2,before[2]));
 await f.action(2,'leave',{team:recreated.team,membership_id:newMember.membership_id});
 assert.equal((await review(f,2)).state,'no_team');
 await request(f,2,(await f.lobby(7)).own);
 assert.equal((await f.lobby(7)).requests.filter(r=>r.alias===fields(2).alias).length,1);
}finally{await f.db.close();}});

test('accepted teams cannot be dissolved and disband never grants table access or anonymous mutation',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6]);
 await create(f,1,'合成已报名队');
 for(const n of [2,3,4,5])await join(f,1,n);
 for(const n of [1,2,3,4,5])await confirm(f,n,await review(f,n));
 const acceptedReview=await review(f,1),prior=payload((await f.lobby(1)).own);
 assert.equal(await submit(f,1,acceptedReview),1);
 await assert.rejects(f.action(1,'disband',prior));
 assert.equal((await review(f,1)).state,'accepted');
 assert.equal((await review(f,2)).state,'accepted');
 assert.equal((await f.lobby(1)).own.disband_revision==null,true);
 assert.equal((await q(f,`SELECT dissolved_at FROM ${ns}.spring_teams WHERE id=$1`,[prior.team]))[0].dissolved_at,null);
 assert.equal((await q(f,`SELECT count(*)::int n FROM ${ns}.accepted_members WHERE team_id=$1`,[prior.team]))[0].n,5);
 await assert.rejects(f.run('anon',uid(1),'SELECT public.pkc_spring_team_action_v2($1,$2) v',['disband',JSON.stringify(prior)]));
 await assert.rejects(f.auth(1,`SELECT dissolved_at v FROM ${ns}.spring_teams WHERE id=$1`,[prior.team]));
 await assert.rejects(f.auth(1,`UPDATE ${ns}.spring_teams SET dissolved_at=clock_timestamp() WHERE id=$1 RETURNING id v`,[prior.team]));
 await assert.rejects(f.auth(1,`DELETE FROM ${ns}.spring_members WHERE team_id=$1 RETURNING user_id v`,[prior.team]));
}finally{await f.db.close();}});

test('rollback disables disband without resurrecting tombstones',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3]);
 await create(f,1,'旧队伍');
 const prior=payload((await f.lobby(1)).own);
 await f.action(1,'disband',prior);
 await create(f,2,'仍有队伍');
 const next=payload((await f.lobby(2)).own);
 await f.db.exec(await readFile(new URL('spring-team-disband-rollback-20261229.sql',import.meta.url),'utf8'));
 await assert.rejects(f.action(2,'disband',next));
 assert.ok(!(await f.lobby(3)).teams.some(t=>t.name==='旧队伍'));
 await f.close();
 assert.ok(!(await f.lobby(3)).teams.some(t=>t.name==='旧队伍'));
 assert.equal((await q(f,`SELECT dissolved_at FROM ${ns}.spring_teams WHERE id=$1`,[prior.team]))[0].dissolved_at!=null,true);
}finally{await f.db.close();}});
