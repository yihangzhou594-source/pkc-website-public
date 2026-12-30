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
 for(const f of ['spring-qualification-fence-20261229.sql','spring-qualification-mode-gate-20261229.sql','weekly-team-availability-20261229.sql','weekly-team-availability-20261229.sql'])await db.exec(await readFile(new URL(f,import.meta.url),'utf8'));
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
const context=async(f,n,p)=>Object.hasOwn(p,'context_key')?p:{...p,context_key:(await read(f,n)).context_key};
const save=async(f,n,p)=>f.auth(n,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['save',JSON.stringify(await context(f,n,p))]);
const agree=(f,n)=>f.auth(n,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['consent',JSON.stringify({version:'weekly-rally-20261229-v1',confirmed:true})]);
const vote=async(f,n,p)=>f.auth(n,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['vote',JSON.stringify(await context(f,n,p))]);
const control=(f,name,p={},secret=key)=>f.run('anon',uid(9),'SELECT public.pkc_weekly_availability_control_v1($1,$2) v',[name,JSON.stringify(p)],{'x-pkc-control':secret});
const first='2027-01-25',second='2027-02-01',policy={revision:1,start_day:first,end_day:'2027-04-10',breaks:[{start:'2027-02-06',end:'2027-02-14'}]};
const payload=(rev=0,week=first,pr=1)=>({week_start:week,revision:rev,policy_revision:pr,mode:'ranges',intervals:[{start:week+'T18:00+08:00',end:week+'T20:00+08:00'}]});
async function team(f,n,name,consent=true){await f.approve(n);const id=(await f.action(n,'create',{name})).own.team;if(consent)await agree(f,n);return id;}
test('first-week captain submit before success, accepted update, permissions, privacy, exact HK deadline and break days',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成一队'),other=await team(f,2,'合成二队');
 assert.equal((await read(f,1)).enabled,false);await assert.rejects(control(f,'sync',policy,'0'.repeat(64)));
 await control(f,'sync',policy);const r=await read(f,1);assert.equal(r.weeks.length,1);assert.equal(new Date(r.weeks[0].deadline).toISOString(),'2027-01-24T04:00:00.000Z');assert.equal(r.weeks[0].status,'missing');assert(r.weeks[0].can_submit);
 const changed=await save(f,1,payload());assert.equal(changed.weeks[0].status,'submitted');assert.equal(changed.weeks[0].revision,1);assert.equal((await read(f,2)).weeks[0].status,'missing');assert(!JSON.stringify(await read(f,2)).includes('合成一队'));
 await assert.rejects(save(f,1,payload()));await assert.rejects(save(f,1,payload(0,second)));await assert.rejects(save(f,1,{...payload(1),mode:'all'}));await assert.rejects(save(f,1,{...payload(1),intervals:[{start:first+'T19:00+00:00',end:first+'T22:00+00:00'}]}));
 await f.approve(3);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);await agree(f,3);assert.equal((await read(f,3)).is_captain,false);assert.equal((await read(f,3)).weeks[0].mode,'ranges');await assert.rejects(save(f,3,payload(1)));
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成一队',$2,1,5)`,[t,uid(1)]);await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,'合成1')`,[t,uid(1)]);
 const accepted=await read(f,1);assert.equal(accepted.accepted,true);assert.equal(accepted.weeks[0].revision,1);assert(!accepted.weeks.some(w=>w.week_start==='2027-02-08'));const w=accepted.weeks.find(w=>w.week_start===second);assert.equal(new Date(w.deadline).toISOString(),'2027-01-17T16:00:00.000Z');assert(!w.available_days.includes('2027-02-06'));
 await save(f,1,{...payload(1),mode:'all',intervals:[]});assert.equal((await read(f,1)).weeks[0].mode,'all');
 await assert.rejects(save(f,1,{...payload(0,second),intervals:[{start:'2027-02-05T23:30+08:00',end:'2027-02-06T00:30+08:00'}]}));await save(f,1,{...payload(0,second),intervals:[{start:'2027-02-05T22:00+08:00',end:'2027-02-06T00:00+08:00'}]});
 const report=await control(f,'read');assert.equal(report.weeks[0].teams.length,2);assert.equal(report.weeks.find(w=>w.week_start===second).teams.length,1);assert(!JSON.stringify(report).includes(uid(1)));assert.equal(report.weeks[0].teams.find(x=>x.team_id===other).status,'missing');
 await control(f,'invalidate',{revision:1});assert.equal((await read(f,1)).enabled,false);await assert.rejects(save(f,1,payload(2)));
 await control(f,'sync',{...policy,revision:2,breaks:[...policy.breaks,{start:'2027-01-30',end:'2027-01-31'}]});assert.equal((await read(f,1)).weeks[0].status,'needs_review');await assert.rejects(control(f,'sync',policy));await save(f,1,{...payload(2,first,2),mode:'none',intervals:[]});assert.equal((await read(f,1)).weeks[0].mode,'none');
 await f.db.exec(`UPDATE ${ns}.season SET closes_at=clock_timestamp()-interval '1 second'`);assert.equal((await read(f,1)).weeks[0].can_submit,false);await assert.rejects(save(f,1,payload(3,first,2)));assert.equal((await control(f,'read')).weeks[0].teams.length,1);
 assert.equal((await f.db.query(`SELECT count(*)::int n FROM ${ns}.weekly_availability_submissions WHERE team_id=$1`,[t])).rows[0].n,4);
 await assert.rejects(f.auth(1,`SELECT * FROM ${ns}.weekly_availability_submissions`));
 }finally{await f.db.close();}});

