-- Optional recruitment profile and explicit reversible-before-acceptance cancellation.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_recruitment_profile(
 user_id uuid NOT NULL,application_version int NOT NULL,revision int NOT NULL CHECK(revision>0),
 peak_score int CHECK(peak_score BETWEEN 0 AND 9999),
 declaration text NOT NULL CHECK(length(declaration)<=200 AND declaration !~ '[<>[:cntrl:]@]|[0-9]{8}'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,application_version)
);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_prereg_cancellations(
 season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),user_id uuid NOT NULL,application_version int NOT NULL,
 prior_state text NOT NULL CHECK(prior_state IN('pending','approved','returned')),membership_id uuid,team_id uuid,
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(season,user_id,application_version)
);
ALTER TABLE pkc_oa_enrollment.spring_recruitment_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.spring_prereg_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_recruitment_profile,pkc_oa_enrollment.spring_prereg_cancellations FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_cancel_context(p_actor uuid,p_version int) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('cancelled',EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=p_actor AND c.application_version=p_version),
 'can_cancel',p_version>0 AND NOT s.archived AND m.captain IS DISTINCT FROM true AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members a WHERE a.season=s.id AND a.user_id=p_actor) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=p_actor AND c.application_version=p_version),
 'cancel_block',CASE WHEN EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members a WHERE a.season=s.id AND a.user_id=p_actor) THEN 'accepted' WHEN s.archived THEN 'archived' WHEN m.captain THEN 'captain_has_team' ELSE NULL END,
 'cancel_leaves_team',m.membership_id IS NOT NULL AND m.captain IS DISTINCT FROM true,'cancel_membership',m.membership_id)
 FROM pkc_oa_enrollment.season s LEFT JOIN LATERAL(SELECT m.membership_id,t.captain_id=p_actor captain FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id WHERE m.user_id=p_actor AND t.dissolved_at IS NULL)m ON true WHERE s.id='2027-spring'
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_cancel_context(uuid,int) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pkc_spring_cancel_prereg_v1(p_version int,p_confirm boolean,p_membership uuid) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid;s pkc_oa_enrollment.season;a pkc_oa_enrollment.spring_application;m pkc_oa_enrollment.spring_members;t pkc_oa_enrollment.spring_teams;prior pkc_oa_enrollment.spring_prereg_cancellations;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();s:=pkc_oa_enrollment.spring_lock();
 IF p_confirm IS DISTINCT FROM true THEN RAISE EXCEPTION 'cancel_confirmation_required';END IF;
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=actor FOR UPDATE;
 IF NOT FOUND OR a.version IS DISTINCT FROM p_version OR s.archived OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members WHERE season=s.id AND user_id=actor) THEN RAISE EXCEPTION 'cancel_unavailable';END IF;
 SELECT * INTO prior FROM pkc_oa_enrollment.spring_prereg_cancellations WHERE season=s.id AND user_id=actor AND application_version=p_version;
 IF FOUND THEN
  IF prior.membership_id IS DISTINCT FROM p_membership THEN RAISE EXCEPTION 'cancel_stale';END IF;
  RETURN pkc_oa_enrollment.spring_application_state();
 END IF;
 SELECT * INTO m FROM pkc_oa_enrollment.spring_members WHERE user_id=actor;
 IF m.membership_id IS DISTINCT FROM p_membership THEN RAISE EXCEPTION 'cancel_stale';END IF;
 IF m.team_id IS NOT NULL THEN
  SELECT * INTO STRICT t FROM pkc_oa_enrollment.spring_teams WHERE id=m.team_id FOR UPDATE;
  IF t.captain_id=actor OR t.dissolved_at IS NOT NULL OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id AND team_id=t.id) OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_members j JOIN pkc_oa_enrollment.accepted_members x USING(user_id) WHERE x.season=s.id AND j.team_id=t.id) THEN RAISE EXCEPTION 'cancel_team_unavailable'; END IF;
  UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE team_id=t.id AND action='pending';
  UPDATE pkc_oa_enrollment.spring_captain_transfers SET status='expired',resolved_at=clock_timestamp() WHERE team_id=t.id AND status='pending';
  DELETE FROM pkc_oa_enrollment.spring_members WHERE user_id=actor AND membership_id=p_membership AND team_id=t.id;
  UPDATE pkc_oa_enrollment.spring_teams SET revision=revision+1 WHERE id=t.id;
 END IF;
 INSERT INTO pkc_oa_enrollment.spring_prereg_cancellations(season,user_id,application_version,prior_state,membership_id,team_id) VALUES(s.id,actor,a.version,a.state,m.membership_id,m.team_id);
 UPDATE pkc_oa_enrollment.spring_join_requests SET action='cancelled' WHERE user_id=actor AND action='pending';
 UPDATE pkc_oa_enrollment.spring_profiles SET eligible=false,eligibility_version=eligibility_version+1 WHERE user_id=actor;
 UPDATE pkc_oa_enrollment.spring_application SET state='returned' WHERE user_id=actor AND version=a.version;
 -- Card proof/decision RPC already requires pending exact version. Never revive prior approval or consent.
 RETURN pkc_oa_enrollment.spring_application_state();
