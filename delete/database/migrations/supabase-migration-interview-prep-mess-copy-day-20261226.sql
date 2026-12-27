-- Placements interview prep tracker (v464 BIG) + Mess menu copy
-- day (v464 SMALL). Prep rows are own-only: company, role, stage,
-- interview date and a topics checklist; nobody else can read
-- them and no counts are public. Copy day records only a count
-- of copies, never the day chosen. Lifetime counters only ever
-- grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('placements_interview_prep_enabled', 'true'),
  ('mess_copy_day_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('placement_prep_added', 0),
  ('placement_prep_stage_updates', 0),
  ('placement_prep_topics_done', 0),
  ('mess_day_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_interview_prep (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company text not null
    check (char_length(trim(company)) between 1 and 80),
  role text not null default ''
    check (char_length(trim(role)) <= 80),
  stage text not null check (stage in (
    'Shortlisted', 'Online assessment', 'Technical interview',
    'HR interview', 'Offer', 'Rejected')),
  interview_date date,
  topics jsonb not null default '[]'::jsonb
    check (jsonb_typeof(topics) = 'array'
           and jsonb_array_length(topics) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists placement_interview_prep_own_idx
  on public.placement_interview_prep
  (user_id, interview_date, company);
alter table public.placement_interview_prep
  enable row level security;
revoke all on public.placement_interview_prep
  from public, anon, authenticated;

create or replace function public.placement_prep_json(
  p_row public.placement_interview_prep)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'company', p_row.company,
    'role', p_row.role, 'stage', p_row.stage,
    'interviewDate', p_row.interview_date,
    'topics', p_row.topics,
    'createdAt', p_row.created_at,
    'updatedAt', p_row.updated_at);
$$;
revoke all on function
  public.placement_prep_json(public.placement_interview_prep)
  from public, anon, authenticated;

create or replace function public.my_placement_interview_prep()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'placements_interview_prep_enabled'
        and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.placement_prep_json(c)
        order by c.interview_date nulls last, c.company)
      from public.placement_interview_prep c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_interview_prep()
  from public, anon;
grant execute on function public.my_placement_interview_prep()
  to authenticated;

create or replace function public.add_placement_interview_prep(
  p_company text, p_role text, p_stage text,
  p_interview_date date, p_topics text[])
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_company text := trim(coalesce(p_company, ''));
  v_role text := trim(coalesce(p_role, ''));
  v_topics jsonb;
  v_row public.placement_interview_prep;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_interview_prep_enabled'
               and value = 'false') then
    raise exception 'Interview prep is currently turned off';
  end if;
  if char_length(v_company) not between 1 and 80
     or char_length(v_role) > 80
     or p_stage not in (
       'Shortlisted', 'Online assessment', 'Technical interview',
       'HR interview', 'Offer', 'Rejected') then
    raise exception 'Enter a company and stage';
  end if;
  select coalesce(jsonb_agg(
           jsonb_build_object('label', t.label, 'done', false)
           order by t.ord), '[]'::jsonb)
    into v_topics
    from (
      select distinct on (lower(trim(x)))
        trim(x) as label, min(ord) as ord
      from unnest(coalesce(p_topics, '{}'::text[]))
        with ordinality as u(x, ord)
      where char_length(trim(x)) between 1 and 60
      group by lower(trim(x)), trim(x)
      order by lower(trim(x)), min(ord)
      limit 20
    ) t;
  insert into public.placement_interview_prep
    (user_id, company, role, stage, interview_date, topics)
  values (v_me, v_company, v_role, p_stage,
          p_interview_date, v_topics)
  returning * into v_row;
  perform public.bump_lifetime_stat('placement_prep_added');
  perform public.bump_daily_stat('placement_prep_added');
  return jsonb_build_object(
    'entry', public.placement_prep_json(v_row));
end;
$$;
revoke all on function public.add_placement_interview_prep(
  text, text, text, date, text[]) from public, anon;
grant execute on function public.add_placement_interview_prep(
  text, text, text, date, text[]) to authenticated;

