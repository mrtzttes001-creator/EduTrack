-- Make the quota table's deny-by-default stance explicit for API roles.
CREATE POLICY feedback_daily_quotas_deny_api_access
  ON internal.feedback_daily_quotas
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated, service_role
  USING (false)
  WITH CHECK (false);
