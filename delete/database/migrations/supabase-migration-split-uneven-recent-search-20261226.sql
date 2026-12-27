-- Split uneven custom amounts (v455 BIG) + People recently
-- active search (v455 SMALL). Uneven: custom amount per person
-- instead of equal shares on Add expense (local/shared) and
-- split-group expenses; amounts must add up to the total and
-- balances use them. Equal expenses unchanged (shares null).
-- Search filters your own recently active list on your device;
-- only a count of searches is recorded, never what was typed,
-- and no result count is shown. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('split_uneven_enabled', 'true'),
  ('people_recent_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_uneven_expenses', 0),
  ('people_recent_searches', 0)
on conflict (stat_key) do nothing;

alter table public.split_shared_expenses
  add column if not exists shares jsonb;
alter table public.split_group_expenses
  add column if not exists shares jsonb;

-- Shared uneven expenses: validate + count on insert, so the
-- toggle and the adding-up rule hold however the row is created.
create or replace function public.split_shared_uneven_guard()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare
  v_sum numeric;
  v_count integer;
begin
  if new.shares is null then return new; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_uneven_enabled'
               and value = 'false') then
    raise exception 'Uneven split is currently turned off';
  end if;
  if jsonb_typeof(new.shares) <> 'object' then
    raise exception 'Custom amounts must add up to the total';
  end if;
  select coalesce(sum((value)::numeric), 0), count(*)
    into v_sum, v_count
  from jsonb_each_text(new.shares)
  where value ~ '^[0-9]+(\.[0-9]{1,2})?$';
  if v_count <> (select count(*) from jsonb_object_keys(new.shares))
     or v_count <> jsonb_array_length(coalesce(new.people, '[]'::jsonb))
     or round(v_sum, 2) <> round(new.amount, 2) then
    raise exception 'Custom amounts must add up to the total';
  end if;
  perform public.bump_lifetime_stat('split_uneven_expenses');
  perform public.bump_daily_stat('split_uneven_expenses');
  return new;
end;
$$;
revoke all on function public.split_shared_uneven_guard()
  from public, anon, authenticated;
drop trigger if exists split_shared_uneven_guard
  on public.split_shared_expenses;
create trigger split_shared_uneven_guard
  before insert on public.split_shared_expenses
  for each row execute function public.split_shared_uneven_guard();

-- Local uneven expenses are counted by the page (count only).
create or replace function public.record_split_uneven_expense()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'split_uneven_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_uneven_expenses');
  perform public.bump_daily_stat('split_uneven_expenses');
end;
$$;
revoke all on function public.record_split_uneven_expense()
  from public, anon;
grant execute on function public.record_split_uneven_expense()
  to authenticated;

create or replace function public.admin_split_uneven_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitUnevenExpenses',
      public.lifetime_stat('split_uneven_expenses'),
    'splitUnevenExpensesToday',
      public.daily_stat('split_uneven_expenses'),
    'splitUnevenNow',
      (select count(*) from public.split_shared_expenses
       where shares is not null)
      + (select count(*) from public.split_group_expenses
         where shares is not null));
end;
$$;
revoke all on function public.admin_split_uneven_stats()
  from public, anon;
grant execute on function public.admin_split_uneven_stats()
  to authenticated;

-- Group balance now uses custom shares when present.
create or replace function public.split_group_balance(
  p_group uuid, p_user uuid)
returns numeric language sql stable security definer
set search_path = public as $$
  select coalesce((
    select sum(case
      when e.paid_by = p_user
        then e.amount - coalesce((e.shares ->> p_user::text)::numeric,
          e.amount / array_length(e.split_among, 1))
      when p_user = any (e.split_among)
        then - coalesce((e.shares ->> p_user::text)::numeric,
          e.amount / array_length(e.split_among, 1))
      else 0 end)
    from public.split_group_expenses e where e.group_id = p_group), 0)
  + coalesce((
    select sum(case when s.from_user = p_user then s.amount
                    when s.to_user = p_user then -s.amount else 0 end)
    from public.split_group_settlements s where s.group_id = p_group), 0);
$$;
revoke all on function public.split_group_balance(uuid, uuid)
  from public, anon, authenticated;

