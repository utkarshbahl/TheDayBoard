-- Phase 6-8 (2027-01-01): shared content reporting / moderation.
-- One queue for spam/abuse reports from Lost & Found listings, Jam
-- chat messages, and club announcements. NOT applied to production
-- by this change; run manually, then the Report buttons and
-- Admin > Content Reports light up (both already fail honestly
-- while this table is missing).
--
-- Permission model (server-enforced, never UI-only):
--   * signed-in users insert reports as themselves only;
--   * nobody can read their own or others' reports back;
--   * only app_metadata.role = 'admin' can read/update (moderate);
--   * no deletes through the API (audit trail stays).
-- Spam guards: one open report per reporter+target (unique index),
-- length caps, and a trigger capping a reporter at 10 reports/hour.

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  target_kind text not null check (
    target_kind in ('lost-found', 'jam-message', 'club-announcement')
  ),
  target_id text not null check (char_length(trim(target_id)) between 1 and 200),
  target_label text not null check (char_length(trim(target_label)) between 1 and 200),
  reason text not null check (
    reason in ('spam', 'abuse', 'inappropriate', 'wrong-info', 'other')
  ),
  detail text check (detail is null or char_length(detail) <= 500),
  status text not null default 'open' check (
    status in ('open', 'resolved', 'dismissed')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One open report per person per target: repeat taps are a 23505
-- the client turns into "already reported", not queue spam.
create unique index if not exists content_reports_one_open_per_reporter_target
  on public.content_reports (reporter_id, target_kind, target_id)
  where status = 'open';

create index if not exists content_reports_status_created_idx
  on public.content_reports (status, created_at desc);
create index if not exists content_reports_reporter_created_idx
  on public.content_reports (reporter_id, created_at desc);

alter table public.content_reports enable row level security;

drop policy if exists "Signed-in users report as themselves" on public.content_reports;
create policy "Signed-in users report as themselves"
  on public.content_reports
  for insert
  to authenticated
  with check (reporter_id = (select auth.uid()) and status = 'open');

drop policy if exists "Admins read content reports" on public.content_reports;
create policy "Admins read content reports"
  on public.content_reports
  for select
  to authenticated
  using (((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'));

drop policy if exists "Admins moderate content reports" on public.content_reports;
create policy "Admins moderate content reports"
  on public.content_reports
  for update
  to authenticated
  using (((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'))
  with check (((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'));

-- Rate guard + updated_at, enforced in the database so a scripted
-- client cannot flood the moderation queue.
create or replace function public.content_reports_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
begin
  if tg_op = 'INSERT' then
    select count(*) into recent_count
    from public.content_reports
    where reporter_id = new.reporter_id
      and created_at > now() - interval '1 hour';
    if recent_count >= 10 then
      raise exception 'Too many reports. Please wait before reporting again.'
        using errcode = 'P0001';
    end if;
    new.status := 'open';
    new.created_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists content_reports_guard_trigger on public.content_reports;
create trigger content_reports_guard_trigger
  before insert or update on public.content_reports
  for each row execute function public.content_reports_guard();

revoke all on public.content_reports from anon;
grant select, insert, update on public.content_reports to authenticated;
