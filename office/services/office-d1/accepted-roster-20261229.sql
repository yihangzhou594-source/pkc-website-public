-- Read-only authoritative accepted roster, for the existing OA server control bridge.
-- No caller-supplied subject, season, team or role; no private application fields.
BEGIN;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.accepted_roster_snapshot() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; s pkc_oa_enrollment.season; teams jsonb; n_teams int; n_members int;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-control';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(
  SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'roster_denied'; END IF;
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id='2027-spring';
 -- STABLE function reads one statement snapshot. Never export a partial roster.
 IF EXISTS(SELECT FROM pkc_oa_enrollment.accepted_teams t WHERE t.season=s.id AND (
   t.roster_size NOT BETWEEN 5 AND 6 OR
   t.roster_size<>(SELECT count(*) FROM pkc_oa_enrollment.accepted_members m WHERE m.season=t.season AND m.team_id=t.team_id) OR
   1<>(SELECT count(*) FROM pkc_oa_enrollment.accepted_members m WHERE m.season=t.season AND m.team_id=t.team_id AND m.user_id=t.captain_id)))
 THEN RAISE EXCEPTION 'roster_inconsistent'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('team_id',t.team_id,'team_name',t.team_name,'slot',t.slot,
 'roster_size',t.roster_size,'members',(SELECT jsonb_agg(jsonb_build_object('subject',m.user_id,'alias',m.alias,
 'role',CASE WHEN m.user_id=t.captain_id THEN 'captain' ELSE 'member' END) ORDER BY (m.user_id=t.captain_id) DESC,m.user_id)
 FROM pkc_oa_enrollment.accepted_members m WHERE m.season=t.season AND m.team_id=t.team_id)) ORDER BY t.slot),'[]'::jsonb),count(*)::int
 INTO teams,n_teams FROM pkc_oa_enrollment.accepted_teams t WHERE t.season=s.id;
 SELECT count(*)::int INTO n_members FROM pkc_oa_enrollment.accepted_members WHERE season=s.id;
 IF n_teams>20 OR n_members>120 OR n_members<>(SELECT coalesce(sum((t.value->>'roster_size')::int),0) FROM jsonb_array_elements(teams) t)
 THEN RAISE EXCEPTION 'roster_inconsistent'; END IF;
 RETURN jsonb_build_object('season',s.id,'archived',s.archived,'revision',s.revision,'as_of',transaction_timestamp(),
 'team_count',n_teams,'member_count',n_members,'teams',teams);
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.accepted_roster_snapshot() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pkc_oa_accepted_roster_v1() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.accepted_roster_snapshot();
 $$;
-- OA transport uses the existing anon API credential plus the private server header.
-- Neither a public anon key alone nor a regular signed-in browser can read this RPC.
REVOKE ALL ON FUNCTION public.pkc_oa_accepted_roster_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_accepted_roster_v1() TO anon;
-- Confidential chair-only export source. The OA Worker authenticates the chair
-- independently before requesting this server-only projection. Unlike sync,
-- this intentionally contains exact legal name/UID and must never be cached.
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.ccso_roster_snapshot() RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb; rows jsonb; n int;
BEGIN
 -- This checks the private control header and complete ledger before identity reads.
 snapshot:=pkc_oa_enrollment.accepted_roster_snapshot();
 WITH valid AS (
 SELECT t.team_name,t.slot,m.user_id,m.alias,CASE WHEN m.user_id=t.captain_id THEN 'captain' ELSE 'member' END role,
 a.data->>'name' legal_name,a.uid_string,nullif(btrim(a.data->>'english_alias'),'') english_alias
 FROM pkc_oa_enrollment.accepted_teams t JOIN pkc_oa_enrollment.accepted_members m USING(season,team_id)
 JOIN pkc_oa_enrollment.spring_profiles p ON p.user_id=m.user_id AND p.eligible
 JOIN pkc_oa_enrollment.spring_application a ON a.user_id=m.user_id AND a.state='approved'
 JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version AND c.mode='real'
   AND c.pics_version=a.pics_version AND c.card_version=a.card_version
 WHERE t.season=snapshot->>'season' AND jsonb_typeof(a.data->'name')='string'
   AND a.data->>'name' ~ '^[A-Za-z][A-Za-z .''-]{1,79}$' AND jsonb_typeof(a.data->'uid')='string'
   AND a.data->>'uid'=a.uid_string AND a.uid_string ~ '^[0-9]{10}$'
 ), numbered AS (
 SELECT *,row_number() OVER (ORDER BY slot,(role='captain') DESC,user_id) export_no FROM valid
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('export_no',export_no,'group',NULL,'slot',slot,'team_name',team_name,'role',role,
 'name_as_registered',legal_name,'hku_uid',uid_string,'full_name_english',legal_name,'english_name_verified',true,
 'game_alias',alias,'game_alias_english',english_alias) ORDER BY export_no),'[]'::jsonb),count(*)::int INTO rows,n FROM numbered;
 -- A whole-roster export must not silently omit anyone or invent verification.
 IF n<>(snapshot->>'member_count')::int THEN RAISE EXCEPTION 'ccso_incomplete'; END IF;
 RETURN (snapshot-'teams')||jsonb_build_object('rows',rows);
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.ccso_roster_snapshot() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pkc_oa_ccso_roster_v1() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.ccso_roster_snapshot();
 $$;
REVOKE ALL ON FUNCTION public.pkc_oa_ccso_roster_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_ccso_roster_v1() TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;