END $$;
REVOKE ALL ON FUNCTION public.pkc_spring_cancel_prereg_v1(int,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_spring_cancel_prereg_v1(int,boolean,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.pkc_spring_recruitment_profile_v1(p_action text,p_payload jsonb) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE actor uuid;s pkc_oa_enrollment.season;a pkc_oa_enrollment.spring_application;r pkc_oa_enrollment.spring_recruitment_profile;enabled boolean;editable boolean;peak int;note text;
BEGIN
 actor:=pkc_oa_enrollment.spring_actor();s:=pkc_oa_enrollment.spring_lock();
 SELECT * INTO a FROM pkc_oa_enrollment.spring_application WHERE user_id=actor;
 enabled:=a.user_id IS NOT NULL AND NOT s.archived AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season=s.id AND c.user_id=actor AND c.application_version=a.version);
 editable:=enabled AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members m WHERE m.season=s.id AND m.user_id=actor);
 IF enabled THEN SELECT * INTO r FROM pkc_oa_enrollment.spring_recruitment_profile WHERE user_id=actor AND application_version=a.version;END IF;
 IF p_action='save' THEN
  IF NOT editable OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['application_version','revision','peak_score','declaration'] OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 OR p_payload->'application_version' IS DISTINCT FROM to_jsonb(a.version) OR p_payload->'revision' IS DISTINCT FROM to_jsonb(coalesce(r.revision,0)) THEN RAISE EXCEPTION 'recruitment_profile_stale';END IF;
  IF jsonb_typeof(p_payload->'declaration') IS DISTINCT FROM 'string' OR (p_payload->'peak_score'<>'null'::jsonb AND (jsonb_typeof(p_payload->'peak_score') IS DISTINCT FROM 'number' OR p_payload->>'peak_score' !~ '^[0-9]{1,4}$')) THEN RAISE EXCEPTION 'recruitment_profile_invalid';END IF;
  note:=btrim(p_payload->>'declaration');peak:=(p_payload->>'peak_score')::int;
  IF length(note)>200 OR note ~ '[<>[:cntrl:]@]|[0-9]{8}' THEN RAISE EXCEPTION 'recruitment_profile_invalid';END IF;
  INSERT INTO pkc_oa_enrollment.spring_recruitment_profile(user_id,application_version,revision,peak_score,declaration) VALUES(actor,a.version,coalesce(r.revision,0)+1,peak,note)
   ON CONFLICT(user_id,application_version) DO UPDATE SET revision=excluded.revision,peak_score=excluded.peak_score,declaration=excluded.declaration,updated_at=clock_timestamp() RETURNING * INTO r;
 ELSIF p_action IS DISTINCT FROM 'read' OR p_payload IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'recruitment_profile_invalid';END IF;
 RETURN jsonb_build_object('enabled',enabled,'can_edit',editable,'application_version',coalesce(a.version,0),'revision',coalesce(r.revision,0),'peak_score',r.peak_score,'declaration',coalesce(r.declaration,''));
