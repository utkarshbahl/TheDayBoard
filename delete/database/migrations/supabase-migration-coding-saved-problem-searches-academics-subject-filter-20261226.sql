-- Coding saved problem searches (v636 BIG) +
-- Academics saved resource search subject filter
-- (v636 SMALL).
-- Saved problem searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- an optional central DSA topic and an optional
-- central platform); the line naming their own
-- logged problems that match is worked out on
-- open from their problem log, nothing about a
-- match is stored and no alerts are sent.
-- Subject filter: plain All plus each subject
-- present in your own saved resource searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which
-- subject. Lifetime counters only grow. Bounds
-- mirror CODING.problemLog.savedSearches (topics
-- CODING.topics.list, platforms
-- CODING.problemLog.platforms) and
-- ACADEMICS.resources.savedSearches.subjectFilter.

insert into public.site_settings (key, value) values
  ('coding_saved_problem_searches_enabled', 'true'),
  ('academics_saved_resource_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_saved_problem_searches_added', 0),
  ('coding_saved_problem_searches_edited', 0),
  ('coding_saved_problem_searches_deleted', 0),
  ('coding_saved_problem_searches_views', 0),
  ('academics_saved_resource_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_saved_problem_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  topic text not null default ''
    check (topic in ('', 'Arrays', 'Strings',
      'Linked List', 'Stack', 'Queue', 'Hashing',
      'Binary Search', 'Two Pointers',
      'Sliding Window', 'Recursion', 'Sorting',
      'Trees', 'Binary Search Tree', 'Heap',
      'Graph', 'Dynamic Programming', 'Greedy',
      'Backtracking', 'Bit Manipulation', 'Math')),
  platform text not null default ''
    check (platform in ('', 'Codeforces',
      'LeetCode', 'CodeChef', 'HackerRank',
      'AtCoder', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_saved_problem_searches_user_idx
  on public.coding_saved_problem_searches
  (user_id, created_at desc);

alter table public.coding_saved_problem_searches
  enable row level security;
revoke all on public.coding_saved_problem_searches
  from public, anon;
revoke all on public.coding_saved_problem_searches
  from authenticated;
grant select on public.coding_saved_problem_searches
  to authenticated;
drop policy if exists "Own coding saved problem searches only"
  on public.coding_saved_problem_searches;
create policy "Own coding saved problem searches only"
  on public.coding_saved_problem_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_saved_problem_searches') then
    alter publication supabase_realtime
      add table public.coding_saved_problem_searches;
  end if;
end $$;

create or replace function
  public.coding_saved_problem_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('coding_problem_log_enabled',
      'coding_saved_problem_searches_enabled')
      and value = 'false');
$$;
revoke all on function
  public.coding_saved_problem_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_coding_saved_problem_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_saved_problem_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'coding_saved_problem_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_problem_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'platform', s.platform,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_problem_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_problem_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_problem_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_coding_saved_problem_search(
    p_id uuid,
    p_keyword text,
    p_topic text,
    p_platform text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_platform text := btrim(coalesce(p_platform, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_saved_problem_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_topic not in ('', 'Arrays', 'Strings',
        'Linked List', 'Stack', 'Queue', 'Hashing',
        'Binary Search', 'Two Pointers',
        'Sliding Window', 'Recursion', 'Sorting',
        'Trees', 'Binary Search Tree', 'Heap',
        'Graph', 'Dynamic Programming', 'Greedy',
        'Backtracking', 'Bit Manipulation', 'Math')
      or v_platform not in ('', 'Codeforces',
        'LeetCode', 'CodeChef', 'HackerRank',
        'AtCoder', 'Other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_saved_problem_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_saved_problem_searches (
      user_id, keyword, topic, platform)
    values (v_me, v_keyword, v_topic, v_platform)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_saved_problem_searches_added');
    perform public.bump_daily_stat(
      'coding_saved_problem_searches_added');
  else
    update public.coding_saved_problem_searches
    set keyword = v_keyword,
        topic = v_topic,
        platform = v_platform,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_saved_problem_searches_edited');
    perform public.bump_daily_stat(
      'coding_saved_problem_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_saved_problem_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_saved_problem_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_saved_problem_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_saved_problem_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_problem_searches_deleted');
  perform public.bump_daily_stat(
    'coding_saved_problem_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_saved_problem_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_saved_problem_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_saved_problem_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedProblemSearchesNow', (select count(*)
      from public.coding_saved_problem_searches),
    'codingSavedProblemSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_saved_problem_searches),
    'codingSavedProblemSearchesAdded',
      public.lifetime_stat(
        'coding_saved_problem_searches_added'),
    'codingSavedProblemSearchesAddedToday',
      public.daily_stat(
        'coding_saved_problem_searches_added'),
    'codingSavedProblemSearchesEdited',
      public.lifetime_stat(
        'coding_saved_problem_searches_edited'),
    'codingSavedProblemSearchesDeleted',
      public.lifetime_stat(
        'coding_saved_problem_searches_deleted'),
    'codingSavedProblemSearchViews',
      public.lifetime_stat(
        'coding_saved_problem_searches_views'),
    'codingSavedProblemSearchViewsToday',
      public.daily_stat(
        'coding_saved_problem_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_saved_problem_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_problem_search_stats()
  to authenticated;

-- Academics saved resource searches read gains
-- the subject filter toggle state (v636 SMALL);
-- otherwise the v635 read is unchanged.
create or replace function
  public.academics_saved_resource_searches_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_resource_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_resource_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_resource_searches_subject_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_academics_saved_resource_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_resource_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'academics_saved_resource_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_resource_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'subjectFilterEnabled', public
      .academics_saved_resource_searches_subject_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_resource_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_resource_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_resource_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_resource_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_resource_searches_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_resource_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_resource_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_resource_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_resource_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_resource_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedResourceSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_resource_search_subject_filter_uses'),
    'academicsSavedResourceSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_resource_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_resource_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_resource_search_subject_filter_stats()
  to authenticated;
