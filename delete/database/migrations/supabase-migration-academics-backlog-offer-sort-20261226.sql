-- Academics backlog tracker (v616 BIG) + Placements
-- offer comparison sort (v616 SMALL).
-- Backlog: a signed-in person keeps their own backlog
-- items (subject, topic, central reason and priority,
-- clear-by date, open / in-progress / cleared status
-- with a cleared date, and notes), with a per-subject
-- open summary and a plain overdue line in the client.
-- Own-only, no public aggregate counts, no ratings.
-- Sort: plain Highest CTC / Joining soonest / Company
-- A-Z over your own offers, composing with search and
-- the status filter; only a count of sort uses is
-- recorded, never which sort. Lifetime counters only
-- grow. Bounds mirror ACADEMICS.backlogTracker and
-- PLACEMENTS.offerComparison.sort.

insert into public.site_settings (key, value) values
  ('academics_backlog_enabled', 'true'),
  ('placements_offer_sort_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_backlog_items_added', 0),
  ('academics_backlog_items_edited', 0),
  ('academics_backlog_status_changes', 0),
  ('academics_backlog_items_deleted', 0),
  ('academics_backlog_board_views', 0),
  ('placement_offer_sort_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_backlog_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  reason text not null
    check (reason in ('missed-class', 'not-understood',
      'ran-out-of-time', 'revision-pending', 'other')),
  priority text not null default 'medium'
    check (priority in ('high', 'medium', 'low')),
  clear_by date,
  status text not null default 'open'
    check (status in ('open', 'in-progress', 'cleared')),
  cleared_on date,
  notes text not null default ''
    check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'cleared' and cleared_on is not null)
    or (status <> 'cleared' and cleared_on is null))
);
create index if not exists academics_backlog_items_user_idx
  on public.academics_backlog_items (user_id, created_at desc);

alter table public.academics_backlog_items
  enable row level security;
revoke all on public.academics_backlog_items from public, anon;
revoke all on public.academics_backlog_items from authenticated;
grant select on public.academics_backlog_items to authenticated;
drop policy if exists "Own academics backlog items only"
  on public.academics_backlog_items;
create policy "Own academics backlog items only"
  on public.academics_backlog_items
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'academics_backlog_items') then
    alter publication supabase_realtime
      add table public.academics_backlog_items;
  end if;
end $$;

create or replace function
  public.academics_backlog_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_backlog_enabled'
      and value = 'false');
$$;
revoke all on function public.academics_backlog_enabled()
  from public, anon, authenticated;

create or replace function
  public.placements_offer_sort_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_offer_comparison_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'placements_offer_sort_enabled'
        and value = 'false');
$$;
revoke all on function public.placements_offer_sort_enabled()
  from public, anon, authenticated;

-- Own read: every backlog item, newest first.
create or replace function public.my_academics_backlog_items(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.academics_backlog_enabled() then
    perform public.bump_lifetime_stat(
      'academics_backlog_board_views');
    perform public.bump_daily_stat(
      'academics_backlog_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.academics_backlog_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'subject', i.subject,
          'topic', i.topic,
          'reason', i.reason,
          'priority', i.priority,
          'clearBy', i.clear_by,
          'status', i.status,
          'clearedOn', i.cleared_on,
          'notes', i.notes,
          'createdAt', i.created_at)
        order by i.created_at desc)
      from public.academics_backlog_items i
      where i.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_academics_backlog_items(boolean)
  from public, anon;
grant execute on function public.my_academics_backlog_items(boolean)
  to authenticated;

