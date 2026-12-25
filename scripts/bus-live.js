// Bus Live Share: a rider opts in to share their live location so
// others can see where the bus is. Location exists only while sharing
// (one row per rider, deleted on stop, auto-expires) — no history.
import { TABLES, BUS_LIVE, EXTERNAL_URLS, WEATHER } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261225-splitgroups401";
import { identityLabel } from "./profile-utils.js?v=20261225-splitgroups401";

const root = document.getElementById("busLiveShare");
if (root) { wireDropdown(); void init(); }

// Same collapsible pattern as "See full bus schedule": a pill toggle
// that shows/hides the section and swaps its label.
function wireDropdown() {
  const toggle = document.getElementById("busLiveToggle");
  const label = toggle?.querySelector("[data-bus-live-toggle-label]");
  if (!toggle || !label) return;
  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    root.hidden = expanded;
    label.textContent = expanded ? "See bus live share" : "Hide bus live share";
  });
}

async function init() {
  root.innerHTML = `
    <div class="bus-live-head">
      <div>
        <p class="next-bus-kicker">BUS LIVE SHARE</p>
        <h2>Where is the bus right now?</h2>
        <p class="next-bus-detail">On the bus? Share your location so others can see it live. Only while you share — nothing is stored after.</p>
      </div>
      <span class="bus-live-count" data-live-count>No riders sharing</span>
    </div>
    <div class="bus-live-controls">
      <label class="bus-live-route">Route
        <select data-live-route>${BUS_LIVE.routes.map((r) => `<option>${r}</option>`).join("")}</select>
      </label>
      <button type="button" class="bus-live-share" data-live-toggle>Share my bus location</button>
    </div>
    <p class="bus-live-status" data-live-status aria-live="polite"></p>
    <div class="bus-live-map map-frame"><iframe title="Live bus location map" loading="lazy" referrerpolicy="no-referrer-when-downgrade" data-live-map></iframe></div>
    <ul class="bus-live-list" data-live-list></ul>`;

  const els = {
    count: root.querySelector("[data-live-count]"),
    route: root.querySelector("[data-live-route]"),
    toggle: root.querySelector("[data-live-toggle]"),
    status: root.querySelector("[data-live-status]"),
    map: root.querySelector("[data-live-map]"),
    list: root.querySelector("[data-live-list]"),
  };
  const setMap = (lat, lng) => {
    const src = `${EXTERNAL_URLS.googleMapsEmbed}${lat},${lng}&z=${BUS_LIVE.mapZoom}&output=embed`;
    if (els.map.dataset.src !== src) { els.map.dataset.src = src; els.map.src = src; }
  };
  setMap(WEATHER.latitude, WEATHER.longitude);

  let supabase;
  try { ({ supabase } = await import("./supabase.js")); }
  catch { els.status.textContent = "Live share could not load. Check your connection."; return; }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) { els.status.textContent = "Live locations unavailable right now."; els.toggle.disabled = true; return; }

  const ensuredProfile = await ensureUsername({ supabase, user });
  const { data: profile } = await supabase.from(TABLES.userProfiles)
    .select("username").eq("id", user.id).maybeSingle();
  // Rider labels show @username, not the display name.
  const identityHandle = identityLabel({ username: profile?.username ?? ensuredProfile?.username }, "Rider");

  let watchId = null, expiresAt = 0, lastSent = 0, mapAnchor = null, shareGen = 0, sendChain = Promise.resolve();

  let refreshInFlight = null;
  function refresh() {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = refreshNow().finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  }
  async function refreshNow() {
    const { data, error } = await supabase.from(TABLES.busLiveShares)
      .select("user_id, display_name, route, latitude, longitude, updated_at, expires_at")
      .gt("expires_at", new Date().toISOString())
      .order("updated_at", { ascending: false });
    if (error) { els.status.textContent = "Live locations could not load right now."; return; }
    const rows = data ?? [];
    const now = Date.now();
    els.count.textContent = rows.length ? `${rows.length} rider${rows.length > 1 ? "s" : ""} sharing` : "No riders sharing";
    els.list.innerHTML = rows.map((row) => {
      const ageMs = now - new Date(row.updated_at).getTime();
      const stale = ageMs > BUS_LIVE.staleMs;
      const ago = ageMs < 60000 ? "just now" : `${Math.round(ageMs / 60000)} min ago`;
      const mine = row.user_id === user.id;
      return `<li class="bus-live-rider${stale ? " is-stale" : ""}">
        <span class="bus-live-dot" aria-hidden="true"></span>
        <span class="bus-live-rider-main"><strong>${escapeHtml(identityLabel({ display_name: row.display_name }, "Rider"))}${mine ? " (you)" : ""}</strong>
        <small>${escapeHtml(row.route)} · updated ${ago}${stale ? " · may have stopped" : ""}</small></span>
        <a class="bus-live-open" href="${EXTERNAL_URLS.googleMapsSearch}${row.latitude},${row.longitude}" target="_blank" rel="noopener">Open in Maps</a>
      </li>`;
    }).join("") || `<li class="bus-live-empty">Nobody is sharing right now. If you're on the bus, be the first.</li>`;
    const fresh = rows.find((r) => now - new Date(r.updated_at).getTime() <= BUS_LIVE.staleMs) ?? rows[0];
    if (fresh) {
      const moved = !mapAnchor || Math.abs(fresh.latitude - mapAnchor[0]) > 0.002 || Math.abs(fresh.longitude - mapAnchor[1]) > 0.002;
      if (moved) { mapAnchor = [fresh.latitude, fresh.longitude]; setMap(fresh.latitude, fresh.longitude); }
    }
    if (watchId !== null && now > expiresAt) void stopSharing("Sharing ended automatically after 90 minutes.");
  }

  async function sendPosition(pos) {
    const gen = shareGen;
    const now = Date.now();
    if (now - lastSent < BUS_LIVE.minUpdateMs) return;
    if (now > expiresAt) { void stopSharing("Sharing ended automatically after 90 minutes."); return; }
    lastSent = now;
    const { error } = await supabase.from(TABLES.busLiveShares).upsert({
      user_id: user.id, display_name: identityHandle, route: els.route.value,
      latitude: pos.coords.latitude, longitude: pos.coords.longitude,
      accuracy_m: pos.coords.accuracy ?? null,
      updated_at: new Date().toISOString(), expires_at: new Date(expiresAt).toISOString(),
    });
    if (gen !== shareGen) {
      // Stopped while this upsert was in flight: it may have recreated
      // the row after the stop delete, so delete again.
      await supabase.from(TABLES.busLiveShares).delete().eq("user_id", user.id);
      return;
    }
    if (error) { els.status.textContent = "Could not send your location. Retrying…"; return; }
    els.status.textContent = `Sharing live until ${new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Keep this tab open.`;
    void refresh();
  }

  async function stopSharing(message) {
    shareGen++;
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    els.toggle.textContent = "Share my bus location";
    els.toggle.classList.remove("is-sharing");
    els.route.disabled = false;
    const { error } = await supabase.from(TABLES.busLiveShares).delete().eq("user_id", user.id);
    els.status.textContent = error
      ? "Stopped sharing on this device, but the live row could not be deleted. It auto-expires."
      : (message ?? "Stopped sharing. Your location is deleted.");
    void refresh();
  }

  els.toggle.addEventListener("click", () => {
    if (watchId !== null) { void stopSharing(); return; }
    if (!navigator.geolocation) { els.status.textContent = "Location is not available on this device."; return; }
    shareGen++;
    expiresAt = Date.now() + BUS_LIVE.expiryMs;
    lastSent = 0;
    els.toggle.textContent = "Stop sharing";
    els.toggle.classList.add("is-sharing");
    els.route.disabled = true;
    els.status.textContent = "Getting your location…";
    watchId = navigator.geolocation.watchPosition(
      (pos) => void sendPosition(pos),
      (err) => { els.status.textContent = err.code === err.PERMISSION_DENIED
        ? "Location permission denied. Allow location for this site to share."
        : "Could not get your location. Try again outdoors."; void stopSharing(els.status.textContent); },
      { enableHighAccuracy: true, maximumAge: BUS_LIVE.geoMaximumAgeMs, timeout: BUS_LIVE.geoTimeoutMs },
    );
  });

  await refresh();
  setInterval(() => { if (!document.hidden) void refresh(); }, BUS_LIVE.pollMs);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
