-- Academics lab partner finder (v593 BIG) + People help
-- board category filter (v593 SMALL). Lab partners: a
-- signed-in person opts in with one listing (central lab
-- subjects, section/batch text, preferred partner trait
-- tags from the central list, availability text, note,
-- active or paused); signed-in people browse and search
-- active listings by lab subject, section/batch or
-- @username, see matches ranked by same lab subject,
-- same section/batch and shared availability/traits with
-- the reasons in plain text, and message a person
-- through the existing direct conversation. The owner
-- edits, pauses, resumes or deletes their own listing.
-- Distinct from study partner matching: this is only
-- about finding a partner for lab work. Listings are
-- signed-in visible while active, paused listings show
-- only to their owner, blocked people are excluded both
-- ways, @username labels, no public aggregate counts,
-- no ratings, no reminders. Filter: a plain All plus
-- central categories row over the v592 help board,
-- composing with its lists and search; only a count of
-- filter uses is recorded, never which category.
-- Lifetime counters only grow. Bounds mirror
-- ACADEMICS.labPartners and PEOPLE.helpBoard
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('academics_lab_partners_enabled', 'true'),
  ('people_help_board_category_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_lab_partner_listings_created', 0),
  ('academics_lab_partner_listings_updated', 0),
  ('academics_lab_partner_listings_paused', 0),
  ('academics_lab_partner_listings_resumed', 0),
  ('academics_lab_partner_listings_deleted', 0),
  ('academics_lab_partner_board_views', 0),
  ('people_help_board_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_lab_partner_listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique
    references public.user_profiles (id) on delete cascade,
  subjects text[] not null check (
    cardinality(subjects) between 1 and 6
    and subjects <@ array[
      'Programming lab', 'Basic Electronics lab',
      'Physics lab', 'Chemistry lab',
      'Data Structures lab', 'DBMS lab',
      'Operating Systems lab', 'Computer Networks lab',
      'Digital Logic lab', 'Other lab']::text[]),
  section text not null
    check (char_length(btrim(section)) between 1 and 40),
  traits text[] not null default '{}' check (
    cardinality(traits) between 1 and 6
    and traits <@ array[
      'Prepares before lab', 'Good at debugging',
      'Writes neat records', 'Punctual',
      'Explains concepts', 'Handles hardware carefully',
      'Fast at viva prep', 'Calm under deadlines']::text[]),
  availability text not null
    check (char_length(btrim(availability))
      between 1 and 160),
  note text not null default ''
    check (char_length(note) <= 240),
  status text not null default 'active'
    check (status in ('active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_lab_partner_listings_status_idx
  on public.academics_lab_partner_listings
    (status, updated_at desc);

alter table public.academics_lab_partner_listings
  enable row level security;
revoke all on public.academics_lab_partner_listings
  from public, anon, authenticated;
grant select on public.academics_lab_partner_listings
  to authenticated;

create or replace function
  public.academics_lab_partner_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.academics_lab_partner_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.academics_lab_partner_blocked(uuid)
  to authenticated;

drop policy if exists "Lab partner listings active or own"
  on public.academics_lab_partner_listings;
create policy "Lab partner listings active or own"
  on public.academics_lab_partner_listings
  for select to authenticated
  using (user_id = (select auth.uid())
    or (status = 'active'
        and not public.academics_lab_partner_blocked(
          user_id)));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_lab_partner_listings') then
    alter publication supabase_realtime
      add table public.academics_lab_partner_listings;
  end if;
end $$;

create or replace function
  public.academics_lab_partners_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_lab_partners_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_lab_partners_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_help_board_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_help_board_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_help_board_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_help_board_category_filter_enabled()
  from public, anon, authenticated;

-- Board read: my own listing in either status, plus
-- other people's active listings (blocked and
-- inactive/hidden profiles excluded). While off, only
-- my own listing returns so it can still be paused or
-- deleted.
create or replace function
  public.my_academics_lab_partners(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_lab_partners_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_lab_partner_board_views');
    perform public.bump_daily_stat(
      'academics_lab_partner_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'mine', (select jsonb_build_object(
        'id', l.id,
        'subjects', to_jsonb(l.subjects),
        'section', l.section,
        'traits', to_jsonb(l.traits),
        'availability', l.availability,
        'note', l.note,
        'status', l.status,
        'updatedAt', l.updated_at)
      from public.academics_lab_partner_listings l
      where l.user_id = v_me),
    'listings', case when not v_enabled
      then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'userId', l.user_id,
          'username', coalesce(p.username, ''),
          'subjects', to_jsonb(l.subjects),
          'section', l.section,
          'traits', to_jsonb(l.traits),
          'availability', l.availability,
          'note', l.note,
          'status', l.status,
          'updatedAt', l.updated_at)
        order by l.updated_at desc, l.id)
      from public.academics_lab_partner_listings l
      join public.user_profiles p on p.id = l.user_id
      where l.status = 'active'
        and l.user_id <> v_me
        and p.is_active = true
        and p.is_discoverable = true
        and p.username is not null
        and not exists (select 1
          from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = l.user_id)
             or (b.blocker_id = l.user_id
                 and b.blocked_id = v_me))),
      '[]'::jsonb) end);
