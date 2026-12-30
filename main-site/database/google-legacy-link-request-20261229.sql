-- Request-only dual proof for assisted Google identity release and native re-link.
-- Depends on account-closure-request-20261229.sql. No auth/commerce mutation.
BEGIN;
CREATE SCHEMA IF NOT EXISTS pkc_google_link;
REVOKE ALL ON SCHEMA pkc_google_link FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE IF NOT EXISTS pkc_google_link.gate(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO pkc_google_link.gate VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pkc_google_link.requests(
 request_id uuid PRIMARY KEY,source_user uuid NOT NULL,source_session uuid NOT NULL,
 provider_fingerprint bytea NOT NULL,target_uid_fingerprint bytea NOT NULL,
 target_user uuid,target_session uuid,created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,proved_at timestamptz,confirmed_at timestamptz,cancelled_at timestamptz,
 CHECK(source_user IS DISTINCT FROM target_user),
 CHECK((target_user IS NULL)=(target_session IS NULL)),
 CHECK((target_user IS NULL)=(proved_at IS NULL)),
 CHECK(expires_at>created_at),
 CHECK(confirmed_at IS NULL OR proved_at IS NOT NULL));
ALTER TABLE pkc_google_link.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_google_link.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA pkc_google_link FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION pkc_google_link.actor_for(p_method text) RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=pkc_account_closure.actor(true);j jsonb:=auth.jwt();
BEGIN
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(j->'amr') x
   WHERE x->>'method'=p_method AND CASE WHEN jsonb_typeof(x->'timestamp')='number' AND length(x->>'timestamp')<=16
    THEN (x->>'timestamp')::numeric BETWEEN extract(epoch FROM clock_timestamp())-300 AND extract(epoch FROM clock_timestamp())+5 ELSE false END)
 THEN RAISE EXCEPTION 'link_proof_required' USING ERRCODE='28000'; END IF;
 RETURN a;
END $$;
CREATE OR REPLACE FUNCTION pkc_google_link.fingerprint(p_text text) RETURNS bytea
 LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$ SELECT sha256(convert_to(p_text,'UTF8')) $$;

-- A source must remain a single Google identity and not already be a legacy account.
-- The closure blockers are a minimum screen only, NOT a complete historical inventory.
CREATE OR REPLACE FUNCTION pkc_google_link.source_identity(p_actor uuid) RETURNS bytea
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE fp bytea;
BEGIN
 IF EXISTS(SELECT FROM public.site_accounts WHERE user_id=p_actor)
 OR cardinality(pkc_account_closure.blockers(p_actor))>0
 OR EXISTS(SELECT FROM pkc_account_closure.requests WHERE user_id=p_actor AND cancelled_at IS NULL)
 OR (SELECT count(*) FROM auth.identities WHERE user_id=p_actor)<>1
 THEN RAISE EXCEPTION 'link_manual_review_required' USING ERRCODE='55000'; END IF;
 SELECT pkc_google_link.fingerprint(provider_id) INTO fp FROM auth.identities WHERE user_id=p_actor AND provider='google' AND provider_id IS NOT NULL AND provider_id<>'';
 IF fp IS NULL THEN RAISE EXCEPTION 'link_manual_review_required' USING ERRCODE='55000'; END IF;
 RETURN fp;
END $$;
CREATE OR REPLACE FUNCTION pkc_google_link.state(p_row pkc_google_link.requests) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('request_id',p_row.request_id,'state',
 CASE WHEN p_row.cancelled_at IS NOT NULL THEN 'cancelled'
 WHEN p_row.expires_at<=clock_timestamp() THEN 'expired'
 WHEN p_row.confirmed_at IS NOT NULL THEN 'awaiting_staff_review'
 WHEN p_row.proved_at IS NOT NULL THEN 'legacy_proved' ELSE 'source_proved' END,
 'expires_at',p_row.expires_at)
