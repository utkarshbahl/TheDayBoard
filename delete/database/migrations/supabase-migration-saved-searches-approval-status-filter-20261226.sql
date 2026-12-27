-- Saved searches (v599 BIG) + Split expense approval
-- status filter (v599 SMALL). Signed-in people save the
-- current command-palette query with its central scope
-- as a named saved search, run / rename / delete /
-- reorder their own, and export / import plain text
-- codes. A query is stored only because the person
-- explicitly saved it; recent searches stay on the
-- device unchanged. Own only (RLS + RPC checks), no
-- public counts, Admin counts only, never names,
-- scopes or query text. Scope ids mirror the central
-- palette registry: SEARCH.saved.baseScopes plus
-- SEARCH.personal.groups and SEARCH.groupPlans.groups
-- in scripts/config.js. Bounds mirror SEARCH.saved.
-- The status filter is client-side over proposals the
-- member can already see; only a count of uses is
-- recorded, never which status. Lifetime counters
-- only grow.

insert into public.site_settings (key, value) values
  ('search_saved_enabled', 'true'),
  ('split_group_expense_approval_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('saved_searches_saved', 0),
  ('saved_searches_run', 0),
  ('saved_searches_renamed', 0),
  ('saved_searches_deleted', 0),
  ('saved_searches_reordered', 0),
  ('saved_searches_exported', 0),
  ('saved_searches_export_lines', 0),
  ('saved_searches_imported', 0),
  ('saved_searches_import_skipped', 0),
  ('split_approval_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(trim(name)) between 1 and 60),
  query text not null
    check (char_length(trim(query)) between 2 and 120),
  scope text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists saved_searches_user_idx
  on public.saved_searches (user_id, sort_order);

alter table public.saved_searches
  enable row level security;
revoke all on public.saved_searches from public, anon;
grant select on public.saved_searches to authenticated;
revoke insert, update, delete on public.saved_searches
  from authenticated;
drop policy if exists "Own saved searches only"
  on public.saved_searches;
create policy "Own saved searches only"
  on public.saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  alter publication supabase_realtime
    add table public.saved_searches;
exception when duplicate_object then null;
end $$;

create or replace function public.saved_search_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'search_saved_enabled'
      and value = 'false');
$$;
revoke all on function public.saved_search_enabled()
  from public, anon, authenticated;

create or replace function
  public.saved_search_scope_valid(p_scope text)
returns boolean language sql immutable
set search_path = '' as $$
  select p_scope in (
    'all', 'sections', 'features',
    'assignments', 'flashcards', 'resources',
    'splitGroups', 'splitExpenses', 'jamPlaylists',
    'jamHistory', 'clubDiary', 'datesPlanner', 'people',
    'hangout', 'meal', 'wash', 'trip', 'datePlan',
    'crew', 'prep', 'search', 'listening', 'revision',
    'practice', 'play', 'savings', 'planBoard');
$$;
revoke all on function
  public.saved_search_scope_valid(text)
  from public, anon, authenticated;

create or replace function public.my_saved_searches()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return jsonb_build_object('enabled', false,
      'items', '[]'::jsonb);
  end if;
  if not public.saved_search_enabled() then
    return jsonb_build_object('enabled', false,
      'items', '[]'::jsonb);
  end if;
  return jsonb_build_object('enabled', true, 'items',
    coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'query', query,
        'scope', scope) order by sort_order, created_at)
      from public.saved_searches where user_id = v_uid),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_saved_searches()
  from public, anon;
grant execute on function public.my_saved_searches()
  to authenticated;