-- Add or edit an own backlog item. A cleared item
-- keeps its cleared date (today when none is given);
-- any other status clears that date.
create or replace function public.save_academics_backlog_item(
  p_item_id uuid, p_subject text, p_topic text,
  p_reason text, p_priority text, p_clear_by date,
  p_status text, p_cleared_on date, p_notes text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := btrim(coalesce(p_subject, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_notes text := btrim(coalesce(p_notes, ''));
  v_cleared_on date := case when p_status = 'cleared'
    then coalesce(p_cleared_on, current_date) else null end;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_backlog_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_topic) not between 1 and 120
     or char_length(v_notes) > 500
     or p_reason is null
     or p_reason not in ('missed-class', 'not-understood',
       'ran-out-of-time', 'revision-pending', 'other')
     or p_priority is null
     or p_priority not in ('high', 'medium', 'low')
     or p_status is null
     or p_status not in ('open', 'in-progress', 'cleared')
     or (p_clear_by is not null and (
       extract(year from p_clear_by) < 2000
       or extract(year from p_clear_by) > 2100))
     or (p_cleared_on is not null and (
       p_cleared_on > current_date
       or extract(year from p_cleared_on) < 2000))
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_item_id is null then
    insert into public.academics_backlog_items (
      user_id, subject, topic, reason, priority,
      clear_by, status, cleared_on, notes)
    values (v_me, v_subject, v_topic, p_reason, p_priority,
      p_clear_by, p_status, v_cleared_on, v_notes)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_backlog_items_added');
    perform public.bump_daily_stat(
      'academics_backlog_items_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.academics_backlog_items
  set subject = v_subject, topic = v_topic,
      reason = p_reason, priority = p_priority,
      clear_by = p_clear_by, status = p_status,
      cleared_on = v_cleared_on, notes = v_notes,
      updated_at = now()
  where id = p_item_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own backlog items only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_backlog_items_edited');
  perform public.bump_daily_stat(
    'academics_backlog_items_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_academics_backlog_item(
  uuid, text, text, text, text, date, text, date, text)
  from public, anon;
grant execute on function public.save_academics_backlog_item(
  uuid, text, text, text, text, date, text, date, text)
  to authenticated;

-- Start, clear or reopen. Only a real change counts;
-- clearing stamps today, reopening clears the date.
create or replace function public.set_academics_backlog_status(
  p_item_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_backlog_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_status is null
     or p_status not in ('open', 'in-progress', 'cleared')
  then
    return jsonb_build_object('ok', false);
  end if;
  update public.academics_backlog_items
  set status = p_status,
      cleared_on = case when p_status = 'cleared'
        then coalesce(cleared_on, current_date) else null end,
      updated_at = now()
  where id = p_item_id and user_id = v_me
    and status <> p_status
  returning id into v_id;
  if v_id is null then
    if exists (select 1 from public.academics_backlog_items
               where id = p_item_id and user_id = v_me) then
      return jsonb_build_object('ok', true, 'unchanged', true);
    end if;
    raise exception 'Own backlog items only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_backlog_status_changes');
  perform public.bump_daily_stat(
    'academics_backlog_status_changes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.set_academics_backlog_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_academics_backlog_status(uuid, text)
  to authenticated;

-- Deleting your own item still works while off.
create or replace function public.delete_academics_backlog_item(
  p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_backlog_items
  where id = p_item_id and user_id = v_me;
  if not found then
    raise exception 'Own backlog items only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_backlog_items_deleted');
  perform public.bump_daily_stat(
    'academics_backlog_items_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_backlog_item(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_backlog_item(uuid)
  to authenticated;

create or replace function
  public.admin_academics_backlog_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'backlogItemsNow', (select count(*)
      from public.academics_backlog_items),
    'backlogPeopleNow', (select count(distinct user_id)
      from public.academics_backlog_items),
    'backlogOpenNow', (select count(*)
      from public.academics_backlog_items
      where status = 'open'),
    'backlogInProgressNow', (select count(*)
      from public.academics_backlog_items
      where status = 'in-progress'),
    'backlogClearedNow', (select count(*)
      from public.academics_backlog_items
      where status = 'cleared'),
    'backlogOverdueNow', (select count(*)
      from public.academics_backlog_items
      where status <> 'cleared'
        and clear_by is not null
        and clear_by < current_date),
    'backlogItemsAdded', public.lifetime_stat(
      'academics_backlog_items_added'),
    'backlogItemsAddedToday', public.daily_stat(
      'academics_backlog_items_added'),
    'backlogItemsEdited', public.lifetime_stat(
      'academics_backlog_items_edited'),
    'backlogStatusChanges', public.lifetime_stat(
      'academics_backlog_status_changes'),
    'backlogItemsDeleted', public.lifetime_stat(
      'academics_backlog_items_deleted'),
    'backlogBoardViews', public.lifetime_stat(
      'academics_backlog_board_views'),
    'backlogBoardViewsToday', public.daily_stat(
      'academics_backlog_board_views'));
end;
$$;
revoke all on function public.admin_academics_backlog_stats()
  from public, anon;
grant execute on function public.admin_academics_backlog_stats()
  to authenticated;

-- Own offers read gains the sort toggle state (v616
-- SMALL); otherwise the v615 read is unchanged.
create or replace function public.my_placement_offers(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.placements_offer_comparison_enabled() then
    perform public.bump_lifetime_stat(
      'placement_offer_board_views');
    perform public.bump_daily_stat(
      'placement_offer_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.placements_offer_comparison_enabled(),
    'sortEnabled', public.placements_offer_sort_enabled(),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id,
          'company', o.company,
          'role', o.role,
          'amountType', o.amount_type,
          'amountPaise', o.amount_paise,
          'location', o.location,
          'joiningDate', o.joining_date,
          'bondMonths', o.bond_months,
          'notes', o.notes,
          'status', o.status,
          'createdAt', o.created_at)
        order by o.created_at desc)
      from public.placement_offers o
      where o.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_offers(boolean)
  from public, anon;
grant execute on function public.my_placement_offers(boolean)
  to authenticated;

-- Count one offer sort use; never which sort.
create or replace function public.record_placement_offer_sort()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.placements_offer_sort_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('placement_offer_sort_uses');
  perform public.bump_daily_stat('placement_offer_sort_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_placement_offer_sort()
  from public, anon;
grant execute on function public.record_placement_offer_sort()
  to authenticated;

create or replace function
  public.admin_placement_offer_sort_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementOfferSortUses', public.lifetime_stat(
      'placement_offer_sort_uses'),
    'placementOfferSortUsesToday', public.daily_stat(
      'placement_offer_sort_uses'));
end;
$$;
revoke all on function
  public.admin_placement_offer_sort_stats()
  from public, anon;
grant execute on function
  public.admin_placement_offer_sort_stats()
  to authenticated;
