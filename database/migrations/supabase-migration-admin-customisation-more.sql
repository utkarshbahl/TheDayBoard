-- More Admin customisation controls (blur, borders, contrast, wallpaper
-- dim, buttons, width, top-tab case, dock labels). Choices live in the
-- existing site_settings.site_customisation JSON; merge the new defaults
-- UNDER any values already chosen so current settings are preserved.
insert into public.site_settings (key, value)
values ('site_customisation', '{"accent":"default","glass":"balanced","blur":"default","borders":"default","contrast":"default","glow":"default","wallpaperdim":"none","corners":"soft","buttons":"pill","width":"default","spacing":"default","text":"default","navcase":"caps","docklabels":"show","motion":"full"}')
on conflict (key) do update
set value = (
  '{"accent":"default","glass":"balanced","blur":"default","borders":"default","contrast":"default","glow":"default","wallpaperdim":"none","corners":"soft","buttons":"pill","width":"default","spacing":"default","text":"default","navcase":"caps","docklabels":"show","motion":"full"}'::jsonb
  || coalesce(nullif(public.site_settings.value, '')::jsonb, '{}'::jsonb)
)::text;
