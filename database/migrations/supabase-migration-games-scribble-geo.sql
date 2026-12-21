-- Doodle Duel + Pinpoint: allow the two new games (and hub presence).
alter table public.game_events drop constraint if exists game_events_game_check;
alter table public.game_events add constraint game_events_game_check
  check (game in ('typing', 'reaction', 'stop', 'scribble', 'geo'));
alter table public.game_presence drop constraint if exists game_presence_game_check;
alter table public.game_presence add constraint game_presence_game_check
  check (game in ('typing', 'reaction', 'stop', 'scribble', 'geo', 'hub'));
