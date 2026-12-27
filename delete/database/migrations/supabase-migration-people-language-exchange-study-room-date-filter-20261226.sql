-- People language exchange (v607 BIG) + Academics study
-- room date filter (v607 SMALL). Language exchange:
-- opt-in signed-in listing of languages I speak and
-- languages I want to practise, each with a level from
-- the central lists, availability, note, active/paused.
-- Distinct from the skill swap board. Signed-in people
-- browse/search active listings; match ranking, level
-- fit and plain reason lines are worked out on the
-- device from listings they can see. Own-only writes,
-- blocked excluded, paused hidden from others, no
-- public aggregate counts, no ratings, no reminders.
-- Date filter: plain All/Today/Tomorrow/This week in
-- Room slots; only a count of uses is recorded, never
-- which range. Lifetime counters only grow. Bounds
-- mirror PEOPLE.languageExchange and
-- ACADEMICS.studyRoomSlots.dateFilter.

insert into public.site_settings (key, value) values
  ('people_language_exchange_enabled', 'true'),
  ('academics_study_room_slots_date_filter_enabled',
   'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_language_exchange_saves', 0),
  ('people_language_exchange_views', 0),
  ('people_language_exchange_deletes', 0),
  ('academics_study_room_date_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_language_exchange_listings (
  user_id uuid primary key references auth.users (id)
    on delete cascade,
  speak jsonb not null default '[]'::jsonb
    check (jsonb_typeof(speak) = 'array'
      and jsonb_array_length(speak) <= 6),
  want jsonb not null default '[]'::jsonb
    check (jsonb_typeof(want) = 'array'
      and jsonb_array_length(want) <= 6),
  availability text not null default ''
    check (char_length(availability) <= 80),
  note text not null default ''
    check (char_length(note) <= 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jsonb_array_length(speak)
    + jsonb_array_length(want) > 0)
);

alter table public.people_language_exchange_listings
  enable row level security;
alter table public.people_language_exchange_listings
  replica identity full;
revoke all on public.people_language_exchange_listings
  from public, anon, authenticated;
grant select on public.people_language_exchange_listings
  to authenticated;
