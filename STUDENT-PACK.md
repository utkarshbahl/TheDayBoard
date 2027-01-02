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

## Libraries wired (2027-01-01, all lazy / env-gated — no loading cost)
- **Sentry + PostHog** — installed, env-gated (`NEXT_PUBLIC_SENTRY_DSN`,
  `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`); send nothing until claimed.
- **Upstash** — durable rate limits when `UPSTASH_REDIS_REST_URL/TOKEN`
  are set; in-memory brake otherwise, fails open on error/timeout.
- **BrowserStack** — `browserstack.yml` ready; needs the Student claim +
  `BROWSERSTACK_USERNAME/ACCESS_KEY` CI secrets.
- **Vaul** — Home Customise drag drawer, chunk loads on first open.
- **Sonner** — toasts (stack/swipe/undo), loads on first toast only.
- **cmdk** — Quick Search keyboard list, inside the lazy search chunk.
- **Lottie** — Games personal-best celebration, player loads then only.
- **Magic UI / Aceternity** — copy-paste collections, not npm packages:
  Spotlight + Border Beam rebuilt centrally (`ui/spotlight.tsx`) on
  Motion + Cobalt tokens, hover-only, on the Home Next-up card.
- **Knip** — `pnpm knip` finds unused files/exports/deps.
- **Rive — deliberately not added**: it needs a `.riv` animation asset
  (none exists) and ships a heavy WASM runtime; Lottie covers the one
  celebration spot at a fraction of the weight. Add it only with a
  real Rive file to play.

## Remaining libraries (2027-01-02, enhance existing — no duplicates)
- **View Transitions** — native page morph on navigation, Motion fallback.
- **Rough Notation** — hand-drawn underline on key heading words, lazy.
- **AutoAnimate** — Clubs/Placements/Games grids animate on filter/update.
- **PhotoSwipe** — Lost & Found photos: tap, pinch-zoom, swipe all photos.
- **QR scanner (html5-qrcode)** — Jam lobby "Scan room QR" joins the room;
  camera only after tap, manual code stays, Admin Jam QR toggle gates it.
- **Tilt (vanilla-tilt)** — glass cards tilt toward cursor, desktop only.
- **Parallax** — existing GSAP ScrollTrigger system (no second library):
  Home hero backdrop drifts on scroll; Three shader sphere leans to cursor.
- **Masonry (react-masonry-css)** — Lost & Found variable-height cards.
  Clubs/Games keep equal grids on purpose.
- **Cropper (react-easy-crop)** — one central crop dialog: Profile photo
  (square) + Lost & Found photo (16:9), replacing hand-rolled/centre-crop.
- **Fuse.js** — Quick Search fuzzy fallback for typos, exact ranking first.
- **input-otp** — Jam join code as big segmented digit boxes.
- **react-dropzone** — Lost & Found photo drag & drop target.
- **Tippy — not added**: Radix tooltips already do this job; enhanced
  instead (stronger central styling, labels on top-bar icon buttons).
- **Spline — not added**: needs a real scene asset/account; the existing
  Three.js hero got a WebGL shader + parallax instead. No placeholder.
