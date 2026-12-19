-- Standalone student notes are stored with rating = 0 and category = 'other'.
-- Regular feedback and bug reports still require a 1-5 star rating.
ALTER TABLE public.feedback_reports
  DROP CONSTRAINT IF EXISTS feedback_reports_rating_check;

ALTER TABLE public.feedback_reports
  ADD CONSTRAINT feedback_reports_rating_check
  CHECK (
    (rating BETWEEN 1 AND 5)
    OR (rating = 0 AND category = 'other')
  );
