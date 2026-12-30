-- Additive mode-specific mutation fence, after spring-qualification-fence. No data mutation.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_registration_active(p_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.season s JOIN pkc_oa_enrollment.control_auth a ON a.singleton
   WHERE s.id='2027-spring' AND a.intake_ready AND NOT s.archived AND s.opened_at<=p_time AND p_time<s.closes_at
   AND (a.synthetic_prereg OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g WHERE g.singleton AND g.enabled))
   AND (SELECT coalesce(max(slot),0) FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id)<s.capacity)
 $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_current_qualified(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles p
 JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved'
 JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version
   AND c.pics_version=a.pics_version AND c.card_version=a.card_version
 WHERE p.user_id=p_user AND p.eligible AND (
   (c.mode='synthetic' AND EXISTS(SELECT FROM pkc_oa_enrollment.control_auth x WHERE x.singleton AND x.synthetic_prereg)) OR
   (c.mode='real' AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g WHERE g.singleton
      AND g.pics_version=c.pics_version AND g.card_version=c.card_version)
    AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_identity_result r
      WHERE r.applicant=a.user_id AND r.application_version=a.version AND r.pics_version=c.pics_version
        AND r.card_version=c.card_version AND r.result='approved'))));
 $$;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_qualification_active(p_user uuid,p_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.spring_registration_active(p_time) AND pkc_oa_enrollment.spring_current_qualified(p_user)
 AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_application a JOIN pkc_oa_enrollment.spring_application_consent c
   ON c.applicant=a.user_id AND c.version=a.version AND c.pics_version=a.pics_version AND c.card_version=a.card_version
   WHERE a.user_id=p_user AND a.state='approved' AND ((c.mode='real' AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g
      WHERE g.singleton AND g.enabled AND g.pics_version=c.pics_version AND g.card_version=c.card_version)) OR
    (c.mode='synthetic' AND EXISTS(SELECT FROM pkc_oa_enrollment.control_auth x WHERE x.singleton AND x.synthetic_prereg))))
 $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_qualification_active(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.public_state() RETURNS jsonb
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',s.id,'revision',s.revision,'capacity',s.capacity,'archived',s.archived,
 'schedule_public',s.schedule_public,'rules',s.rules,'announcement',s.announcement,'closes_at',s.closes_at,
 'full',n.last_slot>=s.capacity,
 'registration_open',pkc_oa_enrollment.spring_registration_active(clock_timestamp()))
 FROM pkc_oa_enrollment.season s LEFT JOIN pkc_oa_enrollment.control_auth a ON a.singleton
 CROSS JOIN LATERAL(SELECT COALESCE(max(slot),0) last_slot FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id)n
 WHERE s.id='2027-spring'
$$;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_confirm(p_membership uuid,p_version text,p_agree boolean) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; ver int;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 IF p_agree IS DISTINCT FROM true OR p_version IS DISTINCT FROM s.attendance_version OR s.archived
 OR NOT pkc_oa_enrollment.spring_registration_active(clock_timestamp())
 OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE season=s.id AND user_id=actor)
 THEN RAISE EXCEPTION 'confirmation_unavailable'; END IF;
 SELECT p.eligibility_version INTO ver FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
 WHERE m.user_id=actor AND m.membership_id=p_membership AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp());
 IF NOT FOUND THEN RAISE EXCEPTION 'confirmation_unavailable'; END IF;
 INSERT INTO pkc_oa_enrollment.attendance_confirmations VALUES(p_membership,actor,p_version,ver,clock_timestamp())
 ON CONFLICT DO NOTHING;
 RETURN pkc_oa_enrollment.spring_review();
