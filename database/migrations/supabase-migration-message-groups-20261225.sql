-- Group chats in Messages (v396): a group is a direct_conversations row
-- with kind='group' (pair columns null) plus conversation_members rows,
-- so messages, reactions, pins, stars, search, forward, attachments,
-- typing and realtime all reuse the existing conversation-id paths.
-- Member-only access throughout; membership changes only via the RPCs
-- below (creator manages members, anyone can leave). Lifetime totals
-- are never decremented.

insert into public.site_settings (key, value) values
  ('private_message_groups_enabled', 'true')
on conflict (key) do nothing;

alter table public.direct_conversations
  add column if not exists kind text not null default 'direct',
  add column if not exists group_name text,
  add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.direct_conversations
  alter column user_one drop not null,
  alter column user_two drop not null;
alter table public.direct_conversations
  drop constraint if exists direct_conversations_check,
  drop constraint if exists direct_conversations_user_one_user_two_key,
  drop constraint if exists direct_conversations_kind_check;
alter table public.direct_conversations
  add constraint direct_conversations_kind_check check (
    (kind = 'direct' and user_one is not null and user_two is not null
      and user_one < user_two)
    or (kind = 'group' and user_one is null and user_two is null
      and group_name is not null
      and char_length(trim(group_name)) between 1 and 60)
  );
create unique index if not exists direct_conversations_direct_pair_key
  on public.direct_conversations (user_one, user_two) where kind = 'direct';

create table if not exists public.conversation_members (
  conversation_id uuid not null
    references public.direct_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('creator', 'member')),
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx
  on public.conversation_members (user_id);
alter table public.conversation_members enable row level security;
alter table public.conversation_members replica identity full;
revoke all on public.conversation_members from public, anon;
revoke all on public.conversation_members from authenticated;
grant select on public.conversation_members to authenticated;

-- One row per IST day groups were created / group messages sent.
create table if not exists public.message_group_daily (
  day date primary key,
  groups_created bigint not null default 0 check (groups_created >= 0),
  group_messages bigint not null default 0 check (group_messages >= 0)
);
alter table public.message_group_daily enable row level security;
revoke all on public.message_group_daily from public, anon, authenticated;
-- No policies: direct access denied; RPCs/trigger are the only route.

-- Single access check for direct and group conversations alike.
create or replace function public.can_access_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    auth.uid() is not null
    and exists (select 1 from public.user_profiles me
                where me.id = auth.uid() and me.is_active = true)
    and exists (
      select 1 from public.direct_conversations c
      where c.id = p_conversation_id
        and (
          (c.kind = 'direct' and auth.uid() in (c.user_one, c.user_two)
            and exists (select 1 from public.user_profiles peer
                        where peer.id = case when c.user_one = auth.uid()
                                             then c.user_two else c.user_one end
                          and peer.is_active = true))
          or (c.kind = 'group' and exists (
                select 1 from public.conversation_members m
                where m.conversation_id = c.id and m.user_id = auth.uid()))
        )
    ), false)
$$;
revoke all on function public.can_access_conversation(uuid) from public, anon;
grant execute on function public.can_access_conversation(uuid) to authenticated;

-- Members can see who else is in their groups; writes are RPC-only.
drop policy if exists "Members read group members" on public.conversation_members;
create policy "Members read group members"
  on public.conversation_members for select to authenticated
  using (public.can_access_conversation(conversation_id));

-- Repoint every participant policy at the conversation-id helper.
drop policy if exists "Participants can view direct conversations" on public.direct_conversations;
create policy "Participants can view direct conversations"
  on public.direct_conversations for select to authenticated
  using (public.can_access_conversation(id));

drop policy if exists "Users can start a conversation with discoverable people" on public.direct_conversations;
create policy "Users can start a conversation with discoverable people"
  on public.direct_conversations for insert to authenticated
  with check (
    kind = 'direct'
    and auth.uid() in (user_one, user_two)
    and public.can_start_direct_conversation(
      case when user_one = auth.uid() then user_two else user_one end)
  );

drop policy if exists "Conversation participants can read messages" on public.direct_messages;
create policy "Conversation participants can read messages"
  on public.direct_messages for select to authenticated
  using (public.can_access_conversation(conversation_id));

drop policy if exists "Participants can send direct messages" on public.direct_messages;
create policy "Participants can send direct messages"
  on public.direct_messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and char_length(trim(body)) between 1 and 2000
    and exists (select 1 from public.user_profiles p
                where p.id = auth.uid() and p.is_active = true
                  and nullif(trim(p.username), '') is not null)
    and exists (select 1 from public.site_settings s
                where s.key = 'private_messages_enabled' and s.value = 'true')
    and public.can_access_conversation(conversation_id)
  );

