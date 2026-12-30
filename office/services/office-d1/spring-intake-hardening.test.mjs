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
 if(process.env.PKC_INTAKE_HARDENING!=='0')await db.exec(await readFile(new URL('spring-intake-hardening-20261229.sql',import.meta.url),'utf8'));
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
 return {db,auth,apply,lobby,queue,action,card,open,close,approve};
}

test('manual close immediately disables real preregistration, card proof, and pending review',async()=>{const f=await fixture();try{
 await f.open();await f.apply(1);assert.equal((await f.card(1,1)).available,true);assert.equal((await f.queue(9)).length,1);
 await f.close();const state=await f.auth(1,'SELECT public.pkc_spring_application_v2() v');assert.equal(state.real_intake,false);
 await assert.rejects(f.apply(2));assert.equal((await f.card(1,1)).available,false);await assert.rejects(f.queue(9));
 await f.open();assert.equal((await f.card(1,1)).available,true);assert.equal((await f.queue(9)).length,1);
}finally{await f.db.close();}});

test('closed recruitment retains names only, and cannot accept join or time commitment',async()=>{const f=await fixture();try{
 await f.open();await f.approve(1);await f.approve(2);await f.approve(3);
 const created=await f.action(1,'create',{name:'合成队甲'});await f.action(1,'recruit',{revision:created.own.revision,lanes:['中路']});
 let openLobby=await f.lobby(2);assert.equal(openLobby.teams[0].contact,'synthetic_contact_1');assert.equal((await f.lobby(1)).free_players.length,2);
 await f.action(2,'request',{team:openLobby.teams[0].team,revision:openLobby.teams[0].revision});const pending=(await f.lobby(1)).requests[0];
 const before=await f.auth(1,'SELECT public.pkc_spring_review_v2() v');assert.equal(before.can_confirm,true);
 await f.close();const closed=await f.lobby(2);assert.deepEqual(closed.teams,[{name:'合成队甲'}]);assert.deepEqual((await f.lobby(1)).free_players,[]);assert.deepEqual((await f.lobby(1)).requests,[]);
 assert(!JSON.stringify(closed).includes('synthetic_contact_'));await assert.rejects(f.action(1,'accept',{request:pending.request}));
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_review_v2() v')).can_confirm,false);
 await assert.rejects(f.auth(1,'SELECT public.pkc_spring_confirm_v2($1,$2,true) v',[before.membership_id,before.version]));
 await f.open();assert.equal((await f.lobby(1)).requests.length,1);
}finally{await f.db.close();}});


test('obsolete policy consent cannot occupy the live qualification queue',async()=>{const f=await fixture();try{
 await f.open();await f.apply(1);assert.equal((await f.queue(9)).length,1);
 await f.db.exec(`UPDATE ${ns}.spring_intake_gate SET pics_version='fixture-pics-v2',card_version='fixture-card-v2'`);
 assert.deepEqual(await f.queue(9),[]);
 await f.auth(1,'SELECT public.pkc_spring_apply_v2($1,$2,$3,$4,true,true) v',[1,JSON.stringify(fields(1)),'fixture-pics-v2','fixture-card-v2']);
 assert.equal((await f.queue(9))[0].version,2);
}finally{await f.db.close();}});

test('full capacity removes recruiting contacts but preserves successful team receipt and exact retry',async()=>{const f=await fixture();try{
 await f.open();for(let n=1;n<=6;n++)await f.approve(n);
 await f.db.exec(`UPDATE ${ns}.season SET capacity=1`);
 const created=await f.action(1,'create',{name:'合成满额队'});await f.action(1,'recruit',{revision:created.own.revision,lanes:['中路']});
 for(let n=2;n<=5;n++){const target=(await f.lobby(n)).teams[0];await f.action(n,'request',{team:target.team,revision:target.revision});const pending=(await f.lobby(1)).requests[0];await f.action(1,'accept',{request:pending.request});}
 for(let n=1;n<=5;n++){const review=await f.auth(n,'SELECT public.pkc_spring_review_v2() v');await f.auth(n,'SELECT public.pkc_spring_confirm_v2($1,$2,true) v',[review.membership_id,review.version]);}
 const approved=await f.auth(1,'SELECT public.pkc_spring_review_v2() v');assert.equal(approved.state,'ready');
 const slot=await f.auth(1,'SELECT public.pkc_spring_submit_v2($1,$2,true) v',[approved.team_id,approved.revision]);assert.equal(slot,1);
 assert.deepEqual((await f.lobby(6)).teams,[{name:'合成满额队'}]);assert.deepEqual((await f.lobby(1)).free_players,[]);await assert.rejects(f.apply(7));
 assert.equal((await f.auth(1,'SELECT public.pkc_spring_review_v2() v')).state,'accepted');
 assert.equal(await f.auth(1,'SELECT public.pkc_spring_submit_v2($1,$2,true) v',[approved.team_id,approved.revision]),1);
}finally{await f.db.close();}});

test('production intake preflight returns only aggregate state and privilege metadata',async()=>{const f=await fixture();try{
 const query=await readFile(new URL('production-intake-preflight.sql',import.meta.url),'utf8');const {rows}=await f.db.query(query);const result=rows[0].production_intake_preflight;
 assert.equal(result.public_state.capacity,20);assert.equal(result.public_state.registration_open,false);assert.equal(result.hardening_installed,true);assert.equal(result.intake_gate_rows,1);assert.equal(result.spring_applications,0);
 assert(result.private_table_list.every(r=>r.rls&&!r.anon_select&&!r.authenticated_select));
 assert(!JSON.stringify(result).includes(hash));
}finally{await f.db.close();}});
