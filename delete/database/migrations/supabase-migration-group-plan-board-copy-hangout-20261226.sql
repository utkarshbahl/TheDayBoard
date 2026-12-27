-- Messages group plan board (v560 BIG) + People copy
-- hangout (v560 SMALL). One shared plan board inside a
-- group chat: title, date, place, a checklist anyone in
-- the group can tick, and notes, tied to the conversation
-- participants. Participant-only reads (RLS), RPC-only
-- writes, no public counts, no reminders; Admin sees
-- counts only. Copying a hangout is clipboard-only; the
-- server records counts from the real hangout after a
-- membership check, never the text. Lifetime counters
-- only grow. Labels/limits mirror MESSAGES.groupPlanBoard
-- and PEOPLE.hangout.copy.

insert into public.site_settings (key, value) values
  ('private_message_group_plan_board_enabled', 'true'),
  ('people_hangout_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_group_plan_board_views', 0),
  ('message_group_plan_boards_created', 0),
  ('message_group_plan_board_items', 0),
  ('message_group_plan_board_notes', 0),
  ('people_hangout_copies', 0),
  ('people_hangout_copy_members', 0),
  ('people_hangout_copy_coming', 0),
  ('people_hangout_copy_items', 0),
  ('people_hangout_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.message_group_plan_boards (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null unique
    references public.direct_conversations (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  plan_date date not null,
  place text not null check (char_length(place) between 1 and 120),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.message_group_plan_board_items (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null
    references public.message_group_plan_boards (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 200),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists message_group_plan_board_items_board_idx
  on public.message_group_plan_board_items (board_id, created_at);
create table if not exists public.message_group_plan_board_notes (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null
    references public.message_group_plan_boards (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists message_group_plan_board_notes_board_idx
  on public.message_group_plan_board_notes (board_id, created_at);

create or replace function public.message_group_plan_board_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('private_message_group_plan_board_enabled',
                  'private_message_groups_enabled',
                  'private_messages_enabled')
      and value = 'false');
$$;
revoke all on function public.message_group_plan_board_enabled()
  from public, anon, authenticated;

-- True only for a participant of that group conversation.
create or replace function public.is_group_plan_participant(
  p_conversation uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select p_user is not null and exists (
    select 1 from public.direct_conversations c
    join public.conversation_members m
      on m.conversation_id = c.id and m.user_id = p_user
    where c.id = p_conversation and c.kind = 'group');
$$;
revoke all on function
  public.is_group_plan_participant(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.group_plan_board_conversation(
  p_board uuid)
returns uuid language sql stable security definer
set search_path = '' as $$
  select conversation_id from public.message_group_plan_boards
   where id = p_board;
$$;
revoke all on function public.group_plan_board_conversation(uuid)
  from public, anon, authenticated;

alter table public.message_group_plan_boards
  enable row level security;
alter table public.message_group_plan_boards
  replica identity full;
alter table public.message_group_plan_board_items
  enable row level security;
alter table public.message_group_plan_board_items
  replica identity full;
alter table public.message_group_plan_board_notes
  enable row level security;
alter table public.message_group_plan_board_notes
  replica identity full;
revoke all on public.message_group_plan_boards
  from public, anon, authenticated;
revoke all on public.message_group_plan_board_items
  from public, anon, authenticated;
revoke all on public.message_group_plan_board_notes
  from public, anon, authenticated;
grant select on public.message_group_plan_boards to authenticated;
grant select on public.message_group_plan_board_items
  to authenticated;
grant select on public.message_group_plan_board_notes
  to authenticated;
drop policy if exists "Group participants only"
  on public.message_group_plan_boards;
create policy "Group participants only"
  on public.message_group_plan_boards for select to authenticated
  using (public.is_group_plan_participant(
    conversation_id, (select auth.uid())));
drop policy if exists "Group participants only"
  on public.message_group_plan_board_items;
create policy "Group participants only"
  on public.message_group_plan_board_items
  for select to authenticated
  using (public.is_group_plan_participant(
    public.group_plan_board_conversation(board_id),
    (select auth.uid())));
drop policy if exists "Group participants only"
  on public.message_group_plan_board_notes;
create policy "Group participants only"
  on public.message_group_plan_board_notes
  for select to authenticated
  using (public.is_group_plan_participant(
    public.group_plan_board_conversation(board_id),
    (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_group_plan_boards') then
    alter publication supabase_realtime
      add table public.message_group_plan_boards;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_group_plan_board_items') then
    alter publication supabase_realtime
      add table public.message_group_plan_board_items;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_group_plan_board_notes') then
    alter publication supabase_realtime
      add table public.message_group_plan_board_notes;
  end if;
end $$;

-- Shared validation: title/place lengths, date today (IST)
-- up to a year ahead, mirroring MESSAGES.groupPlanBoard.
create or replace function public.message_group_plan_board_valid(
  p_title text, p_date date, p_place text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select char_length(trim(coalesce(p_title, ''))) between 1 and 80
    and char_length(trim(coalesce(p_place, ''))) between 1 and 120
    and p_date is not null
    and p_date >= (now() at time zone 'Asia/Kolkata')::date
    and p_date <= (now() at time zone 'Asia/Kolkata')::date + 366;
$$;
revoke all on function
  public.message_group_plan_board_valid(text, date, text)
  from public, anon, authenticated;

create or replace function public.my_message_group_plan_board(
  p_conversation_id uuid, p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_board public.message_group_plan_boards%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('enabled', false, 'board', null);
  end if;
  if not public.is_group_plan_participant(
      p_conversation_id, v_me) then
    raise exception 'Conversation not available';
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'message_group_plan_board_views');
    perform public.bump_daily_stat(
      'message_group_plan_board_views');
  end if;
  select * into v_board from public.message_group_plan_boards t
   where t.conversation_id = p_conversation_id;
  if not found then
    return jsonb_build_object('enabled', true, 'board', null);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'board', jsonb_build_object(
      'id', v_board.id, 'title', v_board.title,
      'date', to_char(v_board.plan_date, 'YYYY-MM-DD'),
      'place', v_board.place,
      'createdAt', v_board.created_at,
      'isCreator', v_board.created_by = v_me,
      'status', case when v_board.closed_at is not null
        then 'closed' else 'open' end,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'username', p.username,
          'isMe', m.user_id = v_me,
          'isCreator', m.user_id = v_board.created_by)
          order by m.joined_at)
        from public.conversation_members m
        left join public.user_profiles p on p.id = m.user_id
        where m.conversation_id = p_conversation_id),
        '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'username', p.username,
          'isMe', s.user_id = v_me,
          'body', s.body,
          'done', s.done_at is not null,
          'createdAt', s.created_at)
          order by s.created_at)
        from public.message_group_plan_board_items s
        left join public.user_profiles p on p.id = s.user_id
        where s.board_id = v_board.id), '[]'::jsonb),
      'notes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', n.id, 'username', p.username,
          'isMe', n.user_id = v_me,
          'body', n.body,
          'createdAt', n.created_at) order by n.created_at)
        from public.message_group_plan_board_notes n
        left join public.user_profiles p on p.id = n.user_id
        where n.board_id = v_board.id), '[]'::jsonb)));
