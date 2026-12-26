-- Jam session recap analytics (v525 BIG) + Split copy group
-- activity (v525 SMALL). Session recap deepens the v477 room
-- recap for members/host of that room only: the songs-played
-- timeline in order with who queued each (@username), total
-- listening time, most-queued-by, skipped vs completed and a
-- copy-as-text export. The timeline comes from the existing
-- track_played events; song length is now recorded on the event
-- (older songs fall back to the room history length when it
-- matches), so skipped/completed and listening time are
-- approximate and said so. Nobody outside the room can see any
-- of it and no aggregate counts are public. Copying group
-- activity is clipboard-only on the device; only counts of
-- copies and entries copied are recorded, never the group,
-- members or amounts. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('jam_session_recap_enabled', 'true'),
  ('split_group_activity_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_session_recap_views', 0),
  ('jam_session_recap_songs_shown', 0),
  ('jam_session_recap_exports', 0),
  ('jam_session_recap_export_songs', 0),
  ('split_group_activity_copies', 0),
  ('split_group_activity_copy_entries', 0)
on conflict (stat_key) do nothing;

-- Song length on Jam events so a session timeline can tell a
-- completed song from an early change. Null for older events.
alter table public.listening_events
  add column if not exists duration_seconds integer
    check (duration_seconds is null or duration_seconds >= 0);

-- Existing trigger, unchanged except track_played/track_queued
-- now record the song length (live body preserved, including
-- the 35-second listener window and history trim).
create or replace function public.record_listening_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'listening_rooms' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, host_name)
      values ('room_created', new.code, new.host_name);
    elsif tg_op = 'UPDATE' then
      if new.track_url is distinct from old.track_url
         and new.track_url is not null then
        insert into public.listening_events
          (event_type, provider, room_code, host_name, actor_name,
           track_url, video_id, track_title, duration_seconds)
        values ('track_played', new.provider, new.code, new.host_name,
                new.current_contributor_name,
                new.track_url, new.video_id, new.track_title,
                new.track_duration_seconds);
        insert into public.listening_history
          (room_code, provider, video_id, track_url, track_title,
           track_subtitle, track_thumbnail, duration_seconds)
        values (new.code, new.provider, new.video_id, new.track_url,
                new.track_title, new.track_subtitle, new.track_thumbnail,
                new.track_duration_seconds);
        delete from public.listening_skip_votes where room_code = new.code;
        delete from public.listening_history h
        where h.room_code = new.code
          and h.id not in (select id from public.listening_history
                           where room_code = new.code
                           order by played_at desc limit 20);
      end if;
    end if;
  elsif tg_table_name = 'listening_queue' then
    if tg_op = 'INSERT' then
      insert into public.listening_events
        (event_type, provider, room_code, actor_name, track_url, video_id,
         track_title, duration_seconds)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id,
              new.track_title, new.duration_seconds);
    end if;
  elsif tg_table_name = 'listening_messages' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name)
      values ('chat_message', new.room_code, new.sender_name);
    end if;
  elsif tg_table_name = 'listening_members' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name, value)
      values ('listener_joined', new.room_code, new.display_name,
        (select count(*) from public.listening_members
          where last_seen_at > now() - interval '35 seconds'));
    end if;
  elsif tg_table_name = 'listening_skip_votes' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code)
      values ('skip_vote', new.room_code);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.jam_session_recap_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_room_recap_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_session_recap_enabled' and value = 'false');
$$;
revoke all on function public.jam_session_recap_enabled()
  from public, anon, authenticated;

