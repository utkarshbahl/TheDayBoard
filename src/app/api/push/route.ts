import webpush from "web-push";
import { ROUTES } from "@/lib/config/routes";

import { envValue } from "@/lib/env";
import { AuthError, type AuthUser, getUser, hasAnyRole, isAdmin } from "@/lib/server/auth";
import { PUSH, RATE_LIMITS } from "@/lib/server/constants";
import { isSameOrigin, jsonResponse } from "@/lib/server/http";
import { createRateLimiter } from "@/lib/server/rate-limit";
import { databaseConfigured, supabaseRest, supabaseRestAll } from "@/lib/server/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Push notifications (port of api/push.js). Actions:
//   GET                      -> { enabled, available, publicKey }
//   POST subscribe           -> upsert subscription (+ laundry token)
//   POST unsubscribe         -> delete by endpoint
//   POST update-laundry-token-> set/clear watched token (404 if none)
//   POST laundry             -> staff/admin: notify ready-token watchers
//   POST broadcast           -> admin: notify every subscription
// Env is read per-request (legacy captured it at module load; the
// contract is identical and previews/tests stay honest).

const rateLimits = {
  status: RATE_LIMITS.routes.pushStatus.limit,
  subscribe: RATE_LIMITS.routes.pushSubscribe.limit,
  laundry: RATE_LIMITS.routes.pushLaundry.limit,
  broadcast: RATE_LIMITS.routes.pushBroadcast.limit,
};

const NO_STORE = "no-store, no-cache, must-revalidate, private";

function respond(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return jsonResponse(body, status, {
    "Cache-Control": NO_STORE,
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
}

function pushConfigured(): boolean {
  return Boolean(envValue("VAPID_PUBLIC_KEY") && envValue("VAPID_PRIVATE_KEY"));
}

interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface PushRow {
  id: number;
  user_id?: string | null;
  subscription: PushSubscriptionJson;
  laundry_token?: number | null;
  last_laundry_notification_token?: number | null;
}

async function enabled(): Promise<boolean> {
  const rows = await supabaseRest<Array<{ value: string }>>(
    `site_settings?key=eq.${PUSH.settingKey}&select=value`,
  );
  return rows?.[0]?.value !== "false";
}

function validEndpoint(subscription: { endpoint?: unknown } | null | undefined): boolean {
  const endpoint = subscription?.endpoint;
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > PUSH.maxEndpointLength) {
    return false;
  }
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      ((PUSH.endpointHosts as readonly string[]).includes(url.hostname) ||
        PUSH.endpointHostSuffixes.some((suffix) => url.hostname.endsWith(suffix)))
    );
  } catch {
    return false;
  }
}

function keyBytes(value: unknown): number {
  if (typeof value !== "string" || !value || value.length > PUSH.maxKeyLength) return -1;
  // base64url decoded length without Buffer: validate charset and
  // padding, then compute. Legacy used Buffer.from(value,
  // "base64url").length, which is lenient about stray characters;
  // the exact 65/16-byte checks below still gate delivery either way.
  const unpadded = value.replace(/=+$/, "");
  if (!/^[A-Za-z0-9_-]+$/.test(unpadded)) return -1;
  const remainder = unpadded.length % 4;
  if (remainder === 1) return -1;
  return Math.floor((unpadded.length * 6) / 8);
}

function validSubscription(
  subscription: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null | undefined,
): subscription is PushSubscriptionJson {
  // Exact Web Push key sizes: p256dh is a 65-byte uncompressed
  // point, auth is a 16-byte secret. Anything else can never deliver.
  return (
    validEndpoint(subscription) &&
    keyBytes(subscription?.keys?.p256dh) === 65 &&
    keyBytes(subscription?.keys?.auth) === 16
  );
}

function cleanSubscription(subscription: PushSubscriptionJson): PushSubscriptionJson {
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
  };
}

// Best-effort per-instance abuse brake for the anonymous endpoints.
// Legacy push.js kept its own buckets keyed by action (so
// unsubscribe/update-laundry-token get separate buckets at the
// subscribe limit) and answered 429 without X-RateLimit-Limit;
// both quirks are preserved here.
const allowPushRequest = createRateLimiter({ windowMs: 60000, maxBuckets: 5000 });

