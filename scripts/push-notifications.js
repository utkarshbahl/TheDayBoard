import { PUSH, STORAGE_KEYS } from "./config.js";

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

export function mountPushNotifications(session) {
  // Alerts auto-enable on sign-in/first visit: no button anywhere.
  // Browser permission prompt is still required; granted subscribes
  // silently, denied/default is handled silently and not re-asked
  // every visit (one automatic attempt per device).
  document.querySelectorAll(`.${CONTROL_CLASS}`).forEach((button) => button.remove());
  if (!session?.user?.id) return;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
  void (async () => {
    try {
      const config = await apiRequest(session);
      if (!config.enabled || !config.available || !config.publicKey) return;
      let subscription = await getExistingSubscription();
      const permission = notificationPermission();
      if (permission === "denied") {
        await discardStaleSubscription(session, subscription);
        return;
      }
      if (permission !== "granted") {
        if (subscription) { await discardStaleSubscription(session, subscription); subscription = null; }
        let attempted = false;
        try { attempted = localStorage.getItem(STORAGE_KEYS.pushAutoAttempted) === "1"; } catch {}
        if (attempted) return;
        try { localStorage.setItem(STORAGE_KEYS.pushAutoAttempted, "1"); } catch {}
        if (await Notification.requestPermission() !== "granted") return;
      }
      if (!subscription) {
        const registration = await getPushWorker();
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeKey(config.publicKey),
        });
      }
      await syncSubscription(session, subscription);
    } catch { /* silent: alerts are best-effort */ }
  })();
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
