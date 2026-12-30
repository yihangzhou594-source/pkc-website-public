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
 const qualificationFence=await readFile(new URL('spring-qualification-fence-20261229.sql',import.meta.url),'utf8');await db.exec(qualificationFence);await db.exec(qualificationFence);
 const modeGate=await readFile(new URL('spring-qualification-mode-gate-20261229.sql',import.meta.url),'utf8');await db.exec(modeGate);await db.exec(modeGate);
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

const own=async(f,n)=>(await f.lobby(n)).own;
const managed=async(f,n)=>{const o=await own(f,n);assert.ok(o?.management_revision,'fresh roster CAS expected');return o;};
const managementPayload=(o,extra={})=>({team:o.team,revision:o.revision,roster_revision:o.management_revision,confirm:true,...extra});
const target=async(f,c,n)=>{const o=await managed(f,c);const member=o.management_members?.find(x=>x.alias===fields(n).alias);assert.ok(member?.membership_id,'current target membership');return managementPayload(o,{membership_id:member.membership_id});};
const offer=async(f,c,n)=>{await f.action(c,'transfer_offer',await target(f,c,n));const sender=await managed(f,c),recipient=await managed(f,n);assert.equal(sender.management_transfer.direction,'outgoing');assert.equal(recipient.management_transfer.direction,'incoming');assert.equal(sender.management_transfer.status,'pending');assert.equal(recipient.management_transfer.status,'pending');assert.ok(sender.management_transfer.request);assert.equal(sender.management_transfer.request,recipient.management_transfer.request);return {sender,recipient};};
const respond=(f,n,name,o)=>f.action(n,name,managementPayload(o,{request:o.management_transfer.request}));
const contacts=(f,n)=>f.auth(n,'SELECT public.pkc_spring_team_contacts_v2() v');
const membershipRows=(f,team)=>q(f,`SELECT user_id,membership_id FROM ${ns}.spring_members WHERE team_id=$1 ORDER BY user_id`,[team]);

test('remove only a current other member of own draft with fresh CAS; retain audit and release qualification',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5]);await create(f,1,'合成管理队');await create(f,4,'合成外队');await join(f,1,2);await join(f,4,5);
 const previous=await review(f,2);await confirm(f,2,previous);
 const o=await managed(f,1),remove=await target(f,1,2),other=await own(f,4);
 assert.equal(o.management_members.some(x=>x.alias===fields(1).alias),false);
 assert.ok(!((await own(f,2)).management_members||[]).length);
 assert.ok(!JSON.stringify(await f.lobby(3)).includes(remove.membership_id));
 await assert.rejects(f.action(2,'remove',remove));
 await assert.rejects(f.action(4,'remove',remove));
 await assert.rejects(f.action(1,'remove',{...remove,confirm:false}));
 await assert.rejects(f.action(1,'remove',{...remove,roster_revision:'stale'}));
 await assert.rejects(f.action(1,'remove',{...remove,revision:o.revision-1}));
 await assert.rejects(f.action(1,'remove',{...remove,membership_id:(await review(f,1)).membership_id}));
 await assert.rejects(f.action(1,'remove',{...remove,membership_id:(await review(f,5)).membership_id}));
 // Realistically stale legacy outbound application: it must not surface after release.
 await f.db.query(`INSERT INTO ${ns}.spring_join_requests(team_id,user_id,eligibility_version,team_revision) SELECT $1,user_id,eligibility_version,$2 FROM ${ns}.spring_profiles WHERE user_id=$3`,[other.team,other.revision,uid(2)]);
 const profiles=await q(f,`SELECT user_id,alias,eligible,eligibility_version FROM ${ns}.spring_profiles ORDER BY user_id`);
 const proofs=await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`);
 const acceptedRequests=await q(f,`SELECT id,action FROM ${ns}.spring_join_requests WHERE action='accepted' ORDER BY id`);
 await f.action(1,'remove',await target(f,1,2));
 assert.equal((await f.lobby(2)).own,null);assert.equal((await review(f,2)).state,'no_team');
 assert.equal((await contacts(f,2)).members.length,0);assert.equal((await contacts(f,1)).members.length,1);
 assert.deepEqual(await q(f,`SELECT user_id,alias,eligible,eligibility_version FROM ${ns}.spring_profiles ORDER BY user_id`),profiles);
 assert.deepEqual(await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`),proofs);
 assert.deepEqual(await q(f,`SELECT id,action FROM ${ns}.spring_join_requests WHERE action='accepted' ORDER BY id`),acceptedRequests);
 assert.equal((await q(f,`SELECT action FROM ${ns}.spring_join_requests WHERE team_id=$1 AND user_id=$2`,[other.team,uid(2)]))[0].action,'cancelled');
 await assert.rejects(f.action(1,'remove',remove));await join(f,1,2);
 assert.notEqual((await review(f,2)).membership_id,previous.membership_id);assert.equal((await review(f,2)).confirmed_at==null,true);
 await assert.rejects(f.action(1,'remove',{...await target(f,1,2),membership_id:previous.membership_id}));
 await assert.rejects(confirm(f,2,previous));
 const fresh=await target(f,1,2);await f.close();await assert.rejects(f.action(1,'remove',fresh));
 await f.open();await f.db.exec(`UPDATE ${ns}.season SET closes_at=clock_timestamp()-interval '1 second'`);await assert.rejects(f.action(1,'remove',fresh));
 assert.equal((await membershipRows(f,o.team)).length,2);
}finally{await f.db.close();}});