create or replace function public.save_saved_search(
  p_name text, p_query text, p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_query text := trim(coalesce(p_query, ''));
  v_id uuid;
begin
  if v_uid is null
     or not public.saved_search_enabled()
     or char_length(v_name) not between 1 and 60
     or char_length(v_query) not between 2 and 120
     or not public.saved_search_scope_valid(p_scope)
     or (select count(*) from public.saved_searches
          where user_id = v_uid) >= 24
     or exists (select 1 from public.saved_searches
          where user_id = v_uid and name = v_name
            and query = v_query and scope = p_scope) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.saved_searches
    (user_id, name, query, scope, sort_order)
  values (v_uid, v_name, v_query, p_scope,
    coalesce((select max(sort_order) + 1
      from public.saved_searches where user_id = v_uid), 0))
  returning id into v_id;
  perform public.bump_lifetime_stat('saved_searches_saved');
  perform public.bump_daily_stat('saved_searches_saved');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_saved_search(text, text, text)
  from public, anon;
grant execute on function
  public.save_saved_search(text, text, text)
  to authenticated;

create or replace function public.rename_saved_search(
  p_id uuid, p_name text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_name text := trim(coalesce(p_name, ''));
begin
  if (select auth.uid()) is null
     or not public.saved_search_enabled()
     or char_length(v_name) not between 1 and 60 then
    return jsonb_build_object('ok', false);
  end if;
  update public.saved_searches
    set name = v_name, updated_at = now()
    where id = p_id and user_id = (select auth.uid());
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'saved_searches_renamed');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.rename_saved_search(uuid, text) from public, anon;
grant execute on function
  public.rename_saved_search(uuid, text) to authenticated;

create or replace function public.delete_saved_search(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or not public.saved_search_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.saved_searches
    where id = p_id and user_id = (select auth.uid());
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_saved_search(uuid)
  from public, anon;
grant execute on function public.delete_saved_search(uuid)
  to authenticated;

create or replace function public.move_saved_search(
  p_id uuid, p_direction integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_order integer;
  v_other_id uuid;
  v_other_order integer;
begin
  if v_uid is null
     or not public.saved_search_enabled()
     or p_direction not in (-1, 1) then
    return jsonb_build_object('ok', false);
  end if;
  select sort_order into v_order
    from public.saved_searches
    where id = p_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if p_direction = -1 then
    select id, sort_order into v_other_id, v_other_order
      from public.saved_searches
      where user_id = v_uid
        and (sort_order, created_at) < (v_order,
          (select created_at from public.saved_searches
            where id = p_id))
      order by sort_order desc, created_at desc limit 1;
  else
    select id, sort_order into v_other_id, v_other_order
      from public.saved_searches
      where user_id = v_uid
        and (sort_order, created_at) > (v_order,
          (select created_at from public.saved_searches
            where id = p_id))
      order by sort_order asc, created_at asc limit 1;
  end if;
  if v_other_id is null then
    return jsonb_build_object('ok', false);
  end if;
  -- Normalise first so equal sort_orders cannot strand
  -- the swap, then exchange the two positions.
  with ranked as (
    select id, row_number() over (
      order by sort_order, created_at) - 1 as pos
    from public.saved_searches where user_id = v_uid)
  update public.saved_searches s
    set sort_order = ranked.pos
    from ranked where ranked.id = s.id;
  select sort_order into v_order
    from public.saved_searches where id = p_id;
  select sort_order into v_other_order
    from public.saved_searches where id = v_other_id;
  update public.saved_searches
    set sort_order = v_other_order, updated_at = now()
    where id = p_id;
  update public.saved_searches
    set sort_order = v_order, updated_at = now()
    where id = v_other_id;
  perform public.bump_lifetime_stat(
    'saved_searches_reordered');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.move_saved_search(uuid, integer)
  from public, anon;
grant execute on function
  public.move_saved_search(uuid, integer)
  to authenticated;

create or replace function public.import_saved_searches(
  p_items jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_item jsonb;
  v_name text;
  v_query text;
  v_scope text;
  v_imported integer := 0;
  v_skipped integer := 0;
begin
  if v_uid is null
     or not public.saved_search_enabled()
     or jsonb_typeof(coalesce(p_items, 'null'::jsonb))
          <> 'array' then
    return jsonb_build_object('ok', false);
  end if;
  for v_item in
    select value from jsonb_array_elements(p_items)
  loop
    v_name := trim(coalesce(v_item ->> 'name', ''));
    v_query := trim(coalesce(v_item ->> 'query', ''));
    v_scope := coalesce(v_item ->> 'scope', '');
    if char_length(v_name) not between 1 and 60
       or char_length(v_query) not between 2 and 120
       or not public.saved_search_scope_valid(v_scope)
       or (select count(*) from public.saved_searches
            where user_id = v_uid) >= 24
       or exists (select 1 from public.saved_searches
            where user_id = v_uid and name = v_name
              and query = v_query and scope = v_scope) then
      v_skipped := v_skipped + 1;
    else
      insert into public.saved_searches
        (user_id, name, query, scope, sort_order)
      values (v_uid, v_name, v_query, v_scope,
        coalesce((select max(sort_order) + 1
          from public.saved_searches
          where user_id = v_uid), 0));
      v_imported := v_imported + 1;
    end if;
  end loop;
  if v_imported > 0 then
    perform public.bump_lifetime_stat(
      'saved_searches_imported', v_imported);
    perform public.bump_lifetime_stat(
      'saved_searches_saved', v_imported);
    perform public.bump_daily_stat(
      'saved_searches_saved', now(), v_imported);
  end if;
  if v_skipped > 0 then
    perform public.bump_lifetime_stat(
      'saved_searches_import_skipped', v_skipped);
  end if;
  return jsonb_build_object('ok', true,
    'imported', v_imported, 'skipped', v_skipped);
end;
$$;
revoke all on function public.import_saved_searches(jsonb)
  from public, anon;
grant execute on function
  public.import_saved_searches(jsonb) to authenticated;

create or replace function public.record_saved_search_run(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or not public.saved_search_enabled()
     or not exists (select 1 from public.saved_searches
          where id = p_id
            and user_id = (select auth.uid())) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('saved_searches_run');
  perform public.bump_daily_stat('saved_searches_run');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_saved_search_run(uuid)
  from public, anon;
grant execute on function
  public.record_saved_search_run(uuid) to authenticated;

create or replace function
  public.record_saved_search_export(p_lines integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_lines integer := least(greatest(
    coalesce(p_lines, 0), 0), 24);
begin
  if (select auth.uid()) is null
     or not public.saved_search_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'saved_searches_exported');
  if v_lines > 0 then
    perform public.bump_lifetime_stat(
      'saved_searches_export_lines', v_lines);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_saved_search_export(integer)
  from public, anon;
grant execute on function
  public.record_saved_search_export(integer)
  to authenticated;

create or replace function public.admin_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'savedSearchesSaved', public.lifetime_stat(
      'saved_searches_saved'),
    'savedSearchesSavedToday', public.daily_stat(
      'saved_searches_saved'),
    'savedSearchesRun', public.lifetime_stat(
      'saved_searches_run'),
    'savedSearchesRunToday', public.daily_stat(
      'saved_searches_run'),
    'savedSearchesRenamed', public.lifetime_stat(
      'saved_searches_renamed'),
    'savedSearchesDeleted', public.lifetime_stat(
      'saved_searches_deleted'),
    'savedSearchesReordered', public.lifetime_stat(
      'saved_searches_reordered'),
    'savedSearchesExported', public.lifetime_stat(
      'saved_searches_exported'),
    'savedSearchesExportLines', public.lifetime_stat(
      'saved_searches_export_lines'),
    'savedSearchesImported', public.lifetime_stat(
      'saved_searches_imported'),
    'savedSearchesImportSkipped', public.lifetime_stat(
      'saved_searches_import_skipped'),
    'savedSearchesNow', (select count(*)
      from public.saved_searches));
end;
$$;
revoke all on function public.admin_saved_search_stats()
  from public, anon;
grant execute on function public.admin_saved_search_stats()
  to authenticated;

-- Approval status filter (v599 SMALL): count of uses
-- only, never which status; needs approvals + filter on.
create or replace function
  public.split_approval_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_expense_approvals_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_group_expense_approval_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_approval_status_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_split_approval_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or not public
       .split_approval_status_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_approval_status_filter_uses');
  perform public.bump_daily_stat(
    'split_approval_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_approval_status_filter()
  from public, anon;
grant execute on function
  public.record_split_approval_status_filter()
  to authenticated;

create or replace function
  public.admin_split_approval_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitApprovalStatusFilterUses', public.lifetime_stat(
      'split_approval_status_filter_uses'),
    'splitApprovalStatusFilterUsesToday',
      public.daily_stat(
        'split_approval_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_approval_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_approval_status_filter_stats()
  to authenticated;
