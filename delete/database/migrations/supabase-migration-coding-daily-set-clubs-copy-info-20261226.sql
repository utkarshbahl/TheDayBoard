-- Coding daily problem set (v469 BIG) + Clubs copy club info
-- (v469 SMALL). The daily set is own-only: today's set (IST) is
-- picked from the caller's DSA topic progress (Learning first,
-- then Not started, then Done for revision; topics named in
-- recent problem-log titles are pushed back), each item is
-- marked done by its owner, and the completed-set streak is
-- private. Copy club info is clipboard-only on the device; only
-- a count of copies is recorded, never which club. Lifetime
-- counters only ever grow; nothing is public.

insert into public.site_settings (key, value) values
  ('coding_daily_set_enabled', 'true'),
  ('clubs_copy_info_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_daily_set_items_done', 0),
  ('clubs_info_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_daily_set_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  slot integer not null check (slot between 1 and 10),
  topic text not null check (char_length(topic) between 1 and 60),
  reason text not null default 'not_started'
    check (reason in ('not_started', 'learning', 'done')),
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, day, slot),
  unique (user_id, day, topic)
);
alter table public.coding_daily_set_items enable row level security;
revoke all on public.coding_daily_set_items
  from public, anon, authenticated;

-- Today's own set, created on first view from the central topic
-- list the client passes (validated here) plus own topic
-- progress and recent problem-log titles. Also returns the
-- private completed-set streak and own log counts.
create or replace function public.my_coding_daily_set(
  p_topics text[], p_size integer default 3)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_size integer := least(greatest(coalesce(p_size, 3), 1), 10);
  v_cursor date;
  v_streak integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_daily_set_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  if not exists (select 1 from public.coding_daily_set_items
                 where user_id = v_me and day = v_today) then
    insert into public.coding_daily_set_items
      (user_id, day, slot, topic, reason)
    select v_me, v_today,
           row_number() over (order by priority, recent, tiebreak),
           topic, reason
    from (
      select t.topic,
             coalesce(p.status, 'not_started') as reason,
             case coalesce(p.status, 'not_started')
               when 'learning' then 0
               when 'not_started' then 1
               else 2 end as priority,
             case when exists (
               select 1 from public.coding_problem_log l
               where l.user_id = v_me
                 and l.solved_on >= v_today - 7
                 and l.title ilike '%' || t.topic || '%')
             then 1 else 0 end as recent,
             md5(v_me::text || v_today::text || t.topic) as tiebreak
      from (
        select distinct btrim(topic) as topic
        from unnest(coalesce(p_topics, '{}'::text[])) as topic
        where char_length(btrim(topic)) between 1 and 60
      ) t
      left join public.coding_topic_progress p
        on p.user_id = v_me and p.topic = t.topic
      order by priority, recent, tiebreak
      limit v_size
    ) picked
    on conflict do nothing;
  end if;
  -- Private streak: consecutive fully-completed set days ending
  -- today, or yesterday if today's set is not complete yet.
  v_cursor := case when exists (
      select 1 from public.coding_daily_set_items
      where user_id = v_me and day = v_today
      group by day having bool_and(done))
    then v_today else v_today - 1 end;
  while v_streak < 3660 and exists (
      select 1 from public.coding_daily_set_items
      where user_id = v_me and day = v_cursor
      group by day having bool_and(done)) loop
    v_streak := v_streak + 1;
    v_cursor := v_cursor - 1;
  end loop;
  return jsonb_build_object(
    'enabled', true,
    'day', v_today,
    'streak', v_streak,
    'logToday', (select count(*) from public.coding_problem_log
                 where user_id = v_me and solved_on = v_today),
    'logTotal', (select count(*) from public.coding_problem_log
                 where user_id = v_me),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'slot', slot, 'topic', topic,
               'reason', reason, 'done', done) order by slot)
      from public.coding_daily_set_items
      where user_id = v_me and day = v_today), '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_daily_set(text[], integer)
  from public, anon;
grant execute on function public.my_coding_daily_set(text[], integer)
  to authenticated;

-- Mark one of today's own items done/undone. Turning the feature
-- off blocks marking done; unmarking always works. Only the
-- not-done -> done transition is counted.
create or replace function public.set_coding_daily_set_item(
  p_slot integer, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_old boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if coalesce(p_done, false) and exists (
       select 1 from public.site_settings
       where key = 'coding_daily_set_enabled' and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  select done into v_old from public.coding_daily_set_items
    where user_id = v_me and day = v_today and slot = p_slot;
  if not found then return jsonb_build_object('ok', false); end if;
  update public.coding_daily_set_items
     set done = coalesce(p_done, false),
         done_at = case when coalesce(p_done, false)
                        then now() else null end
   where user_id = v_me and day = v_today and slot = p_slot;
  if coalesce(p_done, false) and not v_old then
    perform public.bump_lifetime_stat('coding_daily_set_items_done');
    perform public.bump_daily_stat('coding_daily_set_items_done');
  end if;
  return jsonb_build_object('ok', true, 'done', coalesce(p_done, false));
end;
$$;
revoke all on function public.set_coding_daily_set_item(integer, boolean)
  from public, anon;
grant execute on function
  public.set_coding_daily_set_item(integer, boolean) to authenticated;

create or replace function public.admin_coding_daily_set_stats()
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
    'dailySetPeopleToday', (select count(distinct user_id)
      from public.coding_daily_set_items where day = v_today),
    'dailySetItemsDone',
      public.lifetime_stat('coding_daily_set_items_done'),
    'dailySetItemsDoneToday',
      public.daily_stat('coding_daily_set_items_done'),
    'dailySetsCompleted', (select count(*) from (
      select 1 from public.coding_daily_set_items
      group by user_id, day having bool_and(done)) complete));
end;
$$;
revoke all on function public.admin_coding_daily_set_stats()
  from public, anon;
grant execute on function public.admin_coding_daily_set_stats()
  to authenticated;

-- Count-only: a club info copy happened, never which club.
create or replace function public.record_clubs_copy_info()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'clubs_copy_info_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('clubs_info_copies');
  perform public.bump_daily_stat('clubs_info_copies');
end;
$$;
revoke all on function public.record_clubs_copy_info() from public;
grant execute on function public.record_clubs_copy_info()
  to anon, authenticated;

create or replace function public.admin_clubs_copy_info_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsInfoCopies', public.lifetime_stat('clubs_info_copies'),
    'clubsInfoCopiesToday', public.daily_stat('clubs_info_copies'));
end;
$$;
revoke all on function public.admin_clubs_copy_info_stats()
  from public, anon;
grant execute on function public.admin_clubs_copy_info_stats()
  to authenticated;

notify pgrst, 'reload schema';
