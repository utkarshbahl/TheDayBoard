-- Home personal command centre (v537 BIG) + Dates copy my
-- calendar (v537 SMALL). The Today panel deepens the private
-- Your day summary with only the signed-in person's own
-- flashcards due, accepted study slot today, laundry
-- suggestion from own wash cycles, usual bus departure from
-- own commute diary, own favourite dishes (matched to
-- today's menu on the device), assignment due counts and
-- their most recent Jam room; next class, next assignment
-- and Split due still come from my_home_day_summary. Nobody
-- else can read it and no counts are public. Copying own
-- upcoming dates is clipboard-only on the device; only
-- counts of copies and dates in them are recorded (clamped
-- to the caller's real upcoming dates), never titles, dates,
-- types or notes. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('home_today_centre_enabled', 'true'),
  ('dates_planner_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_today_centre_views', 0),
  ('home_today_centre_rows', 0),
  ('dates_planner_copies', 0),
  ('dates_planner_copy_dates', 0)
on conflict (stat_key) do nothing;

-- Own Today parts. Each part follows its own feature toggle:
-- a part whose toggle is off comes back {enabled:false} and
-- the client leaves that line out entirely.
create or replace function public.my_home_today_centre()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_now timestamp := (now() at time zone 'Asia/Kolkata');
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_off text[];
  v_assignments jsonb;
  v_flashcards jsonb;
  v_study jsonb;
  v_laundry jsonb;
  v_bus jsonb;
  v_mess jsonb;
  v_jam jsonb;
  v_dates date[];
  v_gaps int[];
  v_gap int;
  v_suggested date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_day_summary_enabled',
                           'home_today_centre_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';

  -- Assignment due counts (next assignment itself comes from
  -- my_home_day_summary) plus whether any classes exist, so
  -- empty states can be honest.
  v_assignments := jsonb_build_object(
    'enabled', not ('assignments_enabled' = any (v_off)),
    'open', (select count(*) from public.academics_assignments
              where user_id = v_me and status <> 'done'),
    'dueToday', (select count(*)
                   from public.academics_assignments
                  where user_id = v_me and status <> 'done'
                    and due_on = v_today),
    'overdue', (select count(*)
                  from public.academics_assignments
                 where user_id = v_me and status <> 'done'
                   and due_on < v_today),
    'classes', (select count(*)
                  from public.personal_timetable_classes
                 where user_id = v_me),
    'timetableEnabled',
      not ('timetable_enabled' = any (v_off)),
    'splitEnabled', not (v_off && array['split_enabled',
                                        'split_shared_enabled']));

  if 'flashcards_enabled' = any (v_off) then
    v_flashcards := jsonb_build_object('enabled', false);
  else
    select jsonb_build_object(
             'enabled', true,
             'due', count(*) filter
               (where due_at is not null and due_at <= now()),
             'total', count(*))
      into v_flashcards
      from public.revision_flashcards where user_id = v_me;
  end if;

  if 'people_study_slots_enabled' = any (v_off) then
    v_study := jsonb_build_object('enabled', false);
  else
    select jsonb_build_object(
             'enabled', true,
             'slot', (select jsonb_build_object(
                               'username', p.username,
                               'startsAt',
                                 to_char(s.starts_at, 'HH24:MI'),
                               'endsAt',
                                 to_char(s.ends_at, 'HH24:MI'))
                        from public.people_study_slot_proposals s
                        join public.user_profiles p
                          on p.id = case
                               when s.proposer_id = v_me
                               then s.recipient_id
                               else s.proposer_id end
                       where (s.proposer_id = v_me
                              or s.recipient_id = v_me)
                         and s.status = 'accepted'
                         and s.weekday =
                             extract(dow from v_today)::int
                         and not exists (
                           select 1 from public.user_blocks b
                            where (b.blocker_id = v_me
                                   and b.blocked_id = p.id)
                               or (b.blocker_id = p.id
                                   and b.blocked_id = v_me))
                       order by (v_today + s.ends_at > v_now)
                                  desc,
                                s.starts_at, s.created_at
                       limit 1),
             'accepted', (select count(*)
                            from public.people_study_slot_proposals
                           where (proposer_id = v_me
                                  or recipient_id = v_me)
                             and status = 'accepted'))
      into v_study;
  end if;

  if 'laundry_cycle_planner_enabled' = any (v_off) then
    v_laundry := jsonb_build_object('enabled', false);
  else
    select coalesce(array_agg(distinct cycle_date
                              order by cycle_date), '{}')
      into v_dates
      from public.laundry_wash_cycles where user_id = v_me;
    if coalesce(array_length(v_dates, 1), 0) >= 2 then
      select array_agg(gap order by gap) into v_gaps
        from (select (v_dates[i + 1] - v_dates[i]) as gap
                from generate_series(
                       1, array_length(v_dates, 1) - 1) i
               where v_dates[i + 1] > v_dates[i]) g;
      if v_gaps is not null then
        -- Median gap, mirroring the cycle planner on device.
        v_gap := v_gaps[array_length(v_gaps, 1) / 2 + 1];
        v_suggested := v_dates[array_length(v_dates, 1)] + v_gap;
        while v_suggested < v_today loop
          v_suggested := v_suggested + v_gap;
        end loop;
      end if;
    end if;
    v_laundry := jsonb_build_object(
      'enabled', true,
      'cycles', coalesce(array_length(v_dates, 1), 0),
      'lastDate', case when coalesce(array_length(v_dates, 1), 0) > 0
                       then v_dates[array_length(v_dates, 1)]
                       end,
      'gapDays', v_gap,
      'suggestedDate', v_suggested);
  end if;

  if 'bus_commute_diary_enabled' = any (v_off) then
    v_bus := jsonb_build_object('enabled', false);
  else
    select jsonb_build_object(
             'enabled', true,
             'trips', (select count(*)
                         from public.bus_commute_diary
                        where user_id = v_me),
             'usual', (select jsonb_build_object(
                                'from', from_stop, 'to', to_stop,
                                'time', to_char(usual_time,
                                                'HH24:MI'),
                                'count', route_count)
                         from (select d.from_stop, d.to_stop,
                                      count(*) as route_count,
                                      (select trip_time
                                         from public.bus_commute_diary t
                                        where t.user_id = v_me
                                          and t.from_stop = d.from_stop
                                          and t.to_stop = d.to_stop
                                        group by trip_time
                                        order by count(*) desc,
                                                 max(trip_date) desc
                                        limit 1) as usual_time,
                                      max(d.trip_date) as latest
                                 from public.bus_commute_diary d
                                where d.user_id = v_me
                                group by d.from_stop, d.to_stop
                                order by count(*) desc,
                                         max(d.trip_date) desc
                                limit 1) u))
      into v_bus;
  end if;

  if 'mess_favourites_enabled' = any (v_off) then
    v_mess := jsonb_build_object('enabled', false);
  else
    v_mess := jsonb_build_object(
      'enabled', true,
      'favourites', coalesce((
        select jsonb_agg(dish order by created_at)
          from public.mess_favourite_dishes
         where user_id = v_me), '[]'::jsonb));
  end if;

  -- Most recent Jam room the person was in (membership
  -- heartbeat or own Jam history), live only if it is still
  -- open; host shown as @username.
  select jsonb_build_object(
           'enabled', true,
           'room', (select jsonb_build_object(
                             'code', cand.code,
                             'live', lr.code is not null,
                             'hostUsername', hp.username,
                             'mine', lr.host_id = v_me)
                      from (select code, max(at) as at from (
                              select room_code as code,
                                     last_seen_at as at
                                from public.listening_members
                               where user_id = v_me
                              union all
                              select room_code, created_at
                                from public.jam_my_history
                               where user_id = v_me
                                 and room_code is not null) seen
                             group by code) cand
                      left join public.listening_rooms lr
                        on lr.code = cand.code
                       and lr.expires_at > now()
                      left join public.user_profiles hp
                        on hp.id = lr.host_id
                     order by cand.at desc
                     limit 1))
    into v_jam;

  return jsonb_build_object(
    'enabled', true,
    'assignments', v_assignments,
    'flashcards', v_flashcards,
    'studySlot', v_study,
    'laundry', v_laundry,
    'bus', v_bus,
    'mess', v_mess,
    'jam', v_jam);
end;
$$;
revoke all on function public.my_home_today_centre()
  from public, anon;
grant execute on function public.my_home_today_centre()
  to authenticated;

-- Count-only view record: how often the Today panel showed
-- and how many rows it had, never what was in them.
create or replace function
  public.record_home_today_centre_view(p_rows int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_rows int := greatest(0, least(coalesce(p_rows, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_day_summary_enabled',
                           'home_today_centre_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_today_centre_views');
  perform public.bump_daily_stat('home_today_centre_views');
  if v_rows > 0 then
    perform public.bump_lifetime_stat(
      'home_today_centre_rows', v_rows);
  end if;
end;
$$;
revoke all on function
  public.record_home_today_centre_view(int) from public, anon;
grant execute on function
  public.record_home_today_centre_view(int) to authenticated;

create or replace function
  public.admin_home_today_centre_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'todayCentreViews',
      public.lifetime_stat('home_today_centre_views'),
    'todayCentreViewsToday',
      public.daily_stat('home_today_centre_views'),
    'todayCentreRows',
      public.lifetime_stat('home_today_centre_rows'),
    'todayCentrePeopleNow', (select count(*) from (
      select user_id from public.personal_timetable_classes
      union
      select user_id from public.academics_assignments
       where status <> 'done'
      union
      select user_id from public.revision_flashcards
      union
      select user_id from public.laundry_wash_cycles
      union
      select user_id from public.bus_commute_diary
      union
      select user_id from public.mess_favourite_dishes) people));
end;
$$;
revoke all on function public.admin_home_today_centre_stats()
  from public, anon;
grant execute on function public.admin_home_today_centre_stats()
  to authenticated;

-- Copy my dates: count only, dates in the copy clamped to
-- the caller's real upcoming own dates.
create or replace function
  public.record_dates_planner_copy(p_dates integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('dates_planner_enabled',
                           'dates_planner_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real
  from public.dates_personal_planner
  where user_id = v_me
    and starts_on >= (now() at time zone 'Asia/Kolkata')::date;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('dates_planner_copies');
  perform public.bump_daily_stat('dates_planner_copies');
  perform public.bump_lifetime_stat(
    'dates_planner_copy_dates',
    least(greatest(coalesce(p_dates, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_dates_planner_copy(integer)
  from public, anon;
grant execute on function
  public.record_dates_planner_copy(integer)
  to authenticated;

create or replace function
  public.admin_dates_planner_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesPlannerCopies',
      public.lifetime_stat('dates_planner_copies'),
    'datesPlannerCopiesToday',
      public.daily_stat('dates_planner_copies'),
    'datesPlannerCopyDates',
      public.lifetime_stat('dates_planner_copy_dates'));
end;
$$;
revoke all on function public.admin_dates_planner_copy_stats()
  from public, anon;
grant execute on function public.admin_dates_planner_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
