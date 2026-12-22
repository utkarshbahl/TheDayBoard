-- About page: Admin-set Android APK URL (empty = Coming soon on About).
insert into public.site_settings (key, value)
values ('android_apk_url', '')
on conflict (key) do nothing;
