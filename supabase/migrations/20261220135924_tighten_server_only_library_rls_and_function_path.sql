-- Tighten the function execution context and make the deny-by-default
-- policies explicit for server-only tables. The Edge Function uses service_role.
ALTER FUNCTION public.consume_student_library_api_limit(text, date, integer)
  SET search_path = '';

CREATE POLICY student_library_api_usage_deny_client_access
  ON public.student_library_api_usage
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

CREATE POLICY shared_library_books_deny_client_access
  ON public.shared_library_books
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);
