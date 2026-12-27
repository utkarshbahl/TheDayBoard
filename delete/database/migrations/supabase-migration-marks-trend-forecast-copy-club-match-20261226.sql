-- Academics marks trend forecast (v518 BIG) + People copy
-- club match (v518 SMALL). The forecast is worked out on the
-- device from the person's own marks; only a count of views
-- and subjects shown is recorded, never subjects or marks.
-- Copying club matches is clipboard-only on the device; only
-- a count of real copies and matches in them is recorded,
-- never who matched or the clubs. Lifetime counters only
-- ever grow.

insert into public.site_settings (key, value) values
  ('marks_trend_forecast_enabled', 'true'),
  ('people_club_match_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('marks_trend_forecast_views', 0),
  ('marks_trend_forecast_subjects', 0),
  ('people_club_match_copies', 0),
  ('people_club_match_copy_matches', 0)
on conflict (stat_key) do nothing;

-- Expose trendEnabled on my_marks (entries unchanged).
create or replace function public.my_marks()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'marks_enabled' and value = 'false'),
    'filterEnabled', not exists (select 1 from public.site_settings
      where key = 'marks_filter_enabled' and value = 'false'),
    'trendEnabled', not exists (select 1 from public.site_settings
      where key = 'marks_trend_forecast_enabled'
        and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.mark_json(m)
        order by m.subject, m.created_at)
      from public.academics_marks m where m.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_marks() from public, anon;
grant execute on function public.my_marks() to authenticated;

-- Count only; subjects and marks never leave the device.
-- Needs trend forecast and Marks on, and the caller really
-- has a subject with at least two tests; the subject count
-- is clamped to their own qualifying subjects.
create or replace function public.record_marks_trend_forecast_view(
  p_subjects int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_qualifying int;
  v_subjects int;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('marks_trend_forecast_enabled',
                           'marks_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_qualifying from (
    select m.subject from public.academics_marks m
     where m.user_id = v_me
     group by m.subject having count(*) >= 2) q;
  v_subjects := greatest(0,
    least(coalesce(p_subjects, 0), v_qualifying));
  if v_subjects = 0 then return; end if;
  perform public.bump_lifetime_stat('marks_trend_forecast_views');
  perform public.bump_daily_stat('marks_trend_forecast_views');
  perform public.bump_lifetime_stat(
    'marks_trend_forecast_subjects', v_subjects);
end;
$$;
revoke all on function
  public.record_marks_trend_forecast_view(int) from public, anon;
grant execute on function
  public.record_marks_trend_forecast_view(int) to authenticated;

create or replace function public.admin_marks_trend_forecast_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'marksTrendForecastViews',
      public.lifetime_stat('marks_trend_forecast_views'),
    'marksTrendForecastViewsToday',
      public.daily_stat('marks_trend_forecast_views'),
    'marksTrendForecastSubjects',
      public.lifetime_stat('marks_trend_forecast_subjects'));
end; $$;
revoke all on function public.admin_marks_trend_forecast_stats()
  from public, anon;
grant execute on function public.admin_marks_trend_forecast_stats()
  to authenticated;

-- Expose copyEnabled on my_club_match (matches unchanged:
-- mutual opt-in, shared interested club, blocked excluded).
create or replace function public.my_club_match()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_clubs jsonb := '[]'::jsonb;
  v_opt_in boolean := false;
  v_enabled boolean := public.people_club_match_enabled();
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select coalesce(jsonb_agg(i.club_slug order by i.club_slug),
           '[]'::jsonb)
    into v_clubs
    from public.club_interests i where i.user_id = v_me;
  select o.opt_in into v_opt_in
    from public.people_club_match_optins o where o.user_id = v_me;
  v_opt_in := coalesce(v_opt_in, false);
  if v_enabled and v_opt_in and jsonb_array_length(v_clubs) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', m.user_id, 'username', m.username,
             'sharedClubs', m.shared)
             order by m.shared_count desc, lower(m.username)),
           '[]'::jsonb)
      into v_matches
      from (
        select p.id as user_id, p.username,
          (select jsonb_agg(mine.club_slug order by mine.club_slug)
             from public.club_interests mine
             join public.club_interests theirs
               on theirs.club_slug = mine.club_slug
              and theirs.user_id = o.user_id
            where mine.user_id = v_me) as shared,
          (select count(*)
             from public.club_interests mine
             join public.club_interests theirs
               on theirs.club_slug = mine.club_slug
              and theirs.user_id = o.user_id
            where mine.user_id = v_me) as shared_count
          from public.people_club_match_optins o
          join public.user_profiles p on p.id = o.user_id
         where o.user_id <> v_me and o.opt_in
           and p.is_active = true and p.is_discoverable = true
           and p.username is not null
           and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = o.user_id)
                or (b.blocker_id = o.user_id and b.blocked_id = v_me))
      ) m
     where m.shared_count > 0;
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'people_club_match_copy_enabled'
        and value = 'false'),
    'clubs', v_clubs, 'matches', v_matches);
end; $$;
revoke all on function public.my_club_match() from public, anon;
grant execute on function public.my_club_match() to authenticated;

-- Count only; who matched and clubs never leave the device.
-- Needs copy, club match and club interest on, and the
-- caller opted in.
create or replace function public.record_people_club_match_copy(
  p_matches int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_matches int := greatest(0, least(coalesce(p_matches, 0), 200));
begin
  if v_me is null or v_matches = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('people_club_match_copy_enabled',
                           'people_club_match_enabled',
                           'clubs_interest_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.people_club_match_optins o
     where o.user_id = v_me and o.opt_in)
  then
    return;
  end if;
  perform public.bump_lifetime_stat('people_club_match_copies');
  perform public.bump_daily_stat('people_club_match_copies');
  perform public.bump_lifetime_stat(
    'people_club_match_copy_matches', v_matches);
end;
$$;
revoke all on function public.record_people_club_match_copy(int)
  from public, anon;
grant execute on function public.record_people_club_match_copy(int)
  to authenticated;

create or replace function public.admin_people_club_match_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleClubMatchCopies',
      public.lifetime_stat('people_club_match_copies'),
    'peopleClubMatchCopiesToday',
      public.daily_stat('people_club_match_copies'),
    'peopleClubMatchCopyMatches',
      public.lifetime_stat('people_club_match_copy_matches'));
end; $$;
revoke all on function
  public.admin_people_club_match_copy_stats() from public, anon;
grant execute on function
  public.admin_people_club_match_copy_stats() to authenticated;

notify pgrst, 'reload schema';
