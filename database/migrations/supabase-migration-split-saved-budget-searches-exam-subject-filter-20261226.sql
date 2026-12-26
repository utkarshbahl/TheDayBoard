-- Split saved budget searches (v654 BIG) +
-- Academics saved exam search subject filter
-- (v654 SMALL). Saved budget searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus an optional central
-- category); the line naming matching own
-- monthly budgets is worked out on open from
-- their own budgets -- nothing about a match
-- is stored and no alerts are sent. Subject
-- filter: plain All plus each subject present
-- in your own saved exam searches, composing
-- with the own-search text; only a count of
-- uses is recorded, never which subject.
-- Lifetime counters only grow. Bounds mirror
-- SPLIT.budgetSavedSearches and
-- ACADEMICS.examPlanner.savedSearches
-- .subjectFilter.

insert into public.site_settings (key, value) values
  ('split_saved_budget_searches_enabled', 'true'),
  ('academics_saved_exam_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_budget_searches_added', 0),
  ('split_saved_budget_searches_edited', 0),
  ('split_saved_budget_searches_deleted', 0),
  ('split_saved_budget_searches_views', 0),
  ('academics_saved_exam_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_budget_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'Food', 'Travel',
      'Groceries', 'Entertainment', 'Shopping',
      'Bills', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_budget_searches_user_idx
  on public.split_saved_budget_searches
  (user_id, created_at desc);

alter table public.split_saved_budget_searches
  enable row level security;
revoke all on public.split_saved_budget_searches
  from public, anon;
revoke all on public.split_saved_budget_searches
  from authenticated;
grant select on public.split_saved_budget_searches
  to authenticated;
drop policy if exists
  "Own split saved budget searches only"
  on public.split_saved_budget_searches;
create policy
  "Own split saved budget searches only"
  on public.split_saved_budget_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_budget_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_budget_searches;
  end if;
end $$;

create or replace function
  public.split_saved_budget_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_saved_budget_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_budget_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_budgets_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_budgets_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_budgets_enabled()
  from public, anon, authenticated;

-- Own saved searches and own budgets always (so
-- deleting works while off).
create or replace function
  public.my_split_saved_budget_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_budget_searches_enabled();
  v_parent boolean := public.split_budgets_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_budget_searches_views');
    perform public.bump_daily_stat(
      'split_saved_budget_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_budget_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'budgets', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'category', b.category,
            'amount', b.amount)
          order by b.category)
        from public.split_budgets b
        where b.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_split_saved_budget_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_budget_searches(boolean)
  to authenticated;

create or replace function
  public.save_split_saved_budget_search(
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
  if not public.split_saved_budget_searches_enabled()
      or not public.split_budgets_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_category not in ('', 'Food', 'Travel',
        'Groceries', 'Entertainment', 'Shopping',
        'Bills', 'Other')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_budget_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_saved_budget_searches (
      user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_budget_searches_added');
    perform public.bump_daily_stat(
      'split_saved_budget_searches_added');
  else
    update public.split_saved_budget_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_budget_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_budget_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_budget_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_budget_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_split_saved_budget_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_budget_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_budget_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_budget_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_budget_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_budget_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_budget_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedBudgetSearchesNow',
      (select count(*)
        from public.split_saved_budget_searches),
    'splitSavedBudgetSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_budget_searches),
    'splitSavedBudgetSearchesAdded',
      public.lifetime_stat(
        'split_saved_budget_searches_added'),
    'splitSavedBudgetSearchesAddedToday',
      public.daily_stat(
        'split_saved_budget_searches_added'),
    'splitSavedBudgetSearchesEdited',
      public.lifetime_stat(
        'split_saved_budget_searches_edited'),
    'splitSavedBudgetSearchesDeleted',
      public.lifetime_stat(
        'split_saved_budget_searches_deleted'),
    'splitSavedBudgetSearchViews',
      public.lifetime_stat(
        'split_saved_budget_searches_views'),
    'splitSavedBudgetSearchViewsToday',
      public.daily_stat(
        'split_saved_budget_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_budget_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_budget_search_stats()
  to authenticated;

-- Academics saved exam searches read gains the
-- subject filter toggle state (v654 SMALL);
-- otherwise the v653 read is unchanged.
create or replace function
  public.academics_saved_exam_search_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_exam_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_exam_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_exam_search_subject_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_academics_saved_exam_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_exam_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'academics_saved_exam_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_exam_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'subjectFilterEnabled', public
      .academics_saved_exam_search_subject_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_exam_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_exam_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_exam_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_exam_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_exam_search_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_exam_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_exam_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_exam_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_exam_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_exam_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedExamSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_exam_search_subject_filter_uses'),
    'academicsSavedExamSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_exam_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_exam_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_exam_search_subject_filter_stats()
  to authenticated;
