-- Coding rating goal planner (v505 BIG) + Lost & Found copy
-- claim tracker (v505 SMALL). Goals are private own-only rows
-- (one per platform); Admin sees counts only, never targets,
-- and no reminders are sent. Tracker copies are clipboard-only
-- on the device; only a count of real copies is recorded,
-- never titles, people or messages. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('coding_rating_goal_enabled', 'true'),
  ('lost_found_claim_tracker_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_rating_goals_set', 0),
  ('lost_found_claim_tracker_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_rating_goals (
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('cf', 'lc')),
  target_rating integer not null check (target_rating between 0 and 5000),
  target_date date not null,
  baseline_rating integer check (baseline_rating between 0 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, platform)
);
alter table public.coding_rating_goals enable row level security;
revoke all on public.coding_rating_goals
  from public, anon, authenticated;

create or replace function public.coding_rating_goals_json(p_me uuid)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select coalesce(jsonb_object_agg(g.platform, jsonb_build_object(
      'targetRating', g.target_rating,
      'targetDate', g.target_date,
      'baselineRating', g.baseline_rating)), '{}'::jsonb)
  from public.coding_rating_goals g where g.user_id = p_me;
$$;
revoke all on function public.coding_rating_goals_json(uuid)
  from public, anon, authenticated;

create or replace function public.my_coding_rating_goals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'coding_rating_goal_enabled' and value = 'false'),
    'goals', public.coding_rating_goals_json(v_me));
end;
$$;
revoke all on function public.my_coding_rating_goals() from public, anon;
grant execute on function public.my_coding_rating_goals() to authenticated;

create or replace function public.set_coding_rating_goal(
  p_platform text, p_target_rating integer, p_target_date date,
  p_baseline_rating integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_rating_goal_enabled'
               and value = 'false') then
    raise exception 'Rating goal planner is currently turned off';
  end if;
  if p_platform not in ('cf', 'lc')
     or p_target_rating is null
     or p_target_rating not between 0 and 5000
     or p_target_date is null
     or (p_baseline_rating is not null
         and p_baseline_rating not between 0 and 5000) then
    raise exception 'Check the goal and try again';
  end if;
  insert into public.coding_rating_goals
    (user_id, platform, target_rating, target_date, baseline_rating)
  values (v_me, p_platform, p_target_rating, p_target_date,
          p_baseline_rating)
  on conflict (user_id, platform) do update
    set target_rating = excluded.target_rating,
        target_date = excluded.target_date,
        baseline_rating = coalesce(
          public.coding_rating_goals.baseline_rating,
          excluded.baseline_rating),
        updated_at = now();
  perform public.bump_lifetime_stat('coding_rating_goals_set');
  perform public.bump_daily_stat('coding_rating_goals_set');
  return jsonb_build_object(
    'goals', public.coding_rating_goals_json(v_me));
end;
$$;
revoke all on function
  public.set_coding_rating_goal(text, integer, date, integer)
  from public, anon;
grant execute on function
  public.set_coding_rating_goal(text, integer, date, integer)
  to authenticated;

create or replace function public.delete_coding_rating_goal(
  p_platform text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.coding_rating_goals
   where user_id = v_me and platform = p_platform;
  return jsonb_build_object(
    'goals', public.coding_rating_goals_json(v_me));
end;
$$;
revoke all on function public.delete_coding_rating_goal(text)
  from public, anon;
grant execute on function public.delete_coding_rating_goal(text)
  to authenticated;

create or replace function public.admin_coding_rating_goal_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'ratingGoalPeopleNow', (select count(distinct user_id)
      from public.coding_rating_goals),
    'ratingGoalsNow', (select count(*)
      from public.coding_rating_goals),
    'ratingGoalsSet', public.lifetime_stat('coding_rating_goals_set'),
    'ratingGoalsSetToday', public.daily_stat('coding_rating_goals_set'));
end;
$$;
revoke all on function public.admin_coding_rating_goal_stats()
  from public, anon;
grant execute on function public.admin_coding_rating_goal_stats()
  to authenticated;

-- Count-only: tracker contents never leave the device.
create or replace function public.record_lost_found_claim_tracker_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('lost_found_claim_tracker_copy_enabled',
                           'lost_found_claim_tracker_enabled',
                           'lost_found_claims_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('lost_found_claim_tracker_copies');
  perform public.bump_daily_stat('lost_found_claim_tracker_copies');
end;
$$;
revoke all on function public.record_lost_found_claim_tracker_copy()
  from public, anon;
grant execute on function public.record_lost_found_claim_tracker_copy()
  to authenticated;

create or replace function public.admin_lost_found_claim_tracker_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundClaimTrackerCopies',
      public.lifetime_stat('lost_found_claim_tracker_copies'),
    'lostFoundClaimTrackerCopiesToday',
      public.daily_stat('lost_found_claim_tracker_copies'));
end;
$$;
revoke all on function public.admin_lost_found_claim_tracker_copy_stats()
  from public, anon;
grant execute on function public.admin_lost_found_claim_tracker_copy_stats()
  to authenticated;
