-- Mess saved order-pool searches
-- (v712 BIG) + Bus saved lost-item
-- search kind filter (v712 SMALL).
-- Saved order-pool searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central order pool status filter:
-- open, locked, ordered, delivered
-- also covering pools in Split, or
-- closed meaning cancelled); the line
-- naming only pools they organise,
-- joined or are invited to (blocked
-- invites excluded; title, place,
-- organiser @username, order-by date
-- and status only; keyword matches
-- title, place, @username or status;
-- a chosen status restricts) is
-- worked out on open on the server
-- for the owner only. Note, join code,
-- members, items and prices are never
-- matched on and never in the payload;
-- no aggregate counts. Nothing about
-- a match is stored and no alerts are
-- sent. Kind filter: plain All plus
-- each kind present in your own saved
-- bus item searches (any-kind
-- searches only under All), central
-- order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which kind.
-- Lifetime counters only grow. Bounds
-- mirror MESS_MENU.orderPool
-- .savedSearches, .statusFilter
-- .options and BUS.lostItems
-- .savedSearches.kindFilter, .labels
-- .kindLabels.

insert into public.site_settings (key, value) values
  ('mess_saved_order_pool_searches_enabled',
    'true'),
  ('bus_saved_lost_item_searches_kind_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_saved_order_pool_searches_added', 0),
  ('mess_saved_order_pool_searches_edited', 0),
  ('mess_saved_order_pool_searches_deleted', 0),
  ('mess_saved_order_pool_searches_views', 0),
  ('bus_saved_lost_item_search_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.mess_saved_order_pool_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default ''
    check (scope in ('', 'open', 'locked',
      'ordered', 'delivered', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  mess_saved_order_pool_searches_user_idx
  on public.mess_saved_order_pool_searches
  (user_id, created_at desc);

alter table
  public.mess_saved_order_pool_searches
  enable row level security;
revoke all on
  public.mess_saved_order_pool_searches
  from public, anon;
revoke all on
  public.mess_saved_order_pool_searches
  from authenticated;
grant select on
  public.mess_saved_order_pool_searches
  to authenticated;
drop policy if exists
  "Own mess saved order pool searches only"
  on public.mess_saved_order_pool_searches;
create policy
  "Own mess saved order pool searches only"
  on public.mess_saved_order_pool_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_saved_order_pool_searches')
  then
    alter publication supabase_realtime add table
      public.mess_saved_order_pool_searches;
  end if;
end $$;

create or replace function
  public.mess_saved_order_pool_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'mess_saved_order_pool_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.mess_saved_order_pool_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .mess_saved_order_pool_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_order_pool_enabled();
$$;
revoke all on function
  public
    .mess_saved_order_pool_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- pools you organise, joined or are
-- invited to (blocked invites
-- excluded), title, place, organiser
-- @username, order-by date and status
-- only. Note, join code, members,
-- items and prices are never matched
-- on and never in the payload. None
-- while off or while order pools are
-- off.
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

-- Add or edit your own saved search.
-- Scope is a central order pool status
-- filter value (or empty for any).
create or replace function
  public.save_mess_saved_order_pool_search(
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
        .mess_saved_order_pool_searches_enabled()
      or not public
        .mess_saved_order_pool_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('', 'open', 'locked',
        'ordered', 'delivered', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.mess_saved_order_pool_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.mess_saved_order_pool_searches (
        user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_saved_order_pool_searches_added');
    perform public.bump_daily_stat(
      'mess_saved_order_pool_searches_added');
  else
    update public.mess_saved_order_pool_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'mess_saved_order_pool_searches_edited');
    perform public.bump_daily_stat(
      'mess_saved_order_pool_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_mess_saved_order_pool_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_mess_saved_order_pool_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_mess_saved_order_pool_search(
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
    public.mess_saved_order_pool_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_order_pool_searches_deleted');
  perform public.bump_daily_stat(
    'mess_saved_order_pool_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_saved_order_pool_search(uuid)
  from public, anon;
grant execute on function
  public.delete_mess_saved_order_pool_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_mess_saved_order_pool_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedOrderPoolSearchesNow',
      (select count(*)
        from public.mess_saved_order_pool_searches),
    'messSavedOrderPoolSearchPeopleNow',
      (select count(distinct user_id)
        from public.mess_saved_order_pool_searches),
    'messSavedOrderPoolSearchesAdded',
      public.lifetime_stat(
        'mess_saved_order_pool_searches_added'),
    'messSavedOrderPoolSearchesAddedToday',
      public.daily_stat(
        'mess_saved_order_pool_searches_added'),
    'messSavedOrderPoolSearchesEdited',
      public.lifetime_stat(
        'mess_saved_order_pool_searches_edited'),
    'messSavedOrderPoolSearchesDeleted',
      public.lifetime_stat(
        'mess_saved_order_pool_searches_deleted'),
    'messSavedOrderPoolSearchViews',
      public.lifetime_stat(
        'mess_saved_order_pool_searches_views'),
    'messSavedOrderPoolSearchViewsToday',
      public.daily_stat(
        'mess_saved_order_pool_searches_views'));
end;
$$;
revoke all on function
  public.admin_mess_saved_order_pool_search_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_order_pool_search_stats()
  to authenticated;

create or replace function
  public
    .bus_saved_lost_item_search_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .bus_saved_lost_item_searches_enabled()
    and public
      .bus_saved_lost_item_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'bus_saved_lost_item_searches_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .bus_saved_lost_item_search_kind_filter_enabled()
  from public, anon, authenticated;

-- Saved bus item searches read gains
-- the kind filter toggle state (v712
-- SMALL); otherwise the v711 read is
-- unchanged. Description, seat area,
-- contact and listing details stay
-- out of the payload.
create or replace function
  public.my_bus_saved_lost_item_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .bus_saved_lost_item_searches_enabled();
  v_parent boolean := public
    .bus_saved_lost_item_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_saved_lost_item_searches_views');
    perform public.bump_daily_stat(
      'bus_saved_lost_item_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'kindFilterEnabled', public
      .bus_saved_lost_item_search_kind_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.kind,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username',
                    coalesce(p.username, ''),
                  'kind', r.kind,
                  'category', r.category,
                  'date', to_char(r.report_date,
                    'YYYY-MM-DD'),
                  'from', r.from_stop,
                  'to', r.to_stop,
                  'status', r.status,
                  'isOwn', r.owner_id = v_me)
                order by (r.owner_id = v_me) desc,
                  r.report_date desc,
                  r.created_at desc, r.id)
              from public.bus_lost_item_reports r
              join public.user_profiles p
                on p.id = r.owner_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (r.owner_id = v_me
                  or (r.status = 'open'
                    and not exists (select 1
                      from public.user_blocks b
                      where (b.blocker_id = v_me
                             and b.blocked_id
                               = r.owner_id)
                         or (b.blocker_id = r.owner_id
                             and b.blocked_id
                               = v_me))))
                and (s.kind = '' or r.kind = s.kind)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(coalesce(p.username, ''))
                      like '%' || k.kw || '%'
                  or lower(r.kind) like
                      '%' || k.kw || '%'
                  or lower(r.category) like
                      '%' || k.kw || '%'
                  or lower(r.from_stop) like
                      '%' || k.kw || '%'
                  or lower(r.to_stop) like
                      '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_saved_lost_item_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_saved_lost_item_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_saved_lost_item_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_bus_saved_lost_item_search_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .bus_saved_lost_item_search_kind_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_lost_item_search_kind_filter_uses');
  perform public.bump_daily_stat(
    'bus_saved_lost_item_search_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_bus_saved_lost_item_search_kind_filter()
  from public, anon;
grant execute on function
  public
    .record_bus_saved_lost_item_search_kind_filter()
  to authenticated;

-- Count-only stats; never any kind detail.
create or replace function
  public
    .admin_bus_saved_lost_item_search_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedLostItemSearchKindFilterUses',
      public.lifetime_stat(
        'bus_saved_lost_item_search_kind_filter_uses'),
    'busSavedLostItemSearchKindFilterUsesToday',
      public.daily_stat(
        'bus_saved_lost_item_search_kind_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_bus_saved_lost_item_search_kind_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_bus_saved_lost_item_search_kind_filter_stats()
  to authenticated;
