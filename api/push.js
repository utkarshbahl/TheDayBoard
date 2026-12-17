const webpush = require("web-push");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://xlepegdbvdrtyvjzhgxm.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const PUSH_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@thedayboard.in";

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

async function getUser(req) {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  return response.json();
}

async function enabled() {
  const rows = await db("site_settings?key=eq.push_notifications_enabled&select=value");
  return rows?.[0]?.value !== "false";
}

function validEndpoint(subscription) {
  try {
    const url = new URL(subscription.endpoint);
    return url.protocol === "https:" && (
      url.hostname === "fcm.googleapis.com"
      || url.hostname.endsWith(".push.apple.com")
      || url.hostname === "push.services.mozilla.com"
      || url.hostname.endsWith(".push.services.mozilla.com")
      || url.hostname.endsWith(".notify.windows.com")
    );
  } catch { return false; }
}

function setupWebPush() {
  webpush.setVapidDetails(PUSH_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

async function sendToRows(rows, notification) {
  setupWebPush();
  const expired = [];
  const results = await Promise.allSettled(rows.map(async (row) => {
    try {
      await webpush.sendNotification(row.subscription, JSON.stringify(notification));
      return true;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) expired.push(row.id);
      throw error;
    }
  }));
  if (expired.length) await db(`push_subscriptions?id=in.(${expired.join(",")})`, { method: "DELETE" });
  return results.filter((result) => result.status === "fulfilled").length;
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
      return respond(res, 503, { error: error.message });
    }
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return respond(res, 405, { error: "Method not allowed." });
  }

  try {
    const user = await getUser(req);
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const action = String(body.action || "");

    if (action === "subscribe" || action === "unsubscribe") {
      if (action === "unsubscribe") {
        const endpoint = String(body.endpoint || "");
        if (!validEndpoint({ endpoint })) return respond(res, 400, { error: "A valid subscription endpoint is required." });
        await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE" });
        return respond(res, 200, { ok: true });
      }
      if (!(await enabled())) return respond(res, 403, { error: "Push notifications are turned off by the site administrator." });
      if (!pushConfigured()) return respond(res, 503, { error: "Push notifications are not configured on the server." });
      const subscription = body.subscription;
      if (!subscription || !validEndpoint(subscription) || !subscription.keys?.p256dh || !subscription.keys?.auth) {
        return respond(res, 400, { error: "The browser push subscription is invalid." });
      }
      const token = body.laundryToken === null || body.laundryToken === undefined || body.laundryToken === ""
        ? null
        : Number(body.laundryToken);
      if (token !== null && (!Number.isInteger(token) || token < 0)) return respond(res, 400, { error: "The laundry token is invalid." });
      const currentRows = token === null ? [] : await db("laundry_status?id=eq.1&select=ready_token");
      const alreadyReady = token !== null && Number(currentRows?.[0]?.ready_token) >= token;
      await db("push_subscriptions?on_conflict=endpoint", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          user_id: user?.id || null,
          endpoint: subscription.endpoint,
          subscription,
          laundry_token: token,
          ...(alreadyReady ? { last_laundry_notification_token: token } : {}),
        }),
      });
      return respond(res, 200, { ok: true });
    }

    if (action === "update-laundry-token") {
      const endpoint = String(body.endpoint || "");
      if (!validEndpoint({ endpoint })) return respond(res, 400, { error: "A valid subscription endpoint is required." });
      const token = body.laundryToken === null || body.laundryToken === undefined || body.laundryToken === ""
        ? null
        : Number(body.laundryToken);
      if (token !== null && (!Number.isInteger(token) || token < 0)) return respond(res, 400, { error: "The laundry token is invalid." });
      const currentRows = token === null ? [] : await db("laundry_status?id=eq.1&select=ready_token");
      const alreadyReady = token !== null && Number(currentRows?.[0]?.ready_token) >= token;
      await db(`push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ laundry_token: token, last_laundry_notification_token: alreadyReady ? token : null, ...(user?.id ? { user_id: user.id } : {}) }),
      });
      return respond(res, 200, { ok: true });
    }

    if (action === "list-subscriptions" || action === "reset-subscriptions") {
      if (!user?.id) return respond(res, 401, { error: "Sign in as an admin to manage push subscriptions." });
      if (user.app_metadata?.role !== "admin") return respond(res, 403, { error: "Admin access is required." });
      if (action === "reset-subscriptions") {
        const removed = await db("push_subscriptions?id=not.is.null", {
          method: "DELETE",
          headers: { Prefer: "return=representation" },
        });
        return respond(res, 200, { ok: true, removed: removed?.length || 0 });
      }
      const subscriptions = await db("push_subscriptions?select=id,user_id,created_at");
      const userIds = [...new Set(subscriptions.map((row) => row.user_id).filter(Boolean))];
      const profiles = userIds.length
        ? await db(`user_profiles?id=in.(${encodeURIComponent(userIds.join(","))})&select=id,email,display_name,username`)
        : [];
      const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
      const people = new Map();
      for (const subscription of subscriptions) {
        const key = subscription.user_id || "anonymous-devices";
        const person = people.get(key) || {
          userId: subscription.user_id,
          name: "Unlinked device",
          email: "",
          username: "",
          devices: 0,
          lastSubscribedAt: subscription.created_at,
        };
        const profile = subscription.user_id && profileById.get(subscription.user_id);
        if (profile) {
          person.name = profile.display_name || profile.username || profile.email || "Signed-in user";
          person.email = profile.email || "";
          person.username = profile.username || "";
        }
        person.devices += 1;
        if (subscription.created_at > person.lastSubscribedAt) person.lastSubscribedAt = subscription.created_at;
        people.set(key, person);
      }
      return respond(res, 200, { ok: true, totalDevices: subscriptions.length, people: [...people.values()] });
    }

    if (!(await enabled())) return respond(res, 200, { ok: true, sent: 0, disabled: true });
    if (!pushConfigured()) return respond(res, 503, { error: "Push notifications are not configured on the server." });
    if (action === "message") {
      if (!user?.id) return respond(res, 401, { error: "Sign in to receive message notifications." });
      const messageId = Number(body.messageId);
      if (!Number.isSafeInteger(messageId) || messageId < 1) return respond(res, 400, { error: "A valid message is required." });
      const messages = await db(`direct_messages?id=eq.${messageId}&sender_id=eq.${user.id}&select=id,conversation_id,sender_id,body,deleted_at`);
      if (!messages?.length) return respond(res, 404, { error: "Message not found." });
      const profiles = await db(`user_profiles?id=eq.${user.id}&select=display_name,username,email`);
      const sender = profiles?.[0];
      const senderName = String(sender?.display_name || sender?.username || sender?.email?.split("@")[0] || "Someone").slice(0, 60);
      const conversations = await db(`direct_conversations?id=eq.${messages[0].conversation_id}&select=user_one,user_two`);
      const conversation = conversations?.[0];
      if (!conversation || ![conversation.user_one, conversation.user_two].includes(user.id)) return respond(res, 403, { error: "You cannot notify this conversation." });
      const recipient = conversation.user_one === user.id ? conversation.user_two : conversation.user_one;
      const rows = await subscriptionsForUsers([recipient]);
      const sent = await sendToRows(rows, {
        title: `New message from ${senderName}`,
        body: messages[0].deleted_at ? "You have a new message." : String(messages[0].body || "You have a new message.").slice(0, 200),
        url: `people.html?c=${encodeURIComponent(conversation.id)}`,
        tag: `message-${messages[0].id}`,
        type: "message",
      });
      return respond(res, 200, { ok: true, sent });
    }

    if (action === "laundry") {
      if (!user?.id) return respond(res, 401, { error: "Sign in to send laundry notifications." });
      if (!["admin", "laundry_staff"].includes(user.app_metadata?.role)) return respond(res, 403, { error: "Laundry staff access is required." });
      const currentRows = await db("laundry_status?id=eq.1&select=ready_token");
      const readyToken = Number(currentRows?.[0]?.ready_token);
      if (!Number.isInteger(readyToken) || readyToken < 0) return respond(res, 503, { error: "The laundry counter is unavailable." });
      const rows = await db(`push_subscriptions?laundry_token=not.is.null&laundry_token=lte.${readyToken}&select=id,user_id,subscription,laundry_token,last_laundry_notification_token`);
      const pending = rows.filter((row) => Number(row.last_laundry_notification_token ?? -1) < Number(row.laundry_token));
      for (const row of pending) {
        await db(`push_subscriptions?id=eq.${row.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_laundry_notification_token: row.laundry_token }) });
      }
      const sent = await sendToRows(pending, {
        title: "Laundry ready for pickup",
        body: "Your laundry token is ready. Check the live counter on TheDayBoard.",
        url: "laundry.html",
        tag: `laundry-ready-${readyToken}`,
        type: "laundry",
      });
      return respond(res, 200, { ok: true, sent });
    }

    if (action === "broadcast") {
      if (!user?.id) return respond(res, 401, { error: "Sign in as an admin to send a site update." });
      if (user.app_metadata?.role !== "admin") return respond(res, 403, { error: "Admin access is required." });
      const title = String(body.title || "").trim().slice(0, 80);
      const message = String(body.message || "").trim().slice(0, 200);
      let url = String(body.url || "/");
      if (!title || !message) return respond(res, 400, { error: "A title and message are required." });
      try {
        const parsed = new URL(url, `https://${req.headers.host}`);
        if (parsed.host !== req.headers.host || !/^https?:$/.test(parsed.protocol)) throw new Error("Invalid URL");
        url = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch { return respond(res, 400, { error: "Use a link on TheDayBoard." }); }
      const rows = await db("push_subscriptions?select=id,user_id,subscription");
      const sent = await sendToRows(rows, { title, body: message, url, type: "announcement" });
      return respond(res, 200, { ok: true, sent });
    }

    return respond(res, 400, { error: "Unknown push notification action." });
  } catch (error) {
    console.error("Push notification request failed.", error);
    return respond(res, 500, { error: "The notification could not be processed." });
  }
};
