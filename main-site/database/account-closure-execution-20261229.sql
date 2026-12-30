-- Phase 2 candidate: exact closure quarantine and verification. No direct Auth-table writes.
BEGIN;
CREATE TABLE IF NOT EXISTS pkc_account_closure.execution_gate(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,review_enabled boolean NOT NULL DEFAULT false,key_hash text CHECK(key_hash ~ '^[0-9a-f]{64}$'),jwt_lifetime_seconds int CHECK(jwt_lifetime_seconds BETWEEN 60 AND 86400),configuration_checked_at timestamptz);
ALTER TABLE pkc_account_closure.execution_gate ADD COLUMN IF NOT EXISTS review_enabled boolean NOT NULL DEFAULT false;
INSERT INTO pkc_account_closure.execution_gate(singleton,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pkc_account_closure.execution(
 request_id uuid PRIMARY KEY REFERENCES pkc_account_closure.requests(request_id),user_id uuid NOT NULL,chair_id uuid NOT NULL, fence_id uuid NOT NULL UNIQUE,
 reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),quarantined_at timestamptz,released_at timestamptz,verified_auth_at timestamptz,completed_at timestamptz,
 CHECK(completed_at IS NULL OR verified_auth_at IS NOT NULL),CHECK(released_at IS NULL OR quarantined_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS closure_one_live_execution ON pkc_account_closure.execution(user_id) WHERE released_at IS NULL;
ALTER TABLE pkc_account_closure.execution_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_account_closure.execution ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_account_closure.execution_gate,pkc_account_closure.execution FROM PUBLIC,anon,authenticated,service_role;
-- Per-account exclusive transaction fence. The hook and request/cancel/reserve/quarantine/verify
-- use the SAME key. Exclusive (rather than shared) avoids two request/cancel calls upgrading
-- shared locks into a deadlock. The post-lock VOLATILE query uses a fresh READ COMMITTED snapshot.
CREATE OR REPLACE FUNCTION pkc_account_closure.lock_subject(p_subject uuid) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_subject IS NULL THEN RETURN; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'closure_transaction_isolation' USING ERRCODE='25000'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('pkc_account_closure:'||p_subject::text,0));
END $$;
CREATE OR REPLACE FUNCTION pkc_account_closure.assert_active_subject(p_subject uuid) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_subject IS NULL THEN RETURN; END IF;
 PERFORM pkc_account_closure.lock_subject(p_subject);
 IF EXISTS(SELECT FROM pkc_account_closure.execution WHERE user_id=p_subject AND quarantined_at IS NOT NULL) THEN RAISE EXCEPTION 'account_unavailable' USING ERRCODE='42501'; END IF;
END $$;
-- Deny all Data API access for quarantined/closed subjects; hold the fence through the actual request commit.
CREATE OR REPLACE FUNCTION public.pkc_account_closure_pre_request_v1() RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM pkc_account_closure.assert_active_subject(auth.uid()); END $$;
-- Service proxy calls may have no auth.uid() or a different approving user. Protect actual
-- target writes independently at the table boundary; leave owner-reviewed exact privacy DELETEs possible.
CREATE OR REPLACE FUNCTION pkc_account_closure.fence_target_write() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE new_subject uuid;old_subject uuid;
BEGIN
 new_subject:=(to_jsonb(NEW)->>TG_ARGV[0])::uuid;
 IF TG_OP='UPDATE' THEN old_subject:=(to_jsonb(OLD)->>TG_ARGV[0])::uuid; END IF;
 IF old_subject IS NOT NULL AND old_subject<>new_subject THEN
  PERFORM pkc_account_closure.assert_active_subject(least(old_subject,new_subject));
  PERFORM pkc_account_closure.assert_active_subject(greatest(old_subject,new_subject));
 ELSE PERFORM pkc_account_closure.assert_active_subject(new_subject); END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE r record;BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public','site_accounts','user_id'),
 ('pkc_points_wallet','accounts','user_id'),('pkc_points_wallet','entries','user_id'),('pkc_points_shop','orders','user_id'),
 ('pkc_oa_enrollment','spring_application','user_id'),('pkc_oa_enrollment','spring_profiles','user_id'),
 ('pkc_oa_enrollment','spring_recruitment_profile','user_id'),('pkc_oa_enrollment','spring_members','user_id'),
 ('pkc_oa_enrollment','spring_teams','captain_id'),('pkc_oa_enrollment','spring_join_requests','user_id'),
 ('pkc_oa_enrollment','accepted_members','user_id'),('pkc_oa_enrollment','spring_reviewers','user_id'),
 ('pkc_oa_enrollment','spring_application_consent','applicant'),('pkc_oa_enrollment','spring_card_identity_result','applicant'),
 ('pkc_oa_enrollment','spring_review_log','applicant_id'),('pkc_oa_enrollment','spring_review_log','reviewer_id'),
 ('pkc_oa_enrollment','spring_card_reviewer_bindings','reviewer_subject'),('pkc_oa_enrollment','spring_card_qualification_intents','reviewer_subject'),('pkc_oa_enrollment','spring_card_qualification_receipts','reviewer_subject'),
 ('pkc_oa_enrollment','spring_captain_transfers','from_user'),('pkc_oa_enrollment','spring_captain_transfers','to_user'),
 ('pkc_oa_enrollment','weekly_availability_votes','voter'),('pkc_oa_enrollment','weekly_availability_submissions','submitted_by'),('pkc_oa_enrollment','weekly_availability_consents','user_id')
 ) AS targets(schema_name,table_name,subject_column) LOOP
  IF NOT EXISTS(SELECT FROM information_schema.columns c WHERE c.table_schema=r.schema_name AND c.table_name=r.table_name AND c.column_name=r.subject_column AND c.udt_name='uuid') THEN RAISE EXCEPTION 'missing_closure_target %.%.%',r.schema_name,r.table_name,r.subject_column; END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I.%I','pkc_closure_fence_'||r.subject_column,r.schema_name,r.table_name);
  EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I.%I FOR EACH ROW EXECUTE FUNCTION pkc_account_closure.fence_target_write(%L)','pkc_closure_fence_'||r.subject_column,r.schema_name,r.table_name,r.subject_column);
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.pkc_account_closure_pre_request_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_account_closure_pre_request_v1() TO anon,authenticated,service_role;
-- Install the hook as a separately reviewed explicit operation. Never silently replace an existing project pre-request hook.
CREATE OR REPLACE FUNCTION pkc_account_closure.hook_installed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pg_db_role_setting r JOIN pg_roles p ON p.oid=r.setrole CROSS JOIN LATERAL unnest(r.setconfig) v WHERE p.rolname='authenticator' AND r.setdatabase IN(0,(SELECT oid FROM pg_database WHERE datname=current_database())) AND v='pgrst.db_pre_request=public.pkc_account_closure_pre_request_v1')
 AND NOT EXISTS(SELECT FROM pg_db_role_setting r JOIN pg_roles p ON p.oid=r.setrole CROSS JOIN LATERAL unnest(r.setconfig) v WHERE p.rolname='authenticator' AND r.setdatabase IN(0,(SELECT oid FROM pg_database WHERE datname=current_database())) AND v LIKE 'pgrst.db_pre_request=%' AND v<>'pgrst.db_pre_request=public.pkc_account_closure_pre_request_v1')
