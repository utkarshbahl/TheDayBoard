# TheDayBoard

Campus web app for students: laundry, mess menu, bus timings, academics,
calendar/dates, placements, clubs, lost & found, coding leaderboard, games
and Jam (synced listening). Live at https://www.thedayboard.me/

## Stack
Static HTML pages, plain JS in scripts/, CSS in styles/, Vercel serverless
functions in api/, Supabase (Postgres/Auth/RLS), Firebase Firestore, Web Push,
service worker sw.js. No build step.

## Local setup
Serve the folder with any static server (clean URLs need Vercel):
  npx vercel dev
Tests: npm test

## Environment variables
See .env.example. All required, set in Vercel; api/_env.js is the only place
process.env is read. Never commit values.

## Database
Supabase project; schema in database/migrations/ (baseline + dated
migrations). See docs/baseline-regeneration.md before a fresh install and
docs/function-permission-review.md for function permissions.

## Deployment
Push to main deploys via Vercel (www.thedayboard.me). Bump asset ?v=fixNNNN
and sw.js CACHE_NAME together; npm test enforces matching versions.
