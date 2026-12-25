// Bus Live Share: a rider opts in to share their live location so
// others can see where the bus is. Location exists only while sharing
// (one row per rider, deleted on stop, auto-expires) — no history.
import { TABLES, RPCS, SITE_SETTING_KEYS, STORAGE_KEYS, BUS_LIVE, EXTERNAL_URLS, WEATHER, PUBLIC_COUNTS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261225-clubannouncementsjamhistory408";
import { identityLabel } from "./profile-utils.js?v=20261225-clubannouncementsjamhistory408";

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
      <button type="button" class="bus-route-swap" data-route-swap hidden></button>
      <button type="button" class="bus-live-share" data-live-toggle>Share my bus location</button>
    </div>
    <p class="bus-route-memory-hint" data-route-memory-hint hidden></p>
    <p class="bus-live-status" data-live-status aria-live="polite"></p>
    <div class="bus-group" data-bus-group hidden>
      <p class="bus-group-title">${BUS_LIVE.group.labels.title}</p>
      <p class="bus-group-intro">${BUS_LIVE.group.labels.intro}</p>
      <div data-group-create>
        <div class="bus-group-row">
          <label class="bus-live-route">${BUS_LIVE.group.labels.destination}
            <select data-group-destination>${BUS_LIVE.group.stops.map((stop) => `<option>${stop.name}</option>`).join("")}</select>
          </label>
          <button type="button" class="bus-group-btn" data-group-create-btn>${BUS_LIVE.group.labels.create}</button>
        </div>
        <div class="bus-group-row">
          <input type="text" class="bus-group-input" data-group-code maxlength="${BUS_LIVE.group.codeLength}" placeholder="${BUS_LIVE.group.labels.joinPlaceholder}" autocomplete="off" autocapitalize="characters">
          <button type="button" class="bus-group-btn" data-group-join-btn>${BUS_LIVE.group.labels.join}</button>
        </div>
      </div>
      <div data-group-active hidden>
        <p class="bus-group-line" data-group-code-line></p>
        <p class="bus-group-line" data-group-route-line></p>
        <p class="bus-group-line" data-group-members-line></p>
        <ul class="bus-group-members" data-group-members></ul>
        <div class="bus-group-row">
          <input type="text" class="bus-group-input" data-group-invite placeholder="${BUS_LIVE.group.labels.invitePlaceholder}" autocomplete="off">
          <button type="button" class="bus-group-btn" data-group-invite-btn>${BUS_LIVE.group.labels.invite}</button>
          <button type="button" class="bus-group-btn bus-group-btn--leave" data-group-leave-btn></button>
        </div>
      </div>
      <p class="bus-live-status" data-group-status aria-live="polite"></p>
    </div>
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

  // --- Bus group (friends on the same bus) ---
  const G = BUS_LIVE.group.labels;
  const groupEls = {
    box: root.querySelector("[data-bus-group]"),
    createBox: root.querySelector("[data-group-create]"),
    activeBox: root.querySelector("[data-group-active]"),
    destination: root.querySelector("[data-group-destination]"),
    createBtn: root.querySelector("[data-group-create-btn]"),
    codeInput: root.querySelector("[data-group-code]"),
    joinBtn: root.querySelector("[data-group-join-btn]"),
    codeLine: root.querySelector("[data-group-code-line]"),
    routeLine: root.querySelector("[data-group-route-line]"),
    membersLine: root.querySelector("[data-group-members-line]"),
    members: root.querySelector("[data-group-members]"),
    inviteInput: root.querySelector("[data-group-invite]"),
    inviteBtn: root.querySelector("[data-group-invite-btn]"),
    leaveBtn: root.querySelector("[data-group-leave-btn]"),
    status: root.querySelector("[data-group-status]"),
  };
  let groupData = null, groupEnabled = true, groupBusy = false;
  const syncDestination = () => {
    const end = els.route.value.split("\u2192").pop()?.trim();
    if (BUS_LIVE.group.stops.some((stop) => stop.name === end)) {
      groupEls.destination.value = end;
    }
  };
  // Route memory: last route/direction + destination stop, this
  // device only (copy central in BUS_LIVE.routeMemory). Off hides
  // swap and neither remembers nor restores.
  const RM = BUS_LIVE.routeMemory.labels;
  const swapButton = root.querySelector("[data-route-swap]");
  const memoryHint = root.querySelector("[data-route-memory-hint]");
  let routeMemoryEnabled = true;
  const rememberRoute = () => {
    if (!routeMemoryEnabled) return;
    try {
      localStorage.setItem(STORAGE_KEYS.busRouteMemory, JSON.stringify({
        route: els.route.value, stop: groupEls.destination.value }));
    } catch { /* memory just will not persist on this device */ }
  };
  const syncRouteMemory = () => {
    swapButton.hidden = !routeMemoryEnabled;
    swapButton.textContent = RM.swap;
    memoryHint.hidden = !routeMemoryEnabled;
    memoryHint.textContent = RM.remembered;
  };
  swapButton.addEventListener("click", () => {
    if (!routeMemoryEnabled) return;
    const [from, to] = els.route.value.split("\u2192").map((part) => part.trim());
    const swapped = BUS_LIVE.routes.find((route) => route === `${to} \u2192 ${from}`);
    if (!swapped) return;
    els.route.value = swapped;
    syncDestination();
    rememberRoute();
    // Count only (no route/stop leaves the device); fire-and-forget.
    void supabase.rpc(RPCS.recordBusRouteSwap).then(() => {}, () => {});
  });
  els.route.addEventListener("change", () => { syncDestination(); rememberRoute(); });
  groupEls.destination.addEventListener("change", rememberRoute);
  void (async () => {
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.busRouteMemoryEnabled)
        .maybeSingle();
      if (!error) routeMemoryEnabled = data?.value !== "false";
    } catch { /* keep the default-on memory */ }
    if (routeMemoryEnabled) {
      try {
        const saved = JSON.parse(
          localStorage.getItem(STORAGE_KEYS.busRouteMemory) || "null");
        if (BUS_LIVE.routes.includes(saved?.route)) els.route.value = saved.route;
        syncDestination();
        if (BUS_LIVE.group.stops.some((stop) => stop.name === saved?.stop)) {
          groupEls.destination.value = saved.stop;
        }
      } catch { syncDestination(); }
    } else {
      syncDestination();
    }
    syncRouteMemory();
  })();
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);
  // Rough ETA only: straight-line distance from the member's live
  // position to the destination stop, scaled for roads, at a typical
  // bus speed. Labelled an estimate wherever it is shown.
  function etaText(member, stopName) {
    const stop = BUS_LIVE.group.stops.find((item) => item.name === stopName);
    if (!stop || member.latitude == null || member.longitude == null) {
      return G.etaUnknown;
    }
    const rad = (deg) => (deg * Math.PI) / 180;
    const dLat = rad(stop.latitude - member.latitude);
    const dLng = rad(stop.longitude - member.longitude);
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(rad(member.latitude)) * Math.cos(rad(stop.latitude))
      * Math.sin(dLng / 2) ** 2;
    const km = 2 * BUS_LIVE.group.earthRadiusKm * Math.asin(Math.sqrt(a));
    const minutes = Math.round(
      (km * BUS_LIVE.group.roadFactor / BUS_LIVE.group.avgSpeedKmh) * 60);
    return minutes < 1
      ? fill(G.etaHere, { stop: stopName })
      : fill(G.etaLine, { minutes, stop: stopName });
  }
  function renderGroup() {
    groupEls.box.hidden = !groupEnabled;
    if (!groupEnabled) return;
    const group = groupData;
    groupEls.createBox.hidden = Boolean(group);
    groupEls.activeBox.hidden = !group;
    if (!group) return;
    groupEls.codeLine.textContent = fill(G.codeLine, { code: group.code });
    groupEls.routeLine.textContent = `${fill(G.routeLine, {
      route: group.route, stop: group.destinationStop })} \u00b7 ${fill(
      G.expiresLine, { time: new Date(group.expiresAt)
        .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })}`;
    const members = group.members ?? [];
    groupEls.membersLine.textContent = fill(G.membersLine,
      { count: members.length });
    const now = Date.now();
    groupEls.members.innerHTML = members.map((member) => {
      const live = member.latitude != null && member.updatedAt;
      const stale = live
        && now - new Date(member.updatedAt).getTime() > BUS_LIVE.staleMs;
      const tags = [member.isMe ? G.you : "", member.isCreator ? G.creator : ""]
        .filter(Boolean).join(", ");
      const state = !live ? G.notSharing
        : stale ? G.stale : G.sharingLive;
      return `<li class="bus-group-member"><strong>@${escapeHtml(member.username ?? "")}${tags ? ` (${tags})` : ""}</strong>`
        + `<span>${escapeHtml(state)} \u00b7 ${escapeHtml(live ? etaText(member, group.destinationStop) : G.etaUnknown)}</span></li>`;
    }).join("");
    groupEls.leaveBtn.textContent = group.isCreator ? G.end : G.leave;
  }
  let groupRefreshInFlight = null;
  function refreshGroup() {
    if (!groupEnabled) return Promise.resolve();
    if (groupRefreshInFlight) return groupRefreshInFlight;
    groupRefreshInFlight = (async () => {
      const { data, error } = await supabase.rpc(RPCS.myBusLiveGroup);
      if (error) { groupEls.status.textContent = G.unavailable; return; }
      groupData = data?.group ?? null;
      renderGroup();
    })().finally(() => { groupRefreshInFlight = null; });
    return groupRefreshInFlight;
  }
  async function groupAction(button, busyLabel, run, done) {
    if (groupBusy) return;
    groupBusy = true;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = busyLabel;
    try {
      const { data, error } = await run();
      if (error) throw error;
      groupEls.status.textContent = done(data);
      await refreshGroup();
    } catch {
      groupEls.status.textContent = done(null);
    } finally {
      groupBusy = false;
      button.disabled = false;
      button.textContent = label;
      renderGroup();
    }
  }
  groupEls.createBtn.addEventListener("click", () => void groupAction(
    groupEls.createBtn, G.creating,
    () => supabase.rpc(RPCS.createBusLiveGroup, {
      p_route: els.route.value,
      p_destination_stop: groupEls.destination.value }),
    (data) => (data ? G.created : G.createFailed)));
  groupEls.joinBtn.addEventListener("click", () => void groupAction(
    groupEls.joinBtn, G.joining,
    () => supabase.rpc(RPCS.joinBusLiveGroup,
      { p_code: groupEls.codeInput.value }),
    (data) => (data ? G.joined : G.joinFailed)));
  groupEls.inviteBtn.addEventListener("click", () => {
    if (!groupData) return;
    void groupAction(groupEls.inviteBtn, G.inviting,
      () => supabase.rpc(RPCS.inviteBusLiveGroup, {
        p_group: groupData.id, p_username: groupEls.inviteInput.value }),
      (data) => (!data ? G.inviteFailed
        : data.status === "already" ? G.inviteAlready : G.invited));
  });
  groupEls.leaveBtn.addEventListener("click", () => {
    if (!groupData) return;
    const creator = groupData.isCreator;
    if (!window.confirm(creator ? G.endConfirm : G.leaveConfirm)) return;
    void groupAction(groupEls.leaveBtn,
      creator ? G.end : G.leave,
      () => supabase.rpc(creator ? RPCS.endBusLiveGroup
        : RPCS.leaveBusLiveGroup, { p_group: groupData.id }),
      (data) => (!data ? G.leaveFailed : creator ? G.ended : G.left));
  });
  void (async () => {
    const { data, error } = await supabase.from(TABLES.siteSettings)
      .select("value").eq("key", SITE_SETTING_KEYS.busLiveGroupEnabled)
      .maybeSingle();
    if (!error) groupEnabled = data?.value !== "false";
    renderGroup();
    void refreshGroup();
  })();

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
    els.count.textContent = rows.length ? PUBLIC_COUNTS.ridersSharingLabel : PUBLIC_COUNTS.noRidersSharingLabel;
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
    void refreshGroup();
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
