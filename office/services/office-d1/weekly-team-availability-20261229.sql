-- Additive; no production data changed and no preference collection enabled until explicit OA policy sync.
-- Requires spring-qualification-fence and spring-qualification-mode-gate migrations first.
BEGIN;
SET LOCAL lock_timeout='3s';
-- This is the final fresh-candidate migration; an old unreleased weekly schema
-- is intentionally not upgraded in place. Exact final-version reapply is safe.
DO $$ BEGIN
 IF to_regclass('pkc_oa_enrollment.weekly_availability_policy') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='pkc_oa_enrollment' AND table_name='weekly_availability_policy' AND column_name='grid_generation') THEN RAISE EXCEPTION 'weekly_candidate_preflight_required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.weekly_availability_policy(
 season text PRIMARY KEY REFERENCES pkc_oa_enrollment.season(id), revision integer NOT NULL CHECK(revision>0),
 start_day date NOT NULL,end_day date NOT NULL,source_end_day date,breaks jsonb NOT NULL CHECK(jsonb_typeof(breaks)='array'),grid_generation integer NOT NULL DEFAULT 1 CHECK(grid_generation>0),
 enabled boolean NOT NULL DEFAULT false, pending_revision integer CHECK(pending_revision>revision), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(end_day>=start_day AND end_day-start_day<=183)
);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.weekly_availability_submissions(
 season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),team_id uuid NOT NULL,week_start date NOT NULL,
 revision integer NOT NULL CHECK(revision>0), policy_revision integer NOT NULL,grid_generation integer NOT NULL CHECK(grid_generation>0),available_days jsonb NOT NULL CHECK(jsonb_typeof(available_days)='array'),
 mode text NOT NULL CHECK(mode IN('ranges','all','none')),intervals jsonb NOT NULL CHECK(jsonb_typeof(intervals)='array'),note text NOT NULL DEFAULT '' CHECK(length(note)<=200 AND note !~ '[<>[:cntrl:]]|[0-9]{8}'),
 submitted_by uuid NOT NULL,submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(season,team_id,week_start,revision)
);
-- Personal opinions are never exposed by the OA control RPC. An immutable
-- membership key prevents a departed/rejoined member's old ballot returning.
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.weekly_availability_votes(
 season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),team_id uuid NOT NULL,week_start date NOT NULL,
 voter uuid NOT NULL,membership_key text NOT NULL CHECK(membership_key ~ '^[a-f0-9]{64}$'),revision integer NOT NULL CHECK(revision>0),policy_revision integer NOT NULL,grid_generation integer NOT NULL CHECK(grid_generation>0),
 slot_set jsonb NOT NULL CHECK(jsonb_typeof(slot_set)='array'),selection jsonb NOT NULL CHECK(jsonb_typeof(selection)='array'),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=200 AND note !~ '[<>[:cntrl:]]|[0-9]{8}'), submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(season,team_id,week_start,voter,membership_key,revision)
);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.weekly_availability_consents(
 season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),user_id uuid NOT NULL,version text NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(season,user_id,version)
);
ALTER TABLE pkc_oa_enrollment.weekly_availability_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.weekly_availability_consents FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE pkc_oa_enrollment.weekly_availability_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.weekly_availability_votes FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE pkc_oa_enrollment.weekly_availability_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.weekly_availability_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.weekly_availability_policy,pkc_oa_enrollment.weekly_availability_submissions FROM PUBLIC,anon,authenticated,service_role;

