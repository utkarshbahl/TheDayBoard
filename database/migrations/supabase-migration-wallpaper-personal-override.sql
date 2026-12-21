-- Wallpaper: Admin sets the site default (site_settings
-- 'site_wallpaper_theme'); each person may override it in Profile.
-- wallpaper_theme is nullable: null means "use the site default".
alter table public.user_profiles
  add column if not exists wallpaper_theme text;

alter table public.user_profiles
  drop constraint if exists user_profiles_wallpaper_theme_check;
alter table public.user_profiles
  add constraint user_profiles_wallpaper_theme_check
  check (wallpaper_theme is null
    or wallpaper_theme in ('doodle','plain','sky','sage','blush'));

-- Admin-only usage counts for Admin -> Customisation.
-- 'site-default' counts people who have not picked their own.
create or replace function public.admin_wallpaper_theme_stats()
returns table (wallpaper_theme text, users bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'admin only';
  end if;
  return query
    select coalesce(p.wallpaper_theme, 'site-default'), count(*)::bigint
    from public.user_profiles p
    group by coalesce(p.wallpaper_theme, 'site-default')
    order by count(*) desc, 1;
end;
$$;

revoke all on function public.admin_wallpaper_theme_stats() from public, anon;
grant execute on function public.admin_wallpaper_theme_stats() to authenticated;