$$;
CREATE OR REPLACE FUNCTION pkc_account_closure.gate_checked() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_account_closure.hook_installed() AND EXISTS(SELECT FROM pkc_account_closure.execution_gate WHERE singleton AND enabled AND key_hash IS NOT NULL AND jwt_lifetime_seconds IS NOT NULL AND configuration_checked_at IS NOT NULL AND configuration_checked_at>=clock_timestamp()-interval '7 days')
$$;
CREATE OR REPLACE FUNCTION pkc_account_closure.review_control() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE h text:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-account-closure','');
BEGIN IF auth.uid() IS NOT NULL OR h !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_account_closure.execution_gate WHERE singleton AND review_enabled AND key_hash=encode(sha256(convert_to(h,'UTF8')),'hex')) THEN RAISE EXCEPTION 'closure_authority_unavailable' USING ERRCODE='42501'; END IF; END $$;
CREATE OR REPLACE FUNCTION pkc_account_closure.control() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM pkc_account_closure.review_control();IF NOT pkc_account_closure.gate_checked() THEN RAISE EXCEPTION 'closure_authority_unavailable' USING ERRCODE='42501'; END IF; END $$;
-- Minimized operator queue (only opaque request/subject and blocker codes), restricted to dedicated control binding.
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_queue_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM pkc_account_closure.review_control();RETURN jsonb_build_object('execution_enabled',pkc_account_closure.gate_checked(),'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('request_id',r.request_id,'subject',r.user_id,'requested_at',r.requested_at,'state',CASE WHEN e.completed_at IS NOT NULL THEN 'completed' WHEN e.verified_auth_at IS NOT NULL THEN 'auth_verified' WHEN e.quarantined_at IS NOT NULL THEN 'quarantined' WHEN e.request_id IS NOT NULL THEN 'reserved' ELSE 'pending' END,'fence_id',e.fence_id,'chair_id',e.chair_id,'blockers',pkc_account_closure.blockers(r.user_id)) ORDER BY r.requested_at) FROM (SELECT q.* FROM pkc_account_closure.requests q LEFT JOIN pkc_account_closure.execution z USING(request_id) WHERE q.cancelled_at IS NULL ORDER BY (z.completed_at IS NULL) DESC,q.requested_at LIMIT 100) r LEFT JOIN pkc_account_closure.execution e USING(request_id)),'[]'::jsonb));END $$;
-- D1 service has already recorded a durable irreversible fence and rechecked permissions before this exact idempotent call.
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_reserve_v1(p_request uuid,p_subject uuid,p_chair uuid,p_fence uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r pkc_account_closure.requests;e pkc_account_closure.execution;b text[];
BEGIN
 PERFORM pkc_account_closure.control();IF p_request IS NULL OR p_subject IS NULL OR p_chair IS NULL OR p_fence IS NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 PERFORM pkc_account_closure.lock_subject(p_subject);
 SELECT * INTO r FROM pkc_account_closure.requests WHERE request_id=p_request AND user_id=p_subject FOR UPDATE;
 IF r.request_id IS NULL OR r.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 SELECT * INTO e FROM pkc_account_closure.execution WHERE request_id=p_request;
 IF e.request_id IS NOT NULL THEN IF e.released_at IS NOT NULL OR ROW(e.user_id,e.chair_id,e.fence_id) IS DISTINCT FROM ROW(p_subject,p_chair,p_fence) THEN RAISE EXCEPTION 'closure_conflict'; END IF; RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','reserved'); END IF;
 b:=pkc_account_closure.blockers(p_subject);IF cardinality(b)>0 THEN RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','blocked'); END IF;
 INSERT INTO pkc_account_closure.execution(request_id,user_id,chair_id,fence_id) VALUES(p_request,p_subject,p_chair,p_fence);
 RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','reserved');
END $$;
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_quarantine_v1(p_request uuid,p_subject uuid,p_chair uuid,p_fence uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r pkc_account_closure.requests;e pkc_account_closure.execution;b text[];
BEGIN
 PERFORM pkc_account_closure.control();IF p_request IS NULL OR p_subject IS NULL OR p_chair IS NULL OR p_fence IS NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 PERFORM pkc_account_closure.lock_subject(p_subject);
 SELECT * INTO r FROM pkc_account_closure.requests WHERE request_id=p_request AND user_id=p_subject FOR UPDATE;
 IF r.request_id IS NULL OR r.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 SELECT * INTO e FROM pkc_account_closure.execution WHERE request_id=p_request;
 IF e.request_id IS NULL OR e.released_at IS NOT NULL OR ROW(e.user_id,e.chair_id,e.fence_id) IS DISTINCT FROM ROW(p_subject,p_chair,p_fence) THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 IF e.quarantined_at IS NOT NULL THEN RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','quarantined'); END IF;
 b:=pkc_account_closure.blockers(p_subject);IF cardinality(b)>0 THEN RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','blocked'); END IF;
 UPDATE pkc_account_closure.execution SET quarantined_at=clock_timestamp() WHERE request_id=p_request;
 RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','quarantined');
END $$;
-- Release only an exact still-reserved request with durable D1 non-fence proof asserted by
-- authorized OA service; the D1 intent makes any later fence impossible. Never release quarantines.
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_release_v1(p_request uuid,p_subject uuid,p_chair uuid,p_fence uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e pkc_account_closure.execution;
BEGIN
 PERFORM pkc_account_closure.control();PERFORM pkc_account_closure.lock_subject(p_subject);
 SELECT * INTO e FROM pkc_account_closure.execution WHERE request_id=p_request AND user_id=p_subject AND chair_id=p_chair AND fence_id=p_fence FOR UPDATE;
 IF e.request_id IS NULL OR e.quarantined_at IS NOT NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 IF e.released_at IS NULL THEN
  UPDATE pkc_account_closure.execution SET released_at=clock_timestamp() WHERE request_id=p_request;
  UPDATE pkc_account_closure.requests SET cancelled_at=clock_timestamp() WHERE request_id=p_request AND user_id=p_subject AND cancelled_at IS NULL;
 END IF;
 RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','released');
END $$;
CREATE OR REPLACE FUNCTION public.pkc_cancel_account_closure_v1(p_request_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_account_closure.actor(false);
BEGIN
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
 PERFORM pkc_account_closure.lock_subject(actor);
 IF EXISTS(SELECT FROM pkc_account_closure.execution WHERE request_id=p_request_id AND user_id=actor) THEN RAISE EXCEPTION 'closure_processing' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT FROM pkc_account_closure.requests WHERE request_id=p_request_id AND user_id=actor) THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
 UPDATE pkc_account_closure.requests SET cancelled_at=clock_timestamp() WHERE request_id=p_request_id AND user_id=actor AND cancelled_at IS NULL;
 RETURN pkc_account_closure.status(actor);
END $$;
-- Owner-reviewed external soft deletion and profile cleanup are not simulated by a checkbox.
-- Conservative receipt: exact preserved Auth row marked deleted, no sessions/identities, no active blockers,
-- no current personal application/recruitment/site-account profile. Operators must preserve shared historical records.
-- If any query is unavailable or evidence incomplete the call fails closed; nothing is hard-deleted here.
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_verify_v1(p_request uuid,p_subject uuid,p_fence uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e pkc_account_closure.execution; lifetime int; deleted timestamptz; state text:='quarantined';
BEGIN
 PERFORM pkc_account_closure.control();PERFORM pkc_account_closure.lock_subject(p_subject);
 SELECT * INTO e FROM pkc_account_closure.execution WHERE request_id=p_request AND user_id=p_subject AND fence_id=p_fence FOR UPDATE;IF e.request_id IS NULL OR e.quarantined_at IS NULL THEN RAISE EXCEPTION 'closure_conflict'; END IF;
 SELECT deleted_at INTO deleted FROM auth.users WHERE id=p_subject;
 SELECT jwt_lifetime_seconds INTO lifetime FROM pkc_account_closure.execution_gate WHERE singleton;
 IF deleted IS NULL OR deleted<e.quarantined_at OR EXISTS(SELECT FROM auth.sessions WHERE user_id=p_subject) OR EXISTS(SELECT FROM auth.identities WHERE user_id=p_subject) OR cardinality(pkc_account_closure.blockers(p_subject))<>0 THEN RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state','quarantined'); END IF;
 UPDATE pkc_account_closure.execution SET verified_auth_at=coalesce(verified_auth_at,clock_timestamp()) WHERE request_id=p_request;
 SELECT * INTO e FROM pkc_account_closure.execution WHERE request_id=p_request;state:='auth_verified';
 IF e.verified_auth_at+make_interval(secs=>lifetime+300)<=clock_timestamp() AND NOT EXISTS(SELECT FROM public.site_accounts WHERE user_id=p_subject) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_application WHERE user_id=p_subject) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles WHERE user_id=p_subject) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_recruitment_profile WHERE user_id=p_subject) THEN
  UPDATE pkc_account_closure.execution SET completed_at=coalesce(completed_at,clock_timestamp()) WHERE request_id=p_request;state:='completed';
 END IF;
 RETURN jsonb_build_object('request_id',p_request,'subject',p_subject,'fence_id',p_fence,'state',state);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pkc_account_closure FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.pkc_oa_account_closure_queue_v1(),public.pkc_oa_account_closure_reserve_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_release_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_quarantine_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_verify_v1(uuid,uuid,uuid),public.pkc_cancel_account_closure_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_account_closure_queue_v1(),public.pkc_oa_account_closure_reserve_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_release_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_quarantine_v1(uuid,uuid,uuid,uuid),public.pkc_oa_account_closure_verify_v1(uuid,uuid,uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.pkc_cancel_account_closure_v1(uuid) TO authenticated;
COMMIT;