function tooMany(request: Request, action: string, limit: number): Response | null {
  const ip =
    String(request.headers.get("x-forwarded-for") || "")
      .split(",")[0]
      .trim() || "unknown";
  if (allowPushRequest(`${action}:${ip}`, limit)) return null;
  return respond(
    429,
    { error: "Too many requests. Wait a minute and try again.", code: "rate_limited" },
    { "Retry-After": "60" },
  );
}

// Returns { token } with token null for "not provided", or null
// overall when the provided value is not a plausible laundry token.
function parseLaundryToken(value: unknown): { token: number | null } | null {
  if (value === null || value === undefined || value === "") return { token: null };
  const token = Number(value);
  if (!Number.isInteger(token) || token < 0 || token > PUSH.maxLaundryToken) return null;
  return { token };
}

async function laundryAlreadyReady(token: number | null): Promise<boolean> {
  if (token === null) return false;
  const rows = await supabaseRest<Array<{ ready_token: number }>>(
    "laundry_status?id=eq.1&select=ready_token",
  );
  return Number(rows?.[0]?.ready_token) >= token;
}

function setupWebPush(): void {
  webpush.setVapidDetails(
    envValue("VAPID_SUBJECT"),
    envValue("VAPID_PUBLIC_KEY"),
    envValue("VAPID_PRIVATE_KEY"),
  );
}

interface NotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  type: "laundry" | "announcement";
}

// Sends in bounded chunks; expired subscriptions are pruned.
// Returns the ids that were actually delivered to, so callers
// (laundry) can roll back their claim for the rest instead of
// losing the alert.
async function sendToRows(rows: PushRow[], notification: NotificationPayload): Promise<number[]> {
  setupWebPush();
  const expired: number[] = [];
  const delivered: number[] = [];
  const options = {
    TTL: PUSH.ttlSeconds[notification.type] ?? PUSH.ttlSeconds.announcement,
    urgency: PUSH.urgency[notification.type] ?? PUSH.urgency.announcement,
  };
  for (let start = 0; start < rows.length; start += PUSH.sendConcurrency) {
    const chunk = rows.slice(start, start + PUSH.sendConcurrency);
    const results = await Promise.allSettled(
      chunk.map(async (row) => {
        try {
          await webpush.sendNotification(
            row.subscription,
            JSON.stringify(notification),
            options as webpush.RequestOptions,
          );
          return row.id;
        } catch (error) {
          const statusCode = (error as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) expired.push(row.id);
          throw error;
        }
      }),
    );
    for (const result of results) {
      if (result.status === "fulfilled") delivered.push(result.value);
    }
  }
  if (expired.length) {
    try {
      await supabaseRest(`push_subscriptions?id=in.(${expired.join(",")})`, { method: "DELETE" });
    } catch (error) {
      console.error("Expired push subscription prune failed.", (error as Error).message);
    }
  }
  return delivered;
}

interface PushBody {
  action?: unknown;
  endpoint?: unknown;
  subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  laundryToken?: unknown;
  title?: unknown;
  message?: unknown;
  url?: unknown;
}