test('captain transfer requires recipient consent, excludes unrelated members, decline/cancel prevents reuse',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5]);await create(f,1,'合成转让队');await create(f,4,'合成第二队');await join(f,1,2);await join(f,1,3);await join(f,4,5);
 const p=await target(f,1,2);await assert.rejects(f.action(2,'transfer_offer',p));await assert.rejects(f.action(4,'transfer_offer',p));
 await assert.rejects(f.action(1,'transfer_offer',{...p,membership_id:(await review(f,1)).membership_id}));
 await assert.rejects(f.action(1,'transfer_offer',{...p,membership_id:(await review(f,5)).membership_id}));
 await assert.rejects(f.action(1,'transfer_offer',{...p,confirm:false}));
 const first=await offer(f,1,2);assert.equal((await own(f,1)).captain,true);assert.equal((await own(f,2)).captain,false);
 assert.ok(!(await own(f,3)).management_transfer);assert.ok(!(await own(f,5)).management_transfer);
 assert.ok(!JSON.stringify(await f.lobby(3)).includes(first.recipient.management_transfer.request));
 await assert.rejects(respond(f,3,'transfer_accept',first.recipient));await assert.rejects(respond(f,1,'transfer_accept',first.sender));
 await assert.rejects(respond(f,2,'transfer_cancel',first.recipient));await assert.rejects(respond(f,1,'transfer_decline',first.sender));
 await assert.rejects(f.action(2,'transfer_accept',managementPayload(first.recipient,{request:first.recipient.management_transfer.request,confirm:false})));
 await respond(f,2,'transfer_decline',first.recipient);assert.ok(!(await own(f,1)).management_transfer);await assert.rejects(respond(f,2,'transfer_accept',first.recipient));
 const second=await offer(f,1,2);assert.notEqual(second.sender.management_transfer.request,first.sender.management_transfer.request);
 await respond(f,1,'transfer_cancel',second.sender);assert.ok(!(await own(f,2)).management_transfer);await assert.rejects(respond(f,2,'transfer_accept',second.recipient));
 const third=await offer(f,1,2);await recruit(f,1,await own(f,1));await assert.rejects(respond(f,2,'transfer_accept',third.recipient));
 assert.ok(!(await own(f,2)).management_transfer,'team revision invalidates transfer');
 const fourth=await offer(f,1,2);const member=await review(f,2);await f.action(2,'leave',{team:fourth.recipient.team,membership_id:member.membership_id});
 await join(f,1,2);await assert.rejects(respond(f,2,'transfer_accept',fourth.recipient));assert.ok(!(await own(f,2)).management_transfer);
 const fifth=await offer(f,1,2);await f.action(1,'remove',await target(f,1,3));await assert.rejects(respond(f,2,'transfer_accept',fifth.recipient));
 assert.ok(!(await own(f,2)).management_transfer,'roster change invalidates transfer');
 const sixth=await offer(f,1,2);await f.action(1,'disband',payload(await own(f,1)));await assert.rejects(respond(f,2,'transfer_accept',sixth.recipient));
 assert.equal((await own(f,2)),null);
}finally{await f.db.close();}});

