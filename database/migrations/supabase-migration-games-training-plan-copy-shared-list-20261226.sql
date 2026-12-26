-- Games personal training plan (v545 BIG) + Messages copy
-- shared list (v545 SMALL). The training plan returns only
-- the caller's own per-game bests, plays, streaks and
-- tournament entries for this Mon-Sun week, plus their own
-- "played" marks; a real play this week syncs the mark on
-- automatically. Only counts of plan views and marks are
-- recorded, never games or scores in Admin. Copying a
-- shared list is clipboard-only on the device; the server
-- checks the caller is a participant and records counts
-- clamped to the list's real items, never item text.
-- Lifetime counters only ever grow. Targets/labels mirror
-- GAMES.trainingPlan / MESSAGES.sharedList.copy in config.js.

insert into public.site_settings (key, value) values
  ('games_training_plan_enabled', 'true'),
  ('private_message_shared_list_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('game_training_plan_views', 0),
  ('game_training_marks', 0),
  ('message_shared_list_copies', 0),
  ('message_shared_list_copy_items', 0)
on conflict (stat_key) do nothing;

create table if not exists public.game_training_marks (
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  game text not null check (game in (
    'typing', 'reaction', 'stop', 'word', 'trivia',
    'memory', 'merge', 'snake', 'mines')),
  marked_at timestamptz not null default now(),
  primary key (user_id, week_start, game)
);
alter table public.game_training_marks enable row level security;
revoke all on public.game_training_marks from public, anon, authenticated;
grant select on public.game_training_marks to authenticated;
drop policy if exists "Own training marks only"
  on public.game_training_marks;
create policy "Own training marks only"
  on public.game_training_marks
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.games_training_plan_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_training_plan_enabled' and value = 'false');
$$;
revoke all on function public.games_training_plan_enabled()
  from public, anon, authenticated;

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

-- Marking needs the feature on; unmarking always works so a
-- mark can be undone. A game with a real play this week
-- stays marked (the plan syncs it back on).
create or replace function public.set_game_training_mark(
  p_game text, p_marked boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.current_tournament_week();
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Kolkata');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Kolkata');
  v_week_plays bigint;
  v_inserted boolean := false;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_game not in ('typing', 'reaction', 'stop', 'word', 'trivia',
                    'memory', 'merge', 'snake', 'mines') then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_week_plays from public.game_events ge
   where ge.user_id = v_me and ge.game = p_game
     and ge.created_at >= v_from and ge.created_at < v_to;
  if coalesce(p_marked, false) then
    if not public.games_training_plan_enabled() then
      return jsonb_build_object('ok', false, 'enabled', false);
    end if;
    insert into public.game_training_marks (user_id, week_start, game)
    values (v_me, v_week, p_game)
    on conflict (user_id, week_start, game) do nothing
    returning true into v_inserted;
    if coalesce(v_inserted, false) then
      perform public.bump_lifetime_stat('game_training_marks');
      perform public.bump_daily_stat('game_training_marks');
    end if;
    return jsonb_build_object('ok', true, 'marked', true,
      'weekPlays', v_week_plays);
  end if;
  delete from public.game_training_marks m
   where m.user_id = v_me and m.week_start = v_week and m.game = p_game;
  return jsonb_build_object('ok', true,
    'marked', v_week_plays > 0, 'weekPlays', v_week_plays);
end;
$$;
revoke all on function public.set_game_training_mark(text, boolean)
  from public, anon;
grant execute on function public.set_game_training_mark(text, boolean)
  to authenticated;

create or replace function public.admin_game_training_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_week date := public.current_tournament_week();
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'trainingPlanViews',
      public.lifetime_stat('game_training_plan_views'),
    'trainingPlanViewsToday',
      public.daily_stat('game_training_plan_views'),
    'trainingMarks', public.lifetime_stat('game_training_marks'),
    'trainingMarksToday', public.daily_stat('game_training_marks'),
    'trainingMarksThisWeek', (select count(*)
      from public.game_training_marks where week_start = v_week),
    'trainingPlayersThisWeek', (select count(distinct user_id)
      from public.game_training_marks where week_start = v_week));
end;
$$;
revoke all on function public.admin_game_training_plan_stats()
  from public, anon;
grant execute on function public.admin_game_training_plan_stats()
  to authenticated;

-- Copy shared list: participant-checked, count-only. The
-- item count clamps to that conversation's real list items.
create or replace function
  public.message_shared_list_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.message_shared_list_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'private_message_shared_list_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.message_shared_list_copy_enabled()
  from public, anon, authenticated;

-- Same list read as v544, plus whether copying is on so the
-- button stays honest if Admin toggles it mid-session.
create or replace function public.my_message_shared_list(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_list_enabled() then
    return jsonb_build_object('enabled', false, 'items', '[]'::jsonb);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.message_shared_list_copy_enabled(),
    'items', coalesce((
      select jsonb_agg(
        public.shared_list_item_json(i, v_me)
        order by i.is_done asc, i.created_at asc)
      from public.direct_message_shared_list_items i
      where i.conversation_id = p_conversation_id), '[]'::jsonb));
end; $$;
revoke all on function public.my_message_shared_list(uuid)
  from public, anon;
grant execute on function public.my_message_shared_list(uuid)
  to authenticated;

create or replace function public.record_message_copy_shared_list(
  p_conversation_id uuid, p_count integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer := 0;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_list_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_real
    from public.direct_message_shared_list_items i
   where i.conversation_id = p_conversation_id;
  v_count := least(greatest(coalesce(p_count, 0), 0), v_real);
  if v_count < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('message_shared_list_copies');
  perform public.bump_daily_stat('message_shared_list_copies');
  perform public.bump_lifetime_stat(
    'message_shared_list_copy_items', v_count);
  return jsonb_build_object('ok', true, 'items', v_count);
end;
$$;
revoke all on function
  public.record_message_copy_shared_list(uuid, integer)
  from public, anon;
grant execute on function
  public.record_message_copy_shared_list(uuid, integer)
  to authenticated;

create or replace function
  public.admin_message_copy_shared_list_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageSharedListCopies',
      public.lifetime_stat('message_shared_list_copies'),
    'messageSharedListCopiesToday',
      public.daily_stat('message_shared_list_copies'),
    'messageSharedListCopyItems',
      public.lifetime_stat('message_shared_list_copy_items'));
end;
$$;
revoke all on function public.admin_message_copy_shared_list_stats()
  from public, anon;
grant execute on function public.admin_message_copy_shared_list_stats()
  to authenticated;

notify pgrst, 'reload schema';
