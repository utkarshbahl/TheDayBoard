-- Bus personal commute diary (v530 BIG) + Coding copy practice
-- plan (v530 SMALL). The diary is own-only and private: log
-- your own bus trips (route, date, departure time), quick picks
-- from your saved/journey history, usual-trip quick log, weekly
-- summary (trips this week, usual departure, most-used route
-- and stop), edit/delete your own entries. Nobody else sees a
-- diary; Admin sees counts only, never routes, stops or times.
-- Copy practice plan is clipboard-only on the device; only
-- counts of copies and topics in them are recorded (clamped to
-- the caller's real plan rows this week), never topics or
-- numbers. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('bus_commute_diary_enabled', 'true'),
  ('coding_practice_plan_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_commute_diary_logged', 0),
  ('bus_commute_diary_quick_logged', 0),
  ('bus_commute_diary_edits', 0),
  ('bus_commute_diary_deletes', 0),
  ('bus_commute_diary_views', 0),
  ('coding_practice_plan_copies', 0),
  ('coding_practice_plan_copy_topics', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_commute_diary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  from_stop text not null check (char_length(from_stop) between 1 and 80),
  to_stop text not null check (char_length(to_stop) between 1 and 80),
  trip_date date not null,
  trip_time time not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_stop <> to_stop)
);
create index if not exists bus_commute_diary_user_idx
  on public.bus_commute_diary (user_id, trip_date desc, trip_time desc);
alter table public.bus_commute_diary enable row level security;
revoke all on public.bus_commute_diary
  from public, anon, authenticated;

