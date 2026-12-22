-- Jam Live Rooms, Jam lyrics stats, live multiplayer game challenges,
-- and Messages voice notes. Lifetime counters are preserved forever.

insert into public.site_settings (key, value) values
  ('jam_live_rooms_enabled', 'true'),
  ('jam_lyrics_enabled', 'true'),
  ('games_multiplayer_enabled', 'true'),
  ('private_message_voice_notes_enabled', 'true'),
  ('private_message_voice_note_max_seconds', '120')
on conflict (key) do nothing;

-- Jam public/private -------------------------------------------------
alter table public.listening_rooms
  add column if not exists is_public boolean not null default false;
create index if not exists listening_rooms_public_live_idx
  on public.listening_rooms (is_public, expires_at desc);

create or replace function public.list_public_jam_rooms()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(room order by room.member_count desc, room.created_at desc), '[]'::jsonb)
  from (
    select
      r.code,
      coalesce('@' || nullif(p.username, ''), r.host_name) as host_username,
      r.track_title, r.track_subtitle, r.track_thumbnail,
      r.is_playing, r.created_at, r.expires_at,
      (select count(*)::integer from public.listening_members m
        where m.room_code = r.code
          and m.last_seen_at > now() - interval '35 seconds') as member_count
    from public.listening_rooms r
    left join public.user_profiles p on p.id = r.host_id
    where r.is_public and r.expires_at > now()
      and not exists (select 1 from public.site_settings
        where key = 'jam_live_rooms_enabled' and value = 'false')
  ) room
$$;

