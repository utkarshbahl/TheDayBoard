-- Split group settle optimizer (v509 BIG) + Academics copy
-- exam countdown (v509 SMALL). The optimizer plan is built on
-- the device from group balances members already see; only a
-- count of plans shown, transfers in them and transfers saved
-- is recorded, never the group, members or amounts. Copying a
-- countdown records only a count of real copies and exams in
-- them, never subjects, topics or dates.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('split_group_settle_optimizer_enabled', 'true'),
  ('exam_countdown_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_settle_optimizer_views', 0),
  ('split_settle_optimizer_transfers', 0),
  ('split_settle_optimizer_saved', 0),
  ('exam_countdown_copies', 0),
  ('exam_countdown_copy_exams', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_split_settle_optimizer_view(
  p_group uuid, p_transfers int default 0, p_saved int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_transfers int := greatest(0, least(coalesce(p_transfers, 0), 49));
  v_saved int := greatest(0, least(coalesce(p_saved, 0), 49));
begin
  if v_me is null or p_group is null or v_transfers = 0 then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_group_settle_optimizer_enabled',
                           'split_groups_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.split_group_members m
     where m.group_id = p_group and m.user_id = v_me)
  then
    return;
  end if;
  perform public.bump_lifetime_stat('split_settle_optimizer_views');
  perform public.bump_daily_stat('split_settle_optimizer_views');
  perform public.bump_lifetime_stat(
    'split_settle_optimizer_transfers', v_transfers);
  if v_saved > 0 then
    perform public.bump_lifetime_stat(
      'split_settle_optimizer_saved', v_saved);
  end if;
end;
$$;
revoke all on function
  public.record_split_settle_optimizer_view(uuid, int, int)
  from public, anon;
grant execute on function
  public.record_split_settle_optimizer_view(uuid, int, int)
  to authenticated;

create or replace function public.admin_split_settle_optimizer_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSettleOptimizerViews',
      public.lifetime_stat('split_settle_optimizer_views'),
    'splitSettleOptimizerViewsToday',
      public.daily_stat('split_settle_optimizer_views'),
    'splitSettleOptimizerTransfers',
      public.lifetime_stat('split_settle_optimizer_transfers'),
    'splitSettleOptimizerSaved',
      public.lifetime_stat('split_settle_optimizer_saved'));
end;
$$;
revoke all on function public.admin_split_settle_optimizer_stats()
  from public, anon;
grant execute on function public.admin_split_settle_optimizer_stats()
  to authenticated;

-- Exam planner state now also reports the countdown copy toggle.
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
    'countdownCopyEnabled', not exists (select 1 from public.site_settings
      where key = 'exam_countdown_copy_enabled' and value = 'false'),
    'subjects', coalesce((select jsonb_agg(
        public.exam_planner_subject_json(s)
        order by s.exam_date, lower(s.subject))
      from public.exam_planner_subjects s where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_exam_planner() from public, anon;
grant execute on function public.my_exam_planner() to authenticated;

create or replace function public.record_exam_countdown_copy(
  p_count int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_count int := greatest(0, least(coalesce(p_count, 0), 20));
begin
  if v_me is null or v_count = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('exam_countdown_copy_enabled',
                           'exam_countdown_enabled',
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
  perform public.bump_lifetime_stat('exam_countdown_copies');
  perform public.bump_daily_stat('exam_countdown_copies');
  perform public.bump_lifetime_stat(
    'exam_countdown_copy_exams', v_count);
end;
$$;
revoke all on function public.record_exam_countdown_copy(int)
  from public, anon;
grant execute on function public.record_exam_countdown_copy(int)
  to authenticated;

create or replace function public.admin_exam_countdown_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'examCountdownCopies',
      public.lifetime_stat('exam_countdown_copies'),
    'examCountdownCopiesToday',
      public.daily_stat('exam_countdown_copies'),
    'examCountdownCopyExams',
      public.lifetime_stat('exam_countdown_copy_exams'));
end;
$$;
revoke all on function public.admin_exam_countdown_copy_stats()
  from public, anon;
grant execute on function public.admin_exam_countdown_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
