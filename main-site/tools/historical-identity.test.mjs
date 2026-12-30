import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE||'@electric-sql/pglite');
test('UID login remains usable and new accounts never inherit previous profiles or evidence',async()=>{
 const db=new PGlite();
 const id='11111111-1111-4111-8111-111111111111', old='22222222-2222-4222-8222-222222222222', next='33333333-3333-4333-8333-333333333333';
 try{
  await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claims',true)::jsonb $$;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
  CREATE TABLE public.site_accounts(user_id uuid PRIMARY KEY,university_id text UNIQUE,nickname text NOT NULL);
  CREATE TABLE public.profiles(id uuid PRIMARY KEY,university_id text);
  CREATE TABLE public.student_verifications(user_id uuid,uid text);
  CREATE FUNCTION public.claim_uid_account(p_uid text,p_nickname text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
  CREATE FUNCTION public.save_bound_profile(p_real_name text,p_university_id text,p_wechat_id text,p_game_id text,p_highest_rank text,p_peak_score text,p_heroes text,p_lane text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  CREATE FUNCTION public.save_bound_profile(p_real_name text,p_university_id text,p_wechat_id text,p_game_id text,p_highest_rank text,p_peak_score text,p_heroes text,p_lane text,p_backup_lane text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  CREATE FUNCTION public.reserve_student_verification(p_uid text,p_document_type text,p_object_key text,p_original_name text,p_content_type text,p_byte_size bigint) RETURNS void LANGUAGE sql AS $$ SELECT $$;
  CREATE FUNCTION public.is_reserved_verification_upload(p_object_key text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  `);
  await db.query('INSERT INTO public.site_accounts VALUES($1,$2,$3)',[id,'3030000001','existing']);
  await db.query('INSERT INTO public.profiles VALUES($1,$2)',[old,'3030000002']);
  await db.query('INSERT INTO public.student_verifications VALUES($1,$2)',[old,'3030000002']);
  await db.exec(await readFile(new URL('../database/isolate-historical-identity-20261229.sql',import.meta.url),'utf8'));
  const as=async(subject,uid,anonymous=false)=>{await db.exec('BEGIN;SET LOCAL ROLE authenticated');try{await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:subject,role:'authenticated',is_anonymous:anonymous,email:uid+'@accounts.legacy.pkc.example.invalid'})]);const r=await db.query('SELECT public.claim_uid_account($1,$2) v',[uid,'new']);await db.exec('COMMIT');return r.rows[0].v;}catch(e){await db.exec('ROLLBACK');throw e;}};
  assert.deepEqual(await as(id,'3030000001'),{participant:false,nickname:'existing'});
  assert.deepEqual(await as(next,'3030000002'),{participant:false,nickname:'new'});
  await assert.rejects(as(old,'3030000001'),/uid_account_denied/);
  await assert.rejects(as(old,'3030000003',true),/uid_account_denied/);
  assert.deepEqual((await db.query('SELECT * FROM public.profiles')).rows,[{id:old,university_id:'3030000002'}]);
  assert.deepEqual((await db.query('SELECT * FROM public.student_verifications')).rows,[{user_id:old,uid:'3030000002'}]);
  await db.exec('SET ROLE authenticated');
  assert.equal((await db.query("SELECT public.is_reserved_verification_upload('fake') v")).rows[0].v,false);
  await assert.rejects(db.query("SELECT public.reserve_student_verification(NULL,NULL,NULL,NULL,NULL,NULL)"),/permission denied/);
  await db.exec('RESET ROLE');
 }finally{await db.close();}
});
