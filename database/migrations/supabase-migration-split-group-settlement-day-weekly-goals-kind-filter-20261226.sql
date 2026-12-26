-- Split group settlement day (v591 BIG) + Home weekly
-- goals kind filter (v591 SMALL). Settlement day: inside
-- an existing split group, the group creator (the only
-- admin-like role split groups have) sets a monthly
-- settlement day (1-28) or a one-off settlement date and
-- snapshots the current settle plan. The plan lines come
-- from the existing client balance/settle-plan logic
-- (groupBalances + fewest-transfers optimizer, or the
-- plain largest-first list when the optimizer is off);
-- the server re-checks every line against the existing
-- split_group_balance() in integer paise (within one
-- paise of rounding per person) before storing it, so a
-- snapshot can never invent money. Snapshot lines are
-- immutable after creation except their payment state:
-- the payer marks their own line paid, the receiver
-- confirms received, and the settlement closes when
-- every line is confirmed or the creator closes it with
-- the outstanding lines left honestly outstanding.
-- History stays per group, members only. No payment
-- integration, no reminders, no public counts; Admin
-- sees counts only. Kind filter: a plain All + kinds
-- present in your own weekly goals filter in the v590
-- panel, composing with the current week and past-week
-- history; only a count of filter uses is recorded,
-- never which kind. Lifetime counters only grow.
-- Bounds mirror SPLIT_GROUPS.settlementDay and
-- HOME.weeklyGoals.kindFilter in config.js.

insert into public.site_settings (key, value) values
  ('split_group_settlement_day_enabled', 'true'),
  ('home_weekly_goals_kind_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_group_settlement_days_created', 0),
  ('split_group_settlement_lines_created', 0),
  ('split_group_settlement_lines_paid', 0),
  ('split_group_settlement_lines_confirmed', 0),
  ('split_group_settlement_days_closed', 0),
  ('home_weekly_goals_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_group_settlement_days (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.split_groups (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  kind text not null check (kind in ('monthly', 'one_off')),
  monthly_day int check (monthly_day between 1 and 28),
  settlement_date date not null,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  close_reason text
    check (close_reason in ('all_confirmed', 'organiser')),
  closed_by uuid references auth.users (id)
    on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'monthly') = (monthly_day is not null)),
  check ((status = 'closed') = (closed_at is not null))
);
create index if not exists
  split_group_settlement_days_group_idx
  on public.split_group_settlement_days
    (group_id, created_at desc);
create unique index if not exists
  split_group_settlement_days_one_open_idx
  on public.split_group_settlement_days (group_id)
  where status = 'open';

create table if not exists
  public.split_group_settlement_lines (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null
    references public.split_group_settlement_days (id)
    on delete cascade,
  group_id uuid not null
    references public.split_groups (id) on delete cascade,
  from_user uuid not null,
  to_user uuid not null,
  from_username text not null default '',
  to_username text not null default '',
  amount_paise bigint not null
    check (amount_paise between 1 and 100000000),
  state text not null default 'pending'
    check (state in ('pending', 'paid', 'confirmed')),
  paid_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  check (from_user <> to_user),
  unique (settlement_id, from_user, to_user)
);
create index if not exists
  split_group_settlement_lines_group_idx
  on public.split_group_settlement_lines
    (group_id, settlement_id, created_at, id);

alter table public.split_group_settlement_days
  enable row level security;
revoke all on public.split_group_settlement_days
  from public, anon, authenticated;
grant select on public.split_group_settlement_days
  to authenticated;
drop policy if exists "Split settlement day members only"
  on public.split_group_settlement_days;
create policy "Split settlement day members only"
  on public.split_group_settlement_days
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));

alter table public.split_group_settlement_lines
  enable row level security;
revoke all on public.split_group_settlement_lines
  from public, anon, authenticated;
grant select on public.split_group_settlement_lines
  to authenticated;
drop policy if exists "Split settlement lines members only"
  on public.split_group_settlement_lines;
create policy "Split settlement lines members only"
  on public.split_group_settlement_lines
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));

do $$
begin
  alter publication supabase_realtime
    add table public.split_group_settlement_days;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime
    add table public.split_group_settlement_lines;
exception when duplicate_object then null;
end $$;

create or replace function
  public.split_group_settlement_day_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_groups_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_settlement_day_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_group_settlement_day_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_weekly_goals_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_weekly_goals_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_weekly_goals_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_weekly_goals_kind_filter_enabled()
  from public, anon, authenticated;

