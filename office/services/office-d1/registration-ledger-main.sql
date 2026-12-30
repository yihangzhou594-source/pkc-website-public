BEGIN;
-- New isolated ledger, intentionally no copy from historical teams/matches.
CREATE SCHEMA pkc_oa_enrollment;
REVOKE ALL ON SCHEMA pkc_oa_enrollment FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA pkc_oa_enrollment TO authenticated, service_role;
CREATE TABLE pkc_oa_enrollment.season (
 id text PRIMARY KEY CHECK (id='2027-spring'),
 opened_at timestamptz,
 closes_at timestamptz NOT NULL CHECK(closes_at='2027-01-24T12:00:00+08:00'::timestamptz)
);
INSERT INTO pkc_oa_enrollment.season VALUES ('2027-spring',NULL,'2027-01-24T12:00:00+08:00');
CREATE TABLE pkc_oa_enrollment.accepted_teams (
 season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),
 team_id uuid NOT NULL, team_name text NOT NULL CHECK(length(btrim(team_name)) BETWEEN 1 AND 40),
 captain_id uuid NOT NULL,
 slot integer NOT NULL CHECK(slot BETWEEN 1 AND 20),
 roster_size integer NOT NULL CHECK(roster_size BETWEEN 5 AND 6),
 accepted_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
 PRIMARY KEY(season,team_id), UNIQUE(season,slot)
);
CREATE UNIQUE INDEX accepted_team_name_unique ON pkc_oa_enrollment.accepted_teams(season,lower(team_name));
CREATE TABLE pkc_oa_enrollment.accepted_members (
 season text NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL,
 alias text NOT NULL CHECK(length(btrim(alias)) BETWEEN 1 AND 40),
 PRIMARY KEY(season,user_id),
 FOREIGN KEY(season,team_id) REFERENCES pkc_oa_enrollment.accepted_teams(season,team_id) ON DELETE RESTRICT
);
ALTER TABLE pkc_oa_enrollment.season ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.accepted_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.accepted_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA pkc_oa_enrollment FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(season,team_id,user_id,alias) ON pkc_oa_enrollment.accepted_members TO authenticated;
GRANT SELECT(season,team_id,team_name,captain_id) ON pkc_oa_enrollment.accepted_teams TO authenticated;
CREATE POLICY own_registration ON pkc_oa_enrollment.accepted_members FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
CREATE POLICY own_accepted_team ON pkc_oa_enrollment.accepted_teams FOR SELECT TO authenticated USING (
 EXISTS (SELECT 1 FROM pkc_oa_enrollment.accepted_members m WHERE m.season=accepted_teams.season AND m.team_id=accepted_teams.team_id AND m.user_id=(SELECT auth.uid()))
);
-- Read API: invoker and RLS, no positional parameters; only this authenticated user's accepted season membership.
CREATE FUNCTION public.pkc_oa_registration_identity_v1() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('season',m.season,'team_id',m.team_id,'team_name',t.team_name,
  'role',CASE WHEN t.captain_id=m.user_id THEN 'captain' ELSE 'member' END,'alias',m.alias)
 FROM pkc_oa_enrollment.accepted_members m JOIN pkc_oa_enrollment.accepted_teams t USING(season,team_id)
 WHERE m.season='2027-spring' AND m.user_id=(SELECT auth.uid())
