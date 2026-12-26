-- Assignments calendar export + overdue summary (v480 BIG) + Bus
-- copy route schedule (v480 SMALL). The .ics file and the overdue
-- line are built on the device from your own assignments; nobody
-- else sees them and no counts are public. Only export counts are
-- recorded. Copy route is clipboard text of one route's schedule;
-- count-only, never the route.

insert into public.site_settings (key, value) values
  ('assignments_export_enabled', 'true'),
  ('bus_copy_route_enabled', 'true')
on conflict (key) do nothing;

-- my_assignments now also reports whether export/summary is on.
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
    'exportEnabled', not exists (select 1 from public.site_settings
      where key = 'assignments_export_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.assignment_json(a)
        order by (a.status = 'done'), a.due_on, a.created_at)
      from public.academics_assignments a where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

create or replace function public.record_assignments_export(
  p_rows integer default 0)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('assignments_export_enabled',
                           'assignments_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('assignments_exports');
  perform public.bump_daily_stat('assignments_exports');
  perform public.bump_lifetime_stat('assignments_exported_rows',
    least(greatest(coalesce(p_rows, 0), 0), 500));
end;
$$;
revoke all on function public.record_assignments_export(integer)
  from public, anon;
grant execute on function public.record_assignments_export(integer)
  to authenticated;

create or replace function public.admin_assignments_export_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'assignmentsExports', public.lifetime_stat('assignments_exports'),
    'assignmentsExportsToday', public.daily_stat('assignments_exports'),
    'assignmentsExportedRows',
      public.lifetime_stat('assignments_exported_rows'));
end;
$$;
revoke all on function public.admin_assignments_export_stats()
  from public, anon;
grant execute on function public.admin_assignments_export_stats()
  to authenticated;

create or replace function public.record_bus_copy_route()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'bus_copy_route_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('bus_route_copies');
  perform public.bump_daily_stat('bus_route_copies');
end;
$$;
revoke all on function public.record_bus_copy_route() from public;
grant execute on function public.record_bus_copy_route()
  to anon, authenticated;

create or replace function public.admin_bus_copy_route_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRouteCopies', public.lifetime_stat('bus_route_copies'),
    'busRouteCopiesToday', public.daily_stat('bus_route_copies'));
end;
$$;
revoke all on function public.admin_bus_copy_route_stats()
  from public, anon;
grant execute on function public.admin_bus_copy_route_stats()
  to authenticated;

notify pgrst, 'reload schema';
