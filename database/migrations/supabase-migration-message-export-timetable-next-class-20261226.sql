-- Messages chat export (v424 BIG) + Timetable next class line
-- (v424 SMALL). Export is built on the person's device from a
-- conversation they belong to; only a count of exports is recorded
-- here, never message text. Next class line is computed on home
-- from the person's own timetable; only a count of views is
-- recorded, never subjects or times. No public counts.

insert into public.site_settings (key, value) values
  ('private_message_export_enabled', 'true'),
  ('timetable_next_class_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.message_export_daily (
  day date primary key,
  exports bigint not null default 0 check (exports >= 0)
);
alter table public.message_export_daily enable row level security;
revoke all on public.message_export_daily from public, anon, authenticated;

create table if not exists public.timetable_next_class_daily (
  day date primary key,
  views bigint not null default 0 check (views >= 0)
);
alter table public.timetable_next_class_daily enable row level security;
revoke all on public.timetable_next_class_daily from public, anon, authenticated;

create or replace function public.record_message_export(
  p_conversation_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_export_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    raise exception 'Chat export is currently turned off';
  end if;
  if not exists (
    select 1 from public.direct_conversations c
    where c.id = p_conversation_id
      and (v_me in (c.user_one, c.user_two)
        or exists (select 1 from public.conversation_members m
                   where m.conversation_id = c.id and m.user_id = v_me))
  ) then
    raise exception 'Conversation not found';
  end if;
  insert into public.message_export_daily (day, exports)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set exports = public.message_export_daily.exports + 1;
  perform public.bump_lifetime_stat('message_exports');
end;
$$;
revoke all on function public.record_message_export(uuid) from public, anon;
grant execute on function public.record_message_export(uuid) to authenticated;

create or replace function public.admin_message_export_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageExports', public.lifetime_stat('message_exports'),
    'messageExportsToday', coalesce((select exports
      from public.message_export_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_message_export_stats() from public, anon;
grant execute on function public.admin_message_export_stats() to authenticated;

create or replace function public.record_timetable_next_class_view()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('timetable_next_class_enabled',
                           'timetable_enabled')
               and value = 'false') then
    raise exception 'Next class line is currently turned off';
  end if;
  insert into public.timetable_next_class_daily (day, views)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set views = public.timetable_next_class_daily.views + 1;
  perform public.bump_lifetime_stat('timetable_next_class_views');
end;
$$;
revoke all on function public.record_timetable_next_class_view()
  from public, anon;
grant execute on function public.record_timetable_next_class_view()
  to authenticated;

create or replace function public.admin_timetable_next_class_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'nextClassViews', public.lifetime_stat('timetable_next_class_views'),
    'nextClassViewsToday', coalesce((select views
      from public.timetable_next_class_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_timetable_next_class_stats()
  from public, anon;
grant execute on function public.admin_timetable_next_class_stats()
  to authenticated;
