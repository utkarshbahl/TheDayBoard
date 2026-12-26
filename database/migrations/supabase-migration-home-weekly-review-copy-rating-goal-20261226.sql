-- Home weekly review (v506 BIG) + Coding copy rating goal
-- (v506 SMALL). The review sums up only the signed-in
-- person's own current Mon-Sun (IST) week across features,
-- with last-week comparisons; nobody else can read it and
-- no counts are public. Copying a rating goal records only
-- a count of real copies, never targets or ratings.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('home_weekly_review_enabled', 'true'),
  ('coding_rating_goal_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_weekly_review_views', 0),
  ('home_weekly_review_rows', 0),
  ('coding_rating_goal_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_home_weekly_review()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata')::date)::date;
  v_end date := v_start + 6;
  v_prev_start date := v_start - 7;
  v_prev_end date := v_start - 1;
  v_off text[];
  v_study jsonb; v_assign jsonb; v_flash jsonb;
  v_coding jsonb; v_games jsonb; v_split jsonb; v_msgs jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'home_weekly_review_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';

  if not ('study_log_enabled' = any (v_off)) then
    select jsonb_build_object(
      'minutes', coalesce(sum(minutes) filter
        (where studied_on between v_start and v_end), 0),
      'sessions', count(*) filter
        (where studied_on between v_start and v_end),
      'subjects', count(distinct subject) filter
        (where studied_on between v_start and v_end),
      'prevMinutes', coalesce(sum(minutes) filter
        (where studied_on between v_prev_start and v_prev_end), 0))
      into v_study
      from public.study_sessions
     where user_id = v_me
       and studied_on between v_prev_start and v_end;
  end if;

  if not ('assignments_enabled' = any (v_off)) then
    select jsonb_build_object(
      'done', count(*) filter (where status = 'done'
        and (updated_at at time zone 'Asia/Kolkata')::date
            between v_start and v_end),
      'open', count(*) filter (where status <> 'done'),
      'dueThisWeek', count(*) filter (where status <> 'done'
        and due_on between v_today and v_end))
      into v_assign
      from public.academics_assignments where user_id = v_me;
  end if;

  if not ('flashcards_enabled' = any (v_off)) then
    select jsonb_build_object(
      'reviewed', count(*) filter (where studied_at is not null
        and (studied_at at time zone 'Asia/Kolkata')::date
            between v_start and v_end),
      'dueNow', count(*) filter
        (where due_at is not null and due_at <= now()))
      into v_flash
      from public.revision_flashcards where user_id = v_me;
  end if;

  select jsonb_build_object(
    'problems', case when 'coding_problem_log_enabled' = any (v_off)
      then 0 else (select count(*) from public.coding_problem_log
        where user_id = v_me
          and solved_on between v_start and v_end) end,
    'prevProblems', case when 'coding_problem_log_enabled' = any (v_off)
      then 0 else (select count(*) from public.coding_problem_log
        where user_id = v_me
          and solved_on between v_prev_start and v_prev_end) end,
    'cfChange', case when 'coding_rating_graph_enabled' = any (v_off)
      then null else
      (select cf_rating from public.coding_rating_snapshots
        where user_id = v_me and cf_rating is not null
          and day between v_start and v_end
        order by day desc limit 1)
      - coalesce(
        (select cf_rating from public.coding_rating_snapshots
          where user_id = v_me and cf_rating is not null
            and day < v_start order by day desc limit 1),
        (select cf_rating from public.coding_rating_snapshots
          where user_id = v_me and cf_rating is not null
            and day between v_start and v_end
          order by day asc limit 1)) end,
    'lcChange', case when 'coding_rating_graph_enabled' = any (v_off)
      then null else
      (select lc_rating from public.coding_rating_snapshots
        where user_id = v_me and lc_rating is not null
          and day between v_start and v_end
        order by day desc limit 1)
      - coalesce(
        (select lc_rating from public.coding_rating_snapshots
          where user_id = v_me and lc_rating is not null
            and day < v_start order by day desc limit 1),
        (select lc_rating from public.coding_rating_snapshots
          where user_id = v_me and lc_rating is not null
            and day between v_start and v_end
          order by day asc limit 1)) end)
    into v_coding;

  select jsonb_build_object(
    'plays', count(*) filter (where d between v_start and v_end),
    'wins', count(*) filter (where d between v_start and v_end
      and won),
    'prevPlays', count(*) filter
      (where d between v_prev_start and v_prev_end))
    into v_games
    from (select (created_at at time zone 'Asia/Kolkata')::date
            as d, won
            from public.game_events where user_id = v_me) g
   where d between v_prev_start and v_end;

  if not (v_off && array['split_enabled', 'split_shared_enabled']) then
    select jsonb_build_object(
      'expenses', count(*),
      'total', coalesce(round(sum(amount), 2), 0))
      into v_split
      from public.split_shared_expenses
     where (created_by = v_me or paid_by = v_me
            or v_me = any (participant_ids))
       and (created_at at time zone 'Asia/Kolkata')::date
           between v_start and v_end;
  end if;

  select jsonb_build_object(
    'sent', count(*) filter (where d between v_start and v_end),
    'prevSent', count(*) filter
      (where d between v_prev_start and v_prev_end))
    into v_msgs
    from (select (created_at at time zone 'Asia/Kolkata')::date as d
            from public.direct_messages
           where sender_id = v_me and deleted_at is null) m
   where d between v_prev_start and v_end;

  return jsonb_build_object(
    'enabled', true,
    'weekStart', v_start, 'weekEnd', v_end,
    'study', v_study, 'assignments', v_assign,
    'flashcards', v_flash, 'coding', v_coding,
    'games', v_games, 'split', v_split, 'messages', v_msgs);
