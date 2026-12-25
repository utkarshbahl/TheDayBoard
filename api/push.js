const webpush = require("web-push");

// Central push config (server side; client mirror is PUSH in
// scripts/config.js). One global opt-in per device covers laundry
// readiness, direct messages and admin broadcasts, gated by the
// push_notifications_enabled site setting (Admin > Settings > Push).
// Admin list/reset of subscriptions live in Supabase RPCs
// (admin_list/reset_push_subscriptions) so they work on any host;
// only sending, which needs the VAPID key, lives here.
// There is deliberately no mess/meal push here: meal reminders need a
// per-device opt-in plus a scheduler that fires at each meal time
// (Vercel Hobby cron is daily-only), so a "mess" action would be dead
// code until both exist.
const PUSH = {
  settingKey: "push_notifications_enabled",
  maxLaundryToken: 999999,
  maxEndpointLength: 2048,
  maxKeyLength: 512,
  maxTitleLength: 80,
  maxBodyLength: 200,
  maxUrlLength: 300,
  // PostgREST caps a response at 1000 rows; page through larger sets
  // instead of silently notifying only the first page.
  pageSize: 1000,
  sendConcurrency: 50,
  // A message push is only sent for a just-sent message. The client
  // calls immediately after sending; anything older is a replay.
  messageFreshMs: 10 * 60 * 1000,
  // Delivery windows: a laundry/message alert delivered days later
  // (web-push default TTL is 4 weeks) is worse than none.
  ttlSeconds: { laundry: 12 * 60 * 60, message: 24 * 60 * 60, announcement: 24 * 60 * 60 },
  urgency: { laundry: "high", message: "high", announcement: "normal" },
  endpointHosts: [
    "fcm.googleapis.com",
    "push.apple.com",
    "push.services.mozilla.com",
  ],
  endpointHostSuffixes: [
    ".push.apple.com",
    ".push.services.mozilla.com",
    ".notify.windows.com",
  ],
};

const SUPABASE_URL = process.env.SUPABASE_URL || "https://xlepegdbvdrtyvjzhgxm.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const PUSH_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@thedayboard.me";

function respond(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== req.headers.host) return false; } catch { return false; }
  }
  const site = req.headers["sec-fetch-site"];
  return !site || site === "same-origin" || site === "none";
}

function databaseConfigured() {
  return Boolean(SUPABASE_SERVICE_ROLE_KEY);
}

function pushConfigured() {
  return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
}

async function db(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    signal: AbortSignal.timeout(10000),
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!response.ok) throw new Error(data?.message || `Supabase request failed (${response.status}).`);
  return data;
}

// Fetch every row of a query, paging past the PostgREST row cap.
// `path` must carry a stable order for paging to be exact.
async function dbAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += PUSH.pageSize) {
    const page = await db(path, {
      headers: { Range: `${offset}-${offset + PUSH.pageSize - 1}`, "Range-Unit": "items" },
    });
    if (!Array.isArray(page) || !page.length) break;
    rows.push(...page);
    if (page.length < PUSH.pageSize) break;
  }
  return rows;
}

async function getUser(req) {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403) {
    const error = new Error("Invalid session."); error.status = 401; throw error;
  }
  if (!response.ok) {
    const error = new Error("Auth unavailable."); error.status = 503; throw error;
  }
  return response.json();
}

async function enabled() {
  const rows = await db(`site_settings?key=eq.${PUSH.settingKey}&select=value`);
  return rows?.[0]?.value !== "false";
}

function validEndpoint(subscription) {
  const endpoint = subscription?.endpoint;
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > PUSH.maxEndpointLength) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && (
      PUSH.endpointHosts.includes(url.hostname)
      || PUSH.endpointHostSuffixes.some((suffix) => url.hostname.endsWith(suffix))
    );
  } catch { return false; }
}

function keyBytes(value) {
  if (typeof value !== "string" || !value || value.length > PUSH.maxKeyLength) return -1;
  try { return Buffer.from(value, "base64url").length; } catch { return -1; }
}

function validSubscription(subscription) {
  // Exact Web Push key sizes: p256dh is a 65-byte uncompressed point,
  // auth is a 16-byte secret. Anything else can never deliver.
  return validEndpoint(subscription)
    && keyBytes(subscription.keys?.p256dh) === 65
    && keyBytes(subscription.keys?.auth) === 16;
}

function cleanSubscription(subscription) {
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
  };
}

