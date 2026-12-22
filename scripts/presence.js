import { PRESENCE, TABLES } from "./config.js";

// Sitewide online/offline presence: a light heartbeat row per signed-in
// user (nav.js mounts it on every page). Online = heartbeat inside the
// central window; anything older (or no row) is offline.
let heartbeatTimer = null;
let heartbeatUserId = null;

export function startPresenceHeartbeat(supabase, session) {
  const userId = session?.user?.id;
  if (!userId || heartbeatUserId === userId) return;
  stopPresenceHeartbeat();
  heartbeatUserId = userId;
  const beat = () => {
    if (document.visibilityState !== "visible") return;
    void supabase.from(TABLES.userPresence)
      .upsert({ user_id: userId, last_seen_at: new Date().toISOString() }, { onConflict: "user_id" })
      .then(() => {}, () => {});
  };
  beat();
  heartbeatTimer = window.setInterval(beat, PRESENCE.heartbeatMs);
  document.addEventListener("visibilitychange", beat);
}

export function stopPresenceHeartbeat() {
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  heartbeatUserId = null;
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
  if (error) return new Map();
  return new Map((data || []).map((row) => [row.user_id, row.last_seen_at]));
}
