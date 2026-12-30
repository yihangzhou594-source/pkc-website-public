-- Exact one-click card-to-qualification receipt. No legacy receipt may be
-- retroactively associated with a reviewer; OA's trusted result bridge binds
-- the actual reviewer from the already-authorized card case.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_reviewer_bindings(
 decision_id uuid PRIMARY KEY REFERENCES pkc_oa_enrollment.spring_card_identity_result(decision_id) ON DELETE RESTRICT,
 reviewer_subject uuid NOT NULL,reason_code text NOT NULL CHECK(reason_code IN('','unreadable','date','mismatch','missing')),
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_qualification_receipts(
 decision_id uuid PRIMARY KEY REFERENCES pkc_oa_enrollment.spring_card_reviewer_bindings(decision_id) ON DELETE RESTRICT,
 reviewer_subject uuid NOT NULL,version int NOT NULL CHECK(version>0),approved boolean NOT NULL,
 reason_code text NOT NULL CHECK(reason_code IN('','unreadable','date','mismatch','missing')),
 note_hash text NOT NULL CHECK(note_hash~'^[0-9a-f]{64}$'), recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pkc_oa_enrollment.spring_card_reviewer_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_card_qualification_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_card_reviewer_bindings,pkc_oa_enrollment.spring_card_qualification_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.card_review_receipt_immutable() RETURNS trigger
 LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'card_review_receipt_immutable'; END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.card_review_receipt_immutable() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS spring_card_reviewer_bindings_immutable ON pkc_oa_enrollment.spring_card_reviewer_bindings;
CREATE TRIGGER spring_card_reviewer_bindings_immutable BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.spring_card_reviewer_bindings FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.card_review_receipt_immutable();
DROP TRIGGER IF EXISTS spring_card_qualification_receipts_immutable ON pkc_oa_enrollment.spring_card_qualification_receipts;
CREATE TRIGGER spring_card_qualification_receipts_immutable BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.spring_card_qualification_receipts FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.card_review_receipt_immutable();
CREATE OR REPLACE FUNCTION public.pkc_oa_record_card_review_result_v1(p_subject uuid,p_version int,p_pics text,p_card text,p_decision uuid,p_result text,p_reviewer uuid,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE k text;s pkc_oa_enrollment.season;prior pkc_oa_enrollment.spring_card_identity_result;bound pkc_oa_enrollment.spring_card_reviewer_bindings;result jsonb;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) OR EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'card_review_result_denied';END IF;
 IF p_subject IS NULL OR p_reviewer IS NULL OR p_reviewer=p_subject OR p_decision IS NULL OR p_version IS NULL OR p_version<1 OR p_result IS NULL OR p_result NOT IN('approved','returned') OR p_reason IS NULL OR (p_result='approved' AND p_reason<>'') OR (p_result='returned' AND p_reason NOT IN('unreadable','date','mismatch','missing')) THEN RAISE EXCEPTION 'card_review_result_invalid';END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO prior FROM pkc_oa_enrollment.spring_card_identity_result WHERE decision_id=p_decision;
 IF FOUND THEN
  SELECT * INTO bound FROM pkc_oa_enrollment.spring_card_reviewer_bindings WHERE decision_id=p_decision;
  IF NOT FOUND OR bound.reviewer_subject IS DISTINCT FROM p_reviewer OR bound.reason_code IS DISTINCT FROM p_reason THEN RETURN jsonb_build_object('outcome','conflict','decision',p_decision);END IF;
 END IF;
 result:=pkc_oa_enrollment.card_authority_call('decision',p_subject,p_version,p_pics,p_card,p_decision,p_result);
 IF result->>'outcome'='applied' AND result->>'decision'=p_decision::text THEN
  INSERT INTO pkc_oa_enrollment.spring_card_reviewer_bindings(decision_id,reviewer_subject,reason_code) VALUES(p_decision,p_reviewer,p_reason) ON CONFLICT DO NOTHING;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_record_card_review_result_v1(uuid,int,text,text,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_record_card_review_result_v1(uuid,int,text,text,uuid,text,uuid,text) TO anon;
CREATE OR REPLACE FUNCTION public.pkc_spring_finish_card_review_v1(p_decision uuid,p_version int,p_approve boolean,p_note text,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid;s pkc_oa_enrollment.season;r pkc_oa_enrollment.spring_card_identity_result;b pkc_oa_enrollment.spring_card_reviewer_bindings;prior pkc_oa_enrollment.spring_card_qualification_receipts;a pkc_oa_enrollment.spring_application;note text;note_digest text;actual boolean;response jsonb;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 IF p_decision IS NULL OR p_version IS NULL OR p_version<1 OR p_approve IS NULL OR p_reason IS NULL OR (p_approve AND p_reason<>'') OR (NOT p_approve AND p_reason NOT IN('unreadable','date','mismatch','missing')) THEN RAISE EXCEPTION 'card_finish_invalid'; END IF;
 note:=btrim(coalesce(p_note,''));IF note<>'' AND (length(note) NOT BETWEEN 2 AND 150 OR note~'[<>[:cntrl:]]|[0-9]{8}') THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 note_digest:=encode(sha256(convert_to(note,'UTF8')),'hex');
 response:=jsonb_build_object('decision',p_decision,'version',p_version);
 s:=pkc_oa_enrollment.spring_lock();
 -- A card-only operator receives no existence or subject signal.
 PERFORM 1 FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN response||jsonb_build_object('outcome','awaiting_reviewer');END IF;
 SELECT * INTO b FROM pkc_oa_enrollment.spring_card_reviewer_bindings WHERE decision_id=p_decision AND reviewer_subject=actor;
 IF NOT FOUND THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 SELECT * INTO r FROM pkc_oa_enrollment.spring_card_identity_result WHERE decision_id=p_decision AND application_version=p_version;
 IF NOT FOUND OR r.applicant=actor THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 IF (r.result='approved') IS DISTINCT FROM p_approve OR b.reason_code IS DISTINCT FROM p_reason THEN RETURN response||jsonb_build_object('outcome','conflict');END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=r.applicant AND version=p_version FOR UPDATE;
 IF NOT FOUND OR a.pics_version IS DISTINCT FROM r.pics_version OR a.card_version IS DISTINCT FROM r.card_version OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=r.applicant AND c.application_version=p_version) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 SELECT * INTO prior FROM pkc_oa_enrollment.spring_card_qualification_receipts WHERE decision_id=p_decision;
 IF FOUND THEN
  IF prior.reviewer_subject IS DISTINCT FROM actor OR prior.version IS DISTINCT FROM p_version OR prior.approved IS DISTINCT FROM p_approve OR prior.note_hash IS DISTINCT FROM note_digest OR prior.reason_code IS DISTINCT FROM p_reason THEN RETURN response||jsonb_build_object('outcome','conflict');END IF;
  IF a.state IS DISTINCT FROM (CASE WHEN p_approve THEN 'approved' ELSE 'returned' END) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
  RETURN response||jsonb_build_object('outcome','applied');
 END IF;
 IF a.state<>'pending' OR s.archived OR clock_timestamp()>=s.closes_at OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_application_consent c WHERE c.applicant=r.applicant AND c.version=p_version AND c.mode='real' AND c.pics_version=r.pics_version AND c.card_version=r.card_version) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 -- Reuses independently authenticated qualification grant, current date checks,
 -- immutable card evidence, consent and reviewer-note/return-reason audit.
 actual:=pkc_oa_enrollment.spring_decide(a.evidence_id,p_version,p_approve,note,p_reason);
 IF actual IS DISTINCT FROM p_approve THEN RAISE EXCEPTION 'card_finish_conflict';END IF;
 INSERT INTO pkc_oa_enrollment.spring_card_qualification_receipts(decision_id,reviewer_subject,version,approved,reason_code,note_hash) VALUES(p_decision,actor,p_version,p_approve,p_reason,note_digest);
 RETURN response||jsonb_build_object('outcome','applied');
END $$;
REVOKE ALL ON FUNCTION public.pkc_spring_finish_card_review_v1(uuid,int,boolean,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_spring_finish_card_review_v1(uuid,int,boolean,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
