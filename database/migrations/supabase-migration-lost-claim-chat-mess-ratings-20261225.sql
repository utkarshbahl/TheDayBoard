-- Lost & Found claim chat + Mess dish ratings (v403).
-- Claim chat: a signed-in claimant messages the listing owner in-app;
-- only the two parties can read a claim or its messages (RLS), writes
-- go through RPCs only. Owner accepts/closes, or marks the listing
-- resolved (status 'resolved' unlists it and resolves watches via the
-- existing trigger). Lifetime counters never decrement.
-- Mess ratings: one rating per person per dish per IST day, changeable
-- the same day; averages are public, own rows are private (RLS).

insert into public.site_settings (key, value) values
  ('lost_found_claims_enabled', 'true'),
  ('mess_dish_ratings_enabled', 'true')
on conflict (key) do nothing;

-- Link listings to their poster where known: new column, backfilled
-- when the contact matches a profile email; new posts set it when the
-- poster is signed in. Signed-out posts stay unlinked (no claim chat).
alter table public.lost_found_items
  add column if not exists owner_id uuid;
update public.lost_found_items i
   set owner_id = p.id
  from public.user_profiles p
 where i.owner_id is null
   and lower(trim(i.contact)) = lower(trim(p.email));
alter table public.lost_found_items
  drop constraint if exists lost_found_items_status_check;
alter table public.lost_found_items
  add constraint lost_found_items_status_check
  check (status in ('pending', 'approved', 'rejected', 'resolved'));
drop policy if exists "Anyone can submit pending lost found posts" on public.lost_found_items;
create policy "Anyone can submit pending lost found posts" on public.lost_found_items
  for insert to anon, authenticated
  with check (status = 'pending' and reviewed_at is null
              and (owner_id is null or owner_id = (select auth.uid())));

