-- Academics revision planner (v471 BIG) + Split copy balance
-- text (v471 SMALL). Revision plans are own-only: each person
-- adds a subject, topic and exam date, sessions are spaced at
-- 14/7/3/1 days before the exam (mirrors
-- ACADEMICS.revisionPlanner.intervalsDays; change both
-- together), and each session can be ticked done. Nobody else
-- sees a plan, no counts are public, no reminders are sent,
-- and Admin sees counts only, never subjects or topics. Copy
-- balance is clipboard-only on the device; only a count of
-- copies is recorded, never names, usernames or amounts.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('revision_planner_enabled', 'true'),
  ('split_copy_balance_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('revision_plans_added', 0),
  ('revision_sessions_done', 0),
  ('split_balance_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.revision_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  subject text not null check (char_length(btrim(subject)) between 1 and 80),
  topic text not null check (char_length(btrim(topic)) between 1 and 120),
  exam_date date not null,
  done_offsets integer[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists revision_plans_user_idx
  on public.revision_plans (user_id, exam_date);
alter table public.revision_plans enable row level security;
revoke all on public.revision_plans from public, anon, authenticated;

create or replace function public.revision_plan_json(
  p_plan public.revision_plans)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_plan.id, 'subject', p_plan.subject,
    'topic', p_plan.topic, 'examDate', p_plan.exam_date,
    'doneOffsets', to_jsonb(p_plan.done_offsets));
$$;
revoke all on function public.revision_plan_json(public.revision_plans)
  from public, anon, authenticated;

-- Own plans, soonest exam first, plus whether the feature is on.
create or replace function public.my_revision_planner()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'revision_planner_enabled' and value = 'false'),
    'plans', coalesce((
      select jsonb_agg(public.revision_plan_json(p)
               order by p.exam_date, p.subject, p.topic)
      from public.revision_plans p where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_revision_planner() from public, anon;
grant execute on function public.my_revision_planner()
  to authenticated;

-- Add an own plan. Off blocks adding; saved plans stay.
create or replace function public.add_revision_plan(
  p_subject text, p_topic text, p_exam_date date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := btrim(coalesce(p_subject, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_plan public.revision_plans;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_topic) not between 1 and 120
     or p_exam_date is null then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'revision_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.revision_plans
             where user_id = v_me
               and lower(btrim(subject)) = lower(v_subject)
               and lower(btrim(topic)) = lower(v_topic)
               and exam_date = p_exam_date) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  insert into public.revision_plans (user_id, subject, topic, exam_date)
  values (v_me, v_subject, v_topic, p_exam_date)
  returning * into v_plan;
  perform public.bump_lifetime_stat('revision_plans_added');
  perform public.bump_daily_stat('revision_plans_added');
  return jsonb_build_object('ok', true,
    'plan', public.revision_plan_json(v_plan));
end;
$$;
revoke all on function public.add_revision_plan(text, text, date)
  from public, anon;
grant execute on function public.add_revision_plan(text, text, date)
  to authenticated;

-- Tick/untick one spaced session (offset in days before the
-- exam). Off blocks ticking; only real done marks are counted.
create or replace function public.toggle_revision_session(
  p_plan_id uuid, p_offset_days integer, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plan public.revision_plans;
  v_was_done boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_offset_days not in (14, 7, 3, 1) then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'revision_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_plan from public.revision_plans
   where id = p_plan_id and user_id = v_me;
  if not found then return jsonb_build_object('ok', false); end if;
  v_was_done := p_offset_days = any (v_plan.done_offsets);
  if coalesce(p_done, false) and not v_was_done then
    update public.revision_plans
       set done_offsets = array_append(done_offsets, p_offset_days)
     where id = p_plan_id and user_id = v_me
     returning * into v_plan;
    perform public.bump_lifetime_stat('revision_sessions_done');
    perform public.bump_daily_stat('revision_sessions_done');
  elsif not coalesce(p_done, false) and v_was_done then
    update public.revision_plans
       set done_offsets = array_remove(done_offsets, p_offset_days)
     where id = p_plan_id and user_id = v_me
     returning * into v_plan;
  end if;
  return jsonb_build_object('ok', true,
    'plan', public.revision_plan_json(v_plan));
end;
$$;
revoke all on function
  public.toggle_revision_session(uuid, integer, boolean)
  from public, anon;
grant execute on function
  public.toggle_revision_session(uuid, integer, boolean)
  to authenticated;

-- Delete an own plan (always works, even when turned off).
create or replace function public.delete_revision_plan(p_plan_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.revision_plans
   where id = p_plan_id and user_id = v_me;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_revision_plan(uuid)
  from public, anon;
grant execute on function public.delete_revision_plan(uuid)
  to authenticated;

create or replace function public.admin_revision_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'revisionPlannerPeopleNow', (select count(distinct user_id)
      from public.revision_plans),
    'revisionPlannerPlansNow', (select count(*)
      from public.revision_plans),
    'revisionPlannerPlansAdded',
      public.lifetime_stat('revision_plans_added'),
    'revisionPlannerPlansAddedToday',
      public.daily_stat('revision_plans_added'),
    'revisionPlannerSessionsDoneNow', (select coalesce(
      sum(cardinality(done_offsets)), 0) from public.revision_plans),
    'revisionPlannerSessionsDone',
      public.lifetime_stat('revision_sessions_done'),
    'revisionPlannerSessionsDoneToday',
      public.daily_stat('revision_sessions_done'));
end;
$$;
revoke all on function public.admin_revision_planner_stats()
  from public, anon;
grant execute on function public.admin_revision_planner_stats()
  to authenticated;

-- Count-only: a balance text copy happened, never who or how much.
create or replace function public.record_split_copy_balance()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'split_copy_balance_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_balance_copies');
  perform public.bump_daily_stat('split_balance_copies');
end;
$$;
revoke all on function public.record_split_copy_balance() from public;
grant execute on function public.record_split_copy_balance()
  to anon, authenticated;

create or replace function public.admin_split_copy_balance_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBalanceCopies', public.lifetime_stat('split_balance_copies'),
    'splitBalanceCopiesToday', public.daily_stat('split_balance_copies'));
end;
$$;
revoke all on function public.admin_split_copy_balance_stats()
  from public, anon;
grant execute on function public.admin_split_copy_balance_stats()
  to authenticated;

notify pgrst, 'reload schema';
