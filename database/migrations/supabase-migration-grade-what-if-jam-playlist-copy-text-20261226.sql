-- Grade what-if simulator (v487 BIG) + Jam copy playlist text
-- (v487 SMALL). Scenarios are private own-only rows; Admin
-- sees counts only, never anyone's subjects, marks or CGPA,
-- and no counts are public. Playlist copies record only a
-- count, never playlist names or songs. Lifetime counters
-- only ever grow. Limits mirror ACADEMICS.whatIf in
-- scripts/config.js (name 60, subject 80, 20 subjects,
-- 20 scenarios, subject credits 30, credits done 400).

insert into public.site_settings (key, value) values
  ('grade_what_if_enabled', 'true'),
  ('jam_playlist_copy_text_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('grade_what_if_saves', 0),
  ('jam_playlist_copy_text_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.grade_what_if_scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  current_cgpa numeric(4, 2)
    check (current_cgpa is null or current_cgpa between 0 and 10),
  credits_done numeric(6, 2)
    check (credits_done is null or credits_done between 0 and 400),
  subjects jsonb not null check (jsonb_typeof(subjects) = 'array'
    and jsonb_array_length(subjects) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists grade_what_if_scenarios_user_idx
  on public.grade_what_if_scenarios (user_id, created_at desc);
alter table public.grade_what_if_scenarios enable row level security;
revoke all on public.grade_what_if_scenarios
  from public, anon, authenticated;

create or replace function public.my_grade_what_if()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'grade_what_if_enabled' and value = 'false'),
    'scenarios', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'currentCgpa', s.current_cgpa,
        'creditsDone', s.credits_done, 'subjects', s.subjects)
        order by s.created_at desc)
      from public.grade_what_if_scenarios s where s.user_id = v_me),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_grade_what_if() from public, anon;
grant execute on function public.my_grade_what_if() to authenticated;

create or replace function public.save_grade_what_if(
  p_name text, p_current_cgpa numeric, p_credits_done numeric,
  p_subjects jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_subjects jsonb;
  v_row public.grade_what_if_scenarios;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'grade_what_if_enabled' and value = 'false') then
    raise exception 'Grade what-if is currently turned off'; end if;
  if char_length(v_name) not between 1 and 60
     or (p_current_cgpa is not null
         and p_current_cgpa not between 0 and 10)
     or (p_credits_done is not null
         and p_credits_done not between 0 and 400)
     or p_subjects is null or jsonb_typeof(p_subjects) <> 'array'
     or jsonb_array_length(p_subjects) not between 1 and 20 then
    raise exception 'Check the scenario and try again'; end if;
  if (select count(*) from public.grade_what_if_scenarios
      where user_id = v_me) >= 20 then
    raise exception 'Delete a saved scenario first'; end if;
  select jsonb_agg(jsonb_build_object(
      'subject', btrim(elem ->> 'subject'),
      'credits', round((elem ->> 'credits')::numeric, 2),
      'marks', round((elem ->> 'marks')::numeric, 2))
      order by ord)
    into v_subjects
    from jsonb_array_elements(p_subjects) with ordinality as t(elem, ord)
    where char_length(btrim(coalesce(elem ->> 'subject', '')))
            between 1 and 80
      and (elem ->> 'credits') ~ '^[0-9]+(\.[0-9]+)?$'
      and (elem ->> 'credits')::numeric > 0
      and (elem ->> 'credits')::numeric <= 30
      and (elem ->> 'marks') ~ '^[0-9]+(\.[0-9]+)?$'
      and (elem ->> 'marks')::numeric between 0 and 100;
  if v_subjects is null
     or jsonb_array_length(v_subjects)
        <> jsonb_array_length(p_subjects) then
    raise exception 'Check the subjects and try again'; end if;
  insert into public.grade_what_if_scenarios
    (user_id, name, current_cgpa, credits_done, subjects)
  values (v_me, v_name,
    case when p_current_cgpa is null then null
         else round(p_current_cgpa, 2) end,
    case when p_credits_done is null then null
         else round(p_credits_done, 2) end,
    v_subjects)
  returning * into v_row;
  perform public.bump_lifetime_stat('grade_what_if_saves');
  perform public.bump_daily_stat('grade_what_if_saves');
  return jsonb_build_object('scenario', jsonb_build_object(
    'id', v_row.id, 'name', v_row.name,
    'currentCgpa', v_row.current_cgpa,
    'creditsDone', v_row.credits_done, 'subjects', v_row.subjects));
end; $$;
revoke all on function public.save_grade_what_if(text, numeric, numeric, jsonb)
  from public, anon;
grant execute on function public.save_grade_what_if(text, numeric, numeric, jsonb)
  to authenticated;

create or replace function public.delete_grade_what_if(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.grade_what_if_scenarios
   where id = p_id and user_id = v_me;
end; $$;
revoke all on function public.delete_grade_what_if(uuid) from public, anon;
grant execute on function public.delete_grade_what_if(uuid) to authenticated;

create or replace function public.admin_grade_what_if_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'gradeWhatIfPeopleNow', (select count(distinct user_id)
      from public.grade_what_if_scenarios),
    'gradeWhatIfScenariosNow',
      (select count(*) from public.grade_what_if_scenarios),
    'gradeWhatIfSaves', public.lifetime_stat('grade_what_if_saves'),
    'gradeWhatIfSavesToday', public.daily_stat('grade_what_if_saves'));
end; $$;
revoke all on function public.admin_grade_what_if_stats() from public, anon;
grant execute on function public.admin_grade_what_if_stats() to authenticated;

-- Copy playlist text: count only, never names or songs.
create or replace function public.record_jam_playlist_copy_text()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_playlists_enabled',
                           'jam_playlist_copy_text_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('jam_playlist_copy_text_copies');
  perform public.bump_daily_stat('jam_playlist_copy_text_copies');
end; $$;
revoke all on function public.record_jam_playlist_copy_text()
  from public, anon;
grant execute on function public.record_jam_playlist_copy_text()
  to authenticated;

create or replace function public.admin_jam_playlist_copy_text_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'jamPlaylistCopyTextCopies',
      public.lifetime_stat('jam_playlist_copy_text_copies'),
    'jamPlaylistCopyTextCopiesToday',
      public.daily_stat('jam_playlist_copy_text_copies'));
end; $$;
revoke all on function public.admin_jam_playlist_copy_text_stats()
  from public, anon;
grant execute on function public.admin_jam_playlist_copy_text_stats()
  to authenticated;

notify pgrst, 'reload schema';
