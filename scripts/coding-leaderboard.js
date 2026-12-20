import { supabase } from "./supabase.js";
import { EXTERNAL_URLS } from "./config.js";
import { gateUsername } from "./username-gate.js";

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
async function loadStats(people) {
  const scores = new Map();
  for (const person of people) {
    const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
    if (!row) continue;
    const score = { cfRating: null, lcRating: null };
    if (person.codeforces_handle) {
      try {
        const infoResponse = await fetch(`${EXTERNAL_URLS.codeforcesApi}user.info?handles=${encodeURIComponent(person.codeforces_handle)}`);
        const info = await infoResponse.json();
        if (info.status === "OK") {
          const user = info.result[0];
          score.cfRating = user.rating == null || !Number.isFinite(Number(user.rating)) ? null : Number(user.rating);
          row.querySelector(".cf-rating").textContent = `${user.rank || "Unrated"}${score.cfRating != null ? ` \u00b7 ${format(score.cfRating)}` : ""}`;
        } else row.querySelector(".cf-rating").textContent = "Unavailable";
        await pause(2100);
        const statusResponse = await fetch(`${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(person.codeforces_handle)}`);
        const submissions = await statusResponse.json();
        if (submissions.status === "OK") {
          const solved = new Set(submissions.result
            .filter((item) => item.verdict === "OK")
            .map(({ problem }) => {
              const index = problem.index || problem.name;
              if (problem.contestId != null) return `contest:${problem.contestId}:${index}`;
              if (problem.problemsetName) return `set:${problem.problemsetName}:${index}`;
              return `problem:${problem.name || index}`;
            }));
          row.querySelector(".cf-solved").textContent = format(solved.size);
          score.cfSolved = solved.size;
        }
      } catch { row.querySelector(".cf-rating").textContent = "Unavailable"; }
      await pause(2100);
    }
    if (person.leetcode_username) {
      try {
        const response = await fetch(`/api/leetcode-stats?username=${encodeURIComponent(person.leetcode_username)}`);
        if (!response.ok) throw new Error("Unavailable");
        const stats = await response.json();
        score.lcRating = stats.rating == null || !Number.isFinite(Number(stats.rating)) ? null : Number(stats.rating);
        row.querySelector(".lc-rating").textContent = score.lcRating != null ? format(score.lcRating) : "No contest rating";
        row.querySelector(".lc-solved").textContent = format(stats.solved);
        score.lcSolved = Number(stats.solved || 0);
      } catch { row.querySelector(".lc-rating").textContent = "Unavailable"; }
    }
    scores.set(person.user_id, score);
  }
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
    row.cells[0].textContent = entry.score == null ? "\u2014" : String(rank).padStart(2, "0");
    row.querySelector(".campus-rating").innerHTML = entry.score == null
      ? "Unranked"
      : `${entry.score.toFixed(1)}<small>${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length} platform${Object.values(percentiles).filter((map) => map.has(entry.person.user_id)).length === 1 ? "" : "s"}</small>`;
  });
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
const codingReady = !codingSession?.user || await gateUsername({
  supabase, user: codingSession.user,
  mount: document.querySelector(".coding-page"),
  block: [document.querySelector(".coding-board")],
  feature: "Coding leaderboard",
});
if (codingReady) {
  await loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="7">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; });
}
