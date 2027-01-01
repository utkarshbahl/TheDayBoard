// Smoke tests (v829): fast local checks before every push.
// Run: npm test   (or: node scripts/smoke-test.mjs)
// Covers the faults that kept reaching the live site: broken JS
// syntax, asset-version drift (stale cache), login gate removal,
// removed features creeping back, skeleton returning, and API
// routes losing their rate limit.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { RATE_LIMITS, MONITORING, RPCS, TABLES } from "./config.js";
import { createRateLimiter, checkRateLimit } from "../api/_rate-limit.js";
import { istParts, nextMeal, nextBuses } from "./home-time.js";
import { DEFAULT_MESS_TIMINGS } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE } from "./bus-data.js";

let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? "ok" : "FAIL"} - ${name}`);
  if (!ok) failures += 1;
};
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// 1. Syntax: every API route + the shared client core.
for (const file of readdirSync(new URL("../api", import.meta.url))) {
  if (!file.endsWith(".js")) continue;
  try {
    execFileSync(process.execPath, ["--check", `api/${file}`], { stdio: "pipe" });
    check(`syntax api/${file}`, true);
  } catch { check(`syntax api/${file}`, false); }
}
for (const file of ["scripts/config.js", "scripts/site-shell.js",
  "scripts/error-monitor.js", "scripts/admin-console.js", "scripts/nav.js"]) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    check(`syntax ${file}`, true);
  } catch { check(`syntax ${file}`, false); }
}

// 2. Rate limiter core: allows up to the limit, blocks after,
//    separate clients do not share a bucket, window resets.
{
  const allow = createRateLimiter({ windowMs: 1000, maxBuckets: 10 });
  check("rate limit allows within limit", allow("a", 2, 0) && allow("a", 2, 1));
  check("rate limit blocks over limit", !allow("a", 2, 2));
  check("rate limit is per client", allow("b", 2, 2));
  check("rate limit window resets", allow("a", 2, 2000));
  check("every API route has a central limit",
    ["codeforcesStats", "appIcon",
     "musicSearchIp", "pushStatus", "pushBroadcast"]
      .every((route) => RATE_LIMITS.routes[route]?.limit > 0));
  // Handler-level: blocked request gets a 429 + Retry-After.
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, end() {} };
  const req = { headers: { "x-forwarded-for": "203.0.113.9" } };
  let allowed = 0;
  for (let i = 0; i < RATE_LIMITS.routes.appIcon.limit + 1; i += 1)
    if (checkRateLimit(req, res, "appIcon")) allowed += 1;
  check("rate limit handler 429s with Retry-After",
    allowed === RATE_LIMITS.routes.appIcon.limit
    && res.statusCode === 429 && headers["Retry-After"]);
}

// 3. Every API route actually calls the limiter (push mirrors it).
for (const [file, needle] of [
  ["api/codeforces-stats.js", "checkRateLimit"],
  ["api/app-icon.js", "checkRateLimit"],
  ["api/_music-search.js", "checkRateLimit"],
  ["api/push.js", "tooMany"],
]) check(`${file} is rate limited`, read(file).includes(needle));

// 4. Monitoring wiring: config, client reporter, shell, Admin, SQL.
check("monitoring config present",
  MONITORING.maxReportsPerPage > 0 && RPCS.recordClientError
  && RPCS.adminClientErrors && TABLES.clientErrorEvents);
check("error monitor reports via RPC",
  read("scripts/error-monitor.js").includes("recordClientError"));
check("shell loads error monitor on every page",
  read("scripts/site-shell.js").includes("error-monitor.js"));
check("admin shows recent errors",
  read("scripts/admin-console.js").includes("loadClientErrors"));
check("monitoring migration exists",
  existsSync(new URL(
    "../database/migrations/supabase-migration-client-error-monitoring-20261227.sql",
    import.meta.url)));

// 5. Login gate intact: signed-out goes to sign-in, sign-in/about exempt.
{
  const shell = read("scripts/site-shell.js");
  check("login gate redirects signed-out to sign-in",
    shell.includes('new URL("/signin"') && !shell.includes("signin|about"));
}

// 5b. Sign-in pitch left, card right, slim Google button set a bit lower, original G colours.
check("signin pitch + original Google logo",
  read("signin.html").includes("signin-pitch")
  && read("signin.html").includes("#FFC107") && read("signin.html").includes("#FF3D00")
  && read("styles/styles.css").includes(".signin-pitch{")
  && read("styles/styles.css").includes(".signin-google{") && read("styles/styles.css").includes("min-height:var(--size-52);margin-top:calc(var(--size-8) * var(--spacing-scale));padding:calc(var(--size-12) * var(--spacing-scale))"));

// 6. Removed things stay removed (live HTML/CSS/JS surfaces).
{
  const live = ["index.html", "messages.html", "styles/material.css",
    "styles/tokens.css", "scripts/messages.js", "scripts/animations.js"]
    .map(read).join("\n").toLowerCase();
  check("loading fade-blur only, no loading screen, no skeletons anywhere", read("styles/material.css").includes("html:not(.dayboard-ready) main") && read("styles/material.css").includes("blur(var(--loading-blur))") && read("styles/tokens.css").includes("--loading-duration:") && !live.includes("auth-check-pending") && !live.includes("skeleton") && !read("index.html").includes("skeleton") && !read("clubs.html").includes("skeleton") && !read("games.html").includes("skeleton") && !read("laundry.html").includes("skeleton") && !read("scripts/helpers.js").includes("skeleton"));
  check("no cursor glow", !live.includes("cursor-glow"));
  check("no Sign in button in nav bar, avatar only when signed in",
    read("styles/material.css").includes(".sign-in-link:not(.is-signed-in)")
    && read("scripts/nav.js").includes("link.hidden = true"));
  check("3D depth everywhere, central hierarchy, both modes, off wins",
    read("styles/tokens.css").includes("--depth-shadow-inner:")
    && read("styles/tokens.css").includes("--depth-shadow-control:")
    && read("styles/tokens.css").includes("--depth-shadow-raised:")
    && read("styles/tokens.css").includes("--depth-shadow-overlay:")
    && read("styles/tokens.css").includes('html[data-depth="off"]{--depth-highlight:none;--depth-shadow-inner:none;--depth-shadow-control:none;--depth-shadow:none;--depth-shadow-hover:none;--depth-shadow-raised:none;--depth-shadow-overlay:none;--depth-shadow-pressed:none;--depth-art-shadow:none;--depth-transform:none}')
    && read("styles/tokens.css").includes('html[data-theme="dusk"]{--depth-color:')
    && read("scripts/config.js").includes('id: "depth"')
    && read("styles/material.css").includes("box-shadow:var(--depth-shadow-raised)")
    && read("styles/material.css").includes("box-shadow:var(--depth-shadow-overlay)")
    && read("styles/material.css").includes("box-shadow:var(--depth-shadow-inner)")
    && read("styles/material.css").includes("box-shadow:var(--depth-shadow-control)")
    && read("styles/games.css").includes("var(--depth-transform)")
    && read("styles/home.css").includes("var(--depth-shadow)")
    && read("styles/nav-rail.css").includes("var(--depth-art-shadow)")
    && read("styles/tokens.css").includes("--depth-highlight:inset 0 1px 0 color-mix(in srgb,#fff 6%,transparent)")
    && !read("styles/tokens.css").includes("inset 0 -1px 0 rgba(0,0,0,.32)")
    && read("styles/tokens.css").includes("--glass-border:color-mix(in srgb,var(--cobalt-hairline) 62%,transparent)"));
  check("visible border + narrow dock, height kept",
    read("styles/tokens.css").includes("--hairline:rgba(var(--brand-paper-rgb),.28)")
    && read("styles/tokens.css").includes("--hairline:rgba(var(--brand-ink-rgb),.25)")
    && read("styles/tokens.css").includes("--mobile-dock-width:min(320px")
    && read("styles/tokens.css").includes("--mobile-dock-height:clamp(56px,15vw,62px)"));
  check("no group chat UI", !live.includes("creategroupchat"));
  check("privacy/terms removed completely",
    !existsSync(new URL("../privacy.html", import.meta.url))
    && !existsSync(new URL("../terms.html", import.meta.url))
    && !read("scripts/site-config.js").includes("/privacy")
    && !read("scripts/config.js").includes("privacy_terms_visible")
    && !read("scripts/admin-console.js").includes("privacyTermsVisible"));
  check("animations removed: motion forced off, no Motion setting",
    read("scripts/site-shell.js").includes('root.dataset.motion = "off"')
    && !read("scripts/config.js").includes('id: "motion"'));
  check("animations removed except games, loader removed, uniform control font",
    !read("scripts/site-shell.js").includes("dayboard-loader") && !read("scripts/animations.js").includes("section-loader")
    && read("styles/material.css").includes("font-size:var(--cta-size)}")
    && read("styles/material.css").includes('html body .games-page{--duration-88:88ms;--duration-150:150ms'));
  check("empty field error shows no red mark",
    read("styles/material.css").includes('.field-error:empty{display:none}'));
  check("instant CSS outside games/loader",
    read("styles/material.css").includes("animation-duration:0s!important"));
  check("smooth scrolling only in games",
    read("scripts/games.js").includes('behavior: "smooth"')
    && !["scripts/messages.js","scripts/listen.js","scripts/admin-console.js","scripts/coding-leaderboard.js"]
      .map(read).join("\n").includes('behavior: "smooth"'));
  check("coding problems removed", !read("coding-leaderboard.html").includes("toggleCodingProblems"));
  check("split/messages/dashboard pin removed completely",
    !read("scripts/site-sections.js").includes('id: "split"')
    && !read("scripts/site-sections.js").includes('id: "messages"')
    && !read("scripts/config.js").includes("MESSAGES")
    && !read("index.html").includes("dashboard-pin")
    && read("split.html").includes("/404") && read("messages.html").includes("/404"));
  check("people tab/search removed completely",
    !read("scripts/site-sections.js").includes('id: "people"')
    && !read("scripts/config.js").includes("lookup_profile_by_username")
    && read("people.html").includes("/404"));
  check("messaging/dead admin controls removed",
    !read("scripts/admin-console.js").includes("messaging limits")
    && !read("scripts/config.js").includes("split_expenses")
    && !read("styles/material.css").includes("messages-layout"));
  check("page/site notices + announcement removed completely",
    !read("scripts/brand.js").toLowerCase().includes("announcement")
    && !read("scripts/brand.js").includes("showPageNotice")
    && !read("scripts/config.js").includes("announcement_text")
    && !read("scripts/config.js").includes("bus_notice")
    && !read("scripts/admin-console.js").toLowerCase().includes("announcement")
    && !read("scripts/admin-console.js").includes("pageNoticesForm")
    && !read("styles/material.css").includes(".site-announcement"));
  const lc = "leet" + "code";
  check("coding platform removed completely",
    !read("scripts/config.js").toLowerCase().includes(lc)
    && !read("scripts/coding-leaderboard.js").toLowerCase().includes(lc)
    && !read("coding-leaderboard.html").toLowerCase().includes(lc)
    && !read("profile.html").toLowerCase().includes(lc)
    && read("api/" + lc + "-stats.js").includes("404"));
}

// 7. Asset version consistency: one fixNNN across pages + SW cache.
{
  const pages = readdirSync(new URL("..", import.meta.url))
    .filter((file) => file.endsWith(".html"));
  const versions = new Set();
  for (const page of pages)
    for (const match of read(page).matchAll(/fix(\d+)/g)) versions.add(match[1]);
  const sw = read("sw.js");
  const swVersion = sw.match(/thedayboard-offline-v(\d+)/)?.[1];
  check("one asset version across all pages", versions.size === 1);
  check("service worker version matches assets",
    swVersion && versions.has(swVersion));
}

// 8. Reel remainder (v836): one-line buttons, slashed zeros, readable
//    blue, Tab outline, errors in words, reserved async space.
{
  const tok = read("styles/tokens.css"), mat = read("styles/material.css");
  check("buttons one line central", tok.includes("--button-label-wrap:nowrap")
    && mat.includes("white-space:var(--button-label-wrap)"));
  check("slashed zeros numeric", tok.includes("--numeric-variant:slashed-zero")
    && mat.includes("font-variant-numeric:var(--numeric-variant)"));
  check("readable blue-deep CTA/bubble", tok.includes("--blue-deep:color-mix")
    && tok.includes("--cta-bg:var(--brand-blue)") && !tok.includes("--cta-bg:linear-gradient")
    && tok.includes("--bubble-mine-bg:var(--blue-deep)"));
  check("no light-blue focus border", mat.includes("No light-blue focus border")
    && mat.includes(":focus-visible{outline:none!important}"));
  check("errors in words", mat.includes(".field-error")
    && read("scripts/animations.js").includes("validationMessage"));
  check("no reserved async space", !tok.includes("--reserve-list:")
    && !mat.includes("var(--reserve-"));
  check("games animations restored", read("styles/games.css").includes("var(--game-rise-duration)")
    && !tok.includes('html[data-motion="off"]{--game-merge-duration:0ms'));
  check("games emoji restored", read("scripts/config.js").includes('icon: "🧱"')
    && read("scripts/config.js").includes('minesFlagIcon: "🚩"')
    && read("scripts/games.js").includes("GAMES.minesFlagIcon"));
  check("games confetti restored", read("styles/games.css").includes("var(--game-burst-duration)")
    && read("scripts/games.js").includes("GAMES.overlay.burstPieces"));
}

// 9. Removed: Coding Problems, public Jam rooms, Bus live share.
{
  const html = read("coding-leaderboard.html");
  check("coding problems gone", !html.includes("toggleCodingProblems") && !html.includes("codingProblems")
    && html.includes('id="toggleCodingCompare"') && html.includes('id="refreshCodingBoard"'));
  check("public jam rooms gone", !read("scripts/listen.js").includes("publicRooms")
    && !read("scripts/listen.js").includes("data-visibility"));
  check("club interest/share gone", !/CLUBS_SHARE|CLUBS_INTEREST|club-interest-btn|club-share-btn|Share club|I\\u2019m interested/.test(read("scripts/clubs.js") + read("scripts/config.js") + read("scripts/admin-console.js") + read("styles/clubs.css") + read("styles/styles.css") + read("clubs.html")));
check("bus live share gone", !read("bus-timings.html").includes("busLiveShare")
    && !read("bus-timings.html").includes("bus-live.js"));
}

check("scroll progress gone", !read("scripts/animations.js").includes("scroll-progress") && !read("styles/material.css").includes(".scroll-progress") && !read("styles/tokens.css").includes("--scroll-progress"));
check("rail icons centred", read("styles/material.css").includes("html body .dayboard-quick-nav{padding-inline:var(--space-2);justify-items:center}"));
check("border clearance compact v852", read("styles/tokens.css").includes("--corner-clearance:calc(var(--radius) * .72)")
  && read("styles/tokens.css").includes("--compact-row-pad-x:max(var(--corner-clearance),var(--space-3))")
  && read("styles/tokens.css").includes("--compact-row-pad-y:var(--space-2)"));

// IST next meal/bus: midnight, last, weekend, holiday.
{
  // 2026-12-30T18:45Z = 2026-12-31 00:15 IST (Thursday)
  const p = istParts(new Date("2026-12-30T18:45:00Z"));
  check("IST midnight rolls day", p.day === 4 && p.minuteOfDay === 15);
  const meal = nextMeal(DEFAULT_MESS_TIMINGS, p);
  check("IST after midnight next meal is today breakfast", meal.dayOffset === 0 && !meal.isCurrent);
  const late = nextMeal(DEFAULT_MESS_TIMINGS, { day: 3, minuteOfDay: 23 * 60 });
  check("after last meal -> tomorrow first meal", late.dayOffset === 1 && late.waitMinutes > 0);
  const sat = nextMeal(DEFAULT_MESS_TIMINGS, { day: 6, minuteOfDay: 8 * 60 });
  const satFirst = DEFAULT_MESS_TIMINGS.weekend[0];
  check("weekend uses weekend timings", sat.start === satFirst.start || sat.isCurrent);
  const hol = nextMeal(DEFAULT_MESS_TIMINGS, { day: 3, minuteOfDay: 8 * 60 }, true);
  check("holiday uses weekend timings", hol.start === satFirst.start || hol.isCurrent);
  const buses = nextBuses(DEFAULT_BUS_SCHEDULE, { day: 3, minuteOfDay: 23 * 60 + 59 }, 3);
  check("after last bus -> tomorrow, 3 buses, never past", buses.length === 3 && buses[0].dayOffset >= 1 && buses.every((b) => b.waitMinutes > 0));
  const holBuses = nextBuses(DEFAULT_BUS_SCHEDULE, { day: 3, minuteOfDay: 7 * 60 }, 3, true);
  check("holiday buses use weekend entries", holBuses.length === 3 && holBuses.every((b) => b.days.includes(0) || b.days.includes(6) || b.dayOffset > 0));
  const wknd = nextBuses(DEFAULT_BUS_SCHEDULE, { day: 0, minuteOfDay: 7 * 60 }, 3);
  check("weekend buses upcoming", wknd.length === 3 && wknd[0].waitMinutes > 0);
}

check("home menu/buses section gone", !read("index.html").includes("dashboard-below") && !read("scripts/home-dashboard.js").includes("todayMenuList") && !read("scripts/home-dashboard.js").includes("nextBusesList") && !read("styles/home.css").includes("dashboard-below"));
check("rail links not top nav-link", !read("scripts/site-navigation.js").includes('link.className = "nav-link";\n    link.href') && !read("styles/material.css").includes("html body .dayboard-quick-nav a{width:auto"));
check("no focus border, back home small right, uniform card padding", read("styles/material.css").includes("No light-blue focus border") && read("styles/material.css").includes(".profile-back-link{display:inline-flex;width:fit-content") && read("styles/tokens.css").includes("--compact-pad-y:var(--space-5)"));
check("solo button entire line + qr preload", read("styles/material.css").includes("Solo button takes the entire line") && read("scripts/listen.js").includes("loadQrLib"));
check("jam leave qr delegated, no youtube suffix", read("scripts/listen.js").includes("jamActionsBound") && !read("scripts/listen.js").includes("`${base} · ${providerLabel}`") && read("styles/listen.css").includes(".listen-qr[hidden]{display:none}"));
check("jam qr sleep present, recent rooms gone", read("scripts/listen.js").includes("data-qr") && !read("scripts/listen.js").includes("recentRooms") && !read("scripts/config.js").includes("jamRecentRooms") && !read("scripts/admin-console.js").includes("jamRecentRooms") && read("scripts/config.js").includes("sleepTimer"));
check("laundry notify + bus leave-by present", read("scripts/laundry-watcher.js").includes("laundryNotify") && read("scripts/bus-runtime.js").includes("renderLeaveBy"));
check("personal wallpaper gone, admin stays", !read("profile.html").includes("profileWallpaperGrid") && !read("scripts/profile.js").includes("wallpaper") && !read("scripts/site-customisation.js").includes("Personal") && read("scripts/admin-console.js").includes("adminWallpaperGrid"));
check("rail labels hover only", read("styles/nav-rail.css").includes(".dayboard-quick-nav a:hover .dayboard-nav-label") && !read("styles/nav-rail.css").includes("dayboard-message-toast"));
check("underline tight animated", read("styles/material.css").includes("bottom:calc(var(--size-9) * var(--spacing-scale));height:var(--anim-progress-height)") && read("styles/styles.css").includes(".enhanced-ui .nav-link::after { position: absolute; right:0; bottom:calc(var(--size-9) * var(--spacing-scale));") && read("styles/material.css").includes("html body .nav-links a::after{transition-duration:var(--nav-underline-duration)!important") && read("styles/material.css").includes(":not(.nav-link)::after") && read("styles/tokens.css").includes("--nav-underline-duration:260ms") && !read("styles/tokens.css").includes("--nav-underline-duration:0"));
check("coding add profile option", read("coding-leaderboard.html").includes("Add your profile"));
  check("home alerts button hidden loading and on", read("scripts/push-notifications.js").includes("if (!hostEl) button.hidden = true;") && read("scripts/push-notifications.js").includes("button.hidden = label === PUSH.labels.on || label === PUSH.labels.loading") && read("styles/material.css").includes(".push-notifications-toggle[hidden]{display:none!important}"));
  check("laundry notify centre hide when on", read("styles/material.css").includes(".laundry-notify{display:grid;gap:var(--space-2);justify-items:center;text-align:center}") && read("scripts/laundry-watcher.js").includes("notifyBlock.hidden = alertsOn"));
check("primary buttons clean full-width-alone same height as text bar", read("styles/tokens.css").includes("--control-height:var(--toggle-height);--cta-min-height:var(--control-height)") && read("styles/tokens.css").includes("--cta-shadow:none") && read("styles/material.css").includes("body select{height:var(--control-height)") && read("styles/material.css").includes("form:not(:has(>input,>select,>textarea))") && read("styles/material.css").includes("html body .btn-primary{"));
check("toggle button label state spaced", read("styles/material.css").includes('content: "· On"; margin-left: var(--space-2)') && read("styles/material.css").includes('content: "· Off"; margin-left: var(--space-2)'));
check("button rows spread full length", read("styles/material.css").includes(".game-controls,.stop-actions,.arcade-actions") && read("styles/material.css").includes(">:is(button,a):not(.stop-action-main){flex:1 1 0;min-width:0}"));
check("jam no sync button auto sync", !read("scripts/listen.js").includes("data-sync") && !read("scripts/jam-mini.js").includes("data-jam-sync") && !read("scripts/config.js").includes("syncLabel") && read("scripts/listen.js").includes("maybeAutoSync") && read("scripts/jam-mini.js").includes("if (syncNeeded())"));
check("jam mobile layout", read("styles/listen.css").includes("Jam mobile layout (v988)") && read("styles/listen.css").includes(".listen-playback [data-vote-skip]{grid-column:1/-1}"));
check("jam keeps playing on tab switch", read("scripts/listen.js").includes("room.is_playing && document.hidden") && read("scripts/jam-mini.js").includes("room.is_playing && document.hidden") && read("scripts/listen.js").includes("mediaSession") && !read("scripts/listen.js").includes("if (!document.hidden) syncPlayer()"));
check("empty space audit full width uniform", read("styles/academic-view.css").includes(".calendar-copy{flex:1 1 auto;min-width:0}") && read("styles/academic-view.css").includes(".academic-view-tab{flex:1 1 0") && read("styles/styles.css").includes(".curriculum-heading{width:100%;max-width:none}") && read("styles/dates.css").includes(".dates-legend-standalone{justify-content:space-between;width:100%"));
check("games stats bigger", read("styles/games.css").includes(".game-stats span{font:800 var(--text-3xl)") && read("styles/games.css").includes(".hub-streak,.hub-best{color:var(--accent);font-size:var(--text-base)"));
check("firebase keys server-only, data proxied", !/AIza[0-9A-Za-z_-]{20,}/.test(read("scripts/config.js")) && read("api/firebase-data.js").includes("FIREBASE_LAUNDRY_API_KEY") && !read("api/site-config.js").includes("FIREBASE") && !read("api/firebase-config.js").includes("apiKey") && !read("scripts/config.js").includes("firebaseApp") && read("scripts/config.js").includes("watchFirebaseData") && read(".env.example").includes("FIREBASE_GRADES_API_KEY="));
check("codeql fixes", !read("scripts/presence.js").includes("Math.random") && read("scripts/presence.js").includes("getRandomValues") && !read("scripts/sgpa.js").includes("innerHTML") && read("scripts/messages.js").trim() === "// Removed.");
check("font centralised one cta size", (read("styles/tokens.css").match(/--cta-size:/g) || []).length === 1 && read("styles/tokens.css").includes("--text-base:calc(var(--unit) * 13 * var(--text-scale))"));
check("profile batch branch, no app admin", read("profile.html").includes("batchYearSelect") && read("profile.html").includes("branchSelect") && read("scripts/profile.js").includes("batch_year") && read("scripts/config.js").includes("batchYearsAhead: 0") && read("scripts/admin-console.js").includes("adminBranchBatchPill(user)") && !read("scripts/admin-console.js").includes("APP_DOWNLOAD") && !read("scripts/config.js").includes("app_downloads") && read("api/android-app.js").includes("404"));
check("danger surfaces translucent red, delete confirm robust", read("styles/tokens.css").includes("--danger-bg:color-mix(in srgb,var(--cobalt-error) 16%,transparent)") && !read("styles/tokens.css").includes("--danger-bg:var(--cobalt-error-fill)") && read("scripts/admin-console.js").includes("syncDeleteBtn"));
check("admin lists refresh in place, no loading wipe", read("scripts/admin-console.js").includes("showAdminListLoading") && !read("scripts/admin-console.js").includes('list.innerHTML = "<p>Loading users...'));
check("cobalt ink palette both modes", ["#131316","#1B1B1E","#B4C5FF","#002A78","#FBF8FC","#F6F2F7","#004AC6","#ACBFFF"].every(c=>read("styles/tokens.css").includes(c)));
check("google button cobalt cta + mobile card first", read("styles/styles.css").includes(".signin-google{") && read("styles/styles.css").includes("background:var(--cta-bg);color:var(--cta-ink)") && !read("styles/material.css").includes(".signin-google") && read("styles/styles.css").includes(".signin-card{justify-self:stretch;order:1}"));
check("social preview logo", read("index.html").includes('og:image" content="https://www.thedayboard.me/api/app-icon?size=512&amp;v=20261231-fix1050"') && read("index.html").includes("twitter:image"));
check("light mode spacing tokens at root", read("styles/tokens.css").includes("}\n:root{\n  --spacing-scale:1;"));
check("central env config", read("api/_env.js").includes("ENV_VARS") && ["api/push.js","api/firebase-data.js","api/_music-search.js"].every(f=>!read(f).includes("process.env") && read(f).includes("_env.js")));

// Robust guards (irregularity 4): pattern-based, not exact wording, so
// a copy change cannot silently disable them. Each guards a named
// regression: hardcoded credentials, env fallback literals, server
// keys leaking to the browser, removed routes serving again, and
// nav glass drifting from the sitewide glass.
{
  const execFiles = [];
  for (const dir of ["scripts", "api"]) for (const f of readdirSync(new URL(`../${dir}`, import.meta.url)))
    if (f.endsWith(".js") || f.endsWith(".mjs")) execFiles.push(`${dir}/${f}`);
  for (const f of readdirSync(new URL("../", import.meta.url)))
    if (f.endsWith(".html")) execFiles.push(f);
  const all = execFiles.map((f) => [f, read(f)]);
  // Guards: Supabase ref/key literals creeping back into executing code.
  check("no hardcoded supabase ref/key in executing code",
    all.every(([, src]) => !/[a-z]{20}\.supabase\.co|sb_publishable_[A-Za-z0-9_-]{10,}/.test(src)));
  // Guards: process.env fallback literals for credentials/URLs.
  check("no env fallback literals in api",
    all.filter(([f]) => f.startsWith("api/")).every(([, src]) => !/process\.env\.\w+\s*\|\|\s*["']/.test(src) && !/DEFAULTS\s*=/.test(src)));
  // Guards: site-config leaking server-only keys to the browser.
  check("site-config never returns server keys",
    !/SERVICE_ROLE|VAPID_PRIVATE/.test(read("api/site-config.js").replace(/\/\/.*$/gm, "")));
  // Guards: removed feature routes serving content instead of 404.
  check("removed routes redirect to 404",
    ["split.html", "messages.html", "people.html"].every((f) => {
      try { return /404|location\.(replace|href)/.test(read(f)); } catch { return true; }
    }));
  // Guards: sitewide glass drifting from nav glass / nav changing.
  check("glass everywhere equals nav glass, nav pinned",
    (read("styles/tokens.css").match(/--glass-fill:var\(--nav-glass-fill\)/g) || []).length >= 2
    && read("styles/tokens.css").includes("--nav-control-fill:"));
  // Guards: push duplicating central constants again.
  check("push imports central PUSH/RATE_LIMITS",
    /import \{ PUSH, RATE_LIMITS \}/.test(read("api/push.js"))
    && !/const PUSH = \{/.test(read("api/push.js")));
  check("button font decreased, inputs stay 16",
    read("styles/tokens.css").includes("--cta-size:var(--text-14)") && read("styles/tokens.css").includes("--text-input:var(--text-16)"));
  check("JS template primaries use btn-primary only",
    all.filter(([f])=>f.startsWith("scripts/")&&f.endsWith(".js")).every(([,src])=>!/class="(primary-button|admin-primary-btn) btn-primary"/.test(src)));
  check("pills desktop, dropdowns mobile only, weekend grey",
    read("curriculum.html").includes('id="branchTabs"') && read("styles/academic-view.css").includes(".branch-tabs,.semester-tabs{display:none}")
    && read("styles/dates.css").includes(".date-day.is-weekend:not(.is-holiday)") && read("styles/dates.css").includes("background:var(--tint-muted-17-glass-tint)"));
  check("avatar alt decorative, item photo descriptive",
    !read("profile.html").includes('alt="Profile photo') && read("scripts/lost-found.js").includes("Photo of ${escapeHtml(item.title)}") && read("scripts/listen.js").includes('class="listen-thumb"'));
  check("no countering override comments",
    all.filter(([f])=>!f.includes("smoke-test")).every(([,src])=>!/countering/i.test(src)));
  check("solo primary full width, dusk cta tokens",
    read("styles/material.css").includes("html body .btn-primary:only-child") && /data-theme="dusk"[^}]*--cta-bg:/.test(read("styles/tokens.css")) && read("styles/material.css").includes("min-height:var(--cta-min-height)"));
  check("dock reduced-motion filled",
    read("styles/nav-rail.css").includes("prefers-reduced-motion: reduce") && !/@media \(prefers-reduced-motion: reduce\) \{\s*\}/.test(read("styles/nav-rail.css")));
  check("dock body padding single canonical",
    (read("styles/material.css").match(/body\{padding-bottom:calc\(var\(--dock-height\)/g)||[]).length===0 && read("styles/nav-rail.css").includes("body { padding-bottom:calc(var(--dock-height)"));
  check("breakpoint 540 merged into 560",
    all.every(([,src])=>!/max-width: ?540px/.test(src)));
  check("mobile fluid blocks merged",
    !read("styles/material.css").includes("Mobile full-space v778") && (read("styles/material.css").match(/Mobile fluid layout/g)||[]).length===1);
  check("student tools copy button about removed",
    all.filter(([f])=>!f.includes("smoke-test")).every(([,src])=>!/student tools/i.test(src))
    && !read("scripts/animations.js").includes("Copy link")
    && !read("scripts/animations.js").includes("btn-copy-flip")
    && !read("scripts/animations.js").includes("micro-selection-toolbar")
    && read("about.html").includes("/404")
    && !read("scripts/site-sections.js").includes('id: "about"')
    && !read("sitemap.xml").includes("/about"));
}
check("batch branch prompt + nav no flash v1033",
    read("scripts/nav.js").includes("ensureBatchBranch") && read("scripts/nav.js").includes("pendingBatchBranch")
    && !read("signin.html").includes("signinBatchBranch") && !read("scripts/signin.js").includes("pendingBatchBranch")
    && read("styles/material.css").includes("html:not(.nav-built) .nav")
    && read("scripts/site-shell.js").includes("html:not(.nav-built) .nav")
    && read("scripts/nav.js").includes('classList.add("nav-built")'));
check("v1036 refresh in place + delete layout",
  !read("scripts/lost-found.js").includes('listings.innerHTML = "";')
  && !read("scripts/coding-leaderboard.js").includes('rows.innerHTML = "";')
  && read("scripts/placements.js").includes("if (placements.length) return")
  && read("scripts/dates.js").includes("result.error && dates.length")
  && read("scripts/live-updates.js").includes("stale.forEach")
  && read("admin.html").includes("admin-user-modal-main")
  && read("admin.html").includes('id="modalDeleteUserMessage"')
  && !read("admin.html").includes('id="modalDeleteUserBtn" class="admin-danger-btn" disabled')
  && read("scripts/admin-console.js").includes("exact email")
  && read("styles/admin-console.css").includes(".admin-user-modal-form"));
check("v1038 delete clickable + calendar readable weekend grey",
  !read("styles/admin-console.css").includes(".admin-danger-btn:not(.is-ready) { opacity")
  && read("scripts/admin-console.js").includes("deleteEmails().includes(typed)")
  && read("scripts/admin-console.js").includes('"keyup", "paste", "focus", "blur"')
  && read("styles/dates.css").includes("html body .date-day.is-break,")
  && read("styles/dates.css").includes("color: var(--active-ink); }")
  && read("styles/dates.css").includes("background: color-mix(in srgb, var(--muted) 24%, transparent)"));
check("v1039 blank page hardening",
  read("scripts/site-shell.js").includes("revealContentEarly")
  && !read("scripts/site-shell.js").includes('classList.add("dayboard-ready", "nav-built")')
  && read("scripts/site-shell.js").includes("__dayboardNavStarted")
  && read("scripts/site-shell.js").includes("site-chrome.js")
  && read("scripts/section-visibility.js").includes("applyVisibility(cachedRows, true)")
  && read("scripts/section-visibility.js").includes('currentSection === "home"')
  && read("scripts/site-navigation.js").includes("never blank the whole nav"));
check("v1040 delete no native popup + favicon crawlable",
  read("scripts/admin-console.js").includes("Press and hold to delete user")
  && !read("scripts/admin-console.js").includes("window.confirm(`Delete ${emails[0]}")
  && read("robots.txt").includes("Allow: /api/app-icon")
  && !read("index.html").includes("Student Tools"));
