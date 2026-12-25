-- Remove Mess dish ratings (v403, dropped as a gimmick) + Laundry
-- token history (v404). Ratings objects/setting dropped completely;
-- the historical v403 migration file stays in the repo.
drop function if exists public.rate_mess_dish(text, text, int);
drop function if exists public.mess_dish_ratings_today();
drop function if exists public.admin_mess_dish_rating_stats();
drop table if exists public.mess_dish_ratings;
drop function if exists public.count_mess_dish_rating();
delete from public.site_settings where key = 'mess_dish_ratings_enabled';
delete from public.lifetime_stat_counters where stat_key = 'mess_dish_ratings';

insert into public.site_settings (key, value) values
  ('laundry_token_history_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.laundry_token_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  token int not null check (token between 0 and 99999),
  recorded_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  recorded_at timestamptz not null default now(),
  unique (user_id, token, recorded_date)
);
create index if not exists laundry_token_history_user_idx
  on public.laundry_token_history (user_id, recorded_at desc);
alter table public.laundry_token_history enable row level security;
revoke all on public.laundry_token_history from public, anon, authenticated;
grant select on public.laundry_token_history to authenticated;
drop policy if exists "Users view own laundry token history" on public.laundry_token_history;
create policy "Users view own laundry token history" on public.laundry_token_history
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.record_laundry_token(p_token int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid()); inserted int;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_token_history_enabled' and value = 'false') then
    raise exception 'Token history is off';
  end if;
  if p_token is null or p_token not between 0 and 99999 then
    raise exception 'Invalid token';
  end if;
  insert into public.laundry_token_history (user_id, token)
  values (me, p_token) on conflict do nothing;
  get diagnostics inserted = row_count;
  if inserted > 0 then perform public.bump_lifetime_stat('laundry_tokens_recorded'); end if;
  return jsonb_build_object('ok', true, 'recorded', inserted > 0);
end $$;

create or replace function public.admin_laundry_token_history_stats()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryTokensRecordedTotal', public.lifetime_stat('laundry_tokens_recorded'),
    'laundryTokensRecordedToday', (select count(*) from public.laundry_token_history
      where recorded_date = (now() at time zone 'Asia/Kolkata')::date),
    'laundryTokenHistoryUsers', (select count(distinct user_id)
      from public.laundry_token_history));
end $$;

revoke all on function public.record_laundry_token(int),
  public.admin_laundry_token_history_stats() from public, anon;
grant execute on function public.record_laundry_token(int),
  public.admin_laundry_token_history_stats() to authenticated;
notify pgrst, 'reload schema';
