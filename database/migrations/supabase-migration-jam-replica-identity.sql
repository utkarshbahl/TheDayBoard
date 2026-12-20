-- Realtime DELETE events must carry the room code so clients only
-- leave when their own room ends (default identity sends PK only /
-- empty old payload, which bounced hosts back to the lobby).
alter table public.listening_rooms replica identity full;
