# Possibly unused (list only, nothing dropped)

- Baseline has ~422 tables incl. dead-feature tables (Split/Messages/People
  era). List candidates from production with pg_stat_user_tables where
  n_live_tup=0 and no code reference; drop only with owner approval.
- record_* functions with no repo caller: see function-permission-review.md.
- Config: APP_DOWNLOAD removed with Android download; re-check RPCS/TABLES
  entries against grep before removing any.
