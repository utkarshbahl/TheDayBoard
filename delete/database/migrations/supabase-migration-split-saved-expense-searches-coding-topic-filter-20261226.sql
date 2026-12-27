-- Split saved expense searches (v637 BIG) +
-- Coding saved problem search topic filter
-- (v637 SMALL).
-- Saved expense searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- an optional central category); the line naming
-- their own expenses that match is worked out on
-- open from their own expenses, nothing about a
-- match is stored and no alerts are sent.
-- Topic filter: plain All plus each central topic
-- present in your own saved problem searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which topic.
-- Lifetime counters only grow. Bounds mirror
-- SPLIT.savedSearches (categories
-- SPLIT.budgets.categories) and
-- CODING.problemLog.savedSearches.topicFilter.

insert into public.site_settings (key, value) values
  ('split_saved_expense_searches_enabled', 'true'),
  ('coding_saved_problem_searches_topic_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_expense_searches_added', 0),
  ('split_saved_expense_searches_edited', 0),
  ('split_saved_expense_searches_deleted', 0),
  ('split_saved_expense_searches_views', 0),
  ('coding_saved_problem_search_topic_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_expense_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  category text not null default ''
    check (category in ('', 'Food', 'Travel',
      'Groceries', 'Entertainment', 'Shopping',
      'Bills', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_expense_searches_user_idx
  on public.split_saved_expense_searches
  (user_id, created_at desc);

alter table public.split_saved_expense_searches
  enable row level security;
revoke all on public.split_saved_expense_searches
  from public, anon;
revoke all on public.split_saved_expense_searches
  from authenticated;
grant select on public.split_saved_expense_searches
  to authenticated;
drop policy if exists "Own split saved expense searches only"
  on public.split_saved_expense_searches;
create policy "Own split saved expense searches only"
  on public.split_saved_expense_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_expense_searches') then
    alter publication supabase_realtime
      add table public.split_saved_expense_searches;
  end if;
end $$;

create or replace function
  public.split_saved_expense_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_saved_expense_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_expense_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_split_saved_expense_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_expense_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'split_saved_expense_searches_views');
    perform public.bump_daily_stat(
      'split_saved_expense_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_expense_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_expense_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_expense_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_split_saved_expense_search(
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
  if not public.split_saved_expense_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'Food', 'Travel',
        'Groceries', 'Entertainment', 'Shopping',
        'Bills', 'Other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_expense_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_saved_expense_searches (
      user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_expense_searches_added');
    perform public.bump_daily_stat(
      'split_saved_expense_searches_added');
  else
    update public.split_saved_expense_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_expense_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_expense_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_expense_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_expense_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_expense_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_expense_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_expense_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_expense_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_expense_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_expense_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_expense_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedExpenseSearchesNow', (select count(*)
      from public.split_saved_expense_searches),
    'splitSavedExpenseSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_expense_searches),
    'splitSavedExpenseSearchesAdded',
      public.lifetime_stat(
        'split_saved_expense_searches_added'),
    'splitSavedExpenseSearchesAddedToday',
      public.daily_stat(
        'split_saved_expense_searches_added'),
    'splitSavedExpenseSearchesEdited',
      public.lifetime_stat(
        'split_saved_expense_searches_edited'),
    'splitSavedExpenseSearchesDeleted',
      public.lifetime_stat(
        'split_saved_expense_searches_deleted'),
    'splitSavedExpenseSearchViews',
      public.lifetime_stat(
        'split_saved_expense_searches_views'),
    'splitSavedExpenseSearchViewsToday',
      public.daily_stat(
        'split_saved_expense_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_expense_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_expense_search_stats()
  to authenticated;

-- Coding saved problem searches read gains the
-- topic filter toggle state (v637 SMALL);
-- otherwise the v636 read is unchanged.
create or replace function
  public.coding_saved_problem_search_topic_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_saved_problem_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_saved_problem_searches_topic_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_saved_problem_search_topic_filter_enabled()
  from public, anon, authenticated;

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
    'topicFilterEnabled', public
      .coding_saved_problem_search_topic_filter_enabled(),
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

-- Count a topic-filter use; never which topic.
create or replace function
  public.record_coding_saved_problem_search_topic_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_saved_problem_search_topic_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_problem_search_topic_filter_uses');
  perform public.bump_daily_stat(
    'coding_saved_problem_search_topic_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_saved_problem_search_topic_filter()
  from public, anon;
grant execute on function
  public.record_coding_saved_problem_search_topic_filter()
  to authenticated;

create or replace function
  public.admin_coding_saved_problem_search_topic_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedProblemSearchTopicFilterUses',
      public.lifetime_stat(
        'coding_saved_problem_search_topic_filter_uses'),
    'codingSavedProblemSearchTopicFilterUsesToday',
      public.daily_stat(
        'coding_saved_problem_search_topic_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_saved_problem_search_topic_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_problem_search_topic_filter_stats()
  to authenticated;