test('accepted transfer preserves memberships, proof and recruitment, switches authority to consenting successor',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4]);await create(f,1,'合成接任队');await join(f,1,2);await join(f,1,3);
 for(const n of [1,2,3])await confirm(f,n,await review(f,n));
 const before=await managed(f,1);const members=await membershipRows(f,before.team);const proofs=await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`);
 const o=await offer(f,1,2);await respond(f,2,'transfer_accept',o.recipient);
 const captain=await own(f,2),member=await own(f,1);assert.equal(captain.captain,true);assert.equal(member.captain,false);assert.equal(captain.team,before.team);
 assert.ok(captain.revision>before.revision);assert.deepEqual(captain.lanes,before.lanes);
 assert.deepEqual(await membershipRows(f,before.team),members);assert.deepEqual(await q(f,`SELECT * FROM ${ns}.attendance_confirmations ORDER BY membership_id`),proofs);
 assert.equal((await contacts(f,2)).role,'captain');assert.equal((await contacts(f,1)).role,'member');
 assert.equal((await review(f,2)).role,'captain');assert.equal((await review(f,1)).role,'member');
 assert.ok(!((await own(f,1)).management_members||[]).length);assert.ok(!(await own(f,2)).management_transfer);
 await assert.rejects(respond(f,2,'transfer_accept',o.recipient));await assert.rejects(f.action(1,'remove',managementPayload(captain,{membership_id:(await review(f,3)).membership_id})));
 await recruit(f,2,captain);await f.action(2,'remove',await target(f,2,3));assert.equal(await own(f,3),null);
}finally{await f.db.close();}});

test('transfer invalidates when qualification changes; closed/expired/accepted locks remain and rollback keeps disband',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6]);await create(f,1,'合成锁队');for(const n of [2,3,4,5])await join(f,1,n);
 const pending=await offer(f,1,2);await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=false,eligibility_version=eligibility_version+1 WHERE user_id=$1`,[uid(2)]);
 await assert.rejects(respond(f,2,'transfer_accept',pending.recipient));await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=true WHERE user_id=$1`,[uid(2)]);
 await assert.rejects(respond(f,2,'transfer_accept',pending.recipient),'restored eligibility still changes version');
 const p=await offer(f,1,2);await f.close();await assert.rejects(respond(f,2,'transfer_accept',p.recipient));await assert.rejects(f.action(1,'transfer_offer',managementPayload(p.sender,{membership_id:(await review(f,3)).membership_id})));
 await f.open();for(const n of [1,2,3,4,5])await confirm(f,n,await review(f,n));
 const final=await offer(f,1,2);const locked=await target(f,1,3);const ready=await review(f,1);assert.equal(ready.state,'ready');assert.equal(await submit(f,1,ready),1);
 await assert.rejects(respond(f,2,'transfer_accept',final.recipient));await assert.rejects(f.action(1,'remove',locked));
 assert.ok(!(await own(f,1)).management_transfer);assert.equal((await review(f,1)).state,'accepted');assert.equal((await review(f,2)).state,'accepted');
 await assert.rejects(f.run('anon',uid(1),'SELECT public.pkc_spring_team_action_v2($1,$2) v',['remove',JSON.stringify(locked)]));
 await assert.rejects(f.auth(1,`UPDATE ${ns}.spring_teams SET captain_id=$1 WHERE id=$2 RETURNING id v`,[uid(2),locked.team]));
 await assert.rejects(f.auth(1,`SELECT id v FROM ${ns}.spring_captain_transfers`));
 await create(f,6,'回退草稿');const rollbackDraft=await managed(f,6);await f.db.exec(await readFile(new URL('spring-team-management-rollback-20261229.sql',import.meta.url),'utf8'));
 assert.ok(!(await own(f,6)).management_revision);await assert.rejects(f.action(6,'transfer_offer',managementPayload(rollbackDraft,{membership_id:(await review(f,6)).membership_id})));
 await f.action(6,'disband',payload(await own(f,6)));assert.equal(await own(f,6),null);
 assert.equal((await review(f,1)).state,'accepted');
}finally{await f.db.close();}});
test('revoked synthetic qualification cannot recruit, expose contacts, confirm or submit against real intake',async()=>{const f=await fixture();try{
 await f.open();await f.approve(1);await f.approve(6);await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=true`);
 async function synthetic(n){await f.auth(n,'SELECT public.pkc_spring_apply_v2(0,$1,$2,$3,true,true) v',[JSON.stringify(fields(n)),'synthetic-pics-v1','synthetic-card-v1']);const item=(await f.queue(9)).find(x=>x.alias===fields(n).alias);assert(item);await f.auth(9,'SELECT public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',[item.id,item.version,'synthetic evidence','']);}
 for(let n=2;n<=5;n++)await synthetic(n);
 await create(f,1,'合成真实队');for(let n=2;n<=5;n++)await join(f,1,n);
 for(let n=1;n<=5;n++)await confirm(f,n,await review(f,n));const ready=await review(f,1);assert.equal(ready.state,'ready');
 await synthetic(7);await create(f,7,'合成测试队');assert.equal((await f.lobby(6)).teams.some(x=>x.contact===fields(7).wechat),true);
 await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=false`);
 assert.equal((await f.auth(2,'SELECT public.pkc_spring_application_v2() v')).state,'returned');
 await assert.rejects(f.lobby(2),/qualification_required/);
 await assert.rejects(f.action(7,'recruit',{team:(await review(f,7)).team_id,revision:2,lanes:['中路']}));
 assert.equal((await f.lobby(6)).teams.some(x=>x.contact===fields(7).wechat),false);
 assert.equal((await review(f,1)).state,'pending');await assert.rejects(confirm(f,2,await review(f,2)));await assert.rejects(submit(f,1,ready));
 assert.equal((await contacts(f,1)).members.length,1);assert.equal((await contacts(f,2)).members.length,0);
 await f.apply(2,1);await f.card(2,2,'decision');const real=(await f.queue(9)).find(x=>x.alias===fields(2).alias);await f.auth(9,'SELECT public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',[real.id,real.version,'fixture','']);
 assert.equal((await f.auth(2,'SELECT public.pkc_spring_application_v2() v')).state,'approved');assert.equal((await review(f,2)).confirmed_at,null);
 assert.equal((await contacts(f,1)).members.length,2);
}finally{await f.db.close();}});
test('current proof fence rejects stale consent and forged eligible flag, with no direct public lookup',async()=>{const f=await fixture();try{
 await f.open();await f.apply(1);await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET pics_version='fixture-pics-new'`);
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'returned');
 await f.db.query(`UPDATE ${ns}.spring_application SET state='approved' WHERE user_id=$1`,[uid(1)]);
 await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=true WHERE user_id=$1`,[uid(1)]);
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'returned');
 await assert.rejects(f.lobby(1),/qualification_required/);await assert.rejects(f.action(1,'create',{name:'Not allowed'}));
 await assert.rejects(f.auth(1,`SELECT ${ns}.spring_current_qualified($1) v`,[uid(2)]));
 await assert.rejects(f.run('anon',uid(1),`SELECT ${ns}.spring_current_qualified($1) v`,[uid(2)]));
 // Even the application's current privacy version alone cannot substitute for the actual card decision.
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET pics_version='fixture-pics'`);
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'returned');
}finally{await f.db.close();}});
test('real intake gate disabled closes public opening and blocks new attendance/final acceptance without losing verified or accepted history',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6,7,8]);await create(f,1,'真实关闭队');for(const n of [2,3,4,5])await join(f,1,n);for(let n=1;n<=5;n++)await confirm(f,n,await review(f,n));const ready=await review(f,1);assert.equal(ready.state,'ready');
 await create(f,6,'待确认组');await join(f,6,7);const pending=await review(f,7);
 const publicState=()=>f.auth(1,'SELECT public.pkc_event_public_v1() v');assert.equal((await publicState()).registration_open,true);
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET enabled=false`);
 assert.equal((await publicState()).registration_open,false);assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'approved');assert.equal((await review(f,1)).state,'closed');assert.equal((await review(f,7)).can_confirm,false);
 assert.equal((await contacts(f,1)).members.length,5);await assert.rejects(confirm(f,7,pending));await assert.rejects(submit(f,1,ready));
 // Synthetic mode does not reopen real-mode acceptance, even if it independently opens the test registration gate.
 await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=true`);assert.equal((await review(f,7)).can_confirm,false);await assert.rejects(confirm(f,7,pending));await assert.rejects(submit(f,1,ready));
 await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=false;UPDATE ${ns}.spring_intake_gate SET enabled=true`);
 assert.equal((await publicState()).registration_open,true);assert.equal((await review(f,1)).state,'ready');assert.equal(await submit(f,1,await review(f,1)),1);await confirm(f,7,await review(f,7));
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET enabled=false`);assert.equal((await review(f,1)).state,'accepted');assert.equal((await contacts(f,1)).members.length,5);assert.equal(await submit(f,1,ready),1,'exact already-accepted retry remains visible');
}finally{await f.db.close();}});
test('synthetic mode temporarily closed preserves verified read-only state but revoked mode requires reapplication',async()=>{const f=await fixture();try{
 await f.open();await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=true`);
 await f.auth(1,'SELECT public.pkc_spring_apply_v2(0,$1,$2,$3,true,true) v',[JSON.stringify(fields(1)),'synthetic-pics-v1','synthetic-card-v1']);const item=(await f.queue(9))[0];await f.auth(9,'SELECT public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',[item.id,item.version,'synthetic evidence','']);await create(f,1,'Synthetic closure team');
 await f.close();assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'approved');assert.equal((await review(f,1)).state,'closed');assert.equal((await contacts(f,1)).members.length,1);assert.equal((await review(f,1)).can_confirm,false);
 await f.db.exec(`UPDATE ${ns}.control_auth SET synthetic_prereg=false`);assert.equal((await f.auth(1,'SELECT public.pkc_spring_application_v2() v')).state,'returned');assert.equal((await contacts(f,1)).members.length,0);
}finally{await f.db.close();}});
