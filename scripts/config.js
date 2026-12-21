// Central constants — single source of truth for table names, setting
// keys, storage keys, timeouts and limits. Import from here instead of
// repeating literals. (Site identity/links live in site-config.js.)
export const TABLES = {
  siteSettings: "site_settings",
  userProfiles: "user_profiles",
  sectionVisibility: "site_section_visibility",
  directMessages: "direct_messages",
  directConversations: "direct_conversations",
  directMessageAttachments: "direct_message_attachments",
  directConversationPreferences: "direct_conversation_preferences",
  lostFoundItems: "lost_found_items",
  academicDates: "academic_dates",
  laundryStatus: "laundry_status",
  splitExpenses: "split_expenses",
  splitSharedExpenses: "split_shared_expenses",
  splitSharedSettlements: "split_shared_settlements",
  codingProfiles: "coding_profiles",
  sitePageViews: "site_page_views",
  busLiveShares: "bus_live_shares",
  gameEvents: "game_events",
  listeningRooms: "listening_rooms",
  listeningQueue: "listening_queue",
  listeningMessages: "listening_messages",
  listeningMembers: "listening_members",
  listeningHistory: "listening_history",
  listeningSkipVotes: "listening_skip_votes",
  gamePresence: "game_presence",
};
export const STORAGE_KEYS = {
  theme: "lnmiit-theme",
  themeEnabled: "dayboard-theme-enabled",
  sectionVisibility: "dayboard-section-visibility-v1",
  laundryToken: "dayboard-my-laundry-token-v1",
  curriculumBranch: "curriculum-branch",
  curriculumSemester: "curriculum-semester",
  splitSpend: "thedayboard-split-spend-v1",
  weather: "thedayboard-lnmiit-weather-v1",
  gamesTypingBest: "thedayboard-games-typing-best-v1",
  jamRoom: "thedayboard-jam-room-v1",
  // Last push subscription state synced to the server (endpoint + user +
  // laundry token), so the home page does not re-POST it on every load.
  pushSync: "thedayboard-push-sync-v1",
  swLastUpdateCheck: "thedayboard-sw-update-check-v1",
  wallpaper: "thedayboard-site-wallpaper-v1",
  wallpaperPersonal: "thedayboard-personal-wallpaper-v1",
  customisation: "thedayboard-site-customisation-v1",
};
// Wallpaper presets: Admin sets the site default; each person may
// override it in Profile (null = site default). Visuals in tokens.css.
export const WALLPAPER_THEMES = [
  { id: "doodle", label: "Doodle" },
  { id: "plain", label: "Plain" },
  { id: "sky", label: "Sky" },
  { id: "sage", label: "Blue" },
  { id: "blush", label: "Ink" },
];
export const DEFAULT_WALLPAPER_THEME = "doodle";
// site_settings keys holding the Admin-set sitewide customisation.
export const SITE_SETTING_KEYS = {
  wallpaperTheme: "site_wallpaper_theme",
  customisation: "site_customisation",
};
// Sitewide customisation (set in Admin -> Customisation; visuals live
// in styles/tokens.css as html[data-*] token overrides).
export const CUSTOMISATION_GROUPS = [
  { id: "accent", section: "Colour & surface", label: "Accent", hint: "Links, active tabs and sender chat bubbles.", options: [
    { id: "default", label: "Default" }, { id: "blue", label: "Blue" },
    { id: "sky", label: "Sky" }, { id: "mono", label: "Mono" } ] },
  { id: "glass", section: "Colour & surface", label: "Glass", hint: "How see-through every card and nav bar is.", options: [
    { id: "clear", label: "Clear" }, { id: "balanced", label: "Balanced" },
    { id: "solid", label: "Solid" } ] },
  { id: "blur", section: "Colour & surface", label: "Blur", hint: "Frosting strength behind glass. Light is faster on phones.", options: [
    { id: "light", label: "Light" }, { id: "default", label: "Default" },
    { id: "heavy", label: "Heavy" } ] },
  { id: "borders", section: "Colour & surface", label: "Borders", hint: "Edge strength on cards, inputs and tables.", options: [
    { id: "soft", label: "Soft" }, { id: "default", label: "Default" },
    { id: "strong", label: "Strong" } ] },
  { id: "contrast", section: "Colour & surface", label: "Text contrast", hint: "How strong secondary text reads.", options: [
    { id: "soft", label: "Soft" }, { id: "default", label: "Default" },
    { id: "high", label: "High" } ] },
  { id: "glow", section: "Colour & surface", label: "Glow", hint: "The soft halo around glass surfaces.", options: [
    { id: "off", label: "Off" }, { id: "soft", label: "Soft" },
    { id: "default", label: "Default" }, { id: "strong", label: "Strong" } ] },
  { id: "wallpaperdim", section: "Colour & surface", label: "Wallpaper dim", hint: "Calms the wallpaper behind everything.", options: [
    { id: "none", label: "None" }, { id: "soft", label: "Soft" },
    { id: "strong", label: "Strong" } ] },
  { id: "corners", section: "Shape & layout", label: "Corners", hint: "Roundness of cards, buttons and bubbles.", options: [
    { id: "less", label: "Less round" }, { id: "soft", label: "Soft" },
    { id: "round", label: "Extra round" } ] },
  { id: "buttons", section: "Shape & layout", label: "Buttons & pills", hint: "Full pill shape, or gentler rounded ends.", options: [
    { id: "pill", label: "Pill" }, { id: "rounded", label: "Rounded" } ] },
  { id: "width", section: "Shape & layout", label: "Content width", hint: "How wide pages stretch on big screens.", options: [
    { id: "narrow", label: "Narrow" }, { id: "default", label: "Default" },
    { id: "wide", label: "Wide" } ] },
  { id: "spacing", section: "Shape & layout", label: "Spacing", hint: "How much room cards and sections get.", options: [
    { id: "compact", label: "Compact" }, { id: "default", label: "Default" },
    { id: "comfy", label: "Comfy" } ] },
  { id: "text", section: "Shape & layout", label: "Text size", hint: "Bigger or smaller words across the site.", options: [
    { id: "compact", label: "Compact" }, { id: "default", label: "Default" },
    { id: "large", label: "Large" } ] },
  { id: "navcase", section: "Navigation & motion", label: "Top tabs", hint: "Capital letters or normal case in the top bar.", options: [
    { id: "caps", label: "ALL CAPS" }, { id: "normal", label: "Normal" } ] },
  { id: "docklabels", section: "Navigation & motion", label: "Dock labels", hint: "Words under the bottom dock icons on phones.", options: [
    { id: "show", label: "Show" }, { id: "hide", label: "Icons only" } ] },
  { id: "motion", section: "Navigation & motion", label: "Motion", hint: "Animation speed, or none at all.", options: [
    { id: "full", label: "Full" }, { id: "gentle", label: "Gentle" },
    { id: "off", label: "Off" } ] },
];
export const DEFAULT_CUSTOMISATION = Object.freeze({
  accent: "default", glass: "balanced", blur: "default", borders: "default",
  contrast: "default", glow: "default", wallpaperdim: "none",
  corners: "soft", buttons: "pill", width: "default", spacing: "default",
  text: "default", navcase: "caps", docklabels: "show", motion: "full",
});
// Web push (client side; server limits/TTLs live in api/push.js PUSH).
// One global opt-in per device covers laundry readiness, direct
// messages and admin broadcasts. There is no mess/meal push: meal
// reminders would need a per-device opt-in plus a scheduler that can
// fire at each meal time, neither of which exists yet.
export const PUSH = {
  apiUrl: "/api/push",
  serviceWorkerUrl: "/sw.js",
  maxLaundryToken: 999999,
  // Minimum gap between service-worker update checks triggered by the
  // tab returning to the foreground (load-time check is not throttled).
  swUpdateCheckMs: 5 * 60 * 1000,
};
// Weather is always LNMIIT, Jamdoli, Jaipur only (official coordinates
// 26.93641, 75.92381) — never the visitor's location.
export const WEATHER = {
  latitude: 26.93641,
  longitude: 75.92381,
  timezone: "Asia/Kolkata",
  apiUrl: "https://api.open-meteo.com/v1/forecast",
  cacheMs: 30 * 60 * 1000,
};
// The site's own origin is never hardcoded: auth redirects and
// invite links must return to whichever host served the page
// (custom domain, Vercel, Cloudflare, localhost). This module is
// also imported by serverless routes (api/_music-search.js,
// api/leetcode-stats.js), where there is no window — an unguarded
// read crashed those functions at import time, so search failed
// with a bare 500 on every host. Server code never uses the origin.
export const SITE_ORIGIN = typeof window !== "undefined" ? window.location.origin : "";
// External service URLs — single source of truth. Feature scripts
// import from here instead of repeating literals.
export const EXTERNAL_URLS = {
  codeforcesProfile: "https://codeforces.com/profile/",
  codeforcesApi: "https://codeforces.com/api/",
  leetcodeProfile: "https://leetcode.com/",
  leetcodeGraphql: "https://leetcode.com/graphql/",
  firebaseApp: "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js",
  firebaseFirestore: "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js",
  firestoreLaundryStatus: "https://firestore.googleapis.com/v1/projects/laundry-lnm/databases/(default)/documents/laundry/status",
  placementsApi: "https://placement27.vercel.app/api",
  supabaseUrl: "https://xlepegdbvdrtyvjzhgxm.supabase.co",
  supabaseLib: "https://esm.sh/@supabase/supabase-js@2",
  googleMapsSearch: "https://www.google.com/maps/search/?api=1&query=",
  googleMapsEmbed: "https://www.google.com/maps?q=",
  youtubeIframeApi: "https://www.youtube.com/iframe_api",
  youtubeDataApi: "https://www.googleapis.com/youtube/v3",
  youtubeWatch: "https://www.youtube.com/watch?v=",
  youtubeOembed: "https://www.youtube.com/oembed?format=json&url=",

  youtubeThumbnail: "https://i.ytimg.com/vi/",
};
// Bus Live Share: opt-in rider location, no history kept.
export const BUS_LIVE = {
  routes: ["LNMIIT \u2192 Raja Park", "LNMIIT \u2192 Ajmeri Gate", "Raja Park \u2192 LNMIIT", "Ajmeri Gate \u2192 LNMIIT"],
  expiryMs: 90 * 60 * 1000,
  staleMs: 2 * 60 * 1000,
  pollMs: 15 * 1000,
  minUpdateMs: 10 * 1000,
  mapZoom: 14,
};

