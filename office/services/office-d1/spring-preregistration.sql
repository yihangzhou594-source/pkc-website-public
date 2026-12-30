-- Local candidate. No production object-store integration or third-party OCR.
BEGIN;
ALTER TABLE pkc_oa_enrollment.control_auth ADD COLUMN synthetic_prereg boolean NOT NULL DEFAULT false;
CREATE TABLE pkc_oa_enrollment.spring_reviewers(
 user_id uuid PRIMARY KEY, enabled boolean NOT NULL DEFAULT false,
 authorised_at timestamptz NOT NULL DEFAULT clock_timestamp(), authority_reference text NOT NULL CHECK(length(btrim(authority_reference))>0)
);
CREATE TABLE pkc_oa_enrollment.spring_application(
 user_id uuid PRIMARY KEY, version int NOT NULL CHECK(version>0), data jsonb NOT NULL,
 uid_string text NOT NULL CHECK(uid_string ~ '^[0-9]{10}$'),
 pics_version text NOT NULL, pics_at timestamptz NOT NULL, card_version text NOT NULL, card_at timestamptz NOT NULL,
 evidence_id uuid NOT NULL UNIQUE, state text NOT NULL CHECK(state IN ('pending','approved','returned')),
 submitted_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX spring_one_approved_uid ON pkc_oa_enrollment.spring_application(uid_string) WHERE state='approved';
CREATE TABLE pkc_oa_enrollment.spring_review_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), applicant_id uuid NOT NULL, version int NOT NULL,
 reviewer_id uuid NOT NULL, reviewer_authority text NOT NULL, identity_evidence text NOT NULL, rank_evidence text,
 decision text NOT NULL, decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pkc_oa_enrollment.spring_reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_application ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_review_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_reviewers,pkc_oa_enrollment.spring_application,pkc_oa_enrollment.spring_review_log
 FROM PUBLIC,anon,authenticated,service_role;


-- Real intake is off until a single operator-approved policy row is installed and enabled.
CREATE TABLE pkc_oa_enrollment.spring_intake_gate(
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 pics_version text NOT NULL CHECK(pics_version ~ '^[a-z0-9-]{1,64}$' AND pics_version NOT LIKE 'synthetic-%'),
 card_version text NOT NULL CHECK(card_version ~ '^[a-z0-9-]{1,64}$' AND card_version NOT LIKE 'synthetic-%'),
 competition_start date NOT NULL,
 competition_end date CHECK(competition_end>=competition_start)
);
CREATE TABLE pkc_oa_enrollment.spring_application_consent(
 applicant uuid NOT NULL,
 version int NOT NULL CHECK(version>0),
 mode text NOT NULL CHECK(mode IN ('synthetic','real')),
 pics_version text NOT NULL,
 pics_at timestamptz NOT NULL,
 card_version text NOT NULL,
 card_at timestamptz NOT NULL,
 PRIMARY KEY(applicant,version)
);
ALTER TABLE pkc_oa_enrollment.spring_intake_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_application_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_intake_gate,pkc_oa_enrollment.spring_application_consent
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pkc_oa_enrollment.spring_synthetic_enabled() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT synthetic_prereg FROM pkc_oa_enrollment.control_auth WHERE singleton),false)
$$;
CREATE FUNCTION pkc_oa_enrollment.spring_real_current(p_pics text,p_card text,p_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g
 JOIN pkc_oa_enrollment.season s ON s.id='2027-spring'
 WHERE g.singleton AND g.enabled AND NOT s.archived AND p_time<s.closes_at
 AND (p_pics IS NULL AND p_card IS NULL OR g.pics_version=p_pics AND g.card_version=p_card))
