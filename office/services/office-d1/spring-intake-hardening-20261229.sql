-- Candidate additive migration, after season-control, preregistration, card authority and recruitment.
-- Do not apply to a hosted project without the usual production migration approval.
-- Align privacy-sensitive recruitment and intake with the public registration switch.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE FUNCTION pkc_oa_enrollment.spring_registration_active(p_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM pkc_oa_enrollment.season s JOIN pkc_oa_enrollment.control_auth a ON a.singleton
   WHERE s.id='2027-spring' AND a.intake_ready AND NOT s.archived AND s.opened_at<=p_time AND p_time<s.closes_at
   AND (SELECT coalesce(max(slot),0) FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id)<s.capacity)
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_registration_active(timestamptz) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_synthetic_enabled() RETURNS boolean
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT synthetic_prereg FROM pkc_oa_enrollment.control_auth WHERE singleton),false)
 AND pkc_oa_enrollment.spring_registration_active(clock_timestamp())
$$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_real_current(p_pics text,p_card text,p_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.spring_registration_active(p_time) AND EXISTS(SELECT FROM pkc_oa_enrollment.spring_intake_gate g
 WHERE g.singleton AND g.enabled AND (p_pics IS NULL AND p_card IS NULL OR g.pics_version=p_pics AND g.card_version=p_card))
$$;


CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_lobby() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor(); own uuid; captain boolean;
 teams jsonb; players jsonb; requests jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles WHERE user_id=actor AND eligible)
 THEN RAISE EXCEPTION 'qualification_required'; END IF;
 SELECT m.team_id,t.captain_id=actor INTO own,captain
 FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id WHERE m.user_id=actor;
 -- Close the recruitment directory immediately when intake/registration is closed.
 -- Existing eligible users can still see team names and their own team, without contacts,
 -- recruitment metadata, request IDs or other players' details.
 IF NOT (pkc_oa_enrollment.spring_synthetic_enabled() OR pkc_oa_enrollment.spring_real_current(NULL,NULL,clock_timestamp())) THEN
  SELECT jsonb_agg(jsonb_build_object('name',t.name) ORDER BY t.name) INTO teams
   FROM pkc_oa_enrollment.spring_teams t WHERE t.id IS DISTINCT FROM own;
  RETURN jsonb_build_object('teams',coalesce(teams,'[]'),'free_players','[]'::jsonb,'requests','[]'::jsonb,
   'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('name',name,'revision',revision,'captain',captain,'lanes',CASE WHEN captain THEN lanes END) FROM pkc_oa_enrollment.spring_teams WHERE id=own) END);
 END IF;
 IF own IS NULL THEN
  SELECT jsonb_agg(jsonb_build_object('team',t.id,'name',t.name,'lanes',t.lanes,'contact',a.data->'wechat','revision',t.revision) ORDER BY t.name)
   INTO teams FROM pkc_oa_enrollment.spring_teams t
   JOIN pkc_oa_enrollment.spring_application a ON a.user_id=t.captain_id AND a.state='approved'
   JOIN pkc_oa_enrollment.spring_profiles p ON p.user_id=t.captain_id AND p.eligible
   WHERE cardinality(t.lanes)>0 AND (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=t.id)<6
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams c WHERE c.season='2027-spring' AND c.team_id=t.id);
 ELSE
  SELECT jsonb_agg(jsonb_build_object('name',t.name) ORDER BY t.name) INTO teams
   FROM pkc_oa_enrollment.spring_teams t WHERE t.id<>own;
  IF captain AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams WHERE team_id=own AND season='2027-spring')
   AND (SELECT count(*) FROM pkc_oa_enrollment.spring_members m WHERE m.team_id=own)<6 THEN
   SELECT jsonb_agg(jsonb_build_object('alias',p.alias,'contact',a.data->'wechat','rank',a.data->'rank',
    'primary',a.data->'primary','secondary',a.data->'secondary','heroes',a.data->'heroes') ORDER BY p.alias)
   INTO players FROM pkc_oa_enrollment.spring_profiles p
   JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved'
   WHERE p.eligible AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=p.user_id);
   SELECT jsonb_agg(jsonb_build_object('request',r.id,'alias',p.alias) ORDER BY r.requested_at)
   INTO requests FROM pkc_oa_enrollment.spring_join_requests r JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
   JOIN pkc_oa_enrollment.spring_teams t ON r.team_id=t.id AND r.team_revision=t.revision
   WHERE r.team_id=own AND r.action='pending' AND p.eligible AND p.eligibility_version=r.eligibility_version
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=r.user_id);
  END IF;
 END IF;
 RETURN jsonb_build_object('teams',coalesce(teams,'[]'),'free_players',coalesce(players,'[]'),'requests',coalesce(requests,'[]'),
 'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('name',name,'revision',revision,'captain',captain,'lanes',CASE WHEN captain THEN lanes END) FROM pkc_oa_enrollment.spring_teams WHERE id=own) END);
END $$;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_review_queue() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor();
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_reviewers WHERE user_id=actor AND enabled)
 OR NOT (pkc_oa_enrollment.spring_synthetic_enabled() OR pkc_oa_enrollment.spring_real_current(NULL,NULL,clock_timestamp()))
 THEN RAISE EXCEPTION 'review_denied'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',evidence_id,'version',version,
  'alias',data->'alias','name',data->'name','uid_last4',right(uid_string,4),'from',data->'from','to',data->'to','rank',data->'rank'))
  FROM (SELECT a.* FROM pkc_oa_enrollment.spring_application a
    JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version
    WHERE a.state='pending' AND a.user_id<>actor AND c.pics_version=a.pics_version AND c.card_version=a.card_version
    AND (c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled() OR c.mode='real' AND
      pkc_oa_enrollment.spring_real_current(c.pics_version,c.card_version,clock_timestamp()))
    ORDER BY a.submitted_at,a.user_id LIMIT 50) a),'[]');
END $$;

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
 WHERE m.user_id=actor AND m.membership_id=p_membership AND p.eligible;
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
  WHEN jsonb_array_length(r) NOT BETWEEN 5 AND 6 THEN 'incomplete'
  WHEN EXISTS(SELECT FROM jsonb_array_elements(r) x WHERE x->'eligible' IS DISTINCT FROM 'true'::jsonb OR x->>'confirmed_at' IS NULL) THEN 'pending'
  ELSE 'ready' END;
 RETURN jsonb_build_object('state',status,'team_id',t.id,'role',CASE WHEN captain THEN 'captain' ELSE 'member' END,
  'team_name',t.name,'version',s.attendance_version,'terms',terms,'membership_id',mine->'membership_id',
  'confirmed_at',CASE WHEN mine->'eligible'='true'::jsonb THEN mine->'confirmed_at' END,
  'can_confirm',coalesce(mine->'eligible'='true'::jsonb AND pkc_oa_enrollment.spring_registration_active(clock_timestamp()),false),
  'members',members,'revision',CASE WHEN captain AND status='ready' THEN pkc_oa_enrollment.spring_revision(t,s.attendance_version,r) END);
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
