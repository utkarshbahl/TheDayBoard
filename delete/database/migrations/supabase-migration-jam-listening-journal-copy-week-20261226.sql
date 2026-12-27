-- Jam listening journal (v540 BIG) + Copy journal week
-- (v540 SMALL). Own private journal entries: a plain-text
-- note and date, optionally linked to a song from your own
-- Jam history (searched on the Jam page) and/or a room code.
-- The song title/artist/room are snapshotted server-side from
-- your own history row, so an entry keeps its song even if
-- history is later trimmed. Weekly (Mon-Sun, IST) summary of
-- your own entries. Nobody else sees it, no public counts,
-- Admin counts only, never notes, songs or rooms. Copy
-- journal week is clipboard-only on the device; only counts
-- of copies and entries in them are recorded (clamped to
-- the caller's real entries this week), never entry text.
-- Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('jam_listening_journal_enabled', 'true'),
  ('jam_listening_journal_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_journal_logged', 0),
  ('jam_journal_edits', 0),
  ('jam_journal_deletes', 0),
  ('jam_journal_views', 0),
  ('jam_journal_copies', 0),
  ('jam_journal_copy_entries', 0)
on conflict (stat_key) do nothing;

create table if not exists public.jam_listening_journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_date date not null,
  note text not null check (char_length(note) between 1 and 500),
  history_id uuid references public.jam_my_history (id)
    on delete set null,
  song_title text check (song_title is null
                         or char_length(song_title) between 1 and 300),
  song_subtitle text check (song_subtitle is null
                            or char_length(song_subtitle) <= 300),
  room_code text check (room_code is null
                        or room_code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jam_journal_entries_user_idx
  on public.jam_listening_journal_entries
  (user_id, entry_date desc);
alter table public.jam_listening_journal_entries
  enable row level security;
revoke all on public.jam_listening_journal_entries
  from public, anon, authenticated;

-- Own journal entries, newest first, with own weekly
-- (Mon-Sun IST) summary and this week's entries (for the
-- copy-week text). Off returns enabled=false, no entries.
create or replace function public.my_jam_listening_journal(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_listening_journal_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'weekEntries', '[]'::jsonb,
      'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('jam_journal_views');
    perform public.bump_daily_stat('jam_journal_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'jam_listening_journal_copy_enabled'
        and value = 'false'),
    'total', (select count(*)
              from public.jam_listening_journal_entries
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.entry_date, 'note', e.note,
               'historyId', e.history_id,
               'songTitle', e.song_title,
               'songSubtitle', e.song_subtitle,
               'roomCode', e.room_code)
             order by e.entry_date desc, e.created_at desc)
      from (select * from public.jam_listening_journal_entries
            where user_id = v_me
            order by entry_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'weekEntries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.entry_date, 'note', e.note,
               'songTitle', e.song_title,
               'songSubtitle', e.song_subtitle,
               'roomCode', e.room_code)
             order by e.entry_date, e.created_at)
      from public.jam_listening_journal_entries e
      where e.user_id = v_me
        and e.entry_date >= v_week
        and e.entry_date < v_week + interval '7 days'),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'weekStart', v_week,
      'weekEntries', (select count(*)
                      from public.jam_listening_journal_entries
                      where user_id = v_me
                        and entry_date >= v_week
                        and entry_date < v_week + interval '7 days'),
      'weekDays', (select count(distinct entry_date)
                   from public.jam_listening_journal_entries
                   where user_id = v_me
                     and entry_date >= v_week
                     and entry_date < v_week + interval '7 days'),
      'weekSongs', (select count(*)
                    from public.jam_listening_journal_entries
                    where user_id = v_me and song_title is not null
                      and entry_date >= v_week
                      and entry_date < v_week + interval '7 days'),
      'weekRooms', (select count(distinct room_code)
                    from public.jam_listening_journal_entries
                    where user_id = v_me and room_code is not null
                      and entry_date >= v_week
                      and entry_date < v_week + interval '7 days'),
      'total', (select count(*)
                from public.jam_listening_journal_entries
                where user_id = v_me),
      'lastDate', (select max(entry_date)
                   from public.jam_listening_journal_entries
                   where user_id = v_me)));