drop policy if exists "Participants read direct message attachments" on public.direct_message_attachments;
create policy "Participants read direct message attachments"
  on public.direct_message_attachments for select to authenticated
  using (exists (
    select 1 from public.direct_messages m
    where m.id = direct_message_attachments.message_id
      and m.deleted_at is null
      and public.can_access_conversation(m.conversation_id)
  ));

drop policy if exists "Senders attach own uploaded files to messages" on public.direct_message_attachments;
create policy "Senders attach own uploaded files to messages"
  on public.direct_message_attachments for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and attachment_type not like 'audio/%'
    and not exists (select 1 from public.site_settings
                    where key = 'private_message_attachments_enabled'
                      and value = 'false')
    and attachment_path ~ ((
      select '^' || c.id::text
      from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_attachments.message_id
        and m.sender_id = auth.uid()
    ) || '/' || auth.uid()::text || '/[^/]+$')
    and exists (
      select 1 from public.direct_messages m
      where m.id = direct_message_attachments.message_id
        and m.sender_id = auth.uid()
        and public.can_access_conversation(m.conversation_id)
    )
  );

drop policy if exists "Participants read message reactions" on public.direct_message_reactions;
create policy "Participants read message reactions"
  on public.direct_message_reactions for select to authenticated
  using (exists (
    select 1 from public.direct_messages m
    where m.id = direct_message_reactions.message_id
      and m.deleted_at is null
      and public.can_access_conversation(m.conversation_id)
  ));

drop policy if exists "Users add own message reactions" on public.direct_message_reactions;
create policy "Users add own message reactions"
  on public.direct_message_reactions for insert to authenticated
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
                    where s.key = 'private_message_reactions_enabled'
                      and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      where m.id = direct_message_reactions.message_id
        and m.deleted_at is null
        and public.can_access_conversation(m.conversation_id)
    )
  );

drop policy if exists "Users change own message reactions" on public.direct_message_reactions;
create policy "Users change own message reactions"
  on public.direct_message_reactions for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
                    where s.key = 'private_message_reactions_enabled'
                      and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      where m.id = direct_message_reactions.message_id
        and m.deleted_at is null
        and public.can_access_conversation(m.conversation_id)
    )
  );

drop policy if exists "Participants read pinned messages" on public.direct_message_pins;
create policy "Participants read pinned messages"
  on public.direct_message_pins for select to authenticated
  using (public.can_access_conversation(conversation_id));

drop policy if exists "Participants pin messages" on public.direct_message_pins;
create policy "Participants pin messages"
  on public.direct_message_pins for insert to authenticated
  with check (
    pinned_by = auth.uid()
    and not exists (select 1 from public.site_settings s
                    where s.key = 'private_message_pinned_enabled'
                      and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      where m.id = direct_message_pins.message_id
        and m.conversation_id = direct_message_pins.conversation_id
        and m.deleted_at is null
        and public.can_access_conversation(m.conversation_id)
    )
  );

drop policy if exists "Participants unpin messages" on public.direct_message_pins;
create policy "Participants unpin messages"
  on public.direct_message_pins for delete to authenticated
  using (public.can_access_conversation(conversation_id));

drop policy if exists "Users star messages" on public.direct_message_stars;
create policy "Users star messages"
  on public.direct_message_stars for insert to authenticated
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
                    where s.key = 'private_message_starred_enabled'
                      and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      where m.id = direct_message_stars.message_id
        and m.conversation_id = direct_message_stars.conversation_id
        and m.deleted_at is null
        and public.can_access_conversation(m.conversation_id)
    )
  );

drop policy if exists "Users manage own conversation preferences" on public.direct_conversation_preferences;
create policy "Users manage own conversation preferences"
  on public.direct_conversation_preferences for all to authenticated
  using (user_id = auth.uid()
         and public.can_access_conversation(conversation_id))
  with check (user_id = auth.uid()
              and public.can_access_conversation(conversation_id));

-- Attachment files and typing presence follow the same access check.
drop policy if exists "Conversation participants read message attachments" on storage.objects;
create policy "Conversation participants read message attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'direct-message-attachments'
    and exists (
      select 1 from public.direct_messages m
      where m.deleted_at is null
        and public.can_access_conversation(m.conversation_id)
        and (m.attachment_path = objects.name
             or exists (select 1 from public.direct_message_attachments a
                        where a.message_id = m.id
                          and a.attachment_path = objects.name))
    )
  );