end;
$$;
revoke all on function public.my_home_weekly_review()
  from public, anon;
grant execute on function public.my_home_weekly_review()
  to authenticated;

-- Count-only view record: how often the review showed and
-- how many rows it had, never what was in them.
create or replace function
  public.record_home_weekly_review_view(p_rows int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_rows int := greatest(0, least(coalesce(p_rows, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'home_weekly_review_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_weekly_review_views');
  perform public.bump_daily_stat('home_weekly_review_views');
  if v_rows > 0 then
    perform public.bump_lifetime_stat(
      'home_weekly_review_rows', v_rows);
  end if;
end;
$$;
revoke all on function
  public.record_home_weekly_review_view(int) from public, anon;
grant execute on function
  public.record_home_weekly_review_view(int) to authenticated;

create or replace function
  public.admin_home_weekly_review_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'weeklyReviewViews',
      public.lifetime_stat('home_weekly_review_views'),
    'weeklyReviewViewsToday',
      public.daily_stat('home_weekly_review_views'),
    'weeklyReviewRows',
      public.lifetime_stat('home_weekly_review_rows'));
end;
$$;
revoke all on function public.admin_home_weekly_review_stats()
  from public, anon;
grant execute on function public.admin_home_weekly_review_stats()
  to authenticated;

-- Copy rating goal: count only, never targets or ratings.
create or replace function
  public.record_coding_rating_goal_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_rating_goal_copy_enabled',
                           'coding_rating_goal_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('coding_rating_goal_copies');
  perform public.bump_daily_stat('coding_rating_goal_copies');
end;
$$;
revoke all on function
  public.record_coding_rating_goal_copy() from public, anon;
grant execute on function
  public.record_coding_rating_goal_copy() to authenticated;

create or replace function
  public.admin_coding_rating_goal_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'ratingGoalCopies',
      public.lifetime_stat('coding_rating_goal_copies'),
    'ratingGoalCopiesToday',
      public.daily_stat('coding_rating_goal_copies'));
end;
$$;
revoke all on function
  public.admin_coding_rating_goal_copy_stats()
  from public, anon;
grant execute on function
  public.admin_coding_rating_goal_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
