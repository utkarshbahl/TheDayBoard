-- Jam lyrics Roman letters / plain text (v422 BIG) + Mess favourite
-- dishes (v422 SMALL). LRCLIB carries no translation, so Roman-letter
-- transliteration happens on the device; the record RPC here is
-- count-only (view kind, never the song or lyrics). Favourite dishes
-- are a private own-only list: no ratings, no public counts.

insert into public.site_settings (key, value) values
  ('jam_lyrics_translate_enabled', 'true'),
  ('mess_favourites_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_lyrics_translate_daily (
  day date primary key,
  roman_uses bigint not null default 0 check (roman_uses >= 0),
  plain_uses bigint not null default 0 check (plain_uses >= 0)
);
alter table public.jam_lyrics_translate_daily enable row level security;
revoke all on public.jam_lyrics_translate_daily
  from public, anon, authenticated;

create table if not exists public.mess_favourite_dishes (
  user_id uuid not null references auth.users(id) on delete cascade,
  dish text not null check (char_length(dish) between 2 and 60),
  dish_key text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, dish_key)
);
alter table public.mess_favourite_dishes enable row level security;
revoke all on public.mess_favourite_dishes
  from public, anon, authenticated;

create table if not exists public.mess_favourite_daily (
  day date primary key,
  adds bigint not null default 0 check (adds >= 0)
);
alter table public.mess_favourite_daily enable row level security;
revoke all on public.mess_favourite_daily
  from public, anon, authenticated;

create or replace function public.record_jam_lyrics_translate_use(
  p_mode text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if p_mode not in ('roman', 'plain') then
    raise exception 'Unknown lyrics view';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_lyrics_translate_enabled'
               and value = 'false') then
    raise exception 'Lyrics Roman/plain view is currently turned off';
  end if;
  insert into public.jam_lyrics_translate_daily
    (day, roman_uses, plain_uses)
  values ((now() at time zone 'Asia/Kolkata')::date,
          case when p_mode = 'roman' then 1 else 0 end,
          case when p_mode = 'plain' then 1 else 0 end)
  on conflict (day) do update set
    roman_uses = public.jam_lyrics_translate_daily.roman_uses
      + case when p_mode = 'roman' then 1 else 0 end,
    plain_uses = public.jam_lyrics_translate_daily.plain_uses
      + case when p_mode = 'plain' then 1 else 0 end;
  perform public.bump_lifetime_stat(
    case when p_mode = 'roman' then 'jam_lyrics_roman_uses'
         else 'jam_lyrics_plain_uses' end);
end;
$$;
revoke all on function public.record_jam_lyrics_translate_use(text)
  from public;
grant execute on function public.record_jam_lyrics_translate_use(text)
  to anon, authenticated;

create or replace function public.admin_jam_lyrics_translate_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lyricsRomanUses', public.lifetime_stat('jam_lyrics_roman_uses'),
    'lyricsRomanUsesToday', coalesce((select roman_uses
      from public.jam_lyrics_translate_daily where day = ist_today), 0),
    'lyricsPlainUses', public.lifetime_stat('jam_lyrics_plain_uses'),
    'lyricsPlainUsesToday', coalesce((select plain_uses
      from public.jam_lyrics_translate_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_jam_lyrics_translate_stats()
  from public, anon;
grant execute on function public.admin_jam_lyrics_translate_stats()
  to authenticated;

create or replace function public.my_mess_favourite_dishes()
returns table (dish text) language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return query
    select f.dish from public.mess_favourite_dishes f
     where f.user_id = v_me
     order by lower(f.dish);
end;
$$;
revoke all on function public.my_mess_favourite_dishes()
  from public, anon;
grant execute on function public.my_mess_favourite_dishes()
  to authenticated;

create or replace function public.add_mess_favourite_dish(p_dish text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_dish text := regexp_replace(trim(coalesce(p_dish, '')), '\s+', ' ', 'g');
  v_key text := lower(v_dish);
  v_existing text;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'mess_favourites_enabled'
               and value = 'false') then
    raise exception 'Favourite dishes are currently turned off';
  end if;
  if char_length(v_dish) < 2 then
    raise exception 'Enter a dish name';
  end if;
  if char_length(v_dish) > 60 then
    raise exception 'That dish name is too long';
  end if;
  select dish into v_existing from public.mess_favourite_dishes
   where user_id = v_me and dish_key = v_key;
  if v_existing is not null then
    return jsonb_build_object('dish', v_existing, 'already', true);
  end if;
  if (select count(*) from public.mess_favourite_dishes
      where user_id = v_me) >= 30 then
    raise exception 'Your favourites list is full — remove one first';
  end if;
  insert into public.mess_favourite_dishes (user_id, dish, dish_key)
  values (v_me, v_dish, v_key);
  insert into public.mess_favourite_daily (day, adds)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set adds = public.mess_favourite_daily.adds + 1;
  perform public.bump_lifetime_stat('mess_favourite_adds');
  return jsonb_build_object('dish', v_dish, 'already', false);
end;
$$;
revoke all on function public.add_mess_favourite_dish(text)
  from public, anon;
grant execute on function public.add_mess_favourite_dish(text)
  to authenticated;

-- Removing stays allowed even when the feature is turned off, so a
-- saved list can always be cleared by its owner.
create or replace function public.remove_mess_favourite_dish(p_dish text)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.mess_favourite_dishes
   where user_id = v_me
     and dish_key = lower(regexp_replace(
       trim(coalesce(p_dish, '')), '\s+', ' ', 'g'));
end;
$$;
revoke all on function public.remove_mess_favourite_dish(text)
  from public, anon;
grant execute on function public.remove_mess_favourite_dish(text)
  to authenticated;

create or replace function public.admin_mess_favourite_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messFavouritePeople', (select count(distinct user_id)
      from public.mess_favourite_dishes),
    'messFavouriteDishes', (select count(*)
      from public.mess_favourite_dishes),
    'messFavouriteAdds', public.lifetime_stat('mess_favourite_adds'),
    'messFavouriteAddsToday', coalesce((select adds
      from public.mess_favourite_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_mess_favourite_stats()
  from public, anon;
grant execute on function public.admin_mess_favourite_stats()
  to authenticated;

notify pgrst, 'reload schema';