create table if not exists public.lost_found_claims (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.lost_found_items (id) on delete set null,
  item_title text not null check (char_length(item_title) between 1 and 90),
  owner_id uuid not null,
  claimant_id uuid not null check (claimant_id <> owner_id),
  status text not null default 'open'
    check (status in ('open', 'accepted', 'closed', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lost_found_claims_one_open_per_pair
  on public.lost_found_claims (item_id, claimant_id)
  where item_id is not null and status in ('open', 'accepted');
create index if not exists lost_found_claims_party_idx
  on public.lost_found_claims (owner_id, claimant_id, created_at desc);

create table if not exists public.lost_found_claim_messages (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.lost_found_claims (id) on delete cascade,
  sender_id uuid not null,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists lost_found_claim_messages_claim_idx
  on public.lost_found_claim_messages (claim_id, created_at);

alter table public.lost_found_claims enable row level security;
alter table public.lost_found_claim_messages enable row level security;
revoke all on public.lost_found_claims, public.lost_found_claim_messages from public, anon, authenticated;
grant select on public.lost_found_claims, public.lost_found_claim_messages to authenticated;
drop policy if exists "Claim parties view claims" on public.lost_found_claims;
create policy "Claim parties view claims" on public.lost_found_claims
  for select to authenticated
  using ((select auth.uid()) in (owner_id, claimant_id));
drop policy if exists "Claim parties view messages" on public.lost_found_claim_messages;
create policy "Claim parties view messages" on public.lost_found_claim_messages
  for select to authenticated
  using (exists (select 1 from public.lost_found_claims c
                 where c.id = claim_id
                   and (select auth.uid()) in (c.owner_id, c.claimant_id)));

create table if not exists public.lost_found_claim_daily (
  day date primary key,
  claims bigint not null default 0 check (claims >= 0)
);
alter table public.lost_found_claim_daily enable row level security;

create or replace function public.start_lost_found_claim(p_item_id uuid, p_message text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := (select auth.uid());
  item public.lost_found_items%rowtype;
  claim public.lost_found_claims%rowtype;
  body text := trim(coalesce(p_message, ''));
begin
  if me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_claims_enabled' and value = 'false') then
    raise exception 'Claim chat is off';
  end if;
  if char_length(body) not between 1 and 1000 then raise exception 'Message required'; end if;
  select * into item from public.lost_found_items
   where id = p_item_id and status = 'approved';
  if not found or item.owner_id is null then raise exception 'Listing owner not linked'; end if;
  if item.owner_id = me then raise exception 'This is your listing'; end if;
  select * into claim from public.lost_found_claims
   where item_id = p_item_id and claimant_id = me
     and status in ('open', 'accepted');
  if not found then
    insert into public.lost_found_claims (item_id, item_title, owner_id, claimant_id)
    values (p_item_id, item.title, item.owner_id, me)
    returning * into claim;
    insert into public.lost_found_claim_daily (day, claims)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set claims = public.lost_found_claim_daily.claims + 1;
    perform public.bump_lifetime_stat('lost_found_claims');
  end if;
  insert into public.lost_found_claim_messages (claim_id, sender_id, body)
  values (claim.id, me, body);
  perform public.bump_lifetime_stat('lost_found_claim_messages');
  update public.lost_found_claims set updated_at = now() where id = claim.id;
  return jsonb_build_object('claimId', claim.id, 'status', claim.status);
end $$;

create or replace function public.send_lost_found_claim_message(p_claim_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := (select auth.uid());
  claim public.lost_found_claims%rowtype;
  body text := trim(coalesce(p_body, ''));
begin
  if me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'lost_found_claims_enabled' and value = 'false') then
    raise exception 'Claim chat is off';
  end if;
  if char_length(body) not between 1 and 1000 then raise exception 'Message required'; end if;
  select * into claim from public.lost_found_claims where id = p_claim_id;
  if not found or me not in (claim.owner_id, claim.claimant_id) then
    raise exception 'Claim not found';
  end if;
  if claim.status not in ('open', 'accepted') then raise exception 'Claim is closed'; end if;
  insert into public.lost_found_claim_messages (claim_id, sender_id, body)
  values (p_claim_id, me, body);
  perform public.bump_lifetime_stat('lost_found_claim_messages');
  update public.lost_found_claims set updated_at = now() where id = p_claim_id;
  return jsonb_build_object('ok', true);
end $$;

-- Owner: accept / close / resolve (resolve unlists the listing).
-- Claimant: close (withdraw). Counters only move forward.
create or replace function public.respond_lost_found_claim(p_claim_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := (select auth.uid());
  claim public.lost_found_claims%rowtype;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select * into claim from public.lost_found_claims where id = p_claim_id;
  if not found or me not in (claim.owner_id, claim.claimant_id) then
    raise exception 'Claim not found';
  end if;
  if p_action = 'accept' and me = claim.owner_id and claim.status = 'open' then
    update public.lost_found_claims set status = 'accepted', updated_at = now()
     where id = p_claim_id;
    perform public.bump_lifetime_stat('lost_found_claims_accepted');
  elsif p_action = 'close' and claim.status in ('open', 'accepted') then
    update public.lost_found_claims set status = 'closed', updated_at = now()
     where id = p_claim_id;
  elsif p_action = 'resolve' and me = claim.owner_id
        and claim.status in ('open', 'accepted') then
    update public.lost_found_claims set status = 'resolved', updated_at = now()
     where id = p_claim_id;
    update public.lost_found_items set status = 'resolved'
     where id = claim.item_id and status = 'approved';
    update public.lost_found_claims set status = 'closed', updated_at = now()
     where item_id = claim.item_id and id <> p_claim_id
       and status in ('open', 'accepted');
    perform public.bump_lifetime_stat('lost_found_claims_resolved');
  else
    raise exception 'That action is not available';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_lost_found_claim_stats()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundClaimsTotal', public.lifetime_stat('lost_found_claims'),
    'lostFoundClaimsToday', coalesce((select claims from public.lost_found_claim_daily
      where day = (now() at time zone 'Asia/Kolkata')::date), 0),
    'lostFoundClaimsOpen', (select count(*) from public.lost_found_claims
      where status in ('open', 'accepted')),
    'lostFoundClaimMessagesTotal', public.lifetime_stat('lost_found_claim_messages'),
    'lostFoundClaimsAccepted', public.lifetime_stat('lost_found_claims_accepted'),
    'lostFoundClaimsResolved', public.lifetime_stat('lost_found_claims_resolved'));
end $$;

-- Mess dish ratings.
create table if not exists public.mess_dish_ratings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  rating_date date not null,
  meal text not null check (meal in ('Breakfast', 'Lunch', 'Snacks', 'Dinner')),
  dish text not null check (char_length(dish) between 1 and 120),
  dish_key text not null,
  stars int not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, rating_date, meal, dish_key)
);
create index if not exists mess_dish_ratings_day_idx
  on public.mess_dish_ratings (rating_date, meal, dish_key);
alter table public.mess_dish_ratings enable row level security;
revoke all on public.mess_dish_ratings from public, anon, authenticated;
grant select on public.mess_dish_ratings to authenticated;
drop policy if exists "Users view own dish ratings" on public.mess_dish_ratings;
create policy "Users view own dish ratings" on public.mess_dish_ratings
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.count_mess_dish_rating()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.bump_lifetime_stat('mess_dish_ratings');
  return new;
end $$;
drop trigger if exists mess_dish_ratings_count on public.mess_dish_ratings;
create trigger mess_dish_ratings_count
  after insert on public.mess_dish_ratings
  for each row execute function public.count_mess_dish_rating();

create or replace function public.rate_mess_dish(p_meal text, p_dish text, p_stars int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := (select auth.uid());
  dish text := trim(coalesce(p_dish, ''));
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'mess_dish_ratings_enabled' and value = 'false') then
    raise exception 'Dish ratings are off';
  end if;
  if p_meal not in ('Breakfast', 'Lunch', 'Snacks', 'Dinner')
     or char_length(dish) not between 1 and 120
     or p_stars not between 1 and 5 then
    raise exception 'Invalid rating';
  end if;
  insert into public.mess_dish_ratings
    (user_id, rating_date, meal, dish, dish_key, stars)
  values (me, today, p_meal, dish, lower(dish), p_stars)
  on conflict (user_id, rating_date, meal, dish_key)
  do update set stars = excluded.stars, dish = excluded.dish, updated_at = now();
  return public.mess_dish_ratings_today();
end $$;

-- Today's aggregates for everyone + caller's own stars when signed in.
create or replace function public.mess_dish_ratings_today()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := (select auth.uid());
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'meal', g.meal, 'dishKey', g.dish_key,
      'average', g.average, 'count', g.n, 'mine', g.mine))
    from (select meal, dish_key,
            round(avg(stars)::numeric, 1) as average, count(*) as n,
            max(stars) filter (where user_id = me) as mine
          from public.mess_dish_ratings where rating_date = today
          group by meal, dish_key) g), '[]'::jsonb);
