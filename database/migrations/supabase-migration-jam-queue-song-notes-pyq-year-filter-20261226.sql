-- Jam queue song notes (v614 BIG) + Academics PYQ year
-- filter (v614 SMALL).
-- Notes: the member who queued a song, the host, or a
-- co-host can add or edit a short note or dedication
-- (120 chars) on that queued song, shown plainly under
-- it with the writer's @username to everyone in the
-- room. The note lives on the queue row, so it follows
-- the song through reorder, votes and Play next; the
-- client copies it to the room row when the song plays
-- (Now playing) and the track-played trigger copies it
-- into the Recently played entry. Member-only read via
-- the existing queue/room/history policies; writes go
-- through the RPC, and a guard trigger stops direct
-- queue updates from changing a note without the same
-- queuer/host/co-host check. Toggle off hides notes
-- and blocks adding or editing; clearing still works.
-- PYQ year filter: plain All years plus the years in
-- your own papers; only a count of filter uses is
-- recorded, never which year. Lifetime counters only
-- grow. Bounds mirror LISTENING.queueNotes and
-- ACADEMICS.pyqTracker.yearFilter.

insert into public.site_settings (key, value) values
  ('jam_queue_notes_enabled', 'true'),
  ('academics_pyq_year_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_queue_notes_added', 0),
  ('jam_queue_notes_edited', 0),
  ('jam_queue_notes_cleared', 0),
  ('academics_pyq_year_filter_uses', 0)
on conflict (stat_key) do nothing;

alter table public.listening_queue
  add column if not exists note text
    check (note is null
      or char_length(btrim(note)) between 1 and 120),
  add column if not exists note_by uuid,
  add column if not exists note_by_name text
    check (note_by_name is null
      or char_length(note_by_name) between 1 and 80),
  add column if not exists note_updated_at timestamptz;

alter table public.listening_rooms
  add column if not exists current_note text
    check (current_note is null
      or char_length(btrim(current_note)) between 1 and 120),
  add column if not exists current_note_by_name text
    check (current_note_by_name is null
      or char_length(current_note_by_name) between 1 and 80);

alter table public.listening_history
  add column if not exists note text
    check (note is null
      or char_length(btrim(note)) between 1 and 120),
  add column if not exists note_by_name text
    check (note_by_name is null
      or char_length(note_by_name) between 1 and 80);

create or replace function public.jam_queue_notes_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_queue_notes_enabled' and value = 'false');
$$;
revoke all on function public.jam_queue_notes_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_pyq_year_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_pyq_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'academics_pyq_year_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_pyq_year_filter_enabled()
  from public, anon, authenticated;

-- Who may write a note on a queued song: its queuer,
-- the room host, or a co-host (roles pattern).
create or replace function public.can_edit_jam_queue_note(
  p_room_code text, p_added_by uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select (select auth.uid()) is not null
    and public.is_listening_member(p_room_code)
    and (p_added_by = (select auth.uid())
      or exists (select 1 from public.listening_rooms r
                 where r.code = p_room_code
                   and r.host_id = (select auth.uid()))
      or public.is_jam_co_host(p_room_code));
$$;
revoke all on function
  public.can_edit_jam_queue_note(text, uuid)
  from public, anon, authenticated;

-- Guard: notes start empty on insert, and direct queue
-- updates (reorder and friends) cannot change note
-- fields without the same check the RPC makes. Clearing
-- is allowed while the feature is off; adding or
-- editing is not.
create or replace function public.jam_queue_note_guard()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.note := null;
    new.note_by := null;
    new.note_by_name := null;
    new.note_updated_at := null;
    return new;
  end if;
  if new.note is distinct from old.note
     or new.note_by is distinct from old.note_by
     or new.note_by_name is distinct from old.note_by_name then
    if not public.can_edit_jam_queue_note(
         old.room_code, old.added_by) then
      raise exception 'Only the queuer, host or a co-host can change this note';
    end if;
    if new.note is not null
       and not public.jam_queue_notes_enabled() then
      raise exception 'Song notes are currently turned off';
    end if;
    if new.note is null then
      new.note_by := null;
      new.note_by_name := null;
    elsif new.note_by is distinct from (select auth.uid()) then
      raise exception 'Note writer must be you';
    end if;
    new.note_updated_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.jam_queue_note_guard()
  from public, anon, authenticated;
drop trigger if exists listening_queue_note_guard
  on public.listening_queue;
create trigger listening_queue_note_guard
  before insert or update on public.listening_queue
  for each row execute function public.jam_queue_note_guard();

-- Add, edit or clear (empty note) the note on a queued
-- song. Counts only real adds, edits and clears.
create or replace function public.set_jam_queue_note(
  p_queue_id uuid, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_room_code text;
  v_added_by uuid;
  v_old text;
  v_name text;
  v_kind text;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if v_note is not null and char_length(v_note) > 120 then
    return jsonb_build_object('ok', false);
  end if;
  select room_code, added_by, note
    into v_room_code, v_added_by, v_old
  from public.listening_queue where id = p_queue_id;
  if v_room_code is null then
    return jsonb_build_object('ok', false);
  end if;
  if not public.can_edit_jam_queue_note(
       v_room_code, v_added_by) then
    return jsonb_build_object('ok', false);
  end if;
  if v_note is not null
     and not public.jam_queue_notes_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_note is not distinct from v_old then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  select '@' || username into v_name
  from public.user_profiles where id = v_me;
  update public.listening_queue
  set note = v_note,
      note_by = case when v_note is null then null else v_me end,
      note_by_name = case when v_note is null then null
                          else v_name end
  where id = p_queue_id;
  v_kind := case when v_note is null then 'cleared'
                 when v_old is null then 'added'
                 else 'edited' end;
  perform public.bump_lifetime_stat(
    'jam_queue_notes_' || v_kind);
  perform public.bump_daily_stat(
    'jam_queue_notes_' || v_kind);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;
revoke all on function public.set_jam_queue_note(uuid, text)
  from public, anon;
grant execute on function public.set_jam_queue_note(uuid, text)
  to authenticated;

create or replace function public.admin_jam_queue_note_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueNotesNow', (select count(*)
      from public.listening_queue where note is not null),
    'jamQueueNotesAdded', public.lifetime_stat(
      'jam_queue_notes_added'),
    'jamQueueNotesAddedToday', public.daily_stat(
      'jam_queue_notes_added'),
    'jamQueueNotesEdited', public.lifetime_stat(
      'jam_queue_notes_edited'),
    'jamQueueNotesEditedToday', public.daily_stat(
      'jam_queue_notes_edited'),
    'jamQueueNotesCleared', public.lifetime_stat(
      'jam_queue_notes_cleared'),
    'jamQueueNotesClearedToday', public.daily_stat(
      'jam_queue_notes_cleared'));
