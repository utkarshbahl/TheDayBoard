const API_URL = "/api/push";
const CONTROL_CLASS = "push-notifications-toggle";
let workerReadyPromise = null;

const getPushWorker = () => {
  if (!workerReadyPromise) {
    workerReadyPromise = navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .catch((error) => { workerReadyPromise = null; throw error; });
  }
  return workerReadyPromise;
};

const decodeKey = (value) => {
  const padded = `${value}${"=".repeat((4 - value.length % 4) % 4)}`;
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const readLaundryToken = () => {
  try {
    const value = Number(localStorage.getItem("dayboard-my-laundry-token-v1"));
    return Number.isInteger(value) && value >= 0 ? value : null;
  } catch { return null; }
};

const apiRequest = async (session, body = null) => {
  const response = await fetch(API_URL, {
    method: body ? "POST" : "GET",
    headers: {
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Push notifications are unavailable.");
  return data;
};

const ensureStyles = () => {
  if (document.getElementById("pushNotificationsStyle")) return;
  const style = document.createElement("style");
  style.id = "pushNotificationsStyle";
  style.textContent = `.push-notifications-toggle{min-height:38px;padding:5px 11px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--ink);font:700 11px Manrope,Arial,sans-serif;cursor:pointer;white-space:nowrap}.push-notifications-toggle:disabled{opacity:.6;cursor:wait}@media(max-width:600px){.push-notifications-toggle{max-width:106px;overflow:hidden;text-overflow:ellipsis;padding:5px 8px;font-size:10px}}`;
  document.head.append(style);
};

export function mountPushNotifications(session) {
  document.querySelectorAll(`.${CONTROL_CLASS}`).forEach((button) => button.remove());
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
  const hosts = [...document.querySelectorAll(".nav-actions")];
  if (!hosts.length) return;
  ensureStyles();

  hosts.forEach((host) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = CONTROL_CLASS;
    button.textContent = "Loading alerts...";
    button.setAttribute("aria-label", "Manage push notifications");
    host.prepend(button);

    let config = null;
    let subscription = null;
    let busy = false;

    const refresh = async () => {
      try {
        config = await apiRequest(session);
        const registration = await navigator.serviceWorker.getRegistration();
        subscription = registration ? await registration.pushManager.getSubscription() : null;
        if (!config.enabled) {
          button.textContent = subscription ? "Alerts paused" : "Alerts off";
          button.title = subscription
            ? "The administrator paused push. Tap to turn off notifications on this device."
            : "Push notifications are turned off by the site administrator.";
          button.disabled = !subscription;
          return;
        }
        if (subscription) {
          if (session?.access_token && config.available) {
            await apiRequest(session, {
              action: "subscribe",
              subscription: subscription.toJSON(),
              laundryToken: readLaundryToken(),
            });
          }
          button.textContent = "Alerts on";
          button.title = "Turn off push notifications on this device.";
          return;
        }
        if (Notification.permission === "denied") {
          button.textContent = "Alerts blocked";
          button.title = "Allow notifications for TheDayBoard in your browser settings.";
          button.disabled = true;
          return;
        }
        if (!config.available || !config.publicKey) throw new Error("Push notifications are not configured on the server.");
        button.textContent = "Enable alerts";
        button.title = "Enable push notifications on this device.";
      } catch (error) {
        button.textContent = "Alerts unavailable";
        button.title = error.message;
        button.disabled = true;
      }
    };

    button.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      try {
        if (!config) config = await apiRequest(session);
        let registration = await navigator.serviceWorker.getRegistration();
        subscription = registration ? await registration.pushManager.getSubscription() : null;
        if (subscription) {
          const endpoint = subscription.endpoint;
          await apiRequest(session, { action: "unsubscribe", endpoint });
          await subscription.unsubscribe();
          subscription = null;
        } else {
          if (!config.enabled) throw new Error("Push notifications are turned off by the site administrator.");
          registration = await getPushWorker();
          const permission = await Notification.requestPermission();
          if (permission !== "granted") throw new Error("Notification permission was not granted.");
          const newSubscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: decodeKey(config.publicKey),
          });
          try {
            await apiRequest(session, { action: "subscribe", subscription: newSubscription.toJSON(), laundryToken: readLaundryToken() });
            subscription = newSubscription;
          } catch (error) {
            await newSubscription.unsubscribe();
            throw error;
          }
        }
        button.textContent = subscription ? "Alerts on" : "Enable alerts";
      } catch (error) {
        button.title = error.message;
        button.textContent = "Try again";
      } finally {
        busy = false;
        button.disabled = false;
      }
    });

    void refresh();
  });
}

export async function sendPushEvent(supabase, payload) {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return;
    if (!data?.session && payload.action !== "update-laundry-token") return;
    let request = payload;
    if (payload.action === "update-laundry-token") {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = registration ? await registration.pushManager.getSubscription() : null;
      if (!subscription) return;
      request = { ...payload, endpoint: subscription.endpoint };
    }
    return await apiRequest(data?.session || null, request);
  } catch (error) {
    console.warn("Push notification could not be sent.", error.message);
  }
}
