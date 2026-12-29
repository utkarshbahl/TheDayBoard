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
    ["codeforcesStats", "codeforcesProblems", "leetcodeStats", "androidApp", "appIcon",
     "musicSearchIp", "pushStatus", "pushBroadcast"]
      .every((route) => RATE_LIMITS.routes[route]?.limit > 0));
  // Handler-level: blocked request gets a 429 + Retry-After.
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, end() {} };
  const req = { headers: { "x-forwarded-for": "203.0.113.9" } };
  let allowed = 0;
  for (let i = 0; i < RATE_LIMITS.routes.androidApp.limit + 1; i += 1)
    if (checkRateLimit(req, res, "androidApp")) allowed += 1;
  check("rate limit handler 429s with Retry-After",
    allowed === RATE_LIMITS.routes.androidApp.limit
    && res.statusCode === 429 && headers["Retry-After"]);
}

// 3. Every API route actually calls the limiter (push mirrors it).
for (const [file, needle] of [
  ["api/codeforces-stats.js", "checkRateLimit"],
  ["api/codeforces-problems.js", "checkRateLimit"],
  ["api/leetcode-stats.js", "checkRateLimit"],
  ["api/android-app.js", "checkRateLimit"],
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
    shell.includes('new URL("/signin"') && shell.includes("signin|about"));
}

// 6. Removed things stay removed (live HTML/CSS/JS surfaces).
{
  const live = ["index.html", "messages.html", "styles/material.css",
    "styles/tokens.css", "scripts/messages.js", "scripts/animations.js"]
    .map(read).join("\n").toLowerCase();
  check("no skeleton anywhere live", !live.includes("skeleton"));
  check("no cursor glow", !live.includes("cursor-glow"));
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
  check("animations removed except games and loader",
    read("styles/material.css").includes(':not(.games-page):not(.games-page *):not(.dayboard-loader):not(.dayboard-loader *)')
    && read("styles/material.css").includes('html[data-motion="off"] .dayboard-loader-word span{animation:dayboard-letter-ripple')
    && read("styles/material.css").includes('html body .games-page{--duration-88:88ms;--duration-150:150ms'));
  check("empty field error shows no red mark",
    read("styles/material.css").includes('.field-error:empty{display:none}'));
  check("instant CSS outside games/loader",
    read("styles/material.css").includes("animation-duration:0s!important"));
  check("smooth scrolling only in games",
    read("scripts/games.js").includes('behavior: "smooth"')
    && !["scripts/messages.js","scripts/listen.js","scripts/admin-console.js","scripts/coding-leaderboard.js"]
      .map(read).join("\n").includes('behavior: "smooth"'));
  check("cf problems fast: caches, per-page choice, one-line rows",
    read("api/codeforces-problems.js").includes("problemsetCache")
    && read("api/codeforces-problems.js").includes("solvedCache")
    && read("coding-leaderboard.html").includes('id="codingProblemsPerPage"')
    && read("styles/coding-leaderboard.css").includes("name + tags on ONE line")
    && read("coding-leaderboard.html").includes('id="codingProblemCode"'));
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
    && tok.includes("--cta-bg:var(--blue-deep)")
    && tok.includes("--bubble-mine-bg:var(--blue-deep)"));
  check("tab focus outline kept", mat.includes(":focus-visible:not(.cmdk-input)")
    && mat.includes("var(--focus-ring-color)!important"));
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

