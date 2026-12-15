import { supabase } from "./supabase.js";
import { getInitials, isSafeAvatarUrl } from "./profile-utils.js";

const byId = (id) => document.getElementById(id);
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

const LOCAL_TIMER_KEY = "dayboard-study-timer-v1";

let currentSession = null;
let selectedMinutes = 25;
let remainingSeconds = 25 * 60;
let timerRunning = false;
let timerInterval = null;
let activeBoardTab = "board";
let boardMembers = [];
let directoryMembers = [];
let sharedCountdowns = [];

function formatClock(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatMinutes(minutes) {
  const mins = Number(minutes) || 0;
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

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

function renderAvatar(url, initials, large = false) {
  const span = document.createElement("span");
  span.className = `study-avatar${large ? " study-avatar-lg" : ""}`;
  if (url && isSafeAvatarUrl(url)) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    span.append(img);
  } else {
    span.textContent = initials;
  }
  return span;
}

function updateTimerUI() {
  byId("timerClock").textContent = formatClock(remainingSeconds);
  const badge = byId("studyLiveBadge");
  badge.dataset.active = String(timerRunning);
  badge.textContent = timerRunning ? "Focusing live" : "Idle";
  byId("timerMeta").textContent = timerRunning
    ? `${byId("studySubjectInput").value.trim() || "Focused study"} · in progress`
    : `${selectedMinutes}-minute focus block · ready`;
  byId("timerStartBtn").hidden = timerRunning;
  byId("timerPauseBtn").hidden = !timerRunning;
}

function persistLocalTimerState() {
  try {
    localStorage.setItem(
      LOCAL_TIMER_KEY,
      JSON.stringify({
        selectedMinutes,
        remainingSeconds,
        subject: byId("studySubjectInput").value,
        isPublic: byId("studyPublicToggle").checked,
      }),
    );
  } catch {}
}

function restoreLocalTimerState() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_TIMER_KEY) || "null");
    if (!saved) return;
    if (Number.isInteger(saved.selectedMinutes) && saved.selectedMinutes >= 1) {
      selectedMinutes = saved.selectedMinutes;
    }
    if (Number.isInteger(saved.remainingSeconds) && saved.remainingSeconds > 0) {
      remainingSeconds = saved.remainingSeconds;
    } else {
      remainingSeconds = selectedMinutes * 60;
    }
    if (typeof saved.subject === "string") byId("studySubjectInput").value = saved.subject;
    if (typeof saved.isPublic === "boolean") byId("studyPublicToggle").checked = saved.isPublic;
    document.querySelectorAll(".timer-presets .study-chip").forEach((chip) => {
      chip.classList.toggle("is-active", Number(chip.dataset.duration) === selectedMinutes);
    });
  } catch {}
}