END $$;
REVOKE ALL ON FUNCTION public.pkc_spring_recruitment_profile_v1(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_spring_recruitment_profile_v1(text,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.pkc_oa_spring_recruitment_profiles_v1() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;s pkc_oa_enrollment.season;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-control';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'recruitment_profile_denied';END IF;
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 RETURN jsonb_build_object('season',s.id,'profiles',COALESCE((SELECT jsonb_agg(jsonb_build_object('alias',p.alias,'peak_score',r.peak_score,'declaration',coalesce(r.declaration,'')) ORDER BY p.alias,p.user_id) FROM pkc_oa_enrollment.spring_profiles p JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id LEFT JOIN pkc_oa_enrollment.spring_recruitment_profile r ON r.user_id=a.user_id AND r.application_version=a.version WHERE NOT s.archived AND pkc_oa_enrollment.spring_current_qualified(p.user_id)),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_spring_recruitment_profiles_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_spring_recruitment_profiles_v1() TO anon;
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
  'pics_version',g.pics_version,'card_version',g.card_version,'competition_start',g.competition_start,'competition_end',g.competition_end)||pkc_oa_enrollment.spring_cancel_context(pkc_oa_enrollment.spring_actor(),coalesce(a.version,0));
END $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_lobby() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=pkc_oa_enrollment.spring_actor(); own uuid; captain boolean;
 teams jsonb; players jsonb; requests jsonb; attendance_ver text; result jsonb;
BEGIN
 -- Same fence as qualification, team management, final submit and cancellation.
 PERFORM pkc_oa_enrollment.spring_lock();
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_profiles WHERE user_id=actor AND pkc_oa_enrollment.spring_current_qualified(actor))
 THEN RAISE EXCEPTION 'qualification_required'; END IF;
 SELECT m.team_id,t.captain_id=actor INTO own,captain
 FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id WHERE m.user_id=actor AND t.dissolved_at IS NULL;
 -- Close the recruitment directory immediately when intake/registration is closed.
 -- Existing eligible users can still see team names and their own team, without contacts,
 -- recruitment metadata, request IDs or other players' details.
 IF NOT pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp()) OR EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members z WHERE z.season='2027-spring' AND z.user_id=actor) THEN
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
   THEN
   SELECT jsonb_agg(jsonb_build_object('alias',p.alias,'contact',a.data->'wechat','rank',a.data->'rank',
    'primary',a.data->'primary','secondary',a.data->'secondary','heroes',a.data->'heroes','peak_score',r.peak_score,'declaration',coalesce(r.declaration,'')) ORDER BY p.alias)
   INTO players FROM pkc_oa_enrollment.spring_profiles p
   JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved' LEFT JOIN pkc_oa_enrollment.spring_recruitment_profile r ON r.user_id=a.user_id AND r.application_version=a.version
   WHERE pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=p.user_id) AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members z WHERE z.season='2027-spring' AND z.user_id=p.user_id);
   SELECT jsonb_agg(jsonb_build_object('request',r.id,'alias',p.alias) ORDER BY r.requested_at)
   INTO requests FROM pkc_oa_enrollment.spring_join_requests r JOIN pkc_oa_enrollment.spring_profiles p USING(user_id)
   JOIN pkc_oa_enrollment.spring_teams t ON r.team_id=t.id AND r.team_revision=t.revision
   WHERE r.team_id=own AND r.action='pending' AND pkc_oa_enrollment.spring_qualification_active(p.user_id,clock_timestamp()) AND p.eligibility_version=r.eligibility_version
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m WHERE m.user_id=r.user_id);
  END IF;
 END IF;
 SELECT attendance_version INTO STRICT attendance_ver FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 SELECT jsonb_build_object('teams',coalesce(teams,'[]'),'free_players',coalesce(players,'[]'),'requests',coalesce(requests,'[]'),
 'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('team',t.id,'name',t.name,'revision',t.revision,'captain',captain,'lanes',CASE WHEN captain THEN t.lanes END,
  'disband_revision',CASE WHEN captain AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams a WHERE a.season='2027-spring' AND a.team_id=t.id)
   AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_members m JOIN pkc_oa_enrollment.accepted_members a USING(user_id) WHERE m.team_id=t.id AND a.season='2027-spring')
   THEN pkc_oa_enrollment.spring_revision(t,attendance_ver,pkc_oa_enrollment.spring_roster(t.id,attendance_ver)) END)||pkc_oa_enrollment.spring_management_view(t,attendance_ver,actor)
  FROM pkc_oa_enrollment.spring_teams t WHERE t.id=own AND t.dissolved_at IS NULL) END) INTO result;
 -- Wall-clock cutoff is not a database mutation: recheck after materializing the
 -- full projection, so a slow read crossing closure returns only name-only teams.
 IF NOT pkc_oa_enrollment.spring_qualification_active(actor,clock_timestamp()) THEN
  SELECT jsonb_agg(jsonb_build_object('name',t.name) ORDER BY t.name) INTO teams
   FROM pkc_oa_enrollment.spring_teams t WHERE t.id IS DISTINCT FROM own AND t.dissolved_at IS NULL;
  RETURN jsonb_build_object('teams',coalesce(teams,'[]'),'free_players','[]'::jsonb,'requests','[]'::jsonb,
   'own',CASE WHEN own IS NOT NULL THEN (SELECT jsonb_build_object('team',id,'name',name,'revision',revision,'captain',captain,'lanes',CASE WHEN captain THEN lanes END) FROM pkc_oa_enrollment.spring_teams WHERE id=own) END);
 END IF;
 RETURN result;
END $$;
-- Restricted reconciliation lookup; only exact application versions, no unrelated card details.
CREATE OR REPLACE FUNCTION public.pkc_oa_withdrawn_application_status_v1(p_cases jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'withdrawal_cleanup_denied';END IF;
 IF jsonb_typeof(p_cases) IS DISTINCT FROM 'array' OR jsonb_array_length(p_cases)>100 OR EXISTS(SELECT FROM jsonb_array_elements(p_cases) x WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object' OR NOT x.value ?& ARRAY['subject','version'] OR (SELECT count(*) FROM jsonb_object_keys(x.value))<>2 OR jsonb_typeof(x.value->'subject') IS DISTINCT FROM 'string' OR x.value->>'subject' !~ '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$' OR jsonb_typeof(x.value->'version') IS DISTINCT FROM 'number' OR x.value->>'version' !~ '^[1-9][0-9]{0,8}$') THEN RAISE EXCEPTION 'withdrawal_cleanup_invalid';END IF;
 RETURN jsonb_build_object('season','2027-spring','cases',COALESCE((SELECT jsonb_agg(jsonb_build_object('subject',x.value->>'subject','version',(x.value->>'version')::int,'cancelled',EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations c WHERE c.season='2027-spring' AND c.user_id=(x.value->>'subject')::uuid AND c.application_version=(x.value->>'version')::int)) ORDER BY x.ordinality) FROM jsonb_array_elements(p_cases) WITH ORDINALITY x(value,ordinality)),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.pkc_oa_withdrawn_application_status_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_withdrawn_application_status_v1(jsonb) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
