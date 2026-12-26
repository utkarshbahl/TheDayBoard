-- Academics saved assignment searches (v647
-- BIG) + Profile saved link search category
-- filter (v647 SMALL).
-- Saved assignment searches: a signed-in person
-- keeps their own searches only (a keyword, an
-- optional subject and a status scope); the line
-- naming their own assignments that match is
-- worked out on open, nothing about a match is
-- stored and no alerts are sent.
-- Category filter: plain All plus each central
-- category present in your own saved link
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- category. Lifetime counters only grow. Bounds
-- mirror ACADEMICS.assignments.savedSearches and
-- PROFILE.savedLinkSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_assignment_searches_enabled',
    'true'),
  ('profile_saved_link_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_assignment_searches_added', 0),
  ('academics_saved_assignment_searches_edited', 0),
  ('academics_saved_assignment_searches_deleted', 0),
  ('academics_saved_assignment_searches_views', 0),
  ('profile_saved_link_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_assignment_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  status_scope text not null default 'all'
    check (status_scope in ('all', 'open', 'todo',
      'doing', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_assignment_searches_user_idx
  on public.academics_saved_assignment_searches
  (user_id, created_at desc);

alter table public.academics_saved_assignment_searches
  enable row level security;
revoke all on public.academics_saved_assignment_searches
  from public, anon;
revoke all on public.academics_saved_assignment_searches
  from authenticated;
grant select on public.academics_saved_assignment_searches
  to authenticated;
drop policy if exists
  "Own academics saved assignment searches only"
  on public.academics_saved_assignment_searches;
create policy
  "Own academics saved assignment searches only"
  on public.academics_saved_assignment_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_assignment_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_assignment_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_assignment_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_assignment_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_assignment_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_assignments_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'assignments_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_assignments_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches and own assignments always
-- (so deleting works while off).
create or replace function
  public.my_academics_saved_assignment_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_assignment_searches_enabled();
  v_parent boolean :=
    public.academics_assignments_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_assignment_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_assignment_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'statusScope', s.status_scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_assignment_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
          'subject', a.subject,
          'title', a.title,
          'dueOn', a.due_on,
          'status', a.status)
        order by (a.status = 'done'), a.due_on,
          a.created_at)
      from public.academics_assignments a
      where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_assignment_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_assignment_searches(boolean)
  to authenticated;

create or replace function
  public.save_academics_saved_assignment_search(
    p_id uuid,
    p_keyword text,
    p_subject text,
    p_status_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_status text := btrim(coalesce(p_status_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_assignment_searches_enabled()
      or not public.academics_assignments_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or char_length(v_subject) > 80
      or v_status not in ('all', 'open', 'todo',
        'doing', 'done') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_assignment_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_assignment_searches (
      user_id, keyword, subject, status_scope)
    values (v_me, v_keyword, v_subject, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_assignment_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_assignment_searches_added');
  else
    update public.academics_saved_assignment_searches
    set keyword = v_keyword,
        subject = v_subject,
        status_scope = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_assignment_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_assignment_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_assignment_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_assignment_search(
    uuid, text, text, text)
  to authenticated;

create or replace function
  public.delete_academics_saved_assignment_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_assignment_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_assignment_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_assignment_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_assignment_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_assignment_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_assignment_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedAssignmentSearchesNow',
      (select count(*)
        from public.academics_saved_assignment_searches),
    'academicsSavedAssignmentSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_assignment_searches),
    'academicsSavedAssignmentSearchesAdded',
      public.lifetime_stat(
        'academics_saved_assignment_searches_added'),
    'academicsSavedAssignmentSearchesAddedToday',
      public.daily_stat(
        'academics_saved_assignment_searches_added'),
    'academicsSavedAssignmentSearchesEdited',
      public.lifetime_stat(
        'academics_saved_assignment_searches_edited'),
    'academicsSavedAssignmentSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_assignment_searches_deleted'),
    'academicsSavedAssignmentSearchViews',
      public.lifetime_stat(
        'academics_saved_assignment_searches_views'),
    'academicsSavedAssignmentSearchViewsToday',
      public.daily_stat(
        'academics_saved_assignment_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_assignment_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_assignment_search_stats()
  to authenticated;

-- Profile saved link searches read gains the
-- category filter toggle state (v647 SMALL);
-- otherwise the v646 read is unchanged.
create or replace function
  public.profile_saved_link_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.profile_saved_link_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'profile_saved_link_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.profile_saved_link_search_category_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_profile_saved_link_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.profile_saved_link_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'profile_saved_link_searches_views');
    perform public.bump_daily_stat(
      'profile_saved_link_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'categoryFilterEnabled', public
      .profile_saved_link_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.profile_saved_link_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', l.url,
          'category', l.category,
          'createdAt', l.created_at)
        order by l.created_at desc, l.title)
      from public.profile_saved_links l
      where l.user_id = v_me),
      '[]'::jsonb),
    'portfolioLinks', coalesce((
      select jsonb_agg(jsonb_build_object(
          'title', pr.title,
          'url', pr.link,
          'category', 'portfolio')
        order by pr.title)
      from public.profile_portfolio_projects pr
      where pr.user_id = v_me and pr.link <> ''),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_profile_saved_link_searches(boolean)
  from public, anon;
grant execute on function
  public.my_profile_saved_link_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which
-- category.
create or replace function
  public.record_profile_saved_link_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .profile_saved_link_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'profile_saved_link_search_category_filter_uses');
  perform public.bump_daily_stat(
    'profile_saved_link_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_profile_saved_link_search_category_filter()
  from public, anon;
grant execute on function
  public.record_profile_saved_link_search_category_filter()
  to authenticated;

create or replace function
  public.admin_profile_saved_link_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'profileSavedLinkSearchCategoryFilterUses',
      public.lifetime_stat(
        'profile_saved_link_search_category_filter_uses'),
    'profileSavedLinkSearchCategoryFilterUsesToday',
      public.daily_stat(
        'profile_saved_link_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_profile_saved_link_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_profile_saved_link_search_category_filter_stats()
  to authenticated;
