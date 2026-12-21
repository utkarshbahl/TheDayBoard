insert into public.site_settings(key,value) values('mapillary_client_token','') on conflict(key) do nothing;