create or replace function
  public.update_placement_interview_prep_stage(
    p_id uuid, p_stage text)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_interview_prep_enabled'
               and value = 'false') then
    raise exception 'Interview prep is currently turned off';
  end if;
  if p_stage not in (
       'Shortlisted', 'Online assessment', 'Technical interview',
       'HR interview', 'Offer', 'Rejected') then
    raise exception 'Unknown stage';
  end if;
  update public.placement_interview_prep
     set stage = p_stage, updated_at = now()
   where id = p_id and user_id = v_me;
  if not found then
    raise exception 'That prep entry could not be found';
  end if;
  perform public.bump_lifetime_stat(
    'placement_prep_stage_updates');
  perform public.bump_daily_stat('placement_prep_stage_updates');
end;
$$;
revoke all on function
  public.update_placement_interview_prep_stage(uuid, text)
  from public, anon;
grant execute on function
  public.update_placement_interview_prep_stage(uuid, text)
  to authenticated;

create or replace function
  public.toggle_placement_interview_prep_topic(
    p_id uuid, p_index integer, p_done boolean)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_interview_prep_enabled'
               and value = 'false') then
    raise exception 'Interview prep is currently turned off';
  end if;
  select (topics -> p_index ->> 'done')::boolean into v_was
    from public.placement_interview_prep
   where id = p_id and user_id = v_me
     and p_index >= 0
     and p_index < jsonb_array_length(topics);
  if v_was is null then
    raise exception 'That topic could not be found';
  end if;
  update public.placement_interview_prep
     set topics = jsonb_set(topics,
           array[p_index::text, 'done'],
           to_jsonb(coalesce(p_done, false))),
         updated_at = now()
   where id = p_id and user_id = v_me;
  if coalesce(p_done, false) and not v_was then
    perform public.bump_lifetime_stat(
      'placement_prep_topics_done');
    perform public.bump_daily_stat('placement_prep_topics_done');
  end if;
end;
$$;
revoke all on function
  public.toggle_placement_interview_prep_topic(
    uuid, integer, boolean)
  from public, anon;
grant execute on function
  public.toggle_placement_interview_prep_topic(
    uuid, integer, boolean)
  to authenticated;

-- Deleting your own prep entries always works, even if off.
create or replace function
  public.delete_placement_interview_prep(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.placement_interview_prep
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function
  public.delete_placement_interview_prep(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_interview_prep(uuid)
  to authenticated;

create or replace function
  public.admin_placement_interview_prep_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementPrepPeopleNow', (select count(distinct user_id)
      from public.placement_interview_prep),
    'placementPrepNow', (select count(*)
      from public.placement_interview_prep),
    'placementPrepTopicsNow', (select coalesce(
      sum(jsonb_array_length(topics)), 0)
      from public.placement_interview_prep),
    'placementPrepTopicsDoneNow', (select count(*)
      from public.placement_interview_prep c,
        jsonb_array_elements(c.topics) t
      where (t ->> 'done')::boolean),
    'placementPrepAdded',
      public.lifetime_stat('placement_prep_added'),
    'placementPrepAddedToday',
      public.daily_stat('placement_prep_added'),
    'placementPrepStageUpdates',
      public.lifetime_stat('placement_prep_stage_updates'),
    'placementPrepTopicsDone',
      public.lifetime_stat('placement_prep_topics_done'));
end;
$$;
revoke all on function
  public.admin_placement_interview_prep_stats()
  from public, anon;
grant execute on function
  public.admin_placement_interview_prep_stats()
  to authenticated;

-- Copy day: count only, never the day chosen. Signed-out copies
-- count too, like the menu share count.
create or replace function public.record_mess_copy_day()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'mess_copy_day_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('mess_day_copies');
  perform public.bump_daily_stat('mess_day_copies');
end;
$$;
revoke all on function public.record_mess_copy_day() from public;
grant execute on function public.record_mess_copy_day()
  to anon, authenticated;

create or replace function public.admin_mess_copy_day_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messDayCopies',
      public.lifetime_stat('mess_day_copies'),
    'messDayCopiesToday',
      public.daily_stat('mess_day_copies'));
end;
$$;
revoke all on function public.admin_mess_copy_day_stats()
  from public, anon;
grant execute on function public.admin_mess_copy_day_stats()
  to authenticated;

notify pgrst, 'reload schema';
