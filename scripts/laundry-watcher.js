import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261225-clubannouncementsjamhistory408";
import { PUSH, STORAGE_KEYS, TABLES, RPCS, SITE_SETTING_KEYS, LAUNDRY_HISTORY } from "./config.js";

const MY_TOKEN_KEY = STORAGE_KEYS.laundryToken;

const hero = document.querySelector(".hero");
const readyNumberEl = document.getElementById("readyNumber");

if (hero && readyNumberEl) {
  const card = document.createElement("section");
  card.className = "laundry-watcher-card";
  card.setAttribute("aria-label", "Personal laundry token watcher");
  card.innerHTML = `
    <div class="laundry-watcher-head">
      <h2>My token watcher</h2>
      <span id="myTokenBadge" class="laundry-watcher-badge" data-ready="false">Not set</span>
    </div>
    <button type="button" id="myTokenSetup" class="laundry-watcher-save">Set token reminder</button>
    <form id="myTokenForm" class="laundry-watcher-form" autocomplete="off" hidden>
      <input id="myTokenInput" type="number" min="0" max="${PUSH.maxLaundryToken}" inputmode="numeric" placeholder="Enter your token (e.g. 142)" aria-label="Your laundry token number">
      <button type="submit" class="laundry-watcher-save">Track token</button>
      <button type="button" id="myTokenClear" class="laundry-watcher-clear" hidden>Clear</button>
    </form>
    <div id="myTokenProgress" class="laundry-progress-track" hidden>
      <div id="myTokenProgressFill" class="laundry-progress-fill" style="width:0%"></div>
    </div>
    <p id="myTokenStatus" class="laundry-watcher-status">Save your slip token number to see how many tokens away you are.</p>
    <div id="myTokenHistory" hidden></div>
    <p id="myTokenAlertsHint" class="laundry-watcher-status" hidden>Alerts are off on this device, so no push will arrive. Enable alerts on the <a href="/">home page</a> to get notified when your token is ready.</p>
  `;
  hero.append(card);

  const input = card.querySelector("#myTokenInput");
  const setupBtn = card.querySelector("#myTokenSetup");
  const form = card.querySelector("#myTokenForm");
  const clearBtn = card.querySelector("#myTokenClear");
  const badge = card.querySelector("#myTokenBadge");
  const track = card.querySelector("#myTokenProgress");
  const fill = card.querySelector("#myTokenProgressFill");
  const statusEl = card.querySelector("#myTokenStatus");
  const alertsHint = card.querySelector("#myTokenAlertsHint");

  function getSavedToken() {
    try {
      const raw = localStorage.getItem(MY_TOKEN_KEY);
      if (raw === null || raw === "") return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= 0 && n <= PUSH.maxLaundryToken ? n : null;
    } catch {
      return null;
    }
  }

  function refreshWatcher() {
    const saved = getSavedToken();
    const current = Number(readyNumberEl.textContent.trim());
    clearBtn.hidden = saved === null;
    setupBtn.textContent = saved === null ? "Set token reminder" : "Change my token";

    if (saved === null) {
      badge.dataset.ready = "false";
      badge.textContent = "Not set";
      track.hidden = true;
      statusEl.textContent = "Save your slip token number to see how many tokens away you are.";
      return;
    }

    input.value = String(saved);
    track.hidden = false;

    if (!Number.isInteger(current) || current < 0) {
      badge.dataset.ready = "false";
      badge.textContent = `Token #${String(saved).padStart(3, "0")}`;
      fill.style.width = "0%";
      statusEl.textContent = "Waiting for live counter...";
      return;
    }

    const isReady = current >= saved;
    const pct = saved === 0 ? 100 : Math.min(100, Math.round((current / saved) * 100));
    fill.style.width = `${pct}%`;
    fill.dataset.ready = String(isReady);
    badge.dataset.ready = String(isReady);

    if (isReady) {
      badge.textContent = `#${String(saved).padStart(3, "0")} READY`;
      statusEl.textContent = `Token #${String(saved).padStart(3, "0")} is ready for pickup! (Board at #${String(current).padStart(3, "0")})`;
    } else {
      const diff = saved - current;
      badge.textContent = `${diff} away`;
      statusEl.textContent = `Your token #${String(saved).padStart(3, "0")} is ${diff} token${diff === 1 ? "" : "s"} away (board at #${String(current).padStart(3, "0")}).`;
    }
  }

  setupBtn.addEventListener("click", () => {
    form.hidden = false;
    input.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim() === "") return;
    const val = Number(input.value);
    if (!Number.isInteger(val) || val < 0 || val > PUSH.maxLaundryToken) return;
    try {
      localStorage.setItem(MY_TOKEN_KEY, String(val));
    } catch {}
    refreshWatcher();
    form.hidden = true;
    void loadTokenHistory(val);
    // sendPushEvent resolves null when this device has no push
    // subscription; surface that instead of implying a push is coming.
    void sendPushEvent(supabase, { action: "update-laundry-token", laundryToken: val })
      .then((result) => { alertsHint.hidden = Boolean(result?.ok); });
  });

  clearBtn.addEventListener("click", () => {
    try {
      localStorage.removeItem(MY_TOKEN_KEY);
    } catch {}
    input.value = "";
    refreshWatcher();
    form.hidden = true;
    alertsHint.hidden = true;
    void sendPushEvent(supabase, { action: "update-laundry-token", laundryToken: null });
  });

  const historyBox = card.querySelector("#myTokenHistory");
  let historyEnabled = true;
  async function loadTokenHistory(recordToken = null) {
    try {
      const [{ data: session }, setting] = await Promise.all([
        supabase.auth.getSession(),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.laundryTokenHistoryEnabled).maybeSingle(),
      ]);
      if (!setting.error) historyEnabled = setting.data?.value !== "false";
      const userId = session?.session?.user?.id;
      if (!historyEnabled || !userId) { historyBox.hidden = true; return; }
      if (recordToken !== null)
        await supabase.rpc(RPCS.recordLaundryToken, { p_token: recordToken });
      const { data, error } = await supabase.from(TABLES.laundryTokenHistory)
        .select("token, recorded_at").eq("user_id", userId)
        .order("recorded_at", { ascending: false });
      if (error) { historyBox.hidden = true; return; }
      const rows = data ?? [];
      historyBox.hidden = false;
      historyBox.innerHTML = `<h3 class="laundry-history-title">${LAUNDRY_HISTORY.title}</h3>` +
        (rows.length ? rows.map((row) => `<p class="laundry-history-row">${LAUNDRY_HISTORY.entryLabel
          .replace("{token}", String(row.token).padStart(3, "0"))
          .replace("{date}", new Date(row.recorded_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }))}</p>`).join("")
        : `<p class="laundry-watcher-status">${LAUNDRY_HISTORY.emptyLabel}</p>`);
    } catch { historyBox.hidden = true; }
  }
  void loadTokenHistory(getSavedToken());
  new MutationObserver(refreshWatcher).observe(readyNumberEl, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  refreshWatcher();
  if (getSavedToken() !== null && "serviceWorker" in navigator && "PushManager" in window) {
    void navigator.serviceWorker.getRegistration()
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => {
        // A stale subscription with denied/default permission delivers
        // nothing; only granted permission + subscription hides the hint.
        alertsHint.hidden = Boolean(subscription)
          && "Notification" in window && Notification.permission === "granted";
      })
      .catch(() => {});
  } else if (getSavedToken() !== null) {
    alertsHint.hidden = false;
  }
}