-- Weeks with no competition days (e.g. full holiday weeks) do not require a submission.
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_weeks(p_season text)
RETURNS TABLE(week_start date,first boolean,deadline timestamptz,available_days jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH days AS (
 SELECT p.start_day+i AS day FROM pkc_oa_enrollment.weekly_availability_policy p,
 LATERAL generate_series(0,p.end_day-p.start_day) i WHERE p.season=p_season AND p.enabled
 AND EXISTS(SELECT 1 FROM pkc_oa_enrollment.season s WHERE s.id=p.season AND s.closes_at<=(p.start_day::timestamp AT TIME ZONE 'Asia/Hong_Kong'))
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p.breaks) b WHERE (p.start_day+i) BETWEEN (b->>'start')::date AND (b->>'end')::date)
 ), weeks AS (SELECT date_trunc('week',day::timestamp)::date AS week_start,jsonb_agg(day ORDER BY day) AS available_days FROM days GROUP BY 1), labelled AS (
 SELECT w.*,row_number() OVER(ORDER BY w.week_start)=1 AS first FROM weeks w)
 SELECT l.week_start,l.first,CASE WHEN l.first THEN s.closes_at ELSE ((l.week_start-14)::timestamp AT TIME ZONE 'Asia/Hong_Kong') END,l.available_days
 FROM labelled l CROSS JOIN pkc_oa_enrollment.season s WHERE s.id=p_season ORDER BY l.week_start
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_entry(p_season text,p_team uuid,p_week date,p_days jsonb,p_deadline timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('revision',COALESCE(q.revision,0),'mode',q.mode,'intervals',COALESCE(q.intervals,'[]'::jsonb),
 'submitted_at',q.submitted_at,'note',COALESCE(q.note,''),'status',CASE WHEN q.revision IS NOT NULL AND (q.available_days<>p_days OR q.grid_generation<>(SELECT grid_generation FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=p_season)) THEN 'needs_review' WHEN q.revision IS NOT NULL THEN 'submitted' WHEN clock_timestamp()>=p_deadline THEN 'closed_missing' ELSE 'missing' END)
 FROM (SELECT 1) x LEFT JOIN LATERAL(SELECT * FROM pkc_oa_enrollment.weekly_availability_submissions a WHERE a.season=p_season AND a.team_id=p_team AND a.week_start=p_week ORDER BY revision DESC LIMIT 1) q ON true
$$;
-- Only own current membership; accepted ledger supersedes pre-registration.
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_team(p_actor uuid,p_season text)
RETURNS TABLE(team_id uuid,team_name text,is_captain boolean,accepted boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT t.team_id,t.team_name,t.captain_id=p_actor,true FROM pkc_oa_enrollment.accepted_members m JOIN pkc_oa_enrollment.accepted_teams t USING(season,team_id)
 WHERE m.season=p_season AND m.user_id=p_actor AND pkc_oa_enrollment.spring_current_qualified(m.user_id)
 UNION ALL
 SELECT t.id,t.name,t.captain_id=p_actor,false FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id
 JOIN pkc_oa_enrollment.spring_profiles p ON p.user_id=m.user_id AND pkc_oa_enrollment.spring_current_qualified(p.user_id)
 WHERE m.user_id=p_actor AND t.dissolved_at IS NULL AND NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_members a WHERE a.season=p_season AND a.user_id=p_actor) AND NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=p_season AND a.team_id=t.id)
