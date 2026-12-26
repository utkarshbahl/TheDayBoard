-- Games tournament prep plan (v498 BIG) + Messages copy chat
-- activity (v498 SMALL). The prep plan returns only the
-- caller's own tournament entries, scores this week and
-- personal bests per tournament game; only a count of plan
-- views is recorded, never games or scores. Copying the chat
-- activity summary is clipboard-only on the device; only a
-- count of real copies is recorded, never which chat or any
-- number in it. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('games_tournament_prep_enabled', 'true'),
  ('private_message_chat_activity_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('game_tournament_prep_views', 0),
  ('message_chat_activity_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_game_tournament_prep(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.current_tournament_week();
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Kolkata');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Kolkata');
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_tournaments_enabled',
                           'games_tournament_prep_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('game_tournament_prep_views');
    perform public.bump_daily_stat('game_tournament_prep_views');
  end if;
  select jsonb_build_object(
    'enabled', true,
    'weekStart', v_week,
    'weekEnd', v_week + 6,
    'today', (now() at time zone 'Asia/Kolkata')::date,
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
          where ge.user_id = v_me and ge.game = g.game))
      order by g.game), '[]'::jsonb))
  into v_result
  from unnest(array['typing', 'reaction', 'word', 'trivia',
                    'memory', 'merge', 'snake', 'mines']) as g(game);
  return v_result;
end;
$$;
revoke all on function public.my_game_tournament_prep(boolean)
  from public, anon;
grant execute on function public.my_game_tournament_prep(boolean)
  to authenticated;

create or replace function public.admin_game_tournament_prep_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'tournamentPrepViews',
      public.lifetime_stat('game_tournament_prep_views'),
    'tournamentPrepViewsToday',
      public.daily_stat('game_tournament_prep_views'));
end;
$$;
revoke all on function public.admin_game_tournament_prep_stats()
  from public, anon;
grant execute on function public.admin_game_tournament_prep_stats()
  to authenticated;

-- Count-only: the chat and its numbers never leave the device.
create or replace function public.record_message_chat_activity_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_messages_enabled',
                           'private_message_chat_activity_enabled',
                           'private_message_chat_activity_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('message_chat_activity_copies');
  perform public.bump_daily_stat('message_chat_activity_copies');
end;
$$;
revoke all on function public.record_message_chat_activity_copy()
  from public, anon;
grant execute on function public.record_message_chat_activity_copy()
  to authenticated;

create or replace function public.admin_message_chat_activity_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageChatActivityCopies',
      public.lifetime_stat('message_chat_activity_copies'),
    'messageChatActivityCopiesToday',
      public.daily_stat('message_chat_activity_copies'));
end;
$$;
revoke all on function public.admin_message_chat_activity_copy_stats()
  from public, anon;
grant execute on function public.admin_message_chat_activity_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
