-- Android app download removed entirely.
-- Drops the now-unused download functions and the APK URL setting.
-- Download count data (public.app_download_counts and the app_downloads
-- lifetime stat) is intentionally kept; drop it only after approval.
drop function if exists public.record_app_download(text);
drop function if exists public.admin_app_download_stats();
delete from public.site_settings where key = 'android_apk_url';
