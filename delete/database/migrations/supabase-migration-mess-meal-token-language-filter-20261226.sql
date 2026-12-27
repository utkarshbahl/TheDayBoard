-- Mess meal token queue (v608 BIG) + People language
-- exchange language filter (v608 SMALL). Meal tokens:
-- signed-in Mess panel, distinct from the menu and
-- the order pool. Book one token for a central meal
-- (breakfast, lunch, snacks, dinner), a date and a
-- central time slot; one active token per person per
-- meal and date, queue position by booking time,
-- capacity per slot from Admin config enforced here
-- under an advisory lock, a full slot waitlists and
-- promotes automatically on cancel, served or
-- no-show or when Admin raises capacity. Cancel your
-- own, mark served your own or as staff/admin
-- (existing admin/laundry_staff roles), staff mark
-- no-show. Token details are owner/staff only by RLS
-- and RPC; other signed-in people get tokens left
-- only. No alerts, reminders, ratings, money or
-- public aggregate counts. Language filter: plain
-- All plus central languages present in active
-- listings; only a count of uses is recorded, never
-- which language. Lifetime counters only grow.
-- Bounds mirror MESS_MENU.mealToken and
-- PEOPLE.languageExchange.languageFilter.

insert into public.site_settings (key, value) values
  ('mess_meal_token_enabled', 'true'),
  ('people_language_exchange_language_filter_enabled',
   'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_meal_tokens_booked', 0),
  ('mess_meal_tokens_waitlisted', 0),
  ('mess_meal_tokens_promoted', 0),
  ('mess_meal_tokens_cancelled', 0),
  ('mess_meal_tokens_served', 0),
  ('mess_meal_tokens_no_show', 0),
  ('mess_meal_token_views', 0),
  ('people_language_exchange_language_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_meal_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  meal text not null check (meal in (
    'breakfast', 'lunch', 'snacks', 'dinner')),
  token_date date not null,
  slot_key text not null
    check (char_length(slot_key) between 1 and 80),
  slot_label text not null
    check (char_length(btrim(slot_label)) between 1 and 40),
  status text not null default 'booked'
    check (status in ('booked', 'waitlisted', 'served',
      'cancelled', 'no_show')),
  seq bigint generated always as identity,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mess_meal_tokens
  add column if not exists seq bigint
  generated always as identity;
-- One active token per person per meal and date; a
-- served token also holds the meal so it cannot be
-- booked twice, while cancelled/no-show frees it.
create unique index if not exists
  mess_meal_tokens_one_active_idx
  on public.mess_meal_tokens (user_id, meal, token_date)
  where status in ('booked', 'waitlisted', 'served');
create index if not exists mess_meal_tokens_slot_idx
  on public.mess_meal_tokens
    (meal, token_date, slot_key, status, seq);
create index if not exists mess_meal_tokens_user_idx
  on public.mess_meal_tokens (user_id, token_date);

alter table public.mess_meal_tokens
  enable row level security;
alter table public.mess_meal_tokens replica identity full;
revoke all on public.mess_meal_tokens
  from public, anon, authenticated;
grant select on public.mess_meal_tokens to authenticated;

create or replace function
  public.mess_meal_token_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_meal_token_enabled'
      and value = 'false');
$$;
revoke all on function public.mess_meal_token_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_language_exchange_language_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_language_exchange_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_language_exchange_language_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_language_exchange_language_filter_enabled()
  from public, anon, authenticated;

-- Staff/admin by the existing roles (same roles as
-- the staff desk).
create or replace function
  public.mess_meal_token_is_staff()
returns boolean language sql stable security definer
set search_path = '' as $$
  select coalesce(
    (select auth.jwt() -> 'app_metadata' ->> 'role')
      in ('admin', 'laundry_staff'), false);
$$;
revoke all on function public.mess_meal_token_is_staff()
  from public, anon;
grant execute on function public.mess_meal_token_is_staff()
  to authenticated;

drop policy if exists "Meal tokens own or staff"
  on public.mess_meal_tokens;
create policy "Meal tokens own or staff"
  on public.mess_meal_tokens
  for select to authenticated
  using (user_id = (select auth.uid())
    or public.mess_meal_token_is_staff());

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'mess_meal_tokens') then
    alter publication supabase_realtime
      add table public.mess_meal_tokens;
  end if;
end $$;

-- Meal slots and capacities from the central Admin
-- setting, falling back to the central defaults when
-- the setting is missing or unreadable.
create or replace function public.mess_meal_token_slots()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_value text;
  v_slots jsonb;
