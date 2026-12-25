// Jam: synced playback; everyone in the room can add, reorder,
// remove, play, pause, seek and skip. Host keeps end-room. YouTube plays in
// an official embed (ads, if any, are YouTube's — none added by us).
import { TABLES, LISTENING, EXTERNAL_URLS, SITE_ORIGIN, STORAGE_KEYS, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261225-clubannouncementsjamhistory408";
import { identityLabel } from "./profile-utils.js?v=20261225-clubannouncementsjamhistory408";
import { mountMultiSpeaker } from "./jam-multi-speaker.js?v=20261225-clubannouncementsjamhistory408";
import { fetchAllRows } from "./helpers.js?v=20261225-clubannouncementsjamhistory408";

const root = document.getElementById("listenRoot");
if (root) void init();

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const fmtTotal = (s) => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : fmt(s);

function parseLink(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtube.com" || host === "music.youtube.com") {
    const pathId = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,32})/)?.[1];
    const id = url.searchParams.get("v") || pathId;
    if (id && /^[A-Za-z0-9_-]{6,32}$/.test(id))
      return { provider: "youtube", videoId: id, url: raw.trim() };
  }
  if (host === "youtu.be" && url.pathname.length > 1) {
    const id = url.pathname.slice(1).split("/")[0];
    if (/^[A-Za-z0-9_-]{6,32}$/.test(id))
      return { provider: "youtube", videoId: id, url: raw.trim() };
  }
  return null;
}
const providerLabel = LISTENING.search.label;
const trackTitle = (t) => t?.track_title || t?.title
  || `${providerLabel} song`;
const trackSubtitle = (t) => t?.track_subtitle || t?.subtitle || providerLabel;
const trackThumb = (t) => t?.track_thumbnail || t?.thumbnail ||
  ((t.video_id || t.videoId)
    ? `${EXTERNAL_URLS.youtubeThumbnail}${t.video_id || t.videoId}/hqdefault.jpg` : "");
