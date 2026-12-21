-- Pinpoint now uses WorldGuessr's hosted street-view embed (no key/token).
-- Remove the unused Mapillary token setting.
delete from public.site_settings where key = 'mapillary_client_token';
