-- Authorize private WebRTC signaling only for active members of a Jam room.
do $$
begin
  if to_regclass('public.listening_members') is null then
    raise exception 'Run the Jam room and Jam admin migrations before this migration.';
  end if;
end;
$$;

drop policy if exists "Active Jam members use private call channels" on realtime.messages;
create policy "Active Jam members use private call channels" on realtime.messages
for all to authenticated
using (
  extension in ('broadcast', 'presence')
  and exists (
    select 1
    from public.listening_members m
    join public.listening_rooms r on r.code = m.room_code
    where topic = 'jam-call-' || m.room_code
      and m.user_id = (select auth.uid())
      and m.last_seen_at > now() - interval '3 minutes'
      and r.expires_at > now()
  )
)
with check (
  extension in ('broadcast', 'presence')
  and exists (
    select 1
    from public.listening_members m
    join public.listening_rooms r on r.code = m.room_code
    where topic = 'jam-call-' || m.room_code
      and m.user_id = (select auth.uid())
      and m.last_seen_at > now() - interval '3 minutes'
      and r.expires_at > now()
  )
);