drop policy if exists "Participants upload own message attachments" on storage.objects;
create policy "Participants upload own message attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'direct-message-attachments'
    and coalesce(metadata ->> 'mimetype', '') not like 'audio/%'
    and not exists (select 1 from public.site_settings
                    where key = 'private_message_attachments_enabled'
                      and value = 'false')
    and case
          when coalesce(metadata ->> 'contentLength', metadata ->> 'size')
                 ~ '^[0-9]+$'
          then coalesce(metadata ->> 'contentLength', metadata ->> 'size')::bigint
               <= coalesce(
                 (select case when value ~ '^[0-9]{1,18}$'
                              then value::bigint end
                  from public.site_settings
                  where key = 'private_message_attachment_max_bytes'),
                 10485760)
          else false
        end
    and coalesce(metadata ->> 'mimetype', '') = any (string_to_array(
          coalesce((select value from public.site_settings
                    where key = 'private_message_attachment_mime_types'), ''),
          ','))
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.can_access_conversation((storage.foldername(name))[1]::uuid)
  );

drop policy if exists "Conversation participants can join typing presence" on realtime.messages;
create policy "Conversation participants can join typing presence"
  on realtime.messages for all to authenticated
  using (
    extension = 'presence'
    and exists (select 1 from public.direct_conversations c
                where realtime.messages.topic = 'direct-typing:' || c.id::text
                  and public.can_access_conversation(c.id))
  )
  with check (
    extension = 'presence'
    and exists (select 1 from public.direct_conversations c
                where realtime.messages.topic = 'direct-typing:' || c.id::text
                  and public.can_access_conversation(c.id))
  );

-- Inbox list: direct chats and groups in one list, newest activity
-- first. Groups carry member ids/usernames for presence and search.
drop function if exists public.list_direct_conversations();
create function public.list_direct_conversations()
returns table (
  conversation_id uuid, peer_id uuid, display_name text, username text,
  avatar_url text, last_message text, last_message_at timestamptz,
  unread_count bigint, kind text, group_name text, member_count bigint,
  is_creator boolean, member_ids uuid[], member_usernames text[],
  last_sender_username text
)
language sql security definer set search_path = ''
as $$
  with retention as (
    select make_interval(days => coalesce(
      (select case when value ~ '^[0-9]{1,4}$'
                   then least(value::integer, 3650) end
       from public.site_settings
       where key = 'private_message_retention_days'), 7)) as window
  ),
  rows as (
    select c.id as conversation_id, p.id as peer_id,
      coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text
        as display_name,
      p.username::text as username, p.avatar_url::text as avatar_url,
      lm.body as last_message, lm.created_at as last_message_at,
      (select count(*) from public.direct_messages m, retention r
       where m.conversation_id = c.id and m.sender_id <> auth.uid()
         and m.created_at > case when c.user_one = auth.uid()
                                 then c.last_read_one_at
                                 else c.last_read_two_at end
         and m.created_at >= now() - r.window) as unread_count,
      'direct'::text as kind, null::text as group_name,
      2::bigint as member_count, false as is_creator,
      null::uuid[] as member_ids, null::text[] as member_usernames,
      lm.sender_username as last_sender_username,
      coalesce(lm.created_at, c.created_at) as activity_at
    from public.direct_conversations c
    join public.user_profiles p
      on p.id = case when c.user_one = auth.uid() then c.user_two
                     else c.user_one end
    left join lateral (
      select m.body, m.created_at, sp.username as sender_username
      from public.direct_messages m
      left join public.user_profiles sp on sp.id = m.sender_id
      cross join retention r
      where m.conversation_id = c.id and m.created_at >= now() - r.window
      order by m.created_at desc, m.id desc limit 1
    ) lm on true
    where c.kind = 'direct' and auth.uid() in (c.user_one, c.user_two)
      and p.is_active = true
    union all
    select c.id, null::uuid, c.group_name, null::text, null::text,
      lm.body, lm.created_at,
      (select count(*) from public.direct_messages m, retention r
       where m.conversation_id = c.id and m.sender_id <> auth.uid()
         and m.created_at > me.last_read_at
         and m.created_at >= now() - r.window),
      'group'::text, c.group_name,
      (select count(*) from public.conversation_members mm
       where mm.conversation_id = c.id),
      me.role = 'creator',
      (select array_agg(mm.user_id) from public.conversation_members mm
       where mm.conversation_id = c.id),
      (select array_agg(mp.username order by mp.username)
       from public.conversation_members mm
       join public.user_profiles mp on mp.id = mm.user_id
       where mm.conversation_id = c.id and mp.username is not null),
      lm.sender_username,
      coalesce(lm.created_at, c.created_at)
    from public.direct_conversations c
    join public.conversation_members me
      on me.conversation_id = c.id and me.user_id = auth.uid()
    join public.user_profiles my_profile
      on my_profile.id = auth.uid() and my_profile.is_active = true
    left join lateral (
      select m.body, m.created_at, sp.username as sender_username
      from public.direct_messages m
      left join public.user_profiles sp on sp.id = m.sender_id
      cross join retention r
      where m.conversation_id = c.id and m.created_at >= now() - r.window
      order by m.created_at desc, m.id desc limit 1
    ) lm on true
    where c.kind = 'group'
  )
  select conversation_id, peer_id, display_name, username, avatar_url,
         last_message, last_message_at, unread_count, kind, group_name,
         member_count, is_creator, member_ids, member_usernames,
         last_sender_username
  from rows order by activity_at desc