begin
  select value into v_value from public.site_settings
    where key = 'mess_meal_token_slots';
  begin
    v_slots := v_value::jsonb;
  exception when others then
    v_slots := null;
  end;
  if v_slots is null
     or jsonb_typeof(v_slots) <> 'array'
     or jsonb_array_length(v_slots) = 0 then
    v_slots := '[
      {"meal":"breakfast","key":"breakfast-730-830","label":"7:30–8:30","capacity":60},
      {"meal":"breakfast","key":"breakfast-830-930","label":"8:30–9:30","capacity":60},
      {"meal":"lunch","key":"lunch-1200-1300","label":"12:00–13:00","capacity":80},
      {"meal":"lunch","key":"lunch-1300-1400","label":"13:00–14:00","capacity":80},
      {"meal":"snacks","key":"snacks-1630-1730","label":"16:30–17:30","capacity":60},
      {"meal":"dinner","key":"dinner-1900-2000","label":"19:00–20:00","capacity":80},
      {"meal":"dinner","key":"dinner-2000-2100","label":"20:00–21:00","capacity":80}
    ]'::jsonb;
  end if;
  return v_slots;
end;
$$;
revoke all on function public.mess_meal_token_slots()
  from public, anon, authenticated;

-- Promote waitlisted tokens for one meal slot, oldest
-- first, while booked tokens are under capacity.
create or replace function public.mess_meal_token_promote(
    p_meal text, p_date date, p_slot_key text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_capacity integer;
  v_used integer;
  v_row record;
begin
  select (slot ->> 'capacity')::integer into v_capacity
    from jsonb_array_elements(
      public.mess_meal_token_slots()) slot
    where slot ->> 'meal' = p_meal
      and slot ->> 'key' = p_slot_key;
  if v_capacity is null then return; end if;
  perform pg_advisory_xact_lock(hashtext(
    'meal-token:' || p_meal || ':' || p_date::text
    || ':' || p_slot_key));
  select count(*) into v_used
    from public.mess_meal_tokens
    where meal = p_meal and token_date = p_date
      and slot_key = p_slot_key and status = 'booked';
  for v_row in
    select id from public.mess_meal_tokens
      where meal = p_meal and token_date = p_date
        and slot_key = p_slot_key
        and status = 'waitlisted'
      order by seq
  loop
    exit when v_used >= v_capacity;
    update public.mess_meal_tokens
      set status = 'booked', updated_at = now()
      where id = v_row.id and status = 'waitlisted';
    if found then
      v_used := v_used + 1;
      perform public.bump_lifetime_stat(
        'mess_meal_tokens_promoted');
      perform public.bump_daily_stat(
        'mess_meal_tokens_promoted');
    end if;
  end loop;
end;
$$;
revoke all on function
  public.mess_meal_token_promote(text, date, text)
  from public, anon, authenticated;

-- Panel read: slots, tokens-left availability (no
-- identities) while on, and tokens for the owner, or
-- everyone for staff/admin, with queue position by
-- booking time.
create or replace function public.my_mess_meal_tokens(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.mess_meal_token_enabled();
  v_staff boolean := public.mess_meal_token_is_staff();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'mess_meal_token_views');
    perform public.bump_daily_stat('mess_meal_token_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'isStaff', v_staff,
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'slots', public.mess_meal_token_slots(),
    'availability', case when not v_enabled
      then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
          'meal', x.meal,
          'date', to_char(x.token_date, 'YYYY-MM-DD'),
          'slotKey', x.slot_key,
          'bookedTokens', x.booked))
      from (select t.meal, t.token_date, t.slot_key,
              count(*) as booked
            from public.mess_meal_tokens t
            where t.status = 'booked'
              and t.token_date between v_today
                and v_today + 7
            group by t.meal, t.token_date, t.slot_key) x),
      '[]'::jsonb) end,
    'tokens', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id,
          'meal', t.meal,
          'date', to_char(t.token_date, 'YYYY-MM-DD'),
          'slotKey', t.slot_key,
          'slotLabel', t.slot_label,
          'status', t.status,
          'mine', t.user_id = v_me,
          'username', coalesce(p.username, ''),
          'position', case when t.status in (
              'booked', 'waitlisted') then (
            select count(*) from public.mess_meal_tokens q
            where q.meal = t.meal
              and q.token_date = t.token_date
              and q.slot_key = t.slot_key
              and q.status in ('booked', 'waitlisted')
              and q.seq <= t.seq)
            else null end,
          'createdAt', t.created_at)
        order by t.token_date, t.meal, t.slot_key,
          t.seq)
      from public.mess_meal_tokens t
      join public.user_profiles p on p.id = t.user_id
      where t.token_date >= v_today - 30
        and (t.user_id = v_me or v_staff)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_mess_meal_tokens(boolean)
  from public, anon;
grant execute on function public.my_mess_meal_tokens(boolean)
  to authenticated;

