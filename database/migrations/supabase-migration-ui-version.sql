-- UI version setting: classic | modern | modern_admin_preview.
-- Seeds default 'classic' if absent. site_settings RLS (public read,
-- admin-only write) already exists from earlier migrations; the
-- policies below are idempotent re-assertions with the same names.
insert into public.site_settings (key, value)
values ('ui_version', 'classic')
on conflict (key) do nothing;

grant select on public.site_settings to anon, authenticated;
grant insert, update on public.site_settings to authenticated;

drop policy if exists "Admins can insert site settings" on public.site_settings;
create policy "Admins can insert site settings"
  on public.site_settings for insert to authenticated
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can update site settings" on public.site_settings;
create policy "Admins can update site settings"
  on public.site_settings for update to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
