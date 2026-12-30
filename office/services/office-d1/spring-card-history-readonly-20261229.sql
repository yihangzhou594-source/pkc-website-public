-- Read-only exact-version review during the existing retention deadline.
-- No existing application proof, applicant preview, decision or retention gate changes.
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT pg_catalog.pg_advisory_xact_lock(20270124,927);
CREATE TABLE IF NOT EXISTS pkc_oa_enrollment.spring_card_history_gate(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO pkc_oa_enrollment.spring_card_history_gate(singleton,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
ALTER TABLE pkc_oa_enrollment.spring_card_history_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pkc_oa_enrollment.spring_card_history_gate FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.card_history_control() RETURNS void
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-pkc-card-authority';
BEGIN
 IF NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_history_gate WHERE singleton AND enabled) OR auth.uid() IS NOT NULL OR k IS NULL OR k !~ '^[0-9a-f]{64}$' OR
 NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_card_authority WHERE singleton AND enabled AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex'))
 OR EXISTS(SELECT FROM pkc_oa_enrollment.control_auth WHERE singleton AND key_hash=encode(sha256(convert_to(k,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'card_history_denied' USING ERRCODE='42501'; END IF;
END $$;
CREATE OR REPLACE FUNCTION pkc_oa_enrollment.card_history_data(p_subject uuid,p_version int,p_pics text,p_card text,p_result text) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('subject',a.user_id,'season',s.id,'version',a.version,'picsVersion',a.pics_version,'cardVersion',a.card_version,'name',a.data->>'name','uid',a.uid_string,'from',a.data->>'from','to',a.data->>'to')
 FROM pkc_oa_enrollment.spring_application a
 JOIN pkc_oa_enrollment.season s ON s.id='2027-spring' AND NOT s.archived
 JOIN pkc_oa_enrollment.spring_card_authority g ON g.singleton AND g.enabled AND clock_timestamp()<g.closes_at AND g.pics_version=p_pics AND g.card_version=p_card
 JOIN pkc_oa_enrollment.spring_intake_gate i ON i.singleton AND i.enabled AND i.pics_version=p_pics AND i.card_version=p_card
 JOIN pkc_oa_enrollment.spring_application_consent c ON c.applicant=a.user_id AND c.version=a.version AND c.mode='real' AND c.pics_version=p_pics AND c.card_version=p_card
 JOIN pkc_oa_enrollment.spring_card_identity_result k ON k.applicant=a.user_id AND k.application_version=a.version AND k.pics_version=p_pics AND k.card_version=p_card AND k.result=p_result
 WHERE a.user_id=p_subject AND p_version>0 AND a.version=p_version AND a.state IN('pending','approved','returned')
 AND p_result IN('approved','returned') AND (a.state='pending' OR EXISTS(SELECT FROM pkc_oa_enrollment.spring_review_log l WHERE l.applicant_id=a.user_id AND l.version=a.version AND l.decision=a.state)) AND a.pics_version=p_pics AND a.card_version=p_card
 AND a.pics_at IS NOT NULL AND a.card_at IS NOT NULL AND c.pics_at IS NOT NULL AND c.card_at IS NOT NULL
 AND NOT pkc_oa_enrollment.accepted_player_is_frozen(a.user_id)
 AND NOT EXISTS(SELECT FROM pkc_oa_enrollment.spring_prereg_cancellations x WHERE x.season=s.id AND x.user_id=a.user_id AND x.application_version=a.version)
 AND jsonb_typeof(a.data->'name')='string' AND a.data->>'name' ~ '^[A-Za-z][A-Za-z .''-]{1,79}$'
 AND jsonb_typeof(a.data->'uid')='string' AND a.data->>'uid'=a.uid_string AND a.uid_string ~ '^[0-9]{10}$'
 AND jsonb_typeof(a.data->'from')='string' AND a.data->>'from'~'^\d{4}-\d{2}-\d{2}$'
 AND jsonb_typeof(a.data->'to')='string' AND a.data->>'to'~'^\d{4}-\d{2}-\d{2}$'
 AND a.data->>'from'<=a.data->>'to'
$$;
-- Exact, no mutation; lock the season during this read so changes serialize with
-- current registration mutations. Rechecked independently after R2 is read.
CREATE OR REPLACE FUNCTION public.pkc_oa_card_history_details_v1(p_subject uuid,p_version int,p_pics text,p_card text,p_result text) RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v jsonb;
BEGIN
 PERFORM pkc_oa_enrollment.card_history_control();
 PERFORM pkc_oa_enrollment.spring_lock();
 PERFORM pkc_oa_enrollment.card_history_control();
 v:=pkc_oa_enrollment.card_history_data(p_subject,p_version,p_pics,p_card,p_result);
 IF v IS NULL THEN RAISE EXCEPTION 'card_history_unavailable' USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;
-- Batch capability only, never returns names/UID/dates. Exact details still rechecked.
CREATE OR REPLACE FUNCTION public.pkc_oa_card_history_availability_v1(p_cases jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE x jsonb; out jsonb:='[]'::jsonb;seen text[]:='{}';k text;u uuid;v int;result text;
BEGIN
 PERFORM pkc_oa_enrollment.card_history_control();
 IF p_cases IS NULL OR jsonb_typeof(p_cases)<>'array' OR jsonb_array_length(p_cases) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'card_history_invalid' USING ERRCODE='22023'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_cases) LOOP
  IF jsonb_typeof(x)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(x))<>5 OR
   NOT (x ?& ARRAY['subject','version','pics','card','result']) OR
   jsonb_typeof(x->'version')<>'number' OR (x->>'version')!~'^[1-9][0-9]{0,9}$' OR
   (x->>'subject')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR
   jsonb_typeof(x->'pics')<>'string' OR length(x->>'pics')>64 OR jsonb_typeof(x->'card')<>'string' OR length(x->>'card')>64 OR x->>'result' NOT IN('approved','returned')
  THEN RAISE EXCEPTION 'card_history_invalid' USING ERRCODE='22023';END IF;
  u:=(x->>'subject')::uuid;v:=(x->>'version')::int;result:=x->>'result';k:=u::text||'|'||v::text;
  IF k=ANY(seen) THEN RAISE EXCEPTION 'card_history_invalid' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,k);
  out:=out||jsonb_build_array(jsonb_build_object('subject',u,'version',v,'available',pkc_oa_enrollment.card_history_data(u,v,x->>'pics',x->>'card',result) IS NOT NULL));
 END LOOP;
 RETURN jsonb_build_object('cases',out);
END $$;
REVOKE ALL ON FUNCTION pkc_oa_enrollment.card_history_control(),pkc_oa_enrollment.card_history_data(uuid,int,text,text,text),public.pkc_oa_card_history_details_v1(uuid,int,text,text,text),public.pkc_oa_card_history_availability_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_oa_card_history_details_v1(uuid,int,text,text,text),public.pkc_oa_card_history_availability_v1(jsonb) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
