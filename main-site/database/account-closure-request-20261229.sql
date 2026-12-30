-- Candidate: account closure REQUESTS ONLY. No account/session/identity/data deletion.
BEGIN;
CREATE SCHEMA IF NOT EXISTS pkc_account_closure;
REVOKE ALL ON SCHEMA pkc_account_closure FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE IF NOT EXISTS pkc_account_closure.gate(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO pkc_account_closure.gate VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pkc_account_closure.requests(
 request_id uuid PRIMARY KEY, user_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(), cancelled_at timestamptz,
 CHECK(cancelled_at IS NULL OR cancelled_at>=requested_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS account_closure_one_pending ON pkc_account_closure.requests(user_id) WHERE cancelled_at IS NULL;
ALTER TABLE pkc_account_closure.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_account_closure.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA pkc_account_closure FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION pkc_account_closure.actor(p_recent boolean) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE j jsonb:=auth.jwt(); actor uuid:=auth.uid(); session_key uuid;
BEGIN
 IF actor IS NULL OR j->>'role' IS DISTINCT FROM 'authenticated' OR coalesce(j->>'is_anonymous','false')<>'false' OR j->>'session_id' IS NULL THEN RAISE EXCEPTION 'recent_auth_required' USING ERRCODE='28000'; END IF;
 BEGIN session_key:=(j->>'session_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'recent_auth_required' USING ERRCODE='28000'; END;
 IF NOT EXISTS(SELECT FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id WHERE s.id=session_key AND s.user_id=actor AND (s.not_after IS NULL OR s.not_after>clock_timestamp()) AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) AND u.deleted_at IS NULL) THEN RAISE EXCEPTION 'recent_auth_required' USING ERRCODE='28000'; END IF;
 IF p_recent AND (jsonb_typeof(j->'amr') IS DISTINCT FROM 'array' OR NOT EXISTS(SELECT FROM jsonb_array_elements(j->'amr') x WHERE x->>'method' IN('password','oauth') AND CASE WHEN jsonb_typeof(x->'timestamp')='number' AND length(x->>'timestamp')<=16 THEN (x->>'timestamp')::numeric BETWEEN extract(epoch FROM clock_timestamp())-300 AND extract(epoch FROM clock_timestamp())+5 ELSE false END)) THEN RAISE EXCEPTION 'recent_auth_required' USING ERRCODE='28000'; END IF;
 RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION pkc_account_closure.blockers(p_actor uuid) RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b text[]:=ARRAY[]::text[];
BEGIN
 -- Gate current season records only; archived history is preserved rather than erased.
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.season WHERE id='2027-spring') OR NOT EXISTS(SELECT FROM pkc_points_wallet.cutover WHERE singleton) THEN RETURN ARRAY['authority_unavailable']; END IF;
 IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_application a JOIN pkc_oa_enrollment.season s ON s.id='2027-spring' AND NOT s.archived WHERE a.user_id=p_actor AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=a.user_id AND c.application_version=a.version)) THEN b:=array_append(b,'application_active'); END IF;
 IF EXISTS(SELECT FROM pkc_oa_enrollment.season s WHERE s.id='2027-spring' AND NOT s.archived AND (EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=p_actor) OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_teams t WHERE t.captain_id=p_actor) OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members m WHERE m.season=s.id AND m.user_id=p_actor))) THEN b:=array_append(b,'team_active'); END IF;
 IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_join_requests r JOIN pkc_oa_enrollment.season s ON s.id='2027-spring' AND NOT s.archived WHERE r.user_id=p_actor AND r.action='pending') THEN b:=array_append(b,'join_request_pending'); END IF;
 IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=p_actor AND enabled) THEN b:=array_append(b,'reviewer_grant'); END IF;
 IF pkc_points_shop.historical_balance(p_actor) IS DISTINCT FROM 0::bigint THEN b:=array_append(b,'points_balance'); END IF;
 IF EXISTS(SELECT FROM pkc_points_shop.orders WHERE user_id=p_actor AND status='pending_pickup') THEN b:=array_append(b,'order_pending'); END IF;
 RETURN b;
EXCEPTION WHEN undefined_table OR undefined_function OR invalid_schema_name THEN RETURN ARRAY['authority_unavailable'];
END $$;
CREATE OR REPLACE FUNCTION pkc_account_closure.status(p_actor uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('enabled',coalesce((SELECT enabled FROM pkc_account_closure.gate WHERE singleton),false),'state',CASE WHEN r.request_id IS NULL THEN 'none' ELSE 'pending' END,'requested_at',r.requested_at,'request_id',r.request_id,'blockers',to_jsonb(pkc_account_closure.blockers(p_actor)))
 FROM (SELECT 1) x LEFT JOIN pkc_account_closure.requests r ON r.user_id=p_actor AND r.cancelled_at IS NULL
$$;
CREATE OR REPLACE FUNCTION public.pkc_account_closure_status_v1() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT pkc_account_closure.status(pkc_account_closure.actor(false)) $$;
CREATE OR REPLACE FUNCTION public.pkc_request_account_closure_v1(p_confirm text,p_request_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_account_closure.actor(true); b text[];prior pkc_account_closure.requests;
BEGIN
 IF p_confirm IS DISTINCT FROM 'DELETE MY ACCOUNT' OR p_request_id IS NULL THEN RAISE EXCEPTION 'closure_confirmation_required' USING ERRCODE='22023'; END IF;
 -- Serialize same-account requests. A canceled UUID is never reusable, even after another request.
 PERFORM pg_advisory_xact_lock(hashtextextended('pkc_account_closure:'||actor::text,0));
 SELECT * INTO prior FROM pkc_account_closure.requests WHERE request_id=p_request_id;
 IF prior.request_id IS NOT NULL THEN
  IF prior.user_id<>actor THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
  RETURN pkc_account_closure.status(actor);
 END IF;
 IF NOT coalesce((SELECT enabled FROM pkc_account_closure.gate WHERE singleton),false) THEN RAISE EXCEPTION 'closure_unavailable' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT FROM pkc_account_closure.requests WHERE user_id=actor AND cancelled_at IS NULL) THEN RETURN pkc_account_closure.status(actor); END IF;
 b:=pkc_account_closure.blockers(actor);IF cardinality(b)>0 THEN RETURN pkc_account_closure.status(actor); END IF;
 INSERT INTO pkc_account_closure.requests(request_id,user_id) VALUES(p_request_id,actor) ON CONFLICT(request_id) DO NOTHING;
 IF NOT EXISTS(SELECT FROM pkc_account_closure.requests WHERE request_id=p_request_id AND user_id=actor) THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
 RETURN pkc_account_closure.status(actor);
END $$;
CREATE OR REPLACE FUNCTION public.pkc_cancel_account_closure_v1(p_request_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_account_closure.actor(false);
BEGIN
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('pkc_account_closure:'||actor::text,0));
 IF NOT EXISTS(SELECT FROM pkc_account_closure.requests WHERE request_id=p_request_id AND user_id=actor) THEN RAISE EXCEPTION 'closure_request_conflict' USING ERRCODE='22023'; END IF;
 UPDATE pkc_account_closure.requests SET cancelled_at=clock_timestamp() WHERE request_id=p_request_id AND user_id=actor AND cancelled_at IS NULL;
 RETURN pkc_account_closure.status(actor);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pkc_account_closure FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.pkc_account_closure_status_v1(),public.pkc_request_account_closure_v1(text,uuid),public.pkc_cancel_account_closure_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_account_closure_status_v1(),public.pkc_request_account_closure_v1(text,uuid),public.pkc_cancel_account_closure_v1(uuid) TO authenticated;
COMMIT;
