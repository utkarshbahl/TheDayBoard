-- Coding saved code-review searches
-- (v695 BIG) + Academics saved
-- resource-request search category
-- filter (v695 SMALL). Saved
-- code-review searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional language
-- and/or status from the central code
-- review lists); the line naming code
-- reviews they take part in only
-- (title, language, the other person
-- as @username and status exactly as
-- the review panel shows them; keyword
-- matches title, language, @username
-- or status; a chosen language or
-- status restricts) is worked out on
-- open on the server for participant
-- reviews only. Code, links, notes
-- and comments are never in the
-- payload. Nothing about a match is
-- stored and no alerts are sent.
-- Category filter: plain All plus
-- each central category present in
-- your own saved resource-request
-- searches (any-category searches only
-- under All), central category order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which category. Lifetime
-- counters only grow. Bounds mirror
-- CODING.codeReview, CODING.codeReview
-- .savedSearches, ACADEMICS
-- .resourceRequests.savedSearches and
-- ACADEMICS.resourceRequests
-- .savedSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('coding_saved_code_review_searches_enabled',
    'true'),
  ('academics_saved_resource_request_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_saved_code_review_searches_added', 0),
  ('coding_saved_code_review_searches_edited', 0),
  ('coding_saved_code_review_searches_deleted', 0),
  ('coding_saved_code_review_searches_views', 0),
  ('academics_saved_resource_request_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_saved_code_review_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  language text not null default ''
    check (language in ('', 'cpp', 'c', 'java', 'python',
      'javascript', 'typescript', 'go', 'rust',
      'kotlin', 'swift', 'other')),
  status text not null default ''
    check (status in ('', 'open', 'reviewed',
      'changes_suggested', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_saved_code_review_searches_user_idx
  on public.coding_saved_code_review_searches
  (user_id, created_at desc);

alter table
  public.coding_saved_code_review_searches
  enable row level security;
revoke all on
  public.coding_saved_code_review_searches
  from public, anon;
revoke all on
  public.coding_saved_code_review_searches
  from authenticated;
grant select on
  public.coding_saved_code_review_searches
  to authenticated;
drop policy if exists
  "Own coding saved code review searches only"
  on public.coding_saved_code_review_searches;
create policy
  "Own coding saved code review searches only"
  on public.coding_saved_code_review_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_saved_code_review_searches')
  then
    alter publication supabase_realtime add table
      public.coding_saved_code_review_searches;
  end if;
end $$;

create or replace function
  public.coding_saved_code_review_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'coding_saved_code_review_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_saved_code_review_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_saved_code_review_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_code_review_enabled();
$$;
revoke all on function
  public.coding_saved_code_review_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are code
-- reviews you take part in only, exactly
-- as the review panel shows them: title,
-- language, the other person as
-- @username and status. Code, links,
-- notes and comments are never in the
-- payload. None while off or while code
-- review is off.
create or replace function
  public.my_coding_saved_code_review_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .coding_saved_code_review_searches_enabled();
  v_parent boolean := public
    .coding_saved_code_review_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_code_review_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_code_review_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'language', s.language,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', r.title,
                  'language', r.language,
                  'partnerUsername', coalesce((
                    select p.username
                    from public.user_profiles p
                    where p.id = case
                      when r.requester_id = v_me
                        then r.reviewer_id
                      else r.requester_id end), ''),
                  'status', r.status)
                order by r.created_at desc, r.id)
              from public.coding_code_reviews r
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (r.requester_id = v_me
                  or r.reviewer_id = v_me)
                and (s.language = ''
                  or r.language = s.language)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(r.title) like
                      '%' || k.kw || '%'
                  or lower(r.language) like
                      '%' || k.kw || '%'
                  or lower(case r.language
                       when 'cpp' then 'C++'
                       when 'c' then 'C'
                       when 'java' then 'Java'
                       when 'python' then 'Python'
                       when 'javascript'
                         then 'JavaScript'
                       when 'typescript'
                         then 'TypeScript'
                       when 'go' then 'Go'
                       when 'rust' then 'Rust'
                       when 'kotlin' then 'Kotlin'
                       when 'swift' then 'Swift'
                       when 'other' then 'Other'
                       else r.language end) like
                    '%' || k.kw || '%'
                  or lower(coalesce((
                      select p.username
                      from public.user_profiles p
                      where p.id = case
                        when r.requester_id = v_me
                          then r.reviewer_id
                        else r.requester_id end),
                      '')) like
                    '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open'
                         then 'Waiting for review'
                       when 'reviewed'
                         then 'Reviewed'
                       when 'changes_suggested'
                         then 'Changes suggested'
                       when 'resolved'
                         then 'Resolved'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_code_review_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_code_review_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_code_review_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Language and status are central code
-- review values (or empty for any).
create or replace function
  public.save_coding_saved_code_review_search(
    p_id uuid,
    p_keyword text,
    p_language text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_language text := btrim(coalesce(p_language, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .coding_saved_code_review_searches_enabled()
      or not public
        .coding_saved_code_review_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_language not in ('', 'cpp', 'c', 'java', 'python',
      'javascript', 'typescript', 'go', 'rust',
      'kotlin', 'swift', 'other')
      or v_status not in ('', 'open', 'reviewed',
      'changes_suggested', 'resolved') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_saved_code_review_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.coding_saved_code_review_searches (
        user_id, keyword, language, status)
    values (v_me, v_keyword, v_language, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_saved_code_review_searches_added');
    perform public.bump_daily_stat(
      'coding_saved_code_review_searches_added');
  else
    update public.coding_saved_code_review_searches
    set keyword = v_keyword,
        language = v_language,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_saved_code_review_searches_edited');
    perform public.bump_daily_stat(
      'coding_saved_code_review_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_saved_code_review_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_saved_code_review_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_saved_code_review_search(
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
    public.coding_saved_code_review_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_code_review_searches_deleted');
  perform public.bump_daily_stat(
    'coding_saved_code_review_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_saved_code_review_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_saved_code_review_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_saved_code_review_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedCodeReviewSearchesNow',
      (select count(*)
        from public.coding_saved_code_review_searches),
    'codingSavedCodeReviewSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_saved_code_review_searches),
    'codingSavedCodeReviewSearchesAdded',
      public.lifetime_stat(
        'coding_saved_code_review_searches_added'),
    'codingSavedCodeReviewSearchesAddedToday',
      public.daily_stat(
        'coding_saved_code_review_searches_added'),
    'codingSavedCodeReviewSearchesEdited',
      public.lifetime_stat(
        'coding_saved_code_review_searches_edited'),
    'codingSavedCodeReviewSearchesDeleted',
      public.lifetime_stat(
        'coding_saved_code_review_searches_deleted'),
    'codingSavedCodeReviewSearchViews',
      public.lifetime_stat(
        'coding_saved_code_review_searches_views'),
    'codingSavedCodeReviewSearchViewsToday',
      public.daily_stat(
        'coding_saved_code_review_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_saved_code_review_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_code_review_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_resource_request_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_resource_request_searches_enabled()
    and public.academics_saved_resource_request_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_resource_request_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_resource_request_search_category_filter_enabled()
  from public, anon, authenticated;

-- Academics saved resource-request
-- searches read gains the category
-- filter toggle state (v695 SMALL);
-- otherwise the v694 read is unchanged.
create or replace function
  public.my_academics_saved_resource_request_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_resource_request_searches_enabled();
  v_parent boolean := public
    .academics_saved_resource_request_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_resource_request_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_resource_request_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .academics_saved_resource_request_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'topic', r.topic,
                  'subject', r.subject,
                  'category', r.category,
                  'status', r.status)
                order by r.created_at desc, r.id)
              from public.academics_resource_requests r
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where r.requester_id = v_me
                and (s.category = ''
                  or r.category = s.category)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(r.topic) like
                      '%' || k.kw || '%'
                  or lower(r.subject) like
                      '%' || k.kw || '%'
                  or lower(r.category) like
                      '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open' then 'Open'
                       when 'fulfilled'
                         then 'Fulfilled'
                       when 'closed' then 'Closed'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_resource_request_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_resource_request_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_resource_request_searches(boolean)
  to authenticated;

-- Count a category-filter use; never
-- which category.
create or replace function
  public.record_academics_saved_resource_request_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_resource_request_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_resource_request_search_category_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_resource_request_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_resource_request_search_category_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_resource_request_search_category_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_resource_request_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedResourceRequestSearchCategoryFilterUses',
      public.lifetime_stat(
        'academics_saved_resource_request_search_category_filter_uses'),
    'academicsSavedResourceRequestSearchCategoryFilterUsesToday',
      public.daily_stat(
        'academics_saved_resource_request_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_resource_request_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_resource_request_search_category_filter_stats()
  to authenticated;
