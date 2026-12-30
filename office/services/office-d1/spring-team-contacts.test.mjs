import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE);
const ns='pkc_oa_enrollment',uid=n=>'10000000-1111-4222-8333-'+String(n).padStart(12,'0');
const key='ab'.repeat(32),hash=createHash('sha256').update(key).digest('hex');
const fields=n=>({name:'Synthetic Student',uid:String(9900000000+n),from:'2026-09-01',to:'2028-06-30',alias:'合成'+n,english_alias:'',wechat:'synthetic_contact_'+n,rank:'',primary:'中路',secondary:'游走',heroes:[{name:'合成英雄'+n,power:4455+n}]});
async function fixture(){
 const db=new PGlite();await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims',true),'')::jsonb $$;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;GRANT USAGE ON SCHEMA auth TO authenticated;CREATE TABLE public.site_accounts(user_id uuid PRIMARY KEY,nickname text NOT NULL);CREATE TABLE public.teams(id uuid PRIMARY KEY,name text NOT NULL,captain_id uuid NOT NULL);CREATE TABLE public.team_members(team_id uuid,user_id uuid,PRIMARY KEY(team_id,user_id));`);
 for(const f of ['registration-ledger-main.sql','season-control.sql','spring-preregistration.sql','spring-card-authority.sql','spring-recruitment.sql']) await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('spring-intake-hardening-20261229.sql',import.meta.url),'utf8'));
 const migration=await readFile(new URL('spring-team-disband-20261229.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration); if(process.env.PKC_CONTACT_TEST_BASELINE!=='1'){const contactMigration=await readFile(new URL('spring-team-contacts-20261229.sql',import.meta.url),'utf8');await db.exec(contactMigration);await db.exec(contactMigration);}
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


const contacts=(f,n)=>f.auth(n,'SELECT public.pkc_spring_team_contacts_v2() v');
const noContacts=async (f,n)=>assert.deepEqual(await contacts(f,n),{members:[]});
function expected(n,role){const p=fields(n);return {alias:p.alias,role,contact:p.wechat,primary:p.primary,secondary:p.secondary,heroes:p.heroes};}
function assertRoster(result,expectedMembers,role){
 assert.ok(Array.isArray(result.members));assert.equal(result.role,role);
 assert.ok(Object.keys(result).every(key=>['role','members'].includes(key)));
 assert.equal(result.members.length,expectedMembers.length);
 const allowed=new Set(['alias','role','contact','primary','secondary','heroes','rank']);
 for(const m of result.members){
  assert.ok(Object.keys(m).every(key=>allowed.has(key)),'Roster includes unexpected sensitive field(s)');
  assert.ok(m.heroes.every(h=>Object.keys(h).sort().join(',')==='name,power'));
 }
 const strip=m=>Object.fromEntries(Object.entries(m).filter(([key])=>key!=='rank'));
 const sort=items=>items.map(strip).sort((a,b)=>a.alias.localeCompare(b.alias));
 assert.deepEqual(sort(result.members),sort(expectedMembers));
 const json=JSON.stringify(result);
 for(const key of ['uid','user_id','membership_id','team_id','evidence_id','eligible','eligibility_version','confirmed_at','name_real','Synthetic Student','990000000']){
  if(key==='uid'||key==='eligible')assert.ok(!json.includes('"'+key+'"'));
  else assert.ok(!json.includes(key),'Private data leaked: '+key);
 }
}

test('active verified draft teammates see only own scoped details through closure and cutoff',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6]);
 await create(f,1,'队伍甲');await join(f,1,2);
 await create(f,4,'队伍乙');await join(f,4,5);
 const a=[expected(1,'captain'),expected(2,'member')];
 const b=[expected(4,'captain'),expected(5,'member')];
 assertRoster(await contacts(f,1),a,'captain');assertRoster(await contacts(f,2),a,'member');
 assertRoster(await contacts(f,4),b,'captain');assertRoster(await contacts(f,5),b,'member');
 await noContacts(f,3);await noContacts(f,6);await noContacts(f,8);
 const memberReview=await review(f,2);
 assert.notEqual(memberReview.role,'captain');assert.notEqual(memberReview.state,'ready');
 await assert.rejects(f.auth(2,'SELECT public.pkc_spring_team_contacts_v2($1) v',[uid(4)]));
 await assert.rejects(f.run('anon',uid(1),'SELECT public.pkc_spring_team_contacts_v2() v'));
 await assert.rejects(f.auth(2,'SELECT data v FROM pkc_oa_enrollment.spring_application WHERE user_id=$1',[uid(4)]));
 await f.close();
 assertRoster(await contacts(f,1),a,'captain');assertRoster(await contacts(f,2),a,'member');
 await f.open();
 await f.db.exec("UPDATE pkc_oa_enrollment.season SET closes_at=clock_timestamp()-interval '1 second'");
 assertRoster(await contacts(f,1),a,'captain');assertRoster(await contacts(f,2),a,'member');
 await f.db.exec('UPDATE pkc_oa_enrollment.season SET archived=true,opened_at=NULL');
 for(const n of [1,2,3,4,5])await noContacts(f,n);
}finally{await f.db.close();}});

