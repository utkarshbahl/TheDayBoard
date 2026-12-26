-- Academics saved notes searches (v661 BIG) +
-- Coding saved peer search topic filter
-- (v661 SMALL). Saved notes searches: a signed-in
-- person keeps their own searches only (a keyword
-- plus an optional subject, subjects are their
-- own words in Notes); the line naming their own
-- matching notes is worked out on open from
-- their own notes, nothing about a match is
-- stored and no alerts are sent. Topic filter:
-- plain All plus each central topic present in
-- your own saved peer searches, composing with
-- the own-search text; only a count of uses is
-- recorded, never which topic. Lifetime counters
-- only grow. Bounds mirror ACADEMICS.notes
-- .savedSearches and CODING.peerSavedSearches
-- .topicFilter (topics central in
-- CODING.topics.list).

insert into public.site_settings (key, value) values
  ('academics_saved_notes_searches_enabled', 'true'),
  ('coding_peer_saved_searches_topic_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_notes_searches_added', 0),
  ('academics_saved_notes_searches_edited', 0),
  ('academics_saved_notes_searches_deleted', 0),
  ('academics_saved_notes_searches_views', 0),
  ('coding_peer_saved_search_topic_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_notes_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_notes_searches_user_idx
  on public.academics_saved_notes_searches
  (user_id, created_at desc);

alter table public.academics_saved_notes_searches
  enable row level security;
revoke all on public.academics_saved_notes_searches
  from public, anon;
revoke all on public.academics_saved_notes_searches
  from authenticated;
grant select on public.academics_saved_notes_searches
  to authenticated;
drop policy if exists
  "Own academics saved notes searches only"
  on public.academics_saved_notes_searches;
create policy
  "Own academics saved notes searches only"
  on public.academics_saved_notes_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_notes_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_notes_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_notes_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_saved_notes_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_notes_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_notes_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_notes_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_notes_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matching notes come from the
-- person's own notes read on the client.
create or replace function
  public.my_academics_saved_notes_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_notes_searches_enabled();
  v_parent boolean :=
    public.academics_saved_notes_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_notes_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_notes_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_notes_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_notes_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_notes_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_academics_saved_notes_search(
    p_id uuid,
    p_keyword text,
    p_subject text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_saved_notes_searches_enabled()
      or not public
        .academics_saved_notes_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_notes_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_saved_notes_searches (
      user_id, keyword, subject)
    values (v_me, v_keyword, v_subject)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_notes_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_notes_searches_added');
  else
    update public.academics_saved_notes_searches
    set keyword = v_keyword,
        subject = v_subject,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_notes_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_notes_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_notes_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_notes_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_notes_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_notes_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_notes_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_notes_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_notes_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_notes_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_notes_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedNotesSearchesNow',
      (select count(*)
        from public.academics_saved_notes_searches),
    'academicsSavedNotesSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_notes_searches),
    'academicsSavedNotesSearchesAdded',
      public.lifetime_stat(
        'academics_saved_notes_searches_added'),
    'academicsSavedNotesSearchesAddedToday',
      public.daily_stat(
        'academics_saved_notes_searches_added'),
    'academicsSavedNotesSearchesEdited',
      public.lifetime_stat(
        'academics_saved_notes_searches_edited'),
    'academicsSavedNotesSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_notes_searches_deleted'),
    'academicsSavedNotesSearchViews',
      public.lifetime_stat(
        'academics_saved_notes_searches_views'),
    'academicsSavedNotesSearchViewsToday',
      public.daily_stat(
        'academics_saved_notes_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_notes_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_notes_search_stats()
  to authenticated;

create or replace function
  public.coding_peer_saved_search_topic_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_peer_saved_searches_enabled()
    and public.coding_peer_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_peer_saved_searches_topic_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_peer_saved_search_topic_filter_enabled()
  from public, anon, authenticated;

-- Coding saved peer searches read gains the
-- topic filter toggle state (v661 SMALL);
-- otherwise the v660 read is unchanged.
create or replace function
  public.my_coding_peer_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_peer_saved_searches_enabled();
  v_parent boolean :=
    public.coding_peer_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_peer_saved_searches_views');
    perform public.bump_daily_stat(
      'coding_peer_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'topicFilterEnabled', public
      .coding_peer_saved_search_topic_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'platform', s.platform,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_peer_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'peers', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'codeforcesHandle',
              coalesce(c.codeforces_handle, ''),
            'leetcodeUsername',
              coalesce(c.leetcode_username, ''),
            'publicTitles', case
              when coalesce(p.coding_problem_log_public,
                            false)
              then coalesce((
                select jsonb_agg(l.title)
                from public.coding_problem_log l
                where l.user_id = c.user_id),
                '[]'::jsonb)
              else '[]'::jsonb end)
          order by lower(p.username))
        from public.coding_profiles c
        join public.user_profiles p on p.id = c.user_id
        where c.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and (nullif(btrim(coalesce(
                 c.codeforces_handle, '')), '')
                 is not null
               or nullif(btrim(coalesce(
                 c.leetcode_username, '')), '')
                 is not null)
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = c.user_id)
               or (b.blocker_id = c.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_coding_peer_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_peer_saved_searches(boolean)
  to authenticated;

-- Count a topic-filter use; never which one.
create or replace function
  public.record_coding_peer_saved_search_topic_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_peer_saved_search_topic_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_peer_saved_search_topic_filter_uses');
  perform public.bump_daily_stat(
    'coding_peer_saved_search_topic_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_peer_saved_search_topic_filter()
  from public, anon;
grant execute on function
  public.record_coding_peer_saved_search_topic_filter()
  to authenticated;

create or replace function
  public.admin_coding_peer_saved_search_topic_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingPeerSavedSearchTopicFilterUses',
      public.lifetime_stat(
        'coding_peer_saved_search_topic_filter_uses'),
    'codingPeerSavedSearchTopicFilterUsesToday',
      public.daily_stat(
        'coding_peer_saved_search_topic_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_peer_saved_search_topic_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_peer_saved_search_topic_filter_stats()
  to authenticated;