async function syncStudyStatus(isStudying) {
  if (!currentSession) return;
  const subject = byId("studySubjectInput").value.trim() || "Focused study";
  const isPublic = byId("studyPublicToggle").checked;
  const payload = {
    user_id: currentSession.user.id,
    subject,
    is_studying: isStudying,
    is_public: isPublic,
    session_minutes: selectedMinutes,
    started_at: isStudying ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  await supabase.from("study_sessions").upsert(payload, { onConflict: "user_id" });
  void loadStudyBoard();
}

async function completeStudySession(minutesToLog) {
  const msg = byId("timerStatusMsg");
  const subject = byId("studySubjectInput").value.trim() || "Focused study";
  window.clearInterval(timerInterval);
  timerRunning = false;
  remainingSeconds = selectedMinutes * 60;
  updateTimerUI();
  persistLocalTimerState();

  if (!currentSession) {
    msg.textContent = "Sign in with Google to save focus minutes to your account.";
    return;
  }

  msg.textContent = "Logging focus session...";
  const { data, error } = await supabase.rpc("log_study_minutes", {
    p_minutes: minutesToLog,
    p_subject: subject,
  });

  if (error) {
    msg.textContent = error.code === "PGRST202"
      ? "Run supabase-migration-social-admin.sql in Supabase SQL Editor to enable synced study logs."
      : error.message || "Could not log study minutes.";
    return;
  }

  byId("myTodayMinutes").textContent = formatMinutes(data?.total_minutes_today ?? minutesToLog);
  msg.textContent = `Logged +${minutesToLog}m of ${subject}!`;
  void loadStudyBoard();
}

function startTimer() {
  if (timerRunning) return;
  timerRunning = true;
  updateTimerUI();
  void syncStudyStatus(true);
  byId("timerStatusMsg").textContent = currentSession
    ? "Live on the Campus Study Board!"
    : "Running locally — sign in to appear on the Campus Study Board.";

  timerInterval = window.setInterval(() => {
    remainingSeconds -= 1;
    if (remainingSeconds <= 0) {
      void completeStudySession(selectedMinutes);
      return;
    }
    updateTimerUI();
    persistLocalTimerState();
  }, 1000);
}

function pauseTimer() {
  if (!timerRunning) return;
  window.clearInterval(timerInterval);
  timerRunning = false;
  updateTimerUI();
  persistLocalTimerState();
  void syncStudyStatus(false);
}

// --- Countdowns ---

async function loadMyCountdowns() {
  const list = byId("myCountdownsList");
  const countBadge = byId("myCountdownsCount");
  if (!currentSession) {
    countBadge.textContent = "Sign in to sync";
    list.innerHTML = `<p class="study-empty-note">Sign in and add a date to track days remaining across devices.</p>`;
    return;
  }

  const { data, error } = await supabase
    .from("user_countdowns")
    .select("id, title, target_date, category, is_shared")
    .eq("user_id", currentSession.user.id)
    .order("target_date", { ascending: true });

  if (error) {
    list.innerHTML = `<p class="study-empty-note">Countdowns unavailable (${escapeHtml(error.message)}).</p>`;
    return;
  }

  const items = data ?? [];
  countBadge.textContent = `${items.length} saved`;
  if (!items.length) {
    list.innerHTML = `<p class="study-empty-note">No countdowns yet. Add an exam, assignment deadline, or break above.</p>`;
    return;
  }

  list.replaceChildren(
    ...items.map((item) => {
      const row = document.createElement("div");
      row.className = "countdown-item";
      row.innerHTML = `
        <div class="countdown-item-left">
          <span class="countdown-days-badge">${escapeHtml(formatDaysLeft(item.target_date))}</span>
          <div class="countdown-item-copy">
            <strong>${escapeHtml(item.title)}</strong>
            <small>${escapeHtml(item.category.toUpperCase())} · ${escapeHtml(item.target_date)}</small>
          </div>
        </div>
        <div class="countdown-item-actions">
          <button type="button" class="countdown-icon-btn" data-toggle-share="${escapeHtml(item.id)}" data-shared="${item.is_shared}">${item.is_shared ? "Shared" : "Private"}</button>
          <button type="button" class="countdown-icon-btn" data-delete-countdown="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.title)}">×</button>
        </div>
      `;
      return row;
    }),
  );
}

async function loadSharedCountdowns() {
  const list = byId("sharedCountdownsList");
  const { data, error } = await supabase.rpc("get_shared_countdowns");
  if (error) {
    list.innerHTML = `<p class="study-empty-note">Shared countdowns will appear after running supabase-migration-social-admin.sql.</p>`;
    return;
  }
  sharedCountdowns = data ?? [];
  if (!sharedCountdowns.length) {
    list.innerHTML = `<p class="study-empty-note">No shared campus countdowns yet — share one from your list above!</p>`;
    return;
  }

  list.replaceChildren(
    ...sharedCountdowns.slice(0, 8).map((item) => {
      const row = document.createElement("div");
      row.className = "countdown-item";
      row.innerHTML = `
        <div class="countdown-item-left">
          <span class="countdown-days-badge">${escapeHtml(formatDaysLeft(item.target_date))}</span>
          <div class="countdown-item-copy">
            <strong>${escapeHtml(item.title)}</strong>
            <small>@${escapeHtml(item.username)} · ${escapeHtml(item.target_date)}</small>
          </div>
        </div>
      `;
      return row;
    }),
  );
}

// --- Study Board & Member Directory ---

async function loadStudyBoard() {
  const [boardRes, dirRes] = await Promise.all([
    supabase.rpc("get_study_board"),
    supabase.rpc("get_public_profiles", { p_search: byId("boardSearchInput").value.trim() || null }),
  ]);

  if (!boardRes.error) {
    boardMembers = boardRes.data ?? [];
    const liveCount = boardMembers.filter((m) => m.is_studying).length;
    byId("campusStudyingCount").textContent = String(liveCount);

    if (currentSession) {
      const mine = boardMembers.find((m) => m.user_id === currentSession.user.id);
      if (mine) byId("myTodayMinutes").textContent = formatMinutes(mine.total_minutes_today);
    }
  }

  if (!dirRes.error) {
    directoryMembers = dirRes.data ?? [];
  }

  renderCommunityGrid();
}

function renderCommunityGrid() {
  const grid = byId("studyBoardGrid");
  const q = byId("boardSearchInput").value.trim().toLowerCase().replace(/^@/, "");
  const source = activeBoardTab === "board" ? boardMembers : directoryMembers;

  const filtered = source.filter((item) => {
    if (!q) return true;
    return `${item.display_name || ""} ${item.username || ""} ${item.subject || ""}`.toLowerCase().includes(q);
  });

  if (!filtered.length) {
    grid.innerHTML =
      activeBoardTab === "board"
        ? `<p class="study-empty-note">No active or logged study sessions match yet. Start your timer above to appear first!</p>`
        : `<p class="study-empty-note">No members found. Set a <code>@username</code> in <a href="profile.html">Profile</a> to appear in the directory.</p>`;
    return;
  }

  grid.replaceChildren(
    ...filtered.map((member) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "member-card";
      const initials = getInitials(member.display_name, member.username, "");
      const top = document.createElement("div");
      top.className = "member-card-top";
      top.append(renderAvatar(member.avatar_url, initials));

      const idBox = document.createElement("div");
      idBox.className = "member-card-id";
      idBox.innerHTML = `<strong>${escapeHtml(member.display_name || member.username)}</strong><span>@${escapeHtml(member.username)}</span>`;
      top.append(idBox);

      const status = document.createElement("span");
      status.className = "study-live-pill";
      status.dataset.active = String(Boolean(member.is_studying));
      status.textContent = member.is_studying ? "Live" : "Member";
      status.style.marginLeft = "auto";
      top.append(status);

      const subject = document.createElement("p");
      subject.className = "member-card-subject";
      subject.textContent = member.is_studying
        ? `Studying: ${member.subject || "Focused study"}`
        : member.subject
          ? `Last focus: ${member.subject}`
          : "Campus member";

      const foot = document.createElement("div");
      foot.className = "member-card-foot";
      foot.innerHTML = `<span>Today: ${formatMinutes(member.total_minutes_today)}</span><span>Total: ${formatMinutes(member.total_minutes_all)}</span>`;

      card.append(top, subject, foot);
      card.addEventListener("click", () => openPublicProfile(member));
      return card;
    }),
  );
}

