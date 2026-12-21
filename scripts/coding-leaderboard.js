import { supabase } from "./supabase.js";
import { EXTERNAL_URLS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261221-username-labels";

const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
let profiles = [];
const escapeHTML = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const format = (value) => value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString();

async function loadProfiles() {
  rows.innerHTML = '<tr><td colspan="7">Loading campus profiles…</td></tr>';
  const { data, error } = await supabase.rpc("coding_leaderboard_profiles");
  if (error) throw error;
  profiles = data || [];
  if (!profiles.length) {
    rows.innerHTML = '<tr><td colspan="7">No coding profiles yet. Be the first to connect yours.</td></tr>';
    return;
  }
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td><strong>${escapeHTML(p.display_name || "Student")}</strong>${p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</td><td class="campus-rating">\u2014</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.codeforcesProfile}${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}<small class="cf-rating">Loading…</small></td><td class="cf-solved">—</td><td>${p.leetcode_username ? `<a target="_blank" rel="noopener noreferrer" href="${EXTERNAL_URLS.leetcodeProfile}${encodeURIComponent(p.leetcode_username)}/">${escapeHTML(p.leetcode_username)}</a>` : "—"}<small class="lc-rating">Loading…</small></td><td class="lc-solved">—</td></tr>`).join("");
  boardStatus.textContent = `Showing ${profiles.length} discoverable student profile${profiles.length === 1 ? "" : "s"}.`;
  void loadStats(profiles);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function updateRankings(people, scores) {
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
    if (entry.score != null && (index === 0 || entry.score !== ranked[index - 1].score)) rank = index + 1;
    const platforms = Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length;
    row.cells[0].textContent = entry.score == null ? "\u2014" : String(rank).padStart(2, "0");
    row.querySelector(".campus-rating").innerHTML = entry.score == null
      ? "Unranked"
      : `${entry.score.toFixed(1)}<small>${platforms} platform${platforms === 1 ? "" : "s"}</small>`;
  });
}

async function fetchCfSolved(handle) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const statusResponse = await fetch(`${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(handle)}`);
    if (statusResponse.status === 503 && attempt === 0) {
      await pause(1200);
      continue;
    }
    const submissions = await statusResponse.json();
    if (submissions.status !== "OK") return null;
    const solved = new Set(submissions.result
      .filter((item) => item.verdict === "OK")
      .map(({ problem }) => {
        const index = problem.index || problem.name;
        if (problem.contestId != null) return `contest:${problem.contestId}:${index}`;
        if (problem.problemsetName) return `set:${problem.problemsetName}:${index}`;
        return `problem:${problem.name || index}`;
      }));
    return solved.size;
  }
  return null;
}

async function loadStats(people) {
  const scores = new Map(people.map((p) => [p.user_id, { cfRating: null, lcRating: null }]));

  // 1. Batch all Codeforces ratings in a single HTTP request instead of N sequential 2.1s delays
  const cfPeople = people.filter((p) => p.codeforces_handle);
  if (cfPeople.length) {
    try {
      const handles = cfPeople.map((p) => p.codeforces_handle.trim()).filter(Boolean);
      const infoResponse = await fetch(`${EXTERNAL_URLS.codeforcesApi}user.info?handles=${handles.map(encodeURIComponent).join(";")}`);
      const info = await infoResponse.json();
      const byHandle = new Map();
      if (info.status === "OK" && Array.isArray(info.result)) {
        info.result.forEach((u) => { if (u?.handle) byHandle.set(u.handle.toLowerCase(), u); });
      }
      for (const person of cfPeople) {
        const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
        const user = byHandle.get(person.codeforces_handle.trim().toLowerCase());
        const score = scores.get(person.user_id);
        if (user && score) {
          score.cfRating = user.rating == null || !Number.isFinite(Number(user.rating)) ? null : Number(user.rating);
          if (row) row.querySelector(".cf-rating").textContent = `${user.rank || "Unrated"}${score.cfRating != null ? ` \u00b7 ${format(score.cfRating)}` : ""}`;
        } else if (row) {
          row.querySelector(".cf-rating").textContent = "Unavailable";
        }
      }
      updateRankings(people, scores);
    } catch {
      for (const person of cfPeople) {
        const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
        if (row) row.querySelector(".cf-rating").textContent = "Unavailable";
      }
    }
  }

  // 2. Fetch LeetCode stats concurrently in bounded batches of 4
  const lcTask = (async () => {
    const lcPeople = people.filter((p) => p.leetcode_username);
    for (let i = 0; i < lcPeople.length; i += 4) {
      await Promise.allSettled(lcPeople.slice(i, i + 4).map(async (person) => {
        const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
        const score = scores.get(person.user_id);
        try {
          const response = await fetch(`/api/leetcode-stats?username=${encodeURIComponent(person.leetcode_username)}`);
          if (!response.ok) throw new Error("Unavailable");
          const stats = await response.json();
          score.lcRating = stats.rating == null || !Number.isFinite(Number(stats.rating)) ? null : Number(stats.rating);
          if (row) {
            row.querySelector(".lc-rating").textContent = score.lcRating != null ? format(score.lcRating) : "No contest rating";
            row.querySelector(".lc-solved").textContent = format(stats.solved);
          }
          score.lcSolved = Number(stats.solved || 0);
        } catch {
          if (row) row.querySelector(".lc-rating").textContent = "Unavailable";
        }
      }));
      updateRankings(people, scores);
    }
  })();

  // 3. Space Codeforces user.status cleanly (450ms spacing instead of 4200ms/person)
  const cfSolvedTask = (async () => {
    for (const person of cfPeople) {
      const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
      const score = scores.get(person.user_id);
      try {
        const solvedCount = await fetchCfSolved(person.codeforces_handle);
        if (solvedCount != null) {
          score.cfSolved = solvedCount;
          if (row) row.querySelector(".cf-solved").textContent = format(solvedCount);
        }
      } catch {}
      await pause(450);
    }
  })();

  await Promise.all([lcTask, cfSolvedTask]);
  updateRankings(people, scores);
  boardStatus.textContent = "Ranked by the average campus percentile of each available platform rating. A missing or unrated platform is skipped; solved counts are shown for context.";
}

document.querySelector("#refreshCodingBoard").addEventListener("click", () => {
  const button = document.querySelector("#refreshCodingBoard");
  button.disabled = true;
  button.textContent = "Refreshing…";
  loadProfiles()
    .catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; })
    .finally(() => { button.disabled = false; button.textContent = "Refresh data"; });
});

const { data: { session: codingSession } } = await supabase.auth.getSession();
if (codingSession?.user) await ensureUsername({ supabase, user: codingSession.user });
{
  await loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; });
}
