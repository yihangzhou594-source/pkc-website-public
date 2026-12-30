-- Explicit combined card verification permission, scoped to one immutable exact case.
-- Install after previous card details/finish/handoff migrations. Default OFF.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_scoped_gate(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false);
INSERT INTO pkc_oa_enrollment.spring_card_scoped_gate VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_scope_receipts(
 decision_id uuid PRIMARY KEY REFERENCES pkc_oa_enrollment.spring_card_qualification_receipts(decision_id) ON DELETE RESTRICT,
 case_id uuid NOT NULL UNIQUE,actor_id uuid NOT NULL,reviewer_subject uuid NOT NULL,actor_epoch int NOT NULL CHECK(actor_epoch>0),actor_version int NOT NULL CHECK(actor_version>0),grant_revision int NOT NULL CHECK(grant_revision>=0),
 note_hash text NOT NULL CHECK(note_hash~'^[0-9a-f]{64}$'),checked_at timestamptz NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pkc_oa_enrollment.spring_card_scoped_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_card_scope_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_card_scoped_gate,pkc_oa_enrollment.spring_card_scope_receipts FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS spring_card_scope_receipts_immutable ON pkc_oa_enrollment.spring_card_scope_receipts;
CREATE TRIGGER spring_card_scope_receipts_immutable BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.spring_card_scope_receipts FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.card_review_receipt_immutable();
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.card_scoped_authorized() RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 RETURN coalesce(auth.uid() IS NOT NULL AND auth.jwt()->>'role'='authenticated' AND coalesce(auth.jwt()->>'is_anonymous','false')='false' AND k~'^[0-9a-f]{64}$' AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_scoped_gate WHERE singleton AND enabled FOR SHARE) AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex') FOR SHARE) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')),false);
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.card_scoped_authorized() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_decide_core(p_evidence uuid,p_version int,p_approve boolean,p_identity text,p_rank text,p_scoped_card uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; a pkc_oa_enrollment.spring_application; authority text; s pkc_oa_enrollment.season;
 c pkc_oa_enrollment.spring_application_consent; g pkc_oa_enrollment.spring_intake_gate;
 identity_ref text; card_decision uuid; term_start date; term_end date; reviewer_note_text text; return_reason_code text;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 IF p_scoped_card IS NULL THEN
  SELECT authority_reference INTO authority FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled FOR SHARE;
 ELSE
  IF NOT pkc_oa_enrollment.card_scoped_authorized() THEN RAISE EXCEPTION 'review_denied'; END IF;
  authority:='oa-card-scoped:'||p_scoped_card::text;
 END IF;
 IF authority IS NULL OR s.archived OR clock_timestamp()>=s.closes_at OR p_approve IS NULL OR length(btrim(coalesce(p_rank,'')))>150 THEN RAISE EXCEPTION 'review_denied'; END IF;
 reviewer_note_text:=nullif(btrim(coalesce(p_identity,'')),'');
 IF NOT pkc_oa_enrollment.card_review_note_allowed(reviewer_note_text) THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 IF p_approve IS FALSE THEN
  IF p_rank IS NULL OR p_rank NOT IN('unreadable','date','mismatch','missing') THEN RAISE EXCEPTION 'review_reason_required';END IF;
  return_reason_code:=p_rank;
 END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE evidence_id=p_evidence AND version=p_version AND state='pending' FOR UPDATE;
 IF NOT FOUND OR a.user_id=actor THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF p_scoped_card IS NOT NULL AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_identity_result r JOIN pkc_oa_enrollment.spring_card_reviewer_bindings b USING(decision_id) WHERE r.decision_id=p_scoped_card AND r.applicant=a.user_id AND r.application_version=a.version AND r.pics_version=a.pics_version AND r.card_version=a.card_version AND (r.result='approved')=p_approve AND b.reviewer_subject=actor AND b.reason_code=CASE WHEN p_approve THEN '' ELSE p_rank END) THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF reviewer_note_text IS NOT NULL AND position(lower(normalize(a.data->>'name',NFKC)) IN lower(normalize(reviewer_note_text,NFKC)))>0 THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=a.user_id AND version=a.version;
 IF NOT FOUND OR c.pics_version<>a.pics_version OR c.card_version<>a.card_version THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF c.mode='synthetic' AND p_scoped_card IS NULL AND pkc_oa_enrollment.spring_synthetic_enabled() THEN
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
   IF NOT FOUND OR (p_scoped_card IS NOT NULL AND card_decision<>p_scoped_card) THEN RAISE EXCEPTION 'card_proof_required'; END IF;
   identity_ref:='card-decision:'||card_decision::text;
  ELSE
   identity_ref:=CASE WHEN p_scoped_card IS NULL THEN 'manual-return' ELSE 'card-decision:'||p_scoped_card::text END;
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
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_decide_core(uuid,int,boolean,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Keep ordinary qualification reviewer grants unchanged; only this private wrapper calls general logic.
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_decide(p_evidence uuid,p_version int,p_approve boolean,p_identity text,p_rank text) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$ SELECT pkc_oa_enrollment.spring_decide_core(p_evidence,p_version,p_approve,p_identity,p_rank,NULL) $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_decide(uuid,int,boolean,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.spring_decide(uuid,int,boolean,text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.pkc_spring_finish_scoped_card_review_v1(p_decision uuid,p_version int,p_approve boolean,p_note text,p_reason text,p_proof jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid;s pkc_oa_enrollment.season;r pkc_oa_enrollment.spring_card_identity_result;b pkc_oa_enrollment.spring_card_reviewer_bindings;prior pkc_oa_enrollment.spring_card_qualification_receipts;intent pkc_oa_enrollment.spring_card_qualification_intents;a pkc_oa_enrollment.spring_application;note text;note_digest text;actual boolean;response jsonb;proof_at timestamptz;scope_prior pkc_oa_enrollment.spring_card_scope_receipts;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 IF NOT pkc_oa_enrollment.card_scoped_authorized() THEN RAISE EXCEPTION 'card_scope_denied'; END IF;
 IF p_decision IS NULL OR p_version IS NULL OR p_version<1 OR p_approve IS NULL OR p_reason IS NULL OR (p_approve AND p_reason<>'') OR (NOT p_approve AND p_reason NOT IN('unreadable','date','mismatch','missing')) THEN RAISE EXCEPTION 'card_finish_invalid'; END IF;
 note:=btrim(coalesce(p_note,''));IF NOT pkc_oa_enrollment.card_review_note_allowed(note) THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 note_digest:=encode(sha256(convert_to(note,'UTF8')),'hex');
 IF jsonb_typeof(p_proof) IS DISTINCT FROM 'object' OR NOT p_proof ?& ARRAY['case_id','actor_id','reviewer','actor_epoch','actor_version','grant_revision','note_hash','checked_at'] OR (SELECT count(*) FROM jsonb_object_keys(p_proof))<>8 OR EXISTS(SELECT FROM jsonb_each(p_proof) q WHERE q.value='null'::jsonb) OR p_proof->>'reviewer' IS DISTINCT FROM actor::text OR jsonb_typeof(p_proof->'actor_epoch') IS DISTINCT FROM 'number' OR jsonb_typeof(p_proof->'actor_version') IS DISTINCT FROM 'number' OR jsonb_typeof(p_proof->'grant_revision') IS DISTINCT FROM 'number' OR p_proof->>'note_hash' IS DISTINCT FROM note_digest OR p_proof->>'case_id' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR p_proof->>'actor_id' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR p_proof->>'actor_epoch' !~ '^[1-9][0-9]{0,8}$' OR p_proof->>'actor_version' !~ '^[1-9][0-9]{0,8}$' OR p_proof->>'grant_revision' !~ '^(0|[1-9][0-9]{0,8})$' OR p_proof->>'checked_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN RAISE EXCEPTION 'card_scope_invalid'; END IF;
 proof_at:=(p_proof->>'checked_at')::timestamptz;
 IF proof_at<clock_timestamp()-interval '30 seconds' OR proof_at>clock_timestamp()+interval '5 seconds' THEN RAISE EXCEPTION 'card_scope_expired'; END IF;
 response:=jsonb_build_object('decision',p_decision,'version',p_version);
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO b FROM pkc_oa_enrollment.spring_card_reviewer_bindings WHERE decision_id=p_decision AND reviewer_subject=actor;
 IF NOT FOUND THEN RETURN response||jsonb_build_object('outcome','stale');END IF;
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
  SELECT * INTO scope_prior FROM pkc_oa_enrollment.spring_card_scope_receipts WHERE decision_id=p_decision;
  IF FOUND AND ROW(scope_prior.case_id,scope_prior.actor_id,scope_prior.actor_epoch,scope_prior.actor_version,scope_prior.grant_revision,scope_prior.note_hash) IS DISTINCT FROM ROW((p_proof->>'case_id')::uuid,(p_proof->>'actor_id')::uuid,(p_proof->>'actor_epoch')::int,(p_proof->>'actor_version')::int,(p_proof->>'grant_revision')::int,note_digest) THEN RETURN response||jsonb_build_object('outcome','conflict'); END IF;
  RETURN response||jsonb_build_object('outcome',CASE WHEN scope_prior.decision_id IS NOT NULL THEN 'applied' WHEN a.state='approved' THEN 'already_approved' ELSE 'already_returned' END);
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
 -- Original immutable intent and proof must both agree; no general reviewer grant is created.
 IF NOT pkc_oa_enrollment.card_scoped_authorized() OR proof_at<clock_timestamp()-interval '30 seconds' THEN RAISE EXCEPTION 'card_scope_expired'; END IF;
 actual:=pkc_oa_enrollment.spring_decide_core(a.evidence_id,p_version,p_approve,note,p_reason,p_decision);
 IF actual IS DISTINCT FROM p_approve THEN RAISE EXCEPTION 'card_finish_conflict';END IF;
 INSERT INTO pkc_oa_enrollment.spring_card_qualification_receipts(decision_id,reviewer_subject,version,approved,reason_code,note_hash) VALUES(p_decision,actor,p_version,p_approve,p_reason,note_digest);
 INSERT INTO pkc_oa_enrollment.spring_card_scope_receipts(decision_id,case_id,actor_id,reviewer_subject,actor_epoch,actor_version,grant_revision,note_hash,checked_at) VALUES(p_decision,(p_proof->>'case_id')::uuid,(p_proof->>'actor_id')::uuid,actor,(p_proof->>'actor_epoch')::int,(p_proof->>'actor_version')::int,(p_proof->>'grant_revision')::int,note_digest,proof_at);
 RETURN response||jsonb_build_object('outcome','applied');
END $$;
REVOKE ALL ON FUNCTION public.pkc_spring_finish_scoped_card_review_v1(uuid,int,boolean,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_spring_finish_scoped_card_review_v1(uuid,int,boolean,text,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