// Jam: host-synced playback, rooms auto-expire.
export const LISTENING = {
  pastePlaceholder: "Paste a YouTube link",
  emptyText: "Nothing playing yet. Search for a song to play for everyone.",
  codeLength: 6,
  codeAlphabet: "0123456789",
  codeAttempts: 5,
  roomExpiryMs: 60 * 60 * 1000, // auto-close after 60 min inactivity
  driftThresholdSeconds: 1.5,
  driftCheckMs: 4000,
  clockMs: 500,
  pauseDelayMs: 600,
  // After (re)loading a video or force-syncing, local player events
  // are echoes of applying room state, not user intent. A joining
  // player's PAUSED/PLAYING at ~0 must never be written back to the
  // room (that reset the song for everyone). Events only count as
  // intent once the player has settled at the room position/state.
  applyingMs: 800,
  playerSettleGraceMs: 15 * 1000,
  // Anti-glitch: never seek/play-spam a buffering or autoplay-blocked
  // player. Repeated seekTo() while buffering restarts the buffer,
  // so playback loads/stops repeatedly and can stall completely.
  seekCooldownMs: 10 * 1000,
  playCommandCooldownMs: 10 * 1000,
  // Drift beyond this is a genuine jump (remote seek, same-track
  // restart, ENDED stall), not jitter: seek at once instead of
  // waiting out seekCooldownMs while the room plays elsewhere.
  largeDriftSeconds: 8,
  // A player error (embed-restricted/removed video) clears the
  // loaded marker so sync can retry, but no faster than this.
  playerErrorRetryMs: 10 * 1000,
  oembedTimeoutMs: 4000,
  adminReloadMs: 600,
  authRetryAttempts: 3,
  authRetryMs: 1200,
  maxMessages: 50,
  maxChatLength: 300,
  // YouTube is the only Jam provider (Spotify removed 2026-12-21).
  search: { label: "YouTube", endpoint: "/api/youtube-search", placeholder: "Search songs on YouTube", note: "Tap a result to play it here, synced for everyone." },
  searchMinLength: 2,
  searchMaxLength: 100,
  searchDebounceMs: 300,
  searchMaxResults: 8,
  searchMarket: "IN",
  // YouTube ranking: fetch a wider relevance pool for the campus
  // region, then re-rank by views/official signals (below) and
  // show searchMaxResults. Without this, only 8 US-region results
  // came back and lyrics/shorts uploads buried the original song.
  searchCandidateResults: 25,
  searchRelevanceLanguage: "en",
  searchRank: {
    relevanceWeight: 30,
    viewWeight: 40,
    titleMatchWeight: 15,
    officialWeight: 18,
    topicChannelWeight: 14,
    musicCategoryWeight: 6,
    musicCategoryId: "10",
    officialTerms: ["official music video", "official video", "official audio", "official song", "official"],
    officialChannelTerms: ["vevo", "official"],
    topicChannelSuffix: "- topic",
    // Derivative uploads sink unless the user searched for them.
    penaltyTerms: ["lyrics", "lyrical", "slowed", "reverb", "sped up", "nightcore",
      "8d audio", "bass boosted", "remix", "cover", "karaoke", "instrumental",
      "whatsapp status", "status video", "ringtone", "mashup"],
    penaltyWeight: 12,
    penaltyCap: 30,
    shortSeconds: 90,
    shortPenalty: 25,
    longSeconds: 15 * 60,
    longPenalty: 8,
    stopWords: ["official", "video", "audio", "song", "music", "full", "hd", "4k", "the"],
  },
  searchTimeoutMs: 8000,
  searchClientTimeoutMs: 15000,
  searchCacheMs: 10 * 60 * 1000,
  searchCacheMaxEntries: 100,
  searchRateLimit: 60,
  searchRateWindowMs: 60 * 1000,
  searchRateMaxBuckets: 1000,
  // Server-side credential (api/_music-search.js): treat env values
  // outside this length range (or containing whitespace) as
  // misconfigured rather than sending them upstream as a bare 502.
  searchCredentialMinLength: 16,
  searchCredentialMaxLength: 128,
  memberHeartbeatMs: 10 * 1000,
  createRoomRpc: "create_listening_room",
  requeueFeedbackMs: 2000,
  joinTimeoutMs: 10 * 1000,
  createTimeoutMs: 8 * 1000,
  createPollMs: 800,
  lobbyRefreshMs: 5000, // lobby polls for a room created on another device
  syncLabel: "Sync",
  syncingLabel: "Syncing…",
  syncedLabel: "Synced with the room.",
  syncFailedLabel: "Could not sync. Try again.",
  // Toggle/status reflect this device's actual player, not just the
  // room: autoplay can be blocked locally while the room is playing,
  // and a "Pause" button over a paused video reads as broken.
  playLabel: "Play",
  pauseLabel: "Pause",
  playingLabel: "Playing",
  pausedLabel: "Paused",
  localPausedLabel: "Paused on this device",
  localPlayingLabel: "Playing on this device",
  // A member who left/closed the tab stops heartbeating; count
  // them gone after ~3 missed beats so chips + vote-skip
  // denominator drop within seconds, not minutes.
  memberStaleMs: 35 * 1000,
  hostTransferStaleMs: 5 * 60 * 1000,
  maxHistory: 20,
};

