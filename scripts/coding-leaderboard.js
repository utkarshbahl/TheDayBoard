import { supabase } from "./supabase.js";

const form = document.querySelector("#codingProfileForm");
const status = document.querySelector("#codingFormStatus");
const rows = document.querySelector("#codingRows");
const boardStatus = document.querySelector("#codingBoardStatus");
const signIn = document.querySelector("#codingSignIn");
let session = null;
let profiles = [];
const escapeHTML = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const format = (value) => value == null ? "—" : Number(value).toLocaleString();

async function loadProfiles() {
  rows.innerHTML = '<tr><td colspan="6">Loading campus profiles…</td></tr>';
  const { data, error } = await supabase.rpc("coding_leaderboard_profiles");
  if (error) throw error;
  profiles = data || [];
  if (!profiles.length) {
    rows.innerHTML = '<tr><td colspan="6">No coding profiles yet. Be the first to connect yours.</td></tr>';
    return;
  }
  rows.innerHTML = profiles.map((p) => `<tr data-user="${escapeHTML(p.user_id)}"><td>—</td><td><strong>${escapeHTML(p.display_name || "Student")}</strong>${p.username ? `<small>@${escapeHTML(p.username)}</small>` : ""}</td><td>${p.codeforces_handle ? `<a target="_blank" rel="noopener noreferrer" href="https://codeforces.com/profile/${encodeURIComponent(p.codeforces_handle)}">${escapeHTML(p.codeforces_handle)}</a>` : "—"}<small class="cf-rating">Loading…</small></td><td class="cf-solved">—</td><td>${p.leetcode_username ? `<a target="_blank" rel="noopener noreferrer" href="https://leetcode.com/${encodeURIComponent(p.leetcode_username)}/">${escapeHTML(p.leetcode_username)}</a>` : "—"}<small class="lc-rating">Loading…</small></td><td class="lc-solved">—</td></tr>`).join("");
  boardStatus.textContent = `Showing ${profiles.length} discoverable student profile${profiles.length === 1 ? "" : "s"}.`;
  void loadStats(profiles);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function loadStats(people) {
  const scores = new Map();
  for (const person of people) {
    const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
    if (!row) continue;
    const score = { cf: 0, lc: 0 };
    if (person.codeforces_handle) {
      try {
        const infoResponse = await fetch(`https://codeforces.com/api/user.info?handles=${encodeURIComponent(person.codeforces_handle)}`);
        const info = await infoResponse.json();
        if (info.status === "OK") {
          const user = info.result[0];
          score.cf = Number(user.rating || 0);
          row.querySelector(".cf-rating").textContent = `${user.rank || "Unrated"}${user.rating ? ` · ${user.rating}` : ""}`;
        } else row.querySelector(".cf-rating").textContent = "Unavailable";
        await pause(2100);
        const statusResponse = await fetch(`https://codeforces.com/api/user.status?handle=${encodeURIComponent(person.codeforces_handle)}`);
        const submissions = await statusResponse.json();
        if (submissions.status === "OK") {
          const solved = new Set(submissions.result.filter((item) => item.verdict === "OK").map((item) => `${item.problem.contestId || "gym"}-${item.problem.index}`));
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
        score.lc = Number(stats.rating || 0);
        row.querySelector(".lc-rating").textContent = stats.rating ? format(stats.rating) : "No contest rating";
        row.querySelector(".lc-solved").textContent = format(stats.solved);
        score.lcSolved = Number(stats.solved || 0);
      } catch { row.querySelector(".lc-rating").textContent = "Unavailable"; }
    }
    scores.set(person.user_id, score);
  }
  const sorted = [...people].sort((a, b) => {
    const left = scores.get(a.user_id) || {};
    const right = scores.get(b.user_id) || {};
    return ((right.cfSolved || 0) + (right.lcSolved || 0)) - ((left.cfSolved || 0) + (left.lcSolved || 0));
  });
  sorted.forEach((person, index) => {
    const row = rows.querySelector(`[data-user="${CSS.escape(person.user_id)}"]`);
    if (row) row.cells[0].textContent = String(index + 1).padStart(2, "0");
  });
  boardStatus.textContent = "Ranked by combined accepted problems reported by both platforms. Ratings are shown separately because platform rating scales differ.";
}

async function loadOwnProfile() {
  if (!session) { form.hidden = true; signIn.hidden = false; return; }
  signIn.hidden = true;
  form.hidden = false;
  const { data, error } = await supabase.from("coding_profiles").select("codeforces_handle, leetcode_username").eq("user_id", session.user.id).maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  document.querySelector("#cfHandle").value = data?.codeforces_handle || "";
  document.querySelector("#lcHandle").value = data?.leetcode_username || "";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!session) return;
  const codeforces_handle = document.querySelector("#cfHandle").value.trim();
  const leetcode_username = document.querySelector("#lcHandle").value.trim();
  if (!/^[\w.-]{1,40}$/.test(codeforces_handle || "ok") || !/^[\w.-]{1,40}$/.test(leetcode_username || "ok")) { status.textContent = "Use a valid public username for each platform."; return; }
  status.textContent = "Saving…";
  const payload = { user_id: session.user.id, codeforces_handle: codeforces_handle || null, leetcode_username: leetcode_username || null, updated_at: new Date().toISOString() };
  const { error } = await supabase.from("coding_profiles").upsert(payload, { onConflict: "user_id" });
  status.textContent = error ? `Could not save: ${error.message}` : "Handles saved.";
  if (!error) await loadProfiles();
});

document.querySelector("#refreshCodingBoard").addEventListener("click", () => loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="6">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; }));
supabase.auth.onAuthStateChange((_event, nextSession) => { session = nextSession; void loadOwnProfile().catch((error) => { status.textContent = `Could not load your handles: ${error.message}`; }); });
const { data: auth } = await supabase.auth.getSession();
session = auth.session;
await Promise.all([loadOwnProfile().catch((error) => { status.textContent = `Could not load your handles: ${error.message}`; }), loadProfiles().catch((error) => { rows.innerHTML = `<tr><td colspan="6">Could not load leaderboard: ${escapeHTML(error.message)}</td></tr>`; })]);
