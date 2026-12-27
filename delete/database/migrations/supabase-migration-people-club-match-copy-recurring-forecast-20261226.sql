-- People mutual club match (v517 BIG) + Split copy recurring
-- forecast (v517 SMALL). Club match is opt-in and mutual: a
-- person only sees people who also opted in and marked at
-- least one of the same clubs I'm interested, ranked by
-- shared clubs, showing only @username and the shared clubs;
-- blocked people never appear either way and no counts are
-- public. Admin sees counts only, never clubs or matches.
-- Copying a recurring forecast is clipboard-only on the
-- device; only a count of real copies and due items in them
-- is recorded, never titles, people or amounts. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('people_club_match_enabled', 'true'),
  ('split_recurring_forecast_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_club_match_turned_on', 0),
  ('split_recurring_forecast_copies', 0),
  ('split_recurring_forecast_copy_items', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_club_match_optins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  opt_in boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.people_club_match_optins enable row level security;
revoke all on public.people_club_match_optins
  from public, anon, authenticated;

create or replace function public.people_club_match_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('people_club_match_enabled',
                  'clubs_interest_enabled')
      and value = 'false');
$$;
revoke all on function public.people_club_match_enabled()
  from public, anon, authenticated;

-- Own state plus mutual matches. Matches only when the
-- feature is on, the caller opted in with interested clubs,
-- and the other person also opted in, is discoverable, shares
-- a club and is not blocked either way.
create or replace function public.my_club_match()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_clubs jsonb := '[]'::jsonb;
  v_opt_in boolean := false;
  v_enabled boolean := public.people_club_match_enabled();
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select coalesce(jsonb_agg(i.club_slug order by i.club_slug),
           '[]'::jsonb)
    into v_clubs
    from public.club_interests i where i.user_id = v_me;
  select o.opt_in into v_opt_in
    from public.people_club_match_optins o where o.user_id = v_me;
  v_opt_in := coalesce(v_opt_in, false);
  if v_enabled and v_opt_in and jsonb_array_length(v_clubs) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', m.user_id, 'username', m.username,
             'sharedClubs', m.shared)
             order by m.shared_count desc, lower(m.username)),
           '[]'::jsonb)
      into v_matches
      from (
        select p.id as user_id, p.username,
          (select jsonb_agg(mine.club_slug order by mine.club_slug)
             from public.club_interests mine
             join public.club_interests theirs
               on theirs.club_slug = mine.club_slug
              and theirs.user_id = o.user_id
            where mine.user_id = v_me) as shared,
          (select count(*)
             from public.club_interests mine
             join public.club_interests theirs
               on theirs.club_slug = mine.club_slug
              and theirs.user_id = o.user_id
            where mine.user_id = v_me) as shared_count
          from public.people_club_match_optins o
          join public.user_profiles p on p.id = o.user_id
         where o.user_id <> v_me and o.opt_in
           and p.is_active = true and p.is_discoverable = true
           and p.username is not null
           and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = o.user_id)
                or (b.blocker_id = o.user_id and b.blocked_id = v_me))
      ) m
     where m.shared_count > 0;
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'clubs', v_clubs, 'matches', v_matches);
end; $$;
revoke all on function public.my_club_match() from public, anon;
grant execute on function public.my_club_match() to authenticated;

-- Save own opt-in. Turning it off always works; turning it
-- on needs the feature on and an interested club.
create or replace function public.set_club_match(p_opt_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opt_in boolean := coalesce(p_opt_in, false);
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_opt_in and not public.people_club_match_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false); end if;
  if v_opt_in and not exists (select 1 from public.club_interests
                              where user_id = v_me) then
    return jsonb_build_object('ok', false, 'needClubs', true); end if;
  select o.opt_in into v_was
    from public.people_club_match_optins o where o.user_id = v_me;
  insert into public.people_club_match_optins (user_id, opt_in)
  values (v_me, v_opt_in)
  on conflict (user_id) do update
    set opt_in = excluded.opt_in, updated_at = now();
  if v_opt_in and not coalesce(v_was, false) then
    perform public.bump_lifetime_stat('people_club_match_turned_on');
    perform public.bump_daily_stat('people_club_match_turned_on');
  end if;
  return public.my_club_match() || jsonb_build_object('ok', true);
end; $$;
revoke all on function public.set_club_match(boolean)
  from public, anon;
grant execute on function public.set_club_match(boolean)
  to authenticated;

create or replace function public.admin_people_club_match_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleClubMatchOptInNow', (select count(*)
      from public.people_club_match_optins o where o.opt_in),
    'peopleClubMatchReadyNow', (select count(*)
      from public.people_club_match_optins o
      where o.opt_in and exists (select 1
        from public.club_interests i where i.user_id = o.user_id)),
    'peopleClubMatchTurnedOn',
      public.lifetime_stat('people_club_match_turned_on'),
    'peopleClubMatchTurnedOnToday',
      public.daily_stat('people_club_match_turned_on'));
end; $$;
revoke all on function public.admin_people_club_match_stats()
  from public, anon;
grant execute on function public.admin_people_club_match_stats()
  to authenticated;

-- Copy recurring forecast: count only, never titles, people
-- or amounts. Needs the copy and forecast features on, a real
-- recurring template the caller takes part in, and items > 0.
create or replace function public.record_split_recurring_forecast_copy(
  p_items int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_items int := greatest(0, least(coalesce(p_items, 0), 500));
begin
  if v_me is null or v_items = 0 then return; end if;
  if not public.split_recurring_forecast_enabled()
     or exists (select 1 from public.site_settings
                where key = 'split_recurring_forecast_copy_enabled'
                  and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.split_recurring_templates t
                 where t.owner = v_me
                    or v_me = any (t.participant_ids)) then
    return;
  end if;
  perform public.bump_lifetime_stat('split_recurring_forecast_copies');
  perform public.bump_daily_stat('split_recurring_forecast_copies');
  perform public.bump_lifetime_stat(
    'split_recurring_forecast_copy_items', v_items);
end;
$$;
revoke all on function
  public.record_split_recurring_forecast_copy(int)
  from public, anon;
grant execute on function
  public.record_split_recurring_forecast_copy(int)
  to authenticated;

create or replace function public.admin_split_recurring_forecast_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitRecurringForecastCopies',
      public.lifetime_stat('split_recurring_forecast_copies'),
    'splitRecurringForecastCopiesToday',
      public.daily_stat('split_recurring_forecast_copies'),
    'splitRecurringForecastCopyItems',
      public.lifetime_stat('split_recurring_forecast_copy_items'));
end; $$;
revoke all on function
  public.admin_split_recurring_forecast_copy_stats()
  from public, anon;
grant execute on function
  public.admin_split_recurring_forecast_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
