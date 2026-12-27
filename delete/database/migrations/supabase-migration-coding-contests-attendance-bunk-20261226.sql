-- Coding contest tracker (v423 BIG) + Attendance bunk calculator
-- (v423 SMALL). Upcoming Codeforces/LeetCode contests are fetched
-- live on the page; contests a person adds are private own-only
-- rows. Bunk line is computed on-device from own attendance counts;
-- only a count of views is recorded. No reminders, no public counts.

insert into public.site_settings (key, value) values
  ('coding_contests_enabled', 'true'),
  ('attendance_bunk_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.coding_contests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in
    ('Codeforces', 'LeetCode', 'CodeChef', 'AtCoder', 'Other')),
  title text not null check (char_length(title) between 1 and 120),
  starts_at timestamptz not null,
  link text check (link is null or
    (char_length(link) <= 300 and link ~ '^https?://\S+$')),
  created_at timestamptz not null default now()
);
alter table public.coding_contests enable row level security;
revoke all on public.coding_contests from public, anon, authenticated;

create table if not exists public.coding_contest_daily (
  day date primary key,
  adds bigint not null default 0 check (adds >= 0)
);
alter table public.coding_contest_daily enable row level security;
revoke all on public.coding_contest_daily from public, anon, authenticated;

create table if not exists public.attendance_bunk_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.attendance_bunk_daily enable row level security;
revoke all on public.attendance_bunk_daily from public, anon, authenticated;

create or replace function public.my_coding_contests()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'coding_contests_enabled' and value = 'false'),
    'contests', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'platform', c.platform, 'title', c.title,
        'startsAt', c.starts_at, 'link', c.link)
        order by c.starts_at)
      from public.coding_contests c
      where c.user_id = v_me
        and c.starts_at > now() - interval '3 hours'), '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_contests() from public, anon;
grant execute on function public.my_coding_contests() to authenticated;

create or replace function public.add_coding_contest(
  p_platform text, p_title text, p_starts_at timestamptz,
  p_link text default null)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_link text := nullif(trim(coalesce(p_link, '')), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_contests_enabled' and value = 'false') then
    raise exception 'Contest tracker is currently turned off';
  end if;
  if p_platform not in
      ('Codeforces', 'LeetCode', 'CodeChef', 'AtCoder', 'Other')
     or char_length(v_title) not between 1 and 120
     or p_starts_at is null
     or (v_link is not null and
         (char_length(v_link) > 300 or v_link !~ '^https?://\S+$')) then
    raise exception 'Check the contest and try again';
  end if;
  if (select count(*) from public.coding_contests
      where user_id = v_me and starts_at > now()) >= 50 then
    raise exception 'Too many saved contests';
  end if;
  insert into public.coding_contests
    (user_id, platform, title, starts_at, link)
  values (v_me, p_platform, v_title, p_starts_at, v_link)
  returning id into v_id;
  insert into public.coding_contest_daily (day, adds)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set adds = public.coding_contest_daily.adds + 1;
  perform public.bump_lifetime_stat('coding_contests_added');
  return jsonb_build_object('id', v_id);
end;
$$;
revoke all on function public.add_coding_contest(text, text, timestamptz, text)
  from public, anon;
grant execute on function public.add_coding_contest(text, text, timestamptz, text)
  to authenticated;

create or replace function public.delete_coding_contest(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.coding_contests
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_coding_contest(uuid) from public, anon;
grant execute on function public.delete_coding_contest(uuid) to authenticated;

create or replace function public.admin_coding_contest_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestPeopleNow', (select count(distinct user_id)
      from public.coding_contests where starts_at > now()),
    'contestsNow', (select count(*) from public.coding_contests
      where starts_at > now()),
    'contestsAdded', public.lifetime_stat('coding_contests_added'),
    'contestsAddedToday', coalesce((select adds
      from public.coding_contest_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_coding_contest_stats() from public, anon;
grant execute on function public.admin_coding_contest_stats() to authenticated;

create or replace function public.record_attendance_bunk_use()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'attendance_bunk_enabled' and value = 'false') then
    raise exception 'Bunk calculator is currently turned off';
  end if;
  insert into public.attendance_bunk_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.attendance_bunk_daily.uses + 1;
  perform public.bump_lifetime_stat('attendance_bunk_uses');
end;
$$;
revoke all on function public.record_attendance_bunk_use() from public, anon;
grant execute on function public.record_attendance_bunk_use() to authenticated;

create or replace function public.admin_attendance_bunk_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'bunkUses', public.lifetime_stat('attendance_bunk_uses'),
    'bunkUsesToday', coalesce((select uses
      from public.attendance_bunk_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_attendance_bunk_stats() from public, anon;
grant execute on function public.admin_attendance_bunk_stats() to authenticated;
