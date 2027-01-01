import { PUSH, STORAGE_KEYS, siteConfig } from "./config.js";

const CONTROL_CLASS = "push-notifications-toggle";
let workerReadyPromise = null;

const getPushWorker = () => {
  if (!workerReadyPromise) {
    workerReadyPromise = navigator.serviceWorker.register(PUSH.serviceWorkerUrl, { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .catch((error) => { workerReadyPromise = null; throw error; });
  }
  return workerReadyPromise;
};

// The worker registers after load (offline-prompt.js), so a plain
// getRegistration() can race it and miss an existing subscription.
// If permission was already granted, registering here is safe and
// finds the subscription instead of offering to "enable" (which then
// toggled it off).
const notificationPermission = () =>
  ("Notification" in window ? Notification.permission : "denied");

// A subscription object can outlive the permission that created it
// (permission revoked/denied in browser settings, or reset to default).
// It will never deliver, so drop it locally and on the server instead
// of letting it masquerade as "Alerts on".
const discardStaleSubscription = async (session, subscription) => {
  if (!subscription) return;
  try { await apiRequest(session, { action: "unsubscribe", endpoint: subscription.endpoint }); } catch {}
  try { await subscription.unsubscribe(); } catch {}
  writeSyncState(null);
};

const getExistingSubscription = async () => {
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration && Notification.permission === "granted") {
    registration = await getPushWorker().catch(() => null);
  }
  return registration ? registration.pushManager.getSubscription() : null;
};

const decodeKey = (value) => {
  const padded = `${value}${"=".repeat((4 - value.length % 4) % 4)}`;
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const readLaundryToken = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.laundryToken);
    if (raw === null || raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 && value <= PUSH.maxLaundryToken ? value : null;
  } catch { return null; }
};

// Remember what was last synced so refresh() does not re-POST the same
// subscription (and re-run the laundry lookup) on every home load.
const readSyncState = () => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.pushSync) || "null"); } catch { return null; }
};
const writeSyncState = (state) => {
  try {
    if (state) localStorage.setItem(STORAGE_KEYS.pushSync, JSON.stringify(state));
    else localStorage.removeItem(STORAGE_KEYS.pushSync);
  } catch {}
};
const syncStateFor = (session, subscription) => ({
  endpoint: subscription.endpoint,
  userId: session?.user?.id || null,
  laundryToken: readLaundryToken(),
});

