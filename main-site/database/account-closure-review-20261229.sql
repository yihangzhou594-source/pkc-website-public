-- Read-only account closure review release. No hook, write triggers or execution RPCs.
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
-- In a review-only installation, execution is structurally impossible. Do not overwrite
-- a later installed execution gate when this additive migration is replayed.
DO $outer$ BEGIN IF to_regprocedure('pkc_account_closure.gate_checked()') IS NULL THEN
 EXECUTE $ddl$ CREATE FUNCTION pkc_account_closure.gate_checked() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT false $$ $ddl$;
END IF; END $outer$;
CREATE OR REPLACE FUNCTION pkc_account_closure.review_control() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE h text:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-account-closure','');
BEGIN IF auth.uid() IS NOT NULL OR h !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_account_closure.execution_gate WHERE singleton AND review_enabled AND key_hash=encode(sha256(convert_to(h,'UTF8')),'hex')) THEN RAISE EXCEPTION 'closure_authority_unavailable' USING ERRCODE='42501'; END IF; END $$;
-- Minimized operator queue (only opaque request/subject and blocker codes), restricted to dedicated control binding.
CREATE OR REPLACE FUNCTION public.pkc_oa_account_closure_queue_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM pkc_account_closure.review_control();RETURN jsonb_build_object('execution_enabled',pkc_account_closure.gate_checked(),'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('request_id',r.request_id,'subject',r.user_id,'requested_at',r.requested_at,'state',CASE WHEN e.completed_at IS NOT NULL THEN 'completed' WHEN e.verified_auth_at IS NOT NULL THEN 'auth_verified' WHEN e.quarantined_at IS NOT NULL THEN 'quarantined' WHEN e.request_id IS NOT NULL THEN 'reserved' ELSE 'pending' END,'fence_id',e.fence_id,'chair_id',e.chair_id,'blockers',pkc_account_closure.blockers(r.user_id)) ORDER BY r.requested_at) FROM (SELECT q.* FROM pkc_account_closure.requests q LEFT JOIN pkc_account_closure.execution z USING(request_id) WHERE q.cancelled_at IS NULL ORDER BY (z.completed_at IS NULL) DESC,q.requested_at LIMIT 100) r LEFT JOIN pkc_account_closure.execution e USING(request_id)),'[]'::jsonb));END $$;
REVOKE ALL ON FUNCTION pkc_account_closure.gate_checked(),pkc_account_closure.review_control() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.pkc_oa_account_closure_queue_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_account_closure_queue_v1() TO anon;
COMMIT;
