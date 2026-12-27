-- Bus journey history (v473 BIG) + Games copy result (v473
-- SMALL). Journey history is own-only and private: trips saved
-- in the planner and Bus Live trips started, route and time
-- only, never location. Nobody else sees a history; Admin sees
-- counts only, never routes. Copy result is clipboard-only on
-- the device; only counts of copies are recorded, never the
-- game, score or text. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('bus_journey_history_enabled', 'true'),
  ('games_copy_result_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_journey_recorded', 0),
  ('bus_journey_saved_recorded', 0),
  ('bus_journey_live_recorded', 0),
  ('bus_journey_clears', 0),
  ('games_result_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_journey_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('saved', 'live')),
  from_stop text not null check (char_length(from_stop) between 1 and 80),
  to_stop text not null check (char_length(to_stop) between 1 and 80),
  created_at timestamptz not null default now(),
  check (from_stop <> to_stop)
);
create index if not exists bus_journey_history_user_idx
  on public.bus_journey_history (user_id, created_at desc);
alter table public.bus_journey_history enable row level security;
revoke all on public.bus_journey_history
  from public, anon, authenticated;

-- Record one journey into the caller's own history. The same
-- kind and route repeated within 5 minutes is recorded once.
-- Off blocks recording.
create or replace function public.record_bus_journey(
  p_kind text, p_from text, p_to text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_kind text := lower(trim(coalesce(p_kind, '')));
  v_from text := trim(coalesce(p_from, ''));
  v_to text := trim(coalesce(p_to, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'bus_journey_history_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_kind not in ('saved', 'live')
     or char_length(v_from) not between 1 and 80
     or char_length(v_to) not between 1 and 80
     or v_from = v_to then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.bus_journey_history h
             where h.user_id = v_me and h.kind = v_kind
               and h.from_stop = v_from and h.to_stop = v_to
               and h.created_at > now() - interval '5 minutes') then
    return jsonb_build_object('ok', true, 'deduped', true);
  end if;
  insert into public.bus_journey_history
    (user_id, kind, from_stop, to_stop)
  values (v_me, v_kind, v_from, v_to);
  perform public.bump_lifetime_stat('bus_journey_recorded');
  perform public.bump_daily_stat('bus_journey_recorded');
  perform public.bump_lifetime_stat(
    'bus_journey_' || v_kind || '_recorded');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_bus_journey(text, text, text)
  from public, anon;
grant execute on function public.record_bus_journey(text, text, text)
  to authenticated;

-- Own history, newest first, with own stats over the whole
-- history. Returned even when recording is off so a saved
-- history can always be seen and cleared.
create or replace function public.my_bus_journey_history(
  p_limit integer default 10, p_offset integer default 0)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'bus_journey_history_enabled'
        and value = 'false'),
    'total', (select count(*) from public.bus_journey_history
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', e.kind, 'from', e.from_stop,
               'to', e.to_stop, 'createdAt', e.created_at)
             order by e.created_at desc, e.id desc)
      from (select * from public.bus_journey_history
            where user_id = v_me
            order by created_at desc, id desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'stats', jsonb_build_object(
      'total', (select count(*) from public.bus_journey_history
                where user_id = v_me),
      'saved', (select count(*) from public.bus_journey_history
                where user_id = v_me and kind = 'saved'),
      'live', (select count(*) from public.bus_journey_history
               where user_id = v_me and kind = 'live'),
      'thisWeek', (select count(*) from public.bus_journey_history
                   where user_id = v_me
                     and created_at > now() - interval '7 days'),
      'topFrom', (select from_stop from public.bus_journey_history
                  where user_id = v_me
                  group by from_stop, to_stop
                  order by count(*) desc, max(created_at) desc
                  limit 1),
      'topTo', (select to_stop from public.bus_journey_history
                where user_id = v_me
                group by from_stop, to_stop
                order by count(*) desc, max(created_at) desc
                limit 1),
      'topCount', coalesce((
        select count(*) from public.bus_journey_history
        where user_id = v_me
        group by from_stop, to_stop
        order by count(*) desc, max(created_at) desc
        limit 1), 0)));
end;
$$;
revoke all on function public.my_bus_journey_history(integer, integer)
  from public, anon;
grant execute on function public.my_bus_journey_history(integer, integer)
  to authenticated;

-- Clear the whole own history. Always works, even when off;
-- only a real clear of a non-empty history is counted.
create or replace function public.clear_bus_journey_history()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.bus_journey_history where user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('bus_journey_clears');
    perform public.bump_daily_stat('bus_journey_clears');
  end if;
  return jsonb_build_object('ok', true, 'cleared', v_deleted);
end;
$$;
revoke all on function public.clear_bus_journey_history()
  from public, anon;
grant execute on function public.clear_bus_journey_history()
  to authenticated;

create or replace function public.admin_bus_journey_history_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busJourneyPeopleNow', (select count(distinct user_id)
      from public.bus_journey_history),
    'busJourneyEntriesNow', (select count(*)
      from public.bus_journey_history),
    'busJourneyRecorded',
      public.lifetime_stat('bus_journey_recorded'),
    'busJourneyRecordedToday',
      public.daily_stat('bus_journey_recorded'),
    'busJourneySavedRecorded',
      public.lifetime_stat('bus_journey_saved_recorded'),
    'busJourneyLiveRecorded',
      public.lifetime_stat('bus_journey_live_recorded'),
    'busJourneyClears', public.lifetime_stat('bus_journey_clears'),
    'busJourneyClearsToday', public.daily_stat('bus_journey_clears'));
end;
$$;
revoke all on function public.admin_bus_journey_history_stats()
  from public, anon;
grant execute on function public.admin_bus_journey_history_stats()
  to authenticated;

-- Count-only: a game result was copied. Off blocks counting.
create or replace function public.record_games_copy_result()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_copy_result_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('games_result_copies');
  perform public.bump_daily_stat('games_result_copies');
end;
$$;
revoke all on function public.record_games_copy_result()
  from public, anon;
grant execute on function public.record_games_copy_result()
  to authenticated;

create or replace function public.admin_games_copy_result_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesResultCopies', public.lifetime_stat('games_result_copies'),
    'gamesResultCopiesToday', public.daily_stat('games_result_copies'));
end;
$$;
revoke all on function public.admin_games_copy_result_stats()
  from public, anon;
grant execute on function public.admin_games_copy_result_stats()
  to authenticated;
