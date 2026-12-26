-- Group study rooms (v460 BIG) + Split duplicate expense
-- (v460 SMALL). Study rooms are private: members only via RLS
-- select policies (realtime respects them) and security-definer
-- RPCs for every write; join by code, member list @username,
-- shared topic checklist, leave (member) / end (host).
-- Duplicate fills the Add expense form on the device; only a
-- count of uses is recorded, never titles/amounts/people.
-- Lifetime counters only ever grow; no public counts.

insert into public.site_settings (key, value) values
  ('study_rooms_enabled', 'true'),
  ('split_duplicate_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('study_rooms_created', 0),
  ('study_room_joins', 0),
  ('study_room_topics_added', 0),
  ('study_room_topics_done', 0),
  ('split_expense_duplicates', 0)
on conflict (stat_key) do nothing;

create table if not exists public.study_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (char_length(code) between 4 and 12),
  title text not null check (char_length(title) between 1 and 80),
  host_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create table if not exists public.study_room_members (
  room_id uuid not null references public.study_rooms (id)
    on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create table if not exists public.study_room_topics (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.study_rooms (id)
    on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  done boolean not null default false,
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.study_rooms enable row level security;
alter table public.study_room_members enable row level security;
alter table public.study_room_topics enable row level security;

-- Membership check without RLS recursion (used by select policies).
create or replace function public.is_study_room_member(p_room uuid)
returns boolean language sql security definer stable
set search_path = '' as $$
  select exists (select 1 from public.study_room_members m
    where m.room_id = p_room and m.user_id = (select auth.uid()));
$$;
revoke all on function public.is_study_room_member(uuid)
  from public, anon;
grant execute on function public.is_study_room_member(uuid)
  to authenticated;

drop policy if exists study_rooms_member_select on public.study_rooms;
create policy study_rooms_member_select on public.study_rooms
  for select to authenticated
  using (public.is_study_room_member(id));
drop policy if exists study_room_members_member_select
  on public.study_room_members;
create policy study_room_members_member_select
  on public.study_room_members
  for select to authenticated
  using (public.is_study_room_member(room_id));
drop policy if exists study_room_topics_member_select
  on public.study_room_topics;
create policy study_room_topics_member_select
  on public.study_room_topics
  for select to authenticated
  using (public.is_study_room_member(room_id));
-- No insert/update/delete policies: writes go through RPCs only.

-- Realtime for members (RLS limits delivered rows to members).
do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'study_rooms') then
    alter publication supabase_realtime add table public.study_rooms;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'study_room_members') then
    alter publication supabase_realtime
      add table public.study_room_members;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'study_room_topics') then
    alter publication supabase_realtime
      add table public.study_room_topics;
  end if;
end $$;

create or replace function public.study_rooms_enabled()
returns boolean language sql security definer stable
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'study_rooms_enabled' and value = 'false');
$$;
revoke all on function public.study_rooms_enabled() from public, anon;
grant execute on function public.study_rooms_enabled()
  to authenticated;

-- My open rooms with members (@username) and topics.
create or replace function public.my_study_rooms()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.study_rooms_enabled(),
    'rooms', coalesce((
      select jsonb_agg(room order by room_created)
      from (
        select r.created_at as room_created,
          jsonb_build_object(
            'id', r.id, 'code', r.code, 'title', r.title,
            'isHost', r.host_id = v_me,
            'members', coalesce((
              select jsonb_agg('@' || coalesce(p.username, 'student')
                order by m.joined_at)
              from public.study_room_members m
              left join public.user_profiles p on p.id = m.user_id
              where m.room_id = r.id), '[]'::jsonb),
            'topics', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', t.id, 'title', t.title, 'done', t.done)
                order by t.created_at)
              from public.study_room_topics t
              where t.room_id = r.id), '[]'::jsonb)) as room
        from public.study_rooms r
        join public.study_room_members mine
          on mine.room_id = r.id and mine.user_id = v_me
        where r.ended_at is null
      ) rooms), '[]'::jsonb));
end;
$$;
revoke all on function public.my_study_rooms() from public, anon;
grant execute on function public.my_study_rooms() to authenticated;

create or replace function public.create_study_room(p_title text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_code text;
  v_room uuid;
  v_alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  i integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_rooms_enabled()
     or v_title = '' or char_length(v_title) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet,
        1 + floor(random() * char_length(v_alphabet))::integer, 1);
    end loop;
    exit when not exists (select 1 from public.study_rooms
      where code = v_code and ended_at is null);
  end loop;
  insert into public.study_rooms (code, title, host_id)
  values (v_code, v_title, v_me) returning id into v_room;
  insert into public.study_room_members (room_id, user_id)
  values (v_room, v_me);
  perform public.bump_lifetime_stat('study_rooms_created');
  perform public.bump_daily_stat('study_rooms_created');
  return jsonb_build_object('ok', true, 'id', v_room, 'code', v_code);
