-- Remove only new disclosure capability; no roster, consent, or recruitment data is changed.
BEGIN;
DROP FUNCTION IF EXISTS public.pkc_spring_team_contacts_v2();
DROP FUNCTION IF EXISTS pkc_oa_enrollment.spring_team_contacts();
NOTIFY pgrst,'reload schema';
COMMIT;