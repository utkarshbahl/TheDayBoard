-- Allow Instagram Reels in the shared Jam player, queue, history and events.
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
    check (provider is null or provider in ('youtube', 'spotify', 'instagram', 'apple'));
  alter table public.listening_queue
    add constraint listening_queue_provider_check
    check (provider in ('youtube', 'spotify', 'instagram'));
  alter table public.listening_history
    add constraint listening_history_provider_check
    check (provider is null or provider in ('youtube', 'spotify', 'instagram'));
  alter table public.listening_events
    add constraint listening_events_provider_check
    check (provider is null or provider in ('youtube', 'spotify', 'instagram', 'apple'));
end;
$$;