test('leave, dissolution and loss of qualification revoke access without widening lobby privacy',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4]);
 await create(f,1,'队伍甲');await join(f,1,2);await join(f,1,3);
 await create(f,4,'队伍乙');
 assertRoster(await contacts(f,1),[expected(1,'captain'),expected(2,'member'),expected(3,'member')],'captain');
 const other=await f.lobby(4);
 assert.equal(other.teams.find(t=>t.name==='队伍甲').contact,undefined);
 assert.equal(other.teams.find(t=>t.name==='队伍甲').heroes,undefined);
 await f.db.query('UPDATE pkc_oa_enrollment.spring_profiles SET eligible=false WHERE user_id=$1',[uid(3)]);
 await noContacts(f,3);
 const member=await review(f,2);const team=(await f.lobby(1)).own.team;
 await f.action(2,'leave',{team,membership_id:member.membership_id});
 await noContacts(f,2);
 assert.ok(!(await contacts(f,1)).members.some(m=>m.alias===fields(2).alias));
 await f.action(1,'disband',payload((await f.lobby(1)).own));
 for(const n of [1,2,3])await noContacts(f,n);
 assertRoster(await contacts(f,4),[expected(4,'captain')],'captain');
}finally{await f.db.close();}});

test('accepted roster persists past cutoff and ends on season archive',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3,4,5,6,7]);
 await create(f,1,'已录取队伍');
 for(const n of [2,3,4,5])await join(f,1,n);
 await create(f,6,'另一个队伍');await join(f,6,7);
 for(const n of [1,2,3,4,5])await confirm(f,n,await review(f,n));
 const prior=payload((await f.lobby(1)).own);
 assert.equal(await submit(f,1,await review(f,1)),1);
 const accepted=[expected(1,'captain'),...[2,3,4,5].map(n=>expected(n,'member'))];
 for(const n of [1,2,3,4,5]){
  assert.equal((await review(f,n)).state,'accepted');
  assertRoster(await contacts(f,n),accepted,n===1?'captain':'member');
 }
 await assert.rejects(f.action(1,'disband',prior));
 assertRoster(await contacts(f,6),[expected(6,'captain'),expected(7,'member')],'captain');
 await f.db.exec("UPDATE pkc_oa_enrollment.season SET closes_at=clock_timestamp()-interval '1 second'");
 for(const n of [1,2,3,4,5])assertRoster(await contacts(f,n),accepted,n===1?'captain':'member');
 await f.db.exec('UPDATE pkc_oa_enrollment.season SET archived=true,opened_at=NULL');
 for(const n of [1,2,3,4,5,6,7])await noContacts(f,n);
}finally{await f.db.close();}});

test('current application consent and qualification are checked for both parties, and rollback removes access',async()=>{const f=await fixture();try{
 await setup(f,[1,2,3]);
 await create(f,1,'队伍甲');await join(f,1,2);await join(f,1,3);
 // A stale or missing consent row must deny the viewer and suppress that peer's fields.
 await f.db.query("UPDATE pkc_oa_enrollment.spring_application_consent SET pics_version='obsolete' WHERE applicant=$1",[uid(2)]);
 await noContacts(f,2);
 assertRoster(await contacts(f,1),[expected(1,'captain'),expected(3,'member')],'captain');
 // Even historical malformed JSON must not leak nested extra keys.
 await f.db.query("UPDATE pkc_oa_enrollment.spring_application SET data=jsonb_set(data,'{heroes,0,secret}','\"private sentinel\"'::jsonb) WHERE user_id=$1",[uid(3)]);
 assertRoster(await contacts(f,1),[expected(1,'captain'),expected(3,'member')],'captain');
 // Authenticated JWT with explicit anonymous marker must not get any data.
 await f.db.exec('BEGIN;SET LOCAL ROLE authenticated');
 try{
  await f.db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid(1),role:'authenticated',is_anonymous:true})]);
  await assert.rejects(f.db.query('SELECT public.pkc_spring_team_contacts_v2()'));
 }finally{await f.db.exec('ROLLBACK');}
 await f.db.exec(await readFile(new URL('spring-team-contacts-rollback-20261229.sql',import.meta.url),'utf8'));
 await assert.rejects(contacts(f,1));
 // Existing recruitment remains available, and the two real team members were not deleted.
 assert.equal((await f.lobby(1)).own.captain,true);
}finally{await f.db.close();}});
