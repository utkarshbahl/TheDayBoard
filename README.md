# TheDayBoard

Your whole campus day, sorted before you ask: laundry token, mess menu,
bus timings, academics, dates, clubs, Jam and more.

Live at https://www.thedayboard.me — sign-in required (Google only).

## Stack

Next.js + TypeScript, Tailwind CSS v4 with shadcn/ui + Radix, Lucide,
Motion, Zustand, TanStack Query/Table/Virtual, React Hook Form + Zod,
Recharts, date-fns, dnd-kit, Tiptap, liquid-glass frost, Supabase
(Postgres/Auth/Storage/Realtime), Drizzle schema mirror, Next Route
Handlers, Serwist PWA, Vitest + Playwright, Biome, pnpm. Hosted on
Vercel. Sentry/PostHog are env-gated and send nothing without keys.

Legacy plain HTML/CSS/JavaScript files remain in this branch only until
cutover deletion via local git; `.vercelignore` keeps them out of Next
deploys. See `MIGRATION.md` for branch state and cutover blockers.

## Develop

Use pnpm (see `packageManager` in `package.json`):

```sh
pnpm install
pnpm dev
```

Server routes need the environment variables in `.env.example`.
Firebase, YouTube, VAPID private and Supabase service-role keys are
server-only and must never reach browser code.

## Test

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm lint
```

`pnpm test:legacy` runs the legacy smoke tests while those files remain.

Database schema history lives in `database/migrations/`, including the
baseline snapshot. Drizzle is a partial schema mirror only — never
generate or migrate from it against production.

> 2027-01-01: old plain HTML/JS site and comment-only placeholder migrations moved to `delete/` (original paths are stubs). Live app is Next.js in `src/`.
