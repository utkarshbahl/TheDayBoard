-- Admin push-subscription list/reset via Supabase RPC.
-- These used to go through the Vercel-only /api/push route, so on any
-- other host (Cloudflare) the request 404'd and Admin showed
-- "Could not load push subscriptions." Listing and resetting need no
-- server secrets, so they belong in admin-checked RPCs that work from
-- whichever host served the page. Sending (broadcast/laundry/message)
-- still needs the VAPID private key and stays in api/push.js.

create or replace function public.admin_list_push_subscriptions()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

  with grouped as (
    select
      s.user_id,
      count(*)::integer as devices,
      count(*) filter (where s.laundry_token is not null)::integer as laundry_watchers,
      max(s.created_at) as last_subscribed_at
    from public.push_subscriptions as s
    group by s.user_id
  ),
  people as (
    select jsonb_build_object(
      'userId', g.user_id,
      'name', case
        when g.user_id is null then 'Unlinked device'
        else coalesce(
          nullif(trim(p.display_name), ''),
          nullif(trim(p.username), ''),
          nullif(trim(p.email), ''),
          'Signed-in user'
        )
      end,
      'email', coalesce(p.email, ''),
      'username', coalesce(p.username, ''),
      'devices', g.devices,
      'laundryWatchers', g.laundry_watchers,
      'lastSubscribedAt', g.last_subscribed_at
    ) as person,
    g.last_subscribed_at
    from grouped as g
    left join public.user_profiles as p
      on p.id = g.user_id
  )
  select jsonb_build_object(
    'ok', true,
    'totalDevices', (select count(*) from public.push_subscriptions),
    'stats', jsonb_build_object(
      'linkedDevices', (select count(*) from public.push_subscriptions where user_id is not null),
      'anonymousDevices', (select count(*) from public.push_subscriptions where user_id is null),
      'laundryWatchers', (select count(*) from public.push_subscriptions where laundry_token is not null)
    ),
    'people', coalesce(
      (select jsonb_agg(person order by last_subscribed_at) from people),
      '[]'::jsonb
    )
  )
  into result;

  return result;
end;
$$;

revoke all on function public.admin_list_push_subscriptions() from public;
grant execute on function public.admin_list_push_subscriptions() to authenticated;

create or replace function public.admin_reset_push_subscriptions()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_count integer;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

  delete from public.push_subscriptions;
  get diagnostics removed_count = row_count;

  return jsonb_build_object('ok', true, 'removed', removed_count);
end;
$$;

revoke all on function public.admin_reset_push_subscriptions() from public;
grant execute on function public.admin_reset_push_subscriptions() to authenticated;