-- Settlement days (open + history) for every group you
-- belong to, with their snapshot lines. Rows stay
-- readable while the feature is off so an existing
-- settlement can still be paid, confirmed or closed;
-- the page hides creating a new one when off.
create or replace function
  public.my_split_group_settlement_days()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  return jsonb_build_object(
    'enabled',
      public.split_group_settlement_day_enabled(),
    'settlements', coalesce((
      select jsonb_agg(row order by row_created desc, row_id)
      from (
        select jsonb_build_object(
            'id', s.id, 'groupId', s.group_id,
            'kind', s.kind,
            'monthlyDay', s.monthly_day,
            'settlementDate', s.settlement_date,
            'status', s.status,
            'closeReason', s.close_reason,
            'createdBy', s.created_by,
            'createdByUsername', coalesce((
              select p.username
              from public.user_profiles p
              where p.id = s.created_by), ''),
            'createdAt', s.created_at,
            'closedAt', s.closed_at,
            'lines', coalesce((
              select jsonb_agg(jsonb_build_object(
                  'id', l.id,
                  'fromUser', l.from_user,
                  'toUser', l.to_user,
                  'fromUsername', l.from_username,
                  'toUsername', l.to_username,
                  'amountPaise', l.amount_paise,
                  'state', l.state,
                  'paidAt', l.paid_at,
                  'confirmedAt', l.confirmed_at)
                order by l.created_at, l.id)
              from public.split_group_settlement_lines l
              where l.settlement_id = s.id),
              '[]'::jsonb)) as row,
          s.created_at as row_created, s.id as row_id
        from public.split_group_settlement_days s
        where public.is_split_group_member(s.group_id, v_me)
      ) t), '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_group_settlement_days()
  from public, anon;
grant execute on function
  public.my_split_group_settlement_days()
  to authenticated;

-- Create a settlement day: creator only, one open per
-- group, lines re-checked against split_group_balance
-- in paise. p_lines is [{from, to, amountPaise}, ...]
-- from the existing settle-plan logic on the device.
create or replace function
  public.create_split_group_settlement_day(
    p_group uuid, p_kind text, p_monthly_day int,
    p_settlement_date date, p_lines jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
  v_due date;
  v_id uuid;
  v_line record;
  v_count int;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.split_group_settlement_day_enabled() then
    raise exception
      'Group settlement day is currently turned off';
  end if;
  if not exists (select 1 from public.split_groups g
      where g.id = p_group and g.created_by = v_me) then
    raise exception
      'Only the group creator can set a settlement day';
  end if;
  if exists (select 1
      from public.split_group_settlement_days s
      where s.group_id = p_group and s.status = 'open') then
    raise exception
      'This group already has an open settlement';
  end if;
  if p_kind = 'monthly' then
    if p_monthly_day is null
        or p_monthly_day not between 1 and 28 then
      raise exception
        'Pick a monthly settlement day between 1 and 28';
    end if;
    v_due := (date_trunc('month', v_today)::date
      + (p_monthly_day - 1));
    if v_due < v_today then
      v_due := (date_trunc('month',
        v_today + interval '1 month')::date
        + (p_monthly_day - 1));
    end if;
  elsif p_kind = 'one_off' then
    if p_settlement_date is null
        or p_settlement_date < v_today
        or p_settlement_date > v_today + 366 then
      raise exception
        'Pick a settlement date within the next year';
    end if;
    v_due := p_settlement_date;
  else
    raise exception 'Pick a settlement day';
  end if;
  if p_lines is null
      or jsonb_typeof(p_lines) <> 'array'
      or jsonb_array_length(p_lines) < 1
      or jsonb_array_length(p_lines) > 100 then
    raise exception 'There is nothing to settle right now';
  end if;
  -- Every line: two different current members, whole
  -- paise in bounds, no repeated pair.
  if exists (
    select 1 from jsonb_array_elements(p_lines) e
    where (e ->> 'from') is null
       or (e ->> 'to') is null
       or (e ->> 'from') = (e ->> 'to')
       or (e ->> 'amountPaise') is null
       or (e ->> 'amountPaise') !~ '^[0-9]+$'
       or (e ->> 'amountPaise')::bigint
            not between 1 and 100000000
       or not public.is_split_group_member(
            p_group, (e ->> 'from')::uuid)
       or not public.is_split_group_member(
            p_group, (e ->> 'to')::uuid)) then
    raise exception 'That settle plan is not valid';
  end if;
  if (select count(*) from (
        select distinct e ->> 'from' as f, e ->> 'to' as t
        from jsonb_array_elements(p_lines) e) d)
      <> jsonb_array_length(p_lines) then
    raise exception 'That settle plan is not valid';
  end if;
  -- Net per person must match their current balance:
  -- paying out minus receiving in equals minus the
  -- balance (debtors pay, creditors receive), allowing
  -- one paise of rounding per person.
  if exists (
    select 1
    from public.split_group_members m
    left join (
      select person,
        sum(delta) as net
      from (
        select (e ->> 'from')::uuid as person,
          (e ->> 'amountPaise')::bigint as delta
        from jsonb_array_elements(p_lines) e
        union all
        select (e ->> 'to')::uuid,
          -(e ->> 'amountPaise')::bigint
        from jsonb_array_elements(p_lines) e
      ) x group by person
    ) n on n.person = m.user_id
    where m.group_id = p_group
      and abs(coalesce(n.net, 0)
        + round(public.split_group_balance(
            p_group, m.user_id) * 100)) > 1) then
    raise exception
      'Balances changed — reopen the group and try again';
  end if;
  insert into public.split_group_settlement_days
    (group_id, created_by, kind, monthly_day,
     settlement_date)
  values (p_group, v_me, p_kind,
    case when p_kind = 'monthly'
      then p_monthly_day end, v_due)
  returning id into v_id;
  for v_line in
    select (e ->> 'from')::uuid as from_user,
      (e ->> 'to')::uuid as to_user,
      (e ->> 'amountPaise')::bigint as amount_paise
    from jsonb_array_elements(p_lines) e
  loop
    insert into public.split_group_settlement_lines
      (settlement_id, group_id, from_user, to_user,
       from_username, to_username, amount_paise)
    values (v_id, p_group, v_line.from_user,
      v_line.to_user,
      coalesce((select p.username
        from public.user_profiles p
        where p.id = v_line.from_user), ''),
      coalesce((select p.username
        from public.user_profiles p
        where p.id = v_line.to_user), ''),
      v_line.amount_paise);
  end loop;
  v_count := jsonb_array_length(p_lines);
  perform public.bump_lifetime_stat(
    'split_group_settlement_days_created');
  perform public.bump_daily_stat(
    'split_group_settlement_days_created');
  perform public.bump_lifetime_stat(
    'split_group_settlement_lines_created', v_count);
  perform public.bump_daily_stat(
    'split_group_settlement_lines_created',
    now(), v_count);
  return jsonb_build_object('ok', true, 'id', v_id,
    'settlementDate', v_due, 'lines', v_count);
end;
$$;
revoke all on function
  public.create_split_group_settlement_day(
    uuid, text, int, date, jsonb)
  from public, anon;
grant execute on function
  public.create_split_group_settlement_day(
    uuid, text, int, date, jsonb)
  to authenticated;

-- Payer marks their own line paid (pending -> paid).
-- Works while the feature is off so an existing
-- settlement is never trapped; creating is blocked.
create or replace function
  public.mark_split_group_settlement_paid(p_line uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_line public.split_group_settlement_lines%rowtype;
  v_status text;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  select * into v_line
  from public.split_group_settlement_lines
  where id = p_line for update;
  if not found then
    raise exception 'That payment is not available';
  end if;
  if v_line.from_user <> v_me then
    raise exception 'Only the payer can mark this paid';
  end if;
  select status into v_status
  from public.split_group_settlement_days
  where id = v_line.settlement_id;
  if v_status <> 'open' then
    raise exception 'This settlement is closed';
  end if;
  if v_line.state <> 'pending' then
    raise exception 'This payment is already marked';
  end if;
  update public.split_group_settlement_lines
     set state = 'paid', paid_at = now()
   where id = p_line;
  perform public.bump_lifetime_stat(
    'split_group_settlement_lines_paid');
  perform public.bump_daily_stat(
    'split_group_settlement_lines_paid');
  return jsonb_build_object('ok', true, 'state', 'paid');
end;
$$;
revoke all on function
  public.mark_split_group_settlement_paid(uuid)
  from public, anon;
grant execute on function
  public.mark_split_group_settlement_paid(uuid)
  to authenticated;

-- Receiver confirms received (paid -> confirmed). When
-- every line is confirmed the settlement closes itself.
create or replace function
  public.confirm_split_group_settlement_received(
    p_line uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_line public.split_group_settlement_lines%rowtype;
  v_status text;
  v_closed boolean := false;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  select * into v_line
  from public.split_group_settlement_lines
  where id = p_line for update;
  if not found then
    raise exception 'That payment is not available';
  end if;
  if v_line.to_user <> v_me then
    raise exception
      'Only the receiver can confirm this';
  end if;
  select status into v_status
  from public.split_group_settlement_days
  where id = v_line.settlement_id for update;
  if v_status <> 'open' then
    raise exception 'This settlement is closed';
  end if;
  if v_line.state <> 'paid' then
    raise exception
      'This payment is not waiting for confirmation';
  end if;
  update public.split_group_settlement_lines
     set state = 'confirmed', confirmed_at = now()
   where id = p_line;
  perform public.bump_lifetime_stat(
    'split_group_settlement_lines_confirmed');
  perform public.bump_daily_stat(
    'split_group_settlement_lines_confirmed');
  if not exists (select 1
      from public.split_group_settlement_lines l
      where l.settlement_id = v_line.settlement_id
        and l.state <> 'confirmed') then
    update public.split_group_settlement_days
       set status = 'closed',
           close_reason = 'all_confirmed',
           closed_by = v_me, closed_at = now()
     where id = v_line.settlement_id;
    perform public.bump_lifetime_stat(
      'split_group_settlement_days_closed');
    perform public.bump_daily_stat(
      'split_group_settlement_days_closed');
    v_closed := true;
  end if;
  return jsonb_build_object('ok', true,
    'state', 'confirmed', 'closed', v_closed);
end;
$$;
revoke all on function
  public.confirm_split_group_settlement_received(uuid)
  from public, anon;
grant execute on function
  public.confirm_split_group_settlement_received(uuid)
  to authenticated;

-- Creator closes an open settlement; outstanding lines
-- stay pending/paid in the history, honestly unpaid.
create or replace function
  public.close_split_group_settlement_day(
    p_settlement uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.split_group_settlement_days%rowtype;
  v_outstanding int;
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  select * into v_row
  from public.split_group_settlement_days
  where id = p_settlement for update;
  if not found then
    raise exception 'That settlement is not available';
  end if;
  if v_row.created_by <> v_me then
    raise exception
      'Only the group creator can close this settlement';
  end if;
  if v_row.status <> 'open' then
    raise exception 'This settlement is already closed';
  end if;
  select count(*) into v_outstanding
  from public.split_group_settlement_lines l
  where l.settlement_id = p_settlement
    and l.state <> 'confirmed';
  update public.split_group_settlement_days
     set status = 'closed', close_reason = 'organiser',
         closed_by = v_me, closed_at = now()
   where id = p_settlement;
  perform public.bump_lifetime_stat(
    'split_group_settlement_days_closed');
  perform public.bump_daily_stat(
    'split_group_settlement_days_closed');
  return jsonb_build_object('ok', true,
    'outstanding', v_outstanding);
end;
$$;
revoke all on function
  public.close_split_group_settlement_day(uuid)
  from public, anon;
grant execute on function
  public.close_split_group_settlement_day(uuid)
  to authenticated;

create or replace function
  public.admin_split_group_settlement_day_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupSettlementDaysCreated',
      public.lifetime_stat(
        'split_group_settlement_days_created'),
    'splitGroupSettlementDaysCreatedToday',
      public.daily_stat(
        'split_group_settlement_days_created'),
    'splitGroupSettlementLinesCreated',
      public.lifetime_stat(
        'split_group_settlement_lines_created'),
    'splitGroupSettlementLinesPaid',
      public.lifetime_stat(
        'split_group_settlement_lines_paid'),
    'splitGroupSettlementLinesConfirmed',
      public.lifetime_stat(
        'split_group_settlement_lines_confirmed'),
    'splitGroupSettlementDaysClosed',
      public.lifetime_stat(
        'split_group_settlement_days_closed'),
    'splitGroupSettlementDaysOpenNow',
      (select count(*)
       from public.split_group_settlement_days
       where status = 'open'),
    'splitGroupSettlementLinesOutstandingNow',
      (select count(*)
       from public.split_group_settlement_lines l
       join public.split_group_settlement_days s
         on s.id = l.settlement_id
       where s.status = 'open'
         and l.state <> 'confirmed'));
end;
$$;
revoke all on function
  public.admin_split_group_settlement_day_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_settlement_day_stats()
  to authenticated;

-- Weekly goals kind filter use: count only, never
-- which kind was picked.
create or replace function
  public.record_home_weekly_goals_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign-in required';
  end if;
  if not public.home_weekly_goals_kind_filter_enabled()
  then
    raise exception
      'Weekly goals kind filter is currently turned off';
  end if;
  perform public.bump_lifetime_stat(
    'home_weekly_goals_kind_filter_uses');
  perform public.bump_daily_stat(
    'home_weekly_goals_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_weekly_goals_kind_filter()
  from public, anon;
grant execute on function
  public.record_home_weekly_goals_kind_filter()
  to authenticated;

create or replace function
  public.admin_home_weekly_goals_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeWeeklyGoalsKindFilterUses',
      public.lifetime_stat(
        'home_weekly_goals_kind_filter_uses'),
    'homeWeeklyGoalsKindFilterUsesToday',
      public.daily_stat(
        'home_weekly_goals_kind_filter_uses'));
end;
$$;
revoke all on function
  public.admin_home_weekly_goals_kind_filter_stats()
  from public, anon;
grant execute on function
  public.admin_home_weekly_goals_kind_filter_stats()
  to authenticated;