-- Group expense with optional custom shares (default null keeps
-- older cached pages working with equal shares).
drop function if exists public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[]);
create or replace function public.add_split_group_expense(
  p_group uuid, p_title text, p_amount numeric, p_category text,
  p_paid_by uuid, p_split_among uuid[], p_shares jsonb default null)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_people jsonb;
  v_id uuid;
  v_sum numeric;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group'; end if;
  if char_length(trim(coalesce(p_title, ''))) < 1
     or char_length(trim(p_title)) > 80 then
    raise exception 'Enter what the expense was for'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a valid amount'; end if;
  if coalesce(array_length(p_split_among, 1), 0) < 1
     or not (p_paid_by = any (p_split_among)) then
    raise exception 'The payer must be part of the split'; end if;
  if exists (select 1 from unnest(p_split_among) as x
             where not public.is_split_group_member(p_group, x)) then
    raise exception 'Everyone in the split must be a group member'; end if;
  if p_shares is not null then
    if exists (select 1 from public.site_settings
               where key = 'split_uneven_enabled'
                 and value = 'false') then
      raise exception 'Uneven split is currently turned off'; end if;
    if jsonb_typeof(p_shares) <> 'object' then
      raise exception 'Custom amounts must add up to the total'; end if;
    select coalesce(sum((value)::numeric), 0), count(*)
      into v_sum, v_count
    from jsonb_each_text(p_shares)
    where value ~ '^[0-9]+(\.[0-9]{1,2})?$'
      and key::uuid = any (p_split_among);
    if v_count <> array_length(p_split_among, 1)
       or v_count <> (select count(*) from jsonb_object_keys(p_shares))
       or round(v_sum, 2) <> round(p_amount, 2) then
      raise exception 'Custom amounts must add up to the total'; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', coalesce(p.display_name, '@' || p.username),
      'username', p.username, 'avatar_url', coalesce(p.avatar_url, ''))
      order by p.username), '[]'::jsonb)
    into v_people
  from public.user_profiles p where p.id = any (p_split_among);
  insert into public.split_group_expenses (group_id, created_by, title,
      amount, category, paid_by, split_among, people, shares)
  values (p_group, v_me, trim(p_title), round(p_amount, 2),
      coalesce(nullif(trim(p_category), ''), 'Other'),
      p_paid_by, p_split_among, v_people, p_shares)
  returning id into v_id;
  perform public.split_group_bump('expense');
  if p_shares is not null then
    perform public.bump_lifetime_stat('split_uneven_expenses');
    perform public.bump_daily_stat('split_uneven_expenses');
  end if;
  return jsonb_build_object('status', 'added', 'expenseId', v_id);
end; $$;
revoke all on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[], jsonb) from public, anon;
grant execute on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[], jsonb) to authenticated;

-- my_split_groups: same as before plus each expense's shares.
create or replace function public.my_split_groups()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  tpl public.split_group_templates;
  due date;
  guard int;
  v_expense uuid;
  v_added int := 0;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if public.split_group_templates_enabled() then
    for tpl in
      select t.* from public.split_group_templates t
      where t.cadence <> 'once' and not t.paused
        and t.next_due <= ist_today
        and public.is_split_group_member(t.group_id, v_me)
      order by t.next_due
      for update skip locked
    loop
      due := tpl.next_due;
      guard := 0;
      while due <= ist_today and guard < 520 loop
        insert into public.split_group_template_occurrences
          (template_id, due_date)
        values (tpl.id, due)
        on conflict do nothing;
        if found then
          v_expense := public.split_group_template_add_expense(
            tpl, due, tpl.created_by);
          if v_expense is not null then
            update public.split_group_template_occurrences
            set expense_id = v_expense
            where template_id = tpl.id and due_date = due;
            v_added := v_added + 1;
          end if;
        end if;
        due := public.split_recurring_advance(
          due, tpl.cadence, tpl.anchor_day);
        guard := guard + 1;
      end loop;
      update public.split_group_templates
      set next_due = due where id = tpl.id;
    end loop;
    if v_added > 0 then
      perform public.split_group_template_bump('generated', v_added);
    end if;
  end if;
  return jsonb_build_object(
    'enabled', public.split_groups_enabled(),
    'templatesEnabled', public.split_group_templates_enabled(),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'createdBy', g.created_by,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'name', coalesce(p.display_name, '@' || p.username),
            'username', p.username,
            'avatar_url', coalesce(p.avatar_url, ''))
            order by p.username)
          from public.split_group_members m
          join public.user_profiles p on p.id = m.user_id
          where m.group_id = g.id), '[]'::jsonb),
        'expenses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', e.id, 'title', e.title, 'amount', e.amount,
            'category', e.category, 'date', e.expense_date,
            'paidBy', e.paid_by, 'splitAmong', e.split_among,
            'shares', e.shares,
            'people', e.people, 'createdBy', e.created_by)
            order by e.expense_date desc, e.created_at desc)
          from public.split_group_expenses e
          where e.group_id = g.id), '[]'::jsonb),
        'templates', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'title', t.title, 'amount', t.amount,
            'category', t.category, 'cadence', t.cadence,
            'nextDue', t.next_due, 'paused', t.paused,
            'paidBy', t.paid_by, 'splitAmong', t.split_among,
            'createdBy', t.created_by)
            order by t.created_at)
          from public.split_group_templates t
          where t.group_id = g.id), '[]'::jsonb),
        'settlements', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'fromUser', s.from_user, 'toUser', s.to_user,
            'amount', s.amount, 'date', s.created_at)
            order by s.created_at desc)
          from public.split_group_settlements s
          where s.group_id = g.id), '[]'::jsonb))
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)), '[]'::jsonb));
end; $$;
revoke all on function public.my_split_groups() from public, anon;
grant execute on function public.my_split_groups() to authenticated;

