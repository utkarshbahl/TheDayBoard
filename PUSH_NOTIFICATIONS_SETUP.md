# Push notification setup

Push delivery needs one database migration and server only credentials. Browser permission stays opt in: visitors enable a device from the **Enable alerts** button in the site navigation. A sign-in is not required for laundry or site-wide updates; message alerts attach to the signed-in account.

## Supabase

Run `database/migrations/supabase-migration-push-notifications.sql` in the Supabase SQL editor. The migration creates the private subscription table and the global `push_notifications_enabled` setting.

## Vercel environment variables

Generate a VAPID key pair with `npx web-push generate-vapid-keys`, then add these variables to the Vercel project and redeploy:

- `SUPABASE_SERVICE_ROLE_KEY`: Supabase Project Settings > API > service role key. Keep this server side only.
- `VAPID_PUBLIC_KEY`: public key from the generated pair.
- `VAPID_PRIVATE_KEY`: private key from the generated pair. Keep this server side only.
- `VAPID_SUBJECT`: a contact such as `mailto:admin@example.com`.
- `SUPABASE_URL`: optional; defaults to this project's Supabase URL.

The admin can pause all push delivery in Admin > Settings & Health > Push notifications. People must separately allow notifications in their browser, and supported push delivery requires HTTPS. Laundry staff/admin token updates and direct messages send their matching notifications. Admins can also use that panel to send a short site wide push update to subscribed devices.
