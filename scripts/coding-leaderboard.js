import { supabase } from "./supabase.js";
import { CODING, EXTERNAL_URLS, RPCS, STORAGE_KEYS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261225-closefriends399";
import { fetchAllRows } from "./helpers.js?v=20261225-closefriends399";

const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
let profiles = [];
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
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td class="coding-student"><span class="coding-student-copy${p.username ? " has-username" : ""}"><span class="coding-rank" aria-label="Rank pending">—</span><strong>${escapeHTML(p.display_name || (p.username ? `@${p.username}` : "Student"))}</strong>${p.display_name && p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</span><button class="coding-detail-toggle" type="button" aria-expanded="false" aria-label="Show coding details for ${escapeHTML(p.display_name || p.username || "student")}">Details</button></td><td class="campus-rating">\u2014</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}<small class="cf-rating">Loading…</small></td><td class="cf-solved">—</td><td>${p.leetcode_username ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.leetcodeProfile}${encodeURIComponent(p.leetcode_username)}/">${escapeHTML(p.leetcode_username)}</a>` : "—"}<small class="lc-rating">Loading…</small></td><td class="lc-solved">—</td></tr>`).join("");
  boardStatus.textContent = CODING.labels.updating;
  void loadStats(profiles, force);
}

rows.addEventListener("click", (event) => {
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
    row.querySelector(".campus-rating").innerHTML = entry.score == null
      ? "Unranked"
      : `${entry.score.toFixed(1)}<small>${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length} platform${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length === 1 ? "" : "s"}</small>`;
  });
  boardStatus.textContent = CODING.labels.updating;
}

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
