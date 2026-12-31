-- Profile year/batch + branch; remove Android app admin stats/settings.
alter table public.user_profiles add column if not exists batch_year integer;
alter table public.user_profiles add column if not exists branch text;
alter table public.user_profiles drop constraint if exists user_profiles_branch_check;
alter table public.user_profiles add constraint user_profiles_branch_check
  check (branch is null or branch in ('CSE','CCE','ECE','AI','AI-DS','MME','DUAL CSE','DUAL ECE'));
alter table public.user_profiles drop constraint if exists user_profiles_batch_year_check;
alter table public.user_profiles add constraint user_profiles_batch_year_check
  check (batch_year is null or batch_year between 2000 and 2100);

drop function if exists public.admin_list_users();
create function public.admin_list_users()
 returns table(id uuid, email text, display_name text, username text, avatar_url text, is_active boolean, app_role text, created_at timestamp with time zone, updated_at timestamp with time zone, batch_year integer, branch text)
 language plpgsql security definer set search_path to ''
as $function$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
  select users.id, users.email::text,
    coalesce(nullif(trim(profiles.display_name), ''), users.raw_user_meta_data ->> 'full_name', users.raw_user_meta_data ->> 'name', users.email::text)::text,
    profiles.username::text, profiles.avatar_url::text,
    coalesce(profiles.is_active, true),
    coalesce(users.raw_app_meta_data ->> 'role', 'user')::text,
    users.created_at, coalesce(profiles.updated_at, users.created_at),
    profiles.batch_year, profiles.branch::text
  from auth.users as users
  left join public.user_profiles as profiles on profiles.id = users.id
  order by users.created_at desc;
end;
$function$;
revoke all on function public.admin_list_users() from public;
grant execute on function public.admin_list_users() to authenticated;

create or replace function public.admin_site_counts()
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'onlineNow', (select count(*) from public.user_presence
                  where last_seen_at > now() - interval '60 seconds'
                    and (is_online or offline_at > now() - interval '5 seconds')),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'gamesPlaysToday', public.daily_stat('games', ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end $function$;

delete from public.site_settings where key = 'android_apk_url';
drop function if exists public.admin_app_download_stats();
drop function if exists public.record_app_download(text);
