-- Jam smooth song change + per-song volume (v435 BIG), Games daily
-- challenge (v435 BIG) and Messages chat wallpaper per conversation
-- (v435 SMALL).
-- Jam: YouTube plays one song at a time in a synced room, so songs
-- cannot truly overlap; each device fades the ending song out and
-- the next one in, and remembers the volume chosen for each song on
-- that device. Only counts are recorded here, never a song or room.
-- Daily challenge: one seeded game per IST day, the same setup for
-- everyone; your first finished score that day is the one that
-- counts. Entries are private to their owner (RPC only, no public
-- counts or board).
-- Chat wallpaper: a per-person, per-conversation choice from the
-- existing wallpaper presets; only you see your choice.

insert into public.site_settings (key, value) values
  ('jam_transition_enabled', 'true'),
  ('games_daily_challenge_enabled', 'true'),
  ('private_message_chat_wallpaper_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_transitions', 0),
  ('jam_volume_changes', 0),
  ('message_chat_wallpaper_changes', 0)
on conflict (stat_key) do nothing;

-- Jam transition / volume: count-only recording.
create or replace function public.record_jam_transition(p_kind text)
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if p_kind not in ('fade', 'volume') then
    raise exception 'Unknown Jam transition kind';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_transition_enabled' and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  if p_kind = 'fade' then
    perform public.bump_lifetime_stat('jam_transitions');
    perform public.bump_daily_stat('jam_transitions');
  else
    perform public.bump_lifetime_stat('jam_volume_changes');
    perform public.bump_daily_stat('jam_volume_changes');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_jam_transition(text)
  from public, anon;
grant execute on function public.record_jam_transition(text)
  to authenticated;

create or replace function public.admin_jam_transition_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamTransitions', public.lifetime_stat('jam_transitions'),
    'jamTransitionsToday', public.daily_stat('jam_transitions'),
    'jamVolumeChanges', public.lifetime_stat('jam_volume_changes'),
    'jamVolumeChangesToday', public.daily_stat('jam_volume_changes'));
end;
$$;
revoke all on function public.admin_jam_transition_stats()
  from public, anon;
grant execute on function public.admin_jam_transition_stats()
  to authenticated;

-- Games daily challenge ---------------------------------------------
-- Rotation mirrors GAMES.dailyChallenge.games in config.js; change
-- both together. Index = IST epoch-day mod 5, same on client/server.
create table if not exists public.game_daily_challenge_entries (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  game text not null check (game in
    ('word', 'trivia', 'memory', 'typing', 'mines')),
  score numeric check (score is null or (score >= 0 and score <= 1000000)),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (user_id, day)
);
alter table public.game_daily_challenge_entries
  enable row level security;
revoke all on public.game_daily_challenge_entries
  from public, anon, authenticated;

create or replace function public.daily_challenge_game(p_day date)
returns text language sql immutable
set search_path = public as $$
  select (array['word', 'trivia', 'memory', 'typing', 'mines'])[
    ((extract(epoch from p_day::timestamp)::bigint / 86400) % 5)::int + 1]
$$;
revoke all on function public.daily_challenge_game(date)
  from public, anon, authenticated;

create or replace function public.my_daily_challenge()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_entry public.game_daily_challenge_entries%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  select * into v_entry from public.game_daily_challenge_entries
   where user_id = v_me and day = v_day;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'games_daily_challenge_enabled' and value = 'false'),
    'day', v_day,
    'game', public.daily_challenge_game(v_day),
    'started', v_entry.user_id is not null,
    'score', v_entry.score,
    'completed', v_entry.completed_at is not null);
end;
$$;
revoke all on function public.my_daily_challenge() from public, anon;
grant execute on function public.my_daily_challenge() to authenticated;

create or replace function public.start_daily_challenge(p_game text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_daily_challenge_enabled'
               and value = 'false') then
    raise exception 'Daily challenge is turned off';
  end if;
  if p_game is distinct from public.daily_challenge_game(v_day) then
    raise exception 'That is not today''s daily challenge';
  end if;
  insert into public.game_daily_challenge_entries (user_id, day, game)
  values (v_me, v_day, p_game)
  on conflict (user_id, day) do nothing;
  return public.my_daily_challenge();
end;
$$;
revoke all on function public.start_daily_challenge(text)
  from public, anon;
grant execute on function public.start_daily_challenge(text)
  to authenticated;

