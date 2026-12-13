create extension if not exists pgcrypto;

create table if not exists public.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text not null,
  student_name text not null default 'طالب',
  category text not null check (category in ('bug', 'suggestion', 'experience', 'other')),
  rating smallint not null check (rating between 1 and 5),
  title text not null check (char_length(title) between 3 and 100),
  details text not null check (char_length(details) between 10 and 2000),
  status text not null default 'new' check (status in ('new', 'in-progress', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create index if not exists feedback_reports_created_at_idx
  on public.feedback_reports (created_at desc);

create index if not exists feedback_reports_firebase_uid_idx
  on public.feedback_reports (firebase_uid);

alter table public.feedback_reports enable row level security;

-- All reads and writes go through the Edge Function after Firebase ID-token
-- verification. No browser client receives direct table access.
revoke all on table public.feedback_reports from anon, authenticated;
