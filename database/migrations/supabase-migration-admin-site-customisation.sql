-- Customisation moves from per-user Profile choices to one Admin-set
-- look for the entire website (Admin -> Customisation). Seed the
-- sitewide values from the admin's current choices so the site keeps
-- its present look, then remove the per-user storage completely.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles'
      and column_name = 'wallpaper_theme'
  ) then
    execute $seed$
      insert into public.site_settings (key, value)
      select 'site_wallpaper_theme', coalesce((
        select p.wallpaper_theme
        from public.user_profiles p
        join auth.users u on u.id = p.id
        where coalesce(u.raw_app_meta_data ->> 'role', '') = 'admin'
        order by p.updated_at desc nulls last
        limit 1
      ), 'doodle')
      on conflict (key) do nothing
    $seed$;
  else
    insert into public.site_settings (key, value)
    values ('site_wallpaper_theme', 'doodle')
    on conflict (key) do nothing;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles'
      and column_name = 'customisation'
  ) then
    execute $seed$
      insert into public.site_settings (key, value)
      select 'site_customisation', coalesce((
        select p.customisation::text
        from public.user_profiles p
        join auth.users u on u.id = p.id
        where coalesce(u.raw_app_meta_data ->> 'role', '') = 'admin'
        order by p.updated_at desc nulls last
        limit 1
      ), '{}')
      on conflict (key) do nothing
    $seed$;
  else
    insert into public.site_settings (key, value)
    values ('site_customisation', '{}')
    on conflict (key) do nothing;
  end if;
end $$;

delete from public.site_settings
where key in ('wallpaper_themes_enabled', 'customisation_enabled');

drop function if exists public.admin_wallpaper_theme_stats();
drop function if exists public.admin_customisation_stats();

alter table public.user_profiles
  drop column if exists wallpaper_theme,
  drop column if exists customisation;