-- Member-only room recap (v477 body) plus, when the session
-- recap is on, the played timeline. Non-members and
-- unknown/expired rooms get the same not-found answer.
create or replace function public.jam_room_recap(p_room_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
  v_handle text;
  v_queued jsonb;
  v_played jsonb;
  v_session boolean := public.jam_session_recap_enabled();
  v_timeline jsonb := '[]'::jsonb;
  v_room_created timestamptz;
  v_room_track text;
  v_room_updated timestamptz;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_room_recap_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select r.created_at, r.track_url, r.state_updated_at
    into v_room_created, v_room_track, v_room_updated
    from public.listening_rooms r
   where r.code = v_code and r.expires_at > now()
     and (r.host_id = v_me or exists (
       select 1 from public.listening_members m
        where m.room_code = r.code and m.user_id = v_me
          and m.last_seen_at > now() - interval '10 minutes'));
  if not found then
    return jsonb_build_object('ok', false, 'found', false);
  end if;
  select '@' || p.username into v_handle
    from public.user_profiles p where p.id = v_me;
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', t.actor_name, 'count', t.n)
           order by t.n desc, t.actor_name), '[]'::jsonb)
    into v_queued
    from (select e.actor_name, count(*) as n
            from public.listening_events e
           where e.room_code = v_code and e.event_type = 'track_queued'
             and e.actor_name like '@%'
           group by e.actor_name) t;
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', t.actor_name, 'count', t.n)
           order by t.n desc, t.actor_name), '[]'::jsonb)
    into v_played
    from (select e.actor_name, count(*) as n
            from public.listening_events e
           where e.room_code = v_code and e.event_type = 'track_played'
             and e.actor_name like '@%'
           group by e.actor_name) t;
  if v_session then
    select coalesce(jsonb_agg(jsonb_build_object(
             'title', coalesce(t.track_title, ''),
             'queuedBy', case when t.actor_name like '@%'
                              then t.actor_name end,
             'startedAt', t.created_at,
             'endedAt', t.ended_at,
             'isCurrent', t.is_current,
             'durationSeconds', t.dur)
             order by t.created_at), '[]'::jsonb)
      into v_timeline
      from (
        select e.track_title, e.actor_name, e.created_at,
          coalesce(e.duration_seconds, (
            select h.duration_seconds
              from public.listening_history h
             where h.room_code = e.room_code
               and h.track_url = e.track_url
               and h.duration_seconds is not null
               and abs(extract(epoch from h.played_at - e.created_at)) <= 120
             order by abs(extract(epoch from h.played_at - e.created_at))
             limit 1)) as dur,
          lead(e.created_at) over (order by e.created_at) is null
            and v_room_track is not null
            and e.track_url = v_room_track as is_current,
          coalesce(
            lead(e.created_at) over (order by e.created_at),
            case when v_room_track is not null
                      and e.track_url = v_room_track then null
                 else greatest(v_room_updated, e.created_at) end)
            as ended_at
          from public.listening_events e
         where e.room_code = v_code and e.event_type = 'track_played') t;
    perform public.bump_lifetime_stat('jam_session_recap_views');
    perform public.bump_daily_stat('jam_session_recap_views');
    perform public.bump_lifetime_stat('jam_session_recap_songs_shown',
      jsonb_array_length(v_timeline));
  end if;
  perform public.bump_lifetime_stat('jam_room_recap_views');
  perform public.bump_daily_stat('jam_room_recap_views');
  perform public.bump_lifetime_stat('jam_room_recap_contributors_shown',
    jsonb_array_length(v_queued) + jsonb_array_length(v_played));
  return jsonb_build_object(
    'ok', true, 'enabled', true, 'found', true,
    'myQueued', coalesce((select count(*) from public.listening_events e
      where e.room_code = v_code and e.event_type = 'track_queued'
        and e.actor_name = v_handle), 0),
    'myPlayed', coalesce((select count(*) from public.listening_events e
      where e.room_code = v_code and e.event_type = 'track_played'
        and e.actor_name = v_handle), 0),
    'myInQueueNow', (select count(*) from public.listening_queue q
      where q.room_code = v_code and q.added_by = v_me),
    'queuedTotal', (select count(*) from public.listening_events e
      where e.room_code = v_code and e.event_type = 'track_queued'),
    'playedTotal', (select count(*) from public.listening_events e
      where e.room_code = v_code and e.event_type = 'track_played'),
    'inQueueNow', (select count(*) from public.listening_queue q
      where q.room_code = v_code),
    'membersNow', (select count(*) from public.listening_members m
      where m.room_code = v_code
        and m.last_seen_at > now() - interval '3 minutes'),
    'topQueued', v_queued,
    'topPlayed', v_played,
    'sessionEnabled', v_session,
    'sessionStartedAt', case when v_session then v_room_created end,
    'timeline', v_timeline);
