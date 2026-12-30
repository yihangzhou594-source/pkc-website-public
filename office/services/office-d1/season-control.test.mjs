import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import path from 'node:path';

// Local disposable PostgreSQL only. Never accepts DATABASE_URL or a hosted endpoint.
const root=process.env.PKC_PG_TEST_ROOT;
if(!root||!path.isAbsolute(root)) throw Error('Provide the synthetic PostgreSQL test directory');
const {Client}=createRequire(import.meta.url)(path.join(root,'node_modules/pg'));
const options={host:'127.0.0.1',port:58472,user:'synthetic',database:'postgres',
  password:(await readFile(path.join(root,'synthetic-test.pw'),'utf8')).trim()};
const db=new Client(options);
await db.connect();
const database='pkc_fixture_'+randomBytes(6).toString('hex');
const key=randomBytes(32).toString('hex');
const digest=createHash('sha256').update(key).digest('hex');
const uid=n=>'00000000-1111-4222-8333-'+String(n).padStart(12,'0');
const sql=name=>readFile(new URL(name,import.meta.url),'utf8');
const clients=[];
async function connect(){
 const c=new Client({...options,database});
 await c.connect();clients.push(c);return c;
}
const check=async(c,q,args=[])=> (await c.query(q,args)).rows[0]?.v;
const ctl=async(c,cmd,params={},bridge=key)=>{
 await c.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-pkc-control':bridge})]);
 return check(c,'select public.pkc_event_control_v1($1,$2) v',[cmd,params]);
};
const save=(c,revision,body={})=>ctl(c,'save',{
 actor:'chair-1',request_id:crypto.randomUUID(),revision,capacity:20,
 closes_at:'2027-01-24T12:00:00+08:00',announcement:'',rules:'preview',
 archived:false,schedule_public:false,registration_enabled:false,...body});
