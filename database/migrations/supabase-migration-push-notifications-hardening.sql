-- Push notifications hardening (follow-up to
-- supabase-migration-push-notifications.sql). Safe to run any time:
-- api/push.js does not depend on these, they only speed up and
-- constrain the queries it already makes.
--
-- 1. The laundry-ready lookup filters on laundry_token; without an
--    index it scans every subscription on each staff update.
create index if not exists push_subscriptions_laundry_token_idx
  on public.push_subscriptions (laundry_token)
  where laundry_token is not null;

-- 2. The notified marker must never be negative or absurd; the API
--    already caps tokens at 999999 (PUSH.maxLaundryToken).
alter table public.push_subscriptions
  drop constraint if exists push_subscriptions_last_laundry_token_check;
alter table public.push_subscriptions
  add constraint push_subscriptions_last_laundry_token_check
  check (
    last_laundry_notification_token is null
    or (last_laundry_notification_token >= 0 and last_laundry_notification_token <= 999999)
  );

alter table public.push_subscriptions
  drop constraint if exists push_subscriptions_laundry_token_check;
alter table public.push_subscriptions
  add constraint push_subscriptions_laundry_token_check
  check (
    laundry_token is null
    or (laundry_token >= 0 and laundry_token <= 999999)
  );
