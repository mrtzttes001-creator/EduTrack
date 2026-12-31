alter table public.shared_library_books
  add column if not exists education_system text not null default 'academic',
  add column if not exists teacher_id text not null default '',
  add column if not exists teacher_name text not null default '';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'shared_library_books_education_system_check'
      and conrelid = 'public.shared_library_books'::regclass
  ) then
    alter table public.shared_library_books
      add constraint shared_library_books_education_system_check
      check (education_system in ('academic', 'vocational_technical'));
  end if;
end
$$;

create index if not exists shared_library_books_student_target_idx
  on public.shared_library_books (published, education_system, grade, subject);

comment on column public.shared_library_books.education_system is
  'Education system this shared book is published for: academic or vocational_technical.';
comment on column public.shared_library_books.teacher_id is
  'Snapshot of the Firestore schoolDirectory teacher identifier at publication time.';
comment on column public.shared_library_books.teacher_name is
  'Snapshot of the selected teacher display name at publication time.';