$$;
revoke all on function public.list_direct_conversations() from public, anon;
grant execute on function public.list_direct_conversations() to authenticated;

create or replace function public.mark_direct_conversation_read(p_conversation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_kind text;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required to mark a conversation read.';
  end if;
  select kind into v_kind from public.direct_conversations
  where id = p_conversation_id and public.can_access_conversation(id);
  if v_kind is null then
    raise exception 'Conversation not found or you do not have permission to access it.';
  end if;
  if v_kind = 'group' then
    update public.conversation_members
    set last_read_at = greatest(last_read_at, now())
    where conversation_id = p_conversation_id and user_id = auth.uid();
  else
    update public.direct_conversations
    set last_read_one_at = case when user_one = auth.uid()
                                then greatest(last_read_one_at, now())
                                else last_read_one_at end,
        last_read_two_at = case when user_two = auth.uid()
                                then greatest(last_read_two_at, now())
                                else last_read_two_at end
    where id = p_conversation_id;
  end if;
end;
$$;
revoke all on function public.mark_direct_conversation_read(uuid) from public, anon;
grant execute on function public.mark_direct_conversation_read(uuid) to authenticated;

create or replace function public.get_unread_direct_message_count()
returns bigint
language sql stable security definer set search_path = ''
as $$
  with retention as (
    select make_interval(days => coalesce(
      (select case when value ~ '^[0-9]{1,4}$'
                   then least(value::integer, 3650) end
       from public.site_settings
       where key = 'private_message_retention_days'), 7)) as window
  )
  select count(distinct c.id)
  from public.direct_messages m
  join public.direct_conversations c on c.id = m.conversation_id
  join public.user_profiles me on me.id = auth.uid() and me.is_active = true
  cross join retention r
  where m.sender_id <> auth.uid()
    and m.created_at >= now() - r.window
    and not exists (select 1 from public.direct_conversation_preferences pref
                    where pref.conversation_id = c.id
                      and pref.user_id = auth.uid() and pref.is_muted)
    and (
      (c.kind = 'direct' and auth.uid() in (c.user_one, c.user_two)
        and exists (select 1 from public.user_profiles peer
                    where peer.id = case when c.user_one = auth.uid()
                                         then c.user_two else c.user_one end
                      and peer.is_active = true)
        and m.created_at > case when c.user_one = auth.uid()
                                then c.last_read_one_at
                                else c.last_read_two_at end)
      or (c.kind = 'group' and exists (
            select 1 from public.conversation_members mem
            where mem.conversation_id = c.id and mem.user_id = auth.uid()
              and m.created_at > mem.last_read_at))
    )
$$;
revoke all on function public.get_unread_direct_message_count() from public, anon;
grant execute on function public.get_unread_direct_message_count() to authenticated;

-- Deleting a whole conversation stays a direct-chat action; groups
-- are left instead, so one person cannot wipe a group for everyone.
create or replace function public.delete_direct_conversation(p_conversation_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  removed_count integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required to delete a conversation.';
  end if;
  delete from public.direct_conversations
  where id = p_conversation_id and kind = 'direct'
    and auth.uid() in (user_one, user_two);
  get diagnostics removed_count = row_count;
  if removed_count = 0 then
    raise exception 'Conversation not found or you do not have permission to delete it.';
  end if;
  return true;
end;
$$;
revoke all on function public.delete_direct_conversation(uuid) from public, anon;
grant execute on function public.delete_direct_conversation(uuid) to authenticated;

-- Forwarding works into and out of groups too.
create or replace function public.forward_direct_message(
  p_message_id bigint, p_conversation_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_body text;
  v_source uuid;
  v_new_id bigint;
begin
  if v_sender is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_forward_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  select m.body, m.conversation_id into v_body, v_source
    from public.direct_messages m
   where m.id = p_message_id
     and m.deleted_at is null
     and char_length(trim(m.body)) between 1 and 2000
     and public.can_access_conversation(m.conversation_id);
  if v_body is null or p_conversation_id is null
     or p_conversation_id = v_source then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.direct_messages (conversation_id, sender_id, body)
  values (p_conversation_id, v_sender, v_body)
  returning id into v_new_id;
  insert into public.message_forward_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.message_forward_daily.uses + 1;
  perform public.bump_lifetime_stat('message_forwards');
  return jsonb_build_object('status', 'sent', 'messageId', v_new_id);
end;
$$;
revoke all on function public.forward_direct_message(bigint, uuid) from public, anon;
grant execute on function public.forward_direct_message(bigint, uuid) to authenticated;

-- Group management RPCs. Member cap mirrors MESSAGES.groups.maxMembers
-- in scripts/config.js; change both together.
create or replace function public.create_group_conversation(
  p_name text, p_usernames text[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_name text := trim(coalesce(p_name, ''));
  v_wanted text[];
  v_found uuid[];
  v_missing text[];
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_groups_enabled',
                           'private_messages_enabled') and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if char_length(v_name) not between 1 and 60 then
    return jsonb_build_object('status', 'invalid_name');
  end if;
  if not exists (select 1 from public.user_profiles
                 where id = v_me and is_active = true
                   and nullif(trim(username), '') is not null) then
    return jsonb_build_object('status', 'invalid');
  end if;
  select array_agg(distinct lower(trim(both '@' from u)))
    into v_wanted
    from unnest(coalesce(p_usernames, '{}')) as u
   where trim(both '@' from u) <> '';
  if v_wanted is null or array_length(v_wanted, 1) < 2 then
    return jsonb_build_object('status', 'too_few');
  end if;
  if array_length(v_wanted, 1) > 49 then
    return jsonb_build_object('status', 'too_many');
  end if;
  select array_agg(p.id), array_agg(w) filter (where p.id is null)
    into v_found, v_missing
    from unnest(v_wanted) as w
    left join public.user_profiles p
      on lower(p.username) = w and p.is_active = true
         and p.is_discoverable = true and p.id <> v_me;
  if v_missing is not null then
    return jsonb_build_object('status', 'unknown', 'usernames', v_missing);
  end if;
  insert into public.direct_conversations (kind, group_name, created_by)
  values ('group', v_name, v_me)
  returning id into v_id;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_id, v_me, 'creator');
  insert into public.conversation_members (conversation_id, user_id, role)
  select v_id, member_id, 'member' from unnest(v_found) as member_id;
  insert into public.message_group_daily (day, groups_created)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set groups_created = public.message_group_daily.groups_created + 1;
  perform public.bump_lifetime_stat('message_groups_created');
  return jsonb_build_object('status', 'created', 'conversationId', v_id);
end;
$$;
revoke all on function public.create_group_conversation(text, text[]) from public, anon;
grant execute on function public.create_group_conversation(text, text[]) to authenticated;

create or replace function public.list_group_members(p_conversation_id uuid)
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  role text, joined_at timestamptz, last_read_at timestamptz
)
language sql security definer set search_path = ''
as $$
  select m.user_id, p.username::text,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.avatar_url::text, m.role, m.joined_at, m.last_read_at
  from public.conversation_members m
  join public.user_profiles p on p.id = m.user_id
  where m.conversation_id = p_conversation_id
    and public.can_access_conversation(p_conversation_id)
    and exists (select 1 from public.direct_conversations c
                where c.id = p_conversation_id and c.kind = 'group')
  order by (m.role = 'creator') desc, p.username
$$;
revoke all on function public.list_group_members(uuid) from public, anon;
grant execute on function public.list_group_members(uuid) to authenticated;

create or replace function public.add_group_member(
  p_conversation_id uuid, p_username text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_target uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_groups_enabled',
                           'private_messages_enabled') and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if not exists (select 1 from public.conversation_members
                 where conversation_id = p_conversation_id
                   and user_id = auth.uid() and role = 'creator') then
    return jsonb_build_object('status', 'invalid');
  end if;
  select id into v_target from public.user_profiles
  where lower(username) = lower(trim(both '@' from coalesce(p_username, '')))
    and is_active = true and is_discoverable = true;
  if v_target is null then
    return jsonb_build_object('status', 'unknown');
  end if;
  if exists (select 1 from public.conversation_members
             where conversation_id = p_conversation_id
               and user_id = v_target) then
    return jsonb_build_object('status', 'already_member');
  end if;
  if (select count(*) from public.conversation_members
      where conversation_id = p_conversation_id) >= 50 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (p_conversation_id, v_target, 'member');
  return jsonb_build_object('status', 'added');
end;
$$;
revoke all on function public.add_group_member(uuid, text) from public, anon;
grant execute on function public.add_group_member(uuid, text) to authenticated;

create or replace function public.remove_group_member(
  p_conversation_id uuid, p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  removed_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_user_id = auth.uid() then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (select 1 from public.conversation_members
                 where conversation_id = p_conversation_id
                   and user_id = auth.uid() and role = 'creator') then
    return jsonb_build_object('status', 'invalid');
  end if;
  delete from public.conversation_members
  where conversation_id = p_conversation_id and user_id = p_user_id
    and role = 'member';
  get diagnostics removed_count = row_count;
  if removed_count = 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'removed');
end;
$$;
revoke all on function public.remove_group_member(uuid, uuid) from public, anon;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;

create or replace function public.leave_group_conversation(p_conversation_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_role text;
  v_next uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  if v_role is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  delete from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  if v_role = 'creator' then
    select user_id into v_next from public.conversation_members
    where conversation_id = p_conversation_id
    order by joined_at, user_id limit 1;
    if v_next is null then
      delete from public.direct_conversations
      where id = p_conversation_id and kind = 'group';
      return jsonb_build_object('status', 'left_deleted');
    end if;
    update public.conversation_members set role = 'creator'
    where conversation_id = p_conversation_id and user_id = v_next;
    update public.direct_conversations set created_by = v_next
    where id = p_conversation_id;
  end if;
  return jsonb_build_object('status', 'left');
end;
$$;
revoke all on function public.leave_group_conversation(uuid) from public, anon;
grant execute on function public.leave_group_conversation(uuid) to authenticated;

create or replace function public.rename_group_conversation(
  p_conversation_id uuid, p_name text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_groups_enabled' and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if char_length(v_name) not between 1 and 60 then
    return jsonb_build_object('status', 'invalid_name');
  end if;
  if not exists (select 1 from public.conversation_members
                 where conversation_id = p_conversation_id
                   and user_id = auth.uid() and role = 'creator') then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.direct_conversations set group_name = v_name
  where id = p_conversation_id and kind = 'group';
  return jsonb_build_object('status', 'renamed');
end;
$$;
revoke all on function public.rename_group_conversation(uuid, text) from public, anon;
grant execute on function public.rename_group_conversation(uuid, text) to authenticated;

-- Count group messages for Admin (daily IST + lifetime, never decremented).
create or replace function public.count_group_message()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.direct_conversations c
             where c.id = new.conversation_id and c.kind = 'group') then
    insert into public.message_group_daily (day, group_messages)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set group_messages = public.message_group_daily.group_messages + 1;
    perform public.bump_lifetime_stat('message_group_messages');
  end if;
  return new;
end;
$$;
drop trigger if exists direct_messages_count_group on public.direct_messages;
create trigger direct_messages_count_group
  after insert on public.direct_messages
  for each row execute function public.count_group_message();

create or replace function public.admin_message_group_stats()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupsTotal', public.lifetime_stat('message_groups_created'),
    'groupsToday', coalesce(
      (select groups_created from public.message_group_daily
       where day = ist_today), 0),
    'groupsNow', (select count(*) from public.direct_conversations
                  where kind = 'group'),
    'groupMembers', (select count(*) from public.conversation_members),
    'groupMessages', public.lifetime_stat('message_group_messages'),
    'groupMessagesToday', coalesce(
      (select group_messages from public.message_group_daily
       where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_message_group_stats() from public, anon;
grant execute on function public.admin_message_group_stats() to authenticated;

-- Live member changes (add/remove/leave) for open group threads.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'conversation_members') then
    alter publication supabase_realtime add table public.conversation_members;
  end if;
end;
$$;

notify pgrst, 'reload schema';
