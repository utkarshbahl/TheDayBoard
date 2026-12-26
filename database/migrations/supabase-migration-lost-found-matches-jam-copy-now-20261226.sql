-- Lost & Found match suggestions (v466 BIG) + Jam copy now playing
-- (v466 SMALL). Match scoring happens on the owner's device from
-- approved listings; nothing about a match is sent or stored, only
-- counts of panels shown and suggestions opened. Jam copy records
-- only a count of copies, never the song or room. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('lost_found_matches_enabled', 'true'),
  ('jam_copy_now_playing_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('lost_found_match_views', 0),
  ('lost_found_match_opens', 0),
  ('jam_now_playing_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_lost_found_match(p_kind text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_matches_enabled'
               and value = 'false') then
    return;
  end if;
  if p_kind = 'view' then
    perform public.bump_lifetime_stat('lost_found_match_views');
    perform public.bump_daily_stat('lost_found_match_views');
  elsif p_kind = 'open' then
    perform public.bump_lifetime_stat('lost_found_match_opens');
    perform public.bump_daily_stat('lost_found_match_opens');
  end if;
end;
$$;
revoke all on function public.record_lost_found_match(text)
  from public, anon;
grant execute on function public.record_lost_found_match(text)
  to authenticated;

create or replace function public.admin_lost_found_match_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundMatchViews',
      public.lifetime_stat('lost_found_match_views'),
    'lostFoundMatchViewsToday',
      public.daily_stat('lost_found_match_views'),
    'lostFoundMatchOpens',
      public.lifetime_stat('lost_found_match_opens'),
    'lostFoundMatchOpensToday',
      public.daily_stat('lost_found_match_opens'));
end;
$$;
revoke all on function public.admin_lost_found_match_stats()
  from public, anon;
grant execute on function public.admin_lost_found_match_stats()
  to authenticated;

create or replace function public.record_jam_copy_now_playing()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_copy_now_playing_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_now_playing_copies');
  perform public.bump_daily_stat('jam_now_playing_copies');
end;
$$;
revoke all on function public.record_jam_copy_now_playing()
  from public, anon;
grant execute on function public.record_jam_copy_now_playing()
  to authenticated;

create or replace function public.admin_jam_copy_now_playing_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamNowPlayingCopies',
      public.lifetime_stat('jam_now_playing_copies'),
    'jamNowPlayingCopiesToday',
      public.daily_stat('jam_now_playing_copies'));
end;
$$;
revoke all on function public.admin_jam_copy_now_playing_stats()
  from public, anon;
grant execute on function public.admin_jam_copy_now_playing_stats()
  to authenticated;

notify pgrst, 'reload schema';
