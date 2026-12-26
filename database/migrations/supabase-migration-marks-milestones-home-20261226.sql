-- Academics marks tracker (v450 BIG) + Milestones progress home
-- line (v450 SMALL). Marks are own-only: each person tracks their
-- own subject/test/scored/total; nobody else can read them and no
-- counts are public. The home line shows your own milestone
-- progress only to you; only views are counted. Lifetime counters
-- only ever grow; no shares/reminders.

insert into public.site_settings (key, value) values
  ('marks_enabled', 'true'),
  ('games_milestones_home_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('marks_added', 0),
  ('games_milestones_home_views', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_marks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  title text not null
    check (char_length(trim(title)) between 1 and 80),
  scored numeric not null check (scored >= 0),
  total numeric not null check (total > 0 and total <= 10000),
  created_at timestamptz not null default now(),
  check (scored <= total)
);
create index if not exists academics_marks_own_idx
  on public.academics_marks (user_id, subject, created_at);
alter table public.academics_marks enable row level security;
revoke all on public.academics_marks from public, anon, authenticated;

create or replace function public.mark_json(
  p_row public.academics_marks)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject, 'title', p_row.title,
    'scored', p_row.scored, 'total', p_row.total,
    'createdAt', p_row.created_at);
$$;
revoke all on function public.mark_json(public.academics_marks)
  from public, anon, authenticated;

create or replace function public.my_marks()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'marks_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.mark_json(m)
        order by m.subject, m.created_at)
      from public.academics_marks m where m.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_marks() from public, anon;
grant execute on function public.my_marks() to authenticated;

create or replace function public.add_mark(
  p_subject text, p_title text, p_scored numeric, p_total numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_row public.academics_marks;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'marks_enabled' and value = 'false') then
    raise exception 'Marks are currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80
     or char_length(v_title) not between 1 and 80
     or p_scored is null or p_total is null
     or p_scored < 0 or p_total <= 0 or p_total > 10000
     or p_scored > p_total then
    raise exception 'Enter a subject, test and valid marks';
  end if;
  insert into public.academics_marks
    (user_id, subject, title, scored, total)
  values (v_me, v_subject, v_title, p_scored, p_total)
  returning * into v_row;
  perform public.bump_lifetime_stat('marks_added');
  perform public.bump_daily_stat('marks_added');
  return jsonb_build_object('entry', public.mark_json(v_row));
end;
$$;
revoke all on function public.add_mark(text, text, numeric, numeric)
  from public, anon;
grant execute on function public.add_mark(text, text, numeric, numeric)
  to authenticated;

-- Deleting your own marks always works, even if off.
create or replace function public.delete_mark(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_marks
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_mark(uuid) from public, anon;
grant execute on function public.delete_mark(uuid) to authenticated;

create or replace function public.admin_marks_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'marksPeopleNow', (select count(distinct user_id)
      from public.academics_marks),
    'marksNow', (select count(*) from public.academics_marks),
    'marksSubjectsNow', (select count(distinct (user_id, subject))
      from public.academics_marks),
    'marksAdded', public.lifetime_stat('marks_added'),
    'marksAddedToday', public.daily_stat('marks_added'));
end;
$$;
revoke all on function public.admin_marks_stats() from public, anon;
grant execute on function public.admin_marks_stats() to authenticated;

create or replace function public.record_milestones_home_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('games_milestones_home_enabled',
                           'games_milestones_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('games_milestones_home_views');
  perform public.bump_daily_stat('games_milestones_home_views');
end;
$$;
revoke all on function public.record_milestones_home_view()
  from public, anon;
grant execute on function public.record_milestones_home_view()
  to authenticated;

create or replace function public.admin_milestones_home_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'milestonesHomeViews',
      public.lifetime_stat('games_milestones_home_views'),
    'milestonesHomeViewsToday',
      public.daily_stat('games_milestones_home_views'));
end;
$$;
revoke all on function public.admin_milestones_home_stats()
  from public, anon;
grant execute on function public.admin_milestones_home_stats()
  to authenticated;

notify pgrst, 'reload schema';
