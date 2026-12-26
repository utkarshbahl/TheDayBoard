-- Lost & Found group search party (v552 BIG) + Placements
-- copy prep circle (v552 SMALL). A search party per lost
-- item: create, join by code, members by @username, a
-- places-to-check checklist (assigned by @username, ticked
-- checked) and notes; the owner marks it found to close
-- the party. Member-only reads (RLS), RPC-only writes, no
-- alerts; Admin sees counts only, no public counts.
-- Copying a circle is clipboard-only on the device; the
-- server records counts from the real circle after a
-- membership check, never the text. Lifetime counters only
-- ever grow. Labels/limits mirror LOST_FOUND.searchParty
-- and PLACEMENTS.prepCircle.copy in config.js.

insert into public.site_settings (key, value) values
  ('lost_found_search_party_enabled', 'true'),
  ('placements_prep_circle_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('lost_found_search_party_views', 0),
  ('lost_found_search_parties_created', 0),
  ('lost_found_search_party_joins', 0),
  ('lost_found_search_party_places_added', 0),
  ('lost_found_search_party_notes', 0),
  ('lost_found_search_party_found_marks', 0),
  ('placement_prep_circle_copies', 0),
  ('placement_prep_circle_copy_members', 0),
  ('placement_prep_circle_copy_items', 0),
  ('placement_prep_circle_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.lost_found_search_parties (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  item text not null check (char_length(item) between 1 and 90),
  last_seen text check (char_length(last_seen) between 1 and 120),
  found_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.lost_found_search_party_members (
  party_id uuid not null
    references public.lost_found_search_parties (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index if not exists lost_found_search_party_members_user_idx
  on public.lost_found_search_party_members (user_id, party_id);
create table if not exists public.lost_found_search_party_places (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null
    references public.lost_found_search_parties (id)
    on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  assignee_id uuid references auth.users (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lost_found_search_party_places_party_idx
  on public.lost_found_search_party_places (party_id, created_at);
create table if not exists public.lost_found_search_party_notes (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null
    references public.lost_found_search_parties (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists lost_found_search_party_notes_party_idx
  on public.lost_found_search_party_notes (party_id, created_at);

create or replace function public.lost_found_search_party_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'lost_found_search_party_enabled'
      and value = 'false');
$$;
revoke all on function public.lost_found_search_party_enabled()
  from public, anon, authenticated;

create or replace function public.is_lost_found_search_party_member(
  p_party uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.lost_found_search_party_members
    where party_id = p_party and user_id = p_user);
$$;
revoke all on function
  public.is_lost_found_search_party_member(uuid, uuid)
  from public, anon, authenticated;

-- Open = not found and not closed.
create or replace function public.lost_found_search_party_open(
  p_party uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.lost_found_search_parties t
    where t.id = p_party and t.found_at is null
      and t.closed_at is null);
$$;
revoke all on function public.lost_found_search_party_open(uuid)
  from public, anon, authenticated;

alter table public.lost_found_search_parties
  enable row level security;
alter table public.lost_found_search_party_members
  enable row level security;
alter table public.lost_found_search_party_places
  enable row level security;
alter table public.lost_found_search_party_notes
  enable row level security;
revoke all on public.lost_found_search_parties
  from public, anon, authenticated;
revoke all on public.lost_found_search_party_members
  from public, anon, authenticated;
revoke all on public.lost_found_search_party_places
  from public, anon, authenticated;
revoke all on public.lost_found_search_party_notes
  from public, anon, authenticated;
grant select on public.lost_found_search_parties to authenticated;
grant select on public.lost_found_search_party_members
  to authenticated;
grant select on public.lost_found_search_party_places
  to authenticated;
grant select on public.lost_found_search_party_notes
  to authenticated;
drop policy if exists "Search party members only"
  on public.lost_found_search_parties;
create policy "Search party members only"
  on public.lost_found_search_parties for select to authenticated
  using (public.is_lost_found_search_party_member(
    id, (select auth.uid())));
drop policy if exists "Search party members only"
  on public.lost_found_search_party_members;
create policy "Search party members only"
  on public.lost_found_search_party_members
  for select to authenticated
  using (public.is_lost_found_search_party_member(
    party_id, (select auth.uid())));
drop policy if exists "Search party members only"
  on public.lost_found_search_party_places;
create policy "Search party members only"
  on public.lost_found_search_party_places
  for select to authenticated
  using (public.is_lost_found_search_party_member(
    party_id, (select auth.uid())));
drop policy if exists "Search party members only"
  on public.lost_found_search_party_notes;
create policy "Search party members only"
  on public.lost_found_search_party_notes
  for select to authenticated
  using (public.is_lost_found_search_party_member(
    party_id, (select auth.uid())));

create or replace function public.my_lost_found_search_parties(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('enabled', false,
      'parties', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'lost_found_search_party_views');
    perform public.bump_daily_stat('lost_found_search_party_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'parties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'item', t.item,
        'lastSeen', t.last_seen, 'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.found_at is not null then 'found'
          when t.closed_at is not null then 'closed'
          else 'open' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.lost_found_search_party_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.party_id = t.id), '[]'::jsonb),
        'places', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'title', k.title,
            'done', k.done, 'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.lost_found_search_party_places k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.party_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.lost_found_search_party_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.party_id = t.id), '[]'::jsonb))
        order by t.created_at desc)
      from public.lost_found_search_parties t
      where public.is_lost_found_search_party_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_lost_found_search_parties(boolean)
  from public, anon;
grant execute on function public.my_lost_found_search_parties(boolean)
  to authenticated;

create or replace function public.create_lost_found_search_party(
  p_item text, p_last_seen text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item text := trim(coalesce(p_item, ''));
  v_last_seen text := nullif(trim(coalesce(p_last_seen, '')), '');
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_item) not between 1 and 90
     or (v_last_seen is not null
         and char_length(v_last_seen) > 120) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.lost_found_search_parties
        (code, created_by, item, last_seen)
      values (v_code, v_me, v_item, v_last_seen)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.lost_found_search_party_members
    (party_id, user_id) values (v_id, v_me);
  perform public.bump_lifetime_stat(
    'lost_found_search_parties_created');
  perform public.bump_daily_stat('lost_found_search_parties_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_lost_found_search_party(
  text, text) from public, anon;
grant execute on function public.create_lost_found_search_party(
  text, text) to authenticated;

create or replace function public.join_lost_found_search_party(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_party public.lost_found_search_parties%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_party from public.lost_found_search_parties t
   where t.code = upper(trim(coalesce(p_code, '')))
     and public.lost_found_search_party_open(t.id);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_lost_found_search_party_member(v_party.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.lost_found_search_party_members m
   where m.party_id = v_party.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.lost_found_search_party_members
    (party_id, user_id) values (v_party.id, v_me)
  on conflict (party_id, user_id) do nothing;
  perform public.bump_lifetime_stat('lost_found_search_party_joins');
  perform public.bump_daily_stat('lost_found_search_party_joins');
  return jsonb_build_object('ok', true, 'id', v_party.id);
end;
$$;
revoke all on function public.join_lost_found_search_party(text)
  from public, anon;
grant execute on function public.join_lost_found_search_party(text)
  to authenticated;

-- Add a place to check, optionally assigned to a party
-- member by @username (non-members rejected).
create or replace function public.add_lost_found_search_party_place(
  p_party uuid, p_title text, p_assignee text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 120
     or not public.is_lost_found_search_party_member(p_party, v_me)
     or not public.lost_found_search_party_open(p_party) then
    return jsonb_build_object('ok', false);
  end if;
  if nullif(trim(coalesce(p_assignee, '')), '') is not null then
    select m.user_id into v_assignee
      from public.lost_found_search_party_members m
      join public.user_profiles p on p.id = m.user_id
     where m.party_id = p_party
       and lower(p.username) = lower(trim(
         replace(p_assignee, '@', '')));
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.lost_found_search_party_places
    (party_id, created_by, assignee_id, title)
  values (p_party, v_me, v_assignee, v_title)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'lost_found_search_party_places_added');
  perform public.bump_daily_stat(
    'lost_found_search_party_places_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_lost_found_search_party_place(uuid, text, text)
  from public, anon;
grant execute on function
  public.add_lost_found_search_party_place(uuid, text, text)
  to authenticated;

-- Any party member can tick a place checked/unchecked.
create or replace function
  public.set_lost_found_search_party_place_done(
  p_place uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.lost_found_search_party_places k
     set done = coalesce(p_done, false)
   where k.id = p_place
     and public.is_lost_found_search_party_member(k.party_id, v_me)
     and public.lost_found_search_party_open(k.party_id);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_lost_found_search_party_place_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_lost_found_search_party_place_done(uuid, boolean)
  to authenticated;

-- Deleting a place you added (or any place, for the party
-- owner) always works.
create or replace function
  public.delete_lost_found_search_party_place(p_place uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.lost_found_search_party_places k
   where k.id = p_place
     and (k.created_by = v_me or exists (
       select 1 from public.lost_found_search_parties t
        where t.id = k.party_id and t.created_by = v_me));
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_lost_found_search_party_place(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_search_party_place(uuid) to authenticated;

-- Leaving always works; the owner closes instead so the
-- party stays on everyone's list as closed/past.
create or replace function public.leave_lost_found_search_party(
  p_party uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.lost_found_search_parties t where t.id = p_party;
  if v_creator is null
     or not public.is_lost_found_search_party_member(p_party, v_me)
  then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.lost_found_search_parties t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_party and t.found_at is null;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.lost_found_search_party_members m
   where m.party_id = p_party and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_lost_found_search_party(uuid)
  from public, anon;
grant execute on function public.leave_lost_found_search_party(uuid)
  to authenticated;

-- Only the owner marks the item found; that closes the
-- party for everyone (it stays listed as found/past).
create or replace function
  public.mark_lost_found_search_party_found(p_party uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.lost_found_search_parties t
     set found_at = now()
   where t.id = p_party and t.created_by = v_me
     and public.lost_found_search_party_open(t.id);
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    perform public.bump_lifetime_stat(
      'lost_found_search_party_found_marks');
    perform public.bump_daily_stat(
      'lost_found_search_party_found_marks');
  end if;
  return jsonb_build_object('ok', v_updated > 0,
    'found', v_updated > 0);
end;
$$;
revoke all on function
  public.mark_lost_found_search_party_found(uuid)
  from public, anon;
grant execute on function
  public.mark_lost_found_search_party_found(uuid) to authenticated;

create or replace function public.add_lost_found_search_party_note(
  p_party uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_lost_found_search_party_member(p_party, v_me)
     or not public.lost_found_search_party_open(p_party) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.lost_found_search_party_notes
    (party_id, user_id, body)
  values (p_party, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('lost_found_search_party_notes');
  perform public.bump_daily_stat('lost_found_search_party_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_lost_found_search_party_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_lost_found_search_party_note(uuid, text)
  to authenticated;

-- Deleting your own note always works.
create or replace function
  public.delete_lost_found_search_party_note(p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.lost_found_search_party_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_lost_found_search_party_note(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_search_party_note(uuid) to authenticated;

create or replace function public.admin_lost_found_search_party_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'searchPartyViews',
      public.lifetime_stat('lost_found_search_party_views'),
    'searchPartyViewsToday',
      public.daily_stat('lost_found_search_party_views'),
    'searchPartiesCreated',
      public.lifetime_stat('lost_found_search_parties_created'),
    'searchPartiesCreatedToday',
      public.daily_stat('lost_found_search_parties_created'),
    'searchPartiesOpenNow', (select count(*)
      from public.lost_found_search_parties t
      where public.lost_found_search_party_open(t.id)),
    'searchPartyMembersNow', (select count(*)
      from public.lost_found_search_party_members),
    'searchPartyJoins',
      public.lifetime_stat('lost_found_search_party_joins'),
    'searchPartyJoinsToday',
      public.daily_stat('lost_found_search_party_joins'),
    'searchPartyPlacesNow', (select count(*)
      from public.lost_found_search_party_places),
    'searchPartyPlacesCheckedNow', (select count(*)
      from public.lost_found_search_party_places where done),
    'searchPartyPlacesAdded',
      public.lifetime_stat('lost_found_search_party_places_added'),
    'searchPartyFoundNow', (select count(*)
      from public.lost_found_search_parties
      where found_at is not null),
    'searchPartyFoundMarks',
      public.lifetime_stat('lost_found_search_party_found_marks'),
    'searchPartyNotesNow', (select count(*)
      from public.lost_found_search_party_notes),
    'searchPartyNotesAdded',
      public.lifetime_stat('lost_found_search_party_notes'));
end;
$$;
revoke all on function public.admin_lost_found_search_party_stats()
  from public, anon;
grant execute on function public.admin_lost_found_search_party_stats()
  to authenticated;

-- Copy prep circle: member-checked, count-only, members/
-- items/notes counted from the real circle. Needs the prep
-- circle on.
create or replace function
  public.placements_prep_circle_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_prep_circle_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'placements_prep_circle_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.placements_prep_circle_copy_enabled()
  from public, anon, authenticated;

create or replace function public.record_placement_prep_circle_copy(
  p_circle uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_items integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_copy_enabled()
     or not public.is_placement_prep_circle_member(p_circle, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.placement_prep_circle_members m
   where m.circle_id = p_circle;
  select count(*) into v_items
    from public.placement_prep_circle_items k
   where k.circle_id = p_circle;
  select count(*) into v_notes
    from public.placement_prep_circle_notes n
   where n.circle_id = p_circle;
  perform public.bump_lifetime_stat('placement_prep_circle_copies');
  perform public.bump_daily_stat('placement_prep_circle_copies');
  perform public.bump_lifetime_stat(
    'placement_prep_circle_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'placement_prep_circle_copy_items', v_items);
  perform public.bump_lifetime_stat(
    'placement_prep_circle_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'items', v_items, 'notes', v_notes);
end;
$$;
revoke all on function public.record_placement_prep_circle_copy(uuid)
  from public, anon;
grant execute on function public.record_placement_prep_circle_copy(uuid)
  to authenticated;

create or replace function
  public.admin_placement_prep_circle_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'prepCircleCopies',
      public.lifetime_stat('placement_prep_circle_copies'),
    'prepCircleCopiesToday',
      public.daily_stat('placement_prep_circle_copies'),
    'prepCircleCopyMembers',
      public.lifetime_stat('placement_prep_circle_copy_members'),
    'prepCircleCopyItems',
      public.lifetime_stat('placement_prep_circle_copy_items'),
    'prepCircleCopyNotes',
      public.lifetime_stat('placement_prep_circle_copy_notes'));
end;
$$;
revoke all on function public.admin_placement_prep_circle_copy_stats()
  from public, anon;
grant execute on function public.admin_placement_prep_circle_copy_stats()
  to authenticated;

-- Same circle read as v551, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
create or replace function public.my_placement_prep_circles(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'circles', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_prep_circle_views');
    perform public.bump_daily_stat('placement_prep_circle_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.placements_prep_circle_copy_enabled(),
    'circles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'company', t.company,
        'topic', t.topic, 'targetDate', t.target_date,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.closed_at is not null then 'closed'
          when public.placement_prep_circle_open(t.id)
            then 'open'
          else 'past' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.placement_prep_circle_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.circle_id = t.id), '[]'::jsonb),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'kind', k.kind, 'title', k.title,
            'done', k.done, 'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.placement_prep_circle_items k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.circle_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.placement_prep_circle_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.circle_id = t.id), '[]'::jsonb))
        order by t.target_date nulls last, t.created_at)
      from public.placement_prep_circles t
      where public.is_placement_prep_circle_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_prep_circles(boolean)
  from public, anon;
grant execute on function public.my_placement_prep_circles(boolean)
  to authenticated;


notify pgrst, 'reload schema';
