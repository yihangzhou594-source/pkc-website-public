import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE);
const key=randomBytes(32).toString('hex'),hash=createHash('sha256').update(key).digest('hex');
const uid=n=>'10000000-1111-4222-8333-'+String(n).padStart(12,'0');
const sql=n=>readFile(new URL(n,import.meta.url),'utf8');
const migration='accepted-roster-20261229.sql',rollback='accepted-roster-rollback-20261229.sql';
async function fixture(){
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims',true),'')::jsonb $$;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;GRANT USAGE ON SCHEMA auth TO authenticated;CREATE TABLE public.site_accounts(user_id uuid PRIMARY KEY,nickname text NOT NULL);CREATE TABLE public.teams(id uuid PRIMARY KEY,name text NOT NULL,captain_id uuid NOT NULL);CREATE TABLE public.team_members(team_id uuid,user_id uuid,PRIMARY KEY(team_id,user_id));`);
 for(const name of ['registration-ledger-main.sql','season-control.sql','spring-preregistration.sql','spring-card-authority.sql','spring-recruitment.sql','spring-intake-hardening-20261229.sql','spring-team-disband-20261229.sql','spring-team-contacts-20261229.sql','spring-team-management-20261229.sql'])await db.exec(await sql(name));
 // Red test path: migration is absent in baseline, test must fail at invocation.
 let source;try{source=await sql(migration);}catch(e){if(e.code!=='ENOENT')throw e;}
 if(source){await db.exec(source);await db.exec(source);}
 const call=async(role,credential,query='SELECT public.pkc_oa_accepted_roster_v1() v',header='x-pkc-control')=>{
  await db.exec('BEGIN;SET LOCAL ROLE '+role);
  try{await db.query('SELECT set_config(\'request.headers\',$1,true)',[JSON.stringify(credential===null?{}:{[header]:credential})]);const result=await db.query(query);await db.exec('COMMIT');return result.rows[0]?.v;}catch(e){await db.exec('ROLLBACK');throw e;}
 };
 const roster=()=>call('anon',key);
 const prereg=async(n)=>{await db.query('INSERT INTO pkc_oa_enrollment.spring_profiles(user_id,alias,eligible) VALUES($1,$2,true)',[uid(n),'draft'+n]);};
 const team=async(n,size=5)=>{await db.query('INSERT INTO pkc_oa_enrollment.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES(\'2027-spring\',$1,$2,$3,$4,$5)',[uid(9000+n),'Synthetic team '+n,uid(100*n+1),n,size]);for(let j=1;j<=size;j++)await db.query('INSERT INTO pkc_oa_enrollment.accepted_members(season,team_id,user_id,alias) VALUES(\'2027-spring\',$1,$2,$3)',[uid(9000+n),uid(100*n+j),'Synthetic alias '+(100*n+j)]);};
 return {db,call,roster,team,prereg};
}
test('server control credential is mandatory and authenticated/service roles cannot invoke snapshot',async()=>{const f=await fixture();try{
 await f.team(1);await assert.rejects(f.call('anon',null));await assert.rejects(f.call('anon','a'.repeat(64)));await assert.rejects(f.call('authenticated',key));await assert.rejects(f.call('service_role',key));await assert.rejects(f.call('anon',key,'SELECT * FROM pkc_oa_enrollment.accepted_members'));await assert.rejects(f.call('anon',key,'SELECT pkc_oa_enrollment.accepted_roster_snapshot()'));await assert.rejects(f.roster(),/roster_denied/);
 await f.db.query('INSERT INTO pkc_oa_enrollment.control_auth(singleton,key_hash) VALUES(true,$1)',[hash]);assert.equal((await f.roster()).team_count,1);
}finally{await f.db.close();}});
test('complete immutable accepted roster independent of registration opening; no private application or draft fields',async()=>{const f=await fixture();try{
 await f.db.query('INSERT INTO pkc_oa_enrollment.control_auth(singleton,key_hash) VALUES(true,$1)',[hash]);await f.prereg(30);
 let result=await f.roster();assert.deepEqual(result.teams,[]);assert.equal(result.member_count,0);assert.equal(result.team_count,0);
 await f.team(2,6);await f.team(1,5);result=await f.roster();assert.equal(result.season,'2027-spring');assert.equal(result.archived,false);assert(Number.isFinite(Date.parse(result.as_of)));assert.equal(result.team_count,2);assert.equal(result.member_count,11);
 assert.deepEqual(Object.keys(result).sort(),['archived','as_of','member_count','revision','season','team_count','teams']);
 assert.deepEqual(result.teams.map(t=>t.slot),[1,2]);assert.deepEqual(Object.keys(result.teams[0]).sort(),['members','roster_size','slot','team_id','team_name']);
 for(const t of result.teams){assert.equal(t.members.length,t.roster_size);assert.equal(t.members.filter(m=>m.role==='captain').length,1);for(const m of t.members){assert.deepEqual(Object.keys(m).sort(),['alias','role','subject']);assert.notEqual(m.subject,uid(30));}}
 const {as_of,...first}=result;const {as_of:later,...again}=await f.roster();assert.deepEqual(again,first);
 await f.db.exec("UPDATE pkc_oa_enrollment.season SET archived=true,opened_at=NULL,schedule_public=false");result=await f.roster();assert.equal(result.archived,true);assert.equal(result.member_count,11);
}finally{await f.db.close();}});
test('partial and inconsistent accepted ledger fails closed; rollback removes only snapshot capability',async()=>{const f=await fixture();try{
 await f.db.query('INSERT INTO pkc_oa_enrollment.control_auth(singleton,key_hash) VALUES(true,$1)',[hash]);await f.team(1);await f.db.query('DELETE FROM pkc_oa_enrollment.accepted_members WHERE user_id=$1',[uid(105)]);await assert.rejects(f.roster(),/roster_inconsistent/);
 await f.db.query("INSERT INTO pkc_oa_enrollment.accepted_members VALUES('2027-spring',$1,$2,'Restored alias')",[uid(9001),uid(105)]);await f.db.query('UPDATE pkc_oa_enrollment.accepted_teams SET captain_id=$1 WHERE team_id=$2',[uid(300),uid(9001)]);await assert.rejects(f.roster(),/roster_inconsistent/);
 await f.db.query('UPDATE pkc_oa_enrollment.accepted_teams SET captain_id=$1 WHERE team_id=$2',[uid(101),uid(9001)]);assert.equal((await f.roster()).member_count,5);
 await f.db.exec(await sql(rollback));await f.db.exec(await sql(rollback));await assert.rejects(f.roster());const result=await f.db.query('SELECT count(*)::int v FROM pkc_oa_enrollment.accepted_members');assert.equal(result.rows[0].v,5);assert.equal((await f.db.query("SELECT to_regprocedure('public.pkc_spring_team_action_v2(text,jsonb)') IS NOT NULL v")).rows[0].v,true);
}finally{await f.db.close();}});

