-- Coding saved revision searches (v676 BIG)
-- + Academics saved formula search subject
-- filter (v676 SMALL). Saved revision searches:
-- a signed-in person keeps their own searches
-- only (a keyword plus an optional topic from
-- the central DSA topic list and an optional
-- status and confidence from the revision
-- queue's own central lists); the line naming
-- their own revision queue entries that match
-- (keyword in title or topic) is worked out on
-- open on the server from their own queue only
-- -- title, topic, status, due date and done
-- date, never the link -- nothing about a
-- match is stored and no alerts are sent.
-- Subject filter: plain All plus each subject
-- present in your own saved formula searches
-- (any-subject searches only under All), in
-- alphabetical order (subjects are your own
-- words, so there is no central list),
-- composing with the own-search text. Only a
-- count of uses is recorded, never which
-- subject. Lifetime counters only grow. Bounds
-- mirror CODING.revisionQueue.savedSearches
-- and ACADEMICS.savedFormulaSearches
-- .subjectFilter.

insert into public.site_settings (key, value) values
  ('coding_saved_revision_searches_enabled',
    'true'),
  ('academics_saved_formula_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_saved_revision_searches_added', 0),
  ('coding_saved_revision_searches_edited', 0),
  ('coding_saved_revision_searches_deleted', 0),
  ('coding_saved_revision_searches_views', 0),
  ('academics_saved_formula_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_saved_revision_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  topic text not null default ''
    check (topic in ('', 'Arrays', 'Strings',
      'Linked List', 'Stack', 'Queue', 'Hashing',
      'Binary Search', 'Two Pointers',
      'Sliding Window', 'Recursion', 'Sorting',
      'Trees', 'Binary Search Tree', 'Heap',
      'Graph', 'Dynamic Programming', 'Greedy',
      'Backtracking', 'Bit Manipulation', 'Math')),
  status text not null default ''
    check (status in ('', 'due', 'done')),
  confidence text not null default ''
    check (confidence in ('', 'shaky', 'okay',
      'confident')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_saved_revision_searches_user_idx
  on public.coding_saved_revision_searches
  (user_id, created_at desc);

alter table public.coding_saved_revision_searches
  enable row level security;
revoke all on public.coding_saved_revision_searches
  from public, anon;
revoke all on public.coding_saved_revision_searches
  from authenticated;
grant select on public.coding_saved_revision_searches
  to authenticated;
drop policy if exists
  "Own coding saved revision searches only"
  on public.coding_saved_revision_searches;
create policy
  "Own coding saved revision searches only"
  on public.coding_saved_revision_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_saved_revision_searches')
  then
    alter publication supabase_realtime add table
      public.coding_saved_revision_searches;
  end if;
end $$;

create or replace function
  public.coding_saved_revision_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'coding_saved_revision_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_saved_revision_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_saved_revision_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_revision_queue_enabled();
$$;
revoke all on function
  public.coding_saved_revision_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- revision queue entries, by title and topic;
-- never the link. None while off or while the
-- queue is off.
create or replace function
  public.my_coding_saved_revision_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_saved_revision_searches_enabled();
  v_parent boolean := public
    .coding_saved_revision_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_revision_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_revision_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'status', s.status,
          'confidence', s.confidence,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', q.title,
                  'topic', q.topic,
                  'status', q.status,
                  'dueDate', q.due_date,
                  'doneOn', q.done_on)
                order by q.status = 'done',
                  q.due_date, q.title)
              from public.coding_revision_queue_items q
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where q.user_id = v_me
                and (s.topic = '' or q.topic = s.topic)
                and (s.status = ''
                  or q.status = s.status)
                and (s.confidence = ''
                  or q.confidence = s.confidence)
                and (
                  lower(q.title) like
                    '%' || k.kw || '%'
                  or lower(q.topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_revision_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_revision_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_revision_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Topic,
-- status and confidence must come from the
-- central lists (or be empty for any).
create or replace function
  public.save_coding_saved_revision_search(
    p_id uuid,
    p_keyword text,
    p_topic text,
    p_status text,
    p_confidence text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_confidence text :=
    btrim(coalesce(p_confidence, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .coding_saved_revision_searches_enabled()
      or not public
        .coding_saved_revision_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_topic not in ('', 'Arrays', 'Strings',
        'Linked List', 'Stack', 'Queue', 'Hashing',
        'Binary Search', 'Two Pointers',
        'Sliding Window', 'Recursion', 'Sorting',
        'Trees', 'Binary Search Tree', 'Heap',
        'Graph', 'Dynamic Programming', 'Greedy',
        'Backtracking', 'Bit Manipulation', 'Math')
      or v_status not in ('', 'due', 'done')
      or v_confidence not in ('', 'shaky', 'okay',
        'confident') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_saved_revision_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.coding_saved_revision_searches (
        user_id, keyword, topic, status, confidence)
    values (v_me, v_keyword, v_topic, v_status,
      v_confidence)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_saved_revision_searches_added');
    perform public.bump_daily_stat(
      'coding_saved_revision_searches_added');
  else
    update public.coding_saved_revision_searches
    set keyword = v_keyword,
        topic = v_topic,
        status = v_status,
        confidence = v_confidence,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_saved_revision_searches_edited');
    perform public.bump_daily_stat(
      'coding_saved_revision_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_saved_revision_search(
    uuid, text, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_saved_revision_search(
    uuid, text, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_saved_revision_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_saved_revision_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_revision_searches_deleted');
  perform public.bump_daily_stat(
    'coding_saved_revision_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_saved_revision_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_saved_revision_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_saved_revision_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedRevisionSearchesNow',
      (select count(*)
        from public.coding_saved_revision_searches),
    'codingSavedRevisionSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_saved_revision_searches),
    'codingSavedRevisionSearchesAdded',
      public.lifetime_stat(
        'coding_saved_revision_searches_added'),
    'codingSavedRevisionSearchesAddedToday',
      public.daily_stat(
        'coding_saved_revision_searches_added'),
    'codingSavedRevisionSearchesEdited',
      public.lifetime_stat(
        'coding_saved_revision_searches_edited'),
    'codingSavedRevisionSearchesDeleted',
      public.lifetime_stat(
        'coding_saved_revision_searches_deleted'),
    'codingSavedRevisionSearchViews',
      public.lifetime_stat(
        'coding_saved_revision_searches_views'),
    'codingSavedRevisionSearchViewsToday',
      public.daily_stat(
        'coding_saved_revision_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_saved_revision_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_revision_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_formula_search_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_formula_searches_enabled()
    and public
      .academics_saved_formula_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_formula_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_formula_search_subject_filter_enabled()
  from public, anon, authenticated;

-- Academics saved formula searches read gains
-- the subject filter toggle state (v676 SMALL);
-- otherwise the v675 read is unchanged.
create or replace function
  public.my_academics_saved_formula_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_formula_searches_enabled();
  v_parent boolean := public
    .academics_saved_formula_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_formula_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_formula_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjectFilterEnabled', public
      .academics_saved_formula_search_subject_filter_enabled(),
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(f.subject) as subject
              from public.academics_formula_sheets f
              where f.user_id = v_me
                and btrim(f.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', f.title,
                  'subject', f.subject,
                  'unitTopic', f.unit_topic)
                order by f.title, f.subject)
              from public.academics_formula_sheets f
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where f.user_id = v_me
                and (s.subject = ''
                  or btrim(f.subject) = s.subject)
                and (
                  lower(f.title) like
                    '%' || k.kw || '%'
                  or lower(f.subject) like
                    '%' || k.kw || '%'
                  or lower(f.unit_topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_formula_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_formula_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_formula_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_formula_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_formula_search_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_formula_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_formula_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_formula_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_formula_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_formula_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedFormulaSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_formula_search_subject_filter_uses'),
    'academicsSavedFormulaSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_formula_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_formula_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_formula_search_subject_filter_stats()
  to authenticated;
