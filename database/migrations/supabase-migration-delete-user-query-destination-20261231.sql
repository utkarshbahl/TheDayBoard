-- Fix: "query has no destination for result data" on admin delete user.
-- The live _delete_user_completely had a stray bare
--   select set_config('storage.allow_delete_query','true',true);
-- after the correct PERFORM version. PL/pgSQL rejects a SELECT with no
-- INTO/PERFORM destination, so every delete failed before removing anything.
-- This recreates the function exactly as live, minus that one line.

create or replace function public._delete_user_completely(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
begin
  select email into target_email from auth.users where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;

  -- Jam stats events for rooms this user hosted (rooms themselves cascade).
  delete from public.listening_events
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);
  delete from public.listening_history
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);

  -- Uploaded files: avatars under <user_id>/..., message attachments owned.
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects
   where owner = p_user_id
      or (bucket_id = 'avatars' and name like p_user_id::text || '/%');

  -- Auth delete cascades profile/Jam/games/bus/push/logs.
  delete from auth.users where id = p_user_id;
end;
$$;

revoke all on function public._delete_user_completely(uuid) from public, anon, authenticated;
