-- Coding snippet vault (v629 BIG) + Jam followed
-- artists sort (v629 SMALL).
-- Snippet vault: a signed-in person keeps their own
-- code snippets only (title, central language,
-- central topic, plain code text, optional validated
-- link), search plus language and topic filters,
-- edit or delete their own; never public.
-- Sort: plain Recently followed / A-Z over your own
-- followed artists, composing with search; only a
-- count of uses is recorded, never the choice.
-- Lifetime counters only grow. Bounds mirror
-- CODING.snippetVault (languages mirror
-- CODING.codeReview.languages, topics mirror
-- CODING.topics.list) and
-- LISTENING.followedArtists.sort.

insert into public.site_settings (key, value) values
  ('coding_snippet_vault_enabled', 'true'),
  ('jam_followed_artists_sort_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_snippet_vault_added', 0),
  ('coding_snippet_vault_edited', 0),
  ('coding_snippet_vault_deleted', 0),
  ('coding_snippet_vault_views', 0),
  ('jam_followed_artists_sort_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_snippets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 120),
  language text not null check (language in (
    'cpp', 'c', 'java', 'python', 'javascript',
    'typescript', 'go', 'rust', 'kotlin', 'swift',
    'other')),
  topic text not null check (topic in (
    'Arrays', 'Strings', 'Linked List', 'Stack',
    'Queue', 'Hashing', 'Binary Search',
    'Two Pointers', 'Sliding Window', 'Recursion',
    'Sorting', 'Trees', 'Binary Search Tree', 'Heap',
    'Graph', 'Dynamic Programming', 'Greedy',
    'Backtracking', 'Bit Manipulation', 'Math')),
  code text not null
    check (char_length(btrim(code)) between 1 and 8000),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~* '^https?://[^[:space:]]+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coding_snippets_user_idx
  on public.coding_snippets (user_id, created_at desc);

alter table public.coding_snippets
  enable row level security;
revoke all on public.coding_snippets
  from public, anon;
revoke all on public.coding_snippets
  from authenticated;
grant select on public.coding_snippets
  to authenticated;
drop policy if exists "Own snippets only"
  on public.coding_snippets;
create policy "Own snippets only"
  on public.coding_snippets
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'coding_snippets') then
    alter publication supabase_realtime
      add table public.coding_snippets;
  end if;
end $$;

create or replace function
  public.coding_snippet_vault_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_snippet_vault_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_snippet_vault_enabled()
  from public, anon, authenticated;

create or replace function
  public.jam_followed_artists_sort_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_followed_artists_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_followed_artists_sort_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_followed_artists_sort_enabled()
  from public, anon, authenticated;

-- Own snippets always (so deleting works while off).
create or replace function
  public.my_coding_snippets(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_snippet_vault_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'coding_snippet_vault_views');
    perform public.bump_daily_stat(
      'coding_snippet_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'language', s.language,
          'topic', s.topic,
          'code', s.code,
          'link', s.link,
          'createdAt', s.created_at)
        order by s.created_at desc, s.title)
      from public.coding_snippets s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_snippets(boolean)
  from public, anon;
grant execute on function
  public.my_coding_snippets(boolean)
  to authenticated;

