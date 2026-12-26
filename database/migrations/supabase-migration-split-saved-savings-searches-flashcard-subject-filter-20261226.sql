-- Split saved savings searches (v658 BIG) +
-- Academics saved flashcard search subject
-- filter (v658 SMALL). Saved savings searches:
-- a signed-in person keeps their own searches
-- only (a keyword plus a scope: all my savings,
-- my personal savings goals, or my group savings
-- clubs); the line naming their own savings
-- goals and clubs that match is worked out on
-- open -- nothing about a match is stored and
-- no alerts are sent. Subject filter: plain All
-- plus each subject present in your own saved
-- flashcard searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never which subject. Lifetime
-- counters only grow. Bounds mirror
-- SPLIT.savingsSavedSearches and
-- ACADEMICS.flashcards.savedSearches.subjectFilter.

insert into public.site_settings (key, value) values
  ('split_saved_savings_searches_enabled',
    'true'),
  ('academics_saved_flashcard_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_savings_searches_added', 0),
  ('split_saved_savings_searches_edited', 0),
  ('split_saved_savings_searches_deleted', 0),
  ('split_saved_savings_searches_views', 0),
  ('academics_saved_flashcard_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_savings_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  scope text not null default 'all'
    check (scope in ('all', 'personal', 'group')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_savings_searches_user_idx
  on public.split_saved_savings_searches
  (user_id, created_at desc);

alter table public.split_saved_savings_searches
  enable row level security;
revoke all on public.split_saved_savings_searches
  from public, anon;
revoke all on public.split_saved_savings_searches
  from authenticated;
grant select on public.split_saved_savings_searches
  to authenticated;
drop policy if exists
  "Own split saved savings searches only"
  on public.split_saved_savings_searches;
create policy
  "Own split saved savings searches only"
  on public.split_saved_savings_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_savings_searches') then
    alter publication supabase_realtime
      add table public.split_saved_savings_searches;
  end if;
end $$;

create or replace function
  public.split_saved_savings_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'split_saved_savings_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_savings_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_goals_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_goals_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_goals_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off); goals are your own only and clubs
-- are only the ones you are a member of, each
-- shown only while its own feature is on.
create or replace function
  public.my_split_saved_savings_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .split_saved_savings_searches_enabled();
  v_goals boolean := public.split_goals_enabled();
  v_clubs boolean := public.split_savings_club_enabled();
  v_parent boolean := v_goals or v_clubs;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_savings_searches_views');
    perform public.bump_daily_stat(
      'split_saved_savings_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_savings_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'goals', case when v_enabled and v_goals
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', g.id,
            'title', g.title,
            'target', g.target,
            'saved', g.saved)
          order by g.created_at)
        from public.split_savings_goals g
        where g.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'clubs', case when v_enabled and v_clubs
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', t.id,
            'name', t.name,
            'goalAmount', t.goal_amount,
            'status', case when t.closed_at is not null
              then 'closed' else 'open' end,
            'savedTotal', coalesce((
              select sum(c.amount)
                from public.split_savings_club_contributions c
               where c.club_id = t.id), 0))
          order by t.created_at)
        from public.split_savings_clubs t
        where public.is_split_savings_club_member(
          t.id, v_me)),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_split_saved_savings_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_savings_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_split_saved_savings_search(
    p_id uuid,
    p_keyword text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_saved_savings_searches_enabled()
      or not (public.split_goals_enabled()
        or public.split_savings_club_enabled()) then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('all', 'personal', 'group') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_savings_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_saved_savings_searches (
      user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_savings_searches_added');
    perform public.bump_daily_stat(
      'split_saved_savings_searches_added');
  else
    update public.split_saved_savings_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_savings_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_savings_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_savings_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_savings_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_savings_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_savings_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_savings_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_savings_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_savings_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_savings_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_savings_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSavingsSearchesNow',
      (select count(*)
        from public.split_saved_savings_searches),
    'splitSavedSavingsSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_savings_searches),
    'splitSavedSavingsSearchesAdded',
      public.lifetime_stat(
        'split_saved_savings_searches_added'),
    'splitSavedSavingsSearchesAddedToday',
      public.daily_stat(
        'split_saved_savings_searches_added'),
    'splitSavedSavingsSearchesEdited',
      public.lifetime_stat(
        'split_saved_savings_searches_edited'),
    'splitSavedSavingsSearchesDeleted',
      public.lifetime_stat(
        'split_saved_savings_searches_deleted'),
    'splitSavedSavingsSearchViews',
      public.lifetime_stat(
        'split_saved_savings_searches_views'),
    'splitSavedSavingsSearchViewsToday',
      public.daily_stat(
        'split_saved_savings_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_savings_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_savings_search_stats()
  to authenticated;

-- Academics saved flashcard searches read gains
-- the subject filter toggle state (v658 SMALL);
-- otherwise the v657 read is unchanged.
create or replace function
  public.academics_saved_flashcard_search_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_flashcard_searches_enabled()
    and public.academics_flashcards_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_flashcard_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_flashcard_search_subject_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_academics_saved_flashcard_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_flashcard_searches_enabled();
  v_parent boolean :=
    public.academics_flashcards_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_flashcard_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_flashcard_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjectFilterEnabled', public
      .academics_saved_flashcard_search_subject_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_flashcard_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'cards', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'subject', c.subject,
            'front', c.front,
            'dueAt', c.due_at)
          order by c.created_at desc)
        from public.revision_flashcards c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_academics_saved_flashcard_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_flashcard_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_flashcard_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_flashcard_search_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_flashcard_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_flashcard_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_flashcard_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_flashcard_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_flashcard_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedFlashcardSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_flashcard_search_subject_filter_uses'),
    'academicsSavedFlashcardSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_flashcard_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_flashcard_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_flashcard_search_subject_filter_stats()
  to authenticated;
