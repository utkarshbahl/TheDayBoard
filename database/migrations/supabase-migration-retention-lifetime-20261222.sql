-- Operational retention cleanup + lifetime totals.
-- Old operational DETAIL may be deleted monthly, but aggregate
-- lifetime/daily counters are maintained by triggers, backfilled from
-- existing detail, and never deleted. Admin totals therefore never
-- drop when detail rows are cleaned. This cleanup never deletes user
-- messages, accounts or profiles.

insert into public.site_settings (key, value) values
  ('operational_retention_enabled', 'true'),
  ('operational_retention_days', '90'),
  ('google_one_tap_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.lifetime_stat_counters (
  stat_key text primary key,
  total bigint not null default 0 check (total >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.daily_stat_counters (
  day date not null,
  stat_key text not null,
  total bigint not null default 0 check (total >= 0),
  primary key (day, stat_key)
);
create table if not exists public.lifetime_visitors (
  visitor_id uuid primary key,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create table if not exists public.daily_visitors (
  day date not null,
  visitor_id uuid not null,
  primary key (day, visitor_id)
);
create table if not exists public.lifetime_page_views (
  page_path text primary key,
  views bigint not null default 0 check (views >= 0)
);
create table if not exists public.daily_page_views (
  day date not null,
  page_path text not null,
  views bigint not null default 0 check (views >= 0),
  primary key (day, page_path)
);
create table if not exists public.jam_track_totals (
  track_url text primary key,
  track_title text,
  plays bigint not null default 0 check (plays >= 0)
);
create table if not exists public.jam_host_totals (
  host_name text primary key,
  rooms bigint not null default 0 check (rooms >= 0)
);
create table if not exists public.game_player_totals (
  user_id uuid not null,
  game text not null,
  plays bigint not null default 0 check (plays >= 0),
  wins bigint not null default 0 check (wins >= 0),
  min_score numeric,
  max_score numeric,
  last_played_at timestamptz not null default now(),
  primary key (user_id, game)
);
create table if not exists public.retention_cleanup_runs (
  id bigint generated always as identity primary key,
  trigger text not null check (trigger in ('scheduled', 'manual', 'skipped')),
  status text not null default 'running' check (status in ('running', 'completed', 'failed', 'skipped')),
  retention_days integer not null,
  rows_cleaned bigint not null default 0 check (rows_cleaned >= 0),
  details jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create table if not exists public.signin_stats (
  method text not null check (method in ('one_tap', 'oauth')),
  event text not null check (event in ('shown', 'started', 'success')),
  total bigint not null default 0 check (total >= 0),
  last_at timestamptz,
  primary key (method, event)
);

alter table public.lifetime_stat_counters enable row level security;
alter table public.daily_stat_counters enable row level security;
alter table public.lifetime_visitors enable row level security;
alter table public.daily_visitors enable row level security;
alter table public.lifetime_page_views enable row level security;
alter table public.daily_page_views enable row level security;
alter table public.jam_track_totals enable row level security;
alter table public.jam_host_totals enable row level security;
alter table public.game_player_totals enable row level security;
alter table public.retention_cleanup_runs enable row level security;
alter table public.signin_stats enable row level security;
-- No direct policies: definer functions/triggers are the only route.

create or replace function public.bump_lifetime_stat(p_key text, p_delta bigint default 1)
returns void language sql security definer set search_path = '' as $$
  insert into public.lifetime_stat_counters (stat_key, total)
  values (p_key, greatest(p_delta, 0))
  on conflict (stat_key) do update
    set total = public.lifetime_stat_counters.total + greatest(p_delta, 0),
        updated_at = now()
$$;
create or replace function public.set_lifetime_stat_max(p_key text, p_value bigint)
returns void language sql security definer set search_path = '' as $$
  insert into public.lifetime_stat_counters (stat_key, total)
  values (p_key, greatest(p_value, 0))
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, greatest(p_value, 0)),
        updated_at = now()
$$;
create or replace function public.bump_daily_stat(p_key text, p_at timestamptz default now(), p_delta bigint default 1)
returns void language sql security definer set search_path = '' as $$
  insert into public.daily_stat_counters (day, stat_key, total)
  values ((p_at at time zone 'Asia/Kolkata')::date, p_key, greatest(p_delta, 0))
  on conflict (day, stat_key) do update
    set total = public.daily_stat_counters.total + greatest(p_delta, 0)
$$;
create or replace function public.lifetime_stat(p_key text)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select total from public.lifetime_stat_counters where stat_key = p_key), 0)
$$;
create or replace function public.daily_stat(p_key text, p_day date default (now() at time zone 'Asia/Kolkata')::date)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select total from public.daily_stat_counters where stat_key = p_key and day = p_day), 0)
$$;
revoke all on function public.bump_lifetime_stat(text, bigint) from public, anon, authenticated;
revoke all on function public.set_lifetime_stat_max(text, bigint) from public, anon, authenticated;
revoke all on function public.bump_daily_stat(text, timestamptz, bigint) from public, anon, authenticated;
revoke all on function public.lifetime_stat(text) from public, anon, authenticated;
revoke all on function public.daily_stat(text, date) from public, anon, authenticated;

