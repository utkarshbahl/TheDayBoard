// Laundry Desk data (legacy staff.html + scripts/staff.js).
//
// The desk is staff-only: a signed-in session alone is NOT enough.
// Access is verified against a fresh token + fresh user record (same
// pattern as legacy Admin) so a revoked role loses access now, not
// whenever the cached JWT expires. Nobody is signed out here: not
// being staff must not log a student out of the whole site. RLS on
// laundry_status enforces the same role list for the actual update.

import { purgePersonalCaches } from "@/lib/purge-caches";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { fetchSupabaseSiteConfig, getSupabaseEnvConfig } from "@/lib/supabase/config";
import { TABLES } from "./settings";

/** Legacy ROLES.staffDesk (scripts/config.js). */
export const STAFF_DESK_ROLES = ["admin", "laundry_staff"] as const;

export const STAFF_DENIED_MESSAGE =
  "This account is not authorised for the laundry desk. You are still signed in to the website.";
export const STAFF_UNVERIFIED_MESSAGE =
  "Your session could not be verified just now. You are still signed in — check your connection and reload this page.";
export const STAFF_SIGNIN_FAILED_MESSAGE = "Check the email and password, then try again.";
export const STAFF_UPDATED_MESSAGE = "Done! Students can see the new number.";

export function isStaffRole(role: unknown): boolean {
  return typeof role === "string" && (STAFF_DESK_ROLES as readonly string[]).includes(role);
}

export type StaffAccess = { ok: true } | { ok: false; reason: "signed-out" | "unverified" | "not-staff" };

/**
 * Fresh-session + fresh-user role check, exactly as legacy
 * verifyStaffAccess: both the refreshed session's app_metadata role
 * and the freshly fetched user's role must be staff-desk roles.
 */
export async function verifyStaffAccess(): Promise<StaffAccess> {
  let supabase: Awaited<ReturnType<typeof getSupabaseBrowserClient>>;
  try {
    supabase = await getSupabaseBrowserClient();
  } catch {
    return { ok: false, reason: "unverified" };
  }
  const {
    data: { session: cachedSession },
  } = await supabase.auth.getSession();
  if (!cachedSession) return { ok: false, reason: "signed-out" };
  let session = null;
  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (!error) session = data?.session ?? null;
  } catch {
    session = null;
  }
  session ??= cachedSession;
  const { data: freshUser, error: userError } = await supabase.auth
    .getUser()
    .catch(() => ({ data: { user: null }, error: true as const }));
  if (userError || !freshUser?.user) return { ok: false, reason: "unverified" };
  const ok = isStaffRole(session.user.app_metadata?.role) && isStaffRole(freshUser.user.app_metadata?.role);
  return ok ? { ok: true } : { ok: false, reason: "not-staff" };
}

/** Staff email + password sign-in (legacy loginForm). Email is trimmed. */
export async function signInStaff(email: string, password: string): Promise<boolean> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    return !error;
  } catch {
    return false;
  }
}

/** Current ready-through token, or null when it cannot be read. */
export async function loadCurrentToken(): Promise<number | null> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data } = await supabase
      .from(TABLES.laundryStatus)
      .select("ready_token")
      .eq("id", 1)
      .maybeSingle();
    if (!data) return null;
    const token = Number((data as { ready_token?: unknown }).ready_token);
    return Number.isInteger(token) && token >= 0 ? token : null;
  } catch {
    return null;
  }
}

export type UpdateTokenResult =
  | { status: "updated"; readyToken: number }
  | { status: "denied" }
  | { status: "unverified" }
  | { status: "failed"; message: string };

/**
 * Publish the ready-through token. Re-verifies staff access on every
 * update (a role revoked while the panel sat open stops working
 * immediately) and uses .select() so an RLS-blocked update — zero
 * rows, no error — is never reported as success. On success the
 * laundry push event fires, as in legacy.
 */
export async function updateReadyToken(token: number): Promise<UpdateTokenResult> {
  const access = await verifyStaffAccess();
  if (!access.ok) {
    return access.reason === "unverified" ? { status: "unverified" } : { status: "denied" };
  }
  let supabase: Awaited<ReturnType<typeof getSupabaseBrowserClient>>;
  try {
    supabase = await getSupabaseBrowserClient();
  } catch {
    return { status: "failed", message: "Could not update: the desk is unavailable right now." };
  }
  const { data, error } = await supabase
    .from(TABLES.laundryStatus)
    .update({ ready_token: token })
    .eq("id", 1)
    .select("ready_token");
  const rows = Array.isArray(data) ? (data as { ready_token?: unknown }[]) : [];
  if (error || rows.length === 0) {
    return {
      status: "failed",
      message: `Could not update: ${error?.message || "this account is not authorised for the laundry desk."}`,
    };
  }
  const readyToken = Number(rows[0].ready_token);
  void sendLaundryPushEvent();
  return { status: "updated", readyToken: Number.isInteger(readyToken) ? readyToken : token };
}