test('already elapsed later-week deadline remains closed; no silent late save or malformed range',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成队');await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成队',$2,1,5)`,[t,uid(1)]);await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,'合成1')`,[t,uid(1)]);
 // A disposable clock-relative schedule: first week next Monday, second deadline this Monday.
 const dates=(await f.db.query(`SELECT (date_trunc('week',clock_timestamp() AT TIME ZONE 'Asia/Hong_Kong')::date+7)::text a,(date_trunc('week',clock_timestamp() AT TIME ZONE 'Asia/Hong_Kong')::date+14)::text b,(date_trunc('week',clock_timestamp() AT TIME ZONE 'Asia/Hong_Kong')::date+20)::text z`)).rows[0];
 await f.db.query(`UPDATE ${ns}.season SET closes_at=($1::date::timestamp AT TIME ZONE 'Asia/Hong_Kong')-interval '1 minute'`,[dates.a]);await control(f,'sync',{revision:1,start_day:dates.a,end_day:dates.z,breaks:[]});const w=(await read(f,1)).weeks.find(x=>x.week_start===dates.b);assert.equal(w.status,'closed_missing');assert.equal(w.can_submit,false);await assert.rejects(save(f,1,{...payload(0,dates.b),mode:'all',intervals:[]}));
 await assert.rejects(save(f,1,{...payload(0,dates.a),intervals:[{start:dates.a+'T19:00+08:00',end:dates.a+'T21:00+08:00'},{start:dates.a+'T20:00+08:00',end:dates.a+'T22:00+08:00'}]}));
 }finally{await f.db.close();}});
