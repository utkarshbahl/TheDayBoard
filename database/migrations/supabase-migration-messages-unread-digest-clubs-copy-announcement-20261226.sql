-- Messages unread summary digest (v481 BIG) + Clubs copy
-- announcement (v481 SMALL). The digest is built on the device
-- from your own chat list; nobody else sees it and no counts are
-- public. Only digest-view counts are recorded. Copy announcement
-- is clipboard text of an announcement the viewer can already
-- see; count-only, never which club or announcement.

insert into public.site_settings (key, value) values
  ('private_message_unread_digest_enabled', 'true'),
  ('clubs_copy_announcement_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.record_message_unread_digest()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_unread_digest_enabled',
                           'private_messages_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('message_unread_digest_views');
  perform public.bump_daily_stat('message_unread_digest_views');
end;
$$;
revoke all on function public.record_message_unread_digest()
  from public, anon;
grant execute on function public.record_message_unread_digest()
  to authenticated;

create or replace function public.admin_message_unread_digest_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageUnreadDigestViews',
      public.lifetime_stat('message_unread_digest_views'),
    'messageUnreadDigestViewsToday',
      public.daily_stat('message_unread_digest_views'));
end;
$$;
revoke all on function public.admin_message_unread_digest_stats()
  from public, anon;
grant execute on function public.admin_message_unread_digest_stats()
  to authenticated;

create or replace function public.record_clubs_copy_announcement()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_copy_announcement_enabled',
                           'clubs_announcements_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('clubs_announcement_copies');
  perform public.bump_daily_stat('clubs_announcement_copies');
end;
$$;
revoke all on function public.record_clubs_copy_announcement()
  from public, anon;
grant execute on function public.record_clubs_copy_announcement()
  to authenticated;

create or replace function public.admin_clubs_copy_announcement_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsAnnouncementCopies',
      public.lifetime_stat('clubs_announcement_copies'),
    'clubsAnnouncementCopiesToday',
      public.daily_stat('clubs_announcement_copies'));
end;
$$;
revoke all on function public.admin_clubs_copy_announcement_stats()
  from public, anon;
grant execute on function public.admin_clubs_copy_announcement_stats()
  to authenticated;

notify pgrst, 'reload schema';
