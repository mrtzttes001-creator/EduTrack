-- The official-news collector now runs from GitHub Actions because
-- the Supabase Edge Runtime cannot reliably reach the ministry/Petra origins.
-- Remove the legacy minute job that called the failing in-function scraper.
do $$
declare
  job_id bigint;
begin
  for job_id in
    select jobid from cron.job
    where jobname = 'edutrack-school-news-every-minute'
  loop
    perform cron.unschedule(job_id);
  end loop;
end
$$;
