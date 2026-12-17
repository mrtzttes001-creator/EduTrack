-- Preserve the single stored pg_net response before recreating the non-relocatable extension.
CREATE SCHEMA IF NOT EXISTS internal;
REVOKE ALL ON SCHEMA internal FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE internal.pg_net_response_archive AS
SELECT * FROM net._http_response;
REVOKE ALL ON TABLE internal.pg_net_response_archive FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE internal.pg_net_response_archive IS
  'Private one-time archive created while moving pg_net out of public; contains the pre-migration response snapshot.';

-- pg_net is non-relocatable. Recreate it in the dedicated extensions schema.
DROP EXTENSION pg_net;
CREATE EXTENSION pg_net WITH SCHEMA extensions;

-- Explicitly keep feedback inaccessible to browser roles, even if grants are
-- accidentally introduced later. service_role continues to access it server-side.
ALTER TABLE public.feedback_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.feedback_reports FROM PUBLIC, anon, authenticated;
CREATE POLICY feedback_reports_deny_client_access
  ON public.feedback_reports
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- Enforce a concurrency-safe daily quota at the database boundary. The function
-- is SECURITY DEFINER only so its count is independent of caller RLS; execution
-- is revoked from all API roles, and its search_path is fixed to empty.
CREATE OR REPLACE FUNCTION public.enforce_feedback_daily_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  utc_midnight timestamptz;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.firebase_uid, 0)
  );

  utc_midnight := pg_catalog.date_trunc(
    'day',
    pg_catalog.now() AT TIME ZONE 'UTC'
  ) AT TIME ZONE 'UTC';

  IF (
    SELECT pg_catalog.count(*)
    FROM public.feedback_reports AS reports
    WHERE reports.firebase_uid = NEW.firebase_uid
      AND reports.created_at >= utc_midnight
  ) >= 10 THEN
    RAISE EXCEPTION 'FEEDBACK_DAILY_LIMIT_EXCEEDED'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_feedback_daily_limit()
  FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS feedback_reports_daily_limit ON public.feedback_reports;
CREATE TRIGGER feedback_reports_daily_limit
  BEFORE INSERT ON public.feedback_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_feedback_daily_limit();
