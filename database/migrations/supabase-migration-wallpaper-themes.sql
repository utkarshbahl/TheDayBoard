-- Per-user preset wallpaper themes (chosen in Profile).
alter table public.user_profiles
  add column if not exists wallpaper_theme text not null default 'doodle';

alter table public.user_profiles
  drop constraint if exists user_profiles_wallpaper_theme_check;
alter table public.user_profiles
  add constraint user_profiles_wallpaper_theme_check
  check (wallpaper_theme in ('doodle','plain','sky','sage','blush'));

insert into public.site_settings (key, value)
values ('wallpaper_themes_enabled', 'true')
on conflict (key) do nothing;

-- Admin-only usage counts for Admin -> Pages & Notices -> Wallpaper Themes.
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
    select p.wallpaper_theme, count(*)::bigint
    from public.user_profiles p
    group by p.wallpaper_theme
    order by count(*) desc, p.wallpaper_theme;
end;
$$;

revoke all on function public.admin_wallpaper_theme_stats() from public, anon;
grant execute on function public.admin_wallpaper_theme_stats() to authenticated;
