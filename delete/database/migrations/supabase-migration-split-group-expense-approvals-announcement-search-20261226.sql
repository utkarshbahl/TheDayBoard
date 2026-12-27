-- Split group expense approvals (v598 BIG) + Messages
-- group announcement search (v598 SMALL). The group
-- creator can turn on approval mode for their group;
-- while it is on, a member's new group expense (through
-- add_split_group_expense) stays a pending proposal that
-- does not affect balances until another member (never
-- the proposer; the creator can approve other members'
-- proposals) approves it, which creates the expense
-- through the same validated insert path exact to the
-- paise. Reject needs a reason; the proposer can edit or
-- withdraw a pending proposal; decided proposals stay in
-- the group history. Approval mode off (or the Admin
-- toggle off) keeps the existing direct expense flow
-- unchanged, and pending proposals can still be
-- approved, rejected or withdrawn. Members only (RLS +
-- RPC checks), @username labels, Admin counts only, no
-- reminders or public counts. Announcement search is
-- client-side over what the participant can already see;
-- only a count of searches is recorded, never the query.
-- Lifetime counters only grow. Bounds mirror
-- SPLIT_GROUPS.expenseApprovals and
-- MESSAGES.groupAnnouncements.search.

insert into public.site_settings (key, value) values
  ('split_group_expense_approvals_enabled', 'true'),
  ('private_message_group_announcement_search_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_group_expense_proposals', 0),
  ('split_group_expense_approvals', 0),
  ('split_group_expense_rejections', 0),
  ('split_group_expense_withdrawals', 0),
  ('split_group_expense_proposal_edits', 0),
  ('message_group_announcement_searches', 0)
on conflict (stat_key) do nothing;

alter table public.split_groups
  add column if not exists approval_mode boolean
    not null default false;

create table if not exists
  public.split_group_expense_proposals (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.split_groups (id) on delete cascade,
  proposer_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 80),
  amount numeric(12, 2) not null check (amount > 0),
  category text not null default 'Other',
  paid_by uuid not null,
  split_among uuid[] not null,
  shares jsonb,
  status text not null default 'pending'
    check (status in
      ('pending', 'approved', 'rejected', 'withdrawn')),
  reject_reason text
    check (reject_reason is null
      or char_length(trim(reject_reason)) between 1 and 200),
  decided_by uuid references auth.users (id)
    on delete set null,
  decided_at timestamptz,
  expense_id uuid
    references public.split_group_expenses (id)
    on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid_by = any (split_among)),
  check (coalesce(array_length(split_among, 1), 0) >= 1),
  check (status <> 'rejected' or reject_reason is not null)
);
create index if not exists
  split_group_expense_proposals_group_idx
  on public.split_group_expense_proposals
  (group_id, created_at desc);

alter table public.split_group_expense_proposals
  enable row level security;
revoke all on public.split_group_expense_proposals
  from public, anon;
grant select on public.split_group_expense_proposals
  to authenticated;
revoke insert, update, delete
  on public.split_group_expense_proposals
  from authenticated;
drop policy if exists "Split group members only"
  on public.split_group_expense_proposals;
create policy "Split group members only"
  on public.split_group_expense_proposals
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));

do $$
begin
  alter publication supabase_realtime
    add table public.split_group_expense_proposals;
exception when duplicate_object then null;
end $$;

create or replace function
  public.split_group_expense_approvals_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in (
      'split_group_expense_approvals_enabled',
      'split_groups_enabled', 'split_enabled')
      and value = 'false');
$$;
revoke all on function
  public.split_group_expense_approvals_enabled()
  from public, anon, authenticated;

-- Shared validation for a group expense or proposal: the
-- exact checks add_split_group_expense has always made.
-- p_check_uneven is false only when approving an existing
-- proposal, so turning uneven off later cannot strand a
-- proposal members already agreed to look at.
create or replace function
  public.split_group_expense_validate(
    p_group uuid, p_title text, p_amount numeric,
    p_paid_by uuid, p_split_among uuid[],
    p_shares jsonb, p_check_uneven boolean)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_sum numeric;
  v_count integer;