const apiRequest = async (session, body = null) => {
  const response = await fetch(PUSH.apiUrl, {
    method: body ? "POST" : "GET",
    headers: {
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  // A non-JSON reply means this host has no push API route (e.g. the
  // static Cloudflare deploy); never treat that HTML as success.
  if (!data) throw new Error("Push server is unavailable on this host.");
  if (!response.ok) throw new Error(data.error || "Push notifications are unavailable.");
  return data;
};

const syncSubscription = async (session, subscription) => {
  const state = syncStateFor(session, subscription);
  const previous = readSyncState();
  if (previous
    && previous.endpoint === state.endpoint
    && previous.userId === state.userId
    && previous.laundryToken === state.laundryToken) return;
  await apiRequest(session, {
    action: "subscribe",
    subscription: subscription.toJSON(),
    laundryToken: state.laundryToken,
  });
  writeSyncState(state);
};

export function mountPushNotifications(session, hostEl = null, options = {}) {
  if (!hostEl) document.querySelectorAll(`.${CONTROL_CLASS}`).forEach((button) => button.remove());
  // Alerts button lives in the home hero meta line, not in the top bar;
  // the laundry watcher passes its own host for "notify when ready".
  const host = hostEl || document.querySelector(".home-meta-line");
  if (!host) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = `${CONTROL_CLASS} btn-primary`;
  button.setAttribute("aria-label", "Manage push notifications");
  // Home: stay hidden while loading (and once on, via setState) —
  // only actionable states ever show the button.
  if (!hostEl) button.hidden = true;
  host.append(button); // below the weather line

  // iOS Safari only exposes PushManager inside an installed PWA; say so
  // instead of silently showing no button at all.
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const isIos = /iP(hone|ad|od)/.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!isIos) { options.onState?.(true); button.remove(); return; }
    options.onState?.(false);
    button.textContent = PUSH.labels.addApp;
    button.title = "Add TheDayBoard to your Home Screen, then enable alerts from the installed app.";
    button.disabled = true;
    return;
  }

  button.textContent = PUSH.labels.loading;
  let config = null;
  let subscription = null;
  let busy = false;

  const setState = (label, title, disabled, pressed = false) => {
    options.onState?.(label === PUSH.labels.on);
    // Home: no button while loading or once alerts are already on.
    if (!hostEl) button.hidden = label === PUSH.labels.on || label === PUSH.labels.loading;
    button.textContent = label;
    button.title = title;
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(pressed));
  };
  let lastPermission = notificationPermission();

  const refresh = async () => {
    try {
      config = await apiRequest(session);
      subscription = await getExistingSubscription();
      const permission = notificationPermission();
      lastPermission = permission;
      // Permission first: without "granted" nothing can arrive, whatever
      // subscription object is still lying around.
      if (permission === "denied") {
        await discardStaleSubscription(session, subscription);
        subscription = null;
        setState(PUSH.labels.blocked,
          "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app.",
          true);
        return;
      }
      if (permission !== "granted" && subscription) {
        await discardStaleSubscription(session, subscription);
        subscription = null;
      }
      if (!config.enabled) {
        setState(subscription ? PUSH.labels.paused : PUSH.labels.off,
          subscription
            ? "The administrator paused push. Tap to turn off notifications on this device."
            : "Push notifications are turned off by the site administrator.",
          !subscription);
        return;
      }
      if (subscription) {
        if (session?.access_token && config.available) {
          await syncSubscription(session, subscription);
        }
        setState(PUSH.labels.on, "Turn off push notifications on this device.", false, true);
        return;
      }
      if (!config.available) throw new Error("Push notifications are not configured on the server.");
      setState(PUSH.labels.enable, "Enable push notifications on this device.", false);
    } catch (error) {
      // A denied permission is a known state, not "unavailable".
      if (notificationPermission() === "denied") {
        setState(PUSH.labels.blocked,
          "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app.",
          true);
        return;
      }
      setState(PUSH.labels.unavailable, error.message, true);
    }
  };

  // Permission can change in browser/device settings while the page is
  // open; re-derive the label instead of staying stale until reload.
  try {
    navigator.permissions?.query({ name: "notifications" })
      .then((status) => { status.onchange = () => { if (!busy) void refresh(); }; })
      .catch(() => {});
  } catch {}
  const refreshIfPermissionChanged = () => {
    if (!busy && notificationPermission() !== lastPermission) void refresh();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshIfPermissionChanged();
  });
  window.addEventListener("focus", refreshIfPermissionChanged);

  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      if (!config) config = await apiRequest(session);
      subscription = await getExistingSubscription();
      if (subscription && notificationPermission() !== "granted") {
        await discardStaleSubscription(session, subscription);
        subscription = null;
      }
      if (subscription) {
        const endpoint = subscription.endpoint;
        await apiRequest(session, { action: "unsubscribe", endpoint });
        await subscription.unsubscribe();
        subscription = null;
        writeSyncState(null);
      } else {
        if (!config.enabled) throw new Error("Push notifications are turned off by the site administrator.");
        if (!config.available) throw new Error("Push notifications are not configured on the server.");
        const registration = await getPushWorker();
        const permission = await Notification.requestPermission();
        lastPermission = permission;
        if (permission !== "granted") throw new Error("Notification permission was not granted.");
        const newSubscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeKey((await siteConfig()).vapidPublicKey),
        });
        try {
          await apiRequest(session, { action: "subscribe", subscription: newSubscription.toJSON(), laundryToken: readLaundryToken() });
          subscription = newSubscription;
          writeSyncState(syncStateFor(session, subscription));
        } catch (error) {
          await newSubscription.unsubscribe();
          throw error;
        }
      }
      // Re-derive label/disabled from the real state (paused, blocked,
      // unavailable) instead of assuming enable/disable succeeded.
      await refresh();
    } catch (error) {
      if (notificationPermission() === "denied") {
        await refresh();
      } else {
        button.title = error.message;
        button.textContent = PUSH.labels.retry;
        button.disabled = false;
        button.setAttribute("aria-pressed", "false");
      }
    } finally {
      busy = false;
    }
  });

  void refresh();
}

export async function sendPushEvent(supabase, payload) {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    if (!data?.session && payload.action !== "update-laundry-token") return null;
    let request = payload;
    if (payload.action === "update-laundry-token") {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
      // Denied/default permission delivers nothing even if a stale
      // subscription object exists; report no-alerts honestly.
      if (notificationPermission() !== "granted") return null;
      const subscription = await getExistingSubscription();
      // No subscription on this device: the token is only watched
      // locally. Return null so callers can tell the user to enable
      // alerts instead of silently promising a push.
      if (!subscription) return null;
      request = { ...payload, endpoint: subscription.endpoint };
      const result = await apiRequest(data?.session || null, request);
      // Server token changed; keep the sync cache honest so the next
      // home refresh does not overwrite it with a stale value.
      const previous = readSyncState();
      if (previous?.endpoint === subscription.endpoint) {
        writeSyncState({ ...previous, laundryToken: payload.laundryToken ?? null });
      }
      return result;
    }
    return await apiRequest(data?.session || null, request);
  } catch (error) {
    console.warn("Push notification could not be sent.", error.message);
    // Surface the real reason to callers that show it (Admin broadcast);
    // null stays reserved for "no session / no subscription here".
    return { error: error.message };
  }
}