create or replace function public.set_jam_room_visibility(p_code text, p_is_public boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare changed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_is_public and exists (select 1 from public.site_settings
      where key = 'jam_live_rooms_enabled' and value = 'false') then
    raise exception 'Live rooms are currently unavailable';
  end if;
  update public.listening_rooms
     set is_public = p_is_public
   where code = p_code and host_id = auth.uid() and expires_at > now()
     and is_public is distinct from p_is_public;
  changed := found;
  if changed and p_is_public then
    perform public.bump_lifetime_stat('jam_rooms_made_public');
    perform public.bump_daily_stat('jam_rooms_made_public');
  end if;
  return exists (select 1 from public.listening_rooms
    where code = p_code and host_id = auth.uid() and is_public = p_is_public);
end $$;

create or replace function public.record_jam_lyrics_use(p_found boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return; end if;
  if exists (select 1 from public.site_settings
      where key = 'jam_lyrics_enabled' and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('jam_lyrics_uses');
  perform public.bump_daily_stat('jam_lyrics_uses');
  perform public.bump_lifetime_stat(case when p_found then 'jam_lyrics_found' else 'jam_lyrics_not_found' end);
end $$;

-- Multiplayer game challenges ---------------------------------------
create table if not exists public.game_challenges (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in ('typing','reaction','trivia','memory','merge','snake','mines','word')),
  challenger_id uuid not null references public.user_profiles(id) on delete cascade,
  opponent_id uuid not null references public.user_profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending','active','declined','completed','expired','cancelled')),
  challenger_score numeric,
  opponent_score numeric,
  winner_id uuid references public.user_profiles(id) on delete set null,
  starts_at timestamptz,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (challenger_id <> opponent_id)
);
create index if not exists game_challenges_participants_idx
  on public.game_challenges (challenger_id, opponent_id, created_at desc);
create index if not exists game_challenges_status_idx
  on public.game_challenges (status, expires_at);

alter table public.game_challenges enable row level security;
drop policy if exists "Participants read game challenges" on public.game_challenges;
create policy "Participants read game challenges" on public.game_challenges
  for select to authenticated
  using (challenger_id = (select auth.uid()) or opponent_id = (select auth.uid())
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
grant select on public.game_challenges to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'game_challenges') then
    alter publication supabase_realtime add table public.game_challenges;
  end if;
end $$;

create or replace function public.game_challenge_json(c public.game_challenges)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'game', c.game,
    'challenger_id', c.challenger_id, 'opponent_id', c.opponent_id,
    'challenger_username', (select '@' || username from public.user_profiles where id = c.challenger_id),
    'opponent_username', (select '@' || username from public.user_profiles where id = c.opponent_id),
    'status', c.status,
    'challenger_score', c.challenger_score, 'opponent_score', c.opponent_score,
    'winner_id', c.winner_id, 'starts_at', c.starts_at,
    'expires_at', c.expires_at, 'completed_at', c.completed_at,
    'created_at', c.created_at, 'updated_at', c.updated_at)
$$;

create or replace function public.expire_game_challenges()
returns void language sql security definer set search_path = '' as $$
  update public.game_challenges
     set status = 'expired', updated_at = now()
   where status in ('pending','active') and expires_at <= now()
$$;

create or replace function public.create_game_challenge(p_opponent_username text, p_game text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare opponent uuid; created public.game_challenges;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
      where key = 'games_multiplayer_enabled' and value = 'false') then
    raise exception 'Multiplayer challenges are currently unavailable';
  end if;
  if p_game not in ('typing','reaction','trivia','memory','merge','snake','mines','word') then
    raise exception 'Choose a multiplayer game';
  end if;
  select id into opponent from public.user_profiles
   where lower(username) = lower(regexp_replace(trim(coalesce(p_opponent_username,'')), '^@', ''))
     and is_active and nullif(trim(username), '') is not null;
  if opponent is null then raise exception 'That @username was not found'; end if;
  if opponent = auth.uid() then raise exception 'Challenge someone else'; end if;
  perform public.expire_game_challenges();
  if exists (select 1 from public.game_challenges
      where status in ('pending','active') and game = p_game
        and ((challenger_id = auth.uid() and opponent_id = opponent)
          or (challenger_id = opponent and opponent_id = auth.uid()))) then
    raise exception 'A challenge for this game is already open with them';
  end if;
  insert into public.game_challenges (game, challenger_id, opponent_id)
  values (p_game, auth.uid(), opponent) returning * into created;
  perform public.bump_lifetime_stat('game_challenges');
  perform public.bump_daily_stat('game_challenges');
  perform public.bump_lifetime_stat('game_challenges:' || p_game);
  return public.game_challenge_json(created);
end $$;

create or replace function public.respond_game_challenge(p_challenge_id uuid, p_accept boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare c public.game_challenges;
begin
  perform public.expire_game_challenges();
  select * into c from public.game_challenges where id = p_challenge_id for update;
  if c.id is null then raise exception 'Challenge not found'; end if;
  if c.status <> 'pending' then return public.game_challenge_json(c); end if;
  if auth.uid() = c.opponent_id then
    if p_accept then
      if exists (select 1 from public.site_settings
          where key = 'games_multiplayer_enabled' and value = 'false') then
        raise exception 'Multiplayer challenges are currently unavailable';
      end if;
      update public.game_challenges
         set status = 'active', starts_at = now() + interval '5 seconds',
             expires_at = now() + interval '10 minutes', updated_at = now()
       where id = c.id returning * into c;
      perform public.bump_lifetime_stat('game_challenges_accepted');
      perform public.bump_daily_stat('game_challenges_accepted');
    else
      update public.game_challenges set status = 'declined', updated_at = now()
       where id = c.id returning * into c;
      perform public.bump_lifetime_stat('game_challenges_declined');
    end if;
  elsif auth.uid() = c.challenger_id and not p_accept then
    update public.game_challenges set status = 'cancelled', updated_at = now()
     where id = c.id returning * into c;
    perform public.bump_lifetime_stat('game_challenges_cancelled');
  else
    raise exception 'You cannot respond to this challenge';
  end if;
  return public.game_challenge_json(c);
end $$;

create or replace function public.submit_game_challenge_score(p_challenge_id uuid, p_score numeric)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare c public.game_challenges; lower_wins boolean;
begin
  if p_score is null or p_score < 0 or p_score > 100000000 then
    raise exception 'Invalid score';
  end if;
  perform public.expire_game_challenges();
  select * into c from public.game_challenges where id = p_challenge_id for update;
  if c.id is null then raise exception 'Challenge not found'; end if;
  if auth.uid() not in (c.challenger_id, c.opponent_id) then
    raise exception 'You are not in this challenge';
  end if;
  if c.status = 'completed' then return public.game_challenge_json(c); end if;
  if c.status <> 'active' then raise exception 'Challenge is not active'; end if;
  if auth.uid() = c.challenger_id and c.challenger_score is null then
    update public.game_challenges set challenger_score = p_score, updated_at = now()
     where id = c.id returning * into c;
  elsif auth.uid() = c.opponent_id and c.opponent_score is null then
    update public.game_challenges set opponent_score = p_score, updated_at = now()
     where id = c.id returning * into c;
  end if;
  if c.challenger_score is not null and c.opponent_score is not null then
    lower_wins := c.game in ('reaction','mines');
    update public.game_challenges
       set status = 'completed', completed_at = now(), updated_at = now(),
           winner_id = case
             when challenger_score = opponent_score then null
             when lower_wins and challenger_score < opponent_score then challenger_id
             when lower_wins then opponent_id
             when challenger_score > opponent_score then challenger_id
             else opponent_id end
     where id = c.id returning * into c;
    perform public.bump_lifetime_stat('game_challenges_completed');
    perform public.bump_daily_stat('game_challenges_completed');
  end if;
  return public.game_challenge_json(c);
end $$;

create or replace function public.list_game_challenges()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  perform public.expire_game_challenges();
  return coalesce((select jsonb_agg(public.game_challenge_json(c) order by c.created_at desc)
    from public.game_challenges c
    where c.challenger_id = auth.uid() or c.opponent_id = auth.uid()), '[]'::jsonb);
end $$;

-- Voice notes ---------------------------------------------------------
alter table public.direct_message_attachments
  add column if not exists duration_seconds numeric
  check (duration_seconds is null or (duration_seconds >= 0 and duration_seconds <= 3600));

create or replace function public.lifetime_voice_note_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.attachment_type like 'audio/%' then
    perform public.bump_lifetime_stat('voice_notes');
    perform public.bump_daily_stat('voice_notes', new.created_at);
    perform public.bump_lifetime_stat('voice_note_seconds',
      greatest(0, round(coalesce(new.duration_seconds, 0)))::bigint);
    perform public.bump_lifetime_stat('voice_note_bytes',
      greatest(0, coalesce(new.attachment_size, 0)));
  end if;
  return new;
end $$;
drop trigger if exists lifetime_voice_notes on public.direct_message_attachments;
create trigger lifetime_voice_notes after insert on public.direct_message_attachments
  for each row execute function public.lifetime_voice_note_trigger();

-- Backfill only if counters are still zero (idempotent migration rerun).
do $$
begin
  if public.lifetime_stat('voice_notes') = 0 then
    perform public.bump_lifetime_stat('voice_notes',
      (select count(*) from public.direct_message_attachments where attachment_type like 'audio/%'));
    perform public.bump_lifetime_stat('voice_note_seconds',
      (select coalesce(round(sum(duration_seconds)),0)::bigint
         from public.direct_message_attachments where attachment_type like 'audio/%'));
    perform public.bump_lifetime_stat('voice_note_bytes',
      (select coalesce(sum(attachment_size),0)::bigint
         from public.direct_message_attachments where attachment_type like 'audio/%'));
  end if;
end $$;

-- Attachment row policy: existing files, plus audio when voice notes on.
drop policy if exists "Senders attach own uploaded files to messages"
  on public.direct_message_attachments;
create policy "Senders attach own uploaded files to messages"
  on public.direct_message_attachments for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and not exists (select 1 from public.site_settings
      where key = 'private_message_attachments_enabled' and value = 'false')
    and (attachment_type not like 'audio/%' or not exists (
      select 1 from public.site_settings
      where key = 'private_message_voice_notes_enabled' and value = 'false'))
    and attachment_path ~ ('^' || (
      select c.id::text from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_attachments.message_id and m.sender_id = auth.uid())
      || '/' || auth.uid()::text || '/[^/]+$')
    and exists (select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_attachments.message_id
        and m.sender_id = auth.uid()
        and public.can_access_direct_conversation(c.user_one, c.user_two))
  );

-- Storage upload policy: configured MIME list, plus recorded audio
-- types when voice notes are enabled.
drop policy if exists "Participants upload own message attachments" on storage.objects;
create policy "Participants upload own message attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'direct-message-attachments'
    and not exists (select 1 from public.site_settings
      where key = 'private_message_attachments_enabled' and value = 'false')
    and case
      when coalesce(metadata->>'contentLength', metadata->>'size') ~ '^[0-9]+$'
      then coalesce(metadata->>'contentLength', metadata->>'size')::bigint <= coalesce((
        select case when value ~ '^[0-9]{1,18}$' then value::bigint end
        from public.site_settings where key = 'private_message_attachment_max_bytes'), 10485760)
      else false end
    and (
      coalesce(metadata->>'mimetype', '') = any(string_to_array(coalesce((
        select value from public.site_settings
        where key = 'private_message_attachment_mime_types'), ''), ','))
      or (
        coalesce(metadata->>'mimetype', '') in
          ('audio/webm','audio/webm;codecs=opus','audio/mp4','audio/ogg','audio/ogg;codecs=opus','audio/mpeg')
        and not exists (select 1 from public.site_settings
          where key = 'private_message_voice_notes_enabled' and value = 'false')
      )
    )
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (select 1 from public.direct_conversations c
      where c.id = ((storage.foldername(objects.name))[1])::uuid
        and public.can_access_direct_conversation(c.user_one, c.user_two))
  );

