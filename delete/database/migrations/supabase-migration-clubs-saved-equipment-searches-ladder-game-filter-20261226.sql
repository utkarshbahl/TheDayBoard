-- Clubs saved equipment searches (v684
-- BIG) + Games saved ladder search game
-- filter (v684 SMALL). Saved equipment
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional central category
-- and an optional central club); the
-- line naming the equipment items they
-- can already see in the inventory that
-- match (keyword in the item, club or
-- category; a chosen category or club
-- restricts), with availability exactly
-- as the inventory shows it, is worked
-- out on open on the server with the
-- inventory visibility rules -- blocked
-- pairs' items and other people's
-- retired items never appear, and
-- borrower @usernames and loan notes
-- are never in the payload. Nothing
-- about a match is stored and no alerts
-- are sent. Game filter: plain All plus
-- each central ladder game present in
-- your own saved ladder searches
-- (any-game searches only under All),
-- central ladder game order, composing
-- with the own-search text. Only a
-- count of uses is recorded, never
-- which game. Lifetime counters only
-- grow. Bounds mirror
-- CLUBS.savedEquipmentSearches,
-- CLUBS.equipment.categories,
-- CLUBS.items,
-- GAMES.savedLadderSearches and
-- GAMES.savedLadderSearches.gameFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_equipment_searches_enabled',
    'true'),
  ('games_saved_ladder_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_equipment_searches_added', 0),
  ('clubs_saved_equipment_searches_edited', 0),
  ('clubs_saved_equipment_searches_deleted', 0),
  ('clubs_saved_equipment_searches_views', 0),
  ('games_saved_ladder_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.clubs_saved_equipment_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'audio', 'camera',
      'sports', 'tools', 'games', 'decor',
      'electronics', 'other')),
  club_slug text not null default ''
    check (club_slug in ('', 'astronomy', 'cipher',
      'cybros', 'e-cell', 'finlogue', 'phoenix',
      'qbit', 'tedx', 'aaveg', 'capriccio',
      'eminence', 'fundoo', 'imagination',
      'insignia', 'rendition', 'sankalp',
      'vignette', 'badminton', 'basketball',
      'carrom', 'chess', 'cricket', 'football',
      'kabaddi', 'lawn-tennis', 'squash',
      'table-tennis', 'volleyball', 'zenith')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  clubs_saved_equipment_searches_user_idx
  on public.clubs_saved_equipment_searches
  (user_id, created_at desc);

alter table public.clubs_saved_equipment_searches
  enable row level security;
revoke all on public.clubs_saved_equipment_searches
  from public, anon;
revoke all on public.clubs_saved_equipment_searches
  from authenticated;
grant select on public.clubs_saved_equipment_searches
  to authenticated;
drop policy if exists
  "Own clubs saved equipment searches only"
  on public.clubs_saved_equipment_searches;
create policy
  "Own clubs saved equipment searches only"
  on public.clubs_saved_equipment_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'clubs_saved_equipment_searches')
  then
    alter publication supabase_realtime add table
      public.clubs_saved_equipment_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_equipment_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'clubs_saved_equipment_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_equipment_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_saved_equipment_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_equipment_enabled();
$$;
revoke all on function
  public.clubs_saved_equipment_searches_parent_enabled()
  from public, anon, authenticated;

-- Central category label, mirroring
-- CLUBS.equipment.categories.
create or replace function
  public.clubs_equipment_category_label(p_category text)
returns text language sql immutable security definer
set search_path = '' as $$
  select case p_category
    when 'audio' then 'Audio'
    when 'camera' then 'Camera & photo'
    when 'sports' then 'Sports gear'
    when 'tools' then 'Tools'
    when 'games' then 'Board games'
    when 'decor' then 'Decor'
    when 'electronics' then 'Electronics'
    when 'other' then 'Other'
    else p_category end;