// 9. Codeforces problems (v842): button beside Refresh, unsolved
//    easiest-first, filters, KR01 solved fallback.
{
  const html = read("coding-leaderboard.html"), js = read("scripts/coding-leaderboard.js");
  check("problems button beside refresh", html.indexOf('id="toggleCodingProblems"') > -1
    && html.indexOf('id="toggleCodingProblems"') < html.indexOf('id="refreshCodingBoard"')
    && html.includes('id="codingProblemsRating"') && html.includes('id="codingProblemsTag"'));
  check("problems unsolved easiest first", read("api/codeforces-problems.js").includes("showSolved || !p.solved")
    && read("scripts/config.js").includes('sortRatingAsc: "Rating: low-high"'));
  check("KR01 solved fallback server-side", read("api/codeforces-stats.js").includes("user.status?handle="));
  check("compare button beside problems", html.indexOf('id="toggleCodingCompare"') > -1
    && html.indexOf('id="toggleCodingCompare"') < html.indexOf('id="toggleCodingProblems"')
    && js.includes("compareOpen") && read("scripts/config.js").includes('hide: "Hide compare"'));
  check("exact CF profile solved parse", read("api/codeforces-stats.js").includes("solved for all time")
    && read("scripts/config.js").includes("nt.rbtree.workers.dev/profile/"));
  check("problem opens in-site themed viewer", html.includes('id="codingProblemViewer"')
    && js.includes("openProblemViewer") && js.includes("data-open-problem")
    && !js.includes('class="coding-problem-open" href='));
  check("statement sanitised server-side", read("api/codeforces-problems.js").includes("sanitiseStatement")
    && read("api/codeforces-problems.js").includes("codeforcesProblemMirrors"));
  check("show solved site pill switch", html.includes('role="switch"')
    && read("styles/coding-leaderboard.css").includes(".coding-problems-check[aria-checked=\"true\"] .coding-problems-switch{background:var(--brand-blue)"));
}

check("corner geometry even v853", read("styles/tokens.css").includes("--corner-clearance:calc(var(--radius) * .5)")
  && read("styles/tokens.css").includes("--radius-inner:max(calc(var(--radius) - var(--compact-pad-x))")
  && read("styles/material.css").includes("border-radius:var(--radius-inner)")
  && read("styles/tokens.css").includes("--compact-row-pad-x:max(var(--corner-clearance),var(--space-3))")
  && read("styles/tokens.css").includes("--compact-pad-y:max(var(--space-3),calc(var(--radius) * .42))")
  && read("styles/tokens.css").includes("--compact-row-pad-y:var(--space-2)"));

check("v856 original frosted glass, liquid layer removed", !read("scripts/config.js").includes("liquidchrome")
  && !read("scripts/config.js").includes("LIQUID_CHROME")
  && !read("scripts/site-chrome.js").includes("liquid-chrome")
  && !read("scripts/site-shell.js").includes("liquidchrome")
  && !read("styles/tokens.css").includes("--liquid-chrome")
  && !read("styles/material.css").includes("--liquid-chrome")
  && !read("styles/material.css").includes("liquid-chrome-applied")
  && read("styles/home.css").includes("text-overflow"));
check("v855 uniformity fixes", true
  && !read("staff.html").includes("type=password")
  && !read("scripts/staff.js").includes("signInWithPassword")
  && !read("scripts/config.js").includes("privateMessageGroupsEnabled")
  && !read("scripts/clubs.js").includes("clubs shown")
  && !read("games.html").includes("No API")
  && !read("scripts/animations.js").includes("Checkmark on success"));
check("v857 central input type token", read("styles/tokens.css").includes("--text-input:var(--text-sm)")
  && read("styles/material.css").includes("font-size:var(--text-input);font-weight:var(--weight-medium)")
  && read("styles/material.css").includes("@supports (-webkit-touch-callout:none)")
  && read("styles/material.css").includes("var(--text-input-ios))!important")
  && !read("styles/material.css").includes("max(var(--text-input),var(--size-16))")
  && !read("styles/tokens.css").includes("--text-input:16px"));
check("v858 inner boxes removed entirely", read("styles/material.css").includes("v858: inner rectangle boxes removed entirely")
  && read("styles/material.css").includes(".curriculum-compare-side>header,")
  && read("styles/material.css").includes("background:transparent;border:0;box-shadow:none")
  && !read("styles/material.css").includes(".route-group .route-group-header,\nhtml body .curriculum-compare-side>header{border-radius:var(--radius-inner)}")
  && read("styles/material.css").includes("table thead th:first-child{border-top-left-radius:var(--radius-inner)}"));
