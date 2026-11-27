-- Run this once in Supabase: SQL Editor -> New query -> Run.
-- Public visitors can read course cutoffs; only admins can manage them.

create table if not exists public.course_mark_schemes (
  id uuid primary key default gen_random_uuid(),
  semester smallint not null check (semester between 1 and 8),
  branch text not null check (branch in ('CSE', 'CCE', 'ECE', 'ME')),
  course_code text not null check (length(trim(course_code)) > 0),
  course_name text not null check (length(trim(course_name)) > 0),
  assessments jsonb not null default '[]'::jsonb check (jsonb_typeof(assessments) = 'array'),
  grade_cutoffs jsonb not null default '{}'::jsonb check (jsonb_typeof(grade_cutoffs) = 'object'),
  updated_at timestamptz not null default now(),
  unique (semester, branch, course_code, course_name)
);

alter table public.course_mark_schemes enable row level security;

grant select on public.course_mark_schemes to anon, authenticated;
grant insert, update, delete on public.course_mark_schemes to authenticated;

drop policy if exists "Anyone can view course mark schemes" on public.course_mark_schemes;
create policy "Anyone can view course mark schemes"
on public.course_mark_schemes for select
using (true);

drop policy if exists "Admins can insert course mark schemes" on public.course_mark_schemes;
create policy "Admins can insert course mark schemes"
on public.course_mark_schemes for insert to authenticated
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can update course mark schemes" on public.course_mark_schemes;
create policy "Admins can update course mark schemes"
on public.course_mark_schemes for update to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can delete course mark schemes" on public.course_mark_schemes;
create policy "Admins can delete course mark schemes"
on public.course_mark_schemes for delete to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.set_course_mark_scheme_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists course_mark_schemes_updated_at on public.course_mark_schemes;
create trigger course_mark_schemes_updated_at
before update on public.course_mark_schemes
for each row execute function public.set_course_mark_scheme_updated_at();