check("v1042 hold-to-delete hint + visible fill, no click-again step",
  read("admin.html").includes("Press and hold to delete user")
  && !read("scripts/admin-console.js").includes("Click again")
  && read("scripts/admin-console.js").includes("anim-hold-short")
  && read("scripts/animations.js").includes("anim-hold-short")
  && read("scripts/animations.js").includes("Press and hold to confirm")
  && read("styles/material.css").includes(".anim-hold{position:relative;overflow:hidden")
  && read("database/migrations/supabase-migration-delete-user-query-destination-20261231.sql").includes("perform set_config('storage.allow_delete_query'"));
check("v1044 audit broken code + batch popup after sign-in",
  !read("scripts/listen.js").includes("visibilityBusy")
  && !read("scripts/home-dashboard.js").includes("updatedLabel")
  && read("scripts/nav.js").includes("batch-branch-prompt")
  && read("scripts/nav.js").includes("Pick your batch and branch")
  && !read("signin.html").includes("Select batch")
  && read("scripts/config.js").includes("@supabase/supabase-js@2.49.4")
  && !read("scripts/config.js").includes("supabase-js@2\"")
  && (read("sw.js").match(/profile-utils\.js/g) || []).length === 1
  && !read("scripts/jam-multi-speaker.js").includes("const esc =")
  && !read("api/push.js").includes("subscriptionsForUsers")
  && read("vercel.json").includes("Content-Security-Policy-Report-Only")
  && read("database/migrations/supabase-migration-lock-internal-functions-20261231.sql").includes("game_bracket_advance"));