test('OA chair route protects weekly policy sync and fails closed on cross-database update',async t=>{
 const f=await fixture(),{fixture:oaFixture}=await import('./current-season-business-fixture.mjs'),{default:worker}=await import('./worker.mjs');
 const d=await oaFixture(t),env={...d.env,OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_EVENT_CONTROL:key};
 const url='https://oa.pkc.example.invalid',path='/api/event/weekly-availability';let failSync=false,transports=0;
 const prior=globalThis.fetch;
 globalThis.fetch=async(u,init)=>{assert.equal(u,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_weekly_availability_control_v1');assert.equal(init.redirect,'manual');assert.equal(init.headers['x-pkc-control'],key);const {p_action,p_payload}=JSON.parse(init.body);transports++;
  if(failSync&&p_action==='sync')return Response.json({}, {status:503});try{return Response.json(await control(f,p_action,p_payload));}catch{return Response.json({}, {status:400});}
 };
 const call=(p=path,payload=null,who='chair',origin=url)=>worker.fetch(new Request(url+p,{method:payload?'POST':'GET',headers:{Origin:origin,...(who?{Cookie:'__Host-pkc_oa='+d.tokens[who]}:{}),'Content-Type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})}),env);
 const ok=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 try{
  await f.open();await team(f,1,'合成一队');await ok(await call(),404);env.OA_WEEKLY_AVAILABILITY_ENABLED='1';
  await ok(await call(path,null,'ref'),403);await ok(await call(path,null,null),401);await ok(await call(path,{action:'sync',confirmed:true},'chair','https://foreign.invalid'),403);assert.equal(transports,0);
  const initial=await ok(await call());assert.equal(initial.policy_synced,false);assert.deepEqual(initial.weeks,[]);
  const synced=await ok(await call(path,{action:'sync',confirmed:true}));assert.equal(synced.policy_synced,true);assert.equal(synced.policy.effective_end_day,'2027-04-06');assert.equal((await read(f,1)).enabled,true);
  await save(f,1,payload());failSync=true;const p=await ok(await call('/api/event/schedule-policy'));const proposal={revision:p.revision,format:p.format,start_day:p.start_day,end_day:'2027-04-10',breaks:p.breaks,bo3_minutes:p.bo3_minutes,bo5_minutes:p.bo5_minutes,bo7_minutes:p.bo7_minutes,confirmed:true};
  const saved=await ok(await call('/api/event/schedule-policy',proposal));assert.equal(saved.revision,p.revision+1);assert.equal(saved.weekly_availability_synced,false);assert.equal((await read(f,1)).enabled,false);await assert.rejects(control(f,'sync',{revision:p.revision,start_day:p.start_day,end_day:p.end_day,breaks:p.breaks}));
  failSync=false;const repaired=await ok(await call(path,{action:'sync',confirmed:true}));assert.equal(repaired.policy_synced,true);assert.equal(repaired.policy.effective_end_day,'2027-04-10');assert.equal((await read(f,1)).weeks[0].status,'needs_review');
  assert.equal((await d.DB.prepare("SELECT count(*) n FROM audit WHERE action='weekly_availability_sync'").first()).n,3);
 }finally{globalThis.fetch=prior;await f.db.close();}
});

test('draft preference respects mode-specific current qualification while accepted roster keeps future-week access',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成一队'),other=await team(f,2,'合成二队');await control(f,'sync',policy);
 await save(f,1,payload());assert.equal((await read(f,1)).weeks[0].revision,1);
 // A legacy synthetic approval must not be interpreted as current real qualification.
 await f.db.query(`UPDATE ${ns}.spring_application_consent SET mode='synthetic' WHERE applicant=$1`,[uid(2)]);
 assert.equal((await read(f,2)).enabled,false);await assert.rejects(save(f,2,payload()));assert(!(await control(f,'read')).weeks[0].teams.some(x=>x.team_id===other));
 // Intake proof can remain valid for viewing, but closed mode must prevent draft writes.
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET enabled=false`);
 const stale=await read(f,1);assert.equal(stale.weeks[0].can_submit,false);await assert.rejects(save(f,1,payload(1)));
 // A formally accepted roster has separate access, independent of intake closure.
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成一队',$2,1,5)`,[t,uid(1)]);await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,'合成1')`,[t,uid(1)]);
 assert.equal((await read(f,1)).accepted,true);await save(f,1,payload(0,second));assert.equal((await read(f,1)).weeks.find(w=>w.week_start===second).status,'submitted');
 }finally{await f.db.close();}});

test('Rally grid: individual consent, own vote CAS, teammate overlap, valid slots, privacy and membership revocation',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成一队',false),other=await team(f,2,'合成二队');await f.approve(3);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);await control(f,'sync',policy);
 const initial=await read(f,1),w=initial.weeks[0];assert.equal(initial.consent_required,true);assert.equal(w.can_vote,false);assert.equal(w.can_submit,false);assert.equal(w.member_count,null);assert.equal(w.responded_count,null);assert.deepEqual(w.team_notes,[]);assert.equal(w.slots.length,31);assert(w.slots.every(x=>x.available_count===null));
 const ballot={week_start:first,policy_revision:1,revision:0,slots:[first+'T18:00+08:00'],note:'队长仅晚上方便'};
 await assert.rejects(vote(f,1,ballot));await assert.rejects(save(f,1,payload()));await assert.rejects(f.auth(1,'SELECT public.pkc_weekly_availability_v1($1,$2) v',['consent',JSON.stringify({version:'old',confirmed:true})]));
 await agree(f,1);const grid=(await read(f,1)).weeks[0];assert.equal(grid.member_count,2);assert.equal(grid.responded_count,0);assert.equal(grid.slots[0].start,first+'T18:00+08:00');assert.equal(grid.slots[2].end,'2027-01-26T00:00+08:00');assert.equal(grid.slots.find(s=>s.start.startsWith('2027-01-30')).start,'2027-01-30T08:00+08:00');
 await vote(f,1,ballot);assert.equal((await read(f,1)).weeks[0].my_revision,1);assert.equal((await read(f,1)).weeks[0].slots[0].available_count,1);await assert.rejects(vote(f,1,ballot));
 const hidden=await read(f,3);assert.equal(hidden.consent_required,true);assert(!JSON.stringify(hidden).includes('队长仅晚上方便'));assert.equal(hidden.weeks[0].responded_count,null);await agree(f,3);
 await assert.rejects(vote(f,3,{...ballot,voter:uid(1)}));await assert.rejects(vote(f,3,{...ballot,slots:[first+'T17:00+08:00']}));await assert.rejects(vote(f,3,{...ballot,slots:[first+'T18:00+08:00',first+'T18:00+08:00']}));await assert.rejects(vote(f,3,{...ballot,note:'<script>'}));await assert.rejects(vote(f,3,{...ballot,note:'电话12345678'}));
 const memberBallot={...ballot,slots:[first+'T18:00+08:00',first+'T20:00+08:00'],note:'队员晚上可以'};await vote(f,3,memberBallot);const combined=(await read(f,1)).weeks[0];assert.equal(combined.responded_count,2);assert.equal(combined.slots[0].available_count,2);assert.equal(combined.slots[1].available_count,1);assert(combined.team_notes.some(n=>n.note===memberBallot.note));assert.equal(combined.my_note,ballot.note);assert.equal((await read(f,3)).weeks[0].my_note,memberBallot.note);
 await assert.rejects(save(f,3,payload()));assert(!JSON.stringify(await read(f,2)).includes(memberBallot.note));assert(!JSON.stringify(await control(f,'read')).includes(memberBallot.note));assert(!JSON.stringify(await control(f,'read')).includes(ballot.note));
 await assert.rejects(save(f,1,{...payload(),intervals:[{start:first+'T18:00+08:00',end:first+'T22:00+08:00'}]}));await save(f,1,{...payload(),note:'最终本队周一可赛'});const report=await control(f,'read');assert.equal(report.weeks[0].teams.find(x=>x.team_id===t).note,'最终本队周一可赛');assert.equal((await read(f,1)).weeks[0].note,'最终本队周一可赛');const memberFinal=await read(f,3);assert.equal(memberFinal.weeks[0].note,'');assert(!JSON.stringify(memberFinal).includes('最终本队周一可赛'));assert(memberFinal.weeks[0].team_notes.some(n=>n.note===ballot.note));assert(!JSON.stringify(report).includes(memberBallot.note));assert(!JSON.stringify(report).includes('available_count'));
 // Departed and rejoined user gets fresh membership identity and no old vote.
 await f.db.query(`DELETE FROM ${ns}.spring_members WHERE user_id=$1`,[uid(3)]);assert.equal((await read(f,3)).enabled,false);let remaining=(await read(f,1)).weeks[0];assert.equal(remaining.member_count,1);assert.equal(remaining.responded_count,1);assert.equal(remaining.slots[0].available_count,1);assert(!JSON.stringify(remaining.team_notes).includes(memberBallot.note));
 await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);const fresh=(await read(f,3)).weeks[0];assert.equal(fresh.my_revision,0);assert.deepEqual(fresh.my_selection,[]);assert.equal(fresh.responded_count,1);await vote(f,3,{...ballot,slots:[],note:'暂无空闲'});assert.equal((await read(f,1)).weeks[0].responded_count,2);
  // Final locked registration preserves actual member responses and captain consent.
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成一队',$2,1,5)`,[t,uid(1)]);
 for(const n of [1,3])await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,$3)`,[t,uid(n),'合成'+n]);
 await f.db.query(`INSERT INTO ${ns}.accepted_proofs SELECT '2027-spring',$1,'synthetic-proof','spring-2027-2026-12-26-v1',jsonb_agg(jsonb_build_object('user_id',m.user_id,'membership_id',m.membership_id,'eligibility_version',p.eligibility_version)) FROM ${ns}.spring_members m JOIN ${ns}.spring_profiles p USING(user_id) WHERE m.team_id=$1`,[t]);
 assert.equal((await read(f,1)).weeks[0].responded_count,2);
 await control(f,'sync',{...policy,revision:2,breaks:[...policy.breaks,{start:'2027-01-30',end:'2027-01-31'}]});const changed=(await read(f,1)).weeks[0];assert.equal(changed.slots.length,15);assert.equal(changed.responded_count,0);assert.equal(changed.status,'needs_review');assert.equal(changed.my_revision,1);assert.deepEqual(changed.my_selection,ballot.slots);assert.deepEqual(changed.team_notes,[]);
  assert.equal(changed.my_needs_review,true);
 // Reinstating the original grid must not revive any old first-generation submission.
 await control(f,'sync',{...policy,revision:3});const restored=(await read(f,1)).weeks[0];assert.equal(restored.slots.length,31);assert.equal(restored.responded_count,0);assert.equal(restored.status,'needs_review');assert.equal(restored.my_needs_review,true);assert.deepEqual(restored.team_notes,[]);
 await vote(f,1,{...ballot,revision:1,policy_revision:3});assert.equal((await read(f,1)).weeks[0].responded_count,1);assert.equal((await read(f,1)).weeks[0].my_needs_review,false);
 await save(f,1,{...payload(1,first,3),note:'最终重新确认'});assert.equal((await read(f,1)).weeks[0].status,'submitted');
 // Same date policy revision does not invalidate the latest ballot or final.
 await control(f,'sync',{...policy,revision:4});assert.equal((await read(f,1)).weeks[0].responded_count,1);assert.equal((await read(f,1)).weeks[0].status,'submitted');
 await f.db.exec(`UPDATE ${ns}.season SET closes_at=clock_timestamp()-interval '1 second'`);await assert.rejects(vote(f,1,{...ballot,revision:2,policy_revision:4}));assert.equal((await read(f,1)).weeks[0].can_vote,false);assert((await read(f,1)).weeks.find(x=>x.week_start===second).can_vote);
 assert.notEqual(t,other);await assert.rejects(f.auth(1,`SELECT * FROM ${ns}.weekly_availability_votes`));await assert.rejects(f.auth(1,`SELECT * FROM ${ns}.weekly_availability_consents`));
 }finally{await f.db.close();}});

test('stale read context cannot move a captain ballot or final submission to another team or new membership epoch',async()=>{const f=await fixture();try{
 await f.open();const a=await team(f,1,'合成甲队');await control(f,'sync',policy);const snapshot=await read(f,1);const oldContext=snapshot.context_key?{context_key:snapshot.context_key}:{};
 const ballot={week_start:first,policy_revision:1,revision:0,slots:[first+'T18:00+08:00'],note:'旧队',...oldContext};
 const final={...payload(),note:'旧队最终',...oldContext};
 const raw=(action,p)=>f.auth(1,'SELECT public.pkc_weekly_availability_v1($1,$2) v',[action,JSON.stringify(p)]);
 await f.db.query(`DELETE FROM ${ns}.spring_members WHERE user_id=$1`,[uid(1)]);await f.db.query(`UPDATE ${ns}.spring_teams SET dissolved_at=clock_timestamp() WHERE id=$1`,[a]);const b=(await f.action(1,'create',{name:'合成乙队'})).own.team;
 await assert.rejects(raw('vote',ballot));await assert.rejects(raw('save',final));const beforeRejoin=await read(f,1);assert.equal(beforeRejoin.weeks[0].my_revision,0);assert.equal(beforeRejoin.weeks[0].revision,0);assert.notEqual(beforeRejoin.context_key,snapshot.context_key);
 const beforeKey={context_key:beforeRejoin.context_key};await f.db.query(`DELETE FROM ${ns}.spring_members WHERE user_id=$1`,[uid(1)]);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(1),b]);
 await assert.rejects(raw('vote',{...ballot,...beforeKey}));await assert.rejects(raw('save',{...final,...beforeKey}));const fresh=await read(f,1);assert.match(fresh.context_key,/^[a-f0-9]{64}$/);assert.notEqual(fresh.context_key,beforeRejoin.context_key);
 await assert.rejects(raw('vote',{week_start:first,policy_revision:1,revision:0,slots:[],note:''}));await assert.rejects(raw('save',payload()));
 await raw('vote',{...ballot,context_key:fresh.context_key});await raw('save',{...final,context_key:fresh.context_key});assert.equal((await read(f,1)).weeks[0].my_revision,1);assert.equal((await read(f,1)).weeks[0].revision,1);
 }finally{await f.db.close();}});

test('removed accepted member may not fall back to stale draft membership or see accepted team votes',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成录取队');await f.approve(3);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);await agree(f,3);await control(f,'sync',policy);
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成录取队',$2,1,5)`,[t,uid(1)]);for(const n of [1,3])await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,$3)`,[t,uid(n),'合成'+n]);
 const captain=await read(f,1),member=await read(f,3);assert.equal(member.accepted,true);
 await vote(f,1,{week_start:first,policy_revision:1,revision:0,slots:[first+'T18:00+08:00'],note:'仅录取队查看',...(captain.context_key?{context_key:captain.context_key}:{})});
 assert(JSON.stringify(await read(f,3)).includes('仅录取队查看'));
 await f.db.query(`DELETE FROM ${ns}.accepted_members WHERE season='2027-spring' AND user_id=$1`,[uid(3)]);
 const revoked=await read(f,3);assert.equal(revoked.enabled,false);assert.deepEqual(revoked.weeks,[]);assert(!JSON.stringify(revoked).includes('仅录取队查看'));
 await assert.rejects(vote(f,3,{week_start:first,policy_revision:1,revision:0,slots:[],note:'',...(member.context_key?{context_key:member.context_key}:{})}));assert.equal((await read(f,1)).weeks[0].member_count,1);assert.equal((await read(f,1)).weeks[0].responded_count,1);
 }finally{await f.db.close();}});

test('draft eligibility revision changes the ballot and context even when membership ID stays; reads acquire the season transaction fence',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成资格队');await control(f,'sync',policy);const old=await read(f,1);const p={week_start:first,policy_revision:1,revision:0,slots:[first+'T18:00+08:00'],note:'旧资格',context_key:old.context_key};await vote(f,1,p);
 const membership=(await f.db.query(`SELECT membership_id FROM ${ns}.spring_members WHERE user_id=$1`,[uid(1)])).rows[0].membership_id;
 await f.db.query(`UPDATE ${ns}.spring_profiles SET eligibility_version=eligibility_version+1 WHERE user_id=$1`,[uid(1)]);
 assert.equal((await f.db.query(`SELECT membership_id FROM ${ns}.spring_members WHERE user_id=$1`,[uid(1)])).rows[0].membership_id,membership);
 const next=await read(f,1);assert.notEqual(next.context_key,old.context_key);assert.equal(next.weeks[0].my_revision,0);assert.equal(next.weeks[0].responded_count,0);assert.deepEqual(next.weeks[0].team_notes,[]);await assert.rejects(vote(f,1,p));await assert.rejects(save(f,1,{...payload(),context_key:old.context_key}));
 await vote(f,1,{...p,context_key:next.context_key,note:'新资格'});
 // Verify the read itself takes the same advisory xact lock as team mutations;
 // this guards the subsequent volatile reads until the SQL transaction ends.
 await f.db.exec('BEGIN;SET LOCAL ROLE authenticated');try{
  await f.db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid(1),role:'authenticated',is_anonymous:false})]);
  const r=await f.db.query("SELECT public.pkc_weekly_availability_v1('read','{}'::jsonb) v");assert.equal(r.rows[0].v.context_key,next.context_key);
  const locks=await f.db.query("SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND classid=20270124 AND objid=927 AND granted");assert(locks.rows[0].n>0,'weekly read must hold the season advisory lock');
 }finally{await f.db.exec('ROLLBACK');}
 }finally{await f.db.close();}});

test('accepted roster remains authoritative but revoked current eligibility denies access, vote count and captain final',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成录取队');await f.approve(3);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);await agree(f,3);await control(f,'sync',policy);
 await f.db.query(`INSERT INTO ${ns}.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size) VALUES('2027-spring',$1,'合成录取队',$2,1,5)`,[t,uid(1)]);for(const n of [1,3])await f.db.query(`INSERT INTO ${ns}.accepted_members(season,team_id,user_id,alias) VALUES('2027-spring',$1,$2,$3)`,[t,uid(n),'合成'+n]);
 await f.db.query(`INSERT INTO ${ns}.accepted_proofs SELECT '2027-spring',$1,'synthetic-proof','spring-2027-2026-12-26-v1',jsonb_agg(jsonb_build_object('user_id',m.user_id,'membership_id',m.membership_id,'eligibility_version',p.eligibility_version)) FROM ${ns}.spring_members m JOIN ${ns}.spring_profiles p USING(user_id) WHERE m.team_id=$1`,[t]);
 // Closing real intake, unlike revocation, does not invalidate qualified accepted players.
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET enabled=false; UPDATE ${ns}.season SET opened_at=NULL`);
 const ballot={week_start:second,policy_revision:1,revision:0,slots:[second+'T18:00+08:00'],note:'原录取队员备注'};
 const before=await read(f,3);assert(before.weeks.find(w=>w.week_start===second).can_vote);await vote(f,3,{...ballot,context_key:before.context_key});
 const c=await read(f,1),cw=c.weeks.find(w=>w.week_start===second);assert.equal(cw.member_count,2);assert.equal(cw.responded_count,1);assert(JSON.stringify(cw.team_notes).includes(ballot.note));
 await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=false WHERE user_id=$1`,[uid(3)]);
 assert.equal((await f.db.query(`SELECT count(*)::int n FROM ${ns}.accepted_members WHERE season='2027-spring' AND user_id=$1`,[uid(3)])).rows[0].n,1);
 const revoked=await read(f,3);assert.equal(revoked.enabled,false);assert.deepEqual(revoked.weeks,[]);await assert.rejects(vote(f,3,{...ballot,revision:1,context_key:before.context_key}));
 const without=(await read(f,1)).weeks.find(w=>w.week_start===second);assert.equal(without.member_count,1);assert.equal(without.responded_count,0);assert(!JSON.stringify(without.team_notes).includes(ballot.note));
 // A later qualification epoch may access its current roster, but not resurrect
 // a prior proof-bound ballot even though the accepted_members row never changed.
 await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=true,eligibility_version=eligibility_version+1 WHERE user_id=$1`,[uid(3)]);
 const renewed=await read(f,3);assert(renewed.accepted);assert.notEqual(renewed.context_key,before.context_key);const rw=renewed.weeks.find(w=>w.week_start===second);assert.equal(rw.my_revision,0);assert.deepEqual(rw.my_selection,[]);assert.equal(rw.responded_count,0);await assert.rejects(vote(f,3,{...ballot,context_key:before.context_key}));await vote(f,3,{...ballot,note:'重新核验后新意见',context_key:renewed.context_key});
 await f.db.query(`UPDATE ${ns}.spring_profiles SET eligible=false WHERE user_id=$1`,[uid(1)]);assert.equal((await read(f,1)).enabled,false);await assert.rejects(save(f,1,{...payload(0,second),context_key:c.context_key}));assert.equal((await read(f,3)).weeks.find(w=>w.week_start===second).member_count,1);
 }finally{await f.db.close();}});

