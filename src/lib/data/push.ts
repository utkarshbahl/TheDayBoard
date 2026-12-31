// Push subscription helper for laundry turn alerts, ported from
// legacy scripts/push-notifications.js + config PUSH. Honest states:
// "on" requires BOTH a live subscription AND granted permission; a
// leftover subscription with denied/default permission is stale,
// gets discarded, and must never read as on. Server contract is the
// existing /api/push route (GET config, POST subscribe/unsubscribe/
// update-laundry-token); the VAPID public key comes from
// NEXT_PUBLIC_VAPID_PUBLIC_KEY or the legacy /api/site-config.

import { API_ROUTES } from "@/lib/config/routes";
import { readMyToken } from "./laundry";
import { STORAGE_KEYS, supabaseClient } from "./settings";

export type PushState =
  "loading" | "on" | "off" | "blocked" | "paused" | "admin-off" | "unavailable" | "unsupported" | "add-app";

export const PUSH_LABELS: Record<PushState, string> = {
  loading: "Loading alerts...",
  on: "Alerts on",
  off: "Enable alerts",
  blocked: "Alerts blocked",
  paused: "Alerts paused",
  "admin-off": "Alerts off",
  unavailable: "Alerts unavailable",
  unsupported: "Alerts unavailable",
  "add-app": "Add app for alerts",
};

const PUSH_API_URL = API_ROUTES.push;
const SERVICE_WORKER_URL = "/sw.js";

function isIos(): boolean {
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function accessToken(): Promise<string | null> {
  const supabase = await supabaseClient();
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function apiRequest<T>(body?: Record<string, unknown>): Promise<T> {
  const token = await accessToken();
  const response = await fetch(PUSH_API_URL, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  // Non-JSON means this host has no push route; never treat as success.
  if (!data) throw new Error("Push server is unavailable on this host.");
  if (!response.ok) throw new Error(data.error || "Push notifications are unavailable.");
  return data;
}

interface PushConfig {
  enabled: boolean;
  available: boolean;
}

let workerPromise: Promise<ServiceWorkerRegistration> | null = null;
function getPushWorker(): Promise<ServiceWorkerRegistration> {
  workerPromise ??= navigator.serviceWorker
    .register(SERVICE_WORKER_URL, { scope: "/", updateViaCache: "none" })
    .then(() => navigator.serviceWorker.ready)
    .catch((error) => {
      workerPromise = null;
      throw error;
    });
  return workerPromise;
}

async function existingSubscription(): Promise<PushSubscription | null> {
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration && Notification.permission === "granted") {
    registration = await getPushWorker().catch(() => undefined);
  }
  return registration ? registration.pushManager.getSubscription() : null;
}

function writeSyncState(state: { endpoint: string; laundryToken: number | null } | null) {
  try {
    if (state) localStorage.setItem(STORAGE_KEYS.pushSync, JSON.stringify(state));
    else localStorage.removeItem(STORAGE_KEYS.pushSync);
  } catch {
    // Best-effort.
  }
}

async function discardStale(subscription: PushSubscription | null): Promise<void> {
  if (!subscription) return;
  try {
    await apiRequest({ action: "unsubscribe", endpoint: subscription.endpoint });
  } catch {
    // Local discard still proceeds.
  }
  try {
    await subscription.unsubscribe();
  } catch {
    // Already gone.
  }
  writeSyncState(null);
}

async function vapidPublicKey(): Promise<string> {
  const fromEnv = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (fromEnv) return fromEnv;
  const response = await fetch(API_ROUTES.siteConfig);
  if (!response.ok) throw new Error("Push notifications are not configured on the server.");
  const config = (await response.json()) as { vapidPublicKey?: string };
  if (!config.vapidPublicKey) {
    throw new Error("Push notifications are not configured on the server.");
  }
  return config.vapidPublicKey;
}

function decodeKey(value: string): Uint8Array {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`;
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Current honest alerts state for this device. */
export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() ? "add-app" : "unsupported";
  try {
    const config = await apiRequest<PushConfig>();
    let subscription = await existingSubscription();
    const permission = Notification.permission;
    if (permission === "denied") {
      await discardStale(subscription);
      return "blocked";
    }
    if (permission !== "granted" && subscription) {
      await discardStale(subscription);
      subscription = null;
    }
    // Admin paused push: a live subscription reads "paused" (turning
    // it off unsubscribes); without one it is honestly off/disabled,
    // never an enable action that can only fail (legacy labels).
    if (!config.enabled) return subscription ? "paused" : "admin-off";
    if (subscription) return "on";
    if (!config.available) return "unavailable";
    return "off";
  } catch {
    return Notification.permission === "denied" ? "blocked" : "unavailable";
  }
}

/** Enable alerts on this device (permission + subscribe + sync token). */
export async function enablePush(): Promise<PushState> {
  const config = await apiRequest<PushConfig>();
  if (!config.enabled) throw new Error("Push notifications are turned off by the site administrator.");
  if (!config.available) throw new Error("Push notifications are not configured on the server.");
  const registration = await getPushWorker();
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(await vapidPublicKey()) as BufferSource,
  });
  try {
    await apiRequest({
      action: "subscribe",
      subscription: subscription.toJSON(),
      laundryToken: readMyToken(),
    });
    writeSyncState({ endpoint: subscription.endpoint, laundryToken: readMyToken() });
  } catch (error) {
    await subscription.unsubscribe();
    throw error;
  }
  return getPushState();
}

/** Turn alerts off on this device. */
export async function disablePush(): Promise<PushState> {
  const subscription = await existingSubscription();
  if (subscription) {
    await apiRequest({ action: "unsubscribe", endpoint: subscription.endpoint });
    await subscription.unsubscribe();
    writeSyncState(null);
  }
  return getPushState();
}

/**
 * Sync the watched laundry token to the server. Resolves false when
 * this device has no live subscription/permission, so callers can say
 * honestly that no push will arrive (legacy sendPushEvent contract).
 */
export async function updateLaundryTokenPush(token: number | null): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  const subscription = await existingSubscription();
  if (!subscription) return false;
  try {
    await apiRequest({
      action: "update-laundry-token",
      laundryToken: token,
      endpoint: subscription.endpoint,
    });
    writeSyncState({ endpoint: subscription.endpoint, laundryToken: token });
    return true;
  } catch {
    return false;
  }
}

/**
 * Legacy laundry-watcher on-load check: true only when this device
 * has a push subscription AND granted permission. Deliberately
 * uses getRegistration (never registers) like the legacy hint.
 */
export async function hasLivePushSubscription(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return Boolean(await registration?.pushManager.getSubscription());
  } catch {
    return false;
  }
}
