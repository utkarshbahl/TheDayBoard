import { supabase } from "./supabase.js";
import { CODING, EXTERNAL_URLS, RPCS, STORAGE_KEYS, TABLES, SITE_SETTING_KEYS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261226-groupmealsearchgrouptripstatus726";
import { fetchAllRows } from "./helpers.js?v=20261226-groupmealsearchgrouptripstatus726";

const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
let profiles = [];
let compareEnabled = true;
let copyProfileEnabled = true;
const CP = CODING.copyProfile ?? {};
let lastScores = new Map();
let lastCampus = new Map();
let compareCountedKey = "";
const escapeHTML = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const format = (value) => value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString();

let profilesInFlight = null;
let lastStatsAt = 0;
function loadProfiles(force = false) {
  // In-flight dedupe: page open + Refresh together make one load.
  if (profilesInFlight) return profilesInFlight;
  profilesInFlight = loadProfilesNow(force)
    .finally(() => { profilesInFlight = null; });
  return profilesInFlight;
}
async function loadProfilesNow(force = false) {
  rows.innerHTML = `<tr><td colspan="7">${CODING.labels.loading}</td></tr>`;
  const { data, error } = await fetchAllRows((from, to) => supabase.rpc(RPCS.codingLeaderboardProfiles).range(from, to));
  if (error) throw error;
  profiles = data || [];
  if (!profiles.length) {
    rows.innerHTML = '<tr><td colspan="7">No coding profiles yet. Be the first to connect yours.</td></tr>';
    return;
  }
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td class="coding-student"><span class="coding-student-copy${p.username ? " has-username" : ""}"><span class="coding-rank" aria-label="Rank pending">—</span><strong>${escapeHTML(p.display_name || (p.username ? `@${p.username}` : "Student"))}</strong>${p.display_name && p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</span><button class="coding-detail-toggle" type="button" aria-expanded="false" aria-label="Show coding details for ${escapeHTML(p.display_name || p.username || "student")}">Details</button>${p.username ? `<button class="coding-copy-profile" type="button" data-copy-profile="${escapeHTML(p.user_id)}" ${copyProfileEnabled ? "" : "hidden"}>${escapeHTML(CP.label ?? "")}</button>` : ""}</td><td class="campus-rating">\u2014</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}<small class="cf-rating">Loading…</small></td><td class="cf-solved">—</td><td>${p.leetcode_username ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.leetcodeProfile}${encodeURIComponent(p.leetcode_username)}/">${escapeHTML(p.leetcode_username)}</a>` : "—"}<small class="lc-rating">Loading…</small></td><td class="lc-solved">—</td></tr>`).join("");
  renderCompareOptions();
  boardStatus.textContent = CODING.labels.updating;
  void loadStats(profiles, force);
}

rows.addEventListener("click", async (event) => {
  const copyBtn = event.target.closest("[data-copy-profile]");
  if (copyBtn) {
    const person = profiles.find((p) => p.user_id === copyBtn.dataset.copyProfile);
    if (!person?.username || !copyProfileEnabled) return;
    const score = lastScores.get(person.user_id) || {};
    const campus = lastCampus.get(person.user_id);
    const rank = copyBtn.closest("tr")?.cells?.[0]?.textContent?.trim();
    const fill = (text, values) => Object.entries(values)
      .reduce((out, [k, v]) => out.replaceAll(`{${k}}`, v), text ?? "");
    const lines = [fill(CP.heading, { username: person.username })];
    if (rank && rank !== "\u2014") lines.push(fill(CP.rankLine, { rank }));
    if (campus != null) lines.push(fill(CP.campusLine, { value: campus.toFixed(1) }));
    if (person.codeforces_handle) lines.push(fill(CP.cfLine, {
      handle: person.codeforces_handle,
      rating: score.cfRating == null ? CP.missing : format(score.cfRating),
      solved: score.cfSolved == null ? CP.missing : format(score.cfSolved) }));
    if (person.leetcode_username) lines.push(fill(CP.lcLine, {
      handle: person.leetcode_username,
      rating: score.lcRating == null ? CP.missing : format(score.lcRating),
      solved: score.lcSolved == null ? CP.missing : format(score.lcSolved) }));
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      copyBtn.textContent = CP.copied;
      void supabase.rpc(RPCS.recordCodingCopyProfile).then(() => {}, () => {});
    } catch { copyBtn.textContent = CP.failed; }
    setTimeout(() => { copyBtn.textContent = CP.label; }, CP.feedbackMs ?? 1600);
    return;
  }
  const toggle = event.target.closest(".coding-detail-toggle");
  if (!toggle) return;
  const row = toggle.closest("tr[data-user]");
  const expanded = row.classList.toggle("coding-expanded");
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.textContent = expanded ? "Hide" : "Details";
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rowFor = (person) => rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
const fetchJSON = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(CODING.requestTimeoutMs) });
  if (!response.ok) throw new Error("Unavailable");
  return response.json();
};
// Last known stats paint instantly on revisit; fresh values replace them.
function readCache() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.codingStatsCache) || "{}"); } catch { return {}; }
}
function writeCache(cache) {
  try { localStorage.setItem(STORAGE_KEYS.codingStatsCache, JSON.stringify(cache)); } catch {}
}
function paint(person, score) {
  const row = rowFor(person);
  if (!row) return;
  if (person.codeforces_handle && score.cfLabel) row.querySelector(".cf-rating").textContent = score.cfLabel;
  if (score.cfSolved != null) row.querySelector(".cf-solved").textContent = format(score.cfSolved);
  if (person.leetcode_username && score.lcLabel) row.querySelector(".lc-rating").textContent = score.lcLabel;
  if (score.lcSolved != null) row.querySelector(".lc-solved").textContent = format(score.lcSolved);
  if (compareSelection()) renderCompare();
}
let statsInFlight = null;
function loadStats(people, force = false) {
  if (statsInFlight) return statsInFlight;
  statsInFlight = loadStatsNow(people, force)
    .finally(() => { statsInFlight = null; });
  return statsInFlight;
}
async function loadStatsNow(people, force = false) {
  boardStatus.textContent = CODING.labels.updating;
  const cache = readCache();
  const scores = new Map();
  lastScores = scores;
  const fresh = (key) => !force && cache[key] && Date.now() - cache[key].at < CODING.statsCacheMs;
  for (const person of people) {
    const score = { cfRating: null, lcRating: null };
    const cf = cache[`cf:${person.codeforces_handle}`];
    const lc = cache[`lc:${person.leetcode_username}`];
    if (cf) Object.assign(score, cf.data);
    if (lc) Object.assign(score, lc.data);
    scores.set(person.user_id, score);
    paint(person, score);
  }
  const save = (key, data) => { cache[key] = { at: Date.now(), data }; writeCache(cache); };

  // Ratings (what ranking needs) all in parallel: ONE batched Codeforces
  // user.info for every handle + every LeetCode profile at once.
  const cfPeople = people.filter((person) => person.codeforces_handle && !fresh(`cf:${person.codeforces_handle}`));
  const lcPeople = people.filter((person) => person.leetcode_username && !fresh(`lc:${person.leetcode_username}`));
  const cfInfo = (async () => {
    if (!cfPeople.length) return;
    try {
      const handles = cfPeople.map((person) => encodeURIComponent(person.codeforces_handle)).join(";");
      const info = await fetchJSON(`${EXTERNAL_URLS.codeforcesApi}user.info?handles=${handles}`);
      if (info.status !== "OK") throw new Error("Unavailable");
      const byHandle = new Map(info.result.map((user) => [String(user.handle).toLowerCase(), user]));
      for (const person of cfPeople) {
        const user = byHandle.get(person.codeforces_handle.toLowerCase());
        const score = scores.get(person.user_id);
        if (!user) { score.cfLabel = "Unavailable"; }
        else {
          score.cfRating = user.rating == null || !Number.isFinite(Number(user.rating)) ? null : Number(user.rating);
          score.cfLabel = `${user.rank || "Unrated"}${score.cfRating != null ? ` \u00b7 ${format(score.cfRating)}` : ""}`;
        }
        paint(person, score);
      }
    } catch {
      for (const person of cfPeople) { scores.get(person.user_id).cfLabel = "Unavailable"; paint(person, scores.get(person.user_id)); }
    }
  })();
  // ONE batched LeetCode request for everyone (server fans out in
  // parallel + CDN-caches), instead of one serverless call per person.
  const lcAll = (async () => {
    if (!lcPeople.length) return;
    try {
      const names = lcPeople.map((person) => encodeURIComponent(person.leetcode_username)).join(",");
      const batch = await fetchJSON(`${EXTERNAL_URLS.leetcodeStatsApi}?usernames=${names}`);
      const byName = new Map((batch.results || []).map((entry) => [String(entry.username).toLowerCase(), entry]));
      for (const person of lcPeople) {
        const score = scores.get(person.user_id);
        const stats = byName.get(person.leetcode_username.toLowerCase());
        if (!stats || stats.error) { score.lcLabel = "Unavailable"; }
        else {
          score.lcRating = stats.rating == null || !Number.isFinite(Number(stats.rating)) ? null : Number(stats.rating);
          score.lcLabel = score.lcRating != null ? format(score.lcRating) : "No contest rating";
          score.lcSolved = Number(stats.solved || 0);
          save(`lc:${person.leetcode_username}`, { lcRating: score.lcRating, lcLabel: score.lcLabel, lcSolved: score.lcSolved });
        }
        paint(person, score);
      }
    } catch {
      for (const person of lcPeople) { scores.get(person.user_id).lcLabel = "Unavailable"; paint(person, scores.get(person.user_id)); }
    }
  })();
  await Promise.all([cfInfo, lcAll]);
  rankPeople(people, scores);
  void maybeRecordOwnRating();

  // Solved counts are context only, so they never block ranking. Codeforces
  // allows ~1 request/2s, so stagger those in the background.
  const cfSolvedPeople = people.filter((person) => person.codeforces_handle);
  for (const person of cfSolvedPeople) {
    const score = scores.get(person.user_id);
    const solvedEntry = cache[`cf:${person.codeforces_handle}`];
    if (!force && solvedEntry?.data?.cfSolved != null && Date.now() - solvedEntry.at < CODING.solvedCacheMs) {
      save(`cf:${person.codeforces_handle}`, { cfRating: score.cfRating, cfLabel: score.cfLabel, cfSolved: score.cfSolved ?? solvedEntry.data.cfSolved });
      continue;
    }
    try {
      const submissions = await fetchJSON(`${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(person.codeforces_handle)}`);
      if (submissions.status === "OK") {
        // Profile total: every accepted submission counts, repeats
        // included — never a unique-problem count (CODING config).
        // LeetCode above already uses its "All" accepted total.
        score.cfSolved = submissions.result
          .filter((item) => item.verdict === "OK").length;
        paint(person, score);
      }
    } catch {}
    save(`cf:${person.codeforces_handle}`, { cfRating: score.cfRating, cfLabel: score.cfLabel, cfSolved: score.cfSolved ?? null });
    if (person !== cfSolvedPeople[cfSolvedPeople.length - 1]) await pause(CODING.codeforcesStatusGapMs);
  }
  lastStatsAt = Date.now();
  boardStatus.textContent = CODING.labels.ranked;
}
function rankPeople(people, scores) {
  const percentiles = { cfRating: new Map(), lcRating: new Map() };
  for (const key of Object.keys(percentiles)) {
    const rated = people
      .map((person) => ({ id: person.user_id, rating: scores.get(person.user_id)?.[key] }))
      .filter((entry) => Number.isFinite(entry.rating))
      .sort((a, b) => b.rating - a.rating);
    for (let first = 0; first < rated.length;) {
      let last = first;
      while (last + 1 < rated.length && rated[last + 1].rating === rated[first].rating) last++;
      const averageRank = (first + last) / 2;
      const percentile = rated.length === 1 ? 50 : 100 * (rated.length - 1 - averageRank) / (rated.length - 1);
      for (let index = first; index <= last; index++) percentiles[key].set(rated[index].id, percentile);
      first = last + 1;
    }
  }
  const ranked = people.map((person) => {
    const values = Object.values(percentiles).map((map) => map.get(person.user_id)).filter(Number.isFinite);
    return { person, score: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
  }).sort((a, b) => {
    if (a.score == null) return b.score == null ? 0 : 1;
    if (b.score == null) return -1;
    return b.score - a.score;
  });
  let rank = 0;
  ranked.forEach((entry, index) => {
    const row = rows.querySelector(`[data-user="${CSS.escape(entry.person.user_id)}"]`);
    if (!row) return;
    if (index === 0 || entry.score == null || entry.score !== ranked[index - 1].score) rank = index + 1;
    const rankLabel = String(rank).padStart(CODING.rankPadLength, "0");
    row.cells[0].textContent = rankLabel;
    const inlineRank = row.querySelector(".coding-rank");
    if (inlineRank) { inlineRank.textContent = rankLabel; inlineRank.setAttribute("aria-label", `Rank ${rank}`); }
    rows.append(row);
    lastCampus.set(entry.person.user_id, entry.score);
    row.querySelector(".campus-rating").innerHTML = entry.score == null
      ? "Unranked"
      : `${entry.score.toFixed(1)}<small>${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length} platform${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length === 1 ? "" : "s"}</small>`;
  });
  boardStatus.textContent = CODING.labels.updating;
  if (compareSelection()) renderCompare();
}

// Compare (CODING.compare): pick two @usernames, side-by-side plain
// rows from the same live values as the board (no extra fetching).
const compareEl = document.querySelector("#codingCompare");
const compareFirst = document.querySelector("#codingCompareFirst");
const compareSecond = document.querySelector("#codingCompareSecond");
const compareClear = document.querySelector("#codingCompareClear");
const compareResult = document.querySelector("#codingCompareResult");
function compareSelection() {
  if (!compareEnabled || !compareFirst?.value || !compareSecond?.value) return null;
  if (compareFirst.value === compareSecond.value) return null;
  return [compareFirst.value, compareSecond.value];
}
function renderCompareOptions() {
  if (!compareEl) return;
  const labels = CODING.compare.labels;
  document.querySelector("#codingCompareTitle").textContent = labels.title;
  document.querySelector("#codingCompareVersus").textContent = labels.versus;
  compareClear.textContent = labels.clear;
  const people = profiles.filter((person) => person.username);
  const options = (placeholder) => `<option value="">${escapeHTML(placeholder)}</option>`
    + people.map((person) => `<option value="${escapeHTML(person.user_id)}">@${escapeHTML(person.username)}</option>`).join("");
  const keep = [compareFirst.value, compareSecond.value];
  compareFirst.innerHTML = options(labels.pickFirst);
  compareSecond.innerHTML = options(labels.pickSecond);
  compareFirst.value = keep[0]; compareSecond.value = keep[1];
  compareEl.hidden = !compareEnabled || people.length < 2;
  renderCompare();
}
function compareValue(person, key) {
  const score = lastScores.get(person.user_id) || {};
  if (key === "campus") {
    const value = lastCampus.get(person.user_id);
    return value == null ? null : Number(value.toFixed(1));
  }
  if (key === "cfRating") return person.codeforces_handle ? score.cfRating ?? null : null;
  if (key === "cfSolved") return person.codeforces_handle ? score.cfSolved ?? null : null;
  if (key === "lcRating") return person.leetcode_username ? score.lcRating ?? null : null;
  if (key === "lcSolved") return person.leetcode_username ? score.lcSolved ?? null : null;
  return null;
}
function renderCompare() {
  if (!compareResult) return;
  const labels = CODING.compare.labels;
  compareClear.hidden = !(compareFirst.value || compareSecond.value);
  if (!compareEnabled) { compareResult.textContent = labels.off; return; }
  if (!compareFirst.value || !compareSecond.value) {
    compareResult.textContent = labels.pickBoth; return;
  }
  if (compareFirst.value === compareSecond.value) {
    compareResult.textContent = labels.samePerson; return;
  }
  const pair = [compareFirst.value, compareSecond.value]
    .map((id) => profiles.find((person) => person.user_id === id));
  if (pair.some((person) => !person)) { compareResult.textContent = labels.pickBoth; return; }
  const countedKey = pair.map((person) => person.user_id).sort().join(":");
  if (countedKey !== compareCountedKey) {
    compareCountedKey = countedKey;
    void supabase.rpc(RPCS.recordCodingCompare).then(() => {}, () => {});
  }
  const header = `<div class="coding-compare-row"><span></span>${pair.map((person) => `<strong>@${escapeHTML(person.username)}</strong>`).join("")}</div>`;
  const rowsHtml = CODING.compare.rows.map(([key, label]) => {
    const values = pair.map((person) => compareValue(person, key));
    const cells = pair.map((person, index) => {
      const hasProfile = key.startsWith("cf") ? person.codeforces_handle
        : key.startsWith("lc") ? person.leetcode_username : true;
      const text = !hasProfile ? labels.noProfile
        : values[index] == null ? labels.loading : format(values[index]);
      const ahead = values[0] != null && values[1] != null
        && values[index] > values[1 - index];
      return `<strong class="${ahead ? "is-ahead" : ""}">${escapeHTML(text)}</strong>`;
    }).join("");
    return `<div class="coding-compare-row"><span>${escapeHTML(label)}</span>${cells}</div>`;
  }).join("");
  compareResult.innerHTML = header + rowsHtml;
}
compareFirst?.addEventListener("change", renderCompare);
compareSecond?.addEventListener("change", renderCompare);
compareClear?.addEventListener("click", () => {
  compareFirst.value = ""; compareSecond.value = "";
  compareCountedKey = ""; renderCompare();
});
void supabase.from(TABLES.siteSettings).select("value")
  .eq("key", SITE_SETTING_KEYS.codingCopyProfileEnabled).maybeSingle()
  .then(({ data }) => {
    copyProfileEnabled = data?.value !== "false";
    document.querySelectorAll("[data-copy-profile]").forEach((btn) => {
      btn.hidden = !copyProfileEnabled;
    });
  }).catch(() => {});
void supabase.from(TABLES.siteSettings).select("value")
  .eq("key", SITE_SETTING_KEYS.codingCompareEnabled).maybeSingle()
  .then(({ data }) => {
    compareEnabled = data?.value !== "false";
    renderCompareOptions();
  }).catch(() => {});


// Rating graph (CODING.ratingGraph): your own rating history as
// plain-text bars. One own-only snapshot per day is recorded from
// the live board values already fetched above (no extra fetching);
// signed-out visitors see nothing, no public counts anywhere.
const ratingGraphEl = document.querySelector("#codingRatingGraph");
const RG = CODING.ratingGraph ?? {};
const RGL = RG.labels ?? {};
let ratingSnapshots = [];
let ratingGraphEnabled = true;
let myCodingUserId = null;
let ratingSnapshotKey = "";
const ratingDay = (day) => new Date(`${day}T00:00:00Z`)
  .toLocaleDateString(undefined,
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// Pure bar math: filled share of the central width, scaled to the
// central max rating, at least one filled block for a real rating.
function ratingBar(rating) {
  const width = RG.barWidth ?? 20;
  const filled = Math.max(1, Math.min(width,
    Math.round((rating / (RG.maxRating ?? 4000)) * width)));
  return (RG.barFilled ?? "").repeat(filled)
    + (RG.barEmpty ?? "").repeat(width - filled);
}
function renderRatingGraph() {
  if (!ratingGraphEl || ratingGraphEl.hidden) return;
  const platforms = [["cfRating", RGL.codeforces], ["lcRating", RGL.leetcode]];
  const summaries = platforms.flatMap(([key, label]) => {
    const points = ratingSnapshots.filter((row) => row[key] != null);
    if (points.length < 2) return [];
    const first = points[0], last = points[points.length - 1];
    const change = last[key] - first[key];
    return [(RGL.summary ?? "")
      .replace("{platform}", label ?? "")
      .replace("{rating}", format(last[key]))
      .replace("{change}", `${change > 0 ? "+" : ""}${format(change)}`)
      .replace("{day}", ratingDay(first.day))];
  });
  const lines = ratingSnapshots.flatMap((row) =>
    platforms.filter(([key]) => row[key] != null).map(([key, label]) =>
      (RGL.line ?? "")
        .replace("{day}", ratingDay(row.day))
        .replace("{platform}", label ?? "")
        .replace("{rating}", format(row[key]))
        .replace("{bar}", ratingBar(row[key]))));
  ratingGraphEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(RGL.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(RGL.intro ?? "")}</p>
    ${summaries.map((text) =>
      `<p class="coding-problem-streak"><strong>${escapeHTML(text)}</strong></p>`).join("")}
    ${lines.length
      ? `<ul class="coding-problem-list">${lines.map((text) =>
          `<li><span>${escapeHTML(text)}</span></li>`).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML(RGL.empty ?? "")}</p>`}`;
}
const ratingGraphReady = Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingRatingGraphEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  ratingGraphEnabled = setting.data?.value !== "false";
  myCodingUserId = session.data?.session?.user?.id ?? null;
  if (!ratingGraphEl || !ratingGraphEnabled || !myCodingUserId) return;
  const { data, error } = await supabase.rpc(RPCS.myCodingRatingHistory);
  if (!error && data?.enabled !== false) {
    ratingSnapshots = Array.isArray(data?.snapshots) ? data.snapshots : [];
    ratingGraphEl.hidden = false;
    renderRatingGraph();
  }
}).catch(() => {});
// Record today's own snapshot from the live values, once per
// distinct pair of ratings; the RPC upserts by IST day and
// returns the full own history to repaint.
async function maybeRecordOwnRating() {
  await ratingGraphReady;
  if (!ratingGraphEnabled || !myCodingUserId) return;
  const score = lastScores.get(myCodingUserId);
  const clean = (value) => Number.isFinite(value)
    ? Math.round(value) : null;
  const cfRating = clean(score?.cfRating);
  const lcRating = clean(score?.lcRating);
  if (cfRating == null && lcRating == null) return;
  const key = `${cfRating}|${lcRating}`;
  if (key === ratingSnapshotKey) return;
  ratingSnapshotKey = key;
  const { data, error } = await supabase.rpc(
    RPCS.recordCodingRatingSnapshot,
    { p_cf_rating: cfRating, p_lc_rating: lcRating });
  if (!error && Array.isArray(data?.snapshots)) {
    ratingSnapshots = data.snapshots;
    if (ratingGraphEl) ratingGraphEl.hidden = false;
    renderRatingGraph();
    renderRatingGoal();
  }
}


// Rating goal planner (CODING.ratingGoal): your own target
// rating + date per platform; gap / per-week / progress /
// milestones / recent-pace projection from your own history.
// Only you see it; Admin counts only, no reminders.
const ratingGoalEl = document.querySelector("#codingRatingGoal");
const RGOAL = CODING.ratingGoal ?? {};
const RGL2 = RGOAL.labels ?? {};
let ratingGoals = {}; // platform id -> {targetRating,targetDate,baselineRating}
let ratingGoalEnabled = true;
let ratingGoalStatus = "";
let ratingGoalCopyEnabled = true;
let ratingGoalCopyStatus = "";
let ratingGoalCopyLines = [];
// Pure copy text (unit-tested by extraction): heading plus the
// goal plan lines already on screen, clipboard only.
function buildRatingGoalCopyText(heading, lines) {
  return [heading, ...(lines ?? [])].filter(Boolean).join("\n");
}
const goalFill = (text, values) => Object.entries(values).reduce(
  (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text ?? "");
const goalDayMs = 86400000;
// Pure planner (unit-tested by extraction).
function buildRatingGoalPlan(goal, current, snapshots, key, todayMs) {
  if (!goal) return null;
  const target = Number(goal.targetRating);
  const dateMs = Date.parse(`${goal.targetDate}T00:00:00Z`);
  const days = Math.ceil((dateMs - todayMs) / goalDayMs);
  if (current == null || !Number.isFinite(current))
    return { target, days, noCurrent: true };
  const gap = target - current;
  const baseline = goal.baselineRating == null
    ? null : Number(goal.baselineRating);
  const progress = baseline != null && target > baseline
    ? Math.max(0, Math.min(100,
        Math.round(((current - baseline) / (target - baseline)) * 100)))
    : null;
  const milestones = baseline != null && target > baseline
    ? (RGOAL.milestones ?? []).map((percent) => {
        const rating = Math.round(
          baseline + ((target - baseline) * percent) / 100);
        return { percent, rating, done: current >= rating };
      }) : [];
  const points = (snapshots ?? []).filter((r) => r[key] != null)
    .map((r) => ({ ms: Date.parse(`${r.day}T00:00:00Z`), rating: r[key] }))
    .filter((p) => todayMs - p.ms <= (RGOAL.paceWindowDays ?? 60) * goalDayMs)
    .sort((a, b) => a.ms - b.ms);
  let pacePer30 = null, projectedMs = null;
  if (points.length >= 2) {
    const spanDays = (points[points.length - 1].ms - points[0].ms) / goalDayMs;
    if (spanDays >= (RGOAL.paceMinDays ?? 7)) {
      const perDay = (points[points.length - 1].rating - points[0].rating) / spanDays;
      pacePer30 = Math.round(perDay * 30);
      if (perDay > 0 && gap > 0)
        projectedMs = todayMs + Math.ceil(gap / perDay) * goalDayMs;
    }
  }
  return { target, days, gap, baseline, progress, milestones,
    perWeek: gap > 0 && days > 0 ? Math.ceil(gap / (days / 7)) : null,
    reached: gap <= 0, overdue: gap > 0 && days < 0,
    pacePer30, projectedMs,
    onPace: projectedMs != null && projectedMs <= dateMs };
}
function renderRatingGoal() {
  if (!ratingGoalEl) return;
  const show = ratingGoalEnabled && myCodingUserId;
  ratingGoalEl.hidden = !show;
  if (!show) return;
  const score = lastScores.get(myCodingUserId) ?? {};
  const todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  ratingGoalCopyLines = [];
  const blocks = (RGOAL.platforms ?? []).map((platform) => {
    const goal = ratingGoals[platform.id] ?? null;
    const lastSnap = [...ratingSnapshots].reverse()
      .find((r) => r[platform.key] != null);
    const current = Number.isFinite(score[platform.key])
      ? Math.round(score[platform.key]) : lastSnap?.[platform.key] ?? null;
    const plan = buildRatingGoalPlan(goal, current,
      ratingSnapshots, platform.key, todayMs);
    const dateText = goal ? ratingDay(goal.targetDate) : "";
    const lines = [];
    if (!goal) lines.push(goalFill(RGL2.noGoal, { platform: platform.label }));
    else if (plan.noCurrent) lines.push(goalFill(RGL2.noCurrent,
      { platform: platform.label, target: format(plan.target), date: dateText }));
    else if (plan.reached) lines.push(goalFill(RGL2.reached,
      { platform: platform.label, current: format(current),
        target: format(plan.target), date: dateText }));
    else if (plan.overdue) lines.push(goalFill(RGL2.overdue,
      { platform: platform.label, current: format(current),
        target: format(plan.target), date: dateText, gap: format(plan.gap) }));
    else lines.push(goalFill(RGL2.line,
      { platform: platform.label, current: format(current),
        target: format(plan.target), date: dateText, gap: format(plan.gap),
        days: plan.days, perWeek: format(plan.perWeek) }));
    if (plan && !plan.noCurrent && plan.progress != null)
      lines.push(goalFill(RGL2.progress,
        { percent: plan.progress, baseline: format(plan.baseline) }));
    if (plan?.milestones?.length)
      lines.push(goalFill(RGL2.milestones, { list: plan.milestones.map((m) =>
        goalFill(RGL2.milestone, { percent: m.percent,
          rating: format(m.rating),
          done: m.done ? RGL2.milestoneDone : "" })).join(" · ") }));
    if (plan && !plan.noCurrent && !plan.reached && !plan.overdue) {
      if (plan.projectedMs != null) {
        lines.push(goalFill(RGL2.pace, { pace: format(plan.pacePer30),
          projected: ratingDay(new Date(plan.projectedMs).toISOString().slice(0, 10)) }));
        lines.push(goalFill(plan.onPace ? RGL2.onPace : RGL2.behind,
          { date: dateText }));
      } else lines.push(RGL2.noPace);
    }
    if (goal) ratingGoalCopyLines.push(...lines);
    return `<form class="coding-problem-form coding-goal-form" data-goal-form="${escapeHTML(platform.id)}">
      <label>${escapeHTML(goalFill(RGL2.targetLabel, { platform: platform.label }))}
      <input type="number" name="target" min="${RGOAL.minRating ?? 0}" max="${RGOAL.maxRating ?? 5000}" step="1" required value="${goal ? escapeHTML(goal.targetRating) : ""}"></label>
      <label>${escapeHTML(goalFill(RGL2.dateLabel, { platform: platform.label }))}
      <input type="date" name="date" required value="${goal ? escapeHTML(goal.targetDate) : ""}"></label>
      <button type="submit">${escapeHTML(RGL2.save ?? "")}</button>
      ${goal ? `<button type="button" data-goal-clear="${escapeHTML(platform.id)}">${escapeHTML(RGL2.clear ?? "")}</button>` : ""}
    </form>
    ${lines.map((t) => `<p class="coding-problem-streak">${escapeHTML(t)}</p>`).join("")}`;
  }).join("");
  ratingGoalEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(RGL2.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(RGL2.intro ?? "")}</p>
    ${blocks}
    ${ratingGoalCopyEnabled && RGOAL.copy && ratingGoalCopyLines.length
      ? `<p><button type="button" data-goal-copy>${escapeHTML(RGOAL.copy.button)}</button> <span role="status">${escapeHTML(ratingGoalCopyStatus)}</span></p>` : ""}
    <p class="coding-problem-status" role="status">${escapeHTML(ratingGoalStatus)}</p>`;
}
ratingGoalEl?.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-goal-form]");
  if (!form) return;
  event.preventDefault();
  const platform = (RGOAL.platforms ?? [])
    .find((p) => p.id === form.dataset.goalForm);
  const values = new FormData(form);
  const score = lastScores.get(myCodingUserId) ?? {};
  const baseline = Number.isFinite(score[platform?.key])
    ? Math.round(score[platform.key]) : null;
  const { data, error } = await supabase.rpc(RPCS.setCodingRatingGoal, {
    p_platform: platform?.id,
    p_target_rating: Number(values.get("target")),
    p_target_date: String(values.get("date")),
    p_baseline_rating: baseline });
  ratingGoalStatus = error ? RGL2.failed : RGL2.saved;
  if (!error && data?.goals) ratingGoals = data.goals;
  renderRatingGoal();
});
ratingGoalEl?.addEventListener("click", async (event) => {
  if (event.target.closest("[data-goal-copy]")) {
    try {
      await navigator.clipboard.writeText(buildRatingGoalCopyText(
        RGOAL.copy?.heading, ratingGoalCopyLines));
      ratingGoalCopyStatus = RGOAL.copy?.copied ?? "";
      void supabase.rpc(RPCS.recordCodingRatingGoalCopy);
    } catch { ratingGoalCopyStatus = RGOAL.copy?.failed ?? ""; }
    renderRatingGoal();
    return;
  }
  const clear = event.target.closest("[data-goal-clear]");
  if (!clear) return;
  const { data, error } = await supabase.rpc(RPCS.deleteCodingRatingGoal,
    { p_platform: clear.dataset.goalClear });
  ratingGoalStatus = error ? RGL2.failed : RGL2.cleared;
  if (!error && data?.goals) ratingGoals = data.goals;
  renderRatingGoal();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingRatingGoalEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingRatingGoalCopyEnabled).maybeSingle(),
  ratingGraphReady,
]).then(async ([setting, copySetting]) => {
  ratingGoalEnabled = setting.data?.value !== "false";
  if (!copySetting.error)
    ratingGoalCopyEnabled = copySetting.data?.value !== "false";
  if (!ratingGoalEnabled || !myCodingUserId) { renderRatingGoal(); return; }
  const { data, error } = await supabase.rpc(RPCS.myCodingRatingGoals);
  if (!error && data?.enabled !== false) ratingGoals = data?.goals ?? {};
  else if (data?.enabled === false) ratingGoalEnabled = false;
  renderRatingGoal();
}).catch(() => {});

