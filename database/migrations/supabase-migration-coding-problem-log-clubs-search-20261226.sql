-- Coding daily problem tracker (v413 BIG) + Clubs search (v413
-- SMALL). The problem log is own-only: each person logs problems
-- they solved (platform, title, optional link) and sees only their
-- own list and streak; no public counts anywhere. Clubs search is
-- count-only: the record RPC bumps counters, never the query text.

insert into public.site_settings (key, value) values
  ('coding_problem_log_enabled', 'true'),
  ('clubs_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.coding_problem_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in
    ('Codeforces', 'LeetCode', 'CodeChef', 'HackerRank', 'AtCoder',
     'Other')),
  title text not null check (char_length(trim(title)) between 1 and 120),
  link text check (link is null or
    (char_length(link) <= 300 and link ~ '^https?://[^[:space:]]+$')),
  solved_on date not null,
  created_at timestamptz not null default now()
);
create index if not exists coding_problem_log_user_idx
  on public.coding_problem_log (user_id, solved_on desc, created_at desc);
alter table public.coding_problem_log enable row level security;
revoke all on public.coding_problem_log
  from public, anon, authenticated;

create table if not exists public.coding_problem_log_daily (
  day date primary key,
  logs bigint not null default 0 check (logs >= 0)
);
alter table public.coding_problem_log_daily enable row level security;
revoke all on public.coding_problem_log_daily
  from public, anon, authenticated;

create table if not exists public.clubs_search_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.clubs_search_daily enable row level security;
revoke all on public.clubs_search_daily
  from public, anon, authenticated;

create or replace function public.log_coding_problem(
  p_platform text, p_title text, p_link text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_platform text := trim(coalesce(p_platform, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_link text := nullif(trim(coalesce(p_link, '')), '');
  v_row public.coding_problem_log%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_problem_log_enabled'
               and value = 'false') then
    raise exception 'Problem tracker is currently turned off';
  end if;
  if v_platform not in ('Codeforces', 'LeetCode', 'CodeChef',
                        'HackerRank', 'AtCoder', 'Other') then
    raise exception 'Pick a platform';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 120 then
    raise exception 'Enter the problem title';
  end if;
  if v_link is not null and (char_length(v_link) > 300
      or v_link !~ '^https?://[^[:space:]]+$') then
    raise exception 'Link must start with http:// or https://';
  end if;
  insert into public.coding_problem_log
    (user_id, platform, title, link, solved_on)
  values (v_me, v_platform, v_title, v_link,
          (now() at time zone 'Asia/Kolkata')::date)
  returning * into v_row;
  insert into public.coding_problem_log_daily (day, logs)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set logs = public.coding_problem_log_daily.logs + 1;
  perform public.bump_lifetime_stat('coding_problems_logged');
  return jsonb_build_object('id', v_row.id,
    'platform', v_row.platform, 'title', v_row.title,
    'link', v_row.link, 'solvedOn', v_row.solved_on);
end;
$$;
revoke all on function public.log_coding_problem(text, text, text)
  from public, anon;
grant execute on function public.log_coding_problem(text, text, text)
  to authenticated;

-- Removing your own entry always works, even if the tracker is off.
create or replace function public.delete_coding_problem(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.coding_problem_log
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_coding_problem(uuid)
  from public, anon;
grant execute on function public.delete_coding_problem(uuid)
  to authenticated;

-- Only the caller's own entries, newest first, all of them.
create or replace function public.my_coding_problem_log()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object('entries', coalesce((
    select jsonb_agg(entry order by solved_on desc, created_at desc)
    from (
      select solved_on, created_at, jsonb_build_object(
        'id', id, 'platform', platform, 'title', title,
        'link', link, 'solvedOn', solved_on) as entry
      from public.coding_problem_log where user_id = v_me) page),
    '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_problem_log()
  from public, anon;
grant execute on function public.my_coding_problem_log()
  to authenticated;

create or replace function public.admin_coding_problem_log_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'problemLogUsers', (select count(distinct user_id)
      from public.coding_problem_log),
    'problemLogEntries', (select count(*)
      from public.coding_problem_log),
    'problemsLogged', public.lifetime_stat('coding_problems_logged'),
    'problemsLoggedToday', coalesce((select logs
      from public.coding_problem_log_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_coding_problem_log_stats()
  from public, anon;
grant execute on function public.admin_coding_problem_log_stats()
  to authenticated;

create or replace function public.record_clubs_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'clubs_search_enabled'
               and value = 'false') then
    raise exception 'Clubs search is currently turned off';
  end if;
  insert into public.clubs_search_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.clubs_search_daily.uses + 1;
  perform public.bump_lifetime_stat('clubs_searches');
end;
$$;
revoke all on function public.record_clubs_search() from public;
grant execute on function public.record_clubs_search()
  to anon, authenticated;

create or replace function public.admin_clubs_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSearches', public.lifetime_stat('clubs_searches'),
    'clubsSearchesToday', coalesce((select uses
      from public.clubs_search_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_clubs_search_stats()
  from public, anon;
grant execute on function public.admin_clubs_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
