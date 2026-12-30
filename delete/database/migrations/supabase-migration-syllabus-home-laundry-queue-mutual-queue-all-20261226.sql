-- Academics syllabus progress home line + Laundry queue position
-- estimate (v437 BIG) + Mutual Jam queue-all overlap (v437 SMALL).
-- Syllabus line: own exam-planner data only (read via the existing
-- own-only my_exam_planner), count-only recording, no share.
-- Laundry queue: position/estimate computed on device from the
-- public board; only how many lines/estimates were shown is
-- counted, never anyone's token. Mutual queue-all: server
-- recomputes the both-queued overlap, re-checks membership and
-- blocks, skips songs already queued or playing. Lifetime
-- counters only ever grow; no public counts.

insert into public.site_settings (key, value) values
  ('syllabus_home_enabled', 'true'),
  ('laundry_queue_estimate_enabled', 'true'),
  ('people_mutual_jam_queue_all_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('syllabus_home_views', 0),
  ('laundry_queue_views', 0),
  ('laundry_queue_estimates', 0),
  ('mutual_jam_queue_all_uses', 0),
  ('mutual_jam_queue_all_songs', 0)
on conflict (stat_key) do nothing;

-- Count-only recorders (toggle-checked server-side).
create or replace function public.record_syllabus_home_view()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('syllabus_home_enabled',
                           'exam_planner_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('syllabus_home_views');
  perform public.bump_daily_stat('syllabus_home_views');
end;
$$;
revoke all on function public.record_syllabus_home_view()
  from public, anon;
grant execute on function public.record_syllabus_home_view()
  to authenticated;

create or replace function public.admin_syllabus_home_stats()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'syllabusHomeViews',
      public.lifetime_stat('syllabus_home_views'),
    'syllabusHomeViewsToday',
      public.daily_stat('syllabus_home_views'));
end;
$$;
revoke all on function public.admin_syllabus_home_stats()
  from public, anon;
grant execute on function public.admin_syllabus_home_stats()
  to authenticated;

create or replace function public.record_laundry_queue_view(
  p_with_estimate boolean, p_count_view boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_queue_estimate_enabled'
               and value = 'false') then
    return;
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('laundry_queue_views');
    perform public.bump_daily_stat('laundry_queue_views');
  end if;
  if coalesce(p_with_estimate, false) then
    perform public.bump_lifetime_stat('laundry_queue_estimates');
    perform public.bump_daily_stat('laundry_queue_estimates');
  end if;
end;
$$;
revoke all on function public.record_laundry_queue_view(boolean, boolean)
  from public, anon;
grant execute on function public.record_laundry_queue_view(boolean, boolean)
  to authenticated;

create or replace function public.admin_laundry_queue_stats()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryQueueViews',
      public.lifetime_stat('laundry_queue_views'),
    'laundryQueueViewsToday',
      public.daily_stat('laundry_queue_views'),
    'laundryQueueEstimates',
      public.lifetime_stat('laundry_queue_estimates'),
    'laundryQueueEstimatesToday',
      public.daily_stat('laundry_queue_estimates'));
end;
$$;
revoke all on function public.admin_laundry_queue_stats()
  from public, anon;
grant execute on function public.admin_laundry_queue_stats()
  to authenticated;

-- Mutual Jam list now also says whether queue-all is on, so the
-- button hides when Admin turns it off. Same overlap-only rules.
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
  v_queue_all boolean := not exists (
    select 1 from public.site_settings
     where key = 'people_mutual_jam_queue_all_enabled'
       and value = 'false');
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_mutual_jam_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false,
      'queueAllEnabled', v_queue_all, 'songs', '[]'::jsonb);
  end if;
  select p.id into v_other from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if v_other is null or v_other = v_me then
    return jsonb_build_object('enabled', true, 'found', false,
      'queueAllEnabled', v_queue_all, 'songs', '[]'::jsonb);
  end if;
  if exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = v_other)
                or (b.blocker_id = v_other and b.blocked_id = v_me)) then
    return jsonb_build_object('enabled', true, 'blocked', true,
      'queueAllEnabled', v_queue_all, 'songs', '[]'::jsonb);
  end if;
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
    'queueAllEnabled', v_queue_all, 'songs', v_songs);
