-- Run or re-run in Supabase after the private-messages and retention migrations.
-- Tracks unread messages independently for each conversation participant.

alter table public.direct_conversations
  add column if not exists last_read_one_at timestamptz not null default now(),
  add column if not exists last_read_two_at timestamptz not null default now();

drop function if exists public.list_direct_conversations();
create function public.list_direct_conversations()
returns table (
  conversation_id uuid,
  peer_id uuid,
  display_name text,
  username text,
  avatar_url text,
  last_message text,
  last_message_at timestamptz,
  unread_count bigint
)
language sql
security definer
set search_path = ''
as $$
  select
    c.id,
    p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.username::text,
    p.avatar_url::text,
    (select m.body
      from public.direct_messages m
      where m.conversation_id = c.id
        and m.created_at >= now() - interval '7 days'
      order by m.created_at desc limit 1),
    (select m.created_at
      from public.direct_messages m
      where m.conversation_id = c.id
        and m.created_at >= now() - interval '7 days'
      order by m.created_at desc limit 1),
    (select count(*)
      from public.direct_messages m
      where m.conversation_id = c.id
        and m.sender_id <> auth.uid()
        and m.created_at > case
          when c.user_one = auth.uid() then c.last_read_one_at
          else c.last_read_two_at
        end
        and m.created_at >= now() - interval '7 days')
  from public.direct_conversations c
  join public.user_profiles p
    on p.id = case when c.user_one = auth.uid() then c.user_two else c.user_one end
  where auth.uid() in (c.user_one, c.user_two)
    and p.is_active = true
  order by coalesce(
    (select max(m.created_at)
      from public.direct_messages m
      where m.conversation_id = c.id
        and m.created_at >= now() - interval '7 days'),
    c.created_at
  ) desc
$$;
revoke all on function public.list_direct_conversations() from public;
grant execute on function public.list_direct_conversations() to authenticated;

create or replace function public.mark_direct_conversation_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Sign in is required to mark a conversation read.';
  end if;

  update public.direct_conversations
  set
    last_read_one_at = case
      when user_one = current_user_id then greatest(last_read_one_at, now())
      else last_read_one_at
    end,
    last_read_two_at = case
      when user_two = current_user_id then greatest(last_read_two_at, now())
      else last_read_two_at
    end
  where id = p_conversation_id
    and current_user_id in (user_one, user_two);

  if not found then
    raise exception 'Conversation not found or you do not have permission to access it.';
  end if;
end;
$$;
revoke all on function public.mark_direct_conversation_read(uuid) from public, anon;
grant execute on function public.mark_direct_conversation_read(uuid) to authenticated;

-- The navigation badge counts distinct people with unread conversations, not messages.
create or replace function public.get_unread_direct_message_count()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct c.id)
  from public.direct_messages m
  join public.direct_conversations c on c.id = m.conversation_id
  join public.user_profiles me on me.id = auth.uid() and me.is_active = true
  join public.user_profiles peer
    on peer.id = case when c.user_one = auth.uid() then c.user_two else c.user_one end
    and peer.is_active = true
  where auth.uid() in (c.user_one, c.user_two)
    and m.sender_id <> auth.uid()
    and m.created_at > case
      when c.user_one = auth.uid() then c.last_read_one_at
      else c.last_read_two_at
    end
    and m.created_at >= now() - interval '7 days'
$$;
revoke all on function public.get_unread_direct_message_count() from public, anon;
grant execute on function public.get_unread_direct_message_count() to authenticated;

notify pgrst, 'reload schema';
