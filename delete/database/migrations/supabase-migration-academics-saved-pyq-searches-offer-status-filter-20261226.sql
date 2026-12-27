-- Academics saved PYQ searches (v679 BIG)
-- + Placements saved offer search status
-- filter (v679 SMALL). Saved PYQ searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus an optional subject
-- from the subjects present in their own
-- papers and/or an optional exam type from
-- the PYQ tracker's own central list); the
-- line naming their own papers that match
-- (keyword in subject, year or exam type) is
-- worked out on open on the server from
-- their own papers only -- subject, year,
-- exam type, status and best, never the link
-- or attempt notes -- nothing about a match
-- is stored and no alerts are sent. Status
-- filter: plain All plus each central status
-- present in your own saved offer searches
-- (any-status searches only under All), in
-- central order, composing with the
-- own-search text. Only a count of uses is
-- recorded, never which status. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.savedPyqSearches,
-- ACADEMICS.pyqTracker,
-- PLACEMENTS.savedOfferSearches and
-- PLACEMENTS.savedOfferSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_pyq_searches_enabled',
    'true'),
  ('placements_saved_offer_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_pyq_searches_added', 0),
  ('academics_saved_pyq_searches_edited', 0),
  ('academics_saved_pyq_searches_deleted', 0),
  ('academics_saved_pyq_searches_views', 0),
  ('placement_saved_offer_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_pyq_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  exam_type text not null default ''
    check (exam_type in ('', 'mid-sem',
      'end-sem', 'quiz', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_pyq_searches_user_idx
  on public.academics_saved_pyq_searches
  (user_id, created_at desc);

alter table public.academics_saved_pyq_searches
  enable row level security;
revoke all on public.academics_saved_pyq_searches
  from public, anon;
revoke all on public.academics_saved_pyq_searches
  from authenticated;
grant select on public.academics_saved_pyq_searches
  to authenticated;
drop policy if exists
  "Own academics saved PYQ searches only"
  on public.academics_saved_pyq_searches;
create policy
  "Own academics saved PYQ searches only"
  on public.academics_saved_pyq_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_pyq_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_pyq_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_pyq_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_pyq_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_pyq_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_pyq_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_pyq_enabled();
$$;
revoke all on function
  public.academics_saved_pyq_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Subjects are the distinct
-- subjects in your own papers. Matches are
-- only the caller's own papers, by subject,
-- year and exam type; never the link or
-- attempt notes. None while off or while the
-- PYQ tracker is off.
create or replace function
  public.my_academics_saved_pyq_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_pyq_searches_enabled();
  v_parent boolean := public
    .academics_saved_pyq_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_pyq_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_pyq_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(p.subject) as subject
              from public.academics_pyq_papers p
              where p.user_id = v_me
                and btrim(p.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'examType', s.exam_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'subject', p.subject,
                  'year', p.year,
                  'examType', p.exam_type,
                  'status', case
                    when a.attempts > 0
                      then 'attempted'
                    else 'not-started' end,
                  'bestScore', a.best_score,
                  'totalMarks', p.total_marks)
                order by p.year desc, p.subject,
                  p.exam_type)
              from public.academics_pyq_papers p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (
                select count(*) as attempts,
                  max(t.score) as best_score
                from public.academics_pyq_attempts t
                where t.paper_id = p.id
                  and t.user_id = v_me) a
              where p.user_id = v_me
                and (s.subject = ''
                  or btrim(p.subject) = s.subject)
                and (s.exam_type = ''
                  or p.exam_type = s.exam_type)
                and (
                  lower(p.subject) like
                    '%' || k.kw || '%'
                  or p.year::text like
                    '%' || k.kw || '%'
                  or lower(p.exam_type) like
                    '%' || k.kw || '%'
                  or lower(case p.exam_type
                      when 'mid-sem' then 'Mid-sem'
                      when 'end-sem' then 'End-sem'
                      when 'quiz' then 'Quiz'
                      else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_pyq_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_pyq_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_pyq_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. A chosen
-- subject must be present in your own papers
-- (or already be this saved search's subject,
-- so editing still works if the paper it came
-- from was deleted); exam type must come from
-- the central list (or be empty for any).
create or replace function
  public.save_academics_saved_pyq_search(
    p_id uuid,
    p_keyword text,
    p_subject text,
    p_exam_type text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_exam_type text := btrim(coalesce(p_exam_type, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_pyq_searches_enabled()
      or not public
        .academics_saved_pyq_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80
      or v_exam_type not in ('', 'mid-sem',
        'end-sem', 'quiz', 'other')
      or (v_subject <> ''
        and not exists (
          select 1 from public.academics_pyq_papers p
          where p.user_id = v_me
            and btrim(p.subject) = v_subject)
        and not exists (
          select 1
          from public.academics_saved_pyq_searches s
          where s.id = p_id and s.user_id = v_me
            and s.subject = v_subject)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_pyq_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_pyq_searches (
        user_id, keyword, subject, exam_type)
    values (v_me, v_keyword, v_subject, v_exam_type)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_pyq_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_pyq_searches_added');
  else
    update public.academics_saved_pyq_searches
    set keyword = v_keyword,
        subject = v_subject,
        exam_type = v_exam_type,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_pyq_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_pyq_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_pyq_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_pyq_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_pyq_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_pyq_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_pyq_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_pyq_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_pyq_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_pyq_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_pyq_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedPyqSearchesNow',
      (select count(*)
        from public.academics_saved_pyq_searches),
    'academicsSavedPyqSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_pyq_searches),
    'academicsSavedPyqSearchesAdded',
      public.lifetime_stat(
        'academics_saved_pyq_searches_added'),
    'academicsSavedPyqSearchesAddedToday',
      public.daily_stat(
        'academics_saved_pyq_searches_added'),
    'academicsSavedPyqSearchesEdited',
      public.lifetime_stat(
        'academics_saved_pyq_searches_edited'),
    'academicsSavedPyqSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_pyq_searches_deleted'),
    'academicsSavedPyqSearchViews',
      public.lifetime_stat(
        'academics_saved_pyq_searches_views'),
    'academicsSavedPyqSearchViewsToday',
      public.daily_stat(
        'academics_saved_pyq_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_pyq_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_pyq_search_stats()
  to authenticated;

create or replace function
  public.placements_saved_offer_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_saved_offer_searches_enabled()
    and public
      .placements_saved_offer_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_offer_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placements_saved_offer_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Placements saved offer searches read gains
-- the status filter toggle state (v679
-- SMALL); otherwise the v678 read is unchanged.
create or replace function
  public.my_placement_saved_offer_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_saved_offer_searches_enabled();
  v_parent boolean := public
    .placements_saved_offer_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_offer_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_offer_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .placements_saved_offer_searches_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', o.company,
                  'role', o.role,
                  'status', o.status,
                  'joiningDate', o.joining_date)
                order by o.joining_date nulls last,
                  o.company, o.role)
              from public.placement_offers o
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where o.user_id = v_me
                and (s.status = ''
                  or o.status = s.status)
                and (
                  lower(o.company) like
                    '%' || k.kw || '%'
                  or lower(o.role) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_offer_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_offer_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_offer_searches(boolean)
  to authenticated;

-- Count a status-filter use; never which status.
create or replace function
  public.record_placement_saved_offer_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placements_saved_offer_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_offer_search_status_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_offer_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_saved_offer_search_status_filter()
  from public, anon;
grant execute on function
  public.record_placement_saved_offer_search_status_filter()
  to authenticated;

create or replace function
  public.admin_placement_saved_offer_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedOfferSearchStatusFilterUses',
      public.lifetime_stat(
        'placement_saved_offer_search_status_filter_uses'),
    'placementSavedOfferSearchStatusFilterUsesToday',
      public.daily_stat(
        'placement_saved_offer_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_saved_offer_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_offer_search_status_filter_stats()
  to authenticated;
