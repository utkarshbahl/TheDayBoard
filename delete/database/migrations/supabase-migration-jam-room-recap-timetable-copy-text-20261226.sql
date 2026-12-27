-- Jam room recap (v477 BIG) + Academics copy timetable text
-- (v477 SMALL). Recap is member-only: the RPC checks the caller
-- is the host or a recently-seen member of that room, then
-- returns this session's own queued/played counts, session
-- totals and every contributor ranked by queued and by played
-- (@username only, the same labels the queue already shows).
-- Played attribution: the room row carries
-- current_contributor_name (who queued the song now playing, or
-- who pressed Play now) and the existing event trigger copies it
-- into the track_played event's actor_name. Songs played before
-- this migration have no actor and count in the total only.
-- Admin sees counts only, never rooms or contributors. The
-- timetable copy is clipboard-only on the device; only a count
-- is recorded, never subjects, days, times or rooms. Lifetime
-- counters only grow.

insert into public.site_settings (key, value) values
  ('jam_room_recap_enabled', 'true'),
  ('timetable_copy_text_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_room_recap_views', 0),
  ('jam_room_recap_contributors_shown', 0),
  ('timetable_copy_text_copies', 0)
on conflict (stat_key) do nothing;

alter table public.listening_rooms
  add column if not exists current_contributor_name text
    check (current_contributor_name is null
      or char_length(current_contributor_name) between 1 and 80);

-- Existing trigger, unchanged except track_played now records
-- the contributor as actor_name (live body preserved, including
-- the 35-second listener window).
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
           track_url, video_id, track_title)
        values ('track_played', new.provider, new.code, new.host_name,
                new.current_contributor_name,
                new.track_url, new.video_id, new.track_title);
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
         track_title)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id,
              new.track_title);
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

create or replace function public.jam_room_recap_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_room_recap_enabled' and value = 'false');
$$;
revoke all on function public.jam_room_recap_enabled()
  from public, anon, authenticated;

-- Member-only session recap. Non-members and unknown/expired
-- rooms get the same not-found answer; nothing about the room
-- leaks. Counts a view only when a recap is actually returned.
create or replace function public.jam_room_recap(p_room_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
  v_handle text;
  v_queued jsonb;
  v_played jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_room_recap_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not exists (
    select 1 from public.listening_rooms r
     where r.code = v_code and r.expires_at > now()
       and (r.host_id = v_me or exists (
         select 1 from public.listening_members m
          where m.room_code = r.code and m.user_id = v_me
            and m.last_seen_at > now() - interval '10 minutes')))
  then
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
    'topPlayed', v_played);
end; $$;
revoke all on function public.jam_room_recap(text) from public, anon;
grant execute on function public.jam_room_recap(text) to authenticated;

create or replace function public.admin_jam_room_recap_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamRoomRecapViews', public.lifetime_stat('jam_room_recap_views'),
    'jamRoomRecapViewsToday', public.daily_stat('jam_room_recap_views'),
    'jamRoomRecapContributorsShown',
      public.lifetime_stat('jam_room_recap_contributors_shown'));
end; $$;
revoke all on function public.admin_jam_room_recap_stats()
  from public, anon;
grant execute on function public.admin_jam_room_recap_stats()
  to authenticated;

-- my_timetable gains copyTextEnabled (body otherwise unchanged).
create or replace function public.timetable_copy_text_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('timetable_copy_text_enabled', 'timetable_enabled')
      and value = 'false');
$$;
revoke all on function public.timetable_copy_text_enabled()
  from public, anon, authenticated;

create or replace function public.my_timetable()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.timetable_enabled(),
    'exportEnabled', public.timetable_export_enabled(),
    'clashEnabled', public.timetable_clash_checker_enabled(),
    'copyTextEnabled', public.timetable_copy_text_enabled(),
    'classes', coalesce((
      select jsonb_agg(public.timetable_class_json(c)
        order by c.starts_at, c.created_at)
      from public.personal_timetable_classes c
      where c.user_id = me), '[]'::jsonb));
end; $$;
revoke all on function public.my_timetable() from public, anon;
grant execute on function public.my_timetable() to authenticated;

-- Count-only: a timetable was copied as text. Off blocks counting.
create or replace function public.record_timetable_copy_text()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if not public.timetable_copy_text_enabled() then return; end if;
  perform public.bump_lifetime_stat('timetable_copy_text_copies');
  perform public.bump_daily_stat('timetable_copy_text_copies');
end;
$$;
revoke all on function public.record_timetable_copy_text()
  from public, anon;
grant execute on function public.record_timetable_copy_text()
  to authenticated;

create or replace function public.admin_timetable_copy_text_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'timetableCopyTextCopies',
      public.lifetime_stat('timetable_copy_text_copies'),
    'timetableCopyTextCopiesToday',
      public.daily_stat('timetable_copy_text_copies'));
end; $$;
revoke all on function public.admin_timetable_copy_text_stats()
  from public, anon;
grant execute on function public.admin_timetable_copy_text_stats()
  to authenticated;
