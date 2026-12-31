# Function permission review (2026-12-31)

Internal-only, revoked in supabase-migration-lock-internal-functions-20261231.sql:
game_bracket_advance, laundry_slot_promote, mess_meal_token_promote,
academics_study_room_promote, coding_practice_plan_generate.
No browser/RPC caller found in scripts/ or api/; only other definer functions.

Reviewed, no repo caller found (not in RPCS registry, no rpc() call):
expire_coop_challenges, game_bracket_resequence, normalise_feature_shortcut_pins,
record_bus_saved_trip, record_bus_trip_plan, record_clubs_search,
record_coding_user_dropdown, record_dates_type_filter,
record_feature_directory_search_hits, record_feature_directory_search_open,
record_games_hub_search, record_jam_lyrics_translate_use, record_jam_queue_search,
record_lost_found_filter, record_mess_week_search.
Likely dead or called only from SQL/cron. Do NOT revoke blindly: first run the
anon-execute check (docs/baseline-regeneration.md), confirm no cron/SQL caller,
then revoke in a follow-up migration. If any is revived for visitors, cap writes
per session/IP/day inside the function and store aggregates, not raw rows.

record_client_error IS visitor-facing (RPCS.recordClientError in scripts/config.js).
Keep execute for anon/authenticated but rate-limit durably (Task 9 migration:
api_rate_limits) and cap message length / dedupe by fingerprint in the function.
