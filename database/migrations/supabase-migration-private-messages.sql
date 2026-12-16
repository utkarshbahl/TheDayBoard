-- Run in the Supabase SQL editor after the user profiles and social admin migrations.
-- Adds private, text-only direct messages with participant-only row access.

insert into public.site_settings (key, value)
values ('private_messages_enabled', 'true')
on conflict (key) do nothing;

alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

insert into public.site_section_visibility (section_key, is_public)
values ('people-messages', true)
on conflict (section_key) do nothing;

create table if not exists public.direct_conversations (
  id uuid primary key default gen_random_uuid(),
  user_one uuid not null references auth.users(id) on delete cascade,
  user_two uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (user_one < user_two and user_one <> user_two),
  unique (user_one, user_two)
);

create table if not exists public.direct_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists direct_messages_conversation_created_idx
  on public.direct_messages (conversation_id, created_at desc);
create index if not exists direct_messages_sender_created_idx
  on public.direct_messages (sender_id, created_at desc);

alter table public.direct_conversations enable row level security;
alter table public.direct_messages enable row level security;
grant select, insert on public.direct_conversations to authenticated;
grant select, insert, delete on public.direct_messages to authenticated;
grant usage, select on sequence public.direct_messages_id_seq to authenticated;

-- These checks need to inspect the other participant's profile despite the
-- profile table's own-profile-only RLS policy. Keep the helpers narrow and
-- callable only by signed-in users.
create or replace function public.can_start_direct_conversation(p_peer_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    auth.uid() is not null
    and auth.uid() <> p_peer_id
    and exists (select 1 from public.user_profiles me where me.id = auth.uid() and me.is_active = true)
    and exists (select 1 from public.user_profiles peer where peer.id = p_peer_id and peer.is_active = true and peer.is_discoverable = true)
    and exists (select 1 from public.site_settings s where s.key = 'private_messages_enabled' and s.value = 'true'),
    false
  )
$$;
revoke all on function public.can_start_direct_conversation(uuid) from public;
grant execute on function public.can_start_direct_conversation(uuid) to authenticated;

create or replace function public.can_access_direct_conversation(p_user_one uuid, p_user_two uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    auth.uid() in (p_user_one, p_user_two)
    and exists (select 1 from public.user_profiles a where a.id = p_user_one and a.is_active = true)
    and exists (select 1 from public.user_profiles b where b.id = p_user_two and b.is_active = true),
    false
  )
$$;
revoke all on function public.can_access_direct_conversation(uuid, uuid) from public;
grant execute on function public.can_access_direct_conversation(uuid, uuid) to authenticated;

drop policy if exists "Participants can view direct conversations" on public.direct_conversations;
create policy "Participants can view direct conversations" on public.direct_conversations
for select to authenticated using (
  public.can_access_direct_conversation(user_one, user_two)
);

drop policy if exists "Users can start a conversation with discoverable people" on public.direct_conversations;
create policy "Users can start a conversation with discoverable people" on public.direct_conversations
for insert to authenticated with check (
  auth.uid() in (user_one, user_two)
  and public.can_start_direct_conversation(case when user_one = auth.uid() then user_two else user_one end)
);

drop policy if exists "Conversation participants can read messages" on public.direct_messages;
create policy "Conversation participants can read messages" on public.direct_messages
for select to authenticated using (exists (
  select 1 from public.direct_conversations c
  where c.id = conversation_id and public.can_access_direct_conversation(c.user_one, c.user_two)
));

drop policy if exists "Participants can send direct messages" on public.direct_messages;
create policy "Participants can send direct messages" on public.direct_messages
for insert to authenticated with check (
  sender_id = auth.uid()
  and char_length(trim(body)) between 1 and 2000
  and exists (select 1 from public.site_settings s where s.key = 'private_messages_enabled' and s.value = 'true')
  and exists (select 1 from public.direct_conversations c where c.id = conversation_id and public.can_access_direct_conversation(c.user_one, c.user_two))
);

drop policy if exists "Admins can delete direct messages" on public.direct_messages;
create policy "Admins can delete direct messages" on public.direct_messages
for delete to authenticated using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.prepare_direct_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.sender_id <> auth.uid() then raise exception 'You can only send messages as yourself.'; end if;
  if not exists (select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active = true) then raise exception 'An active profile is required to send messages.'; end if;
  if (select count(*) from public.direct_messages m where m.sender_id = auth.uid() and m.created_at > now() - interval '1 minute') >= 30 then raise exception 'Please wait before sending more messages.'; end if;
  new.body := left(trim(new.body), 2000);
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists direct_message_prepare on public.direct_messages;
create trigger direct_message_prepare before insert on public.direct_messages
for each row execute function public.prepare_direct_message();

create or replace function public.list_direct_conversations()
returns table (conversation_id uuid, peer_id uuid, display_name text, username text, avatar_url text, last_message text, last_message_at timestamptz)
language sql security definer set search_path = '' as $$
  select c.id, p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.username::text, p.avatar_url::text,
    (select m.body from public.direct_messages m where m.conversation_id = c.id order by m.created_at desc limit 1),
    (select m.created_at from public.direct_messages m where m.conversation_id = c.id order by m.created_at desc limit 1)
  from public.direct_conversations c
  join public.user_profiles p on p.id = case when c.user_one = auth.uid() then c.user_two else c.user_one end
  where auth.uid() in (c.user_one, c.user_two) and p.is_active = true
  order by coalesce((select max(m.created_at) from public.direct_messages m where m.conversation_id = c.id), c.created_at) desc
$$;
revoke all on function public.list_direct_conversations() from public;
grant execute on function public.list_direct_conversations() to authenticated;

create or replace function public.admin_list_direct_messages()
returns table (id bigint, conversation_id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then raise exception 'Administrator access required'; end if;
  return query select m.id, m.conversation_id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    m.body, m.created_at
  from public.direct_messages m left join public.user_profiles p on p.id = m.sender_id
  order by m.created_at desc limit 200;
end;
$$;
revoke all on function public.admin_list_direct_messages() from public;
grant execute on function public.admin_list_direct_messages() to authenticated;

create or replace function public.admin_clear_direct_messages()
returns integer language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then raise exception 'Administrator access required'; end if;
  delete from public.direct_messages;
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.admin_clear_direct_messages() from public;
grant execute on function public.admin_clear_direct_messages() to authenticated;

notify pgrst, 'reload schema';
