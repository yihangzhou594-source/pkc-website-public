-- 2027 Spring: previous uploads and roster identities are not eligibility.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.claim_uid_account(p_uid text,p_nickname text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); uid text:=btrim(p_uid); chosen text:=btrim(p_nickname); own public.site_accounts;
BEGIN
 IF actor IS NULL OR auth.jwt()->>'role' IS DISTINCT FROM 'authenticated' OR auth.jwt()->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
 OR uid IS NULL OR uid !~ '^303[0-9]{7}$' OR lower(coalesce(auth.jwt()->>'email',''))<>uid||'@accounts.legacy.pkc.example.invalid'
 THEN RAISE EXCEPTION 'uid_account_denied'; END IF;
 SELECT * INTO own FROM public.site_accounts WHERE user_id=actor FOR UPDATE;
 IF FOUND THEN
  IF own.university_id IS DISTINCT FROM uid THEN RAISE EXCEPTION 'uid_account_denied'; END IF;
  RETURN jsonb_build_object('participant',false,'nickname',own.nickname);
 END IF;
 IF chosen IS NULL OR char_length(chosen) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'uid_account_invalid'; END IF;
 INSERT INTO public.site_accounts(user_id,university_id,nickname) VALUES(actor,uid,chosen) ON CONFLICT DO NOTHING;
 SELECT * INTO own FROM public.site_accounts WHERE user_id=actor;
 IF NOT FOUND OR own.university_id IS DISTINCT FROM uid THEN RAISE EXCEPTION 'uid_account_denied'; END IF;
 -- New UID accounts never move, delete or adopt a historical profile, roster, invitation or evidence.
 RETURN jsonb_build_object('participant',false,'nickname',own.nickname);
END $$;
CREATE OR REPLACE FUNCTION public.save_bound_profile(p_real_name text,p_university_id text,p_wechat_id text,p_game_id text,p_highest_rank text,p_peak_score text,p_heroes text,p_lane text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'legacy_profile_binding_disabled'; END $$;
CREATE OR REPLACE FUNCTION public.save_bound_profile(p_real_name text,p_university_id text,p_wechat_id text,p_game_id text,p_highest_rank text,p_peak_score text,p_heroes text,p_lane text,p_backup_lane text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'legacy_profile_binding_disabled'; END $$;
CREATE OR REPLACE FUNCTION public.reserve_student_verification(p_uid text,p_document_type text,p_object_key text,p_original_name text,p_content_type text,p_byte_size bigint)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'legacy_verification_upload_disabled'; END $$;
CREATE OR REPLACE FUNCTION public.is_reserved_verification_upload(p_object_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION public.claim_uid_account(text,text),public.save_bound_profile(text,text,text,text,text,text,text,text),public.save_bound_profile(text,text,text,text,text,text,text,text,text),public.reserve_student_verification(text,text,text,text,text,bigint),public.is_reserved_verification_upload(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_uid_account(text,text),public.is_reserved_verification_upload(text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;