create table if not exists public.shared_library_books (
  id text primary key,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  subject text not null check (char_length(btrim(subject)) between 1 and 80),
  grade text not null check (char_length(btrim(grade)) between 1 and 40),
  description text not null default '' check (char_length(description) <= 500),
  storage_path text not null unique,
  file_size bigint not null check (file_size between 8 and 52428800),
  content_type text not null default 'application/pdf' check (content_type = 'application/pdf'),
  published boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shared_library_books_storage_path_matches_id
    check (storage_path = 'shared/' || id || '.pdf')
);

create index if not exists shared_library_books_published_subject_grade_idx
  on public.shared_library_books (published, subject, grade, created_at desc);

alter table public.shared_library_books enable row level security;
revoke all privileges on table public.shared_library_books from public, anon, authenticated;
grant all privileges on table public.shared_library_books to service_role;