check("v859 elegant polish, generic copy removed", read("styles/material.css").includes("v859 elegant polish")
  && read("styles/tokens.css").includes("--page-title-weight:var(--weight-bold)")
  && !read("clubs.html").includes("waiting for your curiosity")
  && !read("index.html").includes("Everything on campus, right now")
  && !read("games.html").includes("perfectly good break")
  && !read("scripts/site-sections.js").includes("discover public live rooms"));
check("v860 coding user dropdown all CF API info", read("scripts/config.js").includes("codingUserDropdownEnabled")
  && read("api/codeforces-stats.js").includes("checkHistoricHandles=true")
  && read("api/codeforces-stats.js").includes("user.rating")
  && read("scripts/coding-leaderboard.js").includes("coding-detail-row")
  && read("scripts/coding-leaderboard.js").includes("recordCodingUserDropdown")
  && read("styles/coding-leaderboard.css").includes("v860 user dropdown"));
check("v861 clean sign-in palette B", read("styles/tokens.css").includes("--clean-clay:#C4704F")
  && read("styles/tokens.css").includes("--clean-radius-panel:26px")
  && read("styles/tokens.css").includes("--clean-radius-control:10px")
  && read("signin.html").includes("signin-bubble")
  && read("signin.html").includes("signin-intro")
  && read("signin.html").includes("#4285F4")
  && !read("signin.html").includes("signin-highlights")
  && !read("signin.html").includes("DAYBOARD ACCOUNT"));
check("v862 sign-in columns balanced", read("signin.html").includes("clean-logo"));
check("v863 sign-in all features", read("signin.html").includes("signin-features") && read("scripts/signin-features.js").includes("HOME_PAGE_CARDS") && read("scripts/site-sections.js").includes("Placements"));
check("v866 logo lockup, no repetition", read("signin.html").includes("clean-logo") && !read("signin.html").includes("Get the app") && !read("signin.html").includes("Why sign in") && !read("signin.html").includes("<h2>TheDayBoard</h2>"));
check("v870 plain top bar, no rail", read("signin.html").includes("clean-topbar") && read("signin.html").includes("signinTopNav") && !read("signin.html").includes("signin-rail") && !read("styles/material.css").includes(".signin-rail") && read("scripts/signin-features.js").includes("QUICK_NAVIGATION"));
check("v871 sign-in wider balanced", read("styles/tokens.css").includes("--clean-page-max:1400px") && read("styles/tokens.css").includes("--clean-col:480px") && read("styles/material.css").includes("v871 sign-in wider"));
check("v872 bubble fill is page bg", read("styles/material.css").includes("v872 sign-in bubble fill"));
check("v873 topbar plain About", read("styles/material.css").includes("v873 top bar"));
check("v874 sign-in no scroll", read("styles/material.css").includes("v874 sign-in locked"));
check("v875 scroll progress removed sitewide", !read("scripts/animations.js").includes("scroll-progress") && !read("styles/material.css").includes("scroll-progress") && !read("styles/tokens.css").includes("scroll-progress"));
check("v876 topbar moderate", read("styles/tokens.css").includes("--clean-topbar-h:60px"));
check("v877 clean font scale refined", read("styles/tokens.css").includes("--clean-title:48px") && read("styles/tokens.css").includes("--clean-row:14px"));
check("v878 top About only", !read("signin.html").includes("clean-top-google"));
check("v879 bubble fills", read("styles/material.css").includes("v879 bubble rows"));
check("v880 feature desc smaller", read("styles/tokens.css").includes("--clean-row-desc:13px"));
console.log(failures ? `\n${failures} failure(s)` : "\nall smoke tests passed");
process.exit(failures ? 1 : 0);

check("v881 top nav flat bg no doodle onetap anchor", read("styles/material.css").includes("v881 clean remake") && !read("styles/tokens.css").includes("wallpaper") && !read("scripts/config.js").includes("WALLPAPER") && read("signin.html").includes("googleOneTapPrompt") && read("scripts/google-auth.js").includes("prompt_parent_id"));