$$;
CREATE OR REPLACE FUNCTION public.pkc_google_link_request_v1(p_action text,p_request_id uuid,p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid;sid uuid;r pkc_google_link.requests;now_at timestamptz;legacy_uid text;fp bytea;
BEGIN
 IF p_request_id IS NULL OR p_request_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
 a:=pkc_account_closure.actor(false);sid:=(auth.jwt()->>'session_id')::uuid;
 -- All requests serialize on the exact capability; no supplied user UUID trusted.
 PERFORM pg_advisory_xact_lock(hashtextextended('pkc_google_link:'||p_request_id::text,0));
 SELECT * INTO r FROM pkc_google_link.requests WHERE request_id=p_request_id FOR UPDATE;
 IF p_action='cancel' THEN
  IF r.request_id IS NULL OR (a<>r.source_user AND a IS DISTINCT FROM r.target_user) THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  UPDATE pkc_google_link.requests SET cancelled_at=coalesce(cancelled_at,clock_timestamp()) WHERE request_id=p_request_id RETURNING * INTO r;
  RETURN pkc_google_link.state(r);
 END IF;
 IF p_action='read' THEN
  IF r.request_id IS NULL OR (a<>r.source_user AND a IS DISTINCT FROM r.target_user) THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  RETURN pkc_google_link.state(r);
 END IF;
 IF NOT coalesce((SELECT enabled FROM pkc_google_link.gate WHERE singleton),false) THEN RAISE EXCEPTION 'link_request_unavailable' USING ERRCODE='55000'; END IF;
 now_at:=clock_timestamp();
 IF p_action='begin' THEN
  PERFORM pkc_google_link.actor_for('oauth');
  legacy_uid:=p_payload->>'uid';
  IF jsonb_typeof(p_payload->'uid') IS DISTINCT FROM 'string' OR legacy_uid !~ '^303[0-9]{7}$' OR p_payload->>'confirm' IS DISTINCT FROM 'REQUEST ASSISTED LINK' THEN
   RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  fp:=pkc_google_link.source_identity(a);
  IF r.request_id IS NOT NULL THEN
   IF r.source_user<>a OR r.source_session<>sid OR r.provider_fingerprint<>fp OR r.target_uid_fingerprint<>pkc_google_link.fingerprint(p_request_id::text||':'||legacy_uid)
   THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
   RETURN pkc_google_link.state(r);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pkc_google_link_source:'||a::text,0));
  IF EXISTS(SELECT FROM pkc_google_link.requests WHERE source_user=a AND cancelled_at IS NULL AND expires_at>now_at) THEN RAISE EXCEPTION 'link_request_pending' USING ERRCODE='55000'; END IF;
  INSERT INTO pkc_google_link.requests(request_id,source_user,source_session,provider_fingerprint,target_uid_fingerprint,created_at,expires_at)
   VALUES(p_request_id,a,sid,fp,pkc_google_link.fingerprint(p_request_id::text||':'||legacy_uid),now_at,now_at+interval '5 minutes') RETURNING * INTO r;
  RETURN pkc_google_link.state(r);
 END IF;
 IF r.request_id IS NULL OR r.cancelled_at IS NOT NULL OR r.expires_at<=now_at THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
 IF p_action='prove_legacy' THEN
  PERFORM pkc_google_link.actor_for('password');
  IF p_payload->>'confirm' IS DISTINCT FROM 'KEEP MY LEGACY ACCOUNT' OR a=r.source_user OR
   EXISTS(SELECT FROM auth.identities WHERE user_id=a AND provider='google')
  THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  SELECT s.university_id INTO legacy_uid FROM public.site_accounts s JOIN auth.users u ON u.id=s.user_id
   WHERE s.user_id=a AND u.email=s.university_id||'@accounts.legacy.pkc.example.invalid';
  IF legacy_uid IS NULL OR pkc_google_link.fingerprint(p_request_id::text||':'||legacy_uid)<>r.target_uid_fingerprint THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  IF r.target_user IS NOT NULL THEN
   IF r.target_user<>a OR r.target_session<>sid THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
   RETURN pkc_google_link.state(r);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pkc_google_link_target:'||a::text,0));
  IF EXISTS(SELECT FROM pkc_google_link.requests WHERE target_user=a AND cancelled_at IS NULL AND expires_at>now_at) THEN RAISE EXCEPTION 'link_request_pending' USING ERRCODE='55000'; END IF;
  UPDATE pkc_google_link.requests SET target_user=a,target_session=sid,proved_at=now_at WHERE request_id=p_request_id RETURNING * INTO r;
  RETURN pkc_google_link.state(r);
 ELSIF p_action='confirm' THEN
  PERFORM pkc_google_link.actor_for('oauth');
  IF p_payload->>'confirm' IS DISTINCT FROM 'REVIEW EMPTY GOOGLE ACCOUNT FOR RELEASE' OR a<>r.source_user OR sid<>r.source_session
   OR r.target_user IS NULL OR pkc_google_link.source_identity(a)<>r.provider_fingerprint
   OR EXISTS(SELECT FROM auth.identities WHERE user_id=r.target_user AND provider='google')
   OR NOT EXISTS(SELECT FROM public.site_accounts s JOIN auth.users u ON u.id=s.user_id AND u.deleted_at IS NULL
     WHERE s.user_id=r.target_user AND u.email=s.university_id||'@accounts.legacy.pkc.example.invalid'
     AND pkc_google_link.fingerprint(p_request_id::text||':'||s.university_id)=r.target_uid_fingerprint)
  THEN RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023'; END IF;
  UPDATE pkc_google_link.requests SET confirmed_at=coalesce(confirmed_at,now_at),expires_at=CASE WHEN confirmed_at IS NULL THEN now_at+interval '24 hours' ELSE expires_at END WHERE request_id=p_request_id RETURNING * INTO r;
  RETURN pkc_google_link.state(r);
 END IF;
 RAISE EXCEPTION 'link_request_invalid' USING ERRCODE='22023';
END $$;
-- Recovery is scoped to the caller's own source request; no request ID in browser storage.
CREATE OR REPLACE FUNCTION public.pkc_google_link_request_status_v1() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=pkc_account_closure.actor(false);r pkc_google_link.requests;enabled_now boolean;
BEGIN
 SELECT enabled INTO enabled_now FROM pkc_google_link.gate WHERE singleton;
 SELECT * INTO r FROM pkc_google_link.requests WHERE source_user=a AND cancelled_at IS NULL AND expires_at>clock_timestamp() ORDER BY created_at DESC LIMIT 1;
 IF r.request_id IS NULL THEN RETURN jsonb_build_object('enabled',coalesce(enabled_now,false),'state','none','request_id',NULL,'expires_at',NULL); END IF;
 RETURN pkc_google_link.state(r)||jsonb_build_object('enabled',coalesce(enabled_now,false));
END $$;
REVOKE ALL ON FUNCTION public.pkc_google_link_request_status_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_google_link_request_status_v1() TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pkc_google_link FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.pkc_google_link_request_v1(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_google_link_request_v1(text,uuid,jsonb) TO authenticated;
COMMIT;