$$;
-- Hong Kong grid, no timezone conversion in the browser: weekday 18–24;
-- weekend 08–24, exact two-hour periods, final slot ends next day at 00:00.
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_slots(p_days jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('start',to_char(d.day::date+h.hour*interval '1 hour','YYYY-MM-DD"T"HH24:MI')||'+08:00','end',to_char(d.day::date+(h.hour+2)*interval '1 hour','YYYY-MM-DD"T"HH24:MI')||'+08:00') ORDER BY d.day,h.hour),'[]'::jsonb)
 FROM jsonb_array_elements_text(p_days) d(day) CROSS JOIN LATERAL generate_series(CASE WHEN extract(isodow FROM d.day::date)>=6 THEN 8 ELSE 18 END,22,2) h(hour)
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_members(p_season text,p_team uuid)
RETURNS TABLE(voter uuid,membership_key text,alias text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 -- Accepted proof freezes the membership and qualification epoch at submission.
 -- Preserve the exact pre-registration ballot only for that locked identity.
 -- A legacy accepted roster without proof receives an isolated stable identity.
 SELECT a.user_id,encode(sha256(convert_to(CASE WHEN proof.member IS NOT NULL AND proof.member ?& ARRAY['membership_id','eligibility_version'] AND (proof.member->>'eligibility_version')::integer=p.eligibility_version THEN jsonb_build_array('draft',proof.member->>'membership_id',(proof.member->>'eligibility_version')::integer) ELSE jsonb_build_array('accepted',a.team_id,a.user_id,p.eligibility_version) END::text,'UTF8')),'hex'),a.alias
 FROM pkc_oa_enrollment.accepted_members a JOIN pkc_oa_enrollment.spring_profiles p ON p.user_id=a.user_id AND pkc_oa_enrollment.spring_current_qualified(p.user_id) LEFT JOIN pkc_oa_enrollment.accepted_proofs r ON r.season=a.season AND r.team_id=a.team_id
 LEFT JOIN LATERAL(SELECT value member FROM jsonb_array_elements(r.roster_proof) WHERE value->>'user_id'=a.user_id::text LIMIT 1) proof ON true
 WHERE a.season=p_season AND a.team_id=p_team
 UNION ALL
 SELECT m.user_id,encode(sha256(convert_to(jsonb_build_array('draft',m.membership_id::text,p.eligibility_version)::text,'UTF8')),'hex'),p.alias
 FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
 JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id WHERE m.team_id=p_team AND t.dissolved_at IS NULL AND pkc_oa_enrollment.spring_current_qualified(p.user_id)
 AND NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=p_season AND a.team_id=p_team)
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_context(p_actor uuid,p_season text,p_team uuid,p_captain boolean,p_accepted boolean)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('weekly-rally-context-v1',p_actor,p_season,p_team,m.membership_key,p_captain,p_accepted,CASE WHEN p_accepted THEN COALESCE((SELECT revision FROM pkc_oa_enrollment.accepted_proofs WHERE season=p_season AND team_id=p_team),'legacy-accepted') ELSE (SELECT revision::text FROM pkc_oa_enrollment.spring_teams WHERE id=p_team) END)::text,'UTF8')),'hex')
 FROM pkc_oa_enrollment.weekly_availability_members(p_season,p_team) m WHERE m.voter=p_actor
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_vote_view(p_actor uuid,p_season text,p_team uuid,p_week date,p_days jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH grid AS (SELECT value AS slot FROM jsonb_array_elements(pkc_oa_enrollment.weekly_availability_slots(p_days))),
 grid_keys AS (SELECT COALESCE(jsonb_agg(slot->>'start' ORDER BY slot->>'start'),'[]'::jsonb) keys FROM grid),
 members AS (SELECT m.*,q.revision,q.selection,q.note,q.slot_set=(SELECT keys FROM grid_keys) AND q.grid_generation=(SELECT grid_generation FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=p_season) AS valid FROM pkc_oa_enrollment.weekly_availability_members(p_season,p_team) m
 LEFT JOIN LATERAL(SELECT * FROM pkc_oa_enrollment.weekly_availability_votes v WHERE v.season=p_season AND v.team_id=p_team AND v.week_start=p_week AND v.voter=m.voter AND v.membership_key=m.membership_key ORDER BY v.revision DESC LIMIT 1) q ON true),
 slots AS (SELECT COALESCE(jsonb_agg(slot||jsonb_build_object('available_count',(SELECT count(*) FROM members m WHERE m.valid AND m.selection ? (slot->>'start'))) ORDER BY slot->>'start'),'[]'::jsonb) AS value FROM grid)
 SELECT jsonb_build_object('slots',(SELECT value FROM slots),'member_count',(SELECT count(*) FROM members),'responded_count',(SELECT count(*) FROM members WHERE valid),
 'my_revision',COALESCE((SELECT revision FROM members WHERE voter=p_actor),0),'my_needs_review',COALESCE((SELECT revision IS NOT NULL AND NOT valid FROM members WHERE voter=p_actor),false),
 'my_selection',COALESCE((SELECT jsonb_agg(g.slot->>'start' ORDER BY g.slot->>'start') FROM grid g JOIN members m ON m.voter=p_actor AND m.selection ? (g.slot->>'start')),'[]'::jsonb),
 'my_note',COALESCE((SELECT note FROM members WHERE voter=p_actor),''),
 'team_notes',COALESCE((SELECT jsonb_agg(jsonb_build_object('alias',alias,'note',note) ORDER BY alias,voter) FROM members WHERE valid AND note<>''),'[]'::jsonb))
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.weekly_availability_read(p_actor uuid,p_season text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE own record; s pkc_oa_enrollment.season%ROWTYPE; p pkc_oa_enrollment.weekly_availability_policy%ROWTYPE; output jsonb; agreed boolean; ctx text; consent_ver constant text:='weekly-rally-20261229-v1';
BEGIN
 -- Read and all mutations acquire the same registration/membership fence.
 s:=pkc_oa_enrollment.spring_lock(); IF s.id IS DISTINCT FROM p_season THEN RAISE EXCEPTION 'availability_invalid'; END IF;
 SELECT * INTO p FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=p_season;
 SELECT * INTO own FROM pkc_oa_enrollment.weekly_team(p_actor,p_season);ctx:=pkc_oa_enrollment.weekly_availability_context(p_actor,p_season,own.team_id,own.is_captain,own.accepted);
 SELECT EXISTS(SELECT 1 FROM pkc_oa_enrollment.weekly_availability_consents c WHERE c.season=p_season AND c.user_id=p_actor AND c.version=consent_ver) INTO agreed;
 IF own.team_id IS NULL OR ctx IS NULL OR p.enabled IS DISTINCT FROM true OR s.archived OR s.closes_at>(p.start_day::timestamp AT TIME ZONE 'Asia/Hong_Kong') THEN RETURN jsonb_build_object('enabled',false,'team_name',own.team_name,'accepted',COALESCE(own.accepted,false),'is_captain',COALESCE(own.is_captain,false),'policy_revision',p.revision,'context_key',NULL,'consent_version',consent_ver,'consent_required',own.team_id IS NOT NULL AND NOT agreed,'weeks','[]'::jsonb); END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('week_start',w.week_start,'first',w.first,'deadline',w.deadline,'available_days',w.available_days,
 'can_submit',agreed AND own.is_captain AND clock_timestamp()<w.deadline AND (own.accepted OR w.first AND pkc_oa_enrollment.spring_qualification_active(p_actor,clock_timestamp())), 'can_vote',agreed AND clock_timestamp()<w.deadline AND (own.accepted OR w.first AND pkc_oa_enrollment.spring_qualification_active(p_actor,clock_timestamp())))||CASE WHEN agreed THEN pkc_oa_enrollment.weekly_availability_entry(p_season,own.team_id,w.week_start,w.available_days,w.deadline)||CASE WHEN own.is_captain THEN '{}'::jsonb ELSE jsonb_build_object('note','') END||pkc_oa_enrollment.weekly_availability_vote_view(p_actor,p_season,own.team_id,w.week_start,w.available_days)
 ELSE jsonb_build_object('revision',0,'mode',NULL,'intervals','[]'::jsonb,'note','','submitted_at',NULL,'status','missing','slots',(SELECT COALESCE(jsonb_agg(g.value||jsonb_build_object('available_count',NULL) ORDER BY g.value->>'start'),'[]'::jsonb) FROM jsonb_array_elements(pkc_oa_enrollment.weekly_availability_slots(w.available_days)) g),'member_count',NULL,'responded_count',NULL,'my_revision',0,'my_needs_review',false,'my_selection','[]'::jsonb,'my_note','','team_notes','[]'::jsonb) END ORDER BY w.week_start),'[]'::jsonb)
 INTO output FROM pkc_oa_enrollment.weekly_availability_weeks(p_season) w WHERE own.accepted OR w.first;
 RETURN jsonb_build_object('enabled',true,'team_name',own.team_name,'accepted',own.accepted,'is_captain',own.is_captain,'policy_revision',p.revision,'context_key',ctx,'consent_version',consent_ver,'consent_required',NOT agreed,'weeks',output);
