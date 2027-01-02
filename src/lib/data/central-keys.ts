// Central registries ported from legacy scripts/config.js
// (STORAGE_KEYS / SITE_SETTING_KEYS). Single source for every
// localStorage/sessionStorage cache key and site_settings key the
// migrated code reads or writes — feature modules re-export their
// subsets from here instead of repeating literals, so a key can
// never drift between writer, reader and Admin cache-clear.
// Values are the exact legacy strings: saved caches, pins and
// preferences survive the migration on the same device.

export const DB_TABLES = {
  userProfiles: "user_profiles",
} as const;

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
  busWalkBuffer: "thedayboard-bus-walk-buffer-v1",
  jamMultiSpeaker: "thedayboard-jam-multi-speaker-v1",
  jamRoomState: "thedayboard-jam-room-state-v1",
  codingStatsCache: "dayboard-coding-stats-v844",
  pushSync: "thedayboard-push-sync-v1",
  swLastUpdateCheck: "thedayboard-sw-update-check-v1",
  wallpaper: "thedayboard-site-wallpaper-v1",
  // Pre-centralisation Next alias for the wallpaper cache. The root
  // layout's no-flash script still reads it, so writers mirror to
  // both until that script reads `wallpaper` above.
  wallpaperAlias: "thedayboard-wallpaper-theme",
  customisation: "thedayboard-site-customisation-v1",
  academicHelpView: "academic-help-view",
  adminSection: "dayboard-admin-section",
  siteSettingsCache: "dayboard-site-settings-v1",
  siteIdentityCache: "dayboard-site-identity-v1",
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
  pendingBatchBranch: "dayboard-pending-batch-branch-v1",
  authNextCookie: "thedayboard-auth-next",
  prefs: "thedayboard-prefs",
  homeWidgets: "thedayboard-home-widgets",
  messFavourites: "thedayboard-mess-favourites-v1",
  swReloadGuard: "thedayboard-sw-reloaded-v1",
  tourSeen: "thedayboard-tour-seen-v1",
  gamesSound: "thedayboard-games-sound-v1",
  compareSplit: "thedayboard-compare-split-v1",
  clubOfflineNote: "thedayboard-club-offline-note-v1",
} as const;

/** Caches Admin System Health can clear (legacy list, centralised). */
export const CLEARABLE_CACHE_KEYS: readonly string[] = [
  STORAGE_KEYS.siteSettingsCache,
  STORAGE_KEYS.sectionVisibility,
  STORAGE_KEYS.navOrder,
  STORAGE_KEYS.profileCache,
  STORAGE_KEYS.messMenuCache,
  STORAGE_KEYS.laundryReadyTokenCache,
  STORAGE_KEYS.customisation,
  STORAGE_KEYS.wallpaper,
  STORAGE_KEYS.wallpaperAlias,
  STORAGE_KEYS.siteIdentityCache,
];

export const SITE_SETTING_KEYS = {
  wallpaperTheme: "site_wallpaper_theme",
  customisation: "site_customisation",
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
  busLeaveByEnabled: "bus_leave_by_enabled",
  laundryNotifyEnabled: "laundry_notify_enabled",
  clubNotes: "club_notes",
  codingCompareEnabled: "coding_compare_enabled",
  gamesStreaksEnabled: "games_streaks_enabled",
  gamesPersonalBestsEnabled: "games_personal_bests_enabled",
  laundryShareEnabled: "laundry_share_enabled",
  lostFoundSubmissionsEnabled: "lost_found_submissions_enabled",
  lostFoundShareEnabled: "lost_found_share_enabled",
  lostFoundWatchEnabled: "lost_found_watch_enabled",
  messMenuData: "mess_menu_data",
  messMenuShareEnabled: "mess_menu_share_enabled",
  navOrder: "nav_order",
  operationalRetentionEnabled: "operational_retention_enabled",
  operationalRetentionDays: "operational_retention_days",
  googleOneTapEnabled: "google_one_tap_enabled",
  profileAvatarUploadsEnabled: "profile_avatar_uploads_enabled",
  profileSetupRequired: "profile_setup_required",
  pushNotificationsEnabled: "push_notifications_enabled",
  siteCredit: "site_credit",
  siteName: "site_name",
  themeEnabled: "theme_enabled",
  tourEnabled: "tour_enabled",
  homeParticlesEnabled: "home_particles_enabled",
  jamAmbientEnabled: "jam_ambient_enabled",
  gamesSoundEnabled: "games_sound_enabled",
  clubsBoardsEnabled: "clubs_boards_enabled",
} as const;

/**
 * TanStack Query keys — single source so a query and its
 * invalidate/setQueryData can never drift apart (the lost-found
 * watches key alone was repeated four times). Values unchanged.
 */
export const QUERY_KEYS = {
  messMenu: ["mess-menu"] as const,
  busSchedule: ["bus-schedule"] as const,
  laundryStatus: ["laundry-status"] as const,
  campusWeather: ["campus-weather"] as const,
  placements: ["placements"] as const,
  curriculum: ["curriculum"] as const,
  gradeCutoffs: ["grade-cutoffs"] as const,
  academicDates: ["academic-dates"] as const,
  lostFoundItems: ["lost-found-items"] as const,
  myProfile: ["my-profile"] as const,
  /** Full key incl. the "admin" prefix useAdminQuery adds. */
  adminSiteSettingsForm: ["admin", "site-settings-form"] as const,
  siteSettingFlag: (key: string) => ["site-setting-flag", key] as const,
  lostFoundWatches: (userId: string | null | undefined) => ["lost-found-watches", userId] as const,
  admin: (key: readonly unknown[]) => ["admin", ...key] as const,
};

/** Shared TanStack Query timings (live-update cadence, staleness). */
export const QUERY_TIMING = {
  /** Live boards (mess/bus/academics/dates) background refetch. */
  liveRefetchMs: 60_000,
  /** Site-setting flag freshness. */
  flagStaleMs: 60_000,
  /** Default query staleness (providers + lost/profile). */
  defaultStaleMs: 30_000,
  /** Default cache retention. */
  defaultGcMs: 5 * 60_000,
} as const;
