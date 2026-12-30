-- Candidate additive authority hardening. Install only after verified lifecycle
-- active context, under separate migration approval. No records or keys change.
BEGIN;
DO $$
BEGIN
 IF to_regclass('pkc_oa_enrollment.season_active_context') IS NULL OR to_regprocedure('pkc_oa_enrollment.active_season_id()') IS NULL
 THEN RAISE EXCEPTION 'season authority prerequisite missing'; END IF;
 IF (SELECT count(*) FROM pkc_oa_enrollment.season_active_context WHERE singleton)<>1
 THEN RAISE EXCEPTION 'season authority singleton missing'; END IF;
END $$;
CREATE OR REPLACE FUNCTION pkc_points_wallet.require_active_award_season(p_season text,p_match_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE active_id text;
BEGIN
 -- Serialize against changing the authoritative singleton. No future draft can
 -- award merely because its season row or a credential happens to exist.
 SELECT season INTO active_id FROM pkc_oa_enrollment.season_active_context WHERE singleton FOR SHARE;
 IF p_season IS NULL OR p_match_id IS NULL OR p_season IS DISTINCT FROM active_id
    OR p_season IS DISTINCT FROM pkc_oa_enrollment.active_season_id()
 THEN RAISE EXCEPTION 'inactive season' USING ERRCODE='42501'; END IF;
 -- The ordinary season-control archive updates this row without changing the
 -- active singleton. Lock it too: READ COMMITTED rechecks the predicate after
 -- any concurrent archive, and a successful lock lasts through wallet commit.
 -- Order: active singleton -> season row -> wallet advisory. The existing
 -- archive path locks season only, never the singleton or wallet advisory.
 PERFORM 1 FROM pkc_oa_enrollment.season WHERE id=p_season AND NOT archived FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'inactive season' USING ERRCODE='42501'; END IF;
 -- The OA match UUID is globally unique. Season initialization must create new
 -- identities, not recycle a former match ID with a new season prefix.
 PERFORM pg_advisory_xact_lock(20271229,91);
 IF EXISTS(SELECT FROM pkc_points_wallet.match_releases WHERE match_id=p_match_id AND season<>p_season)
 OR EXISTS(SELECT FROM pkc_points_wallet.reconciliation_holds WHERE match_id=p_match_id AND season<>p_season)
 THEN RAISE EXCEPTION 'match identity belongs to another season' USING ERRCODE='55000'; END IF;
END $$;
REVOKE ALL ON FUNCTION pkc_points_wallet.require_active_award_season(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.pkc_points_award_v1(
 p_season text,p_match_id uuid,p_match_version integer,p_release_revision integer,p_result_revision integer,p_awards jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pkc_points_wallet.require_active_award_season(p_season,p_match_id);
 IF p_awards IS NULL OR jsonb_typeof(p_awards)<>'array'
  OR EXISTS(SELECT FROM jsonb_array_elements(p_awards) a WHERE a->'points' NOT IN('1'::jsonb,'3'::jsonb))
 THEN RAISE EXCEPTION 'award bridge points policy' USING ERRCODE='22023'; END IF;
 RETURN pkc_points_wallet.credit_match(p_season,p_match_id,p_match_version,p_release_revision,p_result_revision,p_awards);
END $$;
-- Existing service-only wrapper remains service-only; no client gains access.
REVOKE ALL ON FUNCTION public.pkc_points_award_v1(text,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_points_award_v1(text,uuid,integer,integer,integer,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.pkc_points_award_bridge_v1(
 p_season text,p_match_id uuid,p_match_version integer,p_release_revision integer,p_result_revision integer,p_awards jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pkc_points_wallet.require_award_bridge(p_season);
 RETURN public.pkc_points_award_v1(p_season,p_match_id,p_match_version,p_release_revision,p_result_revision,p_awards);
END $$;
REVOKE ALL ON FUNCTION public.pkc_points_award_bridge_v1(text,uuid,integer,integer,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_points_award_bridge_v1(text,uuid,integer,integer,integer,jsonb) TO anon;

create or replace function public.pkc_points_hold_v1(p_season text,p_match_id uuid,p_correction_id text,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare h pkc_points_wallet.reconciliation_holds%rowtype;
begin
 perform pkc_points_wallet.require_active_award_season(p_season,p_match_id);
 if p_season is null or p_season !~ '^20[0-9]{2}-(spring|autumn)$' or p_match_id is null
   or p_correction_id is null or p_correction_id !~ '^[a-f0-9]{64}$'
   or p_action is null or p_action not in('hold','release') then
  raise exception '积分对账参数无效' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(20271229,91);
 if p_action='hold' then
  insert into pkc_points_wallet.reconciliation_holds(correction_id,season,match_id)
  values(p_correction_id,p_season,p_match_id) on conflict do nothing;
 end if;
 select * into strict h from pkc_points_wallet.reconciliation_holds where correction_id=p_correction_id;
 if h.season<>p_season or h.match_id<>p_match_id or (p_action='hold' and h.released_at is not null) then
  raise exception '积分对账凭证不符' using errcode='55000';
 end if;
 if p_action='release' then
  update pkc_points_wallet.reconciliation_holds set released_at=clock_timestamp() where correction_id=p_correction_id and released_at is null;
 end if;
 return jsonb_build_object('ok',true,'active',p_action='hold');
end $$;
REVOKE ALL ON FUNCTION public.pkc_points_hold_v1(text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_points_hold_v1(text,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.pkc_points_hold_bridge_v1(p_season text,p_match_id uuid,p_correction_id text,p_action text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pkc_points_wallet.require_award_bridge(p_season);
 RETURN public.pkc_points_hold_v1(p_season,p_match_id,p_correction_id,p_action);
END $$;
REVOKE ALL ON FUNCTION public.pkc_points_hold_bridge_v1(text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_points_hold_bridge_v1(text,uuid,text,text) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
