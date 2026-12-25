-- Clubs interest (v389).
-- A signed-in user can mark "I'm interested" on a club card. Clubs
-- have no database id, so the stable name slug (same slug the share
-- deep link uses, e.g. "lawn-tennis") is the key. Rows are own-only
-- under RLS; the public count comes from club_interest_counts(),
-- which returns per-slug totals plus the caller's own slugs and
-- never exposes who is interested. Un-marking deletes the row; the
-- lifetime total is never decremented.

insert into public.site_settings (key, value) values
  ('clubs_interest_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.club_interests (
  club_slug text not null check (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                                 and char_length(club_slug) <= 60),
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (club_slug, user_id)
);
create index if not exists club_interests_user_idx
  on public.club_interests (user_id, created_at desc);

alter table public.club_interests enable row level security;
grant select, insert, delete on public.club_interests to authenticated;

drop policy if exists "Users view own club interests" on public.club_interests;
create policy "Users view own club interests" on public.club_interests
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users mark club interest" on public.club_interests;
create policy "Users mark club interest" on public.club_interests
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not exists (select 1 from public.site_settings
                    where key = 'clubs_interest_enabled'
                      and value = 'false')
  );

drop policy if exists "Users remove own club interest" on public.club_interests;
create policy "Users remove own club interest" on public.club_interests
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Count each real new interest: IST daily row + lifetime total that
-- is never decremented (un-marking does not reduce it).
create table if not exists public.club_interest_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.club_interest_daily enable row level security;
-- No policies: direct access denied; the trigger below is the route.

create or replace function public.count_club_interest()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.club_interest_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.club_interest_daily.uses + 1;
  perform public.bump_lifetime_stat('club_interests');
  return new;
end;
$$;
drop trigger if exists club_interests_count on public.club_interests;
create trigger club_interests_count
  after insert on public.club_interests
  for each row execute function public.count_club_interest();

-- Live counts for the directory: per-slug totals for everyone,
-- plus the signed-in caller's own marked slugs. No user ids leave.
create or replace function public.club_interest_counts()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return jsonb_build_object(
    'counts', coalesce((
      select jsonb_object_agg(club_slug, total)
      from (select club_slug, count(*) as total
            from public.club_interests
            group by club_slug) grouped), '{}'::jsonb),
    'mine', coalesce((
      select jsonb_agg(club_slug)
      from public.club_interests
      where user_id = (select auth.uid())), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.club_interest_counts() from public;
grant execute on function public.club_interest_counts()
  to anon, authenticated;

create or replace function public.admin_clubs_interest_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsInterestTotal', public.lifetime_stat('club_interests'),
    'clubsInterestToday', coalesce(
      (select uses from public.club_interest_daily where day = ist_today), 0),
    'clubsInterestedNow', (select count(*) from public.club_interests),
    'clubsWithInterest', (select count(distinct club_slug)
                          from public.club_interests)
  );
end;
$$;
revoke all on function public.admin_clubs_interest_stats()
  from public, anon;
grant execute on function public.admin_clubs_interest_stats()
  to authenticated;

notify pgrst, 'reload schema';
