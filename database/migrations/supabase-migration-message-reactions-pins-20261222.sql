-- Message reactions + pinned messages for direct (1:1) conversations.
-- One reaction per person per message (emoji set mirrors
-- MESSAGES.reactionEmojis in scripts/config.js); up to 3 pins per
-- conversation (MESSAGES.pinnedMaxPerConversation). Participant-only
-- RLS throughout, following the direct_messages policy patterns.

create table if not exists public.direct_message_reactions (
  message_id bigint not null references public.direct_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '👍', '😮', '😢', '🙏')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.direct_message_pins (
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  message_id bigint not null references public.direct_messages(id) on delete cascade,
  pinned_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (conversation_id, message_id)
);

create index if not exists direct_message_reactions_message_idx
  on public.direct_message_reactions (message_id);
create index if not exists direct_message_pins_conversation_idx
  on public.direct_message_pins (conversation_id, created_at);

alter table public.direct_message_reactions enable row level security;
alter table public.direct_message_pins enable row level security;

-- Full replica identity so realtime DELETE events carry the ids the
-- client needs to refresh the open thread.
alter table public.direct_message_reactions replica identity full;
alter table public.direct_message_pins replica identity full;

revoke all on public.direct_message_reactions from public, anon;
revoke all on public.direct_message_pins from public, anon;
grant select, insert, update, delete on public.direct_message_reactions to authenticated;
grant select, insert, delete on public.direct_message_pins to authenticated;

-- Reactions: both participants can see them; each person manages only
-- their own. Adding/changing respects the Admin switch; removing your
-- own reaction always stays possible.
drop policy if exists "Participants read message reactions" on public.direct_message_reactions;
create policy "Participants read message reactions"
  on public.direct_message_reactions for select to authenticated
  using (exists (
    select 1 from public.direct_messages m
    join public.direct_conversations c on c.id = m.conversation_id
    where m.id = direct_message_reactions.message_id
      and m.deleted_at is null
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  ));

drop policy if exists "Users add own message reactions" on public.direct_message_reactions;
create policy "Users add own message reactions"
  on public.direct_message_reactions for insert to authenticated
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
      where s.key = 'private_message_reactions_enabled' and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_reactions.message_id
        and m.deleted_at is null
        and public.can_access_direct_conversation(c.user_one, c.user_two)
    )
  );

drop policy if exists "Users change own message reactions" on public.direct_message_reactions;
create policy "Users change own message reactions"
  on public.direct_message_reactions for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
      where s.key = 'private_message_reactions_enabled' and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_reactions.message_id
        and m.deleted_at is null
        and public.can_access_direct_conversation(c.user_one, c.user_two)
    )
  );

drop policy if exists "Users remove own message reactions" on public.direct_message_reactions;
create policy "Users remove own message reactions"
  on public.direct_message_reactions for delete to authenticated
  using (user_id = auth.uid());

-- Pins: both participants can see, pin and unpin. The pinned message
-- must belong to the conversation and not be deleted.
drop policy if exists "Participants read pinned messages" on public.direct_message_pins;
create policy "Participants read pinned messages"
  on public.direct_message_pins for select to authenticated
  using (exists (
    select 1 from public.direct_conversations c
    where c.id = direct_message_pins.conversation_id
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  ));

drop policy if exists "Participants pin messages" on public.direct_message_pins;
create policy "Participants pin messages"
  on public.direct_message_pins for insert to authenticated
  with check (
    pinned_by = auth.uid()
    and not exists (select 1 from public.site_settings s
      where s.key = 'private_message_pinned_enabled' and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_pins.message_id
        and m.conversation_id = direct_message_pins.conversation_id
        and m.deleted_at is null
        and public.can_access_direct_conversation(c.user_one, c.user_two)
    )
  );

drop policy if exists "Participants unpin messages" on public.direct_message_pins;
create policy "Participants unpin messages"
  on public.direct_message_pins for delete to authenticated
  using (exists (
    select 1 from public.direct_conversations c
    where c.id = direct_message_pins.conversation_id
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  ));

-- Pin limit, enforced in the database (advisory lock per conversation
-- so two simultaneous pins cannot both slip past the count).
create or replace function public.enforce_direct_message_pin_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('direct_message_pins:' || new.conversation_id::text));
  if (select count(*) from public.direct_message_pins
      where conversation_id = new.conversation_id) >= 3 then
    raise exception 'Only 3 messages can be pinned in one conversation';
  end if;
  return new;
end;
$$;

drop trigger if exists direct_message_pins_limit on public.direct_message_pins;
create trigger direct_message_pins_limit
  before insert on public.direct_message_pins
  for each row execute function public.enforce_direct_message_pin_limit();

-- Soft-deleting a message clears its reactions and pin straight away,
-- so nothing stale lingers or counts towards the pin limit.
create or replace function public.clear_message_reactions_and_pin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.direct_message_reactions where message_id = new.id;
    delete from public.direct_message_pins where message_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists direct_messages_clear_reactions_pin on public.direct_messages;
create trigger direct_messages_clear_reactions_pin
  after update of deleted_at on public.direct_messages
  for each row execute function public.clear_message_reactions_and_pin();

-- Live updates for the other participant, same channel pattern as
-- direct_messages itself.
do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'direct_message_reactions') then
    alter publication supabase_realtime add table public.direct_message_reactions;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'direct_message_pins') then
    alter publication supabase_realtime add table public.direct_message_pins;
  end if;
end;
$$;

insert into public.site_settings (key, value) values
  ('private_message_reactions_enabled', 'true'),
  ('private_message_pinned_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.admin_message_reaction_pin_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'reactionsTotal', (select count(*) from public.direct_message_reactions),
    'reactionsToday', (select count(*) from public.direct_message_reactions
      where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'pinnedTotal', (select count(*) from public.direct_message_pins),
    'pinnedConversations', (select count(distinct conversation_id) from public.direct_message_pins)
  );
end;
$$;

revoke all on function public.admin_message_reaction_pin_stats() from public, anon;
grant execute on function public.admin_message_reaction_pin_stats() to authenticated;