end;
$$;
revoke all on function public.admin_jam_queue_note_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_note_stats()
  to authenticated;

-- Track-played trigger (latest body) plus copying the
-- current note into the Recently played entry.
create or replace function public.record_listening_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'listening_rooms' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, host_name)
      values ('room_created', new.code, new.host_name);
    elsif tg_op = 'UPDATE' then
      if new.track_url is distinct from old.track_url
         and new.track_url is not null then
        insert into public.listening_events
          (event_type, provider, room_code, host_name, actor_name,
           track_url, video_id, track_title, duration_seconds)
        values ('track_played', new.provider, new.code, new.host_name,
                new.current_contributor_name,
                new.track_url, new.video_id, new.track_title,
                new.track_duration_seconds);
        insert into public.listening_history
          (room_code, provider, video_id, track_url, track_title,
           track_subtitle, track_thumbnail, duration_seconds,
           note, note_by_name)
        values (new.code, new.provider, new.video_id, new.track_url,
                new.track_title, new.track_subtitle, new.track_thumbnail,
                new.track_duration_seconds,
                case when public.jam_queue_notes_enabled()
                     then new.current_note else null end,
                case when public.jam_queue_notes_enabled()
                     then new.current_note_by_name else null end);
        delete from public.listening_skip_votes where room_code = new.code;
        delete from public.listening_history h
        where h.room_code = new.code
          and h.id not in (select id from public.listening_history
                           where room_code = new.code
                           order by played_at desc limit 20);
      end if;
    end if;
  elsif tg_table_name = 'listening_queue' then
    if tg_op = 'INSERT' then
      insert into public.listening_events
        (event_type, provider, room_code, actor_name, track_url, video_id,
         track_title, duration_seconds)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id,
              new.track_title, new.duration_seconds);
    end if;
  elsif tg_table_name = 'listening_messages' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name)
      values ('chat_message', new.room_code, new.sender_name);
    end if;
  elsif tg_table_name = 'listening_members' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name, value)
      values ('listener_joined', new.room_code, new.display_name,
        (select count(*) from public.listening_members
          where last_seen_at > now() - interval '35 seconds'));
    end if;
  elsif tg_table_name = 'listening_skip_votes' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code)
      values ('skip_vote', new.room_code);
    end if;
  end if;
  return new;
end;
$$;

-- Own PYQ read (v613 body) plus whether the year
-- filter is on, so the client hides it honestly.
create or replace function public.my_academics_pyq_papers(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.academics_pyq_enabled() then
    perform public.bump_lifetime_stat(
      'academics_pyq_board_views');
    perform public.bump_daily_stat(
      'academics_pyq_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.academics_pyq_enabled(),
    'yearFilterEnabled',
      public.academics_pyq_year_filter_enabled(),
    'papers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'subject', p.subject,
          'year', p.year,
          'examType', p.exam_type,
          'url', p.url,
          'totalMarks', p.total_marks,
          'createdAt', p.created_at,
          'attempts', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', a.id,
                'attemptedOn', a.attempted_on,
                'score', a.score,
                'timeMinutes', a.time_minutes,
                'notes', a.notes,
                'createdAt', a.created_at)
              order by a.attempted_on, a.created_at)
            from public.academics_pyq_attempts a
            where a.paper_id = p.id and a.user_id = v_me),
            '[]'::jsonb))
        order by p.created_at desc)
      from public.academics_pyq_papers p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_academics_pyq_papers(boolean)
  from public, anon;
grant execute on function public.my_academics_pyq_papers(boolean)
  to authenticated;

-- Count one year filter use; never which year.
create or replace function
  public.record_academics_pyq_year_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.academics_pyq_year_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_pyq_year_filter_uses');
  perform public.bump_daily_stat(
    'academics_pyq_year_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_pyq_year_filter()
  from public, anon;
grant execute on function
  public.record_academics_pyq_year_filter()
  to authenticated;

create or replace function
  public.admin_academics_pyq_year_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'pyqYearFilterUses', public.lifetime_stat(
      'academics_pyq_year_filter_uses'),
    'pyqYearFilterUsesToday', public.daily_stat(
      'academics_pyq_year_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_pyq_year_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_pyq_year_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