-- Trigger functions -------------------------------------------------
create or replace function public.lifetime_page_view_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ist_day date := (new.created_at at time zone 'Asia/Kolkata')::date;
begin
  perform public.bump_lifetime_stat('page_views');
  perform public.bump_daily_stat('page_views', new.created_at);
  insert into public.lifetime_page_views (page_path, views) values (new.page_path, 1)
  on conflict (page_path) do update set views = public.lifetime_page_views.views + 1;
  insert into public.daily_page_views (day, page_path, views) values (ist_day, new.page_path, 1)
  on conflict (day, page_path) do update set views = public.daily_page_views.views + 1;
  if new.visitor_id is not null then
    insert into public.lifetime_visitors (visitor_id, first_seen_at, last_seen_at)
    values (new.visitor_id, new.created_at, new.created_at)
    on conflict (visitor_id) do update
      set first_seen_at = least(public.lifetime_visitors.first_seen_at, excluded.first_seen_at),
          last_seen_at = greatest(public.lifetime_visitors.last_seen_at, excluded.last_seen_at);
    insert into public.daily_visitors (day, visitor_id) values (ist_day, new.visitor_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

create or replace function public.lifetime_simple_insert_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  key text := tg_argv[0];
  at timestamptz := now();
begin
  if tg_table_name = 'user_access_logs' then at := new.created_at;
  elsif tg_table_name = 'user_profiles' then at := coalesce(new.created_at, now());
  elsif tg_table_name = 'direct_conversations' then at := new.created_at;
  elsif tg_table_name = 'direct_messages' then at := new.created_at;
  elsif tg_table_name = 'push_subscriptions' then at := coalesce(new.created_at, now());
  elsif tg_table_name = 'lost_found_items' then at := new.created_at;
  elsif tg_table_name = 'split_shared_expenses' then at := new.created_at;
  elsif tg_table_name = 'split_shared_settlements' then at := new.created_at;
  elsif tg_table_name = 'bus_live_shares' then at := coalesce(new.updated_at, now());
  elsif tg_table_name = 'user_presence_sessions' then at := coalesce(new.last_seen_at, now());
  end if;
  perform public.bump_lifetime_stat(key);
  perform public.bump_daily_stat(key, at);
  return new;
end $$;

create or replace function public.lifetime_direct_call_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.bump_lifetime_stat('calls');
    perform public.bump_lifetime_stat('calls_' || new.kind);
    perform public.bump_daily_stat('calls', new.created_at);
    return new;
  end if;
  if old.answered_at is null and new.answered_at is not null then
    perform public.bump_lifetime_stat('calls_answered');
  end if;
  if old.status not in ('declined', 'cancelled', 'missed', 'ended', 'failed')
     and new.status in ('declined', 'cancelled', 'missed', 'ended', 'failed') then
    perform public.bump_lifetime_stat('call_logs');
    if new.status in ('missed', 'declined', 'cancelled') then
      perform public.bump_lifetime_stat('calls_missed_or_declined');
    end if;
    if new.answered_at is not null and new.ended_at is not null then
      perform public.bump_lifetime_stat('call_duration_seconds',
        greatest(0, round(extract(epoch from (new.ended_at - new.answered_at)))::bigint));
      perform public.bump_lifetime_stat('call_duration_count');
    end if;
  end if;
  return new;
end $$;

create or replace function public.lifetime_group_call_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.bump_lifetime_stat('group_calls');
    perform public.bump_lifetime_stat('group_calls_' || new.kind);
    perform public.bump_daily_stat('group_calls', new.created_at);
    perform public.bump_lifetime_stat('group_participants', new.participant_peak);
    perform public.set_lifetime_stat_max('group_max_participants', new.participant_peak);
    return new;
  end if;
  if new.participant_peak > old.participant_peak then
    perform public.bump_lifetime_stat('group_participants', new.participant_peak - old.participant_peak);
    perform public.set_lifetime_stat_max('group_max_participants', new.participant_peak);
  end if;
  if old.status not in ('cancelled', 'ended', 'failed')
     and new.status in ('cancelled', 'ended', 'failed')
     and new.started_at is not null and new.ended_at is not null then
    perform public.bump_lifetime_stat('group_call_duration_seconds',
      greatest(0, round(extract(epoch from (new.ended_at - new.started_at)))::bigint));
    perform public.bump_lifetime_stat('group_call_duration_count');
  end if;
  return new;
end $$;

create or replace function public.lifetime_group_participant_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and old.status not in ('declined', 'missed', 'left', 'failed')
     and new.status in ('declined', 'missed', 'left', 'failed') then
    perform public.bump_lifetime_stat('call_logs');
  end if;
  return new;
end $$;

create or replace function public.lifetime_call_signal_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'feature' and new.payload ->> 'feature' = 'screen_share' then
    if tg_table_name = 'direct_call_signals' then
      if (select count(*) from public.direct_call_signals
          where call_id = new.call_id and kind = 'feature'
            and payload ->> 'feature' = 'screen_share') = 1 then
        perform public.bump_lifetime_stat('screen_shares');
      end if;
    elsif (select count(*) from public.group_call_signals
           where group_call_id = new.group_call_id and kind = 'feature'
             and payload ->> 'feature' = 'screen_share') = 1 then
      perform public.bump_lifetime_stat('screen_shares');
    end if;
  end if;
  return new;
end $$;

create or replace function public.lifetime_jam_event_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare key text;
begin
  key := case new.event_type
    when 'room_created' then 'jam_rooms'
    when 'listener_joined' then 'jam_joins'
    when 'track_queued' then 'jam_tracks_queued'
    when 'track_played' then 'jam_tracks_played'
    when 'chat_message' then 'jam_chat_messages'
    when 'skip_vote' then 'jam_skip_votes'
    when 'host_transferred' then 'jam_host_transfers'
    else null end;
  if key is not null then
    perform public.bump_lifetime_stat(key);
    perform public.bump_daily_stat(key, new.created_at);
  end if;
  if new.event_type = 'listener_joined' and new.value is not null then
    perform public.set_lifetime_stat_max('jam_listeners_peak', new.value);
  end if;
  if new.event_type in ('track_queued', 'track_played') and new.track_url is not null then
    insert into public.jam_track_totals (track_url, track_title, plays)
    values (new.track_url, new.track_title, 1)
    on conflict (track_url) do update
      set plays = public.jam_track_totals.plays + 1,
          track_title = coalesce(excluded.track_title, public.jam_track_totals.track_title);
  end if;
  if new.event_type = 'room_created' and new.host_name is not null then
    insert into public.jam_host_totals (host_name, rooms) values (new.host_name, 1)
    on conflict (host_name) do update set rooms = public.jam_host_totals.rooms + 1;
  end if;
  return new;
end $$;

create or replace function public.lifetime_game_event_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.bump_lifetime_stat('games');
  perform public.bump_lifetime_stat('games:' || new.game);
  perform public.bump_daily_stat('games', new.created_at);
  perform public.bump_daily_stat('games:' || new.game, new.created_at);
  insert into public.game_player_totals
    (user_id, game, plays, wins, min_score, max_score, last_played_at)
  values (new.user_id, new.game, 1, case when new.won then 1 else 0 end,
          new.score, new.score, new.created_at)
  on conflict (user_id, game) do update set
    plays = public.game_player_totals.plays + 1,
    wins = public.game_player_totals.wins + case when new.won then 1 else 0 end,
    min_score = least(public.game_player_totals.min_score, excluded.min_score),
    max_score = greatest(public.game_player_totals.max_score, excluded.max_score),
    last_played_at = greatest(public.game_player_totals.last_played_at, excluded.last_played_at);
  return new;
end $$;

create or replace function public.lifetime_download_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare delta bigint;
begin
  delta := case when tg_op = 'INSERT' then new.downloads else new.downloads - old.downloads end;
  if delta > 0 then perform public.bump_lifetime_stat('app_downloads', delta); end if;
  return new;
end $$;

create or replace function public.lifetime_surround_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare uses_delta bigint; outputs_delta bigint;
begin
  uses_delta := case when tg_op = 'INSERT' then new.uses else new.uses - old.uses end;
  outputs_delta := case when tg_op = 'INSERT' then new.outputs_total else new.outputs_total - old.outputs_total end;
  if uses_delta > 0 then
    perform public.bump_lifetime_stat('jam_surround_uses', uses_delta);
    perform public.bump_lifetime_stat('jam_surround_' || new.mode, uses_delta);
  end if;
  if outputs_delta > 0 then
    perform public.bump_lifetime_stat('jam_surround_outputs', outputs_delta);
  end if;
  return new;
end $$;

drop trigger if exists lifetime_page_views on public.site_page_views;
create trigger lifetime_page_views after insert on public.site_page_views
for each row execute function public.lifetime_page_view_trigger();
drop trigger if exists lifetime_access_logs on public.user_access_logs;
create trigger lifetime_access_logs after insert on public.user_access_logs
for each row execute function public.lifetime_simple_insert_trigger('access_logs');
drop trigger if exists lifetime_users on public.user_profiles;
create trigger lifetime_users after insert on public.user_profiles
for each row execute function public.lifetime_simple_insert_trigger('users');
drop trigger if exists lifetime_conversations on public.direct_conversations;
create trigger lifetime_conversations after insert on public.direct_conversations
for each row execute function public.lifetime_simple_insert_trigger('conversations');
drop trigger if exists lifetime_messages on public.direct_messages;
create trigger lifetime_messages after insert on public.direct_messages
for each row execute function public.lifetime_simple_insert_trigger('messages');
drop trigger if exists lifetime_push_subscriptions on public.push_subscriptions;
create trigger lifetime_push_subscriptions after insert on public.push_subscriptions
for each row execute function public.lifetime_simple_insert_trigger('push_subscriptions');
drop trigger if exists lifetime_lost_found on public.lost_found_items;
create trigger lifetime_lost_found after insert on public.lost_found_items
for each row execute function public.lifetime_simple_insert_trigger('lost_found_items');
drop trigger if exists lifetime_split_expenses on public.split_shared_expenses;
create trigger lifetime_split_expenses after insert on public.split_shared_expenses
for each row execute function public.lifetime_simple_insert_trigger('split_expenses');
drop trigger if exists lifetime_split_settlements on public.split_shared_settlements;
create trigger lifetime_split_settlements after insert on public.split_shared_settlements
for each row execute function public.lifetime_simple_insert_trigger('split_settlements');
drop trigger if exists lifetime_bus_live on public.bus_live_shares;
create trigger lifetime_bus_live after insert on public.bus_live_shares
for each row execute function public.lifetime_simple_insert_trigger('bus_live_shares');
drop trigger if exists lifetime_presence_sessions on public.user_presence_sessions;
create trigger lifetime_presence_sessions after insert on public.user_presence_sessions
for each row execute function public.lifetime_simple_insert_trigger('presence_sessions');
drop trigger if exists lifetime_direct_calls on public.direct_calls;
create trigger lifetime_direct_calls after insert or update on public.direct_calls
for each row execute function public.lifetime_direct_call_trigger();
drop trigger if exists lifetime_group_calls on public.group_calls;
create trigger lifetime_group_calls after insert or update on public.group_calls
for each row execute function public.lifetime_group_call_trigger();
drop trigger if exists lifetime_group_participants on public.group_call_participants;
create trigger lifetime_group_participants after update on public.group_call_participants
for each row execute function public.lifetime_group_participant_trigger();
drop trigger if exists lifetime_direct_signals on public.direct_call_signals;
create trigger lifetime_direct_signals after insert on public.direct_call_signals
for each row execute function public.lifetime_call_signal_trigger();
drop trigger if exists lifetime_group_signals on public.group_call_signals;
create trigger lifetime_group_signals after insert on public.group_call_signals
for each row execute function public.lifetime_call_signal_trigger();
drop trigger if exists lifetime_jam_events on public.listening_events;
create trigger lifetime_jam_events after insert on public.listening_events
for each row execute function public.lifetime_jam_event_trigger();
drop trigger if exists lifetime_game_events on public.game_events;
create trigger lifetime_game_events after insert on public.game_events
for each row execute function public.lifetime_game_event_trigger();
drop trigger if exists lifetime_downloads on public.app_download_counts;
create trigger lifetime_downloads after insert or update on public.app_download_counts
for each row execute function public.lifetime_download_trigger();
drop trigger if exists lifetime_surround on public.jam_multi_speaker_stats;
create trigger lifetime_surround after insert or update on public.jam_multi_speaker_stats
for each row execute function public.lifetime_surround_trigger();

-- Backfill: greatest(existing counter, current detail) so rerunning
-- or cleaning detail can never lower a lifetime total.
create or replace function public.backfill_lifetime_stats()
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.lifetime_stat_counters (stat_key, total)
  select key, value from (values
    ('page_views', (select count(*) from public.site_page_views)),
    ('access_logs', (select count(*) from public.user_access_logs)),
    ('users', (select count(*) from public.user_profiles)),
    ('conversations', (select count(*) from public.direct_conversations)),
    ('messages', (select count(*) from public.direct_messages)),
    ('calls', (select count(*) from public.direct_calls)),
    ('calls_voice', (select count(*) from public.direct_calls where kind = 'voice')),
    ('calls_video', (select count(*) from public.direct_calls where kind = 'video')),
    ('calls_answered', (select count(*) from public.direct_calls where answered_at is not null)),
    ('calls_missed_or_declined', (select count(*) from public.direct_calls where status in ('missed', 'declined', 'cancelled'))),
    ('call_duration_seconds', coalesce((select round(sum(extract(epoch from (ended_at - answered_at))))::bigint from public.direct_calls where answered_at is not null and ended_at is not null), 0)),
    ('call_duration_count', (select count(*) from public.direct_calls where answered_at is not null and ended_at is not null and status in ('declined', 'cancelled', 'missed', 'ended', 'failed'))),
    ('group_calls', (select count(*) from public.group_calls)),
    ('group_calls_voice', (select count(*) from public.group_calls where kind = 'voice')),
    ('group_calls_video', (select count(*) from public.group_calls where kind = 'video')),
    ('group_participants', coalesce((select sum(participant_peak) from public.group_calls), 0)),
    ('group_max_participants', coalesce((select max(participant_peak) from public.group_calls), 0)),
    ('group_call_duration_seconds', coalesce((select round(sum(extract(epoch from (ended_at - started_at))))::bigint from public.group_calls where started_at is not null and ended_at is not null), 0)),
    ('group_call_duration_count', (select count(*) from public.group_calls where started_at is not null and ended_at is not null and status in ('cancelled', 'ended', 'failed'))),
    ('screen_shares',
      (select count(distinct call_id) from public.direct_call_signals where kind = 'feature' and payload ->> 'feature' = 'screen_share')
      + (select count(distinct group_call_id) from public.group_call_signals where kind = 'feature' and payload ->> 'feature' = 'screen_share')),
    ('call_logs',
      (select count(*) from public.direct_calls where status in ('declined', 'cancelled', 'missed', 'ended', 'failed'))
      + (select count(*) from public.group_call_participants where status in ('declined', 'missed', 'left', 'failed'))),
    ('jam_rooms', (select count(*) from public.listening_events where event_type = 'room_created')),
    ('jam_joins', (select count(*) from public.listening_events where event_type = 'listener_joined')),
    ('jam_tracks_queued', (select count(*) from public.listening_events where event_type = 'track_queued')),
    ('jam_tracks_played', (select count(*) from public.listening_events where event_type = 'track_played')),
    ('jam_chat_messages', (select count(*) from public.listening_events where event_type = 'chat_message')),
    ('jam_skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote')),
    ('jam_host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred')),
    ('jam_listeners_peak', coalesce((select max(value) from public.listening_events where event_type = 'listener_joined'), 0)),
    ('jam_surround_uses', coalesce((select sum(uses) from public.jam_multi_speaker_stats), 0)),
    ('jam_surround_file', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'file'), 0)),
    ('jam_surround_tab', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'tab'), 0)),
    ('jam_surround_outputs', coalesce((select sum(outputs_total) from public.jam_multi_speaker_stats), 0)),
    ('games', (select count(*) from public.game_events)),
    ('app_downloads', coalesce((select sum(downloads) from public.app_download_counts), 0)),
    ('push_subscriptions', (select count(*) from public.push_subscriptions)),
    ('lost_found_items', (select count(*) from public.lost_found_items)),
    ('split_expenses', (select count(*) from public.split_shared_expenses)),
    ('split_settlements', (select count(*) from public.split_shared_settlements)),
    ('bus_live_shares', (select count(*) from public.bus_live_shares)),
    ('presence_sessions', (select count(*) from public.user_presence_sessions))
  ) as seed(key, value)
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, excluded.total), updated_at = now();

  insert into public.lifetime_stat_counters (stat_key, total)
  select 'games:' || game, count(*) from public.game_events group by game
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, excluded.total), updated_at = now();

  insert into public.daily_stat_counters (day, stat_key, total)
  select "day", "key", "value" from (
    select (created_at at time zone 'Asia/Kolkata')::date as "day", 'page_views' as "key", count(*) as "value" from public.site_page_views group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'access_logs', count(*) from public.user_access_logs group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'messages', count(*) from public.direct_messages group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'calls', count(*) from public.direct_calls group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'group_calls', count(*) from public.group_calls group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'games', count(*) from public.game_events group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'jam_rooms', count(*) from public.listening_events where event_type = 'room_created' group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'games:' || game, count(*) from public.game_events group by 1, game
  ) daily
  on conflict (day, stat_key) do update
    set total = greatest(public.daily_stat_counters.total, excluded.total);

  insert into public.lifetime_visitors (visitor_id, first_seen_at, last_seen_at)
  select visitor_id, min(created_at), max(created_at)
  from public.site_page_views where visitor_id is not null group by visitor_id
  on conflict (visitor_id) do update set
    first_seen_at = least(public.lifetime_visitors.first_seen_at, excluded.first_seen_at),
    last_seen_at = greatest(public.lifetime_visitors.last_seen_at, excluded.last_seen_at);
  insert into public.daily_visitors (day, visitor_id)
  select distinct (created_at at time zone 'Asia/Kolkata')::date, visitor_id
  from public.site_page_views where visitor_id is not null
  on conflict do nothing;
  insert into public.lifetime_page_views (page_path, views)
  select page_path, count(*) from public.site_page_views group by page_path
  on conflict (page_path) do update set views = greatest(public.lifetime_page_views.views, excluded.views);
  insert into public.daily_page_views (day, page_path, views)
  select (created_at at time zone 'Asia/Kolkata')::date, page_path, count(*)
  from public.site_page_views group by 1, page_path
  on conflict (day, page_path) do update set views = greatest(public.daily_page_views.views, excluded.views);

  insert into public.jam_track_totals (track_url, track_title, plays)
  select track_url, max(track_title), count(*) from public.listening_events
  where event_type in ('track_queued', 'track_played') and track_url is not null
  group by track_url
  on conflict (track_url) do update set
    plays = greatest(public.jam_track_totals.plays, excluded.plays),
    track_title = coalesce(excluded.track_title, public.jam_track_totals.track_title);
  insert into public.jam_host_totals (host_name, rooms)
  select host_name, count(*) from public.listening_events
  where event_type = 'room_created' and host_name is not null group by host_name
  on conflict (host_name) do update set rooms = greatest(public.jam_host_totals.rooms, excluded.rooms);

  insert into public.game_player_totals
    (user_id, game, plays, wins, min_score, max_score, last_played_at)
  select user_id, game, count(*), count(*) filter (where won),
         min(score), max(score), max(created_at)
  from public.game_events group by user_id, game
  on conflict (user_id, game) do update set
    plays = greatest(public.game_player_totals.plays, excluded.plays),
    wins = greatest(public.game_player_totals.wins, excluded.wins),
    min_score = least(public.game_player_totals.min_score, excluded.min_score),
    max_score = greatest(public.game_player_totals.max_score, excluded.max_score),
    last_played_at = greatest(public.game_player_totals.last_played_at, excluded.last_played_at);