END $$;
CREATE OR REPLACE FUNCTION public.pkc_weekly_availability_v1(p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor(); s pkc_oa_enrollment.season; own record; w record; p pkc_oa_enrollment.weekly_availability_policy%ROWTYPE; member_key text; ctx text; v integer; mode_new text; ranges jsonb; item jsonb; canon jsonb:='[]'::jsonb; grid jsonb; grid_keys jsonb; note_new text; consent_ver constant text:='weekly-rally-20261229-v1';
BEGIN
 IF p_action='read' AND p_payload='{}'::jsonb THEN RETURN pkc_oa_enrollment.weekly_availability_read(actor,'2027-spring'); END IF;
 IF p_action='consent' THEN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2 OR p_payload->>'version' IS DISTINCT FROM consent_ver OR p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'availability_invalid'; END IF;
  s:=pkc_oa_enrollment.spring_lock();SELECT * INTO own FROM pkc_oa_enrollment.weekly_team(actor,s.id);
  IF s.archived OR own.team_id IS NULL THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
  INSERT INTO pkc_oa_enrollment.weekly_availability_consents(season,user_id,version) VALUES(s.id,actor,consent_ver) ON CONFLICT DO NOTHING;
  RETURN pkc_oa_enrollment.weekly_availability_read(actor,s.id);
 END IF;
 IF p_action IS NULL OR p_action NOT IN('save','vote') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['week_start','policy_revision','revision','context_key']
 OR NOT COALESCE(p_payload->>'week_start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false) OR jsonb_typeof(p_payload->'revision') IS DISTINCT FROM 'number' OR jsonb_typeof(p_payload->'policy_revision') IS DISTINCT FROM 'number' OR NOT COALESCE(p_payload->>'context_key' ~ '^[a-f0-9]{64}$',false)
 THEN RAISE EXCEPTION 'availability_invalid'; END IF;
 IF p_action='vote' THEN
  IF NOT p_payload ?& ARRAY['slots','note'] OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>6 OR jsonb_typeof(p_payload->'note') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'availability_invalid'; END IF;
 ELSE
  IF NOT p_payload ?& ARRAY['mode','intervals'] OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN('week_start','policy_revision','revision','context_key','mode','intervals','note')) OR (p_payload ? 'note' AND jsonb_typeof(p_payload->'note') IS DISTINCT FROM 'string') THEN RAISE EXCEPTION 'availability_invalid'; END IF;
 END IF;
 note_new:=btrim(COALESCE(p_payload->>'note',''));
 IF length(note_new)>200 OR note_new ~ '[<>[:cntrl:]]|[0-9]{8}' THEN RAISE EXCEPTION 'availability_invalid'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO p FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=s.id;
 SELECT * INTO own FROM pkc_oa_enrollment.weekly_team(actor,s.id);
 SELECT * INTO w FROM pkc_oa_enrollment.weekly_availability_weeks(s.id) x WHERE x.week_start=(p_payload->>'week_start')::date;
 IF s.archived OR p.enabled IS DISTINCT FROM true OR p.revision IS DISTINCT FROM (p_payload->>'policy_revision')::int OR own.team_id IS NULL OR w.week_start IS NULL OR clock_timestamp()>=w.deadline OR (NOT own.accepted AND (NOT w.first OR NOT pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp())))
 THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.weekly_availability_consents c WHERE c.season=s.id AND c.user_id=actor AND c.version=consent_ver) THEN RAISE EXCEPTION 'availability_consent_required'; END IF;
 ctx:=pkc_oa_enrollment.weekly_availability_context(actor,s.id,own.team_id,own.is_captain,own.accepted);IF ctx IS NULL OR ctx IS DISTINCT FROM p_payload->>'context_key' THEN RAISE EXCEPTION 'availability_context_stale'; END IF;
 grid:=pkc_oa_enrollment.weekly_availability_slots(w.available_days);
 IF p_action='vote' THEN
  SELECT m.membership_key INTO member_key FROM pkc_oa_enrollment.weekly_availability_members(s.id,own.team_id) m WHERE m.voter=actor;
  IF member_key IS NULL THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
  SELECT COALESCE(max(revision),0) INTO v FROM pkc_oa_enrollment.weekly_availability_votes b WHERE b.season=s.id AND b.team_id=own.team_id AND b.week_start=w.week_start AND b.voter=actor AND b.membership_key=member_key;
  IF v IS DISTINCT FROM (p_payload->>'revision')::int THEN RAISE EXCEPTION 'availability_stale'; END IF;
  SELECT COALESCE(jsonb_agg(g.value->>'start' ORDER BY g.value->>'start'),'[]'::jsonb) INTO grid_keys FROM jsonb_array_elements(grid) g;
  ranges:=p_payload->'slots';
  IF jsonb_typeof(ranges) IS DISTINCT FROM 'array' OR jsonb_array_length(ranges)>31 OR EXISTS(SELECT 1 FROM jsonb_array_elements(ranges) x WHERE jsonb_typeof(x.value)<>'string' OR NOT grid_keys ? (x.value#>>'{}')) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(ranges))<>jsonb_array_length(ranges) THEN RAISE EXCEPTION 'availability_invalid'; END IF;
  SELECT COALESCE(jsonb_agg(value ORDER BY value),'[]'::jsonb) INTO canon FROM jsonb_array_elements(ranges);
  IF clock_timestamp()>=w.deadline THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
  INSERT INTO pkc_oa_enrollment.weekly_availability_votes(season,team_id,week_start,voter,membership_key,revision,policy_revision,grid_generation,slot_set,selection,note) VALUES(s.id,own.team_id,w.week_start,actor,member_key,v+1,p.revision,p.grid_generation,grid_keys,canon,note_new);
 ELSE
  IF own.is_captain IS DISTINCT FROM true THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
  SELECT COALESCE(max(revision),0) INTO v FROM pkc_oa_enrollment.weekly_availability_submissions WHERE season=s.id AND team_id=own.team_id AND week_start=w.week_start;
  IF v IS DISTINCT FROM (p_payload->>'revision')::int THEN RAISE EXCEPTION 'availability_stale'; END IF;
  mode_new:=p_payload->>'mode';ranges:=p_payload->'intervals';
  IF mode_new IS NULL OR mode_new NOT IN('ranges','all','none') OR jsonb_typeof(ranges) IS DISTINCT FROM 'array' OR jsonb_array_length(ranges)>31 OR (mode_new='ranges') IS DISTINCT FROM (jsonb_array_length(ranges)>0) OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(ranges))<>jsonb_array_length(ranges) THEN RAISE EXCEPTION 'availability_invalid'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(ranges) ORDER BY value->>'start' LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(grid) g WHERE g.value=item) THEN RAISE EXCEPTION 'availability_invalid'; END IF;
   canon:=canon||jsonb_build_array(item);
  END LOOP;
  IF clock_timestamp()>=w.deadline THEN RAISE EXCEPTION 'availability_closed_or_stale'; END IF;
  INSERT INTO pkc_oa_enrollment.weekly_availability_submissions(season,team_id,week_start,revision,policy_revision,grid_generation,available_days,mode,intervals,submitted_by,note) VALUES(s.id,own.team_id,w.week_start,v+1,p.revision,p.grid_generation,w.available_days,mode_new,canon,actor,note_new);
 END IF;
 RETURN pkc_oa_enrollment.weekly_availability_read(actor,s.id);
