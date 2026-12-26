-- Bus live arrival board (v490 BIG) + People copy study
-- subjects (v490 SMALL). The board combines next buses across a
-- person's own favourite stops (kept on their device); only a
-- count of board views is recorded, never stops. Subject copies
-- are clipboard-only on the device; only a count is recorded,
-- never subjects. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('bus_arrival_board_enabled', 'true'),
  ('people_copy_study_subjects_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_arrival_board_views', 0),
  ('people_study_subject_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_bus_arrival_board_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('bus_stop_favourites_enabled',
                           'bus_arrival_board_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('bus_arrival_board_views');
  perform public.bump_daily_stat('bus_arrival_board_views');
end; $$;
revoke all on function public.record_bus_arrival_board_view()
  from public, anon;
grant execute on function public.record_bus_arrival_board_view()
  to authenticated;

create or replace function public.admin_bus_arrival_board_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busArrivalBoardViews',
      public.lifetime_stat('bus_arrival_board_views'),
    'busArrivalBoardViewsToday',
      public.daily_stat('bus_arrival_board_views'));
end; $$;
revoke all on function public.admin_bus_arrival_board_stats()
  from public, anon;
grant execute on function public.admin_bus_arrival_board_stats()
  to authenticated;

create or replace function public.record_people_copy_study_subjects()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('people_study_group_enabled',
                           'people_copy_study_subjects_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('people_study_subject_copies');
  perform public.bump_daily_stat('people_study_subject_copies');
end; $$;
revoke all on function public.record_people_copy_study_subjects()
  from public, anon;
grant execute on function public.record_people_copy_study_subjects()
  to authenticated;

create or replace function public.admin_people_copy_study_subjects_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleStudySubjectCopies',
      public.lifetime_stat('people_study_subject_copies'),
    'peopleStudySubjectCopiesToday',
      public.daily_stat('people_study_subject_copies'));
end; $$;
revoke all on function public.admin_people_copy_study_subjects_stats()
  from public, anon;
grant execute on function public.admin_people_copy_study_subjects_stats()
  to authenticated;

notify pgrst, 'reload schema';
