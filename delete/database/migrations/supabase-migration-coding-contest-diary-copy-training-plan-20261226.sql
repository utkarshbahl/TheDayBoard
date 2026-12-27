-- Coding contest diary (v546 BIG) + Games copy training
-- plan (v546 SMALL). The diary is each person's own private
-- log of contests they played (platform, name, date,
-- problems solved, rank change, note); only they can read,
-- edit or delete their entries, and Admin sees counts only.
-- Copying a training plan is clipboard-only on the device;
-- the server records counts clamped to the plan's game rows,
-- never games or scores. Lifetime counters only ever grow.
-- Labels/limits mirror CODING.contests.diary and
-- GAMES.trainingPlan.copy in config.js.

insert into public.site_settings (key, value) values
  ('coding_contest_diary_enabled', 'true'),
  ('games_training_plan_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_contest_diary_views', 0),
  ('coding_contest_diary_entries_added', 0),
  ('game_training_plan_copies', 0),
  ('game_training_plan_copy_rows', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_contest_diary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in
    ('Codeforces', 'LeetCode', 'CodeChef', 'AtCoder', 'Other')),
  name text not null check (char_length(name) between 1 and 120),
  contest_date date not null,
  solved integer not null check (solved between 0 and 1000),
  rank_change integer check (rank_change is null
    or rank_change between -100000 and 100000),
  note text not null default '' check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coding_contest_diary_user_date_idx
  on public.coding_contest_diary (user_id, contest_date desc);
alter table public.coding_contest_diary enable row level security;
revoke all on public.coding_contest_diary
  from public, anon, authenticated;
grant select on public.coding_contest_diary to authenticated;
drop policy if exists "Own contest diary only"
  on public.coding_contest_diary;
create policy "Own contest diary only"
  on public.coding_contest_diary
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.coding_contest_diary_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('coding_contests_enabled',
                  'coding_contest_diary_enabled')
      and value = 'false');
$$;
revoke all on function public.coding_contest_diary_enabled()
  from public, anon, authenticated;

create or replace function public.my_coding_contest_diary(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_diary_enabled() then
    return jsonb_build_object('enabled', false, 'entries', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('coding_contest_diary_views');
    perform public.bump_daily_stat('coding_contest_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'platform', d.platform, 'name', d.name,
        'date', d.contest_date, 'solved', d.solved,
        'rankChange', d.rank_change, 'note', d.note)
        order by d.contest_date desc, d.created_at desc)
      from public.coding_contest_diary d
      where d.user_id = v_me), '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_contest_diary(boolean)
  from public, anon;
grant execute on function public.my_coding_contest_diary(boolean)
  to authenticated;

