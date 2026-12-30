-- Approved production migration; three legacy RPCs retired. Existing accounts, histories and current registration untouched.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.reset_uid_password(p_uid text,p_nickname text,p_new_password text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('ok',false,'message','自助密码找回已停用，请联系赛事工作人员核实身份。')
$$;
CREATE OR REPLACE FUNCTION public.get_registration_directory()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT '[]'::jsonb $$;
CREATE OR REPLACE FUNCTION public.restore_verified_identity(p_uid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'legacy_identity_restore_disabled'; END $$;
REVOKE ALL ON FUNCTION public.reset_uid_password(text,text,text),public.get_registration_directory(),public.restore_verified_identity(text) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;