// Contest tracker (CODING.contests): upcoming Codeforces (public
// list) + LeetCode (existing stats route) in plain text, merged
// with your own private added contests. If a list fails, own
// contests still show. Signed-out sees the public lists only.
const contestsEl = document.querySelector("#codingContests");
const CT = CODING.contests ?? {};
const CTL = CT.labels ?? {};
let ownContests = [], publicContests = [], contestsNote = "";
let contestsSignedIn = false;
let contestCalendarEnabled = true;
let contestPrepPlanEnabled = true;
let contestPrepCopyEnabled = true;
let contestDiaryEnabled = true;
let contestDiaryCopyEnabled = true;
let diaryCopyNote = "";
let diaryEntries = [], diaryLoaded = false, diaryFailed = false;
let diaryEditingId = null, diaryPrefill = null, diaryStatus = "";
const CTDIARY = CT.diary ?? {};
const CTDIARYL = CTDIARY.labels ?? {};
const CTDIARYCOPY = CTDIARY.copy ?? {};
let prepPlanCopyLines = [];
let prepTopicStatus = {};
let prepPlanRecorded = false;
const CTPREP = CT.prepPlan ?? {};
const CTPREPL = CTPREP.labels ?? {};
const CTPREPCOPY = CTPREP.copy ?? {};
const CTCAL = CT.calendar ?? {};
const contestWhen = (ms) => new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", weekday: "short", day: "numeric",
  month: "short", hour: "numeric", minute: "2-digit",
}).format(new Date(ms)) + " IST";
let renderedContests = [];
// Contest prep plan (CODING.contests.prepPlan): pure builder
// (unit-tested by extraction). Days are whole days from now to
// the next contest; plan rows cover min(days, maxDays) prep
// days, focus topics Learning first, then Not started, then
// Done, cycling; the last prep day before a near contest is
// the light revision day instead of a topic row.
function buildContestPrepPlan(next, statuses, topics, nowMs, maxDays) {
  if (!next) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const daysAway = Math.max(0,
    Math.ceil((next.startsAtMs - nowMs) / dayMs));
  const rank = (topic) => statuses[topic] === "learning" ? 0
    : statuses[topic] === "done" ? 2 : 1;
  const focus = [...topics].sort((a, b) =>
    rank(a) - rank(b) || topics.indexOf(a) - topics.indexOf(b));
  const prepDays = Math.min(daysAway, Math.max(1, maxDays || 7));
  const rows = [];
  for (let day = 1; day <= prepDays; day += 1) {
    if (day === prepDays && daysAway <= (maxDays || 7)
        && daysAway >= 2) {
      rows.push({ day, final: true });
      continue;
    }
    const topic = focus.length ? focus[(day - 1) % focus.length] : "";
    rows.push({ day, topic, status: statuses[topic] ?? "not_started" });
  }
  return { daysAway, focus, rows,
    furtherOut: daysAway > (maxDays || 7) };
}
function contestPrepPlanHtml(all) {
  prepPlanCopyLines = [];
  if (!contestPrepPlanEnabled || !contestsSignedIn) return "";
  const now = Date.now();
  const next = all.find((c) => c.startsAtMs > now) ?? null;
  const fill = (template, values) => Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, value),
    template ?? "");
  const head = `<p class="coding-problem-title">${escapeHTML(CTPREPL.title ?? "")}</p>`
    + `<p class="coding-problem-intro">${escapeHTML(CTPREPL.intro ?? "")}</p>`;
  if (!next) {
    return head
      + `<p class="coding-problem-empty">${escapeHTML(CTPREPL.empty ?? "")}</p>`;
  }
  const topics = CODING.topics?.list ?? [];
  const statusLabel = Object.fromEntries(CODING.topics?.statuses ?? []);
  const plan = buildContestPrepPlan(next, prepTopicStatus, topics,
    now, CTPREP.maxDays ?? 7);
  const away = plan.daysAway === 0 ? CTPREPL.awayToday
    : plan.daysAway === 1 ? CTPREPL.awayTomorrow
    : fill(CTPREPL.awayDays, { days: plan.daysAway });
  const focusTopics = plan.focus.filter(
    (topic) => prepTopicStatus[topic] !== "done");
  const taskFor = (row) => fill(
    row.status === "learning" ? CTPREPL.taskLearning
      : row.status === "done" ? CTPREPL.taskRevision
      : CTPREPL.taskNew, { topic: row.topic });
  const rows = plan.rows.map((row) => row.final
    ? `<li><span>${escapeHTML(CTPREPL.finalLine ?? "")}</span></li>`
    : `<li><span>${escapeHTML(fill(CTPREPL.dayLine, {
        day: row.day, topic: row.topic,
        status: statusLabel[row.status] ?? row.status,
        task: taskFor(row) }))}</span></li>`).join("");
  if (!prepPlanRecorded && RPCS.recordCodingContestPrepPlan) {
    prepPlanRecorded = true;
    void Promise.resolve(
      supabase.rpc(RPCS.recordCodingContestPrepPlan)).catch(() => {});
  }
  const nextLine = fill(CTPREPL.nextLine, { platform: next.platform,
    title: next.title, when: contestWhen(next.startsAtMs),
    away: away ?? "" });
  const focusLine = focusTopics.length
    ? fill(CTPREPL.focusLine, { topics: focusTopics.join(", ") }) : "";
  const dayLines = plan.daysAway === 0
    ? [CTPREPL.contestDayLine ?? ""]
    : plan.rows.map((row) => row.final
      ? (CTPREPL.finalLine ?? "")
      : fill(CTPREPL.dayLine, { day: row.day, topic: row.topic,
          status: statusLabel[row.status] ?? row.status,
          task: taskFor(row) }));
  const moreLine = plan.furtherOut
    ? fill(CTPREPL.moreLine, { days: CTPREP.maxDays ?? 7 }) : "";
  prepPlanCopyLines = [nextLine, focusLine, ...dayLines, moreLine]
    .filter(Boolean);
  const copyButton = contestPrepCopyEnabled && prepPlanCopyLines.length
    ? `<button type="button" data-prep-copy>${escapeHTML(CTPREPCOPY.label ?? "")}</button>`
    : "";
  return head
    + `<p class="coding-problem-empty">${escapeHTML(nextLine)}</p>`
    + (focusLine
      ? `<p class="coding-problem-empty">${escapeHTML(focusLine)}</p>`
      : "")
    + (plan.daysAway === 0
      ? `<ul class="coding-problem-list"><li><span>${escapeHTML(CTPREPL.contestDayLine ?? "")}</span></li></ul>`
      : `<ul class="coding-problem-list">${rows}</ul>`)
    + (moreLine
      ? `<p class="coding-problem-empty">${escapeHTML(moreLine)}</p>`
      : "")
    + copyButton;
}
// Contest diary (CODING.contests.diary): pure monthly summary
// (unit-tested by extraction) -- one row per month played,
// newest month first, every month shown.
function buildContestDiarySummary(entries) {
  const months = new Map();
  for (const entry of entries ?? []) {
    const month = String(entry.date ?? "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const row = months.get(month) ?? { month, count: 0, solved: 0,
      rankChange: null, best: 0 };
    row.count += 1;
    row.solved += Number(entry.solved) || 0;
    row.best = Math.max(row.best, Number(entry.solved) || 0);
    if (entry.rankChange != null) {
      row.rankChange = (row.rankChange ?? 0)
        + (Number(entry.rankChange) || 0);
    }
    months.set(month, row);
  }
  return [...months.values()]
    .map((row) => ({ ...row,
      avg: row.count ? Math.round((row.solved / row.count) * 10) / 10 : 0 }))
    .sort((a, b) => b.month.localeCompare(a.month));
}
const diaryFill = (template, values) => Object.entries(values).reduce(
  (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
  template ?? "");
const diarySigned = (value) => value == null ? ""
  : `${Number(value) > 0 ? "+" : ""}${Number(value)}`;
const diaryDay = (iso) => iso ? new Date(`${iso}T00:00:00`)
  .toLocaleDateString("en-IN",
    { day: "numeric", month: "short", year: "numeric" }) : "";
const diaryMonth = (month) => new Date(`${month}-01T00:00:00`)
  .toLocaleDateString("en-IN", { month: "long", year: "numeric" });
// Copy contest diary (CODING.contests.diary.copy): pure text
// builder (unit-tested by extraction) -- heading, month
// summary lines and entry lines, clipboard only.
function buildContestDiaryCopyText(entries, summary, labels) {
  const lines = [labels.heading ?? ""];
  for (const row of summary ?? []) {
    lines.push(diaryFill(labels.monthLine, {
      month: diaryMonth(row.month), count: row.count,
      solved: row.solved, avg: row.avg,
      rankChange: row.rankChange == null
        ? labels.noRankChange ?? "" : diarySigned(row.rankChange),
      best: row.best }));
  }
  for (const entry of entries ?? []) {
    lines.push(diaryFill(labels.entryLine, {
      date: diaryDay(entry.date), platform: entry.platform,
      name: entry.name, solved: entry.solved,
      rankPart: entry.rankChange == null ? ""
        : diaryFill(labels.rankPart,
            { change: diarySigned(entry.rankChange) }),
      notePart: entry.note
        ? diaryFill(labels.notePart, { note: entry.note }) : "",
    }));
  }
  return lines.join("\n");
}
function contestDiaryHtml(all) {
  if (!contestDiaryEnabled || !contestsSignedIn) return "";
  const head = `<p class="coding-problem-title">${escapeHTML(CTDIARYL.title ?? "")}</p>`
    + `<p class="coding-problem-intro">${escapeHTML(CTDIARYL.intro ?? "")}</p>`;
  if (!diaryLoaded) {
    return head + `<p class="coding-problem-empty">${escapeHTML(
      diaryFailed ? CTDIARYL.failed ?? "" : CTDIARYL.loading ?? "")}</p>`;
  }
  const now = Date.now();
  const upcoming = all.filter((c) => c.startsAtMs > now);
  const upcomingHtml = `<p class="coding-problem-title">${escapeHTML(CTDIARYL.upcomingTitle ?? "")}</p>`
    + (upcoming.length
      ? `<ul class="coding-problem-list">${upcoming.map((c) => {
          const text = diaryFill(CTL.line, { platform: c.platform,
            title: c.title, when: contestWhen(c.startsAtMs) });
          return `<li><span>${escapeHTML(text)}</span><button type="button" data-diary-use="${all.indexOf(c)}">${escapeHTML(CTDIARYL.useInDiary ?? "")}</button></li>`;
        }).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML(CTDIARYL.upcomingEmpty ?? "")}</p>`);
  const summary = buildContestDiarySummary(diaryEntries);
  const copyButton = contestDiaryCopyEnabled && diaryEntries.length
    ? `<button type="button" data-diary-copy>${escapeHTML(
        diaryCopyNote || CTDIARYCOPY.button || "")}</button>` : "";
  const monthlyHtml = summary.length
    ? `<p class="coding-problem-title">${escapeHTML(CTDIARYL.monthlyTitle ?? "")}</p>`
      + `<ul class="coding-problem-list">${summary.map((row) =>
        `<li><span>${escapeHTML(diaryFill(CTDIARYL.monthLine, {
          month: diaryMonth(row.month), count: row.count,
          solved: row.solved, avg: row.avg,
          rankChange: row.rankChange == null
            ? CTDIARYL.noRankChange ?? "" : diarySigned(row.rankChange),
          best: row.best }))}</span></li>`).join("")}</ul>`
    : "";
  const entriesHtml = diaryEntries.length
    ? `<ul class="coding-problem-list">${diaryEntries.map((entry) => {
        const text = diaryFill(CTDIARYL.entryLine, {
          date: diaryDay(entry.date), platform: entry.platform,
          name: entry.name, solved: entry.solved,
          rankPart: entry.rankChange == null ? ""
            : diaryFill(CTDIARYL.rankPart,
                { change: diarySigned(entry.rankChange) }),
          notePart: entry.note
            ? diaryFill(CTDIARYL.notePart, { note: entry.note }) : "",
        });
        return `<li><span>${escapeHTML(text)}</span><button type="button" data-diary-edit="${escapeHTML(entry.id)}">${escapeHTML(CTDIARYL.edit ?? "")}</button><button type="button" data-diary-delete="${escapeHTML(entry.id)}">${escapeHTML(CTDIARYL.remove ?? "")}</button></li>`;
      }).join("")}</ul>`
    : `<p class="coding-problem-empty">${escapeHTML(CTDIARYL.empty ?? "")}</p>`;
  const editing = diaryEntries.find((e) => e.id === diaryEditingId);
  const formValues = editing ? { ...editing, ...(diaryPrefill ?? {}) }
    : diaryPrefill ?? {};
  const form = `
    <div class="coding-problem-form">
      <label class="sr-only" for="diaryPlatform">${escapeHTML(CTDIARYL.platform ?? "")}</label>
      <select id="diaryPlatform">${(CT.platforms ?? []).map((name) =>
        `<option value="${escapeHTML(name)}"${name === formValues.platform ? " selected" : ""}>${escapeHTML(name)}</option>`).join("")}</select>
      <label class="sr-only" for="diaryName">${escapeHTML(CTDIARYL.name ?? "")}</label>
      <input id="diaryName" type="text" maxlength="${CT.titleMax ?? 120}" placeholder="${escapeHTML(CTDIARYL.namePlaceholder ?? "")}" value="${escapeHTML(formValues.name ?? "")}" autocomplete="off">
      <label class="sr-only" for="diaryDate">${escapeHTML(CTDIARYL.date ?? "")}</label>
      <input id="diaryDate" type="date" value="${escapeHTML(formValues.date ?? "")}">
      <label class="sr-only" for="diarySolved">${escapeHTML(CTDIARYL.solved ?? "")}</label>
      <input id="diarySolved" type="number" min="0" max="${CTDIARY.solvedMax ?? 1000}" step="1" placeholder="${escapeHTML(CTDIARYL.solvedPlaceholder ?? "")}" value="${escapeHTML(formValues.solved ?? "")}">
      <label class="sr-only" for="diaryRankChange">${escapeHTML(CTDIARYL.rankChange ?? "")}</label>
      <input id="diaryRankChange" type="number" step="1" placeholder="${escapeHTML(CTDIARYL.rankChangePlaceholder ?? "")}" value="${escapeHTML(formValues.rankChange ?? "")}">
      <label class="sr-only" for="diaryNote">${escapeHTML(CTDIARYL.note ?? "")}</label>
      <input id="diaryNote" type="text" maxlength="${CTDIARY.noteMax ?? 300}" placeholder="${escapeHTML(CTDIARYL.notePlaceholder ?? "")}" value="${escapeHTML(formValues.note ?? "")}" autocomplete="off">
      <button id="diarySave" type="button">${escapeHTML(editing ? CTDIARYL.save ?? "" : CTDIARYL.add ?? "")}</button>
      ${editing || diaryPrefill
        ? `<button id="diaryCancel" type="button">${escapeHTML(CTDIARYL.cancel ?? "")}</button>` : ""}
    </div>`;
  return head + copyButton + upcomingHtml + monthlyHtml + entriesHtml + form
    + `<p class="coding-problem-status" role="status">${escapeHTML(diaryStatus)}</p>`;
}
async function refreshDiary(status = "", countView = false) {
  if (!contestsSignedIn || !contestDiaryEnabled) return;
  const { data, error } = await supabase.rpc(RPCS.myCodingContestDiary,
    { p_count_view: countView });
  if (error || !data) { diaryFailed = true; diaryLoaded = true; }
  else if (data.enabled === false) { contestDiaryEnabled = false; }
  else {
    diaryEntries = data.entries ?? [];
    contestDiaryCopyEnabled = data.copyEnabled !== false;
    diaryLoaded = true; diaryFailed = false;
  }
  diaryStatus = status;
  renderContests();
}
function renderContests(status = "") {
  if (!contestsEl || contestsEl.hidden) return;
  const now = Date.now();
  const all = [
    ...publicContests.map((c) => ({ ...c, own: false })),
    ...ownContests.map((c) => ({ ...c, own: true })),
  ].filter((c) => c.startsAtMs > now - (CT.recentWindowMs ?? 0))
    .sort((a, b) => a.startsAtMs - b.startsAtMs);
  renderedContests = all;
  const line = (c, index) => {
    const text = (CTL.line ?? "")
      .replace("{platform}", c.platform).replace("{title}", c.title)
      .replace("{when}", contestWhen(c.startsAtMs))
      + (c.own ? ` · ${CTL.ownMark ?? ""}` : "");
    const title = c.link
      ? `<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(c.link)}">${escapeHTML(text)}</a>`
      : escapeHTML(text);
    const del = c.own
      ? `<button type="button" data-contest-delete="${escapeHTML(c.id)}">${escapeHTML(CTL.remove ?? "")}</button>` : "";
    const cal = contestCalendarEnabled
      ? `<button type="button" data-contest-calendar="${index}">${escapeHTML(CTCAL.label ?? "")}</button>` : "";
    return `<li><span>${title}</span>${cal}${del}</li>`;
  };
  const form = contestsSignedIn ? `
    <div class="coding-problem-form">
      <label class="sr-only" for="contestPlatform">${escapeHTML(CTL.platform ?? "")}</label>
      <select id="contestPlatform">${(CT.platforms ?? []).map((name) =>
        `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select>
      <label class="sr-only" for="contestTitle">${escapeHTML(CTL.contestTitle ?? "")}</label>
      <input id="contestTitle" type="text" maxlength="${CT.titleMax ?? 120}" placeholder="${escapeHTML(CTL.contestTitlePlaceholder ?? "")}" autocomplete="off">
      <label class="sr-only" for="contestStarts">${escapeHTML(CTL.startsAt ?? "")}</label>
      <input id="contestStarts" type="datetime-local">
      <label class="sr-only" for="contestLink">${escapeHTML(CTL.link ?? "")}</label>
      <input id="contestLink" type="url" maxlength="${CT.linkMax ?? 300}" placeholder="${escapeHTML(CTL.linkPlaceholder ?? "")}" autocomplete="off">
      <button id="contestAdd" type="button">${escapeHTML(CTL.add ?? "")}</button>
    </div>` : "";
  contestsEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(CTL.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(CTL.intro ?? "")}</p>
    ${contestsNote ? `<p class="coding-problem-empty">${escapeHTML(contestsNote)}</p>` : ""}
    ${all.length
      ? `<ul class="coding-problem-list">${all.map(line).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML(CTL.empty ?? "")}</p>`}
    ${contestPrepPlanHtml(all)}
    ${form}
    ${contestDiaryHtml(all)}
    <p class="coding-problem-status" role="status">${escapeHTML(status)}</p>`;
}
async function loadPublicContests() {
  const jobs = [
    fetchJSON(`${EXTERNAL_URLS.codeforcesApi}contest.list?gym=false`)
      .then((json) => (json?.result ?? [])
        .filter((c) => c.phase === "BEFORE" && c.startTimeSeconds)
        .map((c) => ({ platform: "Codeforces", title: c.name,
          startsAtMs: c.startTimeSeconds * 1000,
          link: `${EXTERNAL_URLS.codeforcesContest}${c.id}` }))),
    fetchJSON(`${EXTERNAL_URLS.leetcodeStatsApi}?contests=1`)
      .then((json) => (json?.contests ?? []).map((c) => ({
        platform: "LeetCode", title: c.title,
        startsAtMs: c.startTime * 1000,
        link: c.titleSlug ? `${EXTERNAL_URLS.leetcodeContest}${c.titleSlug}/` : null }))),
  ];
  const settled = await Promise.allSettled(jobs);
  publicContests = settled.flatMap((r) =>
    r.status === "fulfilled" ? r.value : []);
  if (settled.some((r) => r.status === "rejected")) {
    contestsNote = CTL.unavailable ?? "";
  }
}
async function refreshOwnContests(status = "") {
  if (!contestsSignedIn) { renderContests(status); return; }
  const { data, error } = await supabase.rpc(RPCS.myCodingContests);
  if (!error && data) {
    ownContests = (data.contests ?? []).map((c) => ({
      ...c, startsAtMs: new Date(c.startsAt).getTime() }));
  }
  renderContests(status);
}
// Add to calendar (CODING.contests.calendar): one contest as a
// plain .ics file, Dates calendar pattern (escape/fold/Blob).
const contestIcsEscape = (value) => String(value ?? "")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|\r|\n/g, "\\n");
const contestIcsStamp = (ms) => new Date(ms).toISOString()
  .replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const contestIcsFold = (line) => {
  const chars = Array.from(line);
  if (chars.length <= 75) return line;
  const parts = [chars.slice(0, 75).join("")];
  for (let at = 75; at < chars.length; at += 74) {
    parts.push(` ${chars.slice(at, at + 74).join("")}`);
  }
  return parts.join("\r\n");
};
function downloadContestCalendar(c, btn) {
  try {
    const slug = `${c.platform}-${c.title}`.toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "contest";
    const summary = (CTCAL.summary ?? "{title}")
      .replace("{platform}", c.platform).replace("{title}", c.title);
    const lines = [
      "BEGIN:VCALENDAR",
      `PRODID:${CTCAL.prodId ?? ""}`,
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${contestIcsEscape(CTCAL.calendarName ?? "")}`,
      "BEGIN:VEVENT",
      `UID:${slug}-${c.startsAtMs}@${CTCAL.uidDomain ?? ""}`,
      `DTSTAMP:${contestIcsStamp(Date.now())}`,
      `DTSTART:${contestIcsStamp(c.startsAtMs)}`,
      `DTEND:${contestIcsStamp(c.startsAtMs
        + (CTCAL.durationMinutes ?? 120) * 60000)}`,
      `SUMMARY:${contestIcsEscape(summary)}`,
      `DESCRIPTION:${contestIcsEscape(
        [CTCAL.description ?? "", c.link ?? ""].filter(Boolean).join("\n"))}`,
      ...(c.link ? [`URL:${c.link}`] : []),
      "STATUS:CONFIRMED",
      "END:VEVENT",
      "END:VCALENDAR",
    ];
    const blob = new Blob(
      [`${lines.map(contestIcsFold).join("\r\n")}\r\n`],
      { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (CTCAL.fileName ?? "contest.ics")
      .replace("{slug}", slug);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), CTCAL.feedbackMs ?? 2500);
    if (btn) {
      btn.textContent = CTCAL.doneLabel ?? "";
      setTimeout(() => { btn.textContent = CTCAL.label ?? ""; },
        CTCAL.feedbackMs ?? 2500);
    }
    // Count only (no contest data); signed-in only server-side.
    if (contestsSignedIn && RPCS.recordCodingContestCalendar) {
      void Promise.resolve(
        supabase.rpc(RPCS.recordCodingContestCalendar)).catch(() => {});
    }
  } catch {
    if (btn) btn.textContent = CTCAL.failedLabel ?? "";
  }
}
contestsEl?.addEventListener("click", async (event) => {
  const copyPrep = event.target.closest("[data-prep-copy]");
  if (copyPrep) {
    if (!contestPrepCopyEnabled || !prepPlanCopyLines.length) return;
    try {
      await navigator.clipboard.writeText(
        [CTPREPCOPY.heading ?? "", ...prepPlanCopyLines]
          .filter(Boolean).join("\n"));
      copyPrep.textContent = CTPREPCOPY.copiedLabel ?? "";
      if (contestsSignedIn && RPCS.recordCodingContestPrepCopy) {
        void Promise.resolve(
          supabase.rpc(RPCS.recordCodingContestPrepCopy)).catch(() => {});
      }
    } catch {
      copyPrep.textContent = CTPREPCOPY.failedLabel ?? "";
    }
    setTimeout(() => {
      copyPrep.textContent = CTPREPCOPY.label ?? "";
    }, CTPREPCOPY.feedbackMs ?? 2500);
    return;
  }
  const cal = event.target.closest("[data-contest-calendar]");
  if (cal) {
    const contest = renderedContests[Number(cal.dataset.contestCalendar)];
    if (contest && contestCalendarEnabled) {
      downloadContestCalendar(contest, cal);
    }
    return;
  }
  const del = event.target.closest("[data-contest-delete]");
  if (del) {
    del.disabled = true;
    const { error } = await supabase.rpc(RPCS.deleteCodingContest,
      { p_id: del.dataset.contestDelete });
    if (error) { del.disabled = false; renderContests(CTL.failed); return; }
    await refreshOwnContests(CTL.removed);
    return;
  }
  const diaryCopy = event.target.closest("[data-diary-copy]");
  if (diaryCopy) {
    diaryCopy.disabled = true;
    try {
      await navigator.clipboard.writeText(
        buildContestDiaryCopyText(diaryEntries,
          buildContestDiarySummary(diaryEntries),
          { ...CTDIARYL, heading: CTDIARYCOPY.heading }));
      diaryCopyNote = CTDIARYCOPY.copied ?? "";
      void supabase.rpc(RPCS.recordCodingContestDiaryCopy,
        { p_count: diaryEntries.length }).then(() => {}, () => {});
    } catch {
      diaryCopyNote = CTDIARYCOPY.failed ?? "";
    }
    renderContests();
    setTimeout(() => { diaryCopyNote = ""; renderContests(); },
      CTDIARYCOPY.feedbackMs ?? 2500);
    return;
  }
  const diaryUse = event.target.closest("[data-diary-use]");
  if (diaryUse) {
    const contest = renderedContests[Number(diaryUse.dataset.diaryUse)];
    if (!contest) return;
    diaryEditingId = null;
    diaryPrefill = {
      platform: (CT.platforms ?? []).includes(contest.platform)
        ? contest.platform : "Other",
      name: contest.title,
      date: new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric",
        month: "2-digit", day: "2-digit",
      }).format(new Date(contest.startsAtMs)),
    };
    diaryStatus = "";
    renderContests();
    contestsEl.querySelector("#diarySolved")?.focus();
    return;
  }
  const diaryEdit = event.target.closest("[data-diary-edit]");
  if (diaryEdit) {
    diaryEditingId = diaryEdit.dataset.diaryEdit;
    diaryPrefill = null; diaryStatus = "";
    renderContests();
    contestsEl.querySelector("#diaryName")?.focus();
    return;
  }
  const diaryDelete = event.target.closest("[data-diary-delete]");
  if (diaryDelete) {
    diaryDelete.disabled = true;
    const { data, error } = await supabase.rpc(
      RPCS.deleteCodingContestDiaryEntry,
      { p_id: diaryDelete.dataset.diaryDelete });
    if (error || data?.ok === false) {
      diaryStatus = CTDIARYL.failedSave ?? ""; renderContests(); return;
    }
    if (diaryEditingId === diaryDelete.dataset.diaryDelete) {
      diaryEditingId = null;
    }
    await refreshDiary(CTDIARYL.removed ?? "");
    return;
  }
  if (event.target.closest("#diaryCancel")) {
    diaryEditingId = null; diaryPrefill = null; diaryStatus = "";
    renderContests();
    return;
  }
  if (event.target.closest("#diarySave")) {
    const name = contestsEl.querySelector("#diaryName").value.trim();
    const date = contestsEl.querySelector("#diaryDate").value;
    const solvedRaw = contestsEl.querySelector("#diarySolved").value.trim();
    const rankRaw = contestsEl.querySelector("#diaryRankChange").value.trim();
    diaryPrefill = { platform:
        contestsEl.querySelector("#diaryPlatform").value,
      name, date, solved: solvedRaw, rankChange: rankRaw,
      note: contestsEl.querySelector("#diaryNote").value };
    const solved = Number(solvedRaw);
    const rankChange = rankRaw === "" ? null : Number(rankRaw);
    if (!name) { diaryStatus = CTDIARYL.enterName ?? ""; renderContests(); return; }
    if (!date) { diaryStatus = CTDIARYL.enterDate ?? ""; renderContests(); return; }
    if (solvedRaw === "" || !Number.isInteger(solved) || solved < 0
        || solved > (CTDIARY.solvedMax ?? 1000)) {
      diaryStatus = CTDIARYL.badSolved ?? ""; renderContests(); return;
    }
    if (rankChange != null && (!Number.isInteger(rankChange)
        || Math.abs(rankChange) > (CTDIARY.rankChangeMax ?? 100000))) {
      diaryStatus = CTDIARYL.badRankChange ?? ""; renderContests(); return;
    }
    const saveButton = contestsEl.querySelector("#diarySave");
    saveButton.disabled = true;
    saveButton.textContent = CTDIARYL.saving ?? "";
    const wasEditing = Boolean(diaryEditingId);
    const { data, error } = await supabase.rpc(
      RPCS.saveCodingContestDiaryEntry, {
        p_id: diaryEditingId,
        p_platform: contestsEl.querySelector("#diaryPlatform").value,
        p_name: name, p_date: date, p_solved: solved,
        p_rank_change: rankChange,
        p_note: contestsEl.querySelector("#diaryNote").value.trim(),
      });
    if (error || !data || data.ok === false) {
      diaryStatus = CTDIARYL.failedSave ?? ""; renderContests(); return;
    }
    diaryEditingId = null; diaryPrefill = null;
    await refreshDiary(wasEditing
      ? CTDIARYL.saved ?? "" : CTDIARYL.added ?? "");
    return;
  }
  if (!event.target.closest("#contestAdd")) return;
  const title = contestsEl.querySelector("#contestTitle").value.trim();
  const starts = contestsEl.querySelector("#contestStarts").value;
  const link = contestsEl.querySelector("#contestLink").value.trim();
  if (!title) { renderContests(CTL.enterTitle); return; }
  if (!starts) { renderContests(CTL.enterStart); return; }
  if (link && !/^https?:\/\/\S+$/.test(link)) {
    renderContests(CTL.badLink); return;
  }
  const addButton = contestsEl.querySelector("#contestAdd");
  addButton.disabled = true; addButton.textContent = CTL.adding;
  const { error } = await supabase.rpc(RPCS.addCodingContest, {
    p_platform: contestsEl.querySelector("#contestPlatform").value,
    p_title: title,
    p_starts_at: new Date(starts).toISOString(),
    p_link: link || null,
  });
  if (error) { renderContests(CTL.failed); return; }
  await refreshOwnContests(CTL.added);
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("key, value")
    .in("key", [SITE_SETTING_KEYS.codingContestsEnabled,
      SITE_SETTING_KEYS.codingContestCalendarEnabled,
      SITE_SETTING_KEYS.codingContestPrepPlanEnabled,
      SITE_SETTING_KEYS.codingContestPrepCopyEnabled,
      SITE_SETTING_KEYS.codingContestDiaryEnabled]),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  const settingValues = new Map(
    (setting.data ?? []).map((row) => [row.key, row.value]));
  contestCalendarEnabled = settingValues.get(
    SITE_SETTING_KEYS.codingContestCalendarEnabled) !== "false";
  contestPrepPlanEnabled = settingValues.get(
    SITE_SETTING_KEYS.codingContestPrepPlanEnabled) !== "false";
  contestPrepCopyEnabled = settingValues.get(
    SITE_SETTING_KEYS.codingContestPrepCopyEnabled) !== "false";
  contestDiaryEnabled = settingValues.get(
    SITE_SETTING_KEYS.codingContestDiaryEnabled) !== "false";
  if (!contestsEl || settingValues.get(SITE_SETTING_KEYS.codingContestsEnabled) === "false") return;
  contestsSignedIn = Boolean(session.data?.session?.user);
  contestsEl.hidden = false;
  contestsNote = CTL.loading ?? "";
  renderContests();
  await Promise.allSettled([loadPublicContests(), refreshOwnContests(),
    refreshDiary("", true),
    contestsSignedIn && contestPrepPlanEnabled
      ? supabase.rpc(RPCS.myCodingTopics).then(({ data, error }) => {
          if (!error && data && data.enabled !== false) {
            prepTopicStatus = Object.fromEntries(
              (data.entries ?? [])
                .filter((entry) => (CODING.topics?.list ?? [])
                  .includes(entry.topic))
                .map((entry) => [entry.topic, entry.status]));
          }
        })
      : Promise.resolve()]);
  if (contestsNote === (CTL.loading ?? "")) contestsNote = "";
  renderContests();
}).catch(() => {});

// Daily problem log (CODING.problemLog): own list + own streak only,
// plain text. Signed-out visitors see nothing (no sign-in prompt).
const problemLogEl = document.querySelector("#codingProblemLog");
const PL = CODING.problemLog;
const PLSEARCH = PL.search ?? {};
const PEER = CODING.peerLog ?? {};
const PEERL = PEER.labels ?? {};
const PEERSEARCH = PEER.searchCommon ?? {};
const PEERPLAN = PEER.studyPlan ?? {};
const PEERPLANL = PEERPLAN.labels ?? {};
let peerLogEnabled = true;
let peerCommonSearchEnabled = true;
let peerCommonQuery = "";
let peerCommonTimer = null, peerCommonCountedKey = "";
let peerCommonTitles = [];
let peerStudyPlanEnabled = true;
const peerStudyPlanCounted = new Set();
let myLogPublic = false;
let peerUsername = "";
let peerResultHtml = "";
let problemLogEntries = [];
let problemSearchEnabled = true;
let problemSearchQuery = "", problemPlatformFilter = "";
let problemSearchTimer = null, problemSearchCountedKey = "";
// Pure streak math (unit-tested by extraction): consecutive IST days
// ending today, or yesterday if today is not logged yet.
function computeProblemStreak(solvedDays, today) {
  const days = new Set(solvedDays);
  const shift = (day, by) => {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + by);
    return date.toISOString().slice(0, 10);
  };
  let cursor = days.has(today) ? today
    : days.has(shift(today, -1)) ? shift(today, -1) : null;
  let streak = 0;
  while (cursor && days.has(cursor)) {
    streak += 1;
    cursor = shift(cursor, -1);
  }
  return streak;
}
const istToday = () => new Intl.DateTimeFormat("en-CA",
  { timeZone: "Asia/Kolkata" }).format(new Date());
function renderProblemLog(status = "") {
  if (!problemLogEl || problemLogEl.hidden) return;
  const labels = PL.labels;
  const today = istToday();
  const streak = computeProblemStreak(
    problemLogEntries.map((entry) => entry.solvedOn), today);
  const todayCount = problemLogEntries
    .filter((entry) => entry.solvedOn === today).length;
  const streakText = streak === 0 ? labels.streakNone
    : streak === 1 ? labels.streakOne
    : labels.streak.replace("{days}", streak);
  const summary = (problemLogEntries.length === 1
      ? labels.summaryOne : labels.summary)
    .replace("{total}", problemLogEntries.length)
    .replace("{today}", todayCount);
  const searchRow = problemSearchEnabled && problemLogEntries.length
    ? `<div class="coding-problem-form coding-problem-search">
      <label class="sr-only" for="problemSearch">${escapeHTML(PLSEARCH.label ?? "")}</label>
      <input id="problemSearch" type="search" autocomplete="off" placeholder="${escapeHTML(PLSEARCH.placeholder ?? "")}" value="${escapeHTML(problemSearchQuery)}">
      <label class="sr-only" for="problemPlatformFilter">${escapeHTML(labels.platform)}</label>
      <select id="problemPlatformFilter">
        <option value="">${escapeHTML(PLSEARCH.allPlatforms ?? "")}</option>
        ${PL.platforms.map((name) =>
          `<option value="${escapeHTML(name)}" ${name === problemPlatformFilter ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
      </select>
      <button id="problemSearchClear" type="button" ${problemSearchQuery || problemPlatformFilter ? "" : "hidden"}>${escapeHTML(PLSEARCH.clearLabel ?? "")}</button>
    </div>` : "";
  const peerSection = peerLogEnabled ? `
    <p class="coding-problem-title">${escapeHTML(PEERL.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(PEERL.intro ?? "")}</p>
    <label class="coding-problem-intro"><input id="problemLogPublic" type="checkbox" ${myLogPublic ? "checked" : ""}> ${escapeHTML(PEERL.publicLabel ?? "")}</label>
    <div class="coding-problem-form coding-problem-search">
      <label class="sr-only" for="peerUsername">${escapeHTML(PEERL.usernameLabel ?? "")}</label>
      <input id="peerUsername" type="text" maxlength="${PEER.usernameMax ?? 40}" placeholder="${escapeHTML(PEERL.usernamePlaceholder ?? "")}" value="${escapeHTML(peerUsername)}" autocomplete="off">
      <button id="peerCompare" type="button">${escapeHTML(PEERL.compare ?? "")}</button>
    </div>
    <p class="coding-problem-status" role="status" data-peer-status></p>
    <div data-peer-result>${peerResultHtml}</div>` : "";
  problemLogEl.innerHTML = `
    <p class="coding-problem-title">${labels.title}</p>
    <p class="coding-problem-intro">${labels.intro}</p>
    <p class="coding-problem-streak"><strong>${streakText}</strong> · ${summary}</p>
    <div class="coding-problem-form">
      <label class="sr-only" for="problemPlatform">${labels.platform}</label>
      <select id="problemPlatform">${PL.platforms.map((name) =>
        `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select>
      <label class="sr-only" for="problemTitle">${labels.problemTitle}</label>
      <input id="problemTitle" type="text" maxlength="${PL.titleMax}" placeholder="${labels.problemTitlePlaceholder}" autocomplete="off">
      <label class="sr-only" for="problemLink">${labels.link}</label>
      <input id="problemLink" type="url" maxlength="${PL.linkMax}" placeholder="${labels.linkPlaceholder}" autocomplete="off">
      <button id="problemAdd" type="button">${labels.add}</button>
    </div>
    <p class="coding-problem-status" role="status">${escapeHTML(status)}</p>
    ${searchRow}
    <div data-problem-list></div>
    ${peerSection}`;
  renderProblemList();
}
// Filtered own list only; no result count is shown. Updating just
// the list keeps the search box focused while typing.
function renderProblemList() {
  const host = problemLogEl?.querySelector("[data-problem-list]");
  if (!host) return;
  const labels = PL.labels;
  const query = problemSearchEnabled
    ? problemSearchQuery.trim().toLowerCase() : "";
  const platform = problemSearchEnabled ? problemPlatformFilter : "";
  const shown = problemLogEntries.filter((entry) =>
    (!platform || entry.platform === platform)
    && (!query || `${entry.title} ${entry.platform}`
      .toLowerCase().includes(query)));
  const when = (day) => new Date(`${day}T00:00:00Z`)
    .toLocaleDateString(undefined,
      { day: "numeric", month: "short", timeZone: "UTC" });
  host.innerHTML = !problemLogEntries.length
    ? `<p class="coding-problem-empty">${labels.empty}</p>`
    : !shown.length
    ? `<p class="coding-problem-empty">${escapeHTML(PLSEARCH.noMatch ?? "")}</p>`
    : `<ul class="coding-problem-list">${shown.map((entry) => {
        const title = entry.link
          ? `<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(entry.link)}">${escapeHTML(entry.title)}</a>`
          : escapeHTML(entry.title);
        return `<li><span>${when(entry.solvedOn)} · ${escapeHTML(entry.platform)} — ${title}</span><button type="button" data-problem-delete="${escapeHTML(entry.id)}">${labels.remove}</button></li>`;
      }).join("")}</ul>`;
  const clear = problemLogEl.querySelector("#problemSearchClear");
  if (clear) clear.hidden = !(problemSearchQuery || problemPlatformFilter);
}
// Count a settled search/filter once, count-only (never the text
// or platform chosen).
function countProblemSearch() {
  clearTimeout(problemSearchTimer);
  if (!problemSearchEnabled
      || !(problemSearchQuery.trim() || problemPlatformFilter)) return;
  problemSearchTimer = setTimeout(() => {
    const key = `${problemSearchQuery.trim().toLowerCase()}|${problemPlatformFilter}`;
    if (!key.replace("|", "") || key === problemSearchCountedKey) return;
    problemSearchCountedKey = key;
    void supabase.rpc(RPCS.recordCodingProblemLogSearch)
      .then(() => {}, () => {});
  }, PLSEARCH.debounceMs ?? 900);
}
// Pure compare math (unit-tested by extraction): totals, today,
// streak and per-platform counts from one person's entries.
function peerLogSummary(entries, today) {
  const byPlatform = {};
  for (const entry of entries) {
    byPlatform[entry.platform] = (byPlatform[entry.platform] || 0) + 1;
  }
  return { total: entries.length,
    today: entries.filter((entry) => entry.solvedOn === today).length,
    streak: computeProblemStreak(
      entries.map((entry) => entry.solvedOn), today),
    byPlatform };
}
// Pure common math (unit-tested by extraction): titles both logs
// have, matched case-insensitively, peer spelling kept, deduped.
function commonProblemTitles(ownEntries, peerEntries) {
  const ownTitles = new Set(ownEntries.map((entry) =>
    entry.title.trim().toLowerCase()));
  return [...new Map(peerEntries
    .filter((entry) => ownTitles.has(entry.title.trim().toLowerCase()))
    .map((entry) => [entry.title.trim().toLowerCase(), entry.title]))
    .values()];
}
// Filtered Both logged list only; no result count is shown.
function peerCommonMarkup() {
  if (!peerCommonTitles.length) {
    return `<p class="coding-problem-empty">${escapeHTML(PEERL.commonEmpty ?? "")}</p>`;
  }
  const query = peerCommonSearchEnabled
    ? peerCommonQuery.trim().toLowerCase() : "";
  const shown = query
    ? peerCommonTitles.filter((title) =>
      title.toLowerCase().includes(query))
    : peerCommonTitles;
  if (!shown.length) {
    return `<p class="coding-problem-empty">${escapeHTML(PEERSEARCH.noMatch ?? "")}</p>`;
  }
  return `<ul class="coding-problem-list">${shown.map((title) =>
    `<li><span>${escapeHTML(title)}</span></li>`).join("")}</ul>`;
}
// Count a settled search once, count-only (never the text).
function countPeerCommonSearch() {
  clearTimeout(peerCommonTimer);
  if (!peerCommonSearchEnabled || !peerCommonQuery.trim()) return;
  peerCommonTimer = setTimeout(() => {
    const key = peerCommonQuery.trim().toLowerCase();
    if (!key || key === peerCommonCountedKey) return;
    peerCommonCountedKey = key;
    void supabase.rpc(RPCS.recordCodingPeerCommonSearch)
      .then(() => {}, () => {});
  }, PEERSEARCH.debounceMs ?? 900);
}
// Pure study-plan math (unit-tested by extraction): focus topics
// are your own Learning, then Not started, then Done (revision);
// gap problems are peer titles you have not logged, deduped,
// peer spelling/order kept, one per plan day.
function peerStudyPlan(ownEntries, peerEntries, statuses, topics, days) {
  const ownTitles = new Set(ownEntries.map((entry) =>
    entry.title.trim().toLowerCase()));
  const gap = [...new Map(peerEntries
    .filter((entry) => !ownTitles.has(entry.title.trim().toLowerCase()))
    .map((entry) => [entry.title.trim().toLowerCase(), entry]))
    .values()];
  const rank = (topic) => statuses[topic] === "learning" ? 0
    : statuses[topic] === "done" ? 2 : 1;
  const focus = [...topics].sort((a, b) =>
    rank(a) - rank(b) || topics.indexOf(a) - topics.indexOf(b));
  const rows = Array.from({ length: days }, (_, index) => ({
    day: index + 1,
    topic: focus.length ? focus[index % focus.length] : "",
    status: focus.length
      ? (statuses[focus[index % focus.length]] ?? "not_started") : "",
    problem: gap[index] ?? null,
  }));
  return { gapCount: gap.length, focus, rows };
}
function peerStudyPlanMarkup(data, peerEntries) {
  if (!peerStudyPlanEnabled) return "";
  const username = data.username ?? "";
  const key = username.toLowerCase();
  if (key && !peerStudyPlanCounted.has(key)) {
    peerStudyPlanCounted.add(key); // once per peer per visit
    void supabase.rpc(RPCS.recordCodingPeerStudyPlan)
      .then(() => {}, () => {});
  }
  const topics = CODING.topics?.list ?? [];
  const statusLabel = Object.fromEntries(CODING.topics?.statuses ?? []);
  const plan = peerStudyPlan(problemLogEntries, peerEntries,
    topicStatus, topics, PEERPLAN.days ?? 7);
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [k, v]) => out.replaceAll(`{${k}}`, v), text ?? "");
  const gapLine = plan.gapCount === 0
    ? fill(PEERPLANL.noGapLine, { username })
    : plan.gapCount === 1
    ? fill(PEERPLANL.gapLineOne, { username })
    : fill(PEERPLANL.gapLine, { username, count: plan.gapCount });
  const focusTopics = plan.focus.filter((topic) =>
    topicStatus[topic] !== "done");
  const shownGap = plan.rows.filter((row) => row.problem).length;
  const more = plan.gapCount - shownGap;
  return `<p class="coding-problem-title">${escapeHTML(fill(PEERPLANL.title, { username }))}</p>
    <p class="coding-problem-intro">${escapeHTML(fill(PEERPLANL.intro, { username }))}</p>
    <p class="coding-problem-empty">${escapeHTML(gapLine)}</p>
    ${focusTopics.length ? `<p class="coding-problem-empty">${escapeHTML(fill(PEERPLANL.focusLine, { topics: focusTopics.join(", ") }))}</p>` : ""}
    <ul class="coding-problem-list">${plan.rows.map((row) => {
      const task = row.problem
        ? fill(PEERPLANL.taskGap, { platform: row.problem.platform, title: row.problem.title })
        : fill(PEERPLANL.taskTopic, { topic: row.topic });
      const line = escapeHTML(fill(PEERPLANL.dayLine, {
        day: row.day, topic: row.topic,
        status: statusLabel[row.status] ?? row.status, task }));
      const linked = row.problem?.link
        ? line.replace(escapeHTML(row.problem.title),
            `<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(row.problem.link)}">${escapeHTML(row.problem.title)}</a>`)
        : line;
      return `<li><span>${linked}</span></li>`;
    }).join("")}</ul>
    ${more > 0 ? `<p class="coding-problem-empty">${escapeHTML(fill(PEERPLANL.moreLine, { username, count: more }))}</p>` : ""}
    <p class="coding-problem-empty">${escapeHTML(PEERPLANL.note ?? "")}</p>`;
}
function peerResultMarkup(data) {
  const username = escapeHTML(data.username ?? "");
  if (data.blocked) return `<p class="coding-problem-empty">${escapeHTML(PEERL.blocked ?? "")}</p>`;
  if (!data.found) return `<p class="coding-problem-empty">${escapeHTML(PEERL.notFound ?? "")}</p>`;
  if (!data.public) return `<p class="coding-problem-empty">${escapeHTML((PEERL.isPrivate ?? "").replace("{username}", data.username ?? ""))}</p>`;
  const today = istToday();
  const own = peerLogSummary(problemLogEntries, today);
  const peerEntries = Array.isArray(data.entries) ? data.entries : [];
  const peer = peerLogSummary(peerEntries, today);
  const line = (who, summary) => escapeHTML((PEERL.summaryLine ?? "")
    .replace("{who}", who).replace("{total}", summary.total)
    .replace("{today}", summary.today).replace("{streak}", summary.streak));
  const platforms = PL.platforms.filter((name) =>
    own.byPlatform[name] || peer.byPlatform[name]);
  peerCommonTitles = commonProblemTitles(problemLogEntries, peerEntries);
  const common = peerCommonTitles;
  const when = (day) => new Date(`${day}T00:00:00Z`)
    .toLocaleDateString(undefined,
      { day: "numeric", month: "short", timeZone: "UTC" });
  return `<p class="coding-problem-streak">${line(PEERL.you ?? "", own)}<br>${line(`@${data.username ?? ""}`, peer)}</p>
    ${platforms.map((name) => `<p class="coding-problem-empty">${escapeHTML((PEERL.platformLine ?? "").replace("{platform}", name).replace("{own}", own.byPlatform[name] || 0).replace("{username}", data.username ?? "").replace("{peer}", peer.byPlatform[name] || 0))}</p>`).join("")}
    <p class="coding-problem-title">${escapeHTML(PEERL.commonTitle ?? "")}</p>
    ${common.length && peerCommonSearchEnabled ? `<div class="coding-problem-form coding-problem-search">
      <label class="sr-only" for="peerCommonSearch">${escapeHTML(PEERSEARCH.label ?? "")}</label>
      <input id="peerCommonSearch" type="search" autocomplete="off" placeholder="${escapeHTML(PEERSEARCH.placeholder ?? "")}" value="${escapeHTML(peerCommonQuery)}">
      <button id="peerCommonSearchClear" type="button" ${peerCommonQuery ? "" : "hidden"}>${escapeHTML(PEERSEARCH.clearLabel ?? "")}</button>
    </div>` : ""}
    <div data-peer-common>${peerCommonMarkup()}</div>
    ${peerStudyPlanMarkup(data, peerEntries)}
    <p class="coding-problem-title">${escapeHTML((PEERL.peerTitle ?? "").replace("{username}", data.username ?? ""))}</p>
    ${peerEntries.length ? `<ul class="coding-problem-list">${peerEntries.map((entry) => {
        const title = entry.link
          ? `<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(entry.link)}">${escapeHTML(entry.title)}</a>`
          : escapeHTML(entry.title);
        return `<li><span>${when(entry.solvedOn)} \u00b7 ${escapeHTML(entry.platform)} \u2014 ${title}</span></li>`;
      }).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML((PEERL.peerEmpty ?? "").replace("{username}", data.username ?? ""))}</p>`}`;
}
async function refreshProblemLog(status = "") {
  const { data, error } = await supabase.rpc(RPCS.myCodingProblemLog);
  if (error || !data) return false;
  problemLogEntries = Array.isArray(data.entries) ? data.entries : [];
  myLogPublic = data.logPublic === true;
  renderProblemLog(status);
  // Plan done counts read the problem log, so keep it in sync.
  void refreshPracticePlan();
  return true;
}
problemLogEl?.addEventListener("click", async (event) => {
  const labels = PL.labels;
  const deleteButton = event.target.closest("[data-problem-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { error } = await supabase.rpc(RPCS.deleteCodingProblem,
      { p_id: deleteButton.dataset.problemDelete });
    if (error) {
      deleteButton.disabled = false;
      problemLogEl.querySelector(".coding-problem-status")
        .textContent = labels.failed;
      return;
    }
    await refreshProblemLog(labels.removed);
    return;
  }
  if (event.target.closest("#problemSearchClear")) {
    problemSearchQuery = ""; problemPlatformFilter = "";
    problemSearchCountedKey = "";
    const input = problemLogEl.querySelector("#problemSearch");
    if (input) { input.value = ""; input.focus(); }
    const select = problemLogEl.querySelector("#problemPlatformFilter");
    if (select) select.value = "";
    renderProblemList();
    return;
  }
  if (event.target.closest("#peerCommonSearchClear")) {
    peerCommonQuery = ""; peerCommonCountedKey = "";
    const input = problemLogEl.querySelector("#peerCommonSearch");
    if (input) { input.value = ""; input.focus(); }
    const clear = problemLogEl.querySelector("#peerCommonSearchClear");
    if (clear) clear.hidden = true;
    const host = problemLogEl.querySelector("[data-peer-common]");
    if (host) host.innerHTML = peerCommonMarkup();
    return;
  }
  if (event.target.closest("#peerCompare")) {
    const button = problemLogEl.querySelector("#peerCompare");
    const statusEl = problemLogEl.querySelector("[data-peer-status]");
    peerUsername = problemLogEl.querySelector("#peerUsername").value.trim();
    if (!peerUsername.replace(/^@+/, "")) {
      if (statusEl) statusEl.textContent = PEERL.enterUsername ?? "";
      return;
    }
    button.disabled = true;
    button.textContent = PEERL.comparing ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.codingPeerProblemLog, { p_username: peerUsername });
    button.disabled = false;
    button.textContent = PEERL.compare ?? "";
    if (error || !data || data.enabled === false) {
      if (statusEl) statusEl.textContent = PEERL.failed ?? "";
      return;
    }
    peerCommonQuery = ""; peerCommonCountedKey = "";
    peerCommonTitles = [];
    if (peerStudyPlanEnabled && data.public
        && !Object.keys(topicStatus).length) {
      // Own topics only, for the plan; a private/off tracker
      // simply leaves every topic Not started in the plan.
      const own = await supabase.rpc(RPCS.myCodingTopics)
        .then((result) => result, () => null);
      if (own?.data && own.data.enabled !== false) {
        topicStatus = Object.fromEntries((own.data.entries ?? [])
          .filter((entry) => (CODING.topics?.list ?? [])
            .includes(entry.topic))
          .map((entry) => [entry.topic, entry.status]));
      }
    }
    peerResultHtml = peerResultMarkup(data);
    const host = problemLogEl.querySelector("[data-peer-result]");
    if (host) host.innerHTML = peerResultHtml;
    if (statusEl) statusEl.textContent = "";
    return;
  }
  if (!event.target.closest("#problemAdd")) return;
  const addButton = problemLogEl.querySelector("#problemAdd");
  const title = problemLogEl.querySelector("#problemTitle").value.trim();
  const link = problemLogEl.querySelector("#problemLink").value.trim();
  const statusEl = problemLogEl.querySelector(".coding-problem-status");
  if (!title) { statusEl.textContent = labels.enterTitle; return; }
  if (link && !/^https?:\/\/\S+$/.test(link)) {
    statusEl.textContent = labels.badLink; return;
  }
  addButton.disabled = true;
  addButton.textContent = labels.adding;
  const { error } = await supabase.rpc(RPCS.logCodingProblem, {
    p_platform: problemLogEl.querySelector("#problemPlatform").value,
    p_title: title, p_link: link || null,
  });
  if (error) {
    addButton.disabled = false;
    addButton.textContent = labels.add;
    statusEl.textContent = labels.failed;
    return;
  }
  await refreshProblemLog(labels.added);
});
problemLogEl?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.closest("#peerUsername")) {
    event.preventDefault();
    problemLogEl.querySelector("#peerCompare")?.click();
    return;
  }
  if (event.key === "Enter"
      && event.target.closest("#problemTitle, #problemLink")) {
    event.preventDefault();
    problemLogEl.querySelector("#problemAdd")?.click();
  }
});
problemLogEl?.addEventListener("input", (event) => {
  if (event.target.closest("#peerCommonSearch")) {
    peerCommonQuery = event.target.value;
    const host = problemLogEl.querySelector("[data-peer-common]");
    if (host) host.innerHTML = peerCommonMarkup();
    const clear = problemLogEl.querySelector("#peerCommonSearchClear");
    if (clear) clear.hidden = !peerCommonQuery;
    countPeerCommonSearch();
    return;
  }
  if (!event.target.closest("#problemSearch")) return;
  problemSearchQuery = event.target.value;
  renderProblemList();
  countProblemSearch();
});
problemLogEl?.addEventListener("change", async (event) => {
  if (event.target.closest("#problemLogPublic")) {
    const checkbox = event.target;
    const statusEl = problemLogEl.querySelector("[data-peer-status]");
    checkbox.disabled = true;
    const { data, error } = await supabase.rpc(
      RPCS.setMyCodingProblemLogPublic,
      { p_public: checkbox.checked });
    checkbox.disabled = false;
    if (error || !data) {
      checkbox.checked = myLogPublic;
      if (statusEl) statusEl.textContent = PEERL.toggleFailed ?? "";
      return;
    }
    myLogPublic = data.logPublic === true;
    checkbox.checked = myLogPublic;
    if (statusEl) statusEl.textContent = myLogPublic
      ? (PEERL.publicOn ?? "") : (PEERL.publicOff ?? "");
    return;
  }
  if (!event.target.closest("#problemPlatformFilter")) return;
  problemPlatformFilter = event.target.value;
  renderProblemList();
  countProblemSearch();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingProblemLogEnabled).maybeSingle(),
  supabase.auth.getSession(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingProblemLogSearchEnabled)
    .maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingPeerLogEnabled)
    .maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingPeerCommonSearchEnabled)
    .maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingPeerStudyPlanEnabled)
    .maybeSingle(),
]).then(async ([setting, session, searchSetting, peerSetting,
    peerCommonSetting, peerPlanSetting]) => {
  problemSearchEnabled = searchSetting.data?.value !== "false";
  peerLogEnabled = peerSetting.data?.value !== "false";
  peerCommonSearchEnabled = peerCommonSetting.data?.value !== "false";
  peerStudyPlanEnabled = peerPlanSetting.data?.value !== "false";
  if (!problemLogEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  problemLogEl.hidden = false;
  renderProblemLog();
  await refreshProblemLog();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshProblemLog();
  });
}).catch(() => {});


