-- Align Jam peak-listener computation with the 35s presence window
-- (memberHeartbeatMs 10s / memberStaleMs 35s in scripts/config.js).
-- record_listening_event still used 90s, overcounting peak listeners.
do $$
declare
  def text;
begin
  select pg_get_functiondef(oid) into def
  from pg_proc
  where proname = 'record_listening_event'
    and pronamespace = 'public'::regnamespace;
  if def is not null and def like '%interval ''90 seconds''%' then
    execute replace(def, 'interval ''90 seconds''', 'interval ''35 seconds''');
  end if;
end $$;