check("v1045 complete-profile non-cancellable",
  read("scripts/nav.js").includes("Complete your profile")
  && read("scripts/nav.js").includes("Save and continue")
  && !read("scripts/nav.js").includes("bbLater")
  && !read("scripts/nav.js").includes("batchPromptDismissed")
  && !read("scripts/config.js").includes("batchPromptDismissed")
  && !read("styles/material.css").includes("batch-branch-later"));
check("v1046 popup blur scroll-lock deleted-cache",
  read("styles/material.css").includes(".batch-branch-prompt{position:fixed;inset:0;z-index:var(--z-modal);display:grid;place-items:center;background:var(--scrim);backdrop-filter:var(--glass-blur-sm)")
  && read("styles/material.css").includes("html:has(.admin-modal:not([hidden]),.cmdk-modal:not([hidden]),.crop-modal:not([hidden]),.batch-branch-prompt,.call-overlay:not([hidden]):not(.is-minimised),dialog[open])")
  && read("styles/material.css").includes("html.batch-branch-open,html.batch-branch-open body{overflow:hidden")
  && read("scripts/nav.js").includes("cachedProfile.id !== sessionUserId")
  && !read("scripts/nav.js").includes("bbLater"));
check("v1047 mobile footer clears dock",
  read("styles/material.css").includes("@media(min-width:901px){body{padding-bottom:env(safe-area-inset-bottom)}}")
  && read("styles/material.css").includes("@media(max-width:900px){html:not(.has-quick-nav) body{padding-bottom:env(safe-area-inset-bottom)}}")
  && !/(^|\n)body\{padding-bottom:env\(safe-area-inset-bottom\)\}/.test(read("styles/material.css"))
  && read("styles/nav-rail.css").includes("html.has-quick-nav body { padding-bottom:calc(var(--dock-height) + var(--dock-offset) + var(--space-6) + env(safe-area-inset-bottom)); }")
  && read("scripts/site-shell.js").includes('root.classList.add("has-quick-nav")')
  && read("scripts/site-shell.js").includes("(staff|offline|404)")
  && read("styles/nav-rail.css").includes("html.keyboard-open body { padding-bottom:0; }")
  && (read("styles/material.css").match(/body\{padding-bottom:calc\(var\(--dock-height\)/g) || []).length === 0);
check("v1050 signed-out profile redirects, no old create card",
  !read("profile.html").includes("Create your profile")
  && !read("profile.html").includes("profileAuthGate")
  && !read("scripts/profile.js").includes("startGoogleOAuth")
  && read("scripts/profile.js").includes("redirectToSignIn()")
  && read("scripts/profile.js").includes('new URL("/signin", location.href)'));
console.log(failures ? `\n${failures} failure(s)` : "\nall smoke tests passed");
process.exit(failures ? 1 : 0);


check("v1027 sensible buttons translucent blink big emoji", !read("styles/material.css").includes(".admin-user-actions,.admin-data-actions") && read("styles/material.css").includes(".admin-user-actions>button{flex:0 0 auto") && !read("styles/games.css").includes("background:var(--red);border-color:var(--red)") && read("styles/games.css").includes(".memory-card{font-size:var(--text-44)}"));

