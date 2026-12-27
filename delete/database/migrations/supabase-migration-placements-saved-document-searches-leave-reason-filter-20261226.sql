-- Placements saved document searches (v671
-- BIG) + Dates saved leave search reason
-- filter (v671 SMALL). Saved document
-- searches: a signed-in person keeps their own
-- searches only (a keyword plus an optional
-- central document type and/or status); the
-- line naming their own documents that match
-- (keyword in name or type) is worked out on
-- open on the server from their own documents
-- only -- name, type, status and expiry as the
-- checklist shows them, never the link --
-- nothing about a match is stored and no
-- alerts are sent. Reason filter: plain All
-- plus each central reason present in your own
-- saved leave searches (any-reason searches
-- only under All), composing with the
-- own-search text; only a count of uses is
-- recorded, never which reason. Lifetime
-- counters only grow. Bounds mirror
-- PLACEMENTS.savedDocumentSearches (types and
-- statuses central in
-- PLACEMENTS.documentChecklist) and
-- DATES.savedLeaveSearches.reasonFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_document_searches_enabled',
    'true'),
  ('dates_saved_leave_searches_reason_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_document_searches_added', 0),
  ('placement_saved_document_searches_edited', 0),
  ('placement_saved_document_searches_deleted', 0),
  ('placement_saved_document_searches_views', 0),
  ('dates_saved_leave_search_reason_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_document_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  doc_type text not null default ''
    check (doc_type in ('', 'resume',
      'transcript', 'id-proof', 'photo',
      'offer-letter', 'other')),
  status text not null default ''
    check (status in ('', 'ready', 'pending',
      'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_document_searches_user_idx
  on public.placement_saved_document_searches
  (user_id, created_at desc);

alter table public.placement_saved_document_searches
  enable row level security;
revoke all on public.placement_saved_document_searches
  from public, anon;
revoke all on public.placement_saved_document_searches
  from authenticated;
grant select on public.placement_saved_document_searches
  to authenticated;
drop policy if exists
  "Own placement saved document searches only"
  on public.placement_saved_document_searches;
create policy
  "Own placement saved document searches only"
  on public.placement_saved_document_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_document_searches')
  then
    alter publication supabase_realtime add table
      public.placement_saved_document_searches;
  end if;
end $$;

create or replace function
  public.placements_saved_document_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'placements_saved_document_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_saved_document_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.placements_saved_document_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_document_checklist_enabled();
$$;
revoke all on function
  public.placements_saved_document_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- documents, by name, type, status and expiry
-- as the checklist shows them; never the link.
-- None while off or while the checklist is off.
create or replace function
  public.my_placement_saved_document_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_saved_document_searches_enabled();
  v_parent boolean := public
    .placements_saved_document_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_document_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_document_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'docType', s.doc_type,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', d.custom_name,
                  'docType', d.doc_type,
                  'status', d.status,
                  'expiryDate', d.expiry_date)
                order by d.doc_type, d.custom_name)
              from public.placement_documents d
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where d.user_id = v_me
                and (s.doc_type = ''
                  or d.doc_type = s.doc_type)
                and (s.status = ''
                  or d.status = s.status)
                and (
                  lower(d.custom_name) like
                    '%' || k.kw || '%'
                  or lower(d.doc_type) like
                    '%' || k.kw || '%'
                  or lower(replace(d.doc_type, '-', ' '))
                    like '%' || k.kw || '%'
                  or lower(case d.doc_type
                       when 'resume' then 'Resume'
                       when 'transcript'
                         then 'Transcript'
                       when 'id-proof' then 'ID proof'
                       when 'photo' then 'Photo'
                       when 'offer-letter'
                         then 'Offer letter'
                       else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_document_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_document_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_document_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_placement_saved_document_search(
    p_id uuid,
    p_keyword text,
    p_doc_type text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_doc_type text := btrim(coalesce(p_doc_type, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .placements_saved_document_searches_enabled()
      or not public
        .placements_saved_document_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_doc_type not in ('', 'resume',
        'transcript', 'id-proof', 'photo',
        'offer-letter', 'other')
      or v_status not in ('', 'ready', 'pending',
        'expired') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_document_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.placement_saved_document_searches (
        user_id, keyword, doc_type, status)
    values (v_me, v_keyword, v_doc_type, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_document_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_document_searches_added');
  else
    update public.placement_saved_document_searches
    set keyword = v_keyword,
        doc_type = v_doc_type,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_document_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_document_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_document_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_document_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_document_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_saved_document_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_document_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_document_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_document_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_document_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_document_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedDocumentSearchesNow',
      (select count(*)
        from public.placement_saved_document_searches),
    'placementSavedDocumentSearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_document_searches),
    'placementSavedDocumentSearchesAdded',
      public.lifetime_stat(
        'placement_saved_document_searches_added'),
    'placementSavedDocumentSearchesAddedToday',
      public.daily_stat(
        'placement_saved_document_searches_added'),
    'placementSavedDocumentSearchesEdited',
      public.lifetime_stat(
        'placement_saved_document_searches_edited'),
    'placementSavedDocumentSearchesDeleted',
      public.lifetime_stat(
        'placement_saved_document_searches_deleted'),
    'placementSavedDocumentSearchViews',
      public.lifetime_stat(
        'placement_saved_document_searches_views'),
    'placementSavedDocumentSearchViewsToday',
      public.daily_stat(
        'placement_saved_document_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_document_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_document_search_stats()
  to authenticated;

create or replace function
  public.dates_saved_leave_search_reason_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_saved_leave_searches_enabled()
    and public
      .dates_saved_leave_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'dates_saved_leave_searches_reason_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.dates_saved_leave_search_reason_filter_enabled()
  from public, anon, authenticated;

-- Dates saved leave searches read gains the
-- reason filter toggle state (v671 SMALL);
-- otherwise the v670 read is unchanged.
create or replace function
  public.my_dates_saved_leave_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.dates_saved_leave_searches_enabled();
  v_parent boolean :=
    public.dates_saved_leave_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'dates_saved_leave_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_leave_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'reasonFilterEnabled', public
      .dates_saved_leave_search_reason_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'reason', s.reason,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', p.title,
                  'fromDate', p.from_date,
                  'toDate', p.to_date,
                  'reason', p.reason,
                  'status', p.status,
                  'destination', p.destination)
                order by p.from_date, p.title)
              from public.dates_leave_plans p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and (s.reason = ''
                  or p.reason = s.reason)
                and (s.status = ''
                  or p.status = s.status)
                and (
                  lower(p.title) like
                    '%' || k.kw || '%'
                  or lower(p.destination) like
                    '%' || k.kw || '%'
                  or lower(p.reason) like
                    '%' || k.kw || '%'
                  or lower(case p.reason
                       when 'home' then 'Going home'
                       when 'family' then 'Family'
                       when 'medical' then 'Medical'
                       when 'personal' then 'Personal'
                       when 'event' then 'Event'
                       when 'travel' then 'Travel'
                       else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_leave_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_leave_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_leave_searches(boolean)
  to authenticated;

-- Count a reason-filter use; never which reason.
create or replace function
  public.record_dates_saved_leave_search_reason_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .dates_saved_leave_search_reason_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_leave_search_reason_filter_uses');
  perform public.bump_daily_stat(
    'dates_saved_leave_search_reason_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_dates_saved_leave_search_reason_filter()
  from public, anon;
grant execute on function
  public.record_dates_saved_leave_search_reason_filter()
  to authenticated;

create or replace function
  public.admin_dates_saved_leave_search_reason_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedLeaveSearchReasonFilterUses',
      public.lifetime_stat(
        'dates_saved_leave_search_reason_filter_uses'),
    'datesSavedLeaveSearchReasonFilterUsesToday',
      public.daily_stat(
        'dates_saved_leave_search_reason_filter_uses'));
end;
$$;
revoke all on function
  public.admin_dates_saved_leave_search_reason_filter_stats()
  from public, anon;
grant execute on function
  public.admin_dates_saved_leave_search_reason_filter_stats()
  to authenticated;
