-- Split expense anomaly detector (v520 BIG) + Jam copy
-- duplicate cleaner report (v520 SMALL). The detector is
-- worked out on the person's device from their own expenses
-- (possible duplicates and unusually large expenses); only
-- counts of views, duplicate groups and large expenses shown
-- are recorded, never names or amounts. Copying the duplicate
-- report is clipboard-only on the device; only counts of real
-- copies, groups and copies in them are recorded, never
-- titles or rooms. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('split_anomaly_enabled', 'true'),
  ('jam_queue_duplicate_cleaner_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_anomaly_views', 0),
  ('split_anomaly_duplicates_shown', 0),
  ('split_anomaly_large_shown', 0),
  ('jam_queue_duplicate_cleaner_copies', 0),
  ('jam_queue_duplicate_cleaner_copy_groups', 0),
  ('jam_queue_duplicate_cleaner_copy_copies', 0)
on conflict (stat_key) do nothing;

-- Count-only: expense check viewed. Off blocks counting;
-- shown counts are clamped, names/amounts never sent.
create or replace function public.record_split_anomaly_view(
  p_duplicates integer default 0, p_large integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_anomaly_enabled', 'split_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_anomaly_views');
  perform public.bump_daily_stat('split_anomaly_views');
  perform public.bump_lifetime_stat('split_anomaly_duplicates_shown',
    greatest(0, least(coalesce(p_duplicates, 0), 200)));
  perform public.bump_lifetime_stat('split_anomaly_large_shown',
    greatest(0, least(coalesce(p_large, 0), 200)));
end;
$$;
revoke all on function public.record_split_anomaly_view(integer, integer)
  from public, anon;
grant execute on function public.record_split_anomaly_view(integer, integer)
  to authenticated;

create or replace function public.admin_split_anomaly_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitAnomalyViews', public.lifetime_stat('split_anomaly_views'),
    'splitAnomalyViewsToday', public.daily_stat('split_anomaly_views'),
    'splitAnomalyDuplicatesShown',
      public.lifetime_stat('split_anomaly_duplicates_shown'),
    'splitAnomalyLargeShown',
      public.lifetime_stat('split_anomaly_large_shown'));
end; $$;
revoke all on function public.admin_split_anomaly_stats()
  from public, anon;
grant execute on function public.admin_split_anomaly_stats()
  to authenticated;

-- Count-only: duplicate report copied by a room member.
-- Needs copy, cleaner and duplicate check on; group/copy
-- counts are clamped to the room's real queue size.
create or replace function
  public.record_jam_queue_duplicate_cleaner_copy(
    p_room_code text, p_groups integer default 0,
    p_copies integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_queue integer;
  v_groups integer;
  v_copies integer;
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_queue_duplicate_cleaner_copy_enabled',
                           'jam_queue_duplicate_cleaner_enabled',
                           'jam_queue_duplicates_enabled')
               and value = 'false') then
    return;
  end if;
  if not public.is_listening_member(p_room_code) then return; end if;
  select count(*) into v_queue from public.listening_queue
   where room_code = p_room_code;
  v_groups := greatest(0, least(coalesce(p_groups, 0), v_queue));
  v_copies := greatest(0, least(coalesce(p_copies, 0), v_queue));
  if v_groups = 0 or v_copies < v_groups * 2 then return; end if;
  perform public.bump_lifetime_stat(
    'jam_queue_duplicate_cleaner_copies');
  perform public.bump_daily_stat(
    'jam_queue_duplicate_cleaner_copies');
  perform public.bump_lifetime_stat(
    'jam_queue_duplicate_cleaner_copy_groups', v_groups);
  perform public.bump_lifetime_stat(
    'jam_queue_duplicate_cleaner_copy_copies', v_copies);
end;
$$;
revoke all on function
  public.record_jam_queue_duplicate_cleaner_copy(text, integer, integer)
  from public, anon;
grant execute on function
  public.record_jam_queue_duplicate_cleaner_copy(text, integer, integer)
  to authenticated;

create or replace function
  public.admin_jam_queue_duplicate_cleaner_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueDuplicateCleanerCopies',
      public.lifetime_stat('jam_queue_duplicate_cleaner_copies'),
    'jamQueueDuplicateCleanerCopiesToday',
      public.daily_stat('jam_queue_duplicate_cleaner_copies'),
    'jamQueueDuplicateCleanerCopyGroups',
      public.lifetime_stat('jam_queue_duplicate_cleaner_copy_groups'),
    'jamQueueDuplicateCleanerCopyCopies',
      public.lifetime_stat('jam_queue_duplicate_cleaner_copy_copies'));
end; $$;
revoke all on function
  public.admin_jam_queue_duplicate_cleaner_copy_stats()
  from public, anon;
grant execute on function
  public.admin_jam_queue_duplicate_cleaner_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
