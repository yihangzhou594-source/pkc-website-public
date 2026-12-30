-- Apply once to the isolated spring ledger. This transaction does not open registration.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL TIME ZONE 'UTC';
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.season WHERE id='2027-spring' AND opened_at IS NULL AND closes_at='2027-01-24 04:00Z')
 OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams)
 THEN RAISE EXCEPTION 'unexpected spring ledger'; END IF;
END $$;
ALTER TABLE pkc_oa_enrollment.season DROP CONSTRAINT season_closes_at_check,
 ADD CONSTRAINT spring_cutoff CHECK (closes_at >= '2026-12-01 00:00+08' AND closes_at < '2027-05-01 00:00+08'),
 ADD COLUMN revision int NOT NULL DEFAULT 1,
 ADD COLUMN capacity int NOT NULL DEFAULT 20 CHECK(capacity BETWEEN 1 AND 20),
 ADD COLUMN archived boolean NOT NULL DEFAULT false,
 ADD COLUMN schedule_public boolean NOT NULL DEFAULT false,
 ADD COLUMN announcement text NOT NULL DEFAULT '' CHECK(length(announcement)<=800),
 ADD COLUMN rules text NOT NULL DEFAULT 'preview' CHECK(rules IN ('hidden','preview')),
 ADD CONSTRAINT archive_closed CHECK(NOT archived OR (opened_at IS NULL AND NOT schedule_public));

CREATE TABLE pkc_oa_enrollment.control_auth(
 singleton boolean PRIMARY KEY CHECK(singleton),
 key_hash text NOT NULL CHECK(key_hash ~ '^[0-9a-f]{64}$'),
 intake_ready boolean NOT NULL DEFAULT false
);
CREATE TABLE pkc_oa_enrollment.control_audit(
 request_id uuid PRIMARY KEY, actor text NOT NULL, revision int NOT NULL UNIQUE,
 prior jsonb NOT NULL, saved jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pkc_oa_enrollment.control_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.control_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.control_auth,pkc_oa_enrollment.control_audit FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pkc_oa_enrollment.public_state() RETURNS jsonb
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',s.id,'revision',s.revision,'capacity',s.capacity,'archived',s.archived,
 'schedule_public',s.schedule_public,'rules',s.rules,'announcement',s.announcement,'closes_at',s.closes_at,
 'full',n.last_slot>=s.capacity,
 'registration_open',COALESCE(a.intake_ready AND NOT s.archived AND s.opened_at<=clock_timestamp()
 AND s.closes_at>clock_timestamp() AND n.last_slot<s.capacity,false))
 FROM pkc_oa_enrollment.season s LEFT JOIN pkc_oa_enrollment.control_auth a ON a.singleton
 CROSS JOIN LATERAL(SELECT COALESCE(max(slot),0) last_slot FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id)n
 WHERE s.id='2027-spring'