begin
  if char_length(trim(coalesce(p_title, ''))) < 1
     or char_length(trim(p_title)) > 80 then
    raise exception 'Enter what the expense was for';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a valid amount';
  end if;
  if coalesce(array_length(p_split_among, 1), 0) < 1
     or not (p_paid_by = any (p_split_among)) then
    raise exception 'The payer must be part of the split';
  end if;
  if exists (select 1 from unnest(p_split_among) as x
             where not public.is_split_group_member(
               p_group, x)) then
    raise exception
      'Everyone in the split must be a group member';
  end if;
  if p_shares is not null then
    if p_check_uneven and exists (
        select 1 from public.site_settings
        where key = 'split_uneven_enabled'
          and value = 'false') then
      raise exception 'Uneven split is currently turned off';
    end if;
    if jsonb_typeof(p_shares) <> 'object' then
      raise exception 'Custom amounts must add up to the total';
    end if;
    select coalesce(sum((value)::numeric), 0), count(*)
      into v_sum, v_count
    from jsonb_each_text(p_shares)
    where value ~ '^[0-9]+(\.[0-9]{1,2})?$'
      and key::uuid = any (p_split_among);
    if v_count <> array_length(p_split_among, 1)
       or v_count <> (select count(*)
                      from jsonb_object_keys(p_shares))
       or round(v_sum, 2) <> round(p_amount, 2) then
      raise exception 'Custom amounts must add up to the total';
    end if;
  end if;
end;
$$;
revoke all on function public.split_group_expense_validate(
  uuid, text, numeric, uuid, uuid[], jsonb, boolean)
  from public, anon, authenticated;

-- The one group-expense insert path, shared by the direct
-- flow and by approving a proposal (created_by is the
-- proposer then), so balances and counters behave exactly
-- as a directly added expense.
create or replace function
  public.split_group_expense_insert(
    p_group uuid, p_created_by uuid, p_title text,
    p_amount numeric, p_category text, p_paid_by uuid,
    p_split_among uuid[], p_shares jsonb)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  v_people jsonb;
  v_id uuid;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', coalesce(p.display_name, '@' || p.username),
      'username', p.username,
      'avatar_url', coalesce(p.avatar_url, ''))
      order by p.username), '[]'::jsonb)
    into v_people
  from public.user_profiles p where p.id = any (p_split_among);
  insert into public.split_group_expenses (group_id,
      created_by, title, amount, category, paid_by,
      split_among, people, shares)
  values (p_group, p_created_by, trim(p_title),
      round(p_amount, 2),
      coalesce(nullif(trim(p_category), ''), 'Other'),
      p_paid_by, p_split_among, v_people, p_shares)
  returning id into v_id;
  perform public.split_group_bump('expense');
  if p_shares is not null then
    perform public.bump_lifetime_stat(
      'split_uneven_expenses');
    perform public.bump_daily_stat('split_uneven_expenses');
  end if;
  return v_id;
end;
$$;
revoke all on function public.split_group_expense_insert(
  uuid, uuid, text, numeric, text, uuid, uuid[], jsonb)
  from public, anon, authenticated;

-- add_split_group_expense: unchanged direct flow, except
-- that a group in approval mode (feature on) turns the
-- expense into a pending proposal instead, exact to the
-- paise, with no balance change until approved.
create or replace function public.add_split_group_expense(
  p_group uuid, p_title text, p_amount numeric,
  p_category text, p_paid_by uuid, p_split_among uuid[],
  p_shares jsonb default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_mode boolean;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off';
  end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group';
  end if;
  perform public.split_group_expense_validate(p_group,
    p_title, p_amount, p_paid_by, p_split_among, p_shares,
    true);
  select approval_mode into v_mode
  from public.split_groups where id = p_group;
  if coalesce(v_mode, false)
     and public.split_group_expense_approvals_enabled() then
    if round(p_amount, 2) <> p_amount then
      raise exception 'Enter a valid amount';
    end if;
    insert into public.split_group_expense_proposals (
        group_id, proposer_id, title, amount, category,
        paid_by, split_among, shares)
    values (p_group, v_me, trim(p_title), p_amount,
        coalesce(nullif(trim(p_category), ''), 'Other'),
        p_paid_by, p_split_among, p_shares)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_group_expense_proposals');
    perform public.bump_daily_stat(
      'split_group_expense_proposals');
    return jsonb_build_object(
      'status', 'pending', 'proposalId', v_id);
  end if;
  v_id := public.split_group_expense_insert(p_group, v_me,
    p_title, p_amount, p_category, p_paid_by,
    p_split_among, p_shares);
  return jsonb_build_object(
    'status', 'added', 'expenseId', v_id);
end;
$$;
revoke all on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[], jsonb)
  from public, anon;
grant execute on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[], jsonb)
  to authenticated;

