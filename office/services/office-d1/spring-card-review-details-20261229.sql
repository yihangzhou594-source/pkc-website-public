-- Exact-case review details for trusted OA card authority; no photo or list projection.
-- Existing public eligibility decision signature retained. Reviewer note is optional
-- and audit-only; real approval still requires a recorded card proof.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
ALTER TABLE pkc_oa_enrollment.spring_review_log
 ADD COLUMN IF NOT EXISTS reviewer_note text CHECK(reviewer_note IS NULL OR (length(reviewer_note) BETWEEN 2 AND 150 AND reviewer_note !~ '[<>[:cntrl:]]|[0-9]{8}')),
 ADD COLUMN IF NOT EXISTS return_reason text CHECK(return_reason IS NULL OR return_reason IN('unreadable','date','mismatch','missing'));
CREATE OR REPLACE FUNCTION public.pkc_oa_card_review_details_v1(p_subject uuid,p_version int,p_pics text,p_card text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE k text;s pkc_oa_enrollment.season;g pkc_oa_enrollment.spring_card_authority;a pkc_oa_enrollment.spring_application;c pkc_oa_enrollment.spring_application_consent;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR p_subject IS NULL OR p_version IS NULL OR p_version<1 OR p_pics IS NULL OR p_card IS NULL OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) OR EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'card_review_details_denied'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO g FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex') FOR SHARE;
 IF NOT FOUND OR s.archived OR clock_timestamp()>=g.closes_at OR g.pics_version IS DISTINCT FROM p_pics OR g.card_version IS DISTINCT FROM p_card OR NOT pkc_oa_enrollment.spring_real_current(p_pics,p_card,clock_timestamp()) THEN RAISE EXCEPTION 'card_review_details_unavailable';END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=p_subject AND version=p_version AND state='pending' AND pics_version=p_pics AND card_version=p_card FOR SHARE;
 IF NOT FOUND OR a.pics_at IS NULL OR a.card_at IS NULL OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations x WHERE x.season=s.id AND x.user_id=p_subject AND x.application_version=p_version) THEN RAISE EXCEPTION 'card_review_details_unavailable';END IF;
 SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=p_subject AND version=p_version AND mode='real' AND pics_version=p_pics AND card_version=p_card;
 IF NOT FOUND OR c.pics_at IS NULL OR c.card_at IS NULL OR jsonb_typeof(a.data->'name') IS DISTINCT FROM 'string' OR a.data->>'name' !~ '^[A-Za-z][A-Za-z .''-]{1,79}$' OR jsonb_typeof(a.data->'uid') IS DISTINCT FROM 'string' OR a.data->>'uid' IS DISTINCT FROM a.uid_string OR a.uid_string !~ '^[0-9]{10}$' OR jsonb_typeof(a.data->'from') IS DISTINCT FROM 'string' OR a.data->>'from' !~ '^\d{4}-\d{2}-\d{2}$' OR jsonb_typeof(a.data->'to') IS DISTINCT FROM 'string' OR a.data->>'to' !~ '^\d{4}-\d{2}-\d{2}$' OR (a.data->>'from')::date>(a.data->>'to')::date OR clock_timestamp()>=g.closes_at OR NOT pkc_oa_enrollment.spring_real_current(p_pics,p_card,clock_timestamp()) THEN RAISE EXCEPTION 'card_review_details_unavailable'; END IF;
 RETURN jsonb_build_object('subject',a.user_id,'season',s.id,'version',a.version,'picsVersion',a.pics_version,'cardVersion',a.card_version,'name',a.data->>'name','uid',a.uid_string,'from',a.data->>'from','to',a.data->>'to');
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_card_review_details_v1(uuid,int,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_card_review_details_v1(uuid,int,text,text) TO anon;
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
 IF reviewer_note_text IS NOT NULL AND (length(reviewer_note_text) NOT BETWEEN 2 AND 150 OR reviewer_note_text ~ '[<>[:cntrl:]]|[0-9]{8}') THEN RAISE EXCEPTION 'review_note_invalid';END IF;
 IF p_approve IS FALSE THEN
  IF p_rank IS NULL OR p_rank NOT IN('unreadable','date','mismatch','missing') THEN RAISE EXCEPTION 'review_reason_required';END IF;
  return_reason_code:=p_rank;
 END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE evidence_id=p_evidence AND version=p_version AND state='pending' FOR UPDATE;
 IF NOT FOUND OR a.user_id=actor THEN RAISE EXCEPTION 'review_denied'; END IF;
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
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_review_queue() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor();
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled)
 THEN RAISE EXCEPTION 'review_denied'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',evidence_id,'version',version,
  'alias',data->'alias'))
  FROM (SELECT * FROM pkc_oa_enrollment.spring_application WHERE state='pending' AND user_id<>actor ORDER BY submitted_at LIMIT 50) a),'[]');
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
