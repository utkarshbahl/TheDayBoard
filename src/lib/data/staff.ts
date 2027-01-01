// Laundry Desk data (legacy staff.html + scripts/staff.js).
//
// The desk is staff-only: a signed-in session alone is NOT enough.
// Access is verified against a fresh token + fresh user record (same
// pattern as legacy Admin) so a revoked role loses access now, not
// whenever the cached JWT expires. Nobody is signed out here: not
// being staff must not log a student out of the whole site. RLS on
// laundry_status enforces the same role list for the actual update.

import { API_ROUTES } from "@/lib/config/routes";
import { purgePersonalCaches } from "@/lib/purge-caches";
import { clearJamPlayerSession } from "@/lib/store/jam-player";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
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
  let cachedSession = null;
  try {
    ({
      data: { session: cachedSession },
    } = await supabase.auth.getSession());
  } catch {
    return { ok: false, reason: "unverified" };
  }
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
    const response = await fetch(API_ROUTES.push, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "laundry" }),
    });
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!result) throw new Error("Push notifications are unavailable right now.");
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
  clearJamPlayerSession();
  await purgePersonalCaches();
}

// Presence heartbeat lives in ./presence (sitewide, mounted from
// Providers); re-exported here so Staff keeps its import path.
export { type PresenceSession, startPresenceHeartbeat, stopPresenceHeartbeat } from "./presence";
