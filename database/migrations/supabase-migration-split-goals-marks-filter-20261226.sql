-- Split savings goals (v451 BIG) + Marks subject filter
-- (v451 SMALL). Goals are own-only: each person keeps their own
-- name/target/saved; nobody else can read them and no counts are
-- public. The marks filter runs on the person's device; only a
-- count of uses is recorded, never the subject chosen. Lifetime
-- counters only ever grow; no shares/reminders.

insert into public.site_settings (key, value) values
  ('split_goals_enabled', 'true'),
  ('marks_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_goals_added', 0),
  ('split_goal_savings_adds', 0),
  ('marks_filters', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 80),
  target numeric not null check (target > 0 and target <= 100000000),
  saved numeric not null default 0
    check (saved >= 0 and saved <= 100000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists split_savings_goals_own_idx
  on public.split_savings_goals (user_id, created_at);
alter table public.split_savings_goals enable row level security;
revoke all on public.split_savings_goals from public, anon, authenticated;

create or replace function public.split_goal_json(
  p_row public.split_savings_goals)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'title', p_row.title,
    'target', p_row.target, 'saved', p_row.saved,
    'createdAt', p_row.created_at);
$$;
revoke all on function public.split_goal_json(public.split_savings_goals)
  from public, anon, authenticated;

create or replace function public.my_split_goals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'split_goals_enabled' and value = 'false'),
    'goals', coalesce((
      select jsonb_agg(public.split_goal_json(g)
        order by g.created_at)
      from public.split_savings_goals g where g.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_goals() from public, anon;
grant execute on function public.my_split_goals() to authenticated;

create or replace function public.add_split_goal(
  p_title text, p_target numeric, p_saved numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_saved numeric := coalesce(p_saved, 0);
  v_row public.split_savings_goals;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_goals_enabled' and value = 'false') then
    raise exception 'Savings goals are currently turned off';
  end if;
  if char_length(v_title) not between 1 and 80
     or p_target is null or p_target <= 0 or p_target > 100000000
     or v_saved < 0 or v_saved > 100000000 then
    raise exception 'Enter a goal name and a valid target';
  end if;
  insert into public.split_savings_goals
    (user_id, title, target, saved)
  values (v_me, v_title, round(p_target, 2), round(v_saved, 2))
  returning * into v_row;
  perform public.bump_lifetime_stat('split_goals_added');
  perform public.bump_daily_stat('split_goals_added');
  return jsonb_build_object('goal', public.split_goal_json(v_row));
end;
$$;
revoke all on function public.add_split_goal(text, numeric, numeric)
  from public, anon;
grant execute on function public.add_split_goal(text, numeric, numeric)
  to authenticated;

create or replace function public.add_split_goal_savings(
  p_id uuid, p_amount numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.split_savings_goals;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_goals_enabled' and value = 'false') then
    raise exception 'Savings goals are currently turned off';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000 then
    raise exception 'Enter an amount above zero';
  end if;
  update public.split_savings_goals
     set saved = least(saved + round(p_amount, 2), 100000000),
         updated_at = now()
   where id = p_id and user_id = v_me
  returning * into v_row;
  if v_row.id is null then raise exception 'Goal not found'; end if;
  perform public.bump_lifetime_stat('split_goal_savings_adds');
  perform public.bump_daily_stat('split_goal_savings_adds');
  return jsonb_build_object('goal', public.split_goal_json(v_row));
end;
$$;
revoke all on function public.add_split_goal_savings(uuid, numeric)
  from public, anon;
grant execute on function public.add_split_goal_savings(uuid, numeric)
  to authenticated;

-- Deleting your own goal always works, even if off.
create or replace function public.delete_split_goal(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.split_savings_goals
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_split_goal(uuid) from public, anon;
grant execute on function public.delete_split_goal(uuid) to authenticated;

create or replace function public.admin_split_goal_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGoalUsers', (select count(distinct user_id)
      from public.split_savings_goals),
    'splitGoalsNow', (select count(*) from public.split_savings_goals),
    'splitGoalsReachedNow', (select count(*)
      from public.split_savings_goals where saved >= target),
    'splitGoalsAdded', public.lifetime_stat('split_goals_added'),
    'splitGoalsAddedToday', public.daily_stat('split_goals_added'),
    'splitGoalSavingsAdds',
      public.lifetime_stat('split_goal_savings_adds'),
    'splitGoalSavingsAddsToday',
      public.daily_stat('split_goal_savings_adds'));
end;
$$;
revoke all on function public.admin_split_goal_stats() from public, anon;
grant execute on function public.admin_split_goal_stats() to authenticated;

-- Marks subject filter: expose filterEnabled on my_marks and
-- count uses only (never the subject chosen).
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
    'entries', coalesce((
      select jsonb_agg(public.mark_json(m)
        order by m.subject, m.created_at)
      from public.academics_marks m where m.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_marks() from public, anon;
grant execute on function public.my_marks() to authenticated;

create or replace function public.record_marks_filter()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('marks_filter_enabled', 'marks_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('marks_filters');
  perform public.bump_daily_stat('marks_filters');
end;
$$;
revoke all on function public.record_marks_filter() from public, anon;
grant execute on function public.record_marks_filter() to authenticated;

create or replace function public.admin_marks_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'marksFilters', public.lifetime_stat('marks_filters'),
    'marksFiltersToday', public.daily_stat('marks_filters'));
end;
$$;
revoke all on function public.admin_marks_filter_stats()
  from public, anon;
grant execute on function public.admin_marks_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
