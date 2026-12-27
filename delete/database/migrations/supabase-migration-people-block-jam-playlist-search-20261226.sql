-- People block list (v428 BIG) + Jam playlist search (v428 SMALL).
-- Blocking an @username is private to the blocker: the blocked
-- person is never told, and no counts are public. While a block
-- stands, neither side can start a direct conversation, send a
-- direct message (including forwards and Jam-in-chat links), call
-- directly, or invite the other to a group chat, group call, game
-- or team challenge, playlist editing, a bus group or a split
-- group. Group chats both already belong to keep working.
-- Playlist search filters your own playlists on your device; only
-- a count of settled searches is recorded, never the text.

insert into public.site_settings (key, value) values
  ('people_block_enabled', 'true'),
  ('jam_playlist_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx
  on public.user_blocks (blocked_id);
alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from public, anon, authenticated;
-- No policies: RPCs below are the only route, own rows only.

create or replace function public.is_blocked_pair(p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select p_a is not null and p_b is not null and p_a <> p_b and exists (
    select 1 from public.user_blocks
    where (blocker_id = p_a and blocked_id = p_b)
       or (blocker_id = p_b and blocked_id = p_a));
$$;
revoke all on function public.is_blocked_pair(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.block_user(p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_target public.user_profiles%rowtype;
  v_inserted int;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'people_block_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select * into v_target from public.user_profiles
    where lower(username) = lower(trim(both '@' from coalesce(p_username, '')))
      and is_discoverable is distinct from false;
  if not found or v_target.id = v_me then
    raise exception 'No discoverable profile found for that username';
  end if;
  insert into public.user_blocks (blocker_id, blocked_id)
    values (v_me, v_target.id)
    on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    perform public.bump_lifetime_stat('people_blocks');
    perform public.bump_daily_stat('people_blocks');
  end if;
  return jsonb_build_object('enabled', true,
    'username', v_target.username, 'already', v_inserted = 0);
end;
$$;
revoke all on function public.block_user(text) from public, anon;
grant execute on function public.block_user(text) to authenticated;

-- Unblocking always works, even if the Admin toggle is off, so a
-- block can never be trapped on.
create or replace function public.unblock_user(p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted int;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.user_blocks b
    using public.user_profiles p
    where b.blocker_id = v_me and b.blocked_id = p.id
      and lower(p.username)
        = lower(trim(both '@' from coalesce(p_username, '')));
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('people_unblocks');
    perform public.bump_daily_stat('people_unblocks');
  end if;
  return jsonb_build_object('removed', v_deleted > 0);
end;
$$;
revoke all on function public.unblock_user(text) from public, anon;
grant execute on function public.unblock_user(text) to authenticated;

create or replace function public.my_blocked_users()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'people_block_enabled' and value = 'false'),
    'users', coalesce((select jsonb_agg(jsonb_build_object(
        'username', p.username) order by b.created_at)
      from public.user_blocks b
      join public.user_profiles p on p.id = b.blocked_id
      where b.blocker_id = v_me and p.username is not null),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_blocked_users() from public, anon;
grant execute on function public.my_blocked_users() to authenticated;

create or replace function public.admin_people_block_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleBlocks', public.lifetime_stat('people_blocks'),
    'peopleBlocksToday', public.daily_stat('people_blocks'),
    'peopleUnblocks', public.lifetime_stat('people_unblocks'),
    'peopleUnblocksToday', public.daily_stat('people_unblocks'),
    'peopleBlocksNow', (select count(*) from public.user_blocks),
    'peopleBlockersNow',
      (select count(distinct blocker_id) from public.user_blocks));
end;
$$;
revoke all on function public.admin_people_block_stats()
  from public, anon;
grant execute on function public.admin_people_block_stats()
  to authenticated;

-- Enforcement. One generic message: it never reveals a block.
create or replace function public.reject_blocked_pair()
returns trigger language plpgsql security definer
set search_path = public as $$
declare v_a uuid; v_b uuid;
begin
  if tg_table_name = 'direct_conversations' then
    if new.kind = 'group' then return new; end if;
    v_a := new.user_one; v_b := new.user_two;
  elsif tg_table_name = 'direct_messages' then
    select case when c.user_one = new.sender_id
                then c.user_two else c.user_one end
      into v_b
      from public.direct_conversations c
      where c.id = new.conversation_id and c.kind is distinct from 'group';
    v_a := new.sender_id;
  elsif tg_table_name = 'direct_calls' then
    v_a := new.caller_id; v_b := new.callee_id;
  elsif tg_table_name = 'game_challenges' then
    v_a := new.challenger_id; v_b := new.opponent_id;
  elsif tg_table_name = 'group_call_participants' then
    v_a := new.invited_by; v_b := new.user_id;
  elsif tg_table_name = 'jam_playlist_editors' then
    v_a := new.added_by; v_b := new.user_id;
  elsif tg_table_name = 'bus_live_group_members' then
    v_a := new.invited_by; v_b := new.user_id;
  elsif tg_table_name = 'split_group_members' then
    v_a := new.added_by; v_b := new.user_id;
  elsif tg_table_name = 'conversation_members' then
    select c.created_by into v_a
      from public.direct_conversations c
      where c.id = new.conversation_id;
    v_b := new.user_id;
  elsif tg_table_name = 'game_team_challenge_members' then
    select t.creator_id into v_a
      from public.game_team_challenges t
      where t.id = new.challenge_id;
    v_b := new.user_id;
  end if;
  if public.is_blocked_pair(v_a, v_b) then
    raise exception 'This person is unavailable.';
  end if;
  return new;
end;
$$;
revoke all on function public.reject_blocked_pair()
  from public, anon, authenticated;

drop trigger if exists direct_conversations_block_guard
  on public.direct_conversations;
create trigger direct_conversations_block_guard
  before insert on public.direct_conversations
  for each row execute function public.reject_blocked_pair();
drop trigger if exists direct_messages_block_guard
  on public.direct_messages;
create trigger direct_messages_block_guard
  before insert on public.direct_messages
  for each row execute function public.reject_blocked_pair();
drop trigger if exists direct_calls_block_guard
  on public.direct_calls;
create trigger direct_calls_block_guard
  before insert on public.direct_calls
  for each row execute function public.reject_blocked_pair();
drop trigger if exists game_challenges_block_guard
  on public.game_challenges;
create trigger game_challenges_block_guard
  before insert on public.game_challenges
  for each row execute function public.reject_blocked_pair();
drop trigger if exists group_call_participants_block_guard
  on public.group_call_participants;
create trigger group_call_participants_block_guard
  before insert on public.group_call_participants
  for each row execute function public.reject_blocked_pair();
drop trigger if exists jam_playlist_editors_block_guard
  on public.jam_playlist_editors;
create trigger jam_playlist_editors_block_guard
  before insert on public.jam_playlist_editors
  for each row execute function public.reject_blocked_pair();
drop trigger if exists bus_live_group_members_block_guard
  on public.bus_live_group_members;
create trigger bus_live_group_members_block_guard
  before insert on public.bus_live_group_members
  for each row execute function public.reject_blocked_pair();
drop trigger if exists split_group_members_block_guard
  on public.split_group_members;
create trigger split_group_members_block_guard
  before insert on public.split_group_members
  for each row execute function public.reject_blocked_pair();
drop trigger if exists conversation_members_block_guard
  on public.conversation_members;
create trigger conversation_members_block_guard
  before insert on public.conversation_members
  for each row execute function public.reject_blocked_pair();
drop trigger if exists game_team_challenge_members_block_guard
  on public.game_team_challenge_members;
create trigger game_team_challenge_members_block_guard
  before insert on public.game_team_challenge_members
  for each row execute function public.reject_blocked_pair();

create or replace function public.record_jam_playlist_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_playlist_search_enabled'
               and value = 'false')
     or exists (select 1 from public.site_settings
             where key = 'jam_playlists_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('jam_playlist_searches');
  perform public.bump_daily_stat('jam_playlist_searches');
end;
$$;
revoke all on function public.record_jam_playlist_search()
  from public, anon;
grant execute on function public.record_jam_playlist_search()
  to authenticated;

create or replace function public.admin_jam_playlist_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamPlaylistSearches',
      public.lifetime_stat('jam_playlist_searches'),
    'jamPlaylistSearchesToday',
      public.daily_stat('jam_playlist_searches'));
end;
$$;
revoke all on function public.admin_jam_playlist_search_stats()
  from public, anon;
grant execute on function public.admin_jam_playlist_search_stats()
  to authenticated;
