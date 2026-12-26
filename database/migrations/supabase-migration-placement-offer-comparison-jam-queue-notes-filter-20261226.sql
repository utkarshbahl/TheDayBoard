-- Placements offer comparison (v615 BIG) + Jam queue
-- notes filter (v615 SMALL).
-- Offers: a signed-in person keeps their own private
-- offers (company, role, CTC in lakh per year or
-- stipend in rupees per month stored in paise,
-- location, joining date, bond in months, notes and
-- considering/accepted/declined status) and compares
-- them side by side; the highest CTC among offers not
-- declined is labelled plainly in the client.
-- Own-only, no public aggregate counts, no ratings.
-- Filter: plain All / With notes / Without notes
-- above the Jam queue; only a count of filter uses is
-- recorded, never which filter. Lifetime counters
-- only grow. Bounds mirror
-- PLACEMENTS.offerComparison and
-- LISTENING.queueNotes.notesFilter.

insert into public.site_settings (key, value) values
  ('placements_offer_comparison_enabled', 'true'),
  ('jam_queue_notes_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_offers_added', 0),
  ('placement_offers_edited', 0),
  ('placement_offer_status_changes', 0),
  ('placement_offers_deleted', 0),
  ('placement_offer_board_views', 0),
  ('jam_queue_notes_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_offers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  company text not null
    check (char_length(btrim(company)) between 1 and 80),
  role text not null default ''
    check (char_length(role) <= 80),
  amount_type text not null
    check (amount_type in ('ctc', 'stipend')),
  amount_paise bigint not null
    check (amount_paise between 1 and 10000000000),
  location text not null default ''
    check (char_length(location) <= 80),
  joining_date date,
  bond_months integer
    check (bond_months is null
      or bond_months between 0 and 120),
  notes text not null default ''
    check (char_length(notes) <= 500),
  status text not null default 'considering'
    check (status in ('considering', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists placement_offers_user_idx
  on public.placement_offers (user_id, created_at desc);

alter table public.placement_offers
  enable row level security;
revoke all on public.placement_offers from public, anon;
revoke all on public.placement_offers from authenticated;
grant select on public.placement_offers to authenticated;
drop policy if exists "Own placement offers only"
  on public.placement_offers;
create policy "Own placement offers only"
  on public.placement_offers
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'placement_offers') then
    alter publication supabase_realtime
      add table public.placement_offers;
  end if;
end $$;

create or replace function
  public.placements_offer_comparison_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_offer_comparison_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_offer_comparison_enabled()
  from public, anon, authenticated;

create or replace function
  public.jam_queue_notes_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_queue_notes_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_queue_notes_filter_enabled'
        and value = 'false');
$$;
revoke all on function public.jam_queue_notes_filter_enabled()
  from public, anon, authenticated;

-- Own read: every offer, newest first.
create or replace function public.my_placement_offers(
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
      and public.placements_offer_comparison_enabled() then
    perform public.bump_lifetime_stat(
      'placement_offer_board_views');
    perform public.bump_daily_stat(
      'placement_offer_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.placements_offer_comparison_enabled(),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', o.id,
          'company', o.company,
          'role', o.role,
          'amountType', o.amount_type,
          'amountPaise', o.amount_paise,
          'location', o.location,
          'joiningDate', o.joining_date,
          'bondMonths', o.bond_months,
          'notes', o.notes,
          'status', o.status,
          'createdAt', o.created_at)
        order by o.created_at desc)
      from public.placement_offers o
      where o.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_offers(boolean)
  from public, anon;
grant execute on function public.my_placement_offers(boolean)
  to authenticated;

-- Add or edit an own offer. Amount caps mirror the
-- central units: CTC up to 1000 lakh per year,
-- stipend up to 1000000 rupees per month, in paise.
create or replace function public.save_placement_offer(
  p_offer_id uuid, p_company text, p_role text,
  p_amount_type text, p_amount_paise bigint,
  p_location text, p_joining_date date,
  p_bond_months integer, p_notes text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_company text := btrim(coalesce(p_company, ''));
  v_role text := btrim(coalesce(p_role, ''));
  v_location text := btrim(coalesce(p_location, ''));
  v_notes text := btrim(coalesce(p_notes, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.placements_offer_comparison_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_company) not between 1 and 80
     or char_length(v_role) > 80
     or char_length(v_location) > 80
     or char_length(v_notes) > 500
     or p_amount_type is null
     or p_amount_type not in ('ctc', 'stipend')
     or p_amount_paise is null or p_amount_paise < 1
     or (p_amount_type = 'ctc'
       and p_amount_paise > 10000000000)
     or (p_amount_type = 'stipend'
       and p_amount_paise > 100000000)
     or (p_joining_date is not null and (
       extract(year from p_joining_date) < 2000
       or extract(year from p_joining_date) > 2100))
     or (p_bond_months is not null
       and p_bond_months not between 0 and 120)
     or p_status is null
     or p_status not in ('considering', 'accepted', 'declined')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_offer_id is null then
    insert into public.placement_offers (
      user_id, company, role, amount_type, amount_paise,
      location, joining_date, bond_months, notes, status)
    values (v_me, v_company, v_role, p_amount_type,
      p_amount_paise, v_location, p_joining_date,
      p_bond_months, v_notes, p_status)
    returning id into v_id;
    perform public.bump_lifetime_stat('placement_offers_added');
    perform public.bump_daily_stat('placement_offers_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.placement_offers
  set company = v_company, role = v_role,
      amount_type = p_amount_type,
      amount_paise = p_amount_paise,
      location = v_location,
      joining_date = p_joining_date,
      bond_months = p_bond_months,
      notes = v_notes, status = p_status,
      updated_at = now()
  where id = p_offer_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own offers only';
  end if;
  perform public.bump_lifetime_stat('placement_offers_edited');
  perform public.bump_daily_stat('placement_offers_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_placement_offer(
  uuid, text, text, text, bigint, text, date, integer,
  text, text)
  from public, anon;
grant execute on function public.save_placement_offer(
  uuid, text, text, text, bigint, text, date, integer,
  text, text)
  to authenticated;

-- Accept, decline or mark considering again. Only a
-- real change counts.
create or replace function public.set_placement_offer_status(
  p_offer_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.placements_offer_comparison_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_status is null
     or p_status not in ('considering', 'accepted', 'declined')
  then
    return jsonb_build_object('ok', false);
  end if;
  update public.placement_offers
  set status = p_status, updated_at = now()
  where id = p_offer_id and user_id = v_me
    and status <> p_status
  returning id into v_id;
  if v_id is null then
    if exists (select 1 from public.placement_offers
               where id = p_offer_id and user_id = v_me) then
      return jsonb_build_object('ok', true, 'unchanged', true);
    end if;
    raise exception 'Own offers only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_offer_status_changes');
  perform public.bump_daily_stat(
    'placement_offer_status_changes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.set_placement_offer_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_placement_offer_status(uuid, text)
  to authenticated;

-- Deleting your own offer still works while off.
create or replace function public.delete_placement_offer(
  p_offer_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_offers
  where id = p_offer_id and user_id = v_me;
  if not found then
    raise exception 'Own offers only';
  end if;
  perform public.bump_lifetime_stat('placement_offers_deleted');
  perform public.bump_daily_stat('placement_offers_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_placement_offer(uuid)
  from public, anon;
grant execute on function public.delete_placement_offer(uuid)
  to authenticated;

create or replace function public.admin_placement_offer_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementOffersNow', (select count(*)
      from public.placement_offers),
    'placementOfferPeopleNow', (select count(distinct user_id)
      from public.placement_offers),
    'placementOffersConsideringNow', (select count(*)
      from public.placement_offers
      where status = 'considering'),
    'placementOffersAcceptedNow', (select count(*)
      from public.placement_offers where status = 'accepted'),
    'placementOffersDeclinedNow', (select count(*)
      from public.placement_offers where status = 'declined'),
    'placementOffersAdded', public.lifetime_stat(
      'placement_offers_added'),
    'placementOffersAddedToday', public.daily_stat(
      'placement_offers_added'),
    'placementOffersEdited', public.lifetime_stat(
      'placement_offers_edited'),
    'placementOfferStatusChanges', public.lifetime_stat(
      'placement_offer_status_changes'),
    'placementOffersDeleted', public.lifetime_stat(
      'placement_offers_deleted'),
    'placementOfferBoardViews', public.lifetime_stat(
      'placement_offer_board_views'),
    'placementOfferBoardViewsToday', public.daily_stat(
      'placement_offer_board_views'));
end;
$$;
revoke all on function public.admin_placement_offer_stats()
  from public, anon;
grant execute on function public.admin_placement_offer_stats()
  to authenticated;

-- Count one queue notes filter use; never which
-- filter was picked.
create or replace function public.record_jam_queue_notes_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.jam_queue_notes_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_queue_notes_filter_uses');
  perform public.bump_daily_stat(
    'jam_queue_notes_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_jam_queue_notes_filter()
  from public, anon;
grant execute on function public.record_jam_queue_notes_filter()
  to authenticated;

create or replace function
  public.admin_jam_queue_notes_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueNotesFilterUses', public.lifetime_stat(
      'jam_queue_notes_filter_uses'),
    'jamQueueNotesFilterUsesToday', public.daily_stat(
      'jam_queue_notes_filter_uses'));
end;
$$;
revoke all on function public.admin_jam_queue_notes_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_queue_notes_filter_stats()
  to authenticated;
