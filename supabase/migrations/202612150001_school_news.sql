-- Official education news: only allowlisted ministry and Petra sources.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create table if not exists public.school_news (
  id uuid primary key default gen_random_uuid(),
  source_key text not null check (source_key in ('moehrd', 'moehrd_directorates', 'petra_education')),
  source_name text not null check (char_length(source_name) between 2 and 120),
  source_page_url text not null check (source_page_url ~ '^https://(moehrd\.gov\.jo|petra\.gov\.jo)/'),
  article_url text not null unique check (article_url ~ '^https://(moehrd\.gov\.jo|petra\.gov\.jo)/'),
  title text not null check (char_length(title) between 5 and 240),
  excerpt text not null default '' check (char_length(excerpt) <= 500),
  published_at timestamptz not null,
  published_precision text not null default 'minute' check (published_precision in ('date', 'minute', 'second')),
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint school_news_exact_24h check (expires_at = published_at + interval '24 hours')
);

create index if not exists school_news_active_published_idx
  on public.school_news (expires_at, published_at desc);

create index if not exists school_news_source_published_idx
  on public.school_news (source_key, published_at desc);

create table if not exists public.school_news_reads (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.school_news(id) on delete cascade,
  firebase_uid text not null check (char_length(firebase_uid) between 1 and 128),
  read_at timestamptz,
  dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (news_id, firebase_uid)
);

create index if not exists school_news_reads_user_idx
  on public.school_news_reads (firebase_uid, dismissed_at);

alter table public.school_news enable row level security;
alter table public.school_news_reads enable row level security;

revoke all on table public.school_news from anon, authenticated;
revoke all on table public.school_news_reads from anon, authenticated;
grant all on table public.school_news to service_role;
grant all on table public.school_news_reads to service_role;

create or replace function public.verify_school_news_ingest_token(p_token text)
returns boolean
language sql
security definer
set search_path = ''
as $function$
  select
    p_token is not null
    and char_length(p_token) >= 32
    and exists (
      select 1
      from vault.decrypted_secrets
      where name = 'edutrack_school_news_ingest_token'
        and decrypted_secret = p_token
    );
$function$;

revoke all on function public.verify_school_news_ingest_token(text) from public, anon, authenticated;
grant execute on function public.verify_school_news_ingest_token(text) to service_role;

do $secrets$
begin
  if not exists (select 1 from vault.secrets where name = 'edutrack_school_news_project_url') then
    perform vault.create_secret(
      'https://rrryzffoarcplzoczgqo.supabase.co',
      'edutrack_school_news_project_url',
      'EduTrack official school news Edge Function URL'
    );
  end if;

  if not exists (select 1 from vault.secrets where name = 'edutrack_school_news_publishable_key') then
    perform vault.create_secret(
      'sb_publishable_ecG4q7khpj5-nl2Lq7SWpg_Se-I8DHX',
      'edutrack_school_news_publishable_key',
      'Publishable API key used only by the scheduled official-news worker'
    );
  end if;

  if not exists (select 1 from vault.secrets where name = 'edutrack_school_news_ingest_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(48), 'hex'),
      'edutrack_school_news_ingest_token',
      'Private token used only by the scheduled EduTrack school-news ingestion job'
    );
  end if;
end;
$secrets$;

do $schedule$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
  from cron.job
  where jobname = 'edutrack-school-news-every-minute';

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'edutrack-school-news-every-minute',
    '* * * * *',
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'edutrack_school_news_project_url')
          || '/functions/v1/school-news',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'edutrack_school_news_publishable_key'),
          'x-edutrack-ingest-token', (select decrypted_secret from vault.decrypted_secrets where name = 'edutrack_school_news_ingest_token')
        ),
        body := '{"action":"ingest"}'::jsonb,
        timeout_milliseconds := 20000
      ) as request_id;
    $job$
  );
end;
$schedule$;
