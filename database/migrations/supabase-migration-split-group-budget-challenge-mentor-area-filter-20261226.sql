-- Split group budget challenge (v612 BIG) + People
-- mentors area filter (v612 SMALL). Challenge: inside a
-- split group, the group creator starts a weekly
-- (Mon-Sun IST) or monthly (calendar month IST) budget
-- challenge for one central category with a target in
-- integer paise; members opt in and each opted-in
-- member's progress is their own share of the group's
-- existing expenses in that category and period, read
-- server-side from split_group_expenses (uneven shares
-- exact, equal splits floor paise with remainder paise
-- to the first members in split order). One active
-- challenge per group/category/period. It closes at
-- period end (lazily, with a final progress snapshot)
-- or when the creator closes it; history stays for
-- members only. No money movement, ratings, reminders
-- or public aggregate counts. Filter: plain All plus
-- the central areas present in active mentors,
-- composing with the Mentors list, search and ranking;
-- only a count of filter uses is recorded, never which
-- area. Lifetime counters only grow. Bounds mirror
-- SPLIT_GROUPS.budgetChallenge and
-- PEOPLE.mentors.areaFilter.

insert into public.site_settings (key, value) values
  ('split_group_budget_challenge_enabled', 'true'),
  ('people_mentors_area_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_group_budget_challenges_started', 0),
  ('split_group_budget_challenge_opt_ins', 0),
  ('split_group_budget_challenge_opt_outs', 0),
  ('split_group_budget_challenges_closed', 0),
  ('people_mentor_area_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_group_budget_challenges (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.split_groups (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  category text not null check (category in (
    'Food', 'Travel', 'Groceries', 'Entertainment',
    'Shopping', 'Bills', 'Other')),
  target_paise bigint not null
    check (target_paise between 100 and 10000000),
  period_kind text not null
    check (period_kind in ('weekly', 'monthly')),
  period_start date not null,
  period_end date not null,
  status text not null default 'active'
    check (status in ('active', 'closed')),
  close_reason text
    check (close_reason is null
      or close_reason in ('period_end', 'creator')),
  closed_at timestamptz,
  final_progress jsonb,
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  check (status = 'active' or closed_at is not null)
);
create unique index if not exists
  split_group_budget_challenges_active_idx
  on public.split_group_budget_challenges
    (group_id, category, period_kind, period_start)
  where status = 'active';
create index if not exists
  split_group_budget_challenges_group_idx
  on public.split_group_budget_challenges
    (group_id, created_at desc);

create table if not exists
  public.split_group_budget_challenge_members (
  challenge_id uuid not null
    references public.split_group_budget_challenges (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);
create index if not exists
  split_group_budget_challenge_members_user_idx
  on public.split_group_budget_challenge_members
    (user_id, challenge_id);

alter table public.split_group_budget_challenges
  enable row level security;
alter table public.split_group_budget_challenge_members
  enable row level security;
revoke all on public.split_group_budget_challenges
  from public, anon;
revoke all on public.split_group_budget_challenge_members
  from public, anon;
grant select on public.split_group_budget_challenges
  to authenticated;
grant select on public.split_group_budget_challenge_members
  to authenticated;
revoke all on public.split_group_budget_challenges
  from authenticated;
revoke all on public.split_group_budget_challenge_members
  from authenticated;
grant select on public.split_group_budget_challenges
  to authenticated;
grant select on public.split_group_budget_challenge_members
  to authenticated;
drop policy if exists "Split group members only"
  on public.split_group_budget_challenges;
create policy "Split group members only"
  on public.split_group_budget_challenges
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));
drop policy if exists "Split group members only"
  on public.split_group_budget_challenge_members;
create policy "Split group members only"
  on public.split_group_budget_challenge_members
  for select to authenticated
  using (exists (select 1
    from public.split_group_budget_challenges c
    where c.id = challenge_id
      and public.is_split_group_member(
        c.group_id, (select auth.uid()))));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'split_group_budget_challenges',
      'split_group_budget_challenge_members'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.split_group_budget_challenge_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in (
      'split_group_budget_challenge_enabled',
      'split_groups_enabled', 'split_enabled')
      and value = 'false');
