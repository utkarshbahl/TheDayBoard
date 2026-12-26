-- Jam saved room searches (v649 BIG) + Split
-- saved group search scope filter (v649 SMALL).
-- Saved room searches: a signed-in person keeps
-- their own searches only (a keyword plus a
-- scope: all live rooms, public, or private);
-- the line naming live rooms that match is
-- worked out on open, nothing about a match is
-- stored and no alerts are sent. Public rooms
-- show for everyone while live rooms are on; a
-- private room only shows to its host or
-- someone in it. Scope filter: plain All plus
-- each central scope present in your own saved
-- group searches, composing with the own-search
-- text; only a count of uses is recorded, never
-- which scope. Lifetime counters only grow.
-- Bounds mirror LISTENING.savedRoomSearches and
-- SPLIT.groupSavedSearches.scopeFilter.

insert into public.site_settings (key, value) values
  ('jam_saved_room_searches_enabled', 'true'),
  ('split_saved_group_searches_scope_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_saved_room_searches_added', 0),
  ('jam_saved_room_searches_edited', 0),
  ('jam_saved_room_searches_deleted', 0),
  ('jam_saved_room_searches_views', 0),
  ('split_saved_group_search_scope_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.jam_saved_room_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default 'all'
    check (scope in ('all', 'public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  jam_saved_room_searches_user_idx
  on public.jam_saved_room_searches
  (user_id, created_at desc);

alter table public.jam_saved_room_searches
  enable row level security;
revoke all on public.jam_saved_room_searches
  from public, anon;
revoke all on public.jam_saved_room_searches
  from authenticated;
grant select on public.jam_saved_room_searches
  to authenticated;
drop policy if exists
  "Own jam saved room searches only"
  on public.jam_saved_room_searches;
create policy
  "Own jam saved room searches only"
  on public.jam_saved_room_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'jam_saved_room_searches')
  then
    alter publication supabase_realtime add table
      public.jam_saved_room_searches;
  end if;
end $$;

create or replace function
  public.jam_saved_room_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_saved_room_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_saved_room_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches and live rooms you can see
-- always (so deleting works while off). Public
-- rooms only while live rooms are on; private
-- rooms only for their host or someone in them.
create or replace function
  public.my_jam_saved_room_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_saved_room_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_saved_room_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_room_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_room_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
          'code', r.code,
          'hostUsername',
            coalesce('@' || nullif(p.username, ''),
              r.host_name),
          'trackTitle', r.track_title,
          'trackSubtitle', r.track_subtitle,
          'isPublic', r.is_public,
          'isPlaying', r.is_playing)
        order by r.is_playing desc, r.created_at desc)
      from public.listening_rooms r
      left join public.user_profiles p
        on p.id = r.host_id
      where r.expires_at > now()
        and ((r.is_public and not exists (
                select 1 from public.site_settings
                where key = 'jam_live_rooms_enabled'
                  and value = 'false'))
          or r.host_id = v_me
          or exists (
            select 1 from public.listening_members m
            where m.room_code = r.code
              and m.user_id = v_me))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_room_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_room_searches(boolean)
  to authenticated;

create or replace function
  public.save_jam_saved_room_search(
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
  if not public.jam_saved_room_searches_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_scope not in ('all', 'public', 'private')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.jam_saved_room_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.jam_saved_room_searches (
      user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'jam_saved_room_searches_added');
    perform public.bump_daily_stat(
      'jam_saved_room_searches_added');
  else
    update public.jam_saved_room_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'jam_saved_room_searches_edited');
    perform public.bump_daily_stat(
      'jam_saved_room_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_jam_saved_room_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_jam_saved_room_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_jam_saved_room_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.jam_saved_room_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_room_searches_deleted');
  perform public.bump_daily_stat(
    'jam_saved_room_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_jam_saved_room_search(uuid)
  from public, anon;
grant execute on function
  public.delete_jam_saved_room_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_jam_saved_room_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedRoomSearchesNow',
      (select count(*)
        from public.jam_saved_room_searches),
    'jamSavedRoomSearchPeopleNow',
      (select count(distinct user_id)
        from public.jam_saved_room_searches),
    'jamSavedRoomSearchesAdded',
      public.lifetime_stat(
        'jam_saved_room_searches_added'),
    'jamSavedRoomSearchesAddedToday',
      public.daily_stat(
        'jam_saved_room_searches_added'),
    'jamSavedRoomSearchesEdited',
      public.lifetime_stat(
        'jam_saved_room_searches_edited'),
    'jamSavedRoomSearchesDeleted',
      public.lifetime_stat(
        'jam_saved_room_searches_deleted'),
    'jamSavedRoomSearchViews',
      public.lifetime_stat(
        'jam_saved_room_searches_views'),
    'jamSavedRoomSearchViewsToday',
      public.daily_stat(
        'jam_saved_room_searches_views'));
end;
$$;
revoke all on function
  public.admin_jam_saved_room_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_room_search_stats()
  to authenticated;

-- Split saved group searches read gains the
-- scope filter toggle state (v649 SMALL);
-- otherwise the v648 read is unchanged.
create or replace function
  public.split_saved_group_search_scope_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_group_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_group_searches_scope_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_group_search_scope_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_split_saved_group_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_group_searches_enabled();
  v_parent boolean := public.split_groups_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_group_searches_views');
    perform public.bump_daily_stat(
      'split_saved_group_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'scopeFilterEnabled', public
      .split_saved_group_search_scope_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_group_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', g.id,
          'name', g.name,
          'createdBy', g.created_by,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', p.username)
              order by p.username)
            from public.split_group_members m
            join public.user_profiles p
              on p.id = m.user_id
            where m.group_id = g.id), '[]'::jsonb))
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_group_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_group_searches(boolean)
  to authenticated;

-- Count a scope-filter use; never which scope.
create or replace function
  public.record_split_saved_group_search_scope_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_group_search_scope_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_group_search_scope_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_group_search_scope_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_group_search_scope_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_group_search_scope_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_group_search_scope_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedGroupSearchScopeFilterUses',
      public.lifetime_stat(
        'split_saved_group_search_scope_filter_uses'),
    'splitSavedGroupSearchScopeFilterUsesToday',
      public.daily_stat(
        'split_saved_group_search_scope_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_group_search_scope_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_group_search_scope_filter_stats()
  to authenticated;
