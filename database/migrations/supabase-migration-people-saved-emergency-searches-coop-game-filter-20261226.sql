-- People saved emergency-contact
-- searches (v709 BIG) + Games saved
-- co-op search game filter (v709
-- SMALL). Saved emergency-contact
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional relation and an
-- optional primary scope, both from
-- the central emergency-contacts
-- config); the line naming their own
-- emergency contacts (name, relation
-- and primary only; keyword matches
-- name or relation; a chosen relation
-- or primary scope restricts) is
-- worked out on open on the server
-- for the owner only. Phone numbers
-- and notes are never matched on and
-- never in the payload. Nothing about
-- a match is stored and no alerts are
-- sent. Game filter: plain All plus
-- each game present in your own saved
-- co-op searches (any-game searches
-- only under All), central order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which game. Lifetime counters
-- only grow. Bounds mirror
-- PEOPLE.emergencyContacts
-- .savedSearches, .relations and
-- GAMES.coopChallenges.savedSearches
-- .gameFilter.

insert into public.site_settings (key, value) values
  ('people_saved_emergency_searches_enabled',
    'true'),
  ('games_saved_coop_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_saved_emergency_searches_added', 0),
  ('people_saved_emergency_searches_edited', 0),
  ('people_saved_emergency_searches_deleted', 0),
  ('people_saved_emergency_searches_views', 0),
  ('games_saved_coop_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_saved_emergency_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  relation text not null default ''
    check (relation in ('', 'parent', 'guardian',
      'sibling', 'relative', 'friend',
      'roommate', 'other')),
  primary_scope text not null default ''
    check (primary_scope in ('', 'primary',
      'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_saved_emergency_searches_user_idx
  on public.people_saved_emergency_searches
  (user_id, created_at desc);

alter table
  public.people_saved_emergency_searches
  enable row level security;
revoke all on
  public.people_saved_emergency_searches
  from public, anon;
revoke all on
  public.people_saved_emergency_searches
  from authenticated;
grant select on
  public.people_saved_emergency_searches
  to authenticated;
drop policy if exists
  "Own people saved emergency searches only"
  on public.people_saved_emergency_searches;
create policy
  "Own people saved emergency searches only"
  on public.people_saved_emergency_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_saved_emergency_searches')
  then
    alter publication supabase_realtime add table
      public.people_saved_emergency_searches;
  end if;
end $$;

create or replace function
  public.people_saved_emergency_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'people_saved_emergency_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_saved_emergency_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_saved_emergency_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_emergency_contacts_enabled();
$$;
revoke all on function
  public.people_saved_emergency_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- emergency contacts: name, relation and
-- primary only. Phone numbers and notes
-- are never matched on and never in the
-- payload. None while off or while
-- emergency contacts are off.
create or replace function
  public.my_people_saved_emergency_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_emergency_searches_enabled();
  v_parent boolean := public
    .people_saved_emergency_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_emergency_searches_views');
    perform public.bump_daily_stat(
      'people_saved_emergency_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.relation,
          'status', s.primary_scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', c.name,
                  'relation', c.relation,
                  'isPrimary', c.is_primary)
                order by c.is_primary desc,
                  c.name, c.relation)
              from public.people_emergency_contacts c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.relation = ''
                  or c.relation = s.relation)
                and (s.primary_scope = ''
                  or (s.primary_scope = 'primary'
                    and c.is_primary)
                  or (s.primary_scope = 'other'
                    and not c.is_primary))
                and (lower(c.name)
                      like '%' || k.kw || '%'
                  or lower(c.relation) like
                      '%' || k.kw || '%'
                  or (c.is_primary
                    and 'primary' like
                      '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_emergency_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_emergency_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_emergency_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Relation/primary scope are central
-- emergency-contacts values (or empty
-- for any).
create or replace function
  public.save_people_saved_emergency_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_relation text := btrim(coalesce(p_scope, ''));
  v_primary text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_saved_emergency_searches_enabled()
      or not public
        .people_saved_emergency_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_relation not in ('', 'parent',
        'guardian', 'sibling', 'relative',
        'friend', 'roommate', 'other')
      or v_primary not in ('', 'primary',
        'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_saved_emergency_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.people_saved_emergency_searches (
        user_id, keyword, relation, primary_scope)
    values (v_me, v_keyword, v_relation, v_primary)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_saved_emergency_searches_added');
    perform public.bump_daily_stat(
      'people_saved_emergency_searches_added');
  else
    update public.people_saved_emergency_searches
    set keyword = v_keyword,
        relation = v_relation,
        primary_scope = v_primary,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_saved_emergency_searches_edited');
    perform public.bump_daily_stat(
      'people_saved_emergency_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_saved_emergency_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_saved_emergency_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_saved_emergency_search(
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
    public.people_saved_emergency_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_emergency_searches_deleted');
  perform public.bump_daily_stat(
    'people_saved_emergency_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_saved_emergency_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_saved_emergency_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_saved_emergency_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedEmergencySearchesNow',
      (select count(*)
        from public.people_saved_emergency_searches),
    'peopleSavedEmergencySearchPeopleNow',
      (select count(distinct user_id)
        from public.people_saved_emergency_searches),
    'peopleSavedEmergencySearchesAdded',
      public.lifetime_stat(
        'people_saved_emergency_searches_added'),
    'peopleSavedEmergencySearchesAddedToday',
      public.daily_stat(
        'people_saved_emergency_searches_added'),
    'peopleSavedEmergencySearchesEdited',
      public.lifetime_stat(
        'people_saved_emergency_searches_edited'),
    'peopleSavedEmergencySearchesDeleted',
      public.lifetime_stat(
        'people_saved_emergency_searches_deleted'),
    'peopleSavedEmergencySearchViews',
      public.lifetime_stat(
        'people_saved_emergency_searches_views'),
    'peopleSavedEmergencySearchViewsToday',
      public.daily_stat(
        'people_saved_emergency_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_saved_emergency_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_emergency_search_stats()
  to authenticated;

create or replace function
  public
    .games_saved_coop_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_coop_searches_enabled()
    and public
      .games_saved_coop_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_coop_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .games_saved_coop_search_game_filter_enabled()
  from public, anon, authenticated;

-- Saved co-op searches read gains the
-- game filter toggle state (v709
-- SMALL); otherwise the v708 read is
-- unchanged.
create or replace function
  public.my_games_saved_coop_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .games_saved_coop_searches_enabled();
  v_parent boolean := public
    .games_saved_coop_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_coop_searches_views');
    perform public.bump_daily_stat(
      'games_saved_coop_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'gameFilterEnabled', public
      .games_saved_coop_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.game,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'game', c.game,
                  'partner', '@'
                    || coalesce(pr.username, ''),
                  'status', case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end,
                  'target', c.target_score)
                order by c.created_at desc, c.game)
              from public.game_coop_challenges c
              left join public.user_profiles pr
                on pr.id = case
                  when c.creator_id = v_me
                    then c.partner_id
                  else c.creator_id end
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (c.creator_id = v_me
                  or c.partner_id = v_me)
                and (s.game = ''
                  or c.game = s.game)
                and (s.status = ''
                  or (case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end) = s.status)
                and (lower(coalesce(pr.username, ''))
                      like '%' || k.kw || '%'
                  or lower(c.game) like
                      '%' || k.kw || '%'
                  or lower(c.status) like
                      '%' || k.kw || '%'
                  or (case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_coop_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_coop_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_coop_searches(boolean)
  to authenticated;

create or replace function
  public.record_games_saved_coop_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_coop_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_coop_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_coop_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_coop_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_coop_search_game_filter()
  to authenticated;

-- Count-only stats; never any game detail.
create or replace function
  public
    .admin_games_saved_coop_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedCoopSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_coop_search_game_filter_uses'),
    'gamesSavedCoopSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_coop_search_game_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_games_saved_coop_search_game_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_games_saved_coop_search_game_filter_stats()
  to authenticated;
