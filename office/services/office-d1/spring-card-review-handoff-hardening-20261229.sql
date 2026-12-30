-- Optional note privacy, immutable awaiting-reviewer intent, and read-only
-- reconciliation of exact handoff receipts. Install after details + finish.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.card_review_note_allowed(p_note text) RETURNS boolean
 LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT btrim(coalesce(p_note,''))='' OR (length(btrim(p_note)) BETWEEN 2 AND 150
  AND normalize(p_note,NFKC) !~ '@|[<>[:cntrl:]]'
  AND regexp_replace(normalize(p_note,NFKC),'[[:space:][:punct:]]','','g') !~* '微信|微号|微號|薇信|wechat|weixin|联系方式|聯系方式|聯繫方式|联络方式|聯絡方式|contact|邮箱|郵箱|电子邮件|電子郵件|电邮|電郵|email|电话|電話|手机|手機|mobile|phone|[0-9]{8}')
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.card_review_note_allowed(text) FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='pkc_oa_enrollment.spring_review_log'::regclass AND conname='reviewer_note_privacy_fence') THEN
  ALTER TABLE pkc_oa_enrollment.spring_review_log ADD CONSTRAINT reviewer_note_privacy_fence CHECK(pkc_oa_enrollment.card_review_note_allowed(reviewer_note)) NOT VALID;
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_qualification_intents(
 decision_id uuid PRIMARY KEY REFERENCES pkc_oa_enrollment.spring_card_reviewer_bindings(decision_id) ON DELETE RESTRICT,
 reviewer_subject uuid NOT NULL,version int NOT NULL CHECK(version>0),approved boolean NOT NULL,
 reason_code text NOT NULL CHECK(reason_code IN('','unreadable','date','mismatch','missing')),
 note_hash text NOT NULL CHECK(note_hash~'^[0-9a-f]{64}$'), requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pkc_oa_enrollment.spring_card_qualification_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_card_qualification_intents FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS spring_card_qualification_intents_immutable ON pkc_oa_enrollment.spring_card_qualification_intents;
CREATE TRIGGER spring_card_qualification_intents_immutable BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.spring_card_qualification_intents FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.card_review_receipt_immutable();
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_decide(p_evidence uuid,p_version int,p_approve boolean,p_identity text,p_rank text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; a pkc_oa_enrollment.spring_application; authority text; s pkc_oa_enrollment.season;
 c pkc_oa_enrollment.spring_application_consent; g pkc_oa_enrollment.spring_intake_gate;
 identity_ref text; card_decision uuid; term_start date; term_end date; reviewer_note_text text; return_reason_code text;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 SELECT authority_reference INTO authority FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled FOR SHARE;
 IF authority IS NULL OR s.archived OR clock_timestamp()>=s.closes_at OR p_approve IS NULL OR length(btrim(coalesce(p_rank,'')))>150 THEN RAISE EXCEPTION 'review_denied'; END IF;
 reviewer_note_text:=nullif(btrim(coalesce(p_identity,'')),'');
 IF NOT pkc_oa_enrollment.card_review_note_allowed(reviewer_note_text) THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 IF p_approve IS FALSE THEN
  IF p_rank IS NULL OR p_rank NOT IN('unreadable','date','mismatch','missing') THEN RAISE EXCEPTION 'review_reason_required';END IF;
  return_reason_code:=p_rank;
 END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE evidence_id=p_evidence AND version=p_version AND state='pending' FOR UPDATE;
 IF NOT FOUND OR a.user_id=actor THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF reviewer_note_text IS NOT NULL AND position(lower(normalize(a.data->>'name',NFKC)) IN lower(normalize(reviewer_note_text,NFKC)))>0 THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=a.user_id AND version=a.version;
 IF NOT FOUND OR c.pics_version<>a.pics_version OR c.card_version<>a.card_version THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled() THEN
  -- Synthetic authorization remains restricted to the explicit test gate.
  identity_ref:=coalesce(reviewer_note_text,'synthetic-authorized');
  term_start:='2027-01-18'; term_end:='2027-05-25';
 ELSIF c.mode='real' AND pkc_oa_enrollment.spring_real_current(c.pics_version,c.card_version,clock_timestamp()) THEN
  SELECT * INTO STRICT g FROM pkc_oa_enrollment.spring_intake_gate WHERE singleton FOR SHARE;
  term_start:=g.competition_start; term_end:=g.competition_end;
  IF p_approve IS TRUE THEN
   SELECT decision_id INTO card_decision FROM pkc_oa_enrollment.spring_card_identity_result
   WHERE applicant=a.user_id AND application_version=a.version AND pics_version=c.pics_version
    AND card_version=c.card_version AND result='approved';
   IF NOT FOUND THEN RAISE EXCEPTION 'card_proof_required'; END IF;
   identity_ref:='card-decision:'||card_decision::text;
  ELSE
   identity_ref:='manual-return';
  END IF;
 ELSE RAISE EXCEPTION 'review_denied';
 END IF;
 IF p_approve AND (term_start IS NULL OR term_end IS NULL OR (a.data->>'from')::date>term_start OR (a.data->>'to')::date<term_end)
 THEN RAISE EXCEPTION 'review_denied'; END IF;
 UPDATE pkc_oa_enrollment.spring_application SET state=CASE WHEN p_approve THEN 'approved' ELSE 'returned' END WHERE user_id=a.user_id;
 UPDATE pkc_oa_enrollment.spring_profiles SET eligible=p_approve,eligibility_version=eligibility_version+1 WHERE user_id=a.user_id;
 INSERT INTO pkc_oa_enrollment.spring_review_log(applicant_id,version,reviewer_id,reviewer_authority,identity_evidence,rank_evidence,decision,reviewer_note,return_reason)
 VALUES(a.user_id,a.version,actor,authority,identity_ref,CASE WHEN p_approve THEN nullif(btrim(coalesce(p_rank,'')),'') END,CASE WHEN p_approve THEN 'approved' ELSE 'returned' END,reviewer_note_text,return_reason_code);
 RETURN p_approve;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'review_conflict';
END $$;
CREATE OR REPLACE FUNCTION public.pkc_spring_finish_card_review_v1(p_decision uuid,p_version int,p_approve boolean,p_note text,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid;s pkc_oa_enrollment.season;r pkc_oa_enrollment.spring_card_identity_result;b pkc_oa_enrollment.spring_card_reviewer_bindings;prior pkc_oa_enrollment.spring_card_qualification_receipts;intent pkc_oa_enrollment.spring_card_qualification_intents;a pkc_oa_enrollment.spring_application;note text;note_digest text;actual boolean;response jsonb;authorized boolean;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 IF p_decision IS NULL OR p_version IS NULL OR p_version<1 OR p_approve IS NULL OR p_reason IS NULL OR (p_approve AND p_reason<>'') OR (NOT p_approve AND p_reason NOT IN('unreadable','date','mismatch','missing')) THEN RAISE EXCEPTION 'card_finish_invalid'; END IF;
 note:=btrim(coalesce(p_note,''));IF NOT pkc_oa_enrollment.card_review_note_allowed(note) THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 note_digest:=encode(sha256(convert_to(note,'UTF8')),'hex');
 response:=jsonb_build_object('decision',p_decision,'version',p_version);
 s:=pkc_oa_enrollment.spring_lock();
 PERFORM 1 FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled FOR SHARE;authorized:=FOUND;
 SELECT * INTO b FROM pkc_oa_enrollment.spring_card_reviewer_bindings WHERE decision_id=p_decision AND reviewer_subject=actor;
 IF NOT FOUND THEN RETURN response||jsonb_build_object('outcome',CASE WHEN authorized THEN 'stale' ELSE 'awaiting_reviewer' END);END IF;
 SELECT * INTO r FROM pkc_oa_enrollment.spring_card_identity_result WHERE decision_id=p_decision AND application_version=p_version;
 IF NOT FOUND OR r.applicant=actor THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 IF (r.result='approved') IS DISTINCT FROM p_approve OR b.reason_code IS DISTINCT FROM p_reason THEN RETURN response||jsonb_build_object('outcome','conflict');END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=r.applicant AND version=p_version FOR UPDATE;
 IF NOT FOUND OR a.pics_version IS DISTINCT FROM r.pics_version OR a.card_version IS DISTINCT FROM r.card_version OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=r.applicant AND c.application_version=p_version) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 IF note<>'' AND position(lower(normalize(a.data->>'name',NFKC)) IN lower(normalize(note,NFKC)))>0 THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 SELECT * INTO prior FROM pkc_oa_enrollment.spring_card_qualification_receipts WHERE decision_id=p_decision;
 IF FOUND THEN
  IF prior.reviewer_subject IS DISTINCT FROM actor OR prior.version IS DISTINCT FROM p_version OR prior.approved IS DISTINCT FROM p_approve OR prior.note_hash IS DISTINCT FROM note_digest OR prior.reason_code IS DISTINCT FROM p_reason THEN RETURN response||jsonb_build_object('outcome','conflict');END IF;
  IF a.state IS DISTINCT FROM (CASE WHEN p_approve THEN 'approved' ELSE 'returned' END) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
  RETURN response||jsonb_build_object('outcome',CASE WHEN authorized THEN 'applied' WHEN a.state='approved' THEN 'already_approved' ELSE 'already_returned' END);
 END IF;
 SELECT * INTO intent FROM pkc_oa_enrollment.spring_card_qualification_intents WHERE decision_id=p_decision;
 IF FOUND AND (intent.reviewer_subject IS DISTINCT FROM actor OR intent.version IS DISTINCT FROM p_version OR intent.approved IS DISTINCT FROM p_approve OR intent.note_hash IS DISTINCT FROM note_digest OR intent.reason_code IS DISTINCT FROM p_reason) THEN RETURN response||jsonb_build_object('outcome','conflict');END IF;
 -- A separately authorized eligibility reviewer may have completed this exact
 -- version. Report its audited outcome, never claim this request applied.
 IF a.state IN('approved','returned') AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_review_log l WHERE l.applicant_id=a.user_id AND l.version=a.version AND l.decision=a.state) THEN
  RETURN response||jsonb_build_object('outcome',CASE WHEN a.state='approved' THEN 'already_approved' ELSE 'already_returned' END);
 END IF;
 IF a.state<>'pending' OR s.archived OR clock_timestamp()>=s.closes_at OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_application_consent c WHERE c.applicant=r.applicant AND c.version=p_version AND c.mode='real' AND c.pics_version=r.pics_version AND c.card_version=r.card_version) THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
 INSERT INTO pkc_oa_enrollment.spring_card_qualification_intents(decision_id,reviewer_subject,version,approved,reason_code,note_hash) VALUES(p_decision,actor,p_version,p_approve,p_reason,note_digest) ON CONFLICT DO NOTHING;
 IF NOT authorized THEN RETURN response||jsonb_build_object('outcome','awaiting_reviewer');END IF;
 actual:=pkc_oa_enrollment.spring_decide(a.evidence_id,p_version,p_approve,note,p_reason);
 IF actual IS DISTINCT FROM p_approve THEN RAISE EXCEPTION 'card_finish_conflict';END IF;
 INSERT INTO pkc_oa_enrollment.spring_card_qualification_receipts(decision_id,reviewer_subject,version,approved,reason_code,note_hash) VALUES(p_decision,actor,p_version,p_approve,p_reason,note_digest);
 RETURN response||jsonb_build_object('outcome','applied');
