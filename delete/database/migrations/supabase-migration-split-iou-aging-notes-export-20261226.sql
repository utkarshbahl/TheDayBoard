-- Split IOU aging + settle plan (v467 BIG) + Academics notes
-- export (v467 SMALL). Aging is worked out on the person's
-- device from their own balances; only a count of views is
-- recorded, never people or amounts. Notes export downloads the
-- person's own notes as a .txt file made on their device; only
-- a count of exports is recorded, never note text. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('split_iou_aging_enabled', 'true'),
  ('academics_notes_export_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_iou_aging_views', 0),
  ('notes_exports', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_split_iou_aging_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key = 'split_iou_aging_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_iou_aging_views');
  perform public.bump_daily_stat('split_iou_aging_views');
end;
$$;
revoke all on function public.record_split_iou_aging_view()
  from public, anon;
grant execute on function public.record_split_iou_aging_view()
  to authenticated;

create or replace function public.admin_split_iou_aging_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitIouAgingViews',
      public.lifetime_stat('split_iou_aging_views'),
    'splitIouAgingViewsToday',
      public.daily_stat('split_iou_aging_views'));
end;
$$;
revoke all on function public.admin_split_iou_aging_stats()
  from public, anon;
grant execute on function public.admin_split_iou_aging_stats()
  to authenticated;

-- my_notes also reports whether notes export is on, so the
-- export button hides when it is off.
create or replace function public.my_notes()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'academics_notes_enabled' and value = 'false'),
    'exportEnabled', not exists (select 1 from public.site_settings
      where key = 'academics_notes_export_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.note_json(c)
        order by c.subject, c.title)
      from public.academics_notes c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_notes() from public, anon;
grant execute on function public.my_notes() to authenticated;

create or replace function public.record_notes_export()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key = 'academics_notes_enabled'
               and value = 'false')
     or exists (select 1 from public.site_settings
             where key = 'academics_notes_export_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('notes_exports');
  perform public.bump_daily_stat('notes_exports');
end;
$$;
revoke all on function public.record_notes_export()
  from public, anon;
grant execute on function public.record_notes_export()
  to authenticated;

create or replace function public.admin_notes_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'notesExports', public.lifetime_stat('notes_exports'),
    'notesExportsToday', public.daily_stat('notes_exports'));
end;
$$;
revoke all on function public.admin_notes_export_stats()
  from public, anon;
grant execute on function public.admin_notes_export_stats()
  to authenticated;

notify pgrst, 'reload schema';
