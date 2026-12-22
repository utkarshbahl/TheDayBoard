-- @thedayboard messages delete cleanly: hard delete, no
-- "This message was deleted" tombstone left in the chat.
-- Who may delete what (enforced here, not just in the UI):
--   * an admin, for any message in an official conversation
--     (welcome + replies sent as TheDayBoard from Admin);
--   * a person, for their own message in their official chat.
-- Normal chats keep the existing tombstone behaviour untouched.

-- Deleting the welcome message must not make it re-send: the
-- welcome_messages record (the "already sent once" proof) survives
-- with message_id nulled instead of cascading away.
alter table public.welcome_messages
  alter column message_id drop not null;
do $$
declare
  fk_name text;
begin
  select conname into fk_name
  from pg_constraint
  where conrelid = 'public.welcome_messages'::regclass
    and contype = 'f'
    and pg_get_constraintdef(oid) like '%direct_messages%';
  if fk_name is not null then
    execute format('alter table public.welcome_messages drop constraint %I', fk_name);
  end if;
end $$;
alter table public.welcome_messages
  add constraint welcome_messages_message_id_fkey
  foreign key (message_id) references public.direct_messages (id)
  on delete set null;

-- Hard deletes must reach open chats live (realtime DELETE payload
-- needs the old row, incl. conversation_id, to pass RLS + routing).
alter table public.direct_messages replica identity full;

create or replace function public.delete_official_message(p_message_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
  msg record;
  is_admin boolean := coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') = 'admin';
begin
  if auth.uid() is null or official is null then
    raise exception 'Sign in required.';
  end if;
  select m.id, m.sender_id, m.conversation_id, c.user_one, c.user_two
    into msg
  from public.direct_messages m
  join public.direct_conversations c on c.id = m.conversation_id
  where m.id = p_message_id;
  if not found then
    return false;
  end if;
  if official not in (msg.user_one, msg.user_two) then
    raise exception 'Only messages in the TheDayBoard chat can be deleted this way.';
  end if;
  if not is_admin and msg.sender_id is distinct from auth.uid() then
    raise exception 'You can only delete your own messages here.';
  end if;
  -- reply_to_id is ON DELETE SET NULL and attachments cascade, so
  -- the row simply disappears; no tombstone, no orphan quote text.
  delete from public.direct_messages where id = p_message_id;
  return true;
end;
$$;
revoke all on function public.delete_official_message(bigint) from public, anon;
grant execute on function public.delete_official_message(bigint) to authenticated;

-- Existing tombstones inside official chats go too, so no deletion
-- mark remains anywhere in a @thedayboard conversation.
delete from public.direct_messages m
using public.direct_conversations c
where c.id = m.conversation_id
  and m.deleted_at is not null
  and public.official_user_id() in (c.user_one, c.user_two);

notify pgrst, 'reload schema';