$$;
REVOKE ALL ON FUNCTION public.pkc_oa_registration_identity_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_registration_identity_v1() TO authenticated;
-- Trusted registration backend calls in the SAME transaction as successful registration.
-- It cannot be invoked by an authenticated or anonymous browser; no existing historical table is altered.
CREATE FUNCTION pkc_oa_enrollment.record_success(p_team_id uuid,p_team_name text,p_captain_id uuid,p_members jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE roster_count integer; existing pkc_oa_enrollment.accepted_teams%ROWTYPE; next_slot integer; season_row pkc_oa_enrollment.season%ROWTYPE;
BEGIN
 IF p_team_id IS NULL OR p_captain_id IS NULL OR p_team_name IS NULL OR length(btrim(p_team_name)) NOT BETWEEN 1 AND 40
  OR p_team_name ~ '[0-9]{10}|@' OR jsonb_typeof(p_members) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid team registration'; END IF;
 roster_count:=jsonb_array_length(p_members);
 IF roster_count NOT BETWEEN 5 AND 6 THEN RAISE EXCEPTION 'registration requires 5 or 6 players'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_members) AS m(user_id uuid,alias text)
     WHERE user_id IS NULL OR alias IS NULL OR length(btrim(alias)) NOT BETWEEN 1 AND 40 OR alias ~ '[0-9]{10}|@'
     OR NOT EXISTS (SELECT 1 FROM public.site_accounts s WHERE s.user_id=m.user_id))
   OR (SELECT count(DISTINCT user_id) FROM jsonb_to_recordset(p_members) AS m(user_id uuid,alias text))<>roster_count
   OR NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_members) AS m(user_id uuid,alias text) WHERE user_id=p_captain_id)
 THEN RAISE EXCEPTION 'invalid locked roster'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(20270124, 927);
 SELECT * INTO existing FROM pkc_oa_enrollment.accepted_teams WHERE season='2027-spring' AND team_id=p_team_id;
 IF FOUND THEN
  IF existing.team_name=btrim(p_team_name) AND existing.captain_id=p_captain_id AND existing.roster_size=roster_count
    AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_members) AS m(user_id uuid,alias text) WHERE NOT EXISTS(
      SELECT 1 FROM pkc_oa_enrollment.accepted_members a WHERE a.season='2027-spring' AND a.team_id=p_team_id AND a.user_id=m.user_id AND a.alias=btrim(m.alias)))
  THEN RETURN existing.slot; END IF;
  RAISE EXCEPTION 'successful registration is locked';
 END IF;
 SELECT * INTO season_row FROM pkc_oa_enrollment.season WHERE id='2027-spring' FOR UPDATE;
 IF season_row.opened_at IS NULL OR statement_timestamp()<season_row.opened_at OR statement_timestamp()>=season_row.closes_at THEN
  RAISE EXCEPTION 'registration not currently open'; END IF;
 SELECT COALESCE(max(slot),0)+1 INTO next_slot FROM pkc_oa_enrollment.accepted_teams WHERE season='2027-spring';
 IF next_slot>20 THEN RAISE EXCEPTION 'all 20 successful team places are filled'; END IF;
 INSERT INTO pkc_oa_enrollment.accepted_teams(season,team_id,team_name,captain_id,slot,roster_size)
 VALUES('2027-spring',p_team_id,btrim(p_team_name),p_captain_id,next_slot,roster_count);
 INSERT INTO pkc_oa_enrollment.accepted_members(season,team_id,user_id,alias)
 SELECT '2027-spring',p_team_id,m.user_id,btrim(m.alias) FROM jsonb_to_recordset(p_members) AS m(user_id uuid,alias text);
 RETURN next_slot;
END
$$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.record_success(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.record_success(uuid,text,uuid,jsonb) TO service_role;

-- Main website's explicit "Submit registration" button should call this RPC.
-- Current historical roster is never imported automatically; the authenticated
-- captain explicitly confirms a new season registration after publication opens.
CREATE FUNCTION pkc_oa_enrollment.confirm_owned_team(p_team_id uuid,p_confirm boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; team_row public.teams%ROWTYPE; roster jsonb; actual_count integer;
BEGIN
 actor:=auth.uid();
 IF actor IS NULL OR p_confirm IS DISTINCT FROM true THEN RAISE EXCEPTION 'captain confirmation required'; END IF;
 SELECT * INTO team_row FROM public.teams WHERE id=p_team_id AND captain_id=actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'only the owning captain can submit'; END IF;
 PERFORM 1 FROM public.team_members WHERE team_id=p_team_id FOR UPDATE;
 SELECT count(*) INTO actual_count FROM public.team_members WHERE team_id=p_team_id;
 IF actual_count NOT BETWEEN 5 AND 6 THEN RAISE EXCEPTION 'registration requires 5 or 6 players'; END IF;
 SELECT jsonb_agg(jsonb_build_object('user_id',m.user_id,'alias',a.nickname) ORDER BY m.user_id)
 INTO roster FROM public.team_members m JOIN public.site_accounts a ON a.user_id=m.user_id WHERE m.team_id=p_team_id;
 IF jsonb_array_length(roster) IS DISTINCT FROM actual_count THEN RAISE EXCEPTION 'every roster member must have a registered website account'; END IF;
 RETURN pkc_oa_enrollment.record_success(p_team_id,team_row.name,actor,roster);
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.confirm_owned_team(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.confirm_owned_team(uuid,boolean) TO authenticated;
CREATE FUNCTION public.pkc_2027_submit_team_registration(p_team_id uuid,p_confirm boolean)
RETURNS integer LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT pkc_oa_enrollment.confirm_owned_team(p_team_id,p_confirm)
$$;
REVOKE ALL ON FUNCTION public.pkc_2027_submit_team_registration(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_2027_submit_team_registration(uuid,boolean) TO authenticated;
COMMIT;