end; $$;
revoke all on function public.jam_room_recap(text) from public, anon;
grant execute on function public.jam_room_recap(text) to authenticated;

-- Count-only: a session recap was copied as text. Member/host
-- checked again; songs clamped to songs actually played here.
create or replace function public.record_jam_session_recap_export(
  p_room_code text, p_songs integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
  v_played integer;
begin
  if v_me is null then return; end if;
  if not public.jam_session_recap_enabled() then return; end if;
  if not exists (
    select 1 from public.listening_rooms r
     where r.code = v_code and r.expires_at > now()
       and (r.host_id = v_me or exists (
         select 1 from public.listening_members m
          where m.room_code = r.code and m.user_id = v_me
            and m.last_seen_at > now() - interval '10 minutes')))
  then return; end if;
  select count(*) into v_played from public.listening_events e
   where e.room_code = v_code and e.event_type = 'track_played';
  if v_played = 0 then return; end if;
  perform public.bump_lifetime_stat('jam_session_recap_exports');
  perform public.bump_daily_stat('jam_session_recap_exports');
  perform public.bump_lifetime_stat('jam_session_recap_export_songs',
    least(greatest(coalesce(p_songs, 0), 0), v_played));
end;
$$;
revoke all on function public.record_jam_session_recap_export(text, integer)
  from public, anon;
grant execute on function public.record_jam_session_recap_export(text, integer)
  to authenticated;

create or replace function public.admin_jam_session_recap_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSessionRecapViews', public.lifetime_stat('jam_session_recap_views'),
    'jamSessionRecapViewsToday', public.daily_stat('jam_session_recap_views'),
    'jamSessionRecapSongsShown',
      public.lifetime_stat('jam_session_recap_songs_shown'),
    'jamSessionRecapExports',
      public.lifetime_stat('jam_session_recap_exports'),
    'jamSessionRecapExportsToday',
      public.daily_stat('jam_session_recap_exports'),
    'jamSessionRecapExportSongs',
      public.lifetime_stat('jam_session_recap_export_songs'));
end; $$;
revoke all on function public.admin_jam_session_recap_stats()
  from public, anon;
grant execute on function public.admin_jam_session_recap_stats()
  to authenticated;

-- Split copy group activity: clipboard-only, count-only.
create or replace function public.split_group_activity_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_activity_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_activity_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.split_group_activity_copy_enabled()
  from public, anon, authenticated;

-- Member-checked; entries clamped to this group's real
-- activity size (created + joined + expenses + settlements
-- + comments). Never the group, members or amounts.
create or replace function public.record_split_group_activity_copy(
  p_group uuid, p_entries integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_max integer;
begin
  if v_me is null or p_group is null then return; end if;
  if not public.split_group_activity_copy_enabled() then return; end if;
  if not public.is_split_group_member(p_group, v_me) then return; end if;
  select (select count(*) from public.split_group_members m
           where m.group_id = p_group)
       + (select count(*) from public.split_group_expenses e
           where e.group_id = p_group)
       + (select count(*) from public.split_group_settlements s
           where s.group_id = p_group)
       + (select count(*) from public.split_group_expense_comments c
           where c.group_id = p_group)
    into v_max;
  if v_max = 0 then return; end if;
  perform public.bump_lifetime_stat('split_group_activity_copies');
  perform public.bump_daily_stat('split_group_activity_copies');
  perform public.bump_lifetime_stat('split_group_activity_copy_entries',
    least(greatest(coalesce(p_entries, 0), 0), v_max));
end;
$$;
revoke all on function public.record_split_group_activity_copy(uuid, integer)
  from public, anon;
grant execute on function public.record_split_group_activity_copy(uuid, integer)
  to authenticated;

create or replace function public.admin_split_group_activity_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupActivityCopies',
      public.lifetime_stat('split_group_activity_copies'),
    'splitGroupActivityCopiesToday',
      public.daily_stat('split_group_activity_copies'),
    'splitGroupActivityCopyEntries',
      public.lifetime_stat('split_group_activity_copy_entries'));
end; $$;
revoke all on function public.admin_split_group_activity_copy_stats()
  from public, anon;
grant execute on function public.admin_split_group_activity_copy_stats()
  to authenticated;
