-- Laundry saved group-wash searches
-- (v713 BIG) + Mess saved order-pool
-- search status filter (v713 SMALL).
-- Saved group-wash searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional load scope from the central
-- group wash load types); the line
-- naming only wash groups they created
-- or are a member of (date, time,
-- creator @username, status and their
-- own load only; keyword matches date,
-- time, @username, status or own load;
-- a chosen load restricts to their own
-- load) is worked out on open on the
-- server for the owner only. Join code,
-- other members, tokens and notes are
-- never matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored and
-- no alerts are sent. Status filter:
-- plain All plus each status present in
-- your own saved order-pool searches
-- (any-status searches only under All),
-- central order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which status.
-- Lifetime counters only grow. Bounds
-- mirror LAUNDRY.groupWash
-- .savedSearches, .loadTypes and
-- MESS_MENU.orderPool.savedSearches
-- .statusFilter, .statusFilter.options.

insert into public.site_settings (key, value) values
  ('laundry_saved_group_wash_searches_enabled',
    'true'),
  ('mess_saved_order_pool_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_saved_group_wash_searches_added', 0),
  ('laundry_saved_group_wash_searches_edited', 0),
  ('laundry_saved_group_wash_searches_deleted', 0),
  ('laundry_saved_group_wash_searches_views', 0),
  ('mess_saved_order_pool_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.laundry_saved_group_wash_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default ''
    check (scope in ('', 'Regular', 'Whites',
      'Delicates', 'Heavy / bedding', 'Small load')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  laundry_saved_group_wash_searches_user_idx
  on public.laundry_saved_group_wash_searches
  (user_id, created_at desc);

alter table
  public.laundry_saved_group_wash_searches
  enable row level security;
revoke all on
  public.laundry_saved_group_wash_searches
  from public, anon;
revoke all on
  public.laundry_saved_group_wash_searches
  from authenticated;
grant select on
  public.laundry_saved_group_wash_searches
  to authenticated;
drop policy if exists
  "Own laundry saved group wash searches only"
  on public.laundry_saved_group_wash_searches;
create policy
  "Own laundry saved group wash searches only"
  on public.laundry_saved_group_wash_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'laundry_saved_group_wash_searches')
  then
    alter publication supabase_realtime add table
      public.laundry_saved_group_wash_searches;
  end if;
end $$;

create or replace function
  public.laundry_saved_group_wash_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'laundry_saved_group_wash_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.laundry_saved_group_wash_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .laundry_saved_group_wash_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_group_wash_enabled();
$$;
revoke all on function
  public
    .laundry_saved_group_wash_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- wash groups you created or are a
-- member of, date, time, creator
-- @username, status and your own load
-- only. Join code, other members,
-- tokens and notes are never matched
-- on and never in the payload. None
-- while off or while group wash is off.
create or replace function
  public.my_laundry_saved_group_wash_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .laundry_saved_group_wash_searches_enabled();
  v_parent boolean := public
    .laundry_saved_group_wash_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'laundry_saved_group_wash_searches_views');
    perform public.bump_daily_stat(
      'laundry_saved_group_wash_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'date', to_char(p.plan_date,
                    'YYYY-MM-DD'),
                  'time', to_char(p.plan_time,
                    'HH24:MI'),
                  'username',
                    coalesce(cp.username, ''),
                  'status', st.status,
                  'load', coalesce(mine.load_type, ''),
                  'isOwn', p.created_by = v_me)
                order by (p.created_by = v_me) desc,
                  p.plan_date, p.plan_time, p.id)
              from public.laundry_group_wash_plans p
              join public.laundry_group_wash_members mine
                on mine.plan_id = p.id
                and mine.user_id = v_me
              join public.user_profiles cp
                on cp.id = p.created_by
              cross join lateral (select case
                when p.cancelled_at is not null
                  then 'cancelled'
                when ((p.plan_date + p.plan_time)
                      at time zone 'Asia/Kolkata')
                    < now() then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.scope = ''
                  or mine.load_type = s.scope)
                and (to_char(p.plan_date, 'YYYY-MM-DD')
                      like '%' || k.kw || '%'
                  or to_char(p.plan_time, 'HH24:MI')
                      like '%' || k.kw || '%'
                  or lower(coalesce(cp.username, ''))
                      like '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'
                  or lower(coalesce(mine.load_type, ''))
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.laundry_saved_group_wash_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_saved_group_wash_searches(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_saved_group_wash_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Scope is a central group wash load
-- type (or empty for any load).
create or replace function
  public.save_laundry_saved_group_wash_search(
    p_id uuid,
    p_keyword text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .laundry_saved_group_wash_searches_enabled()
      or not public
        .laundry_saved_group_wash_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('', 'Regular', 'Whites',
        'Delicates', 'Heavy / bedding',
        'Small load') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.laundry_saved_group_wash_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.laundry_saved_group_wash_searches (
        user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'laundry_saved_group_wash_searches_added');
    perform public.bump_daily_stat(
      'laundry_saved_group_wash_searches_added');
  else
    update public.laundry_saved_group_wash_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'laundry_saved_group_wash_searches_edited');
    perform public.bump_daily_stat(
      'laundry_saved_group_wash_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_laundry_saved_group_wash_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_laundry_saved_group_wash_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_laundry_saved_group_wash_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.laundry_saved_group_wash_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_group_wash_searches_deleted');
  perform public.bump_daily_stat(
    'laundry_saved_group_wash_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_laundry_saved_group_wash_search(uuid)
  from public, anon;
grant execute on function
  public.delete_laundry_saved_group_wash_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_laundry_saved_group_wash_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedGroupWashSearchesNow',
      (select count(*)
        from public.laundry_saved_group_wash_searches),
    'laundrySavedGroupWashSearchPeopleNow',
      (select count(distinct user_id)
        from public.laundry_saved_group_wash_searches),
    'laundrySavedGroupWashSearchesAdded',
      public.lifetime_stat(
        'laundry_saved_group_wash_searches_added'),
    'laundrySavedGroupWashSearchesAddedToday',
      public.daily_stat(
        'laundry_saved_group_wash_searches_added'),
    'laundrySavedGroupWashSearchesEdited',
      public.lifetime_stat(
        'laundry_saved_group_wash_searches_edited'),
    'laundrySavedGroupWashSearchesDeleted',
      public.lifetime_stat(
        'laundry_saved_group_wash_searches_deleted'),
    'laundrySavedGroupWashSearchViews',
      public.lifetime_stat(
        'laundry_saved_group_wash_searches_views'),
    'laundrySavedGroupWashSearchViewsToday',
      public.daily_stat(
        'laundry_saved_group_wash_searches_views'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_group_wash_search_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_group_wash_search_stats()
  to authenticated;

create or replace function
  public
    .mess_saved_order_pool_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .mess_saved_order_pool_searches_enabled()
    and public
      .mess_saved_order_pool_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'mess_saved_order_pool_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .mess_saved_order_pool_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved order-pool searches read gains
-- the status filter toggle state (v713
-- SMALL); otherwise the v712 read is
-- unchanged. Note, join code, members,
-- items and prices stay out.
create or replace function
  public.my_mess_saved_order_pool_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .mess_saved_order_pool_searches_enabled();
  v_parent boolean := public
    .mess_saved_order_pool_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'mess_saved_order_pool_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_order_pool_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .mess_saved_order_pool_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', p.title,
                  'place', p.place,
                  'username',
                    coalesce(op.username, ''),
                  'date', to_char(
                    p.order_by at time zone
                      'Asia/Kolkata', 'YYYY-MM-DD'),
                  'status', p.status,
                  'isOwn', p.organiser_id = v_me)
                order by (p.organiser_id = v_me) desc,
                  p.order_by, p.created_at desc, p.id)
              from public.mess_order_pools p
              join public.mess_order_pool_members mine
                on mine.pool_id = p.id
                and mine.user_id = v_me
                and mine.status in ('invited', 'joined')
              join public.user_profiles op
                on op.id = p.organiser_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where not (mine.status = 'invited'
                  and exists (select 1
                    from public.user_blocks b
                    where (b.blocker_id = v_me
                           and b.blocked_id
                             = p.organiser_id)
                       or (b.blocker_id = p.organiser_id
                           and b.blocked_id = v_me)))
                and (s.scope = ''
                  or (s.scope = 'delivered'
                    and p.status in
                      ('delivered', 'converted'))
                  or (s.scope = 'closed'
                    and p.status = 'cancelled')
                  or p.status = s.scope)
                and (lower(p.title) like
                      '%' || k.kw || '%'
                  or lower(p.place) like
                      '%' || k.kw || '%'
                  or lower(coalesce(op.username, ''))
                      like '%' || k.kw || '%'
                  or lower(p.status) like
                      '%' || k.kw || '%'
                  or (k.kw = 'closed'
                    and p.status = 'cancelled')
                  or (k.kw = 'delivered'
                    and p.status = 'converted')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_order_pool_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_order_pool_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_order_pool_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_mess_saved_order_pool_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .mess_saved_order_pool_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_order_pool_search_status_filter_uses');
  perform public.bump_daily_stat(
    'mess_saved_order_pool_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_mess_saved_order_pool_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_mess_saved_order_pool_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_mess_saved_order_pool_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedOrderPoolSearchStatusFilterUses',
      public.lifetime_stat(
        'mess_saved_order_pool_search_status_filter_uses'),
    'messSavedOrderPoolSearchStatusFilterUsesToday',
      public.daily_stat(
        'mess_saved_order_pool_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_mess_saved_order_pool_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_mess_saved_order_pool_search_status_filter_stats()
  to authenticated;