// Daily problem set (CODING.dailySet): your own set for today,
// picked server-side from your DSA topics and problem log; mark
// each done, private completed-set streak. Signed-in only.
const dailySetEl = document.querySelector("#codingDailySet");
const DAILY = CODING.dailySet ?? { size: 3, labels: {} };
let dailySet = null;
function renderDailySet(status = "") {
  if (!dailySetEl || dailySetEl.hidden || !dailySet) return;
  const labels = DAILY.labels;
  const items = Array.isArray(dailySet.items) ? dailySet.items : [];
  const done = items.filter((item) => item.done).length;
  const streak = Number(dailySet.streak) || 0;
  const streakText = streak === 0 ? labels.streakNone
    : streak === 1 ? labels.streakOne
    : (labels.streak ?? "").replace("{days}", streak);
  const reason = (item) => item.reason === "learning"
    ? labels.reasonLearning : item.reason === "done"
    ? labels.reasonDone : labels.reasonNew;
  dailySetEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(labels.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(labels.intro ?? "")}</p>
    <p class="coding-problem-streak"><strong>${escapeHTML(streakText ?? "")}</strong> · ${escapeHTML((labels.summary ?? "").replace("{done}", done).replace("{total}", items.length))} · ${escapeHTML((labels.logLine ?? "").replace("{today}", dailySet.logToday ?? 0).replace("{total}", dailySet.logTotal ?? 0))}</p>
    <ul class="coding-problem-list">${items.map((item) => `
      <li><span>${escapeHTML((labels.item ?? "").replace("{topic}", item.topic))} · ${escapeHTML(reason(item) ?? "")}</span><button type="button" data-daily-set-item="${escapeHTML(item.slot)}" aria-pressed="${Boolean(item.done)}">${escapeHTML(item.done ? labels.doneLabel : labels.markDone)}</button></li>`).join("")}</ul>
    <p class="coding-problem-status" role="status">${escapeHTML(status || (items.length && done === items.length ? labels.complete ?? "" : ""))}</p>`;
}
async function refreshDailySet(status = "") {
  const { data, error } = await supabase.rpc(RPCS.myCodingDailySet, {
    p_topics: CODING.topics?.list ?? [], p_size: DAILY.size ?? 3,
  });
  if (error || !data || data.enabled === false) return false;
  dailySet = data;
  renderDailySet(status);
  return true;
}
dailySetEl?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-daily-set-item]");
  if (!button || button.disabled) return;
  const item = (dailySet?.items ?? [])
    .find((entry) => String(entry.slot) === button.dataset.dailySetItem);
  if (!item) return;
  button.disabled = true;
  const { data, error } = await supabase.rpc(
    RPCS.setCodingDailySetItem,
    { p_slot: item.slot, p_done: !item.done });
  if (error || data?.ok === false) {
    button.disabled = false;
    renderDailySet(DAILY.labels.failed ?? "");
    return;
  }
  await refreshDailySet();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingDailySetEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (!dailySetEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  dailySetEl.hidden = false;
  if (!await refreshDailySet()) dailySetEl.hidden = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !dailySetEl.hidden) {
      void refreshDailySet();
    }
  });
}).catch(() => {});

// Weekly practice plan (CODING.practicePlan): own Mon-Sun targets
// per DSA topic, weakest first, from own topic progress, problem
// log and rating goal (server-built). Done counts read the
// problem log: marking done logs the problem, hand-logging a
// problem naming the topic counts too. Own only, signed-in only.
const practicePlanEl = document.querySelector("#codingPracticePlan");
const PPLAN = CODING.practicePlan ?? {};
const PPLANL = PPLAN.labels ?? {};
let practicePlan = null;
let practicePlanCopyEnabled = true;
let practicePlanCounted = false;
let practicePlanLoaded = false;
const planFill = (text, values) => Object.entries(values).reduce(
  (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text ?? "");
const planDay = (day) => new Date(`${day}T00:00:00Z`)
  .toLocaleDateString(undefined,
    { day: "numeric", month: "short", timeZone: "UTC" });
// Pure daily suggestion (unit-tested by extraction): spread what
// is left over the days left (today included), weakest topics
// first, capped by the central daily max.
function practicePlanToday(items, daysLeft, dailyMax) {
  const remaining = (items ?? [])
    .map((item) => ({ topic: item.topic,
      left: Math.max(0, (item.target ?? 0) - (item.done ?? 0)) }))
    .filter((item) => item.left > 0);
  const totalLeft = remaining.reduce((sum, item) => sum + item.left, 0);
  if (!totalLeft) return [];
  const todayCount = Math.min(dailyMax ?? totalLeft,
    Math.ceil(totalLeft / Math.max(1, daysLeft ?? 1)));
  const picks = [];
  let index = 0;
  while (picks.reduce((sum, pick) => sum + pick.count, 0) < todayCount) {
    const item = remaining[index % remaining.length];
    const pick = picks.find((entry) => entry.topic === item.topic);
    if (pick && pick.count < item.left) pick.count += 1;
    else if (!pick) picks.push({ topic: item.topic, count: 1 });
    index += 1;
    if (index > todayCount * remaining.length + remaining.length) break;
  }
  return picks;
}
// Pure week lines (unit-tested by extraction).
function buildPracticePlanLines(plan, cfg) {
  const labels = cfg.labels ?? {};
  const items = plan?.items ?? [];
  const target = items.reduce((sum, item) => sum + (item.target ?? 0), 0);
  const done = items.reduce((sum, item) => sum + (item.done ?? 0), 0);
  const percent = target ? Math.round((done / target) * 100) : 0;
  const daysLeft = Math.max(1, plan?.daysLeft ?? 1);
  const elapsed = Math.max(0, 7 - daysLeft + 1);
  const expected = Math.round((target * elapsed) / 7);
  const lines = {
    week: planFill(labels.weekLine,
      { start: plan?.weekStart ?? "", end: plan?.weekEnd ?? "" }),
    progress: done >= target && target > 0
      ? planFill(labels.progressComplete, { done, target })
      : planFill(labels.progress, { done, target, percent }),
    pace: done >= target ? ""
      : done >= expected ? labels.paceOnTrack ?? ""
      : planFill(labels.paceBehind,
          { left: target - done, days: daysLeft }),
    goal: plan?.goalBoost > 0
      ? planFill(labels.goalLine,
          { target: plan.weeklyTarget ?? target, boost: plan.goalBoost })
      : planFill(labels.noGoalLine,
          { target: plan?.weeklyTarget ?? target }),
    today: practicePlanToday(items, daysLeft, cfg.dailyMax)
      .map((pick) => planFill(labels.todayItem, pick)),
    history: (plan?.history ?? []).map((week) => planFill(
      labels.historyLine, { start: week.weekStart, end: week.weekEnd,
        done: week.done, target: week.target,
        percent: week.target
          ? Math.round((week.done / week.target) * 100) : 0 })),
  };
  return lines;
}
// Pure copy text (unit-tested by extraction): the plan lines
// already on screen -- week, progress, pace, goal, today's
// set, topics and past weeks -- clipboard only.
function buildPracticePlanCopyText(plan, cfg, statusLabel = {}) {
  const labels = cfg.labels ?? {};
  const copy = cfg.copy ?? {};
  const lines = buildPracticePlanLines(plan, cfg);
  const out = [copy.heading ?? "", "", lines.week, lines.progress];
  if (lines.pace) out.push(lines.pace);
  out.push(lines.goal, "", copy.todayHeading ?? "");
  out.push(...(lines.today.length ? lines.today
    : [labels.todayDone ?? ""]));
  out.push("");
  for (const item of plan?.items ?? []) {
    out.push(planFill(labels.topicLine, {
      topic: item.topic, done: item.done, target: item.target,
      status: statusLabel[item.status] ?? item.status,
      recent: item.recentLogged ?? 0, days: cfg.recentDays ?? "" }));
  }
  out.push("", copy.historyHeading ?? "");
  out.push(...(lines.history.length ? lines.history
    : [labels.historyEmpty ?? ""]));
  return out.join("\n");
}
function renderPracticePlan(status = "") {
  if (!practicePlanEl || practicePlanEl.hidden) return;
  if (!practicePlanLoaded) {
    practicePlanEl.innerHTML = `
      <p class="coding-problem-title">${escapeHTML(PPLANL.title ?? "")}</p>
      <p class="coding-problem-empty">${escapeHTML(PPLANL.loading ?? "")}</p>`;
    return;
  }
  if (!practicePlan) {
    practicePlanEl.innerHTML = `
      <p class="coding-problem-title">${escapeHTML(PPLANL.title ?? "")}</p>
      <p class="coding-problem-empty">${escapeHTML(status || (PPLANL.failed ?? ""))}</p>`;
    return;
  }
  const items = practicePlan.items ?? [];
  const statusLabel = Object.fromEntries(CODING.topics?.statuses ?? []);
  const lines = buildPracticePlanLines(
    { ...practicePlan,
      weekStart: planDay(practicePlan.weekStart),
      weekEnd: planDay(practicePlan.weekEnd),
      history: (practicePlan.history ?? []).map((week) => ({
        ...week, weekStart: planDay(week.weekStart),
        weekEnd: planDay(week.weekEnd) })) }, PPLAN);
  practicePlanEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(PPLANL.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(PPLANL.intro ?? "")}</p>
    <p class="coding-problem-streak"><strong>${escapeHTML(lines.week)}</strong> \u00b7 ${escapeHTML(lines.progress)}${lines.pace ? ` \u00b7 ${escapeHTML(lines.pace)}` : ""}</p>
    <p class="coding-problem-intro">${escapeHTML(lines.goal)}</p>
    ${items.length ? `
    <p class="coding-problem-title">${escapeHTML(PPLANL.todayTitle ?? "")}</p>
    ${lines.today.length
      ? `<ul class="coding-problem-list">${lines.today.map((text) =>
          `<li><span>${escapeHTML(text)}</span></li>`).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML(PPLANL.todayDone ?? "")}</p>`}
    <ul class="coding-problem-list">${items.map((item) => `
      <li><span>${escapeHTML(planFill(PPLANL.topicLine, {
        topic: item.topic, done: item.done, target: item.target,
        status: statusLabel[item.status] ?? item.status,
        recent: item.recentLogged ?? 0, days: PPLAN.recentDays ?? "" }))}</span><span><button type="button" data-plan-done="${escapeHTML(item.topic)}" ${item.done >= item.target ? "disabled" : ""}>${escapeHTML(item.done >= item.target ? PPLANL.doneLabel ?? "" : PPLANL.markDone ?? "")}</button>${item.done > 0 ? ` <button type="button" data-plan-undo="${escapeHTML(item.topic)}">${escapeHTML(PPLANL.undo ?? "")}</button>` : ""}</span></li>`).join("")}</ul>
    <p class="coding-problem-intro">${escapeHTML(PPLANL.syncNote ?? "")}</p>
    <p><button type="button" data-plan-rebuild>${escapeHTML(PPLANL.rebuild ?? "")}</button>${practicePlanCopyEnabled ? ` <button type="button" data-plan-copy>${escapeHTML(PPLAN.copy?.label ?? "")}</button>` : ""}</p>`
    : `<p class="coding-problem-empty">${escapeHTML(PPLANL.empty ?? "")}</p>`}
    <p class="coding-problem-title">${escapeHTML(PPLANL.historyTitle ?? "")}</p>
    ${lines.history.length
      ? `<ul class="coding-problem-list">${lines.history.map((text) =>
          `<li><span>${escapeHTML(text)}</span></li>`).join("")}</ul>`
      : `<p class="coding-problem-empty">${escapeHTML(PPLANL.historyEmpty ?? "")}</p>`}
    <p class="coding-problem-status" role="status">${escapeHTML(status)}</p>`;
}
const practicePlanParams = () => ({
  p_topics: CODING.topics?.list ?? [],
  p_topics_per_week: PPLAN.topicsPerWeek,
  p_base_weekly: PPLAN.baseWeeklyTarget,
  p_min_weekly: PPLAN.minWeeklyTarget,
  p_max_weekly: PPLAN.maxWeeklyTarget,
  p_goal_boost: PPLAN.goalBoost,
  p_recent_days: PPLAN.recentDays,
});
async function refreshPracticePlan(status = "") {
  if (!practicePlanEl || practicePlanEl.hidden) return false;
  const { data, error } = await supabase.rpc(
    RPCS.myCodingPracticePlan, practicePlanParams());
  practicePlanLoaded = true;
  if (error || !data) { renderPracticePlan(status); return false; }
  if (data.enabled === false) {
    practicePlanEl.hidden = true;
    return false;
  }
  practicePlan = data;
  renderPracticePlan(status);
  if (!practicePlanCounted && (data.items ?? []).length) {
    practicePlanCounted = true;
    void supabase.rpc(RPCS.recordCodingPracticePlanView,
      { p_topics: data.items.length }).catch(() => {});
  }
  return true;
}
practicePlanEl?.addEventListener("click", async (event) => {
  const doneButton = event.target.closest("[data-plan-done]");
  const undoButton = event.target.closest("[data-plan-undo]");
  const rebuildButton = event.target.closest("[data-plan-rebuild]");
  const copyButton = event.target.closest("[data-plan-copy]");
  if (copyButton && !copyButton.disabled) {
    if (!practicePlanCopyEnabled || !practicePlan) return;
    copyButton.disabled = true;
    const statusLabel = Object.fromEntries(
      CODING.topics?.statuses ?? []);
    const text = buildPracticePlanCopyText(
      { ...practicePlan,
        weekStart: planDay(practicePlan.weekStart),
        weekEnd: planDay(practicePlan.weekEnd),
        history: (practicePlan.history ?? []).map((week) => ({
          ...week, weekStart: planDay(week.weekStart),
          weekEnd: planDay(week.weekEnd) })) }, PPLAN, statusLabel);
    try {
      await navigator.clipboard.writeText(text);
      // Count only (copies + topics, never topics/numbers).
      void supabase.rpc(RPCS.recordCodingPracticePlanCopy,
        { p_topics: (practicePlan.items ?? []).length })
        .catch(() => {});
      renderPracticePlan(PPLAN.copy?.copiedLabel ?? "");
    } catch {
      renderPracticePlan(PPLAN.copy?.failedLabel ?? "");
    }
    return;
  }
  const button = doneButton || undoButton || rebuildButton;
  if (!button || button.disabled) return;
  button.disabled = true;
  const topic = button.dataset.planDone || button.dataset.planUndo || "";
  const title = planFill(PPLAN.logTitle, { topic });
  let result;
  if (doneButton) {
    result = await supabase.rpc(RPCS.markCodingPracticePlanDone, {
      p_topic: topic, p_platform: PPLAN.logPlatform, p_title: title });
  } else if (undoButton) {
    result = await supabase.rpc(RPCS.undoCodingPracticePlanDone,
      { p_topic: topic, p_title: title });
  } else {
    result = await supabase.rpc(RPCS.rebuildCodingPracticePlan,
      practicePlanParams());
    if (!result.error && result.data?.enabled !== false) {
      practicePlan = result.data;
      practicePlanLoaded = true;
      renderPracticePlan(PPLANL.rebuilt ?? "");
      return;
    }
    renderPracticePlan(PPLANL.actionFailed ?? "");
    return;
  }
  if (result.error || result.data?.ok === false) {
    renderPracticePlan(undoButton
      ? PPLANL.undoFailed ?? "" : PPLANL.actionFailed ?? "");
    return;
  }
  // The log changed, so refresh both sides of the sync.
  await refreshPracticePlan(
    doneButton ? PPLANL.marked ?? "" : PPLANL.undone ?? "");
  if (!problemLogEl?.hidden) await refreshProblemLog();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingPracticePlanEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("key,value")
    .eq("key", SITE_SETTING_KEYS.codingPracticePlanCopyEnabled)
    .maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, copySetting, session]) => {
  practicePlanCopyEnabled = copySetting.data?.value !== "false";
  if (!practicePlanEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  practicePlanEl.hidden = false;
  renderPracticePlan();
  await refreshPracticePlan();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible"
        && !practicePlanEl.hidden) void refreshPracticePlan();
  });
}).catch(() => {});

