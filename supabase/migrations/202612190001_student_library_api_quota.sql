create table if not exists public.student_library_api_usage (
  firebase_uid text not null,
  utc_day date not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (firebase_uid, utc_day)
);

alter table public.student_library_api_usage enable row level security;
revoke all privileges on table public.student_library_api_usage from public, anon, authenticated;
grant all privileges on table public.student_library_api_usage to service_role;

create or replace function public.consume_student_library_api_limit(
  p_firebase_uid text,
  p_utc_day date,
  p_daily_limit integer default 300
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  updated_count integer;
begin
  if p_firebase_uid is null
     or length(p_firebase_uid) < 1
     or length(p_firebase_uid) > 128
     or p_daily_limit < 1
     or p_daily_limit > 1000 then
    return false;
  end if;

  insert into public.student_library_api_usage (firebase_uid, utc_day, request_count)
  values (p_firebase_uid, p_utc_day, 1)
  on conflict (firebase_uid, utc_day)
  do update
    set request_count = public.student_library_api_usage.request_count + 1
    where public.student_library_api_usage.request_count < p_daily_limit
  returning request_count into updated_count;

  return updated_count is not null;
end;
$$;

revoke all privileges on function public.consume_student_library_api_limit(text, date, integer) from public, anon, authenticated;
grant execute on function public.consume_student_library_api_limit(text, date, integer) to service_role;
