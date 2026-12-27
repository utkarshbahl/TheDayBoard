-- Clubs saved diary searches
-- (v727 BIG) + Mess saved group-meal
-- search status filter (v727 SMALL).
-- Saved diary searches: a signed-in
-- person keeps their own searches
-- only (a keyword plus an optional
-- central club); the line naming only
-- their own club diary entries (club,
-- date and role only; keyword matches
-- note, role or club, and the note
-- itself is never in the payload) is
-- worked out on open on the server
-- for the owner only. No aggregate
-- counts, nothing about a match is
-- stored and no alerts are sent.
-- Status filter: plain All plus each
-- status present in your own saved
-- group-meal searches (any-status
-- only under All), central order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which status. Lifetime
-- counters only grow. Bounds mirror
-- CLUBS.savedDiarySearches, CLUBS
-- .items and MESS_MENU.groupMealPlan
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_diary_searches_enabled',
    'true'),
  ('mess_saved_group_meal_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_diary_searches_added', 0),
  ('clubs_saved_diary_searches_edited', 0),
  ('clubs_saved_diary_searches_deleted', 0),
  ('clubs_saved_diary_searches_views', 0),
  ('mess_saved_group_meal_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.clubs_saved_diary_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  club_slug text not null default ''
    check (club_slug = ''
      or (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
          and char_length(club_slug)
            between 1 and 60)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  clubs_saved_diary_searches_user_idx
  on public.clubs_saved_diary_searches
  (user_id, created_at desc);

alter table
  public.clubs_saved_diary_searches
  enable row level security;
revoke all on
  public.clubs_saved_diary_searches
  from public, anon;
revoke all on
  public.clubs_saved_diary_searches
  from authenticated;
grant select on
  public.clubs_saved_diary_searches
  to authenticated;
drop policy if exists
  "Own clubs saved diary searches only"
  on public.clubs_saved_diary_searches;
create policy
  "Own clubs saved diary searches only"
  on public.clubs_saved_diary_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'clubs_saved_diary_searches')
  then
    alter publication supabase_realtime add table
      public.clubs_saved_diary_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_diary_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'clubs_saved_diary_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_diary_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_saved_diary_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_diary_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_diary_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- your own club diary entries, club,
-- date and role only; the note is
-- matched on but never in the payload.
-- None while off or while the club
-- diary is off.
create or replace function
  public.my_clubs_saved_diary_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .clubs_saved_diary_searches_enabled();
  v_parent boolean := public
    .clubs_saved_diary_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_diary_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_diary_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'clubSlug', e.club_slug,
                  'date', to_char(e.entry_date,
                    'YYYY-MM-DD'),
                  'role', e.role)
                order by e.entry_date desc,
                  e.created_at desc, e.id)
              from public.club_diary_entries e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.club_slug = ''
                  or e.club_slug = s.club_slug)
                and (lower(e.note) like
                      '%' || k.kw || '%'
                  or lower(coalesce(e.role, ''))
                      like '%' || k.kw || '%'
                  or replace(e.club_slug, '-', ' ')
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_diary_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_diary_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_diary_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Club is a central club slug (or
-- empty for any club).
create or replace function
  public.save_clubs_saved_diary_search(
    p_id uuid,
    p_keyword text,
    p_club_slug text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_club text := lower(btrim(coalesce(p_club_slug, '')));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_saved_diary_searches_enabled()
      or not public
        .clubs_saved_diary_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or (v_club <> ''
          and (v_club !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
               or char_length(v_club) > 60)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.clubs_saved_diary_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.clubs_saved_diary_searches (
        user_id, keyword, club_slug)
    values (v_me, v_keyword, v_club)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_diary_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_diary_searches_added');
  else
    update public.clubs_saved_diary_searches
    set keyword = v_keyword,
        club_slug = v_club,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_diary_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_diary_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_diary_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_diary_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_diary_search(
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
    public.clubs_saved_diary_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_diary_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_diary_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_diary_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_diary_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_diary_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedDiarySearchesNow',
      (select count(*)
        from public.clubs_saved_diary_searches),
    'clubsSavedDiarySearchPeopleNow',
      (select count(distinct user_id)
        from public.clubs_saved_diary_searches),
    'clubsSavedDiarySearchesAdded',
      public.lifetime_stat(
        'clubs_saved_diary_searches_added'),
    'clubsSavedDiarySearchesAddedToday',
      public.daily_stat(
        'clubs_saved_diary_searches_added'),
    'clubsSavedDiarySearchesEdited',
      public.lifetime_stat(
        'clubs_saved_diary_searches_edited'),
    'clubsSavedDiarySearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_diary_searches_deleted'),
    'clubsSavedDiarySearchViews',
      public.lifetime_stat(
        'clubs_saved_diary_searches_views'),
    'clubsSavedDiarySearchViewsToday',
      public.daily_stat(
        'clubs_saved_diary_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_diary_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_diary_search_stats()
  to authenticated;

create or replace function
  public
    .mess_saved_group_meal_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .mess_saved_group_meal_searches_enabled()
    and public
      .mess_saved_group_meal_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'mess_saved_group_meal_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .mess_saved_group_meal_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Saved group-meal searches read gains
-- the status filter toggle state (v727
-- SMALL); otherwise the v726 read is
-- unchanged.
create or replace function
  public.my_mess_saved_group_meal_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .mess_saved_group_meal_searches_enabled();
  v_parent boolean := public
    .mess_saved_group_meal_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'mess_saved_group_meal_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_group_meal_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .mess_saved_group_meal_searches_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'meal', t.meal,
                  'date', to_char(t.plan_date,
                    'YYYY-MM-DD'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.plan_date, t.meal,
                  t.created_at, t.id)
              from public.mess_group_meal_plans t
              cross join lateral (select case
                when t.cancelled_at is not null
                  then 'cancelled'
                when t.plan_date <
                    (now() at time zone
                      'Asia/Kolkata')::date
                  then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public.mess_group_meal_members mine
                    where mine.plan_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.meal) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_group_meal_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_group_meal_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_group_meal_searches(boolean)
  to authenticated;


create or replace function
  public
    .record_mess_saved_group_meal_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .mess_saved_group_meal_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_group_meal_search_status_filter_uses');
  perform public.bump_daily_stat(
    'mess_saved_group_meal_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_mess_saved_group_meal_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_mess_saved_group_meal_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_mess_saved_group_meal_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedGroupMealSearchStatusFilterUses',
      public.lifetime_stat(
        'mess_saved_group_meal_search_status_filter_uses'),
    'messSavedGroupMealSearchStatusFilterUsesToday',
      public.daily_stat(
        'mess_saved_group_meal_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_mess_saved_group_meal_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_mess_saved_group_meal_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