-- Book one token. Capacity decides booked vs
-- waitlisted under advisory locks per person/meal/
-- date and per meal slot.
create or replace function public.book_mess_meal_token(
    p_meal text, p_date date, p_slot_key text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_slot jsonb;
  v_capacity integer;
  v_used integer;
  v_status text;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select slot into v_slot
    from jsonb_array_elements(
      public.mess_meal_token_slots()) slot
    where slot ->> 'meal' = p_meal
      and slot ->> 'key' = p_slot_key;
  v_capacity := (v_slot ->> 'capacity')::integer;
  if not public.mess_meal_token_enabled()
     or coalesce(p_meal, '') not in (
          'breakfast', 'lunch', 'snacks', 'dinner')
     or v_slot is null
     or p_date is null
     or p_date < v_today or p_date > v_today + 7
  then
    return jsonb_build_object('ok', false);
  end if;
  perform pg_advisory_xact_lock(hashtext(
    'meal-token-user:' || v_me::text || ':' || p_meal
    || ':' || p_date::text));
  perform pg_advisory_xact_lock(hashtext(
    'meal-token:' || p_meal || ':' || p_date::text
    || ':' || p_slot_key));
  if exists (select 1 from public.mess_meal_tokens t
      where t.user_id = v_me and t.meal = p_meal
        and t.token_date = p_date
        and t.status in ('booked', 'waitlisted', 'served'))
  then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_used
    from public.mess_meal_tokens
    where meal = p_meal and token_date = p_date
      and slot_key = p_slot_key and status = 'booked';
  v_status := case when v_used < v_capacity
    then 'booked' else 'waitlisted' end;
  insert into public.mess_meal_tokens (
    user_id, meal, token_date, slot_key, slot_label,
    status)
  values (v_me, p_meal, p_date, p_slot_key,
    v_slot ->> 'label', v_status)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'mess_meal_tokens_booked');
  perform public.bump_daily_stat('mess_meal_tokens_booked');
  if v_status = 'waitlisted' then
    perform public.bump_lifetime_stat(
      'mess_meal_tokens_waitlisted');
    perform public.bump_daily_stat(
      'mess_meal_tokens_waitlisted');
  end if;
  return jsonb_build_object(
    'ok', true, 'id', v_id, 'status', v_status);
end;
$$;
revoke all on function
  public.book_mess_meal_token(text, date, text)
  from public, anon;
grant execute on function
  public.book_mess_meal_token(text, date, text)
  to authenticated;

