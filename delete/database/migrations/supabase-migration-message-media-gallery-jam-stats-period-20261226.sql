-- Messages media gallery (v442 BIG) + Jam stats period filter
-- (v442 SMALL). Gallery lists photos/files of one conversation
-- for participants only; only opens are counted, never names.
-- Period filter aggregates only the caller's own jam_my_history
-- rows (week = last 7 days, month = last 30 days, all = ever);
-- only how often each period is picked is counted. Lifetime
-- counters only ever grow; nothing public, no shares/reminders.

insert into public.site_settings (key, value) values
  ('private_message_media_gallery_enabled', 'true'),
  ('jam_my_stats_period_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_media_gallery_opens', 0),
  ('jam_my_stats_period_week', 0),
  ('jam_my_stats_period_month', 0),
  ('jam_my_stats_period_all', 0)
on conflict (stat_key) do nothing;

create or replace function public.conversation_media_gallery(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_media_gallery_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'items', '[]'::jsonb);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  perform public.bump_lifetime_stat('message_media_gallery_opens');
  perform public.bump_daily_stat('message_media_gallery_opens');
  return jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      select jsonb_agg(item order by created_at desc)
      from (
        select distinct on (attachment_path)
          jsonb_build_object(
            'message_id', message_id,
            'attachment_path', attachment_path,
            'attachment_name', attachment_name,
            'attachment_type', attachment_type,
            'attachment_size', attachment_size,
            'created_at', created_at) as item,
          created_at
        from (
          select a.message_id, a.attachment_path, a.attachment_name,
                 a.attachment_type, a.attachment_size, m.created_at
          from public.direct_message_attachments a
          join public.direct_messages m on m.id = a.message_id
          where m.conversation_id = p_conversation_id
            and m.deleted_at is null
            and (m.expires_at is null or m.expires_at > now())
          union all
          select m.id, m.attachment_path, m.attachment_name,
                 m.attachment_type, m.attachment_size, m.created_at
          from public.direct_messages m
          where m.conversation_id = p_conversation_id
            and m.deleted_at is null
            and (m.expires_at is null or m.expires_at > now())
            and nullif(trim(coalesce(m.attachment_path, '')), '')
                is not null
        ) shared
        order by attachment_path, created_at desc
      ) deduped), '[]'::jsonb));
end;
$$;
revoke all on function public.conversation_media_gallery(uuid)
  from public, anon;
grant execute on function public.conversation_media_gallery(uuid)
  to authenticated;

create or replace function public.admin_message_media_gallery_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mediaGalleryOpens',
      public.lifetime_stat('message_media_gallery_opens'),
    'mediaGalleryOpensToday',
      public.daily_stat('message_media_gallery_opens'),
    'mediaGalleryItems', (
      select count(distinct attachment_path) from (
        select a.attachment_path
        from public.direct_message_attachments a
        join public.direct_messages m on m.id = a.message_id
        where m.deleted_at is null
        union all
        select m.attachment_path from public.direct_messages m
        where m.deleted_at is null
          and nullif(trim(coalesce(m.attachment_path, '')), '')
              is not null
      ) shared));
end;
$$;
revoke all on function public.admin_message_media_gallery_stats()
  from public, anon;
grant execute on function public.admin_message_media_gallery_stats()
  to authenticated;

-- Listening stats gain a period; default keeps old calls working.
drop function if exists public.my_jam_listening_stats();
create or replace function public.my_jam_listening_stats(
  p_period text default 'all')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_period text := case when p_period in ('week', 'month')
                        then p_period else 'all' end;
  v_since timestamptz;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_my_stats_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_my_stats_period_enabled'
               and value = 'false') then
    v_period := 'all';
  else
    perform public.bump_lifetime_stat(
      'jam_my_stats_period_' || v_period);
  end if;
  v_since := case v_period
    when 'week' then now() - interval '7 days'
    when 'month' then now() - interval '30 days'
    else '-infinity'::timestamptz end;
  perform public.bump_lifetime_stat('jam_my_stats_views');
  perform public.bump_daily_stat('jam_my_stats_views');
  return jsonb_build_object(
    'enabled', true,
    'period', v_period,
    'total', (select count(*) from public.jam_my_history
              where user_id = v_me and created_at >= v_since),
    'songs', (select count(distinct coalesce(
                nullif(trim(video_id), ''),
                lower(trim(coalesce(track_title, '')))))
              from public.jam_my_history
              where user_id = v_me and created_at >= v_since),
    'artists', (select count(distinct lower(trim(track_subtitle)))
                from public.jam_my_history
                where user_id = v_me and created_at >= v_since
                  and nullif(trim(coalesce(track_subtitle, '')), '')
                      is not null),
    'topSongs', coalesce((
      select jsonb_agg(song order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', nullif(trim(max(track_title)), ''),
                 'artist', nullif(trim(max(track_subtitle)), ''),
                 'count', count(*)) as song,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me and created_at >= v_since
        group by coalesce(nullif(trim(video_id), ''),
                          lower(trim(coalesce(track_title, ''))))
      ) ranked), '[]'::jsonb),
    'topArtists', coalesce((
      select jsonb_agg(artist order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', trim(max(track_subtitle)),
                 'count', count(*)) as artist,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me and created_at >= v_since
          and nullif(trim(coalesce(track_subtitle, '')), '') is not null
        group by lower(trim(track_subtitle))
      ) ranked), '[]'::jsonb));
end;
$$;
revoke all on function public.my_jam_listening_stats(text)
  from public, anon;
grant execute on function public.my_jam_listening_stats(text)
  to authenticated;

create or replace function public.admin_jam_my_stats_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamMyStatsViews', public.lifetime_stat('jam_my_stats_views'),
    'jamMyStatsViewsToday', public.daily_stat('jam_my_stats_views'),
    'jamMyStatsPeople', (select count(distinct user_id)
                         from public.jam_my_history),
    'jamMyStatsPeriodWeek',
      public.lifetime_stat('jam_my_stats_period_week'),
    'jamMyStatsPeriodMonth',
      public.lifetime_stat('jam_my_stats_period_month'),
    'jamMyStatsPeriodAll',
      public.lifetime_stat('jam_my_stats_period_all'));
end;
$$;
revoke all on function public.admin_jam_my_stats_stats()
  from public, anon;
grant execute on function public.admin_jam_my_stats_stats()
  to authenticated;

notify pgrst, 'reload schema';
