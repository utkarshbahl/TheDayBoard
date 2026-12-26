-- Coding weekly practice plan (v529 BIG) + Games copy challenge
-- league (v529 SMALL). The plan is own-only: each week (Mon-Sun
-- IST) targets are set per DSA topic, weakest topics first from
-- the caller's own topic progress and recent problem log, with a
-- bigger weekly target when they have a live rating goal. Done
-- counts are derived from the caller's own problem log for that
-- week (entries naming the topic), so marking done here adds a
-- problem-log entry and logging a problem by hand counts too.
-- Past weeks stay as plan history. No public counts; only counts
-- of views, marks done and rebuilds are recorded, never topics
-- or numbers. Copy league is clipboard-only on the device; only
-- counts of copies and rows in them are recorded (clamped to the
-- caller's real opponents), never who or which game. Lifetime
-- counters only grow.

insert into public.site_settings (key, value) values
  ('coding_practice_plan_enabled', 'true'),
  ('games_challenge_league_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_practice_plan_views', 0),
  ('coding_practice_plan_topics_shown', 0),
  ('coding_practice_plan_marked_done', 0),
  ('coding_practice_plan_rebuilds', 0),
  ('game_challenge_league_copies', 0),
  ('game_challenge_league_copy_rows', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_practice_plans (
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  topic text not null check (char_length(topic) between 1 and 60),
  status text not null default 'not_started'
    check (status in ('not_started', 'learning', 'done')),
  target integer not null check (target between 1 and 50),
  rank integer not null check (rank between 1 and 20),
  weekly_target integer not null check (weekly_target between 1 and 100),
  goal_boost integer not null default 0 check (goal_boost between 0 and 50),
  recent_logged integer not null default 0 check (recent_logged >= 0),
  created_at timestamptz not null default now(),
  primary key (user_id, week_start, topic)
);
alter table public.coding_practice_plans enable row level security;
revoke all on public.coding_practice_plans
  from public, anon, authenticated;

-- Done for one plan topic in its week, from the owner's own
-- problem log: entries naming the topic, excluding entries that
-- name a longer plan topic of the same week (so "Binary Search
-- Tree" does not also count for "Binary Search").
create or replace function public.coding_practice_plan_done(
  p_me uuid, p_week date, p_topic text)
returns integer language sql stable security definer
set search_path = '' as $$
  select count(*)::integer
  from public.coding_problem_log l
  where l.user_id = p_me
    and l.solved_on between p_week and p_week + 6
    and l.title ilike '%' || p_topic || '%'
    and not exists (
      select 1 from public.coding_practice_plans other
      where other.user_id = p_me
        and other.week_start = p_week
        and char_length(other.topic) > char_length(p_topic)
        and l.title ilike '%' || other.topic || '%');
$$;
revoke all on function
  public.coding_practice_plan_done(uuid, date, text)
  from public, anon, authenticated;

-- Build this week's plan rows for the caller if missing. All
-- sizing comes from the central config the client passes
-- (validated/clamped here): weakest topics first (topic status
-- plus how much of that topic was logged recently), targets
-- weighted towards the weakest, weekly target from the base,
-- the caller's recent logging pace and a live rating goal.
create or replace function public.coding_practice_plan_generate(
  p_me uuid, p_topics text[], p_topics_per_week integer,
  p_base_weekly integer, p_min_weekly integer,
  p_max_weekly integer, p_goal_boost integer,
  p_recent_days integer)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_topics integer := least(greatest(coalesce(p_topics_per_week, 5), 1), 10);
  v_base integer := least(greatest(coalesce(p_base_weekly, 14), 1), 70);
  v_min integer := least(greatest(coalesce(p_min_weekly, 7), 1), 70);
  v_max integer := greatest(least(greatest(
    coalesce(p_max_weekly, 35), 1), 100), v_min);
  v_boost_cfg integer := least(greatest(coalesce(p_goal_boost, 0), 0), 50);
  v_recent integer := least(greatest(coalesce(p_recent_days, 28), 7), 90);
  v_pace integer;
  v_boost integer := 0;
  v_weekly integer;
begin
  if exists (select 1 from public.coding_practice_plans
             where user_id = p_me and week_start = v_week) then
    return;
  end if;
  select ceil(count(*)::numeric * 7 / v_recent)::integer into v_pace
  from public.coding_problem_log
  where user_id = p_me and solved_on > v_today - v_recent;
  if exists (select 1 from public.coding_rating_goals
             where user_id = p_me and target_date >= v_today) then
    v_boost := v_boost_cfg;
  end if;
  v_weekly := least(greatest(
    greatest(v_base, coalesce(v_pace, 0)) + v_boost, v_min), v_max);
  v_topics := least(v_topics, v_weekly);
  insert into public.coding_practice_plans
    (user_id, week_start, topic, status, target, rank,
     weekly_target, goal_boost, recent_logged)
  select p_me, v_week, topic, status,
         greatest(1, floor(v_weekly::numeric * weight / weight_sum)
           + case when row_number() over (order by frac desc, rank)
                       <= v_weekly - sum(floor(
                         v_weekly::numeric * weight / weight_sum))
                         over ()
                  then 1 else 0 end)::integer,
         rank, v_weekly, v_boost, recent_logged
  from (
    select topic, status, recent_logged, rank,
           (v_topics - rank + 1) as weight,
           sum(v_topics - rank + 1) over () as weight_sum,
           (v_weekly::numeric * (v_topics - rank + 1)
             / sum(v_topics - rank + 1) over ())
             - floor(v_weekly::numeric * (v_topics - rank + 1)
             / sum(v_topics - rank + 1) over ()) as frac
    from (
      select t.topic,
             coalesce(p.status, 'not_started') as status,
             (select count(*)::integer
              from public.coding_problem_log l
              where l.user_id = p_me
                and l.solved_on > v_today - v_recent
                and l.title ilike '%' || t.topic || '%')
               as recent_logged,
             row_number() over (order by
               (case coalesce(p.status, 'not_started')
                  when 'done' then 3
                  when 'learning' then 1 else 0 end)
               + least((select count(*)
                        from public.coding_problem_log l
                        where l.user_id = p_me
                          and l.solved_on > v_today - v_recent
                          and l.title ilike '%' || t.topic || '%'), 5),
               case coalesce(p.status, 'not_started')
                 when 'learning' then 0
                 when 'not_started' then 1 else 2 end,
               t.ord) as rank
      from (
        select btrim(topic) as topic, min(ord) as ord
        from unnest(coalesce(p_topics, '{}'::text[]))
          with ordinality as u(topic, ord)
        where char_length(btrim(topic)) between 1 and 60
        group by btrim(topic)
      ) t
      left join public.coding_topic_progress p
        on p.user_id = p_me and p.topic = t.topic
    ) ranked
    where rank <= v_topics
  ) picked
  on conflict do nothing;
end;
$$;
revoke all on function public.coding_practice_plan_generate(
  uuid, text[], integer, integer, integer, integer, integer, integer)
  from public, anon, authenticated;

-- This week's plan plus past-week history, own rows only. Done
-- is capped at each topic's target so extra logging cannot push
-- a week past 100%.
create or replace function public.coding_practice_plan_json(p_me uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_items jsonb;
  v_history jsonb;
  v_weekly integer;
  v_boost integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'topic', topic, 'status', status, 'target', target,
           'done', least(public.coding_practice_plan_done(
             p_me, v_week, topic), target),
           'recentLogged', recent_logged) order by rank), '[]'::jsonb),
         max(weekly_target), max(goal_boost)
    into v_items, v_weekly, v_boost
  from public.coding_practice_plans
  where user_id = p_me and week_start = v_week;
  select coalesce(jsonb_agg(jsonb_build_object(
           'weekStart', week_start, 'weekEnd', week_start + 6,
           'target', target, 'done', done)
         order by week_start desc), '[]'::jsonb)
    into v_history
  from (
    select week_start, sum(target) as target,
           sum(least(public.coding_practice_plan_done(
             p_me, week_start, topic), target)) as done
    from public.coding_practice_plans
    where user_id = p_me and week_start < v_week
    group by week_start
  ) past;
  return jsonb_build_object(
    'enabled', true,
    'weekStart', v_week, 'weekEnd', v_week + 6,
    'today', v_today,
    'daysLeft', (v_week + 6 - v_today) + 1,
    'weeklyTarget', coalesce(v_weekly, 0),
    'goalBoost', coalesce(v_boost, 0),
    'hasGoal', exists (select 1 from public.coding_rating_goals
                       where user_id = p_me
                         and target_date >= v_today),
    'items', v_items, 'history', v_history);
end;
$$;
revoke all on function public.coding_practice_plan_json(uuid)
  from public, anon, authenticated;

create or replace function public.my_coding_practice_plan(
  p_topics text[], p_topics_per_week integer default 5,
  p_base_weekly integer default 14, p_min_weekly integer default 7,
  p_max_weekly integer default 35, p_goal_boost integer default 4,
  p_recent_days integer default 28)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_practice_plan_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  perform public.coding_practice_plan_generate(v_me, p_topics,
    p_topics_per_week, p_base_weekly, p_min_weekly, p_max_weekly,
    p_goal_boost, p_recent_days);
  return public.coding_practice_plan_json(v_me);
end;
$$;
revoke all on function public.my_coding_practice_plan(
  text[], integer, integer, integer, integer, integer, integer)
  from public, anon;
grant execute on function public.my_coding_practice_plan(
  text[], integer, integer, integer, integer, integer, integer)
  to authenticated;

-- Mark one plan problem done: adds it to the caller's problem
-- log (the central title/platform come from the client and are
-- validated), which is what the plan's done counts read. Off, a
-- full topic or an unknown topic changes nothing.
create or replace function public.mark_coding_practice_plan_done(
  p_topic text, p_platform text, p_title text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_target integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_practice_plan_enabled',
                           'coding_problem_log_enabled')
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  select target into v_target from public.coding_practice_plans
  where user_id = v_me and week_start = v_week
    and topic = btrim(coalesce(p_topic, ''));
  if v_target is null
     or public.coding_practice_plan_done(v_me, v_week, btrim(p_topic))
        >= v_target
     or btrim(coalesce(p_platform, '')) not in
        ('Codeforces', 'LeetCode', 'CodeChef', 'HackerRank',
         'AtCoder', 'Other')
     or char_length(btrim(coalesce(p_title, ''))) not between 1 and 120
     or btrim(p_title) not ilike '%' || btrim(p_topic) || '%' then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_problem_log
    (user_id, platform, title, link, solved_on)
  values (v_me, btrim(p_platform), btrim(p_title), null, v_today);
  insert into public.coding_problem_log_daily (day, logs)
  values (v_today, 1)
  on conflict (day) do update
    set logs = public.coding_problem_log_daily.logs + 1;
  perform public.bump_lifetime_stat('coding_problems_logged');
  perform public.bump_lifetime_stat('coding_practice_plan_marked_done');
  perform public.bump_daily_stat('coding_practice_plan_marked_done');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.mark_coding_practice_plan_done(text, text, text)
  from public, anon;
grant execute on function
  public.mark_coding_practice_plan_done(text, text, text)
  to authenticated;

-- Undo removes the newest plan-marked log entry for that topic
-- this week (exact central title only, never a hand-logged
-- problem). Lifetime counters never go down.
create or replace function public.undo_coding_practice_plan_done(
  p_topic text, p_title text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select id into v_id from public.coding_problem_log
  where user_id = v_me
    and solved_on between v_week and v_week + 6
    and title = btrim(coalesce(p_title, ''))
    and title ilike '%' || btrim(coalesce(p_topic, '')) || '%'
  order by created_at desc, id desc limit 1;
  if v_id is null then return jsonb_build_object('ok', false); end if;
  delete from public.coding_problem_log where id = v_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.undo_coding_practice_plan_done(text, text)
  from public, anon;
grant execute on function
  public.undo_coding_practice_plan_done(text, text)
  to authenticated;

-- Rebuild this week from current topics/log/goal. Done counts
-- re-derive from the problem log, so nothing solved is lost.
create or replace function public.rebuild_coding_practice_plan(
  p_topics text[], p_topics_per_week integer default 5,
  p_base_weekly integer default 14, p_min_weekly integer default 7,
  p_max_weekly integer default 35, p_goal_boost integer default 4,
  p_recent_days integer default 28)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_practice_plan_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  delete from public.coding_practice_plans
  where user_id = v_me and week_start = v_week;
  perform public.coding_practice_plan_generate(v_me, p_topics,
    p_topics_per_week, p_base_weekly, p_min_weekly, p_max_weekly,
    p_goal_boost, p_recent_days);
  perform public.bump_lifetime_stat('coding_practice_plan_rebuilds');
  perform public.bump_daily_stat('coding_practice_plan_rebuilds');
  return public.coding_practice_plan_json(v_me);
end;
$$;
revoke all on function public.rebuild_coding_practice_plan(
  text[], integer, integer, integer, integer, integer, integer)
  from public, anon;
grant execute on function public.rebuild_coding_practice_plan(
  text[], integer, integer, integer, integer, integer, integer)
  to authenticated;

-- Count-only, once per visit from the client; topics shown
-- clamped to the caller's real plan rows this week.
create or replace function public.record_coding_practice_plan_view(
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
             where key = 'coding_practice_plan_enabled'
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.coding_practice_plans
  where user_id = v_me and week_start = v_week;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('coding_practice_plan_views');
  perform public.bump_daily_stat('coding_practice_plan_views');
  perform public.bump_lifetime_stat(
    'coding_practice_plan_topics_shown',
    least(greatest(coalesce(p_topics, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_coding_practice_plan_view(integer)
  from public, anon;
grant execute on function
  public.record_coding_practice_plan_view(integer)
  to authenticated;

create or replace function public.admin_coding_practice_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'practicePlanViews',
      public.lifetime_stat('coding_practice_plan_views'),
    'practicePlanViewsToday',
      public.daily_stat('coding_practice_plan_views'),
    'practicePlanTopicsShown',
      public.lifetime_stat('coding_practice_plan_topics_shown'),
    'practicePlanMarkedDone',
      public.lifetime_stat('coding_practice_plan_marked_done'),
    'practicePlanMarkedDoneToday',
      public.daily_stat('coding_practice_plan_marked_done'),
    'practicePlanRebuilds',
      public.lifetime_stat('coding_practice_plan_rebuilds'),
    'practicePlanPeopleThisWeek', (select count(distinct user_id)
      from public.coding_practice_plans where week_start = v_week),
    'practicePlanWeeksNow', (select count(*) from (
      select 1 from public.coding_practice_plans
      group by user_id, week_start) weeks));
end;
$$;
revoke all on function public.admin_coding_practice_plan_stats()
  from public, anon;
grant execute on function public.admin_coding_practice_plan_stats()
  to authenticated;

-- Count-only: a league copy happened; rows clamped to the
-- caller's real distinct opponents, never who or which game.
create or replace function public.record_game_challenge_league_copy(
  p_rows integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_multiplayer_enabled',
                           'games_challenge_league_enabled',
                           'games_challenge_league_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(distinct case when challenger_id = v_me
           then opponent_id else challenger_id end)
    into v_real
  from public.game_challenges
  where challenger_id = v_me or opponent_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('game_challenge_league_copies');
  perform public.bump_daily_stat('game_challenge_league_copies');
  perform public.bump_lifetime_stat(
    'game_challenge_league_copy_rows',
    least(greatest(coalesce(p_rows, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_game_challenge_league_copy(integer)
  from public, anon;
grant execute on function
  public.record_game_challenge_league_copy(integer)
  to authenticated;

create or replace function
  public.admin_game_challenge_league_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'challengeLeagueCopies',
      public.lifetime_stat('game_challenge_league_copies'),
    'challengeLeagueCopiesToday',
      public.daily_stat('game_challenge_league_copies'),
    'challengeLeagueCopyRows',
      public.lifetime_stat('game_challenge_league_copy_rows'));
end;
$$;
revoke all on function public.admin_game_challenge_league_copy_stats()
  from public, anon;
grant execute on function public.admin_game_challenge_league_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
