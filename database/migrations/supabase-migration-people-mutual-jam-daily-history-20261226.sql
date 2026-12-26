-- People mutual Jam history (v436 BIG) + Games daily challenge
-- history (v436 SMALL).
-- Mutual Jam: on another person's People profile, songs BOTH of
-- you queued in Jam (jam_my_history, action 'queued'), matched
-- on video/track. Only the overlap is returned, so no other
-- song of theirs is revealed; nothing when either side blocked
-- the other, and no count is shown to anyone else.
-- Daily history: your own game_daily_challenge_entries, newest
-- day first, all of them. Own rows only; no board.
-- Count-only Admin stats; lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('people_mutual_jam_enabled', 'true'),
  ('games_daily_challenge_history_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_mutual_jam_views', 0),
  ('people_mutual_jam_with_songs', 0),
  ('games_daily_history_views', 0)
on conflict (stat_key) do nothing;

create or replace function public.people_mutual_jam(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  v_other uuid;
  v_songs jsonb;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_mutual_jam_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'songs', '[]'::jsonb);
  end if;
  select p.id into v_other from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if v_other is null or v_other = v_me then
    return jsonb_build_object('enabled', true, 'found', false,
                              'songs', '[]'::jsonb);
  end if;
  if exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = v_other)
                or (b.blocker_id = v_other and b.blocked_id = v_me)) then
    return jsonb_build_object('enabled', true, 'blocked', true,
                              'songs', '[]'::jsonb);
  end if;
  -- One row per song both queued, most recently queued by
  -- either side first. Title/subtitle from the newest row.
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', s.track_title, 'subtitle', s.track_subtitle)
         order by s.latest desc), '[]'::jsonb)
    into v_songs
    from (
      select distinct on (k.song_key)
             k.song_key, h.track_title, h.track_subtitle,
             k.latest
        from (
          select coalesce(nullif(h.video_id, ''), h.track_url,
                          lower(trim(h.track_title))) as song_key,
                 max(h.created_at) as latest
            from public.jam_my_history h
           where h.action = 'queued'
             and nullif(trim(h.track_title), '') is not null
             and h.user_id in (v_me, v_other)
           group by 1
          having count(distinct h.user_id) = 2
        ) k
        join public.jam_my_history h
          on coalesce(nullif(h.video_id, ''), h.track_url,
                      lower(trim(h.track_title))) = k.song_key
         and h.action = 'queued'
         and h.user_id in (v_me, v_other)
         and nullif(trim(h.track_title), '') is not null
       order by k.song_key, h.created_at desc
    ) s;
  perform public.bump_lifetime_stat('people_mutual_jam_views');
  perform public.bump_daily_stat('people_mutual_jam_views');
  if jsonb_array_length(v_songs) > 0 then
    perform public.bump_lifetime_stat('people_mutual_jam_with_songs');
    perform public.bump_daily_stat('people_mutual_jam_with_songs');
  end if;
  return jsonb_build_object('enabled', true, 'found', true,
                            'songs', v_songs);
end;
$$;
revoke all on function public.people_mutual_jam(text) from public, anon;
grant execute on function public.people_mutual_jam(text) to authenticated;

create or replace function public.admin_people_mutual_jam_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMutualJamViews',
      public.lifetime_stat('people_mutual_jam_views'),
    'peopleMutualJamViewsToday',
      public.daily_stat('people_mutual_jam_views'),
    'peopleMutualJamWithSongs',
      public.lifetime_stat('people_mutual_jam_with_songs'),
    'peopleMutualJamWithSongsToday',
      public.daily_stat('people_mutual_jam_with_songs'));
end;
$$;
revoke all on function public.admin_people_mutual_jam_stats()
  from public, anon;
grant execute on function public.admin_people_mutual_jam_stats()
  to authenticated;

-- Daily challenge history: own entries only, every day.
create or replace function public.my_daily_challenge_history()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'games_daily_challenge_history_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'entries', '[]'::jsonb);
  end if;
  perform public.bump_lifetime_stat('games_daily_history_views');
  perform public.bump_daily_stat('games_daily_history_views');
  return jsonb_build_object(
    'enabled', true,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', e.day, 'game', e.game, 'score', e.score,
               'completed', e.completed_at is not null)
             order by e.day desc)
        from public.game_daily_challenge_entries e
       where e.user_id = v_me), '[]'::jsonb));
end;
$$;
revoke all on function public.my_daily_challenge_history()
  from public, anon;
grant execute on function public.my_daily_challenge_history()
  to authenticated;

create or replace function public.admin_daily_challenge_history_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'dailyHistoryViews',
      public.lifetime_stat('games_daily_history_views'),
    'dailyHistoryViewsToday',
      public.daily_stat('games_daily_history_views'),
    'dailyHistoryPlayers', (select count(distinct user_id)
      from public.game_daily_challenge_entries),
    'dailyHistoryEntries', (select count(*)
      from public.game_daily_challenge_entries));
end;
$$;
revoke all on function public.admin_daily_challenge_history_stats()
  from public, anon;
grant execute on function public.admin_daily_challenge_history_stats()
  to authenticated;
