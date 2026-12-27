-- Academics resources reading list (v522 BIG) + Home copy
-- monthly review (v522 SMALL). Reading status is own-only on
-- your own saved links (to read / reading / done); nobody else
-- can see it and no counts are public. Copying the monthly
-- review is clipboard-only on the device; only a count of real
-- copies is recorded, never what was in them. Lifetime
-- counters only ever grow; no shares/reminders, no public
-- counts.

insert into public.site_settings (key, value) values
  ('resources_reading_enabled', 'true'),
  ('home_monthly_review_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('resources_reading_updates', 0),
  ('resources_done_marked', 0),
  ('home_monthly_review_copies', 0)
on conflict (stat_key) do nothing;

alter table public.academics_resource_links
  add column if not exists reading_status text not null
    default 'to_read'
    check (reading_status in ('to_read', 'reading', 'done')),
  add column if not exists reading_updated_at timestamptz;

create or replace function public.resource_link_json(
  p_row public.academics_resource_links)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'subject', p_row.subject,
    'title', p_row.title, 'url', p_row.url,
    'createdAt', p_row.created_at,
    'readingStatus', p_row.reading_status,
    'readingUpdatedAt', p_row.reading_updated_at);
$$;
revoke all on function
  public.resource_link_json(public.academics_resource_links)
  from public, anon, authenticated;

-- Resources: report whether search and the reading list are
-- on alongside the links.
create or replace function public.my_resource_links()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'resources_enabled' and value = 'false'),
    'searchEnabled', not exists (select 1 from public.site_settings
      where key = 'resources_search_enabled' and value = 'false'),
    'readingEnabled', not exists (select 1 from public.site_settings
      where key = 'resources_reading_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.resource_link_json(c)
        order by c.subject, c.title)
      from public.academics_resource_links c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_resource_links() from public, anon;
grant execute on function public.my_resource_links()
  to authenticated;

-- Set your own link's reading status. Needs Resources and the
-- reading list on, except resetting to to-read always works.
-- Only counts of updates / done marks are recorded.
create or replace function public.set_resource_reading_status(
  p_id uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.academics_resource_links;
  v_old text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_status not in ('to_read', 'reading', 'done') then
    raise exception 'Unknown reading status';
  end if;
  if p_status <> 'to_read' and exists (
       select 1 from public.site_settings
        where key in ('resources_enabled',
                      'resources_reading_enabled')
          and value = 'false') then
    raise exception 'Reading list is currently turned off';
  end if;
  select reading_status into v_old
    from public.academics_resource_links
   where id = p_id and user_id = v_me;
  if not found then raise exception 'Link not found'; end if;
  update public.academics_resource_links
     set reading_status = p_status,
         reading_updated_at = now()
   where id = p_id and user_id = v_me
   returning * into v_row;
  if v_old is distinct from p_status then
    perform public.bump_lifetime_stat(
      'resources_reading_updates');
    perform public.bump_daily_stat('resources_reading_updates');
    if p_status = 'done' then
      perform public.bump_lifetime_stat('resources_done_marked');
      perform public.bump_daily_stat('resources_done_marked');
    end if;
  end if;
  return jsonb_build_object(
    'entry', public.resource_link_json(v_row));
end;
$$;
revoke all on function
  public.set_resource_reading_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_resource_reading_status(uuid, text)
  to authenticated;

create or replace function public.admin_resources_reading_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'resourcesReadingPeopleNow',
      (select count(distinct user_id)
         from public.academics_resource_links
        where reading_status = 'reading'),
    'resourcesReadingNow',
      (select count(*) from public.academics_resource_links
        where reading_status = 'reading'),
    'resourcesDoneNow',
      (select count(*) from public.academics_resource_links
        where reading_status = 'done'),
    'resourcesReadingUpdates',
      public.lifetime_stat('resources_reading_updates'),
    'resourcesReadingUpdatesToday',
      public.daily_stat('resources_reading_updates'),
    'resourcesDoneMarked',
      public.lifetime_stat('resources_done_marked'));
end;
$$;
revoke all on function public.admin_resources_reading_stats()
  from public, anon;
grant execute on function public.admin_resources_reading_stats()
  to authenticated;

-- Count-only: the monthly review was copied, never its text.
create or replace function public.record_home_monthly_review_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_monthly_review_enabled',
                           'home_monthly_review_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_monthly_review_copies');
  perform public.bump_daily_stat('home_monthly_review_copies');
end;
$$;
revoke all on function public.record_home_monthly_review_copy()
  from public, anon;
grant execute on function public.record_home_monthly_review_copy()
  to authenticated;

create or replace function
  public.admin_home_monthly_review_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'monthlyReviewCopies',
      public.lifetime_stat('home_monthly_review_copies'),
    'monthlyReviewCopiesToday',
      public.daily_stat('home_monthly_review_copies'));
end;
$$;
revoke all on function
  public.admin_home_monthly_review_copy_stats()
  from public, anon;
grant execute on function
  public.admin_home_monthly_review_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