// DSA topic tracker (CODING.topics): own plain-text progress only,
// signed-in only; signed-out visitors see nothing.
const topicsEl = document.querySelector("#codingTopics");
const TOPICS = CODING.topics ?? { list: [], statuses: [], labels: {} };
let topicStatus = {};
function renderTopics(status = "") {
  if (!topicsEl || topicsEl.hidden) return;
  const labels = TOPICS.labels;
  const done = TOPICS.list.filter((t) => topicStatus[t] === "done").length;
  const learning = TOPICS.list
    .filter((t) => topicStatus[t] === "learning").length;
  const summary = (labels.summary ?? "")
    .replace("{done}", done).replace("{total}", TOPICS.list.length)
    .replace("{learning}", learning);
  topicsEl.innerHTML = `
    <p class="coding-problem-title">${escapeHTML(labels.title ?? "")}</p>
    <p class="coding-problem-intro">${escapeHTML(labels.intro ?? "")}</p>
    <p class="coding-problem-streak"><strong>${escapeHTML(summary)}</strong></p>
    <ul class="coding-topic-list">${TOPICS.list.map((topic) => `
      <li><span>${escapeHTML(topic)}</span>
      <label class="sr-only" for="topic-${escapeHTML(topic)}">${escapeHTML(topic)}</label>
      <select id="topic-${escapeHTML(topic)}" data-topic="${escapeHTML(topic)}">
        ${TOPICS.statuses.map(([value, label]) =>
          `<option value="${escapeHTML(value)}" ${value === (topicStatus[topic] ?? "not_started") ? "selected" : ""}>${escapeHTML(label)}</option>`).join("")}
      </select></li>`).join("")}</ul>
    <p class="coding-problem-status" role="status">${escapeHTML(status)}</p>`;
}
topicsEl?.addEventListener("change", async (event) => {
  const select = event.target.closest("[data-topic]");
  if (!select) return;
  const topic = select.dataset.topic;
  const previous = topicStatus[topic] ?? "not_started";
  select.disabled = true;
  const { data, error } = await supabase.rpc(RPCS.setCodingTopic,
    { p_topic: topic, p_status: select.value });
  if (error || data?.ok === false) {
    topicStatus[topic] = previous;
    renderTopics(TOPICS.labels.failed ?? "");
    return;
  }
  topicStatus[topic] = select.value;
  prepTopicStatus = { ...prepTopicStatus, [topic]: select.value };
  renderTopics(TOPICS.labels.saved ?? "");
  renderContests();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.codingTopicsEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (!topicsEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  const { data, error } = await supabase.rpc(RPCS.myCodingTopics);
  if (error || !data || data.enabled === false) return;
  topicStatus = Object.fromEntries((data.entries ?? [])
    .filter((entry) => TOPICS.list.includes(entry.topic))
    .map((entry) => [entry.topic, entry.status]));
  topicsEl.hidden = false;
  renderTopics();
}).catch(() => {});

document.querySelector("#refreshCodingBoard").addEventListener("click", () => {
  const button = document.querySelector("#refreshCodingBoard");
  // Rate-safe: a Refresh inside the central min gap reuses the live
  // values just fetched instead of hammering Codeforces/LeetCode.
  if (!profilesInFlight && Date.now() - lastStatsAt < CODING.refreshMinGapMs) {
    boardStatus.textContent = CODING.labels.justUpdated;
    return;
  }
  button.disabled = true;
  button.textContent = CODING.labels.refreshing;
  loadProfiles(true)
    .catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; })
    .finally(() => { button.disabled = false; button.textContent = CODING.labels.refresh; });
});

void supabase.auth.getSession().then(({ data: { session } }) => {
  if (session?.user) void ensureUsername({ supabase, user: session.user });
});
{
  await loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; });
}
