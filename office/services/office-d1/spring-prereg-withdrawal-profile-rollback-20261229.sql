-- Never silently restore cancelled eligibility or erase player declarations.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
DO $$ BEGIN IF EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations) OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_recruitment_profile) THEN RAISE EXCEPTION 'prereg_rollback_requires_reconciliation'; END IF; END $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_application_state() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE a pkc_oa_enrollment.spring_application; g pkc_oa_enrollment.spring_intake_gate; state_view text; c pkc_oa_enrollment.spring_application_consent;
BEGIN
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=pkc_oa_enrollment.spring_actor();
 SELECT * INTO g FROM pkc_oa_enrollment.spring_intake_gate WHERE singleton;
 state_view:=coalesce(a.state,'not_started');
 IF a.user_id IS NOT NULL AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members m WHERE m.season='2027-spring' AND m.user_id=a.user_id) THEN
  SELECT * INTO c FROM pkc_oa_enrollment.spring_application_consent WHERE applicant=a.user_id AND version=a.version;
  IF (a.state='approved' AND NOT pkc_oa_enrollment.spring_current_qualified(a.user_id)) OR
     (a.state='pending' AND (c.applicant IS NULL OR c.pics_version IS DISTINCT FROM a.pics_version OR c.card_version IS DISTINCT FROM a.card_version OR
       c.mode='synthetic' AND NOT coalesce((SELECT synthetic_prereg FROM pkc_oa_enrollment.control_auth WHERE singleton),false) OR
       c.mode='real' AND (c.pics_version IS DISTINCT FROM g.pics_version OR c.card_version IS DISTINCT FROM g.card_version)))
  THEN state_view:='returned'; END IF;
 END IF;
 RETURN jsonb_build_object('version',coalesce(a.version,0),'state',state_view,
  'real_intake',pkc_oa_enrollment.spring_real_current(NULL,NULL,clock_timestamp()),
  'pics_version',g.pics_version,'card_version',g.card_version,'competition_start',g.competition_start,'competition_end',g.competition_end);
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
DROP FUNCTION public.pkc_spring_cancel_prereg_v1(int,boolean,uuid);
DROP FUNCTION public.pkc_spring_recruitment_profile_v1(text,jsonb);
DROP FUNCTION public.pkc_oa_spring_recruitment_profiles_v1();
DROP FUNCTION public.pkc_oa_withdrawn_application_status_v1(jsonb);
DROP FUNCTION pkc_oa_enrollment.spring_cancel_context(uuid,int);
NOTIFY pgrst,'reload schema';
COMMIT;
