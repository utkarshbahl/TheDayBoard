"use client";

// Sitewide presence + access-log + page-view writer (legacy
// scripts/presence.js + nav.js logAuthenticatedPageFetch +
// scripts/traffic.js). Mounted once from Providers so every route
// beats, not just Staff/Admin: Admin online-now, access logs and
// traffic analytics all read what this writes.
//
// - Presence: per-tab session, server-stamped via
//   touch_user_presence every PRESENCE.heartbeatMs; pagehide sends
//   an explicit leave for this tab's session only (keepalive fetch,
//   sendBeacon cannot carry the Authorization header); expiry is
//   the fallback when a leave never lands.
// - Access log: log_user_access per signed-in page view, throttled
//   per user+path exactly as legacy (15s, sessionStorage).
// - Page view: site_page_views insert for tracked paths with the
//   legacy campus session id, once per path per mount/route change.
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { ROUTES } from "@/lib/config/routes";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { fetchSupabaseSiteConfig, getSupabaseEnvConfig } from "@/lib/supabase/config";
import { STORAGE_KEYS } from "./central-keys";

export const PRESENCE = {
  heartbeatMs: 15 * 1000,
  onlineWindowMs: 60 * 1000,
  leaveGraceMs: 5 * 1000,
} as const;

export const PRESENCE_RPCS = {
  touch: "touch_user_presence",
  leave: "leave_user_presence",
  logAccess: "log_user_access",
} as const;

const ACCESS_LOG_THROTTLE_MS = 15_000;

/** Tracked page paths (legacy TRAFFIC_PAGE_PATHS from site-sections). */
export const TRAFFIC_PAGE_PATHS: ReadonlySet<string> = new Set([
  "/",
  ROUTES.signin,
  ROUTES.admin,
  ROUTES.staff,
  ROUTES.laundry,
  ROUTES.mess,
  ROUTES.bus,
  ROUTES.curriculum,
  ROUTES.dates,
  ROUTES.placements,
  ROUTES.clubs,
  ROUTES.lostFound,
  ROUTES.coding,
  ROUTES.games,
  ROUTES.listen,
  ROUTES.profile,
]);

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
    .then((supabase) => supabase.rpc(PRESENCE_RPCS.touch, { p_session_id: sessionId }))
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
      await fetch(`${config.url}/rest/v1/rpc/${PRESENCE_RPCS.leave}`, {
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
  // Persisted = back/forward cache; pageshow beats again. Only a
  // real unload sends the leave.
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
  heartbeatTimer = window.setInterval(beat, PRESENCE.heartbeatMs);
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
  document.removeEventListener("visibilitychange", beat);
  window.removeEventListener("focus", beat);
  window.removeEventListener("pageshow", beat);
  window.removeEventListener("online", beat);
  window.removeEventListener("pagehide", onPageHide);
}

function campusSessionId(): string | null {
  try {
    const cached = sessionStorage.getItem(STORAGE_KEYS.campusSessionId);
    if (cached) return cached;
    if (!crypto.randomUUID) return null;
    const id = crypto.randomUUID();
    sessionStorage.setItem(STORAGE_KEYS.campusSessionId, id);
    return id;
  } catch {
    return null;
  }
}

/** Legacy logAuthenticatedPageFetch: one access-log row per view. */
export function logUserAccess(userId: string, path: string): void {
  const now = Date.now();
  try {
    const prev = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.lastAccessLog) || "null") as {
      userId?: string;
      path?: string;
      ts?: number;
    } | null;
    if (
      prev &&
      prev.userId === userId &&
      prev.path === path &&
      now - Number(prev.ts) < ACCESS_LOG_THROTTLE_MS
    ) {
      return;
    }
    sessionStorage.setItem(STORAGE_KEYS.lastAccessLog, JSON.stringify({ userId, path, ts: now }));
  } catch {
    /* throttle is best-effort */
  }
  const sessionId = campusSessionId();
  void getSupabaseBrowserClient()
    .then((supabase) => supabase.rpc(PRESENCE_RPCS.logAccess, { p_page_path: path, p_session_id: sessionId }))
    .then(({ error }) => {
      if (
        error &&
        !["PGRST202", "PGRST205", "42P01"].includes(error.code ?? "") &&
        !/does not exist|schema cache/i.test(error.message ?? "")
      ) {
        console.warn("Access log could not be recorded.", error.message);
      }
    })
    .catch(() => {});
}

/** Legacy traffic.js: anonymous page-view row for tracked paths. */
export function recordPageView(path: string): void {
  if (!TRAFFIC_PAGE_PATHS.has(path)) return;
  const visitorId = campusSessionId();
  if (!visitorId) return;
  void getSupabaseBrowserClient()
    .then((supabase) => supabase.from("site_page_views").insert({ page_path: path, visitor_id: visitorId }))
    .then(({ error }) => {
      if (error) console.warn("Page view could not be recorded.", { path, error });
    })
    .catch(() => {});
}

/**
 * Mount once (Providers): presence heartbeat follows the auth
 * session, access log + page view fire on every route change.
 * Staff/Admin no longer need their own heartbeat — starting an
 * already-running one for the same user is a no-op beat.
 */
export function SitewidePresence() {
  const pathname = usePathname() ?? "/";
  const userIdRef = useRef<string | null>(null);
  const lastViewRef = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    getSupabaseBrowserClient()
      .then(async (supabase) => {
        if (cancelled) return;
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
          userIdRef.current = session?.user?.id ?? null;
          if (session) {
            startPresenceHeartbeat(session);
            // Access log is per page view, not per token refresh.
            if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
              logUserAccess(session.user.id, window.location.pathname);
            }
          } else {
            stopPresenceHeartbeat();
          }
        });
        unsubscribe = () => subscription.unsubscribe();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (cancelled) return;
        userIdRef.current = session?.user?.id ?? null;
        if (session) startPresenceHeartbeat(session);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
      stopPresenceHeartbeat();
    };
  }, []);

  useEffect(() => {
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    if (lastViewRef.current === path) return;
    lastViewRef.current = path;
    recordPageView(path);
    if (userIdRef.current) logUserAccess(userIdRef.current, path);
  }, [pathname]);

  return null;
}