end;
$$;
revoke all on function
  public.my_jam_listening_journal(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_jam_listening_journal(integer, integer, boolean)
  to authenticated;

-- Add an own entry, or edit an own entry when p_id is
-- given. A linked song must be from the caller's own Jam
-- history; its title/artist (and room, unless a room code
-- is typed) are snapshotted from that row. Off blocks
-- saving.
create or replace function public.save_jam_journal_entry(
  p_id uuid default null, p_date date default null,
  p_note text default '', p_history_id uuid default null,
  p_room_code text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_note text := regexp_replace(trim(coalesce(p_note, '')),
                                '\s+', ' ', 'g');
  v_room text := nullif(trim(coalesce(p_room_code, '')), '');
  v_title text; v_subtitle text; v_hist_room text;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_listening_journal_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_note) not between 1 and 500
     or p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660
     or (v_room is not null and v_room !~ '^[0-9]{6}$') then
    return jsonb_build_object('ok', false);
  end if;
  if p_history_id is not null then
    select nullif(trim(coalesce(track_title, '')), ''),
           nullif(trim(coalesce(track_subtitle, '')), ''),
           room_code
      into v_title, v_subtitle, v_hist_room
    from public.jam_my_history
    where id = p_history_id and user_id = v_me;
    if not found then
      return jsonb_build_object('ok', false);
    end if;
    if v_room is null and v_hist_room ~ '^[0-9]{6}$' then
      v_room := v_hist_room;
    end if;
  end if;
  if p_id is not null then
    update public.jam_listening_journal_entries
    set entry_date = p_date, note = v_note,
        history_id = p_history_id, song_title = v_title,
        song_subtitle = v_subtitle, room_code = v_room,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('jam_journal_edits');
    perform public.bump_daily_stat('jam_journal_edits');
    return jsonb_build_object('ok', true, 'id', v_id,
                              'edited', true);
  end if;
  insert into public.jam_listening_journal_entries
    (user_id, entry_date, note, history_id, song_title,
     song_subtitle, room_code)
  values (v_me, p_date, v_note, p_history_id, v_title,
          v_subtitle, v_room)
  returning id into v_id;
  perform public.bump_lifetime_stat('jam_journal_logged');
  perform public.bump_daily_stat('jam_journal_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_jam_journal_entry(
  uuid, date, text, uuid, text) from public, anon;
grant execute on function public.save_jam_journal_entry(
  uuid, date, text, uuid, text) to authenticated;

-- Delete an own entry. Always works, even when off, so
-- the journal can always be tidied; only a real delete
-- is counted.
create or replace function public.delete_jam_journal_entry(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.jam_listening_journal_entries
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('jam_journal_deletes');
    perform public.bump_daily_stat('jam_journal_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_jam_journal_entry(uuid)
  from public, anon;
grant execute on function public.delete_jam_journal_entry(uuid)
  to authenticated;

create or replace function
  public.admin_jam_listening_journal_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamJournalPeopleNow', (select count(distinct user_id)
      from public.jam_listening_journal_entries),
    'jamJournalEntriesNow', (select count(*)
      from public.jam_listening_journal_entries),
    'jamJournalLogged',
      public.lifetime_stat('jam_journal_logged'),
    'jamJournalLoggedToday',
      public.daily_stat('jam_journal_logged'),
    'jamJournalEdits',
      public.lifetime_stat('jam_journal_edits'),
    'jamJournalDeletes',
      public.lifetime_stat('jam_journal_deletes'),
    'jamJournalViews',
      public.lifetime_stat('jam_journal_views'),
    'jamJournalViewsToday',
      public.daily_stat('jam_journal_views'));
end;
$$;
revoke all on function public.admin_jam_listening_journal_stats()
  from public, anon;
grant execute on function
  public.admin_jam_listening_journal_stats() to authenticated;

-- Count-only: a journal week was copied; entries clamped
-- to the caller's real entries this week, never text.
create or replace function public.record_jam_journal_copy(
  p_entries integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_listening_journal_enabled',
                           'jam_listening_journal_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real
  from public.jam_listening_journal_entries
  where user_id = v_me
    and entry_date >= v_week
    and entry_date < v_week + interval '7 days';
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('jam_journal_copies');
  perform public.bump_daily_stat('jam_journal_copies');
  perform public.bump_lifetime_stat('jam_journal_copy_entries',
    least(greatest(coalesce(p_entries, 0), 0), v_real));
end;
$$;
revoke all on function public.record_jam_journal_copy(integer)
  from public, anon;
grant execute on function public.record_jam_journal_copy(integer)
  to authenticated;

create or replace function
  public.admin_jam_journal_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamJournalCopies',
      public.lifetime_stat('jam_journal_copies'),
    'jamJournalCopiesToday',
      public.daily_stat('jam_journal_copies'),
    'jamJournalCopyEntries',
      public.lifetime_stat('jam_journal_copy_entries'));
end;
$$;
revoke all on function public.admin_jam_journal_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_journal_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
