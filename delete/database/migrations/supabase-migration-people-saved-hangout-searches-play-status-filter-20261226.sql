-- People saved hangout searches
-- (v723 BIG) + Games saved
-- play-club search status filter
-- (v723 SMALL).
-- Saved hangout searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central hangout status wording
-- Open/Closed); the line naming
-- only hangouts they created or
-- are a member of (title, place,
-- date, time and status only;
-- keyword matches title, place or
-- status; a chosen status
-- restricts) is worked out on open
-- on the server for the owner only.
-- Hangout code, other members,
-- checklist and notes are never
-- matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored
-- and no alerts are sent.
-- Status filter: plain All plus
-- each status present in your own
-- saved play-club searches
-- (any-status only under All),
-- central order, composing with
-- the own-search text. Only a
-- count of uses is recorded, never
-- which status. Lifetime counters
-- only grow. Bounds mirror
-- PEOPLE.hangout.savedSearches,
-- PEOPLE.hangout.statusLabels and
-- GAMES.playClub.savedSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('people_saved_hangout_searches_enabled',
    'true'),
  ('games_saved_play_club_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_saved_hangout_searches_added', 0),
  ('people_saved_hangout_searches_edited', 0),
  ('people_saved_hangout_searches_deleted', 0),
  ('people_saved_hangout_searches_views', 0),
  ('games_saved_play_club_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_saved_hangout_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_saved_hangout_searches_user_idx
  on public.people_saved_hangout_searches
  (user_id, created_at desc);

alter table
  public.people_saved_hangout_searches
  enable row level security;
revoke all on
  public.people_saved_hangout_searches
  from public, anon;
revoke all on
  public.people_saved_hangout_searches
  from authenticated;
grant select on
  public.people_saved_hangout_searches
  to authenticated;
drop policy if exists
  "Own people saved hangout searches only"
  on public.people_saved_hangout_searches;
create policy
  "Own people saved hangout searches only"
  on public.people_saved_hangout_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_saved_hangout_searches')
  then
    alter publication supabase_realtime add table
      public.people_saved_hangout_searches;
  end if;
end $$;

create or replace function
  public.people_saved_hangout_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'people_saved_hangout_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_saved_hangout_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .people_saved_hangout_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_hangout_enabled();
$$;
revoke all on function
  public
    .people_saved_hangout_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- hangouts you created or are
-- a member of, title, place, date,
-- time and status only. Hangout
-- code, other members, checklist
-- and notes are never
-- matched on and never in the payload.
-- None while off or while play
-- plan is off. Status: closed, else
-- open, as my_people_hangouts.
create or replace function
  public.my_people_saved_hangout_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_hangout_searches_enabled();
  v_parent boolean := public
    .people_saved_hangout_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_hangout_searches_views');
    perform public.bump_daily_stat(
      'people_saved_hangout_searches_views');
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
                  'title', t.title,
                  'place', t.place,
                  'date', to_char(t.hangout_date,
                    'YYYY-MM-DD'),
                  'time', to_char(t.hangout_time,
                    'HH24:MI'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.hangout_date, t.hangout_time,
                  t.created_at, t.id)
              from public.people_hangouts t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .people_hangout_members mine
                    where mine.hangout_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.title) like
                      '%' || k.kw || '%'
                  or lower(t.place) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_hangout_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_hangout_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_hangout_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central hangout
-- status (or empty for any status).
create or replace function
  public.save_people_saved_hangout_search(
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
        .people_saved_hangout_searches_enabled()
      or not public
        .people_saved_hangout_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'open', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_saved_hangout_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.people_saved_hangout_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_saved_hangout_searches_added');
    perform public.bump_daily_stat(
      'people_saved_hangout_searches_added');
  else
    update public.people_saved_hangout_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_saved_hangout_searches_edited');
    perform public.bump_daily_stat(
      'people_saved_hangout_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_saved_hangout_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_people_saved_hangout_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_saved_hangout_search(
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
    public.people_saved_hangout_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_hangout_searches_deleted');
  perform public.bump_daily_stat(
    'people_saved_hangout_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_saved_hangout_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_saved_hangout_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_saved_hangout_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedHangoutSearchesNow',
      (select count(*)
        from public.people_saved_hangout_searches),
    'peopleSavedHangoutSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_saved_hangout_searches),
    'peopleSavedHangoutSearchesAdded',
      public.lifetime_stat(
        'people_saved_hangout_searches_added'),
    'peopleSavedHangoutSearchesAddedToday',
      public.daily_stat(
        'people_saved_hangout_searches_added'),
    'peopleSavedHangoutSearchesEdited',
      public.lifetime_stat(
        'people_saved_hangout_searches_edited'),
    'peopleSavedHangoutSearchesDeleted',
      public.lifetime_stat(
        'people_saved_hangout_searches_deleted'),
    'peopleSavedHangoutSearchViews',
      public.lifetime_stat(
        'people_saved_hangout_searches_views'),
    'peopleSavedHangoutSearchViewsToday',
      public.daily_stat(
        'people_saved_hangout_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_saved_hangout_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_hangout_search_stats()
  to authenticated;

create or replace function
  public
    .games_saved_play_club_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .games_saved_play_club_searches_enabled()
    and public
      .games_saved_play_club_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_play_club_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .games_saved_play_club_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Saved play-club searches read gains
-- the status filter toggle state (v721
-- SMALL); otherwise the v721 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only play clubs you
-- created or are a member of, name, focus
-- and status only. Club code,
-- other members, weekly goal,
-- play entries and board
-- are never matched on and never in
-- the payload. None while off or while
-- play club is off.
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
    'statusFilterEnabled', public
      .games_saved_play_club_searches_status_filter_enabled(),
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

create or replace function
  public
    .record_games_saved_play_club_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_play_club_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_play_club_search_status_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_play_club_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_games_saved_play_club_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_games_saved_play_club_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_games_saved_play_club_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedPlayClubSearchStatusFilterUses',
      public.lifetime_stat(
        'games_saved_play_club_search_status_filter_uses'),
    'gamesSavedPlayClubSearchStatusFilterUsesToday',
      public.daily_stat(
        'games_saved_play_club_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_games_saved_play_club_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_games_saved_play_club_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
