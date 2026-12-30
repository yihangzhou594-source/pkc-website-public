-- Candidate only. Apply after spring-preregistration.sql in a disposable fixture.
-- No gate row, secret or active cohort is installed by this migration.
BEGIN;
CREATE TABLE pkc_oa_enrollment.spring_card_authority (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 key_hash text NOT NULL CHECK(key_hash ~ '^[0-9a-f]{64}$'),
 pics_version text NOT NULL,
 card_version text NOT NULL,
 closes_at timestamptz NOT NULL
);
CREATE TABLE pkc_oa_enrollment.spring_card_identity_result (
 decision_id uuid PRIMARY KEY,
 applicant uuid NOT NULL REFERENCES pkc_oa_enrollment.spring_application(user_id),
 application_version integer NOT NULL CHECK(application_version>0),
 pics_version text NOT NULL,
 card_version text NOT NULL,
 result text NOT NULL CHECK(result IN ('approved','returned')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(applicant,application_version)
);
ALTER TABLE pkc_oa_enrollment.spring_card_authority ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_card_identity_result ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_card_authority,pkc_oa_enrollment.spring_card_identity_result
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pkc_oa_enrollment.card_authority_call(p_action text,p_subject uuid,p_version integer,
 p_pics text,p_card text,p_decision uuid,p_result text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
 c pkc_oa_enrollment.spring_application_consent;
 bridge_key text;
 gate pkc_oa_enrollment.spring_card_authority;
 application pkc_oa_enrollment.spring_application;
 previous pkc_oa_enrollment.spring_card_identity_result;
 season_row pkc_oa_enrollment.season;
 valid boolean;
BEGIN
 bridge_key:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 IF bridge_key IS NULL OR bridge_key !~ '^[0-9a-f]{64}$' OR p_subject IS NULL THEN RAISE EXCEPTION 'card_authority_denied'; END IF;
 SELECT * INTO gate FROM pkc_oa_enrollment.spring_card_authority
 WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(bridge_key,'UTF8')),'hex');
 IF NOT FOUND THEN RAISE EXCEPTION 'card_authority_denied'; END IF;

 IF p_action='decision' THEN
  season_row:=pkc_oa_enrollment.spring_lock();
  SELECT * INTO gate FROM pkc_oa_enrollment.spring_card_authority WHERE singleton FOR SHARE;
  IF NOT FOUND OR NOT gate.enabled OR gate.key_hash<>encode(sha256(convert_to(bridge_key,'UTF8')),'hex') THEN RAISE EXCEPTION 'card_authority_denied'; END IF;
  IF p_version IS NULL OR p_version<1 OR p_decision IS NULL OR p_result IS NULL OR p_result NOT IN('approved','returned') THEN
   RAISE EXCEPTION 'card_authority_invalid';
  END IF;
  SELECT * INTO previous FROM pkc_oa_enrollment.spring_card_identity_result WHERE decision_id=p_decision;
  IF FOUND THEN
   IF previous.applicant IS DISTINCT FROM p_subject OR previous.application_version IS DISTINCT FROM p_version
     OR previous.pics_version IS DISTINCT FROM p_pics OR previous.card_version IS DISTINCT FROM p_card OR previous.result IS DISTINCT FROM p_result
   THEN RETURN jsonb_build_object('outcome','conflict','decision',p_decision); END IF;
   RETURN jsonb_build_object('outcome','applied','decision',p_decision);
  END IF;
  IF season_row.archived OR clock_timestamp()>=gate.closes_at THEN
   RETURN jsonb_build_object('outcome','closed','decision',p_decision);
  END IF;
  SELECT * INTO application FROM pkc_oa_enrollment.spring_application WHERE user_id=p_subject FOR SHARE;
  IF NOT FOUND OR application.state<>'pending' OR application.version IS DISTINCT FROM p_version
   OR application.pics_version IS DISTINCT FROM p_pics OR application.card_version IS DISTINCT FROM p_card
   OR gate.pics_version IS DISTINCT FROM p_pics OR gate.card_version IS DISTINCT FROM p_card
  THEN RETURN jsonb_build_object('outcome','stale','decision',p_decision); END IF;
  SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=p_subject AND version=p_version;
  IF NOT FOUND OR c.pics_version<>p_pics OR c.card_version<>p_card THEN
   RETURN jsonb_build_object('outcome','stale','decision',p_decision);
  END IF;
  IF NOT (c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled() OR c.mode='real' AND
    pkc_oa_enrollment.spring_real_current(c.pics_version,c.card_version,clock_timestamp())) THEN
   RETURN jsonb_build_object('outcome','closed','decision',p_decision);
  END IF;
  INSERT INTO pkc_oa_enrollment.spring_card_identity_result(decision_id,applicant,application_version,pics_version,card_version,result)
   VALUES(p_decision,p_subject,p_version,p_pics,p_card,p_result) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','conflict','decision',p_decision); END IF;
  RETURN jsonb_build_object('outcome','applied','decision',p_decision);
 ELSIF p_action='proof' THEN
  SELECT * INTO season_row FROM pkc_oa_enrollment.season WHERE id='2027-spring';
  SELECT * INTO application FROM pkc_oa_enrollment.spring_application WHERE user_id=p_subject;
  SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=p_subject AND version=application.version;
  valid:=coalesce(c.pics_version=application.pics_version AND c.card_version=application.card_version
   AND (c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled() OR c.mode='real' AND
    pkc_oa_enrollment.spring_real_current(c.pics_version,c.card_version,clock_timestamp()))
   AND application.state='pending' AND NOT season_row.archived AND clock_timestamp()<gate.closes_at
   AND application.pics_at IS NOT NULL AND application.card_at IS NOT NULL
   AND application.pics_version=gate.pics_version AND application.card_version=gate.card_version,false);
  RETURN jsonb_build_object('subject',p_subject,'season','2027-spring','version',application.version,
   'picsVersion',application.pics_version,'cardVersion',application.card_version,
   'picsAccepted',valid,'cardAccepted',valid,'available',valid);
 END IF;
 RAISE EXCEPTION 'card_authority_invalid';
END $$;
CREATE FUNCTION public.pkc_spring_card_authority_v1(p_action text,p_subject uuid,p_version integer,
 p_pics text,p_card text,p_decision uuid,p_result text) RETURNS jsonb
 LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT pkc_oa_enrollment.card_authority_call(p_action,p_subject,p_version,p_pics,p_card,p_decision,p_result)
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.card_authority_call(text,uuid,integer,text,text,uuid,text),
 public.pkc_spring_card_authority_v1(text,uuid,integer,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA pkc_oa_enrollment TO anon;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.card_authority_call(text,uuid,integer,text,text,uuid,text),
 public.pkc_spring_card_authority_v1(text,uuid,integer,text,text,uuid,text) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;