end;
$$;
revoke all on function
  public.my_message_group_plan_board(uuid, boolean)
  from public, anon;
grant execute on function
  public.my_message_group_plan_board(uuid, boolean)
  to authenticated;

create or replace function public.create_message_group_plan_board(
  p_conversation_id uuid, p_title text, p_date date, p_place text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.is_group_plan_participant(
        p_conversation_id, v_me)
     or not public.message_group_plan_board_valid(
        p_title, p_date, p_place) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_group_plan_boards
    (conversation_id, created_by, title, plan_date, place)
  values (p_conversation_id, v_me, trim(p_title), p_date,
    trim(p_place))
  on conflict (conversation_id) do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'already', true);
  end if;
  perform public.bump_lifetime_stat(
    'message_group_plan_boards_created');
  perform public.bump_daily_stat(
    'message_group_plan_boards_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_message_group_plan_board(
  uuid, text, date, text) from public, anon;
grant execute on function public.create_message_group_plan_board(
  uuid, text, date, text) to authenticated;

-- Any participant can fix the shared plan details while open.
create or replace function
  public.set_message_group_plan_board_details(
  p_board uuid, p_title text, p_date date, p_place text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.message_group_plan_board_valid(
      p_title, p_date, p_place) then
    return jsonb_build_object('ok', false);
  end if;
  update public.message_group_plan_boards t
     set title = trim(p_title), plan_date = p_date,
         place = trim(p_place), updated_at = now()
   where t.id = p_board and t.closed_at is null
     and public.is_group_plan_participant(
       t.conversation_id, v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_message_group_plan_board_details(
    uuid, text, date, text) from public, anon;
grant execute on function
  public.set_message_group_plan_board_details(
    uuid, text, date, text) to authenticated;

-- Closing/reopening always works for the board's creator.
create or replace function
  public.set_message_group_plan_board_closed(
  p_board uuid, p_closed boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.message_group_plan_boards t
     set closed_at = case when coalesce(p_closed, true)
           then coalesce(t.closed_at, now()) else null end,
         updated_at = now()
   where t.id = p_board and t.created_by = v_me
     and public.is_group_plan_participant(
       t.conversation_id, v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_message_group_plan_board_closed(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_message_group_plan_board_closed(uuid, boolean)
  to authenticated;

create or replace function public.add_message_group_plan_board_item(
  p_board uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 200
     or not exists (select 1
       from public.message_group_plan_boards t
       where t.id = p_board and t.closed_at is null
         and public.is_group_plan_participant(
           t.conversation_id, v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_group_plan_board_items
    (board_id, user_id, body)
  values (p_board, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'message_group_plan_board_items');
  perform public.bump_daily_stat(
    'message_group_plan_board_items');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_message_group_plan_board_item(uuid, text)
  from public, anon;
grant execute on function
  public.add_message_group_plan_board_item(uuid, text)
  to authenticated;

-- Anyone in the group can tick / untick a checklist item.
create or replace function
  public.set_message_group_plan_board_item_done(
  p_item uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.message_group_plan_board_items s
     set done_at = case when coalesce(p_done, true)
       then now() else null end
    from public.message_group_plan_boards t
   where s.id = p_item and t.id = s.board_id
     and t.closed_at is null
     and public.is_group_plan_participant(
       t.conversation_id, v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_message_group_plan_board_item_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_message_group_plan_board_item_done(uuid, boolean)
  to authenticated;

-- Deleting your own item always works; creator clears any.
create or replace function
  public.delete_message_group_plan_board_item(p_item uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.message_group_plan_board_items s
   using public.message_group_plan_boards t
   where s.id = p_item and t.id = s.board_id
     and public.is_group_plan_participant(
       t.conversation_id, v_me)
     and (s.user_id = v_me or t.created_by = v_me);
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_message_group_plan_board_item(uuid)
  from public, anon;
grant execute on function
  public.delete_message_group_plan_board_item(uuid)
  to authenticated;

create or replace function public.add_message_group_plan_board_note(
  p_board uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.message_group_plan_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 500
     or not exists (select 1
       from public.message_group_plan_boards t
       where t.id = p_board and t.closed_at is null
         and public.is_group_plan_participant(
           t.conversation_id, v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.message_group_plan_board_notes
    (board_id, user_id, body)
  values (p_board, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'message_group_plan_board_notes');
  perform public.bump_daily_stat(
    'message_group_plan_board_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_message_group_plan_board_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_message_group_plan_board_note(uuid, text)
  to authenticated;

-- Deleting your own note always works.
create or replace function
  public.delete_message_group_plan_board_note(p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.message_group_plan_board_notes n
   using public.message_group_plan_boards t
   where n.id = p_note and t.id = n.board_id
     and n.user_id = v_me
     and public.is_group_plan_participant(
       t.conversation_id, v_me);
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_message_group_plan_board_note(uuid)
  from public, anon;
grant execute on function
  public.delete_message_group_plan_board_note(uuid)
  to authenticated;

create or replace function
  public.admin_message_group_plan_board_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlanBoardViews',
      public.lifetime_stat('message_group_plan_board_views'),
    'groupPlanBoardViewsToday',
      public.daily_stat('message_group_plan_board_views'),
    'groupPlanBoardsCreated',
      public.lifetime_stat('message_group_plan_boards_created'),
    'groupPlanBoardsCreatedToday',
      public.daily_stat('message_group_plan_boards_created'),
    'groupPlanBoardsNow', (select count(*)
      from public.message_group_plan_boards),
    'groupPlanBoardsOpenNow', (select count(*)
      from public.message_group_plan_boards
      where closed_at is null),
    'groupPlanBoardsUpcomingNow', (select count(*)
      from public.message_group_plan_boards
      where closed_at is null
        and plan_date
          >= (now() at time zone 'Asia/Kolkata')::date),
    'groupPlanBoardItemsNow', (select count(*)
      from public.message_group_plan_board_items),
    'groupPlanBoardItemsAdded',
      public.lifetime_stat('message_group_plan_board_items'),
    'groupPlanBoardItemsToday',
      public.daily_stat('message_group_plan_board_items'),
    'groupPlanBoardItemsDoneNow', (select count(*)
      from public.message_group_plan_board_items
      where done_at is not null),
    'groupPlanBoardNotesNow', (select count(*)
      from public.message_group_plan_board_notes),
    'groupPlanBoardNotesAdded',
      public.lifetime_stat('message_group_plan_board_notes'),
    'groupPlanBoardNotesToday',
      public.daily_stat('message_group_plan_board_notes'));
end;
$$;
revoke all on function
  public.admin_message_group_plan_board_stats()
  from public, anon;
grant execute on function
  public.admin_message_group_plan_board_stats()
  to authenticated;

-- Copy hangout: member-checked, count-only, members /
-- coming / checklist items / notes from the real hangout.
-- Needs the hangout plan on.
create or replace function public.people_hangout_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_hangout_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'people_hangout_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.people_hangout_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_people_hangout_copy(p_hangout uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_coming integer;
  v_items integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_copy_enabled()
     or not public.is_people_hangout_member(p_hangout, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*), count(*) filter (where m.coming)
    into v_members, v_coming
    from public.people_hangout_members m
   where m.hangout_id = p_hangout;
  select count(*) into v_items
    from public.people_hangout_items s
   where s.hangout_id = p_hangout;
  select count(*) into v_notes
    from public.people_hangout_notes n
   where n.hangout_id = p_hangout;
  perform public.bump_lifetime_stat('people_hangout_copies');
  perform public.bump_daily_stat('people_hangout_copies');
  perform public.bump_lifetime_stat(
    'people_hangout_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'people_hangout_copy_coming', v_coming);
  perform public.bump_lifetime_stat(
    'people_hangout_copy_items', v_items);
  perform public.bump_lifetime_stat(
    'people_hangout_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'coming', v_coming,
    'items', v_items, 'notes', v_notes);
end;
$$;
revoke all on function public.record_people_hangout_copy(uuid)
  from public, anon;
grant execute on function public.record_people_hangout_copy(uuid)
  to authenticated;

create or replace function
  public.admin_people_hangout_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'hangoutCopies',
      public.lifetime_stat('people_hangout_copies'),
    'hangoutCopiesToday',
      public.daily_stat('people_hangout_copies'),
    'hangoutCopyMembers', public.lifetime_stat(
      'people_hangout_copy_members'),
    'hangoutCopyComing', public.lifetime_stat(
      'people_hangout_copy_coming'),
    'hangoutCopyItems', public.lifetime_stat(
      'people_hangout_copy_items'),
    'hangoutCopyNotes', public.lifetime_stat(
      'people_hangout_copy_notes'));
end;
$$;
revoke all on function public.admin_people_hangout_copy_stats()
  from public, anon;
grant execute on function public.admin_people_hangout_copy_stats()
  to authenticated;

-- Same hangout read as v559, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
create or replace function public.my_people_hangouts(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'hangouts', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('people_hangout_views');
    perform public.bump_daily_stat('people_hangout_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.people_hangout_copy_enabled(),
    'hangouts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'title', t.title,
        'date', to_char(t.hangout_date, 'YYYY-MM-DD'),
        'time', to_char(t.hangout_time, 'HH24:MI'),
        'place', t.place,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'coming', m.coming)
            order by m.joined_at)
          from public.people_hangout_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.hangout_id = t.id), '[]'::jsonb),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'username', p.username,
            'isMe', s.user_id = v_me,
            'body', s.body,
            'done', s.done_at is not null,
            'createdAt', s.created_at)
            order by s.created_at)
          from public.people_hangout_items s
          left join public.user_profiles p on p.id = s.user_id
          where s.hangout_id = t.id),
          '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me,
            'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.people_hangout_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.hangout_id = t.id), '[]'::jsonb))
        order by t.hangout_date, t.hangout_time, t.created_at)
      from public.people_hangouts t
      where public.is_people_hangout_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_people_hangouts(boolean)
  from public, anon;
grant execute on function public.my_people_hangouts(boolean)
  to authenticated;

notify pgrst, 'reload schema';
