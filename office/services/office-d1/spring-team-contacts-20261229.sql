-- Private, current-season team contact projection. No changes to recruitment or registration mutations.
BEGIN;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.spring_team_contacts() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH actor AS (SELECT pkc_oa_enrollment.spring_actor() AS id),
 qualified AS (
  SELECT p.user_id,p.alias,a.data FROM pkc_oa_enrollment.spring_profiles p
  JOIN pkc_oa_enrollment.spring_application a ON a.user_id=p.user_id AND a.state='approved'
  JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version
    AND c.pics_version=a.pics_version AND c.card_version=a.card_version
  WHERE p.eligible AND (c.mode='real' OR (c.mode='synthetic' AND pkc_oa_enrollment.spring_synthetic_enabled()))
 ), accessible AS (
  SELECT a.team_id,t.captain_id,true AS accepted,actor.id AS viewer
  FROM actor JOIN qualified q ON q.user_id=actor.id
  JOIN pkc_oa_enrollment.accepted_members a ON a.user_id=actor.id AND a.season='2027-spring'
  JOIN pkc_oa_enrollment.accepted_teams t ON t.season=a.season AND t.team_id=a.team_id
  JOIN pkc_oa_enrollment.season s ON s.id=a.season AND NOT s.archived
  UNION ALL
  SELECT m.team_id,t.captain_id,false,actor.id
  FROM actor JOIN qualified q ON q.user_id=actor.id
  JOIN pkc_oa_enrollment.spring_members m ON m.user_id=actor.id
  JOIN pkc_oa_enrollment.spring_teams t ON t.id=m.team_id AND t.dissolved_at IS NULL
  JOIN pkc_oa_enrollment.season s ON s.id='2027-spring' AND NOT s.archived
  WHERE NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members a WHERE a.season=s.id AND a.user_id=actor.id)
    AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams a WHERE a.season=s.id AND a.team_id=m.team_id)
 ), roster AS (
  SELECT a.viewer,a.captain_id,m.user_id,m.alias FROM accessible a
  JOIN pkc_oa_enrollment.accepted_members m ON m.season='2027-spring' AND m.team_id=a.team_id WHERE a.accepted
  UNION ALL
  SELECT a.viewer,a.captain_id,m.user_id,q.alias FROM accessible a
  JOIN pkc_oa_enrollment.spring_members m ON m.team_id=a.team_id
  JOIN qualified q ON q.user_id=m.user_id
  WHERE NOT a.accepted AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.accepted_members x WHERE x.season='2027-spring' AND x.user_id=m.user_id)
 )
 SELECT COALESCE((SELECT jsonb_build_object('role',CASE WHEN a.viewer=a.captain_id THEN 'captain' ELSE 'member' END,
 'members',COALESCE((SELECT jsonb_agg(jsonb_build_object(
 'alias',r.alias,'role',CASE WHEN r.user_id=r.captain_id THEN 'captain' ELSE 'member' END,
 'contact',q.data->>'wechat','rank',q.data->>'rank','primary',q.data->>'primary','secondary',q.data->>'secondary',
 'heroes',COALESCE((SELECT jsonb_agg(jsonb_build_object('name',h.value->>'name','power',h.value->'power') ORDER BY h.ordinality)
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q.data->'heroes')='array' THEN q.data->'heroes' ELSE '[]'::jsonb END) WITH ORDINALITY h(value,ordinality)
 WHERE jsonb_typeof(h.value->'name')='string' AND jsonb_typeof(h.value->'power')='number'), '[]'::jsonb))
 ORDER BY (r.user_id=r.captain_id) DESC,r.alias,r.user_id) FROM roster r JOIN qualified q ON q.user_id=r.user_id
 WHERE r.viewer=a.viewer), '[]'::jsonb)) FROM accessible a),jsonb_build_object('members','[]'::jsonb));
 $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.spring_team_contacts() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pkc_spring_team_contacts_v2() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.spring_team_contacts();
 $$;
REVOKE ALL ON FUNCTION public.pkc_spring_team_contacts_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_spring_team_contacts_v2() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;