create or replace function
  public.set_split_group_approval_mode(
    p_group uuid, p_on boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not exists (select 1 from public.split_groups
                 where id = p_group
                   and created_by = v_me) then
    raise exception
      'Only the group creator can change approval mode';
  end if;
  if coalesce(p_on, false)
     and not public
       .split_group_expense_approvals_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.split_groups
  set approval_mode = coalesce(p_on, false)
  where id = p_group;
  return jsonb_build_object(
    'ok', true, 'approvalMode', coalesce(p_on, false));
end;
$$;
revoke all on function
  public.set_split_group_approval_mode(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_split_group_approval_mode(uuid, boolean)
  to authenticated;

create or replace function
  public.my_split_group_expense_approvals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  return jsonb_build_object(
    'enabled',
      public.split_group_expense_approvals_enabled(),
    'modes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'groupId', g.id,
          'approvalMode', g.approval_mode)
        order by g.created_at)
      from public.split_groups g
      join public.split_group_members m
        on m.group_id = g.id and m.user_id = v_me),
      '[]'::jsonb),
    'proposals', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', pr.id,
          'groupId', pr.group_id,
          'title', pr.title,
          'amountPaise', round(pr.amount * 100)::bigint,
          'category', pr.category,
          'paidBy', pr.paid_by,
          'paidByUsername', payer.username,
          'splitAmong', to_jsonb(pr.split_among),
          'shares', pr.shares,
          'proposerId', pr.proposer_id,
          'proposerUsername', proposer.username,
          'mine', pr.proposer_id = v_me,
          'status', pr.status,
          'rejectReason', pr.reject_reason,
          'decidedByUsername', decider.username,
          'expenseId', pr.expense_id,
          'createdAt', pr.created_at,
          'decidedAt', pr.decided_at)
        order by (pr.status = 'pending') desc,
          pr.created_at desc)
      from public.split_group_expense_proposals pr
      join public.split_group_members m
        on m.group_id = pr.group_id and m.user_id = v_me
      left join public.user_profiles proposer
        on proposer.id = pr.proposer_id
      left join public.user_profiles payer
        on payer.id = pr.paid_by
      left join public.user_profiles decider
        on decider.id = pr.decided_by),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_group_expense_approvals()
  from public, anon;
grant execute on function
  public.my_split_group_expense_approvals()
  to authenticated;

