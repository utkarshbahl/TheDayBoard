-- Bus saved lost-item searches
-- (v711 BIG) + Academics saved
-- lab-partner search subject filter
-- (v711 SMALL). Saved lost-item
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional lost/found kind and
-- an optional open/resolved/closed
-- status, both from the central bus
-- lost-item config); the line naming
-- bus lost-item reports visible to
-- them (@username, kind, category,
-- date, route and status only; keyword
-- matches @username, kind, category,
-- route or status; a chosen kind or
-- status restricts) is worked out on
-- open on the server for the owner
-- only. Own reports show in any
-- status, other people's only while
-- open and not blocked either way.
-- Description, seat area, contact and
-- listing details are never matched
-- on and never in the payload; no
-- aggregate counts. Nothing about a
-- match is stored and no alerts are
-- sent. Subject filter: plain All
-- plus each lab subject present in
-- your own saved lab-partner searches
-- (any-subject searches only under
-- All), central order, composing with
-- the own-search text. Only a count
-- of uses is recorded, never which
-- subject. Lifetime counters only
-- grow. Bounds mirror
-- BUS.lostItems.savedSearches,
-- .labels.kindLabels, .labels
-- .statusLabels and
-- ACADEMICS.labPartners.savedSearches
-- .subjectFilter, .subjects.

