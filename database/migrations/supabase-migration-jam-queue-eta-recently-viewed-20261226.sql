-- Jam queue time estimate (v472 BIG) + People recently viewed
-- profiles (v472 SMALL). Queue estimates are worked out on the
-- device from queue order and known song lengths; only counts
-- of rooms where estimates showed and songs covered are
-- recorded, never titles or which room. Recently viewed is an
-- own-only private list: nobody else sees it, the person
-- viewed is never told, blocked people never show, and Admin
-- sees counts only, never who viewed whom. Lifetime counters
-- only ever grow.

insert into public.site_settings (key, value) values
  ('jam_queue_eta_enabled', 'true'),
  ('people_recently_viewed_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_queue_eta_views', 0),
  ('jam_queue_eta_songs', 0),
  ('people_recently_viewed_recorded', 0),
  ('people_recently_viewed_clears', 0)
on conflict (stat_key) do nothing;

-- Count-only: estimates showed in a room, covering p_songs
-- queued songs. Off blocks counting.
create or replace function public.record_jam_queue_eta_view(
  p_songs integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_songs integer := least(greatest(coalesce(p_songs, 0), 0), 10000);
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_eta_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_queue_eta_views');
  perform public.bump_daily_stat('jam_queue_eta_views');
  perform public.bump_lifetime_stat('jam_queue_eta_songs', v_songs);
  perform public.bump_daily_stat('jam_queue_eta_songs', now(), v_songs);
end;
$$;
revoke all on function public.record_jam_queue_eta_view(integer)
  from public, anon;
grant execute on function public.record_jam_queue_eta_view(integer)
  to authenticated;

create or replace function public.admin_jam_queue_eta_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueEtaViews', public.lifetime_stat('jam_queue_eta_views'),
    'jamQueueEtaViewsToday', public.daily_stat('jam_queue_eta_views'),
    'jamQueueEtaSongs', public.lifetime_stat('jam_queue_eta_songs'),
    'jamQueueEtaSongsToday', public.daily_stat('jam_queue_eta_songs'));
end;
$$;
revoke all on function public.admin_jam_queue_eta_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_eta_stats()
  to authenticated;

create table if not exists public.people_recently_viewed (
  viewer_id uuid not null references auth.users (id) on delete cascade,
  viewed_id uuid not null references auth.users (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (viewer_id, viewed_id),
  check (viewer_id <> viewed_id)
);
create index if not exists people_recently_viewed_viewer_idx
  on public.people_recently_viewed (viewer_id, viewed_at desc);
alter table public.people_recently_viewed enable row level security;
revoke all on public.people_recently_viewed
  from public, anon, authenticated;

-- Record one opened profile into the viewer's own list.
-- Discoverable profiles only, never yourself, never someone
-- blocked either way. Off blocks recording.
create or replace function public.record_people_recently_viewed(
  p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_viewed uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'people_recently_viewed_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select p.id into v_viewed from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
     and p.id <> v_me
   limit 1;
  if v_viewed is null then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = v_viewed)
                or (b.blocker_id = v_viewed and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_recently_viewed (viewer_id, viewed_id)
  values (v_me, v_viewed)
  on conflict (viewer_id, viewed_id)
  do update set viewed_at = now();
  perform public.bump_lifetime_stat('people_recently_viewed_recorded');
  perform public.bump_daily_stat('people_recently_viewed_recorded');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_people_recently_viewed(text)
  from public, anon;
grant execute on function public.record_people_recently_viewed(text)
  to authenticated;

-- Own list, newest first. Returned even when recording is off
-- so a saved list can always be seen and cleared. Blocked or
-- no-longer-discoverable profiles never show.
create or replace function public.my_recently_viewed_profiles()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'people_recently_viewed_enabled'
        and value = 'false'),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'username', p.username,
               'displayName', coalesce(
                 nullif(trim(p.display_name), ''), p.username),
               'viewedAt', r.viewed_at)
             order by r.viewed_at desc)
      from public.people_recently_viewed r
      join public.user_profiles p on p.id = r.viewed_id
      where r.viewer_id = v_me
        and p.is_active = true and p.is_discoverable = true
        and not exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me and b.blocked_id = r.viewed_id)
             or (b.blocker_id = r.viewed_id
                 and b.blocked_id = v_me))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_recently_viewed_profiles()
  from public, anon;
grant execute on function public.my_recently_viewed_profiles()
  to authenticated;

-- Clear the whole own list. Always works, even when off;
-- only a real clear of a non-empty list is counted.
create or replace function public.clear_people_recently_viewed()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_recently_viewed where viewer_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('people_recently_viewed_clears');
    perform public.bump_daily_stat('people_recently_viewed_clears');
  end if;
  return jsonb_build_object('ok', true, 'cleared', v_deleted);
end;
$$;
revoke all on function public.clear_people_recently_viewed()
  from public, anon;
grant execute on function public.clear_people_recently_viewed()
  to authenticated;

create or replace function public.admin_people_recently_viewed_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleRecentlyViewedPeopleNow', (select count(distinct viewer_id)
      from public.people_recently_viewed),
    'peopleRecentlyViewedNow', (select count(*)
      from public.people_recently_viewed),
    'peopleRecentlyViewedRecorded',
      public.lifetime_stat('people_recently_viewed_recorded'),
    'peopleRecentlyViewedRecordedToday',
      public.daily_stat('people_recently_viewed_recorded'),
    'peopleRecentlyViewedClears',
      public.lifetime_stat('people_recently_viewed_clears'),
    'peopleRecentlyViewedClearsToday',
      public.daily_stat('people_recently_viewed_clears'));
end;
$$;
revoke all on function public.admin_people_recently_viewed_stats()
  from public, anon;
grant execute on function public.admin_people_recently_viewed_stats()
  to authenticated;
