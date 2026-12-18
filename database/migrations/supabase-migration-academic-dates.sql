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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_dates_valid_range check (ends_on is null or ends_on >= starts_on)
);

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

insert into public.academic_dates (title, starts_on, date_type, details)
values
  ('Makar Sankranti', '2026-01-14', 'holiday', null),
  ('Republic Day', '2026-01-26', 'holiday', null),
  ('Holi', '2026-03-04', 'holiday', null),
  ('Id-Ul-Fitr', '2026-03-21', 'holiday', 'Subject to appearance of moon'),
  ('Ram Navami', '2026-03-26', 'holiday', null),
  ('Mahavir Jayanti', '2026-03-31', 'holiday', null),
  ('Good Friday', '2026-04-03', 'holiday', null),
  ('Ambedkar Jayanti', '2026-04-14', 'holiday', null),
  ('Buddha Purnima', '2026-05-01', 'holiday', null),
  ('Id-Ul-Zuha', '2026-05-27', 'holiday', 'Subject to appearance of moon'),
  ('Muharram', '2026-06-26', 'holiday', 'Subject to appearance of moon'),
  ('Independence Day', '2026-08-15', 'holiday', null),
  ('Milad-Un-Nabi / Id-E-Milad', '2026-08-26', 'holiday', 'Subject to appearance of moon'),
  ('Raksha Bandhan', '2026-08-28', 'holiday', null),
  ('Krishna Janmashtami', '2026-09-04', 'holiday', null),
  ('Gandhi Jayanti', '2026-10-02', 'holiday', null),
  ('Dussehra', '2026-10-20', 'holiday', null),
  ('Diwali', '2026-11-08', 'holiday', null),
  ('Govardhan Puja', '2026-11-09', 'holiday', null),
  ('Guru Nanak Jayanti', '2026-11-24', 'holiday', null),
  ('Christmas', '2026-12-25', 'holiday', null),
  ('Makar Sankranti', '2027-01-14', 'holiday', null),
  ('Republic Day', '2027-01-26', 'holiday', null),
  ('Id-Ul-Fitr', '2027-03-10', 'holiday', null),
  ('Holi', '2027-03-23', 'holiday', null),
  ('Good Friday', '2027-03-26', 'holiday', null),
  ('Ambedkar Jayanti', '2027-04-14', 'holiday', null),
  ('Ram Navami', '2027-04-15', 'holiday', null),
  ('Mahavir Jayanti', '2027-04-19', 'holiday', null),
  ('Id-Ul-Zuha', '2027-05-17', 'holiday', null),
  ('Buddha Purnima', '2027-05-20', 'holiday', null),
  ('Muharram', '2027-06-16', 'holiday', null),
  ('Independence Day', '2027-08-15', 'holiday', null),
  ('Milad-Un-Nabi / Id-E-Milad', '2027-08-15', 'holiday', null),
  ('Raksha Bandhan', '2027-08-17', 'holiday', null),
  ('Krishna Janmashtami', '2027-08-25', 'holiday', null),
  ('Gandhi Jayanti', '2027-10-02', 'holiday', null),
  ('Dussehra', '2027-10-09', 'holiday', null),
  ('Diwali', '2027-10-29', 'holiday', null),
  ('Govardhan Puja', '2027-10-30', 'holiday', null),
  ('Guru Nanak Jayanti', '2027-11-14', 'holiday', null),
  ('Christmas', '2027-12-25', 'holiday', null)
on conflict (lower(title), starts_on) do nothing;

notify pgrst, 'reload schema';
