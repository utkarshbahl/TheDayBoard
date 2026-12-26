-- Jam duplicate cleaner (v519 BIG) + Academics copy marks
-- trend (v519 SMALL). The cleaner lets anyone in a room review
-- duplicate groups in the queue (same normalised title, or the
-- exact same song twice), choose which copy stays and merge
-- them: the keeper takes the group's earliest spot, every vote
-- moves onto it (one per person) and a Play next set on a
-- removed copy moves too. Only counts are recorded, never
-- titles or rooms. Copying the marks trend is clipboard-only
-- on the device; only a count of real copies and subjects in
-- them is recorded, never subjects or marks. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('jam_queue_duplicate_cleaner_enabled', 'true'),
  ('marks_trend_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_queue_duplicate_cleaner_uses', 0),
  ('jam_queue_duplicate_cleaner_groups', 0),
  ('jam_queue_duplicate_cleaner_removed', 0),
  ('jam_queue_duplicate_cleaner_votes_kept', 0),
  ('marks_trend_copies', 0),
  ('marks_trend_copy_subjects', 0)
on conflict (stat_key) do nothing;

-- Merge the chosen duplicate groups in one room's queue. Each
-- group names a keeper and the copies to remove; every removed
-- copy must really be a duplicate of the keeper or of another
-- copy in its group (same normalised title, video or link).
create or replace function public.clean_jam_queue_duplicates(
  p_room_code text, p_groups jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_all uuid[];
  v_groups_cleaned integer := 0;
  v_removed integer := 0;
  v_votes_kept integer := 0;
  g jsonb;
  v_keeper uuid;
  v_remove uuid[];
  v_keeper_row public.listening_queue%rowtype;
  v_earliest_sort double precision;
  v_play_next record;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_queue_duplicates_enabled',
                           'jam_queue_duplicate_cleaner_enabled')
               and value = 'false') then
    raise exception 'Duplicate cleaner is currently turned off';
  end if;
  if not exists (select 1 from public.listening_members
                 where room_code = p_room_code and user_id = v_me) then
    raise exception 'Join the room first';
  end if;
  if p_groups is null or jsonb_typeof(p_groups) <> 'array'
     or jsonb_array_length(p_groups) = 0 then
    raise exception 'Check the duplicates and try again';
  end if;
  select array_agg(distinct id) into v_all from (
    select (grp ->> 'keeper_id')::uuid as id
      from jsonb_array_elements(p_groups) grp
    union all
    select (elem)::uuid
      from jsonb_array_elements(p_groups) grp,
           jsonb_array_elements_text(
             coalesce(grp -> 'remove_ids', '[]'::jsonb)) elem
  ) ids;
  if v_all is null or exists (
    select 1 from unnest(v_all) id
    where not exists (select 1 from public.listening_queue q
                      where q.id = id and q.room_code = p_room_code)
  ) then
    raise exception 'Those songs are no longer in the queue';
  end if;
  -- Lock every involved row in one order before changing any.
  perform 1 from public.listening_queue q
   where q.id = any (v_all) order by q.id for update;

  for g in select value from jsonb_array_elements(p_groups) loop
    v_keeper := (g ->> 'keeper_id')::uuid;
    select array_agg(distinct (elem)::uuid) into v_remove
      from jsonb_array_elements_text(
        coalesce(g -> 'remove_ids', '[]'::jsonb)) elem
     where (elem)::uuid <> v_keeper;
    if v_remove is null or array_length(v_remove, 1) = 0 then
      continue;
    end if;
    select * into v_keeper_row from public.listening_queue q
     where q.id = v_keeper and q.room_code = p_room_code;
    if not found then continue; end if;
    -- Every removed copy must duplicate the keeper or a copy
    -- already in this group; anything else aborts the clean.
    if exists (
      select 1 from public.listening_queue r
       where r.id = any (v_remove)
         and not exists (
           select 1 from public.listening_queue o
            where (o.id = v_keeper or o.id = any (v_remove))
              and o.id <> r.id
              and (
                (public.jam_normalized_track_title(r.track_title) <> ''
                 and public.jam_normalized_track_title(r.track_title)
                   = public.jam_normalized_track_title(o.track_title))
                or (coalesce(r.video_id, '') <> ''
                    and r.video_id = o.video_id)
                or (coalesce(r.track_url, '') <> ''
                    and r.track_url = o.track_url)
              ))
    ) then
      raise exception 'Those songs are not duplicates';
    end if;
    select min(q.sort_order) into v_earliest_sort
      from public.listening_queue q
     where q.id = v_keeper or q.id = any (v_remove);
    select q.play_next_at, q.play_next_by, q.play_next_by_name
      into v_play_next
      from public.listening_queue q
     where q.id = any (v_remove) and q.play_next_at is not null
     order by q.play_next_at limit 1;
    insert into public.listening_queue_votes
      (queue_id, room_code, user_id)
    select distinct v_keeper, p_room_code, v.user_id
      from public.listening_queue_votes v
     where v.queue_id = any (v_remove)
    on conflict do nothing;
    get diagnostics v_count = row_count;
    v_votes_kept := v_votes_kept + v_count;
    update public.listening_queue q set
      sort_order = coalesce(v_earliest_sort, q.sort_order),
      play_next_at = coalesce(q.play_next_at, v_play_next.play_next_at),
      play_next_by = coalesce(q.play_next_by, v_play_next.play_next_by),
      play_next_by_name = coalesce(q.play_next_by_name,
        v_play_next.play_next_by_name)
     where q.id = v_keeper;
    delete from public.listening_queue q where q.id = any (v_remove);
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_groups_cleaned := v_groups_cleaned + 1;
      v_removed := v_removed + v_count;
    end if;
  end loop;

  if v_removed > 0 then
    perform public.bump_lifetime_stat(
      'jam_queue_duplicate_cleaner_uses');
    perform public.bump_lifetime_stat(
      'jam_queue_duplicate_cleaner_groups', v_groups_cleaned);
    perform public.bump_lifetime_stat(
      'jam_queue_duplicate_cleaner_removed', v_removed);
    perform public.bump_daily_stat(
      'jam_queue_duplicate_cleaner_removed', now(), v_removed);
    perform public.bump_lifetime_stat(
      'jam_queue_duplicate_cleaner_votes_kept', v_votes_kept);
  end if;
  return jsonb_build_object('groups', v_groups_cleaned,
    'removed', v_removed, 'votesKept', v_votes_kept);