test('draft team revision fences role ABA without dropping unaffected member votes',async()=>{const f=await fixture();try{
 await f.open();const t=await team(f,1,'合成转让队');await f.approve(3);await f.db.query(`INSERT INTO ${ns}.spring_members(user_id,team_id) VALUES($1,$2)`,[uid(3),t]);await agree(f,3);await control(f,'sync',policy);
 const memberBefore=await read(f,3);await vote(f,3,{week_start:first,policy_revision:1,revision:0,slots:[first+'T18:00+08:00'],note:'队员历史意见',context_key:memberBefore.context_key});
 const previous=await read(f,1);const stale={...payload(),context_key:previous.context_key};
 // Exact state of a captain A→B→A transfer round-trip: captain/member
 // identity returns to the original role, while monotonic team revision changes.
 await f.db.query(`UPDATE ${ns}.spring_teams SET captain_id=$1,revision=revision+1 WHERE id=$2`,[uid(3),t]);await f.db.query(`UPDATE ${ns}.spring_teams SET captain_id=$1,revision=revision+1 WHERE id=$2`,[uid(1),t]);
 await assert.rejects(save(f,1,stale));const current=await read(f,1);assert.notEqual(current.context_key,previous.context_key);assert.equal(current.is_captain,true);assert.equal(current.weeks[0].revision,0);assert.equal(current.weeks[0].responded_count,1);assert.equal(current.weeks[0].slots[0].available_count,1);
 const memberAfter=await read(f,3);assert.notEqual(memberAfter.context_key,memberBefore.context_key);assert.equal(memberAfter.weeks[0].my_revision,1);assert.equal(memberAfter.weeks[0].my_note,'队员历史意见');await save(f,1,{...payload(),context_key:current.context_key});
 }finally{await f.db.close();}});
