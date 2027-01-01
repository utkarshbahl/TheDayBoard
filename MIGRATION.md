# TheDayBoard migration — branch `migration/next-stack`

Baseline/live: v1050 (`9b0e031`) on `main`. This branch does not touch
main/live. Approved stack: Next.js, TypeScript, Tailwind CSS v4,
shadcn/ui + Radix, Lucide, Motion, Zustand, TanStack Query/Table/Virtual,
React Hook Form, Zod, Recharts, date-fns, dnd-kit, Tiptap,
Supabase (Postgres/Auth/Storage/Realtime), Drizzle, Next Route Handlers,
Serwist, Vitest, Playwright, Biome, pnpm, Sentry/PostHog env-gated,
T3 Env, Next Image/Font (Manrope), Vercel.

## This run: foundation + first page group

- Foundation: Cobalt Ink + clean-depth tokens in Tailwind v4/shadcn
  variables, light/dark (`data-theme="dusk"`), depth On/Off, glass
  nav/rail/dock, footer dock clearance, Manrope, logo unchanged.
- Providers: TanStack Query, Zustand prefs, Zod/T3 Env (existing env
  names, optional at build, handlers fail loud), Supabase browser/server
  clients, Sentry/PostHog disabled cleanly without keys.
- Route Handlers: site-config, firebase-data (server-only keys), push,
  youtube-search, codeforces-stats, app-icon; firebase-config 410;
  removed endpoints stay 404.
- Auth: Google-only sign-in, login-gate middleware, complete-profile
  batch/branch non-cancellable popup. No signed-in test account in the
  VM — unit/mocked tests only, signed-in path unverified until cutover
  testing with a real account.
- Pages: Home, Laundry, Mess, Bus with live data + refresh-in-place.
- Second page group: Academics (/curriculum: curriculum compare,
  SGPA/CGPA, grade tracker via firebase-data proxy), Dates (calendar,
  ICS download), Clubs (static directory, no interest/share),
  Placements (external tracker API), Lost & Found (Supabase realtime,
  report form, watch/share), Profile (@username read-only,
  batch/branch, photo crop, theme/depth customisation, Codeforces).
  Signed-in flows unverified in VM; preview check needed.
- Final page group: Coding (Codeforces leaderboard/Compare/Add
  profile, honest distinct-OK label), Games (all 9 legacy games,
  stats/streak/bests), Jam (private code rooms, realtime sync,
  queue/ETA/votes, QR, Surround, lyrics, sleep timer), Admin
  (server-verified gate, all 22 sections, hold-to-delete user),
  Staff (Laundry Desk email/password, role re-verify, token update).
  All 17 routes now real; no scaffolds remain.
- Preview sign-in: Supabase/VAPID/YouTube env vars now target
  production+preview+development in Vercel; Supabase Auth allowlist
  includes the branch-alias callback. Sign-in page renders inside
  the nav shell (top bar/rail/dock/footer, no Sign-in nav button).
- Stable preview alias:
  https://laundry-git-migration-next-stack-ethers.vercel.app
  (always latest branch deployment; per-deployment URLs change).
- Drizzle: schema mirror only where verifiable without guessing;
  otherwise documented blocker in `src/lib/db/schema.ts`. Database
  untouched, no destructive SQL. Table counts: 27 tables in the
  central config registry (`scripts/config.js` TABLES) vs 422 public
  tables in the baseline SQL dump (verified `CREATE TABLE public.*`
  count) — the baseline includes historical/auxiliary tables, so a
  full mirror needs `DATABASE_URL` introspection, not hand-guessing.
- Legacy plain site files stay in git; `.vercelignore` excludes them
  from Next deploys so root `api/*.js` cannot conflict with Route
  Handlers. Physical deletion needs local git at cutover.

## Cutover needs

1. Signed-in preview verification of all routes (admin + standard).
2. Signed-in test account (standard + admin) for auth/Admin/Jam/push.
3. Legacy file deletion via local git; one final commit to main.
4. Optional: Sentry DSN, PostHog key, `DATABASE_URL` for Drizzle
   introspection, `NEXT_PUBLIC_SUPABASE_*` if config moves client-side.
5. Vercel framework preset Next.js + preview env vars confirmed.

## Remaining-work checkpoint (2026-12-31)

- Jam handy bar ported to the shell (`jam-handy-bar.tsx`): saved-room
  snapshot resume, realtime + presence + heartbeat, circular artwork
  player, Play/Pause/Next/Open room/Leave, Admin
  `jam_mini_player_enabled` toggle, hidden on /listen + /signin,
  desktop right rail / mobile above-dock, space reservation.
- Preview auth redirect fixed: `redirectTo` is the plain current
  origin `/auth/callback` (post-sign-in destination in a short-lived
  cookie, not a `?next=` query that missed the Supabase allowlist and
  fell back to the Site URL / main website). Supabase allowlist also
  has wildcard `.../auth/callback**` for the branch alias and
  deployment URLs. Verified authorize URL encodes the alias callback,
  no main-site fallback.