end $$;
revoke all on function public.backfill_lifetime_stats() from public, anon, authenticated;
select public.backfill_lifetime_stats();

-- Sign-in stats -----------------------------------------------------
create or replace function public.record_signin_stat(p_method text, p_event text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_method not in ('one_tap', 'oauth') or p_event not in ('shown', 'started', 'success') then
    raise exception 'Invalid sign-in stat';
  end if;
  if p_event = 'success' and auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  insert into public.signin_stats (method, event, total, last_at)
  values (p_method, p_event, 1, now())
  on conflict (method, event) do update
    set total = public.signin_stats.total + 1, last_at = now();
end $$;
revoke all on function public.record_signin_stat(text, text) from public;
grant execute on function public.record_signin_stat(text, text) to anon, authenticated;

create or replace function public.admin_signin_stats()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'one_tap_shown', coalesce((select total from public.signin_stats where method = 'one_tap' and event = 'shown'), 0),
    'one_tap_success', coalesce((select total from public.signin_stats where method = 'one_tap' and event = 'success'), 0),
    'oauth_started', coalesce((select total from public.signin_stats where method = 'oauth' and event = 'started'), 0),
    'oauth_success', coalesce((select total from public.signin_stats where method = 'oauth' and event = 'success'), 0)
  );
end $$;
revoke all on function public.admin_signin_stats() from public, anon;
grant execute on function public.admin_signin_stats() to authenticated;

