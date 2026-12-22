-- Admin official inbox: hide welcome-only conversations, show only user replies/unread.

create or replace function public.admin_official_conversations()
returns table (
  conversation_id uuid, user_id uuid, username text, display_name text,
  avatar_url text, last_message text, last_message_at timestamptz,
  reply_count bigint, unread_replies bigint
)
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    select c.id, p.id, p.username::text,
      coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
      p.avatar_url::text,
      (select m.body from public.direct_messages m where m.conversation_id = c.id and m.deleted_at is null
       order by m.created_at desc limit 1),
      (select max(m.created_at) from public.direct_messages m where m.conversation_id = c.id),
      (select count(*) from public.direct_messages m
       where m.conversation_id = c.id and m.sender_id <> official and m.deleted_at is null),
      (select count(*) from public.direct_messages m
       left join public.official_inbox_state s on s.conversation_id = c.id
       where m.conversation_id = c.id and m.sender_id <> official and m.deleted_at is null
         and m.created_at > coalesce(s.last_read_at, '-infinity'::timestamptz))
    from public.direct_conversations c
    join public.user_profiles p
      on p.id = case when c.user_one = official then c.user_two else c.user_one end
    where official in (c.user_one, c.user_two)
      and exists (select 1 from public.direct_messages m
                  where m.conversation_id = c.id and m.sender_id <> official
                    and m.deleted_at is null)
    order by coalesce((select max(m.created_at) from public.direct_messages m where m.conversation_id = c.id), c.created_at) desc;
end;
$$;
revoke all on function public.admin_official_conversations() from public, anon;
grant execute on function public.admin_official_conversations() to authenticated;

