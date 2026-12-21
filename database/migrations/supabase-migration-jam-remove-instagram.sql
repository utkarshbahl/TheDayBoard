-- Remove the Jam Instagram provider completely: clear any leftover
-- Instagram tracks, then tighten provider checks to YouTube/Spotify.
do $$
declare
  provider_check record;
begin
  if to_regclass('public.listening_rooms') is null
     or to_regclass('public.listening_queue') is null
     or to_regclass('public.listening_history') is null
     or to_regclass('public.listening_events') is null then
    raise exception 'Run the Jam room, Jam more and Jam admin migrations first.';
  end if;

  update public.listening_rooms
     set provider = null, video_id = null, track_url = null,
         track_title = null, track_subtitle = null,
         track_thumbnail = null, track_duration_seconds = null,
         is_playing = false, position_seconds = 0
   where provider = 'instagram';
  delete from public.listening_queue where provider = 'instagram';
  delete from public.listening_history where provider = 'instagram';
  delete from public.listening_events where provider = 'instagram';

  for provider_check in
    select conrelid::regclass as relation, conname
    from pg_constraint
    where contype = 'c'
      and conrelid in (
        'public.listening_rooms'::regclass,
        'public.listening_queue'::regclass,
        'public.listening_history'::regclass,
        'public.listening_events'::regclass
      )
      and pg_get_constraintdef(oid) ilike '%provider%'
  loop
    execute format('alter table %s drop constraint %I',
      provider_check.relation, provider_check.conname);
  end loop;

  alter table public.listening_rooms
    add constraint listening_rooms_provider_check
    check (provider is null or provider in ('youtube', 'spotify'));
  alter table public.listening_queue
    add constraint listening_queue_provider_check
    check (provider in ('youtube', 'spotify'));
  alter table public.listening_history
    add constraint listening_history_provider_check
    check (provider is null or provider in ('youtube', 'spotify'));
  alter table public.listening_events
    add constraint listening_events_provider_check
    check (provider is null or provider in ('youtube', 'spotify'));
end;
$$;
