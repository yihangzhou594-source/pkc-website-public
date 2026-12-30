-- Dedicated read-only queue credential; not valid for account closure execution or other RPCs.
BEGIN;
CREATE TABLE IF NOT EXISTS pkc_google_link.review_gate(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,key_hash text CHECK(key_hash~'^[0-9a-f]{64}$'));
INSERT INTO pkc_google_link.review_gate(singleton,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
ALTER TABLE pkc_google_link.review_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_google_link.review_gate FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_google_link.review_control() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE h text:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-google-link-review','');
BEGIN
 IF auth.uid() IS NOT NULL OR h !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_google_link.review_gate WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(h,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'link_review_authority_unavailable' USING ERRCODE='42501'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.pkc_oa_google_link_queue_v1() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r pkc_google_link.requests;items jsonb:='[]'::jsonb;blockers text[];fp bytea;
BEGIN
 PERFORM pkc_google_link.review_control();
 -- A review is never an execution authorization, even when screening finds no blockers.
 FOR r IN SELECT * FROM pkc_google_link.requests WHERE confirmed_at IS NOT NULL AND cancelled_at IS NULL AND expires_at>clock_timestamp() ORDER BY confirmed_at,request_id LIMIT 100 LOOP
  blockers:=ARRAY['manual_inventory_required'];
  BEGIN
   fp:=pkc_google_link.source_identity(r.source_user);
   IF fp IS DISTINCT FROM r.provider_fingerprint THEN blockers:=array_append(blockers,'source_changed'); END IF;
  EXCEPTION WHEN OTHERS THEN blockers:=array_append(blockers,'source_changed'); END;
  IF NOT EXISTS(SELECT FROM public.site_accounts s JOIN auth.users u ON u.id=s.user_id AND u.deleted_at IS NULL
     WHERE s.user_id=r.target_user AND u.email=s.university_id||'@accounts.legacy.pkc.example.invalid'
      AND pkc_google_link.fingerprint(r.request_id::text||':'||s.university_id)=r.target_uid_fingerprint)
     OR EXISTS(SELECT FROM auth.identities WHERE user_id=r.target_user AND provider='google') THEN blockers:=array_append(blockers,'target_changed'); END IF;
  -- The service must use exact subjects only for local inventory and recusal;
  -- browser-facing responses MUST strip source_subject and target_subject.
  items:=items||jsonb_build_array(jsonb_build_object('request_id',r.request_id,'source_subject',r.source_user,'target_subject',r.target_user,
    'requested_at',r.created_at,'confirmed_at',r.confirmed_at,'expires_at',r.expires_at,'state','awaiting_staff_review','blockers',to_jsonb(blockers)));
 END LOOP;
 RETURN jsonb_build_object('requests',items);
END $$;
REVOKE ALL ON FUNCTION pkc_google_link.review_control(),public.pkc_oa_google_link_queue_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_google_link_queue_v1() TO anon;
COMMIT;