$$;
CREATE FUNCTION pkc_oa_enrollment.control(p_action text,p_payload jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
 k text; ready boolean; s pkc_oa_enrollment.season%ROWTYPE; prior jsonb;
 cutoff timestamptz; capacity_new int; opening boolean; archive boolean; schedule_show boolean; at_time timestamptz;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-control';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'control_denied'; END IF;
 SELECT intake_ready INTO ready FROM pkc_oa_enrollment.control_auth
 WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex');
 IF NOT FOUND THEN RAISE EXCEPTION 'control_denied'; END IF;
 IF p_action='lookup' THEN
 RETURN jsonb_build_object('saved_revision',(SELECT revision FROM pkc_oa_enrollment.control_audit
  WHERE request_id=(p_payload->>'request_id')::uuid AND actor=p_payload->>'actor'));
 END IF;
 IF p_action='save' THEN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
   OR NOT p_payload ?& ARRAY['actor','request_id','revision','capacity','closes_at','archived','registration_enabled','schedule_public','rules','announcement']
   OR jsonb_typeof(p_payload->'revision')<>'number' OR jsonb_typeof(p_payload->'capacity')<>'number'
   OR jsonb_typeof(p_payload->'announcement')<>'string' OR length(p_payload->>'announcement')>800
   OR p_payload->>'announcement' ~ '[@<>]|[0-9]{8}'
   OR p_payload->>'rules' NOT IN ('preview','hidden') OR p_payload->>'actor' !~ '^[a-zA-Z0-9:_-]{1,128}$'
   OR jsonb_typeof(p_payload->'registration_enabled')<>'boolean' OR jsonb_typeof(p_payload->'archived')<>'boolean'
   OR jsonb_typeof(p_payload->'schedule_public')<>'boolean'
   OR p_payload->>'closes_at' !~ '^202[67]-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:00)?[+]08:00$'
  THEN RAISE EXCEPTION 'settings_invalid'; END IF;
  cutoff:=(p_payload->>'closes_at')::timestamptz;
  capacity_new:=(p_payload->>'capacity')::int;
  opening:=(p_payload->>'registration_enabled')::boolean;
  archive:=(p_payload->>'archived')::boolean;
  schedule_show:=(p_payload->>'schedule_public')::boolean;
  PERFORM pg_advisory_xact_lock(20270124,927);
  SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring' FOR UPDATE;
  IF s.revision IS DISTINCT FROM (p_payload->>'revision')::int THEN RAISE EXCEPTION 'settings_stale'; END IF;
  at_time:=clock_timestamp();
  IF capacity_new NOT BETWEEN 1 AND 20 OR capacity_new<(SELECT COALESCE(max(slot),0) FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id)
  THEN RAISE EXCEPTION 'capacity_invalid'; END IF;
  IF opening AND (ready IS NOT TRUE OR cutoff<=at_time) THEN RAISE EXCEPTION 'intake_blocked'; END IF;
  prior:=to_jsonb(s);
  UPDATE pkc_oa_enrollment.season SET revision=revision+1,capacity=capacity_new,
   closes_at=cutoff,archived=archive,schedule_public=schedule_show,rules=p_payload->>'rules',
   announcement=btrim(p_payload->>'announcement'),opened_at=CASE WHEN opening THEN coalesce(opened_at,at_time) END
  WHERE id=s.id RETURNING * INTO STRICT s;
  INSERT INTO pkc_oa_enrollment.control_audit(request_id,actor,revision,prior,saved)
  VALUES((p_payload->>'request_id')::uuid,p_payload->>'actor',s.revision,prior,to_jsonb(s));
 ELSIF p_action IS DISTINCT FROM 'read' OR p_payload IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'settings_invalid';
 END IF;
 RETURN pkc_oa_enrollment.public_state()||jsonb_build_object('intake_ready',ready,
 'registration_enabled',(SELECT opened_at IS NOT NULL FROM pkc_oa_enrollment.season WHERE id='2027-spring'),
 'team_ids',COALESCE((SELECT jsonb_agg(team_id ORDER BY slot) FROM pkc_oa_enrollment.accepted_teams WHERE season='2027-spring'),'[]'::jsonb));
END $$;

CREATE FUNCTION public.pkc_event_public_v1() RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=''
 AS $$ SELECT pkc_oa_enrollment.public_state() $$;
CREATE FUNCTION public.pkc_event_control_v1(p_action text,p_payload jsonb) RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=''
 AS $$ SELECT pkc_oa_enrollment.control(p_action,p_payload) $$;
REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.public_state(),pkc_oa_enrollment.control(text,jsonb),
 public.pkc_event_public_v1(),public.pkc_event_control_v1(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA pkc_oa_enrollment TO anon;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.public_state(),pkc_oa_enrollment.control(text,jsonb),
 public.pkc_event_public_v1(),public.pkc_event_control_v1(text,jsonb) TO anon,authenticated;

-- Spring enrollment is wholly independent of the historical site/team tables.
CREATE TABLE pkc_oa_enrollment.spring_profiles (
 user_id uuid PRIMARY KEY, alias text NOT NULL CHECK(length(btrim(alias)) BETWEEN 1 AND 40 AND alias !~ '[0-9]{8}|@|[[:cntrl:]]'),
 eligible boolean NOT NULL DEFAULT false, eligibility_version int NOT NULL DEFAULT 1 CHECK(eligibility_version>0)
);
CREATE TABLE pkc_oa_enrollment.spring_teams (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 40 AND name !~ '[0-9]{8}|@|[[:cntrl:]]'),
 captain_id uuid NOT NULL REFERENCES pkc_oa_enrollment.spring_profiles(user_id)
);
CREATE UNIQUE INDEX spring_team_name_unique ON pkc_oa_enrollment.spring_teams(lower(btrim(name)));
CREATE TABLE pkc_oa_enrollment.spring_members (
 user_id uuid PRIMARY KEY REFERENCES pkc_oa_enrollment.spring_profiles(user_id),
 team_id uuid NOT NULL REFERENCES pkc_oa_enrollment.spring_teams(id),
 membership_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
CREATE INDEX spring_members_by_team ON pkc_oa_enrollment.spring_members(team_id);
CREATE TABLE pkc_oa_enrollment.attendance_versions(version text PRIMARY KEY, wording text NOT NULL);
INSERT INTO pkc_oa_enrollment.attendance_versions VALUES('spring-2027-2026-12-26-v1',
 '我已阅读参赛时间安排。1 月 25 日开赛，2 月 6–14 日春节休赛，Reading Week 及复活节照常比赛，目标 4 月上旬完赛。每周通常一场，部分周次两场，我会预留每周最多两场的时间。比赛由组委会统一排期，调期按规程申请。');
ALTER TABLE pkc_oa_enrollment.season ADD COLUMN attendance_version text NOT NULL DEFAULT 'spring-2027-2026-12-26-v1'
 REFERENCES pkc_oa_enrollment.attendance_versions(version);
CREATE TABLE pkc_oa_enrollment.attendance_confirmations(
 membership_id uuid NOT NULL, user_id uuid NOT NULL, version text NOT NULL REFERENCES pkc_oa_enrollment.attendance_versions(version),
 eligibility_version int NOT NULL, confirmed_at timestamptz NOT NULL, PRIMARY KEY(membership_id,version,eligibility_version)
);
CREATE TABLE pkc_oa_enrollment.accepted_proofs(
 season text NOT NULL, team_id uuid NOT NULL, revision text NOT NULL, attendance_version text NOT NULL,
 roster_proof jsonb NOT NULL, PRIMARY KEY(season,team_id),
 FOREIGN KEY(season,team_id) REFERENCES pkc_oa_enrollment.accepted_teams(season,team_id)
);

ALTER TABLE pkc_oa_enrollment.spring_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.attendance_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.attendance_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.accepted_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_profiles,pkc_oa_enrollment.spring_teams,pkc_oa_enrollment.spring_members,
 pkc_oa_enrollment.attendance_versions,pkc_oa_enrollment.attendance_confirmations,pkc_oa_enrollment.accepted_proofs
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION public.pkc_2027_submit_team_registration(uuid,boolean),
 pkc_oa_enrollment.confirm_owned_team(uuid,boolean),pkc_oa_enrollment.record_success(uuid,text,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION pkc_oa_enrollment.spring_actor() RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR auth.jwt()->>'role' IS DISTINCT FROM 'authenticated'
 OR auth.jwt()->'is_anonymous' IS DISTINCT FROM 'false'::jsonb
 THEN RAISE EXCEPTION 'login_required'; END IF;
 RETURN auth.uid();
END $$;

-- All spring mutation entry points serialize on the same season fence.
CREATE FUNCTION pkc_oa_enrollment.spring_lock() RETURNS pkc_oa_enrollment.season
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE s pkc_oa_enrollment.season;
BEGIN
 PERFORM pg_advisory_xact_lock(20270124,927);
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring' FOR UPDATE;
 RETURN s;
END $$;

CREATE FUNCTION pkc_oa_enrollment.spring_roster(t uuid,ver text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'user_id',p.user_id,'alias',p.alias,'eligible',p.eligible,'eligibility_version',p.eligibility_version,
  'membership_id',m.membership_id,'confirmed_at',c.confirmed_at) ORDER BY p.user_id),'[]')
 FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
 LEFT JOIN pkc_oa_enrollment.attendance_confirmations c ON c.membership_id=m.membership_id AND c.user_id=m.user_id
  AND c.version=ver AND c.eligibility_version=p.eligibility_version
 WHERE m.team_id=t
$$;
CREATE FUNCTION pkc_oa_enrollment.spring_revision(t pkc_oa_enrollment.spring_teams,v text,r jsonb) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(t.id,t.captain_id,t.name,v,r)::text,'UTF8')),'hex')
$$;

