-- Run this once in Supabase: SQL Editor -> New query -> Run.
-- Public visitors can read course cutoffs; only admins can manage them.

create table if not exists public.course_mark_schemes (
  id uuid primary key default gen_random_uuid(),
  semester smallint not null check (semester between 1 and 8),
  course_code text not null check (length(trim(course_code)) > 0),
  course_name text not null check (length(trim(course_name)) > 0),
  assessments jsonb not null default '[]'::jsonb check (jsonb_typeof(assessments) = 'array'),
  grade_cutoffs jsonb not null default '{}'::jsonb check (jsonb_typeof(grade_cutoffs) = 'object'),
  updated_at timestamptz not null default now()
);

-- Upgrade the earlier branch-specific schema. Identical setups are consolidated;
-- conflicting setups stop the migration so they can be reconciled deliberately.
do $$
begin
  if exists (
    select 1
    from public.course_mark_schemes a
    join public.course_mark_schemes b
      on a.semester = b.semester
      and a.course_code = b.course_code
      and a.course_name = b.course_name
      and a.id < b.id
    where a.assessments is distinct from b.assessments
       or a.grade_cutoffs is distinct from b.grade_cutoffs
  ) then
    raise exception 'Conflicting branch-specific course mark schemes exist. Reconcile assessments and cutoffs for each duplicate course, then rerun this migration.';
  end if;
end;
$$;

delete from public.course_mark_schemes a
using public.course_mark_schemes b
where a.semester = b.semester
  and a.course_code = b.course_code
  and a.course_name = b.course_name
  and (a.updated_at < b.updated_at or (a.updated_at = b.updated_at and a.id < b.id));

alter table public.course_mark_schemes
  drop column if exists branch;

create unique index if not exists course_mark_schemes_course_identity_idx
  on public.course_mark_schemes (semester, course_code, course_name);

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