end;
$$;
revoke all on function
  public.my_academics_lab_partners(boolean)
  from public, anon;
grant execute on function
  public.my_academics_lab_partners(boolean)
  to authenticated;

-- Create or edit my one listing. Subjects and traits
-- must come from the central lists, without repeats.
create or replace function
  public.save_academics_lab_partner(
    p_subjects text[], p_section text, p_traits text[],
    p_availability text, p_note text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_old public.academics_lab_partner_listings%rowtype;
  v_subjects text[];
  v_traits text[];
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select array_agg(distinct s) into v_subjects
    from unnest(coalesce(p_subjects, '{}')) as s;
  select array_agg(distinct t) into v_traits
    from unnest(coalesce(p_traits, '{}')) as t;
  if not public.academics_lab_partners_enabled()
     or coalesce(cardinality(v_subjects), 0)
          not between 1 and 6
     or not (v_subjects <@ array[
          'Programming lab', 'Basic Electronics lab',
          'Physics lab', 'Chemistry lab',
          'Data Structures lab', 'DBMS lab',
          'Operating Systems lab',
          'Computer Networks lab', 'Digital Logic lab',
          'Other lab']::text[])
     or char_length(btrim(coalesce(p_section, '')))
          not between 1 and 40
     or coalesce(cardinality(v_traits), 0)
          not between 1 and 6
     or not (v_traits <@ array[
          'Prepares before lab', 'Good at debugging',
          'Writes neat records', 'Punctual',
          'Explains concepts',
          'Handles hardware carefully',
          'Fast at viva prep',
          'Calm under deadlines']::text[])
     or char_length(btrim(coalesce(p_availability, '')))
          not between 1 and 160
     or char_length(btrim(coalesce(p_note, ''))) > 240
     or coalesce(p_status, '') not in
          ('active', 'paused') then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_old
    from public.academics_lab_partner_listings
    where user_id = v_me for update;
  if not found then
    insert into public.academics_lab_partner_listings (
      user_id, subjects, section, traits, availability,
      note, status)
    values (v_me, v_subjects, btrim(p_section), v_traits,
      btrim(p_availability), btrim(coalesce(p_note, '')),
      p_status);
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_created');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_created');
    return jsonb_build_object('ok', true,
      'status', p_status, 'created', true);
  end if;
  update public.academics_lab_partner_listings
    set subjects = v_subjects, section = btrim(p_section),
        traits = v_traits,
        availability = btrim(p_availability),
        note = btrim(coalesce(p_note, '')),
        status = p_status, updated_at = now()
    where user_id = v_me;
  perform public.bump_lifetime_stat(
    'academics_lab_partner_listings_updated');
  perform public.bump_daily_stat(
    'academics_lab_partner_listings_updated');
  if v_old.status = 'active' and p_status = 'paused' then
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_paused');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_paused');
  elsif v_old.status = 'paused'
      and p_status = 'active' then
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_resumed');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_resumed');
  end if;
  return jsonb_build_object('ok', true,
    'status', p_status, 'created', false);
