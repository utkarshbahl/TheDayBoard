-- Games saved play-club searches
-- (v722 BIG) + Coding saved
-- play-club search status filter
-- (v722 SMALL).
-- Saved play-club searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central play club status
-- wording Open/Closed and/or an
-- optional game in their own
-- words); the line naming only
-- play clubs they created or are
-- a member of (name, focus and
-- status only; keyword matches name,
-- focus or status; a chosen status
-- or game restricts) is worked out
-- on open on the server for the owner
-- only. Club code, other members,
-- weekly goal, play entries and board
-- are never matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored and
-- no alerts are sent.
-- Status filter: plain All plus each
-- status present in your own saved
-- play-club searches (any-status
-- only under All), central order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which status. Lifetime
-- counters only grow. Bounds mirror
-- GAMES.playClub.savedSearches,
-- GAMES.playClub.statusLabels
-- and GAMES.playClub
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('games_saved_play_club_searches_enabled',
    'true'),
  ('coding_saved_practice_club_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_play_club_searches_added', 0),
  ('games_saved_play_club_searches_edited', 0),
  ('games_saved_play_club_searches_deleted', 0),
  ('games_saved_play_club_searches_views', 0),
  ('coding_saved_practice_club_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_play_club_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed')),
  game text not null default ''
    check (char_length(btrim(game)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_play_club_searches_user_idx
  on public.games_saved_play_club_searches
  (user_id, created_at desc);

alter table
  public.games_saved_play_club_searches
  enable row level security;
revoke all on
  public.games_saved_play_club_searches
  from public, anon;
revoke all on
  public.games_saved_play_club_searches
  from authenticated;
grant select on
  public.games_saved_play_club_searches
  to authenticated;
drop policy if exists
  "Own games saved play club searches only"
  on public.games_saved_play_club_searches;
create policy
  "Own games saved play club searches only"
  on public.games_saved_play_club_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_play_club_searches')
  then
    alter publication supabase_realtime add table
      public.games_saved_play_club_searches;
  end if;
end $$;

create or replace function
  public.games_saved_play_club_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'games_saved_play_club_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_play_club_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .games_saved_play_club_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_play_club_enabled();
$$;
revoke all on function
  public
    .games_saved_play_club_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- play clubs you created or are
-- a member of, name and status only.
-- Club code, other members, weekly goal,
-- play entries and board are never
-- matched on and never in the payload.
-- None while off or while play
-- club is off. Status: closed, else
-- open, as my_games_play_clubs.
create or replace function
  public.my_games_saved_play_club_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .games_saved_play_club_searches_enabled();
  v_parent boolean := public
    .games_saved_play_club_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_play_club_searches_views');
    perform public.bump_daily_stat(
      'games_saved_play_club_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'game', s.game,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'focus', t.focus,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.games_play_clubs t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.game)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as top) sj
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .games_play_club_members mine
                    where mine.club_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (s.game = ''
                  or lower(t.focus) like
                    '%' || sj.top || '%')
                and (lower(t.name) like
                      '%' || k.kw || '%'
                  or lower(t.focus) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_play_club_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_play_club_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_play_club_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central play club
-- status (or empty for any status).
create or replace function
  public.save_games_saved_play_club_search(
    p_id uuid,
    p_keyword text,
    p_status text,
    p_game text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_game text := btrim(coalesce(p_game, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .games_saved_play_club_searches_enabled()
      or not public
        .games_saved_play_club_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_game) > 80
      or v_status not in ('', 'open', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_play_club_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.games_saved_play_club_searches (
        user_id, keyword, status, game)
    values (v_me, v_keyword, v_status, v_game)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_play_club_searches_added');
    perform public.bump_daily_stat(
      'games_saved_play_club_searches_added');
  else
    update public.games_saved_play_club_searches
    set keyword = v_keyword,
        status = v_status,
        game = v_game,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_play_club_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_play_club_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_play_club_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_games_saved_play_club_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_play_club_search(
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
    public.games_saved_play_club_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_play_club_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_play_club_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_play_club_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_play_club_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_play_club_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedPlayClubSearchesNow',
      (select count(*)
        from public.games_saved_play_club_searches),
    'gamesSavedPlayClubSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_play_club_searches),
    'gamesSavedPlayClubSearchesAdded',
      public.lifetime_stat(
        'games_saved_play_club_searches_added'),
    'gamesSavedPlayClubSearchesAddedToday',
      public.daily_stat(
        'games_saved_play_club_searches_added'),
    'gamesSavedPlayClubSearchesEdited',
      public.lifetime_stat(
        'games_saved_play_club_searches_edited'),
    'gamesSavedPlayClubSearchesDeleted',
      public.lifetime_stat(
        'games_saved_play_club_searches_deleted'),
    'gamesSavedPlayClubSearchViews',
      public.lifetime_stat(
        'games_saved_play_club_searches_views'),
    'gamesSavedPlayClubSearchViewsToday',
      public.daily_stat(
        'games_saved_play_club_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_play_club_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_play_club_search_stats()
  to authenticated;

create or replace function
  public
    .coding_saved_practice_club_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .coding_saved_practice_club_searches_enabled()
    and public
      .coding_saved_practice_club_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_saved_practice_club_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .coding_saved_practice_club_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved practice-club searches read gains
-- the status filter toggle state (v721
-- SMALL); otherwise the v721 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only practice clubs you
-- created or are a member of, name, topic
-- and status only. Club code,
-- other members, weekly goal,
-- solved entries and board
-- are never matched on and never in
-- the payload. None while off or while
-- practice club is off.
create or replace function
  public.my_coding_saved_practice_club_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .coding_saved_practice_club_searches_enabled();
  v_parent boolean := public
    .coding_saved_practice_club_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_practice_club_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_practice_club_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .coding_saved_practice_club_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'topic', s.topic,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'topic', t.topic,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.coding_practice_clubs t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.topic)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) sj
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .coding_practice_club_members mine
                    where mine.club_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (s.topic = ''
                  or lower(t.topic) like
                    '%' || sj.subj || '%')
                and (lower(t.name) like
                      '%' || k.kw || '%'
                  or lower(t.topic) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_practice_club_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_practice_club_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_practice_club_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_coding_saved_practice_club_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_saved_practice_club_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_practice_club_search_status_filter_uses');
  perform public.bump_daily_stat(
    'coding_saved_practice_club_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_coding_saved_practice_club_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_coding_saved_practice_club_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_coding_saved_practice_club_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedPracticeClubSearchStatusFilterUses',
      public.lifetime_stat(
        'coding_saved_practice_club_search_status_filter_uses'),
    'codingSavedPracticeClubSearchStatusFilterUsesToday',
      public.daily_stat(
        'coding_saved_practice_club_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_coding_saved_practice_club_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_coding_saved_practice_club_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