END $$;
CREATE OR REPLACE FUNCTION public.pkc_oa_card_review_handoff_status_v1(p_decisions jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) OR EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'card_handoff_denied';END IF;
 IF jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_decisions) NOT BETWEEN 1 AND 50 OR EXISTS(SELECT FROM jsonb_array_elements(p_decisions) x WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object' OR NOT x.value ?& ARRAY['decision','version'] OR (SELECT count(*) FROM jsonb_object_keys(x.value))<>2 OR jsonb_typeof(x.value->'decision') IS DISTINCT FROM 'string' OR x.value->>'decision' !~ '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$' OR jsonb_typeof(x.value->'version') IS DISTINCT FROM 'number' OR x.value->>'version' !~ '^[1-9][0-9]{0,8}$') OR (SELECT count(DISTINCT jsonb_build_array(lower(value->>'decision'),value->'version')) FROM jsonb_array_elements(p_decisions))<>jsonb_array_length(p_decisions) THEN RAISE EXCEPTION 'card_handoff_invalid';END IF;
 RETURN jsonb_build_object('cases',COALESCE((SELECT jsonb_agg(jsonb_build_object('decision',x.value->>'decision','version',(x.value->>'version')::int,'outcome',status.outcome,'disposition',CASE WHEN status.outcome='completed' THEN a.state END) ORDER BY x.ordinality)
 FROM jsonb_array_elements(p_decisions) WITH ORDINALITY x(value,ordinality)
 LEFT JOIN pkc_oa_enrollment.spring_card_reviewer_bindings b ON b.decision_id=(x.value->>'decision')::uuid
 LEFT JOIN pkc_oa_enrollment.spring_card_identity_result r ON r.decision_id=b.decision_id AND r.application_version=(x.value->>'version')::int
 LEFT JOIN pkc_oa_enrollment.spring_application a ON a.user_id=r.applicant AND a.version=r.application_version AND a.pics_version=r.pics_version AND a.card_version=r.card_version
 CROSS JOIN LATERAL(SELECT CASE WHEN a.user_id IS NULL OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season='2027-spring' AND c.user_id=a.user_id AND c.application_version=a.version) THEN 'stale'
 WHEN a.state IN('approved','returned') AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_review_log l WHERE l.applicant_id=a.user_id AND l.version=a.version AND l.decision=a.state) THEN 'completed'
 WHEN a.state='pending' AND pkc_oa_enrollment.spring_real_current(a.pics_version,a.card_version,statement_timestamp()) AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_application_consent c WHERE c.applicant=a.user_id AND c.version=a.version AND c.mode='real' AND c.pics_version=a.pics_version AND c.card_version=a.card_version) THEN 'pending' ELSE 'stale' END outcome)status),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_card_review_handoff_status_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_card_review_handoff_status_v1(jsonb) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
