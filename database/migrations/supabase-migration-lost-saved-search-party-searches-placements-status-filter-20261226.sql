-- Lost & Found saved search-party
-- searches (v716 BIG) + Placements
-- saved prep-circle search status
-- filter (v716 SMALL).
-- Saved search-party searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central search party status
-- wording); the line naming only
-- search parties they created or are
-- a member of (item, last seen and
-- status only; keyword matches item,
-- last seen or status; a chosen
-- status restricts) is worked out on
-- open on the server for the owner
-- only. Party code, other members,
-- places, notes and contact details
-- are never matched on and never in
-- the payload; no aggregate counts.
-- Nothing about a match is stored and
-- no alerts are sent. Status filter:
-- plain All plus each status present
-- in your own saved prep-circle
-- searches (any-status only under
-- All), central order, composing with
-- the own-search text. Only a count
-- of uses is recorded, never which
-- status. Lifetime counters only
-- grow. Bounds mirror
-- LOST_FOUND.searchParty.savedSearches
-- and PLACEMENTS.prepCircle
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('lost_found_saved_search_party_searches_enabled',
    'true'),
  ('placements_saved_prep_circle_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('lost_found_saved_search_party_searches_added', 0),
  ('lost_found_saved_search_party_searches_edited', 0),
  ('lost_found_saved_search_party_searches_deleted', 0),
  ('lost_found_saved_search_party_searches_views', 0),
  ('placement_saved_prep_circle_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.lost_found_saved_search_party_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'found', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  lost_found_saved_search_party_searches_user_idx
  on public.lost_found_saved_search_party_searches
  (user_id, created_at desc);

alter table
  public.lost_found_saved_search_party_searches
  enable row level security;
revoke all on
  public.lost_found_saved_search_party_searches
  from public, anon;
revoke all on
  public.lost_found_saved_search_party_searches
  from authenticated;
grant select on
  public.lost_found_saved_search_party_searches
  to authenticated;
drop policy if exists
  "Own lost found saved search party searches only"
  on public.lost_found_saved_search_party_searches;
create policy
  "Own lost found saved search party searches only"
  on public.lost_found_saved_search_party_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'lost_found_saved_search_party_searches')
  then
    alter publication supabase_realtime add table
      public.lost_found_saved_search_party_searches;
  end if;
end $$;

create or replace function
  public.lost_found_saved_search_party_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'lost_found_saved_search_party_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.lost_found_saved_search_party_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .lost_found_saved_search_party_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.lost_found_search_party_enabled();
$$;
revoke all on function
  public
    .lost_found_saved_search_party_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- search parties you created or are a
-- member of, item, last seen and status
-- only. Party code, other members,
-- places, notes and contact details are
-- never matched on and never in the
-- payload. None while off or while
-- search party is off. Status: found,
-- else closed, else open, as
-- my_lost_found_search_parties.
create or replace function
  public.my_lost_found_saved_search_party_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .lost_found_saved_search_party_searches_enabled();
  v_parent boolean := public
    .lost_found_saved_search_party_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'lost_found_saved_search_party_searches_views');
    perform public.bump_daily_stat(
      'lost_found_saved_search_party_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'item', t.item,
                  'lastSeen', coalesce(t.last_seen, ''),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.lost_found_search_parties t
              cross join lateral (select case
                when t.found_at is not null
                  then 'found'
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .lost_found_search_party_members mine
                    where mine.party_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.item) like
                      '%' || k.kw || '%'
                  or lower(coalesce(t.last_seen, ''))
                      like '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.lost_found_saved_search_party_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_lost_found_saved_search_party_searches(boolean)
  from public, anon;
grant execute on function
  public.my_lost_found_saved_search_party_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central status (or empty
-- for any status).
create or replace function
  public.save_lost_found_saved_search_party_search(
    p_id uuid,
    p_keyword text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .lost_found_saved_search_party_searches_enabled()
      or not public
        .lost_found_saved_search_party_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'open', 'found', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.lost_found_saved_search_party_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.lost_found_saved_search_party_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'lost_found_saved_search_party_searches_added');
    perform public.bump_daily_stat(
      'lost_found_saved_search_party_searches_added');
  else
    update public.lost_found_saved_search_party_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'lost_found_saved_search_party_searches_edited');
    perform public.bump_daily_stat(
      'lost_found_saved_search_party_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_lost_found_saved_search_party_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_lost_found_saved_search_party_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_lost_found_saved_search_party_search(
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
    public.lost_found_saved_search_party_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_saved_search_party_searches_deleted');
  perform public.bump_daily_stat(
    'lost_found_saved_search_party_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_lost_found_saved_search_party_search(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_saved_search_party_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_lost_found_saved_search_party_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundSavedSearchPartySearchesNow',
      (select count(*)
        from public.lost_found_saved_search_party_searches),
    'lostFoundSavedSearchPartySearchPeopleNow',
      (select count(distinct user_id)
        from public.lost_found_saved_search_party_searches),
    'lostFoundSavedSearchPartySearchesAdded',
      public.lifetime_stat(
        'lost_found_saved_search_party_searches_added'),
    'lostFoundSavedSearchPartySearchesAddedToday',
      public.daily_stat(
        'lost_found_saved_search_party_searches_added'),
    'lostFoundSavedSearchPartySearchesEdited',
      public.lifetime_stat(
        'lost_found_saved_search_party_searches_edited'),
    'lostFoundSavedSearchPartySearchesDeleted',
      public.lifetime_stat(
        'lost_found_saved_search_party_searches_deleted'),
    'lostFoundSavedSearchPartySearchViews',
      public.lifetime_stat(
        'lost_found_saved_search_party_searches_views'),
    'lostFoundSavedSearchPartySearchViewsToday',
      public.daily_stat(
        'lost_found_saved_search_party_searches_views'));
end;
$$;
revoke all on function
  public.admin_lost_found_saved_search_party_search_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_saved_search_party_search_stats()
  to authenticated;

create or replace function
  public
    .placement_saved_prep_circle_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .placement_saved_prep_circle_searches_enabled()
    and public
      .placement_saved_prep_circle_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_prep_circle_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .placement_saved_prep_circle_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved prep-circle searches read gains
-- the status filter toggle state (v716
-- SMALL); otherwise the v715 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only
-- prep circles you created or are a
-- member of, company, topic, target
-- date and status only. Join code,
-- other members, checklist/questions
-- and notes are never matched on and
-- never in the payload. None while off
-- or while prep circle is off. Open =
-- not closed and target date (IST) not
-- passed, as placement_prep_circle_open.
create or replace function
  public.my_placement_saved_prep_circle_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placement_saved_prep_circle_searches_enabled();
  v_parent boolean := public
    .placement_saved_prep_circle_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_prep_circle_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_prep_circle_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .placement_saved_prep_circle_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', t.company,
                  'topic', t.topic,
                  'date', case
                    when t.target_date is null
                      then '' else to_char(
                        t.target_date,
                        'YYYY-MM-DD') end,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.target_date nulls last,
                  t.created_at, t.id)
              from public.placement_prep_circles t
              cross join lateral (select case
                when t.closed_at is null
                  and (t.target_date is null
                    or ((t.target_date
                          + time '23:59')
                        at time zone
                          'Asia/Kolkata')
                      >= now())
                  then 'open'
                else 'closed' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .placement_prep_circle_members mine
                    where mine.circle_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.company) like
                      '%' || k.kw || '%'
                  or lower(t.topic) like
                      '%' || k.kw || '%'
                  or coalesce(to_char(
                        t.target_date,
                        'YYYY-MM-DD'), '') like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_prep_circle_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_prep_circle_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_prep_circle_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_placement_saved_prep_circle_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placement_saved_prep_circle_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_prep_circle_search_status_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_prep_circle_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_placement_saved_prep_circle_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_placement_saved_prep_circle_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_placement_saved_prep_circle_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedPrepCircleSearchStatusFilterUses',
      public.lifetime_stat(
        'placement_saved_prep_circle_search_status_filter_uses'),
    'placementSavedPrepCircleSearchStatusFilterUsesToday',
      public.daily_stat(
        'placement_saved_prep_circle_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_placement_saved_prep_circle_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_placement_saved_prep_circle_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
