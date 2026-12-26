-- Coding saved snippet searches (v664 BIG)
-- + Academics saved timetable search day filter
-- (v664 SMALL). Saved snippet searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional language and topic
-- from the central lists the snippet vault
-- uses); the line naming their own snippets
-- that match (keyword in the title or topic,
-- never code) is worked out on open from those
-- snippets, nothing about a match is stored and
-- no alerts are sent. Day filter: plain All
-- plus each central day present in your own
-- saved timetable searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never which day. Lifetime counters
-- only grow. Bounds mirror
-- CODING.snippetVault.savedSearches (languages
-- central in CODING.codeReview.languages,
-- topics in CODING.topics.list) and
-- ACADEMICS.timetable.savedSearches.dayFilter.

insert into public.site_settings (key, value) values
  ('coding_saved_snippet_searches_enabled', 'true'),
  ('academics_saved_timetable_searches_day_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_saved_snippet_searches_added', 0),
  ('coding_saved_snippet_searches_edited', 0),
  ('coding_saved_snippet_searches_deleted', 0),
  ('coding_saved_snippet_searches_views', 0),
  ('academics_saved_timetable_search_day_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_saved_snippet_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  language text not null default ''
    check (language in ('', 'cpp', 'c', 'java',
      'python', 'javascript', 'typescript', 'go',
      'rust', 'kotlin', 'swift', 'other')),
  topic text not null default ''
    check (topic in ('', 'Arrays', 'Strings',
      'Linked List', 'Stack', 'Queue', 'Hashing',
      'Binary Search', 'Two Pointers',
      'Sliding Window', 'Recursion', 'Sorting',
      'Trees', 'Binary Search Tree', 'Heap',
      'Graph', 'Dynamic Programming', 'Greedy',
      'Backtracking', 'Bit Manipulation', 'Math')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_saved_snippet_searches_user_idx
  on public.coding_saved_snippet_searches
  (user_id, created_at desc);

alter table public.coding_saved_snippet_searches
  enable row level security;
revoke all on public.coding_saved_snippet_searches
  from public, anon;
revoke all on public.coding_saved_snippet_searches
  from authenticated;
grant select on public.coding_saved_snippet_searches
  to authenticated;
drop policy if exists
  "Own coding saved snippet searches only"
  on public.coding_saved_snippet_searches;
create policy
  "Own coding saved snippet searches only"
  on public.coding_saved_snippet_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_saved_snippet_searches')
  then
    alter publication supabase_realtime add table
      public.coding_saved_snippet_searches;
  end if;
end $$;

create or replace function
  public.coding_saved_snippet_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_saved_snippet_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_saved_snippet_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_saved_snippet_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_snippet_vault_enabled();
$$;
revoke all on function
  public.coding_saved_snippet_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Snippets are only the caller's
-- own title/language/topic (never code); none
-- while off.
create or replace function
  public.my_coding_saved_snippet_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_saved_snippet_searches_enabled();
  v_parent boolean :=
    public.coding_saved_snippet_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_snippet_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_snippet_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'language', s.language,
          'topic', s.topic,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_snippet_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'snippets', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'title', c.title,
            'language', c.language,
            'topic', c.topic)
          order by c.created_at desc, c.title)
        from public.coding_snippets c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_coding_saved_snippet_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_snippet_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_coding_saved_snippet_search(
    p_id uuid,
    p_keyword text,
    p_language text,
    p_topic text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_language text := btrim(coalesce(p_language, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_saved_snippet_searches_enabled()
      or not public
        .coding_saved_snippet_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_language not in ('', 'cpp', 'c', 'java',
        'python', 'javascript', 'typescript', 'go',
        'rust', 'kotlin', 'swift', 'other')
      or v_topic not in ('', 'Arrays', 'Strings',
        'Linked List', 'Stack', 'Queue', 'Hashing',
        'Binary Search', 'Two Pointers',
        'Sliding Window', 'Recursion', 'Sorting',
        'Trees', 'Binary Search Tree', 'Heap',
        'Graph', 'Dynamic Programming', 'Greedy',
        'Backtracking', 'Bit Manipulation', 'Math') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_saved_snippet_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_saved_snippet_searches (
      user_id, keyword, language, topic)
    values (v_me, v_keyword, v_language, v_topic)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_saved_snippet_searches_added');
    perform public.bump_daily_stat(
      'coding_saved_snippet_searches_added');
  else
    update public.coding_saved_snippet_searches
    set keyword = v_keyword,
        language = v_language,
        topic = v_topic,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_saved_snippet_searches_edited');
    perform public.bump_daily_stat(
      'coding_saved_snippet_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_saved_snippet_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_saved_snippet_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_saved_snippet_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_saved_snippet_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_snippet_searches_deleted');
  perform public.bump_daily_stat(
    'coding_saved_snippet_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_saved_snippet_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_saved_snippet_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_saved_snippet_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedSnippetSearchesNow',
      (select count(*)
        from public.coding_saved_snippet_searches),
    'codingSavedSnippetSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_saved_snippet_searches),
    'codingSavedSnippetSearchesAdded',
      public.lifetime_stat(
        'coding_saved_snippet_searches_added'),
    'codingSavedSnippetSearchesAddedToday',
      public.daily_stat(
        'coding_saved_snippet_searches_added'),
    'codingSavedSnippetSearchesEdited',
      public.lifetime_stat(
        'coding_saved_snippet_searches_edited'),
    'codingSavedSnippetSearchesDeleted',
      public.lifetime_stat(
        'coding_saved_snippet_searches_deleted'),
    'codingSavedSnippetSearchViews',
      public.lifetime_stat(
        'coding_saved_snippet_searches_views'),
    'codingSavedSnippetSearchViewsToday',
      public.daily_stat(
        'coding_saved_snippet_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_saved_snippet_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_snippet_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_timetable_search_day_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_timetable_searches_enabled()
    and public
      .academics_saved_timetable_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_timetable_searches_day_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_timetable_search_day_filter_enabled()
  from public, anon, authenticated;

-- Academics saved timetable searches read gains
-- the day filter toggle state (v664 SMALL);
-- otherwise the v663 read is unchanged.
create or replace function
  public.my_academics_saved_timetable_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_timetable_searches_enabled();
  v_parent boolean :=
    public.academics_saved_timetable_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_timetable_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_timetable_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'dayFilterEnabled', public
      .academics_saved_timetable_search_day_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'weekday', s.weekday,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_timetable_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'classes', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'subject', c.subject,
            'weekday', c.weekday,
            'startsAt', to_char(c.starts_at, 'HH24:MI'),
            'endsAt', case when c.ends_at is null
              then null
              else to_char(c.ends_at, 'HH24:MI') end,
            'room', c.room)
          order by c.weekday, c.starts_at, c.created_at)
        from public.personal_timetable_classes c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_academics_saved_timetable_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_timetable_searches(boolean)
  to authenticated;

-- Count a day-filter use; never which day.
create or replace function
  public.record_academics_saved_timetable_search_day_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_timetable_search_day_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_timetable_search_day_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_timetable_search_day_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_timetable_search_day_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_timetable_search_day_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_timetable_search_day_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedTimetableSearchDayFilterUses',
      public.lifetime_stat(
        'academics_saved_timetable_search_day_filter_uses'),
    'academicsSavedTimetableSearchDayFilterUsesToday',
      public.daily_stat(
        'academics_saved_timetable_search_day_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_timetable_search_day_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_timetable_search_day_filter_stats()
  to authenticated;
