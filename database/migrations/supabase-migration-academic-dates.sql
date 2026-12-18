-- Shared academic dates, managed from Admin and shown in Academics + Dates.
create table if not exists public.academic_dates (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  starts_on date not null,
  ends_on date,
  date_type text not null default 'holiday'
    check (date_type in ('holiday', 'break', 'exam', 'registration', 'academic', 'other')),
  details text,
  source_url text,
  is_tentative boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_dates_valid_range check (ends_on is null or ends_on >= starts_on)
);

alter table public.academic_dates
  add column if not exists is_tentative boolean not null default false;

create index if not exists academic_dates_starts_on_idx on public.academic_dates (starts_on);
create unique index if not exists academic_dates_title_starts_on_unique_idx on public.academic_dates (lower(title), starts_on);
alter table public.academic_dates enable row level security;

drop policy if exists "Academic dates are publicly readable" on public.academic_dates;
create policy "Academic dates are publicly readable"
on public.academic_dates for select to anon, authenticated using (true);

drop policy if exists "Admins manage academic dates" on public.academic_dates;
create policy "Admins manage academic dates"
on public.academic_dates for all to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

grant select on public.academic_dates to anon, authenticated;
grant insert, update, delete on public.academic_dates to authenticated;

create or replace function public.set_academic_dates_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists academic_dates_updated_at on public.academic_dates;
create trigger academic_dates_updated_at before update on public.academic_dates
for each row execute function public.set_academic_dates_updated_at();

insert into public.academic_dates (title, starts_on, date_type, details, is_tentative)
values
  ('Makar Sankranti', '2026-01-14', 'holiday', null, false),
  ('Republic Day', '2026-01-26', 'holiday', null, false),
  ('Holi', '2026-03-04', 'holiday', null, false),
  ('Id-Ul-Fitr', '2026-03-21', 'holiday', 'Subject to appearance of moon', false),
  ('Ram Navami', '2026-03-26', 'holiday', null, false),
  ('Mahavir Jayanti', '2026-03-31', 'holiday', null, false),
  ('Good Friday', '2026-04-03', 'holiday', null, false),
  ('Ambedkar Jayanti', '2026-04-14', 'holiday', null, false),
  ('Buddha Purnima', '2026-05-01', 'holiday', null, false),
  ('Id-Ul-Zuha', '2026-05-27', 'holiday', 'Subject to appearance of moon', false),
  ('Muharram', '2026-06-26', 'holiday', 'Subject to appearance of moon', false),
  ('Independence Day', '2026-08-15', 'holiday', null, false),
  ('Milad-Un-Nabi / Id-E-Milad', '2026-08-26', 'holiday', 'Subject to appearance of moon', false),
  ('Raksha Bandhan', '2026-08-28', 'holiday', null, false),
  ('Krishna Janmashtami', '2026-09-04', 'holiday', null, false),
  ('Gandhi Jayanti', '2026-10-02', 'holiday', null, false),
  ('Dussehra', '2026-10-20', 'holiday', null, false),
  ('Diwali', '2026-11-08', 'holiday', null, false),
  ('Govardhan Puja', '2026-11-09', 'holiday', null, false),
  ('Guru Nanak Jayanti', '2026-11-24', 'holiday', null, false),
  ('Christmas', '2026-12-25', 'holiday', null, false),
  ('Makar Sankranti', '2027-01-14', 'holiday', null, true),
  ('Republic Day', '2027-01-26', 'holiday', null, true),
  ('Id-Ul-Fitr', '2027-03-10', 'holiday', 'Tentative lunar date; subject to official confirmation.', true),
  ('Holi', '2027-03-23', 'holiday', null, true),
  ('Good Friday', '2027-03-26', 'holiday', null, true),
  ('Ambedkar Jayanti', '2027-04-14', 'holiday', null, true),
  ('Ram Navami', '2027-04-15', 'holiday', null, true),
  ('Mahavir Jayanti', '2027-04-19', 'holiday', null, true),
  ('Id-Ul-Zuha', '2027-05-17', 'holiday', 'Tentative lunar date; subject to official confirmation.', true),
  ('Buddha Purnima', '2027-05-20', 'holiday', null, true),
  ('Muharram', '2027-06-16', 'holiday', 'Tentative lunar date; subject to official confirmation.', true),
  ('Independence Day', '2027-08-15', 'holiday', null, true),
  ('Milad-Un-Nabi / Id-E-Milad', '2027-08-15', 'holiday', 'Tentative lunar date; subject to official confirmation.', true),
  ('Raksha Bandhan', '2027-08-17', 'holiday', null, true),
  ('Krishna Janmashtami', '2027-08-25', 'holiday', null, true),
  ('Gandhi Jayanti', '2027-10-02', 'holiday', null, true),
  ('Dussehra', '2027-10-09', 'holiday', null, true),
  ('Diwali', '2027-10-29', 'holiday', null, true),
  ('Govardhan Puja', '2027-10-30', 'holiday', null, true),
  ('Guru Nanak Jayanti', '2027-11-14', 'holiday', null, true),
  ('Christmas', '2027-12-25', 'holiday', null, true)
on conflict (lower(title), starts_on) do nothing;

notify pgrst, 'reload schema';
