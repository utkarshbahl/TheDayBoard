# Database migrations

- `supabase-baseline-20261231.sql` — consolidated baseline of the current
  live schema (tables, constraints, indexes, RLS, policies, views,
  functions, triggers), generated from the production database on
  2026-12-31. New setups start from this file; new changes get a new
  dated migration beside it.
- The individual historical `supabase-migration-*.sql` files in this
  folder are the applied history (including `-- Removed.` placeholders
  for added-then-removed features such as Split & Spend and Messages).
  They are kept for history and must not be re-run. Relocating them
  into `archive/` needs a local `git mv` (the push tool cannot move or
  delete files); until then this README is the pointer.
