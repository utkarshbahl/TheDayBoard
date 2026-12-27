-- Messages link preview cards (v448 BIG) + Assignments filter
-- (v448 SMALL). Cards are built on the device from message text;
-- nothing is fetched from linked sites and links are never stored
-- or sent anywhere. The assignment filter runs on the device over
-- your own list. Only counts are recorded for Admin (cards
-- shown/opened, filter picked); lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('private_message_link_preview_enabled', 'true'),
  ('assignments_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_link_previews_shown', 0),
  ('message_link_previews_opened', 0),
  ('assignments_filter_all', 0),
  ('assignments_filter_open', 0),
  ('assignments_filter_todo', 0),
  ('assignments_filter_doing', 0),
  ('assignments_filter_done', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_message_link_preview(p_kind text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if p_kind not in ('shown', 'open') then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_link_preview_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return;
  end if;
  if p_kind = 'shown' then
    perform public.bump_lifetime_stat('message_link_previews_shown');
    perform public.bump_daily_stat('message_link_previews_shown');
  else
    perform public.bump_lifetime_stat('message_link_previews_opened');
    perform public.bump_daily_stat('message_link_previews_opened');
  end if;
end;
$$;
revoke all on function public.record_message_link_preview(text)
  from public, anon;
grant execute on function public.record_message_link_preview(text)
  to authenticated;

create or replace function public.admin_message_link_preview_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'linkPreviewsShown',
      public.lifetime_stat('message_link_previews_shown'),
    'linkPreviewsShownToday',
      public.daily_stat('message_link_previews_shown'),
    'linkPreviewsOpened',
      public.lifetime_stat('message_link_previews_opened'),
    'linkPreviewsOpenedToday',
      public.daily_stat('message_link_previews_opened'));
end;
$$;
revoke all on function public.admin_message_link_preview_stats()
  from public, anon;
grant execute on function public.admin_message_link_preview_stats()
  to authenticated;

-- my_assignments now also reports whether the status filter is on.
create or replace function public.my_assignments()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'assignments_enabled' and value = 'false'),
    'filterEnabled', not exists (select 1 from public.site_settings
      where key = 'assignments_filter_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.assignment_json(a)
        order by (a.status = 'done'), a.due_on, a.created_at)
      from public.academics_assignments a where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

create or replace function public.record_assignments_filter(p_filter text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if p_filter not in ('all', 'open', 'todo', 'doing', 'done') then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key in ('assignments_filter_enabled',
                           'assignments_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('assignments_filter_' || p_filter);
  perform public.bump_daily_stat('assignments_filter_' || p_filter);
end;
$$;
revoke all on function public.record_assignments_filter(text)
  from public, anon;
grant execute on function public.record_assignments_filter(text)
  to authenticated;

create or replace function public.admin_assignments_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'assignmentsFilterAll',
      public.lifetime_stat('assignments_filter_all'),
    'assignmentsFilterOpen',
      public.lifetime_stat('assignments_filter_open'),
    'assignmentsFilterTodo',
      public.lifetime_stat('assignments_filter_todo'),
    'assignmentsFilterDoing',
      public.lifetime_stat('assignments_filter_doing'),
    'assignmentsFilterDone',
      public.lifetime_stat('assignments_filter_done'));
end;
$$;
revoke all on function public.admin_assignments_filter_stats()
  from public, anon;
grant execute on function public.admin_assignments_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