$$;
revoke all on function
  public.clubs_equipment_category_label(text)
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- equipment items the caller can already
-- see in the inventory (own items of any
-- status, other people's active items
-- unless a blocked pair), keyword in
-- the item, club or category, a chosen
-- category or club restricts, with the
-- quantity and available quantity the
-- inventory shows. Borrower @usernames,
-- organiser @usernames, condition notes
-- and loan notes are never in the
-- payload. None while off or while club
-- equipment is off.
create or replace function
  public.my_clubs_saved_equipment_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_equipment_searches_enabled();
  v_parent boolean := public
    .clubs_saved_equipment_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_equipment_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_equipment_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', i.name,
                  'clubSlug', i.club_slug,
                  'category', i.category,
                  'quantity', i.quantity,
                  'available', greatest(0, i.quantity
                    - public.club_equipment_committed(
                        i.id)),
                  'status', i.status)
                order by i.created_at desc, i.id)
              from public.club_equipment_items i
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (i.organiser_id = v_me
                  or (i.status = 'active'
                    and not public
                      .club_equipment_blocked(
                        i.organiser_id, v_me)))
                and (s.category = ''
                  or i.category = s.category)
                and (s.club_slug = ''
                  or i.club_slug = s.club_slug)
                and (
                  lower(i.name) like
                    '%' || k.kw || '%'
                  or lower(i.club_slug) like
                    '%' || k.kw || '%'
                  or lower(replace(i.club_slug,
                      '-', ' ')) like
                    '%' || k.kw || '%'
                  or lower(case i.club_slug
                       when 'e-cell' then 'E-Cell'
                       when 'tedx' then 'TEDx'
                       else replace(i.club_slug, '-',
                         ' ') end) like
                    '%' || k.kw || '%'
                  or lower(i.category) like
                    '%' || k.kw || '%'
                  or lower(public
                      .clubs_equipment_category_label(
                        i.category))
                    like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_equipment_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_equipment_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_equipment_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Category must come from the central
-- equipment categories (or be empty for
-- any category) and club from the
-- central club list (or empty for any
-- club).
create or replace function
  public.save_clubs_saved_equipment_search(
    p_id uuid,
    p_keyword text,
    p_category text,
    p_club_slug text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_club text := btrim(coalesce(p_club_slug, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .clubs_saved_equipment_searches_enabled()
      or not public
        .clubs_saved_equipment_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'audio', 'camera',
        'sports', 'tools', 'games', 'decor',
        'electronics', 'other')
      or v_club not in ('', 'astronomy', 'cipher',
        'cybros', 'e-cell', 'finlogue', 'phoenix',
        'qbit', 'tedx', 'aaveg', 'capriccio',
        'eminence', 'fundoo', 'imagination',
        'insignia', 'rendition', 'sankalp',
        'vignette', 'badminton', 'basketball',
        'carrom', 'chess', 'cricket', 'football',
        'kabaddi', 'lawn-tennis', 'squash',
        'table-tennis', 'volleyball', 'zenith') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.clubs_saved_equipment_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.clubs_saved_equipment_searches (
        user_id, keyword, category, club_slug)
    values (v_me, v_keyword, v_category, v_club)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_equipment_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_equipment_searches_added');
  else
    update public.clubs_saved_equipment_searches
    set keyword = v_keyword,
        category = v_category,
        club_slug = v_club,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_equipment_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_equipment_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_equipment_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_equipment_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_equipment_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.clubs_saved_equipment_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_equipment_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_equipment_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_equipment_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_equipment_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_equipment_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedEquipmentSearchesNow',
      (select count(*)
        from public.clubs_saved_equipment_searches),
    'clubsSavedEquipmentSearchPeopleNow',
      (select count(distinct user_id)
        from public.clubs_saved_equipment_searches),
    'clubsSavedEquipmentSearchesAdded',
      public.lifetime_stat(
        'clubs_saved_equipment_searches_added'),
    'clubsSavedEquipmentSearchesAddedToday',
      public.daily_stat(
        'clubs_saved_equipment_searches_added'),
    'clubsSavedEquipmentSearchesEdited',
      public.lifetime_stat(
        'clubs_saved_equipment_searches_edited'),
    'clubsSavedEquipmentSearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_equipment_searches_deleted'),
    'clubsSavedEquipmentSearchViews',
      public.lifetime_stat(
        'clubs_saved_equipment_searches_views'),
    'clubsSavedEquipmentSearchViewsToday',
      public.daily_stat(
        'clubs_saved_equipment_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_equipment_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_equipment_search_stats()
  to authenticated;

create or replace function
  public.games_saved_ladder_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_ladder_searches_enabled()
    and public
      .games_saved_ladder_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_ladder_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_saved_ladder_search_game_filter_enabled()
  from public, anon, authenticated;

-- Games saved ladder searches read gains
-- the game filter toggle state (v684
-- SMALL); otherwise the v683 read is
-- unchanged.
create or replace function
  public.my_games_saved_ladder_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_ladder_searches_enabled();
  v_parent boolean := public
    .games_saved_ladder_searches_parent_enabled();
  v_week date := (date_trunc('week',
    now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_ladder_searches_views');
    perform public.bump_daily_stat(
      'games_saved_ladder_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'gameFilterEnabled', public
      .games_saved_ladder_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', l.title,
                  'game', l.game,
                  'status', l.status,
                  'weekStart', case
                    when l.status = 'open'
                    then v_week end,
                  'weekEnd', case
                    when l.status = 'open'
                    then v_week + 6 end)
                order by l.created_at, l.id)
              from public.game_friends_ladders l
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (l.organiser_id = v_me
                  or exists (select 1 from public
                      .game_friends_ladder_members m
                    where m.ladder_id = l.id
                      and m.user_id = v_me
                      and m.status = 'accepted'))
                and (s.game = '' or l.game = s.game)
                and (
                  lower(l.title) like
                    '%' || k.kw || '%'
                  or lower(public
                      .games_ladder_game_name(l.game))
                    like '%' || k.kw || '%'
                  or l.game like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_ladder_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_ladder_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_ladder_searches(boolean)
  to authenticated;

-- Count a game-filter use; never which game.
create or replace function
  public.record_games_saved_ladder_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_ladder_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_ladder_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_ladder_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_ladder_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_ladder_search_game_filter()
  to authenticated;

create or replace function
  public.admin_games_saved_ladder_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedLadderSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_ladder_search_game_filter_uses'),
    'gamesSavedLadderSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_ladder_search_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_saved_ladder_search_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_ladder_search_game_filter_stats()
  to authenticated;
