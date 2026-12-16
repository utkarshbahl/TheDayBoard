import { supabase } from "./supabase.js";

const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>\'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", "\"": "&quot;" })[ch]);
let currentSession = null;

function formatDaysLeft(dateStr) {
  const target = new Date(`${dateStr}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays > 1) return `${diffDays}d left`;
  if (diffDays === -1) return "Yesterday";
  return `${Math.abs(diffDays)}d ago`;
}

async function loadMyCountdowns() {
  const list = byId("myCountdownsList");
  const countBadge = byId("myCountdownsCount");
  if (!currentSession) {
    countBadge.textContent = "Sign in to sync";
    list.innerHTML = '<p class="study-empty-note">Sign in and add a date to track days remaining across devices.</p>';
    return;
  }

  const { data, error } = await supabase.from("user_countdowns")
    .select("id,title,target_date,category")
    .eq("user_id", currentSession.user.id)
    .order("target_date", { ascending: true });
  if (error) {
    list.innerHTML = `<p class="study-empty-note">Countdowns unavailable (${escapeHtml(error.message)}).</p>`;
    return;
  }

  const items = data ?? [];
  countBadge.textContent = `${items.length} saved`;
  if (!items.length) {
    list.innerHTML = '<p class="study-empty-note">No countdowns yet. Add an exam, deadline, or break above.</p>';
    return;
  }
  list.replaceChildren(...items.map((item) => {
    const row = document.createElement("div");
    row.className = "countdown-item";
    row.innerHTML = `<div class="countdown-item-left"><span class="countdown-days-badge">${escapeHtml(formatDaysLeft(item.target_date))}</span><div class="countdown-item-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category.toUpperCase())} - ${escapeHtml(item.target_date)}</small></div></div><div class="countdown-item-actions"><button type="button" class="countdown-icon-btn" data-delete-countdown="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.title)}">?</button></div>`;
    return row;
  }));
}

async function setSession(session) {
  currentSession = session;
  byId("studyAuthBanner").hidden = Boolean(session);
  await loadMyCountdowns();
}

byId("countdownDate").value = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
byId("countdownForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const msg = byId("countdownMsg");
  if (!currentSession) {
    msg.textContent = "Sign in with Google to save synced countdowns.";
    return;
  }
  const button = byId("addCountdownBtn");
  button.disabled = true;
  msg.textContent = "Saving countdown...";
  const { error } = await supabase.from("user_countdowns").insert({
    user_id: currentSession.user.id,
    title: byId("countdownTitle").value.trim(),
    target_date: byId("countdownDate").value,
    category: byId("countdownCategory").value,
    is_shared: false,
  });
  button.disabled = false;
  if (error) {
    msg.textContent = error.message || "Could not add countdown.";
    return;
  }
  byId("countdownTitle").value = "";
  msg.textContent = "Countdown saved privately to your account.";
  await loadMyCountdowns();
});

byId("myCountdownsList").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete-countdown]");
  if (!button || !currentSession) return;
  const { error } = await supabase.from("user_countdowns").delete().eq("id", button.dataset.deleteCountdown).eq("user_id", currentSession.user.id);
  if (error) byId("countdownMsg").textContent = error.message || "Could not delete countdown.";
  else await loadMyCountdowns();
});

supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.user?.id !== currentSession?.user?.id) void setSession(session);
});
void supabase.auth.getSession().then(({ data }) => setSession(data.session));