insert into public.site_settings (key, value) values
  ('bus_saved_lost_item_searches_enabled',
    'true'),
  ('academics_saved_lab_partner_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_saved_lost_item_searches_added', 0),
  ('bus_saved_lost_item_searches_edited', 0),
  ('bus_saved_lost_item_searches_deleted', 0),
  ('bus_saved_lost_item_searches_views', 0),
  ('academics_saved_lab_partner_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.bus_saved_lost_item_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  kind text not null default ''
    check (kind in ('', 'lost', 'found')),
  status text not null default ''
    check (status in ('', 'open', 'resolved',
      'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  bus_saved_lost_item_searches_user_idx
  on public.bus_saved_lost_item_searches
  (user_id, created_at desc);

alter table
  public.bus_saved_lost_item_searches
  enable row level security;
revoke all on
  public.bus_saved_lost_item_searches
  from public, anon;
revoke all on
  public.bus_saved_lost_item_searches
  from authenticated;
grant select on
  public.bus_saved_lost_item_searches
  to authenticated;
drop policy if exists
  "Own bus saved lost item searches only"
  on public.bus_saved_lost_item_searches;
create policy
  "Own bus saved lost item searches only"
  on public.bus_saved_lost_item_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'bus_saved_lost_item_searches')
  then
    alter publication supabase_realtime add table
      public.bus_saved_lost_item_searches;
  end if;
end $$;

create or replace function
  public.bus_saved_lost_item_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'bus_saved_lost_item_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.bus_saved_lost_item_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .bus_saved_lost_item_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_lost_items_enabled();
$$;
revoke all on function
  public
    .bus_saved_lost_item_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are reports
-- visible to you: your own in any
-- status, other people's open only
-- (not blocked either way), @username,
-- kind, category, date, route and
-- status only. Description, seat area,
-- contact and listing details are
-- never matched on and never in the
-- payload. None while off or while bus
-- lost items are off.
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

-- Add or edit your own saved search.
-- Kind/status are central bus lost-item
-- values (or empty for any).
create or replace function
  public.save_bus_saved_lost_item_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_kind text := btrim(coalesce(p_scope, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .bus_saved_lost_item_searches_enabled()
      or not public
        .bus_saved_lost_item_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_kind not in ('', 'lost', 'found')
      or v_status not in ('', 'open',
        'resolved', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.bus_saved_lost_item_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.bus_saved_lost_item_searches (
        user_id, keyword, kind, status)
    values (v_me, v_keyword, v_kind, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'bus_saved_lost_item_searches_added');
    perform public.bump_daily_stat(
      'bus_saved_lost_item_searches_added');
  else
    update public.bus_saved_lost_item_searches
    set keyword = v_keyword,
        kind = v_kind,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'bus_saved_lost_item_searches_edited');
    perform public.bump_daily_stat(
      'bus_saved_lost_item_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_bus_saved_lost_item_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_bus_saved_lost_item_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_bus_saved_lost_item_search(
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
    public.bus_saved_lost_item_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_lost_item_searches_deleted');
  perform public.bump_daily_stat(
    'bus_saved_lost_item_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_bus_saved_lost_item_search(uuid)
  from public, anon;
grant execute on function
  public.delete_bus_saved_lost_item_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_bus_saved_lost_item_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedLostItemSearchesNow',
      (select count(*)
        from public.bus_saved_lost_item_searches),
    'busSavedLostItemSearchPeopleNow',
      (select count(distinct user_id)
        from public.bus_saved_lost_item_searches),
    'busSavedLostItemSearchesAdded',
      public.lifetime_stat(
        'bus_saved_lost_item_searches_added'),
    'busSavedLostItemSearchesAddedToday',
      public.daily_stat(
        'bus_saved_lost_item_searches_added'),
    'busSavedLostItemSearchesEdited',
      public.lifetime_stat(
        'bus_saved_lost_item_searches_edited'),
    'busSavedLostItemSearchesDeleted',
      public.lifetime_stat(
        'bus_saved_lost_item_searches_deleted'),
    'busSavedLostItemSearchViews',
      public.lifetime_stat(
        'bus_saved_lost_item_searches_views'),
    'busSavedLostItemSearchViewsToday',
      public.daily_stat(
        'bus_saved_lost_item_searches_views'));
end;
$$;
revoke all on function
  public.admin_bus_saved_lost_item_search_stats()
  from public, anon;
grant execute on function
  public.admin_bus_saved_lost_item_search_stats()
  to authenticated;

create or replace function
  public
    .academics_saved_lab_partner_search_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .academics_saved_lab_partner_searches_enabled()
    and public
      .academics_saved_lab_partner_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_lab_partner_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .academics_saved_lab_partner_search_subject_filter_enabled()
  from public, anon, authenticated;

-- Saved lab-partner searches read gains
-- the subject filter toggle state (v711
-- SMALL); otherwise the v710 read is
-- unchanged. Availability, traits and
-- notes stay out of the payload.
create or replace function
  public.my_academics_saved_lab_partner_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_lab_partner_searches_enabled();
  v_parent boolean := public
    .academics_saved_lab_partner_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_lab_partner_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_lab_partner_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjectFilterEnabled', public
      .academics_saved_lab_partner_search_subject_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.subject,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username',
                    coalesce(p.username, ''),
                  'subjects', to_jsonb(l.subjects),
                  'section', l.section,
                  'status', l.status,
                  'isOwn', l.user_id = v_me)
                order by (l.user_id = v_me) desc,
                  l.updated_at desc, l.id)
              from public.academics_lab_partner_listings l
              join public.user_profiles p
                on p.id = l.user_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (l.user_id = v_me
                  or (l.status = 'active'
                    and p.is_active = true
                    and p.is_discoverable = true
                    and p.username is not null
                    and not exists (select 1
                      from public.user_blocks b
                      where (b.blocker_id = v_me
                             and b.blocked_id = l.user_id)
                         or (b.blocker_id = l.user_id
                             and b.blocked_id = v_me))))
                and (s.subject = ''
                  or s.subject = any (l.subjects))
                and (s.status = ''
                  or l.status = s.status)
                and (lower(coalesce(p.username, ''))
                      like '%' || k.kw || '%'
                  or lower(l.section) like
                      '%' || k.kw || '%'
                  or lower(l.status) like
                      '%' || k.kw || '%'
                  or exists (select 1
                      from unnest(l.subjects) as subj
                      where lower(subj) like
                        '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_lab_partner_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_lab_partner_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_lab_partner_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_academics_saved_lab_partner_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_lab_partner_search_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_lab_partner_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_lab_partner_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_academics_saved_lab_partner_search_subject_filter()
  from public, anon;
grant execute on function
  public
    .record_academics_saved_lab_partner_search_subject_filter()
  to authenticated;

-- Count-only stats; never any subject detail.
create or replace function
  public
    .admin_academics_saved_lab_partner_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedLabPartnerSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_lab_partner_search_subject_filter_uses'),
    'academicsSavedLabPartnerSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_lab_partner_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_academics_saved_lab_partner_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_academics_saved_lab_partner_search_subject_filter_stats()
  to authenticated;