-- Own diary, newest trip first, with own weekly summary,
-- usual trip and route suggestions from own journey history
-- and diary. Off returns enabled=false and no entries.
-- p_count_view counts one view per visit (client-flagged).
create or replace function public.my_bus_commute_diary(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'bus_commute_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null, 'usual', null,
      'suggestions', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('bus_commute_diary_views');
    perform public.bump_daily_stat('bus_commute_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*) from public.bus_commute_diary
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'from', e.from_stop, 'to', e.to_stop,
               'date', e.trip_date,
               'time', to_char(e.trip_time, 'HH24:MI'))
             order by e.trip_date desc, e.trip_time desc,
                      e.created_at desc)
      from (select * from public.bus_commute_diary
            where user_id = v_me
            order by trip_date desc, trip_time desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'weekTrips', (select count(*) from public.bus_commute_diary
                    where user_id = v_me
                      and trip_date between v_week and v_week + 6),
      'total', (select count(*) from public.bus_commute_diary
                where user_id = v_me),
      'usualTime', (select to_char(trip_time, 'HH24:MI')
                    from public.bus_commute_diary
                    where user_id = v_me
                    group by trip_time
                    order by count(*) desc, max(trip_date) desc
                    limit 1),
      'mostFrom', (select from_stop from public.bus_commute_diary
                   where user_id = v_me
                   group by from_stop, to_stop
                   order by count(*) desc, max(trip_date) desc
                   limit 1),
      'mostTo', (select to_stop from public.bus_commute_diary
                 where user_id = v_me
                 group by from_stop, to_stop
                 order by count(*) desc, max(trip_date) desc
                 limit 1),
      'mostRouteCount', coalesce((
        select count(*) from public.bus_commute_diary
        where user_id = v_me
        group by from_stop, to_stop
        order by count(*) desc, max(trip_date) desc limit 1), 0),
      'mostStop', (select stop from (
                     select from_stop as stop
                     from public.bus_commute_diary where user_id = v_me
                     union all
                     select to_stop from public.bus_commute_diary
                     where user_id = v_me) stops
                   group by stop order by count(*) desc, stop
                   limit 1),
      'mostStopCount', coalesce((
        select count(*) from (
          select from_stop as stop from public.bus_commute_diary
          where user_id = v_me
          union all
          select to_stop from public.bus_commute_diary
          where user_id = v_me) stops
        group by stop order by count(*) desc limit 1), 0)),
    'usual', (
      select jsonb_build_object('from', from_stop, 'to', to_stop,
               'time', to_char(usual_time, 'HH24:MI'),
               'count', route_count)
      from (
        select d.from_stop, d.to_stop, count(*) as route_count,
               (select trip_time from public.bus_commute_diary t
                where t.user_id = v_me
                  and t.from_stop = d.from_stop
                  and t.to_stop = d.to_stop
                group by trip_time
                order by count(*) desc, max(trip_date) desc
                limit 1) as usual_time,
               max(d.trip_date) as latest
        from public.bus_commute_diary d
        where d.user_id = v_me
        group by d.from_stop, d.to_stop
        order by count(*) desc, max(d.trip_date) desc
        limit 1) u),
    'suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', s.from_stop, 'to', s.to_stop)
             order by s.latest desc)
      from (
        select from_stop, to_stop, max(latest) as latest
        from (
          select from_stop, to_stop, created_at as latest
          from public.bus_journey_history where user_id = v_me
          union all
          select from_stop, to_stop, created_at
          from public.bus_commute_diary where user_id = v_me
        ) all_routes
        group by from_stop, to_stop
        order by max(latest) desc
        limit 12) s),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_commute_diary(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_bus_commute_diary(integer, integer, boolean)
  to authenticated;

-- Log a new own trip, or edit an own entry when p_id is given.
-- p_quick marks the usual-trip quick log. Off blocks saving.
create or replace function public.save_bus_commute_diary(
  p_id uuid default null, p_from text default '',
  p_to text default '', p_date date default null,
  p_time time default null, p_quick boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_from text := trim(coalesce(p_from, ''));
  v_to text := trim(coalesce(p_to, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'bus_commute_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_from) not between 1 and 80
     or char_length(v_to) not between 1 and 80
     or v_from = v_to or p_date is null or p_time is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.bus_commute_diary
    set from_stop = v_from, to_stop = v_to, trip_date = p_date,
        trip_time = p_time, updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('bus_commute_diary_edits');
    perform public.bump_daily_stat('bus_commute_diary_edits');
    return jsonb_build_object('ok', true, 'id', v_id, 'edited', true);
  end if;
  insert into public.bus_commute_diary
    (user_id, from_stop, to_stop, trip_date, trip_time)
  values (v_me, v_from, v_to, p_date, p_time)
  returning id into v_id;
  perform public.bump_lifetime_stat('bus_commute_diary_logged');
  perform public.bump_daily_stat('bus_commute_diary_logged');
  if coalesce(p_quick, false) then
    perform public.bump_lifetime_stat('bus_commute_diary_quick_logged');
    perform public.bump_daily_stat('bus_commute_diary_quick_logged');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_bus_commute_diary(
  uuid, text, text, date, time, boolean) from public, anon;
grant execute on function public.save_bus_commute_diary(
  uuid, text, text, date, time, boolean) to authenticated;

-- Delete an own entry. Always works, even when off, so a
-- diary can always be tidied; only a real delete is counted.
create or replace function public.delete_bus_commute_diary(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.bus_commute_diary
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('bus_commute_diary_deletes');
    perform public.bump_daily_stat('bus_commute_diary_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_bus_commute_diary(uuid)
  from public, anon;
grant execute on function public.delete_bus_commute_diary(uuid)
  to authenticated;

create or replace function public.admin_bus_commute_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busCommuteDiaryPeopleNow', (select count(distinct user_id)
      from public.bus_commute_diary),
    'busCommuteDiaryEntriesNow', (select count(*)
      from public.bus_commute_diary),
    'busCommuteDiaryLogged',
      public.lifetime_stat('bus_commute_diary_logged'),
    'busCommuteDiaryLoggedToday',
      public.daily_stat('bus_commute_diary_logged'),
    'busCommuteDiaryQuickLogged',
      public.lifetime_stat('bus_commute_diary_quick_logged'),
    'busCommuteDiaryEdits',
      public.lifetime_stat('bus_commute_diary_edits'),
    'busCommuteDiaryDeletes',
      public.lifetime_stat('bus_commute_diary_deletes'),
    'busCommuteDiaryViews',
      public.lifetime_stat('bus_commute_diary_views'),
    'busCommuteDiaryViewsToday',
      public.daily_stat('bus_commute_diary_views'));
end;
$$;
revoke all on function public.admin_bus_commute_diary_stats()
  from public, anon;
grant execute on function public.admin_bus_commute_diary_stats()
  to authenticated;

-- Count-only: a practice plan was copied; topics clamped to
-- the caller's real plan rows this week, never topics/numbers.
create or replace function public.record_coding_practice_plan_copy(
  p_topics integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_practice_plan_enabled',
                           'coding_practice_plan_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.coding_practice_plans
  where user_id = v_me and week_start = v_week;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('coding_practice_plan_copies');
  perform public.bump_daily_stat('coding_practice_plan_copies');
  perform public.bump_lifetime_stat(
    'coding_practice_plan_copy_topics',
    least(greatest(coalesce(p_topics, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_coding_practice_plan_copy(integer)
  from public, anon;
grant execute on function
  public.record_coding_practice_plan_copy(integer)
  to authenticated;

create or replace function
  public.admin_coding_practice_plan_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'practicePlanCopies',
      public.lifetime_stat('coding_practice_plan_copies'),
    'practicePlanCopiesToday',
      public.daily_stat('coding_practice_plan_copies'),
    'practicePlanCopyTopics',
      public.lifetime_stat('coding_practice_plan_copy_topics'));
end;
$$;
revoke all on function
  public.admin_coding_practice_plan_copy_stats()
  from public, anon;
grant execute on function
  public.admin_coding_practice_plan_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
