-- People mutual timetable free slots (v476 BIG) + Lost & Found
-- copy listing text (v476 SMALL). Mutual free slots are private:
-- sharing is off until each person turns their own toggle on, a
-- lookup only works when both share, blocked people never work,
-- and only the shared free times are returned -- never subjects,
-- rooms or class times. Admin sees counts only, never who
-- checked whom. The listing copy is clipboard-only on the
-- device; only a count is recorded. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('people_mutual_free_enabled', 'true'),
  ('lost_found_copy_listing_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_mutual_free_turned_on', 0),
  ('people_mutual_free_lookups', 0),
  ('people_mutual_free_slots_shown', 0),
  ('lost_found_listing_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_timetable_sharing (
  user_id uuid primary key references auth.users (id) on delete cascade,
  shared boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.people_timetable_sharing enable row level security;
revoke all on public.people_timetable_sharing
  from public, anon, authenticated;

create or replace function public.people_mutual_free_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('people_mutual_free_enabled', 'timetable_enabled')
      and value = 'false');
$$;
revoke all on function public.people_mutual_free_enabled()
  from public, anon, authenticated;

create or replace function public.my_mutual_free_state()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.people_mutual_free_enabled(),
    'sharing', coalesce((select s.shared
      from public.people_timetable_sharing s where s.user_id = v_me), false),
    'hasClasses', exists (select 1
      from public.personal_timetable_classes c where c.user_id = v_me));
end; $$;
revoke all on function public.my_mutual_free_state() from public, anon;
grant execute on function public.my_mutual_free_state() to authenticated;

-- Own opt-in toggle. Turning off always works; turning on is
-- blocked while the feature is off.
create or replace function public.set_timetable_sharing(p_shared boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if coalesce(p_shared, false)
     and not public.people_mutual_free_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select s.shared into v_was from public.people_timetable_sharing s
   where s.user_id = v_me;
  insert into public.people_timetable_sharing (user_id, shared)
  values (v_me, coalesce(p_shared, false))
  on conflict (user_id) do update
    set shared = excluded.shared, updated_at = now();
  if coalesce(p_shared, false) and not coalesce(v_was, false) then
    perform public.bump_lifetime_stat('people_mutual_free_turned_on');
    perform public.bump_daily_stat('people_mutual_free_turned_on');
  end if;
  return jsonb_build_object('ok', true,
    'sharing', coalesce(p_shared, false));
end; $$;
revoke all on function public.set_timetable_sharing(boolean)
  from public, anon;
grant execute on function public.set_timetable_sharing(boolean)
  to authenticated;

-- Shared free times only: both timetables' busy time is merged
-- inside the function and never returned.
create or replace function public.mutual_free_slots(p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_other uuid;
  v_username text;
  v_window_start constant time := time '08:00';
  v_window_end constant time := time '18:00';
  v_min_minutes constant integer := 30;
  v_slots jsonb := '[]'::jsonb;
  v_day integer;
  v_cursor time;
  r record;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_mutual_free_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select p.id, p.username into v_other, v_username
    from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
     and p.id <> v_me
   limit 1;
  if v_other is null or exists (select 1 from public.user_blocks b
      where (b.blocker_id = v_me and b.blocked_id = v_other)
         or (b.blocker_id = v_other and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  if not coalesce((select s.shared from public.people_timetable_sharing s
                    where s.user_id = v_me), false)
     or not coalesce((select s.shared from public.people_timetable_sharing s
                    where s.user_id = v_other), false) then
    return jsonb_build_object('ok', false, 'found', true,
      'sharing', false, 'username', v_username);
  end if;
  for v_day in 0..6 loop
    v_cursor := v_window_start;
    for r in
      select greatest(c.starts_at, v_window_start) as busy_start,
             least(coalesce(c.ends_at, c.starts_at + interval '60 minutes'),
                   v_window_end) as busy_end
        from public.personal_timetable_classes c
       where c.user_id in (v_me, v_other) and c.weekday = v_day
         and c.starts_at < v_window_end
         and coalesce(c.ends_at, c.starts_at + interval '60 minutes')
             > v_window_start
       order by busy_start, busy_end
    loop
      if r.busy_start > v_cursor
         and extract(epoch from (r.busy_start - v_cursor)) / 60
             >= v_min_minutes then
        v_slots := v_slots || jsonb_build_object(
          'weekday', v_day,
          'startsAt', to_char(v_cursor, 'HH24:MI'),
          'endsAt', to_char(r.busy_start, 'HH24:MI'),
          'minutes', (extract(epoch from (r.busy_start - v_cursor)) / 60)::int);
      end if;
      if r.busy_end > v_cursor then v_cursor := r.busy_end; end if;
    end loop;
    if v_window_end > v_cursor
       and extract(epoch from (v_window_end - v_cursor)) / 60
           >= v_min_minutes then
      v_slots := v_slots || jsonb_build_object(
        'weekday', v_day,
        'startsAt', to_char(v_cursor, 'HH24:MI'),
        'endsAt', to_char(v_window_end, 'HH24:MI'),
        'minutes', (extract(epoch from (v_window_end - v_cursor)) / 60)::int);
    end if;
  end loop;
  perform public.bump_lifetime_stat('people_mutual_free_lookups');
  perform public.bump_daily_stat('people_mutual_free_lookups');
  perform public.bump_lifetime_stat('people_mutual_free_slots_shown',
    jsonb_array_length(v_slots));
  return jsonb_build_object('ok', true, 'found', true, 'sharing', true,
    'username', v_username, 'slots', v_slots,
    'windowStart', to_char(v_window_start, 'HH24:MI'),
    'windowEnd', to_char(v_window_end, 'HH24:MI'),
    'minMinutes', v_min_minutes);
end; $$;
revoke all on function public.mutual_free_slots(text) from public, anon;
grant execute on function public.mutual_free_slots(text) to authenticated;

create or replace function public.admin_people_mutual_free_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMutualFreeSharingNow', (select count(*)
      from public.people_timetable_sharing s where s.shared),
    'peopleMutualFreeTurnedOn',
      public.lifetime_stat('people_mutual_free_turned_on'),
    'peopleMutualFreeLookups',
      public.lifetime_stat('people_mutual_free_lookups'),
    'peopleMutualFreeLookupsToday',
      public.daily_stat('people_mutual_free_lookups'),
    'peopleMutualFreeSlotsShown',
      public.lifetime_stat('people_mutual_free_slots_shown'));
end; $$;
revoke all on function public.admin_people_mutual_free_stats()
  from public, anon;
grant execute on function public.admin_people_mutual_free_stats()
  to authenticated;

-- Count-only: a listing's text was copied. Off blocks counting.
create or replace function public.record_lost_found_copy_listing()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'lost_found_copy_listing_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('lost_found_listing_copies');
  perform public.bump_daily_stat('lost_found_listing_copies');
end; $$;
revoke all on function public.record_lost_found_copy_listing() from public;
grant execute on function public.record_lost_found_copy_listing()
  to anon, authenticated;

create or replace function public.admin_lost_found_copy_listing_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundListingCopies',
      public.lifetime_stat('lost_found_listing_copies'),
    'lostFoundListingCopiesToday',
      public.daily_stat('lost_found_listing_copies'));
end; $$;
revoke all on function public.admin_lost_found_copy_listing_stats()
  from public, anon;
grant execute on function public.admin_lost_found_copy_listing_stats()
  to authenticated;
