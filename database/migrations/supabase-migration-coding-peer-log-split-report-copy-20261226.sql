-- Coding peer problem log compare (v439 BIG) + Split report month
-- copy text (v439 SMALL). A problem log is private by default: it
-- is revealed to another signed-in person only when its owner
-- turned their own public toggle on, and never when either side
-- blocked the other. A private log returns no entries or counts.
-- Copying a Split report month happens on the person's device;
-- only a count of real copies is recorded, never the text.
-- Lifetime counters only ever grow; no public aggregate counts.

insert into public.site_settings (key, value) values
  ('coding_peer_log_enabled', 'true'),
  ('split_report_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_peer_log_made_public', 0),
  ('coding_peer_log_compares', 0),
  ('split_report_copies', 0)
on conflict (stat_key) do nothing;

alter table public.user_profiles
  add column if not exists coding_problem_log_public boolean
    not null default false;

-- Own log, now also reporting the owner's own public toggle so
-- the checkbox reflects the saved state. Still own entries only.
create or replace function public.my_coding_problem_log()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'logPublic', coalesce((select coding_problem_log_public
      from public.user_profiles where id = v_me), false),
    'entries', coalesce((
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

-- Owner-only privacy toggle. Turning public on needs the feature
-- on; turning it private always works, even if Admin turned the
-- feature off, so nobody is stuck public.
create or replace function public.set_my_coding_problem_log_public(
  p_public boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if coalesce(p_public, false) and exists (
       select 1 from public.site_settings
        where key in ('coding_peer_log_enabled',
                      'coding_problem_log_enabled')
          and value = 'false') then
    raise exception 'Peer problem log is currently turned off';
  end if;
  select coalesce(coding_problem_log_public, false) into v_was
    from public.user_profiles where id = v_me;
  if not found then raise exception 'Create your profile first'; end if;
  update public.user_profiles
     set coding_problem_log_public = coalesce(p_public, false)
   where id = v_me;
  if coalesce(p_public, false) and not v_was then
    perform public.bump_lifetime_stat('coding_peer_log_made_public');
    perform public.bump_daily_stat('coding_peer_log_made_public');
  end if;
  return jsonb_build_object('ok', true,
    'logPublic', coalesce(p_public, false));
end;
$$;
revoke all on function
  public.set_my_coding_problem_log_public(boolean)
  from public, anon;
grant execute on function
  public.set_my_coding_problem_log_public(boolean)
  to authenticated;

-- Compare with one @username. Entries are included only for the
-- owner, or when the owner made their log public and neither side
-- blocked the other; otherwise the keys are absent entirely.
create or replace function public.coding_peer_problem_log(
  p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_profile public.user_profiles%rowtype;
  v_own boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
              where key in ('coding_peer_log_enabled',
                            'coding_problem_log_enabled')
                and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select * into v_profile from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if not found then
    return jsonb_build_object('enabled', true, 'found', false);
  end if;
  v_own := v_profile.id = v_me;
  if not v_own and exists (select 1 from public.user_blocks b
       where (b.blocker_id = v_me and b.blocked_id = v_profile.id)
          or (b.blocker_id = v_profile.id
              and b.blocked_id = v_me)) then
    return jsonb_build_object('enabled', true, 'found', true,
      'blocked', true, 'username', v_profile.username);
  end if;
  if not v_own
     and not coalesce(v_profile.coding_problem_log_public, false) then
    return jsonb_build_object('enabled', true, 'found', true,
      'public', false, 'username', v_profile.username);
  end if;
  if not v_own then
    perform public.bump_lifetime_stat('coding_peer_log_compares');
    perform public.bump_daily_stat('coding_peer_log_compares');
  end if;
  return jsonb_build_object(
    'enabled', true, 'found', true, 'public', true,
    'isOwn', v_own, 'username', v_profile.username,
    'entries', coalesce((
      select jsonb_agg(entry order by solved_on desc, created_at desc)
      from (
        select solved_on, created_at, jsonb_build_object(
          'platform', platform, 'title', title,
          'link', link, 'solvedOn', solved_on) as entry
        from public.coding_problem_log
        where user_id = v_profile.id) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.coding_peer_problem_log(text)
  from public, anon;
grant execute on function public.coding_peer_problem_log(text)
  to authenticated;

create or replace function public.admin_coding_peer_log_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peerLogPublicNow', (select count(*) from public.user_profiles
      where coding_problem_log_public),
    'peerLogMadePublic',
      public.lifetime_stat('coding_peer_log_made_public'),
    'peerLogCompares',
      public.lifetime_stat('coding_peer_log_compares'),
    'peerLogComparesToday',
      public.daily_stat('coding_peer_log_compares'));
end;
$$;
revoke all on function public.admin_coding_peer_log_stats()
  from public, anon;
grant execute on function public.admin_coding_peer_log_stats()
  to authenticated;

create or replace function public.record_split_report_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_report_copy_enabled',
                           'split_report_enabled', 'split_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_report_copies');
  perform public.bump_daily_stat('split_report_copies');
end;
$$;
revoke all on function public.record_split_report_copy()
  from public, anon;
grant execute on function public.record_split_report_copy()
  to authenticated;

create or replace function public.admin_split_report_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitReportCopies',
      public.lifetime_stat('split_report_copies'),
    'splitReportCopiesToday',
      public.daily_stat('split_report_copies'));
end;
$$;
revoke all on function public.admin_split_report_copy_stats()
  from public, anon;
grant execute on function public.admin_split_report_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