-- Cancel your own token, mark served (own or
-- staff/admin, today), or mark no-show (staff/admin,
-- today). Freeing a booked place promotes the
-- waitlist. These finishing actions still work while
-- booking is turned off.
create or replace function public.act_mess_meal_token(
    p_token_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_staff boolean := public.mess_meal_token_is_staff();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_token record;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_token from public.mess_meal_tokens
    where id = p_token_id for update;
  if not found
     or coalesce(p_action, '') not in (
          'cancel', 'served', 'no_show')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'cancel' then
    if v_token.user_id <> v_me
       or v_token.status not in ('booked', 'waitlisted')
    then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'mess_meal_tokens_cancelled';
  elsif p_action = 'served' then
    if (v_token.user_id <> v_me and not v_staff)
       or v_token.status <> 'booked'
       or v_token.token_date <> v_today
    then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'mess_meal_tokens_served';
  else
    if not v_staff
       or v_token.status <> 'booked'
       or v_token.token_date <> v_today
    then
      return jsonb_build_object('ok', false);
    end if;
    v_stat := 'mess_meal_tokens_no_show';
  end if;
  update public.mess_meal_tokens
    set status = case p_action
          when 'cancel' then 'cancelled' else p_action end,
        updated_at = now()
    where id = p_token_id;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  if v_token.status = 'booked' then
    perform public.mess_meal_token_promote(
      v_token.meal, v_token.token_date, v_token.slot_key);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.act_mess_meal_token(uuid, text)
  from public, anon;
grant execute on function public.act_mess_meal_token(uuid, text)
  to authenticated;

-- Admin edits meal slots and capacities in the
-- central setting; saving promotes waitlisted tokens
-- that now fit. Every central meal keeps a slot.
create or replace function
  public.admin_save_mess_meal_token_slots(p_slots jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_slots jsonb := '[]'::jsonb;
  v_slot jsonb;
  v_meal text;
  v_label text;
  v_key text;
  v_capacity integer;
  v_row record;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if p_slots is null
     or jsonb_typeof(p_slots) <> 'array'
     or jsonb_array_length(p_slots) not between 4 and 24
  then
    return jsonb_build_object('ok', false);
  end if;
  for v_slot in select value
      from jsonb_array_elements(p_slots) loop
    v_meal := lower(btrim(coalesce(v_slot ->> 'meal', '')));
    v_label := btrim(coalesce(v_slot ->> 'label', ''));
    v_key := v_meal || '-' || trim(both '-' from
      regexp_replace(replace(lower(v_label), ':', ''),
        '[^a-z0-9]+', '-', 'g'));
    begin
      v_capacity := (v_slot ->> 'capacity')::integer;
    exception when others then
      v_capacity := null;
    end;
    if v_meal not in (
         'breakfast', 'lunch', 'snacks', 'dinner')
       or char_length(v_label) not between 1 and 40
       or v_key = v_meal || '-'
       or char_length(v_key) > 80
       or v_capacity is null
       or v_capacity not between 1 and 500
       or exists (select 1
            from jsonb_array_elements(v_slots) existing
            where existing ->> 'key' = v_key) then
      return jsonb_build_object('ok', false);
    end if;
    v_slots := v_slots || jsonb_build_object(
      'meal', v_meal, 'key', v_key, 'label', v_label,
      'capacity', v_capacity);
  end loop;
  if exists (select 1 from unnest(array[
        'breakfast', 'lunch', 'snacks', 'dinner']) meal
      where not exists (select 1
        from jsonb_array_elements(v_slots) slot
        where slot ->> 'meal' = meal)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.site_settings (key, value)
  values ('mess_meal_token_slots', v_slots::text)
  on conflict (key) do update
    set value = excluded.value;
  for v_row in
    select distinct meal, token_date, slot_key
      from public.mess_meal_tokens
      where status = 'waitlisted'
        and token_date >=
          (now() at time zone 'Asia/Kolkata')::date
  loop
    perform public.mess_meal_token_promote(
      v_row.meal, v_row.token_date, v_row.slot_key);
  end loop;
  return jsonb_build_object('ok', true, 'slots', v_slots);
end;
$$;
revoke all on function
  public.admin_save_mess_meal_token_slots(jsonb)
  from public, anon;
grant execute on function
  public.admin_save_mess_meal_token_slots(jsonb)
  to authenticated;

create or replace function
  public.admin_mess_meal_token_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messMealTokensBookedNow', (select count(*)
      from public.mess_meal_tokens where status = 'booked'),
    'messMealTokensWaitlistedNow', (select count(*)
      from public.mess_meal_tokens
      where status = 'waitlisted'),
    'messMealTokensToday', (select count(*)
      from public.mess_meal_tokens
      where token_date = v_today
        and status in ('booked', 'waitlisted', 'served',
          'no_show')),
    'messMealTokensBooked', public.lifetime_stat(
      'mess_meal_tokens_booked'),
    'messMealTokensBookedToday', public.daily_stat(
      'mess_meal_tokens_booked'),
    'messMealTokensWaitlisted', public.lifetime_stat(
      'mess_meal_tokens_waitlisted'),
    'messMealTokensPromoted', public.lifetime_stat(
      'mess_meal_tokens_promoted'),
    'messMealTokensCancelled', public.lifetime_stat(
      'mess_meal_tokens_cancelled'),
    'messMealTokensServed', public.lifetime_stat(
      'mess_meal_tokens_served'),
    'messMealTokensNoShow', public.lifetime_stat(
      'mess_meal_tokens_no_show'),
    'messMealTokenViews', public.lifetime_stat(
      'mess_meal_token_views'),
    'messMealTokenViewsToday', public.daily_stat(
      'mess_meal_token_views'));
end;
$$;
revoke all on function public.admin_mess_meal_token_stats()
  from public, anon;
grant execute on function public.admin_mess_meal_token_stats()
  to authenticated;

-- Count one language filter use; never the language.
create or replace function
  public.record_people_language_exchange_language_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .people_language_exchange_language_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_language_exchange_language_filter_uses');
  perform public.bump_daily_stat(
    'people_language_exchange_language_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_language_exchange_language_filter()
  from public, anon;
grant execute on function
  public.record_people_language_exchange_language_filter()
  to authenticated;

create or replace function
  public.admin_people_language_exchange_language_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLanguageExchangeLanguageFilterUses',
      public.lifetime_stat(
        'people_language_exchange_language_filter_uses'),
    'peopleLanguageExchangeLanguageFilterUsesToday',
      public.daily_stat(
        'people_language_exchange_language_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_language_exchange_language_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_language_exchange_language_filter_stats()
  to authenticated;

-- Language exchange read (v608 SMALL): same v607
-- payload plus whether the language filter is on, so
-- the filter row hides while its toggle (or language
-- exchange) is off.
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
    'languageFilterEnabled', public
      .people_language_exchange_language_filter_enabled(),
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
