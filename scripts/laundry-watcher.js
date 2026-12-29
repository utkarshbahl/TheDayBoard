import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261226-fix931";
import { PUSH, STORAGE_KEYS } from "./config.js";

const MY_TOKEN_KEY = STORAGE_KEYS.laundryToken;

const hero = document.getElementById("laundryWatcherMount") || document.querySelector(".hero");
const readyNumberEl = document.getElementById("readyNumber");

if (hero && readyNumberEl) {
  const card = document.createElement("section");
  card.className = "laundry-watcher-card";
  card.setAttribute("aria-label", "Personal laundry token watcher");
  card.innerHTML = `
    <h2>My token watcher</h2>
    <form id="myTokenForm" class="laundry-watcher-form" autocomplete="off">
      <label for="myTokenInput">Your token number</label>
      <input id="myTokenInput" type="number" min="0" max="${PUSH.maxLaundryToken}" inputmode="numeric" placeholder="e.g. 214">
      <p id="myTokenStatus" class="laundry-watcher-status" data-ready="false">Not set</p>
      <button type="submit" id="myTokenSave" class="laundry-watcher-save">Alert me</button>
      <button type="button" id="myTokenClear" class="laundry-watcher-clear" hidden>Clear</button>
    </form>
    <div id="myTokenProgress" class="laundry-progress-track" hidden>
      <div id="myTokenProgressFill" class="laundry-progress-fill" style="width:0%"></div>
    </div>
    <p class="laundry-watcher-note">We\u2019ll alert you when the counter reaches your token.</p>
    <p id="myTokenAlertsHint" class="laundry-watcher-note" hidden>Alerts are off on this device, so no push will arrive.</p>
  `;
  hero.append(card);

  const input = card.querySelector("#myTokenInput");
  const saveBtn = card.querySelector("#myTokenSave");
  const form = card.querySelector("#myTokenForm");
  const clearBtn = card.querySelector("#myTokenClear");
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
    saveBtn.textContent = saved === null ? "Alert me" : "Watching";
    if (saved === null) {
      track.hidden = true;
      statusEl.dataset.ready = "false";
      statusEl.textContent = "Not set";
      return;
    }
    if (document.activeElement !== input) input.value = String(saved);
    track.hidden = false;
    if (!Number.isInteger(current) || current < 0) {
      statusEl.dataset.ready = "false";
      statusEl.textContent = "Waiting for live counter\u2026";
      fill.style.width = "0%";
      return;
    }
    const isReady = current >= saved;
    const pct = saved === 0 ? 100 : Math.min(100, Math.round((current / saved) * 100));
    fill.style.width = pct + "%";
    fill.dataset.ready = String(isReady);
    statusEl.dataset.ready = String(isReady);
    statusEl.textContent = isReady ? "Ready \u2014 collect your laundry" : (saved - current) + " to go";
  }


  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim() === "") return;
    const val = Number(input.value);
    if (!Number.isInteger(val) || val < 0 || val > PUSH.maxLaundryToken) return;
    try {
      localStorage.setItem(MY_TOKEN_KEY, String(val));
    } catch {}
    refreshWatcher();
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
    alertsHint.hidden = true;
    void sendPushEvent(supabase, { action: "update-laundry-token", laundryToken: null });
  });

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
