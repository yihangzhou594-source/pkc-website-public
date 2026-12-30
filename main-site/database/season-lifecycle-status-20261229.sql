-- Candidate additive authority read. Install only on verified HKUL by separate approval.
-- Returns aggregate closure evidence, never personal data, balances, voucher tokens or order details.
BEGIN;
CREATE TABLE pkc_oa_enrollment.lifecycle_read_auth (
 singleton boolean PRIMARY KEY CHECK(singleton),
 key_hash text NOT NULL CHECK(key_hash ~ '^[0-9a-f]{64}$'),
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE pkc_oa_enrollment.lifecycle_read_auth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.lifecycle_read_auth FROM PUBLIC,anon,authenticated,service_role;
-- Deliberately no credential inserted. Separate approved provisioning only.
CREATE FUNCTION pkc_oa_enrollment.season_lifecycle_status(p_season text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 k text; s pkc_oa_enrollment.season%ROWTYPE; teams jsonb;
 holds bigint; releases jsonb; pending_orders bigint; shop_state text;
 wallet_ready boolean;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-season-lifecycle';
 IF k IS NULL OR k !~ '^[0-9a-f]{64}$' OR NOT EXISTS(
   SELECT FROM pkc_oa_enrollment.lifecycle_read_auth WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')
 ) THEN RAISE EXCEPTION 'control_denied'; END IF;
 IF p_season IS DISTINCT FROM '2027-spring' THEN RAISE EXCEPTION 'season_not_available'; END IF;
 SELECT * INTO STRICT s FROM pkc_oa_enrollment.season WHERE id=p_season;
 SELECT coalesce(jsonb_agg(team_id::text ORDER BY team_id::text),'[]') INTO teams FROM pkc_oa_enrollment.accepted_teams WHERE season=s.id;
 SELECT EXISTS(SELECT FROM pkc_points_wallet.cutover WHERE singleton) INTO wallet_ready;
 SELECT count(*) INTO holds FROM pkc_points_wallet.reconciliation_holds WHERE season=s.id AND released_at IS NULL;
 SELECT coalesce(jsonb_agg(jsonb_build_array(match_id::text,match_version,release_revision,result_revision) ORDER BY match_id::text),'[]') INTO releases
 FROM pkc_points_wallet.match_releases WHERE season=s.id;
 IF to_regclass('pkc_points_shop.orders') IS NULL THEN
   IF to_regclass('pkc_points_shop.settings') IS NOT NULL OR to_regclass('pkc_points_shop.products') IS NOT NULL THEN
     RAISE EXCEPTION 'shop_schema_incomplete';
   END IF;
   shop_state:='not_installed'; pending_orders:=0;
 ELSE
   IF to_regclass('pkc_points_shop.settings') IS NULL OR to_regclass('pkc_points_shop.products') IS NULL THEN RAISE EXCEPTION 'shop_schema_incomplete'; END IF;
   -- Orders are permanent, not partitioned by season. Inspect all unresolved pickup orders, never close/cancel them.
   EXECUTE 'SELECT count(*) FROM pkc_points_shop.orders WHERE status=''pending_pickup''' INTO pending_orders;
   shop_state:='installed';
 END IF;
 RETURN jsonb_build_object('season',s.id,'revision',s.revision,'archived',s.archived,
   'registration_closed',s.archived OR s.opened_at IS NULL OR s.closes_at<=statement_timestamp(),
   'team_ids',teams,'wallet_ready',wallet_ready,'wallet_holds',holds,'wallet_releases',releases,
   'shop_state',shop_state,'pending_orders',pending_orders);
END $$;
CREATE FUNCTION public.pkc_season_lifecycle_status_v1(p_season text) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT pkc_oa_enrollment.season_lifecycle_status(p_season) $$;
REVOKE EXECUTE ON FUNCTION pkc_oa_enrollment.season_lifecycle_status(text),public.pkc_season_lifecycle_status_v1(text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION pkc_oa_enrollment.season_lifecycle_status(text),public.pkc_season_lifecycle_status_v1(text) TO anon;
COMMIT;