CREATE FUNCTION pkc_oa_enrollment.spring_review() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; t pkc_oa_enrollment.spring_teams; s pkc_oa_enrollment.season;
 r jsonb; mine jsonb; members jsonb; a pkc_oa_enrollment.accepted_teams; captain boolean; status text; terms text;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 SELECT wording INTO STRICT terms FROM pkc_oa_enrollment.attendance_versions WHERE version=s.attendance_version;
 SELECT x.* INTO a FROM pkc_oa_enrollment.accepted_teams x JOIN pkc_oa_enrollment.accepted_members m USING(season,team_id)
 WHERE m.season=s.id AND m.user_id=actor;
 IF FOUND THEN
  RETURN jsonb_build_object('state','accepted','team_name',a.team_name,'slot',a.slot,'accepted_at',a.accepted_at);
 END IF;
 SELECT t1.* INTO t FROM pkc_oa_enrollment.spring_teams t1 JOIN pkc_oa_enrollment.spring_members m ON m.team_id=t1.id
 WHERE m.user_id=actor;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('state','no_team','version',s.attendance_version,'terms',terms);
 END IF;
 r:=pkc_oa_enrollment.spring_roster(t.id,s.attendance_version);
 SELECT x INTO mine FROM jsonb_array_elements(r) x WHERE x->>'user_id'=actor::text;
 captain:=t.captain_id=actor;
 IF captain THEN
  SELECT jsonb_agg(jsonb_build_object('alias',x->'alias','confirmed',x->'eligible'='true'::jsonb AND x->>'confirmed_at' IS NOT NULL,'self',x->>'user_id'=actor::text))
  INTO members FROM jsonb_array_elements(r) x;
 END IF;
 status:=CASE WHEN (pkc_oa_enrollment.public_state()->'registration_open') IS DISTINCT FROM 'true'::jsonb THEN 'closed'
  WHEN jsonb_array_length(r) NOT BETWEEN 5 AND 6 THEN 'incomplete'
  WHEN EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->'eligible' IS DISTINCT FROM 'true'::jsonb OR x->>'confirmed_at' IS NULL) THEN 'pending'
  ELSE 'ready' END;
 RETURN jsonb_build_object('state',status,'team_id',t.id,'role',CASE WHEN captain THEN 'captain' ELSE 'member' END,
  'team_name',t.name,'version',s.attendance_version,'terms',terms,'membership_id',mine->'membership_id',
  'confirmed_at',CASE WHEN mine->'eligible'='true'::jsonb THEN mine->'confirmed_at' END,
  'can_confirm',coalesce(mine->'eligible'='true'::jsonb AND NOT s.archived AND clock_timestamp()<s.closes_at
    AND (SELECT intake_ready FROM pkc_oa_enrollment.control_auth WHERE singleton),false),
  'members',members,'revision',CASE WHEN captain AND status='ready' THEN pkc_oa_enrollment.spring_revision(t,s.attendance_version,r) END);
