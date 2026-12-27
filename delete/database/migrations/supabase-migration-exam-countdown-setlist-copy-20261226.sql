-- Academics exam countdown planner (v508 BIG) + Jam copy
-- setlist (v508 SMALL). The countdown board is built on the
-- device from the person's own exam planner rows; only a count
-- of views and exams shown is recorded, never subjects, topics
-- or dates. Copying a setlist records only a count of real
-- copies and songs in them, never titles or the room.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('exam_countdown_enabled', 'true'),
  ('jam_setlist_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('exam_countdown_views', 0),
  ('exam_countdown_exams_shown', 0),
  ('jam_setlist_copies', 0),
  ('jam_setlist_copy_songs', 0)
on conflict (stat_key) do nothing;

-- Exam planner state now also reports the countdown toggle.
create or replace function public.my_exam_planner()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'exam_planner_enabled' and value = 'false'),
    'sortEnabled', not exists (select 1 from public.site_settings
      where key = 'exam_planner_sort_enabled' and value = 'false'),
    'countdownEnabled', not exists (select 1 from public.site_settings
      where key = 'exam_countdown_enabled' and value = 'false'),
    'subjects', coalesce((select jsonb_agg(
        public.exam_planner_subject_json(s)
        order by s.exam_date, lower(s.subject))
      from public.exam_planner_subjects s where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_exam_planner() from public, anon;
grant execute on function public.my_exam_planner() to authenticated;

create or replace function public.record_exam_countdown_view(
  p_count int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_count int := greatest(0, least(coalesce(p_count, 0), 20));
begin
  if v_me is null or v_count = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('exam_countdown_enabled',
                           'exam_planner_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.exam_planner_subjects s
     where s.user_id = v_me
       and s.exam_date >= (now() at time zone 'Asia/Kolkata')::date)
  then
    return;
  end if;
  perform public.bump_lifetime_stat('exam_countdown_views');
  perform public.bump_daily_stat('exam_countdown_views');
  perform public.bump_lifetime_stat(
    'exam_countdown_exams_shown', v_count);
end;
$$;
revoke all on function public.record_exam_countdown_view(int)
  from public, anon;
grant execute on function public.record_exam_countdown_view(int)
  to authenticated;

create or replace function public.admin_exam_countdown_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'examCountdownViews',
      public.lifetime_stat('exam_countdown_views'),
    'examCountdownViewsToday',
      public.daily_stat('exam_countdown_views'),
    'examCountdownExamsShown',
      public.lifetime_stat('exam_countdown_exams_shown'));
end;
$$;
revoke all on function public.admin_exam_countdown_stats()
  from public, anon;
grant execute on function public.admin_exam_countdown_stats()
  to authenticated;

create or replace function public.record_jam_setlist_copy(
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
             where key in ('jam_setlist_copy_enabled',
                           'jam_setlist_enabled')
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
  perform public.bump_lifetime_stat('jam_setlist_copies');
  perform public.bump_daily_stat('jam_setlist_copies');
  perform public.bump_lifetime_stat('jam_setlist_copy_songs', v_count);
end;
$$;
revoke all on function public.record_jam_setlist_copy(text, int)
  from public, anon;
grant execute on function public.record_jam_setlist_copy(text, int)
  to authenticated;

create or replace function public.admin_jam_setlist_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSetlistCopies', public.lifetime_stat('jam_setlist_copies'),
    'jamSetlistCopiesToday', public.daily_stat('jam_setlist_copies'),
    'jamSetlistCopySongs',
      public.lifetime_stat('jam_setlist_copy_songs'));
end;
$$;
revoke all on function public.admin_jam_setlist_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_setlist_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