END $$;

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
 IF FOUND THEN RETURN previous; END IF;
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

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_lobby() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor(); own uuid; captain boolean;
 teams jsonb; players jsonb; requests jsonb; attendance_ver text;
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles WHERE user_id=actor AND pkc_oa_enrollment.spring_current_qualified(actor))
 THEN RAISE EXCEPTION 'qualification_required'; END IF;
 SELECT m.team_id,t.captain_id=actor INTO own,captain
 FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id WHERE m.user_id=actor AND t.dissolved_at IS NULL;
 -- Close the recruitment directory immediately when intake/registration is closed.
 -- Existing eligible users can still see team names and their own team, without contacts,
 -- recruitment metadata, request IDs or other players' details.
 IF NOT pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp()) THEN
  SELECT jsonb_agg(jsonb_build_object('name',t.name) ORDER BY t.name) INTO teams
   FROM pkc_oa_enrollment.spring_teams t WHERE t.id IS DISTINCT FROM own AND t.dissolved_at IS NULL;
  RETURN jsonb_build_object('teams',coalesce(teams,'[]'),'free_players','[]'::jsonb,'requests','[]'::jsonb,
   'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('team',id,'name',name,'revision',revision,'captain',captain,'lanes',CASE WHEN captain THEN lanes END) FROM pkc_oa_enrollment.spring_teams WHERE id=own) END);
 END IF;
 IF own IS NULL THEN
  SELECT jsonb_agg(jsonb_build_object('team',t.id,'name',t.name,'lanes',t.lanes,'contact',a.data->'wechat','revision',t.revision) ORDER BY t.name)
   INTO teams FROM pkc_oa_enrollment.spring_teams t
   JOIN pkc_oa_enrollment.spring_application a ON a.user_id=t.captain_id AND a.state='approved'
   JOIN pkc_oa_enrollment.spring_profiles p ON p.user_id=t.captain_id AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp())
   WHERE t.dissolved_at IS NULL AND cardinality(t.lanes)>0 AND (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id)<6
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams c WHERE c.season='2027-spring' AND c.team_id=t.id);
 ELSE
  SELECT jsonb_agg(jsonb_build_object('name',t.name) ORDER BY t.name) INTO teams
   FROM pkc_oa_enrollment.spring_teams t WHERE t.id<>own AND t.dissolved_at IS NULL;
  IF captain AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams WHERE team_id=own AND season='2027-spring')
   AND (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=own)<6 THEN
   SELECT jsonb_agg(jsonb_build_object('alias',p.alias,'contact',a.data->'wechat','rank',a.data->'rank',
    'primary',a.data->'primary','secondary',a.data->'secondary','heroes',a.data->'heroes') ORDER BY p.alias)
   INTO players FROM pkc_oa_enrollment.spring_profiles p
   JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved'
   WHERE pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=p.user_id);
   SELECT jsonb_agg(jsonb_build_object('request',r.id,'alias',p.alias) ORDER BY r.requested_at)
   INTO requests FROM pkc_oa_enrollment.spring_join_requests r JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
   JOIN pkc_oa_enrollment.spring_teams t ON r.team_id=t.id AND r.team_revision=t.revision
   WHERE r.team_id=own AND r.action='pending' AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()) AND p.eligibility_version=r.eligibility_version
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=r.user_id);
  END IF;
 END IF;
 SELECT attendance_version INTO STRICT attendance_ver FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 RETURN jsonb_build_object('teams',coalesce(teams,'[]'),'free_players',coalesce(players,'[]'),'requests',coalesce(requests,'[]'),
 'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('team',t.id,'name',t.name,'revision',t.revision,'captain',captain,'lanes',CASE WHEN captain THEN t.lanes END,
  'disband_revision',CASE WHEN captain AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams a WHERE a.season='2027-spring' AND a.team_id=t.id)
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.accepted_members a USING(user_id) WHERE m.team_id=t.id AND a.season='2027-spring')
   THEN pkc_oa_enrollment.spring_revision(t,attendance_ver,pkc_oa_enrollment.spring_roster(t.id,attendance_ver)) END)||pkc_oa_enrollment.spring_management_view(t,attendance_ver,actor)
  FROM pkc_oa_enrollment.spring_teams t WHERE t.id=own AND t.dissolved_at IS NULL) END);
