-- Inactive season provisioning. Requires final HKUL spring ledger/control and weekly_availability migrations.
-- No live credential seeded, no current season switch, no wallet/shop writes, no copy of personal records.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL TIME ZONE 'UTC';
-- Fail closed on an unexpected installed constraint/version or second existing authority row.
DO $$ BEGIN
 IF (SELECT count(*) FROM pkc_oa_enrollment.season)<>1 OR NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.season WHERE id='2027-spring') OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='pkc_oa_enrollment.season'::regclass AND conname='season_id_check' AND pg_get_constraintdef(oid) LIKE '%2027-spring%') OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='pkc_oa_enrollment.season'::regclass AND conname='spring_cutoff' AND pg_get_constraintdef(oid) LIKE '%2026-11-30%' AND pg_get_constraintdef(oid) LIKE '%2027-04-30%') THEN RAISE EXCEPTION 'season_initializer_preflight_required'; END IF;
END $$;
-- Preserve the original spring date fence exactly; only allow valid future canonical IDs.
ALTER TABLE pkc_oa_enrollment.season DROP CONSTRAINT season_id_check, DROP CONSTRAINT spring_cutoff,
 ADD CONSTRAINT season_id_check CHECK(id ~ '^20[0-9]{2}-(spring|autumn)$'),
 ADD CONSTRAINT season_cutoff_scope CHECK((id='2027-spring' AND closes_at>='2026-12-01 00:00+08' AND closes_at<'2027-05-01 00:00+08') OR
 (id<>'2027-spring' AND extract(year FROM closes_at AT TIME ZONE 'Asia/Hong_Kong')::text IN (left(id,4),(left(id,4)::int-1)::text)));
