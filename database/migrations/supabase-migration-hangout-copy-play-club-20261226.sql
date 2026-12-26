-- People group hangout plan (v559 BIG) + Games copy
-- play club (v559 SMALL). A hangout plan: create (title,
-- date, time, place), join by code, members by @username
-- mark coming, a shared checklist anyone in the group can
-- tick, and notes. Member-only reads (RLS), RPC-only
-- writes, no public counts, no reminders; Admin sees
-- counts only. Copying a play club is clipboard-only; the
-- server records counts from the real club after a
-- membership check, never the text. Lifetime counters
-- only grow. Labels/limits mirror PEOPLE.hangout and
-- GAMES.playClub.copy.

insert into public.site_settings (key, value) values
  ('people_hangout_enabled', 'true'),
  ('games_play_club_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_hangout_views', 0),
  ('people_hangouts_created', 0),
  ('people_hangout_joins', 0),
  ('people_hangout_coming', 0),
  ('people_hangout_items', 0),
  ('people_hangout_notes', 0),
  ('games_play_club_copies', 0),
  ('games_play_club_copy_members', 0),
  ('games_play_club_copy_plays', 0),
  ('games_play_club_copy_posts', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_hangouts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  hangout_date date not null,
  hangout_time time not null,
  place text not null check (char_length(place) between 1 and 120),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.people_hangout_members (
  hangout_id uuid not null
    references public.people_hangouts (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  coming boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (hangout_id, user_id)
);
create index if not exists people_hangout_members_user_idx
  on public.people_hangout_members (user_id, hangout_id);
create table if not exists public.people_hangout_items (
  id uuid primary key default gen_random_uuid(),
  hangout_id uuid not null
    references public.people_hangouts (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 200),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists people_hangout_items_hangout_idx
  on public.people_hangout_items (hangout_id, created_at);
create table if not exists public.people_hangout_notes (
  id uuid primary key default gen_random_uuid(),
  hangout_id uuid not null
    references public.people_hangouts (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists people_hangout_notes_hangout_idx
  on public.people_hangout_notes (hangout_id, created_at);

create or replace function public.people_hangout_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_hangout_enabled' and value = 'false');
$$;
revoke all on function public.people_hangout_enabled()
  from public, anon, authenticated;

create or replace function public.is_people_hangout_member(
  p_hangout uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.people_hangout_members
    where hangout_id = p_hangout and user_id = p_user);
$$;
revoke all on function
  public.is_people_hangout_member(uuid, uuid)
  from public, anon, authenticated;

alter table public.people_hangouts enable row level security;
alter table public.people_hangout_members
  enable row level security;
alter table public.people_hangout_items
  enable row level security;
alter table public.people_hangout_notes
  enable row level security;
revoke all on public.people_hangouts
  from public, anon, authenticated;
revoke all on public.people_hangout_members
  from public, anon, authenticated;
revoke all on public.people_hangout_items
  from public, anon, authenticated;
revoke all on public.people_hangout_notes
  from public, anon, authenticated;
grant select on public.people_hangouts to authenticated;
grant select on public.people_hangout_members to authenticated;
grant select on public.people_hangout_items to authenticated;
grant select on public.people_hangout_notes to authenticated;
drop policy if exists "Hangout members only"
  on public.people_hangouts;
create policy "Hangout members only"
  on public.people_hangouts for select to authenticated
  using (public.is_people_hangout_member(id, (select auth.uid())));
drop policy if exists "Hangout members only"
  on public.people_hangout_members;
create policy "Hangout members only"
  on public.people_hangout_members for select to authenticated
  using (public.is_people_hangout_member(
    hangout_id, (select auth.uid())));
drop policy if exists "Hangout members only"
  on public.people_hangout_items;
create policy "Hangout members only"
  on public.people_hangout_items for select to authenticated
  using (public.is_people_hangout_member(
    hangout_id, (select auth.uid())));
drop policy if exists "Hangout members only"
  on public.people_hangout_notes;
create policy "Hangout members only"
  on public.people_hangout_notes for select to authenticated
  using (public.is_people_hangout_member(
    hangout_id, (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'people_hangouts') then
    alter publication supabase_realtime
      add table public.people_hangouts;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'people_hangout_members') then
    alter publication supabase_realtime
      add table public.people_hangout_members;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'people_hangout_items') then
    alter publication supabase_realtime
      add table public.people_hangout_items;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'people_hangout_notes') then
    alter publication supabase_realtime
      add table public.people_hangout_notes;
  end if;
end $$;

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
      'hangouts', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('people_hangout_views');
    perform public.bump_daily_stat('people_hangout_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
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

-- Shared validation for create / creator edit: title and
-- place lengths, and a date from today (IST) up to a year
-- ahead, mirroring PEOPLE.hangout.
create or replace function public.people_hangout_valid(
  p_title text, p_date date, p_time time, p_place text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select char_length(trim(coalesce(p_title, ''))) between 1 and 80
    and char_length(trim(coalesce(p_place, ''))) between 1 and 120
    and p_date is not null and p_time is not null
    and p_date >= (now() at time zone 'Asia/Kolkata')::date
    and p_date <= (now() at time zone 'Asia/Kolkata')::date + 366;
$$;
revoke all on function
  public.people_hangout_valid(text, date, time, text)
  from public, anon, authenticated;

create or replace function public.create_people_hangout(
  p_title text, p_date date, p_time time, p_place text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.people_hangout_valid(
      p_title, p_date, p_time, p_place) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.people_hangouts
        (code, created_by, title, hangout_date, hangout_time, place)
      values (v_code, v_me, trim(p_title), p_date, p_time,
        trim(p_place))
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.people_hangout_members
    (hangout_id, user_id, coming)
  values (v_id, v_me, true);
  perform public.bump_lifetime_stat('people_hangouts_created');
  perform public.bump_daily_stat('people_hangouts_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_people_hangout(
  text, date, time, text) from public, anon;
grant execute on function public.create_people_hangout(
  text, date, time, text) to authenticated;

create or replace function public.join_people_hangout(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_hangout public.people_hangouts%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_hangout from public.people_hangouts t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.closed_at is null;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_people_hangout_member(v_hangout.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.people_hangout_members m
   where m.hangout_id = v_hangout.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.people_hangout_members (hangout_id, user_id)
  values (v_hangout.id, v_me)
  on conflict (hangout_id, user_id) do nothing;
  perform public.bump_lifetime_stat('people_hangout_joins');
  perform public.bump_daily_stat('people_hangout_joins');
  return jsonb_build_object('ok', true, 'id', v_hangout.id);
end;
$$;
revoke all on function public.join_people_hangout(text)
  from public, anon;
grant execute on function public.join_people_hangout(text)
  to authenticated;

-- The creator can fix the plan details while it is open.
create or replace function public.set_people_hangout_details(
  p_hangout uuid, p_title text, p_date date, p_time time,
  p_place text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not public.people_hangout_valid(
      p_title, p_date, p_time, p_place) then
    return jsonb_build_object('ok', false);
  end if;
  update public.people_hangouts t
     set title = trim(p_title), hangout_date = p_date,
         hangout_time = p_time, place = trim(p_place)
   where t.id = p_hangout and t.closed_at is null
     and t.created_by = v_me;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_people_hangout_details(
  uuid, text, date, time, text) from public, anon;
grant execute on function public.set_people_hangout_details(
  uuid, text, date, time, text) to authenticated;

-- Mark yourself coming (or not). Only your own row.
create or replace function public.set_people_hangout_coming(
  p_hangout uuid, p_coming boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select m.coming into v_was
    from public.people_hangout_members m
   where m.hangout_id = p_hangout and m.user_id = v_me;
  if v_was is null
     or exists (select 1 from public.people_hangouts t
       where t.id = p_hangout and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  update public.people_hangout_members m
     set coming = coalesce(p_coming, false)
   where m.hangout_id = p_hangout and m.user_id = v_me;
  get diagnostics v_updated = row_count;
  if v_updated > 0 and coalesce(p_coming, false)
     and not v_was then
    perform public.bump_lifetime_stat('people_hangout_coming');
    perform public.bump_daily_stat('people_hangout_coming');
  end if;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_people_hangout_coming(
  uuid, boolean) from public, anon;
grant execute on function public.set_people_hangout_coming(
  uuid, boolean) to authenticated;

create or replace function public.add_people_hangout_item(
  p_hangout uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 200
     or not public.is_people_hangout_member(p_hangout, v_me)
     or exists (select 1 from public.people_hangouts t
       where t.id = p_hangout and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_hangout_items
    (hangout_id, user_id, body)
  values (p_hangout, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('people_hangout_items');
  perform public.bump_daily_stat('people_hangout_items');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_people_hangout_item(
  uuid, text) from public, anon;
grant execute on function public.add_people_hangout_item(
  uuid, text) to authenticated;

-- Anyone in the group can tick / untick a checklist item.
create or replace function public.set_people_hangout_item_done(
  p_item uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.people_hangout_items s
     set done_at = case when coalesce(p_done, true)
       then now() else null end
    from public.people_hangouts t
   where s.id = p_item and t.id = s.hangout_id
     and t.closed_at is null
     and public.is_people_hangout_member(s.hangout_id, v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_people_hangout_item_done(
  uuid, boolean) from public, anon;
grant execute on function public.set_people_hangout_item_done(
  uuid, boolean) to authenticated;

-- Deleting your own checklist item always works; the
-- creator can clear any item in their hangout.
create or replace function public.delete_people_hangout_item(
  p_item uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_hangout_items s
   using public.people_hangouts t
   where s.id = p_item and t.id = s.hangout_id
     and (s.user_id = v_me or t.created_by = v_me);
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_people_hangout_item(uuid)
  from public, anon;
grant execute on function public.delete_people_hangout_item(uuid)
  to authenticated;

create or replace function public.add_people_hangout_note(
  p_hangout uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_hangout_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 500
     or not public.is_people_hangout_member(p_hangout, v_me)
     or exists (select 1 from public.people_hangouts t
       where t.id = p_hangout and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.people_hangout_notes
    (hangout_id, user_id, body)
  values (p_hangout, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('people_hangout_notes');
  perform public.bump_daily_stat('people_hangout_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_people_hangout_note(
  uuid, text) from public, anon;
grant execute on function public.add_people_hangout_note(
  uuid, text) to authenticated;

-- Deleting your own note always works.
create or replace function public.delete_people_hangout_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.people_hangout_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_people_hangout_note(uuid)
  from public, anon;
grant execute on function public.delete_people_hangout_note(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- hangout stays on everyone's list as closed.
create or replace function public.leave_people_hangout(
  p_hangout uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.people_hangouts t where t.id = p_hangout;
  if v_creator is null
     or not public.is_people_hangout_member(p_hangout, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.people_hangouts t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_hangout;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.people_hangout_members m
   where m.hangout_id = p_hangout and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_people_hangout(uuid)
  from public, anon;
grant execute on function public.leave_people_hangout(uuid)
  to authenticated;

create or replace function public.admin_people_hangout_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'hangoutViews',
      public.lifetime_stat('people_hangout_views'),
    'hangoutViewsToday',
      public.daily_stat('people_hangout_views'),
    'hangoutsCreated',
      public.lifetime_stat('people_hangouts_created'),
    'hangoutsCreatedToday',
      public.daily_stat('people_hangouts_created'),
    'hangoutsOpenNow', (select count(*)
      from public.people_hangouts where closed_at is null),
    'hangoutsUpcomingNow', (select count(*)
      from public.people_hangouts
      where closed_at is null
        and hangout_date
          >= (now() at time zone 'Asia/Kolkata')::date),
    'hangoutMembersNow', (select count(*)
      from public.people_hangout_members),
    'hangoutComingNow', (select count(*)
      from public.people_hangout_members where coming),
    'hangoutJoins',
      public.lifetime_stat('people_hangout_joins'),
    'hangoutJoinsToday',
      public.daily_stat('people_hangout_joins'),
    'hangoutComingMarks',
      public.lifetime_stat('people_hangout_coming'),
    'hangoutItemsNow', (select count(*)
      from public.people_hangout_items),
    'hangoutItemsAdded',
      public.lifetime_stat('people_hangout_items'),
    'hangoutItemsToday',
      public.daily_stat('people_hangout_items'),
    'hangoutItemsDoneNow', (select count(*)
      from public.people_hangout_items
      where done_at is not null),
    'hangoutNotesNow', (select count(*)
      from public.people_hangout_notes),
    'hangoutNotesAdded',
      public.lifetime_stat('people_hangout_notes'),
    'hangoutNotesToday',
      public.daily_stat('people_hangout_notes'));
end;
$$;
revoke all on function public.admin_people_hangout_stats()
  from public, anon;
grant execute on function public.admin_people_hangout_stats()
  to authenticated;

-- Copy play club: member-checked, count-only,
-- members/play entries/posts counted from the real club.
-- Needs the play club on.
create or replace function
  public.games_play_club_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_play_club_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'games_play_club_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.games_play_club_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_games_play_club_copy(p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_plays integer;
  v_posts integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_play_club_copy_enabled()
     or not public.is_games_play_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.games_play_club_members m
   where m.club_id = p_club;
  select count(*) into v_plays
    from public.games_play_club_plays s
   where s.club_id = p_club
     and s.created_at >= public.jam_club_week_start();
  select count(*) into v_posts
    from public.games_play_club_posts n
   where n.club_id = p_club;
  perform public.bump_lifetime_stat('games_play_club_copies');
  perform public.bump_daily_stat('games_play_club_copies');
  perform public.bump_lifetime_stat(
    'games_play_club_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'games_play_club_copy_plays', v_plays);
  perform public.bump_lifetime_stat(
    'games_play_club_copy_posts', v_posts);
  return jsonb_build_object('ok', true,
    'members', v_members,
    'plays', v_plays, 'posts', v_posts);
end;
$$;
revoke all on function public.record_games_play_club_copy(uuid)
  from public, anon;
grant execute on function public.record_games_play_club_copy(uuid)
  to authenticated;

create or replace function
  public.admin_games_play_club_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'playClubCopies',
      public.lifetime_stat('games_play_club_copies'),
    'playClubCopiesToday',
      public.daily_stat('games_play_club_copies'),
    'playClubCopyMembers', public.lifetime_stat(
      'games_play_club_copy_members'),
    'playClubCopyPlays', public.lifetime_stat(
      'games_play_club_copy_plays'),
    'playClubCopyPosts', public.lifetime_stat(
      'games_play_club_copy_posts'));
end;
$$;
revoke all on function
  public.admin_games_play_club_copy_stats()
  from public, anon;
grant execute on function
  public.admin_games_play_club_copy_stats()
  to authenticated;

-- Same play club read as v558, plus whether copying is on
-- so the button stays honest if Admin toggles mid-session.
create or replace function public.my_games_play_clubs(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_play_club_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('games_play_club_views');
    perform public.bump_daily_stat('games_play_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.games_play_club_copy_enabled(),
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name,
        'focus', t.focus,
        'goalPlays', t.weekly_goal_plays,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'weekPlays', coalesce((
          select sum(s.plays)
            from public.games_play_club_plays s
           where s.club_id = t.id
             and s.created_at >= public.jam_club_week_start()), 0),
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'weekPlays', coalesce((
              select sum(s.plays)
                from public.games_play_club_plays s
               where s.club_id = t.id
                 and s.user_id = m.user_id
                 and s.created_at
                   >= public.jam_club_week_start()), 0))
            order by m.joined_at)
          from public.games_play_club_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.club_id = t.id), '[]'::jsonb),
        'plays', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'username', p.username,
            'isMe', s.user_id = v_me,
            'plays', s.plays, 'game', s.game,
            'createdAt', s.created_at)
            order by s.created_at)
          from public.games_play_club_plays s
          left join public.user_profiles p on p.id = s.user_id
          where s.club_id = t.id
            and s.created_at >= public.jam_club_week_start()),
          '[]'::jsonb),
        'posts', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'kind', n.kind,
            'body', n.body,
            'answered', n.answered_at is not null,
            'createdAt', n.created_at) order by n.created_at)
          from public.games_play_club_posts n
          left join public.user_profiles p on p.id = n.user_id
          where n.club_id = t.id), '[]'::jsonb))
        order by t.created_at)
      from public.games_play_clubs t
      where public.is_games_play_club_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_games_play_clubs(boolean)
  from public, anon;
grant execute on function public.my_games_play_clubs(boolean)
  to authenticated;

notify pgrst, 'reload schema';