create or replace function
  public.people_language_exchange_blocked(p_other uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_other)
       or (b.blocker_id = p_other
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function
  public.people_language_exchange_blocked(uuid)
  from public, anon, authenticated;
grant execute on function
  public.people_language_exchange_blocked(uuid)
  to authenticated;
drop policy if exists "Language exchange own or active"
  on public.people_language_exchange_listings;
create policy "Language exchange own or active"
  on public.people_language_exchange_listings
  for select to authenticated
  using (user_id = (select auth.uid())
    or (active
        and not public.people_language_exchange_blocked(
          user_id)));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_language_exchange_listings')
  then
    alter publication supabase_realtime
      add table public.people_language_exchange_listings;
  end if;
end $$;

create or replace function
  public.people_language_exchange_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_language_exchange_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_language_exchange_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_study_room_date_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_study_room_slots_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_study_room_slots_date_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_study_room_date_filter_enabled()
  from public, anon, authenticated;

-- Own listing plus other active listings (signed-in
-- only, blocked excluded, paused hidden). While off,
-- only the own listing returns so it can be paused or
-- deleted.
create or replace function
  public.my_people_language_exchange(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_language_exchange_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'people_language_exchange_views');
    perform public.bump_daily_stat(
      'people_language_exchange_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'own', (select jsonb_build_object(
        'speak', l.speak, 'want', l.want,
        'availability', l.availability, 'note', l.note,
        'active', l.active)
      from public.people_language_exchange_listings l
      where l.user_id = v_me),
    'listings', case when not v_enabled then '[]'::jsonb
      else coalesce((select jsonb_agg(jsonb_build_object(
          'userId', l.user_id, 'username', p.username,
          'speak', l.speak, 'want', l.want,
          'availability', l.availability, 'note', l.note)
        order by lower(p.username))
        from public.people_language_exchange_listings l
        join public.user_profiles p on p.id = l.user_id
        where l.user_id <> v_me and l.active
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
  public.my_people_language_exchange(boolean)
  from public, anon;
grant execute on function
  public.my_people_language_exchange(boolean)
  to authenticated;

-- Save own listing. Languages and levels must be the
-- central ones; duplicates by language keep the first.
-- While off, only pausing an existing listing works.
create or replace function
  public.save_people_language_exchange(
    p_speak jsonb, p_want jsonb,
    p_availability text default '',
    p_note text default '',
    p_active boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_language_exchange_enabled();
  v_speak jsonb;
  v_want jsonb;
  v_languages text[] := array['English', 'Hindi',
    'Punjabi', 'Bengali', 'Tamil', 'Telugu', 'Malayalam',
    'Kannada', 'Marathi', 'Gujarati', 'Urdu', 'Sanskrit',
    'Assamese', 'Odia', 'Nepali', 'French', 'German',
    'Spanish', 'Portuguese', 'Italian', 'Japanese',
    'Korean', 'Mandarin', 'Arabic', 'Russian'];
  v_levels text[] := array['Beginner', 'Elementary',
    'Intermediate', 'Advanced', 'Fluent'];
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_speak is null or p_want is null
     or jsonb_typeof(p_speak) <> 'array'
     or jsonb_typeof(p_want) <> 'array'
     or jsonb_array_length(p_speak) > 6
     or jsonb_array_length(p_want) > 6
     or char_length(coalesce(p_availability, '')) > 80
     or char_length(coalesce(p_note, '')) > 200 then
    return jsonb_build_object('ok', false); end if;
  if exists (select 1 from (
        select elem from jsonb_array_elements(p_speak) elem
        union all
        select elem from jsonb_array_elements(p_want) elem
      ) t
      where jsonb_typeof(elem) <> 'object'
         or not ((elem ->> 'language')
                   = any (v_languages))
         or not ((elem ->> 'level') = any (v_levels))) then
    return jsonb_build_object('ok', false); end if;
  select coalesce(jsonb_agg(entry order by first_ord),
      '[]'::jsonb) into v_speak from (
    select (array_agg(jsonb_build_object(
        'language', elem ->> 'language',
        'level', elem ->> 'level')
        order by ord))[1] as entry,
      min(ord) as first_ord
    from jsonb_array_elements(p_speak)
      with ordinality as t(elem, ord)
    group by elem ->> 'language') d;
  select coalesce(jsonb_agg(entry order by first_ord),
      '[]'::jsonb) into v_want from (
    select (array_agg(jsonb_build_object(
        'language', elem ->> 'language',
        'level', elem ->> 'level')
        order by ord))[1] as entry,
      min(ord) as first_ord
    from jsonb_array_elements(p_want)
      with ordinality as t(elem, ord)
    group by elem ->> 'language') d;
  if jsonb_array_length(v_speak)
       + jsonb_array_length(v_want) = 0 then
    return jsonb_build_object('ok', false); end if;
  if not v_enabled and (coalesce(p_active, true)
      or not exists (select 1
        from public.people_language_exchange_listings
        where user_id = v_me)) then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  insert into public.people_language_exchange_listings (
    user_id, speak, want, availability, note, active,
    updated_at)
  values (v_me, v_speak, v_want,
    btrim(coalesce(p_availability, '')),
    btrim(coalesce(p_note, '')),
    coalesce(p_active, true), now())
  on conflict (user_id) do update set
    speak = excluded.speak, want = excluded.want,
    availability = excluded.availability,
    note = excluded.note, active = excluded.active,
    updated_at = now();
  if v_enabled then
    perform public.bump_lifetime_stat(
      'people_language_exchange_saves');
    perform public.bump_daily_stat(
      'people_language_exchange_saves');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_people_language_exchange(
    jsonb, jsonb, text, text, boolean)
  from public, anon;
grant execute on function
  public.save_people_language_exchange(
    jsonb, jsonb, text, text, boolean)
  to authenticated;

-- Delete own listing; works while off too.
create or replace function
  public.delete_people_language_exchange()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_language_exchange_listings
    where user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat(
      'people_language_exchange_deletes');
    perform public.bump_daily_stat(
      'people_language_exchange_deletes');
  end if;
  return jsonb_build_object('ok', true,
    'deleted', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_people_language_exchange()
  from public, anon;
grant execute on function
  public.delete_people_language_exchange()
  to authenticated;

create or replace function
  public.admin_people_language_exchange_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLanguageExchangeListingsNow', (select count(*)
      from public.people_language_exchange_listings),
    'peopleLanguageExchangeActiveNow', (select count(*)
      from public.people_language_exchange_listings
      where active),
    'peopleLanguageExchangePausedNow', (select count(*)
      from public.people_language_exchange_listings
      where not active),
    'peopleLanguageExchangeSaves', public.lifetime_stat(
      'people_language_exchange_saves'),
    'peopleLanguageExchangeSavesToday',
      public.daily_stat('people_language_exchange_saves'),
    'peopleLanguageExchangeViews', public.lifetime_stat(
      'people_language_exchange_views'),
    'peopleLanguageExchangeViewsToday',
      public.daily_stat('people_language_exchange_views'),
    'peopleLanguageExchangeDeletes', public.lifetime_stat(
      'people_language_exchange_deletes'));
end;
$$;
revoke all on function
  public.admin_people_language_exchange_stats()
  from public, anon;
grant execute on function
  public.admin_people_language_exchange_stats()
  to authenticated;

-- Count one study room date filter use; never the range.
create or replace function
  public.record_academics_study_room_date_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.academics_study_room_date_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_study_room_date_filter_uses');
  perform public.bump_daily_stat(
    'academics_study_room_date_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_study_room_date_filter()
  from public, anon;
grant execute on function
  public.record_academics_study_room_date_filter()
  to authenticated;

create or replace function
  public.admin_academics_study_room_date_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyRoomDateFilterUses', public.lifetime_stat(
      'academics_study_room_date_filter_uses'),
    'studyRoomDateFilterUsesToday', public.daily_stat(
      'academics_study_room_date_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_study_room_date_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_study_room_date_filter_stats()
  to authenticated;

-- Study room slots read (v607 SMALL): same v606 payload
-- plus whether the date filter is on, so the filter row
-- hides while its toggle (or Room slots) is off.
create or replace function
  public.my_academics_study_room_slots(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_study_room_slots_enabled();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_study_room_slots_views');
    perform public.bump_daily_stat(
      'academics_study_room_slots_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'dateFilterEnabled',
      public.academics_study_room_date_filter_enabled(),
    'rooms', public.academics_study_room_rooms(),
    'availability', case when not v_enabled
      then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
          'roomKey', x.room_key,
          'date', to_char(x.booking_date, 'YYYY-MM-DD'),
          'slot', x.slot_key,
          'bookedSeats', x.seats))
      from (select b.room_key, b.booking_date, b.slot_key,
              sum(b.group_size) as seats
            from public.academics_study_room_bookings b
            where b.status in ('booked', 'started')
              and b.booking_date
                between v_today and v_today + 14
            group by b.room_key, b.booking_date,
              b.slot_key) x),
      '[]'::jsonb) end,
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', b.id,
          'roomKey', b.room_key,
          'roomName', b.room_name,
          'date', to_char(b.booking_date, 'YYYY-MM-DD'),
          'slot', b.slot_key,
          'groupSize', b.group_size,
          'purpose', b.purpose,
          'subject', b.subject,
          'status', b.status,
          'mine', b.organiser_id = v_me,
          'organiserUsername',
            coalesce(op.username, ''),
          'myMemberStatus', coalesce((
            select m.status
            from public.academics_study_room_members m
            where m.booking_id = b.id
              and m.user_id = v_me), ''),
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'status', m.status)
              order by mp.username, m.user_id)
            from public.academics_study_room_members m
            join public.user_profiles mp
              on mp.id = m.user_id
            where m.booking_id = b.id), '[]'::jsonb),
          'createdAt', b.created_at)
        order by b.booking_date, b.slot_key,
          b.created_at, b.id)
      from public.academics_study_room_bookings b
      join public.user_profiles op
        on op.id = b.organiser_id
      where b.booking_date >= v_today - 30
        and (b.organiser_id = v_me
          or exists (select 1
            from public.academics_study_room_members m
            where m.booking_id = b.id
              and m.user_id = v_me))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_study_room_slots(boolean)
  from public, anon;
grant execute on function
  public.my_academics_study_room_slots(boolean)
  to authenticated;