END $$;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_team_action(p_action text,p_payload jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid; s pkc_oa_enrollment.season; t pkc_oa_enrollment.spring_teams; join_request pkc_oa_enrollment.spring_join_requests;
 own uuid; v int; p_name text; selected text[]; digest text; target pkc_oa_enrollment.spring_members; sender pkc_oa_enrollment.spring_members; transfer pkc_oa_enrollment.spring_captain_transfers;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();
 s:=pkc_oa_enrollment.spring_lock();
 IF s.archived OR clock_timestamp()>=s.closes_at OR NOT pkc_oa_enrollment.spring_registration_active(clock_timestamp()) OR NOT (pkc_oa_enrollment.spring_synthetic_enabled() OR pkc_oa_enrollment.spring_real_current(NULL,NULL,clock_timestamp()))
 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE user_id=actor AND season=s.id)
 THEN RAISE EXCEPTION 'team_unavailable'; END IF;
 SELECT eligibility_version INTO v FROM pkc_oa_enrollment.spring_profiles WHERE user_id=actor AND pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp());
 IF NOT FOUND THEN RAISE EXCEPTION 'qualification_required'; END IF;
 SELECT team_id INTO own FROM pkc_oa_enrollment.spring_members WHERE user_id=actor;
 IF p_action='create' THEN
  p_name:=btrim(p_payload->>'name');
  IF own IS NOT NULL OR p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 40 OR p_name ~ '[0-9]{8}|@|[[:cntrl:]]'
  THEN RAISE EXCEPTION 'team_unavailable'; END IF;
  INSERT INTO pkc_oa_enrollment.spring_teams(name,captain_id) VALUES(p_name,actor) RETURNING * INTO t;
  INSERT INTO pkc_oa_enrollment.spring_members(user_id,team_id) VALUES(actor,t.id);
  UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE user_id=actor AND action='pending';
 ELSIF p_action='request' THEN
  SELECT * INTO t FROM pkc_oa_enrollment.spring_teams WHERE id=(p_payload->>'team')::uuid AND dissolved_at IS NULL FOR UPDATE;
  IF NOT FOUND OR own IS NOT NULL OR t.revision IS DISTINCT FROM (p_payload->>'revision')::int
  OR cardinality(t.lanes)=0 OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles p WHERE p.user_id=t.captain_id AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()))
  OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id AND team_id=t.id)
  OR (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id)>=6
  THEN RAISE EXCEPTION 'team_unavailable'; END IF;
  UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE team_id=t.id AND user_id=actor AND action='pending';
  INSERT INTO pkc_oa_enrollment.spring_join_requests(team_id,user_id,eligibility_version,team_revision) VALUES(t.id,actor,v,t.revision);
 ELSE
  SELECT * INTO t FROM pkc_oa_enrollment.spring_teams WHERE id=own AND dissolved_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id AND team_id=t.id)
  THEN RAISE EXCEPTION 'team_unavailable'; END IF;
  IF p_action='leave' AND t.captain_id<>actor THEN
   -- A delayed leave from an old membership cannot leave a new team.
   IF p_payload->>'team' IS DISTINCT FROM t.id::text OR NOT EXISTS(
    SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=actor AND m.team_id=t.id AND m.membership_id::text=p_payload->>'membership_id')
   THEN RAISE EXCEPTION 'team_unavailable'; END IF;
   DELETE FROM pkc_oa_enrollment.spring_members WHERE user_id=actor AND team_id=t.id;
   UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE user_id=actor AND action='pending';
  ELSIF p_action IN ('remove','transfer_offer','transfer_accept','transfer_decline','transfer_cancel') THEN
   digest:=pkc_oa_enrollment.spring_revision(t,s.attendance_version,pkc_oa_enrollment.spring_roster(t.id,s.attendance_version));
   IF p_payload->'confirm' IS DISTINCT FROM 'true'::jsonb OR p_payload->>'team' IS DISTINCT FROM t.id::text
    OR p_payload->'revision' IS DISTINCT FROM to_jsonb(t.revision) OR p_payload->>'roster_revision' IS DISTINCT FROM digest
    OR NOT pkc_oa_enrollment.spring_management_qualified(actor)
    OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.accepted_members a USING(user_id) WHERE m.team_id=t.id AND a.season=s.id)
   THEN RAISE EXCEPTION 'team_unavailable'; END IF;
   IF p_action IN ('remove','transfer_offer') THEN
    IF t.captain_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'team_unavailable'; END IF;
    SELECT * INTO target FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id AND m.membership_id::text=p_payload->>'membership_id' AND m.user_id<>actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'team_unavailable'; END IF;
    IF p_action='remove' THEN
     UPDATE pkc_oa_enrollment.spring_join_requests r SET action='cancelled' WHERE r.action='pending' AND (r.team_id=t.id OR r.user_id=target.user_id);
     UPDATE pkc_oa_enrollment.spring_captain_transfers SET status='expired',resolved_at=clock_timestamp() WHERE team_id=t.id AND status='pending';
     DELETE FROM pkc_oa_enrollment.spring_members WHERE membership_id=target.membership_id AND team_id=t.id;
     UPDATE pkc_oa_enrollment.spring_teams SET revision=revision+1 WHERE id=t.id;
    ELSE
     IF NOT pkc_oa_enrollment.spring_management_qualified(target.user_id) THEN RAISE EXCEPTION 'team_unavailable'; END IF;
     SELECT * INTO STRICT sender FROM pkc_oa_enrollment.spring_members WHERE team_id=t.id AND user_id=actor;
     UPDATE pkc_oa_enrollment.spring_captain_transfers f SET status='expired',resolved_at=clock_timestamp()
       WHERE f.team_id=t.id AND f.status='pending' AND NOT pkc_oa_enrollment.spring_management_valid(f,t,digest);
     IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_captain_transfers WHERE team_id=t.id AND status='pending') THEN RAISE EXCEPTION 'team_unavailable'; END IF;
     INSERT INTO pkc_oa_enrollment.spring_captain_transfers(team_id,from_user,to_user,from_membership,to_membership,team_revision,roster_revision)
     VALUES(t.id,actor,target.user_id,sender.membership_id,target.membership_id,t.revision,digest);
    END IF;
   ELSE
    SELECT * INTO transfer FROM pkc_oa_enrollment.spring_captain_transfers f WHERE f.id::text=p_payload->>'request' AND f.team_id=t.id FOR UPDATE;
    IF NOT FOUND OR NOT pkc_oa_enrollment.spring_management_valid(transfer,t,digest)
     OR (p_action='transfer_cancel' AND actor IS DISTINCT FROM transfer.from_user)
     OR (p_action IN ('transfer_accept','transfer_decline') AND actor IS DISTINCT FROM transfer.to_user)
    THEN RAISE EXCEPTION 'team_unavailable'; END IF;
    UPDATE pkc_oa_enrollment.spring_captain_transfers SET status=CASE p_action WHEN 'transfer_accept' THEN 'accepted' WHEN 'transfer_decline' THEN 'declined' ELSE 'cancelled' END,resolved_at=clock_timestamp() WHERE id=transfer.id;
    IF p_action='transfer_accept' THEN
     UPDATE pkc_oa_enrollment.spring_teams SET captain_id=transfer.to_user,revision=revision+1 WHERE id=t.id;
     UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE team_id=t.id AND action='pending';
    END IF;
   END IF;
  ELSIF t.captain_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'team_unavailable';
  ELSIF p_action='disband' THEN
   -- Bind the destructive action to the exact displayed draft, revision and
   -- roster/attendance state. Stale confirmations cannot affect any new team.
   IF p_payload->'confirm' IS DISTINCT FROM 'true'::jsonb
    OR p_payload->>'team' IS DISTINCT FROM t.id::text
    OR p_payload->'revision' IS DISTINCT FROM to_jsonb(t.revision)
    OR p_payload->>'roster_revision' IS DISTINCT FROM pkc_oa_enrollment.spring_revision(
       t,s.attendance_version,pkc_oa_enrollment.spring_roster(t.id,s.attendance_version))
    OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.accepted_members a USING(user_id)
       WHERE m.team_id=t.id AND a.season=s.id)
   THEN RAISE EXCEPTION 'team_unavailable'; END IF;
   -- Keep historical requests, profile/application/eligibility and attendance
   -- proof rows; only pending requests and current membership are affected.
   UPDATE pkc_oa_enrollment.spring_join_requests r SET action='cancelled'
    WHERE r.action='pending' AND (r.team_id=t.id OR EXISTS(
     SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id AND m.user_id=r.user_id));
   UPDATE pkc_oa_enrollment.spring_teams SET dissolved_at=clock_timestamp(), lanes='{}', revision=revision+1 WHERE id=t.id;
   DELETE FROM pkc_oa_enrollment.spring_members WHERE team_id=t.id;
  ELSIF p_action='recruit' THEN
   IF p_payload->>'team' IS DISTINCT FROM t.id::text OR jsonb_typeof(p_payload->'lanes') IS DISTINCT FROM 'array'
   OR t.revision IS DISTINCT FROM (p_payload->>'revision')::int
   OR (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id)>=6
   THEN RAISE EXCEPTION 'team_unavailable'; END IF;
   SELECT coalesce(array_agg(x ORDER BY x),'{}') INTO selected FROM jsonb_array_elements_text(p_payload->'lanes') x;
   IF cardinality(selected)>5 OR NOT selected <@ ARRAY['对抗路','打野','中路','发育路','游走']
   OR (SELECT count(DISTINCT x) FROM unnest(selected) x)<>cardinality(selected)
   THEN RAISE EXCEPTION 'recruitment_invalid'; END IF;
   UPDATE pkc_oa_enrollment.spring_teams SET lanes=selected,revision=revision+1 WHERE id=t.id;
  ELSIF p_action='accept' THEN
   SELECT * INTO join_request FROM pkc_oa_enrollment.spring_join_requests WHERE id=(p_payload->>'request')::uuid
    AND team_id=t.id AND action='pending' AND team_revision=t.revision FOR UPDATE;
   IF NOT FOUND OR (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id)>=6
    OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_members WHERE user_id=join_request.user_id)
    OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE season=s.id AND user_id=join_request.user_id)
    OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles p WHERE p.user_id=join_request.user_id AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()) AND p.eligibility_version=join_request.eligibility_version)
   THEN RAISE EXCEPTION 'team_unavailable'; END IF;
   INSERT INTO pkc_oa_enrollment.spring_members(user_id,team_id) VALUES(join_request.user_id,t.id);
   UPDATE pkc_oa_enrollment.spring_join_requests SET action=CASE WHEN id=join_request.id THEN 'accepted' ELSE 'cancelled' END
    WHERE user_id=join_request.user_id AND action='pending';
  ELSE RAISE EXCEPTION 'team_unavailable';
  END IF;
 END IF;
 RETURN pkc_oa_enrollment.spring_lobby();
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'team_unavailable';
END $$;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_management_qualified(p_user uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT pkc_oa_enrollment.spring_qualification_active(p_user,clock_timestamp()) $$;

-- Existing owner and privilege assignments remain unchanged.
NOTIFY pgrst,'reload schema';
COMMIT;