-- Admin stats ---------------------------------------------------------
create or replace function public.admin_upgrade_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') <> 'admin' then
    raise exception 'Admin only';
  end if;
  return jsonb_build_object(
    'publicRoomsNow', (select count(*) from public.listening_rooms
      where is_public and expires_at > now()),
    'roomsMadePublic', public.lifetime_stat('jam_rooms_made_public'),
    'roomsMadePublicToday', public.daily_stat('jam_rooms_made_public'),
    'lyricsUses', public.lifetime_stat('jam_lyrics_uses'),
    'lyricsUsesToday', public.daily_stat('jam_lyrics_uses'),
    'lyricsFound', public.lifetime_stat('jam_lyrics_found'),
    'lyricsNotFound', public.lifetime_stat('jam_lyrics_not_found'),
    'challenges', public.lifetime_stat('game_challenges'),
    'challengesToday', public.daily_stat('game_challenges'),
    'challengesPending', (select count(*) from public.game_challenges where status = 'pending'),
    'challengesActive', (select count(*) from public.game_challenges where status = 'active'),
    'challengesCompleted', public.lifetime_stat('game_challenges_completed'),
    'challengesAccepted', public.lifetime_stat('game_challenges_accepted'),
    'challengesDeclined', public.lifetime_stat('game_challenges_declined'),
    'voiceNotes', public.lifetime_stat('voice_notes'),
    'voiceNotesToday', public.daily_stat('voice_notes'),
    'voiceNoteSeconds', public.lifetime_stat('voice_note_seconds'),
    'voiceNoteBytes', public.lifetime_stat('voice_note_bytes')
  );