end;
$$;
revoke all on function
  public.clean_jam_queue_duplicates(text, jsonb) from public, anon;
grant execute on function
  public.clean_jam_queue_duplicates(text, jsonb) to authenticated;

create or replace function
  public.admin_jam_queue_duplicate_cleaner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueDuplicateCleanerUses',
      public.lifetime_stat('jam_queue_duplicate_cleaner_uses'),
    'jamQueueDuplicateCleanerGroups',
      public.lifetime_stat('jam_queue_duplicate_cleaner_groups'),
    'jamQueueDuplicateCleanerRemoved',
      public.lifetime_stat('jam_queue_duplicate_cleaner_removed'),
    'jamQueueDuplicateCleanerRemovedToday',
      public.daily_stat('jam_queue_duplicate_cleaner_removed'),
    'jamQueueDuplicateCleanerVotesKept',
      public.lifetime_stat('jam_queue_duplicate_cleaner_votes_kept'));
end; $$;
revoke all on function
  public.admin_jam_queue_duplicate_cleaner_stats() from public, anon;
grant execute on function
  public.admin_jam_queue_duplicate_cleaner_stats() to authenticated;

-- Expose trendCopyEnabled on my_marks (entries unchanged).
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
    'trendCopyEnabled', not exists (select 1 from public.site_settings
      where key = 'marks_trend_copy_enabled'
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
-- Needs copy, trend forecast and Marks on, and the caller
-- really has a subject with at least two tests; the subject
-- count is clamped to their own qualifying subjects.
create or replace function public.record_marks_trend_copy(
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
             where key in ('marks_trend_copy_enabled',
                           'marks_trend_forecast_enabled',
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
  perform public.bump_lifetime_stat('marks_trend_copies');
  perform public.bump_daily_stat('marks_trend_copies');
  perform public.bump_lifetime_stat(
    'marks_trend_copy_subjects', v_subjects);
end;
$$;
revoke all on function public.record_marks_trend_copy(int)
  from public, anon;
grant execute on function public.record_marks_trend_copy(int)
  to authenticated;

create or replace function public.admin_marks_trend_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'marksTrendCopies', public.lifetime_stat('marks_trend_copies'),
    'marksTrendCopiesToday', public.daily_stat('marks_trend_copies'),
    'marksTrendCopySubjects',
      public.lifetime_stat('marks_trend_copy_subjects'));
end; $$;
revoke all on function public.admin_marks_trend_copy_stats()
  from public, anon;
grant execute on function public.admin_marks_trend_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
