-- Identity labels show the @username, not the display name.
-- Stored single-label snapshots (Jam host/members/chat/queue,
-- Games presence, Bus riders) are rewritten to the @handle;
-- new writes already store the @handle from the client.
-- Profile display names themselves are untouched.

update public.listening_rooms r
set host_name = '@' || p.username
from public.user_profiles p
where p.id = r.host_id and p.username is not null
  and r.host_name not like '@%';

update public.listening_members m
set display_name = '@' || p.username
from public.user_profiles p
where p.id = m.user_id and p.username is not null
  and m.display_name not like '@%';

update public.listening_messages m
set sender_name = '@' || p.username
from public.user_profiles p
where p.id = m.sender_id and p.username is not null
  and m.sender_name not like '@%';

update public.listening_queue q
set added_by_name = '@' || p.username
from public.user_profiles p
where p.id = q.added_by and p.username is not null
  and q.added_by_name not like '@%';

update public.game_presence g
set display_name = '@' || p.username
from public.user_profiles p
where p.id = g.user_id and p.username is not null
  and g.display_name not like '@%';

update public.bus_live_shares b
set display_name = '@' || p.username
from public.user_profiles p
where p.id = b.user_id and p.username is not null
  and b.display_name not like '@%';

-- Jam event history (Admin top hosts) has no user id; rewrite only
-- where the stored name matches exactly one profile.
update public.listening_events e
set host_name = '@' || p.username
from public.user_profiles p
where e.host_name = p.display_name
  and e.host_name not like '@%'
  and p.username is not null
  and (select count(*) from public.user_profiles p2
       where p2.display_name = p.display_name) = 1;

update public.listening_events e
set actor_name = '@' || p.username
from public.user_profiles p
where e.actor_name = p.display_name
  and e.actor_name not like '@%'
  and p.username is not null
  and (select count(*) from public.user_profiles p2
       where p2.display_name = p.display_name) = 1;

-- Admin message list shows the sender's @username
-- (7-day retention window kept).
create or replace function public.admin_list_direct_messages()
returns table (id bigint, conversation_id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
  select m.id, m.conversation_id,
    coalesce('@' || p.username, '@unknown')::text,
    m.body, m.created_at
  from public.direct_messages m
  left join public.user_profiles p on p.id = m.sender_id
  where m.created_at >= now() - interval '7 days'
  order by m.created_at desc limit 200;
end;
$$;
revoke all on function public.admin_list_direct_messages() from public;
grant execute on function public.admin_list_direct_messages() to authenticated;

notify pgrst, 'reload schema';
