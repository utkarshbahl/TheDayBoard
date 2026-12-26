-- Messages shared album (v581 BIG) + People lend & borrow
-- category filter (v581 SMALL). Albums live on one
-- conversation (direct or group): participants create named
-- albums and add photos already shared in that conversation
-- (message id + attachment path only, validated server-side
-- against that conversation's image attachments -- no
-- re-upload, no copied storage), caption each item in plain
-- text, reorder up/down, remove an item (adder or album
-- creator), rename/delete an album (creator). Participants
-- only (RLS + RPC checks), a blocked direct pair cannot
-- create/add/caption/reorder/rename, Admin counts only,
-- never album names or captions. Filter: plain All plus
-- central categories on the lend & borrow board; only a
-- count of uses is recorded. Lifetime counters only grow.
-- Limits mirror MESSAGES.sharedAlbum and
-- PEOPLE.lendBorrow.categoryFilter in config.js.

insert into public.site_settings (key, value) values
  ('private_message_shared_album_enabled', 'true'),
  ('people_lend_borrow_category_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('message_shared_albums_created', 0),
  ('message_shared_album_items_added', 0),
  ('message_shared_album_views', 0),
  ('people_lend_borrow_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.message_shared_albums (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.direct_conversations (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  created_by uuid not null
    references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists message_shared_albums_conv_idx
  on public.message_shared_albums
    (conversation_id, created_at);

create table if not exists public.message_shared_album_items (
  id uuid primary key default gen_random_uuid(),
  album_id uuid not null
    references public.message_shared_albums (id)
    on delete cascade,
  conversation_id uuid not null
    references public.direct_conversations (id)
    on delete cascade,
  message_id bigint not null
    references public.direct_messages (id) on delete cascade,
  attachment_path text not null
    check (char_length(btrim(attachment_path)) between 1 and 500),
  caption text not null default ''
    check (char_length(caption) <= 200),
  added_by uuid not null
    references auth.users (id) on delete cascade,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (album_id, message_id, attachment_path)
);
create index if not exists message_shared_album_items_album_idx
  on public.message_shared_album_items
    (album_id, sort_order, created_at);
create index if not exists message_shared_album_items_conv_idx
  on public.message_shared_album_items (conversation_id);

alter table public.message_shared_albums
  enable row level security;
alter table public.message_shared_albums replica identity full;
revoke all on public.message_shared_albums
  from public, anon, authenticated;
grant select on public.message_shared_albums to authenticated;
alter table public.message_shared_album_items
  enable row level security;
alter table public.message_shared_album_items
  replica identity full;
revoke all on public.message_shared_album_items
  from public, anon, authenticated;
grant select on public.message_shared_album_items
  to authenticated;
drop policy if exists "Participants read shared albums"
  on public.message_shared_albums;
create policy "Participants read shared albums"
  on public.message_shared_albums
  for select to authenticated
  using (public.can_access_conversation(conversation_id));
drop policy if exists "Participants read shared album items"
  on public.message_shared_album_items;
create policy "Participants read shared album items"
  on public.message_shared_album_items
  for select to authenticated
  using (public.can_access_conversation(conversation_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_shared_albums') then
    alter publication supabase_realtime
      add table public.message_shared_albums;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_shared_album_items') then
    alter publication supabase_realtime
      add table public.message_shared_album_items;
  end if;
end $$;

create or replace function public.message_shared_album_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('private_message_shared_album_enabled',
                  'private_messages_enabled')
      and value = 'false');
$$;
revoke all on function public.message_shared_album_enabled()
  from public, anon, authenticated;

-- True when a direct pair has blocked each other either way;
-- groups are never blocked this way (shared list pattern).
create or replace function public.message_shared_album_blocked(
  p_conversation_id uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.direct_conversations c
    join public.user_blocks b
      on (b.blocker_id = c.user_one and b.blocked_id = c.user_two)
      or (b.blocker_id = c.user_two and b.blocked_id = c.user_one)
    where c.id = p_conversation_id and c.kind = 'direct');
$$;
revoke all on function
  public.message_shared_album_blocked(uuid)
  from public, anon, authenticated;

-- A photo already shared in this conversation: an image
-- attachment (multi-attachment table or legacy column) on a
-- live message of this conversation. Nothing else can be
-- added to an album, so cross-conversation photos fail.
create or replace function public.message_shared_album_photo(
  p_conversation_id uuid, p_message_id bigint,
  p_attachment_path text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.direct_messages m
    where m.id = p_message_id
      and m.conversation_id = p_conversation_id
      and m.deleted_at is null
      and (m.expires_at is null or m.expires_at > now())
      and (
        exists (select 1
          from public.direct_message_attachments a
          where a.message_id = m.id
            and a.attachment_path = p_attachment_path
            and a.attachment_type like 'image/%')
        or (m.attachment_path = p_attachment_path
            and m.attachment_type like 'image/%')));
$$;
revoke all on function
  public.message_shared_album_photo(uuid, bigint, text)
  from public, anon, authenticated;

-- Album read: albums with ordered items (a deleted/expired
-- source photo shows unavailable with no path) plus the
-- conversation's shared photos to pick from. Participants
-- only; views counted only, never names or captions.
create or replace function public.my_message_shared_albums(
  p_conversation_id uuid,
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_album_enabled() then
    return jsonb_build_object('enabled', false,
      'albums', '[]'::jsonb, 'photos', '[]'::jsonb);
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    raise exception 'Conversation not available';
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'message_shared_album_views');
    perform public.bump_daily_stat(
      'message_shared_album_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'albums', coalesce((
      select jsonb_agg(album order by created_at, id)
      from (
        select a.created_at, a.id, jsonb_build_object(
          'id', a.id,
          'name', a.name,
          'createdByUsername', coalesce((
            select p.username from public.user_profiles p
            where p.id = a.created_by), ''),
          'mine', a.created_by = v_me,
          'items', coalesce((
            select jsonb_agg(item
              order by sort_order, created_at, id)
            from (
              select i.sort_order, i.created_at, i.id,
                jsonb_build_object(
                  'id', i.id,
                  'messageId', i.message_id,
                  'attachmentPath', case when
                    public.message_shared_album_photo(
                      i.conversation_id, i.message_id,
                      i.attachment_path)
                    then i.attachment_path else null end,
                  'available',
                    public.message_shared_album_photo(
                      i.conversation_id, i.message_id,
                      i.attachment_path),
                  'caption', i.caption,
                  'addedByUsername', coalesce((
                    select p.username
                    from public.user_profiles p
                    where p.id = i.added_by), ''),
                  'mine', i.added_by = v_me,
                  'sortOrder', i.sort_order) as item
              from public.message_shared_album_items i
              where i.album_id = a.id) ordered),
            '[]'::jsonb)) as album
        from public.message_shared_albums a
        where a.conversation_id = p_conversation_id) albums),
      '[]'::jsonb),
    'photos', coalesce((
      select jsonb_agg(photo order by created_at desc)
      from (
        select distinct on (attachment_path)
          jsonb_build_object(
            'message_id', message_id,
            'attachment_path', attachment_path,
            'attachment_name', attachment_name,
            'attachment_type', attachment_type,
            'created_at', created_at) as photo,
          created_at
        from (
          select a.message_id, a.attachment_path,
                 a.attachment_name, a.attachment_type,
                 m.created_at
          from public.direct_message_attachments a
          join public.direct_messages m on m.id = a.message_id
          where m.conversation_id = p_conversation_id
            and m.deleted_at is null
            and (m.expires_at is null or m.expires_at > now())
            and a.attachment_type like 'image/%'
          union all
          select m.id, m.attachment_path, m.attachment_name,
                 m.attachment_type, m.created_at
          from public.direct_messages m
          where m.conversation_id = p_conversation_id
            and m.deleted_at is null
            and (m.expires_at is null or m.expires_at > now())
            and m.attachment_type like 'image/%'
            and nullif(trim(coalesce(m.attachment_path, '')), '')
                is not null
        ) shared
        order by attachment_path, created_at desc
      ) deduped), '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_message_shared_albums(uuid, boolean)
  from public, anon;
grant execute on function
  public.my_message_shared_albums(uuid, boolean)
  to authenticated;

create or replace function public.create_message_shared_album(
  p_conversation_id uuid, p_name text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(regexp_replace(
    coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_album_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.can_access_conversation(p_conversation_id)
     or public.message_shared_album_blocked(p_conversation_id)
     or char_length(v_name) not between 1 and 80 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_shared_albums
    (conversation_id, name, created_by)
  values (p_conversation_id, v_name, v_me)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'message_shared_albums_created');
  perform public.bump_daily_stat(
    'message_shared_albums_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.create_message_shared_album(uuid, text)
  from public, anon;
grant execute on function
  public.create_message_shared_album(uuid, text)
  to authenticated;

-- Rename (creator, feature on, not blocked) or delete
-- (creator, always works so an album can be cleaned up).
create or replace function public.manage_message_shared_album(
  p_album_id uuid, p_action text, p_name text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_album public.message_shared_albums%rowtype;
  v_name text := btrim(regexp_replace(
    coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_album from public.message_shared_albums a
    where a.id = p_album_id for update;
  if not found or v_album.created_by <> v_me
     or not public.can_access_conversation(
          v_album.conversation_id) then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'delete' then
    delete from public.message_shared_albums a
      where a.id = p_album_id;
    return jsonb_build_object('ok', true);
  end if;
  if p_action <> 'rename' then
    return jsonb_build_object('ok', false);
  end if;
  if not public.message_shared_album_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if public.message_shared_album_blocked(
       v_album.conversation_id)
     or char_length(v_name) not between 1 and 80 then
    return jsonb_build_object('ok', false);
  end if;
  update public.message_shared_albums a
    set name = v_name, updated_at = now()
    where a.id = p_album_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.manage_message_shared_album(uuid, text, text)
  from public, anon;
grant execute on function
  public.manage_message_shared_album(uuid, text, text)
  to authenticated;

create or replace function
  public.add_message_shared_album_item(
    p_album_id uuid, p_message_id bigint,
    p_attachment_path text, p_caption text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_album public.message_shared_albums%rowtype;
  v_caption text := btrim(coalesce(p_caption, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_shared_album_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_album from public.message_shared_albums a
    where a.id = p_album_id for update;
  if not found
     or not public.can_access_conversation(
          v_album.conversation_id)
     or public.message_shared_album_blocked(
          v_album.conversation_id)
     or char_length(v_caption) > 200
     or not public.message_shared_album_photo(
          v_album.conversation_id, p_message_id,
          p_attachment_path)
     or exists (select 1
          from public.message_shared_album_items i
          where i.album_id = p_album_id
            and i.message_id = p_message_id
            and i.attachment_path = p_attachment_path) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_shared_album_items (
    album_id, conversation_id, message_id, attachment_path,
    caption, added_by, sort_order)
  values (p_album_id, v_album.conversation_id, p_message_id,
    p_attachment_path, v_caption, v_me,
    coalesce((select max(i.sort_order) + 1
      from public.message_shared_album_items i
      where i.album_id = p_album_id), 0))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'message_shared_album_items_added');
  perform public.bump_daily_stat(
    'message_shared_album_items_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_message_shared_album_item(uuid, bigint, text, text)
  from public, anon;
grant execute on function
  public.add_message_shared_album_item(uuid, bigint, text, text)
  to authenticated;

-- Item actions: caption (adder or album creator), move
-- up/down (any participant), remove (adder or album
-- creator, always works). Caption/move need the feature on
-- and no block.
create or replace function public.act_message_shared_album_item(
  p_item_id uuid, p_action text, p_caption text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.message_shared_album_items%rowtype;
  v_creator uuid;
  v_other public.message_shared_album_items%rowtype;
  v_caption text := btrim(coalesce(p_caption, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_item from public.message_shared_album_items i
    where i.id = p_item_id for update;
  if not found
     or not public.can_access_conversation(
          v_item.conversation_id) then
    return jsonb_build_object('ok', false);
  end if;
  select a.created_by into v_creator
    from public.message_shared_albums a
    where a.id = v_item.album_id;
  if p_action = 'remove' then
    if v_item.added_by <> v_me and v_creator <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.message_shared_album_items i
      where i.id = p_item_id;
    return jsonb_build_object('ok', true);
  end if;
  if p_action not in ('caption', 'up', 'down') then
    return jsonb_build_object('ok', false);
  end if;
  if not public.message_shared_album_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if public.message_shared_album_blocked(
       v_item.conversation_id) then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'caption' then
    if (v_item.added_by <> v_me and v_creator <> v_me)
       or char_length(v_caption) > 200 then
      return jsonb_build_object('ok', false);
    end if;
    update public.message_shared_album_items i
      set caption = v_caption, updated_at = now()
      where i.id = p_item_id;
    return jsonb_build_object('ok', true);
  end if;
  -- Swap sort_order with the neighbour in that direction;
  -- ties from older rows break by created_at then id.
  if p_action = 'up' then
    select * into v_other
      from public.message_shared_album_items i
      where i.album_id = v_item.album_id
        and (i.sort_order, i.created_at, i.id)
            < (v_item.sort_order, v_item.created_at, v_item.id)
      order by i.sort_order desc, i.created_at desc, i.id desc
      limit 1 for update;
  else
    select * into v_other
      from public.message_shared_album_items i
      where i.album_id = v_item.album_id
        and (i.sort_order, i.created_at, i.id)
            > (v_item.sort_order, v_item.created_at, v_item.id)
      order by i.sort_order asc, i.created_at asc, i.id asc
      limit 1 for update;
  end if;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if v_other.sort_order = v_item.sort_order then
    -- Equal orders cannot swap by value; renumber the album
    -- in current order, then swap the two positions.
    update public.message_shared_album_items i
      set sort_order = ranked.pos, updated_at = now()
      from (select id, row_number() over (
              order by sort_order, created_at, id) - 1 as pos
            from public.message_shared_album_items
            where album_id = v_item.album_id) ranked
      where i.id = ranked.id;
    select * into v_item from public.message_shared_album_items i
      where i.id = p_item_id;
    select * into v_other from public.message_shared_album_items i
      where i.id = v_other.id;
  end if;
  update public.message_shared_album_items i
    set sort_order = v_other.sort_order, updated_at = now()
    where i.id = v_item.id;
  update public.message_shared_album_items i
    set sort_order = v_item.sort_order, updated_at = now()
    where i.id = v_other.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.act_message_shared_album_item(uuid, text, text)
  from public, anon;
grant execute on function
  public.act_message_shared_album_item(uuid, text, text)
  to authenticated;

create or replace function
  public.admin_message_shared_album_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageSharedAlbumChatsNow', (select count(distinct
      conversation_id) from public.message_shared_albums),
    'messageSharedAlbumsNow',
      (select count(*) from public.message_shared_albums),
    'messageSharedAlbumItemsNow',
      (select count(*) from public.message_shared_album_items),
    'messageSharedAlbumsCreated',
      public.lifetime_stat('message_shared_albums_created'),
    'messageSharedAlbumsCreatedToday',
      public.daily_stat('message_shared_albums_created'),
    'messageSharedAlbumItemsAdded',
      public.lifetime_stat('message_shared_album_items_added'),
    'messageSharedAlbumItemsAddedToday',
      public.daily_stat('message_shared_album_items_added'),
    'messageSharedAlbumViews',
      public.lifetime_stat('message_shared_album_views'),
    'messageSharedAlbumViewsToday',
      public.daily_stat('message_shared_album_views'));
end;
$$;
revoke all on function public.admin_message_shared_album_stats()
  from public, anon;
grant execute on function
  public.admin_message_shared_album_stats()
  to authenticated;

-- Lend & borrow category filter (SMALL): needs the board on.
create or replace function
  public.people_lend_borrow_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_lend_borrow_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_lend_borrow_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_lend_borrow_category_filter_enabled()
  from public, anon, authenticated;

-- Count one lend & borrow category filter use; never which
-- category.
create or replace function
  public.record_people_lend_borrow_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.people_lend_borrow_category_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_lend_borrow_category_filter_uses');
  perform public.bump_daily_stat(
    'people_lend_borrow_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_lend_borrow_category_filter()
  from public, anon;
grant execute on function
  public.record_people_lend_borrow_category_filter()
  to authenticated;

create or replace function
  public.admin_people_lend_borrow_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLendBorrowCategoryFilterUses',
      public.lifetime_stat(
        'people_lend_borrow_category_filter_uses'),
    'peopleLendBorrowCategoryFilterUsesToday',
      public.daily_stat(
        'people_lend_borrow_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_lend_borrow_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_lend_borrow_category_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
