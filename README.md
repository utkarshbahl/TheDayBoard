# TheDayBoard

Your whole campus day, sorted before you ask: laundry token, mess menu,
bus timings, academics, dates, clubs, Jam and more.

Live at https://www.thedayboard.me — sign-in required (Google only).

## Stack

Plain HTML/CSS/JavaScript, no build step. Hosted on Vercel, data and auth
on Supabase, a few serverless functions under `api/`.

## Develop

Serve the folder with any static server that supports clean URLs, e.g.
`npx serve .` — then open the local URL. Serverless routes under `api/`
need `npx vercel dev` and the environment variables in `.env.example`.

## Test

`npm test` runs the smoke tests in `scripts/smoke-test.mjs`.

Database schema history lives in `database/migrations/`, including the
baseline snapshot. Apply new migrations in the Supabase SQL editor.
