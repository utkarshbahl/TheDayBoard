-- Jam presence: heartbeat is every 10s (LISTENING.memberHeartbeatMs)
-- and a member counts as gone after 35s (LISTENING.memberStaleMs).
-- Admin room/member counts used a 3-minute window, so someone who
-- left kept counting (Vote skip 0/2 for a solo host). Tighten the
-- Admin RPC windows to match the central client tokens.
do $$
declare
  def text;
begin
  select pg_get_functiondef(p.oid) into def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_jam_rooms';
  if def is not null then
    execute replace(def, 'interval ''3 minutes''', 'interval ''35 seconds''');
  end if;

  select pg_get_functiondef(p.oid) into def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_jam_stats';
  if def is not null then
    execute replace(def, 'interval ''90 seconds''', 'interval ''35 seconds''');
  end if;
end;
$$;
