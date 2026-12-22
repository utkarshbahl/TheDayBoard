-- Jam handy bar (right-side controls on other sections) Admin toggle.
-- Default on: the client treats a missing row as enabled too.
insert into public.site_settings (key, value)
values ('jam_mini_player_enabled', 'true')
on conflict (key) do nothing;