end;
$$;
revoke all on function public.people_mutual_jam(text) from public, anon;
grant execute on function public.people_mutual_jam(text) to authenticated;

-- Queue the whole overlap into a room the caller is a member of.
create or replace function public.queue_mutual_jam_overlap(
  p_username text, p_room_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  v_other uuid;
  v_label text;
  v_base double precision;
  v_total integer := 0;
  v_queued integer := 0;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('people_mutual_jam_enabled',
                           'people_mutual_jam_queue_all_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false,
      'queued', 0, 'skipped', 0);
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  select p.id into v_other from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if v_other is null or v_other = v_me
     or exists (select 1 from public.user_blocks b
                where (b.blocker_id = v_me and b.blocked_id = v_other)
                   or (b.blocker_id = v_other and b.blocked_id = v_me)) then
    return jsonb_build_object('enabled', true,
      'queued', 0, 'skipped', 0);
  end if;
  select '@' || username into v_label from public.user_profiles
   where id = v_me;
  select coalesce(max(sort_order),
    extract(epoch from now()) * 1000) into v_base
  from public.listening_queue where room_code = p_room_code;
  with overlap as (
    select distinct on (k.song_key)
           k.song_key, k.latest, h.provider, h.video_id,
           h.track_url, h.track_title, h.track_subtitle,
           h.track_thumbnail, h.duration_seconds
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
  ), playable as (
    select * from overlap
     where provider = 'youtube'
       and nullif(trim(track_url), '') is not null
  ), counted as (
    select count(*)::integer as total from playable
  ), inserted as (
    insert into public.listening_queue
      (room_code, added_by, added_by_name, provider, video_id,
       track_url, track_title, track_subtitle, track_thumbnail,
       duration_seconds, sort_order)
    select p_room_code, v_me, coalesce(v_label, 'Listener'),
      o.provider, o.video_id, o.track_url, o.track_title,
      o.track_subtitle, o.track_thumbnail, o.duration_seconds,
      v_base + row_number() over (order by o.latest desc) * 1000
    from playable o
    where not exists (
      select 1 from public.listening_queue q
       where q.room_code = p_room_code
         and ((nullif(o.video_id, '') is not null
               and q.video_id = o.video_id)
              or q.track_url = o.track_url))
      and not exists (
      select 1 from public.listening_rooms r
       where r.code = p_room_code
         and ((nullif(o.video_id, '') is not null
               and r.video_id = o.video_id)
              or r.track_url = o.track_url))
    on conflict do nothing
    returning id
  )
  select (select total from counted),
         (select count(*)::integer from inserted)
    into v_total, v_queued;
  perform public.bump_lifetime_stat('mutual_jam_queue_all_uses');
  perform public.bump_daily_stat('mutual_jam_queue_all_uses');
  if v_queued > 0 then
    perform public.bump_lifetime_stat(
      'mutual_jam_queue_all_songs', v_queued::bigint);
    perform public.bump_daily_stat(
      'mutual_jam_queue_all_songs', now(), v_queued::bigint);
  end if;
  return jsonb_build_object('enabled', true,
    'queued', v_queued, 'skipped', greatest(v_total - v_queued, 0));
end;
$$;
revoke all on function public.queue_mutual_jam_overlap(text, text)
  from public, anon;
grant execute on function public.queue_mutual_jam_overlap(text, text)
  to authenticated;

create or replace function public.admin_mutual_jam_queue_all_stats()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mutualJamQueueAllUses',
      public.lifetime_stat('mutual_jam_queue_all_uses'),
    'mutualJamQueueAllUsesToday',
      public.daily_stat('mutual_jam_queue_all_uses'),
    'mutualJamQueueAllSongs',
      public.lifetime_stat('mutual_jam_queue_all_songs'),
    'mutualJamQueueAllSongsToday',
      public.daily_stat('mutual_jam_queue_all_songs'));
end;
$$;
revoke all on function public.admin_mutual_jam_queue_all_stats()
  from public, anon;
grant execute on function public.admin_mutual_jam_queue_all_stats()
  to authenticated;
