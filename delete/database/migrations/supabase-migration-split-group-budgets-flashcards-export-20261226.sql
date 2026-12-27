-- Split group budgets (v445 BIG) + Flashcards export (v445 SMALL).
-- One monthly budget per split group, set or removed by any member;
-- only members can see it (member-checked in every RPC and by RLS).
-- Flashcards export downloads your own shown cards as plain text made
-- on the device; only a count of exports is recorded, never card
-- text. Lifetime counters only ever grow; no ratings/polls/public
-- counts/close friends/shares/reminders.

insert into public.site_settings (key, value) values
  ('split_group_budgets_enabled', 'true'),
  ('flashcards_export_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_group_budgets_set', 0),
  ('split_group_budgets_removed', 0),
  ('flashcards_exports', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_group_budgets (
  group_id uuid primary key
    references public.split_groups(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  set_by uuid not null references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now()
);
alter table public.split_group_budgets enable row level security;
revoke all on public.split_group_budgets
  from public, anon, authenticated;
drop policy if exists split_group_budgets_member_read
  on public.split_group_budgets;
create policy split_group_budgets_member_read
  on public.split_group_budgets for select to authenticated
  using (public.is_split_group_member(group_id, (select auth.uid())));

create or replace function public.split_group_budgets_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_groups_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_budgets_enabled' and value = 'false');
$$;
revoke all on function public.split_group_budgets_enabled()
  from public, anon;
grant execute on function public.split_group_budgets_enabled()
  to authenticated;

-- Budgets for groups I belong to only.
create or replace function public.my_split_group_budgets()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.split_group_budgets_enabled(),
    'budgets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'groupId', b.group_id, 'amount', b.amount,
        'setBy', b.set_by, 'setByUsername', p.username))
      from public.split_group_budgets b
      left join public.user_profiles p on p.id = b.set_by
      where public.is_split_group_member(b.group_id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_group_budgets() from public, anon;
grant execute on function public.my_split_group_budgets() to authenticated;

-- Any member may set the group's monthly budget.
create or replace function public.set_split_group_budget(
  p_group uuid, p_amount numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a budget amount above zero';
  end if;
  if not public.split_group_budgets_enabled() then
    raise exception 'Group budgets are currently turned off';
  end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'Only group members can set the group budget';
  end if;
  insert into public.split_group_budgets (group_id, amount, set_by)
  values (p_group, round(p_amount, 2), v_me)
  on conflict (group_id) do update
    set amount = excluded.amount, set_by = excluded.set_by,
        updated_at = now();
  perform public.bump_lifetime_stat('split_group_budgets_set');
  perform public.bump_daily_stat('split_group_budgets_set');
  return jsonb_build_object('amount', round(p_amount, 2));
end;
$$;
revoke all on function public.set_split_group_budget(uuid, numeric)
  from public, anon;
grant execute on function public.set_split_group_budget(uuid, numeric)
  to authenticated;

-- Any member may remove it, even while budgets are turned off.
create or replace function public.delete_split_group_budget(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'Only group members can remove the group budget';
  end if;
  delete from public.split_group_budgets where group_id = p_group;
  if found then
    perform public.bump_lifetime_stat('split_group_budgets_removed');
    perform public.bump_daily_stat('split_group_budgets_removed');
  end if;
  return jsonb_build_object('removed', true);
end;
$$;
revoke all on function public.delete_split_group_budget(uuid)
  from public, anon;
grant execute on function public.delete_split_group_budget(uuid)
  to authenticated;

create or replace function public.admin_split_group_budget_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupBudgetsSet',
      public.lifetime_stat('split_group_budgets_set'),
    'splitGroupBudgetsSetToday',
      public.daily_stat('split_group_budgets_set'),
    'splitGroupBudgetsRemoved',
      public.lifetime_stat('split_group_budgets_removed'),
    'splitGroupBudgetsRemovedToday',
      public.daily_stat('split_group_budgets_removed'),
    'splitGroupBudgetsNow',
      (select count(*) from public.split_group_budgets));
end;
$$;
revoke all on function public.admin_split_group_budget_stats()
  from public, anon;
grant execute on function public.admin_split_group_budget_stats()
  to authenticated;

-- my_flashcards gains exportEnabled (v444 body otherwise unchanged).
create or replace function public.my_flashcards()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_enabled' and value = 'false'),
    'studyEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_study_enabled' and value = 'false'),
    'searchEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_search_enabled' and value = 'false'),
    'exportEnabled', not exists (select 1 from public.site_settings
      where key = 'flashcards_export_enabled' and value = 'false'),
    'cards', coalesce((
      select jsonb_agg(card order by created_at desc)
      from (
        select created_at, jsonb_build_object(
          'id', id, 'subject', subject,
          'front', front, 'back', back,
          'known', study_known) as card
        from public.revision_flashcards where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_flashcards() from public, anon;
grant execute on function public.my_flashcards() to authenticated;

-- Count-only: card text never leaves the device.
create or replace function public.record_flashcards_export()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('flashcards_enabled',
                           'flashcards_export_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('flashcards_exports');
  perform public.bump_daily_stat('flashcards_exports');
end;
$$;
revoke all on function public.record_flashcards_export()
  from public, anon;
grant execute on function public.record_flashcards_export()
  to authenticated;

create or replace function public.admin_flashcards_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'flashcardsExports', public.lifetime_stat('flashcards_exports'),
    'flashcardsExportsToday', public.daily_stat('flashcards_exports'));
end;
$$;
revoke all on function public.admin_flashcards_export_stats()
  from public, anon;
grant execute on function public.admin_flashcards_export_stats()
  to authenticated;

notify pgrst, 'reload schema';
