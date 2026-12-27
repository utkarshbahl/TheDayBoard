-- Jam listening wrapped (v468 BIG) + Laundry copy token/status
-- (v468 SMALL). Wrapped aggregates only the caller's own
-- jam_my_history rows for one calendar month (IST); only a count
-- of views is recorded, never songs or artists, nothing public.
-- Copy status is clipboard-only on the device; only a count of
-- copies is recorded, never the token or board. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('jam_wrapped_enabled', 'true'),
  ('laundry_copy_status_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_wrapped_views', 0),
  ('laundry_status_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_jam_wrapped(
  p_month_offset integer default 0)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_offset integer := case when p_month_offset in (0, -1)
                           then p_month_offset else 0 end;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_wrapped_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  v_start := (date_trunc('month',
                (now() at time zone 'Asia/Kolkata'))
              + make_interval(months => v_offset))
             at time zone 'Asia/Kolkata';
  v_end := v_start + interval '1 month';
  perform public.bump_lifetime_stat('jam_wrapped_views');
  perform public.bump_daily_stat('jam_wrapped_views');
  return jsonb_build_object(
    'enabled', true,
    'monthOffset', v_offset,
    'monthLabel', to_char(v_start at time zone 'Asia/Kolkata',
                          'FMMonth YYYY'),
    'total', (select count(*) from public.jam_my_history
              where user_id = v_me
                and created_at >= v_start and created_at < v_end),
    'songs', (select count(distinct coalesce(
                nullif(trim(video_id), ''),
                lower(trim(coalesce(track_title, '')))))
              from public.jam_my_history
              where user_id = v_me
                and created_at >= v_start and created_at < v_end),
    'artists', (select count(distinct lower(trim(track_subtitle)))
                from public.jam_my_history
                where user_id = v_me
                  and created_at >= v_start and created_at < v_end
                  and nullif(trim(coalesce(track_subtitle, '')), '')
                      is not null),
    'activeDays', (select count(distinct
                     (created_at at time zone 'Asia/Kolkata')::date)
                   from public.jam_my_history
                   where user_id = v_me
                     and created_at >= v_start
                     and created_at < v_end),
    'listeningSeconds', (select coalesce(sum(duration_seconds), 0)
                         from public.jam_my_history
                         where user_id = v_me
                           and created_at >= v_start
                           and created_at < v_end),
    'topSongs', coalesce((
      select jsonb_agg(song order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', nullif(trim(max(track_title)), ''),
                 'artist', nullif(trim(max(track_subtitle)), ''),
                 'count', count(*)) as song,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me
          and created_at >= v_start and created_at < v_end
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
        where user_id = v_me
          and created_at >= v_start and created_at < v_end
          and nullif(trim(coalesce(track_subtitle, '')), '') is not null
        group by lower(trim(track_subtitle))
      ) ranked), '[]'::jsonb));
end;
$$;
revoke all on function public.my_jam_wrapped(integer)
  from public, anon;
grant execute on function public.my_jam_wrapped(integer)
  to authenticated;

create or replace function public.admin_jam_wrapped_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamWrappedViews', public.lifetime_stat('jam_wrapped_views'),
    'jamWrappedViewsToday', public.daily_stat('jam_wrapped_views'),
    'jamWrappedPeople', (select count(distinct user_id)
                         from public.jam_my_history
                         where created_at >=
                           (date_trunc('month',
                              (now() at time zone 'Asia/Kolkata'))
                            - interval '1 month')
                           at time zone 'Asia/Kolkata'));
end;
$$;
revoke all on function public.admin_jam_wrapped_stats()
  from public, anon;
grant execute on function public.admin_jam_wrapped_stats()
  to authenticated;

create or replace function public.record_laundry_copy_status()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_copy_status_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('laundry_status_copies');
  perform public.bump_daily_stat('laundry_status_copies');
end;
$$;
revoke all on function public.record_laundry_copy_status()
  from public, anon;
grant execute on function public.record_laundry_copy_status()
  to authenticated;

create or replace function public.admin_laundry_copy_status_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryStatusCopies',
      public.lifetime_stat('laundry_status_copies'),
    'laundryStatusCopiesToday',
      public.daily_stat('laundry_status_copies'));
end;
$$;
revoke all on function public.admin_laundry_copy_status_stats()
  from public, anon;
grant execute on function public.admin_laundry_copy_status_stats()
  to authenticated;

notify pgrst, 'reload schema';