END $$;
CREATE OR REPLACE FUNCTION public.pkc_weekly_availability_control_v1(p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE k text; s pkc_oa_enrollment.season; p pkc_oa_enrollment.weekly_availability_policy%ROWTYPE; v integer; ds date; de date; src_end date; br jsonb; out_weeks jsonb;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-control';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'control_denied'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO p FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=s.id;
 IF p_action='sync' THEN
  IF s.archived OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['revision','start_day','end_day','breaks'] OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR jsonb_typeof(p_payload->'revision') IS DISTINCT FROM 'number' OR jsonb_typeof(p_payload->'breaks') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'breaks')>24 THEN RAISE EXCEPTION 'availability_policy_invalid'; END IF;
  v:=(p_payload->>'revision')::int;ds:=(p_payload->>'start_day')::date;src_end:=(p_payload->>'end_day')::date;br:=p_payload->'breaks';
  de:=COALESCE(src_end,(SELECT competition_end FROM pkc_oa_enrollment.spring_intake_gate WHERE singleton));
  IF v<1 OR ds IS NULL OR de IS NULL OR de<ds OR de-ds>183 OR s.closes_at>(ds::timestamp AT TIME ZONE 'Asia/Hong_Kong') OR EXISTS(SELECT 1 FROM jsonb_array_elements(br) b WHERE NOT COALESCE(jsonb_typeof(b)='object' AND b ?& ARRAY['start','end'] AND (b->>'start')::date>=(ds) AND (b->>'end')::date<=(de) AND (b->>'start')::date<=(b->>'end')::date,false)) THEN RAISE EXCEPTION 'availability_policy_invalid'; END IF;
  IF p.revision>v OR p.pending_revision>v OR (p.revision=v AND (p.start_day IS DISTINCT FROM ds OR p.source_end_day IS DISTINCT FROM src_end OR p.breaks IS DISTINCT FROM br)) THEN RAISE EXCEPTION 'availability_policy_stale'; END IF;
  INSERT INTO pkc_oa_enrollment.weekly_availability_policy(season,revision,start_day,end_day,source_end_day,breaks,enabled) VALUES(s.id,v,ds,de,src_end,br,true) ON CONFLICT(season) DO UPDATE SET revision=excluded.revision,start_day=excluded.start_day,end_day=excluded.end_day,source_end_day=excluded.source_end_day,breaks=excluded.breaks,grid_generation=weekly_availability_policy.grid_generation+CASE WHEN weekly_availability_policy.start_day IS DISTINCT FROM excluded.start_day OR weekly_availability_policy.end_day IS DISTINCT FROM excluded.end_day OR weekly_availability_policy.breaks IS DISTINCT FROM excluded.breaks THEN 1 ELSE 0 END,enabled=true,pending_revision=NULL,updated_at=clock_timestamp();
  SELECT * INTO p FROM pkc_oa_enrollment.weekly_availability_policy WHERE season=s.id;
 ELSIF p_action='invalidate' THEN
  IF jsonb_typeof(p_payload->'revision') IS DISTINCT FROM 'number' OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR p.revision>(p_payload->>'revision')::int THEN RAISE EXCEPTION 'availability_policy_stale'; END IF;
  UPDATE pkc_oa_enrollment.weekly_availability_policy SET enabled=false,pending_revision=(p_payload->>'revision')::int+1 WHERE season=s.id RETURNING * INTO p;
 ELSIF p_action IS DISTINCT FROM 'read' OR p_payload IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'availability_policy_invalid'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('week_start',w.week_start,'first',w.first,'deadline',w.deadline,'available_days',w.available_days,'teams',
 (SELECT COALESCE(jsonb_agg(jsonb_build_object('team_id',t.team_id,'team_name',t.team_name,'accepted',t.accepted)||pkc_oa_enrollment.weekly_availability_entry(s.id,t.team_id,w.week_start,w.available_days,w.deadline) ORDER BY t.accepted DESC,t.team_name,t.team_id),'[]'::jsonb)
 FROM (SELECT a.team_id,a.team_name,true accepted FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=s.id
 UNION ALL SELECT t.id,t.name,false FROM pkc_oa_enrollment.spring_teams t WHERE w.first AND clock_timestamp()<s.closes_at AND t.dissolved_at IS NULL AND pkc_oa_enrollment.spring_current_qualified(t.captain_id) AND NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=s.id AND a.team_id=t.id)) t)) ORDER BY w.week_start),'[]'::jsonb)
 INTO out_weeks FROM pkc_oa_enrollment.weekly_availability_weeks(s.id) w WHERE NOT s.archived;
 RETURN jsonb_build_object('mirrored_policy',CASE WHEN p.revision IS NULL THEN NULL ELSE jsonb_build_object('revision',p.revision,'start_day',p.start_day,'end_day',p.source_end_day,'effective_end_day',p.end_day,'breaks',p.breaks,'enabled',p.enabled AND NOT s.archived AND s.closes_at<=(p.start_day::timestamp AT TIME ZONE 'Asia/Hong_Kong')) END,'weeks',out_weeks);
END $$;
REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.weekly_availability_weeks(text),pkc_oa_enrollment.weekly_availability_entry(text,uuid,date,jsonb,timestamptz),pkc_oa_enrollment.weekly_team(uuid,text),pkc_oa_enrollment.weekly_availability_read(uuid,text),pkc_oa_enrollment.weekly_availability_slots(jsonb),pkc_oa_enrollment.weekly_availability_members(text,uuid),pkc_oa_enrollment.weekly_availability_context(uuid,text,uuid,boolean,boolean),pkc_oa_enrollment.weekly_availability_vote_view(uuid,text,uuid,date,jsonb),public.pkc_weekly_availability_v1(text,jsonb),public.pkc_weekly_availability_control_v1(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_weekly_availability_v1(text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pkc_weekly_availability_control_v1(text,jsonb) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