const trackMetaHtml = (t, extra = "") => `
  ${trackThumb(t) ? `<img class="listen-thumb" src="${esc(trackThumb(t))}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
  <span class="listen-queue-text"><strong>${esc(trackTitle(t))}</strong>
  <small>${esc(trackSubtitle(t))}${extra}</small></span>`;

const trackKey = (t) => t ? `${t.provider ?? ""}|${t.video_id || t.videoId || ""}|${t.track_url || t.url || ""}` : "";

async function init() {
  let supabase;
  // IMPORTANT: import the exact same unversioned module as nav.js.
  // A "?v=" copy creates a SECOND Supabase auth client sharing the
  // same stored session; both auto-refresh the rotating refresh
  // token and can invalidate each other, suddenly signing the user
  // out ("Sign in first") mid-room.
  try { ({ supabase } = await import("./supabase.js")); }
  catch { root.innerHTML = `<section class="listen-card"><p class="listen-status">Jam could not load. Check your connection.</p></section>`; return; }
  // Session-first auth: getSession() reads the persisted session
  // (refreshing if expired) instead of a network getUser() whose
  // timeout/error used to be treated as "signed out". Transient
  // failures retry, then show a retry state — never "Sign in
  // first" for a signed-in user on a slow/flaky connection.
  const authCall = (fn) => Promise.race([
    Promise.resolve().then(fn).catch((error) => ({ data: null, error })),
    new Promise((resolve) => setTimeout(
      () => resolve({ data: null, error: new Error("timeout") }), LISTENING.joinTimeoutMs)),
  ]);
  let user = null, authDefinitiveSignedOut = false;
  for (let attempt = 0; attempt < LISTENING.authRetryAttempts && !user; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, LISTENING.authRetryMs));
    const sessionResult = await authCall(() => supabase.auth.getSession());
    user = sessionResult?.data?.session?.user ?? null;
    if (user) break;
    if (!sessionResult?.error) { authDefinitiveSignedOut = true; break; }
    const refreshed = await authCall(() => supabase.auth.refreshSession());
    user = refreshed?.data?.session?.user ?? null;
    const refreshError = refreshed?.error?.message ?? "";
    if (!user && /invalid|refresh token|not found/i.test(refreshError)) {
      authDefinitiveSignedOut = true; break;
    }
  }
  if (!user) {
    if (authDefinitiveSignedOut) {
      const signInUrl = new URL("/signin", location.href);
      signInUrl.searchParams.set("return", `${location.pathname}${location.search}`);
      location.replace(signInUrl.href);
      return;
    }
    root.innerHTML = `<section class="listen-card"><h2>Checking your session…</h2><p>Your session could not be verified just now. You have not been signed out.</p><p><button type="button" class="listen-btn listen-btn-primary" data-auth-retry>Try again</button></p></section>`;
    root.querySelector("[data-auth-retry]")?.addEventListener("click", () => void init());
    return;
  }
  const ensuredProfile = await ensureUsername({ supabase, user });
  const { data: profile } = await Promise.race([
    supabase.from(TABLES.userProfiles).select("username").eq("id", user.id).maybeSingle(),
    new Promise((resolve) => setTimeout(() => resolve({ data: null }), LISTENING.joinTimeoutMs))]);
  // Member chips, host line, chat and queue labels show @username.
  const identityHandle = identityLabel({ username: profile?.username ?? ensuredProfile?.username }, "Listener");
  // Stored labels from old clients may still hold display names;
  // only @handles may render, anything else is generic.
  const safeLabel = (value) => typeof value === "string" && value.startsWith("@") ? value : "Listener";

  let room = null, queue = [], queueVotes = [], messages = [], playedHistory = [], skipVotes = [], members = [], channel = null, player = null, playerReady = false;
  let joiningCode = null, creatingRoom = false, enterSeq = 0;
  let myRoom = null, myRoomMembers = 0, lobbyTimer = null, lobbyRefreshing = false; // host's one active room, if any
  // Session storage survives internal navigation and refresh in this
  // tab, but is cleared when the website/tab is closed. Only manual
  // Leave/End (or the room ending) clears it sooner.
  const savedRoomCode = () => { try { return sessionStorage.getItem(STORAGE_KEYS.jamRoom); } catch { return null; } };
  const saveRoomCode = (code) => { try { sessionStorage.setItem(STORAGE_KEYS.jamRoom, code); } catch { /* storage unavailable */ } };
  const clearSavedRoomCode = () => { try { sessionStorage.removeItem(STORAGE_KEYS.jamRoom); sessionStorage.removeItem(STORAGE_KEYS.jamRoomState); } catch { /* storage unavailable */ } };
  // Cache the last known room state for this tab so the handy bar on
  // other sections can resume playback instantly on navigation,
  // before it re-fetches and reconciles the room row.
  const saveRoomSnapshot = () => {
    if (!room?.code) return;
    try {
      const snapshot = {};
      for (const field of ["code", "host_id", "provider", "video_id", "track_url",
        "track_title", "track_subtitle", "track_thumbnail", "track_duration_seconds",
        "is_playing", "position_seconds", "state_updated_at", "expires_at", "is_public"])
        snapshot[field] = room[field] ?? null;
      sessionStorage.setItem(STORAGE_KEYS.jamRoomState,
        JSON.stringify({ code: room.code, savedAt: Date.now(), room: snapshot }));
    } catch { /* storage unavailable */ }
  };
  let endedTrackKey = null, endedHandling = false;
  // Playback echo guard: applyingRemoteUntil is a deadline (not a
  // boolean a stray timeout can clear early), playerSettled means
  // this device's player has actually reached the room position and
  // play/pause state, and loadedVideoKey stops member/heartbeat
  // re-renders from reloading the video that is already playing.
  let applyingRemoteUntil = 0, playerSettled = false, loadedVideoKey = null;
  let driftTimer = null, clockTimer = null, memberTimer = null;
  let subscribeSeq = 0, youtubeApiRequested = false;
  let lastSeekAt = 0, lastPlayCommandAt = 0, lastCommandRoomPlaying = null;
  let lastLoadAttemptKey = null, lastLoadAttemptAt = 0;
  // Autoplay resume (mobile): returning to Jam reloads the page, so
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
  let controlsSignature = null, nowMetaSignature = null;
  const markApplyingRemote = (ms = LISTENING.applyingMs) => {
    applyingRemoteUntil = Math.max(applyingRemoteUntil, Date.now() + ms);
  };
  const isApplyingRemote = () => Date.now() < applyingRemoteUntil;
  const currentVideoKey = () => room?.video_id ? `${room.code}|${room.video_id}` : null;
  let syncNeeded = true;
  let searchResults = [], searchTimer = null;
  let searchSeq = 0, searchAbort = null, lastSearchKey = null, inFlightSearchKey = null;
  // No Jam await may hang the UI: every network call races a timeout.
  const withTimeout = (promise, ms = LISTENING.joinTimeoutMs) => Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => setTimeout(
      () => resolve({ data: null, error: new Error("timeout") }), ms)),
  ]);

  const isHost = () => room && room.host_id === user.id;
  const activeSearchMeta = () => LISTENING.search;
  const expectedPosition = () => {
    if (!room) return 0;
    const elapsed = room.is_playing
      ? Math.max(0, (Date.now() - new Date(room.state_updated_at).getTime()) / 1000) : 0;
    const pos = Math.max(0, (Number(room.position_seconds) || 0) + elapsed);
    return room.track_duration_seconds ? Math.min(pos, room.track_duration_seconds) : pos;
  };
  // Duration for rendering the playbar: the live player's when it is
  // on this track, else the stored track duration. Rendering must
  // never fall back to 0 just because the player has not reported a
  // duration yet — that flashed the playbar back to 0:00.
  const knownDuration = () =>
    (playerReady && player?.getVideoData?.().video_id === room?.video_id
      ? player.getDuration?.() : 0) || room?.track_duration_seconds || 0;

  // --- Jam Live Rooms + synced lyrics ---------------------------------
  // Copy/URLs/timings: LISTENING.liveRooms / LISTENING.lyrics in
  // config.js. Admin toggles live in site_settings; a missing setting
  // row (pre-migration) means ENABLED, and a missing RPC surfaces an
  // honest unavailable/failed state instead of hiding the feature.
  const LIVE = LISTENING.liveRooms ?? {};
  const LYRICS = LISTENING.lyrics ?? {};
  const SLEEP = LISTENING.sleepTimer ?? {};
  const MYHIST = LISTENING.myHistory ?? {};
  const HISTSEARCH = MYHIST.search ?? {};
  const PLAYLISTS = LISTENING.playlists ?? {};
  const PL = PLAYLISTS.labels ?? {};
  let liveRoomsEnabled = true, lyricsEnabled = true;
  let queueVotingEnabled = true, queueDragEnabled = true, queueAgainEnabled = true, replayEnabled = true, sleepTimerEnabled = true, myHistoryEnabled = true, historySearchEnabled = true, queuePlayNextEnabled = true, playlistsEnabled = true;
  let playlists = [], playlistsState = "loading", playlistsBusy = false, playlistStatus = "";
  let myHistory = [], myHistoryState = "loading", myHistoryHasMore = false, myHistoryBusy = false;
  let historySearchResults = [], historySearchShown = 0, historySearchSeq = 0, historySearchTimer = null;
  let sleepTimerBusy = false, sleepTimerHandledKey = null;
  let publicRooms = [], publicRoomsState = "loading", publicRoomsSignature = null;
  let publicRoomsInFlight = false, settingsInFlight = false;
  let createVisibility = "private", createVisibilityChosen = false;
  let visibilityBusy = false, visibilityTarget = null;
  const hostHandle = (value) => {
    const raw = String(value ?? "").trim().replace(/^@+/, "");
    return /^[A-Za-z0-9._-]{1,40}$/.test(raw) ? `@${raw}` : "Listener";
  };

  async function refreshFeatureSettings() {
    const keys = [SITE_SETTING_KEYS.jamLiveRoomsEnabled,
      SITE_SETTING_KEYS.jamLyricsEnabled,
      SITE_SETTING_KEYS.jamQueueVotingEnabled,
      SITE_SETTING_KEYS.jamQueueDragEnabled,
      SITE_SETTING_KEYS.jamQueueAgainEnabled,
      SITE_SETTING_KEYS.jamReplayEnabled,
      SITE_SETTING_KEYS.jamSleepTimerEnabled,
      SITE_SETTING_KEYS.jamMyHistoryEnabled,
      SITE_SETTING_KEYS.jamHistorySearchEnabled,
      SITE_SETTING_KEYS.jamQueuePlayNextEnabled,
      SITE_SETTING_KEYS.jamPlaylistsEnabled].filter(Boolean);
    if (!keys.length || settingsInFlight) return false;
    settingsInFlight = true;
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.siteSettings)
        .select("key, value").in("key", keys));
      if (error || !data) return false; // keep last known / enabled fallback
      const values = new Map(data.map((row) => [row.key, String(row.value)]));
      const nextLive = values.get(SITE_SETTING_KEYS.jamLiveRoomsEnabled) !== "false";
      const nextLyrics = values.get(SITE_SETTING_KEYS.jamLyricsEnabled) !== "false";
      const nextVoting = values.get(SITE_SETTING_KEYS.jamQueueVotingEnabled) !== "false";
      const nextDrag = values.get(SITE_SETTING_KEYS.jamQueueDragEnabled) !== "false";
      const nextAgain = values.get(SITE_SETTING_KEYS.jamQueueAgainEnabled) !== "false";
      const nextReplay = values.get(SITE_SETTING_KEYS.jamReplayEnabled) !== "false";
      const nextSleep = values.get(SITE_SETTING_KEYS.jamSleepTimerEnabled) !== "false";
      const nextMyHistory = values.get(SITE_SETTING_KEYS.jamMyHistoryEnabled) !== "false";
      const nextHistorySearch = values.get(SITE_SETTING_KEYS.jamHistorySearchEnabled) !== "false";
      const nextPlayNext = values.get(SITE_SETTING_KEYS.jamQueuePlayNextEnabled) !== "false";
      const nextPlaylists = values.get(SITE_SETTING_KEYS.jamPlaylistsEnabled) !== "false";
      const changed = nextLive !== liveRoomsEnabled || nextLyrics !== lyricsEnabled
        || nextVoting !== queueVotingEnabled || nextDrag !== queueDragEnabled
        || nextAgain !== queueAgainEnabled || nextReplay !== replayEnabled
        || nextSleep !== sleepTimerEnabled || nextMyHistory !== myHistoryEnabled
        || nextHistorySearch !== historySearchEnabled
        || nextPlayNext !== queuePlayNextEnabled
        || nextPlaylists !== playlistsEnabled;
      liveRoomsEnabled = nextLive;
      lyricsEnabled = nextLyrics;
      queueVotingEnabled = nextVoting;
      queueDragEnabled = nextDrag;
      queueAgainEnabled = nextAgain;
      replayEnabled = nextReplay;
      sleepTimerEnabled = nextSleep;
      myHistoryEnabled = nextMyHistory;
      historySearchEnabled = nextHistorySearch;
      queuePlayNextEnabled = nextPlayNext;
      playlistsEnabled = nextPlaylists;
      return changed;
    } finally { settingsInFlight = false; }
  }

  async function refreshPublicRooms() {
    if (!liveRoomsEnabled || room || publicRoomsInFlight || document.hidden) return;
    if (!RPCS.listPublicJamRooms) {
      publicRoomsState = "unavailable";
      renderLiveRooms(true);
      return;
    }
    publicRoomsInFlight = true;
    try {
      const { data, error } = await withTimeout(supabase.rpc(RPCS.listPublicJamRooms));
      if (room) return; // joined a room while the list was loading
      if (error) {
        // Keep a previously loaded list on a transient failure; only
        // claim unavailable when there is nothing honest to show.
        if (!publicRooms.length) {
          publicRoomsState = "unavailable";
          renderLiveRooms(true);
        }
        return;
      }
      const rows = Array.isArray(data) ? data
        : (Array.isArray(data?.rooms) ? data.rooms : []);
      const seen = new Set();
      const now = Date.now();
      publicRooms = rows
        .filter((row) => row && /^\d+$/.test(String(row.code ?? ""))
          && !seen.has(String(row.code)) && seen.add(String(row.code)))
        .filter((row) => !row.expires_at
          || new Date(row.expires_at).getTime() > now)
        .filter((row) => String(row.code) !== String(myRoom?.code ?? ""))
        .sort((a, b) => (Boolean(b.is_playing) - Boolean(a.is_playing))
          || ((Number(b.member_count) || 0) - (Number(a.member_count) || 0)));
      publicRoomsState = "ready";
      renderLiveRooms();
    } finally { publicRoomsInFlight = false; }
  }

  function renderLiveRooms(force = false) {
    const el = root.querySelector("[data-live-rooms]");
    if (!el) return;
    if (!liveRoomsEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const signature = JSON.stringify([publicRoomsState, joiningCode,
      publicRooms.map((row) => [row.code, row.host_username, row.track_title,
        row.track_subtitle, row.track_thumbnail, row.is_playing, row.member_count])]);
    if (!force && signature === publicRoomsSignature && el.children.length) return;
    publicRoomsSignature = signature;
    let body;
    if (publicRoomsState === "loading")
      body = `<p class="listen-status listen-status-flush" role="status">Loading…</p>`;
    else if (publicRoomsState === "unavailable")
      body = `<p class="listen-status listen-status-flush" role="status">${esc(LIVE.unavailableText ?? LIVE.emptyText ?? "")}</p>`;
    else if (!publicRooms.length)
      body = `<p class="listen-status listen-status-flush">${esc(LIVE.emptyText ?? "")}</p>`;
    else
      body = `<ul class="listen-live-list">${publicRooms.map((row) => {
        const host = hostHandle(row.host_username);
        const title = row.track_title || host;
        const meta = [host,
          `${Math.max(0, Number(row.member_count) || 0)} ${LIVE.membersLabel ?? ""}`.trim(),
          row.is_playing ? LIVE.playingLabel : LIVE.pausedLabel,
          row.track_subtitle].filter(Boolean).join(" · ");
        const joining = joiningCode === String(row.code);
        return `<li class="listen-live-room">
          <span class="listen-live-main">
            ${row.track_thumbnail
              ? `<img class="listen-thumb" src="${esc(row.track_thumbnail)}" alt="" loading="lazy">`
              : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
            <span class="listen-result-text"><strong>${esc(title)}</strong>
            <small>${esc(meta)}</small></span>
          </span>
          <button type="button" class="listen-btn listen-btn-primary" data-live-join="${esc(row.code)}"
            aria-label="${esc(`${LIVE.joinLabel ?? ""} ${host}`)}" ${joiningCode ? "disabled" : ""}>${esc(joining ? "Joining…" : (LIVE.joinLabel ?? ""))}</button>
        </li>`;
      }).join("")}</ul>`;
    el.innerHTML = `<div class="listen-live-head"><h2>${esc(LIVE.title ?? "")}</h2><span class="listen-live-dot" aria-hidden="true"></span></div>${body}`;
    el.querySelectorAll("[data-live-join]").forEach((btn) =>
      btn.addEventListener("click", () => void joinRoom(btn.dataset.liveJoin)));
  }

  // --- Recently played by you (personal Jam history) --------------
  // Plain-text list on the lobby, own rows only (RLS), Load more
  // pages through everything with no display cap.
  async function refreshMyHistory(append = false) {
    if (!myHistoryEnabled || room || myHistoryBusy) return;
    myHistoryBusy = true;
    try {
      const pageSize = MYHIST.pageSize ?? 20;
      const from = append ? myHistory.length : 0;
      const { data, error } = await withTimeout(supabase.from(TABLES.jamMyHistory)
        .select("*").eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .range(from, from + pageSize));
      if (room) return;
      if (error || !data) {
        if (!myHistory.length) myHistoryState = "unavailable";
        renderMyHistory();
        return;
      }
      myHistoryHasMore = data.length > pageSize;
      const rows = data.slice(0, pageSize);
      myHistory = append ? [...myHistory, ...rows] : rows;
      myHistoryState = "ready";
      renderMyHistory();
    } finally { myHistoryBusy = false; }
  }

  function renderMyHistory() {
    const el = root.querySelector("[data-my-history]");
    if (!el) return;
    if (!myHistoryEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const when = (value) => {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? ""
        : date.toLocaleDateString(undefined,
          { day: "numeric", month: "short" });
    };
    let body;
    if (myHistoryState === "loading" && !myHistory.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(MYHIST.loadingText ?? "")}</p>`;
    else if (myHistoryState === "unavailable" && !myHistory.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(MYHIST.unavailableText ?? "")}</p>`;
    else if (!myHistory.length)
      body = `<p class="listen-status listen-status-flush">${esc(MYHIST.emptyText ?? "")}</p>`;
    else
      body = `<ul class="listen-queue">${myHistory.map((item) => `<li>
        <span class="listen-queue-main">${trackMetaHtml(item,
          ` · ${esc(item.action === "played" ? (MYHIST.playedLabel ?? "") : (MYHIST.queuedLabel ?? ""))}${when(item.created_at) ? ` · ${esc(when(item.created_at))}` : ""}`)}</span>
      </li>`).join("")}</ul>`
        + (myHistoryHasMore
          ? `<button type="button" class="listen-btn" data-my-history-more>${esc(MYHIST.loadMoreLabel ?? "")}</button>` : "");
    el.innerHTML = `<h2>${esc(MYHIST.title ?? "")}</h2>${body}`;
    el.querySelector("[data-my-history-more]")?.addEventListener("click",
      () => void refreshMyHistory(true));
  }

  // --- Search your Jam history (in room) + Queue again -------------
  // Own rows only (RLS). Matches title/subtitle, newest first,
  // duplicate songs shown once; Load more pages through all
  // matches (no display cap). Queue again uses the same path as
  // Recently played.
  function renderHistorySearch(status = "") {
    const list = root.querySelector("[data-history-search-results]");
    const statusEl = root.querySelector("[data-history-search-status]");
    if (!list) return;
    if (statusEl) statusEl.textContent = status;
    const shown = historySearchResults.slice(0, historySearchShown);
    list.innerHTML = shown.map((item) => `<li>
      <span class="listen-queue-main">${trackMetaHtml(item,
        ` \u00b7 ${esc(item.action === "played" ? (MYHIST.playedLabel ?? "") : (MYHIST.queuedLabel ?? ""))}`)}</span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-history-requeue="${esc(item.id)}">${esc(LISTENING.queue.againLabel)}</button>
      </span></li>`).join("")
      + (historySearchShown < historySearchResults.length
        ? `<li><button type="button" class="listen-btn" data-history-search-more>${esc(MYHIST.loadMoreLabel ?? "")}</button></li>` : "");
    list.querySelector("[data-history-search-more]")?.addEventListener("click", () => {
      historySearchShown += HISTSEARCH.pageSize ?? 20;
      renderHistorySearch(statusEl?.textContent ?? "");
    });
    list.querySelectorAll("[data-history-requeue]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const item = historySearchResults.find((h) => String(h.id) === btn.dataset.historyRequeue);
        if (!item || btn.disabled || !room) return;
        btn.disabled = true; btn.textContent = LISTENING.queue.againBusyLabel;
        const alreadyQueued = queue.some((q) => trackKey(q) === trackKey(item));
        const ok = !alreadyQueued && await addParsedTrack({ provider: item.provider, videoId: item.video_id,
          url: item.track_url, title: item.track_title, subtitle: item.track_subtitle,
          thumbnail: item.track_thumbnail, durationSeconds: item.duration_seconds },
          "queue", { allowCurrent: true });
        if (ok && RPCS.recordJamHistorySearch)
          void supabase.rpc(RPCS.recordJamHistorySearch,
            { p_action: "requeue", p_room_code: room.code });
        btn.textContent = ok ? LISTENING.queue.againDoneLabel
          : alreadyQueued ? LISTENING.queue.againAlreadyLabel
          : LISTENING.queue.againFailedLabel;
        setTimeout(() => { btn.disabled = false; btn.textContent = LISTENING.queue.againLabel; },
          LISTENING.requeueFeedbackMs);
      }));
  }

  async function runHistorySearch(query) {
    const seq = ++historySearchSeq;
    if (!historySearchEnabled || !myHistoryEnabled || !room) return;
    renderHistorySearch(HISTSEARCH.searchingText ?? "");
    const pattern = `"%${query.replace(/[%_\\"]/g, "\\$&")}%"`;
    const { data, error } = await withTimeout(fetchAllRows((from, to) =>
      supabase.from(TABLES.jamMyHistory).select("*").eq("user_id", user.id)
        .or(`track_title.ilike.${pattern},track_subtitle.ilike.${pattern}`)
        .order("created_at", { ascending: false }).range(from, to)));
    if (seq !== historySearchSeq || !room) return;
    if (error || !data) {
      historySearchResults = []; historySearchShown = 0;
      renderHistorySearch(HISTSEARCH.failedText ?? "");
      return;
    }
    const seen = new Set();
    historySearchResults = data.filter((item) => {
      const key = trackKey(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    historySearchShown = HISTSEARCH.pageSize ?? 20;
    if (RPCS.recordJamHistorySearch)
      void supabase.rpc(RPCS.recordJamHistorySearch,
        { p_action: "search", p_room_code: room.code });
    renderHistorySearch(historySearchResults.length ? "" : (HISTSEARCH.emptyText ?? ""));
  }

  // --- Playlists ---------------------------------------------------
  // Personal named lists (own rows only). Save the room queue or
  // its recently played, queue-all into any room you are in,
  // rename/delete, share by code (import copies it). Plain text
  // rows/buttons only; copy from LISTENING.playlists.
  const plFill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  async function refreshPlaylists() {
    if (!playlistsEnabled || playlistsBusy) return;
    playlistsBusy = true;
    try {
      const [listResult, itemsResult] = await Promise.all([
        withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.jamPlaylists)
          .select("*").eq("owner_id", user.id)
          .order("created_at", { ascending: false }).range(from, to))),
        withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.jamPlaylistItems)
          .select("playlist_id").range(from, to))),
      ]);
      if (listResult.error || !listResult.data) {
        if (!playlists.length) playlistsState = "unavailable";
        renderPlaylists(); return;
      }
      const counts = new Map();
      for (const item of itemsResult.data ?? [])
        counts.set(item.playlist_id, (counts.get(item.playlist_id) ?? 0) + 1);
      playlists = listResult.data.map((row) =>
        ({ ...row, count: counts.get(row.id) ?? 0 }));
      playlistsState = "ready";
      renderPlaylists();
    } finally { playlistsBusy = false; }
  }
  function renderPlaylists() {
    const el = root.querySelector("[data-playlists]");
    if (!el) return;
    if (!playlistsEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const typedName = el.querySelector("[data-playlist-name]")?.value ?? "";
    const typedCode = el.querySelector("[data-playlist-code]")?.value ?? "";
    let body;
    if (playlistsState === "loading" && !playlists.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PL.loading ?? "")}</p>`;
    else if (playlistsState === "unavailable" && !playlists.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PL.unavailable ?? "")}</p>`;
    else if (!playlists.length)
      body = `<p class="listen-status listen-status-flush">${esc(PL.empty ?? "")}</p>`;
    else
      body = `<ul class="listen-queue">${playlists.map((item) => `<li>
        <span class="listen-queue-main"><span class="listen-queue-text"><strong>${esc(item.name)}</strong>
        <small>${esc(item.count === 1 ? (PL.song ?? "") : plFill(PL.songs, { count: item.count }))} · ${esc(plFill(PL.code, { code: item.share_code }))}</small></span></span>
        <span class="listen-queue-actions">
          ${room ? `<button type="button" class="listen-btn" data-playlist-queue="${esc(item.id)}">${esc(PL.queueAll ?? "")}</button>` : ""}
          <button type="button" class="listen-btn" data-playlist-copy="${esc(item.share_code)}">${esc(PL.copyCode ?? "")}</button>
          <button type="button" class="listen-btn" data-playlist-rename="${esc(item.id)}">${esc(PL.rename ?? "")}</button>
          <button type="button" class="listen-btn" data-playlist-delete="${esc(item.id)}">${esc(PL.remove ?? "")}</button>
        </span></li>`).join("")}</ul>`;
    el.innerHTML = `${room ? `<h3 class="listen-section-title">${esc(PLAYLISTS.title ?? "")}</h3>` : `<h2>${esc(PLAYLISTS.title ?? "")}</h2>`}
      ${body}
      ${room ? `<form class="listen-form" data-playlist-save>
        <input name="name" data-playlist-name maxlength="${PLAYLISTS.nameMaxLength ?? 60}" autocomplete="off" placeholder="${esc(PL.namePlaceholder ?? "")}" aria-label="${esc(PL.namePlaceholder ?? "")}" value="${esc(typedName)}">
        <button class="listen-btn" type="submit" data-playlist-source="queue">${esc(PL.saveQueue ?? "")}</button>
        <button class="listen-btn" type="submit" data-playlist-source="history">${esc(PL.saveHistory ?? "")}</button>
      </form>` : ""}
      <form class="listen-form" data-playlist-import>
        <input name="code" data-playlist-code maxlength="${PLAYLISTS.codeLength ?? 8}" autocomplete="off" autocapitalize="characters" placeholder="${esc(PL.importPlaceholder ?? "")}" aria-label="${esc(PL.importTitle ?? "")}" value="${esc(typedCode)}">
        <button class="listen-btn" type="submit">${esc(PL.importLabel ?? "")}</button>
      </form>
      <p class="listen-status" data-playlist-status role="status">${esc(playlistStatus)}</p>`;
    el.querySelector("[data-playlist-save]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      void savePlaylist(e.submitter?.dataset.playlistSource ?? "queue",
        new FormData(e.target).get("name")?.toString() ?? "");
    });
    el.querySelector("[data-playlist-import]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      void importPlaylist(new FormData(e.target).get("code")?.toString() ?? "");
    });
    el.querySelectorAll("[data-playlist-queue]").forEach((btn) =>
      btn.addEventListener("click", () => void queuePlaylist(btn)));
    el.querySelectorAll("[data-playlist-copy]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.playlistCopy);
          btn.textContent = PL.copied ?? ""; }
        catch { playlistStatus = plFill(PL.code, { code: btn.dataset.playlistCopy }); renderPlaylists(); }
      }));
    el.querySelectorAll("[data-playlist-rename]").forEach((btn) =>
      btn.addEventListener("click", () => void renamePlaylist(btn.dataset.playlistRename)));
    el.querySelectorAll("[data-playlist-delete]").forEach((btn) =>
      btn.addEventListener("click", () => void deletePlaylist(btn.dataset.playlistDelete)));
  }
  const playlistItem = (item) => ({
    provider: "youtube", video_id: item.video_id ?? null,
    track_url: item.track_url, track_title: item.track_title ?? null,
    track_subtitle: item.track_subtitle ?? null,
    track_thumbnail: item.track_thumbnail ?? null,
    duration_seconds: item.duration_seconds ?? null });
  async function savePlaylist(source, name) {
    if (!playlistsEnabled) { playlistStatus = PL.off ?? ""; renderPlaylists(); return; }
    // Recently played is newest-first; a playlist plays in the
    // order the songs were heard, so save it oldest-first.
    const items = (source === "history" ? [...playedHistory].reverse() : queue)
      .filter((item) => item.track_url).map(playlistItem);
    if (!items.length) {
      playlistStatus = source === "history" ? (PL.historyEmpty ?? "") : (PL.queueEmpty ?? "");
      renderPlaylists(); return;
    }
    if (items.length > (PLAYLISTS.maxItems ?? items.length)) {
      playlistStatus = PL.tooLong ?? ""; renderPlaylists(); return;
    }
    playlistStatus = PL.saving ?? ""; renderPlaylists();
    const { data, error } = await withTimeout(supabase.rpc(RPCS.createJamPlaylist,
      { p_name: name.trim(), p_items: items }));
    if (error || !data) {
      playlistStatus = error?.message?.includes("name") ? error.message : (PL.saveFailed ?? "");
      renderPlaylists(); return;
    }
    playlistStatus = plFill(PL.saved,
      { name: data.name, count: data.count, code: data.shareCode });
    await refreshPlaylists();
  }
  async function queuePlaylist(btn) {
    const item = playlists.find((row) => String(row.id) === btn.dataset.playlistQueue);
    if (!item || !room || btn.disabled) return;
    btn.disabled = true; btn.textContent = PL.queueing ?? "";
    const { data, error } = await withTimeout(supabase.rpc(RPCS.loadJamPlaylist,
      { p_id: item.id, p_room_code: room.code }));
    playlistStatus = error ? (PL.queueFailed ?? "")
      : Number(data) > 0 ? plFill(PL.queued, { count: data, name: item.name })
      : (PL.queuedNone ?? "");
    renderPlaylists();
    if (!error) { void refreshQueue(); void touchActivity(); }
  }
  async function importPlaylist(code) {
    if (!code.trim()) return;
    playlistStatus = PL.importing ?? ""; renderPlaylists();
    const { data, error } = await withTimeout(supabase.rpc(RPCS.importJamPlaylist,
      { p_code: code.trim() }));
    if (error || !data) {
      playlistStatus = PL.importFailed ?? ""; renderPlaylists(); return;
    }
    playlistStatus = data.own ? (PL.importedOwn ?? "")
      : plFill(PL.imported, { name: data.name, count: data.count });
    await refreshPlaylists();
  }
  async function renamePlaylist(id) {
    const item = playlists.find((row) => String(row.id) === String(id));
    if (!item) return;
    const name = prompt(PL.renamePrompt ?? "", item.name);
    if (name == null || !name.trim() || name.trim() === item.name) return;
    const { error } = await withTimeout(supabase.rpc(RPCS.renameJamPlaylist,
      { p_id: item.id, p_name: name.trim() }));
    playlistStatus = error ? (PL.renameFailed ?? "") : (PL.renamed ?? "");
    if (error) renderPlaylists(); else await refreshPlaylists();
  }
  async function deletePlaylist(id) {
    const item = playlists.find((row) => String(row.id) === String(id));
    if (!item || !confirm(plFill(PL.deleteConfirm, { name: item.name }))) return;
    const { error } = await withTimeout(supabase.rpc(RPCS.deleteJamPlaylist,
      { p_id: item.id }));
    playlistStatus = error ? (PL.deleteFailed ?? "") : (PL.deleted ?? "");
    if (error) renderPlaylists(); else await refreshPlaylists();
  }

  function renderVisibility() {
    const isPublic = visibilityBusy ? Boolean(visibilityTarget)
      : Boolean(room?.is_public);
    const label = root.querySelector("[data-visibility-label]");
    if (label)
      label.textContent = liveRoomsEnabled && room
        ? ` · ${isPublic ? (LIVE.publicLabel ?? "") : (LIVE.privateLabel ?? "")}` : "";
    const btn = root.querySelector("[data-visibility]");
    if (btn) {
      btn.hidden = !liveRoomsEnabled || !isHost();
      btn.disabled = visibilityBusy;
      btn.setAttribute("aria-pressed", String(isPublic));
      btn.textContent = isPublic ? (LIVE.makePrivateLabel ?? "")
        : (LIVE.makePublicLabel ?? "");
    }
  }
  const rpcMissing = (error) => Boolean(error)
    && (error.code === "PGRST202" || error.code === "42883"
      || /could not find the function|function .* does not exist|schema cache/i
        .test(error.message ?? ""));
  async function directVisibilityUpdate(code, next) {
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
      .update({ is_public: next }).eq("code", code).eq("host_id", user.id)
      .select("is_public").maybeSingle());
    return !error && Boolean(data) && Boolean(data.is_public) === next;
  }
  // Host-only Public/Private toggle: optimistic, reverted with an
  // honest status if the server refuses. A direct table update is
  // only a fallback for a genuinely missing RPC (pre-migration) —
  // never a way around a server-side refusal.
  async function setRoomVisibility(next) {
    if (!room || !isHost() || visibilityBusy) return false;
    const code = room.code;
    const previous = Boolean(room.is_public);
    if (previous === next) { renderVisibility(); return true; }
    visibilityBusy = true;
    visibilityTarget = next;
    room = { ...room, is_public: next };
    renderVisibility();
    let ok = false;
    try {
      if (RPCS.setJamRoomVisibility) {
        const { data, error } = await withTimeout(supabase.rpc(
          RPCS.setJamRoomVisibility, { p_code: code, p_is_public: next }));
        if (!error && data !== false) ok = true;
        else if (error && rpcMissing(error))
          ok = await directVisibilityUpdate(code, next);
      } else ok = await directVisibilityUpdate(code, next);
    } catch { ok = false; }
    visibilityBusy = false;
    visibilityTarget = null;
    if (room?.code !== code) return ok;
    room = { ...room, is_public: ok ? next : previous };
    saveRoomSnapshot();
    renderVisibility();
    setStatus(ok
      ? (LIVE.visibilitySavedText
        ?? (next ? (LIVE.publicLabel ?? "") : (LIVE.privateLabel ?? "")))
      : (LIVE.visibilityFailedText ?? "Could not change room visibility."));
    return ok;
  }
  // Create-form privacy choice: applied once the new room exists.
  // Only an explicit tap counts, so a room returned by the server
  // (created on another device) is never silently flipped.
  async function enterCreatedRoom(data) {
    await enterRoom(data);
    if (createVisibilityChosen && liveRoomsEnabled && room?.code === data.code
        && Boolean(room.is_public) !== (createVisibility === "public"))
      await setRoomVisibility(createVisibility === "public");
    createVisibilityChosen = false;
  }

  // --- Synced lyrics / karaoke (LRCLIB: no key, CORS-open) ----------
  let lyricsOpen = false, lyricsSeq = 0, lyricsAbort = null;
  let lyricsState = { key: "", status: "idle", lines: [], plain: [],
    artist: "", track: "", activeIndex: -1 };
  const lyricsCache = new Map();
  const lyricsRecorded = new Set();
  let lyricsScrollPauseUntil = 0;
  const lyricsTrackKey = () => room?.track_url
    ? `${trackKey(room)}|${trackTitle(room)}|${trackSubtitle(room)}` : "";
  const cleanChannel = (value) => String(value ?? "")
    .replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "")
    .replace(/\s+official$/i, "").trim();
  const LYRICS_NOISE = /\b(official|video|audio|lyrics?|lyrical|visualiser|visualizer|full song|music video|hd|4k|remaster(?:ed)?|explicit|clean version|m\/?v|teaser|trailer|whatsapp status|status video|slowed|reverb|sped up|nightcore|8d audio|bass boosted|karaoke|instrumental|cover|remix)\b/i;
  function cleanTrackName(value) {
    let text = String(value ?? "")
      .replace(/\[[^\]]*\]|\([^)]*\)/g,
        (match) => LYRICS_NOISE.test(match)
          || /^\W*(from|feat\.?|ft\.?|with)\b/i.test(match)
          || /\b(movie|film|album|soundtrack|motion picture)\b/i.test(match)
          ? " " : match);
    text = text.split("|")[0]; // "Song | Film | Singers" -> Song
    text = text.replace(/\s+[-–—]\s+.*$/,
      (match) => LYRICS_NOISE.test(match) ? "" : match);
    text = text.replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, "");
    return text.replace(/\s+/g, " ")
      .replace(/^[\s\-–—|:]+|[\s\-–—|:]+$/g, "").trim();
  }
  function lyricsGuesses() {
    const rawTitle = String(room?.track_title ?? "").trim();
    const channel = cleanChannel(room?.track_subtitle);
    const guesses = [];
    const add = (artist, track, album = "") => {
      const cleanArtist = LYRICS_NOISE.test(String(artist ?? ""))
        ? "" : cleanChannel(artist);
      const cleanTrack = cleanTrackName(track);
      if (cleanTrack && !guesses.some((guess) =>
        guess.artist.toLowerCase() === cleanArtist.toLowerCase()
        && guess.track.toLowerCase() === cleanTrack.toLowerCase()))
        guesses.push({ artist: cleanArtist, track: cleanTrack,
          album: cleanTrackName(album) });
    };
    const dashParts = rawTitle.split(/\s+[-–—]\s+/)
      .map((part) => part.trim()).filter(Boolean);
    const pipeParts = rawTitle.split("|")
      .map((part) => part.trim()).filter(Boolean);
    if (dashParts.length > 1) {
      add(dashParts[0], dashParts.slice(1).join(" - ")); // Artist - Song
      add(channel, dashParts.slice(1).join(" - "));
      add(dashParts[dashParts.length - 1],
        dashParts.slice(0, -1).join(" - ")); // Song - Artist
    }
    if (pipeParts.length > 1) {
      add(channel, pipeParts[0], pipeParts[1]);
      add(pipeParts[pipeParts.length - 1], pipeParts[0], pipeParts[1]);
    }
    add(channel, rawTitle);
    add("", rawTitle);
    return guesses;
  }
  const normText = (value) => String(value ?? "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  function textScore(want, got) {
    const a = new Set(normText(want).split(" ").filter(Boolean));
    const b = new Set(normText(got).split(" ").filter(Boolean));
    if (!a.size || !b.size) return 0;
    let hit = 0;
    a.forEach((token) => { if (b.has(token)) hit++; });
    const ratio = hit / Math.max(a.size, b.size);
    // "Kesariya" inside "Kesariya (From Brahmastra)" is the same song:
    // full containment of a multi-token name counts as a strong match.
    return hit === Math.min(a.size, b.size) && Math.min(a.size, b.size) >= 2
      ? Math.max(ratio, 0.8) : ratio;
  }
  function scoreLyricsCandidate(item, guess, duration) {
    const titleScore = Math.max(textScore(guess.track, item.trackName),
      textScore(cleanTrackName(room?.track_title), item.trackName));
    const artistScore = guess.artist
      ? Math.max(textScore(guess.artist, item.artistName),
          textScore(cleanChannel(room?.track_subtitle), item.artistName))
      : 0;
    let score = titleScore * 60 + artistScore * 25;
    if (item.syncedLyrics) score += 12;
    else if (item.plainLyrics) score += 4;
    if (duration && item.duration) {
      const diff = Math.abs(duration - Number(item.duration));
      score += diff <= 3 ? 10 : diff <= 10 ? 6 : diff <= 30 ? 0 : -18;
    }
    if (item.instrumental) score += 2;
    return { score, titleScore, artistScore };
  }
  async function fetchLyricsJson(url, signal) {
    const response = await fetch(url,
      { signal, headers: { Accept: "application/json" } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`lyrics ${response.status}`);
    return response.json();
  }
  async function findLyrics(signal) {
    const duration = Math.round(knownDuration()
      || room?.track_duration_seconds || 0) || null;
    const guesses = lyricsGuesses();
    let best = null, sawResponse = false, lastError = null;
    const consider = (item, guess) => {
      if (!item || (!item.syncedLyrics && !item.plainLyrics
          && !item.instrumental)) return;
      // Score against every parse of the YouTube title, not just the
      // guess that produced this query ("Song - Artist" parses both ways).
      const scored = [guess, ...guesses]
        .map((candidate) => scoreLyricsCandidate(item, candidate, duration))
        .sort((a, b) => b.score - a.score)[0];
      // Never show another song's lyrics: demand a real title match.
      if (scored.titleScore < 0.45
          && !(scored.titleScore >= 0.34 && scored.artistScore >= 0.5)) return;
      if (!best || scored.score > best.score) best = { item, ...scored };
    };
    const tryJson = async (url) => {
      try {
        const value = await fetchLyricsJson(url, signal);
        sawResponse = true;
        return value;
      } catch (error) {
        if (error.name === "AbortError") throw error;
        lastError = error;
        return undefined;
      }
    };
    // Search first: it returns full lyrics and tolerates the messy
    // YouTube title; /api/get needs an exact album+duration signature.
    const searches = [];
    guesses.filter((guess) => guess.artist).slice(0, 2).forEach((guess) =>
      searches.push(new URLSearchParams({ track_name: guess.track,
        artist_name: guess.artist })));
    guesses.slice(0, 3).forEach((guess) => searches.push(new URLSearchParams(
      { q: guess.artist ? `${guess.artist} ${guess.track}` : guess.track })));
    if (guesses[0])
      searches.push(new URLSearchParams({ q: guesses[0].track }));
    const seenSearches = new Set();
    for (const params of searches) {
      const searchKey = params.toString();
      if (seenSearches.has(searchKey)) continue;
      seenSearches.add(searchKey);
      const items = await tryJson(`${LYRICS.searchApiUrl}?${params}`);
      if (Array.isArray(items))
        items.slice(0, 20).forEach((item) => consider(item, guesses[0]));
      if (best?.item.syncedLyrics && best.score >= 80) break;
    }
    if (best?.item.syncedLyrics && best.score >= 80) return best.item;
    // Exact-signature lookup as a second chance (album hint from a
    // pipe title when present, duration from the room/player).
    if (duration) {
      for (const guess of guesses.filter((guess) => guess.artist).slice(0, 3)) {
        const params = new URLSearchParams({ artist_name: guess.artist,
          track_name: guess.track, album_name: guess.album ?? "",
          duration: String(duration) });
        const item = await tryJson(`${LYRICS.getApiUrl}?${params}`);
        if (item) consider(item, guess);
        if (best?.item.syncedLyrics && best.score >= 85) break;
      }
    }
    if (!best && lastError && !sawResponse) throw lastError;
    return best?.item ?? null;
  }
  function parseSyncedLyrics(text) {
    const lines = [];
    let offset = 0;
    for (const raw of String(text ?? "").split(/\r?\n/)) {
      const offsetMatch = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
      if (offsetMatch) { offset = Number(offsetMatch[1]) / 1000; continue; }
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!stamps.length) continue;
      const lyric = raw.replace(/\[[^\]]*\]/g, "").trim();
      for (const stamp of stamps)
        lines.push({ time: Math.max(0,
          Number(stamp[1]) * 60 + Number(stamp[2]) + offset), text: lyric });
    }
    lines.sort((a, b) => a.time - b.time);
    return lines
      .filter((line, index) => index === 0
        || line.time !== lines[index - 1].time
        || line.text !== lines[index - 1].text)
      .filter((line, index, all) => line.text
        || index === all.length - 1 || all[index + 1].text);
  }
  function parsePlainLyrics(text) {
    const out = [];
    for (const raw of String(text ?? "").split(/\r?\n/)) {
      const line = raw.trim();
      if (line || (out.length && out[out.length - 1])) out.push(line);
    }
    while (out.length && !out[out.length - 1]) out.pop();
    return out;
  }
  function lyricsResultFromItem(item) {
    if (!item)
      return { status: "notfound", lines: [], plain: [], artist: "", track: "" };
    const base = { artist: item.artistName ?? "", track: item.trackName ?? "" };
    const lines = parseSyncedLyrics(item.syncedLyrics);
    const plain = parsePlainLyrics(item.plainLyrics);
    if (lines.length >= 2) return { ...base, status: "synced", lines, plain };
    if (plain.length) return { ...base, status: "plain", lines: [], plain };
    if (item.instrumental)
      return { ...base, status: "instrumental", lines: [], plain: [] };
    return { ...base, status: "notfound", lines: [], plain: [] };
  }
  function cacheLyrics(key, result) {
    lyricsCache.delete(key);
    lyricsCache.set(key, result);
    const max = LYRICS.cacheMaxEntries ?? 50;
    while (lyricsCache.size > max)
      lyricsCache.delete(lyricsCache.keys().next().value);
  }
  function recordLyricsUse(key, found) {
    if (!key || lyricsRecorded.has(key) || !RPCS.recordJamLyricsUse) return;
    lyricsRecorded.add(key); // once per track, however often reopened
    void withTimeout(supabase.rpc(RPCS.recordJamLyricsUse,
      { p_found: Boolean(found) })).catch(() => {});
  }
  async function loadLyrics(key) {
    const seq = ++lyricsSeq;
    lyricsAbort?.abort(); // stale track fetch never lands
    const controller = new AbortController();
    lyricsAbort = controller;
    const timer = setTimeout(() => controller.abort(),
      LYRICS.timeoutMs ?? LISTENING.searchClientTimeoutMs);
    lyricsScrollPauseUntil = 0;
    lyricsState = { key, status: "loading", lines: [], plain: [],
      artist: "", track: "", activeIndex: -1 };
    renderLyrics();
    try {
      const item = await findLyrics(controller.signal);
      if (seq !== lyricsSeq || lyricsTrackKey() !== key) return;
      const result = lyricsResultFromItem(item);
      cacheLyrics(key, result);
      lyricsState = { key, ...result, activeIndex: -1 };
      recordLyricsUse(key, result.status !== "notfound");
    } catch {
      if (seq !== lyricsSeq || lyricsTrackKey() !== key) return;
      // Timeout/network is unavailable, not "not found": not cached
      // or recorded, so reopening the panel retries honestly.
      lyricsState = { key, status: "unavailable", lines: [], plain: [],
        artist: "", track: "", activeIndex: -1 };
    } finally {
      clearTimeout(timer);
      if (seq === lyricsSeq) renderLyrics();
    }
  }
  const lyricsSourceHtml = (state) =>
    `<p class="listen-lyrics-source">${esc(LYRICS.sourceText ?? "")}${state.artist || state.track ? ` · ${esc([state.artist, state.track].filter(Boolean).join(" — "))}` : ""}</p>`;
  function renderLyrics() {
    const body = root.querySelector("[data-lyrics-body]");
    if (!body) return;
    const state = lyricsState;
    if (state.status === "loading" || state.status === "idle")
      body.innerHTML = `<p class="listen-lyrics-note" role="status">${esc(LYRICS.loadingText ?? "")}</p>`;
    else if (state.status === "notfound")
      body.innerHTML = `<p class="listen-lyrics-note" role="status">${esc(LYRICS.notFoundText ?? "")}</p>`;
    else if (state.status === "unavailable")
      body.innerHTML = `<p class="listen-lyrics-note" role="status">${esc(LYRICS.unavailableText ?? LYRICS.notFoundText ?? "")}</p>`;
    else if (state.status === "instrumental")
      body.innerHTML = `<p class="listen-lyrics-note">${esc(LYRICS.instrumentalText ?? LYRICS.plainText ?? "")}</p>${lyricsSourceHtml(state)}`;
    else if (state.status === "plain")
      body.innerHTML = `<p class="listen-lyrics-note">${esc(LYRICS.plainText ?? "")}</p><div class="listen-lyrics-lines" data-lyrics-lines>${state.plain.map((line) => `<p class="listen-lyrics-line">${esc(line) || "&nbsp;"}</p>`).join("")}</div>${lyricsSourceHtml(state)}`;
    else
      body.innerHTML = `<div class="listen-lyrics-lines" data-lyrics-lines>${state.lines.map((line, index) => `<p class="listen-lyrics-line" data-lyrics-line="${index}">${esc(line.text) || "&nbsp;"}</p>`).join("")}</div>${lyricsSourceHtml(state)}`;
    const linesEl = body.querySelector("[data-lyrics-lines]");
    const pauseScroll = () => {
      lyricsScrollPauseUntil = Date.now() + (LYRICS.timeoutMs ?? 0);
    };
    linesEl?.addEventListener("wheel", pauseScroll, { passive: true });
    linesEl?.addEventListener("touchmove", pauseScroll, { passive: true });
    if (state.status === "synced") updateLyricsHighlight(true);
  }
  function updateLyricsHighlight(force = false) {
    if (!lyricsOpen || lyricsState.status !== "synced"
        || lyricsState.key !== lyricsTrackKey()) return;
    const position = expectedPosition()
      + (Number(LYRICS.lineOffsetSeconds) || 0);
    const lines = lyricsState.lines;
    let low = 0, high = lines.length - 1, active = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= position) { active = mid; low = mid + 1; }
      else high = mid - 1;
    }
    if (active === lyricsState.activeIndex && !force) return;
    lyricsState.activeIndex = active;
    const container = root.querySelector("[data-lyrics-lines]");
    if (!container) return;
    container.querySelectorAll("[data-lyrics-line]").forEach((el, index) => {
      el.classList.toggle("listen-lyrics-active", index === active);
      if (index === active) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    });
    if (active < 0 || Date.now() < lyricsScrollPauseUntil) return;
    const el = container.children[active];
    if (!el) return;
    const top = el.offsetTop - container.clientHeight / 2
      + el.clientHeight / 2;
    const reduceMotion = window.matchMedia
      ?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({ top: Math.max(0, top),
      behavior: reduceMotion ? "auto" : "smooth" });
  }
  function syncLyricsPanel({ retry = false } = {}) {
    const panel = root.querySelector("[data-lyrics]");
    if (!panel) return;
    const key = lyricsTrackKey();
    panel.hidden = !lyricsEnabled || !key;
    if (panel.hidden) {
      if (lyricsState.key && lyricsState.key !== key) {
        lyricsSeq++;
        lyricsAbort?.abort();
      }
      return;
    }
    const toggle = panel.querySelector("[data-lyrics-toggle]");
    if (toggle) {
      toggle.textContent = lyricsOpen ? (LYRICS.hideLabel ?? "")
        : (LYRICS.showLabel ?? "");
      toggle.setAttribute("aria-expanded", String(lyricsOpen));
    }
    const body = panel.querySelector("[data-lyrics-body]");
    if (body) body.hidden = !lyricsOpen;
    if (!lyricsOpen) return; // fetch/record only when actually viewed
    if (lyricsState.key === key && lyricsState.status !== "idle"
        && !(retry && lyricsState.status === "unavailable")) {
      if (lyricsState.status === "synced") updateLyricsHighlight(true);
      return;
    }
    if (lyricsCache.has(key)) {
      const result = lyricsCache.get(key);
      cacheLyrics(key, result); // LRU touch
      lyricsState = { key, ...result, activeIndex: -1 };
      recordLyricsUse(key, result.status !== "notfound");
      renderLyrics();
      return;
    }
    void loadLyrics(key);
  }


  function markAudible() {
    audibleConfirmed = true;
    mutedResume = false;
    clearTimeout(unmuteCheckTimer);
    updatePlaybackControls();
    updateSyncVisibility();
  }
  function tryUnmute() {
    if (!playerReady || !room?.is_playing || unmuteBlocked) return;
    try {
      player.unMute();
      player.setVolume(LISTENING.autoplay.resumeVolume);
    } catch { /* player not ready for volume yet */ }
    clearTimeout(unmuteCheckTimer);
    unmuteCheckTimer = setTimeout(() => {
      if (!room?.is_playing || !playerReady) return;
      const states = window.YT?.PlayerState;
      const state = player.getPlayerState?.();
      if (!states || (state !== states.PLAYING && state !== states.BUFFERING)) return;
      if (playerMuted()) { mutedResume = true; updatePlaybackControls(); }
      else markAudible();
    }, LISTENING.autoplay.unmuteCheckMs);
  }
  function prepareAudio(force = false, mutedFirst = false) {
    if (!playerReady) return;
    if (!mutedFirst && (force || gestureSeen || audibleConfirmed)) {
      try {
        player.unMute();
        player.setVolume(LISTENING.autoplay.resumeVolume);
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
    if (!room?.is_playing || !room?.track_url || audibleConfirmed) return;
    if (!playerReady) { createPlayer(); return; }
    markApplyingRemote();
    prepareAudio(true);
    const duration = knownDuration();
    const target = duration
      ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
    if (Math.abs((player.getCurrentTime?.() || 0) - target) >
        LISTENING.driftThresholdSeconds)
      player.seekTo(target, true);
    player.playVideo();
    tryUnmute();
    updatePlaybackControls();
  }
  const onFirstGesture = (event) => {
    gestureSeen = true;
    // Room controls handle their own tap in their click handler;
    // resuming here too would make Play-then-Pause in one tap.
    if (event.target?.closest?.("[data-toggle],[data-sync],[data-next],[data-vote-skip]"))
      return;
    resumeAudibleInGesture();
  };
  document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
  document.addEventListener("keydown", onFirstGesture, { capture: true });

  async function refreshMyRoom() {
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
      .select("*").eq("host_id", user.id)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }).limit(1).maybeSingle());
    if (error) return myRoom; // transient failure must not hide a live room
    myRoom = data ?? null;
    myRoomMembers = 0;
    if (myRoom) {
      const { count } = await withTimeout(supabase.from(TABLES.listeningMembers)
        .select("user_id", { count: "exact", head: true })
        .eq("room_code", myRoom.code)
        .gt("last_seen_at", new Date(Date.now() - LISTENING.memberStaleMs).toISOString()));
      myRoomMembers = Math.max(1, count ?? 0); // host always counts
    }
    return myRoom;
  }

  const expiryText = (roomRow) => {
    const mins = Math.max(0, Math.round((new Date(roomRow.expires_at) - Date.now()) / 60000));
    const at = new Date(roomRow.expires_at)
      .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    return `Auto-closes in ${mins} min (${at}) if inactive`;
  };

  function myRoomHtml() {
    if (!myRoom) return "";
    const track = myRoom.track_url
      ? `${trackTitle(myRoom)}${trackSubtitle(myRoom) ? ` · ${trackSubtitle(myRoom)}` : ""} · ${myRoom.is_playing ? "Playing" : "Paused"}`
      : `No song yet`;
    return `
      <section class="listen-card listen-my-room">
        <div class="listen-my-room-head">
          <h2>Your active room</h2>
          <span class="listen-code">${esc(myRoom.code)}</span>
        </div>
        <div class="listen-my-room-meta">
          <p>${esc(track)}</p>
          <p>${myRoomMembers} in room${liveRoomsEnabled ? ` · ${esc(myRoom.is_public ? (LIVE.publicLabel ?? "") : (LIVE.privateLabel ?? ""))}` : ""} · ${esc(expiryText(myRoom))}</p>
          <p>You can create a new room after this one ends or expires.</p>
        </div>
        <div class="listen-my-room-actions">
          <button class="listen-btn listen-btn-primary" type="button" data-enter-my-room>Enter room</button>
          <button class="listen-btn" type="button" data-end-my-room>End room</button>
        </div>
      </section>`;
  }

  const myRoomSignature = () => myRoom
    ? [myRoom.code, myRoomMembers, myRoom.track_url, myRoom.track_title, myRoom.is_playing, myRoom.is_public,
       Math.round((new Date(myRoom.expires_at) - Date.now()) / 60000)].join("|")
    : "";
  // A room created on another device (same account) must appear here
  // without a manual reload: poll while in the lobby, and refresh on
  // focus / tab return / BFCache restore. Re-render only on change,
  // preserving the typed join code, status and Create open state.
  async function refreshLobby() {
    if (room || creatingRoom || joiningCode || lobbyRefreshing || document.hidden) return;
    lobbyRefreshing = true;
    try {
      const before = myRoomSignature();
      const beforeSettings = `${liveRoomsEnabled}|${lyricsEnabled}|${myHistoryEnabled}|${playlistsEnabled}`;
      const typed = root.querySelector("[data-join-code]")?.value ?? "";
      const status = root.querySelector(".listen-lobby + .listen-status")?.textContent ?? "";
      const createOpen = root.querySelector(".listen-create")?.open ?? false;
      await Promise.all([refreshMyRoom(), refreshFeatureSettings(),
        refreshPublicRooms()]);
      if (room) return;
      if (myRoomSignature() === before
          && `${liveRoomsEnabled}|${lyricsEnabled}|${myHistoryEnabled}|${playlistsEnabled}` === beforeSettings) {
        renderLiveRooms(); // in place: typed code / Create stay untouched
        return;
      }
      renderLobby(status, { code: typed, skipLiveFetch: true });
      // Settings may have just switched Live Rooms on during the
      // parallel refresh above, before the section existed.
      if (liveRoomsEnabled) void refreshPublicRooms();
      const details = root.querySelector(".listen-create");
      if (details && createOpen) details.open = true;
    } finally { lobbyRefreshing = false; }
  }

  function renderLobby(status = "", { autoJoin = false, code = "", skipLiveFetch = false } = {}) {
    clearInterval(lobbyTimer);
    lobbyTimer = setInterval(() => void refreshLobby(), LIVE.refreshMs ?? LISTENING.lobbyRefreshMs);
    // Expired rooms are hidden by RLS; do not delete from the client
    // (a skewed device clock could match live host rooms).
    root.innerHTML = `
    <div class="listen-lobby">
      ${myRoomHtml()}
      ${myRoom ? "" : `<details class="listen-card listen-create">
        <summary><span>Create a room</span><span class="listen-chevron" aria-hidden="true"></span></summary>
        <p>You become the host. Everyone in the room can add, drag to reorder, vote for queued songs, remove, play, pause, seek and skip. A random 6 digit room code is generated for you to share. Rooms auto-close after 60 minutes of inactivity.</p>
        <form class="listen-form" data-create>
          ${liveRoomsEnabled ? `<div class="listen-visibility-choice" role="group" aria-label="${esc(LIVE.title ?? "")}">
            <button class="listen-btn" type="button" data-create-visibility="private" aria-pressed="${createVisibility === "private"}">${esc(LIVE.privateLabel ?? "")}</button>
            <button class="listen-btn" type="button" data-create-visibility="public" aria-pressed="${createVisibility === "public"}">${esc(LIVE.publicLabel ?? "")}</button>
          </div>
          <p class="listen-status listen-visibility-note">${esc(LIVE.privateLabel ?? "")} rooms need the code. ${esc(LIVE.publicLabel ?? "")} rooms appear in ${esc(LIVE.title ?? "")} for anyone to join.</p>` : ""}
          <button class="listen-btn listen-btn-primary" type="submit" data-create-btn>Create room</button>
        </form>
      </details>`}
      <section class="listen-card"><h2>Join a room</h2>
        <p>Enter the 6 digit code your friend shared.</p>
        <form class="listen-form" data-join>
          <input name="code" data-join-code maxlength="${LISTENING.codeLength}" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" placeholder="Room code (6 digits)" aria-label="Room code" value="${esc(code)}" required>
          <button class="listen-btn listen-btn-primary" type="submit" data-join-btn>Join</button>
        </form>
      </section>
      ${liveRoomsEnabled ? `<section class="listen-card listen-live" data-live-rooms aria-label="${esc(LIVE.title ?? "")}"></section>` : ""}
      ${myHistoryEnabled ? `<section class="listen-card" data-my-history aria-label="${esc(MYHIST.title ?? "")}"></section>` : ""}
      ${playlistsEnabled ? `<section class="listen-card" data-playlists aria-label="${esc(PLAYLISTS.title ?? "")}"></section>` : ""}
      <div data-multi-speaker></div>
    </div>
    <p class="listen-status" role="status">${esc(status)}</p>
    `;
    root.querySelector("[data-create]")?.addEventListener("submit", (e) => { e.preventDefault(); void createRoom(); });
    root.querySelectorAll("[data-create-visibility]").forEach((btn) =>
      btn.addEventListener("click", () => {
        createVisibility = btn.dataset.createVisibility;
        createVisibilityChosen = true;
        root.querySelectorAll("[data-create-visibility]").forEach((other) =>
          other.setAttribute("aria-pressed", String(other === btn)));
      }));
    renderLiveRooms(true);
    renderMyHistory();
    renderPlaylists();
    if (playlistsEnabled) void refreshPlaylists();
    if (myHistoryEnabled) void refreshMyHistory();
    if (!skipLiveFetch) void refreshPublicRooms();
    root.querySelector("[data-enter-my-room]")?.addEventListener("click", () => { if (myRoom) void enterRoom(myRoom); });
    root.querySelector("[data-end-my-room]")?.addEventListener("click", () => void endMyRoom());
    const joinInput = root.querySelector("[data-join-code]");
    joinInput.addEventListener("input", () => {
      joinInput.value = joinInput.value.replace(/\D/g, "").slice(0, LISTENING.codeLength);
    });
    void mountMultiSpeaker(root.querySelector("[data-multi-speaker]"), supabase);
    root.querySelector("[data-join]").addEventListener("submit", (e) => {
      e.preventDefault();
      void joinRoom(joinInput.value);
    });
    // Auto-rejoin only on first load. Re-rendering the lobby after a
    // failed manual join / leave must never retry the saved or URL
    // code: that looped forever on mobile, wiping the typed code.
    if (autoJoin) {
      const codeParam = new URLSearchParams(location.search).get("room") || savedRoomCode();
      if (codeParam) void joinRoom(codeParam);
    }
  }

  async function createRoom() {
    if (creatingRoom || room) return;
    if (myRoom) { void enterRoom(myRoom); return; }
    creatingRoom = true;
    const seq = ++enterSeq; // supersede any pending auto-rejoin
    const btn = root.querySelector("[data-create-btn]");
    if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }
    try {
      // Server enforces one active room per host and returns the
      // existing room instead of creating a second one. The insert
      // can land in the DB long before the RPC response reaches the
      // browser (slow auth lock / network), which left the button
      // stuck on "Creating…" even though the room existed. So race
      // the RPC against polling for the created room and enter as
      // soon as either path sees it.
      const rpc = withTimeout(
        supabase.rpc(RPCS.createListeningRoom, { p_host_name: identityHandle }),
        LISTENING.createTimeoutMs);
      const deadline = Date.now() + LISTENING.createTimeoutMs;
      let rpcResult = null, pollInFlight = null;
      rpc.then((result) => { rpcResult = result; });
      while (!room && seq === enterSeq) {
        const winner = await Promise.race([
          rpc.then((result) => ({ result })),
          new Promise((resolve) => setTimeout(
            () => resolve({ poll: true }), LISTENING.createPollMs)),
        ]);
        if (winner.result) { rpcResult = winner.result; break; }
        if (Date.now() >= deadline) break;
        // Poll in the background of the race: refreshMyRoom has its
        // own timeout, so cap this wait at one poll interval too.
        pollInFlight ??= refreshMyRoom().finally(() => { pollInFlight = null; });
        await Promise.race([
          pollInFlight,
          new Promise((resolve) => setTimeout(resolve, LISTENING.createPollMs)),
        ]);
        if (myRoom && seq === enterSeq && !room) { await enterCreatedRoom(myRoom); return; }
        if (rpcResult) break;
      }
      if (room || seq !== enterSeq) return;
      const { data, error } = rpcResult ?? await rpc;
      if (data && !error) {
        myRoom = data;
        await enterCreatedRoom(data);
        return;
      }
      // RPC timed out / errored: the room may still exist. Check
      // once, but never leave "Creating…" on screen while checking.
      renderLobby("Checking whether your room was created…");
      await Promise.race([
        refreshMyRoom(),
        new Promise((resolve) => setTimeout(resolve, LISTENING.createPollMs * 3)),
      ]);
      if (room || seq !== enterSeq) return;
      if (myRoom) { await enterCreatedRoom(myRoom); return; }
      renderLobby(error?.message === "timeout"
        ? "Creating timed out. Check your connection and try again."
        : `Could not create a room (${error?.message ?? "no room returned"}). Try again.`);
    } catch (error) {
      if (!room && seq === enterSeq)
        renderLobby(`Could not create a room (${error.message}). Try again.`);
    } finally {
      creatingRoom = false;
      const stuck = root.querySelector("[data-create-btn]");
      if (!room && stuck?.disabled) {
        stuck.disabled = false;
        stuck.textContent = "Create room";
      }
    }
  }

  async function endMyRoom() {
    if (!myRoom || !confirm("End your room for everyone?")) return;
    await supabase.from(TABLES.listeningRooms).delete().eq("code", myRoom.code);
    if (savedRoomCode() === myRoom.code) clearSavedRoomCode();
    myRoom = null; myRoomMembers = 0;
    renderLobby("Room ended. You can create a new one now.");
  }

  async function joinRoom(rawCode) {
    const code = String(rawCode ?? "").replace(/\D/g, "").slice(0, LISTENING.codeLength);
    if (joiningCode || room?.code === code) return;
    if (code.length !== LISTENING.codeLength) {
      renderLobby("Enter the 6 digit room code.", { code });
      return;
    }
    joiningCode = code;
    const seq = ++enterSeq;
    const btn = root.querySelector("[data-join-btn]");
    const input = root.querySelector("[data-join-code]");
    if (btn) { btn.disabled = true; btn.textContent = "Joining…"; }
    if (input) input.disabled = true;
    root.querySelectorAll("[data-live-join]").forEach((liveBtn) => {
      liveBtn.disabled = true;
      if (liveBtn.dataset.liveJoin === code) liveBtn.textContent = "Joining…";
    });
    if (myRoom?.code === code) { joiningCode = null; await enterRoom(myRoom); return; }
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
        .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle());
      if (seq !== enterSeq || room) return; // superseded by create/manual join
      if (error || !data) {
        if (savedRoomCode() === code) clearSavedRoomCode();
        if (new URLSearchParams(location.search).get("room") === code) {
          try { history.replaceState(null, "", "listen"); } catch { /* URL cleanup only */ }
        }
        renderLobby(error?.message === "timeout"
          ? "Joining timed out. Check your connection and try again."
          : error
            ? `Could not join right now (${error.message}). Try again.`
            : "That room code was not found, or the room has ended.", { code });
        return;
      }
      await enterRoom(data);
    } catch (error) {
      if (!room) renderLobby(`Could not join right now (${error.message}). Try again.`, { code });
    } finally { joiningCode = null; }
  }

  async function heartbeatMember() {
    if (!room) return false;
    const row = {
      room_code: room.code, user_id: user.id, display_name: identityHandle,
      is_host: isHost(), last_seen_at: new Date().toISOString(),
    };
    let { error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .upsert(row, { onConflict: "room_code,user_id" }));
    if (error) ({ error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .upsert(row, { onConflict: "room_code,user_id" })));
    if (error) {
      console.warn("Jam heartbeat failed", error.message);
      return false;
    }
    return true;
  }

  async function enterRoom(data) {
    syncNeeded = true;
    clearInterval(lobbyTimer); lobbyTimer = null;
    // Never render the previous room's queue/chat/members in this
    // one (stale Next could even play the old room's queue here).
    queue = []; queueVotes = []; messages = []; playedHistory = []; skipVotes = []; members = [];
    searchResults = []; lastSearchKey = null; inFlightSearchKey = null;
    controlsSignature = null; nowMetaSignature = null;
    endedTrackKey = null; endedHandling = false;
    room = data;
    if (lyricsState.key && lyricsState.key !== lyricsTrackKey()) {
      lyricsSeq++;
      lyricsAbort?.abort();
      lyricsState = { key: "", status: "idle", lines: [], plain: [],
        artist: "", track: "", activeIndex: -1 };
    }
    enterSeq++;
    // Render first, before anything that can throw or hang: a
    // shadowed `history` local once made replaceState throw here,
    // so Enter silently did nothing. Any failure below must still
    // leave a visible room (or a visible error), never the lobby.
    try { renderRoom(); }
    catch (error) {
      console.error("Jam render failed", error);
      root.innerHTML = `<section class="listen-card"><p class="section-kicker">ROOM CODE</p>
        <div class="listen-code">${esc(room.code)}</div>
        <p class="listen-status">You are in the room, but controls failed to load (${esc(error.message)}). Refresh to retry.</p>
        <button type="button" class="listen-btn" data-leave>Leave</button></section>`;
      root.querySelector("[data-leave]")?.addEventListener("click", () => void leave());
    }
    saveRoomCode(room.code);
    saveRoomSnapshot();
    void refreshFeatureSettings().then(() => {
      renderVisibility();
      syncLyricsPanel();
      renderQueue();
      renderHistory();
      renderRoomState();
    });
    clearInterval(memberTimer);
    // Heartbeat even when hidden: the host may be looking at Admin
    // in another tab and must still count as in the room.
    memberTimer = setInterval(() => { void heartbeatMember(); void refreshMembers(); },
      LISTENING.memberHeartbeatMs);
    // Join arrived from a Messages chat link (LISTENING.jamInChat):
    // count it once the membership heartbeat lands (server dedupes
    // per person/room/day and checks membership).
    const fromChat = new URLSearchParams(location.search)
      .get(LISTENING.jamInChat.fromParam) === LISTENING.jamInChat.fromValue;
    const enteredCode = room.code;
    try { history.replaceState(null, "", `/listen?room=${room.code}`); }
    catch (error) { console.warn("Jam URL update failed", error); }
    // Membership row first: queue/chat/history/votes are member-only
    // server-side, so refreshing before the heartbeat lands would
    // read empty and stay empty until the next realtime event.
    void heartbeatMember().then(() => {
      if (fromChat) {
        void supabase.rpc(RPCS.recordJamChatJoin,
          { p_room_code: enteredCode }).then(() => {}, () => {});
      }
      return Promise.allSettled(
      [refreshQueue(), refreshQueueVotes(), refreshMessages(), refreshHistory(), refreshSkipVotes(), refreshMembers()]
        .map((task) => withTimeout(task)));
    });
    void subscribe().catch((e) => console.warn("Jam subscribe failed", e));
    try { loadYouTubeApi(); } catch (e) { console.warn("Jam player failed", e); }
    // Joining a room that is already playing: fetch the freshest
    // room state and force-seek to the room position immediately.
    if (room.track_url) void resyncRoom();
  }

  async function subscribe() {
    const seq = ++subscribeSeq;
    const old = channel; channel = null;
    if (old) await withTimeout(supabase.removeChannel(old));
    if (!room || seq !== subscribeSeq) return;
    const ch = supabase.channel(`listening-${room.code}-${enterSeq}`, { config: { presence: { key: user.id } } });
    channel = ch;
    ch
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms, filter: `code=eq.${room.code}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            // The channel filter is this room's code, so any DELETE
            // here is this room ending. payload.old may carry only
            // the primary key (or nothing) depending on replica
            // identity — gating on it left members stuck in a dead
            // room when old was empty.
            void leave("The host ended the room.");
            return;
          }
          const hostChanged = room && payload.new.host_id !== room.host_id;
          // Activity touches only extend expires_at; they must not
          // re-render controls or poke the player. Only genuine
          // playback changes sync, only meta changes re-render.
          const playbackChanged = !room || ["provider", "video_id", "track_url",
            "is_playing", "position_seconds", "state_updated_at"]
            .some((key) => payload.new[key] !== room[key]);
          const metaChanged = !room || ["host_name", "track_title",
            "track_subtitle", "track_thumbnail", "is_public",
            "sleep_timer_ends_at", "sleep_timer_set_by",
            "sleep_timer_set_by_name", "sleep_timer_minutes"]
            .some((key) => payload.new[key] !== room[key]);
          room = payload.new;
          saveRoomSnapshot();
          if (hostChanged) { renderRoom(); void heartbeatMember(); }
          else if (playbackChanged || metaChanged) { renderRoomState(); }
          renderVisibility();
          if (playbackChanged) syncPlayer();
        })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueue, filter: `room_code=eq.${room.code}` },
        () => void refreshQueue())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.listeningMessages, filter: `room_code=eq.${room.code}` },
        (payload) => { if (!messages.some((m) => m.id === payload.new.id)) messages = [...messages, payload.new]; renderMessages(); })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningHistory, filter: `room_code=eq.${room.code}` },
        () => void refreshHistory())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningSkipVotes, filter: `room_code=eq.${room.code}` },
        () => void refreshSkipVotes())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueueVotes, filter: `room_code=eq.${room.code}` },
        () => void refreshQueueVotes())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningMembers, filter: `room_code=eq.${room.code}` },
        () => void refreshMembers())
      .on("presence", { event: "sync" }, () => renderMembers())
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED" && seq === subscribeSeq && channel === ch)
          await ch.track({ name: identityHandle, host: isHost() });
      });
  }

  const presentMembers = () => members.filter(
    (m) => Date.now() - new Date(m.last_seen_at).getTime() < LISTENING.memberStaleMs);
  const votesNeeded = () => Math.max(1, Math.floor(presentMembers().length / 2) + 1);

  function renderMembers() {
    const el = root.querySelector("[data-members]");
    if (!el || !room) return;
    // One presence source for chips, member count and the vote-skip
    // denominator: DB heartbeats filtered by memberStaleMs. Realtime
    // presence dropped leavers instantly while the vote still
    // counted them for 3 minutes (chips showed 1, Vote skip 0/2).
    const seen = new Set();
    const people = presentMembers().filter((m) => !seen.has(m.user_id) && seen.add(m.user_id));
    if (!people.some((m) => m.user_id === user.id))
      people.unshift({ user_id: user.id, display_name: identityHandle, is_host: isHost() });
    el.innerHTML = people.map((m) =>
      `<span class="listen-member">${esc(safeLabel(m.display_name))}${m.user_id === room.host_id ? " · host" : ""}</span>`).join("");
  }

  function renderRoom() {
    // The player mount is about to be replaced; never keep a player
    // bound to a detached iframe (host change / rejoin after leave).
    destroyYouTubePlayer();
    root.innerHTML = `
    <section class="listen-card">
      <div class="listen-room-head">
        <div><p class="section-kicker">ROOM CODE</p><div class="listen-code">${esc(room.code)}</div>
        <p class="listen-status">Host: ${esc(safeLabel(room.host_name))}${isHost() ? " (you)" : ""}<span data-visibility-label></span> · Share the code or this page link. Auto-closes after 60 minutes of inactivity.</p>
        <div class="listen-members" data-members></div></div>
        <div class="listen-controls listen-controls-flush listen-room-actions">
          <button type="button" class="listen-btn" data-copy>Copy invite link</button>
          <button type="button" class="listen-btn" data-leave>Leave</button>
          ${isHost() && liveRoomsEnabled ? `<button type="button" class="listen-btn" data-visibility aria-pressed="${Boolean(room.is_public)}">${esc(room.is_public ? (LIVE.makePrivateLabel ?? "") : (LIVE.makePublicLabel ?? ""))}</button>` : ""}
          ${isHost() ? `<button type="button" class="listen-btn" data-end>End room</button>` : ""}
        </div>
      </div>
      <div class="listen-room-main">
          <div data-now></div>
          <div class="listen-controls listen-playback" data-controls></div>
          <p class="listen-status" data-status role="status"></p>
          <section class="listen-lyrics" data-lyrics aria-label="${esc(LYRICS.title ?? "")}" ${lyricsEnabled && room.track_url ? "" : "hidden"}>
            <div class="listen-lyrics-head">
              <h3 class="listen-section-title listen-lyrics-title">${esc(LYRICS.title ?? "")}</h3>
              <button type="button" class="listen-btn" data-lyrics-toggle aria-expanded="${lyricsOpen}">${esc(lyricsOpen ? (LYRICS.hideLabel ?? "") : (LYRICS.showLabel ?? ""))}</button>
            </div>
            <div class="listen-lyrics-body" data-lyrics-body ${lyricsOpen ? "" : "hidden"}></div>
          </section>
          <h3 class="listen-section-title">Play something</h3>
          <form class="listen-form" data-search>
            <input name="query" type="search" autocomplete="off" maxlength="${LISTENING.searchMaxLength}" placeholder="${esc(activeSearchMeta().placeholder)}" aria-label="Search songs">
            <button class="listen-btn listen-btn-primary" type="submit">Search</button>
          </form>
          <p class="listen-status" data-search-status role="status">${esc(activeSearchMeta().note)}</p>
          <ul class="listen-results" data-results></ul>
          <details class="listen-paste" data-paste>
            <summary>Paste a link instead</summary>
            <form class="listen-form" data-add>
              <input name="link" type="url" inputmode="url" placeholder="${esc(LISTENING.pastePlaceholder)}" aria-label="Track link" required>
              <button class="listen-btn listen-btn-primary" type="submit" data-action="play">Play now</button>
              <button class="listen-btn" type="submit" data-action="queue">Add to queue</button>
            </form>
          </details>
          <div class="listen-queue-head"><div class="listen-queue-heading"><h3 class="listen-section-title">Queue</h3><span class="listen-queue-total" data-queue-total></span></div><div class="listen-queue-head-actions"><button type="button" class="listen-btn" data-shuffle>Shuffle</button><button type="button" class="listen-btn" data-clear-queue>Clear</button></div></div>
          <p class="listen-queue-hint" data-queue-hint hidden></p>
          <ul class="listen-queue" data-queue></ul>
          <h3 class="listen-section-title" data-history-title>${esc(LISTENING.queue.historyTitle)}</h3>
          <ul class="listen-queue" data-history></ul>
          ${historySearchEnabled && myHistoryEnabled ? `<h3 class="listen-section-title">${esc(HISTSEARCH.title ?? "")}</h3>
          <form class="listen-form" data-history-search>
            <input name="query" type="search" autocomplete="off" placeholder="${esc(HISTSEARCH.placeholder ?? "")}" aria-label="${esc(HISTSEARCH.title ?? "")}">
          </form>
          <p class="listen-status" data-history-search-status role="status">${esc(HISTSEARCH.hintText ?? "")}</p>
          <ul class="listen-queue" data-history-search-results></ul>` : ""}
          ${playlistsEnabled ? `<section data-playlists aria-label="${esc(PLAYLISTS.title ?? "")}"></section>` : ""}
          <section class="listen-room-chat" aria-label="Room chat">
            <h3 class="listen-chat-title">Room chat</h3>
            <ul class="listen-chat-messages" data-messages></ul>
            <p class="listen-status listen-chat-status" data-chat-status role="status"></p>
            <form class="listen-chat-form" data-chat>
              <input name="text" maxlength="${LISTENING.maxChatLength}" placeholder="Say something…" aria-label="Chat message" required>
              <button class="listen-btn listen-btn-primary" type="submit">Send</button>
            </form>
          </section>
      </div>
    </section>`;
    root.querySelector("[data-copy]")?.addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(`${SITE_ORIGIN}/listen?room=${room.code}`); e.target.textContent = "Copied"; }
      catch { setStatus("Copy the room code instead: " + room.code); }
    });
    root.querySelector("[data-leave]")?.addEventListener("click", () => void leave());
    root.querySelector("[data-visibility]")?.addEventListener("click",
      () => void setRoomVisibility(!room.is_public));
    root.querySelector("[data-lyrics-toggle]")?.addEventListener("click", () => {
      lyricsOpen = !lyricsOpen;
      lyricsScrollPauseUntil = 0;
      syncLyricsPanel({ retry: lyricsOpen });
    });
    root.querySelector("[data-end]")?.addEventListener("click", () => void endRoom());
    root.querySelector("[data-clear-queue]")?.addEventListener("click", () => void clearQueue());
    root.querySelector("[data-shuffle]")?.addEventListener("click", () => void shuffleQueue());
    root.querySelector("[data-add]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const action = e.submitter?.dataset.action ?? "queue";
      void addTrack(new FormData(e.target).get("link").toString(), action);
      e.target.reset();
    });
    // Search button / Enter: never let the form submit natively
    // (that reloads the page and drops the room). Run the search
    // now instead, cancelling any pending debounced one; an
    // explicit press also retries after a failure / refreshes
    // results, so clear the dedupe key first.
    root.querySelector("[data-search]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      clearTimeout(searchTimer);
      const query = new FormData(e.target).get("query")?.toString().trim() ?? "";
      if (query.length < LISTENING.searchMinLength) {
        setSearchStatus(activeSearchMeta().note); return;
      }
      lastSearchKey = null;
      void runSearch(query);
    });
    // Search as you type: debounced centrally,
    // stale in-flight requests cancelled on every keystroke so a
    // slow earlier response can never overwrite newer results.
    root.querySelector("[data-search] input")?.addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      const query = e.target.value.trim();
      searchSeq++;
      searchAbort?.abort();
      inFlightSearchKey = null;
      if (query.length < LISTENING.searchMinLength) {
        searchResults = []; lastSearchKey = null;
        renderResults(); setSearchStatus(activeSearchMeta().note); return;
      }
      setSearchStatus(`Searching ${activeSearchMeta().label}…`);
      searchTimer = setTimeout(() => void runSearch(query), LISTENING.searchDebounceMs);
    });
    root.querySelector("[data-history-search]")?.addEventListener("submit", (e) => e.preventDefault());
    root.querySelector("[data-history-search] input")?.addEventListener("input", (e) => {
      clearTimeout(historySearchTimer);
      const query = e.target.value.trim();
      historySearchSeq++;
      if (query.length < (HISTSEARCH.minLength ?? 2)) {
        historySearchResults = []; historySearchShown = 0;
        renderHistorySearch(HISTSEARCH.hintText ?? "");
        return;
      }
      historySearchTimer = setTimeout(() => void runHistorySearch(query),
        HISTSEARCH.debounceMs ?? 300);
    });
    root.querySelector("[data-chat]")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (await sendMessage(new FormData(form).get("text").toString())) form.reset();
    });
    renderVisibility(); renderRoomState(); renderQueue(); renderMessages(); renderMembers(); renderHistory(); renderPlaylists(); if (playlistsEnabled) void refreshPlaylists();
  }

  function setStatus(text) {
    const el = root.querySelector("[data-status]");
    if (el) el.textContent = text;
  }

  function destroyYouTubePlayer() {
    playerSettled = false;
    loadedVideoKey = null;
    lastSeekAt = 0; lastPlayCommandAt = 0; lastCommandRoomPlaying = null;
    if (!player) return;
    const oldPlayer = player;
    player = null;
    playerReady = false;
    try { oldPlayer.destroy(); }
    catch (error) { console.warn("Jam player cleanup failed", error); }
  }

  // This device's actual playback. The room can be playing while
  // this player is paused/cued/unstarted (autoplay blocked on join,
  // background stall, spurious end) — the toggle must then say Play
  // and the status must admit it, not claim Pause/Playing over a
  // still video. Buffering counts as playing (intent to play), so
  // the label does not flicker while a synced track loads.
  function localPlayback() {
    if (!room?.track_url)
      return { playing: Boolean(room?.is_playing), matchesRoom: true };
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
  const toggleLabel = () =>
    localPlayback().playing ? LISTENING.pauseLabel : LISTENING.playLabel;
  function playbackStatusLabel() {
    const local = localPlayback();
    const base = !local.matchesRoom
      ? (local.playing ? LISTENING.localPlayingLabel : LISTENING.localPausedLabel)
      : (room.is_playing ? LISTENING.playingLabel : LISTENING.pausedLabel);
    return `${base} · ${providerLabel}`;
  }
  // Cheap in-place label refresh (player events + clock tick):
  // rebuilding the controls DOM for a label flip would drop seek
  // focus and read as glitching.
  function updatePlaybackControls() {
    if (!room?.track_url) return;
    const btn = root.querySelector("[data-toggle]");
    if (btn && btn.textContent !== toggleLabel()) btn.textContent = toggleLabel();
    const status = root.querySelector("[data-playback-status]");
    if (status && status.textContent !== playbackStatusLabel())
      status.textContent = playbackStatusLabel();
  }

  function renderRoomState() {
    const now = root.querySelector("[data-now]");
    const controls = root.querySelector("[data-controls]");
    if (!now || !controls || !room) return;
    syncLyricsPanel();
    renderVisibility();
    if (!room.track_url) {
      controlsSignature = null; nowMetaSignature = null;
      destroyYouTubePlayer();
      now.innerHTML = `<div class="listen-player"><div class="listen-player-empty">${esc(LISTENING.emptyText)}</div></div>`;
      controls.innerHTML = "";
      updateSyncVisibility();
      return;
    }
    const nowMeta = `<div class="listen-now">${trackMetaHtml(room)}</div>`;
    if (!now.querySelector("#listenPlayer")) {
      now.innerHTML = `${nowMeta}<div class="listen-player-stage" data-player-stage><div class="listen-player" data-player-shell><div id="listenPlayer"></div></div></div>`;
      nowMetaSignature = trackKey(room);
    } else if (nowMetaSignature !== trackKey(room)) {
      // Only replace meta (and its thumbnail) when the track
      // actually changed; heartbeat re-renders replacing the
      // <img> every time read as constant glitching.
      const meta = now.querySelector(".listen-now");
      if (meta) meta.innerHTML = trackMetaHtml(room);
      nowMetaSignature = trackKey(room);
    }
    if (window.YT?.Player) createPlayer();
    else loadYouTubeApi();
    if (playerReady && player?.getVideoData?.().video_id !== room.video_id) loadVideo();
    // Structural signature only. is_playing is deliberately NOT in
    // it: pause/play used to rebuild the whole controls DOM, and the
    // fresh seek input started at value 0 with an empty duration, so
    // the playbar flashed back to 0:00 for a second on every toggle.
    // Play/pause flips update the label/status in place instead.
    const nextControlsSignature = [room.code, room.track_url, room.provider,
      queue.length, skipVotes.length,
      skipVotes.some((v) => v.user_id === user.id), votesNeeded(), replayEnabled,
      sleepTimerEnabled, room.sleep_timer_ends_at, room.sleep_timer_set_by,
      room.sleep_timer_minutes].join("|");
    if (controlsSignature === nextControlsSignature && controls.children.length) {
      updatePlaybackControls();
      updateSyncVisibility();
      return;
    }
    // Seed the rebuilt playbar at the current position, never 0.
    // If no duration is known yet and this is the same track, carry
    // the previous seek/duration rendering over untouched.
    const sameTrack = controlsSignature?.split("|")[1] === room.track_url;
    const duration = knownDuration();
    const seekValue = duration
      ? Math.min(100, (expectedPosition() / duration) * 100)
      : sameTrack ? Number(controls.querySelector("[data-seek]")?.value || 0) : 0;
    const durationText = duration ? fmt(duration)
      : sameTrack ? controls.querySelector("[data-duration]")?.textContent || "" : "";
    controlsSignature = nextControlsSignature;
    controls.innerHTML = `
      <button type="button" class="listen-btn listen-btn-primary" data-toggle>${toggleLabel()}</button>
      <button type="button" class="listen-btn" data-next ${queue.length ? "" : "disabled"}>Next</button>
      ${replayEnabled ? `<button type="button" class="listen-btn" data-replay>${esc(LISTENING.replay.label)}</button>` : ""}
      <button type="button" class="listen-btn listen-sync" data-sync hidden>${esc(LISTENING.syncLabel)}</button>
      <button type="button" class="listen-btn" data-vote-skip aria-pressed="${skipVotes.some((v) => v.user_id === user.id)}">Vote skip ${skipVotes.length}/${votesNeeded()}</button>
      ${sleepTimerEnabled ? `<span class="listen-sleep"><span>${esc(SLEEP.label)}</span>${(SLEEP.optionsMinutes ?? []).map((m) => `<button type="button" class="listen-plain" data-sleep="${m}" aria-pressed="${sleepEndsAt() > Date.now() && room.sleep_timer_minutes === m}">${esc(String(SLEEP.optionLabel ?? "").replace("{minutes}", String(m)))}</button>`).join("")}<button type="button" class="listen-plain" data-sleep="0" aria-pressed="${!sleepEndsAt()}">${esc(sleepEndsAt() ? SLEEP.cancelLabel : SLEEP.offLabel)}</button><span data-sleep-countdown>${esc(sleepCountdownText())}</span></span>` : ""}
      <span class="listen-time" data-clock>${fmt(expectedPosition())}</span>
      <input type="range" min="0" max="100" value="${seekValue}" data-seek aria-label="Seek">
      <span class="listen-time" data-duration>${esc(durationText)}</span>
      <span class="listen-status listen-status-flush" data-playback-status>${esc(playbackStatusLabel())}</span>`;
    controls.querySelector("[data-toggle]")?.addEventListener("click", () => void togglePlay());
    controls.querySelector("[data-next]")?.addEventListener("click", () => void playNext());
    controls.querySelector("[data-replay]")?.addEventListener("click", (e) => void replayForEveryone(e.currentTarget));
    controls.querySelector("[data-sync]")?.addEventListener("click", (e) => void resyncRoom(e.currentTarget));
    controls.querySelector("[data-vote-skip]")?.addEventListener("click", () => void voteSkip());
    controls.querySelectorAll("[data-sleep]").forEach((btn) =>
      btn.addEventListener("click", () => void setSleepTimer(Number(btn.dataset.sleep) || null)));
    controls.querySelector("[data-seek]")?.addEventListener("change", (e) => {
      const duration = knownDuration();
      if (duration) void setState({ position_seconds: (Number(e.target.value) / 100) * duration });
    });
    updateSyncVisibility();
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      updatePlaybackControls();
      updateSyncVisibility();
      updateLyricsHighlight();
      updateSleepTimer();
      const clock = root.querySelector("[data-clock]");
      if (clock) clock.textContent = fmt(expectedPosition());
      const seek = root.querySelector("[data-seek]");
      const duration = knownDuration();
      const dur = root.querySelector("[data-duration]");
      // Never blank the duration or zero the seek on a tick where
      // the player momentarily reports no duration.
      if (dur && duration) dur.textContent = fmt(duration);
      if (seek && duration && document.activeElement !== seek)
        seek.value = String(Math.min(100, (expectedPosition() / duration) * 100));
    }, LISTENING.clockMs);
  }

  // Sync button only shows when actually out of sync: drift beyond
  // the threshold, play/pause mismatch, or wrong/unready player.
  function updateSyncVisibility() {
    const btn = root.querySelector("[data-sync]");
    if (!room?.track_url) { syncNeeded = false; if (btn) btn.hidden = true; return; }
    if (!playerReady || !window.YT?.PlayerState ||
        player?.getVideoData?.().video_id !== room.video_id) {
      syncNeeded = true;
    } else {
      const state = player.getPlayerState?.();
      const states = window.YT.PlayerState;
      const stateMatches = room.is_playing
        ? state === states.PLAYING
        : state === states.PAUSED || state === states.CUED;
      const duration = player.getDuration?.() || room.track_duration_seconds || 0;
      const target = duration ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
      const drift = Math.abs((player.getCurrentTime?.() || 0) - target);
      syncNeeded = !stateMatches || drift > LISTENING.driftThresholdSeconds ||
        (mutedResume && room.is_playing);
    }
    if (btn && !btn.disabled) btn.hidden = !syncNeeded;
  }

  // Manual/auto resync: re-fetch the room row (in case a realtime
  // update was missed), then force the local player to the room's
  // exact position and play/pause state. Never writes room state,
  // so syncing cannot disturb anyone else.
  async function resyncRoom(button) {
    if (!room?.track_url) return;
    const code = room.code;
    if (button) { button.disabled = true; button.textContent = LISTENING.syncingLabel; }
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
        .select("*").eq("code", code).maybeSingle());
      if (error || !data) throw error ?? new Error("room not found");
      if (!room || room.code !== code) return; // left/switched meanwhile
      room = data;
      saveRoomSnapshot();
      renderRoomState();
      syncPlayer(Boolean(button));
      if (button) setStatus(LISTENING.syncedLabel);
    } catch {
      // Fall back to the last known room state locally.
      syncPlayer(Boolean(button));
      if (button) setStatus(LISTENING.syncFailedLabel);
    } finally {
      const btn = root.querySelector("[data-sync]");
      if (btn) { btn.disabled = false; btn.textContent = LISTENING.syncLabel; }
      updateSyncVisibility();
    }
  }


  async function setState(patch) {
    if (!room) return false;
    const code = room.code;
    const next = { ...patch, state_updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() };
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .update(next).eq("code", code).select().single();
    if (room?.code !== code) return false; // left/switched meanwhile
    if (error) { setStatus("Could not update the room. Try again."); return false; }
    room = data; saveRoomSnapshot(); renderRoomState();
    // A restart/new track at 0 must seek+play now, not wait out the
    // anti-spam seek cooldown (same-track replay stalled at the end).
    syncPlayer(patch.position_seconds === 0);
    return true;
  }

  // Skip votes are keyed by track_url and the DB trigger only clears
  // them when track_url changes, so replaying the same song (Queue
  // again -> Next, Play now on the current song) kept the old votes
  // and could instantly vote-skip the replay. Clear on every play.
  async function clearSkipVotes() {
    if (!room) return;
    skipVotes = [];
    await supabase.from(TABLES.listeningSkipVotes).delete().eq("room_code", room.code);
  }

  // "Play again": restart the current song from 0 for the whole
  // room in one tap (synced via the normal room state), instead of
  // re-queueing it or dragging the seek bar. Skip votes clear like
  // every other play so old votes cannot instantly skip the replay.
  async function replayForEveryone(button) {
    if (!room?.track_url || !replayEnabled || button?.disabled) return;
    const code = room.code;
    if (button) { button.disabled = true; button.textContent = LISTENING.replay.busyLabel; }
    try {
      await clearSkipVotes();
      const ok = await setState({ is_playing: true, position_seconds: 0 });
      if (room?.code !== code) return;
      if (ok && RPCS.recordJamReplay)
        void supabase.rpc(RPCS.recordJamReplay, { p_room_code: code });
      setStatus(ok ? LISTENING.replay.doneText : LISTENING.replay.failedText);
    } finally {
      const btn = root.querySelector("[data-replay]");
      if (btn) { btn.disabled = false; btn.textContent = LISTENING.replay.label; }
    }
  }

  // Sleep timer: deadline is shared on the room row so everyone
  // sees the same countdown, but only the setter's device pauses
  // the room at zero, and only while they are still in the room.
  // If they left, nobody pauses and the countdown says so.
  const sleepEndsAt = () => {
    const t = room?.sleep_timer_ends_at
      ? new Date(room.sleep_timer_ends_at).getTime() : 0;
    return Number.isFinite(t) ? t : 0;
  };
  function sleepCountdownText() {
    const ends = sleepEndsAt();
    if (!ends) return "";
    const handle = safeLabel(room.sleep_timer_set_by_name);
    const left = ends - Date.now();
    if (left > 0) return String(SLEEP.countdownText ?? "")
      .replace("{time}", fmt(left / 1000)).replace("{handle}", handle);
    return room.sleep_timer_set_by === user.id ? ""
      : String(SLEEP.endedText ?? "").replace("{handle}", handle);
  }
  function updateSleepTimer() {
    const el = root.querySelector("[data-sleep-countdown]");
    if (el) {
      const text = sleepCountdownText();
      if (el.textContent !== text) el.textContent = text;
    }
    void maybeFireSleepTimer();
  }
  async function writeSleepTimer(minutes) {
    if (!room) return false;
    const code = room.code;
    const patch = minutes ? {
      sleep_timer_ends_at: new Date(Date.now() + minutes * SLEEP.minuteMs).toISOString(),
      sleep_timer_set_by: user.id,
      sleep_timer_set_by_name: identityHandle,
      sleep_timer_minutes: minutes,
    } : {
      sleep_timer_ends_at: null, sleep_timer_set_by: null,
      sleep_timer_set_by_name: null, sleep_timer_minutes: null,
    };
    // Direct update, not setState: a timer change must not touch
    // state_updated_at/position, or expectedPosition would jump.
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .update(patch).eq("code", code).select().single();
    if (room?.code !== code) return false;
    if (error) { setStatus(SLEEP.failedText); return false; }
    room = data; saveRoomSnapshot(); renderRoomState();
    return true;
  }
  async function setSleepTimer(minutes) {
    if (!room?.track_url || !sleepTimerEnabled || sleepTimerBusy) return;
    sleepTimerBusy = true;
    try {
      if (!await writeSleepTimer(minutes)) return;
      if (minutes) {
        if (RPCS.recordJamSleepTimer)
          void supabase.rpc(RPCS.recordJamSleepTimer,
            { p_room_code: room.code, p_minutes: minutes });
        setStatus(String(SLEEP.setText ?? "").replace("{minutes}", String(minutes)));
      } else setStatus(SLEEP.cancelledText);
    } finally { sleepTimerBusy = false; }
  }
  async function maybeFireSleepTimer() {
    const ends = sleepEndsAt();
    if (!ends || !sleepTimerEnabled || sleepTimerBusy
      || room?.sleep_timer_set_by !== user.id) return;
    const left = ends - Date.now();
    if (left > 0) return;
    const key = `${room.code}|${room.sleep_timer_ends_at}`;
    if (sleepTimerHandledKey === key) return;
    sleepTimerHandledKey = key;
    sleepTimerBusy = true;
    try {
      // Deadline crossed while away: clear it, do not pause a
      // room that has been playing on without the setter.
      if (-left > SLEEP.graceMs) {
        if (await writeSleepTimer(null)) setStatus(SLEEP.staleText);
        return;
      }
      const ok = await setState({ is_playing: false,
        position_seconds: expectedPosition(),
        sleep_timer_ends_at: null, sleep_timer_set_by: null,
        sleep_timer_set_by_name: null, sleep_timer_minutes: null });
      if (ok) setStatus(SLEEP.pausedText);
    } finally { sleepTimerBusy = false; }
  }

  async function togglePlay() {
    // If only this device is out of step (e.g. autoplay was blocked
    // on join, so the room is playing but this player is paused —
    // the button says Play), the tap fixes this device instead of
    // pausing/resetting the room for everyone. It toggles the room
    // only when this player already matches the room state.
    if (!localPlayback().matchesRoom) {
      // Resume/pause locally FIRST, synchronously inside the tap:
      // awaiting a network re-fetch before playVideo() loses the
      // user gesture, so iOS/Safari keeps blocking autoplay and
      // the video stays paused under a Pause label.
      if (playerReady) syncPlayer(true);
      else { createPlayer(); loadVideo(); }
      updatePlaybackControls();
      // Then confirm against the freshest room state in the
      // background (non-forced: an already-synced player is not
      // poked again). Never writes room state.
      await resyncRoom();
      updatePlaybackControls();
      return;
    }
    const localTime = playerReady &&
      player?.getVideoData?.().video_id === room.video_id
      ? player.getCurrentTime?.() : null;
    await setState({ is_playing: !room.is_playing,
      position_seconds: localTime > 0 ? localTime : expectedPosition() });
    updatePlaybackControls();
  }

  function setSearchStatus(text) {
    const el = root.querySelector("[data-search-status]");
    if (el) el.textContent = text;
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim().slice(0, LISTENING.searchMaxLength);
    if (query.length < LISTENING.searchMinLength) return;
    const meta = LISTENING.search;
    const key = query.toLowerCase();
    if (key === inFlightSearchKey) return;
    if (key === lastSearchKey && searchResults.length) return;
    const seq = ++searchSeq;
    searchAbort?.abort();
    searchAbort = new AbortController();
    const searchTimer = setTimeout(() => searchAbort?.abort(), LISTENING.searchClientTimeoutMs);
    inFlightSearchKey = key;
    setSearchStatus(`Searching ${meta.label}…`);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (seq !== searchSeq) return;
      const response = await fetch(`${meta.endpoint}?q=${encodeURIComponent(query)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        signal: searchAbort.signal,
      });
      const data = await response.json().catch(() => null);
      if (seq !== searchSeq) return;
      if (!response.ok) {
        searchResults = []; renderResults();
        setSearchStatus(data?.error ?? "Search failed. Paste a link below instead.");
        if (response.status === 503) root.querySelector("[data-paste]")?.setAttribute("open", "");
        return;
      }
      searchResults = data.results ?? [];
      lastSearchKey = key;
      renderResults();
      setSearchStatus(searchResults.length ? activeSearchMeta().note : "No songs found. Try another search.");
    } catch (error) {
      if (seq !== searchSeq) return;
      if (error.name === "AbortError" && inFlightSearchKey !== key) return;
      lastSearchKey = null;
      searchResults = []; renderResults();
      setSearchStatus("Search failed. Check your connection, or paste a link below.");
    } finally {
      clearTimeout(searchTimer);
      if (inFlightSearchKey === key) inFlightSearchKey = null;
    }
  }

  function renderResults() {
    const el = root.querySelector("[data-results]");
    if (!el) return;
    el.innerHTML = searchResults.map((result, index) => {
      return `<li class="listen-result">
        <span class="listen-result-main">
          ${result.thumbnail ? `<img class="listen-thumb" src="${esc(result.thumbnail)}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
          <span class="listen-result-text"><strong>${esc(result.title)}</strong>
          <small>${esc(result.subtitle)}${result.durationSeconds ? ` · ${fmt(result.durationSeconds)}` : ""}</small></span>
        </span>
        <button type="button" class="listen-btn listen-btn-primary" data-result="${index}">Play now</button>
        <button type="button" class="listen-btn" data-result-queue="${index}">Queue</button>
      </li>`;
    }).join("");
    el.querySelectorAll("[data-result]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.result)];
      if (!result) return;
      void addParsedTrack(
        { provider: "youtube", videoId: result.id, url: result.url,
          title: result.title, subtitle: result.subtitle, thumbnail: result.thumbnail, durationSeconds: result.durationSeconds ?? null },
        "play");
    }));
    el.querySelectorAll("[data-result-queue]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.resultQueue)];
      if (result) void addParsedTrack({ provider: "youtube",
        videoId: result.id, url: result.url,
        title: result.title, subtitle: result.subtitle, thumbnail: result.thumbnail, durationSeconds: result.durationSeconds ?? null }, "queue");
    }));
  }

  async function addTrack(raw, action) {
    const parsed = parseLink(raw);
    if (!parsed) {
      setStatus("Paste a valid YouTube link.");
      return;
    }
    try {
      const endpoint = EXTERNAL_URLS.youtubeOembed;
      const response = await fetch(`${endpoint}${encodeURIComponent(parsed.url)}`,
        { signal: AbortSignal.timeout(LISTENING.oembedTimeoutMs) });
      if (response.ok) {
        const meta = await response.json();
        parsed.title = meta.title ?? null;
        parsed.subtitle = meta.author_name ?? providerLabel;
        parsed.thumbnail = meta.thumbnail_url ?? null;
      }
    } catch { /* fallback title/thumbnail still render */ }
    await addParsedTrack(parsed, action);
  }

  async function addParsedTrack(parsed, action, options = {}) {
    const key = trackKey(parsed);
    // "Queue again" on the currently playing track must work: queueing
    // it to play again later is the whole point. Only an existing
    // queue entry is a duplicate then.
    if (action === "queue" && ((!options.allowCurrent && trackKey(room) === key)
      || queue.some((q) => trackKey(q) === key))) {
      setStatus("Already in the queue — duplicates are skipped."); return false;
    }
    if (action === "play") {
      await clearSkipVotes();
      const played = await setState({ provider: parsed.provider, video_id: parsed.videoId,
        track_url: parsed.url, track_title: parsed.title ?? null,
        track_subtitle: parsed.subtitle ?? null, track_thumbnail: parsed.thumbnail ?? null,
        track_duration_seconds: parsed.durationSeconds ?? null,
        is_playing: true, position_seconds: 0 });
      if (played && myHistoryEnabled && RPCS.recordJamMyHistoryPlay)
        void supabase.rpc(RPCS.recordJamMyHistoryPlay, {
          p_room_code: room.code, p_video_id: parsed.videoId ?? null,
          p_track_url: parsed.url, p_track_title: parsed.title ?? null,
          p_track_subtitle: parsed.subtitle ?? null,
          p_track_thumbnail: parsed.thumbnail ?? null,
          p_duration: parsed.durationSeconds ?? null });
      setStatus("Playing for everyone.");
      return true;
    }
    const { error } = await supabase.from(TABLES.listeningQueue).insert({
      room_code: room.code, added_by: user.id, added_by_name: identityHandle,
      provider: parsed.provider, video_id: parsed.videoId, track_url: parsed.url,
      track_title: parsed.title ?? null, track_subtitle: parsed.subtitle ?? null,
      track_thumbnail: parsed.thumbnail ?? null,
      duration_seconds: parsed.durationSeconds ?? null,
      sort_order: (queue.at(-1)?.sort_order ?? Date.now()) + 1000,
    });
    if (!error) void touchActivity();
    setStatus(error ? (error.code === "23505" ? "Already in the queue." : "Could not add to the queue.")
      : "Added to the queue.");
    if (!error) void refreshQueue();
    return !error;
  }

  async function touchActivity() {
    if (!room) return;
    const { data } = await supabase.from(TABLES.listeningRooms)
      .update({ expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() })
      .eq("code", room.code).select().single();
    if (data) room = data;
  }

  // A Play next song (one per room) overrides voting for the next
  // song only; after it plays, most-voted is next again. Otherwise
  // most-voted queued song plays next; queue order (drag / up-down)
  // breaks ties, and with voting off or no votes it is queue order.
  function designatedNextItem() {
    return queuePlayNextEnabled
      ? queue.find((item) => item.play_next_at) ?? null : null;
  }
  function nextQueueItem() {
    const designated = designatedNextItem();
    if (designated) return designated;
    if (!queueVotingEnabled || !queueVotes.length) return queue[0] ?? null;
    let best = null, bestVotes = 0;
    for (const item of queue) {
      const votes = queueVotes.filter((v) => v.queue_id === item.id).length;
      if (votes > bestVotes) { best = item; bestVotes = votes; }
    }
    return best ?? queue[0] ?? null;
  }

  async function playNext() {
    const item = nextQueueItem();
    if (!item) {
      setStatus("Queue is empty.");
      return;
    }
    // Claim the row: delete().select() returns it only for the one
    // client that actually removed it. Two clients hitting Next (or
    // both seeing ENDED) used to delete two different queue items
    // and double-skip.
    const { data: claimed, error } = await supabase.from(TABLES.listeningQueue)
      .delete().eq("id", item.id).select();
    if (error) { setStatus("Could not skip. Try again."); return; }
    if (!claimed?.length) { void refreshQueue(); return; }
    await clearSkipVotes();
    await setState({ provider: item.provider, video_id: item.video_id,
      track_url: item.track_url, track_title: item.track_title ?? null,
      track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
      track_duration_seconds: item.duration_seconds ?? null,
      is_playing: true, position_seconds: 0 });
    void refreshQueue();
  }

  async function shuffleQueue() {
    if (queue.length < 2) return;
    const shuffled = [...queue].sort(() => Math.random() - 0.5);
    const base = Date.now();
    const results = await Promise.all(shuffled.map((item, i) =>
      supabase.from(TABLES.listeningQueue).update({ sort_order: base + i * 1000 }).eq("id", item.id)));
    setStatus(results.some((r) => r.error) ? "Could not shuffle." : "Queue shuffled.");
    void refreshQueue();
  }

  // Refreshers capture the room code and keep the previous data on
  // error/timeout: wiping to [] on a slow fetch emptied the queue
  // (Next/ENDED then stopped instead of advancing), dropped every
  // member chip, shrank the vote-skip denominator and made the host
  // look gone, triggering spurious host-transfer attempts. A late
  // response for a room already left must not repopulate state.
  async function refreshQueue() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", code).order("sort_order").order("created_at"));
    if (error || !data || room?.code !== code) return;
    queue = data; renderQueue();
  }

  function renderQueue() {
    const totalEl = root.querySelector("[data-queue-total]");
    if (totalEl) {
      const known = queue.reduce((sum, q) => sum + (q.duration_seconds || 0), 0);
      const unknown = queue.some((q) => !q.duration_seconds);
      totalEl.textContent = queue.length
        ? `${queue.length} item${queue.length === 1 ? "" : "s"}${known ? ` · ${fmtTotal(known)}${unknown ? "+" : ""}` : ""}` : "";
    }
    const next = root.querySelector("[data-next]");
    if (next) {
      next.disabled = !queue.length;
      next.textContent = "Next";
    }
    const hint = root.querySelector("[data-queue-hint]");
    if (hint) {
      hint.hidden = !(queue.length > 1 && (queueDragEnabled || queueVotingEnabled || queuePlayNextEnabled));
      hint.textContent = LISTENING.queue.dragHint;
    }
    const el = root.querySelector("[data-queue]");
    if (!el) return;
    const nextItem = nextQueueItem();
    el.innerHTML = queue.map((item, index) => {
      const votes = queueVotes.filter((v) => v.queue_id === item.id);
      const mine = votes.some((v) => v.user_id === user.id);
      const designated = queuePlayNextEnabled && Boolean(item.play_next_at);
      const playsNext = !designated && queueVotingEnabled && votes.length > 0 && nextItem?.id === item.id;
      const designatedNote = designated
        ? ` · ${esc(LISTENING.queue.playNext.designatedLabel)}${item.play_next_by_name ? ` · ${esc(LISTENING.queue.playNext.setByLabel)} ${esc(safeLabel(item.play_next_by_name))}` : ""}` : "";
      return `<li data-queue-item="${item.id}">
      <span class="listen-queue-main">${queueDragEnabled && queue.length > 1 ? `<button type="button" class="listen-drag-handle" data-drag-queued="${item.id}" aria-label="${esc(LISTENING.queue.dragLabel)}">⠿</button>` : ""}${trackMetaHtml(item, `${item.duration_seconds ? ` · ${fmt(item.duration_seconds)}` : ""} · added by ${esc(safeLabel(item.added_by_name))}${playsNext ? ` · ${esc(LISTENING.queue.playsNextLabel)}` : ""}${designatedNote}`)}</span>
      <span class="listen-queue-actions">
        ${queueVotingEnabled ? `<button type="button" class="listen-btn" data-vote-queued="${item.id}" aria-pressed="${mine}">${esc(LISTENING.queue.voteLabel)}${votes.length ? ` · ${votes.length}` : ""}</button>` : ""}
        ${queuePlayNextEnabled && queue.length > 1 ? `<button type="button" class="listen-play-next" data-play-next-queued="${item.id}" aria-pressed="${designated}" ${designated ? "disabled" : ""}>${esc(designated ? LISTENING.queue.playNext.activeLabel : LISTENING.queue.playNext.label)}</button>` : ""}
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="-1" ${index === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="1" ${index === queue.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
        <button type="button" class="listen-btn" data-play-queued="${item.id}">Play</button>
        <button type="button" class="listen-btn" data-remove-queued="${item.id}">Remove</button>
      </span></li>`;
    }).join("") || `<li><span>Queue is empty. Anyone can add a song.</span></li>`;
    el.querySelectorAll("[data-vote-queued]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void toggleQueueVote(btn.dataset.voteQueued);
    }));
    el.querySelectorAll("[data-play-next-queued]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void setQueuePlayNext(btn.dataset.playNextQueued);
    }));
    el.querySelectorAll("[data-drag-queued]").forEach((handle) =>
      handle.addEventListener("pointerdown", (event) => startQueueDrag(event, handle, el)));
    el.querySelectorAll("[data-play-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const item = queue.find((q) => q.id === btn.dataset.playQueued);
      if (!item) return;
      const { data: claimed, error } = await supabase.from(TABLES.listeningQueue)
        .delete().eq("id", item.id).select();
      if (error) { setStatus("Could not play that item. Try again."); return; }
      if (!claimed?.length) { void refreshQueue(); return; }
      await clearSkipVotes();
      await setState({ provider: item.provider, video_id: item.video_id,
        track_url: item.track_url, track_title: item.track_title ?? null,
        track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
        track_duration_seconds: item.duration_seconds ?? null,
        is_playing: true, position_seconds: 0 });
      void refreshQueue();
    }));
    el.querySelectorAll("[data-remove-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const { error } = await supabase.from(TABLES.listeningQueue).delete().eq("id", btn.dataset.removeQueued);
      setStatus(error ? "Could not remove that song." : "Removed from the queue.");
      void refreshQueue();
    }));
    el.querySelectorAll("[data-move-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const index = queue.findIndex((q) => q.id === btn.dataset.moveQueued);
      const other = queue[index + Number(btn.dataset.dir)];
      if (index < 0 || !other) return;
      const item = queue[index];
      const a = item.sort_order ?? index * 1000;
      const b = other.sort_order ?? (index + Number(btn.dataset.dir)) * 1000;
      const [first, second] = await Promise.all([
        supabase.from(TABLES.listeningQueue).update({ sort_order: b }).eq("id", item.id),
        supabase.from(TABLES.listeningQueue).update({ sort_order: a === b ? b + Number(btn.dataset.dir) : a }).eq("id", other.id),
      ]);
      if (first.error || second.error) setStatus(LISTENING.queue.reorderFailedText);
      void refreshQueue();
    }));
  }

  async function refreshQueueVotes() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningQueueVotes)
      .select("*").eq("room_code", code));
    if (error || !data || room?.code !== code) return;
    queueVotes = data;
    renderQueue();
  }

  async function toggleQueueVote(queueId) {
    if (!room || !queueVotingEnabled) return;
    const mine = queueVotes.some((v) => v.queue_id === queueId && v.user_id === user.id);
    const { error } = mine
      ? await supabase.from(TABLES.listeningQueueVotes).delete()
          .eq("queue_id", queueId).eq("user_id", user.id)
      : await supabase.from(TABLES.listeningQueueVotes).insert({
          queue_id: queueId, room_code: room.code, user_id: user.id });
    if (error && error.code !== "23505") setStatus(LISTENING.queue.voteFailedText);
    void touchActivity();
    await refreshQueueVotes();
  }

  async function setQueuePlayNext(queueId) {
    if (!room || !queuePlayNextEnabled) return;
    const { error } = await supabase.rpc(RPCS.jamQueuePlayNext,
      { p_queue_id: queueId });
    setStatus(error
      ? (String(error.message || "").includes("turned off")
        ? LISTENING.queue.playNext.offText
        : LISTENING.queue.playNext.failedText)
      : LISTENING.queue.playNext.doneText);
    if (!error) void touchActivity();
    void refreshQueue();
  }

  // Pointer drag (mouse + touch) on the handle; the up/down buttons
  // stay as the keyboard/accessible path. Live DOM reorder while
  // dragging, then one sort_order write per item on drop (same
  // pattern as Shuffle). A cancelled drag re-renders from state.
  function startQueueDrag(event, handle, listEl) {
    if (event.button !== undefined && event.button !== 0) return;
    const itemEl = handle.closest("[data-queue-item]");
    if (!itemEl) return;
    event.preventDefault();
    const step = itemEl.getBoundingClientRect().height
      + parseFloat(getComputedStyle(listEl).rowGap || "0");
    let startY = event.clientY;
    let moved = false;
    itemEl.classList.add("listen-queue-dragging");
    handle.setPointerCapture?.(event.pointerId);
    const onMove = (moveEvent) => {
      const dy = moveEvent.clientY - startY;
      const items = [...listEl.querySelectorAll("[data-queue-item]")];
      const index = items.indexOf(itemEl);
      const target = Math.max(0, Math.min(items.length - 1,
        index + Math.round(dy / step)));
      if (target !== index) {
        const ref = target > index ? items[target].nextSibling : items[target];
        listEl.insertBefore(itemEl, ref);
        startY += (target - index) * step;
        moved = true;
      }
      itemEl.style.transform = `translateY(${moveEvent.clientY - startY}px)`;
    };
    const finish = async (commit) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onCancel);
      itemEl.classList.remove("listen-queue-dragging");
      itemEl.style.transform = "";
      if (!commit || !moved) { renderQueue(); return; }
      const order = [...listEl.querySelectorAll("[data-queue-item]")]
        .map((node) => queue.find((q) => q.id === node.dataset.queueItem))
        .filter(Boolean);
      if (order.length !== queue.length) { void refreshQueue(); return; }
      queue = order;
      const base = Math.min(...order.map((item, i) =>
        item.sort_order ?? i * LISTENING.queue.sortStep));
      const results = await Promise.all(order.map((item, i) =>
        supabase.from(TABLES.listeningQueue)
          .update({ sort_order: base + i * LISTENING.queue.sortStep })
          .eq("id", item.id)));
      if (results.some((r) => r.error)) setStatus(LISTENING.queue.reorderFailedText);
      void touchActivity();
      void refreshQueue();
    };
    const onUp = () => void finish(true);
    const onCancel = () => void finish(false);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onCancel);
  }


  async function refreshMembers() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .select("*").eq("room_code", code).order("joined_at"));
    if (error || !data || room?.code !== code) return;
    members = data;
    // Host gone long enough: longest-present member claims the room.
    const host = members.find((m) => m.user_id === room.host_id);
    const hostGone = !host ||
      Date.now() - new Date(host.last_seen_at).getTime() > LISTENING.hostTransferStaleMs;
    if (!isHost() && hostGone) {
      const { data: transferred } = await supabase.rpc(RPCS.transferListeningHost,
        { p_room_code: room.code });
      if (transferred) setStatus("Host left — you are the host now.");
    }
    renderMembers();
    renderRoomState();
  }

  async function refreshSkipVotes() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningSkipVotes)
      .select("*").eq("room_code", code)
      .eq("track_url", room.track_url ?? ""));
    if (error || !data || room?.code !== code) return;
    skipVotes = data;
    renderRoomState();
    if (room.track_url && skipVotes.length >= votesNeeded() && presentMembers().length > 1)
      void skipByVote();
  }

  let voteSkipBusy = false;
  async function skipByVote() {
    if (voteSkipBusy || !room?.track_url) return;
    voteSkipBusy = true;
    const votedTrack = room.track_url;
    try {
      await supabase.from(TABLES.listeningSkipVotes).delete().eq("room_code", room.code);
      skipVotes = [];
      if (room?.track_url !== votedTrack) return; // already advanced
      if (queue.length) await playNext();
      else await setState({ is_playing: false, position_seconds: 0 });
      setStatus("Skipped by vote.");
    } finally { voteSkipBusy = false; }
  }

  async function voteSkip() {
    if (!room?.track_url) return;
    if (skipVotes.some((v) => v.user_id === user.id)) {
      await supabase.from(TABLES.listeningSkipVotes).delete()
        .eq("room_code", room.code).eq("user_id", user.id);
    } else {
      const { error } = await supabase.from(TABLES.listeningSkipVotes).insert({
        room_code: room.code, user_id: user.id, track_url: room.track_url });
      if (error && error.code !== "23505") { setStatus("Vote could not be counted."); return; }
    }
    void touchActivity();
    await refreshSkipVotes();
  }

  async function clearQueue() {
    if (!queue.length) { setStatus("Queue is already empty."); return; }
    if (!confirm("Clear the whole queue for everyone?")) return;
    const { error } = await supabase.from(TABLES.listeningQueue)
      .delete().eq("room_code", room.code);
    setStatus(error ? "Could not clear the queue." : "Queue cleared.");
    void refreshQueue();
  }

  async function refreshHistory() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.listeningHistory)
      .select("*").eq("room_code", code)
      .order("played_at", { ascending: false }).range(from, to)));
    if (error || !data || room?.code !== code) return;
    playedHistory = data; renderHistory();
  }

  function renderHistory() {
    const el = root.querySelector("[data-history]");
    if (!el) return;
    el.innerHTML = playedHistory.map((item) => `<li>
      <span class="listen-queue-main">${trackMetaHtml(item, `${item.duration_seconds ? ` · ${fmt(item.duration_seconds)}` : ""}`)}</span>
      ${queueAgainEnabled ? `<span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-requeue="${item.id}">${esc(LISTENING.queue.againLabel)}</button>
      </span>` : ""}</li>`).join("") || `<li><span>${esc(LISTENING.queue.historyEmptyText)}</span></li>`;
    el.querySelectorAll("[data-requeue]").forEach((btn) => btn.addEventListener("click", async () => {
      const item = playedHistory.find((h) => String(h.id) === btn.dataset.requeue);
      if (!item || btn.disabled || !queueAgainEnabled) return;
      btn.disabled = true; btn.textContent = LISTENING.queue.againBusyLabel;
      const alreadyQueued = queue.some((q) => trackKey(q) === trackKey(item));
      const ok = !alreadyQueued && await addParsedTrack({ provider: item.provider, videoId: item.video_id,
        url: item.track_url, title: item.track_title, subtitle: item.track_subtitle,
        thumbnail: item.track_thumbnail, durationSeconds: item.duration_seconds },
        "queue", { allowCurrent: true });
      if (ok && RPCS.recordJamQueueAgain)
        void supabase.rpc(RPCS.recordJamQueueAgain, { p_room_code: room.code });
      // Feedback on the button itself: the status line is far above
      // Recently played, so a silent duplicate looked like a dead button.
      // The currently playing song may be queued again on purpose
      // (allowCurrent); only an existing queue entry is a duplicate.
      btn.textContent = ok ? LISTENING.queue.againDoneLabel
        : alreadyQueued ? LISTENING.queue.againAlreadyLabel
        : LISTENING.queue.againFailedLabel;
      setTimeout(() => { btn.disabled = false; btn.textContent = LISTENING.queue.againLabel; },
        LISTENING.requeueFeedbackMs);
    }));
  }

  async function refreshMessages() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.listeningMessages)
      .select("*").eq("room_code", code).order("created_at", { ascending: false })
      .range(from, to)));
    if (error || !data || room?.code !== code) return;
    messages = [...data].reverse(); renderMessages();
  }

  function renderMessages() {
    const el = root.querySelector("[data-messages]");
    if (!el) return;
    el.innerHTML = messages.map((m) => `<li><span><strong>${esc(safeLabel(m.sender_name))}</strong>
      <small>${esc(m.body)}</small></span></li>`).join("");
    el.scrollTop = el.scrollHeight;
  }

  async function sendMessage(body) {
    body = body.trim();
    if (!body || !room) return false;
    const status = root.querySelector("[data-chat-status]");
    const { data, error } = await supabase.from(TABLES.listeningMessages).insert({
      room_code: room.code, sender_id: user.id, sender_name: identityHandle, body,
    }).select().single();
    if (error) {
      if (status) status.textContent = "Message could not send. Try again.";
      return false;
    }
    if (status) status.textContent = "";
    void touchActivity();
    if (data && !messages.some((m) => m.id === data.id)) {
      messages = [...messages, data];
      renderMessages();
    }
    return true;
  }

  // --- YouTube IFrame API (official embed; modestbranding, rel=0) ---
  function loadYouTubeApi() {
    if (window.YT?.Player) { createPlayer(); return; }
    if (youtubeApiRequested) return; // re-renders must not re-chain callbacks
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
    const mount = document.getElementById("listenPlayer");
    if (!mount) return;
    if (player) {
      // Re-renders (member join/heartbeat, skip votes, room updates)
      // must never reload the video already playing: reloading made
      // the song restart/buffer for existing listeners whenever
      // someone joined. Only a genuinely different video loads.
      if (playerReady && loadedVideoKey !== currentVideoKey()) loadVideo();
      return;
    }
    player = new window.YT.Player("listenPlayer", {
      width: "100%", height: "100%",
      playerVars: { controls: 0, modestbranding: 1, rel: 0, playsinline: 1, disablekb: 1 },
      events: {
        onReady: () => { playerReady = true; loadVideo(); startDriftCorrection(); updatePlaybackControls(); },
        onError: () => {
          // Embed-restricted/removed video: without this the player
          // sat unstarted forever (loadedVideoKey claimed it was
          // loaded, sync treated state -1 as buffering). Clearing
          // the marker lets drift/manual sync retry, gated by
          // playerErrorRetryMs in loadVideo so it cannot loop fast.
          loadedVideoKey = null;
          playerSettled = false;
          setStatus("This video cannot play here (restricted or removed). Skip to the next song.");
          updatePlaybackControls();
        },
        onStateChange: (event) => {
          updatePlaybackControls();
          if (room.track_url && window.YT?.PlayerState) {
            const states = window.YT.PlayerState;
            const current = player.getCurrentTime?.() || 0;
            const atRoomPosition =
              Math.abs(current - expectedPosition()) <= LISTENING.driftThresholdSeconds;
            if (event.data === states.PLAYING && room.is_playing) {
              if (!playerMuted()) markAudible();
              else {
                mutedResume = true;
                if (!gestureSeen) tryUnmute();
                updatePlaybackControls();
              }
              if (atRoomPosition) { playerSettled = true; applyingRemoteUntil = 0; }
              return;
            }
            if (event.data === states.PAUSED && room.is_playing &&
                !audibleConfirmed) {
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
                markApplyingRemote();
                prepareAudio(false, true);
                if (!atRoomPosition) player.seekTo(expectedPosition(), true);
                player.playVideo();
              }
              updatePlaybackControls();
              return;
            }
            if (event.data === states.PLAYING || event.data === states.PAUSED) {
              const matchesRoom = event.data === states.PLAYING
                ? room.is_playing : !room.is_playing;
              if (matchesRoom) {
                // Echo/confirmation of room state: never write it
                // back. Reaching the room position settles us.
                if (atRoomPosition) { playerSettled = true; applyingRemoteUntil = 0; }
                return;
              }
              // Contradicting event. Only genuine user intent may
              // change the room: this player must have settled at
              // the room position/state first, not be inside the
              // load/sync grace window, and be at the room position
              // (a joiner paused/playing at ~0, an autoplay block,
              // or a background stall far behind must not reset or
              // rewind the song for everyone).
              if (!playerSettled || isApplyingRemote() || !atRoomPosition) {
                syncPlayer();
                return;
              }
              void setState({
                is_playing: event.data === states.PLAYING,
                position_seconds: current,
              });
              return;
            }
          }
          if (event.data !== window.YT.PlayerState.ENDED) return;
          // A spurious ENDED while the room position is nowhere near
          // the end (fresh join/load) must not skip/stop the room.
          const duration = player.getDuration?.() || room.track_duration_seconds || 0;
          if (!duration || expectedPosition() < duration - LISTENING.driftThresholdSeconds) {
            syncPlayer();
            return;
          }
          const key = `${room.code}|${room.video_id}|${room.state_updated_at}`;
          if (endedHandling || endedTrackKey === key) return;
          endedHandling = true; endedTrackKey = key;
          player.pauseVideo();
          const endedKey = key;
          void (async () => {
            try {
              if (queue.length) await playNext();
              // Empty queue: stop paused at 0, never replay — but
              // only if nobody already started another track, or
              // this slow ENDED would pause their new song at 0.
              else if (`${room?.code}|${room?.video_id}|${room?.state_updated_at}` === endedKey)
                await setState({ is_playing: false, position_seconds: 0 });
            } finally { endedHandling = false; }
          })();
        },
      },
    });
  }

  function loadVideo(force = false) {
    if (!playerReady || !room.video_id) return;
    if (loadedVideoKey === currentVideoKey()) return; // already loaded/playing
    if (!force && lastLoadAttemptKey === currentVideoKey() &&
        Date.now() - lastLoadAttemptAt < LISTENING.playerErrorRetryMs) return;
    lastLoadAttemptKey = currentVideoKey();
    lastLoadAttemptAt = Date.now();
    loadedVideoKey = currentVideoKey();
    playerSettled = false;
    markApplyingRemote(LISTENING.playerSettleGraceMs);
    if (room.is_playing) {
      prepareAudio(force);
      player.loadVideoById({ videoId: room.video_id, startSeconds: expectedPosition() });
    }
    else
      player.cueVideoById({ videoId: room.video_id, startSeconds: room.position_seconds || 0 });
  }

  function syncPlayer(force = false) {
    if (!playerReady) { createPlayer(); return; }
    if (loadedVideoKey !== currentVideoKey() ||
        player.getVideoData?.().video_id !== room.video_id) { loadVideo(force); return; }
    const duration = player.getDuration?.() || room.track_duration_seconds || 0;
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
      if (!force) return; // already synced: do not poke the player
    }
    // Let buffering/loading finish. Seeking a buffering player
    // restarts its buffer; doing that on every 4s drift tick made
    // solo playback load/stop repeatedly, then stall completely.
    const buffering = states && (state === states.BUFFERING || state === -1);
    // Pausing a buffering player is safe (only seeking restarts the
    // buffer): if the room paused, pause now instead of letting the
    // buffered video start playing seconds later under a paused room.
    if (buffering && !force && room.is_playing) return;
    const nowMs = Date.now();
    const largeDrift = drift > LISTENING.largeDriftSeconds;
    // Force (manual Sync / restart at 0) seeks even while buffering:
    // it is one explicit user action, not drift-tick spam.
    const seeking = force || (!buffering && drift > LISTENING.driftThresholdSeconds &&
      (largeDrift || nowMs - lastSeekAt >= LISTENING.seekCooldownMs));
    const commandNeeded = force || !stateMatches;
    // Cooldown only stops repeating the SAME command (autoplay-block
    // play spam). A genuine room play/pause flip must apply at once,
    // or the local video keeps playing under a paused room (and the
    // toggle label, which follows the local player, stays Pause).
    // ENDED/CUED under a playing room (restart/replay) also applies
    // at once, or the replay stalls until the cooldown expires.
    const commandAllowed = force ||
      room.is_playing !== lastCommandRoomPlaying ||
      (states && (state === states.ENDED || state === states.CUED)) ||
      nowMs - lastPlayCommandAt >= LISTENING.playCommandCooldownMs;
    if (!seeking && !(commandNeeded && commandAllowed)) return;
    // Only mark echo-grace when actually changing the player, so the
    // periodic drift check cannot swallow a genuine user pause/play.
    markApplyingRemote();
    if (seeking) { lastSeekAt = nowMs; player.seekTo(target, true); }
    if (commandNeeded && commandAllowed) {
      lastPlayCommandAt = nowMs;
      lastCommandRoomPlaying = room.is_playing;
      if (room.is_playing) { prepareAudio(force); player.playVideo(); }
      else player.pauseVideo();
    }
    updatePlaybackControls();
  }

  function startDriftCorrection() {
    clearInterval(driftTimer);
    driftTimer = setInterval(() => { if (!document.hidden) syncPlayer(); }, LISTENING.driftCheckMs);
  }

  async function endRoom() {
    if (!isHost() || !confirm("End this room for everyone?")) return;
    await supabase.from(TABLES.listeningRooms).delete().eq("code", room.code);
    await leave("Room ended.");
  }

  async function leave(message) {
    lyricsSeq++;
    lyricsAbort?.abort();
    lyricsState = { key: "", status: "idle", lines: [], plain: [],
      artist: "", track: "", activeIndex: -1 };
    visibilityBusy = false;
    visibilityTarget = null;
    clearSavedRoomCode();
    destroyYouTubePlayer();
    clearInterval(driftTimer); clearInterval(clockTimer); clearInterval(memberTimer);
    if (room && !message) {
      // Leaving removes presence; if the host leaves, the next present
      // member claims host via transfer_listening_host.
      await withTimeout(supabase.from(TABLES.listeningMembers).delete()
        .eq("room_code", room.code).eq("user_id", user.id));
    }
    subscribeSeq++;
    if (channel) await withTimeout(supabase.removeChannel(channel));
    channel = null; room = null; queue = []; queueVotes = []; messages = []; playedHistory = []; skipVotes = []; members = []; searchResults = [];
    controlsSignature = null; nowMetaSignature = null;
    clearTimeout(searchTimer); searchSeq++; searchAbort?.abort(); lastSearchKey = null; inFlightSearchKey = null;
    try { history.replaceState(null, "", "listen"); } catch { /* URL cleanup only */ }
    renderLobby(message ?? "");
    await refreshMyRoom();
    if (!room) renderLobby(message ?? "");
  }

  // Internal navigation/refresh must not leave the room: pagehide
  // only re-saves the code for auto-rejoin; presence is removed only
  // by manual Leave/End above.
  window.addEventListener("pagehide", () => {
    if (room) { saveRoomCode(room.code); saveRoomSnapshot(); }
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    if (room) { void heartbeatMember(); void refreshMembers(); void subscribe(); syncPlayer(); }
    else if (savedRoomCode()) void joinRoom(savedRoomCode());
    else void refreshLobby();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (room) {
      void heartbeatMember(); void refreshMembers();
      // Back in the app: resume if the browser paused us while away.
      if (room.is_playing && room.track_url && !localPlayback().playing) syncPlayer();
      if (room.track_url) void resyncRoom();
    }
    else void refreshLobby();
  });
  window.addEventListener("focus", () => { if (!room) void refreshLobby(); });

  await Promise.all([refreshMyRoom(), refreshFeatureSettings()]);
  renderLobby("", { autoJoin: true });
}