$$;
CREATE FUNCTION pkc_oa_enrollment.spring_intake_gate_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_review_log r
   JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=r.applicant_id AND c.version=r.version
   WHERE c.mode='real' AND r.decision='approved')
 THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'intake_policy_locked'; END IF;
  IF ROW(NEW.pics_version,NEW.card_version,NEW.competition_start,NEW.competition_end)
  IS DISTINCT FROM ROW(OLD.pics_version,OLD.card_version,OLD.competition_start,OLD.competition_end)
  THEN RAISE EXCEPTION 'intake_policy_locked'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- Take the same season fence before a policy mutation acquires any row lock.
CREATE FUNCTION pkc_oa_enrollment.spring_intake_gate_fence() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pkc_oa_enrollment.spring_lock();
 RETURN NULL;
END $$;
CREATE TRIGGER spring_intake_gate_fence BEFORE INSERT OR UPDATE OR DELETE ON pkc_oa_enrollment.spring_intake_gate
 FOR EACH STATEMENT EXECUTE FUNCTION pkc_oa_enrollment.spring_intake_gate_fence();
CREATE TRIGGER spring_intake_gate_guard BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.spring_intake_gate
 FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.spring_intake_gate_guard();
REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.spring_synthetic_enabled(),
 pkc_oa_enrollment.spring_real_current(text,text,timestamptz),pkc_oa_enrollment.spring_intake_gate_guard(),pkc_oa_enrollment.spring_intake_gate_fence()
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pkc_oa_enrollment.spring_application_state() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE a pkc_oa_enrollment.spring_application; g pkc_oa_enrollment.spring_intake_gate;
BEGIN
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=pkc_oa_enrollment.spring_actor();
 SELECT * INTO g FROM pkc_oa_enrollment.spring_intake_gate WHERE singleton;
 RETURN jsonb_build_object('version',coalesce(a.version,0),'state',coalesce(a.state,'not_started'),
  'real_intake',pkc_oa_enrollment.spring_real_current(NULL,NULL,clock_timestamp()),
  'pics_version',g.pics_version,'card_version',g.card_version,'competition_start',g.competition_start,'competition_end',g.competition_end);
END $$;