end $$;

revoke all on function public.list_public_jam_rooms() from public, anon;
revoke all on function public.set_jam_room_visibility(text, boolean) from public, anon;
revoke all on function public.record_jam_lyrics_use(boolean) from public, anon;
revoke all on function public.create_game_challenge(text, text) from public, anon;
revoke all on function public.respond_game_challenge(uuid, boolean) from public, anon;
revoke all on function public.submit_game_challenge_score(uuid, numeric) from public, anon;
revoke all on function public.list_game_challenges() from public, anon;
revoke all on function public.admin_upgrade_stats() from public, anon;
revoke all on function public.game_challenge_json(public.game_challenges) from public, anon, authenticated;
revoke all on function public.expire_game_challenges() from public, anon, authenticated;
grant execute on function public.list_public_jam_rooms() to authenticated;
grant execute on function public.set_jam_room_visibility(text, boolean) to authenticated;
grant execute on function public.record_jam_lyrics_use(boolean) to authenticated;
grant execute on function public.create_game_challenge(text, text) to authenticated;
grant execute on function public.respond_game_challenge(uuid, boolean) to authenticated;
grant execute on function public.submit_game_challenge_score(uuid, numeric) to authenticated;
grant execute on function public.list_game_challenges() to authenticated;
grant execute on function public.admin_upgrade_stats() to authenticated;

-- Admin Jam room list now carries public/private state.
drop function if exists public.admin_jam_rooms();
create function public.admin_jam_rooms()
returns table(code text, host_name text, provider text, track_url text,
  track_title text, is_playing boolean, is_public boolean,
  created_at timestamptz, expires_at timestamptz, queued_tracks bigint,
  messages bigint, member_count bigint, members jsonb)
language plpgsql security definer set search_path = 'public' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    with present as (
      select mb.room_code, mb.user_id, mb.display_name, mb.is_host,
             mb.joined_at, mb.last_seen_at
      from public.listening_members mb
      where mb.last_seen_at > now() - interval '35 seconds'
      union
      select r.code, r.host_id, r.host_name, true, r.created_at, now()
      from public.listening_rooms r
      where r.expires_at > now()
        and not exists (
          select 1 from public.listening_members mb
          where mb.room_code = r.code and mb.user_id = r.host_id
            and mb.last_seen_at > now() - interval '35 seconds')
    )
    select r.code, r.host_name, r.provider, r.track_url,
           r.track_title, r.is_playing, r.is_public, r.created_at, r.expires_at,
           (select count(*) from public.listening_queue q where q.room_code = r.code),
           (select count(*) from public.listening_messages m where m.room_code = r.code),
           (select count(*) from present p where p.room_code = r.code),
           coalesce((select jsonb_agg(jsonb_build_object(
                       'name', p.display_name, 'is_host', p.is_host,
                       'last_seen_at', p.last_seen_at) order by p.is_host desc, p.joined_at)
                     from present p where p.room_code = r.code),
                    '[]'::jsonb)
    from public.listening_rooms r
    where r.expires_at > now()
    order by r.created_at desc;
end $$;
revoke all on function public.admin_jam_rooms() from public, anon;
grant execute on function public.admin_jam_rooms() to authenticated;
