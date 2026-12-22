// Jam handy bar: when a room is saved for this tab, leaving /listen
// for another section keeps the listener in the room. This module
// rejoins that room on every other page, keeps presence heartbeat
// and synced YouTube playback alive, and renders the full-height
// right-side glass bar (desktop) / above-dock bar (mobile).
// All copy, tables, keys and timings come from scripts/config.js;
// all visuals come from the central nav glass tokens.
import { TABLES, LISTENING, EXTERNAL_URLS, STORAGE_KEYS, SITE_SETTING_KEYS, RPCS } from "./config.js";
import { identityLabel } from "./profile-utils.js?v=20261222-titles327";

const M = LISTENING.mini;
const esc = (v) => String(v ?? "").replace(/[&<>\"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const savedCode = () => { try { return sessionStorage.getItem(STORAGE_KEYS.jamRoom); } catch { return null; } };
const clearSaved = () => { try { sessionStorage.removeItem(STORAGE_KEYS.jamRoom); } catch { /* storage unavailable */ } };

const ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M7 5h4v14H7zM13 5h4v14h-4z",
  next: "M6 6l8 6-8 6zM16 6h2v12h-2z",
  sync: "M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4",
  open: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  leave: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"></path></svg>`;

export async function mountJamMini() {
  const code = savedCode();
  if (!code || document.querySelector(".jam-bar")) return;
  if (/^\/(listen|signin)(?:\.html)?\/?$/i.test(location.pathname)) return;

  let supabase;
  try { ({ supabase } = await import("./supabase.js")); }
  catch { return; }
  const withTimeout = (promise, ms = LISTENING.joinTimeoutMs) => Promise.race([
    Promise.resolve(promise).catch((error) => ({ data: null, error })),
    new Promise((resolve) => setTimeout(() => resolve({ data: null, error: new Error("timeout") }), ms)),
  ]);
  const { data: sessionData } = await withTimeout(supabase.auth.getSession());
  const user = sessionData?.session?.user ?? null;
  if (!user) return; // transient or signed out: never clear the room here

  // Admin can turn the handy bar off sitewide (Admin -> Jam Rooms).
  const setting = await withTimeout(supabase.from(TABLES.siteSettings)
    .select("value").eq("key", SITE_SETTING_KEYS.jamMiniPlayerEnabled).maybeSingle());
  if (setting.data?.value === "false") return;

  const roomResult = await withTimeout(supabase.from(TABLES.listeningRooms)
    .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle());
  if (roomResult.error) return; // transient: keep saved code for next page
  if (!roomResult.data) { clearSaved(); return; }

  const { data: profile } = await withTimeout(supabase.from(TABLES.userProfiles)
    .select("username").eq("id", user.id).maybeSingle());
  const identityHandle = identityLabel({ username: profile?.username }, "Listener");

  let room = roomResult.data;
  let queue = [], members = [], channel = null;
  let player = null, playerReady = false, loadedVideoKey = null;
  let playerSettled = false, applyingRemoteUntil = 0;
  let lastSeekAt = 0, lastPlayCommandAt = 0, lastCommandRoomPlaying = null;
  let lastLoadAttemptKey = null, lastLoadAttemptAt = 0;
  let endedKey = null, endedHandling = false, leaving = false;
  let youtubeApiRequested = false;

  const isHost = () => room && room.host_id === user.id;
  const currentVideoKey = () => room?.video_id ? `${room.code}|${room.video_id}` : null;
  const markApplying = (ms = LISTENING.applyingMs) => {
    applyingRemoteUntil = Math.max(applyingRemoteUntil, Date.now() + ms);
  };
  const expectedPosition = () => {
    if (!room) return 0;
    const elapsed = room.is_playing
      ? Math.max(0, (Date.now() - new Date(room.state_updated_at).getTime()) / 1000) : 0;
    const pos = Math.max(0, (Number(room.position_seconds) || 0) + elapsed);
    return room.track_duration_seconds ? Math.min(pos, room.track_duration_seconds) : pos;
  };
  const knownDuration = () =>
    (playerReady && player?.getVideoData?.().video_id === room?.video_id
      ? player.getDuration?.() : 0) || room?.track_duration_seconds || 0;
  const trackTitle = () => room?.track_title || M.emptyTitle;
  const trackThumb = () => room?.track_thumbnail ||
    (room?.video_id ? `${EXTERNAL_URLS.youtubeThumbnail}${room.video_id}/hqdefault.jpg` : "");

  // --- Bar DOM (built once; updates are in place so the player
  // iframe inside is never detached by a re-render) ---
  const bar = document.createElement("aside");
  bar.className = "jam-bar";
  bar.setAttribute("aria-label", M.ariaLabel);
  bar.innerHTML = `
    <div class="jam-bar-art" data-jam-art>
      <div id="jamBarPlayer"></div>
      <img data-jam-thumb alt="" hidden>
      <span class="jam-bar-art-icon" aria-hidden="true">${icon("open")}</span>
    </div>
    <div class="jam-bar-copy">
      <strong data-jam-title></strong>
      <small data-jam-status role="status"></small>
    </div>
    <div class="jam-bar-progress" data-jam-progress role="slider" tabindex="0"
      aria-label="${esc(M.seekLabel)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
      <span data-jam-progress-fill></span>
    </div>
    <span class="jam-bar-time" data-jam-time></span>
    <div class="jam-bar-controls">
      <button type="button" class="jam-bar-btn jam-bar-btn-primary" data-jam-toggle></button>
      <button type="button" class="jam-bar-btn" data-jam-next>${icon("next")}<span class="jam-bar-label">${esc(M.nextLabel)}</span></button>
      <button type="button" class="jam-bar-btn" data-jam-sync hidden>${icon("sync")}<span class="jam-bar-label">${esc(LISTENING.syncLabel)}</span></button>
      <a class="jam-bar-btn" data-jam-open href="/listen?room=${esc(room.code)}">${icon("open")}<span class="jam-bar-label">${esc(M.openLabel)}</span></a>
    </div>
    <div class="jam-bar-foot">
      <span class="jam-bar-meta" data-jam-meta></span>
      <button type="button" class="jam-bar-btn jam-bar-btn-leave" data-jam-leave>${icon("leave")}<span class="jam-bar-label">${esc(M.leaveLabel)}</span></button>
    </div>`;
  document.body.append(bar);
  document.body.classList.add("jam-bar-active");

  const el = (sel) => bar.querySelector(sel);
  const presentCount = () => Math.max(1, members.filter(
    (m) => Date.now() - new Date(m.last_seen_at).getTime() < LISTENING.memberStaleMs).length);

  function localPlayback() {
    if (!room?.track_url) return { playing: Boolean(room?.is_playing), matchesRoom: true };
    if (!playerReady || !window.YT?.PlayerState ||
        player?.getVideoData?.().video_id !== room.video_id)
      return { playing: false, matchesRoom: !room.is_playing };
    const state = player.getPlayerState?.();
    const states = window.YT.PlayerState;
    const playing = state === states.PLAYING || state === states.BUFFERING;
    return { playing, matchesRoom: playing === Boolean(room.is_playing) };
  }
  function syncNeeded() {
    if (!room?.track_url) return false;
    if (!playerReady || !window.YT?.PlayerState ||
        player?.getVideoData?.().video_id !== room.video_id) return true;
    const state = player.getPlayerState?.();
    const states = window.YT.PlayerState;
    const stateMatches = room.is_playing
      ? state === states.PLAYING
      : state === states.PAUSED || state === states.CUED;
    const duration = knownDuration();
    const target = duration ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
    return !stateMatches || Math.abs((player.getCurrentTime?.() || 0) - target) > LISTENING.driftThresholdSeconds;
  }

  function render() {
    if (!room) return;
    const local = localPlayback();
    el("[data-jam-title]").textContent = trackTitle();
    el("[data-jam-title]").title = trackTitle();
    el("[data-jam-status]").textContent = !room.track_url
      ? M.emptyStatus
      : !local.matchesRoom
        ? (local.playing ? LISTENING.localPlayingLabel : M.tapPlayLabel)
        : (room.is_playing ? LISTENING.playingLabel : LISTENING.pausedLabel);
    const thumb = el("[data-jam-thumb]");
    const src = trackThumb();
    // The live iframe is the art while a track is loaded; the still
    // thumbnail covers the no-track / not-ready states.
    const showThumb = Boolean(src) && !playerReady;
    thumb.hidden = !showThumb;
    if (showThumb && thumb.getAttribute("src") !== src) thumb.src = src;
    el("[data-jam-art]").classList.toggle("has-track", Boolean(room.track_url));
    const toggle = el("[data-jam-toggle]");
    const toggleName = local.playing ? "pause" : "play";
    if (toggle.dataset.icon !== toggleName) {
      toggle.dataset.icon = toggleName;
      toggle.innerHTML = `${icon(toggleName)}<span class="jam-bar-label">${esc(local.playing ? LISTENING.pauseLabel : LISTENING.playLabel)}</span>`;
    }
    toggle.setAttribute("aria-label", local.playing ? LISTENING.pauseLabel : LISTENING.playLabel);
    toggle.disabled = !room.track_url;
    const next = el("[data-jam-next]");
    next.disabled = !queue.length;
    next.setAttribute("aria-label", M.nextLabel);
    el("[data-jam-sync]").hidden = !syncNeeded();
    el("[data-jam-meta]").textContent = `${room.code} · ${presentCount()}`;
    el("[data-jam-meta]").title = `${M.roomLabel} ${room.code} · ${presentCount()} ${M.listenersLabel}`;
    renderProgress();
  }
  function renderProgress() {
    const duration = knownDuration();
    const pct = duration ? Math.min(100, (expectedPosition() / duration) * 100) : 0;
    el("[data-jam-progress-fill]").style.setProperty("--jam-progress", `${pct}%`);
    el("[data-jam-progress]").setAttribute("aria-valuenow", String(Math.round(pct)));
    el("[data-jam-time]").textContent = room?.track_url
      ? `${fmt(expectedPosition())}${duration ? ` / ${fmt(duration)}` : ""}` : "";
  }

  async function heartbeat() {
    if (!room || leaving) return;
    await withTimeout(supabase.from(TABLES.listeningMembers).upsert({
      room_code: room.code, user_id: user.id, display_name: identityHandle,
      is_host: isHost(), last_seen_at: new Date().toISOString(),
    }, { onConflict: "room_code,user_id" }));
  }
  async function refreshQueue() {
    if (!room) return;
    const forCode = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", forCode).order("sort_order").order("created_at"));
    if (error || !data || room?.code !== forCode) return;
    queue = data; render();
  }
  async function refreshMembers() {
    if (!room) return;
    const forCode = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .select("*").eq("room_code", forCode).order("joined_at"));
    if (error || !data || room?.code !== forCode) return;
    members = data;
    // Host gone (left from the bar or closed the tab): longest-present
    // member claims the room, same rule as the Jam page.
    const host = members.find((m) => m.user_id === room.host_id);
    const hostGone = !host ||
      Date.now() - new Date(host.last_seen_at).getTime() > LISTENING.hostTransferStaleMs;
    if (!isHost() && hostGone)
      await withTimeout(supabase.rpc(RPCS.transferListeningHost, { p_room_code: room.code }));
    render();
  }
  async function refreshRoom() {
    if (!room) return;
    const forCode = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
      .select("*").eq("code", forCode).gt("expires_at", new Date().toISOString()).maybeSingle());
    if (error || room?.code !== forCode) return;
    if (!data) { void leave(false); return; }
    room = data; render(); syncPlayer();
  }

  async function setState(patch) {
    if (!room) return false;
    const forCode = room.code;
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .update({ ...patch, state_updated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() })
      .eq("code", forCode).select().single();
    if (room?.code !== forCode || error) { render(); return false; }
    room = data; render(); syncPlayer(patch.position_seconds === 0);
    return true;
  }
  async function clearSkipVotes() {
    if (!room) return;
    await supabase.from(TABLES.listeningSkipVotes).delete().eq("room_code", room.code);
  }
  async function playNext() {
    const item = queue[0] ?? null;
    if (!item || !room) return;
    // Claim the row so two clients cannot double-skip.
    const { data: claimed, error } = await supabase.from(TABLES.listeningQueue)
      .delete().eq("id", item.id).select();
    if (error || !claimed?.length) { void refreshQueue(); return; }
    await clearSkipVotes();
    await setState({ provider: item.provider, video_id: item.video_id,
      track_url: item.track_url, track_title: item.track_title ?? null,
      track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
      track_duration_seconds: item.duration_seconds ?? null,
      is_playing: true, position_seconds: 0 });
    void refreshQueue();
  }
  async function togglePlay() {
    if (!room?.track_url) return;
    // Only this device out of step (autoplay blocked after navigating):
    // fix this device inside the tap, never pause the room for everyone.
    if (!localPlayback().matchesRoom) {
      if (playerReady) syncPlayer(true);
      else { createPlayer(); loadVideo(true); }
      render();
      void refreshRoom();
      return;
    }
    const localTime = playerReady && player?.getVideoData?.().video_id === room.video_id
      ? player.getCurrentTime?.() : null;
    await setState({ is_playing: !room.is_playing,
      position_seconds: localTime > 0 ? localTime : expectedPosition() });
    render();
  }

  async function leave(removePresence = true) {
    if (leaving) return;
    leaving = true;
    clearSaved();
    clearInterval(memberTimer); clearInterval(driftTimer); clearInterval(clockTimer);
    if (room && removePresence)
      await withTimeout(supabase.from(TABLES.listeningMembers).delete()
        .eq("room_code", room.code).eq("user_id", user.id));
    if (channel) await withTimeout(supabase.removeChannel(channel));
    channel = null;
    try { player?.destroy(); } catch { /* already gone */ }
    player = null; playerReady = false; room = null;
    bar.remove();
    document.body.classList.remove("jam-bar-active");
  }

  // --- YouTube player (same sync/echo rules as scripts/listen.js) ---
  function loadYouTubeApi() {
    if (window.YT?.Player) { createPlayer(); return; }
    if (youtubeApiRequested) return;
    youtubeApiRequested = true;
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); createPlayer(); };
    if (!document.querySelector(`script[src="${EXTERNAL_URLS.youtubeIframeApi}"]`)) {
      const script = document.createElement("script");
      script.src = EXTERNAL_URLS.youtubeIframeApi;
      document.head.append(script);
    }
  }
  function createPlayer() {
    if (!window.YT?.Player) { loadYouTubeApi(); return; }
    if (player || !document.getElementById("jamBarPlayer")) return;
    player = new window.YT.Player("jamBarPlayer", {
      width: "100%", height: "100%",
      playerVars: { controls: 0, modestbranding: 1, rel: 0, playsinline: 1, disablekb: 1 },
      events: {
        onReady: () => { playerReady = true; loadVideo(); render(); },
        onError: () => { loadedVideoKey = null; playerSettled = false; render(); },
        onStateChange: (event) => {
          render();
          if (!room?.track_url || !window.YT?.PlayerState) return;
          const states = window.YT.PlayerState;
          const current = player.getCurrentTime?.() || 0;
          const atRoomPosition =
            Math.abs(current - expectedPosition()) <= LISTENING.driftThresholdSeconds;
          if (event.data === states.PLAYING || event.data === states.PAUSED) {
            const matchesRoom = event.data === states.PLAYING ? room.is_playing : !room.is_playing;
            if (matchesRoom) {
              if (atRoomPosition) { playerSettled = true; applyingRemoteUntil = 0; }
              return;
            }
            if (!playerSettled || Date.now() < applyingRemoteUntil || !atRoomPosition) {
              syncPlayer();
              return;
            }
            void setState({ is_playing: event.data === states.PLAYING, position_seconds: current });
            return;
          }
          if (event.data !== states.ENDED) return;
          const duration = knownDuration();
          if (!duration || expectedPosition() < duration - LISTENING.driftThresholdSeconds) {
            syncPlayer();
            return;
          }
          const key = `${room.code}|${room.video_id}|${room.state_updated_at}`;
          if (endedHandling || endedKey === key) return;
          endedHandling = true; endedKey = key;
          player.pauseVideo();
          void (async () => {
            try {
              if (queue.length) await playNext();
              else if (`${room?.code}|${room?.video_id}|${room?.state_updated_at}` === key)
                await setState({ is_playing: false, position_seconds: 0 });
            } finally { endedHandling = false; }
          })();
        },
      },
    });
  }
  function loadVideo(force = false) {
    if (!playerReady || !room?.video_id) return;
    if (loadedVideoKey === currentVideoKey()) return;
    if (!force && lastLoadAttemptKey === currentVideoKey() &&
        Date.now() - lastLoadAttemptAt < LISTENING.playerErrorRetryMs) return;
    lastLoadAttemptKey = currentVideoKey();
    lastLoadAttemptAt = Date.now();
    loadedVideoKey = currentVideoKey();
    playerSettled = false;
    markApplying(LISTENING.playerSettleGraceMs);
    if (room.is_playing)
      player.loadVideoById({ videoId: room.video_id, startSeconds: expectedPosition() });
    else
      player.cueVideoById({ videoId: room.video_id, startSeconds: room.position_seconds || 0 });
  }
  function syncPlayer(force = false) {
    if (!room?.track_url) return;
    if (!playerReady) { createPlayer(); return; }
    if (loadedVideoKey !== currentVideoKey() ||
        player.getVideoData?.().video_id !== room.video_id) { loadVideo(force); return; }
    const duration = knownDuration();
    const target = duration ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
    const drift = Math.abs((player.getCurrentTime?.() || 0) - target);
    const states = window.YT?.PlayerState;
    const state = player.getPlayerState?.();
    const stateMatches = !states || (room.is_playing
      ? state === states.PLAYING || state === states.BUFFERING
      : state === states.PAUSED || state === states.CUED);
    if (stateMatches && drift <= LISTENING.driftThresholdSeconds) {
      playerSettled = true;
      applyingRemoteUntil = 0;
      if (!force) { render(); return; }
    }
    const buffering = states && (state === states.BUFFERING || state === -1);
    if (buffering && !force && room.is_playing) return;
    const nowMs = Date.now();
    const seeking = force || (!buffering && drift > LISTENING.driftThresholdSeconds &&
      (drift > LISTENING.largeDriftSeconds || nowMs - lastSeekAt >= LISTENING.seekCooldownMs));
    const commandNeeded = force || !stateMatches;
    const commandAllowed = force ||
      room.is_playing !== lastCommandRoomPlaying ||
      (states && (state === states.ENDED || state === states.CUED)) ||
      nowMs - lastPlayCommandAt >= LISTENING.playCommandCooldownMs;
    if (!seeking && !(commandNeeded && commandAllowed)) { render(); return; }
    markApplying();
    if (seeking) { lastSeekAt = nowMs; player.seekTo(target, true); }
    if (commandNeeded && commandAllowed) {
      lastPlayCommandAt = nowMs;
      lastCommandRoomPlaying = room.is_playing;
      if (room.is_playing) player.playVideo(); else player.pauseVideo();
    }
    render();
  }

  el("[data-jam-toggle]").addEventListener("click", () => void togglePlay());
  el("[data-jam-next]").addEventListener("click", () => void playNext());
  el("[data-jam-sync]").addEventListener("click", () => { void refreshRoom(); syncPlayer(true); });
  el("[data-jam-leave]").addEventListener("click", () => void leave(true));
  const seekToFraction = (fraction) => {
    const duration = knownDuration();
    if (duration && room?.track_url)
      void setState({ position_seconds: Math.min(1, Math.max(0, fraction)) * duration });
  };
  el("[data-jam-progress]").addEventListener("click", (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const vertical = rect.height > rect.width;
    seekToFraction(vertical
      ? (event.clientY - rect.top) / rect.height
      : (event.clientX - rect.left) / rect.width);
  });
  el("[data-jam-progress]").addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowDown" &&
        event.key !== "ArrowLeft" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const duration = knownDuration();
    if (!duration) return;
    const step = LISTENING.mini.seekStepSeconds *
      ((event.key === "ArrowRight" || event.key === "ArrowDown") ? 1 : -1);
    void setState({ position_seconds: Math.min(duration, Math.max(0, expectedPosition() + step)) });
  });

  channel = supabase.channel(`listening-mini-${room.code}`, { config: { presence: { key: user.id } } });
  channel
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms, filter: `code=eq.${room.code}` },
      (payload) => {
        if (payload.eventType === "DELETE") { void leave(false); return; }
        const playbackChanged = !room || ["provider", "video_id", "track_url",
          "is_playing", "position_seconds", "state_updated_at"]
          .some((key) => payload.new[key] !== room[key]);
        room = payload.new;
        render();
        if (playbackChanged) syncPlayer();
      })
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueue, filter: `room_code=eq.${room.code}` },
      () => void refreshQueue())
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningMembers, filter: `room_code=eq.${room.code}` },
      () => void refreshMembers())
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") await channel.track({ name: identityHandle, host: isHost() });
    });

  const memberTimer = setInterval(() => { void heartbeat(); void refreshMembers(); },
    LISTENING.memberHeartbeatMs);
  const driftTimer = setInterval(() => { if (!document.hidden) syncPlayer(); },
    LISTENING.driftCheckMs);
  const clockTimer = setInterval(() => { renderProgress(); render(); }, LISTENING.clockMs);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !room) return;
    void heartbeat(); void refreshMembers(); void refreshRoom();
  });
  window.addEventListener("pagehide", () => {
    // Internal navigation keeps the saved room (that is the point);
    // presence is removed only by the Leave button above.
    if (room && !leaving) {
      try { sessionStorage.setItem(STORAGE_KEYS.jamRoom, room.code); } catch { /* storage unavailable */ }
    }
  });

  render();
  void heartbeat();
  void Promise.allSettled([refreshQueue(), refreshMembers()]);
  loadYouTubeApi();
  if (room.track_url) void refreshRoom();
}