-- Only application fields and consent are accepted. Private card uploads use a separate service.
CREATE FUNCTION pkc_oa_enrollment.spring_apply(p_version int,p_data jsonb,p_pics text,p_card text,p_agree_pics boolean,p_agree_card boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; current_version int; checked_at timestamptz;
 lanes text[]:=ARRAY['对抗路','打野','中路','发育路','游走']; start_day date; end_day date; name text; mode text;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 checked_at:=clock_timestamp();
 IF p_pics='synthetic-pics-v1' AND p_card='synthetic-card-v1' AND pkc_oa_enrollment.spring_synthetic_enabled()
 THEN mode:='synthetic';
 ELSIF p_pics IS NOT NULL AND p_card IS NOT NULL AND pkc_oa_enrollment.spring_real_current(p_pics,p_card,checked_at)
 THEN mode:='real'; END IF;
 IF s.archived OR checked_at>=s.closes_at OR mode IS NULL
 OR p_agree_pics IS DISTINCT FROM true OR p_agree_card IS DISTINCT FROM true
 OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE season=s.id AND user_id=actor)
 THEN RAISE EXCEPTION 'application_unavailable'; END IF;
 SELECT version INTO current_version FROM pkc_oa_enrollment.spring_application WHERE user_id=actor;
 IF coalesce(current_version,0) IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'application_stale'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4500
 OR EXISTS(SELECT FROM jsonb_object_keys(p_data) k WHERE k NOT IN('name','uid','from','to','alias','english_alias','wechat','rank','primary','secondary','heroes'))
 OR NOT p_data ?& ARRAY['name','uid','from','to','alias','wechat','primary','heroes']
 OR EXISTS(SELECT FROM unnest(ARRAY['name','uid','from','to','alias','wechat','primary']) k WHERE jsonb_typeof(p_data->k) IS DISTINCT FROM 'string')
 OR (p_data ? 'rank' AND jsonb_typeof(p_data->'rank') NOT IN ('string','null'))
 OR (nullif(btrim(coalesce(p_data->>'rank','')),'') IS NOT NULL AND (length(btrim(p_data->>'rank'))>20 OR p_data->>'rank' ~ '[0-9]{8}|@|[[:cntrl:]]'))
 OR EXISTS(SELECT FROM unnest(ARRAY['english_alias','secondary']) k WHERE p_data ? k AND jsonb_typeof(p_data->k) IS DISTINCT FROM 'string')
 OR (p_data->>'name') !~ '^[A-Za-z][A-Za-z .''-]{1,79}$'
 OR jsonb_typeof(p_data->'uid') IS DISTINCT FROM 'string' OR (p_data->>'uid') !~ '^[0-9]{10}$'
 OR length(btrim(p_data->>'alias')) NOT BETWEEN 1 AND 40 OR (p_data->>'alias') ~ '[0-9]{8}|@|[[:cntrl:]]'
 OR length(coalesce(p_data->>'english_alias',''))>40
 OR (p_data->>'wechat') !~ '^[a-zA-Z0-9_-]{3,32}$'
 OR NOT (p_data->>'primary'=ANY(lanes)) OR
 (nullif(p_data->>'secondary','') IS NOT NULL AND (NOT (p_data->>'secondary'=ANY(lanes)) OR p_data->>'primary'=p_data->>'secondary'))
 OR p_data->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_data->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 OR jsonb_typeof(p_data->'heroes') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'application_invalid'; END IF;
 IF jsonb_array_length(p_data->'heroes')>3 OR EXISTS(SELECT FROM jsonb_array_elements(p_data->'heroes') h
  WHERE jsonb_typeof(h) IS DISTINCT FROM 'object' OR h->>'name' IS NULL OR length(btrim(h->>'name')) NOT BETWEEN 1 AND 22
  OR h->>'name' ~ '[0-9]{8}|@|[[:cntrl:]]' OR jsonb_typeof(h->'power') IS DISTINCT FROM 'number'
  OR h->>'power' !~ '^[0-9]{1,6}$' OR (h-'name'-'power')<>'{}'::jsonb)
 THEN RAISE EXCEPTION 'application_invalid'; END IF;
 start_day:=(p_data->>'from')::date;end_day:=(p_data->>'to')::date;
 IF start_day>end_day THEN RAISE EXCEPTION 'application_invalid'; END IF;
 name:=btrim(p_data->>'alias');
 INSERT INTO pkc_oa_enrollment.spring_application VALUES(actor,p_version+1,p_data,p_data->>'uid',
  p_pics,checked_at,p_card,checked_at,gen_random_uuid(),'pending',checked_at)
 ON CONFLICT(user_id) DO UPDATE SET version=excluded.version,data=excluded.data,uid_string=excluded.uid_string,
 pics_version=excluded.pics_version,pics_at=excluded.pics_at,card_version=excluded.card_version,card_at=excluded.card_at,
 evidence_id=excluded.evidence_id,state=excluded.state,submitted_at=excluded.submitted_at;
 INSERT INTO pkc_oa_enrollment.spring_application_consent VALUES(actor,p_version+1,mode,p_pics,checked_at,p_card,checked_at);
 INSERT INTO pkc_oa_enrollment.spring_profiles(user_id,alias) VALUES(actor,name)
 ON CONFLICT(user_id) DO UPDATE SET alias=excluded.alias,eligible=false,eligibility_version=spring_profiles.eligibility_version+1;
 RETURN pkc_oa_enrollment.spring_application_state();
END $$;

CREATE FUNCTION pkc_oa_enrollment.spring_review_queue() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor();
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled)
 THEN RAISE EXCEPTION 'review_denied'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',evidence_id,'version',version,
  'alias',data->'alias','name',data->'name','uid_last4',right(uid_string,4),'from',data->'from','to',data->'to','rank',data->'rank'))
  FROM (SELECT * FROM pkc_oa_enrollment.spring_application WHERE state='pending' AND user_id<>actor ORDER BY submitted_at LIMIT 50) a),'[]');