-- Add or edit your own snippet.
create or replace function
  public.save_coding_snippet(
    p_item_id uuid,
    p_title text,
    p_language text,
    p_topic text,
    p_code text,
    p_link text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_code text := coalesce(p_code, '');
  v_link text := btrim(coalesce(p_link, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_snippet_vault_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 120
      or char_length(btrim(v_code)) not between 1 and 8000
      or char_length(v_code) > 8000
      or char_length(v_link) > 500
      or (v_link <> ''
        and v_link !~* '^https?://[^[:space:]]+$')
      or coalesce(p_language, '') not in (
        'cpp', 'c', 'java', 'python', 'javascript',
        'typescript', 'go', 'rust', 'kotlin', 'swift',
        'other')
      or coalesce(p_topic, '') not in (
        'Arrays', 'Strings', 'Linked List', 'Stack',
        'Queue', 'Hashing', 'Binary Search',
        'Two Pointers', 'Sliding Window', 'Recursion',
        'Sorting', 'Trees', 'Binary Search Tree',
        'Heap', 'Graph', 'Dynamic Programming',
        'Greedy', 'Backtracking', 'Bit Manipulation',
        'Math') then
    return jsonb_build_object('ok', false);
  end if;
  if p_item_id is null then
    if (select count(*) from public.coding_snippets
        where user_id = v_me) >= 200 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_snippets (
      user_id, title, language, topic, code, link)
    values (v_me, v_title, p_language, p_topic,
      v_code, v_link)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_snippet_vault_added');
    perform public.bump_daily_stat(
      'coding_snippet_vault_added');
  else
    update public.coding_snippets
    set title = v_title,
        language = p_language,
        topic = p_topic,
        code = v_code,
        link = v_link,
        updated_at = now()
    where id = p_item_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own snippets only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_snippet_vault_edited');
    perform public.bump_daily_stat(
      'coding_snippet_vault_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_coding_snippet(
  uuid, text, text, text, text, text)
  from public, anon;
grant execute on function public.save_coding_snippet(
  uuid, text, text, text, text, text)
  to authenticated;

-- Deleting your own snippet works while off.
create or replace function
  public.delete_coding_snippet(p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_snippets
  where id = p_item_id and user_id = v_me;
  if not found then
    raise exception 'Own snippets only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_snippet_vault_deleted');
  perform public.bump_daily_stat(
    'coding_snippet_vault_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_snippet(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_snippet(uuid)
  to authenticated;

-- Count-only stats; never any snippet detail.
create or replace function
  public.admin_coding_snippet_vault_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'snippetVaultSnippetsNow', (select count(*)
      from public.coding_snippets),
    'snippetVaultPeopleNow',
      (select count(distinct user_id)
        from public.coding_snippets),
    'snippetVaultAdded', public.lifetime_stat(
      'coding_snippet_vault_added'),
    'snippetVaultAddedToday',
      public.daily_stat('coding_snippet_vault_added'),
    'snippetVaultEdited', public.lifetime_stat(
      'coding_snippet_vault_edited'),
    'snippetVaultDeleted', public.lifetime_stat(
      'coding_snippet_vault_deleted'),
    'snippetVaultViews', public.lifetime_stat(
      'coding_snippet_vault_views'),
    'snippetVaultViewsToday',
      public.daily_stat('coding_snippet_vault_views'));
end;
$$;
revoke all on function
  public.admin_coding_snippet_vault_stats()
  from public, anon;
grant execute on function
  public.admin_coding_snippet_vault_stats()
  to authenticated;

-- Followed artists read gains the sort toggle state
-- (v629 SMALL); otherwise the v628 read is unchanged.
create or replace function
  public.my_jam_followed_artists(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_followed_artists_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_followed_artists_views');
    perform public.bump_daily_stat(
      'jam_followed_artists_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'sortEnabled',
      public.jam_followed_artists_sort_enabled(),
    'artists', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', a.id,
          'artist', a.artist_name,
          'createdAt', a.created_at)
        order by a.artist_name)
      from public.jam_followed_artists a
      where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_followed_artists(boolean)
  from public, anon;
grant execute on function
  public.my_jam_followed_artists(boolean)
  to authenticated;

-- Count one sort use; never the choice.
create or replace function
  public.record_jam_followed_artists_sort()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.jam_followed_artists_sort_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_followed_artists_sort_uses');
  perform public.bump_daily_stat(
    'jam_followed_artists_sort_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_followed_artists_sort()
  from public, anon;
grant execute on function
  public.record_jam_followed_artists_sort()
  to authenticated;

create or replace function
  public.admin_jam_followed_artists_sort_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamFollowedArtistsSortUses',
      public.lifetime_stat(
        'jam_followed_artists_sort_uses'),
    'jamFollowedArtistsSortUsesToday',
      public.daily_stat(
        'jam_followed_artists_sort_uses'));
end;
$$;
revoke all on function
  public.admin_jam_followed_artists_sort_stats()
  from public, anon;
grant execute on function
  public.admin_jam_followed_artists_sort_stats()
  to authenticated;