END $$;

CREATE FUNCTION pkc_oa_enrollment.spring_confirm(p_membership uuid,p_version text,p_agree boolean) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; ver int;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 IF p_agree IS DISTINCT FROM true OR p_version IS DISTINCT FROM s.attendance_version OR s.archived
 OR clock_timestamp()>=s.closes_at OR NOT COALESCE((SELECT intake_ready FROM pkc_oa_enrollment.control_auth WHERE singleton),false)
 OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE season=s.id AND user_id=actor)
 THEN RAISE EXCEPTION 'confirmation_unavailable'; END IF;
 SELECT p.eligibility_version INTO ver FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
 WHERE m.user_id=actor AND m.membership_id=p_membership AND p.eligible;
 IF NOT FOUND THEN RAISE EXCEPTION 'confirmation_unavailable'; END IF;
 INSERT INTO pkc_oa_enrollment.attendance_confirmations VALUES(p_membership,actor,p_version,ver,clock_timestamp())
 ON CONFLICT DO NOTHING;
 RETURN pkc_oa_enrollment.spring_review();
END $$;

CREATE FUNCTION pkc_oa_enrollment.spring_submit(p_team uuid,p_revision text,p_confirm boolean) RETURNS int
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; t pkc_oa_enrollment.spring_teams; r jsonb; slot_new int; previous int; accepted_at_server timestamptz;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 IF p_confirm IS DISTINCT FROM true OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'review_required'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT a.slot INTO previous FROM pkc_oa_enrollment.accepted_teams a JOIN pkc_oa_enrollment.accepted_proofs p USING(season,team_id)
 WHERE a.season=s.id AND a.team_id=p_team AND a.captain_id=actor AND p.revision=p_revision;
 IF FOUND THEN RETURN previous; END IF;
 SELECT * INTO t FROM pkc_oa_enrollment.spring_teams WHERE id=p_team AND captain_id=actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'review_required'; END IF;
 r:=pkc_oa_enrollment.spring_roster(t.id,s.attendance_version);
 SELECT coalesce(max(slot),0)+1 INTO slot_new FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id;
 accepted_at_server:=clock_timestamp();
 IF s.archived OR s.opened_at IS NULL OR accepted_at_server<s.opened_at OR accepted_at_server>=s.closes_at
 OR NOT COALESCE((SELECT intake_ready FROM pkc_oa_enrollment.control_auth WHERE singleton),false)
 OR slot_new>s.capacity OR jsonb_array_length(r) NOT BETWEEN 5 AND 6
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->>'user_id'=actor::text)
 OR EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->'eligible' IS DISTINCT FROM 'true'::jsonb OR x->>'confirmed_at' IS NULL
    OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members y WHERE y.season=s.id AND y.user_id=(x->>'user_id')::uuid))
 OR p_revision IS DISTINCT FROM pkc_oa_enrollment.spring_revision(t,s.attendance_version,r)
 THEN RAISE EXCEPTION 'review_required'; END IF;
 INSERT INTO pkc_oa_enrollment.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size,accepted_at)
 VALUES(s.id,t.id,t.name,actor,slot_new,jsonb_array_length(r),accepted_at_server);
 INSERT INTO pkc_oa_enrollment.accepted_members(season,team_id,user_id,alias)
 SELECT s.id,t.id,user_id,alias FROM jsonb_to_recordset(r) x(user_id uuid,alias text);
 INSERT INTO pkc_oa_enrollment.accepted_proofs VALUES(s.id,t.id,p_revision,s.attendance_version,r);
 RETURN slot_new;
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RAISE EXCEPTION 'retry_review';
 WHEN OTHERS THEN RAISE EXCEPTION 'review_required';
