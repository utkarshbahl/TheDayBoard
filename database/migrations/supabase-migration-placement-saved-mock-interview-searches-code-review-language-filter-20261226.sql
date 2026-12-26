-- Placements saved mock-interview
-- searches (v696 BIG) + Coding saved
-- code-review search language filter
-- (v696 SMALL). Saved mock-interview
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional status from the
-- central mock list); the line naming
-- mock interviews they take part in
-- only (the other person as @username,
-- company/topic, date/time and status
-- exactly as the mock panel shows them;
-- keyword matches @username, company,
-- topic or status; a chosen status
-- restricts) is worked out on open on
-- the server for participant interviews
-- only. Private feedback, next steps,
-- focus and notes are never in the
-- payload. Nothing about a match is
-- stored and no alerts are sent.
-- Language filter: plain All plus each
-- central language present in your own
-- saved code-review searches
-- (any-language searches only under
-- All), central language order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which language. Lifetime
-- counters only grow. Bounds mirror
-- PLACEMENTS.mockInterview, PLACEMENTS
-- .mockInterview.savedSearches, CODING
-- .codeReview.savedSearches and CODING
-- .codeReview.savedSearches
-- .languageFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_mock_interview_searches_enabled',
    'true'),
  ('coding_saved_code_review_searches_language_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_mock_interview_searches_added', 0),
  ('placement_saved_mock_interview_searches_edited', 0),
  ('placement_saved_mock_interview_searches_deleted', 0),
  ('placement_saved_mock_interview_searches_views', 0),
  ('coding_saved_code_review_search_language_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_mock_interview_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'requested', 'accepted',
      'declined', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_mock_interview_searches_user_idx
  on public.placement_saved_mock_interview_searches
  (user_id, created_at desc);

alter table
  public.placement_saved_mock_interview_searches
  enable row level security;
revoke all on
  public.placement_saved_mock_interview_searches
  from public, anon;
revoke all on
  public.placement_saved_mock_interview_searches
  from authenticated;
grant select on
  public.placement_saved_mock_interview_searches
  to authenticated;
drop policy if exists
  "Own placement saved mock interview searches only"
  on public.placement_saved_mock_interview_searches;
create policy
  "Own placement saved mock interview searches only"
  on public.placement_saved_mock_interview_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_mock_interview_searches')
  then
    alter publication supabase_realtime add table
      public.placement_saved_mock_interview_searches;
  end if;
end $$;

create or replace function
  public.placement_saved_mock_interview_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'placements_saved_mock_interview_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placement_saved_mock_interview_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.placement_saved_mock_interview_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placement_mock_interview_enabled();
$$;
revoke all on function
  public.placement_saved_mock_interview_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are mock
-- interviews you take part in only,
-- exactly as the mock panel shows them:
-- the other person as @username,
-- company/topic, date/time and status.
-- Private feedback, next steps, focus
-- and notes are never in the payload.
-- None while off or while mock
-- interview is off.
create or replace function
  public.my_placement_saved_mock_interview_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placement_saved_mock_interview_searches_enabled();
  v_parent boolean := public
    .placement_saved_mock_interview_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_mock_interview_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_mock_interview_searches_views');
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
                  'partnerUsername', coalesce((
                    select p.username
                    from public.user_profiles p
                    where p.id = case
                      when i.requester_id = v_me
                        then i.invitee_id
                      else i.requester_id end), ''),
                  'company', i.company,
                  'topic', i.topic,
                  'preferredAt', i.preferred_at,
                  'status', i.status)
                order by i.created_at desc, i.id)
              from public.placement_mock_interviews i
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (i.requester_id = v_me
                  or i.invitee_id = v_me)
                and (s.status = ''
                  or i.status = s.status)
                and (lower(i.company) like
                      '%' || k.kw || '%'
                  or lower(i.topic) like
                      '%' || k.kw || '%'
                  or lower(coalesce((
                      select p.username
                      from public.user_profiles p
                      where p.id = case
                        when i.requester_id = v_me
                          then i.invitee_id
                        else i.requester_id end),
                      '')) like
                    '%' || k.kw || '%'
                  or lower(i.status) like
                      '%' || k.kw || '%'
                  or lower(case i.status
                       when 'requested'
                         then 'Waiting for reply'
                       when 'accepted'
                         then 'Accepted'
                       when 'declined'
                         then 'Declined'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       else i.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_mock_interview_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_mock_interview_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_mock_interview_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central mock value (or
-- empty for any).
create or replace function
  public.save_placement_saved_mock_interview_search(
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
        .placement_saved_mock_interview_searches_enabled()
      or not public
        .placement_saved_mock_interview_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'requested', 'accepted',
      'declined', 'completed', 'cancelled') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_mock_interview_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.placement_saved_mock_interview_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_mock_interview_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_mock_interview_searches_added');
  else
    update public.placement_saved_mock_interview_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_mock_interview_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_mock_interview_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_mock_interview_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_mock_interview_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_mock_interview_search(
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
    public.placement_saved_mock_interview_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_mock_interview_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_mock_interview_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_mock_interview_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_mock_interview_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_mock_interview_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedMockInterviewSearchesNow',
      (select count(*)
        from public.placement_saved_mock_interview_searches),
    'placementSavedMockInterviewSearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_mock_interview_searches),
    'placementSavedMockInterviewSearchesAdded',
      public.lifetime_stat(
        'placement_saved_mock_interview_searches_added'),
    'placementSavedMockInterviewSearchesAddedToday',
      public.daily_stat(
        'placement_saved_mock_interview_searches_added'),
    'placementSavedMockInterviewSearchesEdited',
      public.lifetime_stat(
        'placement_saved_mock_interview_searches_edited'),
    'placementSavedMockInterviewSearchesDeleted',
      public.lifetime_stat(
        'placement_saved_mock_interview_searches_deleted'),
    'placementSavedMockInterviewSearchViews',
      public.lifetime_stat(
        'placement_saved_mock_interview_searches_views'),
    'placementSavedMockInterviewSearchViewsToday',
      public.daily_stat(
        'placement_saved_mock_interview_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_mock_interview_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_mock_interview_search_stats()
  to authenticated;

create or replace function
  public.coding_saved_code_review_search_language_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_saved_code_review_searches_enabled()
    and public.coding_saved_code_review_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_saved_code_review_searches_language_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_saved_code_review_search_language_filter_enabled()
  from public, anon, authenticated;

-- Coding saved code-review searches read
-- gains the language filter toggle state
-- (v696 SMALL); otherwise the v695 read
-- is unchanged.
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
    'languageFilterEnabled', public
      .coding_saved_code_review_search_language_filter_enabled(),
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

-- Count a language-filter use; never
-- which language.
create or replace function
  public.record_coding_saved_code_review_search_language_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_saved_code_review_search_language_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_code_review_search_language_filter_uses');
  perform public.bump_daily_stat(
    'coding_saved_code_review_search_language_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_saved_code_review_search_language_filter()
  from public, anon;
grant execute on function
  public.record_coding_saved_code_review_search_language_filter()
  to authenticated;

create or replace function
  public.admin_coding_saved_code_review_search_language_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedCodeReviewSearchLanguageFilterUses',
      public.lifetime_stat(
        'coding_saved_code_review_search_language_filter_uses'),
    'codingSavedCodeReviewSearchLanguageFilterUsesToday',
      public.daily_stat(
        'coding_saved_code_review_search_language_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_saved_code_review_search_language_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_code_review_search_language_filter_stats()
  to authenticated;
