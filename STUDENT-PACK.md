# GitHub Student Pack — what TheDayBoard uses

Student access verified until 1 Sep 2028. Offers change; claim at
https://education.github.com/pack

## Already in use
- **Namecheap** — thedayboard.me free 1 year (keep auto-renew OFF; renew or
  move before expiry).
- **GitHub Pro** — private-repo protections, more Actions minutes, Codespaces
  180 core-hours/month.
- **Sentry** — `@sentry/nextjs` is wired and env-gated. Claim the student
  Sentry offer, create a Next.js project, put the DSN in Vercel as
  `NEXT_PUBLIC_SENTRY_DSN` + `SENTRY_DSN`. No code change needed.

## Set up in this repo
- **Codespaces** — `.devcontainer/devcontainer.json`: open the repo on
  GitHub → Code → Codespaces → Create. Node 22 + pnpm + deps install
  automatically; `pnpm dev` serves on port 3000. Useful when the laptop
  is not around.
- **Dependabot** — `.github/dependabot.yml`: weekly grouped dependency PRs
  (this is how the 3 dependency alerts get fixed without manual work).
- **Copilot Student** — free in VS Code with the same GitHub account;
  the devcontainer installs the extension.

## Worth claiming (needs your tap on each partner site)
1. **Sentry** (above) — real error tracking, biggest win.
2. **BrowserStack Automate Mobile** — 1 year free real-device testing;
   would catch iPhone-only bugs before students do.
3. **1Password** — 2 years free; store Vercel/Supabase/Firebase keys there
   instead of screenshots/chat.
4. **Doppler Team** — central env vars; optional, Vercel env already works.
5. **Azure $100 credit / Heroku $13/mo** — only if a background worker is
   ever needed (e.g. minute-level alert cron beyond Vercel Hobby). Do not
   move the site; Vercel Mumbai + Supabase stays.
6. **Name.com / .TECH free domain** — spare domain for a staging or
   short-link use; not needed for the main site.
7. **JetBrains** — free IDEs if you ever want WebStorm; VS Code is fine.

## Not useful here
MongoDB Atlas, Stripe credits, Datadog, Clerk, Appwrite, learning-site
trials — the stack (Supabase + Vercel + Google sign-in) already covers
these; adding them would only add cost/complexity later.
