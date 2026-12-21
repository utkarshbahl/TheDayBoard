-- Arcade games: Word Duel, Brain Rush, Pair Up, Merge 2048, Sky Snake,
-- Minefield. Scribble/Pinpoint removed completely, including their rows
-- and the Mapillary token setting.
delete from public.game_events where game in ('scribble', 'geo');
delete from public.game_presence where game in ('scribble', 'geo');
delete from public.site_settings where key = 'mapillary_client_token';
alter table public.game_events drop constraint if exists game_events_game_check;
alter table public.game_events add constraint game_events_game_check
  check (game in ('typing', 'reaction', 'stop', 'word', 'trivia', 'memory', 'merge', 'snake', 'mines'));
alter table public.game_presence drop constraint if exists game_presence_game_check;
alter table public.game_presence add constraint game_presence_game_check
  check (game in ('typing', 'reaction', 'stop', 'word', 'trivia', 'memory', 'merge', 'snake', 'mines', 'hub'));
