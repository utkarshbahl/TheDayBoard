-- Clubs equipment inventory (v595 BIG) + Games bracket
-- game filter (v595 SMALL).
-- Equipment: an organiser (the person who adds an item)
-- lists equipment for a central club (item name, central
-- category, quantity, condition note); signed-in people
-- request to borrow (quantity, return-by date, note),
-- the organiser approves or declines, the borrower
-- confirms received and marks returned, and the
-- organiser confirms the return. Availability is
-- enforced server-side: approved/received/return-marked
-- quantities never exceed the item quantity, editing
-- quantity never goes below what is committed, and
-- retiring is blocked while loans are open. Inventory
-- is visible to signed-in people (blocked pairs never
-- see each other's items or requests); loan details
-- show only to the organiser and the borrower (RLS +
-- RPC). Own/organiser history stays. No money, no
-- ratings, no public aggregate counts, no reminders;
-- available quantity is functional. Filter: plain All
-- plus the central games present in your own or invited
-- brackets, composing with the bracket lists and
-- search; only a count of filter uses is recorded,
-- never which game. Lifetime counters only grow.
-- Bounds mirror CLUBS.equipment and
-- GAMES.bracketTournaments.gameFilter.

insert into public.site_settings (key, value) values
  ('clubs_equipment_enabled', 'true'),
  ('games_bracket_game_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_equipment_views', 0),
  ('clubs_equipment_items_created', 0),
  ('clubs_equipment_requests', 0),
  ('clubs_equipment_approvals', 0),
  ('clubs_equipment_declines', 0),
  ('clubs_equipment_cancels', 0),
  ('clubs_equipment_received', 0),
  ('clubs_equipment_returns_marked', 0),
  ('clubs_equipment_returns_confirmed', 0),
  ('clubs_equipment_edits', 0),
  ('clubs_equipment_retires', 0),
  ('games_bracket_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_equipment_items (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid not null
    references public.user_profiles (id) on delete cascade,
  club_slug text not null
    check (char_length(btrim(club_slug)) between 1 and 80),
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  category text not null check (category in (
    'audio', 'camera', 'sports', 'tools', 'games',
    'decor', 'electronics', 'other')),
  quantity integer not null
    check (quantity between 1 and 100),
  condition_note text
    check (condition_note is null
      or char_length(btrim(condition_note)) <= 300),
  status text not null default 'active'
    check (status in ('active', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.club_equipment_loans (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null
    references public.club_equipment_items (id)
    on delete cascade,
  borrower_id uuid not null
    references public.user_profiles (id) on delete cascade,
  quantity integer not null
    check (quantity between 1 and 100),
  return_by date not null,
  note text
    check (note is null or char_length(btrim(note)) <= 300),
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'declined',
      'received', 'return_marked', 'returned',
      'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists club_equipment_items_club_idx
  on public.club_equipment_items (club_slug, status);
create index if not exists club_equipment_loans_item_idx
  on public.club_equipment_loans (item_id, status);
create index if not exists club_equipment_loans_borrower_idx
  on public.club_equipment_loans (borrower_id, status);

alter table public.club_equipment_items
  enable row level security;
alter table public.club_equipment_loans
  enable row level security;
revoke all on public.club_equipment_items,
  public.club_equipment_loans
  from public, anon, authenticated;
grant select on public.club_equipment_items,
  public.club_equipment_loans to authenticated;

-- Blocked-pair check, security definer so RLS policies
-- never need direct access to user_blocks.
create or replace function
  public.club_equipment_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function
  public.club_equipment_blocked(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.club_equipment_blocked(uuid, uuid)
  to authenticated;

-- Loan visibility: organiser or borrower only.
create or replace function
  public.club_equipment_loan_visible(p_loan uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.club_equipment_loans l
    join public.club_equipment_items i on i.id = l.item_id
    where l.id = p_loan
      and (l.borrower_id = (select auth.uid())
        or i.organiser_id = (select auth.uid())));
$$;
revoke all on function
  public.club_equipment_loan_visible(uuid)
  from public, anon, authenticated;
grant execute on function
  public.club_equipment_loan_visible(uuid)
  to authenticated;

-- Inventory is signed-in visible, except blocked pairs
-- never see each other's items; retired items show
-- only to their organiser (history).
drop policy if exists "Equipment signed-in visible"
  on public.club_equipment_items;
create policy "Equipment signed-in visible"
  on public.club_equipment_items
  for select to authenticated
  using ((select auth.uid()) is not null
    and (organiser_id = (select auth.uid())
      or (status = 'active'
        and not public.club_equipment_blocked(
          organiser_id, (select auth.uid())))));
drop policy if exists "Equipment loans own or organiser"
  on public.club_equipment_loans;
create policy "Equipment loans own or organiser"
  on public.club_equipment_loans
  for select to authenticated
  using (public.club_equipment_loan_visible(id));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'club_equipment_items', 'club_equipment_loans'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.clubs_equipment_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_equipment_enabled'
      and value = 'false');
$$;
revoke all on function public.clubs_equipment_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_bracket_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_bracket_tournaments_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'games_bracket_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_bracket_game_filter_enabled()
  from public, anon, authenticated;

-- Quantity committed to approved / received /
-- return-marked loans (what availability subtracts).
create or replace function
  public.club_equipment_committed(p_item uuid)
returns integer language sql stable security definer
set search_path = '' as $$
  select coalesce(sum(quantity), 0)::integer
  from public.club_equipment_loans
  where item_id = p_item
    and status in ('approved', 'received',
      'return_marked');
$$;
revoke all on function
  public.club_equipment_committed(uuid)
  from public, anon, authenticated;

-- My equipment view: browse items (active, blocked
-- pairs excluded, own retired included for history)
-- plus every loan where I am borrower or organiser.
-- Loan details never reach anyone else.
create or replace function public.my_club_equipment(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_equipment_enabled() then
    return jsonb_build_object('enabled', false,
      'items', '[]'::jsonb, 'loans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'clubs_equipment_views');
    perform public.bump_daily_stat('clubs_equipment_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'clubSlug', i.club_slug,
          'name', i.name,
          'category', i.category,
          'quantity', i.quantity,
          'available', greatest(0, i.quantity
            - public.club_equipment_committed(i.id)),
          'conditionNote', i.condition_note,
          'status', i.status,
          'isOrganiser', i.organiser_id = v_me,
          'organiserUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = i.organiser_id), ''),
          'createdAt', i.created_at)
        order by i.created_at desc, i.id)
      from public.club_equipment_items i
      where i.organiser_id = v_me
         or (i.status = 'active'
           and not public.club_equipment_blocked(
             i.organiser_id, v_me))),
      '[]'::jsonb),
    'loans', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'itemId', l.item_id,
          'itemName', i.name,
          'clubSlug', i.club_slug,
          'category', i.category,
          'quantity', l.quantity,
          'returnBy', l.return_by,
          'note', l.note,
          'status', l.status,
          'isBorrower', l.borrower_id = v_me,
          'isOrganiser', i.organiser_id = v_me,
          'borrowerUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = l.borrower_id), ''),
          'organiserUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = i.organiser_id), ''),
          'createdAt', l.created_at,
          'updatedAt', l.updated_at)
        order by l.created_at desc, l.id)
      from public.club_equipment_loans l
      join public.club_equipment_items i
        on i.id = l.item_id
      where l.borrower_id = v_me
         or i.organiser_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_club_equipment(boolean)
  from public, anon;
grant execute on function public.my_club_equipment(boolean)
  to authenticated;

create or replace function
  public.create_club_equipment_item(
    p_club_slug text, p_name text, p_category text,
    p_quantity integer, p_condition_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_equipment_enabled()
     or p_club_slug is null
     or not (p_club_slug
       = any (public.club_volunteer_club_slugs()))
     or char_length(btrim(coalesce(p_name, '')))
          not between 1 and 80
     or coalesce(p_category, '') not in (
          'audio', 'camera', 'sports', 'tools', 'games',
          'decor', 'electronics', 'other')
     or coalesce(p_quantity, 0) not between 1 and 100
     or char_length(btrim(coalesce(p_condition_note, '')))
          > 300 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.club_equipment_items (
    organiser_id, club_slug, name, category, quantity,
    condition_note)
  values (v_me, p_club_slug, btrim(p_name), p_category,
    p_quantity,
    nullif(btrim(coalesce(p_condition_note, '')), ''))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'clubs_equipment_items_created');
  perform public.bump_daily_stat(
    'clubs_equipment_items_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_club_equipment_item(
  text, text, text, integer, text) from public, anon;
grant execute on function public.create_club_equipment_item(
  text, text, text, integer, text) to authenticated;

-- Organiser edits or retires their item. Editing
-- quantity never goes below what is committed to open
-- loans; retiring is blocked while any loan is open
-- (requested, approved, received or return-marked).
create or replace function public.act_club_equipment_item(
  p_item uuid, p_action text, p_club_slug text,
  p_name text, p_category text, p_quantity integer,
  p_condition_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.club_equipment_items%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_item from public.club_equipment_items
    where id = p_item for update;
  if not found or v_item.organiser_id <> v_me
     or not public.clubs_equipment_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'retire' then
    if v_item.status <> 'active'
       or exists (select 1
         from public.club_equipment_loans
         where item_id = p_item
           and status in ('requested', 'approved',
             'received', 'return_marked')) then
      return jsonb_build_object('ok', false);
    end if;
    update public.club_equipment_items
      set status = 'retired', updated_at = now()
      where id = p_item;
    perform public.bump_lifetime_stat(
      'clubs_equipment_retires');
    perform public.bump_daily_stat(
      'clubs_equipment_retires');
    return jsonb_build_object('ok', true);
  end if;
  if p_action <> 'edit'
     or v_item.status <> 'active'
     or p_club_slug is null
     or not (p_club_slug
       = any (public.club_volunteer_club_slugs()))
     or char_length(btrim(coalesce(p_name, '')))
          not between 1 and 80
     or coalesce(p_category, '') not in (
          'audio', 'camera', 'sports', 'tools', 'games',
          'decor', 'electronics', 'other')
     or coalesce(p_quantity, 0) not between 1 and 100
     or p_quantity
          < public.club_equipment_committed(p_item)
     or char_length(btrim(coalesce(p_condition_note, '')))
          > 300 then
    return jsonb_build_object('ok', false);
  end if;
  update public.club_equipment_items
    set club_slug = p_club_slug, name = btrim(p_name),
      category = p_category, quantity = p_quantity,
      condition_note =
        nullif(btrim(coalesce(p_condition_note, '')), ''),
      updated_at = now()
    where id = p_item;
  perform public.bump_lifetime_stat('clubs_equipment_edits');
  perform public.bump_daily_stat('clubs_equipment_edits');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.act_club_equipment_item(
  uuid, text, text, text, text, integer, text)
  from public, anon;
grant execute on function public.act_club_equipment_item(
  uuid, text, text, text, text, integer, text)
  to authenticated;

-- Borrow request: signed-in, item active, not own item,
-- blocked pairs excluded, quantity within the item
-- total, return-by today to 90 days ahead (IST).
-- A request reserves nothing; approval enforces
-- availability.
create or replace function
  public.request_club_equipment_loan(
    p_item uuid, p_quantity integer, p_return_by date,
    p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.club_equipment_items%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_item from public.club_equipment_items
    where id = p_item;
  if not found
     or not public.clubs_equipment_enabled()
     or v_item.status <> 'active'
     or v_item.organiser_id = v_me
     or public.club_equipment_blocked(
          v_item.organiser_id, v_me)
     or coalesce(p_quantity, 0) not between 1
          and v_item.quantity
     or p_return_by is null
     or p_return_by < v_today
     or p_return_by > v_today + 90
     or char_length(btrim(coalesce(p_note, ''))) > 300 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.club_equipment_loans (
    item_id, borrower_id, quantity, return_by, note)
  values (p_item, v_me, p_quantity, p_return_by,
    nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'clubs_equipment_requests');
  perform public.bump_daily_stat('clubs_equipment_requests');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.request_club_equipment_loan(
  uuid, integer, date, text) from public, anon;
grant execute on function public.request_club_equipment_loan(
  uuid, integer, date, text) to authenticated;

-- Loan flow: organiser approves (availability enforced
-- under the item row lock) or declines a request;
-- borrower cancels before receiving, confirms received
-- after approval and marks returned; organiser confirms
-- the return. Declining, cancelling and the return flow
-- still work while the feature is off so equipment is
-- never stranded; approving needs it on.
create or replace function public.act_club_equipment_loan(
  p_loan uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_loan public.club_equipment_loans%rowtype;
  v_item public.club_equipment_items%rowtype;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_loan from public.club_equipment_loans
    where id = p_loan for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_item from public.club_equipment_items
    where id = v_loan.item_id for update;
  if p_action = 'approve' then
    if v_item.organiser_id <> v_me
       or v_loan.status <> 'requested'
       or not public.clubs_equipment_enabled()
       or public.club_equipment_blocked(
            v_item.organiser_id, v_loan.borrower_id)
       or v_loan.quantity > v_item.quantity
            - public.club_equipment_committed(v_item.id) then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_approvals';
    update public.club_equipment_loans
      set status = 'approved', updated_at = now()
      where id = p_loan;
  elsif p_action = 'decline' then
    if v_item.organiser_id <> v_me
       or v_loan.status <> 'requested' then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_declines';
    update public.club_equipment_loans
      set status = 'declined', updated_at = now()
      where id = p_loan;
  elsif p_action = 'cancel' then
    if v_loan.borrower_id <> v_me
       or v_loan.status not in ('requested', 'approved') then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_cancels';
    update public.club_equipment_loans
      set status = 'cancelled', updated_at = now()
      where id = p_loan;
  elsif p_action = 'received' then
    if v_loan.borrower_id <> v_me
       or v_loan.status <> 'approved' then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_received';
    update public.club_equipment_loans
      set status = 'received', updated_at = now()
      where id = p_loan;
  elsif p_action = 'mark_returned' then
    if v_loan.borrower_id <> v_me
       or v_loan.status <> 'received' then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_returns_marked';
    update public.club_equipment_loans
      set status = 'return_marked', updated_at = now()
      where id = p_loan;
  elsif p_action = 'confirm_return' then
    if v_item.organiser_id <> v_me
       or v_loan.status <> 'return_marked' then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'clubs_equipment_returns_confirmed';
    update public.club_equipment_loans
      set status = 'returned', updated_at = now()
      where id = p_loan;
  else
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.act_club_equipment_loan(
  uuid, text) from public, anon;
grant execute on function public.act_club_equipment_loan(
  uuid, text) to authenticated;

create or replace function
  public.admin_clubs_equipment_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'equipmentViews', public.lifetime_stat(
      'clubs_equipment_views'),
    'equipmentViewsToday', public.daily_stat(
      'clubs_equipment_views'),
    'equipmentItemsCreated', public.lifetime_stat(
      'clubs_equipment_items_created'),
    'equipmentItemsCreatedToday', public.daily_stat(
      'clubs_equipment_items_created'),
    'equipmentItemsActiveNow', (select count(*)
      from public.club_equipment_items
      where status = 'active'),
    'equipmentRequests', public.lifetime_stat(
      'clubs_equipment_requests'),
    'equipmentRequestsToday', public.daily_stat(
      'clubs_equipment_requests'),
    'equipmentApprovals', public.lifetime_stat(
      'clubs_equipment_approvals'),
    'equipmentDeclines', public.lifetime_stat(
      'clubs_equipment_declines'),
    'equipmentCancels', public.lifetime_stat(
      'clubs_equipment_cancels'),
    'equipmentReceived', public.lifetime_stat(
      'clubs_equipment_received'),
    'equipmentReturnsMarked', public.lifetime_stat(
      'clubs_equipment_returns_marked'),
    'equipmentReturnsConfirmed', public.lifetime_stat(
      'clubs_equipment_returns_confirmed'),
    'equipmentEdits', public.lifetime_stat(
      'clubs_equipment_edits'),
    'equipmentRetires', public.lifetime_stat(
      'clubs_equipment_retires'),
    'equipmentLoansOpenNow', (select count(*)
      from public.club_equipment_loans
      where status in ('requested', 'approved',
        'received', 'return_marked')));
end;
$$;
revoke all on function public.admin_clubs_equipment_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_equipment_stats() to authenticated;

-- Count one bracket game filter use; never which game
-- was picked.
create or replace function
  public.record_games_bracket_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.games_bracket_game_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_bracket_game_filter_uses');
  perform public.bump_daily_stat(
    'games_bracket_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_bracket_game_filter()
  from public, anon;
grant execute on function
  public.record_games_bracket_game_filter()
  to authenticated;

create or replace function
  public.admin_games_bracket_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'bracketGameFilterUses', public.lifetime_stat(
      'games_bracket_game_filter_uses'),
    'bracketGameFilterUsesToday', public.daily_stat(
      'games_bracket_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_bracket_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_bracket_game_filter_stats()
  to authenticated;
