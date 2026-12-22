import { PRESENCE, RPCS, TABLES } from "./config.js";

// Sitewide online/offline presence: a light heartbeat row per signed-in
// user, mounted on every section (nav.js, plus Admin/Staff which have no
// nav module). The server stamps last_seen_at (touch_user_presence RPC),
// so a device clock that is off can never make an online user look
// offline. Online = heartbeat inside the central window.
let heartbeatTimer = null;
let heartbeatUserId = null;
let heartbeatSupabase = null;

const beat = () => {
  if (!heartbeatSupabase || !heartbeatUserId) return;
  // Beat even when this tab is hidden: the user may be on another section
  // in another tab, and an open tab still means they are on the site.
  // Background timers are throttled by the browser, which the online
  // window is sized to absorb; a closed tab simply stops beating.
  void heartbeatSupabase.rpc(RPCS.touchUserPresence).then(({ error }) => {
    if (error) console.error("Presence heartbeat failed.", error);
  }, () => {});
};

export function startPresenceHeartbeat(supabase, session) {
  const userId = session?.user?.id;
  if (!userId) return;
  if (heartbeatUserId === userId && heartbeatTimer) { beat(); return; }
  stopPresenceHeartbeat();
  heartbeatUserId = userId;
  heartbeatSupabase = supabase;
  beat();
  heartbeatTimer = window.setInterval(beat, PRESENCE.heartbeatMs);
  document.addEventListener("visibilitychange", beat);
  window.addEventListener("focus", beat);
  window.addEventListener("pageshow", beat);
  window.addEventListener("online", beat);
}

export function stopPresenceHeartbeat() {
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  heartbeatUserId = null;
  heartbeatSupabase = null;
  document.removeEventListener("visibilitychange", beat);
  window.removeEventListener("focus", beat);
  window.removeEventListener("pageshow", beat);
  window.removeEventListener("online", beat);
}

export const isOnlineAt = (lastSeenAt) =>
  Boolean(lastSeenAt) && Date.now() - new Date(lastSeenAt).getTime() < PRESENCE.onlineWindowMs;

export async function fetchPresence(supabase, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabase
    .from(TABLES.userPresence)
    .select("user_id,last_seen_at")
    .in("user_id", ids);
  if (error) { console.error("Presence lookup failed.", error); return null; }
  return new Map((data || []).map((row) => [row.user_id, row.last_seen_at]));
}