end;
$$;
revoke all on function public.create_study_room(text) from public, anon;
grant execute on function public.create_study_room(text)
  to authenticated;

create or replace function public.join_study_room(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(regexp_replace(
    coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_room uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_rooms_enabled() or v_code = '' then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_room from public.study_rooms
    where code = v_code and ended_at is null;
  if v_room is null then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.study_room_members (room_id, user_id)
  values (v_room, v_me) on conflict do nothing;
  if found then
    perform public.bump_lifetime_stat('study_room_joins');
    perform public.bump_daily_stat('study_room_joins');
  end if;
  return jsonb_build_object('ok', true, 'id', v_room);
end;
$$;
revoke all on function public.join_study_room(text) from public, anon;
grant execute on function public.join_study_room(text)
  to authenticated;

create or replace function public.add_study_room_topic(
  p_room uuid, p_title text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_rooms_enabled()
     or v_title = '' or char_length(v_title) > 120
     or not exists (select 1 from public.study_room_members m
       join public.study_rooms r on r.id = m.room_id
       where m.room_id = p_room and m.user_id = v_me
         and r.ended_at is null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.study_room_topics (room_id, title, added_by)
  values (p_room, v_title, v_me);
  perform public.bump_lifetime_stat('study_room_topics_added');
  perform public.bump_daily_stat('study_room_topics_added');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.add_study_room_topic(uuid, text)
  from public, anon;
grant execute on function public.add_study_room_topic(uuid, text)
  to authenticated;

create or replace function public.toggle_study_room_topic(
  p_topic uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_old boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.study_rooms_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select t.done into v_old from public.study_room_topics t
    join public.study_room_members m on m.room_id = t.room_id
    join public.study_rooms r on r.id = t.room_id
    where t.id = p_topic and m.user_id = v_me
      and r.ended_at is null;
  if not found then return jsonb_build_object('ok', false); end if;
  update public.study_room_topics
    set done = coalesce(p_done, false) where id = p_topic;
  if coalesce(p_done, false) and not v_old then
    perform public.bump_lifetime_stat('study_room_topics_done');
    perform public.bump_daily_stat('study_room_topics_done');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.toggle_study_room_topic(uuid, boolean)
  from public, anon;
grant execute on function public.toggle_study_room_topic(uuid, boolean)
  to authenticated;

-- Leave works even when Admin turns rooms off; host ends instead.
create or replace function public.leave_study_room(p_room uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.study_rooms
      where id = p_room and host_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.study_room_members
    where room_id = p_room and user_id = v_me;
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.leave_study_room(uuid) from public, anon;
grant execute on function public.leave_study_room(uuid)
  to authenticated;

create or replace function public.end_study_room(p_room uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.study_rooms set ended_at = now()
    where id = p_room and host_id = v_me and ended_at is null;
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.end_study_room(uuid) from public, anon;
grant execute on function public.end_study_room(uuid)
  to authenticated;

create or replace function public.admin_study_rooms_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyRoomsNow', (select count(*) from public.study_rooms
      where ended_at is null),
    'studyRoomMembersNow', (select count(*)
      from public.study_room_members m
      join public.study_rooms r on r.id = m.room_id
      where r.ended_at is null),
    'studyRoomTopicsNow', (select count(*)
      from public.study_room_topics t
      join public.study_rooms r on r.id = t.room_id
      where r.ended_at is null),
    'studyRoomTopicsDoneNow', (select count(*)
      from public.study_room_topics t
      join public.study_rooms r on r.id = t.room_id
      where r.ended_at is null and t.done),
    'studyRoomsCreated',
      public.lifetime_stat('study_rooms_created'),
    'studyRoomsCreatedToday',
      public.daily_stat('study_rooms_created'),
    'studyRoomJoins', public.lifetime_stat('study_room_joins'),
    'studyRoomJoinsToday', public.daily_stat('study_room_joins'),
    'studyRoomTopicsAdded',
      public.lifetime_stat('study_room_topics_added'),
    'studyRoomTopicsDone',
      public.lifetime_stat('study_room_topics_done'));
end;
$$;
revoke all on function public.admin_study_rooms_stats()
  from public, anon;
grant execute on function public.admin_study_rooms_stats()
  to authenticated;

-- Count-only: a duplicate prefill happened, never expense details.
create or replace function public.record_split_duplicate()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'split_duplicate_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('split_expense_duplicates');
  perform public.bump_daily_stat('split_expense_duplicates');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_split_duplicate()
  from public, anon;
grant execute on function public.record_split_duplicate()
  to authenticated;

create or replace function public.admin_split_duplicate_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitDuplicates',
      public.lifetime_stat('split_expense_duplicates'),
    'splitDuplicatesToday',
      public.daily_stat('split_expense_duplicates'));
end;
$$;
revoke all on function public.admin_split_duplicate_stats()
  from public, anon;
grant execute on function public.admin_split_duplicate_stats()
  to authenticated;

notify pgrst, 'reload schema';
