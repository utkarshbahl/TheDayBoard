import { supabase } from "./supabase.js";
import { getInitials, isSafeAvatarUrl, normalizeUsername, validateUsername } from "./profile-utils.js";

const byId = (id) => document.getElementById(id);
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

const LOCAL_TIMER_KEY = "dayboard-study-timer-v1";

let currentSession = null;
let selectedMinutes = 25;
let remainingSeconds = 25 * 60;
let timerRunning = false;
let timerInterval = null;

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

function renderAvatar(url, initials) {
  const span = document.createElement("span");
  span.className = "study-avatar";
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
  await supabase.from("study_sessions").upsert(
    {
      user_id: currentSession.user.id,
      subject,
      is_studying: isStudying,
      is_public: isPublic,
      session_minutes: selectedMinutes,
      started_at: isStudying ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  void loadStudyPulse();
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
    msg.textContent =
      error.code === "PGRST202"
        ? "Run supabase-migration-social-admin.sql in Supabase SQL Editor first."
        : error.message || "Could not log study minutes.";
    return;
  }

  byId("myTodayMinutes").textContent = formatMinutes(data?.total_minutes_today ?? minutesToLog);
  msg.textContent = `Logged +${minutesToLog}m to your account.`;
  void loadStudyPulse();
}

function startTimer() {
  if (timerRunning) return;
  timerRunning = true;
  updateTimerUI();
  void syncStudyStatus(true);
  byId("timerStatusMsg").textContent = currentSession
    ? "Timer synced to your account."
    : "Running locally — sign in to sync with your account.";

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

// --- Private Countdowns ---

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
    .select("id, title, target_date, category")
    .eq("user_id", currentSession.user.id)
    .order("target_date", { ascending: true });

  if (error) {
    list.innerHTML = `<p class="study-empty-note">Countdowns unavailable (${escapeHtml(error.message)}).</p>`;
    return;
  }

  const items = data ?? [];
  countBadge.textContent = `${items.length} saved`;
  if (!items.length) {
    list.innerHTML = `<p class="study-empty-note">No countdowns yet. Add an exam, deadline, or break above.</p>`;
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
          <button type="button" class="countdown-icon-btn" data-delete-countdown="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.title)}">×</button>
        </div>
      `;
      return row;
    }),
  );
}

// --- Anonymous Campus Pulse & Exact @Username Lookup ---

async function loadStudyPulse() {
  const { data, error } = await supabase.rpc("get_study_pulse");
  if (error || !data) return;
  byId("campusStudyingCount").textContent = String(data.studying_now ?? 0);
  byId("campusTodayMinutesTag").textContent = `Campus today: ${formatMinutes(data.total_minutes_today ?? 0)}`;
}

async function handleExactLookup(event) {
  event.preventDefault();
  const resultBox = byId("exactLookupResult");
  const raw = byId("exactUsernameInput").value;
  const check = validateUsername(raw);

  if (!currentSession) {
    resultBox.innerHTML = `<p class="study-empty-note">Sign in with Google to look up an exact <code>@username</code>.</p>`;
    return;
  }
  if (!check.valid) {
    resultBox.innerHTML = `<p class="study-empty-note">Enter a valid exact <code>@username</code> (3–24 characters, no spaces).</p>`;
    return;
  }

  resultBox.innerHTML = `<p class="study-empty-note">Looking up @${escapeHtml(check.normalized)}...</p>`;
  const { data, error } = await supabase.rpc("lookup_profile_by_username", { p_username: check.normalized });
  if (error) {
    resultBox.innerHTML = `<p class="study-empty-note">${escapeHtml(error.message || "Lookup failed.")}</p>`;
    return;
  }

  const member = data?.[0];
  if (!member) {
    resultBox.innerHTML = `<p class="study-empty-note">No discoverable account found with exact handle <code>@${escapeHtml(check.normalized)}</code>.</p>`;
    return;
  }

  const card = document.createElement("div");
  card.className = "member-card";
  card.style.cursor = "default";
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
  status.textContent = member.is_studying ? "Focusing" : "Member";
  status.style.marginLeft = "auto";
  top.append(status);

  const foot = document.createElement("div");
  foot.className = "member-card-foot";
  if (member.total_minutes_today !== null && member.total_minutes_all !== null) {
    foot.innerHTML = `<span>Today: ${formatMinutes(member.total_minutes_today)}</span><span>Total: ${formatMinutes(member.total_minutes_all)}</span>`;
  } else {
    foot.innerHTML = `<span>Study stats private</span><span>@${escapeHtml(member.username)}</span>`;
  }

  card.append(top, foot);
  resultBox.replaceChildren(card);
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
    is_shared: false,
  });

  btn.disabled = false;
  if (error) {
    msg.textContent = error.message || "Could not add countdown.";
    return;
  }
  byId("countdownTitle").value = "";
  msg.textContent = "Countdown saved privately to your account.";
  await loadMyCountdowns();
});

byId("myCountdownsList").addEventListener("click", async (event) => {
  const delBtn = event.target.closest("[data-delete-countdown]");
  if (!delBtn) return;
  await supabase.from("user_countdowns").delete().eq("id", delBtn.dataset.deleteCountdown);
  await loadMyCountdowns();
});

byId("exactLookupForm").addEventListener("submit", handleExactLookup);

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
      if (typeof myStudy.is_public === "boolean") {
        byId("studyPublicToggle").checked = myStudy.is_public;
      }
    }
  }

  await Promise.allSettled([loadMyCountdowns(), loadStudyPulse()]);
}

supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.user?.id !== currentSession?.user?.id) {
    currentSession = session;
    byId("studyAuthBanner").hidden = Boolean(session);
    void loadMyCountdowns();
  }
});

void initStudyPage();
