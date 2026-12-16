-- Run in the Supabase SQL Editor after the private-messages and unread migrations.
-- Enables live message/read updates, participant-only typing presence, and rate-limit indexing.

do $$
begin
  if to_regclass('public.direct_messages') is null then
    raise exception 'Run supabase-migration-private-messages.sql before this migration.';
  end if;
  if to_regclass('public.direct_conversations') is null then
    raise exception 'Run supabase-migration-private-messages.sql before this migration.';
  end if;

  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'Supabase Realtime publication is unavailable; message updates will use periodic refresh.';
    return;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'direct_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.direct_messages';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'direct_conversations'
  ) then
    execute 'alter publication supabase_realtime add table public.direct_conversations';
  end if;
end;
$$;

create index if not exists direct_messages_sender_created_idx
  on public.direct_messages (sender_id, created_at desc);

drop policy if exists "Conversation participants can join typing presence" on realtime.messages;
create policy "Conversation participants can join typing presence" on realtime.messages
for all to authenticated
using (
  extension = 'presence'
  and exists (
    select 1
    from public.direct_conversations c
    where topic = 'direct-typing:' || c.id::text
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  )
)
with check (
  extension = 'presence'
  and exists (
    select 1
    from public.direct_conversations c
    where topic = 'direct-typing:' || c.id::text
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  )
);
