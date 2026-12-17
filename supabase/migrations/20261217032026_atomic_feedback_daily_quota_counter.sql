-- Replace snapshot-count rate limiting with a transactional per-user/day counter.
-- The unique-key UPSERT serializes concurrent inserts at the row level and
-- evaluates the quota against the latest committed counter value.
CREATE TABLE IF NOT EXISTS internal.feedback_daily_quotas (
  firebase_uid text NOT NULL,
  quota_day date NOT NULL,
  submission_count integer NOT NULL CHECK (submission_count BETWEEN 1 AND 10),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (firebase_uid, quota_day)
);

ALTER TABLE internal.feedback_daily_quotas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.feedback_daily_quotas
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_feedback_daily_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_quota_day date;
  v_count integer;
BEGIN
  v_quota_day := (pg_catalog.now() AT TIME ZONE 'UTC')::date;

  INSERT INTO internal.feedback_daily_quotas (
    firebase_uid, quota_day, submission_count
  )
  VALUES (NEW.firebase_uid, v_quota_day, 1)
  ON CONFLICT (firebase_uid, quota_day)
  DO UPDATE
    SET submission_count = internal.feedback_daily_quotas.submission_count + 1,
        updated_at = pg_catalog.now()
    WHERE internal.feedback_daily_quotas.submission_count < 10
  RETURNING submission_count INTO v_count;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FEEDBACK_DAILY_LIMIT_EXCEEDED'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_feedback_daily_limit()
  FROM PUBLIC, anon, authenticated, service_role;
