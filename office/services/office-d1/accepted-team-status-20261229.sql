-- Current-season terminal team decision authority. Preserve immutable accepted ledger, proofs and match history.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.accepted_team_status_events(
 season text NOT NULL,team_id uuid NOT NULL,event_id uuid PRIMARY KEY,
 revision integer NOT NULL CHECK(revision>0),status text NOT NULL CHECK(status IN('withdrawn','disqualified','active')),
 decision_ref text NOT NULL CHECK(decision_ref ~ '^[a-zA-Z0-9:_./-]{1,128}$'),
 actor text NOT NULL CHECK(actor ~ '^[a-zA-Z0-9:_-]{1,128}$'),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(season,team_id,revision),UNIQUE(season,decision_ref),
 FOREIGN KEY(season,team_id) REFERENCES pkc_oa_enrollment.accepted_teams(season,team_id) ON DELETE RESTRICT
);
ALTER TABLE pkc_oa_enrollment.accepted_team_status_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.accepted_team_status_events FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.accepted_team_is_active(p_season text,p_team uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE((SELECT status='active' FROM pkc_oa_enrollment.accepted_team_status_events WHERE season=p_season AND team_id=p_team ORDER BY revision DESC LIMIT 1),true)
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.accepted_player_is_frozen(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members m WHERE m.season='2027-spring' AND m.user_id=p_user AND NOT pkc_oa_enrollment.accepted_team_is_active(m.season,m.team_id))
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.own_accepted_not_frozen() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT pkc_oa_enrollment.accepted_player_is_frozen(auth.uid())
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.accepted_team_is_active(text,uuid),pkc_oa_enrollment.accepted_player_is_frozen(uuid),pkc_oa_enrollment.own_accepted_not_frozen() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.own_accepted_not_frozen() TO authenticated;
ALTER POLICY own_registration ON pkc_oa_enrollment.accepted_members USING (user_id=(SELECT auth.uid()) AND (SELECT pkc_oa_enrollment.own_accepted_not_frozen()));
-- Existing team RLS and invoker registration identity both depend on visible own accepted membership.
CREATE OR REPLACE FUNCTION public.pkc_oa_accepted_team_status_v1(p_team_id uuid,p_event_id uuid,p_expected_revision integer,p_status text,p_decision_ref text,p_actor text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE k text;s pkc_oa_enrollment.season; e pkc_oa_enrollment.accepted_team_status_events; old_revision int;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-control';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'team_status_denied'; END IF;
 IF p_team_id IS NULL OR p_event_id IS NULL OR p_expected_revision IS DISTINCT FROM 0 OR p_status IS NULL OR p_status NOT IN('withdrawn','disqualified') OR p_decision_ref IS NULL OR p_decision_ref !~ '^[a-zA-Z0-9:_./-]{1,128}$' OR p_actor IS NULL OR p_actor !~ '^[a-zA-Z0-9:_-]{1,128}$' THEN RAISE EXCEPTION 'team_status_invalid'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO e FROM pkc_oa_enrollment.accepted_team_status_events WHERE event_id=p_event_id;
 IF FOUND THEN
  IF e.season IS DISTINCT FROM s.id OR e.team_id IS DISTINCT FROM p_team_id OR e.status IS DISTINCT FROM p_status OR e.decision_ref IS DISTINCT FROM p_decision_ref OR e.actor IS DISTINCT FROM p_actor OR e.revision IS DISTINCT FROM p_expected_revision+1 THEN RAISE EXCEPTION 'team_status_conflict';END IF;
 ELSE
  IF s.archived OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams t WHERE t.season=s.id AND t.team_id=p_team_id) THEN RAISE EXCEPTION 'team_status_unavailable';END IF;
  SELECT COALESCE(max(revision),0) INTO old_revision FROM pkc_oa_enrollment.accepted_team_status_events WHERE season=s.id AND team_id=p_team_id;
  IF old_revision<>p_expected_revision OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_team_status_events WHERE season=s.id AND decision_ref=p_decision_ref) THEN RAISE EXCEPTION 'team_status_conflict';END IF;
  INSERT INTO pkc_oa_enrollment.accepted_team_status_events(season,team_id,event_id,revision,status,decision_ref,actor)
  VALUES(s.id,p_team_id,p_event_id,p_expected_revision+1,p_status,p_decision_ref,p_actor) RETURNING * INTO e;
  UPDATE pkc_oa_enrollment.season SET revision=revision+1 WHERE id=s.id;
 END IF;
 RETURN jsonb_build_object('team_id',e.team_id,'event_id',e.event_id,'season',e.season,'status',e.status,'revision',e.revision);
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_accepted_team_status_v1(uuid,uuid,integer,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_accepted_team_status_v1(uuid,uuid,integer,text,text,text) TO anon;
CREATE OR REPLACE FUNCTION public.pkc_oa_accepted_team_status_snapshot_v1() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE headers jsonb;k text;r text;s pkc_oa_enrollment.season;
BEGIN
 headers:=nullif(current_setting('request.headers',true),'')::jsonb;k:=headers->>'x-pkc-control';r:=headers->>'x-pkc-roster-read';
 IF NOT COALESCE((r IS NULL AND k ~ '^[0-9a-f]{64}$' AND EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex'))) OR (k IS NULL AND r ~ '^[0-9a-f]{64}$' AND EXISTS(SELECT FROM pkc_oa_enrollment.roster_read_auth WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(r,'UTF8')),'hex')) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(r,'UTF8')),'hex'))),false) THEN RAISE EXCEPTION 'team_status_denied';END IF;
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 RETURN jsonb_build_object('season',s.id,'revision',s.revision,'teams',COALESCE((SELECT jsonb_agg(jsonb_build_object('team_id',t.team_id,'status',coalesce(e.status,'active'),'revision',coalesce(e.revision,0)) ORDER BY t.slot) FROM pkc_oa_enrollment.accepted_teams t LEFT JOIN LATERAL(SELECT status,revision FROM pkc_oa_enrollment.accepted_team_status_events x WHERE x.season=t.season AND x.team_id=t.team_id ORDER BY revision DESC LIMIT 1)e ON true WHERE t.season=s.id),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_accepted_team_status_snapshot_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_accepted_team_status_snapshot_v1() TO anon;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_current_qualified(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles p
 JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved'
 JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version
   AND c.pics_version=a.pics_version AND c.card_version=a.card_version
 WHERE p.user_id=p_user AND NOT pkc_oa_enrollment.accepted_player_is_frozen(p_user) AND p.eligible AND (
   (c.mode='synthetic' AND EXISTS(SELECT FROM pkc_oa_enrollment.control_auth x WHERE x.singleton AND x.synthetic_prereg)) OR
   (c.mode='real' AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g WHERE g.singleton
      AND g.pics_version=c.pics_version AND g.card_version=c.card_version)
    AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_identity_result r
      WHERE r.applicant=a.user_id AND r.application_version=a.version AND r.pics_version=c.pics_version
        AND r.card_version=c.card_version AND r.result='approved'))));
 $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_review() RETURNS jsonb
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
  RETURN jsonb_build_object('state','accepted','team_name',a.team_name,'slot',a.slot,'accepted_at',a.accepted_at,'team_status',COALESCE((SELECT e.status FROM pkc_oa_enrollment.accepted_team_status_events e WHERE e.season=a.season AND e.team_id=a.team_id ORDER BY revision DESC LIMIT 1),'active'),'team_status_revision',COALESCE((SELECT max(e.revision) FROM pkc_oa_enrollment.accepted_team_status_events e WHERE e.season=a.season AND e.team_id=a.team_id),0));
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
  WHEN NOT pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp()) THEN 'closed'
  WHEN jsonb_array_length(r) NOT BETWEEN 5 AND 6 THEN 'incomplete'
  WHEN EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->'eligible' IS DISTINCT FROM 'true'::jsonb OR x->>'confirmed_at' IS NULL OR NOT pkc_oa_enrollment.spring_qualification_active((x->>'user_id')::uuid,clock_timestamp())) THEN 'pending'
  ELSE 'ready' END;
 RETURN jsonb_build_object('state',status,'team_id',t.id,'role',CASE WHEN captain THEN 'captain' ELSE 'member' END,
  'team_name',t.name,'version',s.attendance_version,'terms',terms,'membership_id',mine->'membership_id',
  'confirmed_at',CASE WHEN mine->'eligible'='true'::jsonb THEN mine->'confirmed_at' END,
  'can_confirm',coalesce(mine->'eligible'='true'::jsonb AND pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp()),false),
  'members',members,'revision',CASE WHEN captain AND status='ready' THEN pkc_oa_enrollment.spring_revision(t,s.attendance_version,r) END);