test('private CCSO draft requires accepted, approved real-consent identity and exposes minimal exact fields only',async()=>{const f=await fixture();try{
 const ccso=(role='anon',secret=key)=>f.call(role,secret,'SELECT public.pkc_oa_ccso_roster_v1() v');
 await f.db.query('INSERT INTO pkc_oa_enrollment.control_auth(singleton,key_hash) VALUES(true,$1)',[hash]);await f.team(1);
 await assert.rejects(ccso('anon',null));await assert.rejects(ccso('anon','a'.repeat(64)));await assert.rejects(ccso('authenticated'));await assert.rejects(ccso('service_role'));await assert.rejects(ccso(),/ccso_incomplete/);
 for(let i=1;i<=5;i++){
  const n=100+i,student=String(9900000000+n),name='Synthetic Student '+String.fromCharCode(64+i),data={name,uid:student,alias:'Synthetic alias '+n,english_alias:i===1?'Game Alias A':'',wechat:'never_export_contact',from:'2025-09-01',to:'2029-06-30',primary:'Mid',heroes:[]};
  await f.db.query('INSERT INTO pkc_oa_enrollment.spring_profiles(user_id,alias,eligible) VALUES($1,$2,true)',[uid(n),data.alias]);
  await f.db.query("INSERT INTO pkc_oa_enrollment.spring_application(user_id,version,data,uid_string,pics_version,pics_at,card_version,card_at,evidence_id,state,submitted_at) VALUES($1,1,$2,$3,'pics-v1',now(),'card-v1',now(),$4,'approved',now())",[uid(n),JSON.stringify(data),student,uid(700+n)]);
  await f.db.query("INSERT INTO pkc_oa_enrollment.spring_application_consent VALUES($1,1,'real','pics-v1',now(),'card-v1',now())",[uid(n)]);
 }
 const result=await ccso();assert.equal(result.member_count,5);assert.equal(result.team_count,1);assert(Number.isFinite(Date.parse(result.as_of)));assert.equal(result.rows.length,5);
 assert.deepEqual(result.rows[0],{export_no:1,group:null,slot:1,team_name:'Synthetic team 1',role:'captain',name_as_registered:'Synthetic Student A',hku_uid:'9900000101',full_name_english:'Synthetic Student A',english_name_verified:true,game_alias:'Synthetic alias 101',game_alias_english:'Game Alias A'});
 assert.equal(result.rows[1].game_alias_english,null);assert.equal(JSON.stringify(result).includes('never_export_contact'),false);assert.equal(JSON.stringify(result).includes(uid(101)),false);assert.equal(JSON.stringify(await f.roster()).includes('Synthetic Student'),false);
 // Interoperate with actual OA and Live implementations, not hand-written schema mocks.
 const {validateAuthority,verifyCcso}=await import('./accepted-roster.mjs');
 const {checkRosterEnvelope,planRosterImport}=await import('../../../live/cloudflare/accepted-roster-import.mjs');
 const fresh=await validateAuthority(await f.roster());
 const exportRows=verifyCcso(await ccso(),fresh,fresh.teams);
 assert.equal(exportRows.length,5);assert(exportRows.some(row=>row.includes('9900000101')&&row.includes('Synthetic Student A')&&row.includes('Game Alias A')));
 const sanitized={schema:'pkc-accepted-roster-v1',season:'2027-spring',as_of:fresh.as_of,team_count:fresh.team_count,member_count:fresh.member_count,teams:fresh.teams};
 assert.equal(checkRosterEnvelope(sanitized).teams[0].members.length,5);
 const encoded=JSON.stringify(sanitized);for(const sensitive of [uid(101),'9900000101','Synthetic Student','never_export_contact'])assert(!encoded.includes(sensitive));
 const historical={id:'2026-autumn',name:'History',teams:[{id:'old-team',players:['old-player']}]};
 const before={currentId:'2026-autumn',series:[historical]};
 const imported=planRosterImport(before,sanitized);assert.equal(imported.added,1);assert.equal(imported.library.currentId,'2026-autumn');assert.deepEqual(imported.library.series[0],historical);
 assert.equal(planRosterImport(imported.library,sanitized).added,0);
 await f.db.query("UPDATE pkc_oa_enrollment.spring_application_consent SET mode='synthetic' WHERE applicant=$1",[uid(105)]);await assert.rejects(ccso(),/ccso_incomplete/);await f.db.query("UPDATE pkc_oa_enrollment.spring_application_consent SET mode='real' WHERE applicant=$1",[uid(105)]);
 await f.db.query("UPDATE pkc_oa_enrollment.spring_profiles SET eligible=false WHERE user_id=$1",[uid(105)]);await assert.rejects(ccso(),/ccso_incomplete/);await f.db.query("UPDATE pkc_oa_enrollment.spring_profiles SET eligible=true WHERE user_id=$1",[uid(105)]);
 await f.db.query("UPDATE pkc_oa_enrollment.spring_application SET data=jsonb_set(data,'{uid}','\"1111111111\"') WHERE user_id=$1",[uid(105)]);await assert.rejects(ccso(),/ccso_incomplete/);
 await f.db.exec(await sql(rollback));await assert.rejects(ccso());assert.equal((await f.db.query('SELECT count(*)::int v FROM pkc_oa_enrollment.accepted_members')).rows[0].v,5);
}finally{await f.db.close();}});
test('dedicated auto roster credential is disabled until provisioned and cannot authorize manual, CCSO or event control',async()=>{const f=await fixture();try{
 const readKey='f'.repeat(64),readHash=createHash('sha256').update(readKey).digest('hex');
 const auto=(credential=readKey,role='anon',header='x-pkc-roster-read')=>f.call(role,credential,'SELECT public.pkc_oa_accepted_roster_auto_v1() v',header);
 const forward=await sql('accepted-roster-read-credential-20261229.sql'),back=await sql('accepted-roster-read-credential-rollback-20261229.sql');
 const definitionsBefore=(await f.db.query("SELECT proname,pg_get_functiondef(oid) def,proacl FROM pg_proc WHERE proname IN ('pkc_oa_accepted_roster_v1','pkc_oa_ccso_roster_v1','pkc_event_control_v1','accepted_roster_snapshot','ccso_roster_snapshot') ORDER BY proname")).rows;
 await f.db.exec(forward);await f.db.exec(forward);await f.db.query('INSERT INTO pkc_oa_enrollment.control_auth(singleton,key_hash) VALUES(true,$1)',[hash]);await f.team(1);
 await assert.rejects(auto(),/roster_denied/);await f.db.query('INSERT INTO pkc_oa_enrollment.roster_read_auth(singleton,key_hash) VALUES(true,$1)',[readHash]);await assert.rejects(auto(),/roster_denied/);
 await f.db.exec('UPDATE pkc_oa_enrollment.roster_read_auth SET enabled=true');
 await assert.rejects(auto(null),/roster_denied/);await assert.rejects(auto('a'.repeat(64)),/roster_denied/);await assert.rejects(auto(key),/roster_denied/);await assert.rejects(auto(readKey,'anon','x-pkc-control'),/roster_denied/);
 await assert.rejects(auto(readKey,'authenticated'));await assert.rejects(auto(readKey,'service_role'));
 for(const header of ['x-pkc-roster-read','x-pkc-control']){
  await assert.rejects(f.call('anon',readKey,'SELECT public.pkc_oa_accepted_roster_v1() v',header));
  await assert.rejects(f.call('anon',readKey,'SELECT public.pkc_oa_ccso_roster_v1() v',header));
  await assert.rejects(f.call('anon',readKey,"SELECT public.pkc_event_control_v1('read','{}'::jsonb) v",header));
 }
 await assert.rejects(f.call('anon',readKey,'SELECT pkc_oa_enrollment.accepted_roster_auto_snapshot() v','x-pkc-roster-read'));
 await assert.rejects(f.call('anon',readKey,'SELECT * FROM pkc_oa_enrollment.roster_read_auth','x-pkc-roster-read'));
 const {as_of,...expected}=await f.roster(),{as_of:time,...actual}=await auto();assert.deepEqual(actual,expected);assert.equal(actual.member_count,5);
 // Even an accidental hash collision with an existing control key fails closed at the dedicated RPC.
 await f.db.query('UPDATE pkc_oa_enrollment.roster_read_auth SET key_hash=$1',[hash]);await assert.rejects(auto(key),/roster_denied/);
 await f.db.exec(back);await f.db.exec(back);await assert.rejects(auto());assert.equal((await f.roster()).member_count,5);
 assert.deepEqual((await f.db.query("SELECT proname,pg_get_functiondef(oid) def,proacl FROM pg_proc WHERE proname IN ('pkc_oa_accepted_roster_v1','pkc_oa_ccso_roster_v1','pkc_event_control_v1','accepted_roster_snapshot','ccso_roster_snapshot') ORDER BY proname")).rows,definitionsBefore);
}finally{await f.db.close();}});