const actor=async(c,n,anon=false)=>{
 await c.query('set role authenticated');
 await c.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:uid(n),role:'authenticated',is_anonymous:anon})]);
};
const team=n=>uid(9000+n);
const review=c=>check(c,'select public.pkc_spring_review_v2() v');
const submit=(c,n,r,confirmed=true)=>check(c,'select public.pkc_spring_submit_v2($1,$3,$2) v',[team(n),confirmed,r]);
try{
 for(const name of ['authenticated','anon','service_role']){
   if(!await check(db,'select exists(select from pg_roles where rolname=$1) v',[name]))await db.query('create role '+name);
 }
 await db.query('create database '+database);
 const admin=await connect(),client=await connect(),second=await connect();
 await admin.query(`create schema auth;
 create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
 create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
 grant usage on schema auth to authenticated;
 create table public.site_accounts(user_id uuid primary key,nickname text not null);
 create table public.teams(id uuid primary key,name text not null,captain_id uuid not null);
 create table public.team_members(team_id uuid,user_id uuid,primary key(team_id,user_id));`);
 await admin.query(await sql('registration-ledger-main.sql'));
 await admin.query(await sql('season-control.sql'));
 await admin.query(await sql('spring-preregistration.sql'));
 await admin.query(await sql('spring-card-authority.sql'));
 await admin.query(await sql('spring-recruitment.sql'));
 await admin.query("insert into pkc_oa_enrollment.control_auth(singleton,key_hash) values(true,$1)",[digest]);
 await client.query('set role anon');
 await assert.rejects(ctl(client,'read',{},'x'.repeat(64)));
 await assert.rejects(review(client));
 const original=await ctl(client,'read');
 assert.equal(original.registration_enabled,false);
 assert.equal(original.capacity,20);
 assert.equal(original.revision,1);
 assert.equal(original.team_ids.length,0);
 await assert.rejects(save(client,1,{registration_enabled:true}));
 await assert.rejects(save(client,1,{rules:'published'}));
 await assert.rejects(save(client,1,{capacity:21}));
 let state=await save(client,1,{announcement:'夏季训练暂停',capacity:19});
 assert.equal(state.revision,2);
 await assert.rejects(save(client,1));
 assert.equal((await check(client,'select public.pkc_event_public_v1() v')).team_ids,undefined);
 assert.equal(await check(admin,'select count(*)::int v from pkc_oa_enrollment.control_audit'),1);
 await actor(client,10,true);await assert.rejects(review(client));
 await actor(client,10,'false');await assert.rejects(review(client));
 await actor(client,10);await assert.rejects(client.query('select public.pkc_2027_submit_team_registration($1,true)',[team(1)]));
 await assert.rejects(client.query('select pkc_oa_enrollment.confirm_owned_team($1,true)',[team(1)]));
 await assert.rejects(client.query('select * from pkc_oa_enrollment.control_auth'));
 for(let n=1;n<=24;n++){
   await admin.query('insert into teams values($1,$2,$3)',[team(n),'青龙'+n,uid(n*10)]);
   const size=n===1?6:n===23?4:n===24?7:5;
   for(let j=0;j<size;j++){
     await admin.query('insert into site_accounts values($1,$2)',[uid(n*10+j),'选手'+(n*10+j)]);
     await admin.query('insert into team_members values($1,$2)',[team(n),uid(n*10+j)]);
   }
 }
 const ns='pkc_oa_enrollment';
 const consent=(c,v,agree=true)=>check(c,'select public.pkc_spring_confirm_v2($1,$2,$3) v',[v.membership_id,v.version,agree]);
 assert.equal((await review(client)).state,'no_team');
 const size=n=>n===1?6:n===23?4:n===24?7:5;
 for(let n=1;n<=24;n++){
  for(let j=0;j<size(n);j++)await admin.query(`insert into ${ns}.spring_profiles(user_id,alias,eligible) values($1,$2,true)`,[uid(n*10+j),'选手'+(n*10+j)]);
  await admin.query(`insert into ${ns}.spring_teams values($1,$2,$3)`,[team(n),'青龙'+n,uid(n*10)]);
  for(let j=0;j<size(n);j++)await admin.query(`insert into ${ns}.spring_members(user_id,team_id) values($1,$2)`,[uid(n*10+j),team(n)]);
 }
 const closed=await review(client);
 assert.equal(closed.state,'closed');assert.equal(closed.can_confirm,false);
 await assert.rejects(consent(client,closed));
 await assert.rejects(submit(client,1,'a'.repeat(64)));
 await admin.query(`update ${ns}.control_auth set intake_ready=true`);
 state=await save(client,2,{registration_enabled:true});
 assert.equal(state.registration_open,true);
 await admin.query(`update ${ns}.control_auth set synthetic_prereg=true`);
 await admin.query(`insert into ${ns}.spring_reviewers(user_id,enabled,authority_reference) values($1,true,'synthetic authorization')`,[uid(701)]);
 const other=await connect();
 const applicant={name:'Demo Applicant',uid:'9990000001',from:'2026-09-01',to:'2028-05-31',alias:'预注册甲',
   english_alias:'',wechat:'demo_player',rank:'青铜',primary:'中路',secondary:'打野',heroes:[{name:'演练英雄',power:2500}]};
 const apply=(c,v,data=applicant,pics=true,card=true)=>check(c,'select public.pkc_spring_apply_v2($1,$2,$3,$4,$5,$6) v',
  [v,data,'synthetic-pics-v1','synthetic-card-v1',pics,card]);
 const lobby=c=>check(c,'select public.pkc_spring_lobby_v2() v');
 const action=(c,name,payload)=>check(c,'select public.pkc_spring_team_action_v2($1,$2) v',[name,payload]);
 const queue=c=>check(c,'select public.pkc_spring_review_queue_v2() v');
 const decide=(c,item)=>check(c,'select public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',
  [item.id,item.version,'Synthetic card evidence',null]);
 await actor(client,701);await actor(second,702);await actor(other,703);
 await assert.rejects(lobby(second));
 await assert.rejects(queue(second));
 await assert.rejects(apply(second,0,applicant,false,true));
 await assert.rejects(apply(second,0,{...applicant,uid:'00001'}));
 await assert.rejects(apply(second,0,{...applicant,evidence_id:team(99)}));
 let first=(await apply(second,0));
 assert.equal(first.state,'pending');
 const old=(await queue(client))[0];
 first=await apply(second,first.version,{...applicant,alias:'预注册改名'});

 const bridge=await connect(),decisionId=crypto.randomUUID();
 await admin.query(`insert into ${ns}.spring_card_authority values(true,true,$1,'synthetic-pics-v1','synthetic-card-v1','2027-04-06T00:00:00+08:00')`,[digest]);
 await bridge.query('set role anon');
 const card=(subject,version,id,result,action='decision')=>check(bridge,'select public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',
  [action,subject,version,'synthetic-pics-v1','synthetic-card-v1',id,result]);
 await assert.rejects(card(uid(702),2,decisionId,'approved'));
 await bridge.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-pkc-card-authority':key})]);
 assert.equal((await card(uid(702),1,decisionId,'approved')).outcome,'stale');
 assert.equal((await card(uid(702),2,decisionId,'approved','proof')).available,true);
 assert.equal((await card(uid(702),2,decisionId,'approved')).outcome,'applied');
 assert.equal((await card(uid(702),2,decisionId,'approved')).outcome,'applied');
 assert.equal((await card(uid(702),2,decisionId,'returned')).outcome,'conflict');
 assert.equal(await check(admin,`select eligible v from ${ns}.spring_profiles where user_id=$1`,[uid(702)]),false);
 assert.equal(await check(admin,`select count(*)::int v from ${ns}.accepted_teams`),0);
 await admin.query(`update ${ns}.spring_card_authority set closes_at=clock_timestamp()-interval '1 second'`);
 assert.equal((await card(uid(702),2,crypto.randomUUID(),'approved')).outcome,'closed');

 await assert.rejects(decide(client,old));
 await apply(other,0,{...applicant,alias:'预注册乙'});

 // Route the real service adapter to this disposable database, not the internet.
 await admin.query(`update ${ns}.spring_card_authority set closes_at='2027-04-06T00:00:00+08:00'`);
 const {createTestDb}=await import('./test-db.mjs');
 const {deliverCardResults}=await import('./card-result-delivery.mjs');
 const {default:authorityWorker}=await import('./spring-card-authority-worker.mjs');
 const d1=await createTestDb(),localTime=new Date().toISOString(),caseId=crypto.randomUUID(),itemId=crypto.randomUUID();
 d1.native.prepare('INSERT INTO oa_card_scope VALUES(1,?,?,?,?)').run('2027-spring','2027-04-06T00:00:00.000Z','synthetic-pics-v1','synthetic-card-v1');
 d1.native.prepare(`insert into oa_card_file(id,object_key,expires_at,state,status_at,next_clear_at)
    values(?,?,?,'ready',?,?)`).run(caseId,'fixture-only',localTime,localTime,localTime);
 d1.native.prepare(`insert into oa_card_result_outbox(decision_id,case_id,applicant,application_version,pics_version,card_version,result,next_at,created_at,updated_at)
  values(?,?,?,?,?,?,'returned',?,?,?)`).run(itemId,caseId,uid(703),1,'synthetic-pics-v1','synthetic-card-v1',localTime,localTime,localTime);
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(address,input)=>{
  assert.equal(address,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_spring_card_authority_v1');
  assert.equal(input.headers['x-pkc-card-authority'],key);
  const data=JSON.parse(input.body);
  const v=await check(bridge,'select public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',
   [data.p_action,data.p_subject,data.p_version,data.p_pics,data.p_card,data.p_decision,data.p_result]);
  return Response.json(v);
 };
 try{
  const result=await deliverCardResults({DB:d1,OA_CARD_RESULT_DELIVERY_ENABLED:'1',
   CARD_AUTHORITY:{fetch:(address,input)=>authorityWorker.fetch(new Request(address,input),{
    OA_CARD_AUTHORITY_ENABLED:'1',OA_CARD_AUTHORITY_KEY:key,OA_MAIN_PUBLIC_KEY:'synthetic-only'})}},()=>localTime);
  assert.equal(result.sent,1);
  assert.equal(await check(admin,`select result v from ${ns}.spring_card_identity_result where decision_id=$1`,[itemId]),'returned');
  assert.equal(await check(admin,`select state v from ${ns}.spring_application where user_id=$1`,[uid(703)]),'pending');
  assert.equal(await check(admin,`select eligible v from ${ns}.spring_profiles where user_id=$1`,[uid(703)]),false);
 }finally{globalThis.fetch=originalFetch;d1.native.close();}

 const items=await queue(client);
 assert.equal(items.length,2);
 assert(!JSON.stringify(items).includes(applicant.uid));
 const [winner,duplicate]=await Promise.allSettled([decide(client,items.find(item=>item.alias==='预注册改名')),
  (async()=>{const reviewer=await connect();await actor(reviewer,701);return decide(reviewer,items.find(item=>item.alias==='预注册乙'));})()]);
 assert.equal([winner,duplicate].filter(result=>result.status==='fulfilled').length,1);
 for(const [connection,id,alias] of [[second,702,'预注册改名'],[other,703,'预注册乙']]){
  const candidate=(await queue(client)).find(item=>item.alias===alias);
  if(candidate){
   const status=await check(connection,'select public.pkc_spring_application_v2() v');
   await apply(connection,status.version,{...applicant,alias,uid:'9990000'+id});
   await decide(client,(await queue(client)).find(item=>item.alias===alias));
  }
 }
 await admin.query(`update ${ns}.spring_reviewers set enabled=false where user_id=$1`,[uid(701)]);
 await assert.rejects(queue(client));
 await actor(client,704);
 await apply(client,0,{...applicant,alias:'预注册丙',uid:'9990000704'});
 await admin.query(`update ${ns}.spring_reviewers set enabled=true where user_id=$1`,[uid(701)]);
 const reviewer=await connect();await actor(reviewer,701);
 await decide(reviewer,(await queue(reviewer))[0]);
 const alpha=await action(second,'create',{name:'新季甲'});
 await action(second,'recruit',{revision:alpha.own.revision,lanes:['对抗路','中路','游走','打野','发育路']});
 const beta=await action(other,'create',{name:'新季乙'});
 await action(other,'recruit',{revision:beta.own.revision,lanes:['发育路']});
 let hall=await lobby(client);
 assert(hall.teams.find(t=>t.name==='新季甲').contact);
 assert.equal((await lobby(second)).free_players[0].primary,'中路');
 for(const t of hall.teams.filter(t=>t.name.startsWith('新季')))await action(client,'request',{team:t.team,revision:t.revision});
 const reqA=(await lobby(second)).requests[0],reqB=(await lobby(other)).requests[0];
 await assert.rejects(action(second,'accept',{request:reqB.request}));
 const admissions=await Promise.allSettled([action(second,'accept',{request:reqA.request}),action(other,'accept',{request:reqB.request})]);
 assert.equal(admissions.filter(result=>result.status==='fulfilled').length,1);
 hall=await lobby(client);
 assert(hall.own);
 assert.deepEqual(hall.free_players,[]);
 assert(hall.teams.every(row=>Object.keys(row).length===1&&row.name));
 assert.equal(await check(admin,`select count(*)::int v from ${ns}.accepted_teams`),0);
 await actor(client,10);
 const capView=await review(client);
 assert.equal(capView.members.length,6);
 assert(!JSON.stringify(capView.members).includes(uid(11)));
 await actor(second,11);
 const memberView=await review(second);
 assert.equal(memberView.members,null);
 await assert.rejects(consent(second,capView));
 await assert.rejects(consent(client,{...capView,version:'obsolete'}));
 await assert.rejects(consent(client,capView,false));
 await consent(client,capView);
 const firstStamp=(await review(client)).confirmed_at;
 assert.equal((await consent(client,capView)).confirmed_at,firstStamp);
 assert.equal((await review(client)).members.filter(m=>m.confirmed).length,1);
 for(let j=1;j<6;j++){await actor(second,10+j);await consent(second,await review(second));}
 const beforeRejoin=(await review(client)).revision;
 assert(beforeRejoin);
 const oldMember=(await review(second)).membership_id;
 await admin.query(`delete from ${ns}.spring_members where user_id=$1`,[uid(15)]);
 await admin.query(`insert into ${ns}.spring_members(user_id,team_id) values($1,$2)`,[uid(15),team(1)]);
 assert.notEqual((await review(second)).membership_id,oldMember);
 await assert.rejects(consent(second,{...memberView,membership_id:oldMember}));
 assert.equal((await review(client)).state,'pending');
 await assert.rejects(submit(client,1,beforeRejoin));
 await consent(second,await review(second));
 await admin.query(`update ${ns}.spring_profiles set eligibility_version=2 where user_id=$1`,[uid(15)]);
 assert.equal((await review(client)).state,'pending');
 await consent(second,await review(second));
 const revision=(await review(client)).revision;
 await assert.rejects(submit(second,1,revision));
 await actor(second,10);
 assert.deepEqual(await Promise.all([submit(client,1,revision),submit(second,1,revision)]),[1,1]);
 await admin.query(`update ${ns}.spring_teams set name='仅作用于活表' where id=$1`,[team(1)]);
 assert.equal(await submit(second,1,revision),1);
 assert.equal((await review(second)).team_name,'青龙1');
 await actor(second,11);
 assert.equal((await check(second,'select public.pkc_oa_registration_identity_v1() v')).role,'member');
 const fill=async n=>{
  for(let j=0;j<size(n);j++){await actor(client,n*10+j);await consent(client,await review(client));}
  await actor(client,n*10);
  return (await review(client)).revision;
 };
 // Exercise the real-mode code with synthetic identities and fake policy versions.
 const realApplicant=await connect(),realOther=await connect();
 await actor(realApplicant,751);await actor(realOther,752);
 const realFields={...applicant,uid:'9990000751',alias:'合成正式模式'};
 const realApply=(c,v,data=realFields,pics='spring27-pics-test',terms='spring27-card-test',agree=true)=>
  check(c,'select public.pkc_spring_apply_v2($1,$2,$3,$4,$5,true) v',[v,data,pics,terms,agree]);
 await assert.rejects(realApply(realApplicant,0));
 await admin.query('update pkc_oa_enrollment.control_auth set synthetic_prereg=false');
 await admin.query("insert into pkc_oa_enrollment.spring_intake_gate values(true,false,'spring27-pics-test','spring27-card-test','2027-01-25',null)");
 await assert.rejects(realApply(realApplicant,0));
 await admin.query('update pkc_oa_enrollment.spring_intake_gate set enabled=true');
 await assert.rejects(realApply(realApplicant,0,realFields,'wrong','spring27-card-test'));
 await assert.rejects(realApply(realApplicant,0,realFields,'spring27-pics-test','spring27-card-test',false));
 await assert.rejects(apply(realApplicant,0));
 const realApplication=await realApply(realApplicant,0);
 assert.equal(realApplication.real_intake,true);
 assert.equal(realApplication.state,'pending');
 await assert.rejects(lobby(realApplicant));
 const realReview=(await queue(reviewer)).find(row=>row.alias==='合成正式模式');
 const realDecision=(caller,rank,item=realReview)=>check(caller,'select public.pkc_spring_decide_v2($1,$2,true,$3,$4) v',
  [item.id,item.version,'client-identity-must-not-be-used',rank]);
 await assert.rejects(realDecision(realOther,null));
 await assert.rejects(realDecision(reviewer,null));
 await admin.query("update pkc_oa_enrollment.spring_card_authority set pics_version='spring27-pics-test',card_version='spring27-card-test'");
 const realCard=(subject,version,decision,result,kind='decision')=>check(bridge,
  'select public.pkc_spring_card_authority_v1($1,$2,$3,$4,$5,$6,$7) v',
  [kind,subject,version,'spring27-pics-test','spring27-card-test',decision,result]);
 const proofId=crypto.randomUUID();
 assert.equal((await realCard(uid(751),1,proofId,'approved','proof')).available,true);
 assert.equal((await realCard(uid(751),2,proofId,'approved')).outcome,'stale');
 assert.equal((await realCard(uid(751),1,proofId,'approved')).outcome,'applied');
 await assert.rejects(realDecision(reviewer,null));
 await admin.query("update pkc_oa_enrollment.spring_intake_gate set competition_end=$1",[realFields.to]);
 // No rank or Saibao credential is required: low/no rank applicants are approved once identity proof and card result exist.
 assert.equal(await realDecision(reviewer,null),true);
 assert.equal(await check(admin,'select rank_evidence v from pkc_oa_enrollment.spring_review_log where applicant_id=$1',[uid(751)]),null);
 await admin.query('update pkc_oa_enrollment.spring_reviewers set enabled=false where user_id=$1',[uid(701)]);
 await admin.query('update pkc_oa_enrollment.spring_application set state=\'pending\' where user_id=$1',[uid(751)]);
 await assert.rejects(realDecision(reviewer,null));
 await admin.query('update pkc_oa_enrollment.spring_reviewers set enabled=true where user_id=$1',[uid(701)]);
 await admin.query('update pkc_oa_enrollment.spring_application set state=\'approved\' where user_id=$1',[uid(751)]);
 assert.equal(await check(admin,'select identity_evidence v from pkc_oa_enrollment.spring_review_log where applicant_id=$1',[uid(751)]),'card-decision:'+proofId);
 await action(realApplicant,'create',{name:'正式模式合成队'});
 assert.equal((await lobby(realApplicant)).own.name,'正式模式合成队');
 await realApply(realApplicant,1,{...realFields,alias:'合成补件'});
 assert.equal(await check(admin,'select count(*)::int v from pkc_oa_enrollment.spring_application_consent where applicant=$1',[uid(751)]),2);
 await assert.rejects(admin.query("update pkc_oa_enrollment.spring_intake_gate set pics_version='silent-change'"));
 await assert.rejects(admin.query('delete from pkc_oa_enrollment.spring_intake_gate'));
 await admin.query('update pkc_oa_enrollment.spring_intake_gate set enabled=false');
 await assert.rejects(realApply(realOther,0));
 assert.equal((await realCard(uid(751),2,proofId,'approved','proof')).available,false);
 assert.equal((await realCard(uid(751),1,proofId,'approved')).outcome,'applied');
 assert.equal((await realCard(uid(751),2,crypto.randomUUID(),'approved')).outcome,'closed');

 const revision2=await fill(2);
 await admin.query(`update ${ns}.season set closes_at=clock_timestamp()+interval '450 milliseconds'`);
 await admin.query('begin');await admin.query('select pg_advisory_xact_lock(20270124,927)');
 const expired=assert.rejects(submit(client,2,revision2));
 await admin.query('select pg_sleep(.65)');await admin.query('commit');await expired;
 await admin.query(`update ${ns}.season set closes_at='2027-01-24T12:00+08:00'`);
 await admin.query(`insert into ${ns}.attendance_versions values('new-version','测试新版')`);
 await admin.query(`update ${ns}.season set attendance_version='new-version'`);
 assert.equal((await review(client)).state,'pending');
 await assert.rejects(submit(client,2,revision2));
 await actor(second,10);assert.equal(await submit(second,1,revision),1);
 for(let n=2;n<=19;n++)assert.equal(await submit(client,n,await fill(n)),n);
 const lastLeft=await fill(20),lastRight=await fill(21);
 await actor(client,200);await actor(second,210);
 const last=await Promise.allSettled([submit(client,20,lastLeft),submit(second,21,lastRight)]);
 assert.equal(last.filter(x=>x.status==='fulfilled'&&x.value===20).length,1);
 assert.equal(await check(admin,`select count(*)::int v from ${ns}.accepted_teams`),20);
 assert.equal(await check(admin,`select count(*)::int v from ${ns}.accepted_members`),101);
 assert.equal(await check(admin,`select count(*)::int v from ${ns}.accepted_proofs`),20);
 assert.equal((await save(client,state.revision,{archived:true})).registration_open,false);
 console.log('PASS PostgreSQL: historical isolation, individual/versioned attendance, rejoin and eligibility invalidation, fixed receipts, cutoff lock and final place race');
} finally {
 await Promise.allSettled(clients.map(c=>c.end()));
 await db.query('drop database if exists '+database);await db.end();
}