end $$;

create or replace function public.admin_mess_dish_rating_stats()
returns jsonb language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messDishRatingsTotal', public.lifetime_stat('mess_dish_ratings'),
    'messDishRatingsToday', (select count(*) from public.mess_dish_ratings
      where rating_date = today),
    'messDishesRatedToday', (select count(distinct (meal, dish_key))
      from public.mess_dish_ratings where rating_date = today),
    'messDishRatingAverageToday', coalesce((select round(avg(stars)::numeric, 1)
      from public.mess_dish_ratings where rating_date = today), 0));
end $$;

revoke all on function public.start_lost_found_claim(uuid, text),
  public.send_lost_found_claim_message(uuid, text),
  public.respond_lost_found_claim(uuid, text),
  public.admin_lost_found_claim_stats(),
  public.rate_mess_dish(text, text, int),
  public.admin_mess_dish_rating_stats() from public, anon;
grant execute on function public.start_lost_found_claim(uuid, text),
  public.send_lost_found_claim_message(uuid, text),
  public.respond_lost_found_claim(uuid, text),
  public.admin_lost_found_claim_stats(),
  public.rate_mess_dish(text, text, int),
  public.admin_mess_dish_rating_stats() to authenticated;
revoke all on function public.mess_dish_ratings_today() from public;
grant execute on function public.mess_dish_ratings_today() to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['lost_found_claims', 'lost_found_claim_messages']
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime'
                         and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
