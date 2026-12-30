import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {PGlite}=createRequire(import.meta.url)(process.env.PKC_PGLITE_MODULE||'@electric-sql/pglite');
test('legacy RPCs are revoked from API roles, stripped of definer privileges and preserve accounts',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
  CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
  CREATE TABLE public.site_accounts(id int primary key,nickname text);
  INSERT INTO public.site_accounts VALUES(1,'synthetic');
  CREATE FUNCTION public.reset_uid_password(p_uid text,p_nickname text,p_new_password text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT jsonb_build_object('test',true) $$;
  CREATE FUNCTION public.get_registration_directory() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT jsonb_build_object('test',true) $$;
  CREATE FUNCTION public.restore_verified_identity(p_uid text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT jsonb_build_object('test',true) $$;
  GRANT EXECUTE ON FUNCTION public.reset_uid_password(text,text,text),public.get_registration_directory(),public.restore_verified_identity(text) TO anon,authenticated,service_role;
  `);
  await db.exec(await readFile(new URL('../database/disable-legacy-identity-recovery-20261229.sql',import.meta.url),'utf8'));
  const {rows}=await db.query("SELECT p.proname,p.prosecdef,has_function_privilege('anon',p.oid,'EXECUTE') a,has_function_privilege('authenticated',p.oid,'EXECUTE') b,has_function_privilege('service_role',p.oid,'EXECUTE') c FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('reset_uid_password','get_registration_directory','restore_verified_identity') ORDER BY p.proname");
  assert.equal(rows.length,3);for(const row of rows)assert(!row.prosecdef&&!row.a&&!row.b&&!row.c);
  assert.deepEqual((await db.query('SELECT * FROM public.site_accounts')).rows,[{id:1,nickname:'synthetic'}]);
  assert.equal((await db.query("SELECT public.reset_uid_password(NULL,NULL,NULL) AS v")).rows[0].v.ok,false);
  for(const role of ['anon','authenticated','service_role']){
   await db.exec('SET ROLE '+role);
   for(const sql of ['SELECT public.get_registration_directory()','SELECT public.reset_uid_password(NULL,NULL,NULL)','SELECT public.restore_verified_identity(NULL)'])await assert.rejects(db.query(sql),/permission denied/);
   await db.exec('RESET ROLE');
  }
 }finally{await db.close();}
});