/**
 * Legacy sendPushEvent(supabase, { action: "laundry" }): POST the
 * event to /api/push with the session bearer. Fire-and-forget — a
 * push failure never undoes a published token, and a non-JSON reply
 * (host without the push route) is never treated as success.
 */
async function sendLaundryPushEvent(): Promise<void> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session) return;
    const response = await fetch("/api/push", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "laundry" }),
    });
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!result) throw new Error("Push server is unavailable on this host.");
    if (!response.ok) throw new Error(result.error || "Push notifications are unavailable.");
  } catch (pushError) {
    console.warn(
      "Push notification could not be sent.",
      pushError instanceof Error ? pushError.message : pushError,
    );
  }
}

export async function signOutStaff(): Promise<void> {
  const supabase = await getSupabaseBrowserClient();
  await supabase.auth.signOut();
  await purgePersonalCaches();
}

// --- Presence heartbeat (legacy scripts/presence.js) -----------------
// Legacy Staff mounted this itself because it had no nav module; the
// heartbeat is per-page-session, so running it here is harmless even
// if the shell later mounts its own. Server stamps last_seen_at via
// the touch_user_presence RPC; pagehide sends an explicit leave for
// this page's session only (keepalive fetch — sendBeacon cannot carry
// the Authorization header), and expiry is the fallback.

const PRESENCE_HEARTBEAT_MS = 15_000; // legacy PRESENCE.heartbeatMs
const TOUCH_PRESENCE_RPC = "touch_user_presence";
const LEAVE_PRESENCE_RPC = "leave_user_presence";

export interface PresenceSession {
  user: { id: string };
  access_token: string;
}

let heartbeatTimer: number | null = null;
let heartbeatUserId: string | null = null;
let heartbeatSessionId: string | null = null;
let heartbeatAccessToken: string | null = null;
let leaveSent = false;

function newSessionId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function beat(): void {
  if (!heartbeatUserId || !heartbeatSessionId) return;
  leaveSent = false;
  const sessionId = heartbeatSessionId;
  void getSupabaseBrowserClient()
    .then((supabase) => supabase.rpc(TOUCH_PRESENCE_RPC, { p_session_id: sessionId }))
    .then(({ error }) => {
      if (error) console.error("Presence heartbeat failed.", error);
    })
    .catch(() => {});
}

function leave(): void {
  if (leaveSent || !heartbeatUserId || !heartbeatSessionId || !heartbeatAccessToken) return;
  leaveSent = true;
  const sessionId = heartbeatSessionId;
  const accessToken = heartbeatAccessToken;
  void (async () => {
    try {
      const config = getSupabaseEnvConfig() ?? (await fetchSupabaseSiteConfig());
      await fetch(`${config.url}/rest/v1/rpc/${LEAVE_PRESENCE_RPC}`, {
        method: "POST",
        keepalive: true,
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_session_id: sessionId }),
      });
    } catch {
      // Expiry is the fallback, as in legacy.
    }
  })();
}

function onPageHide(event: PageTransitionEvent): void {
  // Persisted = back/forward cache; pageshow beats again. Only a real
  // unload sends the leave.
  if (!event.persisted) leave();
}

export function startPresenceHeartbeat(session: PresenceSession | null): void {
  const userId = session?.user?.id;
  if (!userId || !session) return;
  if (heartbeatUserId === userId && heartbeatTimer !== null) {
    heartbeatAccessToken = session.access_token || heartbeatAccessToken;
    beat();
    return;
  }
  stopPresenceHeartbeat();
  heartbeatUserId = userId;
  heartbeatSessionId = newSessionId();
  heartbeatAccessToken = session.access_token || null;
  leaveSent = false;
  beat();
  heartbeatTimer = window.setInterval(beat, PRESENCE_HEARTBEAT_MS);
  document.addEventListener("visibilitychange", beat);
  window.addEventListener("focus", beat);
  window.addEventListener("pageshow", beat);
  window.addEventListener("online", beat);
  window.addEventListener("pagehide", onPageHide);
}

export function stopPresenceHeartbeat(): void {
  if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  heartbeatUserId = null;
  heartbeatSessionId = null;
  heartbeatAccessToken = null;
  leaveSent = false;
  if (typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", beat);
    window.removeEventListener("focus", beat);
    window.removeEventListener("pageshow", beat);
    window.removeEventListener("online", beat);
    window.removeEventListener("pagehide", onPageHide);
  }
}