-- First finished score counts; later finishes never replace it.
create or replace function public.submit_daily_challenge(
  p_game text, p_score numeric)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_score is null or p_score < 0 or p_score > 1000000 then
    raise exception 'Score out of range';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'games_daily_challenge_enabled'
               and value = 'false') then
    raise exception 'Daily challenge is turned off';
  end if;
  if p_game is distinct from public.daily_challenge_game(v_day) then
    raise exception 'That is not today''s daily challenge';
  end if;
  insert into public.game_daily_challenge_entries
    (user_id, day, game, score, completed_at)
  values (v_me, v_day, p_game, p_score, now())
  on conflict (user_id, day) do update
    set score = excluded.score, completed_at = excluded.completed_at
    where public.game_daily_challenge_entries.completed_at is null;
  return public.my_daily_challenge();
end;
$$;
revoke all on function public.submit_daily_challenge(text, numeric)
  from public, anon;
grant execute on function public.submit_daily_challenge(text, numeric)
  to authenticated;

create or replace function public.admin_daily_challenge_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'dailyStarts', (select count(*)
      from public.game_daily_challenge_entries),
    'dailyStartsToday', (select count(*)
      from public.game_daily_challenge_entries where day = v_day),
    'dailyCompleted', (select count(*)
      from public.game_daily_challenge_entries
      where completed_at is not null),
    'dailyCompletedToday', (select count(*)
      from public.game_daily_challenge_entries
      where day = v_day and completed_at is not null),
    'dailyPlayers', (select count(distinct user_id)
      from public.game_daily_challenge_entries));
end;
$$;
revoke all on function public.admin_daily_challenge_stats()
  from public, anon;
grant execute on function public.admin_daily_challenge_stats()
  to authenticated;

-- Messages chat wallpaper per conversation --------------------------
-- Preset ids mirror WALLPAPER_THEMES in config.js; change both
-- together. Null = follow your normal wallpaper.
alter table public.direct_conversation_preferences
  add column if not exists chat_wallpaper text
  check (chat_wallpaper is null or chat_wallpaper in
    ('doodle', 'plain', 'sky', 'sage', 'blush'));

-- Guard: existing archive/mute rules kept, plus setting a chat
-- wallpaper needs its setting; clearing it always works.
create or replace function public.guard_direct_conversation_preferences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_archived and (tg_op = 'INSERT' or new.is_archived is distinct from old.is_archived)
     and exists (select 1 from public.site_settings where key='private_message_archive_enabled' and value='false') then
    raise exception 'Conversation archiving is currently disabled.';
  end if;
  if new.is_muted and (tg_op = 'INSERT' or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_enabled' and value='false') then
    raise exception 'Conversation muting is currently disabled.';
  end if;
  if new.is_muted and new.muted_until is not null
     and (tg_op = 'INSERT' or new.muted_until is distinct from old.muted_until
          or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_durations_enabled' and value='false') then
    raise exception 'Mute durations are currently disabled.';
  end if;
  if new.chat_wallpaper is not null
     and (tg_op = 'INSERT' or new.chat_wallpaper is distinct from old.chat_wallpaper)
     and exists (select 1 from public.site_settings where key='private_message_chat_wallpaper_enabled' and value='false') then
    raise exception 'Chat wallpaper is currently disabled.';
  end if;
  return new;
end;
$$;

create or replace function public.record_message_chat_wallpaper()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_chat_wallpaper_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('message_chat_wallpaper_changes');
  perform public.bump_daily_stat('message_chat_wallpaper_changes');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_message_chat_wallpaper()
  from public, anon;
grant execute on function public.record_message_chat_wallpaper()
  to authenticated;

create or replace function public.admin_message_chat_wallpaper_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'chatWallpapersNow', (select count(*)
      from public.direct_conversation_preferences
      where chat_wallpaper is not null),
    'chatWallpaperPeople', (select count(distinct user_id)
      from public.direct_conversation_preferences
      where chat_wallpaper is not null),
    'chatWallpaperChanges',
      public.lifetime_stat('message_chat_wallpaper_changes'),
    'chatWallpaperChangesToday',
      public.daily_stat('message_chat_wallpaper_changes'));
end;
$$;
revoke all on function public.admin_message_chat_wallpaper_stats()
  from public, anon;
grant execute on function public.admin_message_chat_wallpaper_stats()
  to authenticated;
