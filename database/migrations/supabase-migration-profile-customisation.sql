-- Per-user "Make it yours" customisation (accent, glass, corners,
-- text, spacing, glow, motion) chosen in Profile, stored as one
-- jsonb object; the client validates keys/values against the central
-- CUSTOMISATION_GROUPS list in scripts/config.js.
alter table public.user_profiles
  add column if not exists customisation jsonb not null default '{}'::jsonb;

alter table public.user_profiles
  drop constraint if exists user_profiles_customisation_object_check;
alter table public.user_profiles
  add constraint user_profiles_customisation_object_check
  check (jsonb_typeof(customisation) = 'object');

insert into public.site_settings (key, value)
values ('customisation_enabled', 'true')
on conflict (key) do nothing;

-- Admin-only usage counts for Admin -> Pages & Notices ->
-- Wallpaper & Customisation.
create or replace function public.admin_customisation_stats()
returns table (setting text, choice text, users bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'admin only';
  end if;
  return query
    select s.setting,
           coalesce(p.customisation ->> s.setting, s.default_choice) as choice,
           count(*)::bigint
    from public.user_profiles p
    cross join (values
      ('accent', 'default'), ('glass', 'balanced'), ('corners', 'soft'),
      ('text', 'default'), ('spacing', 'default'), ('glow', 'default'),
      ('motion', 'full')
    ) as s(setting, default_choice)
    group by s.setting, coalesce(p.customisation ->> s.setting, s.default_choice)
    order by s.setting, count(*) desc;
end;
$$;

revoke all on function public.admin_customisation_stats() from public, anon;
grant execute on function public.admin_customisation_stats() to authenticated;