END $$;

CREATE FUNCTION pkc_oa_enrollment.spring_decide(p_evidence uuid,p_version int,p_approve boolean,p_identity text,p_rank text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; a pkc_oa_enrollment.spring_application; authority text; s pkc_oa_enrollment.season;
 c pkc_oa_enrollment.spring_application_consent; g pkc_oa_enrollment.spring_intake_gate;
 identity_ref text; card_decision uuid; term_start date; term_end date;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 SELECT authority_reference INTO authority FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled FOR SHARE;
 IF authority IS NULL OR s.archived OR clock_timestamp()>=s.closes_at OR p_approve IS NULL OR length(btrim(coalesce(p_rank,'')))>150 THEN RAISE EXCEPTION 'review_denied'; END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE evidence_id=p_evidence AND version=p_version AND state='pending' FOR UPDATE;
 IF NOT FOUND OR a.user_id=actor THEN RAISE EXCEPTION 'review_denied'; END IF;
 SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=a.user_id AND version=a.version;
 IF NOT FOUND OR c.pics_version<>a.pics_version OR c.card_version<>a.card_version THEN RAISE EXCEPTION 'review_denied'; END IF;
 IF c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled() THEN
  IF length(btrim(coalesce(p_identity,''))) NOT BETWEEN 2 AND 150 THEN RAISE EXCEPTION 'review_denied'; END IF;
  identity_ref:=p_identity;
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
 INSERT INTO pkc_oa_enrollment.spring_review_log(applicant_id,version,reviewer_id,reviewer_authority,identity_evidence,rank_evidence,decision)
 VALUES(a.user_id,a.version,actor,authority,identity_ref,nullif(btrim(coalesce(p_rank,'')),''),CASE WHEN p_approve THEN 'approved' ELSE 'returned' END);
 RETURN p_approve;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'review_conflict';
END $$;

CREATE FUNCTION public.pkc_spring_apply_v2(p_version int,p_data jsonb,p_pics text,p_card text,p_agree_pics boolean,p_agree_card boolean)
 RETURNS jsonb LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT pkc_oa_enrollment.spring_apply(p_version,p_data,p_pics,p_card,p_agree_pics,p_agree_card) $$;
CREATE FUNCTION public.pkc_spring_application_v2() RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=''
 AS $$ SELECT pkc_oa_enrollment.spring_application_state() $$;
CREATE FUNCTION public.pkc_spring_review_queue_v2() RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=''
 AS $$ SELECT pkc_oa_enrollment.spring_review_queue() $$;
CREATE FUNCTION public.pkc_spring_decide_v2(p_evidence uuid,p_version int,p_approve boolean,p_identity text,p_rank text)
 RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT pkc_oa_enrollment.spring_decide(p_evidence,p_version,p_approve,p_identity,p_rank) $$;
REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.spring_apply(int,jsonb,text,text,boolean,boolean),
 pkc_oa_enrollment.spring_application_state(),pkc_oa_enrollment.spring_review_queue(),
 pkc_oa_enrollment.spring_decide(uuid,int,boolean,text,text),public.pkc_spring_apply_v2(int,jsonb,text,text,boolean,boolean),
 public.pkc_spring_application_v2(),public.pkc_spring_review_queue_v2(),public.pkc_spring_decide_v2(uuid,int,boolean,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.spring_apply(int,jsonb,text,text,boolean,boolean),
 pkc_oa_enrollment.spring_application_state(),pkc_oa_enrollment.spring_review_queue(),
 pkc_oa_enrollment.spring_decide(uuid,int,boolean,text,text),public.pkc_spring_apply_v2(int,jsonb,text,text,boolean,boolean),
 public.pkc_spring_application_v2(),public.pkc_spring_review_queue_v2(),public.pkc_spring_decide_v2(uuid,int,boolean,text,text)
 TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;