-- Lifetime/Admin RPCs ------------------------------------------------
create or replace function public.admin_lifetime_stats()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  counters jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  select coalesce(jsonb_object_agg(stat_key, total), '{}'::jsonb) into counters
  from public.lifetime_stat_counters;
  counters := counters || jsonb_build_object(
    'unique_visitors', (select count(*) from public.lifetime_visitors),
    'game_players', (select count(distinct user_id) from public.game_player_totals),
    'app_downloads', greatest(public.lifetime_stat('app_downloads'),
      coalesce((select sum(downloads) from public.app_download_counts), 0)),
    'jam_surround_uses', greatest(public.lifetime_stat('jam_surround_uses'),
      coalesce((select sum(uses) from public.jam_multi_speaker_stats), 0))
  );
  return jsonb_build_object(
    'counters', counters,
    'games', jsonb_build_object(
      'total', public.lifetime_stat('games'),
      'today', public.daily_stat('games', ist_today),
      'week', coalesce((select sum(total) from public.daily_stat_counters
                         where stat_key = 'games' and day > ist_today - 7 and day <= ist_today), 0),
      'players', (select count(distinct user_id) from public.game_player_totals),
      'perGame', coalesce((
        select jsonb_object_agg(substring(stat_key from 7), total)
        from public.lifetime_stat_counters where stat_key like 'games:%'
      ), '{}'::jsonb),
      'trend7d', coalesce((
        select jsonb_agg(jsonb_build_object('day', day, 'count', coalesce(total, 0)) order by day)
        from generate_series(ist_today - 6, ist_today, interval '1 day') as day
        left join public.daily_stat_counters d
          on d.day = day::date and d.stat_key = 'games'
      ), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.admin_lifetime_stats() from public, anon;
grant execute on function public.admin_lifetime_stats() to authenticated;

create or replace function public.admin_game_player_stats()
returns table (
  user_id uuid, display_name text, username text, avatar_url text,
  game text, plays bigint, wins bigint, min_score numeric, max_score numeric,
  last_played_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    select totals.user_id, profile.display_name::text, profile.username::text,
           profile.avatar_url::text, totals.game, totals.plays, totals.wins,
           totals.min_score, totals.max_score, totals.last_played_at
    from public.game_player_totals totals
    left join public.user_profiles profile on profile.id = totals.user_id
    order by totals.last_played_at desc;
end $$;
revoke all on function public.admin_game_player_stats() from public, anon;
grant execute on function public.admin_game_player_stats() to authenticated;

create or replace function public.get_site_traffic_analytics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'today', (select count(distinct visitor_id) from public.daily_visitors where day = ist_today),
    'week', (select count(distinct visitor_id) from public.daily_visitors where day > ist_today - 7 and day <= ist_today),
    'all', (select count(*) from public.lifetime_visitors),
    'lifetimePageViews', public.lifetime_stat('page_views'),
    'breakdown', coalesce((
      select jsonb_object_agg(page_path, views) from (
        select page_path, sum(views)::bigint views from public.daily_page_views
        where day > ist_today - 7 and day <= ist_today group by page_path
      ) page_counts
    ), '{}'::jsonb),
    'lifetimeBreakdown', coalesce((
      select jsonb_object_agg(page_path, views) from public.lifetime_page_views
    ), '{}'::jsonb)
  );
end $$;
revoke all on function public.get_site_traffic_analytics() from public, anon;
grant execute on function public.get_site_traffic_analytics() to authenticated;

create or replace function public.admin_site_counts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'appDownloads', greatest(public.lifetime_stat('app_downloads'),
      coalesce((select sum(downloads) from public.app_download_counts), 0)),
    'androidDownloads', coalesce((select downloads from public.app_download_counts where platform = 'android'), 0),
    'onlineNow', (select count(*) from public.user_presence
                  where last_seen_at > now() - interval '60 seconds'
                    and (is_online or offline_at > now() - interval '5 seconds')),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'messagesToday', public.daily_stat('messages', ist_today),
    'callsToday', public.daily_stat('calls', ist_today) + public.daily_stat('group_calls', ist_today),
    'callsLive', (select count(*) from public.direct_calls where status in ('ringing', 'accepted'))
      + (select count(*) from public.group_calls where status in ('ringing', 'active')),
    'gamesPlaysToday', public.daily_stat('games', ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end $$;
revoke all on function public.admin_site_counts() from public, anon;
grant execute on function public.admin_site_counts() to authenticated;

create or replace function public.admin_direct_call_stats()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'total', public.lifetime_stat('calls'),
    'today', public.daily_stat('calls', ist_today),
    'live', (select count(*) from public.direct_calls where status in ('ringing', 'accepted')),
    'voice', public.lifetime_stat('calls_voice'),
    'video', public.lifetime_stat('calls_video'),
    'answered', public.lifetime_stat('calls_answered'),
    'missedOrDeclined', public.lifetime_stat('calls_missed_or_declined'),
    'avgSeconds', case when public.lifetime_stat('call_duration_count') > 0
      then round(public.lifetime_stat('call_duration_seconds')::numeric
                 / public.lifetime_stat('call_duration_count')) else 0 end,
    'screenShares', public.lifetime_stat('screen_shares'),
    'callLogs', public.lifetime_stat('call_logs'),
    'groupTotal', public.lifetime_stat('group_calls'),
    'groupToday', public.daily_stat('group_calls', ist_today),
    'groupLive', (select count(*) from public.group_calls where status in ('ringing', 'active')),
    'groupParticipants', public.lifetime_stat('group_participants'),
    'groupAvgSeconds', case when public.lifetime_stat('group_call_duration_count') > 0
      then round(public.lifetime_stat('group_call_duration_seconds')::numeric
                 / public.lifetime_stat('group_call_duration_count')) else 0 end,
    'groupMaxParticipants', public.lifetime_stat('group_max_participants')
  );
end $$;
revoke all on function public.admin_direct_call_stats() from public, anon;
grant execute on function public.admin_direct_call_stats() to authenticated;

create or replace function public.admin_jam_stats()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'active_rooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'total_rooms', public.lifetime_stat('jam_rooms'),
    'rooms_today', public.daily_stat('jam_rooms', ist_today),
    'listeners_now', (select count(*) from public.listening_members where last_seen_at > now() - interval '35 seconds'),
    'listeners_peak', public.lifetime_stat('jam_listeners_peak'),
    'total_joins', public.lifetime_stat('jam_joins'),
    'tracks_queued', public.lifetime_stat('jam_tracks_queued'),
    'tracks_played', public.lifetime_stat('jam_tracks_played'),
    'queued_now', (select count(*) from public.listening_queue),
    'chat_messages', public.lifetime_stat('jam_chat_messages'),
    'skip_votes', public.lifetime_stat('jam_skip_votes'),
    'host_transfers', public.lifetime_stat('jam_host_transfers'),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object('track_url', track_url, 'track_title', track_title, 'plays', plays)
                       order by plays desc)
      from public.jam_track_totals
    ), '[]'::jsonb),
    'top_hosts', coalesce((
      select jsonb_agg(jsonb_build_object('host_name', host_name, 'rooms', rooms) order by rooms desc)
      from public.jam_host_totals
    ), '[]'::jsonb),
    'trend_7d', coalesce((
      select jsonb_agg(jsonb_build_object('day', day, 'rooms', coalesce(total, 0)) order by day)
      from generate_series(ist_today - 6, ist_today, interval '1 day') as day
      left join public.daily_stat_counters d on d.day = day::date and d.stat_key = 'jam_rooms'
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_jam_stats() from public, anon;
grant execute on function public.admin_jam_stats() to authenticated;

-- Retention cleanup ---------------------------------------------------
create or replace function public.retention_days_setting()
returns integer language sql stable security definer set search_path = '' as $$
  select least(3650, greatest(30, coalesce(
    (select case when value ~ '^[0-9]{1,4}$' then value::integer end
     from public.site_settings where key = 'operational_retention_days'), 90)))
$$;
revoke all on function public.retention_days_setting() from public, anon, authenticated;

create or replace function public.run_retention_cleanup(p_trigger text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  days integer := public.retention_days_setting();
  cutoff timestamptz := now() - make_interval(days => days);
  run_id bigint;
  run_details jsonb := '{}'::jsonb;
  removed bigint;
  total_removed bigint := 0;
begin
  if p_trigger not in ('scheduled', 'manual') then
    raise exception 'Invalid retention trigger';
  end if;
  -- Preserve every aggregate before any detail row is removed.
  perform public.backfill_lifetime_stats();
  insert into public.retention_cleanup_runs (trigger, retention_days)
  values (p_trigger, days) returning id into run_id;
  begin
    delete from public.user_access_logs where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('accessLogs', removed); total_removed := total_removed + removed;
    delete from public.site_page_views where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('pageViews', removed); total_removed := total_removed + removed;
    delete from public.listening_history where played_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamHistory', removed); total_removed := total_removed + removed;
    delete from public.listening_rooms where expires_at <= now();
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamExpiredRooms', removed); total_removed := total_removed + removed;
    delete from public.listening_events where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamEvents', removed); total_removed := total_removed + removed;
    delete from public.user_presence_sessions where last_seen_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('presenceSessions', removed); total_removed := total_removed + removed;
    delete from public.user_presence where last_seen_at < cutoff and not is_online;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('presence', removed); total_removed := total_removed + removed;
    delete from public.push_subscriptions where updated_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('pushSubscriptions', removed); total_removed := total_removed + removed;
    delete from public.game_presence where last_seen_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('gamePresence', removed); total_removed := total_removed + removed;
    delete from public.bus_live_shares where expires_at <= now() or updated_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('busLiveShares', removed); total_removed := total_removed + removed;
    delete from public.direct_call_signals where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('directCallSignals', removed); total_removed := total_removed + removed;
    delete from public.group_call_signals where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('groupCallSignals', removed); total_removed := total_removed + removed;
    delete from public.direct_calls
      where status in ('declined', 'cancelled', 'missed', 'ended', 'failed')
        and coalesce(ended_at, created_at) < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('directCallLogs', removed); total_removed := total_removed + removed;
    delete from public.group_calls
      where status in ('cancelled', 'ended', 'failed')
        and coalesce(ended_at, created_at) < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('groupCallLogs', removed); total_removed := total_removed + removed;
  exception when others then
    update public.retention_cleanup_runs
      set status = 'failed', error = sqlerrm, finished_at = now(),
          rows_cleaned = total_removed, details = run_details
      where id = run_id;
    raise;
  end;
  update public.retention_cleanup_runs
    set status = 'completed', rows_cleaned = total_removed,
        details = run_details, finished_at = now()
    where id = run_id;
  return jsonb_build_object(
    'id', run_id, 'trigger', p_trigger, 'retention_days', days,
    'rows_cleaned', total_removed, 'details', run_details
  );
end $$;
revoke all on function public.run_retention_cleanup(text) from public, anon, authenticated;

create or replace function public.run_scheduled_retention_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare enabled boolean;
begin
  select value <> 'false' into enabled from public.site_settings
  where key = 'operational_retention_enabled';
  if coalesce(enabled, true) = false then
    insert into public.retention_cleanup_runs
      (trigger, status, retention_days, finished_at)
    values ('skipped', 'skipped', public.retention_days_setting(), now());
    return jsonb_build_object('trigger', 'skipped', 'rows_cleaned', 0);
  end if;
  return public.run_retention_cleanup('scheduled');
end $$;
revoke all on function public.run_scheduled_retention_cleanup() from public, anon, authenticated;

create or replace function public.admin_run_retention_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return public.run_retention_cleanup('manual');
end $$;
revoke all on function public.admin_run_retention_cleanup() from public, anon;
grant execute on function public.admin_run_retention_cleanup() to authenticated;

create or replace function public.admin_retention_stats()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare lifetime jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  lifetime := public.admin_lifetime_stats() -> 'counters';
  return jsonb_build_object(
    'enabled', coalesce((select value <> 'false' from public.site_settings
                          where key = 'operational_retention_enabled'), true),
    'days', public.retention_days_setting(),
    'schedule', 'Monthly on the 1st at 03:37 UTC',
    'totalRowsCleaned', coalesce((select sum(rows_cleaned) from public.retention_cleanup_runs), 0),
    'lastRun', coalesce((
      select to_jsonb(run) from (
        select id, trigger, status, retention_days, rows_cleaned, details,
               started_at, finished_at
        from public.retention_cleanup_runs order by id desc limit 1
      ) run
    ), 'null'::jsonb),
    'lifetime', lifetime
  );
end $$;
revoke all on function public.admin_retention_stats() from public, anon;
grant execute on function public.admin_retention_stats() to authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'retention-cleanup-monthly') then
    perform cron.unschedule('retention-cleanup-monthly');
  end if;
  perform cron.schedule(
    'retention-cleanup-monthly',
    '37 3 1 * *',
    'select public.run_scheduled_retention_cleanup()'
  );
end $$;

notify pgrst, 'reload schema';
