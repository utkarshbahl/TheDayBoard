-- Jam setlist builder (v507 BIG) + Home copy weekly review
-- (v507 SMALL). A setlist is picked/reordered from the room
-- queue on the device and saved as the person's own playlist
-- through the existing create_jam_playlist; only counts of
-- setlists saved and songs in them are recorded, never titles
-- or the room. Copying the weekly review records only a count
-- of real copies, never what was in it.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('jam_setlist_enabled', 'true'),
  ('home_weekly_review_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_setlist_saves', 0),
  ('jam_setlist_songs', 0),
  ('home_weekly_review_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_jam_setlist_save(
  p_room_code text, p_count int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
  v_count int := greatest(0, least(coalesce(p_count, 0), 500));
begin
  if v_me is null or v_count = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_setlist_enabled',
                           'jam_playlists_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.listening_rooms r
     where r.code = v_code and r.expires_at > now()
       and (r.host_id = v_me or exists (
         select 1 from public.listening_members m
          where m.room_code = r.code and m.user_id = v_me
            and m.last_seen_at > now() - interval '10 minutes')))
  then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_setlist_saves');
  perform public.bump_daily_stat('jam_setlist_saves');
  perform public.bump_lifetime_stat('jam_setlist_songs', v_count);
end;
$$;
revoke all on function public.record_jam_setlist_save(text, int)
  from public, anon;
grant execute on function public.record_jam_setlist_save(text, int)
  to authenticated;

create or replace function public.admin_jam_setlist_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSetlistSaves', public.lifetime_stat('jam_setlist_saves'),
    'jamSetlistSavesToday', public.daily_stat('jam_setlist_saves'),
    'jamSetlistSongs', public.lifetime_stat('jam_setlist_songs'));
end;
$$;
revoke all on function public.admin_jam_setlist_stats()
  from public, anon;
grant execute on function public.admin_jam_setlist_stats()
  to authenticated;

create or replace function
  public.record_home_weekly_review_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_weekly_review_copy_enabled',
                           'home_weekly_review_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_weekly_review_copies');
  perform public.bump_daily_stat('home_weekly_review_copies');
end;
$$;
revoke all on function public.record_home_weekly_review_copy()
  from public, anon;
grant execute on function public.record_home_weekly_review_copy()
  to authenticated;

create or replace function
  public.admin_home_weekly_review_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'weeklyReviewCopies',
      public.lifetime_stat('home_weekly_review_copies'),
    'weeklyReviewCopiesToday',
      public.daily_stat('home_weekly_review_copies'));
end;
$$;
revoke all on function
  public.admin_home_weekly_review_copy_stats() from public, anon;
grant execute on function
  public.admin_home_weekly_review_copy_stats() to authenticated;

notify pgrst, 'reload schema';
