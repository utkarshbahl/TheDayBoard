-- Purge stale display-name labels + dead presence rows (Jam shows @ only)
update public.listening_members m set display_name = '@' || p.username
from public.user_profiles p where p.id = m.user_id and p.username is not null
  and m.display_name is distinct from '@' || p.username;
update public.listening_rooms r set host_name = '@' || p.username
from public.user_profiles p where p.id = r.host_id and p.username is not null
  and r.host_name is distinct from '@' || p.username;
update public.listening_messages m set sender_name = '@' || p.username
from public.user_profiles p where p.id = m.sender_id and p.username is not null
  and m.sender_name is distinct from '@' || p.username;
update public.listening_queue q set added_by_name = '@' || p.username
from public.user_profiles p where p.id = q.added_by and p.username is not null
  and q.added_by_name is distinct from '@' || p.username;
delete from public.listening_members where last_seen_at < now() - interval '35 seconds';
select (select count(*) from public.listening_members where display_name not like '@%') as member_names_left,
       (select count(*) from public.listening_rooms where host_name not like '@%') as room_names_left,
       (select count(*) from public.listening_members) as members_left;