function openPublicProfile(member) {
  const modal = byId("publicProfileModal");
  const avatar = byId("pubProfileAvatar");
  const initials = getInitials(member.display_name, member.username, "");
  avatar.replaceWith(renderAvatar(member.avatar_url, initials, true));
  document.querySelector("#publicProfileModal .study-avatar-lg").id = "pubProfileAvatar";

  byId("pubProfileName").textContent = member.display_name || member.username;
  byId("pubProfileHandle").textContent = `@${member.username}`;
  const status = byId("pubProfileStatus");
  status.dataset.active = String(Boolean(member.is_studying));
  status.textContent = member.is_studying ? `Studying ${member.subject || "now"}` : "Not currently in a live session";

  byId("pubProfileToday").textContent = formatMinutes(member.total_minutes_today);
  byId("pubProfileAll").textContent = formatMinutes(member.total_minutes_all);

  const memberId = member.user_id || member.id;
  const mine = sharedCountdowns.filter((c) => c.user_id === memberId);
  const target = byId("pubProfileCountdowns");
  if (!mine.length) {
    target.innerHTML = `<p class="study-empty-note">No shared countdowns.</p>`;
  } else {
    target.replaceChildren(
      ...mine.map((c) => {
        const item = document.createElement("div");
        item.className = "countdown-item";
        item.innerHTML = `<div class="countdown-item-left"><span class="countdown-days-badge">${escapeHtml(formatDaysLeft(c.target_date))}</span><div class="countdown-item-copy"><strong>${escapeHtml(c.title)}</strong><small>${escapeHtml(c.target_date)}</small></div></div>`;
        return item;
      }),
    );
  }
  modal.hidden = false;
}

// --- Event Wiring ---

restoreLocalTimerState();
updateTimerUI();

