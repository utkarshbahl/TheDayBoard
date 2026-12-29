import { supabase } from "./supabase.js";
import { CODING, EXTERNAL_URLS, RPCS, STORAGE_KEYS, TABLES, SITE_SETTING_KEYS, TIMEOUTS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261226-fix866";
import { fetchAllRows } from "./helpers.js?v=20261226-fix866";

const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
let profiles = [];
let compareEnabled = true;
let lastScores = new Map();
let lastCampus = new Map();
let compareCountedKey = "";
let dropdownEnabled = true;
const dropdownCache = new Map();
const dropdownLabels = CODING.dropdown.labels;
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
    rows.innerHTML = '<tr><td colspan="7">No coding profiles yet.</td></tr>';
    return;
  }
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td class="coding-student"><span class="coding-student-copy${p.username ? " has-username" : ""}"><span class="coding-rank" aria-label="Rank pending">—</span><strong>${escapeHTML(p.display_name || (p.username ? `@${p.username}` : "Student"))}</strong>${p.display_name && p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</span><button class="coding-detail-toggle" type="button" aria-expanded="false" aria-label="Show coding details for ${escapeHTML(p.display_name || p.username || "student")}">${dropdownLabels.details}</button></td><td class="campus-rating">\u2014</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}${p.codeforces_handle ? '<small class="cf-rating">—</small>' : ""}</td><td class="cf-solved">—</td><td>${p.leetcode_username ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.leetcodeProfile}${encodeURIComponent(p.leetcode_username)}/">${escapeHTML(p.leetcode_username)}</a>` : "—"}${p.leetcode_username ? '<small class="lc-rating">—</small>' : ""}</td><td class="lc-solved">—</td></tr><tr class="coding-detail-row" data-detail-for="${escapeHTML(p.user_id)}" hidden><td colspan="7"><div class="coding-dropdown" role="region" aria-label="Codeforces info"></div></td></tr>`).join("");
  renderCompareOptions();
  boardStatus.textContent = CODING.labels.updating;
  void loadStats(profiles, force);
}