$$;
revoke all on function
  public.split_group_budget_challenge_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_mentors_area_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_mentors_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_mentors_area_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_mentors_area_filter_enabled()
  from public, anon, authenticated;

-- Period bounds for a kind around an IST day: weekly is
-- Monday to Sunday, monthly is the calendar month.
-- Internal only.
create or replace function
  public.split_budget_challenge_period(
    p_kind text, p_day date)
returns table (period_start date, period_end date)
language plpgsql immutable security definer
set search_path = '' as $$
begin
  if p_kind = 'weekly' then
    period_start := p_day
      - (extract(isodow from p_day)::integer - 1);
    period_end := period_start + 6;
  elsif p_kind = 'monthly' then
    period_start := date_trunc('month', p_day)::date;
    period_end := (period_start
      + interval '1 month' - interval '1 day')::date;
  else
    return;
  end if;
  return next;
end;
$$;
revoke all on function
  public.split_budget_challenge_period(text, date)
  from public, anon, authenticated;

-- Each opted-in member's own share, in integer paise,
-- of the group's existing expenses in the challenge
-- category and period. Uneven shares are exact; equal
-- splits floor to paise with the remainder paise going
-- to the first members in split order, so shares always
-- add back to the expense total. Internal only.
create or replace function
  public.split_budget_challenge_progress(p_challenge uuid)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'userId', m.user_id,
      'username', p.username,
      'spentPaise', coalesce((
        select sum(case
          when e.shares is not null
              and e.shares ? m.user_id::text
            then round(
              (e.shares ->> m.user_id::text)::numeric
              * 100)::bigint
          when m.user_id = any (e.split_among)
            then (round(e.amount * 100)::bigint
                  / cardinality(e.split_among))
              + case when array_position(
                    e.split_among, m.user_id)
                  <= (round(e.amount * 100)::bigint
                      % cardinality(e.split_among))
                then 1 else 0 end
          else 0 end)
        from public.split_group_expenses e
        where e.group_id = c.group_id
          and e.category = c.category
          and e.expense_date between c.period_start
            and c.period_end), 0))
      order by p.username nulls last, m.joined_at),
    '[]'::jsonb)
  from public.split_group_budget_challenges c
  join public.split_group_budget_challenge_members m
    on m.challenge_id = c.id
  left join public.user_profiles p on p.id = m.user_id
  where c.id = p_challenge;
$$;
revoke all on function
  public.split_budget_challenge_progress(uuid)
  from public, anon, authenticated;

-- Close one active challenge with its final progress
-- snapshot; returns true only on the transition.
-- Internal only.
create or replace function
  public.split_budget_challenge_close(
    p_challenge uuid, p_reason text)
returns boolean language plpgsql security definer
set search_path = '' as $$
declare
  v_id uuid;
begin
  update public.split_group_budget_challenges
  set status = 'closed',
      close_reason = p_reason,
      closed_at = now(),
      final_progress =
        public.split_budget_challenge_progress(id)
  where id = p_challenge and status = 'active'
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  perform public.bump_lifetime_stat(
    'split_group_budget_challenges_closed');
  perform public.bump_daily_stat(
    'split_group_budget_challenges_closed');
  return true;
end;
$$;
revoke all on function
  public.split_budget_challenge_close(uuid, text)
  from public, anon, authenticated;