document.querySelectorAll(".timer-presets .study-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    if (timerRunning) return;
    selectedMinutes = Number(chip.dataset.duration) || 25;
    remainingSeconds = selectedMinutes * 60;
    document.querySelectorAll(".timer-presets .study-chip").forEach((btn) => btn.classList.toggle("is-active", btn === chip));
    updateTimerUI();
    persistLocalTimerState();
  });
});

byId("studySubjectInput").addEventListener("input", () => {
  updateTimerUI();
  persistLocalTimerState();
});
byId("studyPublicToggle").addEventListener("change", () => {
  persistLocalTimerState();
  if (timerRunning) void syncStudyStatus(true);
});

byId("timerStartBtn").addEventListener("click", startTimer);
byId("timerPauseBtn").addEventListener("click", pauseTimer);
byId("timerCompleteBtn").addEventListener("click", () => {
  const elapsedMinutes = Math.max(1, Math.round((selectedMinutes * 60 - remainingSeconds) / 60) || selectedMinutes);
  void completeStudySession(elapsedMinutes);
});

byId("countdownDate").value = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

byId("countdownForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const msg = byId("countdownMsg");
  if (!currentSession) {
    msg.textContent = "Sign in with Google to save synced countdowns.";
    return;
  }
  const btn = byId("addCountdownBtn");
  btn.disabled = true;
  msg.textContent = "Saving countdown...";

  const { error } = await supabase.from("user_countdowns").insert({
    user_id: currentSession.user.id,
    title: byId("countdownTitle").value.trim(),
    target_date: byId("countdownDate").value,
    category: byId("countdownCategory").value,
    is_shared: byId("countdownShared").checked,
  });

  btn.disabled = false;
  if (error) {
    msg.textContent = error.message || "Could not add countdown.";
    return;
  }
  byId("countdownTitle").value = "";
  msg.textContent = "Countdown saved & synced.";
  await Promise.all([loadMyCountdowns(), loadSharedCountdowns()]);
});

byId("myCountdownsList").addEventListener("click", async (event) => {
  const delBtn = event.target.closest("[data-delete-countdown]");
  if (delBtn) {
    await supabase.from("user_countdowns").delete().eq("id", delBtn.dataset.deleteCountdown);
    await Promise.all([loadMyCountdowns(), loadSharedCountdowns()]);
    return;
  }
  const shareBtn = event.target.closest("[data-toggle-share]");
  if (shareBtn) {
    const nextShared = shareBtn.dataset.shared !== "true";
    await supabase.from("user_countdowns").update({ is_shared: nextShared }).eq("id", shareBtn.dataset.toggleShare);
    await Promise.all([loadMyCountdowns(), loadSharedCountdowns()]);
  }
});

document.querySelectorAll("[data-board-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    activeBoardTab = tab.dataset.boardTab;
    document.querySelectorAll("[data-board-tab]").forEach((b) => b.classList.toggle("is-active", b === tab));
    renderCommunityGrid();
  });
});

byId("boardSearchInput").addEventListener("input", () => {
  if (activeBoardTab === "directory") void loadStudyBoard();
  else renderCommunityGrid();
});
byId("refreshBoardBtn").addEventListener("click", () => void loadStudyBoard());
byId("pubProfileClose").addEventListener("click", () => {
  byId("publicProfileModal").hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") byId("publicProfileModal").hidden = true;
});

async function initStudyPage() {
  const { data: { session } } = await supabase.auth.getSession();
  currentSession = session;
  byId("studyAuthBanner").hidden = Boolean(session);

  if (session) {
    const { data: myStudy } = await supabase
      .from("study_sessions")
      .select("total_minutes_today, last_session_date, subject, is_public")
      .eq("user_id", session.user.id)
      .maybeSingle();

    if (myStudy) {
      const todayStr = new Date().toISOString().slice(0, 10);
      const mins = myStudy.last_session_date === todayStr ? myStudy.total_minutes_today : 0;
      byId("myTodayMinutes").textContent = formatMinutes(mins);
      if (myStudy.subject && !byId("studySubjectInput").value) {
        byId("studySubjectInput").value = myStudy.subject;
      }
    }
  }

  await Promise.allSettled([loadMyCountdowns(), loadSharedCountdowns(), loadStudyBoard()]);
}

supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.user?.id !== currentSession?.user?.id) {
    currentSession = session;
    byId("studyAuthBanner").hidden = Boolean(session);
    void loadMyCountdowns();
    void loadStudyBoard();
  }
});

void initStudyPage();
