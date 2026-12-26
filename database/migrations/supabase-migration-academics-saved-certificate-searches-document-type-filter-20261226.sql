-- Academics saved certificate searches (v672
-- BIG) + Placements saved document search type
-- filter (v672 SMALL). Saved certificate
-- searches: a signed-in person keeps their own
-- searches only (a keyword plus an optional
-- central certificate category); the line
-- naming their own certificates that match
-- (keyword in title, issuer or category) is
-- worked out on open on the server from their
-- own certificates only -- title, issuer,
-- category and expiry/status as the vault
-- derives them, never the credential id or
-- link -- nothing about a match is stored and
-- no alerts are sent. Type filter: plain All
-- plus each central document type present in
-- your own saved document searches (any-type
-- searches only under All), composing with the
-- own-search text; only a count of uses is
-- recorded, never which type. Lifetime counters
-- only grow. Bounds mirror
-- ACADEMICS.savedCertificateSearches
-- (categories and statuses central in
-- ACADEMICS.certificateVault) and
-- PLACEMENTS.savedDocumentSearches.typeFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_certificate_searches_enabled',
    'true'),
  ('placements_saved_document_searches_type_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_certificate_searches_added', 0),
  ('academics_saved_certificate_searches_edited', 0),
  ('academics_saved_certificate_searches_deleted', 0),
  ('academics_saved_certificate_searches_views', 0),
  ('placement_saved_document_search_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_certificate_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'course', 'hackathon',
      'internship', 'workshop', 'competition',
      'achievement', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_certificate_searches_user_idx
  on public.academics_saved_certificate_searches
  (user_id, created_at desc);

alter table public.academics_saved_certificate_searches
  enable row level security;
revoke all on public.academics_saved_certificate_searches
  from public, anon;
revoke all on public.academics_saved_certificate_searches
  from authenticated;
grant select on public.academics_saved_certificate_searches
  to authenticated;
drop policy if exists
  "Own academics saved certificate searches only"
  on public.academics_saved_certificate_searches;
create policy
  "Own academics saved certificate searches only"
  on public.academics_saved_certificate_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_certificate_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_certificate_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_certificate_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_certificate_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_certificate_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_certificate_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_certificate_vault_enabled();
$$;
revoke all on function
  public.academics_saved_certificate_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- certificates, by title, issuer, category and
-- expiry/status as the vault derives them (no
-- expiry or over 30 days away is active, within
-- 30 days is expiring, past is expired, in
-- Asia/Kolkata); never the credential id or
-- link. None while off or while the vault is off.
create or replace function
  public.my_academics_saved_certificate_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_certificate_searches_enabled();
  v_parent boolean := public
    .academics_saved_certificate_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_certificate_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_certificate_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', c.title,
                  'issuer', c.issuer,
                  'category', c.category,
                  'expiryDate', c.expiry_date,
                  'status', case
                    when c.expiry_date is null
                      then 'active'
                    when c.expiry_date < v_today
                      then 'expired'
                    when c.expiry_date <= v_today + 30
                      then 'expiring'
                    else 'active' end)
                order by c.title, c.issuer)
              from public.academics_certificates c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.category = ''
                  or c.category = s.category)
                and (
                  lower(c.title) like
                    '%' || k.kw || '%'
                  or lower(c.issuer) like
                    '%' || k.kw || '%'
                  or lower(c.category) like
                    '%' || k.kw || '%'
                  or lower(case c.category
                       when 'course' then 'Course'
                       when 'hackathon' then 'Hackathon'
                       when 'internship'
                         then 'Internship'
                       when 'workshop' then 'Workshop'
                       when 'competition'
                         then 'Competition'
                       when 'achievement'
                         then 'Achievement'
                       else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_certificate_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_certificate_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_certificate_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_academics_saved_certificate_search(
    p_id uuid,
    p_keyword text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_certificate_searches_enabled()
      or not public
        .academics_saved_certificate_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'course', 'hackathon',
        'internship', 'workshop', 'competition',
        'achievement', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_certificate_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_certificate_searches (
        user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_certificate_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_certificate_searches_added');
  else
    update public.academics_saved_certificate_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_certificate_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_certificate_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_certificate_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_certificate_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_certificate_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_certificate_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_certificate_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_certificate_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_certificate_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_certificate_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_certificate_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedCertificateSearchesNow',
      (select count(*)
        from public.academics_saved_certificate_searches),
    'academicsSavedCertificateSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_certificate_searches),
    'academicsSavedCertificateSearchesAdded',
      public.lifetime_stat(
        'academics_saved_certificate_searches_added'),
    'academicsSavedCertificateSearchesAddedToday',
      public.daily_stat(
        'academics_saved_certificate_searches_added'),
    'academicsSavedCertificateSearchesEdited',
      public.lifetime_stat(
        'academics_saved_certificate_searches_edited'),
    'academicsSavedCertificateSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_certificate_searches_deleted'),
    'academicsSavedCertificateSearchViews',
      public.lifetime_stat(
        'academics_saved_certificate_searches_views'),
    'academicsSavedCertificateSearchViewsToday',
      public.daily_stat(
        'academics_saved_certificate_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_certificate_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_certificate_search_stats()
  to authenticated;

create or replace function
  public.placements_saved_document_search_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_saved_document_searches_enabled()
    and public
      .placements_saved_document_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_document_searches_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placements_saved_document_search_type_filter_enabled()
  from public, anon, authenticated;

-- Placements saved document searches read gains
-- the type filter toggle state (v672 SMALL);
-- otherwise the v671 read is unchanged.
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
    'typeFilterEnabled', public
      .placements_saved_document_search_type_filter_enabled(),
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

-- Count a type-filter use; never which type.
create or replace function
  public.record_placement_saved_document_search_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placements_saved_document_search_type_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_document_search_type_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_document_search_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_saved_document_search_type_filter()
  from public, anon;
grant execute on function
  public.record_placement_saved_document_search_type_filter()
  to authenticated;

create or replace function
  public.admin_placement_saved_document_search_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedDocumentSearchTypeFilterUses',
      public.lifetime_stat(
        'placement_saved_document_search_type_filter_uses'),
    'placementSavedDocumentSearchTypeFilterUsesToday',
      public.daily_stat(
        'placement_saved_document_search_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_saved_document_search_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_document_search_type_filter_stats()
  to authenticated;
