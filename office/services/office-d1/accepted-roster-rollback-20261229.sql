-- Remove the new read capability only. Accepted rosters and registration remain untouched.
BEGIN;
DROP FUNCTION IF EXISTS public.pkc_oa_ccso_roster_v1();
DROP FUNCTION IF EXISTS pkc_oa_enrollment.ccso_roster_snapshot();
DROP FUNCTION IF EXISTS public.pkc_oa_accepted_roster_v1();
DROP FUNCTION IF EXISTS pkc_oa_enrollment.accepted_roster_snapshot();
NOTIFY pgrst,'reload schema';
COMMIT;