create or replace function
  public.edit_split_group_expense_proposal(
    p_proposal uuid, p_title text, p_amount numeric,
    p_category text, p_paid_by uuid,
    p_split_among uuid[], p_shares jsonb default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  pr public.split_group_expense_proposals;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_group_expense_approvals_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into pr
  from public.split_group_expense_proposals
  where id = p_proposal for update;
  if not found or pr.proposer_id <> v_me
     or pr.status <> 'pending' then
    raise exception 'That proposal cannot be edited';
  end if;
  perform public.split_group_expense_validate(pr.group_id,
    p_title, p_amount, p_paid_by, p_split_among, p_shares,
    true);
  if round(p_amount, 2) <> p_amount then
    raise exception 'Enter a valid amount';
  end if;
  update public.split_group_expense_proposals
  set title = trim(p_title), amount = p_amount,
      category = coalesce(
        nullif(trim(p_category), ''), 'Other'),
      paid_by = p_paid_by, split_among = p_split_among,
      shares = p_shares, updated_at = now()
  where id = p_proposal;
  perform public.bump_lifetime_stat(
    'split_group_expense_proposal_edits');
  perform public.bump_daily_stat(
    'split_group_expense_proposal_edits');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.edit_split_group_expense_proposal(
    uuid, text, numeric, text, uuid, uuid[], jsonb)
  from public, anon;
grant execute on function
  public.edit_split_group_expense_proposal(
    uuid, text, numeric, text, uuid, uuid[], jsonb)
  to authenticated;

-- Approve/reject/withdraw work even if the Admin toggle
-- or the group's mode was turned off after proposing, so
-- pending proposals are never stranded.
create or replace function
  public.approve_split_group_expense_proposal(
    p_proposal uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  pr public.split_group_expense_proposals;
  v_expense uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  select * into pr
  from public.split_group_expense_proposals
  where id = p_proposal for update;
  if not found or pr.status <> 'pending'
     or pr.proposer_id = v_me
     or not public.is_split_group_member(pr.group_id, v_me)
  then
    raise exception 'That proposal cannot be approved';
  end if;
  perform public.split_group_expense_validate(pr.group_id,
    pr.title, pr.amount, pr.paid_by, pr.split_among,
    pr.shares, false);
  v_expense := public.split_group_expense_insert(
    pr.group_id, pr.proposer_id, pr.title, pr.amount,
    pr.category, pr.paid_by, pr.split_among, pr.shares);
  update public.split_group_expense_proposals
  set status = 'approved', decided_by = v_me,
      decided_at = now(), expense_id = v_expense,
      updated_at = now()
  where id = p_proposal;
  perform public.bump_lifetime_stat(
    'split_group_expense_approvals');
  perform public.bump_daily_stat(
    'split_group_expense_approvals');
  return jsonb_build_object(
    'ok', true, 'expenseId', v_expense);
end;
$$;
revoke all on function
  public.approve_split_group_expense_proposal(uuid)
  from public, anon;
grant execute on function
  public.approve_split_group_expense_proposal(uuid)
  to authenticated;

create or replace function
  public.reject_split_group_expense_proposal(
    p_proposal uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  pr public.split_group_expense_proposals;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 1
     or char_length(trim(p_reason)) > 200 then
    raise exception 'Add a short reason';
  end if;
  select * into pr
  from public.split_group_expense_proposals
  where id = p_proposal for update;
  if not found or pr.status <> 'pending'
     or pr.proposer_id = v_me
     or not public.is_split_group_member(pr.group_id, v_me)
  then
    raise exception 'That proposal cannot be rejected';
  end if;
  update public.split_group_expense_proposals
  set status = 'rejected', reject_reason = trim(p_reason),
      decided_by = v_me, decided_at = now(),
      updated_at = now()
  where id = p_proposal;
  perform public.bump_lifetime_stat(
    'split_group_expense_rejections');
  perform public.bump_daily_stat(
    'split_group_expense_rejections');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.reject_split_group_expense_proposal(uuid, text)
  from public, anon;
grant execute on function
  public.reject_split_group_expense_proposal(uuid, text)
  to authenticated;

create or replace function
  public.withdraw_split_group_expense_proposal(
    p_proposal uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  pr public.split_group_expense_proposals;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  select * into pr
  from public.split_group_expense_proposals
  where id = p_proposal for update;
  if not found or pr.proposer_id <> v_me
     or pr.status <> 'pending' then
    raise exception 'That proposal cannot be withdrawn';
  end if;
  update public.split_group_expense_proposals
  set status = 'withdrawn', decided_by = v_me,
      decided_at = now(), updated_at = now()
  where id = p_proposal;
  perform public.bump_lifetime_stat(
    'split_group_expense_withdrawals');
  perform public.bump_daily_stat(
    'split_group_expense_withdrawals');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.withdraw_split_group_expense_proposal(uuid)
  from public, anon;
grant execute on function
  public.withdraw_split_group_expense_proposal(uuid)
  to authenticated;

create or replace function
  public.admin_split_group_expense_approval_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupExpenseProposals', public.lifetime_stat(
      'split_group_expense_proposals'),
    'splitGroupExpenseProposalsToday', public.daily_stat(
      'split_group_expense_proposals'),
    'splitGroupExpenseApprovals', public.lifetime_stat(
      'split_group_expense_approvals'),
    'splitGroupExpenseRejections', public.lifetime_stat(
      'split_group_expense_rejections'),
    'splitGroupExpenseWithdrawals', public.lifetime_stat(
      'split_group_expense_withdrawals'),
    'splitGroupExpenseProposalEdits', public.lifetime_stat(
      'split_group_expense_proposal_edits'),
    'splitGroupExpenseProposalsPendingNow', (
      select count(*)
      from public.split_group_expense_proposals
      where status = 'pending'),
    'splitGroupsApprovalModeNow', (
      select count(*) from public.split_groups
      where approval_mode));
end;
$$;
revoke all on function
  public.admin_split_group_expense_approval_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_expense_approval_stats()
  to authenticated;

-- Announcement search (v598 SMALL): count of searches
-- only, never the query; needs announcements + search on.
create or replace function
  public.message_group_announcement_search_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.message_group_announcements_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'private_message_group_announcement_search_enabled'
        and value = 'false');
$$;
revoke all on function
  public.message_group_announcement_search_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_message_group_announcement_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or not public
       .message_group_announcement_search_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'message_group_announcement_searches');
  perform public.bump_daily_stat(
    'message_group_announcement_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_message_group_announcement_search()
  from public, anon;
grant execute on function
  public.record_message_group_announcement_search()
  to authenticated;

create or replace function
  public.admin_message_group_announcement_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupAnnouncementSearches', public.lifetime_stat(
      'message_group_announcement_searches'),
    'groupAnnouncementSearchesToday', public.daily_stat(
      'message_group_announcement_searches'));
end;
$$;
revoke all on function
  public.admin_message_group_announcement_search_stats()
  from public, anon;
grant execute on function
  public.admin_message_group_announcement_search_stats()
  to authenticated;
