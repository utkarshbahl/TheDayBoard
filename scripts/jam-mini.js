// Jam handy bar: when a room is saved for this tab, leaving /listen
// for another section keeps the listener in the room. Playback
// resumes immediately from the tab's cached room state while the
// room row is re-fetched in parallel and reconciled, so switching
// sections does not pause the song. Renders the right-side glass
// bar centred like the left rail (desktop) / above-dock (mobile).
// All copy, tables, keys and timings come from scripts/config.js;
// all visuals come from the central nav glass tokens.
import { TABLES, LISTENING, EXTERNAL_URLS, STORAGE_KEYS, SITE_SETTING_KEYS, RPCS } from "./config.js";
import { identityLabel } from "./profile-utils.js?v=20261226-placementdiarysearchclubfilter728";

const M = LISTENING.mini;
const esc = (v) => String(v ?? "").replace(/[&<>\"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const savedCode = () => { try { return sessionStorage.getItem(STORAGE_KEYS.jamRoom); } catch { return null; } };
const clearSaved = () => { try { sessionStorage.removeItem(STORAGE_KEYS.jamRoom); sessionStorage.removeItem(STORAGE_KEYS.jamRoomState); } catch { /* storage unavailable */ } };
const SNAPSHOT_FIELDS = ["code", "host_id", "provider", "video_id", "track_url",
  "track_title", "track_subtitle", "track_thumbnail", "track_duration_seconds",
  "is_playing", "position_seconds", "state_updated_at", "expires_at"];
const savedSnapshot = () => {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.jamRoomState) || "null");
    if (!s || s.code !== savedCode() || !s.room) return null;
    if (Date.now() - s.savedAt > LISTENING.mini.snapshotMaxAgeMs) return null;
    if (s.room.expires_at && new Date(s.room.expires_at).getTime() < Date.now()) return null;
    return s.room;
  } catch { return null; }
};
const saveSnapshot = (room) => {
  if (!room?.code) return;
  try {
    const snapshot = {};
    for (const field of SNAPSHOT_FIELDS) snapshot[field] = room[field] ?? null;
    sessionStorage.setItem(STORAGE_KEYS.jamRoomState,
      JSON.stringify({ code: room.code, savedAt: Date.now(), room: snapshot }));
  } catch { /* storage unavailable */ }
};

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

  // Start everything at once: the Supabase client, the cached room
  // state (instant playback) and, in verify() below, the session /
  // admin setting / fresh room row in parallel. Nothing waits on
  // anything else before the player can start.
  let supabase = null;
  const supabasePromise = import("./supabase.js")
    .then((mod) => { supabase = mod.supabase; return supabase; })
    .catch(() => null);
  const withTimeout = (promise, ms = LISTENING.joinTimeoutMs) => Promise.race([
    Promise.resolve(promise).catch((error) => ({ data: null, error })),
    new Promise((resolve) => setTimeout(() => resolve({ data: null, error: new Error("timeout") }), ms)),
  ]);
  let user = null;
  let identityHandle = "Listener";
  let verified = false;
  let room = savedSnapshot();
  let queue = [], queueVotes = [], queueVotingEnabled = true, queuePlayNextEnabled = true, members = [], channel = null;
  let player = null, playerReady = false, loadedVideoKey = null;
  let playerSettled = false, applyingRemoteUntil = 0;
  let lastSeekAt = 0, lastPlayCommandAt = 0, lastCommandRoomPlaying = null;
  let lastLoadAttemptKey = null, lastLoadAttemptAt = 0;
  let endedKey = null, endedHandling = false, leaving = false;
  let youtubeApiRequested = false;
  // Autoplay resume (mobile): a section switch reloads the page, so
  // this iframe starts with no user gesture and iOS blocks unmuted
  // autoplay. Play muted first, try to unmute, and let the first
  // tap anywhere restore sound. Until sound is confirmed, a local
  // pause is the browser blocking autoplay — never room intent.
  let gestureSeen = false, audibleConfirmed = false;
  let mutedResume = false, unmuteBlocked = false, unmuteCheckTimer = null;
  let lastRecoveryAt = 0;
  const coarsePointer = () =>
    Boolean(window.matchMedia?.(LISTENING.autoplay.touchPointerQuery).matches);
  const playerMuted = () => {
    try { return Boolean(player?.isMuted?.()); } catch { return false; }
  };

  const isHost = () => Boolean(room && user && room.host_id === user.id);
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
  const trackThumb = () => room?.track_thumbnail ||
    (room?.video_id ? `${EXTERNAL_URLS.youtubeThumbnail}${room.video_id}/hqdefault.jpg` : "");

  // Per-song volume remembered on this device (LISTENING.transition)
  // applies in the handy bar too, so leaving Jam never blasts full
  // volume; the fade itself lives on the Jam page.
  function targetVolume() {
    const trans = LISTENING.transition ?? {};
    const clamp = (v) => Math.max(trans.minVolume ?? 0,
      Math.min(trans.maxVolume ?? 100, Math.round(Number(v) || 0)));
    try {
      const volumes = JSON.parse(
        localStorage.getItem(STORAGE_KEYS.jamSongVolumes) || "{}");
      const perSong = room?.video_id ? volumes?.[room.video_id] : null;
      if (perSong != null && Number.isFinite(Number(perSong)))
        return clamp(perSong);
      const saved = localStorage.getItem(STORAGE_KEYS.jamVolume);
      if (saved != null && Number.isFinite(Number(saved)))
        return clamp(saved);
    } catch { /* storage unavailable */ }
    return clamp(trans.defaultVolume ?? LISTENING.autoplay.resumeVolume);
  }
  function markAudible() {
    audibleConfirmed = true;
    mutedResume = false;
    clearTimeout(unmuteCheckTimer);
    render();
  }
  function tryUnmute() {
    if (!playerReady || !room?.is_playing || unmuteBlocked || leaving) return;
    try {
      player.unMute();
      player.setVolume(targetVolume());
    } catch { /* player not ready for volume yet */ }
    clearTimeout(unmuteCheckTimer);
    unmuteCheckTimer = setTimeout(() => {
      if (!room?.is_playing || leaving || !playerReady) return;
      const states = window.YT?.PlayerState;
      const state = player.getPlayerState?.();
      if (!states || (state !== states.PLAYING && state !== states.BUFFERING)) return;
      // Still muted: the browser ignored the unmute. Keep playing
      // muted in sync; the first tap anywhere restores sound.
      if (playerMuted()) { mutedResume = true; render(); }
      else markAudible();
    }, LISTENING.autoplay.unmuteCheckMs);
  }
  // Before any play command: unmuted when this page has a gesture
  // (or sound already confirmed), muted-first on touch devices
  // where unmuted autoplay would just be blocked and sit paused.
  function prepareAudio(force = false, mutedFirst = false) {
    if (!playerReady) return;
    if (!mutedFirst && (force || gestureSeen || audibleConfirmed)) {
      try {
        player.unMute();
        player.setVolume(targetVolume());
      } catch { /* player not ready for volume yet */ }
      if (room?.is_playing) mutedResume = false;
      return;
    }
    if (coarsePointer() && room?.is_playing) {
      try { player.mute(); } catch { /* player not ready yet */ }
      mutedResume = true;
    }
  }
  // Runs synchronously inside the first tap/keypress on this page:
  // that gesture is what iOS needs to allow sound again.
  function resumeAudibleInGesture() {
    if (!room?.is_playing || audibleConfirmed || leaving) return;
    if (!playerReady) { createPlayer(); return; }
    markApplying();
    prepareAudio(true);
    const duration = knownDuration();
    const target = duration
      ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
    if (Math.abs((player.getCurrentTime?.() || 0) - target) >
        LISTENING.driftThresholdSeconds)
      player.seekTo(target, true);
    player.playVideo();
    tryUnmute();
    render();
  }
  const onFirstGesture = (event) => {
    gestureSeen = true;
    // Bar buttons handle their own tap in their click handler;
    // resuming here too would make Play-then-Pause in one tap.
    if (event.target?.closest?.(".jam-bar")) return;
    resumeAudibleInGesture();
  };
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("keydown", onFirstGesture, { capture: true });

  // --- Bar DOM (built once; updates are in place so the player
  // iframe inside is never detached by a re-render) ---
  let bar = null;
  let memberTimer = null, driftTimer = null, clockTimer = null;
  function buildBar() {
    if (bar || !room) return;
    bar = document.createElement("aside");
    bar.className = "jam-bar";
    bar.setAttribute("aria-label", M.ariaLabel);
    bar.innerHTML = `
    <div class="jam-bar-art" data-jam-art>
      <div id="jamBarPlayer"></div>
      <img data-jam-thumb alt="" hidden>
      <span class="jam-bar-art-icon" aria-hidden="true">${icon("open")}</span>
    </div>
    <div class="jam-bar-controls">
      <button type="button" class="jam-bar-btn jam-bar-btn-primary" data-jam-toggle></button>
      <button type="button" class="jam-bar-btn" data-jam-next>${icon("next")}<span class="jam-bar-label">${esc(M.nextLabel)}</span></button>
      <button type="button" class="jam-bar-btn" data-jam-sync hidden>${icon("sync")}<span class="jam-bar-label">${esc(LISTENING.syncLabel)}</span></button>
      <a class="jam-bar-btn" data-jam-open href="/listen?room=${esc(room.code)}" aria-label="${esc(M.openLabel)}">${icon("open")}<span class="jam-bar-label">${esc(M.openLabel)}</span></a>
    </div>
    <div class="jam-bar-foot">
      <button type="button" class="jam-bar-btn jam-bar-btn-leave" data-jam-leave aria-label="${esc(M.leaveLabel)}">${icon("leave")}<span class="jam-bar-label">${esc(M.leaveLabel)}</span></button>
    </div>`;
    document.body.append(bar);
    document.body.classList.add("jam-bar-active");
    el("[data-jam-toggle]").addEventListener("click", () => void togglePlay());
    el("[data-jam-next]").addEventListener("click", () => void playNext());
    el("[data-jam-sync]").addEventListener("click", () => { void refreshRoom(); syncPlayer(true); });
    el("[data-jam-leave]").addEventListener("click", () => void leave(true));
    driftTimer = setInterval(() => { if (!document.hidden) syncPlayer(); },
      LISTENING.driftCheckMs);
    clockTimer = setInterval(render, LISTENING.clockMs);
    render();
    loadYouTubeApi();
  }
  const el = (sel) => bar?.querySelector(sel);
  function localPlayback() {
    if (!room?.track_url) return { playing: Boolean(room?.is_playing), matchesRoom: true };
    if (!playerReady || !window.YT?.PlayerState ||
        player?.getVideoData?.().video_id !== room.video_id)
      return { playing: false, matchesRoom: !room.is_playing };
    const state = player.getPlayerState?.();
    const states = window.YT.PlayerState;
    // Muted autoplay resume is not really playing for this device:
    // the toggle must say Play (tap = restore sound), not Pause.
    const playing = (state === states.PLAYING || state === states.BUFFERING) &&
      !mutedResume;
    return { playing, matchesRoom: playing === Boolean(room.is_playing) };
  }
  function syncNeeded() {
    if (!room?.track_url) return false;
    if (mutedResume && room.is_playing) return true;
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
    if (!room || !bar) return;
    const local = localPlayback();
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
    next.disabled = !verified || !queue.length;
    next.setAttribute("aria-label", M.nextLabel);
    el("[data-jam-sync]").hidden = !syncNeeded();
  }

  async function heartbeat() {
    if (!room || leaving || !verified || !user || !supabase) return;
    await withTimeout(supabase.from(TABLES.listeningMembers).upsert({
      room_code: room.code, user_id: user.id, display_name: identityHandle,
      is_host: isHost(), last_seen_at: new Date().toISOString(),
    }, { onConflict: "room_code,user_id" }));
  }
  async function refreshQueue() {
    if (!room || !supabase) return;
    const forCode = room.code;
    const [queueResult, votesResult, settingResult] = await Promise.all([
      withTimeout(supabase.from(TABLES.listeningQueue)
        .select("*").eq("room_code", forCode).order("sort_order").order("created_at")),
      withTimeout(supabase.from(TABLES.listeningQueueVotes)
        .select("*").eq("room_code", forCode)),
      withTimeout(supabase.from(TABLES.siteSettings).select("key, value")
        .in("key", [SITE_SETTING_KEYS.jamQueueVotingEnabled,
          SITE_SETTING_KEYS.jamQueuePlayNextEnabled])),
    ]);
    if (queueResult.error || !queueResult.data || room?.code !== forCode) return;
    queue = queueResult.data;
    if (!votesResult.error && votesResult.data) queueVotes = votesResult.data;
    if (!settingResult.error && settingResult.data) {
      const values = new Map(settingResult.data.map((r) => [r.key, r.value]));
      queueVotingEnabled = values.get(SITE_SETTING_KEYS.jamQueueVotingEnabled) !== "false";
      queuePlayNextEnabled = values.get(SITE_SETTING_KEYS.jamQueuePlayNextEnabled) !== "false";
    }
    render();
  }
  async function refreshMembers() {
    if (!room || !supabase) return;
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
    if (user && !isHost() && hostGone)
      await withTimeout(supabase.rpc(RPCS.transferListeningHost, { p_room_code: room.code }));
    render();
  }
  async function refreshRoom() {
    if (!room || !supabase) return;
    const forCode = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
      .select("*").eq("code", forCode).gt("expires_at", new Date().toISOString()).maybeSingle());
    if (error || room?.code !== forCode) return;
    if (!data) { void leave(false); return; }
    room = data; saveSnapshot(room); render(); syncPlayer();
  }

  async function setState(patch) {
    if (!room || !verified || !supabase) return false;
    const forCode = room.code;
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .update({ ...patch, state_updated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() })
      .eq("code", forCode).select().single();
    if (room?.code !== forCode || error) { render(); return false; }
    room = data; saveSnapshot(room); render(); syncPlayer(patch.position_seconds === 0);
    return true;
  }
  async function clearSkipVotes() {
    if (!room || !supabase) return;
    await supabase.from(TABLES.listeningSkipVotes).delete().eq("room_code", room.code);
  }
  async function playNext() {
    // Same rule as the Jam page: a Play next song overrides votes
    // for one song; otherwise most-voted queued song next, queue
    // order breaks ties / applies when voting is off.
    let item = (queuePlayNextEnabled
      ? queue.find((candidate) => candidate.play_next_at) : null)
      ?? queue[0] ?? null;
    if (!item?.play_next_at && queueVotingEnabled && queueVotes.length) {
      let bestVotes = 0;
      for (const candidate of queue) {
        const votes = queueVotes.filter((v) => v.queue_id === candidate.id).length;
        if (votes > bestVotes) { item = candidate; bestVotes = votes; }
      }
    }
    if (!item || !room || !verified || !supabase) return;
    // Claim the row so two clients cannot double-skip.
    const { data: claimed, error } = await supabase.from(TABLES.listeningQueue)
      .delete().eq("id", item.id).select();
    if (error || !claimed?.length) { void refreshQueue(); return; }
    await clearSkipVotes();
    await setState({ provider: item.provider, video_id: item.video_id,
      current_contributor_name: typeof item.added_by_name === "string" && item.added_by_name.startsWith("@") ? item.added_by_name : null,
      track_url: item.track_url, track_title: item.track_title ?? null,
      track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
      track_duration_seconds: item.duration_seconds ?? null,
      is_playing: true, position_seconds: 0 });
    void refreshQueue();
  }
  async function togglePlay() {
    if (!room?.track_url) return;
    if (!verified) {
      // Room row still reconciling: toggle only this device.
      if (playerReady) {
        if (localPlayback().playing) player.pauseVideo();
        else { syncPlayer(true); }
      } else { createPlayer(); loadVideo(true); }
      render();
      return;
    }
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

  async function leave(removePresence = true, clearCode = true) {
    if (leaving) return;
    leaving = true;
    if (clearCode) clearSaved();
    clearInterval(memberTimer); clearInterval(driftTimer); clearInterval(clockTimer);
    clearTimeout(unmuteCheckTimer);
    document.removeEventListener("pointerdown", onFirstGesture, { capture: true });
    document.removeEventListener("keydown", onFirstGesture, { capture: true });
    if (room && removePresence && user && supabase)
      await withTimeout(supabase.from(TABLES.listeningMembers).delete()
        .eq("room_code", room.code).eq("user_id", user.id));
    if (channel && supabase) await withTimeout(supabase.removeChannel(channel));
    channel = null;
    try { player?.destroy(); } catch { /* already gone */ }
    player = null; playerReady = false; room = null; verified = false;
    bar?.remove(); bar = null;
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
          if (event.data === states.PLAYING) {
            if (room.is_playing) {
              if (!playerMuted()) markAudible();
              else {
                // Muted autoplay resume is rolling: try for sound
                // once; if the browser refuses, first tap fixes it.
                mutedResume = true;
                if (!gestureSeen) tryUnmute();
                render();
              }
              if (atRoomPosition) { playerSettled = true; applyingRemoteUntil = 0; }
              return;
            }
            if (!playerSettled || Date.now() < applyingRemoteUntil || !atRoomPosition) {
              syncPlayer();
              return;
            }
            void setState({ is_playing: true, position_seconds: current });
            return;
          }
          if (event.data === states.PAUSED) {
            if (!room.is_playing) {
              if (atRoomPosition) { playerSettled = true; applyingRemoteUntil = 0; }
              return;
            }
            if (!audibleConfirmed) {
              // Browser blocked autoplay/unmute on this page. That
              // is not user intent: never pause the room for it.
              // Resume muted in sync instead (cooldown-gated so a
              // stubborn player cannot event-loop).
              if (!gestureSeen && mutedResume) unmuteBlocked = true;
              if (coarsePointer()) mutedResume = true;
              const nowMs = Date.now();
              if (nowMs - lastRecoveryAt >= LISTENING.autoplay.recoveryCooldownMs) {
                lastRecoveryAt = nowMs;
                lastPlayCommandAt = nowMs;
                lastCommandRoomPlaying = true;
                markApplying();
                prepareAudio(false, true);
                if (!atRoomPosition) player.seekTo(expectedPosition(), true);
                player.playVideo();
              }
              render();
              return;
            }
            if (!playerSettled || Date.now() < applyingRemoteUntil || !atRoomPosition) {
              syncPlayer();
              return;
            }
            void setState({ is_playing: false, position_seconds: current });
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
    if (room.is_playing) {
      prepareAudio(force);
      player.loadVideoById({ videoId: room.video_id, startSeconds: expectedPosition() });
    }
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
      if (mutedResume && room.is_playing && !gestureSeen) tryUnmute();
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
      if (room.is_playing) { prepareAudio(force); player.playVideo(); }
      else player.pauseVideo();
    }
    render();
  }

  function subscribe() {
    if (!supabase || !user || !room || channel) return;
    channel = supabase.channel(`listening-mini-${room.code}`, { config: { presence: { key: user.id } } });
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms, filter: `code=eq.${room.code}` },
        (payload) => {
          if (payload.eventType === "DELETE") { void leave(false); return; }
          const playbackChanged = !room || ["provider", "video_id", "track_url",
            "is_playing", "position_seconds", "state_updated_at"]
            .some((key) => payload.new[key] !== room[key]);
          room = payload.new;
          saveSnapshot(room);
          render();
          if (playbackChanged) syncPlayer();
        })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueue, filter: `room_code=eq.${room.code}` },
        () => void refreshQueue())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueueVotes, filter: `room_code=eq.${room.code}` },
        () => void refreshQueue())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningMembers, filter: `room_code=eq.${room.code}` },
        () => void refreshMembers())
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED" && channel) await channel.track({ name: identityHandle, host: isHost() });
      });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !room) return;
    // Back in the app: if the browser paused us while away, resume
    // (muted-first on touch) instead of sitting paused.
    if (room.is_playing && !localPlayback().playing) syncPlayer();
    if (!verified) return;
    void heartbeat(); void refreshMembers(); void refreshRoom();
  });
  window.addEventListener("pagehide", () => {
    // Internal navigation keeps the saved room + state (that is the
    // point); presence is removed only by the Leave button above.
    if (room && !leaving) {
      try { sessionStorage.setItem(STORAGE_KEYS.jamRoom, room.code); } catch { /* storage unavailable */ }
      saveSnapshot(room);
    }
  });

  // Instant resume from the cached state, then reconcile.
  if (room) buildBar();
  void (async () => {
    await supabasePromise;
    if (!supabase || leaving) return; // transient: cached playback continues
    const [sessionResult, setting, roomResult] = await Promise.all([
      withTimeout(supabase.auth.getSession()),
      withTimeout(supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.jamMiniPlayerEnabled).maybeSingle()),
      withTimeout(supabase.from(TABLES.listeningRooms)
        .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle()),
    ]);
    if (leaving) return;
    user = sessionResult.data?.session?.user ?? null;
    if (setting.data?.value === "false") { void leave(false, false); return; }
    if (!user) {
      // Definitive sign-out stops playback but keeps the saved room
      // for the sign-in return; a transient error keeps playing.
      if (!sessionResult.error) void leave(false, false);
      return;
    }
    if (roomResult.error) return; // transient: keep cached playback
    if (!roomResult.data) { void leave(false); return; }
    room = roomResult.data;
    verified = true;
    saveSnapshot(room);
    buildBar();
    render();
    syncPlayer();
    subscribe();
    memberTimer = setInterval(() => { void heartbeat(); void refreshMembers(); },
      LISTENING.memberHeartbeatMs);
    void heartbeat().then(() => Promise.allSettled([refreshQueue(), refreshMembers()]));
    if (room.track_url) void refreshRoom();
    // Identity is only for presence labels: never block playback on it.
    void withTimeout(supabase.from(TABLES.userProfiles)
      .select("username").eq("id", user.id).maybeSingle())
      .then(({ data: profile }) => {
        identityHandle = identityLabel({ username: profile?.username }, "Listener");
        void heartbeat();
      });
  })();
}
