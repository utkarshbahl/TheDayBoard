-- Jam: room codes completely random, never sequential-ish.
-- Replaces random() (per-session PRNG) with a crypto-strong draw from
-- gen_random_uuid() (CSPRNG). 20 bits give 0..1048575; values >=
-- 1000000 are rejected and redrawn, so every 6-digit code
-- 000000..999999 is exactly equally likely (no modulo bias).
-- Collision with an existing room retries with a fresh code.

create or replace function public.create_listening_room(p_host_name text)
returns public.listening_rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := (select auth.uid());
  existing public.listening_rooms%rowtype;
  created public.listening_rooms%rowtype;
  new_code text;
  draw integer;
  attempt integer;
begin
  if caller is null then
    raise exception 'Sign in required';
  end if;
  if p_host_name is null or char_length(btrim(p_host_name)) not between 1 and 80 then
    raise exception 'Invalid host name';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  delete from public.listening_rooms
  where host_id = caller and expires_at <= now();
  select * into existing from public.listening_rooms
  where host_id = caller and expires_at > now()
  order by created_at desc limit 1;
  if found then
    return existing;
  end if;
  for attempt in 1..50 loop
    -- Rejection sampling: redraw until the 20-bit draw is < 1000000.
    loop
      draw := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5))::bit(20)::integer;
      exit when draw < 1000000;
    end loop;
    new_code := lpad(draw::text, 6, '0');
    begin
      insert into public.listening_rooms (code, host_id, host_name, expires_at)
      values (new_code, caller, btrim(p_host_name), now() + interval '60 minutes')
      returning * into created;
      return created;
    exception when unique_violation then
      -- Code collision (or a concurrent create won): return the
      -- caller's room if one now exists, otherwise retry a new code.
      select * into existing from public.listening_rooms
      where host_id = caller and expires_at > now()
      order by created_at desc limit 1;
      if found then
        return existing;
      end if;
    end;
  end loop;
  raise exception 'Could not create a room right now';
end;
$$;
revoke all on function public.create_listening_room(text) from public;
grant execute on function public.create_listening_room(text) to authenticated;