-- Member read: every challenge in my groups, active
-- first, with member progress lines. Expired active
-- challenges close lazily here with their snapshot.
create or replace function
  public.my_split_group_budget_challenges()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_row record;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  for v_row in
    select c.id
    from public.split_group_budget_challenges c
    join public.split_group_members m
      on m.group_id = c.group_id and m.user_id = v_me
    where c.status = 'active' and c.period_end < v_today
  loop
    perform public.split_budget_challenge_close(
      v_row.id, 'period_end');
  end loop;
  return jsonb_build_object(
    'enabled',
      public.split_group_budget_challenge_enabled(),
    'challenges', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'groupId', c.group_id,
          'createdBy', c.created_by,
          'createdByUsername', creator.username,
          'category', c.category,
          'targetPaise', c.target_paise,
          'periodKind', c.period_kind,
          'periodStart', c.period_start,
          'periodEnd', c.period_end,
          'status', c.status,
          'closeReason', c.close_reason,
          'closedAt', c.closed_at,
          'createdAt', c.created_at,
          'mine', exists (select 1
            from public.split_group_budget_challenge_members cm
            where cm.challenge_id = c.id
              and cm.user_id = v_me),
          'progress', case when c.status = 'closed'
              and c.final_progress is not null
            then c.final_progress
            else public.split_budget_challenge_progress(c.id)
            end)
        order by (c.status = 'active') desc,
          c.created_at desc)
      from public.split_group_budget_challenges c
      join public.split_group_members m
        on m.group_id = c.group_id and m.user_id = v_me
      left join public.user_profiles creator
        on creator.id = c.created_by),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_group_budget_challenges()
  from public, anon;
grant execute on function
  public.my_split_group_budget_challenges()
  to authenticated;

-- The group creator starts a challenge for the current
-- weekly or monthly period. One active challenge per
-- group/category/period, enforced here and by the
-- partial unique index.
create or replace function
  public.create_split_group_budget_challenge(
    p_group uuid, p_category text,
    p_target_paise bigint, p_period_kind text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date;
  v_end date;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_group_budget_challenge_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not exists (select 1 from public.split_groups
                 where id = p_group
                   and created_by = v_me) then
    raise exception
      'Only the group creator can start a budget challenge';
  end if;
  if p_category is null or p_category not in (
      'Food', 'Travel', 'Groceries', 'Entertainment',
      'Shopping', 'Bills', 'Other')
     or p_target_paise is null
     or p_target_paise not between 100 and 10000000
     or p_period_kind is null
     or p_period_kind not in ('weekly', 'monthly') then
    return jsonb_build_object('ok', false);
  end if;
  select period_start, period_end into v_start, v_end
  from public.split_budget_challenge_period(
    p_period_kind, v_today);
  -- An expired active twin closes first so a fresh
  -- period can start cleanly.
  perform public.split_budget_challenge_close(c.id,
    'period_end')
  from public.split_group_budget_challenges c
  where c.group_id = p_group and c.status = 'active'
    and c.period_end < v_today;
  if exists (select 1
             from public.split_group_budget_challenges c
             where c.group_id = p_group
               and c.category = p_category
               and c.period_kind = p_period_kind
               and c.period_start = v_start
               and c.status = 'active') then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.split_group_budget_challenges (
    group_id, created_by, category, target_paise,
    period_kind, period_start, period_end)
  values (p_group, v_me, p_category, p_target_paise,
    p_period_kind, v_start, v_end)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'split_group_budget_challenges_started');
  perform public.bump_daily_stat(
    'split_group_budget_challenges_started');
  return jsonb_build_object('ok', true, 'id', v_id,
    'periodStart', v_start, 'periodEnd', v_end);
end;
$$;
revoke all on function
  public.create_split_group_budget_challenge(
    uuid, text, bigint, text)
  from public, anon;
grant execute on function
  public.create_split_group_budget_challenge(
    uuid, text, bigint, text)
  to authenticated;

