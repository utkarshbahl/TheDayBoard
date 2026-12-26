-- Academics timetable clash checker + free slots (v475 BIG)
-- and Messages copy chat name (v475 SMALL). The clash/free-slot
-- result is worked out on the device from the person's own
-- classes; the copy is clipboard-only on the device. Only
-- counts are recorded -- never subjects, days, times, which
-- chat, or any copied text. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('timetable_clash_checker_enabled', 'true'),
  ('private_message_copy_chat_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('timetable_clash_checks', 0),
  ('message_chat_name_copies', 0)
on conflict (stat_key) do nothing;

-- my_timetable gains clashEnabled (body otherwise unchanged).
create or replace function public.timetable_clash_checker_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'timetable_clash_checker_enabled' and value = 'false');
$$;
revoke all on function public.timetable_clash_checker_enabled()
  from public, anon, authenticated;

create or replace function public.my_timetable()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.timetable_enabled(),
    'exportEnabled', public.timetable_export_enabled(),
    'clashEnabled', public.timetable_clash_checker_enabled(),
    'classes', coalesce((
      select jsonb_agg(public.timetable_class_json(c)
        order by c.starts_at, c.created_at)
      from public.personal_timetable_classes c
      where c.user_id = me), '[]'::jsonb));
end; $$;
revoke all on function public.my_timetable() from public, anon;
grant execute on function public.my_timetable() to authenticated;

-- Count-only: clashes/free slots were checked. Off (checker or
-- timetable) blocks counting.
create or replace function public.record_timetable_clash_check()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('timetable_clash_checker_enabled',
                           'timetable_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('timetable_clash_checks');
  perform public.bump_daily_stat('timetable_clash_checks');
end;
$$;
revoke all on function public.record_timetable_clash_check()
  from public, anon;
grant execute on function public.record_timetable_clash_check()
  to authenticated;

create or replace function public.admin_timetable_clash_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'timetableClashChecks',
      public.lifetime_stat('timetable_clash_checks'),
    'timetableClashChecksToday',
      public.daily_stat('timetable_clash_checks'));
end;
$$;
revoke all on function public.admin_timetable_clash_stats()
  from public, anon;
grant execute on function public.admin_timetable_clash_stats()
  to authenticated;

-- Count-only: a chat name was copied. Off blocks counting.
create or replace function public.record_message_copy_chat()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_copy_chat_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('message_chat_name_copies');
  perform public.bump_daily_stat('message_chat_name_copies');
end;
$$;
revoke all on function public.record_message_copy_chat()
  from public, anon;
grant execute on function public.record_message_copy_chat()
  to authenticated;

create or replace function public.admin_message_copy_chat_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageChatNameCopies',
      public.lifetime_stat('message_chat_name_copies'),
    'messageChatNameCopiesToday',
      public.daily_stat('message_chat_name_copies'));
end;
$$;
revoke all on function public.admin_message_copy_chat_stats()
  from public, anon;
grant execute on function public.admin_message_copy_chat_stats()
  to authenticated;