END $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_submit(p_team uuid,p_revision text,p_confirm boolean) RETURNS int
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; t pkc_oa_enrollment.spring_teams; r jsonb; slot_new int; previous int; accepted_at_server timestamptz;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 IF p_confirm IS DISTINCT FROM true OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'review_required'; END IF;
 s:=pkc_oa_enrollment.spring_lock();
 SELECT a.slot INTO previous FROM pkc_oa_enrollment.accepted_teams a JOIN pkc_oa_enrollment.accepted_proofs p USING(season,team_id)
 WHERE a.season=s.id AND a.team_id=p_team AND a.captain_id=actor AND p.revision=p_revision;
 IF pkc_oa_enrollment.accepted_player_is_frozen(actor) THEN RAISE EXCEPTION 'review_required'; END IF; IF FOUND THEN RETURN previous; END IF;
 SELECT * INTO t FROM pkc_oa_enrollment.spring_teams WHERE id=p_team AND captain_id=actor AND dissolved_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'review_required'; END IF;
 r:=pkc_oa_enrollment.spring_roster(t.id,s.attendance_version);
 SELECT coalesce(max(slot),0)+1 INTO slot_new FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id;
 accepted_at_server:=clock_timestamp();
 IF NOT pkc_oa_enrollment.spring_registration_active(accepted_at_server) OR s.archived OR s.opened_at IS NULL OR accepted_at_server<s.opened_at OR accepted_at_server>=s.closes_at
 OR NOT COALESCE((SELECT intake_ready FROM pkc_oa_enrollment.control_auth WHERE singleton),false)
 OR slot_new>s.capacity OR jsonb_array_length(r) NOT BETWEEN 5 AND 6
 OR NOT EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->>'user_id'=actor::text)
 OR EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->'eligible' IS DISTINCT FROM 'true'::jsonb OR x->>'confirmed_at' IS NULL OR NOT pkc_oa_enrollment.spring_qualification_active((x->>'user_id')::uuid,accepted_at_server)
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
 FROM (SELECT a.team_id,a.team_name,true accepted FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=s.id AND pkc_oa_enrollment.accepted_team_is_active(a.season,a.team_id)
 UNION ALL SELECT t.id,t.name,false FROM pkc_oa_enrollment.spring_teams t WHERE w.first AND clock_timestamp()<s.closes_at AND t.dissolved_at IS NULL AND pkc_oa_enrollment.spring_current_qualified(t.captain_id) AND NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=s.id AND a.team_id=t.id)) t)) ORDER BY w.week_start),'[]'::jsonb)
 INTO out_weeks FROM pkc_oa_enrollment.weekly_availability_weeks(s.id) w WHERE NOT s.archived;
 RETURN jsonb_build_object('mirrored_policy',CASE WHEN p.revision IS NULL THEN NULL ELSE jsonb_build_object('revision',p.revision,'start_day',p.start_day,'end_day',p.source_end_day,'effective_end_day',p.end_day,'breaks',p.breaks,'enabled',p.enabled AND NOT s.archived AND s.closes_at<=(p.start_day::timestamp AT TIME ZONE 'Asia/Hong_Kong')) END,'weeks',out_weeks);
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
