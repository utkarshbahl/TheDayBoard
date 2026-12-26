// Jam: synced playback; everyone in the room can add, reorder,
// remove, play, pause, seek and skip. Host keeps end-room. YouTube plays in
// an official embed (ads, if any, are YouTube's — none added by us).
import { TABLES, LISTENING, EXTERNAL_URLS, SITE_ORIGIN, STORAGE_KEYS, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261226-placementdiarysearchclubfilter728";
import { identityLabel } from "./profile-utils.js?v=20261226-placementdiarysearchclubfilter728";
import { mountMultiSpeaker } from "./jam-multi-speaker.js?v=20261226-placementdiarysearchclubfilter728";
import { fetchAllRows } from "./helpers.js?v=20261226-placementdiarysearchclubfilter728";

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

  let room = null, queue = [], queueVotes = [], themeTags = [], messages = [], playedHistory = [], skipVotes = [], members = [], channel = null, player = null, playerReady = false;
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
  // Room roles (LISTENING.roles): co-host shares the host-only
  // room actions (public/private, end room). Role comes from the
  // member row the server guards; only the host can change it.
  const myRole = () => members.find((m) => m.user_id === user.id)?.role;
  const isCoHost = () => rolesEnabled && !isHost() && myRole() === "co_host";
  const canManageRoom = () => Boolean(isHost() || isCoHost());
  let roleBusyId = null;
  async function setMemberRole(member, role) {
    if (!room || !isHost() || roleBusyId) return;
    if (!rolesEnabled) { setStatus(ROLES.offText ?? ""); return; }
    roleBusyId = member.user_id; renderMembers();
    const { error } = await withTimeout(supabase.rpc(RPCS.setJamRoomRole,
      { p_room_code: room.code, p_user_id: member.user_id, p_role: role }));
    roleBusyId = null;
    if (error) { setStatus(ROLES.failedText ?? ""); renderMembers(); return; }
    member.role = role;
    const name = safeLabel(member.display_name);
    setStatus((role === "co_host" ? ROLES.madeText : ROLES.removedText)
      ?.replace("{username}", name) ?? "");
    renderMembers();
    void refreshMembers();
  }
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
  const MYSTATS = LISTENING.myStats ?? {};
  const MYPERIOD = MYSTATS.period ?? {};
  const WRAPPED = LISTENING.wrapped ?? {};
  const GOAL = LISTENING.listeningGoal ?? {};
  const GOALCOPY = GOAL.copy ?? {};
  const JOURNAL = LISTENING.journal ?? {};
  const JOURNALCOPY = JOURNAL.copy ?? {};
  const ARTIST = LISTENING.artist ?? {};
  const ARTSEARCH = ARTIST.search ?? {};
  const RADIO = ARTIST.radio ?? {};
  const RADIOCOPY = RADIO.copy ?? {};
  const HISTSEARCH = MYHIST.search ?? {};
  const PLAYLISTS = LISTENING.playlists ?? {};
  const PL = PLAYLISTS.labels ?? {};
  const COLLAB = PLAYLISTS.collab ?? {};
  const PLSEARCH = PLAYLISTS.search ?? {};
  const PLIMPORT = PLAYLISTS.importOwn ?? {};
  const PLCOPY = PLAYLISTS.copyText ?? {};
  const SETLIST = PLAYLISTS.setlist ?? {};
  const SETLISTCOPY = SETLIST.copy ?? {};
  const CL = COLLAB.labels ?? {};
  const PARTIES = LISTENING.parties ?? {};
  const CLUB = LISTENING.club ?? {};
  const CLUB_COPY = CLUB.copy ?? {};
  const ROOMCODE = LISTENING.roomCode ?? {};
  const COPYNOW = LISTENING.copyNowPlaying ?? {};
  const LCOPY = LYRICS.copy ?? {};
  const ROLES = LISTENING.roles ?? {};
  const TRANS = LISTENING.transition ?? {};
  const TRANS_LABELS = TRANS.labels ?? {};
  const PTY = PARTIES.labels ?? {};
  let liveRoomsEnabled = true, lyricsEnabled = true, lyricsTranslateEnabled = true, lyricsCopyEnabled = true, partiesEnabled = true, clubsEnabled = true, roomCodeCopyEnabled = true, copyNowPlayingEnabled = true, rolesEnabled = true, cohostPriorityEnabled = true;
  let transitionEnabled = true;
  let queueVotingEnabled = true, queueDragEnabled = true, queueAgainEnabled = true, replayEnabled = true, sleepTimerEnabled = true, myHistoryEnabled = true, myStatsEnabled = true, myStatsPeriodEnabled = true, wrappedEnabled = true, goalEnabled = true, goalCopyEnabled = true, artistEnabled = true, artistSearchEnabled = true, artistRadioEnabled = true, artistRadioCopyEnabled = true, historySearchEnabled = true, queuePlayNextEnabled = true, playlistsEnabled = true, playlistCollabEnabled = true, queueSearchEnabled = true, playlistSearchEnabled = true, playlistImportEnabled = true, playlistCopyTextEnabled = true, setlistEnabled = true, setlistCopyEnabled = true, queueDuplicatesEnabled = true, queueDuplicateCleanerEnabled = true, queueDuplicateCleanerCopyEnabled = true, queueExportEnabled = true, queueExportCopyEnabled = true, queueShuffleEnabled = true, queueEtaEnabled = true, recapEnabled = true, sessionRecapEnabled = true, fairnessEnabled = true, fairnessCopyEnabled = true, journalEnabled = true, journalCopyEnabled = true;
  const QUEUESEARCH = LISTENING.queue.search ?? {};
  const QUEUEEXPORT = LISTENING.queueExport ?? {};
  const QUEUECOPY = QUEUEEXPORT.copy ?? {};
  const QUEUEDUP = LISTENING.queue.duplicates ?? {};
  const QUEUEDUPCLEAN = QUEUEDUP.cleaner ?? {};
  const QUEUEDUPCLEANCPY = QUEUEDUPCLEAN.copy ?? {};
  const QUEUESHUFFLE = LISTENING.queueShuffle ?? {};
  const THEME = LISTENING.themeSession ?? {};
  const THEMEFILTER = THEME.queueFilter ?? {};
  const THEMEVOTE = THEME.nextVote ?? {};
  const THEMEVOTESEARCH = THEMEVOTE.optionSearch ?? {};
  let themeEnabled = true, themeBusy = false, themeDraft = "";
  let themeQueueFilterEnabled = true, themeQueueFilter = "all";
  let themeVoteEnabled = true, themeVote = null;
  let themeVoteBusy = false, themeVoteDraft = "";
  let themeVoteSearchEnabled = true, themeVoteSearchQuery = "";
  let themeVoteSearchTimer = null;
  let themeSignature = null;
  const QUEUEETA = LISTENING.queueEta ?? {};
  const QUEUENOTES = LISTENING.queueNotes ?? {};
  const NOTESFILTER = QUEUENOTES.notesFilter ?? {};
  let queueNotesEnabled = true;
  let queueNotesFilterEnabled = true, queueNotesFilter = "all";
  let noteEditingId = null, noteDraft = "", noteBusyId = null;
  const RECAP = LISTENING.roomRecap ?? {};
  const SESSION = RECAP.session ?? {};
  const SESSIONCOPY = SESSION.copy ?? {};
  const FAIR = LISTENING.queueFairness ?? {};
  const FAIRCOPY = FAIR.copy ?? {};
  let etaRecordedRoom = null;
  let recapOpen = false, recapData = null, recapState = "idle", recapBusy = false, recapRoomCode = null;
  let fairnessOpen = false, fairnessCountedRoom = null;
  const REQUESTS = LISTENING.songRequests ?? {};
  let songRequests = [], songRequestsEnabled = true, requestBusyId = null, requestsApprovalBusy = false;
  const approvalOn = () => songRequestsEnabled && Boolean(room?.requests_approval);
  let queueSearchQuery = "", queueSearchTimer = null;
  let pendingDuplicate = null, mergeDuplicatesBusy = false;
  let duplicateCleanerOpen = false;
  const duplicateKeeperChoices = new Map();
  let playlists = [], playlistsState = "loading", playlistsBusy = false, playlistStatus = "", playlistImportBusy = false;
  let playlistSearchQuery = "", playlistSearchTimer = null;
  let setlistOpen = false, setlistOrder = [], setlistPicked = new Set(),
    setlistName = "", setlistBusy = false, setlistRoomCode = null;
  let parties = [], partiesState = "loading", partiesBusy = false;
  let partyStatus = "", partyBusyId = null, partiesSignature = null;
  let clubs = [], clubsState = "loading", clubsBusy = false;
  let clubsCounted = false, clubStatus = "", clubBusyId = null;
  let clubCopyEnabled = true;
  let clubsSignature = null;
  let partyRefreshTimer = null;
  let expandedPlaylistId = null, expandedItems = [], expandedState = "";
  let myHistory = [], myHistoryState = "loading", myHistoryHasMore = false, myHistoryBusy = false;
  let myStats = null, myStatsState = "loading", myStatsBusy = false, myStatsLoaded = false;
  let myStatsSongsShown = MYSTATS.pageSize ?? 5, myStatsArtistsShown = MYSTATS.pageSize ?? 5;
  let myStatsPeriod = MYPERIOD.defaultId ?? "all";
  let wrapped = null, wrappedState = "loading", wrappedBusy = false, wrappedLoaded = false;
  let wrappedOffset = 0;
  let wrappedSongsShown = WRAPPED.pageSize ?? 5, wrappedArtistsShown = WRAPPED.pageSize ?? 5;
  let goal = null, goalState = "loading", goalBusy = false, goalLoaded = false, goalStatus = "";
  let journalEntries = [], journalWeekEntries = [], journalSummary = null;
  let journalTotal = 0, journalState = "loading", journalBusy = false;
  let journalLoaded = false, journalCounted = false, journalStatus = "";
  let journalCopyAvailable = true;
  let journalEditingId = null;
  let journalDraft = { date: "", note: "", room: "",
    historyId: null, songTitle: "", songSubtitle: "" };
  let journalSongQuery = "", journalSongResults = [], journalSongShown = 0;
  let journalSongSeq = 0, journalSongTimer = null, journalSongStatus = "";
  let artistName = "", artistData = null, artistState = "idle";
  let artistShown = ARTIST.pageSize ?? 20, artistStatus = "", artistBusy = false;
  let artistSearchQuery = "", artistSearchTimer = null;
  let radioBusy = false;
  let lastRadioSongs = [], radioCopyFeedback = "";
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
      SITE_SETTING_KEYS.jamLyricsTranslateEnabled,
      SITE_SETTING_KEYS.jamLyricsCopyEnabled,
      SITE_SETTING_KEYS.jamQueueVotingEnabled,
      SITE_SETTING_KEYS.jamQueueDragEnabled,
      SITE_SETTING_KEYS.jamQueueAgainEnabled,
      SITE_SETTING_KEYS.jamReplayEnabled,
      SITE_SETTING_KEYS.jamSleepTimerEnabled,
      SITE_SETTING_KEYS.jamMyHistoryEnabled,
      SITE_SETTING_KEYS.jamMyStatsEnabled,
      SITE_SETTING_KEYS.jamWrappedEnabled,
      SITE_SETTING_KEYS.jamListeningGoalEnabled,
      SITE_SETTING_KEYS.jamListeningGoalCopyEnabled,
      SITE_SETTING_KEYS.jamMyStatsPeriodEnabled,
      SITE_SETTING_KEYS.jamArtistEnabled,
      SITE_SETTING_KEYS.jamArtistSearchEnabled,
      SITE_SETTING_KEYS.jamArtistRadioEnabled,
      SITE_SETTING_KEYS.jamArtistRadioCopyEnabled,
      SITE_SETTING_KEYS.jamHistorySearchEnabled,
      SITE_SETTING_KEYS.jamQueuePlayNextEnabled,
      SITE_SETTING_KEYS.jamPlaylistsEnabled,
      SITE_SETTING_KEYS.jamPlaylistCollabEnabled,
      SITE_SETTING_KEYS.jamPlaylistSearchEnabled,
      SITE_SETTING_KEYS.jamPlaylistImportEnabled,
      SITE_SETTING_KEYS.jamPlaylistCopyTextEnabled,
      SITE_SETTING_KEYS.jamSetlistEnabled,
      SITE_SETTING_KEYS.jamSetlistCopyEnabled,
      SITE_SETTING_KEYS.jamQueueSearchEnabled,
      SITE_SETTING_KEYS.jamQueueDuplicatesEnabled,
      SITE_SETTING_KEYS.jamQueueDuplicateCleanerEnabled,
      SITE_SETTING_KEYS.jamQueueDuplicateCleanerCopyEnabled,
      SITE_SETTING_KEYS.jamQueueExportEnabled,
      SITE_SETTING_KEYS.jamQueueExportCopyEnabled,
      SITE_SETTING_KEYS.jamQueueShuffleEnabled,
      SITE_SETTING_KEYS.jamThemeSessionEnabled,
      SITE_SETTING_KEYS.jamThemeQueueFilterEnabled,
      SITE_SETTING_KEYS.jamThemeVoteEnabled,
      SITE_SETTING_KEYS.jamThemeVoteOptionSearchEnabled,
      SITE_SETTING_KEYS.jamQueueEtaEnabled,
      SITE_SETTING_KEYS.jamQueueNotesEnabled,
      SITE_SETTING_KEYS.jamQueueNotesFilterEnabled,
      SITE_SETTING_KEYS.jamRoomRecapEnabled,
      SITE_SETTING_KEYS.jamSessionRecapEnabled,
      SITE_SETTING_KEYS.jamQueueFairnessEnabled,
      SITE_SETTING_KEYS.jamQueueFairnessCopyEnabled,
      SITE_SETTING_KEYS.jamSongRequestsEnabled,
      SITE_SETTING_KEYS.jamPartiesEnabled,
      SITE_SETTING_KEYS.jamListeningClubEnabled,
      SITE_SETTING_KEYS.jamRoomCodeCopyEnabled,
      SITE_SETTING_KEYS.jamCopyNowPlayingEnabled,
      SITE_SETTING_KEYS.jamTransitionEnabled,
      SITE_SETTING_KEYS.jamRolesEnabled,
      SITE_SETTING_KEYS.jamCohostPriorityEnabled,
      SITE_SETTING_KEYS.jamListeningJournalEnabled,
      SITE_SETTING_KEYS.jamListeningJournalCopyEnabled].filter(Boolean);
    if (!keys.length || settingsInFlight) return false;
    settingsInFlight = true;
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.siteSettings)
        .select("key, value").in("key", keys));
      if (error || !data) return false; // keep last known / enabled fallback
      const values = new Map(data.map((row) => [row.key, String(row.value)]));
      const nextLive = values.get(SITE_SETTING_KEYS.jamLiveRoomsEnabled) !== "false";
      const nextLyrics = values.get(SITE_SETTING_KEYS.jamLyricsEnabled) !== "false";
      const nextLyricsTranslate = values.get(SITE_SETTING_KEYS.jamLyricsTranslateEnabled) !== "false";
      const nextLyricsCopy = values.get(SITE_SETTING_KEYS.jamLyricsCopyEnabled) !== "false";
      const nextVoting = values.get(SITE_SETTING_KEYS.jamQueueVotingEnabled) !== "false";
      const nextDrag = values.get(SITE_SETTING_KEYS.jamQueueDragEnabled) !== "false";
      const nextAgain = values.get(SITE_SETTING_KEYS.jamQueueAgainEnabled) !== "false";
      const nextReplay = values.get(SITE_SETTING_KEYS.jamReplayEnabled) !== "false";
      const nextSleep = values.get(SITE_SETTING_KEYS.jamSleepTimerEnabled) !== "false";
      const nextMyHistory = values.get(SITE_SETTING_KEYS.jamMyHistoryEnabled) !== "false";
      const nextMyStats = values.get(SITE_SETTING_KEYS.jamMyStatsEnabled) !== "false";
      const nextMyStatsPeriod = values.get(SITE_SETTING_KEYS.jamMyStatsPeriodEnabled) !== "false";
      const nextWrapped = values.get(SITE_SETTING_KEYS.jamWrappedEnabled) !== "false";
      const nextGoal = values.get(SITE_SETTING_KEYS.jamListeningGoalEnabled) !== "false";
      const nextGoalCopy = values.get(SITE_SETTING_KEYS.jamListeningGoalCopyEnabled) !== "false";
      const nextArtist = values.get(SITE_SETTING_KEYS.jamArtistEnabled) !== "false";
      const nextArtistSearch = values.get(SITE_SETTING_KEYS.jamArtistSearchEnabled) !== "false";
      const nextArtistRadio = values.get(SITE_SETTING_KEYS.jamArtistRadioEnabled) !== "false";
      const nextArtistRadioCopy = values.get(SITE_SETTING_KEYS.jamArtistRadioCopyEnabled) !== "false";
      const nextHistorySearch = values.get(SITE_SETTING_KEYS.jamHistorySearchEnabled) !== "false";
      const nextPlayNext = values.get(SITE_SETTING_KEYS.jamQueuePlayNextEnabled) !== "false";
      const nextPlaylists = values.get(SITE_SETTING_KEYS.jamPlaylistsEnabled) !== "false";
      const nextCollab = values.get(SITE_SETTING_KEYS.jamPlaylistCollabEnabled) !== "false";
      const nextPlaylistSearch = values.get(SITE_SETTING_KEYS.jamPlaylistSearchEnabled) !== "false";
      const nextPlaylistImport = values.get(SITE_SETTING_KEYS.jamPlaylistImportEnabled) !== "false";
      const nextPlaylistCopyText = values.get(SITE_SETTING_KEYS.jamPlaylistCopyTextEnabled) !== "false";
      const nextSetlist = values.get(SITE_SETTING_KEYS.jamSetlistEnabled) !== "false";
      const nextSetlistCopy = values.get(SITE_SETTING_KEYS.jamSetlistCopyEnabled) !== "false";
      const nextQueueSearch = values.get(SITE_SETTING_KEYS.jamQueueSearchEnabled) !== "false";
      const nextQueueDuplicates = values.get(SITE_SETTING_KEYS.jamQueueDuplicatesEnabled) !== "false";
      const nextQueueDuplicateCleaner = values.get(SITE_SETTING_KEYS.jamQueueDuplicateCleanerEnabled) !== "false";
      const nextQueueDuplicateCleanerCopy = values.get(SITE_SETTING_KEYS.jamQueueDuplicateCleanerCopyEnabled) !== "false";
      const nextQueueExport = values.get(SITE_SETTING_KEYS.jamQueueExportEnabled) !== "false";
      const nextQueueExportCopy = values.get(SITE_SETTING_KEYS.jamQueueExportCopyEnabled) !== "false";
      const nextQueueShuffle = values.get(SITE_SETTING_KEYS.jamQueueShuffleEnabled) !== "false";
      const nextTheme = values.get(SITE_SETTING_KEYS.jamThemeSessionEnabled) !== "false";
      const nextThemeFilter = values.get(SITE_SETTING_KEYS.jamThemeQueueFilterEnabled) !== "false";
      const nextThemeVote = values.get(SITE_SETTING_KEYS.jamThemeVoteEnabled) !== "false";
      const nextThemeVoteSearch = values.get(SITE_SETTING_KEYS.jamThemeVoteOptionSearchEnabled) !== "false";
      const nextQueueEta = values.get(SITE_SETTING_KEYS.jamQueueEtaEnabled) !== "false";
      const nextQueueNotes = values.get(SITE_SETTING_KEYS.jamQueueNotesEnabled) !== "false";
      const nextQueueNotesFilter = values.get(SITE_SETTING_KEYS.jamQueueNotesFilterEnabled) !== "false";
      const nextRecap = values.get(SITE_SETTING_KEYS.jamRoomRecapEnabled) !== "false";
      const nextSessionRecap = values.get(SITE_SETTING_KEYS.jamSessionRecapEnabled) !== "false";
      const nextFairness = values.get(SITE_SETTING_KEYS.jamQueueFairnessEnabled) !== "false";
      const nextFairnessCopy = values.get(SITE_SETTING_KEYS.jamQueueFairnessCopyEnabled) !== "false";
      const nextSongRequests = values.get(SITE_SETTING_KEYS.jamSongRequestsEnabled) !== "false";
      const nextParties = values.get(SITE_SETTING_KEYS.jamPartiesEnabled) !== "false";
      const nextClubs = values.get(SITE_SETTING_KEYS.jamListeningClubEnabled) !== "false";
      const nextRoomCodeCopy = values.get(SITE_SETTING_KEYS.jamRoomCodeCopyEnabled) !== "false";
      const nextCopyNowPlaying = values.get(SITE_SETTING_KEYS.jamCopyNowPlayingEnabled) !== "false";
      const nextTransition = values.get(SITE_SETTING_KEYS.jamTransitionEnabled) !== "false";
      const nextRoles = values.get(SITE_SETTING_KEYS.jamRolesEnabled) !== "false";
      const nextCohostPriority = values.get(SITE_SETTING_KEYS.jamCohostPriorityEnabled) !== "false";
      const nextJournal = values.get(SITE_SETTING_KEYS.jamListeningJournalEnabled) !== "false";
      const nextJournalCopy = values.get(SITE_SETTING_KEYS.jamListeningJournalCopyEnabled) !== "false";
      const changed = nextLive !== liveRoomsEnabled || nextLyrics !== lyricsEnabled
        || nextLyricsTranslate !== lyricsTranslateEnabled
        || nextLyricsCopy !== lyricsCopyEnabled
        || nextVoting !== queueVotingEnabled || nextDrag !== queueDragEnabled
        || nextAgain !== queueAgainEnabled || nextReplay !== replayEnabled
        || nextSleep !== sleepTimerEnabled || nextMyHistory !== myHistoryEnabled || nextMyStats !== myStatsEnabled || nextMyStatsPeriod !== myStatsPeriodEnabled || nextWrapped !== wrappedEnabled || nextGoal !== goalEnabled || nextGoalCopy !== goalCopyEnabled || nextArtist !== artistEnabled || nextArtistSearch !== artistSearchEnabled || nextArtistRadio !== artistRadioEnabled || nextArtistRadioCopy !== artistRadioCopyEnabled
        || nextHistorySearch !== historySearchEnabled
        || nextPlayNext !== queuePlayNextEnabled
        || nextPlaylists !== playlistsEnabled
        || nextCollab !== playlistCollabEnabled
        || nextPlaylistSearch !== playlistSearchEnabled
        || nextPlaylistImport !== playlistImportEnabled
        || nextPlaylistCopyText !== playlistCopyTextEnabled
        || nextSetlist !== setlistEnabled
        || nextSetlistCopy !== setlistCopyEnabled
        || nextQueueSearch !== queueSearchEnabled
        || nextQueueDuplicates !== queueDuplicatesEnabled
        || nextQueueDuplicateCleaner !== queueDuplicateCleanerEnabled
        || nextQueueDuplicateCleanerCopy !== queueDuplicateCleanerCopyEnabled
        || nextQueueExport !== queueExportEnabled
        || nextQueueExportCopy !== queueExportCopyEnabled
        || nextQueueShuffle !== queueShuffleEnabled || nextTheme !== themeEnabled || nextThemeFilter !== themeQueueFilterEnabled || nextThemeVote !== themeVoteEnabled || nextThemeVoteSearch !== themeVoteSearchEnabled
        || nextQueueEta !== queueEtaEnabled || nextQueueNotes !== queueNotesEnabled || nextQueueNotesFilter !== queueNotesFilterEnabled || nextRecap !== recapEnabled || nextSessionRecap !== sessionRecapEnabled || nextFairness !== fairnessEnabled || nextFairnessCopy !== fairnessCopyEnabled
        || nextSongRequests !== songRequestsEnabled
        || nextParties !== partiesEnabled
        || nextClubs !== clubsEnabled
        || nextRoomCodeCopy !== roomCodeCopyEnabled
        || nextCopyNowPlaying !== copyNowPlayingEnabled
        || nextTransition !== transitionEnabled
        || nextRoles !== rolesEnabled
        || nextCohostPriority !== cohostPriorityEnabled
        || nextJournal !== journalEnabled
        || nextJournalCopy !== journalCopyEnabled;
      liveRoomsEnabled = nextLive;
      lyricsEnabled = nextLyrics;
      lyricsTranslateEnabled = nextLyricsTranslate;
      lyricsCopyEnabled = nextLyricsCopy;
      queueVotingEnabled = nextVoting;
      queueDragEnabled = nextDrag;
      queueAgainEnabled = nextAgain;
      replayEnabled = nextReplay;
      sleepTimerEnabled = nextSleep;
      myHistoryEnabled = nextMyHistory;
      myStatsEnabled = nextMyStats;
      myStatsPeriodEnabled = nextMyStatsPeriod;
      wrappedEnabled = nextWrapped;
      goalEnabled = nextGoal;
      goalCopyEnabled = nextGoalCopy;
      artistEnabled = nextArtist;
      artistSearchEnabled = nextArtistSearch;
      artistRadioEnabled = nextArtistRadio;
      artistRadioCopyEnabled = nextArtistRadioCopy;
      if (!artistSearchEnabled) artistSearchQuery = "";
      if (!myStatsPeriodEnabled) myStatsPeriod = MYPERIOD.defaultId ?? "all";
      historySearchEnabled = nextHistorySearch;
      queuePlayNextEnabled = nextPlayNext;
      playlistsEnabled = nextPlaylists;
      playlistCollabEnabled = nextCollab;
      playlistSearchEnabled = nextPlaylistSearch;
      playlistImportEnabled = nextPlaylistImport;
      playlistCopyTextEnabled = nextPlaylistCopyText;
      setlistEnabled = nextSetlist;
      setlistCopyEnabled = nextSetlistCopy;
      if (!setlistEnabled) setlistOpen = false;
      if (!playlistSearchEnabled) playlistSearchQuery = "";
      queueSearchEnabled = nextQueueSearch;
      queueDuplicatesEnabled = nextQueueDuplicates;
      queueDuplicateCleanerEnabled = nextQueueDuplicateCleaner;
      queueDuplicateCleanerCopyEnabled = nextQueueDuplicateCleanerCopy;
      if (!queueDuplicateCleanerEnabled) duplicateCleanerOpen = false;
      queueExportEnabled = nextQueueExport;
      queueExportCopyEnabled = nextQueueExportCopy;
      queueShuffleEnabled = nextQueueShuffle;
      themeEnabled = nextTheme;
      themeQueueFilterEnabled = nextThemeFilter;
      if (!themeQueueFilterEnabled || !themeEnabled) themeQueueFilter = "all";
      themeVoteEnabled = nextThemeVote;
      themeVoteSearchEnabled = nextThemeVoteSearch;
      if (!themeVoteSearchEnabled || !themeVoteEnabled) themeVoteSearchQuery = "";
      queueEtaEnabled = nextQueueEta;
      queueNotesEnabled = nextQueueNotes;
      queueNotesFilterEnabled = nextQueueNotesFilter;
      if (!queueNotesEnabled || !queueNotesFilterEnabled) queueNotesFilter = "all";
      if (!queueNotesEnabled) { noteEditingId = null; noteDraft = ""; }
      recapEnabled = nextRecap;
      sessionRecapEnabled = nextSessionRecap;
      fairnessEnabled = nextFairness;
      fairnessCopyEnabled = nextFairnessCopy;
      songRequestsEnabled = nextSongRequests;
      if (!queueDuplicatesEnabled) pendingDuplicate = null;
      partiesEnabled = nextParties;
      clubsEnabled = nextClubs;
      roomCodeCopyEnabled = nextRoomCodeCopy;
      copyNowPlayingEnabled = nextCopyNowPlaying;
      transitionEnabled = nextTransition;
      rolesEnabled = nextRoles;
      cohostPriorityEnabled = nextCohostPriority;
      journalEnabled = nextJournal;
      journalCopyEnabled = nextJournalCopy;
      if (!transitionEnabled) { stopFade(); applyTargetVolume(); }
      if (!queueSearchEnabled) queueSearchQuery = "";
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

  // --- Your listening stats (own Jam history only) ----------------
  // Plain-text top songs/artists on the lobby, private to you.
  // Fetched once per visit (the view is counted once); Load more
  // pages through the full ranking with no display cap.
  const statsFill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  async function refreshMyStats(force = false) {
    if (!myStatsEnabled || !myHistoryEnabled || room || myStatsBusy || (myStatsLoaded && !force)) return;
    myStatsBusy = true;
    try {
      const { data, error } = await withTimeout(supabase.rpc(RPCS.myJamListeningStats,
        { p_period: myStatsPeriodEnabled ? myStatsPeriod : (MYPERIOD.defaultId ?? "all") }));
      if (room) return;
      if (error || !data) { myStatsState = "unavailable"; renderMyStats(); return; }
      if (data.enabled === false) { myStatsEnabled = false; renderMyStats(); return; }
      myStats = data; myStatsState = "ready"; myStatsLoaded = true;
      renderMyStats();
    } finally { myStatsBusy = false; }
  }
  function renderMyStats() {
    const el = root.querySelector("[data-my-stats]");
    if (!el) return;
    if (!myStatsEnabled || !myHistoryEnabled) { el.hidden = true; return; }
    el.hidden = false;
    let body;
    if (myStatsState === "loading" && !myStats)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(MYSTATS.loadingText ?? "")}</p>`;
    else if (myStatsState === "unavailable" && !myStats)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(MYSTATS.unavailableText ?? "")}</p>`;
    else if (!myStats?.total)
      body = `<p class="listen-status listen-status-flush">${esc(MYSTATS.emptyText ?? "")}</p>`;
    else {
      const songs = Array.isArray(myStats.topSongs) ? myStats.topSongs : [];
      const artists = Array.isArray(myStats.topArtists) ? myStats.topArtists : [];
      const line = (text) => `<p class="listen-status listen-status-flush">${esc(text)}</p>`;
      body = line(statsFill(MYSTATS.summaryLine, {
          total: myStats.total ?? 0, songs: myStats.songs ?? 0, artists: myStats.artists ?? 0 }))
        + `<h3 class="listen-section-title">${esc(MYSTATS.topSongsTitle ?? "")}</h3>`
        + songs.slice(0, myStatsSongsShown).map((song, i) => line(statsFill(MYSTATS.songLine, {
            rank: i + 1, name: song.name || (MYSTATS.untitledLabel ?? ""),
            artist: song.artist ? statsFill(MYSTATS.artistSuffix, { artist: song.artist }) : "",
            count: song.count ?? 0 }))).join("")
        + (myStatsSongsShown < songs.length
          ? `<button type="button" class="listen-btn" data-my-stats-more-songs>${esc(MYSTATS.loadMoreLabel ?? "")}</button>` : "")
        + `<h3 class="listen-section-title">${esc(MYSTATS.topArtistsTitle ?? "")}</h3>`
        + (artists.length ? artists.slice(0, myStatsArtistsShown).map((artist, i) =>
            `<p class="listen-status listen-status-flush">${esc(statsFill(MYSTATS.artistLine, {
              rank: i + 1, name: artist.name, count: artist.count ?? 0 }))}${artistEnabled && artist.name ? ` <button type="button" class="listen-btn" data-artist-open="${esc(artist.name)}">${esc(ARTIST.viewLabel ?? "")}</button>` : ""}</p>`).join("")
          : line(MYSTATS.emptyText ?? ""))
        + (myStatsArtistsShown < artists.length
          ? `<button type="button" class="listen-btn" data-my-stats-more-artists>${esc(MYSTATS.loadMoreLabel ?? "")}</button>` : "");
    }
    const periodRow = myStatsPeriodEnabled && Array.isArray(MYPERIOD.options)
      ? `<p class="listen-status listen-status-flush">${MYPERIOD.options.map((option) =>
          `<button type="button" class="listen-btn" data-my-stats-period="${esc(option.id)}" aria-pressed="${myStatsPeriod === option.id}">${esc(option.label)}${myStatsPeriod === option.id ? esc(MYPERIOD.activeSuffix ?? "") : ""}</button>`).join(" ")}</p>`
      : "";
    el.innerHTML = `<h2>${esc(MYSTATS.title ?? "")}</h2>`
      + `<p class="listen-status listen-status-flush">${esc(MYSTATS.hintText ?? "")}</p>${periodRow}${body}`;
    el.querySelectorAll("[data-my-stats-period]").forEach((button) =>
      button.addEventListener("click", () => {
        if (myStatsBusy || button.dataset.myStatsPeriod === myStatsPeriod) return;
        myStatsPeriod = button.dataset.myStatsPeriod;
        myStatsSongsShown = MYSTATS.pageSize ?? 5;
        myStatsArtistsShown = MYSTATS.pageSize ?? 5;
        myStatsState = "loading"; renderMyStats();
        void refreshMyStats(true);
      }));
    el.querySelector("[data-my-stats-more-songs]")?.addEventListener("click", () => {
      myStatsSongsShown += MYSTATS.pageSize ?? 5; renderMyStats(); });
    el.querySelector("[data-my-stats-more-artists]")?.addEventListener("click", () => {
      myStatsArtistsShown += MYSTATS.pageSize ?? 5; renderMyStats(); });
    el.querySelectorAll("[data-artist-open]").forEach((button) =>
      button.addEventListener("click", () => void openArtist(button.dataset.artistOpen)));
  }


  // --- Your month in Jam (own calendar-month wrapped) -------------
  // Plain-text recap, private to you; This/Last month only.
  async function refreshWrapped(force = false) {
    if (!wrappedEnabled || !myHistoryEnabled || room || wrappedBusy
        || (wrappedLoaded && !force)) return;
    wrappedBusy = true;
    try {
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.myJamWrapped, { p_month_offset: wrappedOffset }));
      if (room) return;
      if (error || !data) { wrappedState = "unavailable"; renderWrapped(); return; }
      if (data.enabled === false) { wrappedEnabled = false; renderWrapped(); return; }
      wrapped = data; wrappedState = "ready"; wrappedLoaded = true;
      renderWrapped();
    } finally { wrappedBusy = false; }
  }
  function renderWrapped() {
    const el = root.querySelector("[data-my-wrapped]");
    if (!el) return;
    if (!wrappedEnabled || !myHistoryEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const line = (text) => `<p class="listen-status listen-status-flush">${esc(text)}</p>`;
    let body;
    if (wrappedState === "loading" && !wrapped)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(WRAPPED.loadingText ?? "")}</p>`;
    else if (wrappedState === "unavailable" && !wrapped)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(WRAPPED.unavailableText ?? "")}</p>`;
    else if (!wrapped?.total)
      body = line(WRAPPED.emptyText ?? "");
    else {
      const songs = Array.isArray(wrapped.topSongs) ? wrapped.topSongs : [];
      const artists = Array.isArray(wrapped.topArtists) ? wrapped.topArtists : [];
      const secs = Number(wrapped.listeningSeconds) || 0;
      const mins = Math.round(secs / 60);
      const time = mins >= 60
        ? statsFill(WRAPPED.timeHours, { hours: Math.floor(mins / 60), minutes: mins % 60 })
        : statsFill(WRAPPED.timeMinutes, { minutes: Math.max(mins, secs > 0 ? 1 : 0) });
      body = (wrapped.monthLabel ? line(statsFill(WRAPPED.monthLine, { month: wrapped.monthLabel })) : "")
        + line(statsFill(WRAPPED.summaryLine, {
            total: wrapped.total ?? 0, songs: wrapped.songs ?? 0,
            artists: wrapped.artists ?? 0, days: wrapped.activeDays ?? 0 }))
        + (secs > 0 ? line(statsFill(WRAPPED.timeLine, { time })) : "")
        + `<h3 class="listen-section-title">${esc(WRAPPED.topSongsTitle ?? "")}</h3>`
        + songs.slice(0, wrappedSongsShown).map((song, i) => line(statsFill(WRAPPED.songLine, {
            rank: i + 1, name: song.name || (WRAPPED.untitledLabel ?? ""),
            artist: song.artist ? statsFill(WRAPPED.artistSuffix, { artist: song.artist }) : "",
            count: song.count ?? 0 }))).join("")
        + (wrappedSongsShown < songs.length
          ? `<button type="button" class="listen-btn" data-wrapped-more-songs>${esc(WRAPPED.loadMoreLabel ?? "")}</button>` : "")
        + `<h3 class="listen-section-title">${esc(WRAPPED.topArtistsTitle ?? "")}</h3>`
        + (artists.length ? artists.slice(0, wrappedArtistsShown).map((artist, i) =>
            line(statsFill(WRAPPED.artistLine, {
              rank: i + 1, name: artist.name, count: artist.count ?? 0 }))).join("")
          : line(WRAPPED.emptyText ?? ""))
        + (wrappedArtistsShown < artists.length
          ? `<button type="button" class="listen-btn" data-wrapped-more-artists>${esc(WRAPPED.loadMoreLabel ?? "")}</button>` : "");
    }
    const options = Array.isArray(WRAPPED.options) ? WRAPPED.options : [];
    const monthRow = options.length
      ? `<p class="listen-status listen-status-flush">${options.map((option) =>
          `<button type="button" class="listen-btn" data-wrapped-month="${esc(option.id)}" aria-pressed="${wrappedOffset === option.id}">${esc(option.label)}${wrappedOffset === option.id ? esc(WRAPPED.activeSuffix ?? "") : ""}</button>`).join(" ")}</p>`
      : "";
    el.innerHTML = `<h2>${esc(WRAPPED.title ?? "")}</h2>`
      + `<p class="listen-status listen-status-flush">${esc(WRAPPED.hintText ?? "")}</p>${monthRow}${body}`;
    el.querySelectorAll("[data-wrapped-month]").forEach((button) =>
      button.addEventListener("click", () => {
        const next = Number(button.dataset.wrappedMonth);
        if (wrappedBusy || next === wrappedOffset) return;
        wrappedOffset = next;
        wrappedSongsShown = WRAPPED.pageSize ?? 5;
        wrappedArtistsShown = WRAPPED.pageSize ?? 5;
        wrappedState = "loading"; renderWrapped();
        void refreshWrapped(true);
      }));
    el.querySelector("[data-wrapped-more-songs]")?.addEventListener("click", () => {
      wrappedSongsShown += WRAPPED.pageSize ?? 5; renderWrapped(); });
    el.querySelector("[data-wrapped-more-artists]")?.addEventListener("click", () => {
      wrappedArtistsShown += WRAPPED.pageSize ?? 5; renderWrapped(); });
  }

  // --- Weekly listening goal (own minutes, Mon-Sun) ---------------
  // Plain-text progress from your own Jam history; set a goal in
  // minutes, presets or your own number. Private, no reminders.
  function goalProgress(week, goalMinutes) {
    const pct = goalMinutes > 0
      ? Math.min(100, Math.round((week / goalMinutes) * 100)) : 0;
    return { pct, left: Math.max(0, goalMinutes - week),
      reached: goalMinutes > 0 && week >= goalMinutes };
  }
  async function refreshGoal(force = false) {
    if (!goalEnabled || !myHistoryEnabled || room || goalBusy
        || (goalLoaded && !force)) return;
    goalBusy = true;
    try {
      const { data, error } = await withTimeout(
        supabase.rpc(RPCS.myJamListeningGoal));
      if (room) return;
      if (error || !data) { goalState = "unavailable"; renderGoal(); return; }
      if (data.enabled === false) { goalEnabled = false; renderGoal(); return; }
      goal = data; goalState = "ready"; goalLoaded = true;
      renderGoal();
    } finally { goalBusy = false; }
  }
  function renderGoal() {
    const el = root.querySelector("[data-listening-goal]");
    if (!el) return;
    if (!goalEnabled || !myHistoryEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const line = (text) => `<p class="listen-status listen-status-flush">${esc(text)}</p>`;
    let body;
    if (goalState === "loading" && !goal)
      body = line(GOAL.loadingText ?? "");
    else if (goalState === "unavailable" && !goal)
      body = line(GOAL.unavailableText ?? "");
    else {
      const week = Number(goal?.weekMinutes) || 0;
      const goalMinutes = Number(goal?.goalMinutes) || 0;
      const progress = goalProgress(week, goalMinutes);
      body = (goal?.weekLabel
          ? line(statsFill(GOAL.weekLine, { week: goal.weekLabel })) : "")
        + (goalMinutes
          ? line(statsFill(GOAL.progressLine, { week, goal: goalMinutes,
              pct: progress.pct, songs: goal?.songs ?? 0,
              days: goal?.activeDays ?? 0 }))
            + line(progress.reached ? (GOAL.reachedLine ?? "")
              : statsFill(GOAL.leftLine, { left: progress.left }))
          : line(statsFill(GOAL.noGoalLine, { week,
              songs: goal?.songs ?? 0, days: goal?.activeDays ?? 0 })))
        + `<p class="listen-status listen-status-flush">${(GOAL.presets ?? []).map((minutes) =>
            `<button type="button" class="listen-btn" data-goal-preset="${esc(minutes)}" aria-pressed="${goalMinutes === minutes}">${esc(statsFill(GOAL.presetLabel, { minutes }))}</button>`).join(" ")}</p>`
        + `<form class="listen-form" data-goal-form>
            <input name="minutes" type="number" inputmode="numeric"
              min="${esc(GOAL.minMinutes ?? 15)}" max="${esc(GOAL.maxMinutes ?? 10080)}"
              value="${goalMinutes || ""}" aria-label="${esc(GOAL.goalLabel ?? "")}" required>
            <button class="listen-btn listen-btn-primary" type="submit" data-goal-save>${esc(GOAL.saveLabel ?? "")}</button>
            ${goalMinutes ? `<button class="listen-btn" type="button" data-goal-clear>${esc(GOAL.clearLabel ?? "")}</button>` : ""}
          </form>`
        + (goalMinutes && goalCopyEnabled && goal?.copyEnabled !== false
          ? `<p class="listen-status listen-status-flush"><button type="button" class="listen-btn" data-goal-copy>${esc(GOALCOPY.label ?? "")}</button></p>`
          : "")
        + (goalStatus ? line(goalStatus) : "");
    }
    el.innerHTML = `<h2>${esc(GOAL.title ?? "")}</h2>`
      + `<p class="listen-status listen-status-flush">${esc(GOAL.hintText ?? "")}</p>${body}`;
    const applyGoal = async (rpc, args, okLabel) => {
      if (goalBusy) return;
      goalBusy = true;
      try {
        const { data, error } = await withTimeout(supabase.rpc(rpc, args));
        if (error || !data) throw error ?? new Error("goal");
        if (data.enabled === false) { goalEnabled = false; return; }
        goal = data; goalState = "ready"; goalLoaded = true;
        goalStatus = okLabel ?? "";
      } catch {
        goalStatus = statsFill(GOAL.failedLabel, {
          min: GOAL.minMinutes ?? 15, max: GOAL.maxMinutes ?? 10080 });
      } finally { goalBusy = false; renderGoal(); }
    };
    el.querySelectorAll("[data-goal-preset]").forEach((button) =>
      button.addEventListener("click", () =>
        void applyGoal(RPCS.setJamListeningGoal,
          { p_minutes: Number(button.dataset.goalPreset) },
          GOAL.savedLabel)));
    el.querySelector("[data-goal-form]")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const minutes = Number(new FormData(event.target).get("minutes"));
      if (!Number.isInteger(minutes)
          || minutes < (GOAL.minMinutes ?? 15)
          || minutes > (GOAL.maxMinutes ?? 10080)) {
        goalStatus = statsFill(GOAL.failedLabel, {
          min: GOAL.minMinutes ?? 15, max: GOAL.maxMinutes ?? 10080 });
        renderGoal(); return;
      }
      void applyGoal(RPCS.setJamListeningGoal,
        { p_minutes: minutes }, GOAL.savedLabel);
    });
    el.querySelector("[data-goal-clear]")?.addEventListener("click", () =>
      void applyGoal(RPCS.clearJamListeningGoal, {}, GOAL.clearedLabel));
    // Copy listening goal (GOAL.copy): own goal + progress as
    // plain text, clipboard only; only a count is recorded.
    el.querySelector("[data-goal-copy]")?.addEventListener("click", async () => {
      const week = Number(goal?.weekMinutes) || 0;
      const goalMinutes = Number(goal?.goalMinutes) || 0;
      if (!goalMinutes) return;
      const progress = goalProgress(week, goalMinutes);
      const lines = [GOALCOPY.heading ?? GOAL.title ?? ""];
      if (goal?.weekLabel)
        lines.push(statsFill(GOAL.weekLine, { week: goal.weekLabel }));
      lines.push(statsFill(GOAL.progressLine, { week, goal: goalMinutes,
        pct: progress.pct, songs: goal?.songs ?? 0,
        days: goal?.activeDays ?? 0 }));
      lines.push(progress.reached ? (GOAL.reachedLine ?? "")
        : statsFill(GOAL.leftLine, { left: progress.left }));
      try {
        await navigator.clipboard.writeText(lines.filter(Boolean).join("\n"));
        goalStatus = GOALCOPY.copiedLabel ?? "";
        void supabase.rpc(RPCS.recordJamListeningGoalCopy)
          .then(() => {}, () => {});
      } catch {
        goalStatus = GOALCOPY.failedLabel ?? "";
      }
      renderGoal();
    });
  }

  // --- Listening journal (own private entries) -------------------
  // Plain-text note + date, optionally linked to a song from
  // your own Jam history search and/or a room code, with a
  // weekly summary. Own rows only (server-checked); Load
  // more pages through everything with no display cap.
  const journalDateLabel = (value) => {
    const date = new Date(`${String(value ?? "").slice(0, 10)}T00:00:00`);
    return Number.isNaN(date.getTime()) ? String(value ?? "")
      : date.toLocaleDateString(undefined,
          { day: "numeric", month: "short", year: "numeric" });
  };
  const journalSongLabel = (entry) => [entry?.songTitle,
    entry?.songSubtitle].filter(Boolean).join(" · ");
  async function refreshJournal(append = false) {
    if (!journalEnabled || room || journalBusy) return;
    journalBusy = true;
    try {
      const countView = !journalCounted && !append;
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.myJamListeningJournal, {
          p_limit: JOURNAL.pageSize ?? 10,
          p_offset: append ? journalEntries.length : 0,
          p_count_view: countView }));
      if (room) return;
      if (error || !data) {
        if (!journalLoaded) journalState = "unavailable";
        renderJournal(); return;
      }
      if (countView) journalCounted = true;
      if (data.enabled === false) {
        journalEnabled = false; renderJournal(); return;
      }
      journalCopyAvailable = data.copyEnabled !== false;
      const rows = Array.isArray(data.entries) ? data.entries : [];
      journalEntries = append ? [...journalEntries, ...rows] : rows;
      journalWeekEntries = Array.isArray(data.weekEntries)
        ? data.weekEntries : [];
      journalSummary = data.summary ?? null;
      journalTotal = Number(data.total) || 0;
      journalState = "ready"; journalLoaded = true;
      renderJournal();
    } finally { journalBusy = false; }
  }
  async function runJournalSongSearch(query) {
    const seq = ++journalSongSeq;
    if (!journalEnabled || !myHistoryEnabled || room) return;
    journalSongStatus = JOURNAL.songSearchingText ?? "";
    renderJournalSongResults();
    const pattern = `"%${query.replace(/[%_\\"]/g, "\\$&")}%"`;
    const { data, error } = await withTimeout(fetchAllRows((from, to) =>
      supabase.from(TABLES.jamMyHistory).select("*").eq("user_id", user.id)
        .or(`track_title.ilike.${pattern},track_subtitle.ilike.${pattern}`)
        .order("created_at", { ascending: false }).range(from, to)));
    if (seq !== journalSongSeq || room) return;
    if (error || !data) {
      journalSongResults = []; journalSongShown = 0;
      journalSongStatus = JOURNAL.songFailedText ?? "";
      renderJournalSongResults(); return;
    }
    const seen = new Set();
    journalSongResults = data.filter((item) => {
      const key = trackKey(item);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    journalSongShown = JOURNAL.songPageSize ?? 20;
    journalSongStatus = journalSongResults.length
      ? "" : (JOURNAL.songEmptyText ?? "");
    renderJournalSongResults();
  }
  function renderJournalSongResults() {
    const list = root.querySelector("[data-journal-song-results]");
    const statusEl = root.querySelector("[data-journal-song-status]");
    if (!list) return;
    if (statusEl) statusEl.textContent = journalSongStatus;
    const shown = journalSongResults.slice(0, journalSongShown);
    list.innerHTML = shown.map((item) => `<li>
      <span class="listen-queue-main">${trackMetaHtml(item)}</span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-journal-song-pick="${esc(item.id)}">${esc(JOURNAL.songPickLabel ?? "")}</button>
      </span></li>`).join("")
      + (journalSongShown < journalSongResults.length
        ? `<li><button type="button" class="listen-btn" data-journal-song-more>${esc(JOURNAL.loadMoreLabel ?? "")}</button></li>` : "");
    list.querySelector("[data-journal-song-more]")
      ?.addEventListener("click", () => {
        journalSongShown += JOURNAL.songPageSize ?? 20;
        renderJournalSongResults();
      });
    list.querySelectorAll("[data-journal-song-pick]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const item = journalSongResults.find(
          (h) => String(h.id) === btn.dataset.journalSongPick);
        if (!item) return;
        journalDraft.historyId = item.id;
        journalDraft.songTitle = item.track_title ?? "";
        journalDraft.songSubtitle = item.track_subtitle ?? "";
        if (!journalDraft.room && /^[0-9]{6}$/.test(item.room_code ?? ""))
          journalDraft.room = item.room_code;
        journalSongQuery = ""; journalSongResults = [];
        journalSongShown = 0; journalSongStatus = "";
        renderJournal();
      }));
  }
  function renderJournal() {
    const el = root.querySelector("[data-listening-journal]");
    if (!el) return;
    if (!journalEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const line = (text) => `<p class="listen-status listen-status-flush">${esc(text)}</p>`;
    if (!journalDraft.date)
      journalDraft.date = new Date().toLocaleDateString("en-CA");
    let body;
    if (journalState === "loading" && !journalLoaded)
      body = line(JOURNAL.loadingText ?? "");
    else if (journalState === "unavailable" && !journalLoaded)
      body = line(JOURNAL.unavailableText ?? "");
    else {
      const summary = journalSummary ?? {};
      body = line(statsFill(JOURNAL.weekLine, {
          week: journalDateLabel(summary.weekStart),
          entries: summary.weekEntries ?? 0,
          days: summary.weekDays ?? 0,
          songs: summary.weekSongs ?? 0,
          rooms: summary.weekRooms ?? 0 }))
        + line(statsFill(JOURNAL.totalLine, { total: journalTotal }))
        + `<form class="listen-form" data-journal-form>
            <input name="date" type="date" value="${esc(journalDraft.date)}"
              aria-label="${esc(JOURNAL.dateLabel ?? "")}" required>
            <input name="note" type="text"
              maxlength="${esc(JOURNAL.noteMaxLength ?? 500)}"
              value="${esc(journalDraft.note)}"
              placeholder="${esc(JOURNAL.notePlaceholder ?? "")}"
              aria-label="${esc(JOURNAL.noteLabel ?? "")}" required>
            <input name="room" type="text" inputmode="numeric"
              maxlength="${esc(LISTENING.codeLength)}"
              value="${esc(journalDraft.room)}"
              placeholder="${esc(JOURNAL.roomPlaceholder ?? "")}"
              aria-label="${esc(JOURNAL.roomLabel ?? "")}">
            <button class="listen-btn listen-btn-primary" type="submit" data-journal-save>${esc(journalEditingId ? (JOURNAL.saveLabel ?? "") : (JOURNAL.addLabel ?? ""))}</button>
            ${journalEditingId ? `<button class="listen-btn" type="button" data-journal-cancel>${esc(JOURNAL.cancelLabel ?? "")}</button>` : ""}
          </form>`
        + (journalDraft.historyId
          ? line(statsFill(JOURNAL.linkedSongLine, {
              song: journalSongLabel(journalDraft) }))
            + `<p class="listen-status listen-status-flush"><button type="button" class="listen-btn" data-journal-song-clear>${esc(JOURNAL.songClearLabel ?? "")}</button></p>`
          : myHistoryEnabled
            ? `<form class="listen-form" data-journal-song-search>
                <input name="song" type="search" value="${esc(journalSongQuery)}"
                  placeholder="${esc(JOURNAL.songSearchPlaceholder ?? "")}"
                  aria-label="${esc(JOURNAL.songSearchLabel ?? "")}">
              </form>
              <p class="listen-status listen-status-flush" role="status" data-journal-song-status>${esc(journalSongStatus)}</p>
              <ul class="listen-queue" data-journal-song-results></ul>`
            : "")
        + (journalCopyEnabled && journalCopyAvailable && journalWeekEntries.length
          ? `<p class="listen-status listen-status-flush"><button type="button" class="listen-btn" data-journal-copy>${esc(JOURNALCOPY.label ?? "")}</button></p>`
          : "")
        + (journalStatus ? line(journalStatus) : "")
        + (!journalEntries.length
          ? line(JOURNAL.emptyText ?? "")
          : `<ul class="listen-queue">${journalEntries.map((entry) => {
              const song = journalSongLabel(entry);
              const meta = statsFill(JOURNAL.entryMetaLine, {
                date: journalDateLabel(entry.date),
                song: song ? statsFill(JOURNAL.entrySongSuffix,
                  { song }) : "",
                room: entry.roomCode
                  ? statsFill(JOURNAL.entryRoomSuffix,
                      { room: entry.roomCode }) : "" });
              return `<li>
                <span class="listen-queue-text"><strong>${esc(entry.note)}</strong>
                <small>${esc(meta)}</small></span>
                <span class="listen-queue-actions">
                  <button type="button" class="listen-btn" data-journal-edit="${esc(entry.id)}">${esc(JOURNAL.editLabel ?? "")}</button>
                  <button type="button" class="listen-btn" data-journal-delete="${esc(entry.id)}">${esc(JOURNAL.deleteLabel ?? "")}</button>
                </span></li>`;
            }).join("")}</ul>`
            + line(statsFill(JOURNAL.shownLine, {
                shown: journalEntries.length, total: journalTotal }))
            + (journalTotal > journalEntries.length
              ? `<button type="button" class="listen-btn" data-journal-more>${esc(JOURNAL.loadMoreLabel ?? "")}</button>` : ""));
    }
    el.innerHTML = `<h2>${esc(JOURNAL.title ?? "")}</h2>`
      + line(JOURNAL.hintText ?? "") + body;
    const form = el.querySelector("[data-journal-form]");
    form?.addEventListener("input", () => {
      journalDraft.date = form.elements.date.value;
      journalDraft.note = form.elements.note.value;
      journalDraft.room = form.elements.room.value.replace(/\D/g, "")
        .slice(0, LISTENING.codeLength);
      if (form.elements.room.value !== journalDraft.room)
        form.elements.room.value = journalDraft.room;
    });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (journalBusy) return;
      const note = journalDraft.note.trim();
      const roomCode = journalDraft.room.trim();
      if (!note || !journalDraft.date
          || (roomCode && roomCode.length !== LISTENING.codeLength)) {
        journalStatus = JOURNAL.failedLabel ?? "";
        renderJournal(); return;
      }
      journalBusy = true;
      const saveBtn = el.querySelector("[data-journal-save]");
      if (saveBtn) { saveBtn.disabled = true;
        saveBtn.textContent = JOURNAL.savingLabel ?? ""; }
      try {
        const { data, error } = await withTimeout(supabase.rpc(
          RPCS.saveJamJournalEntry, {
            p_id: journalEditingId, p_date: journalDraft.date,
            p_note: note, p_history_id: journalDraft.historyId,
            p_room_code: roomCode || null }));
        if (error || !data?.ok) throw error ?? new Error("journal");
        journalEditingId = null;
        journalDraft = { date: new Date().toLocaleDateString("en-CA"),
          note: "", room: "", historyId: null,
          songTitle: "", songSubtitle: "" };
        journalStatus = JOURNAL.savedLabel ?? "";
      } catch {
        journalStatus = JOURNAL.failedLabel ?? "";
      } finally { journalBusy = false; }
      await refreshJournal();
      renderJournal();
    });
    el.querySelector("[data-journal-cancel]")
      ?.addEventListener("click", () => {
        journalEditingId = null;
        journalDraft = { date: new Date().toLocaleDateString("en-CA"),
          note: "", room: "", historyId: null,
          songTitle: "", songSubtitle: "" };
        journalStatus = ""; renderJournal();
      });
    el.querySelector("[data-journal-song-clear]")
      ?.addEventListener("click", () => {
        journalDraft.historyId = null;
        journalDraft.songTitle = ""; journalDraft.songSubtitle = "";
        renderJournal();
      });
    const songInput = el.querySelector("[data-journal-song-search] input");
    songInput?.addEventListener("input", () => {
      journalSongQuery = songInput.value;
      clearTimeout(journalSongTimer);
      journalSongSeq++;
      const query = journalSongQuery.trim();
      if (query.length < (JOURNAL.songMinLength ?? 2)) {
        journalSongResults = []; journalSongShown = 0;
        journalSongStatus = ""; renderJournalSongResults(); return;
      }
      journalSongTimer = setTimeout(
        () => void runJournalSongSearch(query),
        JOURNAL.songDebounceMs ?? 300);
    });
    el.querySelector("[data-journal-song-search]")
      ?.addEventListener("submit", (event) => event.preventDefault());
    renderJournalSongResults();
    el.querySelectorAll("[data-journal-edit]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const entry = journalEntries.find(
          (e) => String(e.id) === btn.dataset.journalEdit);
        if (!entry) return;
        journalEditingId = entry.id;
        journalDraft = { date: String(entry.date).slice(0, 10),
          note: entry.note ?? "", room: entry.roomCode ?? "",
          historyId: entry.historyId ?? null,
          songTitle: entry.songTitle ?? "",
          songSubtitle: entry.songSubtitle ?? "" };
        journalStatus = ""; renderJournal();
      }));
    el.querySelectorAll("[data-journal-delete]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        if (journalBusy) return;
        journalBusy = true; btn.disabled = true;
        try {
          const { data, error } = await withTimeout(supabase.rpc(
            RPCS.deleteJamJournalEntry, { p_id: btn.dataset.journalDelete }));
          if (error || !data?.ok) throw error ?? new Error("journal");
          if (journalEditingId === btn.dataset.journalDelete) {
            journalEditingId = null;
            journalDraft = { date: new Date().toLocaleDateString("en-CA"),
              note: "", room: "", historyId: null,
              songTitle: "", songSubtitle: "" };
          }
          journalStatus = JOURNAL.deletedLabel ?? "";
        } catch {
          journalStatus = JOURNAL.deleteFailedLabel ?? "";
        } finally { journalBusy = false; }
        await refreshJournal();
        renderJournal();
      }));
    el.querySelector("[data-journal-more]")
      ?.addEventListener("click", () => void refreshJournal(true));
    // Copy journal week (JOURNAL.copy): own entries this
    // week as plain text, clipboard only; counts recorded.
    el.querySelector("[data-journal-copy]")
      ?.addEventListener("click", async () => {
        if (!journalWeekEntries.length) return;
        const lines = [statsFill(JOURNALCOPY.heading, {
          week: journalDateLabel(journalSummary?.weekStart) })];
        for (const entry of journalWeekEntries) {
          const song = journalSongLabel(entry);
          lines.push(statsFill(JOURNALCOPY.entryLine, {
            date: journalDateLabel(entry.date),
            song: song ? statsFill(JOURNAL.entrySongSuffix,
              { song }) : "",
            room: entry.roomCode
              ? statsFill(JOURNAL.entryRoomSuffix,
                  { room: entry.roomCode }) : "",
            note: entry.note ?? "" }));
        }
        try {
          await navigator.clipboard.writeText(lines.join("\n"));
          journalStatus = JOURNALCOPY.copiedLabel ?? "";
          void supabase.rpc(RPCS.recordJamJournalCopy,
            { p_entries: journalWeekEntries.length })
            .then(() => {}, () => {});
        } catch {
          journalStatus = JOURNALCOPY.failedLabel ?? "";
        }
        renderJournal();
      });
  }

  // --- Artist page (own Jam history by artist) --------------------
  // Plain text, own rows only (server-checked). Queue all is
  // room-only and skips songs already queued or playing.
  async function openArtist(name) {
    const clean = String(name ?? "").trim();
    if (!clean || !artistEnabled || !myHistoryEnabled || artistBusy) return;
    artistName = clean; artistState = "loading"; artistStatus = "";
    artistSearchQuery = "";
    artistShown = ARTIST.pageSize ?? 20; artistBusy = true;
    renderArtist();
    try {
      const { data, error } = await withTimeout(supabase.rpc(RPCS.myJamArtist,
        { p_artist: clean }));
      if (error || !data) { artistState = "unavailable"; artistData = null; }
      else if (data.enabled === false) { artistEnabled = false; artistState = "idle"; }
      else { artistData = data; artistName = data.artist || clean; artistState = "ready"; }
    } finally { artistBusy = false; renderArtist(); }
    root.querySelector("[data-artist]")?.scrollIntoView?.({ block: "nearest" });
  }
  async function queueArtistAll() {
    if (!room || !artistName || artistBusy) return;
    if (approvalOn() && !canManageRoom()) {
      artistStatus = REQUESTS.bulkBlockedText ?? ""; renderArtist(); return;
    }
    artistBusy = true; artistStatus = ARTIST.queueingLabel ?? ""; renderArtist();
    try {
      const { data, error } = await withTimeout(supabase.rpc(RPCS.queueJamArtist,
        { p_artist: artistName, p_room_code: room.code }));
      if (error || !data || data.enabled === false)
        artistStatus = ARTIST.queueFailedText ?? "";
      else artistStatus = Number(data.queued) > 0
        ? statsFill(ARTIST.queuedLine, { count: data.queued, artist: artistName })
        : (ARTIST.queuedNoneLine ?? "");
      if (!error && Number(data?.queued) > 0) { void refreshQueue(); void touchActivity(); }
    } finally { artistBusy = false; renderArtist(); }
  }
  // Artist radio (ARTIST.radio): one tap queues a round-robin
  // mix from your own top artists (server picks from your
  // history only, skipping queued/playing songs).
  async function queueArtistRadio() {
    if (!room || !artistRadioEnabled || radioBusy) return;
    if (approvalOn() && !canManageRoom()) {
      artistStatus = REQUESTS.bulkBlockedText ?? ""; renderArtist(); return;
    }
    radioBusy = true; artistStatus = RADIO.queueingLabel ?? ""; renderArtist();
    try {
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.queueJamArtistRadio, { p_room_code: room.code,
          p_artist_limit: RADIO.artistLimit ?? 5,
          p_per_artist: RADIO.perArtistLimit ?? 3 }));
      if (error || !data || data.enabled === false)
        artistStatus = RADIO.failedText ?? "";
      else {
        lastRadioSongs = Array.isArray(data.songs) ? data.songs : [];
        radioCopyFeedback = "";
        artistStatus = Number(data.queued) > 0
          ? statsFill(RADIO.queuedLine,
              { count: data.queued, artists: data.artists ?? 0 })
          : (RADIO.queuedNoneLine ?? "");
      }
      if (!error && Number(data?.queued) > 0) { void refreshQueue(); void touchActivity(); }
    } finally { radioBusy = false; renderArtist(); }
  }
  // Copy artist radio queue (RADIO.copy): the songs the last
  // artist-radio tap queued, plain text, clipboard only; only
  // a count of real copies is recorded, never songs/artists.
  async function copyArtistRadioQueue() {
    if (!artistRadioEnabled || !artistRadioCopyEnabled
        || !lastRadioSongs.length) return;
    const text = [statsFill(RADIOCOPY.heading,
        { count: lastRadioSongs.length }), "",
      ...lastRadioSongs.map((song, i) => statsFill(RADIOCOPY.songLine, {
        rank: i + 1,
        name: song.name || (RADIOCOPY.untitledLabel ?? ""),
        artistSuffix: song.artist
          ? statsFill(RADIOCOPY.artistSuffix, { artist: song.artist })
          : "",
      }))].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      radioCopyFeedback = RADIOCOPY.copiedLabel ?? "";
      void supabase.rpc(RPCS.recordJamArtistRadioCopy)
        .then(() => {}, () => {});
    } catch {
      radioCopyFeedback = RADIOCOPY.failedLabel ?? "";
    }
    renderArtist();
    setTimeout(() => { radioCopyFeedback = ""; renderArtist(); },
      RADIOCOPY.feedbackMs ?? 2500);
  }
  function renderArtist() {
    const el = root.querySelector("[data-artist]");
    if (!el) return;
    if (!artistEnabled || !myHistoryEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const line = (text) => `<p class="listen-status listen-status-flush">${esc(text)}</p>`;
    let body = "";
    if (artistState === "loading") body = line(ARTIST.loadingText ?? "");
    else if (artistState === "unavailable") body = line(ARTIST.unavailableText ?? "");
    else if (artistState === "ready") {
      const songs = Array.isArray(artistData?.songs) ? artistData.songs : [];
      const query = artistSearchEnabled
        ? artistSearchQuery.trim().toLowerCase() : "";
      const shownSongs = query
        ? songs.filter((song) =>
            String(song.name ?? "").toLowerCase().includes(query))
        : songs;
      body = songs.length
        ? line(statsFill(ARTIST.summaryLine, { artist: artistName,
            total: artistData.total ?? 0, songs: songs.length }))
          + (artistSearchEnabled ? `<form class="listen-form" data-artist-search>
              <input type="search" data-artist-search-input autocomplete="off" value="${esc(artistSearchQuery)}" placeholder="${esc(ARTSEARCH.placeholder ?? "")}" aria-label="${esc(ARTSEARCH.label ?? "")}">
              <button class="listen-btn" type="button" data-artist-search-clear ${artistSearchQuery.trim() ? "" : "hidden"}>${esc(ARTSEARCH.clearLabel ?? "")}</button>
            </form>` : "")
          + (shownSongs.length
            ? shownSongs.slice(0, artistShown).map((song, i) => line(statsFill(ARTIST.songLine, {
              rank: i + 1, name: song.name || (ARTIST.untitledLabel ?? ""),
              count: song.count ?? 0 }))).join("")
            : line(ARTSEARCH.noMatch ?? ""))
          + (artistShown < shownSongs.length
            ? `<button type="button" class="listen-btn" data-artist-more>${esc(ARTIST.loadMoreLabel ?? "")}</button>` : "")
          + (room
            ? `<p class="listen-status listen-status-flush"><button type="button" class="listen-btn" data-artist-queue-all ${artistBusy ? "disabled" : ""}>${esc(ARTIST.queueAllLabel ?? "")}</button></p>`
            : line(ARTIST.joinRoomHint ?? ""))
        : line(ARTIST.emptyText ?? "");
    }
    const artistSearchWasFocused =
      document.activeElement?.hasAttribute?.("data-artist-search-input");
    el.innerHTML = `${room ? `<h3 class="listen-section-title">${esc(ARTIST.title ?? "")}</h3>` : `<h2>${esc(ARTIST.title ?? "")}</h2>`}
      ${line(ARTIST.hintText ?? "")}
      <form class="listen-form" data-artist-form>
        <input type="search" data-artist-input autocomplete="off" maxlength="300" value="${esc(artistName)}" placeholder="${esc(ARTIST.placeholder ?? "")}" aria-label="${esc(ARTIST.placeholder ?? "")}">
        <button class="listen-btn" type="submit">${esc(ARTIST.viewLabel ?? "")}</button>
        ${artistState !== "idle" ? `<button class="listen-btn" type="button" data-artist-close>${esc(ARTIST.closeLabel ?? "")}</button>` : ""}
      </form>
      ${artistRadioEnabled ? (room
        ? `<p class="listen-status listen-status-flush">${esc(RADIO.hintText ?? "")} <button type="button" class="listen-btn" data-artist-radio ${radioBusy ? "disabled" : ""}>${esc(RADIO.label ?? "")}</button>${artistRadioCopyEnabled && lastRadioSongs.length ? ` <button type="button" class="listen-btn" data-artist-radio-copy>${esc(radioCopyFeedback || (RADIOCOPY.label ?? ""))}</button>` : ""}</p>`
        : line(RADIO.joinRoomHint ?? "")) : ""}
      ${body}
      ${artistStatus ? line(artistStatus) : ""}`;
    el.querySelector("[data-artist-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      void openArtist(el.querySelector("[data-artist-input]")?.value ?? "");
    });
    el.querySelector("[data-artist-close]")?.addEventListener("click", () => {
      artistName = ""; artistData = null; artistState = "idle"; artistStatus = "";
      artistSearchQuery = "";
      renderArtist();
    });
    el.querySelector("[data-artist-search]")?.addEventListener("submit",
      (e) => e.preventDefault());
    const artistSearchInput = el.querySelector("[data-artist-search-input]");
    artistSearchInput?.addEventListener("input", (e) => {
      artistSearchQuery = e.target.value;
      artistShown = ARTIST.pageSize ?? 20;
      renderArtist();
      // Count a settled search once, count-only (never the text).
      clearTimeout(artistSearchTimer);
      if (artistSearchQuery.trim()) {
        artistSearchTimer = setTimeout(() => {
          if (artistSearchEnabled && artistSearchQuery.trim()) {
            void supabase.rpc(RPCS.recordJamArtistSearch)
              .then(() => {}, () => {});
          }
        }, ARTSEARCH.debounceMs ?? 900);
      }
    });
    if (artistSearchWasFocused && artistSearchInput) {
      artistSearchInput.focus();
      artistSearchInput.setSelectionRange(
        artistSearchInput.value.length, artistSearchInput.value.length);
    }
    el.querySelector("[data-artist-search-clear]")
      ?.addEventListener("click", () => {
        artistSearchQuery = "";
        artistShown = ARTIST.pageSize ?? 20;
        renderArtist();
        el.querySelector("[data-artist-search-input]")?.focus();
      });
    el.querySelector("[data-artist-more]")?.addEventListener("click", () => {
      artistShown += ARTIST.pageSize ?? 20; renderArtist(); });
    el.querySelector("[data-artist-queue-all]")?.addEventListener("click",
      () => void queueArtistAll());
    el.querySelector("[data-artist-radio]")?.addEventListener("click",
      () => void queueArtistRadio());
    el.querySelector("[data-artist-radio-copy]")?.addEventListener("click",
      () => void copyArtistRadioQueue());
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
      const [listResult, itemsResult, collabResult] = await Promise.all([
        withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.jamPlaylists)
          .select("*")
          .order("created_at", { ascending: false }).range(from, to))),
        withTimeout(fetchAllRows((from, to) => supabase.from(TABLES.jamPlaylistItems)
          .select("playlist_id").range(from, to))),
        playlistCollabEnabled && RPCS.jamPlaylistCollabInfo
          ? withTimeout(supabase.rpc(RPCS.jamPlaylistCollabInfo))
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (listResult.error || !listResult.data) {
        if (!playlists.length) playlistsState = "unavailable";
        renderPlaylists(); return;
      }
      const counts = new Map();
      for (const item of itemsResult.data ?? [])
        counts.set(item.playlist_id, (counts.get(item.playlist_id) ?? 0) + 1);
      const collabById = new Map((Array.isArray(collabResult?.data)
        ? collabResult.data : []).map((row) => [String(row.id), row]));
      playlists = listResult.data.map((row) => {
        const info = collabById.get(String(row.id));
        return { ...row, count: counts.get(row.id) ?? 0,
          isOwner: info ? Boolean(info.isOwner) : row.owner_id === user.id,
          ownerUsername: info?.ownerUsername ?? "",
          myUsername: info?.myUsername ?? "",
          editors: Array.isArray(info?.editors) ? info.editors : [] };
      });
      playlistsState = "ready";
      renderPlaylists();
      renderClubs();
    } finally { playlistsBusy = false; }
  }
  // Setlist builder (PLAYLISTS.setlist): a local pick/reorder
  // of the current queue, saved as an own playlist. The room
  // queue is never changed; new queued songs join the end of
  // the builder unpicked so a save never includes a song the
  // builder had not shown as picked.
  function syncSetlist() {
    const ids = queue.filter((item) => item.track_url)
      .map((item) => String(item.id));
    if (setlistRoomCode !== (room?.code ?? null)) {
      setlistRoomCode = room?.code ?? null;
      setlistOrder = [...ids];
      setlistPicked = new Set(ids);
      setlistName = "";
      return;
    }
    const known = new Set(setlistOrder);
    setlistOrder = setlistOrder.filter((id) => ids.includes(id));
    for (const id of ids) if (!known.has(id)) setlistOrder.push(id);
    setlistPicked = new Set([...setlistPicked]
      .filter((id) => ids.includes(id)));
  }
  function buildSetlist(items, order, picked) {
    const byId = new Map(items.filter((item) => item.track_url)
      .map((item) => [String(item.id), item]));
    const seen = new Set();
    const rows = [];
    for (const id of order) {
      const item = byId.get(String(id));
      if (item && !seen.has(String(id))) {
        seen.add(String(id));
        rows.push({ item, picked: picked.has(String(id)) });
      }
    }
    for (const item of items)
      if (item.track_url && !seen.has(String(item.id)))
        rows.push({ item, picked: false });
    const pickedItems = rows.filter((row) => row.picked)
      .map((row) => row.item);
    return { rows, pickedItems,
      totalSeconds: pickedItems.reduce((sum, item) =>
        sum + (Number(item.duration_seconds) || 0), 0),
      unknownDuration: pickedItems.some(
        (item) => !(Number(item.duration_seconds) > 0)) };
  }
  function setlistHtml() {
    if (!room || !setlistEnabled) return "";
    if (!setlistOpen)
      return `<p class="listen-form"><button class="listen-btn" type="button" data-setlist-toggle>${esc(SETLIST.openLabel ?? "")}</button></p>`;
    syncSetlist();
    const built = buildSetlist(queue, setlistOrder, setlistPicked);
    const count = built.pickedItems.length;
    const summary = !count ? (SETLIST.summaryNone ?? "")
      : plFill(count === 1 ? SETLIST.summaryOne : SETLIST.summary,
        { count, total: built.rows.length,
          duration: built.totalSeconds
            ? fmtTotal(built.totalSeconds) : (SETLIST.unknownDuration ?? "") });
    const rows = built.rows.map(({ item, picked }, index) => `<li>
      <span class="listen-queue-main"><input type="checkbox" data-setlist-pick="${esc(item.id)}" ${picked ? "checked" : ""} aria-label="${esc(plFill(SETLIST.pickLabel, { title: trackTitle(item) }))}">${trackMetaHtml(item, item.duration_seconds ? ` \u00b7 ${fmt(item.duration_seconds)}` : "")}</span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-setlist-move="${esc(item.id)}" data-setlist-dir="-1" ${index === 0 ? "disabled" : ""}>${esc(SETLIST.moveUp ?? "")}</button>
        <button type="button" class="listen-btn" data-setlist-move="${esc(item.id)}" data-setlist-dir="1" ${index === built.rows.length - 1 ? "disabled" : ""}>${esc(SETLIST.moveDown ?? "")}</button>
      </span></li>`).join("");
    return `<div data-setlist>
      <h3 class="listen-section-title">${esc(SETLIST.title ?? "")}</h3>
      <p class="listen-status listen-status-flush">${esc(SETLIST.hint ?? "")}</p>
      ${built.rows.length ? `<p class="listen-status listen-status-flush" role="status">${esc(summary)}</p>
      <p class="listen-form">
        <button class="listen-btn" type="button" data-setlist-all>${esc(SETLIST.selectAll ?? "")}</button>
        <button class="listen-btn" type="button" data-setlist-none>${esc(SETLIST.clear ?? "")}</button>
        <button class="listen-btn" type="button" data-setlist-reverse>${esc(SETLIST.reverse ?? "")}</button>
        <button class="listen-btn" type="button" data-setlist-reset>${esc(SETLIST.queueOrder ?? "")}</button>
      </p>
      <ul class="listen-queue">${rows}</ul>
      <form class="listen-form" data-setlist-save>
        <input data-setlist-name maxlength="${PLAYLISTS.nameMaxLength ?? 60}" autocomplete="off" placeholder="${esc(SETLIST.namePlaceholder ?? "")}" aria-label="${esc(SETLIST.namePlaceholder ?? "")}" value="${esc(setlistName)}">
        <button class="listen-btn" type="submit" ${!count || setlistBusy ? "disabled" : ""}>${esc(setlistBusy ? (SETLIST.saving ?? "") : (SETLIST.saveLabel ?? ""))}</button>
        ${setlistCopyEnabled ? `<button class="listen-btn" type="button" data-setlist-copy ${!count ? "disabled" : ""}>${esc(SETLISTCOPY.button ?? "")}</button>` : ""}
      </form>`
      : `<p class="listen-status listen-status-flush">${esc(SETLIST.empty ?? "")}</p>`}
      <p class="listen-form"><button class="listen-btn" type="button" data-setlist-toggle>${esc(SETLIST.closeLabel ?? "")}</button></p>
    </div>`;
  }
  async function saveSetlist() {
    if (!room || !setlistEnabled || !playlistsEnabled || setlistBusy) return;
    syncSetlist();
    const items = buildSetlist(queue, setlistOrder, setlistPicked)
      .pickedItems.map(playlistItem);
    if (!items.length) return;
    if (items.length > (PLAYLISTS.maxItems ?? items.length)) {
      playlistStatus = PL.tooLong ?? ""; renderPlaylists(); return;
    }
    setlistBusy = true; renderPlaylists();
    const name = setlistName.trim() || (SETLIST.defaultName ?? "");
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.createJamPlaylist, { p_name: name, p_items: items }));
    setlistBusy = false;
    if (error || !data) {
      playlistStatus = error?.message?.includes("name")
        ? error.message : (SETLIST.failed ?? "");
      renderPlaylists(); return;
    }
    playlistStatus = plFill(
      Number(data.count) === 1 ? SETLIST.savedOne : SETLIST.saved,
      { name: data.name, count: data.count, code: data.shareCode });
    setlistName = "";
    void supabase.rpc(RPCS.recordJamSetlistSave,
      { p_room_code: room.code, p_count: items.length })
      .then(() => {}, () => {});
    await refreshPlaylists();
  }
  // Copy setlist (SETLIST.copy): picked songs in builder order
  // as numbered plain text, clipboard only; count-only record.
  async function copySetlist() {
    if (!room || !setlistEnabled || !setlistCopyEnabled) return;
    syncSetlist();
    const items = buildSetlist(queue, setlistOrder, setlistPicked)
      .pickedItems;
    if (!items.length) return;
    const name = setlistName.trim() || (SETLIST.defaultName ?? "");
    const lines = [plFill(SETLISTCOPY.titleLine, { name }),
      ...items.map((item, index) => {
        const artist = (item.track_subtitle ?? "").trim();
        return artist
          ? plFill(SETLISTCOPY.songArtistLine,
              { index: index + 1, title: trackTitle(item), artist })
          : plFill(SETLISTCOPY.songLine,
              { index: index + 1, title: trackTitle(item) });
      })];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      playlistStatus = SETLISTCOPY.copied ?? "";
      void supabase.rpc(RPCS.recordJamSetlistCopy,
        { p_room_code: room.code, p_count: items.length })
        .then(() => {}, () => {});
    } catch { playlistStatus = SETLISTCOPY.failed ?? ""; }
    renderPlaylists();
  }
  function renderPlaylists() {
    const el = root.querySelector("[data-playlists]");
    if (!el) return;
    if (!playlistsEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const typedName = el.querySelector("[data-playlist-name]")?.value ?? "";
    const typedCode = el.querySelector("[data-playlist-code]")?.value ?? "";
    const typed = (selector, attr) => new Map(
      [...el.querySelectorAll(selector)].map((input) => [input.dataset[attr], input.value]));
    const typedInvites = typed("[data-collab-invite-input]", "collabInviteInput");
    const typedAdds = typed("[data-collab-add-input]", "collabAddInput");
    const canEdit = (item) => item.isOwner || playlistCollabEnabled;
    const songsHtml = (item) => {
      if (String(expandedPlaylistId) !== String(item.id)) return "";
      let list;
      if (expandedState === "loading")
        list = `<p class="listen-status listen-status-flush" role="status">${esc(CL.songsLoading ?? "")}</p>`;
      else if (expandedState === "failed")
        list = `<p class="listen-status listen-status-flush" role="status">${esc(CL.songsFailed ?? "")}</p>`;
      else if (!expandedItems.length)
        list = `<p class="listen-status listen-status-flush">${esc(CL.songsEmpty ?? "")}</p>`;
      else
        list = `<ul class="listen-queue">${expandedItems.map((song) => `<li>
          <span class="listen-queue-main">${trackMetaHtml(song)}</span>
          ${canEdit(item) ? `<span class="listen-queue-actions"><button type="button" class="listen-btn" data-collab-remove-song="${esc(song.id)}" data-collab-playlist="${esc(item.id)}">${esc(CL.removeSong ?? "")}</button></span>` : ""}
        </li>`).join("")}</ul>`;
      return `${list}${canEdit(item) ? `<form class="listen-form" data-collab-add="${esc(item.id)}">
        <input data-collab-add-input="${esc(item.id)}" autocomplete="off" inputmode="url" placeholder="${esc(CL.addPlaceholder ?? "")}" aria-label="${esc(CL.addPlaceholder ?? "")}" value="${esc(typedAdds.get(String(item.id)) ?? "")}">
        <button class="listen-btn" type="submit">${esc(CL.addSong ?? "")}</button>
        ${room ? `<button class="listen-btn" type="button" data-collab-add-queue="${esc(item.id)}">${esc(CL.addQueue ?? "")}</button>` : ""}
      </form>` : ""}`;
    };
    const itemHtml = (item) => {
      const editors = item.editors ?? [];
      const meta = [item.count === 1 ? (PL.song ?? "") : plFill(PL.songs, { count: item.count }),
        item.isOwner ? plFill(PL.code, { code: item.share_code })
          : plFill(CL.sharedBy, { username: item.ownerUsername ?? "" })]
        .filter(Boolean).join(" · ");
      return `<li>
        <span class="listen-queue-main"><span class="listen-queue-text"><strong>${esc(item.name)}</strong>
        <small>${esc(meta)}</small>
        ${playlistCollabEnabled && item.isOwner ? `<small>${esc(editors.length
          ? plFill(CL.editors, { editors: editors.map((name) => `@${name}`).join(", ") })
          : (CL.noEditors ?? ""))}</small>` : ""}
        ${playlistCollabEnabled && !item.isOwner && editors.length ? `<small>${esc(plFill(CL.editors,
          { editors: editors.map((name) => `@${name}`).join(", ") }))}</small>` : ""}
        </span></span>
        <span class="listen-queue-actions">
          ${room ? `<button type="button" class="listen-btn" data-playlist-queue="${esc(item.id)}">${esc(PL.queueAll ?? "")}</button>` : ""}
          <button type="button" class="listen-btn" data-collab-songs="${esc(item.id)}">${esc(String(expandedPlaylistId) === String(item.id) ? (CL.hideSongs ?? "") : (CL.songs ?? ""))}</button>
          ${playlistCopyTextEnabled ? `<button type="button" class="listen-btn" data-playlist-copy-text="${esc(item.id)}">${esc(PLCOPY.buttonLabel ?? "")}</button>` : ""}
          ${item.isOwner ? `<button type="button" class="listen-btn" data-playlist-copy="${esc(item.share_code)}">${esc(PL.copyCode ?? "")}</button>
          <button type="button" class="listen-btn" data-playlist-rename="${esc(item.id)}">${esc(PL.rename ?? "")}</button>
          <button type="button" class="listen-btn" data-playlist-delete="${esc(item.id)}">${esc(PL.remove ?? "")}</button>`
          : playlistCollabEnabled ? `<button type="button" class="listen-btn" data-collab-leave="${esc(item.id)}">${esc(CL.leave ?? "")}</button>` : ""}
        </span>
        ${playlistCollabEnabled && item.isOwner ? `<form class="listen-form" data-collab-invite="${esc(item.id)}">
          <input data-collab-invite-input="${esc(item.id)}" autocomplete="off" autocapitalize="none" placeholder="${esc(CL.invitePlaceholder ?? "")}" aria-label="${esc(CL.invite ?? "")}" value="${esc(typedInvites.get(String(item.id)) ?? "")}">
          <button class="listen-btn" type="submit">${esc(CL.invite ?? "")}</button>
          ${editors.map((name) => `<button class="listen-btn" type="button" data-collab-remove-editor="${esc(name)}" data-collab-playlist="${esc(item.id)}">${esc(CL.removeEditor ?? "")} @${esc(name)}</button>`).join("")}
        </form>` : ""}
        ${songsHtml(item)}
      </li>`;
    };
    const plQuery = playlistSearchEnabled
      ? playlistSearchQuery.trim().toLowerCase() : "";
    const shownPlaylists = plQuery
      ? playlists.filter((item) =>
          `${item.name ?? ""} @${item.ownerUsername ?? ""}`
            .toLowerCase().includes(plQuery))
      : playlists;
    let body;
    if (playlistsState === "loading" && !playlists.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PL.loading ?? "")}</p>`;
    else if (playlistsState === "unavailable" && !playlists.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PL.unavailable ?? "")}</p>`;
    else if (!playlists.length)
      body = `<p class="listen-status listen-status-flush">${esc(PL.empty ?? "")}</p>`;
    else if (!shownPlaylists.length)
      body = `<p class="listen-status listen-status-flush">${esc(PLSEARCH.noMatches ?? "")}</p>`;
    else
      body = `<ul class="listen-queue">${shownPlaylists.map(itemHtml).join("")}</ul>`;
    const searchWasFocused =
      document.activeElement?.hasAttribute?.("data-playlist-search-input");
    el.innerHTML = `${room ? `<h3 class="listen-section-title">${esc(PLAYLISTS.title ?? "")}</h3>` : `<h2>${esc(PLAYLISTS.title ?? "")}</h2>`}
      ${playlistSearchEnabled && playlists.length ? `<form class="listen-form" data-playlist-search>
        <input type="search" data-playlist-search-input autocomplete="off" value="${esc(playlistSearchQuery)}" placeholder="${esc(PLSEARCH.placeholder ?? "")}" aria-label="${esc(PLSEARCH.label ?? "")}">
        <button class="listen-btn" type="button" data-playlist-search-clear ${playlistSearchQuery.trim() ? "" : "hidden"}>${esc(PLSEARCH.clearLabel ?? "")}</button>
      </form>` : ""}
      ${body}
      ${playlistImportEnabled && myHistoryEnabled ? `<p class="listen-form">
        <button class="listen-btn" type="button" data-playlist-import-own="recent" ${playlistImportBusy ? "disabled" : ""}>${esc(PLIMPORT.recentLabel ?? "")}</button>
        <button class="listen-btn" type="button" data-playlist-import-own="top" ${playlistImportBusy ? "disabled" : ""}>${esc(PLIMPORT.topLabel ?? "")}</button>
      </p>` : ""}
      ${room ? `<form class="listen-form" data-playlist-save>
        <input name="name" data-playlist-name maxlength="${PLAYLISTS.nameMaxLength ?? 60}" autocomplete="off" placeholder="${esc(PL.namePlaceholder ?? "")}" aria-label="${esc(PL.namePlaceholder ?? "")}" value="${esc(typedName)}">
        <button class="listen-btn" type="submit" data-playlist-source="queue">${esc(PL.saveQueue ?? "")}</button>
        <button class="listen-btn" type="submit" data-playlist-source="history">${esc(PL.saveHistory ?? "")}</button>
      </form>` : ""}
      ${setlistHtml()}
      <form class="listen-form" data-playlist-import>
        <input name="code" data-playlist-code maxlength="${PLAYLISTS.codeLength ?? 8}" autocomplete="off" autocapitalize="characters" placeholder="${esc(PL.importPlaceholder ?? "")}" aria-label="${esc(PL.importTitle ?? "")}" value="${esc(typedCode)}">
        <button class="listen-btn" type="submit">${esc(PL.importLabel ?? "")}</button>
      </form>
      <p class="listen-status" data-playlist-status role="status">${esc(playlistStatus)}</p>`;
    el.querySelector("[data-playlist-search]")?.addEventListener("submit",
      (e) => e.preventDefault());
    const plSearchInput = el.querySelector("[data-playlist-search-input]");
    plSearchInput?.addEventListener("input", (e) => {
      playlistSearchQuery = e.target.value;
      renderPlaylists();
      // Count a settled search once, count-only (never the text).
      clearTimeout(playlistSearchTimer);
      if (playlistSearchQuery.trim()) {
        playlistSearchTimer = setTimeout(() => {
          if (playlistSearchEnabled && playlistSearchQuery.trim()) {
            void supabase.rpc(RPCS.recordJamPlaylistSearch)
              .then(() => {}, () => {});
          }
        }, PLSEARCH.debounceMs ?? 900);
      }
    });
    if (searchWasFocused && plSearchInput) {
      plSearchInput.focus();
      plSearchInput.setSelectionRange(
        plSearchInput.value.length, plSearchInput.value.length);
    }
    el.querySelector("[data-playlist-search-clear]")
      ?.addEventListener("click", () => {
        playlistSearchQuery = "";
        renderPlaylists();
        el.querySelector("[data-playlist-search-input]")?.focus();
      });
    el.querySelectorAll("[data-playlist-import-own]").forEach((btn) =>
      btn.addEventListener("click", () => void importOwnPlaylist(btn.dataset.playlistImportOwn)));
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
    el.querySelectorAll("[data-playlist-copy-text]").forEach((btn) =>
      btn.addEventListener("click", () => void copyPlaylistText(btn)));
    el.querySelectorAll("[data-playlist-rename]").forEach((btn) =>
      btn.addEventListener("click", () => void renamePlaylist(btn.dataset.playlistRename)));
    el.querySelectorAll("[data-playlist-delete]").forEach((btn) =>
      btn.addEventListener("click", () => void deletePlaylist(btn.dataset.playlistDelete)));
    el.querySelectorAll("[data-collab-songs]").forEach((btn) =>
      btn.addEventListener("click", () => void togglePlaylistSongs(btn.dataset.collabSongs)));
    el.querySelectorAll("[data-collab-invite]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        void invitePlaylistEditor(form.dataset.collabInvite,
          form.querySelector("[data-collab-invite-input]")?.value ?? "");
      }));
    el.querySelectorAll("[data-collab-remove-editor]").forEach((btn) =>
      btn.addEventListener("click", () =>
        void removePlaylistEditor(btn.dataset.collabPlaylist, btn.dataset.collabRemoveEditor)));
    el.querySelectorAll("[data-collab-leave]").forEach((btn) =>
      btn.addEventListener("click", () => void leavePlaylist(btn.dataset.collabLeave)));
    el.querySelectorAll("[data-collab-add]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        void addSongToPlaylist(form.dataset.collabAdd,
          form.querySelector("[data-collab-add-input]")?.value ?? "");
      }));
    el.querySelectorAll("[data-collab-add-queue]").forEach((btn) =>
      btn.addEventListener("click", () => void addQueueToPlaylist(btn.dataset.collabAddQueue)));
    el.querySelectorAll("[data-collab-remove-song]").forEach((btn) =>
      btn.addEventListener("click", () =>
        void removeSongFromPlaylist(btn.dataset.collabPlaylist, btn.dataset.collabRemoveSong)));
    el.querySelector("[data-setlist-toggle]")?.addEventListener("click", () => {
      setlistOpen = !setlistOpen;
      if (setlistOpen) { setlistRoomCode = null; syncSetlist(); }
      renderPlaylists();
    });
    el.querySelectorAll("[data-setlist-pick]").forEach((box) =>
      box.addEventListener("change", () => {
        if (box.checked) setlistPicked.add(box.dataset.setlistPick);
        else setlistPicked.delete(box.dataset.setlistPick);
        renderPlaylists();
      }));
    el.querySelectorAll("[data-setlist-move]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const at = setlistOrder.indexOf(btn.dataset.setlistMove);
        const to = at + Number(btn.dataset.setlistDir);
        if (at < 0 || to < 0 || to >= setlistOrder.length) return;
        [setlistOrder[at], setlistOrder[to]] =
          [setlistOrder[to], setlistOrder[at]];
        renderPlaylists();
      }));
    el.querySelector("[data-setlist-all]")?.addEventListener("click", () => {
      setlistPicked = new Set(setlistOrder); renderPlaylists();
    });
    el.querySelector("[data-setlist-none]")?.addEventListener("click", () => {
      setlistPicked = new Set(); renderPlaylists();
    });
    el.querySelector("[data-setlist-reverse]")?.addEventListener("click", () => {
      setlistOrder.reverse(); renderPlaylists();
    });
    el.querySelector("[data-setlist-reset]")?.addEventListener("click", () => {
      setlistOrder = queue.filter((item) => item.track_url)
        .map((item) => String(item.id));
      renderPlaylists();
    });
    el.querySelector("[data-setlist-name]")?.addEventListener("input",
      (e) => { setlistName = e.target.value; });
    el.querySelector("[data-setlist-save]")?.addEventListener("submit", (e) => {
      e.preventDefault(); void saveSetlist();
    });
    el.querySelector("[data-setlist-copy]")?.addEventListener("click",
      () => void copySetlist());
    renderParties();
  }
  // Copy playlist text: name + numbered songs to the clipboard
  // only (no link, no share sheet); count-only recording.
  async function copyPlaylistText(btn) {
    if (!playlistCopyTextEnabled) return;
    const item = playlists.find((row) =>
      String(row.id) === String(btn.dataset.playlistCopyText));
    if (!item) return;
    btn.disabled = true;
    btn.textContent = PLCOPY.copyingLabel ?? "";
    const { data, error } = await withTimeout(fetchAllRows((from, to) =>
      supabase.from(TABLES.jamPlaylistItems).select("*")
        .eq("playlist_id", item.id).order("position").range(from, to)));
    if (error || !data) {
      playlistStatus = PLCOPY.failed ?? ""; renderPlaylists(); return; }
    if (!data.length) {
      playlistStatus = PLCOPY.empty ?? ""; renderPlaylists(); return; }
    const lines = [plFill(PLCOPY.titleLine, { name: item.name ?? "" }),
      ...data.map((song, index) => {
        const title = (song.track_title ?? "").trim() || (PLCOPY.untitled ?? "");
        const artist = (song.track_subtitle ?? "").trim();
        return artist
          ? plFill(PLCOPY.songArtistLine, { index: index + 1, title, artist })
          : plFill(PLCOPY.songLine, { index: index + 1, title });
      })];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      playlistStatus = PLCOPY.done ?? "";
      void supabase.rpc(RPCS.recordJamPlaylistCopyText)
        .then(() => {}, () => {});
    } catch { playlistStatus = PLCOPY.failed ?? ""; }
    renderPlaylists();
  }
  async function togglePlaylistSongs(id) {
    if (String(expandedPlaylistId) === String(id)) {
      expandedPlaylistId = null; expandedItems = []; expandedState = "";
      renderPlaylists(); return;
    }
    expandedPlaylistId = id; expandedItems = []; expandedState = "loading";
    renderPlaylists();
    const { data, error } = await withTimeout(fetchAllRows((from, to) =>
      supabase.from(TABLES.jamPlaylistItems).select("*")
        .eq("playlist_id", id).order("position").range(from, to)));
    if (String(expandedPlaylistId) !== String(id)) return;
    if (error || !data) { expandedState = "failed"; renderPlaylists(); return; }
    expandedItems = data; expandedState = "ready"; renderPlaylists();
  }
  async function refreshExpandedSongs() {
    if (!expandedPlaylistId) return;
    const id = expandedPlaylistId;
    const { data, error } = await withTimeout(fetchAllRows((from, to) =>
      supabase.from(TABLES.jamPlaylistItems).select("*")
        .eq("playlist_id", id).order("position").range(from, to)));
    if (String(expandedPlaylistId) !== String(id)) return;
    if (!error && data) { expandedItems = data; expandedState = "ready"; }
  }
  async function invitePlaylistEditor(id, username) {
    if (!username.trim()) return;
    playlistStatus = CL.inviting ?? ""; renderPlaylists();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.inviteJamPlaylistEditor, { p_id: id, p_username: username.trim() }));
    playlistStatus = error || !data ? (CL.inviteFailed ?? "")
      : plFill(data.already ? CL.alreadyEditor : CL.invited,
        { username: data.username ?? username.trim().replace(/^@+/, "") });
    if (error) renderPlaylists(); else await refreshPlaylists();
  }
  async function removePlaylistEditor(id, username) {
    const { error } = await withTimeout(supabase.rpc(
      RPCS.removeJamPlaylistEditor, { p_id: id, p_username: username }));
    playlistStatus = error ? (CL.removeEditorFailed ?? "")
      : plFill(CL.editorRemoved, { username });
    if (error) renderPlaylists(); else await refreshPlaylists();
  }
  async function leavePlaylist(id) {
    const item = playlists.find((row) => String(row.id) === String(id));
    if (!item || !confirm(plFill(CL.leaveConfirm, { name: item.name }))) return;
    const myUsername = item.myUsername ?? "";
    const { error } = await withTimeout(supabase.rpc(
      RPCS.removeJamPlaylistEditor, { p_id: id, p_username: myUsername }));
    playlistStatus = error ? (CL.leaveFailed ?? "")
      : plFill(CL.left, { name: item.name });
    if (!error && String(expandedPlaylistId) === String(id)) {
      expandedPlaylistId = null; expandedItems = [];
    }
    if (error) renderPlaylists(); else await refreshPlaylists();
  }
  async function addItemsToPlaylist(id, items) {
    const item = playlists.find((row) => String(row.id) === String(id));
    if (!items.length) { playlistStatus = CL.addedNone ?? ""; renderPlaylists(); return; }
    playlistStatus = CL.adding ?? ""; renderPlaylists();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.addJamPlaylistItems, { p_id: id, p_items: items }));
    playlistStatus = error ? (CL.addFailed ?? "")
      : Number(data) === 1 ? plFill(CL.addedOne, { name: item?.name ?? "" })
      : Number(data) > 1 ? plFill(CL.added, { count: data, name: item?.name ?? "" })
      : (CL.addedNone ?? "");
    if (error) { renderPlaylists(); return; }
    await refreshExpandedSongs();
    await refreshPlaylists();
  }
  async function addSongToPlaylist(id, link) {
    const parsed = parseLink(link ?? "");
    if (!parsed) { playlistStatus = CL.addFailed ?? ""; renderPlaylists(); return; }
    await addItemsToPlaylist(id, [{ provider: "youtube",
      video_id: parsed.videoId, track_url: parsed.url,
      track_title: null, track_subtitle: null,
      track_thumbnail: null, duration_seconds: null }]);
  }
  async function addQueueToPlaylist(id) {
    await addItemsToPlaylist(id,
      queue.filter((item) => item.track_url).map(playlistItem));
  }
  async function removeSongFromPlaylist(id, itemId) {
    const item = playlists.find((row) => String(row.id) === String(id));
    const { error } = await withTimeout(supabase.rpc(
      RPCS.removeJamPlaylistItem, { p_id: id, p_item: itemId }));
    playlistStatus = error ? (CL.removeSongFailed ?? "")
      : plFill(CL.songRemoved, { name: item?.name ?? "" });
    if (error) { renderPlaylists(); return; }
    await refreshExpandedSongs();
    await refreshPlaylists();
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
  async function importOwnPlaylist(source) {
    if (!playlistsEnabled || !playlistImportEnabled || !myHistoryEnabled
        || playlistImportBusy || !["recent", "top"].includes(source)) return;
    playlistImportBusy = true;
    playlistStatus = PLIMPORT.importing ?? ""; renderPlaylists();
    try {
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.createJamPlaylistFromHistory,
        { p_source: source,
          p_name: source === "top" ? (PLIMPORT.topName ?? "") : (PLIMPORT.recentName ?? "") }));
      if (error || !data) { playlistStatus = PLIMPORT.failed ?? ""; return; }
      playlistStatus = !Number(data.count) ? (PLIMPORT.empty ?? "")
        : Number(data.count) === 1
          ? plFill(PLIMPORT.importedOne, { name: data.name, code: data.shareCode })
          : plFill(PLIMPORT.imported,
              { name: data.name, count: data.count, code: data.shareCode });
      if (Number(data.count)) await refreshPlaylists();
    } finally {
      playlistImportBusy = false; renderPlaylists();
    }
  }
  async function queuePlaylist(btn) {
    const item = playlists.find((row) => String(row.id) === btn.dataset.playlistQueue);
    if (!item || !room || btn.disabled) return;
    if (approvalOn() && !canManageRoom()) {
      playlistStatus = REQUESTS.bulkBlockedText ?? ""; renderPlaylists(); return;
    }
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

  // --- Scheduled listening parties ---------------------------------
  // Host picks a future time + a playlist (or the current room
  // queue); songs are copied at schedule time. Nothing starts on
  // its own: at the time the host starts it (room created/used,
  // snapshot queued) and everyone else joins from the party list.
  // Plain text only, members as @usernames, no counts. Copy and
  // limits: LISTENING.parties.
  const partyWhen = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleString(undefined, { weekday: "short",
          day: "numeric", month: "short", hour: "numeric",
          minute: "2-digit" });
  };
  const partyCanStart = (party) => Date.now()
    >= new Date(party.startsAt).getTime()
      - (PARTIES.startEarlyMinutes ?? 0) * 60 * 1000;
  function schedulePartyRefresh() {
    clearTimeout(partyRefreshTimer);
    if (!partiesEnabled) return;
    const now = Date.now();
    const boundaries = parties
      .filter((party) => !party.started)
      .map((party) => new Date(party.startsAt).getTime()
        - (PARTIES.startEarlyMinutes ?? 0) * 60 * 1000)
      .filter((at) => at > now);
    if (!boundaries.length) return;
    partyRefreshTimer = setTimeout(() => {
      renderParties(true);
      void refreshParties();
    }, Math.min(Math.min(...boundaries) - now,
      PARTIES.refreshCapMs ?? LISTENING.lobbyRefreshMs));
  }
  async function refreshParties() {
    if (!partiesEnabled || partiesBusy) return;
    partiesBusy = true;
    try {
      const { data, error } = await withTimeout(
        supabase.rpc(RPCS.listJamParties));
      if (error || !data) {
        if (!parties.length) partiesState = "unavailable";
        renderParties();
        return;
      }
      parties = Array.isArray(data.parties) ? data.parties : [];
      partiesState = "ready";
      renderParties();
      schedulePartyRefresh();
    } finally { partiesBusy = false; }
  }
  function renderParties(force = false) {
    const el = root.querySelector("[data-parties]");
    if (!el) return;
    if (!partiesEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const sourceOptions = [
      ...(room && queue.some((item) => item.track_url)
        ? [{ value: "queue", label: PTY.queueSource ?? "" }] : []),
      ...(playlistsEnabled ? playlists.map((item) => ({
        value: `playlist:${item.id}`, label: item.name })) : []),
    ];
    const signature = JSON.stringify([partiesState, partyStatus,
      partyBusyId, Boolean(room), sourceOptions,
      parties.map((party) => [party.id, party.title, party.startsAt,
        party.sourceName, party.hostUsername, party.isHost,
        party.started, party.roomLive, party.members,
        partyCanStart(party)])]);
    if (!force && signature === partiesSignature && el.children.length)
      return;
    partiesSignature = signature;
    const typedTitle = el.querySelector("[data-party-title]")?.value ?? "";
    const typedTime = el.querySelector("[data-party-time]")?.value ?? "";
    const typedSource = el.querySelector("[data-party-source]")?.value ?? "";
    const itemHtml = (party) => {
      const members = (party.members ?? []).filter(Boolean);
      const meta = [
        plFill(PTY.hostLine, { username: party.hostUsername ?? "" }),
        party.sourceName
          ? plFill(PTY.sourceLine, { source: party.sourceName }) : "",
        members.length ? plFill(PTY.membersLine,
          { members: members.map((name) => `@${name}`).join(", ") }) : "",
      ].filter(Boolean).join(" · ");
      const busy = partyBusyId === party.id;
      let statusLine, actions = "";
      if (party.started && party.roomLive) {
        statusLine = PTY.liveNow ?? "";
        actions = party.isHost && room ? ""
          : party.isHost
          ? `<button type="button" class="listen-btn listen-btn-primary" data-party-start="${esc(party.id)}" ${busy ? "disabled" : ""}>${esc(busy ? (PTY.joining ?? "") : (PTY.join ?? ""))}</button>`
          : `<button type="button" class="listen-btn listen-btn-primary" data-party-join="${esc(party.id)}" ${busy ? "disabled" : ""}>${esc(busy ? (PTY.joining ?? "") : (PTY.join ?? ""))}</button>`;
      } else if (partyCanStart(party)) {
        statusLine = PTY.waitingHost ?? "";
        if (party.isHost)
          actions = `<button type="button" class="listen-btn listen-btn-primary" data-party-start="${esc(party.id)}" ${busy ? "disabled" : ""}>${esc(busy ? (PTY.starting ?? "") : (PTY.start ?? ""))}</button>`;
      } else {
        statusLine = plFill(PTY.startsAt,
          { when: partyWhen(party.startsAt) });
        if (party.isHost)
          actions = `<button type="button" class="listen-btn" data-party-cancel="${esc(party.id)}" ${busy ? "disabled" : ""}>${esc(PTY.cancel ?? "")}</button>`;
      }
      if (party.isHost && !party.started && partyCanStart(party))
        actions += `<button type="button" class="listen-btn" data-party-cancel="${esc(party.id)}" ${busy ? "disabled" : ""}>${esc(PTY.cancel ?? "")}</button>`;
      return `<li>
        <span class="listen-queue-main"><span class="listen-queue-text">
        <strong>${esc(party.title)}</strong>
        <small>${esc(meta)}</small>
        <small>${esc(statusLine)}</small>
        </span></span>
        ${actions ? `<span class="listen-queue-actions">${actions}</span>` : ""}
      </li>`;
    };
    let body;
    if (partiesState === "loading" && !parties.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PTY.loading ?? "")}</p>`;
    else if (partiesState === "unavailable" && !parties.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(PTY.unavailable ?? "")}</p>`;
    else if (!parties.length)
      body = `<p class="listen-status listen-status-flush">${esc(PTY.empty ?? "")}</p>`;
    else
      body = `<ul class="listen-queue">${parties.map(itemHtml).join("")}</ul>`;
    const minTime = new Date(Date.now() + 60 * 1000);
    const minValue = new Date(minTime.getTime()
      - minTime.getTimezoneOffset() * 60 * 1000)
      .toISOString().slice(0, 16);
    el.innerHTML = `${room ? `<h3 class="listen-section-title">${esc(PARTIES.title ?? "")}</h3>` : `<h2>${esc(PARTIES.title ?? "")}</h2>`}
      <p class="listen-status listen-status-flush">${esc(PTY.intro ?? "")}</p>
      ${body}
      ${sourceOptions.length ? `<form class="listen-form" data-party-create>
        <input data-party-title maxlength="${PARTIES.titleMaxLength ?? 60}" autocomplete="off" placeholder="${esc(PTY.namePlaceholder ?? "")}" aria-label="${esc(PTY.namePlaceholder ?? "")}" value="${esc(typedTitle)}">
        <input data-party-time type="datetime-local" min="${minValue}" aria-label="${esc(PTY.timeLabel ?? "")}" value="${esc(typedTime)}">
        <select data-party-source aria-label="${esc(PTY.sourceLabel ?? "")}">
          ${sourceOptions.map((option) => `<option value="${esc(option.value)}" ${option.value === typedSource ? "selected" : ""}>${esc(option.label)}</option>`).join("")}
        </select>
        <button class="listen-btn listen-btn-primary" type="submit" ${partyBusyId === "create" ? "disabled" : ""}>${esc(partyBusyId === "create" ? (PTY.scheduling ?? "") : (PTY.schedule ?? ""))}</button>
      </form>` : `<p class="listen-status">${esc(PTY.noSource ?? "")}</p>`}
      <p class="listen-status" data-party-status role="status">${esc(partyStatus)}</p>`;
    el.querySelector("[data-party-create]")
      ?.addEventListener("submit", (e) => {
        e.preventDefault();
        void createParty(
          el.querySelector("[data-party-title]")?.value ?? "",
          el.querySelector("[data-party-time]")?.value ?? "",
          el.querySelector("[data-party-source]")?.value ?? "");
      });
    el.querySelectorAll("[data-party-start]").forEach((btn) =>
      btn.addEventListener("click",
        () => void startParty(btn.dataset.partyStart)));
    el.querySelectorAll("[data-party-join]").forEach((btn) =>
      btn.addEventListener("click",
        () => void joinParty(btn.dataset.partyJoin)));
    el.querySelectorAll("[data-party-cancel]").forEach((btn) =>
      btn.addEventListener("click",
        () => void cancelParty(btn.dataset.partyCancel)));
  }
  async function createParty(title, timeValue, source) {
    if (!partiesEnabled) { partyStatus = PTY.off ?? ""; renderParties(true); return; }
    const startsAt = timeValue ? new Date(timeValue) : null;
    if (!startsAt || Number.isNaN(startsAt.getTime())
        || startsAt.getTime() <= Date.now()) {
      partyStatus = PTY.pickTime ?? ""; renderParties(true); return;
    }
    const isPlaylist = source.startsWith("playlist:");
    const items = isPlaylist ? null
      : queue.filter((item) => item.track_url).map(playlistItem);
    if (!isPlaylist && !items.length) {
      partyStatus = PTY.noSource ?? ""; renderParties(true); return;
    }
    partyBusyId = "create"; renderParties(true);
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.createJamParty, {
        p_title: title.trim(),
        p_starts_at: startsAt.toISOString(),
        p_playlist_id: isPlaylist ? source.slice("playlist:".length) : null,
        p_items: items,
      }));
    partyBusyId = null;
    partyStatus = error || !data ? (PTY.scheduleFailed ?? "")
      : plFill(PTY.scheduled, { when: partyWhen(data.startsAt) });
    if (error) { renderParties(true); return; }
    await refreshParties();
    renderParties(true);
  }
  async function enterPartyRoom(data) {
    if (!data?.roomCode) return false;
    if (room?.code === data.roomCode) {
      void refreshQueue();
      return true;
    }
    await joinRoom(data.roomCode);
    return room?.code === data.roomCode;
  }
  async function startParty(id) {
    if (partyBusyId) return;
    partyBusyId = id; renderParties(true);
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.startJamParty, { p_id: id }));
    partyBusyId = null;
    if (error || !data) {
      partyStatus = PTY.startFailed ?? ""; renderParties(true); return;
    }
    partyStatus = "";
    await refreshParties();
    if (!await enterPartyRoom(data)) renderParties(true);
  }
  async function joinParty(id) {
    if (partyBusyId) return;
    partyBusyId = id; renderParties(true);
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.joinJamParty, { p_id: id }));
    partyBusyId = null;
    if (error || !data) {
      partyStatus = PTY.joinFailed ?? "";
      await refreshParties();
      renderParties(true);
      return;
    }
    partyStatus = "";
    if (!await enterPartyRoom(data)) renderParties(true);
  }
  async function cancelParty(id) {
    const party = parties.find((row) => String(row.id) === String(id));
    if (!party || partyBusyId
        || !confirm(plFill(PTY.cancelConfirm, { name: party.title })))
      return;
    partyBusyId = id; renderParties(true);
    const { error } = await withTimeout(supabase.rpc(
      RPCS.cancelJamParty, { p_id: id }));
    partyBusyId = null;
    partyStatus = error ? (PTY.cancelFailed ?? "") : (PTY.cancelled ?? "");
    if (error) { renderParties(true); return; }
    await refreshParties();
    renderParties(true);
  }


  // Group listening club (LISTENING.club): a persistent club
  // \u2014 create/join by code, members @username, linked club
  // playlist, weekly goal together with logged minutes, club
  // board, start a Jam room from the club. Member-only.
  // Pure helpers first (unit-tested by extraction).
  function buildClubSections(clubs) {
    const open = (clubs ?? []).filter(
      (club) => club.status === "open");
    const past = (clubs ?? []).filter(
      (club) => club.status !== "open");
    return { open, past };
  }

  // Copy club (LISTENING.club.copy): one club as plain text,
  // clipboard only. Pure builder (unit-tested by extraction).
  function buildClubCopyText(club) {
    const lines = [plFill(CLUB_COPY.heading,
      { name: club.name ?? "" }),
      plFill(CLUB_COPY.goalLine, {
        done: Number(club.weekMinutes ?? 0),
        goal: Number(club.goalMinutes ?? 0) })];
    if (Number(club.goalMinutes ?? 0) > 0
        && Number(club.weekMinutes ?? 0)
          >= Number(club.goalMinutes ?? 0))
      lines.push(CLUB_COPY.goalMetLine);
    if (club.status !== "open") lines.push(CLUB_COPY.closedLine);
    lines.push("", CLUB_COPY.membersTitle);
    (club.members ?? []).forEach((member) => lines.push(
      plFill(CLUB_COPY.memberLine,
        { username: member.username ?? "" })));
    if ((club.weekLogs ?? []).length) {
      lines.push("", CLUB_COPY.logsTitle);
      club.weekLogs.forEach((log) => lines.push(plFill(
        CLUB_COPY.logLine, { username: log.username ?? "",
          minutes: log.minutes })));
    }
    if ((club.notes ?? []).length) {
      lines.push("", CLUB_COPY.notesTitle);
      club.notes.forEach((note) => lines.push(plFill(
        CLUB_COPY.noteLine, { username: note.username ?? "",
          body: note.body })));
    }
    return lines.join("\n");
  }
  function clubGoalLine(club) {
    const done = Number(club.weekMinutes ?? 0);
    const goal = Number(club.goalMinutes ?? 0);
    const line = plFill(CLUB.goalLine, { done, goal });
    return goal > 0 && done >= goal
      ? `${line} \u00b7 ${CLUB.goalMet}` : line;
  }
  async function refreshClubs() {
    if (!clubsEnabled || clubsBusy) return;
    clubsBusy = true;
    try {
      const countView = !clubsCounted;
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.myJamListeningClubs, { p_count_view: countView }));
      if (error || !data) {
        if (!clubs.length) clubsState = "unavailable";
        renderClubs(); return;
      }
      if (data.enabled === false) {
        clubsEnabled = false; renderClubs(); return;
      }
      if (countView) clubsCounted = true;
      clubCopyEnabled = data.copyEnabled !== false;
      clubs = Array.isArray(data.clubs) ? data.clubs : [];
      clubsState = "ready";
      renderClubs();
    } finally { clubsBusy = false; }
  }
  async function clubAction(run, done) {
    const { data, error } = await withTimeout(run());
    if (error || data?.ok === false) {
      clubStatus = done(null); renderClubs(); return null;
    }
    clubStatus = done(data);
    await refreshClubs();
    return data;
  }
  function renderClubs() {
    const el = root.querySelector("[data-clubs]");
    if (!el) return;
    if (!clubsEnabled) { el.hidden = true; return; }
    el.hidden = false;
    const signature = JSON.stringify([clubsState, clubStatus,
      clubBusyId, clubCopyEnabled, room?.code ?? "", clubs,
      playlists.filter((item) => item.isOwner)
        .map((item) => [item.id, item.name])]);
    if (signature === clubsSignature && el.children.length)
      return;
    clubsSignature = signature;
    const drafts = {};
    el.querySelectorAll("[data-club-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.clubDraft] = input.value;
    });
    const ownPlaylists = playlistsEnabled
      ? playlists.filter((item) => item.isOwner) : [];
    const playlistOptions = (selectedId) =>
      `<option value="">${esc(CLUB.playlistNone ?? "")}</option>`
      + ownPlaylists.map((item) =>
        `<option value="${esc(item.id)}"${String(item.id) === String(selectedId ?? "") ? " selected" : ""}>${esc(item.name)}</option>`).join("");
    const renderOne = (club) => {
      const isOpen = club.status === "open";
      const members = (club.members ?? []).map((member) => {
        const tags = [member.isMe ? CLUB.you : "",
          member.isCreator ? CLUB.creator : ""]
          .filter(Boolean).join(", ");
        return `<li><span class="listen-queue-main"><span class="listen-queue-text">${esc(plFill(CLUB.memberLine, { username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}` }))}</span></span></li>`;
      }).join("");
      const logs = (club.weekLogs ?? []).length
        ? `<ul class="listen-queue">${club.weekLogs.map((log) => `
          <li><span class="listen-queue-main"><span class="listen-queue-text">${esc(plFill(CLUB.logLine, { username: log.username ?? "", minutes: log.minutes }))}</span></span>
          ${log.isMe ? `<span class="listen-queue-actions"><button type="button" class="listen-btn" data-club-log-delete="${esc(log.id)}">${esc(CLUB.deleteLog ?? "")}</button></span>` : ""}</li>`).join("")}</ul>`
        : `<p class="listen-status listen-status-flush">${esc(CLUB.logsEmpty ?? "")}</p>`;
      const notes = (club.notes ?? []).length
        ? `<ul class="listen-queue">${club.notes.map((note) => `
          <li><span class="listen-queue-main"><span class="listen-queue-text">${esc(plFill(CLUB.noteLine, { username: note.username ?? "", body: note.body }))}</span></span>
          ${note.isMe ? `<span class="listen-queue-actions"><button type="button" class="listen-btn" data-club-note-delete="${esc(note.id)}">${esc(CLUB.deleteNote ?? "")}</button></span>` : ""}</li>`).join("")}</ul>`
        : `<p class="listen-status listen-status-flush">${esc(CLUB.notesEmpty ?? "")}</p>`;
      return `<div>
        <h3 class="listen-section-title">${esc(plFill(CLUB.clubLine, { name: club.name ?? "" }))}${isOpen ? "" : ` \u00b7 ${esc(CLUB.closed ?? "")}`}</h3>
        <p class="listen-status listen-status-flush">${esc(plFill(CLUB.codeLine, { code: club.code ?? "" }))}</p>
        ${club.playlistName ? `<p class="listen-status listen-status-flush">${esc(plFill(CLUB.playlistLine, { name: club.playlistName, code: club.playlistCode ?? "" }))}</p>` : ""}
        ${club.roomCode ? `<p class="listen-status listen-status-flush">${esc(CLUB.roomLive ?? "")}</p>` : ""}
        <p class="listen-status listen-status-flush">${esc(CLUB.membersTitle ?? "")}</p>
        <ul class="listen-queue">${members}</ul>
        <p class="listen-status listen-status-flush">${esc(CLUB.goalTitle ?? "")} \u00b7 ${esc(clubGoalLine(club))}</p>
        ${logs}
        ${isOpen ? `<form class="listen-form" data-club-log="${esc(club.id)}">
          <input data-club-draft="log-${esc(club.id)}" type="number" min="${CLUB.logMin}" max="${CLUB.logMax}" inputmode="numeric" placeholder="${esc(CLUB.logPlaceholder ?? "")}" aria-label="${esc(CLUB.logLabel ?? "")}" value="${esc(drafts[`log-${club.id}`] ?? "")}">
          <button class="listen-btn" type="submit">${esc(CLUB.logAdd ?? "")}</button>
        </form>
        ${club.isCreator ? `<form class="listen-form" data-club-goal="${esc(club.id)}">
          <input data-club-draft="goal-${esc(club.id)}" type="number" min="${CLUB.goalMin}" max="${CLUB.goalMax}" inputmode="numeric" aria-label="${esc(CLUB.goalLabel ?? "")}" value="${esc(drafts[`goal-${club.id}`] ?? club.goalMinutes ?? CLUB.goalDefault)}">
          <button class="listen-btn" type="submit">${esc(CLUB.goalSave ?? "")}</button>
        </form>` : ""}
        ${ownPlaylists.length ? `<form class="listen-form" data-club-playlist="${esc(club.id)}">
          <select data-club-draft="playlist-${esc(club.id)}" aria-label="${esc(CLUB.playlistLabel ?? "")}">${playlistOptions(drafts[`playlist-${club.id}`] ?? club.playlistId)}</select>
          <button class="listen-btn" type="submit">${esc(CLUB.playlistSave ?? "")}</button>
        </form>` : ""}
        <p class="listen-status listen-status-flush">${esc(CLUB.notesTitle ?? "")}</p>
        ${notes}
        <form class="listen-form" data-club-note="${esc(club.id)}">
          <input data-club-draft="note-${esc(club.id)}" maxlength="${CLUB.noteMax}" autocomplete="off" placeholder="${esc(CLUB.notePlaceholder ?? "")}" aria-label="${esc(CLUB.notesTitle ?? "")}" value="${esc(drafts[`note-${club.id}`] ?? "")}">
          <button class="listen-btn" type="submit">${esc(CLUB.addNote ?? "")}</button>
        </form>
        <div class="listen-form">
          ${club.roomCode && room?.code !== club.roomCode ? `<button type="button" class="listen-btn listen-btn-primary" data-club-join-room="${esc(club.roomCode)}">${esc(CLUB.joinRoom ?? "")}</button>` : ""}
          ${room ? "" : `<button type="button" class="listen-btn listen-btn-primary" data-club-start="${esc(club.id)}" ${clubBusyId === club.id ? "disabled" : ""}>${esc(clubBusyId === club.id ? (CLUB.startingRoom ?? "") : (CLUB.startRoom ?? ""))}</button>`}
          ${clubCopyEnabled ? `<button type="button" class="listen-btn" data-club-copy="${esc(club.id)}">${esc(CLUB_COPY.label ?? "")}</button>` : ""}
          <button type="button" class="listen-btn" data-club-leave="${esc(club.id)}" data-creator="${club.isCreator ? "1" : ""}">${esc(club.isCreator ? (CLUB.close ?? "") : (CLUB.leave ?? ""))}</button>
        </div>` : `
        <p class="listen-status listen-status-flush">${esc(CLUB.notesTitle ?? "")}</p>
        ${notes}
        ${clubCopyEnabled ? `<div class="listen-form"><button type="button" class="listen-btn" data-club-copy="${esc(club.id)}">${esc(CLUB_COPY.label ?? "")}</button></div>` : ""}`}
      </div>`;
    };
    let body;
    if (clubsState === "loading" && !clubs.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(CLUB.loading ?? "")}</p>`;
    else if (clubsState === "unavailable" && !clubs.length)
      body = `<p class="listen-status listen-status-flush" role="status">${esc(CLUB.failed ?? "")}</p>`;
    else {
      const { open, past } = buildClubSections(clubs);
      body = `${!open.length && !past.length ? `<p class="listen-status listen-status-flush">${esc(CLUB.empty ?? "")}</p>` : ""}
        ${open.length ? `<p class="listen-status listen-status-flush">${esc(CLUB.openTitle ?? "")}</p>${open.map(renderOne).join("")}` : ""}
        ${past.length ? `<p class="listen-status listen-status-flush">${esc(CLUB.pastTitle ?? "")}</p>${past.map(renderOne).join("")}` : ""}`;
    }
    el.innerHTML = `${room ? `<h3 class="listen-section-title">${esc(CLUB.title ?? "")}</h3>` : `<h2>${esc(CLUB.title ?? "")}</h2>`}
      <p class="listen-status listen-status-flush">${esc(CLUB.intro ?? "")}</p>
      <form class="listen-form" data-club-create>
        <input data-club-draft="create-name" maxlength="${CLUB.nameMax}" autocomplete="off" placeholder="${esc(CLUB.namePlaceholder ?? "")}" aria-label="${esc(CLUB.nameLabel ?? "")}" value="${esc(drafts["create-name"] ?? "")}">
        <input data-club-draft="create-goal" type="number" min="${CLUB.goalMin}" max="${CLUB.goalMax}" inputmode="numeric" aria-label="${esc(CLUB.goalLabel ?? "")}" value="${esc(drafts["create-goal"] ?? CLUB.goalDefault)}">
        ${ownPlaylists.length ? `<select data-club-draft="create-playlist" aria-label="${esc(CLUB.playlistLabel ?? "")}">${playlistOptions(drafts["create-playlist"])}</select>` : ""}
        <button class="listen-btn listen-btn-primary" type="submit">${esc(CLUB.create ?? "")}</button>
      </form>
      <form class="listen-form" data-club-join>
        <input data-club-draft="join-code" maxlength="${CLUB.codeLength}" autocomplete="off" placeholder="${esc(CLUB.joinPlaceholder ?? "")}" aria-label="${esc(CLUB.joinPlaceholder ?? "")}" value="${esc(drafts["join-code"] ?? "")}">
        <button class="listen-btn" type="submit">${esc(CLUB.join ?? "")}</button>
      </form>
      ${body}
      <p class="listen-status" role="status">${esc(clubStatus)}</p>`;
    const draft = (key) =>
      el.querySelector(`[data-club-draft="${CSS.escape(key)}"]`)?.value ?? "";
    el.querySelector("[data-club-create]")
      ?.addEventListener("submit", (e) => {
        e.preventDefault();
        void clubAction(() => supabase.rpc(
          RPCS.createJamListeningClub, {
            p_name: draft("create-name").trim(),
            p_goal_minutes: Number(draft("create-goal"))
              || CLUB.goalDefault,
            p_playlist_id: draft("create-playlist") || null }),
          (data) => (data?.ok ? CLUB.created
            : CLUB.createFailed));
      });
    el.querySelector("[data-club-join]")
      ?.addEventListener("submit", (e) => {
        e.preventDefault();
        void clubAction(() => supabase.rpc(
          RPCS.joinJamListeningClub,
          { p_code: draft("join-code") }),
          (data) => (!data?.ok ? CLUB.joinFailed
            : data.already ? CLUB.joinAlready : CLUB.joined));
      });
    el.querySelectorAll("[data-club-log]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const id = form.dataset.clubLog;
        void clubAction(() => supabase.rpc(
          RPCS.logJamClubMinutes, { p_club: id,
            p_minutes: Number(draft(`log-${id}`)) || 0 }),
          (data) => (data?.ok ? "" : CLUB.logFailed));
      }));
    el.querySelectorAll("[data-club-goal]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const id = form.dataset.clubGoal;
        void clubAction(() => supabase.rpc(
          RPCS.setJamClubGoal, { p_club: id,
            p_goal_minutes: Number(draft(`goal-${id}`)) || 0 }),
          (data) => (data?.ok ? "" : CLUB.goalFailed));
      }));
    el.querySelectorAll("[data-club-playlist]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const id = form.dataset.clubPlaylist;
        void clubAction(() => supabase.rpc(
          RPCS.setJamClubPlaylist, { p_club: id,
            p_playlist_id: draft(`playlist-${id}`) || null }),
          (data) => (data?.ok ? "" : CLUB.playlistFailed));
      }));
    el.querySelectorAll("[data-club-note]").forEach((form) =>
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const id = form.dataset.clubNote;
        void clubAction(() => supabase.rpc(
          RPCS.addJamClubNote, { p_club: id,
            p_body: draft(`note-${id}`) }),
          (data) => (data?.ok ? "" : CLUB.noteFailed));
      }));
    el.querySelectorAll("[data-club-note-delete]").forEach((btn) =>
      btn.addEventListener("click", () => {
        btn.disabled = true;
        void clubAction(() => supabase.rpc(
          RPCS.deleteJamClubNote,
          { p_note: btn.dataset.clubNoteDelete }),
          (data) => (data?.ok ? "" : CLUB.noteFailed));
      }));
    el.querySelectorAll("[data-club-log-delete]").forEach((btn) =>
      btn.addEventListener("click", () => {
        btn.disabled = true;
        void clubAction(() => supabase.rpc(
          RPCS.deleteJamClubLog,
          { p_log: btn.dataset.clubLogDelete }),
          (data) => (data?.ok ? "" : CLUB.logFailed));
      }));
    el.querySelectorAll("[data-club-leave]").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (!confirm(btn.dataset.creator
            ? CLUB.closeConfirm : CLUB.leaveConfirm)) return;
        btn.disabled = true;
        void clubAction(() => supabase.rpc(
          RPCS.leaveJamListeningClub,
          { p_club: btn.dataset.clubLeave }),
          (data) => (!data?.ok ? CLUB.leaveFailed
            : data.closed ? CLUB.closedDone : CLUB.left));
      }));
    el.querySelectorAll("[data-club-copy]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const club = clubs.find((entry) =>
          String(entry.id) === btn.dataset.clubCopy);
        if (!club || !clubCopyEnabled) return;
        btn.disabled = true;
        try {
          await navigator.clipboard.writeText(
            buildClubCopyText(club));
          btn.textContent = CLUB_COPY.copiedLabel ?? "";
          void Promise.resolve(supabase.rpc(
            RPCS.recordJamListeningClubCopy,
            { p_club: club.id })).catch(() => {});
        } catch {
          btn.textContent = CLUB_COPY.failedLabel ?? "";
        }
        setTimeout(() => {
          btn.disabled = false;
          btn.textContent = CLUB_COPY.label ?? "";
        }, CLUB_COPY.feedbackMs ?? 2500);
      }));
    el.querySelectorAll("[data-club-join-room]").forEach((btn) =>
      btn.addEventListener("click",
        () => void joinRoom(btn.dataset.clubJoinRoom)));
    el.querySelectorAll("[data-club-start]").forEach((btn) =>
      btn.addEventListener("click",
        () => void startClubRoom(btn.dataset.clubStart)));
  }
  async function startClubRoom(id) {
    if (clubBusyId || room) return;
    clubBusyId = id; renderClubs();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.startJamClubRoom, { p_club: id }));
    clubBusyId = null;
    if (error || !data?.ok || !data.roomCode) {
      clubStatus = CLUB.roomFailed; renderClubs(); return;
    }
    clubStatus = Number(data.queued) > 0
      ? plFill(CLUB.roomQueued, { count: data.queued })
      : CLUB.roomStarted;
    await refreshClubs();
    await joinRoom(data.roomCode);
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
      btn.hidden = !liveRoomsEnabled || !canManageRoom();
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
    if (!room || !canManageRoom() || visibilityBusy) return false;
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

  // --- Lyrics Roman letters / plain text -----------------------------
  // LRCLIB has no translation field, so nothing is fetched or faked:
  // Devanagari lines are transliterated on the device (same lines,
  // same timing), and every song can switch to a plain-text view.
  const LTRANSLATE = LYRICS.translate ?? {};
  let lyricsView = "original"; // original | roman | plain
  const lyricsTranslateRecorded = new Set();
  const DEVANAGARI = /[\u0900-\u097F]/;
  const DEVA_VOWELS = { "अ":"a","आ":"aa","इ":"i","ई":"ee","उ":"u","ऊ":"oo",
    "ऋ":"ri","ए":"e","ऐ":"ai","ओ":"o","औ":"au","ऑ":"o","ऐ":"ai" };
  const DEVA_MATRAS = { "ा":"aa","ि":"i","ी":"ee","ु":"u","ू":"oo","ृ":"ri",
    "े":"e","ै":"ai","ो":"o","ौ":"au","ॉ":"o","ॆ":"e","ॊ":"o" };
  const DEVA_CONS = { "क":"k","ख":"kh","ग":"g","घ":"gh","ङ":"ng","च":"ch",
    "छ":"chh","ज":"j","झ":"jh","ञ":"ny","ट":"t","ठ":"th","ड":"d","ढ":"dh",
    "ण":"n","त":"t","थ":"th","द":"d","ध":"dh","न":"n","प":"p","फ":"ph",
    "ब":"b","भ":"bh","म":"m","य":"y","र":"r","ल":"l","व":"v","श":"sh",
    "ष":"sh","स":"s","ह":"h","ळ":"l","क़":"q","ख़":"kh","ग़":"g","ज़":"z",
    "ड़":"d","ढ़":"dh","फ़":"f" };
  const DEVA_SIGNS = { "ं":"n","ँ":"n","ः":"h","ऽ":"" };
  const DEVA_DIGITS = "०१२३४५६७८९";
  // Pure transliteration (unit-tested by extraction): consonant +
  // matra/halant handling, final schwa dropped (राम -> Raam).
  function transliterateDevanagari(text) {
    const chars = [...String(text ?? "")];
    let out = "", wordSyllables = 0;
    for (let i = 0; i < chars.length; i++) {
      let ch = chars[i];
      if (chars[i + 1] === "़" && DEVA_CONS[ch + "़"]) { ch += "़"; i++; }
      if (DEVA_CONS[ch] !== undefined) {
        // ज्ञ is read "gya", not "jnya".
        if (ch === "ज" && chars[i + 1] === "्" && chars[i + 2] === "ञ") {
          out += "gy"; i += 2;
          const after = chars[i + 1];
          if (DEVA_MATRAS[after] !== undefined) { out += DEVA_MATRAS[after]; i++; }
          else if (after !== "्") out += "a";
          wordSyllables++;
          continue;
        }
        out += DEVA_CONS[ch];
        const next = chars[i + 1];
        if (next === "्") { i++; continue; } // halant: no vowel
        if (DEVA_MATRAS[next] !== undefined) {
          // Long vowels shorten at a word's end: तेरा -> Tera.
          const afterMatra = chars[i + 2];
          const matraWordEnd = afterMatra === undefined
            || /[\s.,!?;:'"()\-–—|/]/.test(afterMatra);
          const vowel = DEVA_MATRAS[next];
          // Word-final long vowels read short: तेरा Tera, ही hi.
          out += matraWordEnd
            ? { aa: "a", ee: "i", oo: "u" }[vowel] ?? vowel : vowel;
          wordSyllables++; i++; continue;
        }
        // Inherent "a": dropped at a word's end (राम Raam) and
        // before a following matra syllable (लड़का Ladka).
        const wordEnd = next === undefined || /[\s.,!?;:'"()\-–—|/]/.test(next);
        const schwaDrop = wordSyllables > 0
          && DEVA_CONS[next] !== undefined
          && DEVA_MATRAS[chars[i + 2]] !== undefined;
        if (!schwaDrop && (!wordEnd || wordSyllables === 0)) out += "a";
        wordSyllables++;
        continue;
      }
      if (DEVA_VOWELS[ch] !== undefined) {
        out += DEVA_VOWELS[ch]; wordSyllables++; continue;
      }
      if (DEVA_SIGNS[ch] !== undefined) { out += DEVA_SIGNS[ch]; continue; }
      if (DEVA_DIGITS.includes(ch)) { out += String(DEVA_DIGITS.indexOf(ch)); continue; }
      if (ch === "्" || ch === "़" || DEVA_MATRAS[ch] !== undefined) continue;
      if (/\s/.test(ch)) wordSyllables = 0;
      out += ch;
    }
    return out.replace(/^(\s*)([a-z])/,
      (m, pre, letter) => pre + letter.toUpperCase());
  }
  const lyricsHasDevanagari = (state) =>
    (state.lines?.some((line) => DEVANAGARI.test(line.text))
      || state.plain?.some((line) => DEVANAGARI.test(line)));
  function recordLyricsTranslateUse(mode) {
    const key = `${lyricsState.key}|${mode}`;
    if (!lyricsState.key || lyricsTranslateRecorded.has(key)
        || !RPCS.recordJamLyricsTranslateUse) return;
    lyricsTranslateRecorded.add(key); // once per track and view
    void withTimeout(supabase.rpc(RPCS.recordJamLyricsTranslateUse,
      { p_mode: mode })).catch(() => {});
  }
  function lyricsViewHtml(state) {
    if (!lyricsTranslateEnabled
        || (state.status !== "synced" && state.status !== "plain")) return "";
    const roman = lyricsHasDevanagari(state);
    if (!roman && state.status !== "synced") return "";
    const btn = (view, label) =>
      `<button type="button" class="listen-lyrics-view-btn${lyricsView === view ? " is-active" : ""}" data-lyrics-view="${view}" aria-pressed="${lyricsView === view}">${esc(label ?? "")}</button>`;
    const buttons = [btn("original",
      state.status === "synced" ? LTRANSLATE.syncedLabel
        : LTRANSLATE.originalLabel)];
    if (roman) buttons.push(btn("roman", LTRANSLATE.romanLabel));
    if (state.status === "synced")
      buttons.push(btn("plain", LTRANSLATE.plainLabel));
    const note = lyricsView === "roman" ? LTRANSLATE.romanNote
      : lyricsView === "plain" ? LTRANSLATE.plainNote
      : roman ? "" : LTRANSLATE.fallbackNote;
    return `<div class="listen-lyrics-views" role="group">${buttons.join("")}</div>`
      + (note ? `<p class="listen-lyrics-note">${esc(note)}</p>` : "");
  }
  const lyricsSourceHtml = (state) =>
    `<p class="listen-lyrics-source">${esc(LYRICS.sourceText ?? "")}${state.artist || state.track ? ` · ${esc([state.artist, state.track].filter(Boolean).join(" — "))}` : ""}</p>`;
  // Copy lyrics (LISTENING.lyrics.copy): the view on screen as
  // plain text with the song heading, clipboard only; only a
  // count of copies is recorded, never the song or the lyrics.
  function lyricsCopyText(state) {
    const roman = lyricsView === "roman" && lyricsTranslateEnabled
      && lyricsHasDevanagari(state);
    let lines;
    if (state.status === "plain")
      lines = roman ? state.plain.map(transliterateDevanagari)
        : state.plain;
    else if (lyricsView === "plain" && lyricsTranslateEnabled)
      lines = state.plain.length ? state.plain
        : state.lines.map((line) => line.text);
    else lines = state.lines.map((line) =>
      roman ? transliterateDevanagari(line.text) : line.text);
    const heading = [state.track, state.artist].filter(Boolean).length
      ? (LCOPY.heading ?? "").replace("{track}", state.track ?? "")
          .replace("{artist}", state.artist ?? "")
          .replace(/^\s*\u2014\s*|\s*\u2014\s*$/g, "").trim()
      : "";
    return [heading, ...lines].filter((line, index) =>
      index === 0 ? line : true).join("\n").trim();
  }
  const lyricsCopyHtml = (state) => lyricsCopyEnabled
    && (state.status === "synced" || state.status === "plain")
    ? `<div class="listen-lyrics-views"><button type="button" class="listen-lyrics-view-btn" data-lyrics-copy>${esc(LCOPY.label ?? "")}</button></div>`
    : "";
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
    else if (state.status === "plain") {
      const roman = lyricsView === "roman" && lyricsHasDevanagari(state);
      const plainLines = roman
        ? state.plain.map(transliterateDevanagari) : state.plain;
      body.innerHTML = `${lyricsViewHtml(state)}${lyricsCopyHtml(state)}<p class="listen-lyrics-note">${esc(LYRICS.plainText ?? "")}</p><div class="listen-lyrics-lines" data-lyrics-lines>${plainLines.map((line) => `<p class="listen-lyrics-line">${esc(line) || "&nbsp;"}</p>`).join("")}</div>${lyricsSourceHtml(state)}`;
    } else if (lyricsView === "plain" && lyricsTranslateEnabled) {
      const plainLines = state.plain.length ? state.plain
        : state.lines.map((line) => line.text);
      body.innerHTML = `${lyricsViewHtml(state)}${lyricsCopyHtml(state)}<div class="listen-lyrics-lines" data-lyrics-lines>${plainLines.map((line) => `<p class="listen-lyrics-line">${esc(line) || "&nbsp;"}</p>`).join("")}</div>${lyricsSourceHtml(state)}`;
    } else {
      const roman = lyricsView === "roman" && lyricsTranslateEnabled
        && lyricsHasDevanagari(state);
      body.innerHTML = `${lyricsViewHtml(state)}${lyricsCopyHtml(state)}<div class="listen-lyrics-lines" data-lyrics-lines>${state.lines.map((line, index) => `<p class="listen-lyrics-line" data-lyrics-line="${index}">${esc(roman ? transliterateDevanagari(line.text) : line.text) || "&nbsp;"}</p>`).join("")}</div>${lyricsSourceHtml(state)}`;
    }
    body.querySelectorAll("[data-lyrics-view]").forEach((button) => {
      button.addEventListener("click", () => {
        lyricsView = button.dataset.lyricsView;
        if (lyricsView !== "original")
          recordLyricsTranslateUse(lyricsView);
        lyricsState.activeIndex = -1;
        renderLyrics();
      });
    });
    const copyBtn = body.querySelector("[data-lyrics-copy]");
    if (copyBtn) copyBtn.addEventListener("click", async () => {
      if (!lyricsCopyEnabled) return;
      try {
        await navigator.clipboard.writeText(lyricsCopyText(lyricsState));
        copyBtn.textContent = LCOPY.copiedLabel ?? "";
        void Promise.resolve(supabase.rpc(RPCS.recordJamLyricsCopy))
          .catch(() => {});
      } catch {
        copyBtn.textContent = LCOPY.failedLabel ?? "";
      }
      setTimeout(() => {
        if (copyBtn.isConnected)
          copyBtn.textContent = LCOPY.label ?? "";
      }, LCOPY.feedbackMs ?? 2500);
    });
    const linesEl = body.querySelector("[data-lyrics-lines]");
    const pauseScroll = () => {
      lyricsScrollPauseUntil = Date.now() + (LYRICS.timeoutMs ?? 0);
    };
    linesEl?.addEventListener("wheel", pauseScroll, { passive: true });
    linesEl?.addEventListener("touchmove", pauseScroll, { passive: true });
    if (state.status === "synced" && lyricsView !== "plain")
      updateLyricsHighlight(true);
  }
  function updateLyricsHighlight(force = false) {
    if (!lyricsOpen || lyricsState.status !== "synced"
        || lyricsView === "plain"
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


  // Smooth song change + per-song volume (LISTENING.transition),
  // this device only: fade the ending song out and the next in;
  // songs never overlap (one YouTube player in a synced room).
  let fadeTimer = null, fadeOutFor = null, fadeInPendingFor = null;
  let lastFadeTrackKey = null;
  const clampVolume = (value) => Math.max(TRANS.minVolume ?? 0,
    Math.min(TRANS.maxVolume ?? 100, Math.round(Number(value) || 0)));
  const smoothChangeOn = () => {
    try { return localStorage.getItem(STORAGE_KEYS.jamSmoothChange) !== "false"; }
    catch { return true; }
  };
  const storedSongVolumes = () => {
    try {
      const parsed = JSON.parse(
        localStorage.getItem(STORAGE_KEYS.jamSongVolumes) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch { return {}; }
  };
  function targetVolume() {
    if (!transitionEnabled) return LISTENING.autoplay.resumeVolume;
    const perSong = room?.video_id
      ? storedSongVolumes()[room.video_id] : null;
    if (perSong != null && Number.isFinite(Number(perSong)))
      return clampVolume(perSong);
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.jamVolume);
      if (saved != null && Number.isFinite(Number(saved)))
        return clampVolume(saved);
    } catch { /* storage unavailable */ }
    return clampVolume(TRANS.defaultVolume ?? LISTENING.autoplay.resumeVolume);
  }
  function setPlayerVolume(value) {
    if (!playerReady) return;
    try { player.setVolume(clampVolume(value)); } catch { /* not ready */ }
  }
  function applyTargetVolume() {
    if (!fadeTimer) setPlayerVolume(targetVolume());
  }
  function stopFade() {
    if (fadeTimer) clearInterval(fadeTimer);
    fadeTimer = null;
  }
  function fadeTo(target, seconds) {
    stopFade();
    if (!playerReady) return;
    let from = targetVolume();
    try { from = clampVolume(player.getVolume?.() ?? from); } catch { /* keep */ }
    const steps = Math.max(1, Math.round(
      (seconds * 1000) / (TRANS.fadeStepMs ?? 200)));
    let step = 0;
    fadeTimer = setInterval(() => {
      step++;
      setPlayerVolume(from + (target - from) * (step / steps));
      if (step >= steps) stopFade();
    }, TRANS.fadeStepMs ?? 200);
  }
  function recordTransition(kind) {
    if (!transitionEnabled || !RPCS.recordJamTransition) return;
    void supabase.rpc(RPCS.recordJamTransition, { p_kind: kind })
      .then(() => {}, () => {});
  }
  function setUserVolume(value, record) {
    const volume = clampVolume(value);
    stopFade();
    fadeInPendingFor = null;
    try {
      localStorage.setItem(STORAGE_KEYS.jamVolume, String(volume));
      if (room?.video_id) {
        const volumes = storedSongVolumes();
        delete volumes[room.video_id];
        volumes[room.video_id] = volume;
        const keys = Object.keys(volumes);
        while (keys.length > (TRANS.maxRememberedSongs ?? 200))
          delete volumes[keys.shift()];
        localStorage.setItem(STORAGE_KEYS.jamSongVolumes,
          JSON.stringify(volumes));
      }
    } catch { /* storage unavailable */ }
    if (volume > 0) { try { player?.unMute?.(); } catch { /* not ready */ } }
    setPlayerVolume(volume);
    const label = root.querySelector("[data-volume-label]");
    if (label) label.textContent = (TRANS_LABELS.volumeForSong ?? "")
      .replace("{volume}", String(volume));
    if (record) recordTransition("volume");
  }
  // Called on the clock tick: fade out near the end when another
  // song is queued, fade in once the next song is actually playing.
  function updateTransition() {
    if (!transitionEnabled || !room?.track_url) return;
    const key = trackKey(room);
    if (fadeInPendingFor === key && playerReady
        && player?.getVideoData?.().video_id === room.video_id
        && room.is_playing) {
      fadeInPendingFor = null;
      fadeTo(targetVolume(), TRANS.fadeSeconds ?? 4);
      return;
    }
    if (!smoothChangeOn() || !room.is_playing || !queue.length
        || fadeOutFor === key || fadeTimer) return;
    const duration = knownDuration();
    if (!duration) return;
    const remaining = duration - expectedPosition();
    if (remaining > 0 && remaining <= (TRANS.fadeSeconds ?? 4)) {
      fadeOutFor = key;
      fadeTo(TRANS.minVolume ?? 0, remaining);
      recordTransition("fade");
    }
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
      applyTargetVolume();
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
        applyTargetVolume();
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
      const beforeSettings = `${liveRoomsEnabled}|${lyricsEnabled}|${myHistoryEnabled}|${myStatsEnabled}|${myStatsPeriodEnabled}|${wrappedEnabled}|${goalEnabled}|${journalEnabled}|${journalCopyEnabled}|${artistEnabled}|${artistRadioEnabled}|${playlistsEnabled}|${partiesEnabled}|${clubsEnabled}`;
      const typed = root.querySelector("[data-join-code]")?.value ?? "";
      const status = root.querySelector(".listen-lobby + .listen-status")?.textContent ?? "";
      const createOpen = root.querySelector(".listen-create")?.open ?? false;
      await Promise.all([refreshMyRoom(), refreshFeatureSettings(),
        refreshPublicRooms(), refreshParties(), refreshClubs()]);
      if (room) return;
      if (myRoomSignature() === before
          && `${liveRoomsEnabled}|${lyricsEnabled}|${myHistoryEnabled}|${myStatsEnabled}|${myStatsPeriodEnabled}|${wrappedEnabled}|${goalEnabled}|${journalEnabled}|${journalCopyEnabled}|${artistEnabled}|${artistRadioEnabled}|${playlistsEnabled}|${partiesEnabled}|${clubsEnabled}` === beforeSettings) {
        renderLiveRooms(); // in place: typed code / Create stay untouched
        renderParties();
        renderClubs();
        return;
      }
      renderLobby(status, { code: typed, skipLiveFetch: true });
      // Settings may have just switched Live Rooms on during the
      // parallel refresh above, before the section existed.
      if (liveRoomsEnabled) void refreshPublicRooms();
      if (partiesEnabled) void refreshParties();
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
      ${partiesEnabled ? `<section class="listen-card" data-parties aria-label="${esc(PARTIES.title ?? "")}"></section>` : ""}
      ${clubsEnabled ? `<section class="listen-card" data-clubs aria-label="${esc(CLUB.title ?? "")}"></section>` : ""}
      ${myHistoryEnabled ? `<section class="listen-card" data-my-history aria-label="${esc(MYHIST.title ?? "")}"></section>` : ""}
      ${myStatsEnabled && myHistoryEnabled ? `<section class="listen-card" data-my-stats aria-label="${esc(MYSTATS.title ?? "")}"></section>` : ""}
      ${wrappedEnabled && myHistoryEnabled ? `<section class="listen-card" data-my-wrapped aria-label="${esc(WRAPPED.title ?? "")}"></section>` : ""}
      ${goalEnabled && myHistoryEnabled ? `<section class="listen-card" data-listening-goal aria-label="${esc(GOAL.title ?? "")}"></section>` : ""}
      ${journalEnabled ? `<section class="listen-card" data-listening-journal aria-label="${esc(JOURNAL.title ?? "")}"></section>` : ""}
      ${artistEnabled && myHistoryEnabled ? `<section class="listen-card" data-artist aria-label="${esc(ARTIST.title ?? "")}"></section>` : ""}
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
    partiesSignature = null;
    renderLiveRooms(true);
    renderParties(true);
    renderClubs();
    renderMyHistory();
    renderMyStats();
    renderWrapped();
    renderGoal();
    renderJournal();
    renderArtist();
    renderPlaylists();
    if (partiesEnabled) void refreshParties();
    if (clubsEnabled) void refreshClubs();
    if (playlistsEnabled) void refreshPlaylists();
    if (myHistoryEnabled) void refreshMyHistory();
    if (myStatsEnabled && myHistoryEnabled) void refreshMyStats();
    if (wrappedEnabled && myHistoryEnabled) void refreshWrapped();
    if (goalEnabled && myHistoryEnabled) void refreshGoal();
    if (journalEnabled) void refreshJournal();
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
    queue = []; queueVotes = []; themeTags = []; themeDraft = ""; themeQueueFilter = "all"; queueNotesFilter = "all"; themeVote = null; themeVoteDraft = ""; themeVoteSearchQuery = ""; themeSignature = null; messages = []; playedHistory = []; skipVotes = []; members = []; songRequests = [];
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
      root.querySelector("[data-copy-code]")?.addEventListener("click", async (e) => {
      // Copies only the plain-text 6-digit code, not the invite link.
      try {
        await navigator.clipboard.writeText(String(room.code));
        e.target.textContent = ROOMCODE.copiedLabel ?? "";
        void Promise.resolve(supabase.rpc(RPCS.recordJamRoomCodeCopy,
          { p_room_code: String(room.code) })).catch(() => {});
      } catch {
        setStatus((ROOMCODE.copyFailed ?? "").replace("{code}", String(room.code)));
      }
    });
    root.querySelector("[data-leave]")?.addEventListener("click", () => void leave());
    }
    saveRoomCode(room.code);
    saveRoomSnapshot();
    void refreshFeatureSettings().then(() => {
      const copyCodeBtn = root.querySelector("[data-copy-code]");
      if (copyCodeBtn) copyCodeBtn.hidden = !roomCodeCopyEnabled;
      renderParties();
      if (partiesEnabled) void refreshParties();
      renderClubs();
      if (clubsEnabled) void refreshClubs();
      renderVisibility();
      renderSongRequests();
      syncLyricsPanel();
      renderQueue();
      renderHistory();
      syncRecapControls(); syncFairnessControls();
      renderRoomState();
      renderArtist();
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
      [refreshQueue(), refreshQueueVotes(), refreshThemeTags(), refreshThemeVote(), refreshMessages(), refreshHistory(), refreshSkipVotes(), refreshMembers(), refreshSongRequests()]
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
            "sleep_timer_set_by_name", "sleep_timer_minutes",
            "requests_approval", "theme_text", "theme_preset",
            "theme_order", "theme_set_by_name",
            "current_note", "current_note_by_name"]
            .some((key) => payload.new[key] !== room[key]);
          room = payload.new;
          saveRoomSnapshot();
          if (hostChanged) { renderRoom(); void heartbeatMember(); }
          else if (playbackChanged || metaChanged) { renderRoomState(); }
          renderVisibility();
          renderSongRequests();
          renderTheme(); renderQueue();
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
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueueThemeTags, filter: `room_code=eq.${room.code}` },
        () => void refreshThemeTags())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.jamThemeVotes, filter: `room_code=eq.${room.code}` },
        () => void refreshThemeVote())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.jamThemeVoteOptions, filter: `room_code=eq.${room.code}` },
        () => void refreshThemeVote())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.jamThemeVoteBallots, filter: `room_code=eq.${room.code}` },
        () => void refreshThemeVote())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.jamSongRequests, filter: `room_code=eq.${room.code}` },
        () => void refreshSongRequests())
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
    el.innerHTML = people.map((m) => {
      const isRoomHost = m.user_id === room.host_id;
      const role = rolesEnabled && !isRoomHost && m.role === "co_host"
        ? ` \u00b7 ${esc(ROLES.coHostLabel ?? "")}` : "";
      const hostRole = isRoomHost ? ` \u00b7 ${esc(ROLES.hostLabel ?? "host")}` : "";
      const action = rolesEnabled && isHost() && !isRoomHost
        ? ` <button type="button" class="listen-role-btn" data-role-toggle="${esc(m.user_id)}" ${roleBusyId ? "disabled" : ""}>${esc(roleBusyId === m.user_id ? (ROLES.busyLabel ?? "") : m.role === "co_host" ? (ROLES.removeLabel ?? "") : (ROLES.makeLabel ?? ""))}</button>` : "";
      return `<span class="listen-member">${esc(safeLabel(m.display_name))}${hostRole}${role}${action}</span>`;
    }).join("");
    el.querySelectorAll("[data-role-toggle]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const member = members.find((m) => m.user_id === btn.dataset.roleToggle);
        if (member) void setMemberRole(member,
          member.role === "co_host" ? "member" : "co_host");
      }));
    const endBtn = root.querySelector("[data-end]");
    if (endBtn) endBtn.hidden = !canManageRoom();
    renderVisibility();
    renderSongRequests();
    renderTheme();
    syncFairnessControls();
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
          <button type="button" class="listen-btn" data-copy-code ${roomCodeCopyEnabled ? "" : "hidden"}>${esc(ROOMCODE.copyLabel ?? "")}</button>
          <button type="button" class="listen-btn" data-leave>Leave</button>
          <button type="button" class="listen-btn" data-visibility aria-pressed="${Boolean(room.is_public)}" ${canManageRoom() && liveRoomsEnabled ? "" : "hidden"}>${esc(room.is_public ? (LIVE.makePrivateLabel ?? "") : (LIVE.makePublicLabel ?? ""))}</button>
          <button type="button" class="listen-btn" data-requests-approval aria-pressed="${Boolean(room.requests_approval)}" ${isHost() && songRequestsEnabled ? "" : "hidden"}>${esc(room.requests_approval ? (REQUESTS.hostOnLabel ?? "") : (REQUESTS.hostOffLabel ?? ""))}</button>
          <button type="button" class="listen-btn" data-end ${canManageRoom() ? "" : "hidden"}>End room</button>
        </div>
      </div>
      <div class="listen-room-main">
          <div data-now></div>
          <div class="listen-controls listen-playback" data-controls></div>
          <p class="listen-status" data-status role="status"></p>
          <section data-theme aria-label="${esc(THEME.title ?? "")}"></section>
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
          <section data-song-requests hidden>
            <h3 class="listen-section-title">${esc(REQUESTS.title ?? "")}</h3>
            <p class="listen-status" data-requests-hint hidden></p>
            <ul class="listen-queue" data-requests-list></ul>
          </section>
          <div class="listen-queue-head"><div class="listen-queue-heading"><h3 class="listen-section-title">Queue</h3><span class="listen-queue-total" data-queue-total></span></div><div class="listen-queue-head-actions">${queueExportEnabled ? `<button type="button" class="listen-btn" data-export-queue>${esc(QUEUEEXPORT.label ?? "")}</button>` : ""}${queueExportCopyEnabled ? `<button type="button" class="listen-btn" data-copy-queue>${esc(QUEUECOPY.label ?? "")}</button>` : ""}${queueShuffleEnabled ? `<button type="button" class="listen-btn" data-shuffle>${esc(QUEUESHUFFLE.label ?? "")}</button>` : ""}${queueShuffleEnabled && queuePlayNextEnabled ? `<button type="button" class="listen-btn" data-shuffle-next>${esc(QUEUESHUFFLE.nextLabel ?? "")}</button>` : ""}<button type="button" class="listen-btn" data-clear-queue>Clear</button></div></div>
          <p class="listen-queue-hint" data-queue-hint hidden></p>
          ${queueSearchEnabled ? `<form class="listen-form" data-queue-search>
            <input name="query" type="search" autocomplete="off" value="${esc(queueSearchQuery)}" placeholder="${esc(QUEUESEARCH.placeholder ?? "")}" aria-label="${esc(QUEUESEARCH.label ?? "")}">
            <button type="button" class="listen-btn" data-queue-search-clear ${queueSearchQuery ? "" : "hidden"}>${esc(QUEUESEARCH.clearLabel ?? "")}</button>
          </form>` : ""}
          <p class="listen-queue-duplicates" data-duplicate-warning role="status" hidden></p>
          <div class="listen-queue-duplicates" data-duplicate-merge hidden></div>
          <p class="listen-status" data-theme-queue-filter></p>
          <p class="listen-status" data-queue-notes-filter></p>
          <ul class="listen-queue" data-queue></ul>
          <section data-queue-fairness ${fairnessEnabled ? "" : "hidden"}>
            <div class="listen-queue-head"><h3 class="listen-section-title">${esc(FAIR.title ?? "")}</h3><button type="button" class="listen-btn" data-fairness-toggle aria-expanded="${fairnessOpen}">${esc(fairnessOpen ? (FAIR.hideLabel ?? "") : (FAIR.buttonLabel ?? ""))}</button></div>
            <div data-fairness-body ${fairnessOpen ? "" : "hidden"}></div>
          </section>
          <h3 class="listen-section-title" data-history-title>${esc(LISTENING.queue.historyTitle)}</h3>
          <ul class="listen-queue" data-history></ul>
          <section data-room-recap ${recapEnabled ? "" : "hidden"}>
            <div class="listen-queue-head"><h3 class="listen-section-title">${esc(RECAP.title ?? "")}</h3><button type="button" class="listen-btn" data-recap-toggle aria-expanded="${recapOpen}">${esc(recapOpen ? (RECAP.hideLabel ?? "") : (RECAP.buttonLabel ?? ""))}</button></div>
            <div data-recap-body ${recapOpen ? "" : "hidden"}></div>
          </section>
          ${historySearchEnabled && myHistoryEnabled ? `<h3 class="listen-section-title">${esc(HISTSEARCH.title ?? "")}</h3>
          <form class="listen-form" data-history-search>
            <input name="query" type="search" autocomplete="off" placeholder="${esc(HISTSEARCH.placeholder ?? "")}" aria-label="${esc(HISTSEARCH.title ?? "")}">
          </form>
          <p class="listen-status" data-history-search-status role="status">${esc(HISTSEARCH.hintText ?? "")}</p>
          <ul class="listen-queue" data-history-search-results></ul>` : ""}
          ${artistEnabled && myHistoryEnabled ? `<section data-artist aria-label="${esc(ARTIST.title ?? "")}"></section>` : ""}
          ${playlistsEnabled ? `<section data-playlists aria-label="${esc(PLAYLISTS.title ?? "")}"></section>` : ""}
          ${partiesEnabled ? `<section data-parties aria-label="${esc(PARTIES.title ?? "")}"></section>` : ""}
          ${clubsEnabled ? `<section data-clubs aria-label="${esc(CLUB.title ?? "")}"></section>` : ""}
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
    root.querySelector("[data-requests-approval]")?.addEventListener("click",
      () => void setRequestsApproval(!room.requests_approval));
    root.querySelector("[data-clear-queue]")?.addEventListener("click", () => void clearQueue());
    root.querySelector("[data-export-queue]")?.addEventListener("click", () => exportQueuePlaylist());
    root.querySelector("[data-copy-queue]")?.addEventListener("click", () => void copyQueuePlaylist());
    root.querySelector("[data-shuffle]")?.addEventListener("click", () => void shuffleQueue());
    root.querySelector("[data-shuffle-next]")?.addEventListener("click", () => void shuffleNextQueue());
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
    root.querySelector("[data-recap-toggle]")?.addEventListener("click", () => {
      if (!recapEnabled || !room) return;
      recapOpen = !recapOpen;
      syncRecapControls();
      if (recapOpen) void refreshRecap();
    });
    root.querySelector("[data-fairness-toggle]")?.addEventListener("click", () => {
      if (!fairnessEnabled || !room) return;
      fairnessOpen = !fairnessOpen;
      syncFairnessControls();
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
    root.querySelector("[data-queue-search]")?.addEventListener("submit", (e) => e.preventDefault());
    root.querySelector("[data-queue-search] input")?.addEventListener("input", (e) => {
      queueSearchQuery = e.target.value;
      const clear = root.querySelector("[data-queue-search-clear]");
      if (clear) clear.hidden = !queueSearchQuery.trim();
      renderQueue();
      // Count a settled search once, count-only (never the text).
      clearTimeout(queueSearchTimer);
      if (queueSearchQuery.trim()) {
        queueSearchTimer = setTimeout(() => {
          if (queueSearchEnabled && queueSearchQuery.trim()) {
            void supabase.rpc(RPCS.recordJamQueueSearch).then(() => {}, () => {});
          }
        }, QUEUESEARCH.debounceMs ?? 900);
      }
    });
    root.querySelector("[data-queue-search-clear]")?.addEventListener("click", () => {
      queueSearchQuery = "";
      const input = root.querySelector("[data-queue-search] input");
      if (input) { input.value = ""; input.focus(); }
      const clear = root.querySelector("[data-queue-search-clear]");
      if (clear) clear.hidden = true;
      renderQueue();
    });
    root.querySelector("[data-chat]")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (await sendMessage(new FormData(form).get("text").toString())) form.reset();
    });
    partiesSignature = null;
    renderVisibility(); renderRoomState(); renderTheme(true); renderQueue(); renderSongRequests(); renderMessages(); renderMembers(); renderHistory(); syncRecapControls(); syncFairnessControls(); renderArtist(); renderPlaylists(); renderParties(true); renderClubs(); if (playlistsEnabled) void refreshPlaylists(); if (partiesEnabled) void refreshParties(); if (clubsEnabled) void refreshClubs();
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
    renderTheme();
    if (!room.track_url) {
      controlsSignature = null; nowMetaSignature = null;
      destroyYouTubePlayer();
      now.innerHTML = `<div class="listen-player"><div class="listen-player-empty">${esc(LISTENING.emptyText)}</div></div>`;
      controls.innerHTML = "";
      updateSyncVisibility();
      return;
    }
    const nowNote = queueNotesEnabled && room.current_note
      ? `<span class="listen-queue-note">${esc(queueNoteLine(room.current_note, room.current_note_by_name))}</span>` : "";
    const nowMetaInner = `${trackMetaHtml(room)}${copyNowPlayingEnabled ? `<button type="button" class="listen-btn" data-copy-now>${esc(COPYNOW.buttonLabel ?? "")}</button>` : ""}${nowNote}`;
    const nowMeta = `<div class="listen-now">${nowMetaInner}</div>`;
    const nextNowMetaSignature = `${trackKey(room)}|${copyNowPlayingEnabled}|${queueNotesEnabled}|${room.current_note ?? ""}|${room.current_note_by_name ?? ""}`;
    if (!now.querySelector("#listenPlayer")) {
      now.innerHTML = `${nowMeta}<div class="listen-player-stage" data-player-stage><div class="listen-player" data-player-shell><div id="listenPlayer"></div></div></div>`;
      nowMetaSignature = nextNowMetaSignature;
    } else if (nowMetaSignature !== nextNowMetaSignature) {
      // Only replace meta (and its thumbnail) when the track
      // actually changed; heartbeat re-renders replacing the
      // <img> every time read as constant glitching.
      const meta = now.querySelector(".listen-now");
      if (meta) meta.innerHTML = nowMetaInner;
      nowMetaSignature = nextNowMetaSignature;
    }
    const copyNowBtn = now.querySelector("[data-copy-now]");
    if (copyNowBtn) copyNowBtn.onclick = async () => {
      if (!copyNowPlayingEnabled || !room?.track_url) return;
      try {
        await navigator.clipboard.writeText((COPYNOW.textTemplate ?? "")
          .replace("{title}", trackTitle(room))
          .replace("{subtitle}", trackSubtitle(room))
          .replace("{url}", room.track_url));
        copyNowBtn.textContent = COPYNOW.copiedLabel ?? "";
        void Promise.resolve(supabase.rpc(RPCS.recordJamCopyNowPlaying))
          .catch(() => {});
      } catch {
        copyNowBtn.textContent = COPYNOW.failedLabel ?? "";
      }
      setTimeout(() => {
        if (copyNowBtn.isConnected)
          copyNowBtn.textContent = COPYNOW.buttonLabel ?? "";
      }, COPYNOW.feedbackMs ?? 2500);
    };
    if (window.YT?.Player) createPlayer();
    else loadYouTubeApi();
    if (playerReady && player?.getVideoData?.().video_id !== room.video_id) loadVideo();
    const fadeKey = trackKey(room);
    if (lastFadeTrackKey && lastFadeTrackKey !== fadeKey
        && transitionEnabled && smoothChangeOn() && room.is_playing) {
      fadeInPendingFor = fadeKey;
      setPlayerVolume(TRANS.minVolume ?? 0);
    }
    lastFadeTrackKey = fadeKey;
    // Structural signature only. is_playing is deliberately NOT in
    // it: pause/play used to rebuild the whole controls DOM, and the
    // fresh seek input started at value 0 with an empty duration, so
    // the playbar flashed back to 0:00 for a second on every toggle.
    // Play/pause flips update the label/status in place instead.
    const nextControlsSignature = [room.code, room.track_url, room.provider,
      queue.length, skipVotes.length,
      skipVotes.some((v) => v.user_id === user.id), votesNeeded(), replayEnabled,
      sleepTimerEnabled, transitionEnabled, room.sleep_timer_ends_at, room.sleep_timer_set_by,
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
      ${transitionEnabled ? `<span class="listen-sleep"><span data-volume-label>${esc((TRANS_LABELS.volumeForSong ?? "").replace("{volume}", String(targetVolume())))}</span><input type="range" class="listen-volume-range" min="${TRANS.minVolume ?? 0}" max="${TRANS.maxVolume ?? 100}" value="${targetVolume()}" data-volume aria-label="${esc(TRANS_LABELS.volume ?? "")}"><button type="button" class="listen-plain" data-smooth aria-pressed="${smoothChangeOn()}">${esc(smoothChangeOn() ? TRANS_LABELS.smoothOn : TRANS_LABELS.smoothOff)}</button></span><span class="listen-transition-note">${esc(TRANS_LABELS.note ?? "")}</span>` : ""}
      <span class="listen-status listen-status-flush" data-playback-status>${esc(playbackStatusLabel())}</span>`;
    controls.querySelector("[data-toggle]")?.addEventListener("click", () => void togglePlay());
    controls.querySelector("[data-next]")?.addEventListener("click", () => void playNext());
    controls.querySelector("[data-replay]")?.addEventListener("click", (e) => void replayForEveryone(e.currentTarget));
    controls.querySelector("[data-sync]")?.addEventListener("click", (e) => void resyncRoom(e.currentTarget));
    controls.querySelector("[data-vote-skip]")?.addEventListener("click", () => void voteSkip());
    controls.querySelectorAll("[data-sleep]").forEach((btn) =>
      btn.addEventListener("click", () => void setSleepTimer(Number(btn.dataset.sleep) || null)));
    controls.querySelector("[data-volume]")?.addEventListener("input", (e) =>
      setUserVolume(e.target.value, false));
    controls.querySelector("[data-volume]")?.addEventListener("change", (e) =>
      setUserVolume(e.target.value, true));
    controls.querySelector("[data-smooth]")?.addEventListener("click", (e) => {
      const next = !smoothChangeOn();
      try { localStorage.setItem(STORAGE_KEYS.jamSmoothChange, String(next)); }
      catch { /* storage unavailable */ }
      e.currentTarget.textContent = next
        ? TRANS_LABELS.smoothOn : TRANS_LABELS.smoothOff;
      e.currentTarget.setAttribute("aria-pressed", String(next));
      if (!next) { stopFade(); fadeInPendingFor = null; applyTargetVolume(); }
    });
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
      updateTransition();
      updateQueueEta();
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
    // Same song, different upload: warn in plain text first and let
    // the person decide. Exact copies above stay blocked.
    if (action === "queue" && queueDuplicatesEnabled
        && !options.allowDuplicate) {
      const titleKey = duplicateTitleKey(parsed.title);
      const existing = titleKey ? queue.find((q) =>
        duplicateTitleKey(q.track_title) === titleKey) : null;
      const playing = titleKey && !options.allowCurrent && room?.track_url
        && duplicateTitleKey(room.track_title) === titleKey;
      if (existing || playing) {
        pendingDuplicate = {
          parsed, options,
          existingTitle: existing?.track_title ?? room.track_title ?? "",
          where: existing ? (QUEUEDUP.whereQueued ?? "")
            : (QUEUEDUP.wherePlaying ?? ""),
        };
        renderDuplicateLines();
        setStatus((QUEUEDUP.warningText ?? "")
          .replace("{title}", pendingDuplicate.existingTitle)
          .replace("{where}", pendingDuplicate.where));
        if (RPCS.recordJamQueueDuplicate)
          void supabase.rpc(RPCS.recordJamQueueDuplicate,
            { p_room_code: room.code, p_kind: "warning" })
            .then(() => {}, () => {});
        return false;
      }
    }
    // Approval mode (LISTENING.songRequests): members' Queue and
    // Play now become pending requests; host/co-host add directly.
    if (approvalOn() && !canManageRoom()) {
      const { data, error } = await withTimeout(supabase.rpc(
        RPCS.requestJamSong, {
          p_room_code: room.code, p_provider: parsed.provider ?? "youtube",
          p_video_id: parsed.videoId ?? null, p_track_url: parsed.url,
          p_track_title: parsed.title ?? null,
          p_track_subtitle: parsed.subtitle ?? null,
          p_track_thumbnail: parsed.thumbnail ?? null,
          p_duration: parsed.durationSeconds ?? null }));
      const ok = !error && (data?.status === "requested"
        || data?.status === "already");
      setStatus(error || !ok ? (REQUESTS.failedText ?? "")
        : data.status === "already" ? (REQUESTS.alreadyText ?? "")
        : (REQUESTS.sentText ?? ""));
      if (ok) { void refreshSongRequests(); void touchActivity(); }
      return ok;
    }
    if (action === "play") {
      await clearSkipVotes();
      const played = await setState({ provider: parsed.provider, video_id: parsed.videoId,
        current_contributor_name: identityHandle,
        current_note: null, current_note_by_name: null,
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
  // Theme session (LISTENING.themeSession): upcoming order is
  // Play next first, then vote tier (most votes first), then
  // fits-theme first only within the same vote tier when
  // Theme order is on, then queue order. Theme order never
  // overrides Play next or a higher vote tier.
  function themeOrderedQueue(items, voteCounts, fitsIds,
      designatedId, votingOn, themeOrderOn) {
    return [...(items ?? [])]
      .map((item, index) => ({ item, index }))
      .sort((a, b) =>
        ((b.item.id === designatedId) - (a.item.id === designatedId))
        || ((votingOn ? (voteCounts.get(b.item.id) ?? 0) : 0)
          - (votingOn ? (voteCounts.get(a.item.id) ?? 0) : 0))
        || (themeOrderOn
          ? (fitsIds.has(b.item.id) - fitsIds.has(a.item.id)) : 0)
        || (a.index - b.index))
      .map((row) => row.item);
  }
  const themeActive = () => Boolean(themeEnabled && room?.theme_text);
  const themeOrderActive = () => Boolean(themeActive()
    && room?.theme_order);
  const themeFitsIds = () => {
    const fits = new Map(), not = new Map();
    for (const tag of themeTags) {
      const map = tag.fits ? fits : not;
      map.set(tag.queue_id, (map.get(tag.queue_id) ?? 0) + 1);
    }
    return new Set([...fits.keys()].filter((id) =>
      (fits.get(id) ?? 0) > (not.get(id) ?? 0)));
  };
  // Pure theme queue filter (unit-tested by extraction):
  // All, majority-fits songs, or songs with no theme tag
  // yet. Display only; order is preserved as given.
  function filterQueueByTheme(items, fitsIds, taggedIds, filter) {
    if (!filter || filter === "all") return items ?? [];
    if (filter === "fits") {
      return (items ?? []).filter((item) => fitsIds.has(item.id));
    }
    if (filter === "untagged") {
      return (items ?? []).filter((item) => !taggedIds.has(item.id));
    }
    return items ?? [];
  }
  // Pure queue notes filter (v615 SMALL, unit-tested
  // by extraction): All, songs with a note, or songs
  // without one. Display only; order preserved.
  function filterQueueByNotes(items, filter) {
    if (!filter || filter === "all") return items ?? [];
    if (filter === "with") {
      return (items ?? []).filter((item) =>
        String(item.note ?? "").trim());
    }
    if (filter === "without") {
      return (items ?? []).filter((item) =>
        !String(item.note ?? "").trim());
    }
    return items ?? [];
  }
  function upcomingQueue() {
    const voteCounts = new Map();
    for (const vote of queueVotes)
      voteCounts.set(vote.queue_id,
        (voteCounts.get(vote.queue_id) ?? 0) + 1);
    return themeOrderedQueue(queue, voteCounts, themeFitsIds(),
      designatedNextItem()?.id ?? null, queueVotingEnabled,
      themeOrderActive());
  }
  function nextQueueItem() {
    return upcomingQueue()[0] ?? null;
  }
  async function refreshThemeTags() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(
      supabase.from(TABLES.listeningQueueThemeTags)
        .select("*").eq("room_code", code));
    if (error || !data || room?.code !== code) return;
    themeTags = data;
    renderTheme(); renderQueue();
  }
  async function themeAction(rpc, args, doneText, failedText) {
    if (!room || themeBusy) return;
    themeBusy = true; renderTheme(true);
    const { data, error } = await withTimeout(
      supabase.rpc(rpc, args));
    themeBusy = false;
    if (error || data?.ok === false) {
      setStatus(String(error?.message || "").includes("turned off")
        ? (THEME.offText ?? "") : failedText);
      renderTheme(true); return;
    }
    if (data && "theme_text" in data && room) {
      room = { ...room, theme_text: data.theme_text,
        theme_preset: data.theme_preset ?? null,
        theme_order: Boolean(data.theme_order),
        theme_set_by_name: data.theme_set_by_name ?? null };
    }
    setStatus(doneText);
    void touchActivity();
    renderTheme(true); renderQueue();
    void refreshThemeTags();
  }
  async function tagQueueTheme(queueId, fits) {
    if (!room || !themeActive()) return;
    const mine = themeTags.find((tag) =>
      tag.queue_id === queueId && tag.user_id === user.id);
    const next = mine && mine.fits === fits ? null : fits;
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.tagJamQueueTheme,
      { p_queue_id: queueId, p_fits: next }));
    if (error || data?.ok === false) {
      setStatus(String(error?.message || "").includes("turned off")
        ? (THEME.offText ?? "") : (THEME.tagFailedText ?? ""));
    } else void touchActivity();
    await refreshThemeTags();
  }
  // Pure next-theme vote tally (unit-tested by
  // extraction): most votes wins; a tie goes to the
  // earliest suggested option, then option id so the
  // choice is stable. No votes means no winner.
  function themeVoteWinner(options) {
    const ranked = [...(options ?? [])]
      .filter((option) => (option.count ?? 0) > 0)
      .sort((a, b) => (b.count - a.count)
        || String(a.createdAt ?? "")
          .localeCompare(String(b.createdAt ?? ""))
        || String(a.id).localeCompare(String(b.id)));
    return ranked[0] ?? null;
  }
  // Pure vote option search (unit-tested by extraction):
  // plain filter by theme label or suggested-by
  // @username; display only, voting unchanged.
  function themeVoteOptionsMatching(options, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return [...(options ?? [])];
    return (options ?? []).filter((option) =>
      [option.label, option.suggestedBy]
        .some((value) => String(value ?? "").toLowerCase()
          .replace(/^@+/, "").includes(key)));
  }
  async function refreshThemeVote() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.jamThemeVoteState, { p_room_code: code }));
    if (error || !data?.ok || room?.code !== code) return;
    themeVote = data.vote ?? null;
    renderTheme();
  }
  async function themeVoteAction(rpc, args, doneText,
      failedText) {
    if (!room || themeVoteBusy) return false;
    themeVoteBusy = true; renderTheme(true);
    const { data, error } = await withTimeout(
      supabase.rpc(rpc, args));
    themeVoteBusy = false;
    if (error || data?.ok === false) {
      setStatus(String(error?.message || "")
        .includes("turned off")
        ? (THEMEVOTE.offText ?? "") : failedText);
      renderTheme(true); return false;
    }
    if (data && "vote" in data) themeVote = data.vote ?? null;
    if (data && "theme_text" in data && room) {
      room = { ...room, theme_text: data.theme_text,
        theme_preset: data.theme_preset ?? null,
        theme_order: Boolean(data.theme_order),
        theme_set_by_name: data.theme_set_by_name ?? null };
      void refreshThemeTags();
    }
    setStatus(doneText);
    void touchActivity();
    renderTheme(true); renderQueue();
    return true;
  }
  function renderTheme(force = false) {
    const el = root.querySelector("[data-theme]");
    if (!el || !room) return;
    const manage = canManageRoom();
    const fitsCount = themeFitsIds().size;
    const signature = [themeEnabled, room.theme_text ?? "",
      room.theme_order ? 1 : 0, room.theme_set_by_name ?? "",
      manage ? 1 : 0, themeBusy ? 1 : 0, fitsCount,
      themeVoteEnabled ? 1 : 0, themeVoteBusy ? 1 : 0,
      themeVoteSearchEnabled ? 1 : 0, themeVoteSearchQuery,
      JSON.stringify(themeVote ?? null)].join("|");
    if (!force && signature === themeSignature) return;
    themeSignature = signature;
    if (!themeEnabled) { el.innerHTML = ""; return; }
    const fill = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`,
        String(value ?? "")), text ?? "");
    const controls = manage ? `
      <span class="listen-queue-actions">
        ${(THEME.presets ?? []).map(([id, label]) =>
          `<button type="button" class="listen-btn" data-theme-preset="${esc(id)}" ${themeBusy ? "disabled" : ""}>${esc(label)}</button>`).join("")}
      </span>
      <form class="listen-form" data-theme-custom>
        <input name="theme" type="text" autocomplete="off" maxlength="${THEME.maxCustomLength ?? 60}" value="${esc(themeDraft)}" placeholder="${esc(THEME.customPlaceholder ?? "")}" aria-label="${esc(THEME.customLabel ?? "")}">
        <button class="listen-btn" type="submit" ${themeBusy ? "disabled" : ""}>${esc(room.theme_text ? (THEME.changeLabel ?? "") : (THEME.setLabel ?? ""))}</button>
      </form>
      ${room.theme_text ? `<span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-theme-order aria-pressed="${Boolean(room.theme_order)}" ${themeBusy ? "disabled" : ""}>${esc(THEME.orderLabel ?? "")}</button>
        <button type="button" class="listen-btn" data-theme-clear ${themeBusy ? "disabled" : ""}>${esc(THEME.clearLabel ?? "")}</button>
      </span>` : ""}` : "";
    const votePanel = themeVoteEnabled ? (() => {
      const vote = themeVote;
      const openButton = manage
        ? `<span class="listen-queue-actions"><button type="button" class="listen-btn" data-theme-vote-open ${themeVoteBusy ? "disabled" : ""}>${esc(themeVoteBusy ? (THEMEVOTE.openingLabel ?? "") : (THEMEVOTE.openLabel ?? ""))}</button></span>` : "";
      if (!vote || vote.status !== "open") {
        const line = vote?.winnerLabel
          ? fill(THEMEVOTE.closedLine,
            { theme: vote.winnerLabel })
          : vote ? (THEMEVOTE.closedNoWinnerLine ?? "")
          : (THEMEVOTE.noVoteLine ?? "");
        return `<h3 class="listen-section-title">${esc(THEMEVOTE.title ?? "")}</h3>
          <p class="listen-status">${esc(line)}</p>${openButton}`;
      }
      const options = [...(vote.options ?? [])]
        .sort((a, b) => String(a.createdAt ?? "")
          .localeCompare(String(b.createdAt ?? ""))
          || String(a.id).localeCompare(String(b.id)));
      const winner = themeVoteWinner(options);
      const visibleOptions = themeVoteSearchEnabled
        ? themeVoteOptionsMatching(options, themeVoteSearchQuery)
        : options;
      return `<h3 class="listen-section-title">${esc(THEMEVOTE.title ?? "")}</h3>
        <p class="listen-status">${esc(THEMEVOTE.openLine ?? "")}${vote.openedBy ? ` ${esc(fill(THEMEVOTE.openedByLine, { username: safeLabel(vote.openedBy) }))}.` : ""}</p>
        ${themeVoteSearchEnabled && options.length ? `<form class="listen-form" data-theme-vote-search>
          <input name="query" type="search" autocomplete="off" maxlength="${THEMEVOTESEARCH.maxLength ?? 80}" value="${esc(themeVoteSearchQuery)}" placeholder="${esc(THEMEVOTESEARCH.placeholder ?? "")}" aria-label="${esc(THEMEVOTESEARCH.label ?? "")}">
          <button type="button" class="listen-btn" data-theme-vote-search-clear ${themeVoteSearchQuery ? "" : "hidden"}>${esc(THEMEVOTESEARCH.clearLabel ?? "")}</button>
        </form>` : ""}
        ${visibleOptions.length ? `<ul class="listen-queue">${visibleOptions.map((option) => `
          <li><span class="listen-queue-main">${esc(fill(THEMEVOTE.optionLine, { theme: option.label ?? "", count: option.count ?? 0 }))}${option.suggestedBy ? ` \u00b7 ${esc(fill(THEMEVOTE.suggestedByLine, { username: safeLabel(option.suggestedBy) }))}` : ""}${vote.myOptionId === option.id ? ` \u00b7 ${esc(THEMEVOTE.yourVoteLabel ?? "")}` : ""}${winner?.id === option.id ? " \u2713" : ""}</span>
          <span class="listen-queue-actions"><button type="button" class="listen-btn" data-theme-vote-cast="${esc(option.id)}" aria-pressed="${vote.myOptionId === option.id}" ${themeVoteBusy ? "disabled" : ""}>${esc(THEMEVOTE.voteLabel ?? "")}</button></span></li>`).join("")}</ul>`
          : `<p class="listen-status">${esc(options.length && themeVoteSearchQuery.trim() ? (THEMEVOTESEARCH.empty ?? "") : (THEMEVOTE.emptyLine ?? ""))}</p>`}
        <form class="listen-form" data-theme-vote-suggest>
          <input name="theme" type="text" autocomplete="off" maxlength="${THEME.maxCustomLength ?? 60}" value="${esc(themeVoteDraft)}" placeholder="${esc(THEMEVOTE.suggestPlaceholder ?? "")}" aria-label="${esc(THEMEVOTE.suggestLabel ?? "")}">
          <button class="listen-btn" type="submit" ${themeVoteBusy ? "disabled" : ""}>${esc(THEMEVOTE.suggestButton ?? "")}</button>
        </form>
        ${manage ? `<span class="listen-queue-actions">
          <button type="button" class="listen-btn" data-theme-vote-close ${themeVoteBusy ? "disabled" : ""}>${esc(THEMEVOTE.closeApplyLabel ?? "")}</button>
          <button type="button" class="listen-btn" data-theme-vote-cancel ${themeVoteBusy ? "disabled" : ""}>${esc(THEMEVOTE.cancelLabel ?? "")}</button>
        </span>` : ""}`;
    })() : "";
    el.innerHTML = `
      <h3 class="listen-section-title">${esc(THEME.title ?? "")}</h3>
      <p class="listen-status">${room.theme_text
        ? `${esc(fill(THEME.line, { theme: room.theme_text }))}${room.theme_set_by_name ? ` \u00b7 ${esc(fill(THEME.setByLine, { username: safeLabel(room.theme_set_by_name) }))}` : ""} \u00b7 ${esc(fill(THEME.fitsLine, { count: fitsCount }))}`
        : esc(THEME.noThemeLine ?? "")}</p>
      ${room.theme_text && room.theme_order
        ? `<p class="listen-status">${esc(THEME.orderOnLine ?? "")}</p>` : ""}
      ${room.theme_text
        ? `<p class="listen-status">${esc(THEME.memberHint ?? "")}</p>` : ""}
      ${controls}
      ${votePanel}`;
    el.querySelectorAll("[data-theme-preset]").forEach((btn) =>
      btn.addEventListener("click", () => void themeAction(
        RPCS.setJamTheme,
        { p_room_code: room.code, p_preset: btn.dataset.themePreset,
          p_text: null },
        THEME.setDoneText ?? "", THEME.setFailedText ?? "")));
    const form = el.querySelector("[data-theme-custom]");
    form?.querySelector("input")?.addEventListener("input",
      (event) => { themeDraft = event.target.value; });
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = themeDraft.trim();
      if (!text) return;
      void themeAction(RPCS.setJamTheme,
        { p_room_code: room.code, p_preset: null, p_text: text },
        THEME.setDoneText ?? "", THEME.setFailedText ?? "")
        .then(() => { themeDraft = ""; });
    });
    el.querySelector("[data-theme-order]")?.addEventListener(
      "click", () => void themeAction(RPCS.setJamThemeOrder,
        { p_room_code: room.code, p_on: !room.theme_order },
        room.theme_order ? (THEME.orderOffText ?? "")
          : (THEME.orderOnText ?? ""),
        THEME.orderFailedText ?? ""));
    el.querySelector("[data-theme-clear]")?.addEventListener(
      "click", () => void themeAction(RPCS.clearJamTheme,
        { p_room_code: room.code },
        THEME.clearedText ?? "", THEME.clearFailedText ?? ""));
    el.querySelector("[data-theme-vote-open]")
      ?.addEventListener("click", () => void themeVoteAction(
        RPCS.openJamThemeVote, { p_room_code: room.code },
        THEMEVOTE.openedText ?? "",
        THEMEVOTE.openFailedText ?? ""));
    el.querySelectorAll("[data-theme-vote-cast]")
      .forEach((btn) => btn.addEventListener("click",
        () => void themeVoteAction(RPCS.castJamThemeVote,
          { p_room_code: room.code,
            p_option: btn.dataset.themeVoteCast },
          THEMEVOTE.votedText ?? "",
          THEMEVOTE.voteFailedText ?? "")));
    const voteSearchForm = el.querySelector(
      "[data-theme-vote-search]");
    voteSearchForm?.addEventListener("submit", (event) => {
      event.preventDefault();
    });
    voteSearchForm?.querySelector("input")
      ?.addEventListener("input", (event) => {
        themeVoteSearchQuery = event.target.value;
        const start = event.target.selectionStart;
        renderTheme(true);
        const input = el.querySelector(
          "[data-theme-vote-search] input");
        if (input) {
          input.focus();
          try { input.setSelectionRange(start, start); }
          catch { /* search inputs may reject ranges */ }
        }
        // Count a settled search once, count-only (never
        // the query, theme or room).
        clearTimeout(themeVoteSearchTimer);
        if (themeVoteSearchQuery.trim()) {
          themeVoteSearchTimer = setTimeout(() => {
            if (themeVoteSearchEnabled && themeVoteEnabled
                && themeVoteSearchQuery.trim()) {
              void supabase.rpc(
                RPCS.recordJamThemeVoteOptionSearch)
                .then(() => {}, () => {});
            }
          }, THEMEVOTESEARCH.debounceMs ?? 900);
        }
      });
    el.querySelector("[data-theme-vote-search-clear]")
      ?.addEventListener("click", () => {
        themeVoteSearchQuery = "";
        renderTheme(true);
        el.querySelector("[data-theme-vote-search] input")
          ?.focus();
      });
    const suggestForm = el.querySelector(
      "[data-theme-vote-suggest]");
    suggestForm?.querySelector("input")
      ?.addEventListener("input", (event) => {
        themeVoteDraft = event.target.value;
      });
    suggestForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = themeVoteDraft.trim();
      if (!text) return;
      void themeVoteAction(
        RPCS.suggestJamThemeVoteOption,
        { p_room_code: room.code, p_preset: null,
          p_text: text },
        THEMEVOTE.suggestedText ?? "",
        THEMEVOTE.suggestFailedText ?? "")
        .then((ok) => { if (ok) themeVoteDraft = ""; });
    });
    el.querySelector("[data-theme-vote-close]")
      ?.addEventListener("click",
        () => void themeVoteAction(RPCS.closeJamThemeVote,
          { p_room_code: room.code, p_apply: true },
          THEMEVOTE.appliedText ?? "",
          THEMEVOTE.closeFailedText ?? ""));
    el.querySelector("[data-theme-vote-cancel]")
      ?.addEventListener("click",
        () => void themeVoteAction(RPCS.closeJamThemeVote,
          { p_room_code: room.code, p_apply: false },
          THEMEVOTE.cancelledText ?? "",
          THEMEVOTE.closeFailedText ?? ""));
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
      current_contributor_name: safeLabel(item.added_by_name),
      current_note: queueNotesEnabled ? (item.note ?? null) : null,
      current_note_by_name: queueNotesEnabled
        ? (item.note_by_name ?? null) : null,
      track_url: item.track_url, track_title: item.track_title ?? null,
      track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
      track_duration_seconds: item.duration_seconds ?? null,
      is_playing: true, position_seconds: 0 });
    void refreshQueue();
  }

  // Shuffle + Shuffle next (LISTENING.queueShuffle): plain text,
  // host and members alike. Shuffle reorders the whole queue at
  // random; Shuffle next picks one queued song at random to play
  // next, ahead of votes. Only counts are recorded.
  async function shuffleQueue() {
    if (!queueShuffleEnabled) { setStatus(QUEUESHUFFLE.offText ?? ""); return; }
    if (queue.length < 2) { setStatus(QUEUESHUFFLE.tooFewText ?? ""); return; }
    const shuffled = [...queue];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const base = Date.now();
    const results = await Promise.all(shuffled.map((item, i) =>
      supabase.from(TABLES.listeningQueue)
        .update({ sort_order: base + i * LISTENING.queue.sortStep })
        .eq("id", item.id)));
    if (results.some((r) => r.error)) {
      setStatus(QUEUESHUFFLE.failedText ?? "");
    } else {
      setStatus(QUEUESHUFFLE.doneText ?? "");
      void supabase.rpc(RPCS.recordJamQueueShuffle).then(() => {}, () => {});
      void touchActivity();
    }
    void refreshQueue();
  }

  async function shuffleNextQueue() {
    if (!room) return;
    if (!queueShuffleEnabled || !queuePlayNextEnabled) {
      setStatus(QUEUESHUFFLE.offText ?? "");
      return;
    }
    if (queue.length < 2) { setStatus(QUEUESHUFFLE.tooFewText ?? ""); return; }
    const { data, error } = await supabase.rpc(
      RPCS.shuffleJamQueueNext, { p_room_code: room.code });
    if (error || data?.status !== "picked") {
      setStatus(data?.status === "disabled" ? (QUEUESHUFFLE.offText ?? "")
        : data?.status === "too_few" ? (QUEUESHUFFLE.tooFewText ?? "")
        : (QUEUESHUFFLE.nextFailedText ?? ""));
      return;
    }
    setStatus(QUEUESHUFFLE.nextDoneText ?? "");
    void touchActivity();
    void refreshQueue();
  }

  // Refreshers capture the room code and keep the previous data on
  // error/timeout: wiping to [] on a slow fetch emptied the queue
  // (Next/ENDED then stopped instead of advancing), dropped every
  // member chip, shrank the vote-skip denominator and made the host
  // look gone, triggering spurious host-transfer attempts. A late
  // response for a room already left must not repopulate state.
  // Song requests (LISTENING.songRequests): host toggle, pending
  // list (managers see all, members their own), approve/reject by
  // host/co-host, cancel by the requester. Plain text rows.
  async function setRequestsApproval(on) {
    if (!room || !isHost() || requestsApprovalBusy) return;
    requestsApprovalBusy = true; renderSongRequests();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.setJamRequestsApproval, { p_room_code: room.code, p_on: on }));
    requestsApprovalBusy = false;
    if (error || data?.status !== "set") {
      setStatus(REQUESTS.failedText ?? ""); renderSongRequests(); return;
    }
    room.requests_approval = Boolean(data.on);
    setStatus(room.requests_approval
      ? (REQUESTS.onText ?? "") : (REQUESTS.offText ?? ""));
    renderSongRequests();
    void refreshSongRequests();
    void touchActivity();
  }

  async function refreshSongRequests() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.jamSongRequestsList, { p_room_code: code }));
    if (error || !data || room?.code !== code) return;
    songRequests = data.requests ?? [];
    renderSongRequests();
  }

  async function decideSongRequest(id, approve) {
    if (!room || requestBusyId) return;
    requestBusyId = id; renderSongRequests();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.decideJamSongRequest, { p_id: id, p_approve: approve }));
    requestBusyId = null;
    const ok = !error && (data?.status === "approved"
      || data?.status === "rejected");
    setStatus(ok
      ? (data.status === "approved"
        ? (REQUESTS.approvedText ?? "") : (REQUESTS.rejectedText ?? ""))
      : (REQUESTS.failedText ?? ""));
    if (ok) void touchActivity();
    await refreshSongRequests();
    if (ok && approve) void refreshQueue();
  }

  async function cancelSongRequest(id) {
    if (!room || requestBusyId) return;
    requestBusyId = id; renderSongRequests();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.cancelJamSongRequest, { p_id: id }));
    requestBusyId = null;
    setStatus(!error && data?.status === "cancelled"
      ? (REQUESTS.cancelledText ?? "") : (REQUESTS.failedText ?? ""));
    await refreshSongRequests();
  }

  function renderSongRequests() {
    const toggle = root.querySelector("[data-requests-approval]");
    if (toggle && room) {
      toggle.hidden = !(isHost() && songRequestsEnabled);
      toggle.disabled = requestsApprovalBusy;
      toggle.setAttribute("aria-pressed", String(Boolean(room.requests_approval)));
      toggle.textContent = room.requests_approval
        ? (REQUESTS.hostOnLabel ?? "") : (REQUESTS.hostOffLabel ?? "");
    }
    const section = root.querySelector("[data-song-requests]");
    if (!section || !room) return;
    const show = approvalOn() || songRequests.length > 0;
    section.hidden = !show;
    if (!show) return;
    const hint = section.querySelector("[data-requests-hint]");
    if (hint) {
      hint.hidden = !(approvalOn() && !canManageRoom());
      hint.textContent = REQUESTS.memberHint ?? "";
    }
    const list = section.querySelector("[data-requests-list]");
    if (!list) return;
    const manager = canManageRoom();
    list.innerHTML = songRequests.map((item) => {
      const busy = requestBusyId === item.id;
      const actions = manager
        ? `<button type="button" class="listen-btn" data-request-approve="${esc(item.id)}" ${busy ? "disabled" : ""}>${esc(busy ? (REQUESTS.busyLabel ?? "") : (REQUESTS.approveLabel ?? ""))}</button>
        <button type="button" class="listen-btn" data-request-reject="${esc(item.id)}" ${busy ? "disabled" : ""}>${esc(REQUESTS.rejectLabel ?? "")}</button>`
        : item.requestedBy === user.id
          ? `<button type="button" class="listen-btn" data-request-cancel="${esc(item.id)}" ${busy ? "disabled" : ""}>${esc(busy ? (REQUESTS.busyLabel ?? "") : (REQUESTS.cancelLabel ?? ""))}</button>`
          : "";
      const meta = `${item.durationSeconds ? ` \u00b7 ${fmt(item.durationSeconds)}` : ""} \u00b7 ${esc((REQUESTS.requestedBy ?? "").replace("{username}", safeLabel(item.requestedByName)))}`;
      return `<li><span class="listen-queue-main">${trackMetaHtml({
        track_title: item.trackTitle, track_subtitle: item.trackSubtitle,
        track_thumbnail: item.trackThumbnail, track_url: item.trackUrl,
        video_id: item.videoId,
      }, meta)}</span><span class="listen-queue-actions">${actions}</span></li>`;
    }).join("") || `<li><span>${esc(REQUESTS.emptyText ?? "")}</span></li>`;
    list.querySelectorAll("[data-request-approve]").forEach((btn) =>
      btn.addEventListener("click",
        () => void decideSongRequest(btn.dataset.requestApprove, true)));
    list.querySelectorAll("[data-request-reject]").forEach((btn) =>
      btn.addEventListener("click",
        () => void decideSongRequest(btn.dataset.requestReject, false)));
    list.querySelectorAll("[data-request-cancel]").forEach((btn) =>
      btn.addEventListener("click",
        () => void cancelSongRequest(btn.dataset.requestCancel)));
  }

  async function refreshQueue() {
    if (!room) return;
    const code = room.code;
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", code).order("sort_order").order("created_at"));
    if (error || !data || room?.code !== code) return;
    queue = data; renderQueue();
    if (setlistOpen) renderPlaylists();
  }

  // Duplicate check (LISTENING.queue.duplicates): normalised title
  // so official-video / audio / lyrics uploads of one song match.
  // Mirrored in SQL merge_jam_queue_duplicates; change both together.
  function normalizedTrackTitle(title) {
    const strip = new Set(QUEUEDUP.stripWords ?? []);
    return String(title ?? "").toLowerCase()
      .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
      .replace(/\b(feat|ft)\b.*$/, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ").filter((word) => word && !strip.has(word)).join(" ");
  }
  const duplicateTitleKey = (title) => {
    const key = normalizedTrackTitle(title);
    return key.length >= (QUEUEDUP.minNormalizedLength ?? 4) ? key : "";
  };
  // Duplicate groups: copies are linked when their normalised
  // titles match, and (cleaner only) when the exact same song is
  // queued twice. Linked copies form one group even through a
  // chain (official video = audio upload = lyrics upload).
  function duplicateGroups(includeExact = false) {
    const parent = queue.map((_, index) => index);
    const find = (index) => parent[index] === index
      ? index : (parent[index] = find(parent[index]));
    const link = (a, b) => { parent[find(a)] = find(b); };
    const seen = new Map();
    queue.forEach((item, index) => {
      const keys = [];
      const titleKey = duplicateTitleKey(item.track_title);
      if (titleKey) keys.push(`title:${titleKey}`);
      if (includeExact && item.video_id) keys.push(`video:${item.video_id}`);
      if (includeExact && item.track_url) keys.push(`url:${item.track_url}`);
      for (const key of keys) {
        if (seen.has(key)) link(index, seen.get(key));
        else seen.set(key, index);
      }
    });
    const groups = new Map();
    queue.forEach((item, index) => {
      const rootIndex = find(index);
      if (!groups.has(rootIndex)) groups.set(rootIndex, []);
      groups.get(rootIndex).push(item);
    });
    return [...groups.values()].filter((group) => group.length > 1);
  }
  const duplicateVoteCount = (item) =>
    queueVotes.filter((vote) => vote.queue_id === item.id).length;
  // Recommended keeper: the Play next copy, else the most votes,
  // else the earliest in the queue (group is in queue order).
  function recommendedKeeper(group) {
    return group.find((item) => item.play_next_at)
      ?? [...group].sort((a, b) =>
        duplicateVoteCount(b) - duplicateVoteCount(a))[0];
  }
  function chosenKeeper(group) {
    const chosenId = duplicateKeeperChoices.get(group[0].id);
    return group.find((item) => item.id === chosenId)
      ?? recommendedKeeper(group);
  }
  function renderDuplicateLines() {
    const warnEl = root.querySelector("[data-duplicate-warning]");
    if (warnEl) {
      if (!queueDuplicatesEnabled || !pendingDuplicate) {
        warnEl.hidden = true; warnEl.replaceChildren();
      } else {
        warnEl.hidden = false;
        warnEl.textContent = `${(QUEUEDUP.warningText ?? "")
          .replace("{title}", pendingDuplicate.existingTitle)
          .replace("{where}", pendingDuplicate.where)} `;
        const addBtn = document.createElement("button");
        addBtn.type = "button"; addBtn.className = "listen-btn";
        addBtn.textContent = QUEUEDUP.addAnywayLabel ?? "";
        addBtn.addEventListener("click", async () => {
          const pending = pendingDuplicate;
          pendingDuplicate = null; renderDuplicateLines();
          if (!pending) return;
          const ok = await addParsedTrack(pending.parsed, "queue",
            { ...pending.options, allowDuplicate: true });
          if (ok && RPCS.recordJamQueueDuplicate)
            void supabase.rpc(RPCS.recordJamQueueDuplicate,
              { p_room_code: room.code, p_kind: "added_anyway" })
              .then(() => {}, () => {});
        });
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button"; cancelBtn.className = "listen-btn";
        cancelBtn.textContent = QUEUEDUP.cancelLabel ?? "";
        cancelBtn.addEventListener("click", () => {
          pendingDuplicate = null; renderDuplicateLines();
          setStatus(QUEUEDUP.cancelledText ?? "");
        });
        warnEl.append(addBtn, " ", cancelBtn);
      }
    }
    const mergeEl = root.querySelector("[data-duplicate-merge]");
    if (mergeEl) {
      const cleanerOn = queueDuplicatesEnabled
        && queueDuplicateCleanerEnabled;
      const groups = queueDuplicatesEnabled
        ? duplicateGroups(cleanerOn) : [];
      const extra = groups.reduce(
        (sum, group) => sum + group.length - 1, 0);
      if (!extra) {
        mergeEl.hidden = true; mergeEl.replaceChildren();
        duplicateCleanerOpen = false;
      } else if (!cleanerOn) {
        mergeEl.hidden = false;
        mergeEl.textContent = `${(QUEUEDUP.mergeText ?? "")
          .replace("{count}", String(extra))
          .replace("{songs}", extra === 1
            ? (QUEUEDUP.songSingular ?? "") : (QUEUEDUP.songPlural ?? ""))} `;
        const mergeBtn = document.createElement("button");
        mergeBtn.type = "button"; mergeBtn.className = "listen-btn";
        mergeBtn.disabled = mergeDuplicatesBusy;
        mergeBtn.textContent = mergeDuplicatesBusy
          ? (QUEUEDUP.mergingLabel ?? "") : (QUEUEDUP.mergeLabel ?? "");
        mergeBtn.addEventListener("click", () => void mergeDuplicates());
        mergeEl.append(mergeBtn);
      } else {
        renderDuplicateCleaner(mergeEl, groups, extra);
      }
    }
  }
  // Duplicate cleaner (QUEUEDUP.cleaner): review each duplicate
  // group, choose which copy stays, merge one group or all. The
  // server moves votes and any Play next onto the keeper and
  // gives it the group's earliest spot.
  function renderDuplicateCleaner(mergeEl, groups, extra) {
    const fillCleaner = (text, values) => Object.entries(values)
      .reduce((out, [key, value]) =>
        out.replaceAll(`{${key}}`, String(value)), text ?? "");
    mergeEl.hidden = false;
    mergeEl.replaceChildren();
    const summary = document.createElement("p");
    summary.textContent = `${fillCleaner(QUEUEDUPCLEAN.summaryLine, {
      groups: groups.length,
      groupWord: groups.length === 1
        ? (QUEUEDUPCLEAN.groupSingular ?? "")
        : (QUEUEDUPCLEAN.groupPlural ?? ""),
      copies: extra,
      copyWord: extra === 1
        ? (QUEUEDUPCLEAN.copySingular ?? "")
        : (QUEUEDUPCLEAN.copyPlural ?? ""),
    })} `;
    const reviewBtn = document.createElement("button");
    reviewBtn.type = "button"; reviewBtn.className = "listen-btn";
    reviewBtn.setAttribute("aria-expanded", String(duplicateCleanerOpen));
    reviewBtn.textContent = duplicateCleanerOpen
      ? (QUEUEDUPCLEAN.hideLabel ?? "") : (QUEUEDUPCLEAN.reviewLabel ?? "");
    reviewBtn.addEventListener("click", () => {
      duplicateCleanerOpen = !duplicateCleanerOpen;
      renderDuplicateLines();
    });
    const mergeAllBtn = document.createElement("button");
    mergeAllBtn.type = "button"; mergeAllBtn.className = "listen-btn";
    mergeAllBtn.disabled = mergeDuplicatesBusy;
    mergeAllBtn.textContent = mergeDuplicatesBusy
      ? (QUEUEDUPCLEAN.mergingLabel ?? "")
      : (QUEUEDUPCLEAN.mergeAllLabel ?? "");
    mergeAllBtn.addEventListener("click",
      () => void cleanDuplicates(groups));
    summary.append(reviewBtn, " ", mergeAllBtn);
    if (queueDuplicateCleanerCopyEnabled) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button"; copyBtn.className = "listen-btn";
      copyBtn.textContent = QUEUEDUPCLEANCPY.label ?? "";
      copyBtn.addEventListener("click",
        () => void copyDuplicateCleanerReport(groups, extra));
      summary.append(" ", copyBtn);
    }
    mergeEl.append(summary);
    if (!duplicateCleanerOpen) return;
    const panel = document.createElement("div");
    panel.className = "listen-duplicate-cleaner";
    const heading = document.createElement("p");
    heading.className = "listen-duplicate-cleaner-title";
    heading.textContent = QUEUEDUPCLEAN.title ?? "";
    const hint = document.createElement("p");
    hint.textContent = QUEUEDUPCLEAN.hint ?? "";
    panel.append(heading, hint);
    for (const group of groups) {
      const keeper = chosenKeeper(group);
      const recommended = recommendedKeeper(group);
      const voters = new Set(queueVotes
        .filter((vote) => group.some((item) => item.id === vote.queue_id))
        .map((vote) => vote.user_id));
      const groupBox = document.createElement("div");
      groupBox.className = "listen-duplicate-group";
      const groupHead = document.createElement("p");
      groupHead.className = "listen-duplicate-group-head";
      groupHead.textContent = fillCleaner(QUEUEDUPCLEAN.groupLine, {
        title: trackTitle(keeper), copies: group.length,
        votes: voters.size,
      });
      groupBox.append(groupHead);
      for (const item of group) {
        const row = document.createElement("p");
        row.className = "listen-duplicate-copy";
        const text = document.createElement("span");
        text.textContent = fillCleaner(QUEUEDUPCLEAN.copyLine, {
          position: queue.indexOf(item) + 1,
          title: trackTitle(item),
          addedBy: safeLabel(item.added_by_name),
          votes: duplicateVoteCount(item),
          playNext: item.play_next_at
            ? (QUEUEDUPCLEAN.playNextNote ?? "") : "",
        }) + (item.id === recommended.id
          ? ` \u00b7 ${QUEUEDUPCLEAN.recommendedLabel ?? ""}` : "");
        const keepBtn = document.createElement("button");
        keepBtn.type = "button"; keepBtn.className = "listen-btn";
        keepBtn.disabled = mergeDuplicatesBusy;
        keepBtn.setAttribute("aria-pressed",
          String(item.id === keeper.id));
        keepBtn.textContent = item.id === keeper.id
          ? (QUEUEDUPCLEAN.keepingLabel ?? "")
          : (QUEUEDUPCLEAN.keepLabel ?? "");
        keepBtn.addEventListener("click", () => {
          for (const copy of group) {
            duplicateKeeperChoices.set(copy.id, item.id);
          }
          renderDuplicateLines();
        });
        row.append(text, " ", keepBtn);
        groupBox.append(row);
      }
      const mergeGroupBtn = document.createElement("button");
      mergeGroupBtn.type = "button";
      mergeGroupBtn.className = "listen-btn";
      mergeGroupBtn.disabled = mergeDuplicatesBusy;
      mergeGroupBtn.textContent = mergeDuplicatesBusy
        ? (QUEUEDUPCLEAN.mergingLabel ?? "")
        : (QUEUEDUPCLEAN.mergeGroupLabel ?? "");
      mergeGroupBtn.addEventListener("click",
        () => void cleanDuplicates([group]));
      groupBox.append(mergeGroupBtn);
      panel.append(groupBox);
    }
    mergeEl.append(panel);
  }
  // Copy duplicate report (QUEUEDUP.cleaner.copy): the groups
  // above as plain text, clipboard only; only counts recorded.
  function buildDuplicateCleanerReport(groups, extra) {
    const fillCopy = (text, values) => Object.entries(values)
      .reduce((out, [key, value]) =>
        out.replaceAll(`{${key}}`, String(value)), text ?? "");
    const lines = [QUEUEDUPCLEANCPY.heading ?? "",
      fillCopy(QUEUEDUPCLEANCPY.summaryLine, {
        groups: groups.length,
        groupWord: groups.length === 1
          ? (QUEUEDUPCLEAN.groupSingular ?? "")
          : (QUEUEDUPCLEAN.groupPlural ?? ""),
        copies: extra,
        copyWord: extra === 1
          ? (QUEUEDUPCLEAN.copySingular ?? "")
          : (QUEUEDUPCLEAN.copyPlural ?? ""),
      })];
    for (const group of groups) {
      const keeper = chosenKeeper(group);
      const voters = new Set(queueVotes
        .filter((vote) => group.some((item) => item.id === vote.queue_id))
        .map((vote) => vote.user_id));
      lines.push("", fillCopy(QUEUEDUPCLEANCPY.groupLine, {
        title: trackTitle(keeper), copies: group.length,
        votes: voters.size, position: queue.indexOf(keeper) + 1,
      }), ...group.map((item) => fillCopy(QUEUEDUPCLEANCPY.copyLine, {
        position: queue.indexOf(item) + 1,
        title: trackTitle(item),
        addedBy: safeLabel(item.added_by_name),
        votes: duplicateVoteCount(item),
        playNext: item.play_next_at
          ? (QUEUEDUPCLEAN.playNextNote ?? "") : "",
        keeper: item.id === keeper.id
          ? (QUEUEDUPCLEANCPY.keeperNote ?? "") : "",
      })));
    }
    return lines.join("\n");
  }
  async function copyDuplicateCleanerReport(groups, extra) {
    if (!room || !queueDuplicatesEnabled
        || !queueDuplicateCleanerEnabled
        || !queueDuplicateCleanerCopyEnabled || !groups.length) return;
    try {
      await navigator.clipboard.writeText(
        buildDuplicateCleanerReport(groups, extra));
    } catch {
      setStatus(QUEUEDUPCLEANCPY.failedLabel ?? "");
      return;
    }
    setStatus(QUEUEDUPCLEANCPY.copiedLabel ?? "");
    if (RPCS.recordJamQueueDuplicateCleanerCopy) {
      void Promise.resolve(supabase.rpc(
        RPCS.recordJamQueueDuplicateCleanerCopy,
        { p_room_code: room.code, p_groups: groups.length,
          p_copies: groups.reduce((sum, g) => sum + g.length, 0) }))
        .catch(() => {});
    }
  }
  async function cleanDuplicates(groups) {
    if (!room || !queueDuplicatesEnabled
        || !queueDuplicateCleanerEnabled || mergeDuplicatesBusy
        || !RPCS.cleanJamQueueDuplicates || !groups.length) return;
    const payload = groups.map((group) => {
      const keeper = chosenKeeper(group);
      return {
        keeper_id: keeper.id,
        remove_ids: group.filter((item) => item.id !== keeper.id)
          .map((item) => item.id),
      };
    });
    mergeDuplicatesBusy = true; renderDuplicateLines();
    const { data, error } = await supabase.rpc(
      RPCS.cleanJamQueueDuplicates,
      { p_room_code: room.code, p_groups: payload });
    mergeDuplicatesBusy = false;
    const cleanedGroups = Number(data?.groups ?? 0);
    const removed = Number(data?.removed ?? 0);
    const fillCleaner = (text, values) => Object.entries(values)
      .reduce((out, [key, value]) =>
        out.replaceAll(`{${key}}`, String(value)), text ?? "");
    setStatus(error ? (QUEUEDUPCLEAN.mergeFailedText ?? "")
      : removed ? fillCleaner(QUEUEDUPCLEAN.mergedText, {
          groups: cleanedGroups,
          groupWord: cleanedGroups === 1
            ? (QUEUEDUPCLEAN.groupSingular ?? "")
            : (QUEUEDUPCLEAN.groupPlural ?? ""),
          removed,
          copyWord: removed === 1
            ? (QUEUEDUPCLEAN.copySingular ?? "")
            : (QUEUEDUPCLEAN.copyPlural ?? ""),
          votes: Number(data?.votesKept ?? 0),
        })
      : (QUEUEDUPCLEAN.mergeNoneText ?? ""));
    if (!error) {
      void touchActivity(); void refreshQueue();
      void refreshQueueVotes();
    }
    renderDuplicateLines();
  }
  async function mergeDuplicates() {
    if (!room || !queueDuplicatesEnabled || mergeDuplicatesBusy
        || !RPCS.mergeJamQueueDuplicates) return;
    mergeDuplicatesBusy = true; renderDuplicateLines();
    const { data, error } = await supabase.rpc(
      RPCS.mergeJamQueueDuplicates, { p_room_code: room.code });
    mergeDuplicatesBusy = false;
    const merged = Number(data?.merged ?? 0);
    setStatus(error ? (QUEUEDUP.mergeFailedText ?? "")
      : merged ? (QUEUEDUP.mergedText ?? "")
          .replace("{count}", String(merged))
          .replace("{songs}", merged === 1
            ? (QUEUEDUP.songSingular ?? "") : (QUEUEDUP.songPlural ?? ""))
      : (QUEUEDUP.mergeNoneText ?? ""));
    if (!error) { void touchActivity(); void refreshQueue(); void refreshQueueVotes(); }
    renderDuplicateLines();
  }

  // Queue export (LISTENING.queueExport): plain-text playlist of
  // the queue in order. Pure text builder (unit-tested by
  // extraction); only counts are recorded server-side.
  function buildQueueExportText(items, code, when) {
    const lines = [QUEUEEXPORT.title ?? "",
      (QUEUEEXPORT.roomLine ?? "").replace("{code}", code)
        .replace("{when}", when), ""];
    items.forEach((item, index) => {
      lines.push((QUEUEEXPORT.songLine ?? "")
        .replace("{rank}", String(index + 1))
        .replace("{title}", trackTitle(item))
        .replace("{subtitle}", trackSubtitle(item))
        .replace("{addedBy}", safeLabel(item.added_by_name)));
      if (item.track_url) lines.push((QUEUEEXPORT.linkLine ?? "")
        .replace("{url}", item.track_url));
    });
    return `${lines.join("\n")}\n`;
  }
  function exportQueuePlaylist() {
    if (!room || !queueExportEnabled) return;
    if (!queue.length) { setStatus(QUEUEEXPORT.empty ?? ""); return; }
    try {
      const when = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short",
        year: "numeric", hour: "numeric", minute: "2-digit",
      }).format(new Date());
      const blob = new Blob(
        [buildQueueExportText(queue, String(room.code), when)],
        { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = (QUEUEEXPORT.fileName ?? "jam-queue.txt")
        .replace("{code}", String(room.code));
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(queue.length === 1 ? (QUEUEEXPORT.doneOne ?? "")
        : (QUEUEEXPORT.done ?? "")
            .replace("{count}", String(queue.length)));
      void supabase.rpc(RPCS.recordJamQueueExport,
        { p_room_code: String(room.code), p_songs: queue.length })
        .then(() => {}, () => {});
    } catch (error) {
      console.warn("Jam queue export failed.", error);
      setStatus(QUEUEEXPORT.failed ?? "");
    }
  }

  // Copy playlist (LISTENING.queueExport.copy): the same plain
  // text as the export, to the clipboard instead of a file.
  async function copyQueuePlaylist() {
    if (!room || !queueExportCopyEnabled) return;
    if (!queue.length) { setStatus(QUEUECOPY.empty ?? ""); return; }
    try {
      const when = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short",
        year: "numeric", hour: "numeric", minute: "2-digit",
      }).format(new Date());
      await navigator.clipboard.writeText(
        buildQueueExportText(queue, String(room.code), when));
      setStatus(queue.length === 1 ? (QUEUECOPY.doneOne ?? "")
        : (QUEUECOPY.done ?? "")
            .replace("{count}", String(queue.length)));
      void supabase.rpc(RPCS.recordJamQueueExportCopy,
        { p_room_code: String(room.code), p_songs: queue.length })
        .then(() => {}, () => {});
    } catch (error) {
      console.warn("Jam queue copy failed.", error);
      setStatus(QUEUECOPY.failed ?? "");
    }
  }

  // Queue time estimate (LISTENING.queueEta): queue order is
  // the basis. Offset = time left in the current song plus the
  // known lengths before a song; an unknown length anywhere
  // before it makes the estimate a minimum, said plainly.
  // Clock times only while playing; paused shows into-playback.
  const etaDuration = (seconds) => {
    const mins = Math.round(Math.max(0, seconds) / 60);
    if (mins < 1) return QUEUEETA.underMinute ?? "";
    if (mins < 60) return (QUEUEETA.minutes ?? "").replace("{count}", String(mins));
    return (QUEUEETA.hoursMinutes ?? "")
      .replace("{hours}", String(Math.floor(mins / 60)))
      .replace("{minutes}", String(mins % 60));
  };
  const etaClock = (seconds) => new Date(Date.now() + seconds * 1000)
    .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const queueEtas = () => {
    const duration = knownDuration();
    let offset = room?.track_url && duration
      ? Math.max(0, duration - expectedPosition()) : 0;
    let unknownBefore = Boolean(room?.track_url && !duration);
    return queue.map((item) => {
      const eta = { offset, unknownBefore };
      if (item.duration_seconds) offset += item.duration_seconds;
      else unknownBefore = true;
      return eta;
    }).concat([{ offset, unknownBefore }]); // last = queue end
  };
  const etaLine = (eta, end = false) => {
    if (!queueEtaEnabled || !eta) return "";
    const playing = Boolean(room?.is_playing && room?.track_url);
    const time = etaDuration(eta.offset);
    if (playing) {
      const clock = (QUEUEETA.startsAt ?? "").replace("{clock}", etaClock(eta.offset));
      if (end) return (eta.unknownBefore ? QUEUEETA.endsAtLeast : QUEUEETA.endsApprox)
        ?.replace("{clock}", etaClock(eta.offset)) ?? "";
      const start = (eta.unknownBefore ? QUEUEETA.startsInAtLeast : QUEUEETA.startsIn)
        ?.replace("{time}", time) ?? "";
      return eta.unknownBefore ? start : `${start} \u00b7 ${clock}`;
    }
    const template = end
      ? (eta.unknownBefore ? QUEUEETA.endsAfterAtLeast : QUEUEETA.endsAfter)
      : (eta.unknownBefore ? QUEUEETA.startsAfterAtLeast : QUEUEETA.startsAfter);
    return template?.replace("{time}", time) ?? "";
  };
  function updateQueueEta() {
    const totalEl = root.querySelector("[data-queue-total]");
    const etas = queueEtas();
    if (totalEl) {
      const known = queue.reduce((sum, q) => sum + (q.duration_seconds || 0), 0);
      const unknown = queue.some((q) => !q.duration_seconds);
      const end = queue.length ? etaLine(etas[etas.length - 1], true) : "";
      totalEl.textContent = queue.length
        ? `${queue.length} item${queue.length === 1 ? "" : "s"}${known ? ` \u00b7 ${fmtTotal(known)}${unknown ? "+" : ""}` : ""}${end ? ` \u00b7 ${end}` : ""}` : "";
    }
    root.querySelectorAll("[data-queue-eta]").forEach((el) => {
      const index = queue.findIndex((q) => String(q.id) === el.dataset.queueEta);
      const text = index >= 0 ? etaLine(etas[index]) : "";
      el.textContent = text ? ` \u00b7 ${text}` : "";
    });
    if (queueEtaEnabled && room?.code && queue.length
        && etaRecordedRoom !== room.code) {
      etaRecordedRoom = room.code;
      void supabase.rpc(RPCS.recordJamQueueEtaView,
        { p_songs: queue.length }).then(() => {}, () => {});
    }
  }
  // Queue song notes (LISTENING.queueNotes): plain text
  // under the queued song with the writer's @username.
  // Pure helpers (unit-tested by extraction): who may
  // edit, and the note line. The server re-checks every
  // write; this only decides which buttons show.
  function canEditQueueNoteFields(addedBy, meId, host, coHost) {
    return Boolean(meId && (addedBy === meId || host || coHost));
  }
  function queueNoteLine(note, name) {
    const text = String(note ?? "").trim();
    if (!text) return "";
    return (QUEUENOTES.line ?? "Note: {note} \u00b7 {username}")
      .replace("{note}", text)
      .replace("{username}", safeLabel(name));
  }
  const canEditQueueNote = (item) => canEditQueueNoteFields(
    item?.added_by, user.id, isHost(), isCoHost());
  async function saveQueueNote(item, text) {
    if (!item || noteBusyId) return;
    const note = String(text ?? "").trim();
    if (note && !queueNotesEnabled) {
      setStatus(QUEUENOTES.offText ?? ""); return;
    }
    if (note.length > (QUEUENOTES.maxLength ?? 120)) {
      setStatus(QUEUENOTES.failedText ?? ""); return;
    }
    noteBusyId = item.id; renderQueue();
    const { data, error } = await withTimeout(supabase.rpc(
      RPCS.setJamQueueNote,
      { p_queue_id: item.id, p_note: note }));
    noteBusyId = null;
    if (error || data?.ok === false) {
      setStatus(data?.enabled === false
        ? (QUEUENOTES.offText ?? "")
        : (QUEUENOTES.failedText ?? ""));
      renderQueue(); return;
    }
    noteEditingId = null; noteDraft = "";
    setStatus(note ? (QUEUENOTES.savedText ?? "")
      : (QUEUENOTES.clearedText ?? ""));
    void refreshQueue();
  }
  function renderQueue() {
    const next = root.querySelector("[data-next]");
    if (next) {
      next.disabled = !queue.length;
      next.textContent = "Next";
    }
    const exportBtn = root.querySelector("[data-export-queue]");
    if (exportBtn) exportBtn.disabled = !queue.length;
    const copyBtn = root.querySelector("[data-copy-queue]");
    if (copyBtn) copyBtn.disabled = !queue.length;
    const hint = root.querySelector("[data-queue-hint]");
    if (hint) {
      hint.hidden = !(queue.length > 1 && (queueDragEnabled || queueVotingEnabled || queuePlayNextEnabled));
      hint.textContent = LISTENING.queue.dragHint;
    }
    renderDuplicateLines();
    const el = root.querySelector("[data-queue]");
    if (!el) return;
    const nextItem = nextQueueItem();
    // Queue search/filter (LISTENING.queue.search): plain-text over
    // title/subtitle/added-by, on this device only. Reordering is
    // hidden while filtering so positions stay honest.
    const queueQuery = queueSearchEnabled
      ? queueSearchQuery.trim().toLowerCase() : "";
    const orderedQueue = themeOrderActive()
      ? upcomingQueue() : queue;
    const themeFiltering = themeActive() && themeQueueFilterEnabled
      && themeQueueFilter !== "all";
    const searchedQueue = queueQuery
      ? orderedQueue.filter((item) => [trackTitle(item), trackSubtitle(item),
          safeLabel(item.added_by_name)].join(" ").toLowerCase()
          .includes(queueQuery))
      : orderedQueue;
    const themeVisibleQueue = themeFiltering
      ? filterQueueByTheme(searchedQueue, themeFitsIds(),
          new Set(themeTags.map((tag) => tag.queue_id)),
          themeQueueFilter)
      : searchedQueue;
    const notesFiltering = queueNotesEnabled
      && queueNotesFilterEnabled && queueNotesFilter !== "all";
    const visibleQueue = notesFiltering
      ? filterQueueByNotes(themeVisibleQueue, queueNotesFilter)
      : themeVisibleQueue;
    const filterRow = root.querySelector("[data-theme-queue-filter]");
    if (filterRow) {
      const showFilter = themeActive() && themeQueueFilterEnabled;
      filterRow.hidden = !showFilter;
      filterRow.innerHTML = showFilter
        ? (THEMEFILTER.options ?? []).map(([value, label]) =>
          `<button type="button" class="listen-btn" data-theme-queue-filter-option="${esc(value)}" aria-pressed="${themeQueueFilter === value}">${esc(label)}${themeQueueFilter === value ? " \u2713" : ""}</button>`).join("")
        : "";
      if (showFilter) {
        filterRow.setAttribute("aria-label", THEMEFILTER.label ?? "");
        filterRow.querySelectorAll("[data-theme-queue-filter-option]")
          .forEach((btn) => btn.addEventListener("click", () => {
            const value = btn.dataset.themeQueueFilterOption;
            if (!value || value === themeQueueFilter) return;
            themeQueueFilter = value;
            renderQueue();
            // Count only; never which filter was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordJamThemeQueueFilter)).catch(() => {});
          }));
      }
    }
    const notesFilterRow = root.querySelector(
      "[data-queue-notes-filter]");
    if (notesFilterRow) {
      const showNotesFilter = queueNotesEnabled
        && queueNotesFilterEnabled;
      notesFilterRow.hidden = !showNotesFilter;
      notesFilterRow.innerHTML = showNotesFilter
        ? (NOTESFILTER.options ?? []).map(([value, label]) =>
          `<button type="button" class="listen-btn" data-queue-notes-filter-option="${esc(value)}" aria-pressed="${queueNotesFilter === value}">${esc(label)}${queueNotesFilter === value ? " \u2713" : ""}</button>`).join("")
        : "";
      if (showNotesFilter) {
        notesFilterRow.setAttribute("aria-label",
          NOTESFILTER.label ?? "");
        notesFilterRow.querySelectorAll(
          "[data-queue-notes-filter-option]")
          .forEach((btn) => btn.addEventListener("click", () => {
            const value = btn.dataset.queueNotesFilterOption;
            if (!value || value === queueNotesFilter) return;
            queueNotesFilter = value;
            renderQueue();
            // Count only; never which filter was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordJamQueueNotesFilter)).catch(() => {});
          }));
      }
    }
    el.innerHTML = visibleQueue.map((item) => {
      const index = queue.indexOf(item);
      const votes = queueVotes.filter((v) => v.queue_id === item.id);
      const mine = votes.some((v) => v.user_id === user.id);
      const designated = queuePlayNextEnabled && Boolean(item.play_next_at);
      const playsNext = !designated && nextItem?.id === item.id
        && ((queueVotingEnabled && votes.length > 0)
          || themeOrderActive());
      const myTag = themeTags.find((tag) =>
        tag.queue_id === item.id && tag.user_id === user.id);
      const fitsCount = themeTags.filter((tag) =>
        tag.queue_id === item.id && tag.fits).length;
      const noteLine = queueNotesEnabled && item.note
        ? queueNoteLine(item.note, item.note_by_name) : "";
      const noteEditing = queueNotesEnabled
        && noteEditingId === item.id;
      const designatedNote = designated
        ? ` · ${esc(LISTENING.queue.playNext.designatedLabel)}${item.play_next_by_name ? ` · ${esc(LISTENING.queue.playNext.setByLabel)} ${esc(safeLabel(item.play_next_by_name))}` : ""}` : "";
      return `<li data-queue-item="${item.id}">
      <span class="listen-queue-main">${queueDragEnabled && queue.length > 1 && !queueQuery && !themeFiltering && !notesFiltering && !themeOrderActive() ? `<button type="button" class="listen-drag-handle" data-drag-queued="${item.id}" aria-label="${esc(LISTENING.queue.dragLabel)}">⠿</button>` : ""}${trackMetaHtml(item, `${item.duration_seconds ? ` · ${fmt(item.duration_seconds)}` : ""} · added by ${esc(safeLabel(item.added_by_name))}${playsNext ? ` · ${esc(LISTENING.queue.playsNextLabel)}` : ""}${designatedNote}<span data-queue-eta="${item.id}"></span>`)}</span>
      ${noteLine ? `<span class="listen-queue-note">${esc(noteLine)}</span>` : ""}
      ${noteEditing ? `<form class="listen-form" data-note-form="${item.id}">
        <input type="text" data-note-input maxlength="${QUEUENOTES.maxLength ?? 120}" value="${esc(noteDraft)}" placeholder="${esc(QUEUENOTES.placeholder ?? "")}" aria-label="${esc(item.note ? (QUEUENOTES.editLabel ?? "") : (QUEUENOTES.addLabel ?? ""))}">
        <button type="submit" class="listen-btn" ${noteBusyId === item.id ? "disabled" : ""}>${esc(noteBusyId === item.id ? (QUEUENOTES.savingLabel ?? "") : (QUEUENOTES.saveLabel ?? ""))}</button>
        ${item.note ? `<button type="button" class="listen-btn" data-note-clear="${item.id}" ${noteBusyId === item.id ? "disabled" : ""}>${esc(QUEUENOTES.clearLabel ?? "")}</button>` : ""}
        <button type="button" class="listen-btn" data-note-cancel ${noteBusyId === item.id ? "disabled" : ""}>${esc(QUEUENOTES.cancelLabel ?? "")}</button>
      </form>` : ""}
      <span class="listen-queue-actions">
        ${queueVotingEnabled ? `<button type="button" class="listen-btn" data-vote-queued="${item.id}" aria-pressed="${mine}">${esc(LISTENING.queue.voteLabel)}${votes.length ? ` · ${votes.length}` : ""}</button>` : ""}
        ${queuePlayNextEnabled && queue.length > 1 ? `<button type="button" class="listen-play-next" data-play-next-queued="${item.id}" aria-pressed="${designated}" ${designated ? "disabled" : ""}>${esc(designated ? LISTENING.queue.playNext.activeLabel : LISTENING.queue.playNext.label)}</button>` : ""}
        ${themeActive() ? `<button type="button" class="listen-btn" data-theme-fits="${item.id}" aria-pressed="${myTag?.fits === true}">${esc(THEME.fitsLabel ?? "")}${fitsCount ? ` \u00b7 ${fitsCount}` : ""}</button><button type="button" class="listen-btn" data-theme-not="${item.id}" aria-pressed="${myTag?.fits === false}">${esc(THEME.notLabel ?? "")}</button>` : ""}
        ${cohostPriorityEnabled && isCoHost() && index > 0 ? `<button type="button" class="listen-btn" data-priority-queued="${item.id}">${esc(ROLES.priority?.label ?? "")}</button>` : ""}
        ${queueQuery || themeFiltering || notesFiltering || themeOrderActive() ? "" : `<button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="-1" ${index === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="1" ${index === queue.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>`}
        ${queueNotesEnabled && canEditQueueNote(item) && !noteEditing ? `<button type="button" class="listen-btn" data-note-edit="${item.id}">${esc(item.note ? (QUEUENOTES.editLabel ?? "") : (QUEUENOTES.addLabel ?? ""))}</button>` : ""}
        <button type="button" class="listen-btn" data-play-queued="${item.id}">Play</button>
        <button type="button" class="listen-btn" data-remove-queued="${item.id}">Remove</button>
      </span></li>`;
    }).join("") || (notesFiltering && themeVisibleQueue.length
      ? `<li><span>${esc(queueNotesFilter === "with"
          ? (NOTESFILTER.emptyWith ?? "")
          : (NOTESFILTER.emptyWithout ?? ""))}</span></li>`
      : themeFiltering && queue.length
      ? `<li><span>${esc(themeQueueFilter === "fits"
          ? (THEMEFILTER.emptyFits ?? "")
          : (THEMEFILTER.emptyUntagged ?? ""))}</span></li>`
      : queueQuery && queue.length
      ? `<li><span>${esc(QUEUESEARCH.noMatches ?? "")}</span></li>`
      : `<li><span>Queue is empty. Anyone can add a song.</span></li>`);
    updateQueueEta();
    el.querySelectorAll("[data-vote-queued]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void toggleQueueVote(btn.dataset.voteQueued);
    }));
    el.querySelectorAll("[data-note-edit]").forEach((btn) => btn.addEventListener("click", () => {
      const item = queue.find((q) => q.id === btn.dataset.noteEdit);
      if (!item) return;
      noteEditingId = item.id;
      noteDraft = item.note ?? "";
      renderQueue();
      el.querySelector("[data-note-input]")?.focus();
    }));
    el.querySelectorAll("[data-note-form]").forEach((form) => {
      const input = form.querySelector("[data-note-input]");
      input?.addEventListener("input", () => { noteDraft = input.value; });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const item = queue.find((q) => q.id === form.dataset.noteForm);
        if (item) void saveQueueNote(item, input?.value ?? "");
      });
    });
    el.querySelectorAll("[data-note-clear]").forEach((btn) => btn.addEventListener("click", () => {
      const item = queue.find((q) => q.id === btn.dataset.noteClear);
      if (item) void saveQueueNote(item, "");
    }));
    el.querySelectorAll("[data-note-cancel]").forEach((btn) => btn.addEventListener("click", () => {
      noteEditingId = null; noteDraft = ""; renderQueue();
    }));
    el.querySelectorAll("[data-theme-fits]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void tagQueueTheme(btn.dataset.themeFits, true);
    }));
    el.querySelectorAll("[data-theme-not]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void tagQueueTheme(btn.dataset.themeNot, false);
    }));
    el.querySelectorAll("[data-play-next-queued]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void setQueuePlayNext(btn.dataset.playNextQueued);
    }));
    el.querySelectorAll("[data-priority-queued]").forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void setCohostPriority(btn.dataset.priorityQueued);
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
        current_contributor_name: safeLabel(item.added_by_name),
        current_note: queueNotesEnabled ? (item.note ?? null) : null,
        current_note_by_name: queueNotesEnabled
          ? (item.note_by_name ?? null) : null,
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
    renderParties();
    syncFairnessControls();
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

  // Co-host queue priority (LISTENING.roles.priority): move one
  // queued song to the front of the queue order; server checks
  // the co-host role and the toggle.
  async function setCohostPriority(queueId) {
    if (!room || !cohostPriorityEnabled || !isCoHost()) return;
    const { error } = await supabase.rpc(RPCS.jamCohostQueuePriority,
      { p_queue_id: queueId });
    setStatus(error
      ? (String(error.message || "").includes("turned off")
        ? ROLES.priority?.offText
        : ROLES.priority?.failedText) ?? ""
      : ROLES.priority?.doneText ?? "");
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
      ${queueNotesEnabled && item.note ? `<span class="listen-queue-note">${esc(queueNoteLine(item.note, item.note_by_name))}</span>` : ""}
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

  // Queue fairness (LISTENING.queueFairness): live balance report
  // built on this device from the queue and present members
  // already on screen. Pure builder (unit-tested by extraction):
  // present members include zero counts, queue contributors who
  // left are listed after, fair share splits the queue evenly
  // across people here now.
  function buildQueueFairness(queueItems, present, meId, nextCount) {
    const rows = new Map();
    present.forEach((member) => rows.set(member.user_id, {
      id: member.user_id, name: member.display_name, count: 0,
      present: true, mine: member.user_id === meId }));
    if (!rows.has(meId)) rows.set(meId, { id: meId, name: null,
      count: 0, present: true, mine: true });
    queueItems.forEach((item) => {
      const id = item.added_by ?? item.added_by_name ?? "unknown";
      if (!rows.has(id)) rows.set(id, { id, name: item.added_by_name,
        count: 0, present: false, mine: id === meId });
      rows.get(id).count += 1;
      if (!rows.get(id).name) rows.get(id).name = item.added_by_name;
    });
    const total = queueItems.length;
    const here = [...rows.values()].filter((row) => row.present);
    const members = Math.max(1, here.length);
    const fair = total / members;
    const share = (count) => total ? Math.round(count / total * 100) : 0;
    const sorted = [...rows.values()].sort((a, b) =>
      Number(b.present) - Number(a.present) || b.count - a.count
      || String(a.name).localeCompare(String(b.name)))
      .map((row) => ({ ...row, share: share(row.count) }));
    const mine = rows.get(meId);
    const counts = here.map((row) => row.count);
    const top = here.reduce((best, row) =>
      !best || row.count > best.count ? row : best, null);
    const quiet = here.reduce((best, row) =>
      !best || row.count < best.count ? row : best, null);
    return { total, members, fair: Math.round(fair * 10) / 10,
      mine: mine.count, mineShare: share(mine.count),
      delta: Math.round(Math.abs(mine.count - fair) * 10) / 10,
      direction: mine.count > fair ? "above"
        : mine.count < fair ? "below" : "at",
      spread: counts.length ? Math.max(...counts) - Math.min(...counts) : 0,
      top, quiet, rows: sorted,
      next: queueItems.slice(0, Math.max(0, nextCount || 0))
        .map((item) => item.added_by_name) };
  }
  const fairFill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  function syncFairnessControls() {
    const section = root.querySelector("[data-queue-fairness]");
    if (!section) return;
    section.hidden = !fairnessEnabled || !room;
    if (section.hidden) fairnessOpen = false;
    const toggle = section.querySelector("[data-fairness-toggle]");
    if (toggle) {
      toggle.textContent = fairnessOpen
        ? (FAIR.hideLabel ?? "") : (FAIR.buttonLabel ?? "");
      toggle.setAttribute("aria-expanded", String(fairnessOpen));
    }
    const body = section.querySelector("[data-fairness-body]");
    if (!body) return;
    body.hidden = !fairnessOpen;
    if (!fairnessOpen) return;
    const seen = new Set();
    const present = presentMembers().filter(
      (m) => !seen.has(m.user_id) && seen.add(m.user_id));
    if (!present.some((m) => m.user_id === user.id))
      present.unshift({ user_id: user.id, display_name: identityHandle });
    const data = buildQueueFairness(queue, present, user.id,
      Number(FAIR.nextCount) || 5);
    if (!data.total) {
      body.innerHTML = `<p class="listen-status listen-status-flush">${esc(FAIR.empty ?? "")}</p>`;
    } else {
      const direction = data.direction === "above" ? FAIR.aboveFair
        : data.direction === "below" ? FAIR.belowFair : FAIR.atFair;
      const verdict = data.members <= 1 ? FAIR.soloLine
        : data.spread <= (Number(FAIR.balancedSpread) || 1)
          ? fairFill(FAIR.balancedLine, { spread: data.spread })
          : fairFill(FAIR.leaningLine, {
              top: safeLabel(data.top?.name), topCount: data.top?.count ?? 0,
              quiet: safeLabel(data.quiet?.name),
              quietCount: data.quiet?.count ?? 0 });
      const mineText = fairFill(FAIR.mineLine, {
        mine: data.mine, total: data.total, share: data.mineShare,
        members: data.members, fair: data.fair, delta: data.delta,
        direction: direction ?? "" });
      const memberTexts = data.rows.map((row) =>
        fairFill(FAIR.memberLine, { name: safeLabel(row.name),
          count: row.count, share: row.share })
        + (row.mine ? (FAIR.youSuffix ?? "") : "")
        + (row.present ? "" : (FAIR.leftSuffix ?? "")));
      const nextText = data.next.length
        ? fairFill(FAIR.nextLine, {
            names: data.next.map((name) => safeLabel(name)).join(", ") })
        : "";
      body.innerHTML = `
        <p class="listen-status listen-status-flush">${esc(mineText)}</p>
        <p class="listen-status listen-status-flush">${esc(verdict ?? "")}</p>
        <ul class="listen-queue">${memberTexts.map((text) =>
          `<li><span>${esc(text)}</span></li>`).join("")}</ul>
        ${nextText ? `<p class="listen-status listen-status-flush">${esc(nextText)}</p>` : ""}
        ${fairnessCopyEnabled ? `<button type="button" class="listen-btn" data-fairness-copy>${esc(FAIRCOPY.buttonLabel ?? "")}</button>` : ""}`;
      body.querySelector("[data-fairness-copy]")
        ?.addEventListener("click", async (event) => {
          if (!fairnessEnabled || !fairnessCopyEnabled || !room) return;
          const btn = event.currentTarget;
          const text = [FAIR.title ?? "", mineText, verdict ?? "",
            ...memberTexts, nextText].filter(Boolean).join("\n");
          try {
            await navigator.clipboard.writeText(text);
            btn.textContent = FAIRCOPY.copiedLabel ?? "";
            void supabase.rpc(RPCS.recordJamQueueFairnessCopy,
              { p_room_code: room.code });
          } catch {
            btn.textContent = FAIRCOPY.failedLabel ?? "";
          }
          setTimeout(() => {
            if (btn.isConnected)
              btn.textContent = FAIRCOPY.buttonLabel ?? "";
          }, Number(FAIRCOPY.feedbackMs) || 1800);
        });
    }
    if (fairnessCountedRoom !== room.code) {
      fairnessCountedRoom = room.code;
      void supabase.rpc(RPCS.recordJamQueueFairnessView,
        { p_room_code: room.code });
    }
  }

  // Room recap (LISTENING.roomRecap): member-only session recap
  // from the server (own counts, session totals, contributors
  // ranked by queued and by played). Plain text rows; only
  // @handles render. Re-fetched each time it is opened so the
  // counts are current; a room change drops the old recap.
  const recapFill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  // Session recap (LISTENING.roomRecap.session): timeline
  // maths from the member-only server timeline. Approx by
  // design: listened time is capped at the song length, a
  // song changed more than graceSeconds before its length
  // counts as skipped early, songs with no known length stay
  // out of the listening total. Pure apart from SESSION/fmt.
  function buildSessionRecap(data, nowMs) {
    const grace = Number(SESSION.graceSeconds) || 0;
    const rows = (Array.isArray(data?.timeline) ? data.timeline : [])
      .map((row) => {
        const started = Date.parse(row?.startedAt ?? "");
        const ended = row?.endedAt ? Date.parse(row.endedAt) : nowMs;
        const duration = Number(row?.durationSeconds) || 0;
        const elapsed = Number.isFinite(started) && Number.isFinite(ended)
          ? Math.max(0, (ended - started) / 1000) : 0;
        const listened = duration > 0 ? Math.min(elapsed, duration) : null;
        const outcome = row?.isCurrent ? "playing"
          : listened === null ? "unknown"
          : elapsed >= duration - grace ? "completed" : "skipped";
        return { title: row?.title || (SESSION.unknownTitle ?? ""),
          name: typeof row?.queuedBy === "string"
            && row.queuedBy.startsWith("@")
            ? row.queuedBy : (SESSION.unknownName ?? ""),
          started, listened, outcome };
      });
    const count = (outcome) =>
      rows.filter((row) => row.outcome === outcome).length;
    const top = Array.isArray(data?.topQueued) ? data.topQueued[0] : null;
    return { rows,
      listening: rows.reduce((sum, row) => sum + (row.listened || 0), 0),
      completed: count("completed"), skipped: count("skipped"),
      unknown: count("unknown"),
      mostQueued: top && Number(top.count) > 0
        ? { name: safeLabel(top.name), count: Number(top.count) } : null };
  }
  const sessionTime = (ms) => Number.isFinite(ms)
    ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "";
  const sessionOutcome = (row) => row.outcome === "completed"
    ? (SESSION.completedLabel ?? "")
    : row.outcome === "skipped"
      ? recapFill(SESSION.skippedLabel, { listened: fmt(row.listened) })
    : row.outcome === "playing"
      ? recapFill(SESSION.playingLabel, { listened: fmt(row.listened || 0) })
      : (SESSION.unknownOutcomeLabel ?? "");
  const sessionLine = (row) => recapFill(SESSION.timelineLine, {
    time: sessionTime(row.started), title: row.title,
    name: row.name, outcome: sessionOutcome(row) });
  function sessionRecapText(data, session) {
    return [SESSIONCOPY.heading ?? "",
      recapFill(SESSION.summaryLine, {
        listening: fmtTotal(session.listening),
        completed: session.completed, skipped: session.skipped }),
      session.mostQueued ? recapFill(SESSION.mostQueuedLine, {
        name: session.mostQueued.name,
        count: session.mostQueued.count }) : "",
      session.unknown ? recapFill(SESSION.unknownLine, {
        count: session.unknown }) : "",
      SESSION.timelineTitle ?? "",
      ...(session.rows.length ? session.rows.map(sessionLine)
        : [SESSION.timelineEmpty ?? ""]),
    ].filter(Boolean).join("\n");
  }
  function syncRecapControls() {
    const section = root.querySelector("[data-room-recap]");
    if (!section) return;
    if (recapRoomCode !== (room?.code ?? null)) {
      recapRoomCode = room?.code ?? null;
      recapOpen = false; recapData = null; recapState = "idle";
    }
    section.hidden = !recapEnabled || !room;
    if (section.hidden) recapOpen = false;
    const toggle = section.querySelector("[data-recap-toggle]");
    if (toggle) {
      toggle.textContent = recapOpen ? (RECAP.hideLabel ?? "") : (RECAP.buttonLabel ?? "");
      toggle.setAttribute("aria-expanded", String(recapOpen));
    }
    const body = section.querySelector("[data-recap-body]");
    if (!body) return;
    body.hidden = !recapOpen;
    if (!recapOpen) return;
    if (recapState === "loading" && !recapData) {
      body.innerHTML = `<p class="listen-status listen-status-flush" role="status">${esc(RECAP.loadingText ?? "")}</p>`;
      return;
    }
    if (!recapData) {
      body.innerHTML = `<p class="listen-status listen-status-flush" role="status">${esc(
        recapState === "off" ? (RECAP.offText ?? "")
          : recapState === "gone" ? (RECAP.goneText ?? "")
            : (RECAP.failedText ?? ""))}</p>`;
      return;
    }
    const d = recapData;
    const session = sessionRecapEnabled && d.sessionEnabled !== false
      ? buildSessionRecap(d, Date.now()) : null;
    const sessionHtml = !session ? "" : `
      <h3 class="listen-section-title">${esc(SESSION.title ?? "")}</h3>
      <p class="listen-status listen-status-flush">${esc(recapFill(SESSION.summaryLine, {
        listening: fmtTotal(session.listening),
        completed: session.completed, skipped: session.skipped }))}</p>
      ${session.mostQueued ? `<p class="listen-status listen-status-flush">${esc(recapFill(SESSION.mostQueuedLine, {
        name: session.mostQueued.name, count: session.mostQueued.count }))}</p>` : ""}
      ${session.unknown ? `<p class="listen-status listen-status-flush">${esc(recapFill(SESSION.unknownLine, {
        count: session.unknown }))}</p>` : ""}
      <h3 class="listen-section-title">${esc(SESSION.timelineTitle ?? "")}</h3>
      ${session.rows.length
        ? `<ul class="listen-queue">${session.rows.map((row) =>
          `<li><span>${esc(sessionLine(row))}</span></li>`).join("")}</ul>`
        : `<p class="listen-status listen-status-flush">${esc(SESSION.timelineEmpty ?? "")}</p>`}
      <p class="listen-status listen-status-flush">${esc(SESSION.note ?? "")}</p>
      ${session.rows.length ? `<button type="button" class="listen-btn" data-session-recap-copy>${esc(SESSIONCOPY.buttonLabel ?? "")}</button>` : ""}`;
    const rows = (list, empty) => (Array.isArray(list) && list.length
      ? `<ul class="listen-queue">${list.map((row, index) => `<li><span>${esc(recapFill(RECAP.contributorLine, {
        rank: index + 1, name: safeLabel(row?.name), count: Number(row?.count) || 0 }))}</span></li>`).join("")}</ul>`
      : `<p class="listen-status listen-status-flush">${esc(empty ?? "")}</p>`);
    body.innerHTML = `
      <h3 class="listen-section-title">${esc(RECAP.mineTitle ?? "")}</h3>
      <p class="listen-status listen-status-flush">${esc(recapFill(RECAP.mineLine, {
        queued: Number(d.myQueued) || 0, played: Number(d.myPlayed) || 0,
        inQueue: Number(d.myInQueueNow) || 0 }))}</p>
      <h3 class="listen-section-title">${esc(RECAP.sessionTitle ?? "")}</h3>
      <p class="listen-status listen-status-flush">${esc(recapFill(RECAP.sessionLine, {
        queued: Number(d.queuedTotal) || 0, played: Number(d.playedTotal) || 0,
        inQueue: Number(d.inQueueNow) || 0, members: Number(d.membersNow) || 0 }))}</p>
      <h3 class="listen-section-title">${esc(RECAP.topQueuedTitle ?? "")}</h3>
      ${rows(d.topQueued, RECAP.queuedEmpty)}
      <h3 class="listen-section-title">${esc(RECAP.topPlayedTitle ?? "")}</h3>
      ${rows(d.topPlayed, RECAP.playedEmpty)}
      ${sessionHtml}`;
    const copyBtn = body.querySelector("[data-session-recap-copy]");
    if (copyBtn) copyBtn.addEventListener("click", async () => {
      if (!sessionRecapEnabled || !room || !recapData) return;
      const code = room.code;
      const session = buildSessionRecap(recapData, Date.now());
      try {
        await navigator.clipboard.writeText(
          sessionRecapText(recapData, session));
        copyBtn.textContent = SESSIONCOPY.copiedLabel ?? "";
        // Count only; room, songs and people never recorded.
        void supabase.rpc(RPCS.recordJamSessionRecapExport,
          { p_room_code: code, p_songs: session.rows.length })
          .then(() => {}, () => {});
      } catch { copyBtn.textContent = SESSIONCOPY.failedLabel ?? ""; }
      setTimeout(() => {
        if (copyBtn.isConnected)
          copyBtn.textContent = SESSIONCOPY.buttonLabel ?? "";
      }, Number(SESSIONCOPY.feedbackMs) || 1800);
    });
  }
  async function refreshRecap() {
    if (!recapEnabled || !room || recapBusy || !RPCS.jamRoomRecap) return;
    const code = room.code;
    recapBusy = true;
    if (!recapData) recapState = "loading";
    syncRecapControls();
    try {
      const { data, error } = await withTimeout(
        supabase.rpc(RPCS.jamRoomRecap, { p_room_code: code }));
      if (room?.code !== code) return;
      if (error || !data) { recapState = "failed"; recapData = null; }
      else if (data.ok) { recapData = data; recapState = "ready"; }
      else {
        recapData = null;
        recapState = data.enabled === false ? "off" : "gone";
        if (recapState === "off") recapEnabled = false;
      }
    } finally {
      recapBusy = false;
      if (room?.code === code) syncRecapControls();
    }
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
    if (!canManageRoom() || !confirm("End this room for everyone?")) return;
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