END $$;

CREATE FUNCTION public.pkc_spring_review_v2() RETURNS jsonb LANGUAGE sql VOLATILE SET search_path=''
 AS $$ SELECT pkc_oa_enrollment.spring_review() $$;
CREATE FUNCTION public.pkc_spring_confirm_v2(p_membership uuid,p_version text,p_agree boolean) RETURNS jsonb
 LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT pkc_oa_enrollment.spring_confirm(p_membership,p_version,p_agree) $$;
CREATE FUNCTION public.pkc_spring_submit_v2(p_team uuid,p_revision text,p_confirm boolean) RETURNS int
 LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT pkc_oa_enrollment.spring_submit(p_team,p_revision,p_confirm) $$;

REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.spring_actor(),pkc_oa_enrollment.spring_lock(),pkc_oa_enrollment.spring_roster(uuid,text),
 pkc_oa_enrollment.spring_revision(pkc_oa_enrollment.spring_teams,text,jsonb),pkc_oa_enrollment.spring_review(),
 pkc_oa_enrollment.spring_confirm(uuid,text,boolean),pkc_oa_enrollment.spring_submit(uuid,text,boolean),
 public.pkc_spring_review_v2(),public.pkc_spring_confirm_v2(uuid,text,boolean),public.pkc_spring_submit_v2(uuid,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.spring_review(),pkc_oa_enrollment.spring_confirm(uuid,text,boolean),
 pkc_oa_enrollment.spring_submit(uuid,text,boolean),public.pkc_spring_review_v2(),
 public.pkc_spring_confirm_v2(uuid,text,boolean),public.pkc_spring_submit_v2(uuid,text,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