-- A group member opts in or out of an active challenge.
-- Opting out removes their progress line; opting back
-- in while it is still active restores it.
create or replace function
  public.set_split_group_budget_challenge_opt_in(
    p_challenge uuid, p_opt_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_group uuid;
  v_status text;
  v_end date;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  select group_id, status, period_end
    into v_group, v_status, v_end
  from public.split_group_budget_challenges
  where id = p_challenge;
  if v_group is null
     or not public.is_split_group_member(v_group, v_me) then
    raise exception 'Group members only';
  end if;
  if v_status = 'active' and v_end < v_today then
    perform public.split_budget_challenge_close(
      p_challenge, 'period_end');
    v_status := 'closed';
  end if;
  if v_status <> 'active' then
    return jsonb_build_object('ok', false);
  end if;
  if coalesce(p_opt_in, false) then
    if not public
        .split_group_budget_challenge_enabled() then
      return jsonb_build_object('ok', false, 'enabled', false);
    end if;
    insert into public.split_group_budget_challenge_members (
      challenge_id, user_id)
    values (p_challenge, v_me)
    on conflict (challenge_id, user_id) do nothing;
    if found then
      perform public.bump_lifetime_stat(
        'split_group_budget_challenge_opt_ins');
      perform public.bump_daily_stat(
        'split_group_budget_challenge_opt_ins');
    end if;
  else
    delete from public.split_group_budget_challenge_members
    where challenge_id = p_challenge and user_id = v_me;
    if found then
      perform public.bump_lifetime_stat(
        'split_group_budget_challenge_opt_outs');
      perform public.bump_daily_stat(
        'split_group_budget_challenge_opt_outs');
    end if;
  end if;
  return jsonb_build_object('ok', true,
    'optedIn', coalesce(p_opt_in, false));
end;
$$;
revoke all on function
  public.set_split_group_budget_challenge_opt_in(
    uuid, boolean)
  from public, anon;
grant execute on function
  public.set_split_group_budget_challenge_opt_in(
    uuid, boolean)
  to authenticated;

-- The group creator closes an active challenge early;
-- its final progress snapshot stays in the history.
-- Closing still works while the feature is off.
create or replace function
  public.close_split_group_budget_challenge(
    p_challenge uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not exists (select 1
                 from public.split_group_budget_challenges c
                 join public.split_groups g
                   on g.id = c.group_id
                 where c.id = p_challenge
                   and g.created_by = v_me) then
    raise exception
      'Only the group creator can close a budget challenge';
  end if;
  return jsonb_build_object('ok',
    public.split_budget_challenge_close(
      p_challenge, 'creator'));
end;
$$;
revoke all on function
  public.close_split_group_budget_challenge(uuid)
  from public, anon;
grant execute on function
  public.close_split_group_budget_challenge(uuid)
  to authenticated;

create or replace function
  public.admin_split_group_budget_challenge_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetChallengesStarted', public.lifetime_stat(
      'split_group_budget_challenges_started'),
    'splitBudgetChallengesStartedToday',
      public.daily_stat(
        'split_group_budget_challenges_started'),
    'splitBudgetChallengeOptIns', public.lifetime_stat(
      'split_group_budget_challenge_opt_ins'),
    'splitBudgetChallengeOptOuts', public.lifetime_stat(
      'split_group_budget_challenge_opt_outs'),
    'splitBudgetChallengesClosed', public.lifetime_stat(
      'split_group_budget_challenges_closed'),
    'splitBudgetChallengesActiveNow', (select count(*)
      from public.split_group_budget_challenges
      where status = 'active'),
    'splitBudgetChallengeMembersNow', (select count(*)
      from public.split_group_budget_challenge_members cm
      join public.split_group_budget_challenges c
        on c.id = cm.challenge_id
      where c.status = 'active'));
end;
$$;
revoke all on function
  public.admin_split_group_budget_challenge_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_budget_challenge_stats()
  to authenticated;

-- Count one mentor area filter use; never which area
-- was picked.
create or replace function
  public.record_people_mentor_area_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.people_mentors_area_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_mentor_area_filter_uses');
  perform public.bump_daily_stat(
    'people_mentor_area_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_mentor_area_filter()
  from public, anon;
grant execute on function
  public.record_people_mentor_area_filter()
  to authenticated;

create or replace function
  public.admin_people_mentor_area_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMentorAreaFilterUses', public.lifetime_stat(
      'people_mentor_area_filter_uses'),
    'peopleMentorAreaFilterUsesToday', public.daily_stat(
      'people_mentor_area_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_mentor_area_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_mentor_area_filter_stats()
  to authenticated;
