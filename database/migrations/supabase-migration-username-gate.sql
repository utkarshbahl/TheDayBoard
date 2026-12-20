-- Username gate: no silent auto-assignment for future users.
-- Existing assigned usernames are kept. Identity features (Jam,
-- Games, People/Messages, Split linked, Coding) prompt inline to
-- create a username and block use until one is set. Display names
-- are what the site shows again, so stored identity snapshots that
-- were rewritten to @username go back to the display name.

drop trigger if exists user_profiles_assign_username on public.user_profiles;
drop function if exists public.assign_username_if_missing();
drop function if exists public.ensure_my_username();
drop function if exists public.generate_available_username(text, text, uuid);
drop function if exists public.username_candidates(text, text);
drop function if exists public.username_slug(text);

-- create_profile_on_signup() stays: new sign-ups get a profile row
-- with their display name, but username stays null until they pick
-- one in an identity feature or in Profile.

update public.listening_rooms r
set host_name = p.display_name
from public.user_profiles p
where p.id = r.host_id
  and nullif(trim(p.display_name), '') is not null
  and r.host_name like '@%';

update public.listening_members m
set display_name = p.display_name
from public.user_profiles p
where p.id = m.user_id
  and nullif(trim(p.display_name), '') is not null
  and m.display_name like '@%';

update public.listening_messages m
set sender_name = p.display_name
from public.user_profiles p
where p.id = m.sender_id
  and nullif(trim(p.display_name), '') is not null
  and m.sender_name like '@%';

update public.listening_queue q
set added_by_name = p.display_name
from public.user_profiles p
where p.id = q.added_by
  and nullif(trim(p.display_name), '') is not null
  and q.added_by_name like '@%';

update public.game_presence g
set display_name = p.display_name
from public.user_profiles p
where p.id = g.user_id
  and nullif(trim(p.display_name), '') is not null
  and g.display_name like '@%';

update public.bus_live_shares b
set display_name = p.display_name
from public.user_profiles p
where p.id = b.user_id
  and nullif(trim(p.display_name), '') is not null
  and b.display_name like '@%';

-- Admin message list shows the sender's display name again.
create or replace function public.admin_list_direct_messages()
returns table (id bigint, conversation_id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query select m.id, m.conversation_id,
    coalesce(nullif(trim(p.display_name), ''), '@' || p.username, 'Student')::text,
    m.body, m.created_at
  from public.direct_messages m
  left join public.user_profiles p on p.id = m.sender_id
  order by m.created_at desc limit 200;
end;
$$;
revoke all on function public.admin_list_direct_messages() from public;
grant execute on function public.admin_list_direct_messages() to authenticated;

notify pgrst, 'reload schema';
