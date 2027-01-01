-- Phase 3-5 (2027-01-01): opt-in alerts, mess ratings, bus reports.
-- NOT RUN ON PROD. Review, then apply manually. RLS on every table;
-- users only ever touch their own rows. No public counts are exposed.
create table if not exists public.alert_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  bus_enabled boolean not null default false,
  mess_enabled boolean not null default false,
  dates_enabled boolean not null default false,
  lead_minutes int not null default 15 check (lead_minutes in (5, 10, 15, 30, 60)),
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  updated_at timestamptz not null default now()
);
create table if not exists public.alert_deliveries (
  dedupe_key text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('bus', 'mess', 'dates')),
  sent_at timestamptz not null default now()
);
create table if not exists public.mess_meal_ratings (
  user_id uuid not null references auth.users (id) on delete cascade,
  meal_date date not null,
  meal text not null check (char_length(meal) between 1 and 40),
  stars int not null check (stars between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (user_id, meal_date, meal)
);
create table if not exists public.bus_reports (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('late', 'missed', 'crowded', 'wrong-time')),
  from_stop text not null check (char_length(from_stop) between 1 and 80),
  to_stop text not null check (char_length(to_stop) between 1 and 80),
  departure_time text not null check (departure_time ~ '^[0-9]{2}:[0-9]{2}$'),
  note text not null default '' check (char_length(note) <= 280),
  created_at timestamptz not null default now()
);
alter table public.alert_preferences enable row level security;
alter table public.alert_deliveries enable row level security;
alter table public.mess_meal_ratings enable row level security;
alter table public.bus_reports enable row level security;
-- Own-row policies (service role bypasses RLS for the cron sender).
create policy alert_preferences_own on public.alert_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy alert_deliveries_own_read on public.alert_deliveries
  for select using (auth.uid() = user_id);
create policy mess_meal_ratings_own on public.mess_meal_ratings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy bus_reports_own on public.bus_reports
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists bus_reports_created_idx on public.bus_reports (created_at desc);
create index if not exists alert_deliveries_sent_idx on public.alert_deliveries (sent_at);