const detailRowFor = (person) => rows.querySelector(`[data-detail-for="${CSS.escape(person.user_id)}"]`);
const dateText = (seconds) => seconds ? new Date(seconds * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
const dateTimeText = (seconds) => seconds ? new Date(seconds * 1000).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
function dropdownRows(pairs) {
  return pairs.filter(([, value]) => value !== "" && value != null)
    .map(([label, value]) => `<div class="coding-dropdown-row"><span>${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong></div>`).join("");
}
function submissionLine(item) {
  const code = item.contestId && item.index ? `${item.contestId}${item.index} ` : "";
  const meta = [item.verdict, item.rating ? format(item.rating) : "", item.language, dateTimeText(item.at)].filter(Boolean).join(" · ");
  return `<div class="coding-dropdown-row"><span>${escapeHTML(code + item.name)}</span><strong>${escapeHTML(meta)}</strong></div>`;
}
function renderDropdown(person, data, shown) {
  const host = detailRowFor(person)?.querySelector(".coding-dropdown");
  if (!host) return;
  const u = data.user;
  const name = [u.firstName, u.lastName].filter(Boolean).join(" ");
  const place = [u.city, u.country].filter(Boolean).join(", ");
  const head = `<div class="coding-dropdown-head">${u.avatar ? `<img src="${escapeHTML(u.avatar)}" alt="" loading="lazy">` : ""}<div><strong>${escapeHTML(u.handle)}</strong>${name ? `<small>${escapeHTML(name)}</small>` : ""}</div><a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(u.handle)}">${escapeHTML(dropdownLabels.profile)}</a></div>`;
  const profile = dropdownRows([
    [dropdownLabels.rank, u.rank], [dropdownLabels.rating, u.rating == null ? "" : format(u.rating)],
    [dropdownLabels.maxRank, u.maxRank], [dropdownLabels.maxRating, u.maxRating == null ? "" : format(u.maxRating)],
    [dropdownLabels.contribution, u.contribution == null ? "" : format(u.contribution)],
    [dropdownLabels.friends, u.friendOfCount == null ? "" : format(u.friendOfCount)],
    [dropdownLabels.registered, dateText(u.registeredAt)],
    [dropdownLabels.lastOnline, dateTimeText(u.lastOnlineAt)],
    [dropdownLabels.organisation, u.organization], [dropdownLabels.place, place],
  ]);
  const stats = dropdownRows([
    [dropdownLabels.solved, format(data.solved)],
    [dropdownLabels.submissions, format(data.submissionsTotal)],
    [dropdownLabels.accepted, format(data.accepted)],
    [dropdownLabels.acceptance, data.acceptance == null ? "" : `${data.acceptance}%`],
    [dropdownLabels.lastSubmission, data.lastSubmission ? `${data.lastSubmission.name} · ${data.lastSubmission.verdict} · ${dateTimeText(data.lastSubmission.at)}` : ""],
    [dropdownLabels.contests, format(data.contests)],
    [dropdownLabels.bestPlace, data.bestPlace == null ? "" : format(data.bestPlace)],
    [dropdownLabels.worstPlace, data.worstPlace == null ? "" : format(data.worstPlace)],
    [dropdownLabels.biggestGain, data.biggestGain == null ? "" : `+${format(data.biggestGain)}`],
    [dropdownLabels.biggestDrop, data.biggestDrop == null ? "" : format(data.biggestDrop)],
  ]);
  const byRating = data.byRating.length ? `<h3>${escapeHTML(dropdownLabels.byRating)}</h3>` + dropdownRows(
    data.byRating.map((entry) => [entry.band === "unrated" ? dropdownLabels.unrated : `${entry.band}+`, format(entry.count)])) : "";
  const topTags = data.topTags.length ? `<h3>${escapeHTML(dropdownLabels.topTags)}</h3><p class="coding-dropdown-tags">${data.topTags.map((entry) => `${escapeHTML(entry.tag)} ${format(entry.count)}`).join(" · ")}</p>` : "";
  const recent = data.submissions.length ? `<h3>${escapeHTML(dropdownLabels.recent)}</h3>`
    + data.submissions.slice(0, shown).map(submissionLine).join("")
    + `<p class="coding-dropdown-note">${escapeHTML(dropdownLabels.showing)} ${format(Math.min(shown, data.submissionsTotal))} ${escapeHTML(dropdownLabels.of)} ${format(data.submissionsTotal)}</p>`
    + (shown < data.submissionsTotal ? `<button type="button" class="coding-dropdown-more">${escapeHTML(dropdownLabels.loadMore)}</button>` : "") : "";
  const history = data.ratingHistory.length ? `<h3>${escapeHTML(dropdownLabels.ratingHistory)}</h3>`
    + data.ratingHistory.map((entry) => `<div class="coding-dropdown-row"><span>${escapeHTML(entry.contestName)} · ${escapeHTML(dateText(entry.at))}</span><strong>#${format(entry.rank)} · ${format(entry.oldRating)} to ${format(entry.newRating)}</strong></div>`).join("") : "";
  host.innerHTML = head + profile + stats
    + `<p class="coding-dropdown-note">${escapeHTML(dropdownLabels.solvedNote)}</p>`
    + byRating + topTags + recent + history;
  host.querySelector(".coding-dropdown-more")?.addEventListener("click", async (event) => {
    const button = event.currentTarget; button.disabled = true;
    try {
      const next = await fetchJSON(`${EXTERNAL_URLS.codeforcesStatsApi}?handle=${encodeURIComponent(person.codeforces_handle)}&detail=1&subOffset=${shown}&subLimit=${CODING.dropdown.pageSize}`);
      data.submissions.push(...next.submissions);
      renderDropdown(person, data, shown + CODING.dropdown.pageSize);
    } catch { button.disabled = false; }
  });
}
async function openDropdown(person) {
  const host = detailRowFor(person)?.querySelector(".coding-dropdown");
  if (!host) return;
  if (!person.codeforces_handle) { host.textContent = dropdownLabels.noHandle; return; }
  const cached = dropdownCache.get(person.user_id);
  if (cached) { renderDropdown(person, cached, CODING.dropdown.pageSize); return; }
  host.textContent = dropdownLabels.loading;
  void supabase.rpc(RPCS.recordCodingUserDropdown).then(() => {}, () => {});
  try {
    const data = await fetchJSON(`${EXTERNAL_URLS.codeforcesStatsApi}?handle=${encodeURIComponent(person.codeforces_handle)}&detail=1&subLimit=${CODING.dropdown.pageSize}`);
    dropdownCache.set(person.user_id, data);
    renderDropdown(person, data, CODING.dropdown.pageSize);
  } catch { host.textContent = dropdownLabels.failed; }
}
rows.addEventListener("click", (event) => {
  if (!dropdownEnabled) return;
  const toggle = event.target.closest(".coding-detail-toggle");
  const row = event.target.closest("tr[data-user]");
  if (!row || (!toggle && event.target.closest("a,button"))) return;
  const person = profiles.find((entry) => entry.user_id === row.dataset.user);
  if (!person) return;
  const detail = detailRowFor(person);
  const expanded = detail.hidden;
  detail.hidden = !expanded;
  row.classList.toggle("coding-expanded", expanded);
  const button = row.querySelector(".coding-detail-toggle");
  button?.setAttribute("aria-expanded", String(expanded));
  if (button) button.textContent = expanded ? dropdownLabels.hide : dropdownLabels.details;
  if (expanded) void openDropdown(person);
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
    const detail = detailRowFor(entry.person);
    if (detail) rows.append(detail);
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


// Codeforces problems (CODING.problems): button beside Refresh, same
// size. Easiest first, solved hidden for the signed-in person's
// connected handle, rating/tag/search/sort filters, Load more with
// the real total (never capped).
const problemsEl = document.querySelector("#codingProblems");
const problemsButton = document.querySelector("#toggleCodingProblems");
let problemsEnabled = true;
let problemsLoaded = false;
let problemsOffset = 0;
let problemsTotal = 0;
let problemsAbort = null;
let problemsSeq = 0;
const problemsCache = new Map();
const problemCodeDrafts = new Map();
let showSolved = false;
const problemsByCode = new Map();
let viewerReturnFocus = null;
let ownUserId = null;
const problemLabels = CODING.problems.labels;
function ownHandle() {
  return profiles.find((person) => person.user_id === ownUserId)?.codeforces_handle || "";
}
function problemParams(offset) {
  const params = new URLSearchParams({
    offset: String(offset), limit: String(document.querySelector("#codingProblemsPerPage")?.value || CODING.problems.pageSize),
    sort: document.querySelector("#codingProblemsSort").value || "ratingAsc",
    showSolved: String(showSolved),
  });
  const handle = ownHandle();
  if (handle) params.set("handle", handle);
  const rating = document.querySelector("#codingProblemsRating").value;
  if (rating) params.set("rating", rating);
  const tag = document.querySelector("#codingProblemsTag").value;
  if (tag) params.set("tag", tag);
  const search = document.querySelector("#codingProblemsSearch").value.trim();
  if (search) params.set("search", search);
  return params;
}
function renderProblems(data, append) {
  const list = document.querySelector("#codingProblemsList");
  const html = data.problems.map((problem) => {
    const code = `${problem.contestId}${problem.index}`;
    problemsByCode.set(code, problem);
    return `<article class="coding-problem${problem.solved ? " is-solved" : ""}">
      <span class="coding-problem-code">${escapeHTML(code)}</span>
      <span class="coding-problem-main"><button type="button" class="coding-problem-name" data-open-problem="${escapeHTML(code)}">${escapeHTML(problem.name)}</button>
      <small>${escapeHTML(problem.tags.join(", "))}</small></span>
      <span class="coding-problem-meta"><span class="coding-problem-rating">${problem.rating ? format(problem.rating) : escapeHTML(problemLabels.unrated)}</span>
      <small>${escapeHTML(problemLabels.solvedBy)} ${format(problem.solvedCount)}</small>
      <span class="coding-problem-state">${escapeHTML(problem.solved ? problemLabels.solved : problemLabels.unsolved)}</span></span>
      <button type="button" class="coding-problem-open" data-open-problem="${escapeHTML(code)}">${escapeHTML(problemLabels.open)}</button>
    </article>`;
  }).join("");
  if (append) list.insertAdjacentHTML("beforeend", html);
  else list.innerHTML = html || `<p class="coding-problems-empty">${escapeHTML(problemLabels.empty)}</p>`;
  problemsTotal = data.total;
  problemsOffset = data.offset + data.problems.length;
  const more = document.querySelector("#codingProblemsMore");
  more.hidden = problemsOffset >= problemsTotal;
  more.textContent = problemLabels.loadMore;
  document.querySelector("#codingProblemsStatus").textContent =
    `${problemLabels.showing} ${format(Math.min(problemsOffset, problemsTotal))} ${problemLabels.of} ${format(problemsTotal)} ${problemLabels.problems}`;
  document.querySelector("#codingProblemsHandle").textContent = data.handle
    ? `${problemLabels.forHandle} ${data.handle} (${format(data.solvedTotal)} ${problemLabels.solved.toLowerCase()})`
    : problemLabels.noHandle;
  const ratingSelect = document.querySelector("#codingProblemsRating");
  if (ratingSelect.options.length <= 1 && data.ratings?.length) {
    const keep = ratingSelect.value;
    ratingSelect.innerHTML = `<option value="">${escapeHTML(problemLabels.allRatings)}</option>`
      + data.ratings.map((rating) => `<option value="${rating}">${format(rating)}</option>`).join("");
    ratingSelect.value = keep;
  }
  const tagSelect = document.querySelector("#codingProblemsTag");
  if (tagSelect.options.length <= 1 && data.tags?.length) {
    const keep = tagSelect.value;
    tagSelect.innerHTML = `<option value="">${escapeHTML(problemLabels.allTags)}</option>`
      + data.tags.map((tag) => `<option value="${escapeHTML(tag)}">${escapeHTML(tag)}</option>`).join("");
    tagSelect.value = keep;
  }
}

// Problem viewer: statement rendered inside TheDayBoard in the
// site theme (sanitised server-side); only Submit leaves the site.
function closeProblemViewer() {
  const viewer = document.querySelector("#codingProblemViewer");
  if (!viewer || viewer.hidden) return;
  viewer.hidden = true;
  document.body.classList.remove("coding-viewer-open");
  viewerReturnFocus?.focus?.();
}
async function openProblemViewer(problem, trigger) {
  const viewer = document.querySelector("#codingProblemViewer");
  if (!viewer || !problem) return;
  viewerReturnFocus = trigger || document.activeElement;
  const code = `${problem.contestId}${problem.index}`;
  document.querySelector("#codingProblemViewerCode").textContent = code;
  document.querySelector("#codingProblemViewerTitle").textContent = problem.name;
  document.querySelector("#codingProblemViewerMeta").textContent = [
    problem.rating ? `${problemLabels.rating} ${format(problem.rating)}` : problemLabels.unrated,
    problem.tags.join(", "),
    problem.solved ? problemLabels.solved : problemLabels.unsolved,
  ].filter(Boolean).join(" · ");
  const body = document.querySelector("#codingProblemViewerBody");
  body.innerHTML = `<p class="coding-problem-viewer-status">${escapeHTML(problemLabels.loadingProblem)}</p>`;
  const original = document.querySelector("#codingProblemViewerOriginal");
  original.href = `${EXTERNAL_URLS.codeforcesProblem}${encodeURIComponent(problem.contestId)}/${encodeURIComponent(problem.index)}`;
  original.textContent = problemLabels.viewOriginal;
  document.querySelector("#codingProblemCodeLabel").textContent = problemLabels.yourCode;
  document.querySelector("#codingProblemCodeHint").textContent = problemLabels.codeHint;
  document.querySelector("#codingProblemCopyCode").textContent = problemLabels.copyCode;
  const codeBox = document.querySelector("#codingProblemCode");
  codeBox.value = problemCodeDrafts.get(code) || "";
  codeBox.oninput = () => problemCodeDrafts.set(code, codeBox.value);
  const submit = document.querySelector("#codingProblemViewerSubmit");
  submit.href = EXTERNAL_URLS.codeforcesSubmit;
  submit.textContent = problemLabels.submit;
  viewer.hidden = false;
  document.body.classList.add("coding-viewer-open");
  document.querySelector("#codingProblemViewerClose").focus();
  try {
    const params = new URLSearchParams({ contestId: String(problem.contestId), index: problem.index });
    const response = await fetch(`${EXTERNAL_URLS.codeforcesProblemsApi}?${params}`,
      { signal: AbortSignal.timeout(CODING.problems.statementTimeoutMs) });
    if (!response.ok) throw new Error("Unavailable");
    const data = await response.json();
    if (viewer.hidden || document.querySelector("#codingProblemViewerCode").textContent !== code) return;
    const limits = (data.limits || []).length
      ? `<p class="coding-problem-limits">${data.limits.map((limit) => escapeHTML(limit)).join(" · ")}</p>` : "";
    body.innerHTML = limits + data.html;
    body.scrollTop = 0;
  } catch {
    if (!viewer.hidden) body.innerHTML = `<p class="coding-problem-viewer-status">${escapeHTML(problemLabels.problemFailed)}</p>`;
  }
}

async function loadProblems(append = false) {
  const status = document.querySelector("#codingProblemsStatus");
  const params = problemParams(append ? problemsOffset : 0);
  const key = params.toString();
  const cached = problemsCache.get(key);
  if (cached && Date.now() - cached.at < CODING.problems.clientCacheMs) {
    renderProblems(cached.data, append);
    problemsLoaded = true;
    return;
  }
  // A newer filter supersedes any slow request still in flight, so
  // changing rating/tag never waits behind the previous load.
  problemsAbort?.abort();
  const controller = new AbortController();
  problemsAbort = controller;
  const seq = ++problemsSeq;
  if (!append) status.textContent = problemLabels.loading;
  try {
    const response = await fetch(`${EXTERNAL_URLS.codeforcesProblemsApi}?${params}`,
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(CODING.problems.requestTimeoutMs)]) });
    if (!response.ok) throw new Error("Unavailable");
    const data = await response.json();
    problemsCache.set(key, { at: Date.now(), data });
    if (seq !== problemsSeq) return;
    renderProblems(data, append);
    problemsLoaded = true;
  } catch (error) {
    if (seq === problemsSeq && error?.name !== "AbortError") status.textContent = problemLabels.failed;
  }
}
function initProblems() {
  if (!problemsEl || !problemsButton) return;
  document.querySelector("#codingProblemsTitle").textContent = problemLabels.title;
  document.querySelector("#codingProblemsIntro").textContent = problemLabels.intro;
  document.querySelectorAll("[data-problems-label]").forEach((el) => {
    el.textContent = problemLabels[el.dataset.problemsLabel] || "";
  });
  document.querySelector("#codingProblemsRating").innerHTML =
    `<option value="">${escapeHTML(problemLabels.allRatings)}</option>`;
  document.querySelector("#codingProblemsTag").innerHTML =
    `<option value="">${escapeHTML(problemLabels.allTags)}</option>`;
  document.querySelector("#codingProblemsSort").innerHTML = [
    ["ratingAsc", problemLabels.sortRatingAsc], ["ratingDesc", problemLabels.sortRatingDesc],
    ["solved", problemLabels.sortSolved], ["name", problemLabels.sortName],
  ].map(([value, label]) => `<option value="${value}">${escapeHTML(label)}</option>`).join("");
  document.querySelector("#codingProblemsPerPage").innerHTML = CODING.problems.pageSizes
    .map((size) => `<option value="${size}"${size === CODING.problems.pageSize ? " selected" : ""}>${format(size)}</option>`).join("");
  problemsButton.textContent = problemLabels.button;
  problemsButton.addEventListener("click", () => {
    const open = problemsEl.hidden;
    problemsEl.hidden = !open;
    problemsButton.setAttribute("aria-expanded", String(open));
    problemsButton.textContent = open ? problemLabels.hide : problemLabels.button;
    if (open && !problemsLoaded) {
      void supabase.rpc(RPCS.recordCodingProblems).then(() => {}, () => {});
      void loadProblems();
    }
    if (open) problemsEl.scrollIntoView({ behavior: "auto", block: "start" });
  });
  let searchTimer = null;
  document.querySelector("#codingProblemsSearch").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadProblems(), TIMEOUTS.debounceMs);
  });
  for (const id of ["#codingProblemsRating", "#codingProblemsTag", "#codingProblemsSort", "#codingProblemsPerPage"]) {
    document.querySelector(id).addEventListener("change", () => void loadProblems());
  }
  const showSolvedButton = document.querySelector("#codingProblemsShowSolved");
  showSolvedButton.addEventListener("click", () => {
    showSolved = !showSolved;
    showSolvedButton.setAttribute("aria-checked", String(showSolved));
    void loadProblems();
  });
  document.querySelector("#codingProblemsMore").addEventListener("click", () => void loadProblems(true));
  document.querySelector("#codingProblemCopyCode").addEventListener("click", async (event) => {
    try { await navigator.clipboard.writeText(document.querySelector("#codingProblemCode").value); event.currentTarget.textContent = problemLabels.copied; } catch {}
  });
  document.querySelector("#codingProblemsList").addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-open-problem]");
    if (trigger) void openProblemViewer(problemsByCode.get(trigger.dataset.openProblem), trigger);
  });
  // Fixed sheet must escape transformed section ancestors.
  document.body.append(document.querySelector("#codingProblemViewer"));
  document.querySelector("#codingProblemViewerClose").textContent = problemLabels.close;
  document.querySelector("#codingProblemViewerClose").addEventListener("click", closeProblemViewer);
  document.querySelector("#codingProblemViewer").addEventListener("click", (event) => {
    if (event.target.closest("[data-close-problem]")) closeProblemViewer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeProblemViewer();
  });
}
initProblems();
void supabase.from(TABLES.siteSettings).select("value")
  .eq("key", SITE_SETTING_KEYS.codingUserDropdownEnabled).maybeSingle()
  .then(({ data }) => {
    dropdownEnabled = data?.value !== "false";
    document.querySelectorAll(".coding-detail-toggle").forEach((el) => { el.hidden = !dropdownEnabled; });
    if (!dropdownEnabled) document.querySelectorAll(".coding-detail-row").forEach((el) => { el.hidden = true; });
  }).catch(() => {});
void supabase.from(TABLES.siteSettings).select("value")
  .eq("key", SITE_SETTING_KEYS.codingProblemsEnabled).maybeSingle()
  .then(({ data }) => {
    problemsEnabled = data?.value !== "false";
    if (problemsButton) problemsButton.hidden = !problemsEnabled;
    if (!problemsEnabled && problemsEl) problemsEl.hidden = true;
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
  ownUserId = session?.user?.id || null;
  if (session?.user) void ensureUsername({ supabase, user: session.user });
});
{
  await loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; });
}