end;
$$;
revoke all on function public.save_academics_lab_partner(
  text[], text, text[], text, text, text)
  from public, anon;
grant execute on function public.save_academics_lab_partner(
  text[], text, text[], text, text, text)
  to authenticated;

-- Pause, resume or delete my own listing. Pausing and
-- deleting work while off so nobody is stranded;
-- resuming needs the finder on.
create or replace function
  public.manage_academics_lab_partner(p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_old public.academics_lab_partner_listings%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_old
    from public.academics_lab_partner_listings
    where user_id = v_me for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_action = 'pause' then
    if v_old.status <> 'active' then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_lab_partner_listings
      set status = 'paused', updated_at = now()
      where user_id = v_me;
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_paused');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_paused');
    return jsonb_build_object('ok', true,
      'status', 'paused');
  elsif p_action = 'resume' then
    if v_old.status <> 'paused'
       or not public.academics_lab_partners_enabled() then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_lab_partner_listings
      set status = 'active', updated_at = now()
      where user_id = v_me;
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_resumed');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_resumed');
    return jsonb_build_object('ok', true,
      'status', 'active');
  elsif p_action = 'delete' then
    delete from public.academics_lab_partner_listings
      where user_id = v_me;
    perform public.bump_lifetime_stat(
      'academics_lab_partner_listings_deleted');
    perform public.bump_daily_stat(
      'academics_lab_partner_listings_deleted');
    return jsonb_build_object('ok', true,
      'status', 'deleted');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.manage_academics_lab_partner(text)
  from public, anon;
grant execute on function
  public.manage_academics_lab_partner(text)
  to authenticated;

create or replace function
  public.admin_academics_lab_partner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'labPartnersActiveNow', (select count(*)
      from public.academics_lab_partner_listings
      where status = 'active'),
    'labPartnersPausedNow', (select count(*)
      from public.academics_lab_partner_listings
      where status = 'paused'),
    'labPartnerListingsCreated', public.lifetime_stat(
      'academics_lab_partner_listings_created'),
    'labPartnerListingsCreatedToday', public.daily_stat(
      'academics_lab_partner_listings_created'),
    'labPartnerListingsUpdated', public.lifetime_stat(
      'academics_lab_partner_listings_updated'),
    'labPartnerListingsPaused', public.lifetime_stat(
      'academics_lab_partner_listings_paused'),
    'labPartnerListingsResumed', public.lifetime_stat(
      'academics_lab_partner_listings_resumed'),
    'labPartnerListingsDeleted', public.lifetime_stat(
      'academics_lab_partner_listings_deleted'),
    'labPartnerBoardViews', public.lifetime_stat(
      'academics_lab_partner_board_views'),
    'labPartnerBoardViewsToday', public.daily_stat(
      'academics_lab_partner_board_views'));
end;
$$;
revoke all on function
  public.admin_academics_lab_partner_stats()
  from public, anon;
grant execute on function
  public.admin_academics_lab_partner_stats()
  to authenticated;

-- Count one help board category filter use; never which
-- category was picked.
create or replace function
  public.record_people_help_board_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .people_help_board_category_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_help_board_category_filter_uses');
  perform public.bump_daily_stat(
    'people_help_board_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_help_board_category_filter()
  from public, anon;
grant execute on function
  public.record_people_help_board_category_filter()
  to authenticated;

create or replace function
  public.admin_people_help_board_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleHelpBoardCategoryFilterUses',
      public.lifetime_stat(
        'people_help_board_category_filter_uses'),
    'peopleHelpBoardCategoryFilterUsesToday',
      public.daily_stat(
        'people_help_board_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_help_board_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_help_board_category_filter_stats()
  to authenticated;