-- Add (p_id null) or edit one of your own entries. Saving
-- needs the diary on; deleting below always works.
create or replace function public.save_coding_contest_diary_entry(
  p_id uuid, p_platform text, p_name text, p_date date,
  p_solved integer, p_rank_change integer, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := regexp_replace(
    trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_note text := trim(coalesce(p_note, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_diary_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_platform not in
       ('Codeforces', 'LeetCode', 'CodeChef', 'AtCoder', 'Other')
     or char_length(v_name) not between 1 and 120
     or p_date is null
     or p_solved is null or p_solved not between 0 and 1000
     or (p_rank_change is not null
         and p_rank_change not between -100000 and 100000)
     or char_length(v_note) > 300 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    insert into public.coding_contest_diary
      (user_id, platform, name, contest_date, solved,
       rank_change, note)
    values (v_me, p_platform, v_name, p_date, p_solved,
            p_rank_change, v_note)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_contest_diary_entries_added');
    perform public.bump_daily_stat(
      'coding_contest_diary_entries_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.coding_contest_diary d
     set platform = p_platform, name = v_name,
         contest_date = p_date, solved = p_solved,
         rank_change = p_rank_change, note = v_note,
         updated_at = now()
   where d.id = p_id and d.user_id = v_me
  returning d.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_coding_contest_diary_entry(
  uuid, text, text, date, integer, integer, text)
  from public, anon;
grant execute on function public.save_coding_contest_diary_entry(
  uuid, text, text, date, integer, integer, text)
  to authenticated;

create or replace function
  public.delete_coding_contest_diary_entry(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.coding_contest_diary d
   where d.id = p_id and d.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_coding_contest_diary_entry(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_contest_diary_entry(uuid)
  to authenticated;

create or replace function public.admin_coding_contest_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestDiaryPeopleNow', (select count(distinct user_id)
      from public.coding_contest_diary),
    'contestDiaryEntriesNow', (select count(*)
      from public.coding_contest_diary),
    'contestDiaryEntriesAdded',
      public.lifetime_stat('coding_contest_diary_entries_added'),
    'contestDiaryEntriesAddedToday',
      public.daily_stat('coding_contest_diary_entries_added'),
    'contestDiaryViews',
      public.lifetime_stat('coding_contest_diary_views'),
    'contestDiaryViewsToday',
      public.daily_stat('coding_contest_diary_views'));
end;
$$;
revoke all on function public.admin_coding_contest_diary_stats()
  from public, anon;
grant execute on function public.admin_coding_contest_diary_stats()
  to authenticated;

-- Copy training plan: count-only, row count clamped to the
-- plan's nine games. Needs the training plan itself on.
create or replace function
  public.games_training_plan_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_training_plan_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'games_training_plan_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.games_training_plan_copy_enabled()
  from public, anon, authenticated;

-- Same plan read as v545, plus whether copying is on so the
-- button stays honest if Admin toggles it mid-session.
create or replace function public.my_game_training_plan(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.current_tournament_week();
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Kolkata');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Kolkata');
  v_all record;
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_training_plan_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('game_training_plan_views');
    perform public.bump_daily_stat('game_training_plan_views');
  end if;
  -- Sync: a real play this week marks that game played.
  insert into public.game_training_marks (user_id, week_start, game)
  select distinct v_me, v_week, ge.game
    from public.game_events ge
   where ge.user_id = v_me
     and ge.created_at >= v_from and ge.created_at < v_to
     and ge.game in ('typing', 'reaction', 'stop', 'word', 'trivia',
                     'memory', 'merge', 'snake', 'mines')
  on conflict (user_id, week_start, game) do nothing;
  select * into v_all from public.game_streak_for(v_me, null);
  select jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.games_training_plan_copy_enabled(),
    'weekStart', v_week,
    'weekEnd', v_week + 6,
    'today', (now() at time zone 'Asia/Kolkata')::date,
    'streakCurrent', coalesce(v_all.current_streak, 0),
    'streakLongest', coalesce(v_all.longest_streak, 0),
    'playedToday', coalesce(v_all.played_today, false),
    'games', coalesce(jsonb_agg(jsonb_build_object(
      'game', g.game,
      'entered', exists (select 1 from public.game_tournament_entries e
        where e.week_start = v_week and e.game = g.game
          and e.user_id = v_me),
      'weekBest', (select case when g.game = 'reaction'
            then min(ge.score) else max(ge.score) end
          from public.game_events ge
          where ge.user_id = v_me and ge.game = g.game
            and ge.created_at >= v_from and ge.created_at < v_to),
      'weekPlays', (select count(*) from public.game_events ge
          where ge.user_id = v_me and ge.game = g.game
            and ge.created_at >= v_from and ge.created_at < v_to),
      'best', (select case when g.game = 'reaction'
            then min(ge.score) else max(ge.score) end
          from public.game_events ge
          where ge.user_id = v_me and ge.game = g.game),
      'plays', (select count(*) from public.game_events ge
          where ge.user_id = v_me and ge.game = g.game),
      'lastPlayed', (select max(ge.created_at)
          from public.game_events ge
          where ge.user_id = v_me and ge.game = g.game),
      'streakCurrent', (select s.current_streak
          from public.game_streak_for(v_me, g.game) s),
      'streakLongest', (select s.longest_streak
          from public.game_streak_for(v_me, g.game) s),
      'playedToday', (select s.played_today
          from public.game_streak_for(v_me, g.game) s),
      'marked', exists (select 1 from public.game_training_marks m
        where m.user_id = v_me and m.week_start = v_week
          and m.game = g.game))
      order by g.ord), '[]'::jsonb))
  into v_result
  from unnest(array['typing', 'reaction', 'stop', 'word', 'trivia',
                    'memory', 'merge', 'snake', 'mines'])
    with ordinality as g(game, ord);
  return v_result;
end;
$$;
revoke all on function public.my_game_training_plan(boolean)
  from public, anon;
grant execute on function public.my_game_training_plan(boolean)
  to authenticated;

create or replace function public.record_games_training_plan_copy(
  p_count integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_count integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_training_plan_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  v_count := least(greatest(coalesce(p_count, 0), 0), 9);
  if v_count < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('game_training_plan_copies');
  perform public.bump_daily_stat('game_training_plan_copies');
  perform public.bump_lifetime_stat(
    'game_training_plan_copy_rows', v_count);
  return jsonb_build_object('ok', true, 'rows', v_count);
end;
$$;
revoke all on function public.record_games_training_plan_copy(integer)
  from public, anon;
grant execute on function public.record_games_training_plan_copy(integer)
  to authenticated;

create or replace function
  public.admin_games_training_plan_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'trainingPlanCopies',
      public.lifetime_stat('game_training_plan_copies'),
    'trainingPlanCopiesToday',
      public.daily_stat('game_training_plan_copies'),
    'trainingPlanCopyRows',
      public.lifetime_stat('game_training_plan_copy_rows'));
end;
$$;
revoke all on function
  public.admin_games_training_plan_copy_stats()
  from public, anon;
grant execute on function
  public.admin_games_training_plan_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
