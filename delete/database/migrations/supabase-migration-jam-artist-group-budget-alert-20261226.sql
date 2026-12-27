-- Jam artist page (v446 BIG) + Split group budget alert line
-- (v446 SMALL). Artist page aggregates only the caller's own
-- jam_my_history rows for one artist (track subtitle), plain
-- text, private; Queue all queues that artist's songs from the
-- caller's history into a room they are in, skipping songs
-- already queued or playing. The group budget alert line is
-- computed on-device from groups the caller belongs to; only a
-- count of views is recorded, never group names or amounts.
-- Lifetime counters only ever grow; no ratings/polls/public
-- counts/close friends/shares/reminders.

insert into public.site_settings (key, value) values
  ('jam_artist_enabled', 'true'),
  ('split_group_budget_alert_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_artist_views', 0),
  ('jam_artist_queue_all_uses', 0),
  ('jam_artist_queue_all_songs', 0),
  ('split_group_budget_alert_views', 0)
on conflict (stat_key) do nothing;

create or replace function public.jam_artist_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('jam_artist_enabled', 'jam_my_history_enabled')
      and value = 'false');
$$;
revoke all on function public.jam_artist_enabled() from public, anon;
grant execute on function public.jam_artist_enabled() to authenticated;

-- Own history for one artist only, songs deduped, most-played
-- first. Artist names are never stored in counters.
create or replace function public.my_jam_artist(p_artist text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_artist text := trim(coalesce(p_artist, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_artist_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if v_artist = '' or char_length(v_artist) > 300 then
    return jsonb_build_object('enabled', true, 'artist', v_artist,
      'total', 0, 'songs', '[]'::jsonb);
  end if;
  perform public.bump_lifetime_stat('jam_artist_views');
  perform public.bump_daily_stat('jam_artist_views');
  return jsonb_build_object(
    'enabled', true,
    'artist', coalesce((
      select trim(max(track_subtitle)) from public.jam_my_history
       where user_id = v_me
         and lower(trim(track_subtitle)) = lower(v_artist)), v_artist),
    'total', (select count(*) from public.jam_my_history
               where user_id = v_me
                 and lower(trim(track_subtitle)) = lower(v_artist)),
    'songs', coalesce((
      select jsonb_agg(song order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', nullif(trim(max(track_title)), ''),
                 'count', count(*)) as song,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me
          and lower(trim(track_subtitle)) = lower(v_artist)
        group by coalesce(nullif(trim(video_id), ''),
                          lower(trim(coalesce(track_title, ''))))
      ) ranked), '[]'::jsonb));
end;
$$;
revoke all on function public.my_jam_artist(text) from public, anon;
grant execute on function public.my_jam_artist(text) to authenticated;

-- Queue all of that artist's songs from my history into a room
-- I am a member of, skipping queued/playing duplicates.
create or replace function public.queue_jam_artist(
  p_artist text, p_room_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_artist text := trim(coalesce(p_artist, ''));
  v_label text;
  v_base double precision;
  v_total integer := 0;
  v_queued integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_artist_enabled() then
    return jsonb_build_object('enabled', false, 'queued', 0, 'skipped', 0);
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if v_artist = '' or char_length(v_artist) > 300 then
    return jsonb_build_object('enabled', true, 'queued', 0, 'skipped', 0);
  end if;
  select '@' || username into v_label from public.user_profiles
   where id = v_me;
  select coalesce(max(sort_order), extract(epoch from now()) * 1000)
    into v_base
  from public.listening_queue where room_code = p_room_code;
  with mine as (
    select distinct on (k.song_key)
           k.song_key, k.latest, h.provider, h.video_id,
           h.track_url, h.track_title, h.track_subtitle,
           h.track_thumbnail, h.duration_seconds
      from (
        select coalesce(nullif(h.video_id, ''), h.track_url,
                        lower(trim(h.track_title))) as song_key,
               max(h.created_at) as latest
          from public.jam_my_history h
         where h.user_id = v_me
           and lower(trim(h.track_subtitle)) = lower(v_artist)
           and nullif(trim(h.track_title), '') is not null
         group by 1
      ) k
      join public.jam_my_history h
        on coalesce(nullif(h.video_id, ''), h.track_url,
                    lower(trim(h.track_title))) = k.song_key
       and h.user_id = v_me
       and lower(trim(h.track_subtitle)) = lower(v_artist)
       and nullif(trim(h.track_title), '') is not null
     order by k.song_key, h.created_at desc
  ), playable as (
    select * from mine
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
  perform public.bump_lifetime_stat('jam_artist_queue_all_uses');
  perform public.bump_daily_stat('jam_artist_queue_all_uses');
  if v_queued > 0 then
    perform public.bump_lifetime_stat(
      'jam_artist_queue_all_songs', v_queued::bigint);
    perform public.bump_daily_stat(
      'jam_artist_queue_all_songs', now(), v_queued::bigint);
  end if;
  return jsonb_build_object('enabled', true,
    'queued', v_queued, 'skipped', greatest(v_total - v_queued, 0));
end;
$$;
revoke all on function public.queue_jam_artist(text, text)
  from public, anon;
grant execute on function public.queue_jam_artist(text, text)
  to authenticated;

create or replace function public.admin_jam_artist_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamArtistViews', public.lifetime_stat('jam_artist_views'),
    'jamArtistViewsToday', public.daily_stat('jam_artist_views'),
    'jamArtistQueueAllUses',
      public.lifetime_stat('jam_artist_queue_all_uses'),
    'jamArtistQueueAllUsesToday',
      public.daily_stat('jam_artist_queue_all_uses'),
    'jamArtistQueueAllSongs',
      public.lifetime_stat('jam_artist_queue_all_songs'),
    'jamArtistQueueAllSongsToday',
      public.daily_stat('jam_artist_queue_all_songs'));
end;
$$;
revoke all on function public.admin_jam_artist_stats()
  from public, anon;
grant execute on function public.admin_jam_artist_stats()
  to authenticated;

-- my_split_group_budgets gains alertEnabled (v445 body otherwise
-- unchanged).
create or replace function public.my_split_group_budgets()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.split_group_budgets_enabled(),
    'alertEnabled', public.split_group_budgets_enabled()
      and not exists (select 1 from public.site_settings
        where key = 'split_group_budget_alert_enabled'
          and value = 'false'),
    'budgets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'groupId', b.group_id, 'amount', b.amount,
        'setBy', b.set_by, 'setByUsername', p.username))
      from public.split_group_budgets b
      left join public.user_profiles p on p.id = b.set_by
      where public.is_split_group_member(b.group_id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_group_budgets() from public, anon;
grant execute on function public.my_split_group_budgets() to authenticated;

-- Count-only: group names and amounts never leave the device.
create or replace function public.record_split_group_budget_alert_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_groups_enabled',
                           'split_group_budgets_enabled',
                           'split_group_budget_alert_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_group_budget_alert_views');
  perform public.bump_daily_stat('split_group_budget_alert_views');
end;
$$;
revoke all on function public.record_split_group_budget_alert_view()
  from public, anon;
grant execute on function public.record_split_group_budget_alert_view()
  to authenticated;

create or replace function public.admin_split_group_budget_alert_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupBudgetAlertViews',
      public.lifetime_stat('split_group_budget_alert_views'),
    'splitGroupBudgetAlertViewsToday',
      public.daily_stat('split_group_budget_alert_views'));
end;
$$;
revoke all on function public.admin_split_group_budget_alert_stats()
  from public, anon;
grant execute on function public.admin_split_group_budget_alert_stats()
  to authenticated;

notify pgrst, 'reload schema';
