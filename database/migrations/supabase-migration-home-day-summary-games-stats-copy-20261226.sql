-- Home personal day summary (v485 BIG) + Games copy personal
-- stats (v485 SMALL). The summary aggregates only the signed-in
-- person's own next class, next open assignment and shared Split
-- due (bus and laundry are added on the device from the live
-- cards); nobody else can read it and no counts are public.
-- Copying game stats records only a count of real copies, never
-- scores. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('home_day_summary_enabled', 'true'),
  ('games_personal_stats_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_day_summary_views', 0),
  ('home_day_summary_rows', 0),
  ('games_personal_stats_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_home_day_summary()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_now timestamp := (now() at time zone 'Asia/Kolkata');
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_class jsonb;
  v_assignment jsonb;
  v_split jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'home_day_summary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;

  if not exists (select 1 from public.site_settings
                 where key = 'timetable_enabled'
                   and value = 'false') then
    select jsonb_build_object(
             'subject', c.subject, 'room', c.room,
             'weekday', c.weekday,
             'startsAt', to_char(c.starts_at, 'HH24:MI'),
             'dayOffset', d.day_offset)
      into v_class
      from generate_series(0, 7) as d(day_offset)
      join public.personal_timetable_classes c
        on c.user_id = v_me
       and c.weekday = extract(dow from v_today + d.day_offset)::int
       and (v_today + d.day_offset + c.starts_at) > v_now
     order by d.day_offset, c.starts_at, c.created_at
     limit 1;
  end if;

  if not exists (select 1 from public.site_settings
                 where key = 'assignments_enabled'
                   and value = 'false') then
    select jsonb_build_object(
             'subject', a.subject, 'title', a.title,
             'dueOn', a.due_on, 'status', a.status,
             'daysLeft', a.due_on - v_today,
             'openCount', (select count(*)
                             from public.academics_assignments o
                            where o.user_id = v_me
                              and o.status <> 'done'))
      into v_assignment
      from public.academics_assignments a
     where a.user_id = v_me and a.status <> 'done'
     order by a.due_on, a.created_at
     limit 1;
  end if;

  if not exists (select 1 from public.site_settings
                 where key in ('split_enabled',
                               'split_shared_enabled')
                   and value = 'false') then
    with people as (
      select e.id, e.amount, e.paid_by, e.shares,
             coalesce(p ->> 'id',
                      'name:' || coalesce(p ->> 'name', '')) as person_key,
             jsonb_array_length(e.people) as people_count
        from public.split_shared_expenses e
        cross join lateral jsonb_array_elements(e.people) as p
       where v_me = e.created_by or v_me = e.paid_by
          or v_me = any (e.participant_ids)
    ), deltas as (
      -- I paid: each other person owes me their share.
      select person_key as other_key,
             coalesce((shares ->> person_key)::numeric,
                      amount / nullif(people_count, 0)) as delta
        from people
       where paid_by = v_me and person_key <> v_me::text
      union all
      -- Someone else paid and I am in the split: I owe the
      -- payer my share.
      select paid_by::text,
             -coalesce((shares ->> v_me::text)::numeric,
                       amount / nullif(people_count, 0))
        from (select distinct on (id) * from people) one
       where paid_by <> v_me
         and exists (select 1 from people mine
                      where mine.id = one.id
                        and mine.person_key = v_me::text)
      union all
      select case when from_user = v_me then to_user::text
                  else from_user::text end,
             case when from_user = v_me then amount
                  else -amount end
        from public.split_shared_settlements
       where from_user = v_me or to_user = v_me
    ), nets as (
      select other_key, sum(delta) as net
        from deltas group by other_key
    )
    select jsonb_build_object(
             'youOwe', coalesce(round(sum(-net) filter
               (where net < -0.005), 2), 0),
             'owedToYou', coalesce(round(sum(net) filter
               (where net > 0.005), 2), 0),
             'owePeople', count(*) filter (where net < -0.005),
             'owedPeople', count(*) filter (where net > 0.005))
      into v_split
      from nets;
  end if;

  return jsonb_build_object(
    'enabled', true,
    'nextClass', v_class,
    'nextAssignment', v_assignment,
    'splitDue', v_split);
end;
$$;
revoke all on function public.my_home_day_summary()
  from public, anon;
grant execute on function public.my_home_day_summary()
  to authenticated;

-- Count-only view record: how often the summary showed and how
-- many rows it had, never what was in them.
create or replace function
  public.record_home_day_summary_view(p_rows int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_rows int := greatest(0, least(coalesce(p_rows, 0), 5));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'home_day_summary_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_day_summary_views');
  perform public.bump_daily_stat('home_day_summary_views');
  if v_rows > 0 then
    perform public.bump_lifetime_stat(
      'home_day_summary_rows', v_rows);
  end if;
end;
$$;
revoke all on function
  public.record_home_day_summary_view(int) from public, anon;
grant execute on function
  public.record_home_day_summary_view(int) to authenticated;

create or replace function
  public.admin_home_day_summary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'daySummaryViews',
      public.lifetime_stat('home_day_summary_views'),
    'daySummaryViewsToday',
      public.daily_stat('home_day_summary_views'),
    'daySummaryRows',
      public.lifetime_stat('home_day_summary_rows'),
    'daySummaryPeopleNow', (select count(*) from (
      select user_id from public.personal_timetable_classes
      union
      select user_id from public.academics_assignments
       where status <> 'done') people));
end;
$$;
revoke all on function public.admin_home_day_summary_stats()
  from public, anon;
grant execute on function public.admin_home_day_summary_stats()
  to authenticated;

-- Copy personal stats: count only, never scores or game names.
create or replace function
  public.record_games_personal_stats_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_personal_stats_copy_enabled',
                           'games_personal_stats_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat(
    'games_personal_stats_copies');
  perform public.bump_daily_stat('games_personal_stats_copies');
end;
$$;
revoke all on function
  public.record_games_personal_stats_copy() from public, anon;
grant execute on function
  public.record_games_personal_stats_copy() to authenticated;

create or replace function
  public.admin_games_personal_stats_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'personalStatsCopies',
      public.lifetime_stat('games_personal_stats_copies'),
    'personalStatsCopiesToday',
      public.daily_stat('games_personal_stats_copies'));
end;
$$;
revoke all on function
  public.admin_games_personal_stats_copy_stats()
  from public, anon;
grant execute on function
  public.admin_games_personal_stats_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