async function handler(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return respond(403, { error: "Use notifications from TheDayBoard." });
  }
  if (!envValue("SUPABASE_URL") || !envValue("SUPABASE_ANON_KEY") || !envValue("VAPID_SUBJECT")) {
    return respond(500, { error: "Server misconfigured" });
  }
  if (!databaseConfigured()) {
    return respond(503, { error: "Push notifications are not configured on the server." });
  }

  if (request.method === "GET") {
    const limited = tooMany(request, "status", rateLimits.status);
    if (limited) return limited;
    try {
      const pushEnabled = await enabled();
      return respond(200, {
        enabled: pushEnabled,
        available: pushConfigured(),
        publicKey: envValue("VAPID_PUBLIC_KEY") || null,
      });
    } catch (error) {
      console.error("Push status check failed.", (error as Error).message);
      return respond(503, { error: "Push notifications are temporarily unavailable." });
    }
  }
  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed." }, { Allow: "GET, POST" });
  }

  try {
    const user: AuthUser | null = await getUser(request);
    const rawBody = await request.text();
    if (rawBody.length > 16384) return respond(413, { error: "Request body too large." });
    let body: PushBody = {};
    if (rawBody) {
      try {
        const parsed: unknown = JSON.parse(rawBody);
        body = parsed && typeof parsed === "object" ? (parsed as PushBody) : {};
      } catch {
        return respond(400, { error: "The request body must be JSON." });
      }
    }
    const action = String(body.action || "");

    if (action === "subscribe" || action === "unsubscribe") {
      const limited = tooMany(request, action, rateLimits.subscribe);
      if (limited) return limited;
      // Endpoint alone is not a credential: mutations need a session
      // and are scoped to that user (legacy unowned rows may be
      // claimed/cleaned by their signed-in owner only).
      if (!user?.id) return respond(401, { error: "Sign in to manage notifications." });
      if (action === "unsubscribe") {
        const endpoint = String(body.endpoint || "");
        if (!validEndpoint({ endpoint })) {
          return respond(400, { error: "A valid subscription endpoint is required." });
        }
        await supabaseRest(
          `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&or=(user_id.eq.${user.id},user_id.is.null)`,
          { method: "DELETE" },
        );
        return respond(200, { ok: true });
      }
      if (!(await enabled())) {
        return respond(403, { error: "Push notifications are turned off by the site administrator." });
      }
      if (!pushConfigured()) {
        return respond(503, { error: "Push notifications are not configured on the server." });
      }
      const subscription = body.subscription;
      if (!validSubscription(subscription)) {
        return respond(400, { error: "The browser push subscription is invalid." });
      }
      const parsed = parseLaundryToken(body.laundryToken);
      if (!parsed) return respond(400, { error: "The laundry token is invalid." });
      const { token } = parsed;
      const alreadyReady = await laundryAlreadyReady(token);
      // Merge-duplicates upsert: only write fields we actually know.
      // Writing user_id/laundry_token as null here used to unlink
      // the account (killing message push) and wipe the watched
      // token whenever a re-subscribe happened signed-out or
      // token-less. Clearing a token is explicit via
      // update-laundry-token.
      await supabaseRest("push_subscriptions?on_conflict=endpoint", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          subscription: cleanSubscription(subscription),
          user_id: user.id,
          ...(token !== null
            ? {
                laundry_token: token,
                // Always reset the notified marker for a (re)watched
                // token: a stale marker from an earlier, higher
                // token otherwise suppresses the alert for this one
                // forever. If it is already ready, mark notified so
                // enabling alerts does not fire a stale "ready" push.
                last_laundry_notification_token: alreadyReady ? token : null,
              }
            : {}),
        }),
      });
      return respond(200, { ok: true });
    }

    if (action === "update-laundry-token") {
      const limited = tooMany(request, action, rateLimits.subscribe);
      if (limited) return limited;
      if (!user?.id) return respond(401, { error: "Sign in to manage notifications." });
      const endpoint = String(body.endpoint || "");
      if (!validEndpoint({ endpoint })) {
        return respond(400, { error: "A valid subscription endpoint is required." });
      }
      const parsed = parseLaundryToken(body.laundryToken);
      if (!parsed) return respond(400, { error: "The laundry token is invalid." });
      const { token } = parsed;
      const alreadyReady = await laundryAlreadyReady(token);
      const updated = await supabaseRest<PushRow[]>(
        `push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&or=(user_id.eq.${user.id},user_id.is.null)`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            laundry_token: token,
            last_laundry_notification_token: alreadyReady ? token : null,
            user_id: user.id,
          }),
        },
      );
      if (!updated?.length) {
        return respond(404, { error: "Enable alerts on this device before tracking a laundry token." });
      }
      return respond(200, { ok: true });
    }

    if (!(await enabled())) return respond(200, { ok: true, sent: 0, disabled: true });
    if (!pushConfigured()) {
      return respond(503, { error: "Push notifications are not configured on the server." });
    }
    if (action === "laundry") {
      const limited = tooMany(request, action, rateLimits.laundry);
      if (limited) return limited;
      if (!user?.id) return respond(401, { error: "Sign in to send laundry notifications." });
      if (!hasAnyRole(user, ["admin", "laundry_staff"])) {
        return respond(403, { error: "Laundry staff access is required." });
      }
      const currentRows = await supabaseRest<Array<{ ready_token: number }>>(
        "laundry_status?id=eq.1&select=ready_token",
      );
      const readyToken = Number(currentRows?.[0]?.ready_token);
      if (!Number.isInteger(readyToken) || readyToken < 0) {
        return respond(503, { error: "The laundry counter is unavailable." });
      }
      const rows = await supabaseRestAll<PushRow>(
        `push_subscriptions?laundry_token=not.is.null&laundry_token=lte.${readyToken}` +
          "&select=id,user_id,subscription,laundry_token,last_laundry_notification_token&order=id.asc",
      );
      const pending = rows.filter(
        (row) => Number(row.last_laundry_notification_token ?? -1) < Number(row.laundry_token),
      );
      // Claim each row atomically (only if still un-notified for
      // this token) so two staff updates cannot double-send, then
      // roll the claim back for any device the push did not reach
      // so the next update retries it. Previously the marker was
      // written first and a failed send lost the alert permanently.
      const claimed: PushRow[] = [];
      await Promise.all(
        pending.map(async (row) => {
          const updated = await supabaseRest<PushRow[]>(
            `push_subscriptions?id=eq.${row.id}` +
              `&or=(last_laundry_notification_token.is.null,last_laundry_notification_token.lt.${row.laundry_token})`,
            {
              method: "PATCH",
              headers: { Prefer: "return=representation" },
              body: JSON.stringify({ last_laundry_notification_token: row.laundry_token }),
            },
          );
          if (updated?.length) claimed.push(row);
        }),
      );
      const delivered = await sendToRows(claimed, {
        title: "Laundry ready for pickup",
        body: "Your laundry token is ready. Check the live counter on TheDayBoard.",
        url: ROUTES.laundry,
        tag: `laundry-ready-${readyToken}`,
        type: "laundry",
      });
      const deliveredIds = new Set(delivered);
      const failed = claimed.filter((row) => !deliveredIds.has(row.id));
      await Promise.all(
        failed.map((row) =>
          supabaseRest(`push_subscriptions?id=eq.${row.id}`, {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              last_laundry_notification_token: row.last_laundry_notification_token ?? null,
            }),
          }).catch(() => {}),
        ),
      );
      return respond(200, { ok: true, sent: delivered.length });
    }

    if (action === "broadcast") {
      const limited = tooMany(request, action, rateLimits.broadcast);
      if (limited) return limited;
      if (!user?.id) return respond(401, { error: "Sign in as an admin to send a site update." });
      if (!isAdmin(user)) return respond(403, { error: "Admin access is required." });
      const title = String(body.title || "")
        .trim()
        .slice(0, PUSH.maxTitleLength);
      const message = String(body.message || "")
        .trim()
        .slice(0, PUSH.maxBodyLength);
      let url = String(body.url || "/").slice(0, PUSH.maxUrlLength);
      if (!title || !message) return respond(400, { error: "A title and message are required." });
      try {
        const host = request.headers.get("host") || "";
        const parsed = new URL(url, `https://${host}`);
        if (parsed.host !== host || !/^https?:$/.test(parsed.protocol)) {
          throw new Error("Invalid URL");
        }
        url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch {
        return respond(400, { error: "Use a link on TheDayBoard." });
      }
      const rows = await supabaseRestAll<PushRow>(
        "push_subscriptions?select=id,user_id,subscription&order=id.asc",
      );
      const delivered = await sendToRows(rows, { title, body: message, url, type: "announcement" });
      return respond(200, { ok: true, sent: delivered.length });
    }

    return respond(400, { error: "Unknown push notification action." });
  } catch (error) {
    if (error instanceof AuthError && error.status === 401) {
      return respond(401, { error: "Sign in again to use notifications." });
    }
    if (error instanceof AuthError && error.status === 503) {
      return respond(503, { error: "Notifications are temporarily unavailable." });
    }
    console.error("Push notification request failed.", error);
    return respond(500, { error: "The notification could not be processed." });
  }
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
