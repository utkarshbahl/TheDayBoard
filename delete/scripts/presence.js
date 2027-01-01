import { PRESENCE, RPCS, TABLES, siteConfig } from "./config.js";
let cfg = null; void siteConfig().then((v) => { cfg = v; }).catch(() => {});

// Sitewide online/offline presence, mounted on every section (nav.js,
// plus Admin/Staff which have no nav module).
//
// Each open page gets its own presence session. The server stamps
// last_seen_at (touch_user_presence RPC), so a device clock that is off
// can never make an online user look offline. Closing the tab/app sends
// an explicit leave for that page's session on pagehide; the user only
// goes offline when no other tab/device session is still beating, so
// closing one tab never hides someone who is still on the site elsewhere.
// A short central grace absorbs full-page navigation (old page leaves,
// new page beats) without an offline flicker. If a leave never arrives
// (crash, killed app, lost network), the heartbeat window expires them.
let heartbeatTimer = null;
let heartbeatUserId = null;
let heartbeatSupabase = null;
let heartbeatSessionId = null;
let heartbeatAccessToken = null;
let leaveSent = false;

const newSessionId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const beat = () => {
  if (!heartbeatSupabase || !heartbeatUserId || !heartbeatSessionId) return;
  leaveSent = false;
  // Beat even when this tab is hidden: an open tab/app still means the
  // user is on the site. Background timers are throttled by the browser,
  // which the online window is sized to absorb; a closed tab sends the
  // pagehide leave below and simply stops beating.
  void heartbeatSupabase
    .rpc(RPCS.touchUserPresence, { p_session_id: heartbeatSessionId })
    .then(({ error }) => {
      if (error) console.error("Presence heartbeat failed.", error);
    }, () => {});
};

// Explicit offline signal for this page's session. fetch keepalive is
// the reliable way to land a request while the page/app is closing;
// sendBeacon cannot carry the Authorization header Supabase needs.
const leave = () => {
  if (leaveSent || !heartbeatUserId || !heartbeatSessionId || !heartbeatAccessToken) return;
  leaveSent = true;
  try {
    if (!cfg) return;
    void fetch(`${cfg.supabaseUrl}/rest/v1/rpc/${RPCS.leaveUserPresence}`, {
      method: "POST",
      keepalive: true,
      headers: {
        apikey: cfg.supabaseAnonKey,
        Authorization: `Bearer ${heartbeatAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_session_id: heartbeatSessionId }),
    }).catch(() => {});
  } catch { /* expiry is the fallback */ }
};

const onPageHide = (event) => {
  // A persisted pagehide means the page entered the back/forward cache
  // and may be restored as-is; pageshow beats again. Only a real unload
  // (tab/app close or navigation away) sends the leave.
  if (!event.persisted) leave();
};

export function startPresenceHeartbeat(supabase, session) {
  const userId = session?.user?.id;
  if (!userId) return;
  if (heartbeatUserId === userId && heartbeatTimer) {
    heartbeatSupabase = supabase;
    heartbeatAccessToken = session.access_token || heartbeatAccessToken;
    beat();
    return;
  }
  stopPresenceHeartbeat();
  heartbeatUserId = userId;
  heartbeatSupabase = supabase;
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

export function stopPresenceHeartbeat() {
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  heartbeatUserId = null;
  heartbeatSupabase = null;
  heartbeatSessionId = null;
  heartbeatAccessToken = null;
  leaveSent = false;
  document.removeEventListener("visibilitychange", beat);
  window.removeEventListener("focus", beat);
  window.removeEventListener("pageshow", beat);
  window.removeEventListener("online", beat);
  window.removeEventListener("pagehide", onPageHide);
}

// A presence row is online while its heartbeat is inside the central
// window and no explicit leave has landed. A leave inside the grace
// window still reads online so in-site navigation (leave, then the next
// page beats) never flickers; the expiry tick flips it right after.
export function isPresenceOnline(presence, now = Date.now()) {
  if (!presence) return false;
  const row = typeof presence === "string" ? { last_seen_at: presence } : presence;
  const lastSeen = new Date(row.last_seen_at || 0).getTime();
  if (!lastSeen || now - lastSeen >= PRESENCE.onlineWindowMs) return false;
  if (row.is_online === false) {
    const offlineAt = new Date(row.offline_at || 0).getTime();
    return Boolean(offlineAt) && now - offlineAt < PRESENCE.leaveGraceMs;
  }
  return true;
}

export const isOnlineAt = (lastSeenAt) => isPresenceOnline(lastSeenAt);

export async function fetchPresence(supabase, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabase
    .from(TABLES.userPresence)
    .select("user_id,last_seen_at,is_online,offline_at")
    .in("user_id", ids);
  if (error) { console.error("Presence lookup failed.", error); return null; }
  return new Map((data || []).map((row) => [row.user_id, row]));
}

// Realtime presence rows: callers get each changed row the moment a
// heartbeat or leave lands, instead of waiting for the next poll.
export function subscribePresence(supabase, channelName, onRow) {
  return supabase
    .channel(channelName)
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.userPresence }, ({ new: row }) => {
      if (row?.user_id) onRow(row);
    })
    .subscribe((channelStatus) => {
      if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
        console.error(`Presence live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
      }
    });
}
