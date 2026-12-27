-- Coding peer study plan (v482 BIG) + Jam lyrics copy
-- (v482 SMALL). The plan is built on the device from your own
-- DSA topics/log and a peer log you can already see; your topics
-- are never shown to the peer and no counts are public. Only
-- plan-view counts are recorded, never the peer or the plan.
-- Copy lyrics is clipboard text of the lyrics view on screen;
-- count-only, never the song or the lyrics.

insert into public.site_settings (key, value) values
  ('coding_peer_study_plan_enabled', 'true'),
  ('jam_lyrics_copy_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.record_coding_peer_study_plan()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_peer_study_plan_enabled',
                           'coding_peer_log_enabled',
                           'coding_problem_log_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('coding_peer_study_plans');
  perform public.bump_daily_stat('coding_peer_study_plans');
end;
$$;
revoke all on function public.record_coding_peer_study_plan()
  from public, anon;
grant execute on function public.record_coding_peer_study_plan()
  to authenticated;

create or replace function public.admin_coding_peer_study_plan_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peerStudyPlans',
      public.lifetime_stat('coding_peer_study_plans'),
    'peerStudyPlansToday',
      public.daily_stat('coding_peer_study_plans'));
end;
$$;
revoke all on function public.admin_coding_peer_study_plan_stats()
  from public, anon;
grant execute on function public.admin_coding_peer_study_plan_stats()
  to authenticated;

create or replace function public.record_jam_lyrics_copy()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_lyrics_copy_enabled',
                           'jam_lyrics_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('jam_lyrics_copies');
  perform public.bump_daily_stat('jam_lyrics_copies');
end;
$$;
revoke all on function public.record_jam_lyrics_copy()
  from public, anon;
grant execute on function public.record_jam_lyrics_copy()
  to authenticated;

create or replace function public.admin_jam_lyrics_copy_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamLyricsCopies',
      public.lifetime_stat('jam_lyrics_copies'),
    'jamLyricsCopiesToday',
      public.daily_stat('jam_lyrics_copies'));
end;
$$;
revoke all on function public.admin_jam_lyrics_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_lyrics_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