// Best-effort per-instance abuse brake for the anonymous endpoints.
const rateBuckets = new Map();
function rateLimited(req, action, limit) {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const key = `${action}:${ip}`;
  const now = Date.now();
  const bucket = (rateBuckets.get(key) ?? []).filter((t) => now - t < 60000);
  bucket.push(now);
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, times] of rateBuckets) {
      if (!times.some((t) => now - t < 60000)) rateBuckets.delete(bucketKey);
    }
  }
  return bucket.length > limit;
}

// Returns { token } with token null for "not provided", or null overall
// when the provided value is not a plausible laundry token.
function parseLaundryToken(value) {
  if (value === null || value === undefined || value === "") return { token: null };
  const token = Number(value);
  if (!Number.isInteger(token) || token < 0 || token > PUSH.maxLaundryToken) return null;
  return { token };
}

async function laundryAlreadyReady(token) {
  if (token === null) return false;
  const rows = await db("laundry_status?id=eq.1&select=ready_token");
  return Number(rows?.[0]?.ready_token) >= token;
}

function setupWebPush() {
  webpush.setVapidDetails(PUSH_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

// Sends in bounded chunks; expired subscriptions are pruned. Returns
// the ids that were actually delivered to, so callers (laundry) can
// roll back their claim for the rest instead of losing the alert.
async function sendToRows(rows, notification) {
  setupWebPush();
  const expired = [];
  const delivered = [];
  const options = {
    TTL: PUSH.ttlSeconds[notification.type] ?? PUSH.ttlSeconds.announcement,
    urgency: PUSH.urgency[notification.type] ?? PUSH.urgency.announcement,
  };
  for (let start = 0; start < rows.length; start += PUSH.sendConcurrency) {
    const chunk = rows.slice(start, start + PUSH.sendConcurrency);
    const results = await Promise.allSettled(chunk.map(async (row) => {
      try {
        await webpush.sendNotification(row.subscription, JSON.stringify(notification), options);
        return row.id;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) expired.push(row.id);
        throw error;
      }
    }));
    for (const result of results) {
      if (result.status === "fulfilled") delivered.push(result.value);
    }
  }
  if (expired.length) {
    try { await db(`push_subscriptions?id=in.(${expired.join(",")})`, { method: "DELETE" }); }
    catch (error) { console.error("Expired push subscription prune failed.", error.message); }
  }
  return delivered;
}

async function subscriptionsForUsers(userIds) {
  if (!userIds.length) return [];
  const filter = userIds.map((id) => `"${id}"`).join(",");
  return db(`push_subscriptions?user_id=in.(${encodeURIComponent(filter)})&select=id,user_id,endpoint,subscription,laundry_token,last_laundry_notification_token`);
}

module.exports = async function push(req, res) {
  if (!sameOrigin(req)) return respond(res, 403, { error: "Use notifications from TheDayBoard." });
  if (!databaseConfigured()) return respond(res, 503, { error: "Push notifications are not configured on the server." });

  if (req.method === "GET") {
    try {
      const pushEnabled = await enabled();
      return respond(res, 200, { enabled: pushEnabled, available: pushConfigured(), publicKey: VAPID_PUBLIC_KEY || null });
    } catch (error) {
      console.error("Push status check failed.", error.message);
      return respond(res, 503, { error: "Push notifications are temporarily unavailable." });
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return respond(res, 405, { error: "Method not allowed." });
  }

  try {
    const user = await getUser(req);
    let body = req.body || {};
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { return respond(res, 400, { error: "The request body must be JSON." }); }
    }
    const action = String(body.action || "");

    if (action === "subscribe" || action === "unsubscribe") {
      if (rateLimited(req, action, 30)) return respond(res, 429, { error: "Too many requests. Wait a minute and try again." });
      if (action === "unsubscribe") {
        const endpoint = String(body.endpoint || "");
        if (!validEndpoint({ endpoint })) return respond(res, 400, { error: "A valid subscription endpoint is required." });
        await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE" });
        return respond(res, 200, { ok: true });
      }
      if (!(await enabled())) return respond(res, 403, { error: "Push notifications are turned off by the site administrator." });
      if (!pushConfigured()) return respond(res, 503, { error: "Push notifications are not configured on the server." });
      const subscription = body.subscription;
      if (!validSubscription(subscription)) {
        return respond(res, 400, { error: "The browser push subscription is invalid." });
      }
      const parsed = parseLaundryToken(body.laundryToken);
      if (!parsed) return respond(res, 400, { error: "The laundry token is invalid." });
      const { token } = parsed;
      const alreadyReady = await laundryAlreadyReady(token);
      // Merge-duplicates upsert: only write fields we actually know.
      // Writing user_id/laundry_token as null here used to unlink the
      // account (killing message push) and wipe the watched token
      // whenever a re-subscribe happened signed-out or token-less.
      // Clearing a token is explicit via update-laundry-token.
      await db("push_subscriptions?on_conflict=endpoint", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          subscription: cleanSubscription(subscription),
          ...(user?.id ? { user_id: user.id } : {}),
          ...(token !== null
            ? {
                laundry_token: token,
                // Always reset the notified marker for a (re)watched
                // token: a stale marker from an earlier, higher token
                // otherwise suppresses the alert for this one forever.
                // If it is already ready, mark notified so enabling
                // alerts does not fire a stale "ready" push.
                last_laundry_notification_token: alreadyReady ? token : null,
              }
            : {}),
        }),
      });
      return respond(res, 200, { ok: true });
    }

    if (action === "update-laundry-token") {
      if (rateLimited(req, action, 30)) return respond(res, 429, { error: "Too many requests. Wait a minute and try again." });
      const endpoint = String(body.endpoint || "");
      if (!validEndpoint({ endpoint })) return respond(res, 400, { error: "A valid subscription endpoint is required." });
      const parsed = parseLaundryToken(body.laundryToken);
      if (!parsed) return respond(res, 400, { error: "The laundry token is invalid." });
      const { token } = parsed;
      const alreadyReady = await laundryAlreadyReady(token);
      const updated = await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          laundry_token: token,
          last_laundry_notification_token: alreadyReady ? token : null,
          ...(user?.id ? { user_id: user.id } : {}),
        }),
      });
      if (!updated?.length) {
        return respond(res, 404, { error: "Enable alerts on this device before tracking a laundry token." });
      }
      return respond(res, 200, { ok: true });
    }

    if (!(await enabled())) return respond(res, 200, { ok: true, sent: 0, disabled: true });
    if (!pushConfigured()) return respond(res, 503, { error: "Push notifications are not configured on the server." });
    if (action === "message") {
      if (!user?.id) return respond(res, 401, { error: "Sign in to receive message notifications." });
      const messageId = Number(body.messageId);
      if (!Number.isSafeInteger(messageId) || messageId < 1) return respond(res, 400, { error: "A valid message is required." });
      const messages = await db(`direct_messages?id=eq.${messageId}&sender_id=eq.${user.id}&select=id,conversation_id,sender_id,body,deleted_at,created_at`);
      if (!messages?.length) return respond(res, 404, { error: "Message not found." });
      const message = messages[0];
      if (message.deleted_at) return respond(res, 200, { ok: true, sent: 0, deleted: true });
      if (Date.now() - Date.parse(message.created_at) > PUSH.messageFreshMs) {
        return respond(res, 200, { ok: true, sent: 0, stale: true });
      }
      const profiles = await db(`user_profiles?id=eq.${user.id}&select=display_name,username,email`);
      const sender = profiles?.[0];
      const senderName = String(sender?.display_name || sender?.username || sender?.email?.split("@")[0] || "Someone").slice(0, 60);
      const conversations = await db(`direct_conversations?id=eq.${message.conversation_id}&select=id,user_one,user_two,kind,group_name`);
      const conversation = conversations?.[0];
      let recipients = [];
      if (conversation?.kind === "group") {
        const members = await db(`conversation_members?conversation_id=eq.${conversation.id}&select=user_id`);
        const memberIds = (members || []).map((member) => member.user_id);
        if (!memberIds.includes(user.id)) return respond(res, 403, { error: "You cannot notify this conversation." });
        recipients = memberIds.filter((memberId) => memberId !== user.id);
      } else {
        if (!conversation || ![conversation.user_one, conversation.user_two].includes(user.id)) return respond(res, 403, { error: "You cannot notify this conversation." });
        recipients = [conversation.user_one === user.id ? conversation.user_two : conversation.user_one];
      }
      const prefs = await db(`direct_conversation_preferences?conversation_id=eq.${conversation.id}&select=user_id,is_muted,muted_until,is_archived`);
      // A timed mute (muted_until) stops silencing once it passes;
      // no muted_until is a forever mute, including older mutes.
      const silenced = new Set((prefs || []).filter((pref) => pref.is_archived
        || (pref.is_muted && (!pref.muted_until || Date.parse(pref.muted_until) > Date.now())))
        .map((pref) => pref.user_id));
      recipients = recipients.filter((recipient) => !silenced.has(recipient));
      if (!recipients.length) return respond(res, 200, { ok: true, sent: 0, muted: true });
      // One-time claim: replaying this action must not re-push.
      const claimed = await db(`direct_messages?id=eq.${message.id}&push_claimed_at=is.null`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ push_claimed_at: new Date().toISOString() }),
      });
      if (!claimed?.length) return respond(res, 200, { ok: true, sent: 0, duplicate: true });
      const rows = await subscriptionsForUsers(recipients);
      const isGroupMessage = conversation.kind === "group";
      const senderHandle = sender?.username ? `@${sender.username}` : senderName;
      const delivered = await sendToRows(rows, {
        title: isGroupMessage ? String(conversation.group_name || "Group chat").slice(0, 60) : senderName,
        body: String(message.body && message.body !== "Message deleted"
          ? (isGroupMessage ? `${senderHandle}: ${message.body}` : message.body)
          : "You have a new message.").slice(0, PUSH.maxBodyLength),
        url: `/people?c=${encodeURIComponent(conversation.id)}`,
        tag: `message-${message.id}`,
        type: "message",
      });
      return respond(res, 200, { ok: true, sent: delivered.length });
    }

    if (action === "laundry") {
      if (!user?.id) return respond(res, 401, { error: "Sign in to send laundry notifications." });
      if (!["admin", "laundry_staff"].includes(user.app_metadata?.role)) return respond(res, 403, { error: "Laundry staff access is required." });
      const currentRows = await db("laundry_status?id=eq.1&select=ready_token");
      const readyToken = Number(currentRows?.[0]?.ready_token);
      if (!Number.isInteger(readyToken) || readyToken < 0) return respond(res, 503, { error: "The laundry counter is unavailable." });
      const rows = await dbAll(
        `push_subscriptions?laundry_token=not.is.null&laundry_token=lte.${readyToken}`
        + "&select=id,user_id,subscription,laundry_token,last_laundry_notification_token&order=id.asc",
      );
      const pending = rows.filter((row) => Number(row.last_laundry_notification_token ?? -1) < Number(row.laundry_token));
      // Claim each row atomically (only if still un-notified for this
      // token) so two staff updates cannot double-send, then roll the
      // claim back for any device the push did not reach so the next
      // update retries it. Previously the marker was written first and
      // a failed send lost the alert permanently.
      const claimed = [];
      await Promise.all(pending.map(async (row) => {
        const updated = await db(
          `push_subscriptions?id=eq.${row.id}`
          + `&or=(last_laundry_notification_token.is.null,last_laundry_notification_token.lt.${row.laundry_token})`,
          {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({ last_laundry_notification_token: row.laundry_token }),
          },
        );
        if (updated?.length) claimed.push(row);
      }));
      const delivered = await sendToRows(claimed, {
        title: "Laundry ready for pickup",
        body: "Your laundry token is ready. Check the live counter on TheDayBoard.",
        url: "/laundry",
        tag: `laundry-ready-${readyToken}`,
        type: "laundry",
      });
      const deliveredIds = new Set(delivered);
      const failed = claimed.filter((row) => !deliveredIds.has(row.id));
      await Promise.all(failed.map((row) => db(`push_subscriptions?id=eq.${row.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ last_laundry_notification_token: row.last_laundry_notification_token ?? null }),
      }).catch(() => {})));
      return respond(res, 200, { ok: true, sent: delivered.length });
    }

    if (action === "broadcast") {
      if (!user?.id) return respond(res, 401, { error: "Sign in as an admin to send a site update." });
      if (user.app_metadata?.role !== "admin") return respond(res, 403, { error: "Admin access is required." });
      const title = String(body.title || "").trim().slice(0, PUSH.maxTitleLength);
      const message = String(body.message || "").trim().slice(0, PUSH.maxBodyLength);
      let url = String(body.url || "/").slice(0, PUSH.maxUrlLength);
      if (!title || !message) return respond(res, 400, { error: "A title and message are required." });
      try {
        const parsed = new URL(url, `https://${req.headers.host}`);
        if (parsed.host !== req.headers.host || !/^https?:$/.test(parsed.protocol)) throw new Error("Invalid URL");
        url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch { return respond(res, 400, { error: "Use a link on TheDayBoard." }); }
      const rows = await dbAll("push_subscriptions?select=id,user_id,subscription&order=id.asc");
      const delivered = await sendToRows(rows, { title, body: message, url, type: "announcement" });
      return respond(res, 200, { ok: true, sent: delivered.length });
    }

    return respond(res, 400, { error: "Unknown push notification action." });
  } catch (error) {
    if (error.status === 401) return respond(res, 401, { error: "Sign in again to use notifications." });
    if (error.status === 503) return respond(res, 503, { error: "Notifications are temporarily unavailable." });
    console.error("Push notification request failed.", error);
    return respond(res, 500, { error: "The notification could not be processed." });
  }
};