// Games Corner settings.
export const GAMES = {
  presenceHeartbeatMs: 30 * 1000,
  presenceStaleMs: 90 * 1000,
  reactionMinDelayMs: 1200,
  reactionMaxDelayMs: 4500,
  stopTargetMinSeconds: 2,
  stopTargetMaxSeconds: 9.99,
  typingInitialSentences: 14,
  typingAppendSentences: 8,
  typingLookaheadChars: 700,
  profileLookupTimeoutMs: 4000,
  // Sentence bank: scripts/games-sentences.js (Games page only).
};
export const TIMEOUTS = { debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000, messageActionsHideMs: 3000, messageToastMs: 8000 };
export const LIMITS = { messagePageSize: 50, searchResults: 20, accessLogPageSize: 200, accessLogExportBatchSize: 500, messageToastsMax: 3 };
// Chat photos: compress on selection so send + receive are fast; decode-wait
// cap so photos paint with the messages without ever hanging the thread.
export const MESSAGES = { photoMaxDimension: 1600, photoCompressAboveBytes: 350 * 1024, photoQuality: 0.82, photoDecodeWaitMs: 1500 };
if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, STORAGE_KEYS, WALLPAPER_THEMES, DEFAULT_WALLPAPER_THEME, CUSTOMISATION_GROUPS, DEFAULT_CUSTOMISATION, TIMEOUTS, LIMITS, MESSAGES, WEATHER, EXTERNAL_URLS, BUS_LIVE, GAMES, LISTENING, PUSH };
}
