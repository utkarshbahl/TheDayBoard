import { supabase } from "./supabase.js";
import { CODING, EXTERNAL_URLS, RPCS, STORAGE_KEYS, TABLES, SITE_SETTING_KEYS, TIMEOUTS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261231-fix996";
import { fetchAllRows } from "./helpers.js?v=20261231-fix996";

const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
let profiles = [];
let compareEnabled = true;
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
  rows.innerHTML = '<tr aria-hidden="true"><td><span class="skeleton-bar skeleton-temp"></span></td><td><div class="skeleton-row"><span class="skeleton-bar skeleton-avatar"></span><span class="skeleton-bar skeleton-line"></span></div></td><td><span class="skeleton-bar skeleton-line"></span></td><td><span class="skeleton-bar skeleton-line"></span></td><td><span class="skeleton-bar skeleton-line"></span></td></tr>'.repeat(3);
  const { data, error } = await fetchAllRows((from, to) => supabase.rpc(RPCS.codingLeaderboardProfiles).range(from, to));
  if (error) throw error;
  profiles = data || [];
  if (!profiles.length) {
    rows.innerHTML = '<tr><td colspan="5">No coding profiles yet. Be the first to connect yours.</td></tr>';
    return;
  }
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td class="coding-student"><span class="coding-student-copy${p.username ? " has-username" : ""}"><span class="coding-rank" aria-label="Rank pending">—</span><strong>${escapeHTML(p.display_name || (p.username ? `@${p.username}` : "Student"))}</strong>${p.display_name && p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</span><button class="coding-detail-toggle" type="button" aria-expanded="false" aria-label="Show coding details for ${escapeHTML(p.display_name || p.username || "student")}">Details</button></td><td class="campus-rating">\u2014</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}${p.codeforces_handle ? '<small class="cf-rating">—</small>' : ""}</td><td class="cf-solved">—</td></tr>`).join("");
  renderCompareOptions();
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
    const score = { cfRating: null };
    const cf = cache[`cf:${person.codeforces_handle}`];
    if (cf) Object.assign(score, cf.data);
    scores.set(person.user_id, score);
    paint(person, score);
  }
  const save = (key, data) => { cache[key] = { at: Date.now(), data }; writeCache(cache); };

  // Ratings: ONE batched Codeforces user.info for every handle.
  const cfPeople = people.filter((person) => person.codeforces_handle && !fresh(`cf:${person.codeforces_handle}`));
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
  await cfInfo;
  rankPeople(people, scores);

  // Solved counts are context only, so they never block ranking. Codeforces
  // allows ~1 request/2s, so stagger those in the background.
  const cfSolvedPeople = people.filter((person) => person.codeforces_handle);
  for (const person of cfSolvedPeople) {
    const score = scores.get(person.user_id);
    const solvedEntry = cache[`cf:${person.codeforces_handle}`];
    if (!force && solvedEntry?.data?.cfSolved != null && Date.now() - solvedEntry.at < CODING.solvedCacheMs) {
      continue; // do NOT re-save: renewing timestamp made stale solved count immortal
    }
    try {
      const exact = await fetchJSON(`${EXTERNAL_URLS.codeforcesStatsApi}?handle=${encodeURIComponent(person.codeforces_handle)}`).catch(() => null);
      if (exact?.solved) { score.cfSolved = exact.solved; paint(person, score); }
      else {
      // Profile "problems solved for all time" = distinct problems
      // with an OK verdict. user.status without count returns only
      // the newest submissions, so page through ALL of them
      // (KR01: first page alone gave 130, profile shows 140).
      const solved = new Set();
      for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
        const page = await fetchJSON(`${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(person.codeforces_handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`);
        if (page.status !== "OK" || !Array.isArray(page.result)) break;
        for (const item of page.result) {
          if (item.verdict !== "OK") continue;
          const problem = item.problem || {};
          solved.add(`${problem.contestId ?? item.contestId ?? ""}:${problem.index || problem.name || ""}`);
        }
        if (page.result.length < CODING.codeforcesStatusPageSize) break;
        await pause(CODING.codeforcesStatusGapMs);
      }
      if (solved.size) { score.cfSolved = solved.size; paint(person, score); }
      }
    } catch {}
    save(`cf:${person.codeforces_handle}`, { cfRating: score.cfRating, cfLabel: score.cfLabel, cfSolved: score.cfSolved ?? null });
    if (person !== cfSolvedPeople[cfSolvedPeople.length - 1]) await pause(CODING.codeforcesStatusGapMs);
  }
  lastStatsAt = Date.now();
  boardStatus.textContent = CODING.labels.ranked;
}
function rankPeople(people, scores) {
  const percentiles = { cfRating: new Map() };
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
      : `${entry.score.toFixed(1)}<small>Codeforces</small>`;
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
const compareButton = document.querySelector("#toggleCodingCompare");
let compareOpen = false;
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
  if (compareButton) {
    compareButton.hidden = !compareEnabled || people.length < 2;
    compareButton.textContent = compareOpen ? labels.hide : labels.button;
    compareButton.setAttribute("aria-expanded", String(compareOpen));
  }
  compareEl.hidden = !compareEnabled || people.length < 2 || !compareOpen;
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
      const hasProfile = key.startsWith("cf") ? person.codeforces_handle : true;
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
compareButton?.addEventListener("click", () => {
  compareOpen = !compareOpen;
  renderCompareOptions();
  if (compareOpen) compareEl.scrollIntoView({ behavior: "auto", block: "start" });
});
compareFirst?.addEventListener("change", renderCompare);
compareSecond?.addEventListener("change", renderCompare);
compareClear?.addEventListener("click", () => {
  compareFirst.value = ""; compareSecond.value = "";
  compareCountedKey = ""; renderCompare();
});
void supabase.from(TABLES.siteSettings).select("value")
  .eq("key", SITE_SETTING_KEYS.codingCompareEnabled).maybeSingle()
  .then(({ data }) => {
    compareEnabled = data?.value !== "false";
    if (!compareEnabled) compareOpen = false;
    renderCompareOptions();
  }).catch(() => {});


let ownUserId = null;
document.querySelector("#refreshCodingBoard").addEventListener("click", () => {
  const button = document.querySelector("#refreshCodingBoard");
  // Rate-safe: a Refresh inside the central min gap reuses the live
  // values just fetched instead of hammering Codeforces.
  if (!profilesInFlight && Date.now() - lastStatsAt < CODING.refreshMinGapMs) {
    boardStatus.textContent = CODING.labels.justUpdated;
    return;
  }
  button.disabled = true;
  button.textContent = CODING.labels.refreshing;
  loadProfiles(true)
    .catch((error) => { rows.innerHTML = `<tr><td colspan="5">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; })
    .finally(() => { button.disabled = false; button.textContent = CODING.labels.refresh; });
});

void supabase.auth.getSession().then(({ data: { session } }) => {
  ownUserId = session?.user?.id || null;
  if (session?.user) void ensureUsername({ supabase, user: session.user });
});
{
  await loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="5">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; });
}
