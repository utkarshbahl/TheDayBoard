// Central constants — single source of truth for table names, setting
// keys, storage keys, timeouts and limits. Import from here instead of
// repeating literals. (Site identity/links live in site-config.js.)
export const TABLES = {
  siteSettings: "site_settings",
  userProfiles: "user_profiles",
  sectionVisibility: "site_section_visibility",
  directConversationPreferences: "direct_conversation_preferences",
  retentionCleanupRuns: "retention_cleanup_runs",
  lifetimeStatCounters: "lifetime_stat_counters",
  lostFoundItems: "lost_found_items",
  lostFoundWatches: "lost_found_watches",
  academicDates: "academic_dates",
  laundryStatus: "laundry_status",
  codingProfiles: "coding_profiles",
  sitePageViews: "site_page_views",
  gameEvents: "game_events",
  listeningRooms: "listening_rooms",
  listeningQueue: "listening_queue",
  listeningMessages: "listening_messages",
  listeningMembers: "listening_members",
  listeningHistory: "listening_history",
  jamPlaylistItems: "jam_playlist_items",
  listeningSkipVotes: "listening_skip_votes",
  listeningQueueVotes: "listening_queue_votes",
  gamePresence: "game_presence",
  userPresence: "user_presence",
  gamePersonalBestRecords: "game_personal_best_records",
  gameStreakRecords: "game_streak_records",
  jamChatRooms: "jam_chat_rooms",
  clientErrorEvents: "client_error_events",
};
// Supabase RPC names, storage buckets and realtime channel names —
// single source of truth, same rule as TABLES above.
export const RPCS = {
  adminCloseJamRoom: "admin_close_jam_room",
  adminDeleteUser: "admin_delete_user",
  adminJamRooms: "admin_jam_rooms",
  adminJamStats: "admin_jam_stats",
  recordJamMultiSpeakerUse: "record_jam_multi_speaker_use",
  adminJamMultiSpeakerStats: "admin_jam_multi_speaker_stats",
  adminJamQueueVoteStats: "admin_jam_queue_vote_stats",
  jamQueuePlayNext: "jam_queue_play_next",
  adminJamQueuePlayNextStats: "admin_jam_queue_play_next_stats",
  recordJamQueueAgain: "record_jam_queue_again",
  adminJamQueueAgainStats: "admin_jam_queue_again_stats",
  recordJamReplay: "record_jam_replay",
  recordJamSleepTimer: "record_jam_sleep_timer",
  adminJamSleepTimerStats: "admin_jam_sleep_timer_stats",
  loadJamPlaylist: "load_jam_playlist",
  adminJamReplayStats: "admin_jam_replay_stats",
  recordDatesCalendarDownload: "record_dates_calendar_download",
  adminDatesCalendarStats: "admin_dates_calendar_stats",
  recordLostFoundShare: "record_lost_found_share",
  adminLostFoundShareStats: "admin_lost_found_share_stats",
  adminLostFoundWatchStats: "admin_lost_found_watch_stats",
  recordMessMenuShare: "record_mess_menu_share",
  adminMessMenuShareStats: "admin_mess_menu_share_stats",
  recordBusShare: "record_bus_share",
  adminBusShareStats: "admin_bus_share_stats",
  recordLaundryShare: "record_laundry_share",
  adminLaundryShareStats: "admin_laundry_share_stats",
  adminListAccessLogs: "admin_list_access_logs",
  adminRetentionStats: "admin_retention_stats",
  adminRunRetentionCleanup: "admin_run_retention_cleanup",
  adminLifetimeStats: "admin_lifetime_stats",
  adminGamePlayerStats: "admin_game_player_stats",
  recordSigninStat: "record_signin_stat",
  adminSigninStats: "admin_signin_stats",
  adminListPushSubscriptions: "admin_list_push_subscriptions",
  adminListUsers: "admin_list_users",
  adminResetPushSubscriptions: "admin_reset_push_subscriptions",
  adminAppDownloadStats: "admin_app_download_stats",
  adminSiteCounts: "admin_site_counts",
  adminOnlineUsers: "admin_online_users",
  touchUserPresence: "touch_user_presence",
  leaveUserPresence: "leave_user_presence",
  adminSetUserRole: "admin_set_user_role",
  adminUpdateUserProfile: "admin_update_user_profile",
  adminWallpaperThemeStats: "admin_wallpaper_theme_stats",
  checkUsernameAvailable: "check_username_available",
  codingLeaderboardProfiles: "coding_leaderboard_profiles",
  deleteDirectConversation: "delete_direct_conversation",
  ensureMyUsername: "ensure_my_username",
  getSiteTrafficAnalytics: "get_site_traffic_analytics",
  listDirectConversations: "list_direct_conversations",
  logUserAccess: "log_user_access",
  markDirectConversationRead: "mark_direct_conversation_read",
  transferListeningHost: "transfer_listening_host",
  createListeningRoom: "create_listening_room",
  recordJamLyricsUse: "record_jam_lyrics_use",
  myGamePersonalBests: "my_game_personal_bests",
  adminGamePersonalBestStats: "admin_game_personal_best_stats",
  myGameStreak: "my_game_streak",
  adminGameStreakStats: "admin_game_streak_stats",
  startJamInChat: "start_jam_in_chat",
  recordJamChatJoin: "record_jam_chat_join",
  recordCodingCompare: "record_coding_compare",
  adminCodingCompareStats: "admin_coding_compare_stats",
  recordClientError: "record_client_error",
  adminClientErrors: "admin_client_errors",
};
export const BUCKETS = {
  avatars: "avatars",
  lostFoundPhotos: "lost-found-photos",
};
export const CHANNELS = {
  adminJam: "admin-jam",
  callCaptionsLive: "call-captions-live",
  userPresenceLive: "user-presence-live",
  adminPresenceLive: "admin-presence-live",
  lostFoundWatchLive: "lost-found-watch-live",
};
// Account roles live in auth app_metadata (server-set only). The laundry
// staff desk admits exactly these roles; RLS on laundry_status enforces
// the same list for the actual update.
// Admin console sections: one type of control per section, grouped
// for the section dropdowns. panelId is the DOM panel that section
// shows; aliases keep old saved/hash section names working.
export const ADMIN_SECTION_GROUPS = [
  { label: "Dashboard", sections: [
    { id: "traffic", label: "Overview", panelId: "adminOverviewSection" },
    { id: "traffic-stats", label: "Traffic", panelId: "adminTrafficSection" },
  ] },
  { label: "People", sections: [
    { id: "users", label: "Users", panelId: "usersAdminPanel" },
    { id: "roles", label: "Roles", panelId: "rolesAdminPanel" },
    { id: "logs", label: "Access Logs", panelId: "accessLogsPanel" },
  ] },
  { label: "Social", sections: [
    { id: "jam", label: "Jam Rooms", panelId: "jamAdminPanel" },
    { id: "jam-controls", label: "Jam Controls", panelId: "jamControlsAdminPanel" },
    { id: "jam-stats", label: "Jam Stats", panelId: "jamStatsAdminPanel" },
    { id: "games", label: "Games Stats", panelId: "gamesStatsPanel" },
  ] },
  { label: "Campus", sections: [
    { id: "laundry", label: "Laundry", panelId: "laundryAdminPanel" },
    { id: "mess", label: "Mess", panelId: "messAdminPanel" },
    { id: "bus", label: "Bus", panelId: "busAdminPanel" },
    { id: "lost-found", label: "Lost & Found", panelId: "lostFoundAdminPanel" },
  ] },
  { label: "Academics", sections: [
    { id: "curriculum", label: "Curriculum", panelId: "curriculumAdminPanel" },
    { id: "dates", label: "Holidays & Dates", panelId: "datesAdminPanel" },
  ] },
  { label: "Website", sections: [
    { id: "visibility", label: "Page Access", panelId: "sectionVisibilityPanel" },
    { id: "notices", label: "Page Notices", panelId: "noticesAdminPanel" },
    { id: "features", label: "Feature Toggles", panelId: "featuresAdminPanel" },
    { id: "customisation", label: "Customisation", panelId: "customisationAdminPanel" },
    { id: "order", label: "Navigation Order", panelId: "orderAdminPanel" },
    { id: "identity", label: "Site Identity", panelId: "settingsAdminPanel" },
    { id: "profile-rules", label: "Profile Rules", panelId: "profileRulesAdminPanel" },
    { id: "announcement", label: "Announcement", panelId: "announcementAdminPanel" },
    { id: "push", label: "Push Notifications", panelId: "pushAdminPanel" },
    { id: "health", label: "System Health", panelId: "healthAdminPanel" },
  ] },
];
export const ADMIN_SECTION_ALIASES = { monitor: "traffic", settings: "identity" };
export const ROLES = {
  admin: "admin",
  laundryStaff: "laundry_staff",
  staffDesk: ["admin", "laundry_staff"],
};
// Central theme resolution — the ONLY order anywhere (pre-paint inline
// snippets and the classic site-shell mirror this; keep in sync):
// theme disabled -> light; saved user choice; cached Admin default_theme;
// THEME.default. Default matches the Admin-seeded default_theme (dusk) so a
// first-ever visit paints dark immediately instead of light-then-flip.
export const THEME = { default: "dusk", light: "light", dusk: "dusk" };
export const resolveInitialTheme = () => {
  try {
    if (localStorage.getItem(STORAGE_KEYS.themeEnabled) === "false") return THEME.light;
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    if (saved === THEME.dusk || saved === THEME.light) return saved;
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.siteSettingsCache) || "null");
    if (cached?.theme_enabled === "false") return THEME.light;
    if (cached?.default_theme === THEME.dusk || cached?.default_theme === THEME.light) {
      return cached.default_theme;
    }
  } catch {}
  return THEME.default;
};
export const STORAGE_KEYS = {
  theme: "lnmiit-theme",
  themeEnabled: "dayboard-theme-enabled",
  sectionVisibility: "dayboard-section-visibility-v1",
  laundryToken: "dayboard-my-laundry-token-v1",
  curriculumBranch: "curriculum-branch",
  curriculumSemester: "curriculum-semester",
  weather: "thedayboard-lnmiit-weather-v1",
  gamesTypingBest: "thedayboard-games-typing-best-v1",
  gamesWordBest: "thedayboard-games-word-best-v1",
  gamesTriviaBest: "thedayboard-games-trivia-best-v1",
  gamesMemoryBest: "thedayboard-games-memory-best-v1",
  gamesMergeBest: "thedayboard-games-merge-best-v1",
  gamesSnakeBest: "thedayboard-games-snake-best-v1",
  gamesMinesBest: "thedayboard-games-mines-best-v1",
  jamRoom: "thedayboard-jam-room-v1",
  jamRecentRooms: "thedayboard-jam-recent-rooms-v1",
  busWalkBuffer: "thedayboard-bus-walk-buffer-v1",
  jamMultiSpeaker: "thedayboard-jam-multi-speaker-v1",
  jamRoomState: "thedayboard-jam-room-state-v1",
  codingStatsCache: "dayboard-coding-stats-v844",
  // Last push subscription state synced to the server (endpoint + user +
  // laundry token), so the home page does not re-POST it on every load.
  pushSync: "thedayboard-push-sync-v1",
  swLastUpdateCheck: "thedayboard-sw-update-check-v1",
  wallpaper: "thedayboard-site-wallpaper-v1",
  wallpaperPersonal: "thedayboard-personal-wallpaper-v1",
  customisation: "thedayboard-site-customisation-v1",
  academicHelpView: "academic-help-view",
  adminSection: "dayboard-admin-section",
  announcementDismissed: "dayboard-announcement-dismissed-v2",
  siteSettingsCache: "dayboard-site-settings-v1",
  lastGoogleAccount: "thedayboard-last-google-account-v1",
  suppressGoogleOneTap: "thedayboard-suppress-google-one-tap-v1",
  busScheduleCache: "thedayboard-bus-schedule-v1",
  messMenuCache: "thedayboard-mess-menu-v1",
  laundryReadyTokenCache: "thedayboard-laundry-ready-token-v1",
  messMenuCacheAt: "thedayboard-mess-menu-at-v1",
  busScheduleCacheAt: "thedayboard-bus-schedule-at-v1",
  laundryReadyTokenCacheAt: "thedayboard-laundry-ready-token-at-v1",
  cgpaGrades: "thedayboard-cgpa-grades-v1",
  gradeCutoffsCache: "thedayboard-grade-cutoffs-v1",
  pinnedServices: "dayboard-pinned-services",
  navOrder: "dayboard-nav-order-v1",
  lastAccessLog: "dayboard-last-access-log-v1",
  authRequired: "dayboard-auth-required",
  campusSessionId: "lnmiit-campus-session-id",
  profileCache: "dayboard-user-profile-v1",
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
  announcementExpires: "announcement_expires",
  announcementImportant: "announcement_important",
  announcementLink: "announcement_link",
  announcementText: "announcement_text",
  announcementVisible: "announcement_visible",
  androidApkUrl: "android_apk_url",
  busNotice: "bus_notice",
  busScheduleData: "bus_schedule_data",
  busShareEnabled: "bus_share_enabled",
  curriculumData: "curriculum_data",
  datesCalendarDownloadEnabled: "dates_calendar_download_enabled",
  defaultTheme: "default_theme",
  homeDashboardEnabled: "home_dashboard_enabled",
  jamMiniPlayerEnabled: "jam_mini_player_enabled",
  jamMultiSpeakerEnabled: "jam_multi_speaker_enabled",
  jamLyricsEnabled: "jam_lyrics_enabled",
  jamQueueVotingEnabled: "jam_queue_voting_enabled",
  jamQueueDragEnabled: "jam_queue_drag_enabled",
  jamQueueAgainEnabled: "jam_queue_again_enabled",
  jamReplayEnabled: "jam_replay_enabled",
  jamSleepTimerEnabled: "jam_sleep_timer_enabled",
  jamQueuePlayNextEnabled: "jam_queue_play_next_enabled",
  jamQrEnabled: "jam_qr_enabled",
  jamRecentRoomsEnabled: "jam_recent_rooms_enabled",
  busLeaveByEnabled: "bus_leave_by_enabled",
  laundryNotifyEnabled: "laundry_notify_enabled",
  codingCompareEnabled: "coding_compare_enabled",
  gamesStreaksEnabled: "games_streaks_enabled",
  gamesPersonalBestsEnabled: "games_personal_bests_enabled",
  laundryNotice: "laundry_notice",
  laundryShareEnabled: "laundry_share_enabled",
  lostFoundSubmissionsEnabled: "lost_found_submissions_enabled",
  lostFoundShareEnabled: "lost_found_share_enabled",
  lostFoundWatchEnabled: "lost_found_watch_enabled",
  messMenuData: "mess_menu_data",
  messMenuShareEnabled: "mess_menu_share_enabled",
  navOrder: "nav_order",
  placementsNotice: "placements_notice",
  operationalRetentionEnabled: "operational_retention_enabled",
  operationalRetentionDays: "operational_retention_days",
  googleOneTapEnabled: "google_one_tap_enabled",
  profileAvatarUploadsEnabled: "profile_avatar_uploads_enabled",
  profileSetupRequired: "profile_setup_required",
  pushNotificationsEnabled: "push_notifications_enabled",
  siteCredit: "site_credit",
  siteName: "site_name",
  themeEnabled: "theme_enabled",
};
// About page app-download copy. Android APK is hosted by this site
// (api/android-app.js); Admin android_apk_url can override the URL.
export const APP_DOWNLOAD = {
  androidUrl: "/api/android-app",
  androidComingSoon: "Coming soon",
  androidReady: "Download APK",
  downloadCountLabel: "App downloads",
  // Admin Overview counts (admin_site_counts RPC keys -> labels).
  adminCounts: [
    ["appDownloads", "App downloads"],
    ["onlineNow", "Online now"],
    ["pushDevices", "Alerts devices"],
    ["activeJamRooms", "Jam rooms live"],
    ["gamesPlaysToday", "Game plays today"],
    ["lostFoundOpen", "Lost & Found open"],
  ],
  androidNote: "The Android app runs the live website, so it updates as soon as the website does. Push notifications work after you allow them in the app.",
  iphoneSteps: ["Open this site in Safari.", "Tap Share.", "Tap Add to Home Screen, then Add."],
  iphoneNote: "The iPhone app runs the live website and updates automatically. Allow notifications when asked for push alerts.",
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
  { id: "glassstyle", section: "Colour & surface", label: "Glass style", hint: "Liquid glass look on every card and nav bar.", options: [
    { id: "default", label: "Default" }, { id: "prism", label: "Prism Warp" },
    { id: "dome", label: "Deep Dome" }, { id: "crystal", label: "Clear Crystal" },
    { id: "frost", label: "Frost Veil" } ] },
  { id: "blur", section: "Colour & surface", label: "Blur", hint: "Frosting strength behind glass. Light is faster on phones.", options: [
    { id: "light", label: "Light" }, { id: "default", label: "Default" },
    { id: "heavy", label: "Heavy" } ] },
  { id: "borders", section: "Colour & surface", label: "Borders", hint: "Edge strength on cards, inputs and tables.", options: [
    { id: "soft", label: "Soft" }, { id: "default", label: "Default" },
    { id: "strong", label: "Strong" } ] },
  { id: "contrast", section: "Colour & surface", label: "Text contrast", hint: "How strong secondary text reads.", options: [
    { id: "soft", label: "Soft" }, { id: "default", label: "Default" },
    { id: "high", label: "High" } ] },
  { id: "glow", section: "Colour & surface", label: "Border glow", hint: "The soft halo and lit edge around glass surfaces.", options: [
    { id: "off", label: "Off" }, { id: "default", label: "Default" },
    { id: "strong", label: "Strong" } ] },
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
  { id: "spacing", section: "Shape & layout", label: "Spacing", hint: "Every gap, margin and padding on the site, together.", options: [
    { id: "compact", label: "Compact" }, { id: "default", label: "Default" },
    { id: "comfy", label: "Comfy" } ] },
  { id: "text", section: "Shape & layout", label: "Text size", hint: "Bigger or smaller words across the site.", options: [
    { id: "compact", label: "Compact" }, { id: "default", label: "Default" },
    { id: "large", label: "Large" } ] },
  { id: "navcase", section: "Navigation", label: "Top tabs", hint: "Capital letters or normal case in the top bar.", options: [
    { id: "caps", label: "ALL CAPS" }, { id: "normal", label: "Normal" } ] },
  { id: "docklabels", section: "Navigation", label: "Dock labels", hint: "Words under the bottom dock icons on phones.", options: [
    { id: "show", label: "Show" }, { id: "hide", label: "Icons only" } ] },
];
export const DEFAULT_CUSTOMISATION = Object.freeze({
  accent: "default", glass: "balanced", glassstyle: "default", blur: "default", borders: "default",
  contrast: "default", glow: "default", wallpaperdim: "none",
  corners: "soft", buttons: "pill", width: "default", spacing: "default",
  text: "default", navcase: "caps", docklabels: "show",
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
  // Honest alerts-button states: "on" requires BOTH a live subscription
  // AND granted notification permission. A leftover subscription with
  // permission denied/default is stale and must never read as on.
  labels: {
    on: "Alerts on",
    blocked: "Alerts blocked",
    enable: "Enable alerts",
    paused: "Alerts paused",
    off: "Alerts off",
    loading: "Loading alerts...",
    unavailable: "Alerts unavailable",
    retry: "Try again",
    addApp: "Add app for alerts",
  },
  // Mirror of LIVE.swUpdateCheckMs: minimum gap between any
  // service-worker update checks (load or foreground return).
  swUpdateCheckMs: 5 * 60 * 1000,
};
// Weather is always LNMIIT, Jamdoli, Jaipur only (official coordinates
// 26.93641, 75.92381) — never the visitor's location.
export const WEATHER = {
  latitude: 26.93641,
  longitude: 75.92381,
  timezone: "Asia/Kolkata",
  apiUrl: "https://api.open-meteo.com/v1/forecast",
  cacheMs: 5 * 60 * 1000,
};
// The site's own origin is never hardcoded: auth redirects and
// invite links must return to whichever host served the page
// (custom domain, Vercel, Cloudflare, localhost). This module is
// also imported by serverless routes (api/_music-search.js,
// api/codeforces-stats.js), where there is no window — an unguarded
// read crashed those functions at import time, so search failed
// with a bare 500 on every host. Server code never uses the origin.
export const SITE_ORIGIN = typeof window !== "undefined" ? window.location.origin : "";
// External service URLs — single source of truth. Feature scripts
// import from here instead of repeating literals.
export const EXTERNAL_URLS = {
  codeforcesProfile: "https://codeforces.com/profile/",
  codeforcesProfileMirrors: ["https://codeforces.com/profile/", "https://codeforces.me/profile/", "https://m1.codeforces.com/profile/", "https://nt.rbtree.workers.dev/profile/", "https://cf.m27.workers.dev/profile/"],
  codeforcesApi: "https://codeforces.com/api/",
  codeforcesStatsApi: "/api/codeforces-stats",
  codeforcesProblemReader: "https://r.jina.ai/",
  codeforcesStatementDataset: "https://datasets-server.huggingface.co/filter?dataset=open-r1/codeforces&config=default&split=train&offset=0&length=1&where=",
  firebaseApp: "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js",
  firebaseFirestore: "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js",
  firestoreLaundryStatus: "https://firestore.googleapis.com/v1/projects/laundry-lnm/databases/(default)/documents/laundry/status",
  placementsApi: "https://placement27.vercel.app/api",
  supabaseUrl: "https://xlepegdbvdrtyvjzhgxm.supabase.co",
  supabasePublishableKey: "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2",
  supabaseLib: "https://esm.sh/@supabase/supabase-js@2",
  supabaseLibFallbacks: ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm", "https://unpkg.com/@supabase/supabase-js@2/dist/module/index.js"],
  supabaseOrigin: "https://xlepegdbvdrtyvjzhgxm.supabase.co",
  googleIdentityScript: "https://accounts.google.com/gsi/client",
  googleAccountsOrigin: "https://accounts.google.com",
  googleMapsSearch: "https://www.google.com/maps/search/?api=1&query=",
  googleMapsEmbed: "https://www.google.com/maps?q=",
  youtubeIframeApi: "https://www.youtube.com/iframe_api",
  youtubeDataApi: "https://www.googleapis.com/youtube/v3",
  youtubeWatch: "https://www.youtube.com/watch?v=",
  youtubeEmbed: "https://www.youtube.com/embed/",
  youtubeOembed: "https://www.youtube.com/oembed?format=json&url=",

  youtubeThumbnail: "https://i.ytimg.com/vi/",
};
// API rate limits (v829): per-client, per-minute abuse brake on every
// server route. Serverless instances do not share memory, so this
// stops hammering from one client/instance; it is not a hard quota.
// Push mirrors these values server-side in api/push.js (CommonJS).
export const RATE_LIMITS = {
  windowMs: 60 * 1000,
  maxBuckets: 5000,
  routes: {
    codeforcesStats: { limit: 60 },
    codeforcesProblems: { limit: 60 },
    androidApp: { limit: 20 },
    appIcon: { limit: 240 },
    musicSearchIp: { limit: 120 },
    pushStatus: { limit: 120 },
    pushSubscribe: { limit: 30 },
    pushMessage: { limit: 60 },
    pushLaundry: { limit: 30 },
    pushBroadcast: { limit: 10 },
  },
};
// Client error monitoring (v829): uncaught errors + unhandled
// rejections are reported (message/page/source only, never user
// content) so breakage is visible in Admin > System Health instead
// of only via screenshots. Deduped and capped per page load.
export const MONITORING = {
  maxReportsPerPage: 5,
  messageMaxLength: 500,
  sourceMaxLength: 300,
  pageMaxLength: 200,
  adminPageSize: 25,
  labels: {
    title: "Recent errors",
    blurb: "Uncaught errors reported by open pages. Message, page and time only — no user content is collected.",
    empty: "No errors reported. ",
    loadMore: "Load more errors",
    today: "Errors today",
    week: "Errors (7 days)",
    total: "Errors (all time)",
  },
};
// Google sign-in. The client ID is a public OAuth identifier (the
// secret stays in Supabase/Google only). One Tap uses Google Identity
// Services + Supabase signInWithIdToken with a per-attempt nonce; the
// existing redirect OAuth flow remains the fallback everywhere.
export const AUTH = {
  googleClientId: "810427074361-sg065er33fhrnu0bp88712vfnvt08aoe.apps.googleusercontent.com",
  googleOneTapDefaultEnabled: true,
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: true,
  oneTap: {
    autoSelectWithHint: true,
    cancelOnTapOutside: false,
    useFedcmForPrompt: true,
    itpSupport: true,
    context: "signin",
  },
  labels: {
    oneTapFailed: "One Tap could not finish. Use Continue with Google.",
    oauthFailed: "Google sign-in could not be started.",
    adminTitle: "Google One Tap",
    adminDetail: "On-page Google sign-in on the sign-in page. Continue with Google redirect stays as fallback.",
    adminStatsTitle: "Sign-in stats (lifetime)",
  },
  adminStats: [
    ["one_tap_shown", "One Tap shown"],
    ["one_tap_success", "One Tap success"],
    ["oauth_started", "Google redirect started"],
    ["oauth_success", "Google redirect success"],
  ],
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
  searchTimeoutMs: 4000,
  searchClientTimeoutMs: 15000,
  searchCacheMs: 5 * 60 * 1000,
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
  // Mobile autoplay: switching sections is a full page load, so the
  // new YouTube iframe has no user gesture on that page and iOS
  // blocks unmuted autoplay (the song sits paused). Resume muted
  // first (allowed inline), try to unmute, and if the browser
  // refuses, the first tap anywhere on the page restores sound
  // synchronously inside that tap. A local autoplay pause must
  // never be written back as a room pause.
  autoplay: {
    touchPointerQuery: "(pointer: coarse)",
    resumeVolume: 100,
    unmuteCheckMs: 700,
    recoveryCooldownMs: 1000,
  },
  // Handy bar shown on other sections while in a room (right-side
  // vertical bar centred like the left rail on desktop, above the
  // dock on mobile).
  mini: {
    ariaLabel: "Jam controls",
    nextLabel: "Next",
    openLabel: "Open room",
    leaveLabel: "Leave",
    // Last known room state is cached for the tab so playback can
    // resume on the next section immediately, before the room row
    // is re-fetched and reconciled.
    snapshotMaxAgeMs: 10 * 60 * 1000,
  },
  // Multi-speaker: one device, many outputs (Bluetooth + aux +
  // built-in) at the same time. Honest limits: a YouTube iframe is
  // cross-origin, so the site cannot capture or route its audio
  // per-speaker (setSinkId exists only on media elements). Real
  // routes are a local audio file, or capturing another tab's audio
  // (Chrome/Edge desktop) and copying it to each selected output.
  multiSpeaker: {
    title: "Surround",
    intro: "Search a song and play it here.",
    youtubeNote: "Plays on your default speaker. All speakers is under Advanced.",
    youtubeTitle: "YouTube song",
    youtubePlaceholder: "Search a song or paste a YouTube link",
    youtubeSearchLabel: "Search",
    youtubePlayLabel: "Play here",
    youtubeSearchingText: "Searching…",
    youtubeNoResultsText: "No songs found. Try another search.",
    youtubeSearchFailedText: "Search failed. Paste a YouTube link instead.",
    youtubeEmptyText: "Search a song or paste a YouTube link first.",
    advancedTitle: "All speakers (advanced)",
    advancedNote: "Bluetooth + aux + built-in together.",
    aliasPrefixes: ["Default - ", "Communications - "],
    aliasIds: ["default", "communications"],
    showSpeakersLabel: "Show my speakers",
    addSpeakerLabel: "Add a speaker",
    refreshLabel: "Refresh speakers",
    permissionNote: "Speaker names need microphone permission once — it is only used to read device names, nothing is recorded.",
    noSpeakersText: "No speakers found yet. Connect Bluetooth/aux, then refresh.",
    unsupportedText: "This browser cannot choose audio outputs, so all-speaker playback needs Chrome or Edge on desktop/Android. YouTube above still plays normally.",
    defaultLabel: "System default",
    speakerFallback: "Speaker",
    testLabel: "Test",
    volumeLabel: "Volume",
    delayLabel: "Delay",
    delayUnit: "ms",
    fileLabel: "Play an audio file",
    tabLabel: "Share this tab's audio",
    stopLabel: "Stop",
    playingLabel: "Playing on",
    speakersUnit: "speakers",
    selectFirstText: "Tick at least one speaker first.",
    fileFirstText: "Choose an audio file first.",
    noTabAudioText: "No audio was shared.",
    captureFailedText: "Sharing was cancelled or is not supported here.",
    playFailedText: "Could not start playback on the selected speakers.",
    eqTitle: "EQ & audio settings",
    eqPresets: [
      { id: "flat", label: "Flat", gains: [0, 0, 0, 0, 0] },
      { id: "bass", label: "Bass", gains: [7, 4, 0, -1, -2] },
      { id: "vocal", label: "Vocal", gains: [-3, -1, 4, 4, 1] },
      { id: "party", label: "Party", gains: [6, 3, -1, 2, 5] },
      { id: "night", label: "Night", gains: [-4, -2, 1, -2, -6] },
    ],
    eqBands: [
      { label: "60 Hz", frequency: 60, type: "lowshelf" },
      { label: "250 Hz", frequency: 250, type: "peaking" },
      { label: "1 kHz", frequency: 1000, type: "peaking" },
      { label: "4 kHz", frequency: 4000, type: "peaking" },
      { label: "12 kHz", frequency: 12000, type: "highshelf" },
    ],
    eqMinDb: -12,
    eqMaxDb: 12,
    eqQ: 1,
    masterVolumeLabel: "Master volume",
    loopLabel: "Loop file",
    testToneHz: 440,
    testToneMs: 700,
    testToneGain: 0.15,
    maxDelayMs: 500,
    defaultVolume: 1,
  },
  lyrics: {
    title: "Lyrics", showLabel: "Show lyrics", hideLabel: "Hide lyrics",
    loadingText: "Finding lyrics…", notFoundText: "Lyrics not found for this song yet.",
    plainText: "Plain lyrics (no timing for this song).", sourceText: "Lyrics via LRCLIB",
    searchApiUrl: "https://lrclib.net/api/search", getApiUrl: "https://lrclib.net/api/get",
    timeoutMs: 8000, cacheMaxEntries: 50, lineOffsetSeconds: 0,
    unavailableText: "Lyrics are currently unavailable.", instrumentalText: "Instrumental track.",
  },
  // Queue song voting + drag reorder: vote for a queued song and
  // the most-voted song plays next (queue order breaks ties, and
  // dragging / the up-down buttons set that order).
  queue: {
    voteLabel: "Vote",
    playsNextLabel: "Top voted · plays next",
    dragLabel: "Drag to reorder",
    dragHint: "Drag songs to reorder. Vote for a song and the most-voted plays next, unless someone taps Play next — that song goes first and voting picks up again after it.",
    voteFailedText: "Vote could not be counted.",
    // Play next: one designated song per room, set by any member.
    // It overrides queue voting for the next song only; after it
    // plays, the most-voted song is next again. Tapping Play next
    // on another song replaces the designated one.
    playNext: {
      label: "Play next",
      activeLabel: "Playing next ✓",
      designatedLabel: "Plays next",
      setByLabel: "set by",
      doneText: "That song will play next, ahead of the votes.",
      failedText: "Could not set that song to play next.",
      offText: "Play next is currently turned off.",
    },
    reorderFailedText: "Could not reorder the queue.",
    // Recently played one-tap re-queue ("Queue again").
    historyTitle: "Recently played",
    historyEmptyText: "Nothing played yet.",
    againLabel: "Queue again",
    againBusyLabel: "Queueing…",
    againDoneLabel: "Queued ✓",
    againAlreadyLabel: "Already queued",
    againFailedLabel: "Could not queue",
    sortStep: 1000,
    etaLabel: "in ~{time}",
    nextEtaLabel: "up next",
  },
  // One-tap replay of the current song for the whole room:
  // restarts it from 0, synced, instead of re-queueing it.
  replay: {
    label: "Play again",
    busyLabel: "Restarting…",
    doneText: "Playing again from the start for everyone.",
    failedText: "Could not restart the song. Try again.",
  },
  qr: { label: "Show QR", hideLabel: "Hide QR", hint: "Scan to join this room", failedText: "QR could not load. Share the code instead." },
  recentRooms: { title: "Recent rooms", clearLabel: "Clear", rejoinLabel: "Rejoin", hostLabel: "Host {host}", max: 5 },
  // Sleep timer: anyone in the room can set it; the countdown is
  // shared on the room row, but only the setter's own device
  // pauses playback when it ends, and only while they are still
  // in the room. If they have left, music honestly keeps playing.
  sleepTimer: {
    label: "Sleep timer",
    optionsMinutes: [15, 30, 60],
    optionLabel: "{minutes}m",
    offLabel: "Off",
    cancelLabel: "Cancel",
    countdownText: "{time} left · set by {handle}",
    endedText: "Sleep timer ended · {handle} is not here, so music keeps playing",
    setText: "Sleep timer set for {minutes} minutes. Music pauses for everyone when it ends, as long as you stay in the room.",
    cancelledText: "Sleep timer cancelled.",
    pausedText: "Sleep timer ended. Music paused for everyone.",
    staleText: "That sleep timer ended while you were away, so music kept playing.",
    failedText: "Could not set the sleep timer. Try again.",
    // Setter returning long after the deadline clears it without
    // pausing; only a deadline crossed while present pauses.
    graceMs: 60 * 1000,
    minuteMs: 60 * 1000,
  },

  hostTransferStaleMs: 5 * 60 * 1000,
};

// Games Corner settings.
export const GAMES = {
  stageSelector: ".game-stage", stageRecenterMs: 150,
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
  typingTickMs: 250,
  playerNameMax: 24,
  wordGuesses: 6, wordLength: 5,
  wordBank: ["apple","brave","cloud","dance","eagle","flame","grape","house","ivory","jewel","karma","lemon","mango","night","ocean","piano","queen","river","solar","tiger","umbra","vivid","water","xenon","yield","zebra","amber","basil","cabin","delta","ember","frost","globe","harbor","inlet","jolly","koala","lunar","maple","noble","olive","pearl","quilt","ridge","salsa","tulip","urban","velvet","willow","yonder","zephyr","atlas","birch","cider","drift","elbow","fern","gecko","hazel","iris","jade","kiosk","lotus","misty","north","onyx","plaza","quest","robin","sable","topaz","ultra","vapor","waltz","youth","zinc","arrow","bloom","comet","dune","echo","flint","grove","haven"],
  triviaRounds: 10, triviaSeconds: 15,
  triviaQuestions: [
    ["Which planet is known as the Red Planet?",["Venus","Mars","Jupiter","Mercury"],1],
    ["What is the chemical symbol for gold?",["Ag","Fe","Au","Pb"],2],
    ["How many sides does a hexagon have?",["5","6","7","8"],1],
    ["Which ocean is the largest?",["Atlantic","Indian","Arctic","Pacific"],3],
    ["Who painted the Mona Lisa?",["Van Gogh","Picasso","Da Vinci","Rembrandt"],2],
    ["What is 15% of 200?",["20","25","30","35"],2],
    ["Which gas do plants absorb?",["Oxygen","Nitrogen","Carbon dioxide","Helium"],2],
    ["In which year did humans first land on the Moon?",["1965","1969","1972","1959"],1],
    ["What is the capital of Japan?",["Seoul","Beijing","Bangkok","Tokyo"],3],
    ["Which organ pumps blood through the body?",["Liver","Heart","Lung","Kidney"],1],
    ["How many minutes are in 2.5 hours?",["120","140","150","160"],2],
    ["Which language has the most native speakers?",["English","Hindi","Spanish","Mandarin"],3],
    ["What force keeps us on the ground?",["Magnetism","Friction","Gravity","Inertia"],2],
    ["Which is the smallest prime number?",["0","1","2","3"],2],
    ["The Great Wall is in which country?",["Japan","China","Korea","Mongolia"],1],
    ["Which metal is liquid at room temperature?",["Iron","Mercury","Copper","Aluminium"],1],
    ["How many continents are there?",["5","6","7","8"],2],
    ["Which instrument measures temperature?",["Barometer","Thermometer","Altimeter","Hygrometer"],1],
    ["What is the main ingredient in guacamole?",["Tomato","Avocado","Onion","Pepper"],1],
    ["Which country invented paper?",["Egypt","Greece","China","India"],2],
    ["Square root of 144?",["11","12","13","14"],1],
    ["Which bird cannot fly but swims?",["Eagle","Penguin","Owl","Falcon"],1],
    ["H2O is better known as?",["Salt","Oxygen","Water","Hydrogen"],2],
    ["Which is the longest river in the world?",["Amazon","Nile","Yangtze","Mississippi"],1],
  ],
  memoryPairs: 8, memorySymbols: ["⭐","❤️","🔷","🟢","🔺","🟪","🌸","☀️"],
  memoryFlipBackMs: 700,
  mergeSize: 4, mergeTarget: 2048, mergeAnimMs: 170, mergeSpawnFourChance: 0.1,
  snakeCells: 20, snakeStartMs: 170, snakeMinMs: 80, snakeSpeedUpMs: 4,
  minesRows: 9, minesCols: 9, minesCount: 10, minesMineIcon: "💣", minesFlagIcon: "🚩",
  // Central start/end overlay copy for every game (one system, all games).
  overlay: { readyLabel: "Ready", playLabel: "Play", againLabel: "Play again",
    allGamesLabel: "All games", keepGoingLabel: "Keep going", burstPieces: 36,
    burstMinDistanceVmin: 16, burstDistanceStepVmin: 5, burstRotationStepDeg: 47 },
  // Daily streaks: consecutive IST days with a finished game, from
  // game_events. Plain text on the hub and on each hub card; the
  // longest streak ever is stored server-side and never goes down.
  streaks: {
    labels: {
      title: "Daily streak",
      current: "{count}-day streak",
      currentOne: "1-day streak",
      longest: "Longest {count} days",
      longestOne: "Longest 1 day",
      playedToday: "Played today ✓",
      playToday: "Play today to keep it going",
      startToday: "Play today to start a streak",
      perGame: "{count}-day streak",
      perGameOne: "1-day streak",
      loading: "Loading your streak…",
      unavailable: "Your streak is unavailable right now.",
      adminToggle: "Daily streaks",
      adminTitle: "Games daily streaks",
      adminDetail: "Consecutive days played, shown as plain text on the Games hub and each game card. Turning off hides streaks; play history and longest streaks stay saved.",
      adminOn: "Daily streaks on.",
      adminOff: "Daily streaks off.",
      adminSaveFailed: "Daily streaks setting could not save. Try again.",
    },
    adminStats: [
      ["streakPlayers", "Players with a streak"],
      ["playedToday", "Played today"],
      ["streaksTwoPlus", "On a 2+ day streak"],
      ["streaksSevenPlus", "On a 7+ day streak"],
      ["longestEver", "Longest streak ever (days)"],
      ["longestGameEver", "Longest one-game streak (days)"],
    ],
  },
  // Personal bests: your best score + plays per game from
  // game_events, plain text on the hub line and each hub card. The
  // stored record only improves/grows, never shrinks.
  personalBests: {
    labels: {
      title: "Your bests",
      hub: "{plays} plays across {games} games",
      hubOne: "{plays} plays in 1 game",
      card: "Best {best} {unit} · {plays} plays",
      cardOne: "Best {best} {unit} · 1 play",
      cardNoBest: "{plays} plays",
      adminToggle: "Personal bests",
      adminTitle: "Games personal bests",
      adminDetail: "Your best score and plays per game, shown as plain text on the Games hub and each game card. Turning off hides personal bests; play history and stored bests stay saved.",
      adminOn: "Personal bests on.",
      adminOff: "Personal bests off.",
      adminSaveFailed: "Personal bests setting could not save. Try again.",
    },
    adminStats: [
      ["bestPlayers", "Players with personal bests"],
      ["bestRecords", "Personal best records"],
      ["bestPlays", "Plays counted in bests"],
      ["bestPlaysToday", "Plays today"],
    ],
  },
  meta: {
    typing: { hubText: "Type the endless passage. How fast are your fingers?", hubTag: "Solo · 30–60s", name: "Key Rush", unit: "WPM", icon: "⌨️", tagline: "Type the endless passage. Green is right, red is wrong.", start: "Start typing", endIcon: "🏁" },
    reaction: { hubText: "Wait for green, then tap before you can think.", hubTag: "Solo · reflex", name: "Blink Reflex", unit: "ms", lowerBetter: true, icon: "⚡", tagline: "Wait for green, then tap as fast as you can. Early is a foul.", start: "Start", endIcon: "⚡" },
    stop: { hubText: "Stop the invisible timer dead on target. Pass the phone.", hubTag: "2–4 players · same phone", name: "Blind Stop", unit: "wins", winsBest: true, icon: "⏱️", tagline: "Stop the invisible timer dead on target. Pass the phone each turn.", start: "Set up players", endIcon: "🏆" },
    word: { hubText: "Guess the secret 5-letter word in six tries — solo, or a friend sets it.", hubTag: "Solo / duel · word", name: "Word Duel", unit: "pts", icon: "🔤", tagline: "Guess the 5-letter word in six tries. Green right, blue near, grey out.", start: "New solo word", endIcon: "🎉" },
    trivia: { hubText: "Ten questions, fifteen seconds each. Fast answers score more.", hubTag: "Solo · trivia", name: "Brain Rush", unit: "pts", icon: "🧠", tagline: "Ten questions, fifteen seconds each. Fast answers score more.", start: "Start quiz", endIcon: "🏆" },
    memory: { hubText: "Flip the cards and match all eight pairs in as few moves as you can.", hubTag: "Solo · memory", name: "Pair Up", unit: "pts", icon: "🃏", tagline: "Flip cards and match all eight pairs in as few moves as you can.", start: "Shuffle & play", endIcon: "✨" },
    merge: { hubText: "Slide the tiles, merge the numbers, chase the 2048 tile.", hubTag: "Solo · puzzle", name: "Merge 2048", unit: "pts", icon: "🧱", tagline: "Slide tiles, merge same numbers, chase the 2048 tile.", start: "New game", endIcon: "🧱" },
    snake: { hubText: "Eat, grow, speed up — just do not bite yourself.", hubTag: "Solo · arcade", name: "Sky Snake", unit: "pts", icon: "🐍", tagline: "Eat the red food, grow longer, do not bite yourself or the walls.", start: "Start", endIcon: "💥" },
    mines: { hubText: "Clear the board without stepping on one of the ten mines.", hubTag: "Solo · logic", name: "Minefield", unit: "pts", icon: "💣", tagline: "Reveal every safe square. Numbers count neighbouring mines. Flag the rest.", start: "New board", endIcon: "🚩" },
  },
  // Sentence bank: scripts/games-sentences.js (Games page only).
};
export const TIMEOUTS = {
  debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000,
  messageActionsHideMs: 900, messageActionsTouchHideMs: 2500, messageToastMs: 8000,
  adminOverviewRefreshMs: 30000, adminAuthRetryMs: 800, adminRequestMs: 20000,
  busScheduleWaitMs: 2500, idleTimeoutMs: 2500, idleFallbackMs: 1200,
  commandPaletteFocusMs: 20, datesRequestMs: 8000, placementsRequestMs: 15000,
  codingUpstreamMs: 8000, homeLaundryWaitMs: 8000, homeRequestMs: 8000, shareFeedbackMs: 1400,
  liveReloadDebounceMs: 400, usernameCheckDebounceMs: 320,
  navStaggerMs: 45, navStaggerCapMs: 225,
};
// Live-data refresh (v400 audit): open pages must not sit on stale
// values. Realtime is used where a table is published; these central
// intervals cover time-based cards and sources with no realtime.
// Every loader using them dedupes in-flight requests and pauses
// while the tab is hidden, so nothing is hammered.
export const LIVE = {
  homeTickMs: 30 * 1000, // next meal/bus countdowns + weather check
  placementsRefreshMs: 60 * 1000,
  adminStatsRefreshMs: 30 * 1000,
  // One shared throttle for every service-worker update check (page
  // load, foreground return, shell): mirrors PUSH.swUpdateCheckMs and
  // STORAGE_KEYS.swLastUpdateCheck, which the classic scripts read.
  swUpdateCheckMs: 5 * 60 * 1000,
  // Deferred auto-reload retry while call/Jam/composing is busy;
  // mirrored in classic scripts/offline-prompt.js.
  swReloadRetryMs: 30 * 1000,
  // Server-side session validation (deleted/suspended account check):
  // on page load and at most this often on foreground return.
  sessionValidateMs: 60 * 1000,
  // Realtime-backed fallback polls (Messages list/presence, nav
  // unread): realtime is primary, these only catch missed events, and
  // every loader dedupes in-flight so polls never stack.
  conversationPollMs: 30 * 1000,
  presencePollMs: 15 * 1000,
  unreadPollMs: 30 * 1000,
  labels: {
    adminFormKept: "You have unsaved edits here, so the saved version was not reloaded over them.",
    adminFormRefreshed: "Saved version reloaded.",
  },
};
export const PRESENCE = {
  heartbeatMs: 15 * 1000,
  onlineWindowMs: 60 * 1000,
  leaveGraceMs: 5 * 1000,
  expiryTickMs: 1000,
  labels: { online: "Online", offline: "Offline", onlineList: "Online now", onlineEmpty: "Nobody online right now." },
};
export const CODING = {
  // Live board: ratings + solved are fetched fresh on page open and
  // on Refresh. The cache only paints instantly while fresh values
  // load and dedupes repeat opens inside this short window, so
  // Codeforces is never hammered. Cache key v5.
  statsCacheMs: 60 * 1000,
  codeforcesStatusGapMs: 2100,
  codeforcesStatusPageSize: 1000,
  solvedCacheMs: 60 * 1000,
  refreshMinGapMs: 15 * 1000,
  requestTimeoutMs: 8000,
  labels: {
    loading: "Loading campus profiles…",
    updating: "Updating live coding stats…",
    justUpdated: "Live coding stats are already up to date.",
    refresh: "Refresh data",
    refreshing: "Refreshing…",
    ranked: "Ranked by campus percentile of Codeforces rating. Solved counts are shown for context.",
  },
  // Solved = distinct problems with an OK verdict in user.status.
  // Rank shows once per row: first column on desktop, inline next
  // to @username on mobile (styles/coding-leaderboard.css).
  rankPadLength: 2,
  // Compare two people side by side by @username, reusing the live
  // board values (profile-total solved counts included). Plain-text
  // rows only; only a count is recorded for Admin.
  compare: {
    labels: {
      button: "Compare", hide: "Hide compare",
      title: "Compare",
      pickFirst: "Pick @username",
      pickSecond: "Pick @username",
      versus: "vs",
      clear: "Clear compare",
      loading: "Loading live stats…",
      unavailable: "Unavailable",
      noProfile: "No profile",
      pickBoth: "Pick two @usernames to compare side by side.",
      samePerson: "Pick two different @usernames to compare.",
      off: "Compare is currently turned off.",
      adminToggle: "Coding compare",
      adminTitle: "Compare two @usernames on Coding",
      adminDetail: "Pick two people on the Coding leaderboard and see Codeforces rating and solved counts side by side, from the same live values as the board. Off hides compare; the board stays.",
    },
    rows: [
      ["campus", "Campus rating"],
      ["cfRating", "Codeforces rating"],
      ["cfSolved", "Codeforces solved"],
    ],
    adminStats: [
      ["comparesTotal", "Coding compares"],
      ["comparesToday", "Coding compares today"],
    ],
  },
};
export const LIMITS = {
  // Fetch page size only: lists page through EVERY row (fetchAllRows /
  // Load more), nothing is capped for display.
  fetchPageSize: 500, accessLogPageSize: 200,
  accessLogExportBatchSize: 500, messageToastsMax: 3,
  pinnedServicesMax: 5,
  toastPreviewChars: 240, navStaggerSteps: 6, tooltipFlipPx: 115,
  tooltipGapPx: 8, tooltipEdgePx: 8, tooltipHalfPadPx: 10,
  lostFoundPhotoMaxBytes: 2 * 1024 * 1024,
  codingCacheSeconds: 60, codingStaleSeconds: 120,
  // maxlength for Admin/curriculum form fields (template attributes).
  fieldMax: { short: 40, credits: 50, name: 80, title: 120, courseName: 160,
    notice: 200, announcement: 240, link: 300, details: 500 },
};
// Chat photos: compress on selection so send + receive are fast; decode-wait
// cap so photos paint with the messages without ever hanging the thread.
export const RETENTION = {
  defaultEnabled: true,
  defaultDays: 90,
  minDays: 30,
  maxDays: 3650,
  scheduleLabel: "Monthly on the 1st at 03:37 UTC",
  labels: {
    title: "Retention cleanup & lifetime totals",
    blurb: "Old operational detail is cleaned monthly. Lifetime totals are kept forever in aggregate counters, so Admin totals never drop when detail rows are removed. User messages, accounts and profiles are never deleted by this cleanup.",
    enabled: "Automatic monthly cleanup",
    enabledDetail: "Runs on the 1st of every month. Manual cleanup below works even when automatic cleanup is off.",
    days: "Keep operational detail for (days)",
    daysDetail: "Access/page-view logs, expired Jam data, stale presence/push rows and old call signaling/logs older than this are removed. Aggregate lifetime totals stay forever.",
    save: "Save retention settings",
    runNow: "Run cleanup now",
    running: "Cleaning old operational detail…",
    saved: "Retention settings saved.",
    invalidDays: "Enter a whole number of days within the allowed range.",
    loadFailed: "Retention stats could not be loaded.",
    neverRun: "Never run yet",
    lastRun: "Last cleanup",
    rowsCleaned: "Rows cleaned last run",
    totalRowsCleaned: "Rows cleaned lifetime",
    schedule: "Schedule",
    period: "Retention period",
    daysUnit: "days",
    triggerScheduled: "Scheduled",
    triggerManual: "Manual",
    triggerSkipped: "Skipped (automatic cleanup off)",
    lifetimeTitle: "Lifetime totals (never deleted)",
    categoriesTitle: "Cleaned last run",
  },
  categories: [
    ["accessLogs", "Access logs"],
    ["pageViews", "Page views"],
    ["jamExpiredRooms", "Expired Jam rooms"],
    ["jamHistory", "Jam history"],
    ["jamEvents", "Jam event detail"],
    ["presenceSessions", "Presence sessions"],
    ["presence", "Stale presence"],
    ["pushSubscriptions", "Stale push subscriptions"],
    ["gamePresence", "Stale game presence"],
    ["directCallSignals", "Direct call signals"],
    ["groupCallSignals", "Group call signals"],
    ["directCallLogs", "Direct call logs"],
    ["groupCallLogs", "Group call logs"],
  ],
  lifetimeStats: [
    ["page_views", "Page views"],
    ["unique_visitors", "Unique visitors"],
    ["access_logs", "Access logs"],
    ["users", "Users ever"],
    ["conversations", "Conversations"],
    ["calls", "Direct calls"],
    ["group_calls", "Group calls"],
    ["group_participants", "Group participants"],
    ["screen_shares", "Screen shares"],
    ["jam_rooms", "Jam rooms"],
    ["jam_joins", "Jam joins"],
    ["jam_tracks_queued", "Jam tracks queued"],
    ["jam_tracks_played", "Jam tracks played"],
    ["jam_chat_messages", "Jam chat messages"],
    ["jam_surround_uses", "Jam Surround uses"],
    ["games", "Game plays"],
    ["game_players", "Game players"],
    ["app_downloads", "App downloads"],
    ["push_subscriptions", "Push subscriptions ever"],
    ["lost_found_items", "Lost & Found items"],
    ["split_expenses", "Split expenses"],
  ],
};
// Firebase client config (public web config, already shipped in the
// bundle): laundry realtime + grade summaries. One copy, here. The
// home dashboard previously carried a second laundry apiKey; both
// verified working against Firestore, this is the laundry-page one.
export const FIREBASE = {
  laundry: {
    apiKey: "AIzaSyCtvIAHZs-8Dx5-5E0tawonsIOCFF9P4uRs",
    authDomain: "laundry-lnm.firebaseapp.com",
    projectId: "laundry-lnm",
    storageBucket: "laundry-lnm.firebasestorage.app",
    messagingSenderId: "133361113684",
    appId: "1:133361113684:web:dfec439cc08d55c9edebc1",
  },
  grades: {
    apiKey: "AIzaSyCyN0TSjlH0HIOA5sDVqRGEPpBLym0eTzs",
    authDomain: "grades-f9f5e.firebaseapp.com",
    projectId: "grades-f9f5e",
    storageBucket: "grades-f9f5e.firebasestorage.app",
    messagingSenderId: "155274999672",
    appId: "1:155274999672:web:6900a48bbd2b0949b33a8d",
  },
};
export const CLUBS = { labels: { tech: "Science & technology", cultural: "Cultural", sports: "Sports" }, items: [
  ["tech", "Astronomy", "Astronomy and space science", "Observations, outreach, and curiosity about the universe."],
  ["tech", "Cipher", "Cryptology and cyber security", "Security learning, awareness, and technical problem-solving."],
  ["tech", "Cybros", "Competitive programming", "Coding practice, contests, and collaborative problem-solving."],
  ["tech", "E-Cell", "Entrepreneurship", "Startup thinking, founder conversations, and enterprise initiatives."],
  ["tech", "Finlogue", "Finance and fintech", "Financial literacy, markets, and technology-driven finance."],
  ["tech", "Phoenix", "Robotics", "Robotics projects, design, and hands-on engineering."],
  ["tech", "Qbit", "Quantum computing", "Quantum concepts, algorithms, and emerging computation."],
  ["tech", "TEDx", "Ideas and public dialogue", "Independent talks and conversations around ideas worth spreading."],
  ["cultural", "Aaveg", "Street theatre", "Performance-led social awareness and campus expression."],
  ["cultural", "Capriccio", "Music", "Vocal and instrumental music, performances, and practice."],
  ["cultural", "Eminence", "Fashion", "Fashion, styling, and stage presentation."],
  ["cultural", "Fundoo", "Festival community", "Celebrating festivals and building a sense of community."],
  ["cultural", "Imagination", "Photography and cinematography", "Visual storytelling, photography, and film-making."],
  ["cultural", "Insignia", "Dance", "Dance practice, choreography, and stage performances."],
  ["cultural", "Rendition", "Theatre", "Theatre, mime, monologues, and live performance."],
  ["cultural", "Sankalp", "Social welfare", "Community service and social-impact initiatives."],
  ["cultural", "Vignette", "Art and design", "Art, illustration, design, and creative workshops."],
  ["sports", "Badminton", "Racquet sport", "Practice sessions and inter-college competition."],
  ["sports", "Basketball", "Team sport", "Training, tournaments, and campus competition."],
  ["sports", "Carrom", "Indoor sport", "Precision, strategy, and friendly competition."],
  ["sports", "Chess", "Mind sport", "Chess practice, strategy, and competitive play."],
  ["sports", "Cricket", "Team sport", "Campus cricket, training, and tournaments."],
  ["sports", "Football", "Team sport", "Training, fixtures, and inter-college play."],
  ["sports", "Kabaddi", "Team sport", "Practice and competitive kabaddi."],
  ["sports", "Lawn Tennis", "Racquet sport", "Coaching, practice, and match play."],
  ["sports", "Squash", "Racquet sport", "A campus community for regular squash practice."],
  ["sports", "Table Tennis", "Indoor sport", "Practice, tournaments, and competitive play."],
  ["sports", "Volleyball", "Team sport", "Team training and inter-college tournaments."],
  ["sports", "Zenith", "Fitness", "Fitness routines, wellness activities, and active living."],
] };
export const PROFILE = {
  usernameMin: 3, usernameMax: 24, displayNameMin: 2, displayNameMax: 40,
  maxUploadBytes: 5 * 1024 * 1024, cropStagePx: 240, exportAvatarPx: 256,
};
// Academic Dates page: type labels/priority for the year calendar and
// the "Add to my calendar" .ics download of the displayed year. Copy
// lives here, visuals in styles/dates.css. The Admin toggle key is
// SITE_SETTING_KEYS.datesCalendarDownloadEnabled (default on).
export const ACADEMIC_DATES = {
  // When several dates land on the same day, only the highest priority
  // type colours the calendar cell and counts in the summary.
  typePriority: { break: 0, holiday: 1, exam: 2, registration: 3, academic: 4, other: 5 },
  typeLabels: {
    break: "Vacation / break",
    holiday: "Holiday",
    exam: "Exam",
    registration: "Registration",
    academic: "Academic date",
    other: "Other",
  },
  calendarDownload: {
    buttonLabel: "Add to my calendar",
    doneLabel: "Downloaded ✓",
    failedLabel: "Could not download",
    feedbackMs: 2500,
    fileName: "thedayboard-academic-dates-{year}.ics",
    calendarName: "TheDayBoard academic dates {year}",
    prodId: "-//TheDayBoard//Academic Dates//EN",
    uidDomain: "thedayboard.me",
    adminToggleLabel: "Calendar download",
    adminToggleTitle: "Academic dates calendar download",
    adminToggleDetail: "One-tap .ics download of the displayed year on the Dates page; off hides the button.",
    adminOn: "Calendar download on.",
    adminOff: "Calendar download off.",
    adminSaveFailed: "Calendar download setting could not save. Try again.",
    adminStats: [
      ["calendarDownloadsTotal", "Calendar downloads"],
      ["calendarDownloadsToday", "Calendar downloads today"],
    ],
  },
};

// Lost & Found listing share/copy-link. Copy lives here, visuals in
// styles/lost-found.css. The Admin toggle key is
// SITE_SETTING_KEYS.lostFoundShareEnabled (default on); off hides the
// share button and blocks share counting. Shared links carry the
// listing id so the page can scroll to and highlight that listing.
export const LOST_FOUND = {
  share: {
    buttonLabel: "Share listing",
    copiedLabel: "Link copied \u2713",
    sharedLabel: "Shared \u2713",
    failedLabel: "Could not share",
    feedbackMs: 2500,
    path: "/lost-found",
    queryParam: "item",
    typeLabels: { lost: "LOST", found: "FOUND" },
    shareTitle: "{type}: {title}",
    shareText: "{type} on TheDayBoard: {title}\n\n{description}",
    adminToggleLabel: "Listing share",
    adminToggleTitle: "Lost & Found listing share",
    adminToggleDetail: "Share/copy-link button on each approved listing; off hides the button.",
    adminOn: "Listing share on.",
    adminOff: "Listing share off.",
    adminSaveFailed: "Listing share setting could not save. Try again.",
    adminStats: [
      ["lostFoundSharesTotal", "Listings shared"],
      ["lostFoundSharesToday", "Listings shared today"],
    ],
  },
  // Watch a listing: plain-text toggle per card (same style as Share).
  // Resolution = admin deletes the post (found & returned) or it stops
  // being approved; a database trigger then marks watches resolved.
  // Honest delivery: the update shows on this page (live while open,
  // and as a notice here on return until dismissed) — no push is sent.
  watch: {
    buttonLabel: "Watch",
    watchingLabel: "Watching \u2713",
    failedLabel: "Could not watch",
    feedbackMs: 2500,
    hint: "Watching shows an update on this page when the listing is resolved.",
    resolvedTitle: "Watched listing resolved",
    resolvedText: "\u201c{title}\u201d is no longer listed \u2014 it was found, claimed or removed.",
    dismissLabel: "Dismiss",
    adminToggleLabel: "Listing watch",
    adminToggleTitle: "Lost & Found listing watch",
    adminToggleDetail: "Watch/Watching toggle on each approved listing; off hides the toggle and blocks new watches.",
    adminOn: "Listing watch on.",
    adminOff: "Listing watch off.",
    adminSaveFailed: "Listing watch setting could not save. Try again.",
    adminStats: [
      ["lostFoundWatchesTotal", "Listings watched"],
      ["lostFoundWatchesToday", "Watched today"],
      ["lostFoundWatchingNow", "Watching now"],
      ["lostFoundWatchesResolved", "Resolved watches"],
    ],
  },
};
// Mess menu "Share today's menu": share-sheet/copy text of today's
// meals with timings (everyday/staples excluded). Copy lives here, visuals in styles/styles.css
// (.mess-share-btn). The Admin toggle key is
// SITE_SETTING_KEYS.messMenuShareEnabled (default on); off hides the
// button and blocks share counting.
export const MESS_MENU = {
  share: {
    buttonLabel: "Share today's menu",
    copiedLabel: "Menu copied \u2713",
    sharedLabel: "Shared \u2713",
    failedLabel: "Could not share",
    feedbackMs: 2500,
    path: "/mess-menu",
    title: "Mess menu \u2014 {day}",
    heading: "Mess menu \u2014 {day}, {date}",
    mealHeading: "*{meal}* ({time})",
    mealItems: "{items}",
    footer: "Full menu: {url}",
    adminToggleLabel: "Menu share",
    adminToggleTitle: "Mess menu share",
    adminToggleDetail: "Share/copy button for today's menu on the Mess page; off hides the button.",
    adminOn: "Menu share on.",
    adminOff: "Menu share off.",
    adminSaveFailed: "Menu share setting could not save. Try again.",
    adminStats: [
      ["messMenuSharesTotal", "Menus shared"],
      ["messMenuSharesToday", "Menus shared today"],
    ],
  },
};
// Bus "Share next buses": share-sheet/copy text of the next few
// departures in each direction. Copy lives here, visuals in
// styles/styles.css (.bus-share-btn, shared with .mess-share-btn).
// The Admin toggle key is SITE_SETTING_KEYS.busShareEnabled
// (default on); off hides the button and blocks share counting.
// Direction is decided by which side of the route the campus stop
// (campusStop, as named in the schedule data) sits on.
export const BUS_SHARE = {
  buttonLabel: "Share next buses",
  copiedLabel: "Buses copied \u2713",
  sharedLabel: "Shared \u2713",
  failedLabel: "Could not share",
  feedbackMs: 2500,
  path: "/bus-timings",
  campusStop: "LNMIIT",
  nextPerDirection: 3,
  lookaheadDays: 8,
  dayNames: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  todayLabel: "Today",
  tomorrowLabel: "Tomorrow",
  title: "Next buses",
  heading: "Next buses \u2014 {date}",
  fromCampusHeading: "From campus:",
  toCampusHeading: "To campus:",
  departureLine: "{day} {time} \u00b7 {from} \u2192 {to}",
  noneLine: "No upcoming bus found.",
  footer: "Full timetable: {url}",
  adminToggleLabel: "Bus share",
  adminToggleTitle: "Bus next-buses share",
  adminToggleDetail: "Share/copy button for the next buses on the Bus page; off hides the button.",
  adminOn: "Bus share on.",
  adminOff: "Bus share off.",
  adminSaveFailed: "Bus share setting could not save. Try again.",
  adminStats: [
    ["busSharesTotal", "Next buses shared"],
    ["busSharesToday", "Next buses shared today"],
  ],
};

export const BUS_LEAVE_BY = {
  title: "Leave by {time}",
  detail: "For the {bus} bus to {to} · {buffer} min walk buffer",
  tomorrowDetail: "Tomorrow · for the {bus} bus to {to} · {buffer} min walk buffer",
  leaveNow: "Leave now",
  bufferLabel: "Walk buffer",
  bufferOptions: [5, 10, 15, 20],
  bufferOptionLabel: "{minutes} min",
  defaultBuffer: 10,
  refreshMs: 30000,
};
export const LAUNDRY_NOTIFY = {
  title: "Notify me when ready",
  detail: "Get a push on this device when your token is ready.",
};
// Laundry "Share laundry status": share-sheet/copy text of the live
// ready token. Copy lives here, visuals in styles/styles.css
// (.laundry-share-btn, shared with .mess-share-btn / .bus-share-btn).
// The Admin toggle key is SITE_SETTING_KEYS.laundryShareEnabled
// (default on); off hides the button and blocks share counting.
// The button only shows once a real numeric token has loaded.
export const LAUNDRY_SHARE = {
  buttonLabel: "Share laundry status",
  copiedLabel: "Laundry status copied \u2713",
  sharedLabel: "Shared \u2713",
  failedLabel: "Could not share",
  feedbackMs: 2500,
  path: "/laundry",
  tokenPad: 3,
  title: "Laundry status",
  heading: "Laundry is ready up to token #{token}",
  updatedLine: "Last updated {time}",
  footer: "Check live: {url}",
  adminToggleLabel: "Laundry share",
  adminToggleTitle: "Laundry status share",
  adminToggleDetail: "Share/copy button for the ready token on the Laundry page; off hides the button.",
  adminOn: "Laundry share on.",
  adminOff: "Laundry share off.",
  adminSaveFailed: "Laundry share setting could not save. Try again.",
  adminStats: [
    ["laundrySharesTotal", "Laundry status shared"],
    ["laundrySharesToday", "Laundry status shared today"],
  ],
};


if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS, PROFILE, ACADEMIC_DATES, LOST_FOUND, MESS_MENU, BUS_SHARE, BUS_LEAVE_BY, LAUNDRY_NOTIFY, LAUNDRY_SHARE, FIREBASE, WALLPAPER_THEMES, DEFAULT_WALLPAPER_THEME, CUSTOMISATION_GROUPS, DEFAULT_CUSTOMISATION, TIMEOUTS, LIMITS, CODING, RETENTION, AUTH, WEATHER, EXTERNAL_URLS, GAMES, LISTENING, PUSH };
}