CREATE TABLE pkc_oa_enrollment.season_active_context(singleton boolean PRIMARY KEY CHECK(singleton),season text NOT NULL REFERENCES pkc_oa_enrollment.season(id),revision int NOT NULL CHECK(revision>0));
INSERT INTO pkc_oa_enrollment.season_active_context VALUES(true,'2027-spring',1);
CREATE TABLE pkc_oa_enrollment.season_initializations(
 season text PRIMARY KEY REFERENCES pkc_oa_enrollment.season(id), fingerprint text NOT NULL CHECK(fingerprint~'^[0-9a-f]{64}$'),
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'), created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE pkc_oa_enrollment.season_initialize_auth(singleton boolean PRIMARY KEY CHECK(singleton),key_hash text NOT NULL CHECK(key_hash~'^[0-9a-f]{64}$'),enabled boolean NOT NULL DEFAULT false);
ALTER TABLE pkc_oa_enrollment.season_active_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.season_initializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE pkc_oa_enrollment.season_initialize_auth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.season_active_context,pkc_oa_enrollment.season_initializations,pkc_oa_enrollment.season_initialize_auth FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION pkc_oa_enrollment.active_season_id() RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT season FROM pkc_oa_enrollment.season_active_context WHERE singleton $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.active_season_id() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION pkc_oa_enrollment.reject_season_transition() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'inactive season requires separate activation migration'; END $$;
CREATE TRIGGER active_season_no_change BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.season_active_context FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.reject_season_transition();
CREATE TRIGGER initialized_season_no_change BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.season_initializations FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.reject_season_transition();
CREATE FUNCTION pkc_oa_enrollment.guard_inactive_season() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.id<>pkc_oa_enrollment.active_season_id() THEN RAISE EXCEPTION 'inactive season is immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER season_inactive_no_change BEFORE UPDATE OR DELETE ON pkc_oa_enrollment.season FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_inactive_season();
CREATE FUNCTION pkc_oa_enrollment.guard_active_registration() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN IF NEW.season<>pkc_oa_enrollment.active_season_id() THEN RAISE EXCEPTION 'inactive season cannot enroll'; END IF; RETURN NEW; END $$;
CREATE TRIGGER inactive_no_team BEFORE INSERT OR UPDATE ON pkc_oa_enrollment.accepted_teams FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE TRIGGER inactive_no_member BEFORE INSERT OR UPDATE ON pkc_oa_enrollment.accepted_members FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE TRIGGER inactive_no_weekly_update BEFORE UPDATE ON pkc_oa_enrollment.weekly_availability_policy FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE TRIGGER inactive_no_weekly_vote BEFORE INSERT OR UPDATE ON pkc_oa_enrollment.weekly_availability_votes FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE TRIGGER inactive_no_weekly_submit BEFORE INSERT OR UPDATE ON pkc_oa_enrollment.weekly_availability_submissions FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE TRIGGER inactive_no_weekly_consent BEFORE INSERT OR UPDATE ON pkc_oa_enrollment.weekly_availability_consents FOR EACH ROW EXECUTE FUNCTION pkc_oa_enrollment.guard_active_registration();
CREATE FUNCTION pkc_oa_enrollment.initialize_season(p_action text,p_config jsonb,p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE active_id text; active_end date; k text; d jsonb; approval jsonb; s text; start_day date; end_day date; opens timestamptz; closes timestamptz; erase timestamptz; b jsonb; prev date; cap int; av text; row_season pkc_oa_enrollment.season%ROWTYPE; prior pkc_oa_enrollment.season_initializations%ROWTYPE;
BEGIN
 k:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-season-initialize';
 IF k IS NULL OR k!~'^[0-9a-f]{64}$' OR NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.season_initialize_auth WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex')) THEN RAISE EXCEPTION 'control_denied'; END IF;
 IF p_action IS NULL OR p_action NOT IN('prepare','status') OR p_fingerprint IS NULL OR p_fingerprint!~'^[0-9a-f]{64}$' OR jsonb_typeof(p_config) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_config))<>2 OR NOT p_config?&ARRAY['draft','approval'] THEN RAISE EXCEPTION 'invalid_manifest'; END IF;
 d:=p_config->'draft';approval:=p_config->'approval';s:=d->>'season';
 active_id:=pkc_oa_enrollment.active_season_id();
 IF s IS NULL OR s!~'^20[0-9]{2}-(spring|autumn)$' OR active_id IS NULL OR active_id!~'^20[0-9]{2}-(spring|autumn)$' THEN RAISE EXCEPTION 'invalid_future_season'; END IF;
 IF (left(s,4)::int*2+CASE WHEN right(s,6)='autumn' THEN 1 ELSE 0 END)<=(left(active_id,4)::int*2+CASE WHEN right(active_id,6)='autumn' THEN 1 ELSE 0 END) THEN RAISE EXCEPTION 'invalid_future_season'; END IF;
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(d))<>12 OR NOT d?&ARRAY['season','registration_opens_at','registration_closes_at','start_day','end_day','card_delete_by','capacity','format','breaks','bo3_minutes','bo5_minutes','bo7_minutes'] OR jsonb_typeof(approval) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(approval))<>5 OR NOT approval?&ARRAY['rules_reference','attendance_wording','pics_version','card_version','eligibility_window'] THEN RAISE EXCEPTION 'invalid_manifest'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(d) x WHERE x.value='null'::jsonb) OR EXISTS(SELECT 1 FROM jsonb_each(approval) x WHERE x.value='null'::jsonb) OR jsonb_typeof(approval->'rules_reference')<>'string' OR jsonb_typeof(approval->'attendance_wording')<>'string' OR jsonb_typeof(approval->'pics_version')<>'string' OR jsonb_typeof(approval->'card_version')<>'string' OR d->>'capacity'!~'^[0-9]{1,2}$' OR d->>'bo3_minutes'!~'^[0-9]{1,3}$' OR d->>'bo5_minutes'!~'^[0-9]{1,3}$' OR d->>'bo7_minutes'!~'^[0-9]{1,3}$' THEN RAISE EXCEPTION 'invalid_manifest'; END IF;
 IF length(btrim(approval->>'rules_reference')) NOT BETWEEN 1 AND 240 OR length(btrim(approval->>'attendance_wording')) NOT BETWEEN 20 AND 1000 OR approval->>'pics_version'!~'^[a-zA-Z0-9][a-zA-Z0-9-]{2,79}$' OR approval->>'card_version'!~'^[a-zA-Z0-9][a-zA-Z0-9-]{2,79}$' OR jsonb_typeof(approval->'eligibility_window') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(approval->'eligibility_window'))<>2 OR NOT (approval->'eligibility_window')?&ARRAY['start','end'] THEN RAISE EXCEPTION 'invalid_approval'; END IF;
 IF d->>'registration_opens_at'!~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00$' OR d->>'registration_closes_at'!~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00$' OR d->>'card_delete_by'!~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\+08:00$' THEN RAISE EXCEPTION 'invalid_hkt'; END IF;
 start_day:=(d->>'start_day')::date;end_day:=(d->>'end_day')::date;opens:=(d->>'registration_opens_at')::timestamptz;closes:=(d->>'registration_closes_at')::timestamptz;erase:=(d->>'card_delete_by')::timestamptz;cap:=(d->>'capacity')::int;
 IF start_day IS NULL OR end_day IS NULL OR end_day<start_day OR end_day-start_day>183 OR extract(year from start_day)::text<>left(s,4) OR opens IS NULL OR closes IS NULL OR erase IS NULL OR opens>=closes OR (closes AT TIME ZONE 'Asia/Hong_Kong')::date>start_day OR (erase AT TIME ZONE 'Asia/Hong_Kong')::date<end_day OR cap NOT BETWEEN 1 AND 20 OR d->>'format' NOT IN('groups','swiss','knockout','custom') OR (d->>'bo3_minutes')::int NOT BETWEEN 15 AND 720 OR (d->>'bo5_minutes')::int NOT BETWEEN 15 AND 720 OR (d->>'bo7_minutes')::int NOT BETWEEN 15 AND 720 OR (approval->'eligibility_window'->>'start')::date>start_day OR (approval->'eligibility_window'->>'end')::date<end_day OR (approval->'eligibility_window'->>'start') IS NULL OR (approval->'eligibility_window'->>'end') IS NULL THEN RAISE EXCEPTION 'invalid_dates_or_policy'; END IF;
 -- source_end_day is the actual approved end, unlike a fallback grid end. Lock to prevent a concurrent schedule change during preparation.
 SELECT w.source_end_day INTO active_end FROM pkc_oa_enrollment.weekly_availability_policy w WHERE w.season=active_id FOR SHARE;
 IF active_end IS NULL OR start_day<=active_end OR (opens AT TIME ZONE 'Asia/Hong_Kong')::date<=active_end THEN RAISE EXCEPTION 'active_season_date_overlap'; END IF;
 IF jsonb_typeof(d->'breaks') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'breaks')>24 THEN RAISE EXCEPTION 'invalid_breaks'; END IF;
 FOR b IN SELECT value FROM jsonb_array_elements(d->'breaks') LOOP
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(b))<>2 OR (b->>'start')::date<start_day OR (b->>'end')::date>end_day OR (b->>'start')::date>(b->>'end')::date OR (prev IS NOT NULL AND (b->>'start')::date<=prev) OR b->>'start' IS NULL OR b->>'end' IS NULL THEN RAISE EXCEPTION 'invalid_breaks'; END IF;prev:=(b->>'end')::date;
 END LOOP;
 -- Reserve only the next inactive authority; separate activation design must release this fence.
 PERFORM pg_advisory_xact_lock(hashtext('pkc-season-initialize'),0);
 IF EXISTS(SELECT 1 FROM pkc_oa_enrollment.season_initializations WHERE season<>s) THEN RAISE EXCEPTION 'next_season_already_initialized'; END IF;
 SELECT * INTO prior FROM pkc_oa_enrollment.season_initializations WHERE season=s;
 IF FOUND THEN IF prior.fingerprint<>p_fingerprint OR prior.config<>p_config THEN RAISE EXCEPTION 'season_config_conflict'; END IF;
 ELSIF p_action='prepare' THEN
  IF EXISTS(SELECT 1 FROM pkc_oa_enrollment.season WHERE id=s) THEN RAISE EXCEPTION 'existing_season'; END IF;
  av:=s||'-attendance-v1';
  INSERT INTO pkc_oa_enrollment.attendance_versions(version,wording) VALUES(av,approval->>'attendance_wording');
  INSERT INTO pkc_oa_enrollment.season(id,opened_at,closes_at,revision,capacity,archived,schedule_public,announcement,rules,attendance_version) VALUES(s,NULL,closes,1,cap,false,false,'','hidden',av);
  INSERT INTO pkc_oa_enrollment.weekly_availability_policy(season,revision,start_day,end_day,source_end_day,breaks,grid_generation,enabled) VALUES(s,1,start_day,end_day,end_day,d->'breaks',1,false);
  INSERT INTO pkc_oa_enrollment.season_initializations(season,fingerprint,config) VALUES(s,p_fingerprint,p_config);
 ELSE RAISE EXCEPTION 'season_not_initialized'; END IF;
 SELECT * INTO STRICT row_season FROM pkc_oa_enrollment.season WHERE id=s;
 IF row_season.opened_at IS NOT NULL OR row_season.schedule_public OR row_season.rules<>'hidden' OR row_season.archived OR row_season.revision<>1 OR row_season.capacity<>cap OR row_season.closes_at<>closes OR row_season.attendance_version<>s||'-attendance-v1' OR NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.attendance_versions WHERE version=row_season.attendance_version AND wording=approval->>'attendance_wording') OR NOT EXISTS(SELECT 1 FROM pkc_oa_enrollment.weekly_availability_policy w WHERE w.season=s AND NOT enabled AND revision=1 AND w.start_day=(d->>'start_day')::date AND w.end_day=(d->>'end_day')::date AND w.breaks=d->'breaks' AND grid_generation=1) OR EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_teams WHERE season=s) OR EXISTS(SELECT 1 FROM pkc_oa_enrollment.accepted_members WHERE season=s) OR EXISTS(SELECT 1 FROM pkc_oa_enrollment.weekly_availability_votes WHERE season=s) OR EXISTS(SELECT 1 FROM pkc_oa_enrollment.weekly_availability_submissions WHERE season=s) THEN RAISE EXCEPTION 'inactive_state_mismatch'; END IF;
 RETURN jsonb_build_object('season',s,'fingerprint',p_fingerprint,'revision',row_season.revision,'active',false,'registration_open',false,'schedule_public',false,'weekly_enabled',false,'teams',0,'members',0,'active_season_id',pkc_oa_enrollment.active_season_id());
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.initialize_season(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.pkc_initialize_season_v1(p_action text,p_config jsonb,p_fingerprint text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT pkc_oa_enrollment.initialize_season(p_action,p_config,p_fingerprint) $$;
REVOKE ALL ON FUNCTION public.pkc_initialize_season_v1(text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_initialize_season_v1(text,jsonb,text) TO anon;
NOTIFY pgrst, 'reload schema';
COMMIT;