- P0 audit fixes: Admin gate fails closed on missing/errored/inactive
  profile; service worker caches only the offline allowlist pages
  (home/mess/bus/offline, precached) — other navigations network-only,
  cross-origin avatars/photos uncached, sign-out purges page/image
  caches, no reload-on-online; push subscribe/unsubscribe/update
  require a session and are owner-scoped, body size capped.
- Honesty: Sentry/PostHog env-gated only (PostHog pageviews only,
  autocapture/session-recording off); Drizzle is a partial schema
  mirror, never generate/migrate from it. Library wiring has since
  landed for Recharts, Tiptap, dnd-kit, TanStack Table/Virtual,
  Motion and Vercel Analytics; MapLibre remains installed but unused
  because Map was rejected — remove it at cutover cleanup.
- Still unverified without a signed-in test account: Google callback
  session on preview (Utkarsh check), Admin RPCs/delete, Jam
  realtime/handy-bar sync, Games recording, Staff token update,
  Profile save, push subscription on device.

## Exact-fidelity checkpoint (2026-12-31 late)

- Home Pages = one glass panel clean text rows, no icons/stars;
  dashboard always 3 cards, coloured dots, mobile 2-col; weather
  plain centred line; alerts primary; wallpaper dim 93%; shell
  nav/rail/dock/footer/theme/mobile menu legacy dims; hidden
  sections + nav order apply home/rail; customisation parity.
- Pages exact: Mess weekly table/today card, Bus legacy schedule
  + departing-now, Laundry Firebase-only, Dates no zero flash,
  Placements/Lost render all, titles/metadata single suffix,
  failed shares uncounted, Profile batch/branch optional.
- Functional: Admin Page Access enforced middleware, site
  name/credit live, profile-setup toggle, Google One Tap,
  sitewide presence/access-log, Coding derived label honest,
  Jam handy-bar race + realtime fallback, complete-profile
  missing-row popup, PWA precache gated pages removed.
- Still unverified signed-in on preview: Google callback return
  to preview, Admin RPCs/delete, Jam realtime, Games recording,
  Staff token, Profile save, push device. Utkarsh preview check
  is final. Cutover only after that + legacy deletion local git.

## Perfection batch checkpoint (2027-01-01, held locally)

- Single preview commit `348dd9d` is deployed READY on the stable
  alias; later perfection work is held locally as one uncommitted
  batch and is not on preview until Utkarsh accepts the next commit.
- Libraries genuinely wired: liquid-glass frost (nav/cards/popups
  only), TanStack Virtual (Coding/Admin lists), Tiptap club notes,
  canvas-confetti Games, react-qr-code Jam, Recharts charts,
  dnd-kit Jam queue, Motion Games, Zustand home widgets/mess
  favourites. MapLibre is the only unused dependency (Map rejected;
  clean removal blocked by VM pnpm EPERM, left for cutover cleanup
  rather than hand-corrupting the lockfile).
- Centralisation: routes, storage keys, timers, date formatters,
  chart styling, confirm dialogs, plain public errors and stored-JSON
  parsing each have one central home; no arbitrary px/rem utilities,
  no native confirm/alert, no removed features in `src`.
- Still not 100%: signed-in visual compare every page light/dark
  mobile/desktop vs live, Google redirect returning to preview,
  Jam two-client/persistent player, PWA/push on device. Utkarsh's
  signed-in screen remains the proof; do not cut over before it.

## Cutover prep checkpoint (2027-01-01)

- Preview READY at `074cfa9` (nav-to-greeting spacing increased via
  central `--space-home-top` tokens, 88/64 base).
- Libraries: Radix Slider + Checkbox installed and centralised
  (`ui/slider.tsx`, `ui/checkbox.tsx`); zero native range/checkbox
  inputs remain. MapLibre removed (Map rejected) — no unused
  runtime dependency remains.
- Cutover gates unchanged: Utkarsh signed-in visual proof, Google
  return-to-preview, Jam two-client/persistent player, PWA/push on
  device, then legacy deletion via local git, one final main
  commit, audit branch deletion directly after rebuild.

## Perfection checkpoint (2027-01-01, keep-working batch)

- Plain `.glass` cards (Home dashboard/sections and every other
  `.glass`/`.glass-card` surface) now carry the same central
  `--glass-blur` backdrop frost as the nav bar; before, the fill was
  translucent with the doodle sharp through it. Text stays in front.
- Speed: FrostGlass blur tracking is one shared MutationObserver for
  all glass surfaces (was one per card, 100+), notifying only when
  the blur value changes.
- Audit clean: no TODO/FIXME, no native range/checkbox/confirm/alert,
  no removed features, no arbitrary px/rem utilities in `src`;
  LNMIIT only in bus data.
- Gates unchanged: signed-in visual proof, Google return-to-preview,
  Jam two-client/persistent player, PWA/push device, then cutover.

2027-01-01: legacy plain site (301 files) + 322 comment-only placeholder migrations moved to `delete/` preserving paths; original paths stubbed because the push tool cannot delete. Physical removal of stubs needs local `git rm`.