-- Recently active: same list, plus whether its search is on.
create or replace function public.my_recently_active_friends(
  p_window_hours integer default 24)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_hours integer := least(greatest(coalesce(p_window_hours, 24), 1), 168);
  v_friends jsonb;
  v_shown integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'people_recent_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'friends', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(friend order by online desc,
           last_seen_at desc, username), '[]'::jsonb), count(*)
    into v_friends, v_shown
  from (
    select jsonb_build_object(
             'username', p.username,
             'conversationId', c.id,
             'online', pr.last_seen_at > now() - interval '60 seconds'
               and (pr.is_online is distinct from false
                 or pr.offline_at > now() - interval '5 seconds'),
             'lastSeenAt', pr.last_seen_at) as friend,
           pr.last_seen_at > now() - interval '60 seconds'
             and (pr.is_online is distinct from false
               or pr.offline_at > now() - interval '5 seconds') as online,
           pr.last_seen_at, p.username
    from public.direct_conversations c
    join public.user_profiles p
      on p.id = case when c.user_one = v_me
                     then c.user_two else c.user_one end
    join public.user_presence pr on pr.user_id = p.id
    where (c.user_one = v_me or c.user_two = v_me)
      and p.username is not null
      and p.is_active is distinct from false
      and p.is_discoverable is distinct from false
      and pr.last_seen_at > now() - make_interval(hours => v_hours)
      and not exists (select 1 from public.user_blocks b
        where (b.blocker_id = v_me and b.blocked_id = p.id)
           or (b.blocker_id = p.id and b.blocked_id = v_me))
  ) rows;
  perform public.bump_lifetime_stat('people_recent_views');
  perform public.bump_daily_stat('people_recent_views');
  perform public.bump_lifetime_stat(
    'people_recent_friends_shown', v_shown);
  perform public.bump_daily_stat(
    'people_recent_friends_shown', now(), v_shown);
  return jsonb_build_object('enabled', true, 'friends', v_friends,
    'searchEnabled', not exists (select 1 from public.site_settings
      where key = 'people_recent_search_enabled'
        and value = 'false'));
end;
$$;
revoke all on function public.my_recently_active_friends(integer)
  from public, anon;
grant execute on function public.my_recently_active_friends(integer)
  to authenticated;

create or replace function public.record_people_recent_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('people_recent_enabled',
                           'people_recent_search_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('people_recent_searches');
  perform public.bump_daily_stat('people_recent_searches');
end;
$$;
revoke all on function public.record_people_recent_search()
  from public, anon;
grant execute on function public.record_people_recent_search()
  to authenticated;

create or replace function public.admin_people_recent_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleRecentSearches',
      public.lifetime_stat('people_recent_searches'),
    'peopleRecentSearchesToday',
      public.daily_stat('people_recent_searches'));
end;
$$;
revoke all on function public.admin_people_recent_search_stats()
  from public, anon;
grant execute on function public.admin_people_recent_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
