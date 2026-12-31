// Admin console data layer — port of legacy admin.html +
// scripts/admin-console.js (+ scripts/curriculum-admin.js), with the
// central registries from scripts/config.js (TABLES / RPCS /
// SITE_SETTING_KEYS / ADMIN_SECTION_GROUPS / CUSTOMISATION_GROUPS /
// GAMES / RETENTION / MONITORING …) mirrored here because this module
// is the one place the migrated Admin reads them from.
//
// Rules carried over from legacy, unchanged:
// - Every table/RPC name and argument shape is exactly the legacy one.
// - A site_settings toggle is ON unless the stored value is "false".
// - Lists page through EVERY row (fetchAllRows); nothing is capped.
// - Removed features stay removed: no Messages, notices/announcements,
//   Android download or app settings anywhere in these registries.
import type { SupabaseClient } from "@supabase/supabase-js";
import { PAGE_TITLE_BY_PATH, SECTIONS, VISIBILITY_SECTIONS } from "@/lib/config/site";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { BRANCHES } from "@/lib/supabase/profile";
import { normalizeUsername } from "./profile";
import { type BusEntry, type BusSchedule, busScheduleSchema, type MessMenu, messMenuSchema } from "./schemas";

export type { BusSchedule, MessMenu };
export { PAGE_TITLE_BY_PATH, VISIBILITY_SECTIONS };

// --- Central registries (scripts/config.js subsets Admin uses) ------

export const ADMIN_TABLES = {
  siteSettings: "site_settings",
  userProfiles: "user_profiles",
  sectionVisibility: "site_section_visibility",
  lostFoundItems: "lost_found_items",
  academicDates: "academic_dates",
  laundryStatus: "laundry_status",
  gamePresence: "game_presence",
  listeningRooms: "listening_rooms",
  listeningMembers: "listening_members",
} as const;

export const ADMIN_RPCS = {
  adminCloseJamRoom: "admin_close_jam_room",
  adminDeleteUser: "admin_delete_user",
  adminJamRooms: "admin_jam_rooms",
  adminJamStats: "admin_jam_stats",
  adminJamMultiSpeakerStats: "admin_jam_multi_speaker_stats",
  adminJamQueueVoteStats: "admin_jam_queue_vote_stats",
  adminJamQueueAgainStats: "admin_jam_queue_again_stats",
  adminJamReplayStats: "admin_jam_replay_stats",
  adminJamSleepTimerStats: "admin_jam_sleep_timer_stats",
  adminJamQueuePlayNextStats: "admin_jam_queue_play_next_stats",
  adminDatesCalendarStats: "admin_dates_calendar_stats",
  adminLostFoundShareStats: "admin_lost_found_share_stats",
  adminLostFoundWatchStats: "admin_lost_found_watch_stats",
  adminMessMenuShareStats: "admin_mess_menu_share_stats",
  adminBusShareStats: "admin_bus_share_stats",
  adminLaundryShareStats: "admin_laundry_share_stats",
  adminListAccessLogs: "admin_list_access_logs",
  adminRetentionStats: "admin_retention_stats",
  adminRunRetentionCleanup: "admin_run_retention_cleanup",
  adminLifetimeStats: "admin_lifetime_stats",
  adminGamePlayerStats: "admin_game_player_stats",
  adminSigninStats: "admin_signin_stats",
  adminListPushSubscriptions: "admin_list_push_subscriptions",
  adminListUsers: "admin_list_users",
  adminResetPushSubscriptions: "admin_reset_push_subscriptions",
  adminSiteCounts: "admin_site_counts",
  adminOnlineUsers: "admin_online_users",
  adminSetUserRole: "admin_set_user_role",
  adminUpdateUserProfile: "admin_update_user_profile",
  checkUsernameAvailable: "check_username_available",
  getSiteTrafficAnalytics: "get_site_traffic_analytics",
  adminGamePersonalBestStats: "admin_game_personal_best_stats",
  adminGameStreakStats: "admin_game_streak_stats",
  adminCodingCompareStats: "admin_coding_compare_stats",
  adminClientErrors: "admin_client_errors",
} as const;

export const ADMIN_SETTING_KEYS = {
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
} as const;

export const ADMIN_BUCKETS = { avatars: "avatars", lostFoundPhotos: "lost-found-photos" } as const;
export const ADMIN_CHANNELS = { adminJam: "admin-jam" } as const;

/** Legacy STORAGE_KEYS.adminSection + cache keys the health panel clears. */
export const ADMIN_STORAGE_KEYS = {
  adminSection: "dayboard-admin-section",
  theme: "lnmiit-theme",
  caches: [
    "dayboard-site-settings-v1",
    "dayboard-section-visibility-v1",
    "dayboard-nav-order-v1",
    "dayboard-user-profile-v1",
    "thedayboard-mess-menu-v1",
    "thedayboard-laundry-ready-token-v1",
  ],
} as const;

export const ADMIN_LIMITS = {
  fetchPageSize: 500,
  accessLogPageSize: 200,
  accessLogExportBatchSize: 500,
  clientErrorPageSize: 25, // MONITORING.adminPageSize
  overviewRefreshMs: 30_000, // TIMEOUTS.adminOverviewRefreshMs
  jamReloadMs: 600, // LISTENING.adminReloadMs
  holdMs: 650, // --anim-hold-ms, the hold-to-confirm fill duration
  fieldMax: {
    short: 40,
    credits: 50,
    name: 80,
    title: 120,
    courseName: 160,
    notice: 200,
    link: 300,
    details: 500,
  },
} as const;

/** Public laundry board the Admin compares the Supabase token against. */
export const FIRESTORE_LAUNDRY_STATUS_URL =
  "https://firestore.googleapis.com/v1/projects/laundry-lnm/databases/(default)/documents/laundry/status";

// --- Sections (ADMIN_SECTION_GROUPS, one type of control each) ------

export type AdminSectionId =
  | "traffic"
  | "traffic-stats"
  | "users"
  | "roles"
  | "logs"
  | "jam"
  | "jam-controls"
  | "jam-stats"
  | "games"
  | "laundry"
  | "mess"
  | "bus"
  | "lost-found"
  | "curriculum"
  | "dates"
  | "visibility"
  | "features"
  | "customisation"
  | "order"
  | "identity"
  | "profile-rules"
  | "push"
  | "health";

export interface AdminSectionGroup {
  label: string;
  sections: { id: AdminSectionId; label: string }[];
}

export const ADMIN_SECTION_GROUPS: readonly AdminSectionGroup[] = [
  {
    label: "Dashboard",
    sections: [
      { id: "traffic", label: "Overview" },
      { id: "traffic-stats", label: "Traffic" },
    ],
  },
  {
    label: "People",
    sections: [
      { id: "users", label: "Users" },
      { id: "roles", label: "Roles" },
      { id: "logs", label: "Access Logs" },
    ],
  },
  {
    label: "Social",
    sections: [
      { id: "jam", label: "Jam Rooms" },
      { id: "jam-controls", label: "Jam Controls" },
      { id: "jam-stats", label: "Jam Stats" },
      { id: "games", label: "Games Stats" },
    ],
  },
  {
    label: "Campus",
    sections: [
      { id: "laundry", label: "Laundry" },
      { id: "mess", label: "Mess" },
      { id: "bus", label: "Bus" },
      { id: "lost-found", label: "Lost & Found" },
    ],
  },
  {
    label: "Academics",
    sections: [
      { id: "curriculum", label: "Curriculum" },
      { id: "dates", label: "Holidays & Dates" },
    ],
  },
  {
    label: "Website",
    sections: [
      { id: "visibility", label: "Page Access" },
      { id: "features", label: "Feature Toggles" },
      { id: "customisation", label: "Customisation" },
      { id: "order", label: "Navigation Order" },
      { id: "identity", label: "Site Identity" },
      { id: "profile-rules", label: "Profile Rules" },
      { id: "push", label: "Push Notifications" },
      { id: "health", label: "System Health" },
    ],
  },
];

const ADMIN_SECTION_ALIASES: Record<string, AdminSectionId> = { monitor: "traffic", settings: "identity" };
const ADMIN_SECTION_IDS = new Set<string>(ADMIN_SECTION_GROUPS.flatMap((g) => g.sections.map((s) => s.id)));

export function resolveAdminSection(raw: string | null | undefined): AdminSectionId {
  const candidate = raw ? (ADMIN_SECTION_ALIASES[raw] ?? raw) : "traffic";
  return ADMIN_SECTION_IDS.has(candidate) ? (candidate as AdminSectionId) : "traffic";
}

/** Orderable navigation (legacy NAVIGATION_ORDER): nav sections only. */
export const ORDERABLE_SECTIONS: readonly { path: string; label: string }[] = SECTIONS.filter(
  (s) => s.navOrder !== undefined,
)
  .sort((a, b) => (a.navOrder ?? 0) - (b.navOrder ?? 0))
  .map((s) => ({ path: s.path, label: s.label }));

// --- Toggle registry -------------------------------------------------
// Every Admin switch that is a plain site_settings flag, with the exact
// legacy copy and (where legacy showed them) its stat RPC + labels.
// Panels render these; there are no other toggles and none is dead.

export interface AdminToggleDef {
  key: string;
  title: string;
  detail: string;
  onMessage: string;
  offMessage: string;
  failedMessage: string;
  statsRpc?: string;
  stats?: readonly (readonly [string, string])[];
}

const toggle = (
  key: string,
  title: string,
  detail: string,
  label: string,
  statsRpc?: string,
  stats?: readonly (readonly [string, string])[],
): AdminToggleDef => ({
  key,
  title,
  detail,
  onMessage: `${label} on.`,
  offMessage: `${label} off.`,
  failedMessage: `${label} setting could not save. Try again.`,
  statsRpc,
  stats,
});

export const ADMIN_TOGGLES = {
  homeDashboard: toggle(
    ADMIN_SETTING_KEYS.homeDashboardEnabled,
    "Campus dashboard",
    "Show the live meal / bus / laundry dashboard on Home.",
    "Campus dashboard",
  ),
  codingCompare: toggle(
    ADMIN_SETTING_KEYS.codingCompareEnabled,
    "Compare two @usernames on Coding",
    "Pick two people on the Coding leaderboard and see Codeforces rating and solved counts side by side, from the same live values as the board. Off hides compare; the board stays.",
    "Coding compare",
    ADMIN_RPCS.adminCodingCompareStats,
    [
      ["comparesTotal", "Coding compares"],
      ["comparesToday", "Coding compares today"],
    ],
  ),
  gamesStreaks: toggle(
    ADMIN_SETTING_KEYS.gamesStreaksEnabled,
    "Games daily streaks",
    "Consecutive days played, shown as plain text on the Games hub and each game card. Turning off hides streaks; play history and longest streaks stay saved.",
    "Daily streaks",
    ADMIN_RPCS.adminGameStreakStats,
    [
      ["streakPlayers", "Players with a streak"],
      ["playedToday", "Played today"],
      ["streaksTwoPlus", "On a 2+ day streak"],
      ["streaksSevenPlus", "On a 7+ day streak"],
      ["longestEver", "Longest streak ever (days)"],
      ["longestGameEver", "Longest one-game streak (days)"],
    ],
  ),
  gamesBests: toggle(
    ADMIN_SETTING_KEYS.gamesPersonalBestsEnabled,
    "Games personal bests",
    "Your best score and plays per game, shown as plain text on the Games hub and each game card. Turning off hides personal bests; play history and stored bests stay saved.",
    "Personal bests",
    ADMIN_RPCS.adminGamePersonalBestStats,
    [
      ["bestPlayers", "Players with personal bests"],
      ["bestRecords", "Personal best records"],
      ["bestPlays", "Plays counted in bests"],
      ["bestPlaysToday", "Plays today"],
    ],
  ),
  laundryShare: toggle(
    ADMIN_SETTING_KEYS.laundryShareEnabled,
    "Laundry status share",
    "Share/copy button for the ready token on the Laundry page; off hides the button.",
    "Laundry share",
    ADMIN_RPCS.adminLaundryShareStats,
    [
      ["laundrySharesTotal", "Laundry status shared"],
      ["laundrySharesToday", "Laundry status shared today"],
    ],
  ),
  laundryNotify: toggle(
    ADMIN_SETTING_KEYS.laundryNotifyEnabled,
    "Laundry notify",
    "Notify-me push control in the token watcher. Off hides it.",
    "Laundry notify",
  ),
  messShare: toggle(
    ADMIN_SETTING_KEYS.messMenuShareEnabled,
    "Mess menu share",
    "Share/copy button for today's menu on the Mess page; off hides the button.",
    "Menu share",
    ADMIN_RPCS.adminMessMenuShareStats,
    [
      ["messMenuSharesTotal", "Menus shared"],
      ["messMenuSharesToday", "Menus shared today"],
    ],
  ),
  busShare: toggle(
    ADMIN_SETTING_KEYS.busShareEnabled,
    "Bus next-buses share",
    "Share/copy button for the next buses on the Bus page; off hides the button.",
    "Bus share",
    ADMIN_RPCS.adminBusShareStats,
    [
      ["busSharesTotal", "Next buses shared"],
      ["busSharesToday", "Next buses shared today"],
    ],
  ),
  busLeaveBy: toggle(
    ADMIN_SETTING_KEYS.busLeaveByEnabled,
    "Bus leave-by",
    "Leave-by card with walk buffer on the Bus page. Off hides it.",
    "Bus leave-by",
  ),
  lostFoundSubmissions: toggle(
    ADMIN_SETTING_KEYS.lostFoundSubmissionsEnabled,
    "Submissions open",
    "When off, users cannot report new lost/found items.",
    "Submissions",
  ),
  lostFoundShare: toggle(
    ADMIN_SETTING_KEYS.lostFoundShareEnabled,
    "Lost & Found listing share",
    "Share/copy-link button on each approved listing; off hides the button.",
    "Listing share",
    ADMIN_RPCS.adminLostFoundShareStats,
    [
      ["lostFoundSharesTotal", "Listings shared"],
      ["lostFoundSharesToday", "Listings shared today"],
    ],
  ),
  lostFoundWatch: toggle(
    ADMIN_SETTING_KEYS.lostFoundWatchEnabled,
    "Lost & Found listing watch",
    "Watch/Watching toggle on each approved listing; off hides the toggle and blocks new watches.",
    "Listing watch",
    ADMIN_RPCS.adminLostFoundWatchStats,
    [
      ["lostFoundWatchesTotal", "Listings watched"],
      ["lostFoundWatchesToday", "Watched today"],
      ["lostFoundWatchingNow", "Watching now"],
      ["lostFoundWatchesResolved", "Resolved watches"],
    ],
  ),
  datesCalendar: toggle(
    ADMIN_SETTING_KEYS.datesCalendarDownloadEnabled,
    "Academic dates calendar download",
    "One-tap .ics download of the displayed year on the Dates page; off hides the button.",
    "Calendar download",
    ADMIN_RPCS.adminDatesCalendarStats,
    [
      ["calendarDownloadsTotal", "Calendar downloads"],
      ["calendarDownloadsToday", "Calendar downloads today"],
    ],
  ),
} as const;

/** Jam Controls switches (legacy jam panel toggles, same order). */
export const JAM_TOGGLES: readonly AdminToggleDef[] = [
  toggle(
    ADMIN_SETTING_KEYS.jamMiniPlayerEnabled,
    "Jam handy bar on other sections",
    "Right-side vertical controls while in a room; music keeps playing outside Jam.",
    "Handy bar",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamMultiSpeakerEnabled,
    "Jam Surround",
    "Embedded YouTube search/player below Create/Join, with advanced all-speaker playback and EQ.",
    "Surround",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamLyricsEnabled,
    "Jam synced lyrics / karaoke",
    "Free LRCLIB lyrics highlighted in time with the room song.",
    "Lyrics",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamQueueVotingEnabled,
    "Jam queue song voting",
    "Members vote for queued songs; the most-voted song plays next.",
    "Queue voting",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamQueueDragEnabled,
    "Jam queue drag to reorder",
    "Drag handle on queued songs; up/down buttons stay either way.",
    "Drag reorder",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamQueueAgainEnabled,
    "Jam queue again",
    "One-tap re-queue from Recently played; off hides the buttons.",
    "Queue again",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamReplayEnabled,
    "Jam play again",
    "One-tap restart of the current song for everyone; off hides the button.",
    "Play again",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamSleepTimerEnabled,
    "Jam sleep timer",
    "15/30/60 minute timer in Jam controls that pauses the room when it ends, as long as whoever set it is still in the room. Off hides the controls and a pending timer will not pause.",
    "Sleep timer",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamQueuePlayNextEnabled,
    "Jam queue Play next",
    "Any member can tap Play next on a queued song so it plays after the current one, ahead of queue votes for that one song; voting picks up again after it. Off hides Play next and a set song no longer jumps ahead.",
    "Play next",
  ),
  toggle(
    ADMIN_SETTING_KEYS.jamQrEnabled,
    "Jam QR invite",
    "Show QR button in a room; scanning joins the room. Off hides it.",
    "QR invite",
  ),
];

/** Feature Toggles section panels (legacy FEATURE_PANELS). */
export const FEATURE_PANELS: readonly {
  id: string;
  label: string;
  blurb: string;
  toggles: readonly AdminToggleDef[];
}[] = [
  {
    id: "home",
    label: "Home Page",
    blurb: "Home dashboard and first-visit experience.",
    toggles: [ADMIN_TOGGLES.homeDashboard],
  },
  {
    id: "coding",
    label: "Coding leaderboard",
    blurb: "Campus Codeforces board.",
    toggles: [ADMIN_TOGGLES.codingCompare],
  },
];

// --- Customisation defaults (CUSTOMISATION_GROUPS / wallpaper) ------

export const WALLPAPER_THEMES = [
  { id: "doodle", label: "Doodle" },
  { id: "plain", label: "Plain" },
  { id: "sky", label: "Sky" },
  { id: "sage", label: "Blue" },
  { id: "blush", label: "Ink" },
] as const;
export const DEFAULT_WALLPAPER_THEME = "doodle";

export interface CustomisationGroup {
  id: string;
  section: string;
  label: string;
  hint: string;
  options: readonly { id: string; label: string }[];
}

export const CUSTOMISATION_GROUPS: readonly CustomisationGroup[] = [
  {
    id: "accent",
    section: "Colour & surface",
    label: "Accent",
    hint: "Links and active tabs.",
    options: [
      { id: "default", label: "Default" },
      { id: "blue", label: "Blue" },
      { id: "sky", label: "Sky" },
      { id: "mono", label: "Mono" },
    ],
  },
  {
    id: "glass",
    section: "Colour & surface",
    label: "Glass",
    hint: "How see-through every card and nav bar is.",
    options: [
      { id: "clear", label: "Clear" },
      { id: "balanced", label: "Balanced" },
      { id: "solid", label: "Solid" },
    ],
  },
  {
    id: "glassstyle",
    section: "Colour & surface",
    label: "Glass style",
    hint: "Liquid glass look on every card and nav bar.",
    options: [
      { id: "default", label: "Default" },
      { id: "prism", label: "Prism Warp" },
      { id: "dome", label: "Deep Dome" },
      { id: "crystal", label: "Clear Crystal" },
      { id: "frost", label: "Frost Veil" },
    ],
  },
  {
    id: "blur",
    section: "Colour & surface",
    label: "Blur",
    hint: "Frosting strength behind glass. Light is faster on phones.",
    options: [
      { id: "light", label: "Light" },
      { id: "default", label: "Default" },
      { id: "heavy", label: "Heavy" },
    ],
  },
  {
    id: "borders",
    section: "Colour & surface",
    label: "Borders",
    hint: "Edge strength on cards, inputs and tables.",
    options: [
      { id: "soft", label: "Soft" },
      { id: "default", label: "Default" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "contrast",
    section: "Colour & surface",
    label: "Text contrast",
    hint: "How strong secondary text reads.",
    options: [
      { id: "soft", label: "Soft" },
      { id: "default", label: "Default" },
      { id: "high", label: "High" },
    ],
  },
  {
    id: "glow",
    section: "Colour & surface",
    label: "Border glow",
    hint: "The soft halo and lit edge around glass surfaces.",
    options: [
      { id: "off", label: "Off" },
      { id: "default", label: "Default" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "depth",
    section: "Colour & surface",
    label: "3D depth",
    hint: "Layered depth on cards, controls, navigation and popups everywhere.",
    options: [
      { id: "on", label: "On" },
      { id: "off", label: "Off" },
    ],
  },
  {
    id: "wallpaperdim",
    section: "Colour & surface",
    label: "Wallpaper dim",
    hint: "Calms the wallpaper behind everything.",
    options: [
      { id: "none", label: "None" },
      { id: "soft", label: "Soft" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "corners",
    section: "Shape & layout",
    label: "Corners",
    hint: "Roundness of cards, buttons and bubbles.",
    options: [
      { id: "less", label: "Less round" },
      { id: "soft", label: "Soft" },
      { id: "round", label: "Extra round" },
    ],
  },
  {
    id: "buttons",
    section: "Shape & layout",
    label: "Buttons & pills",
    hint: "Full pill shape, or gentler rounded ends.",
    options: [
      { id: "pill", label: "Pill" },
      { id: "rounded", label: "Rounded" },
    ],
  },
  {
    id: "width",
    section: "Shape & layout",
    label: "Content width",
    hint: "How wide pages stretch on big screens.",
    options: [
      { id: "narrow", label: "Narrow" },
      { id: "default", label: "Default" },
      { id: "wide", label: "Wide" },
    ],
  },
  {
    id: "spacing",
    section: "Shape & layout",
    label: "Spacing",
    hint: "Every gap, margin and padding on the site, together.",
    options: [
      { id: "compact", label: "Compact" },
      { id: "default", label: "Default" },
      { id: "comfy", label: "Comfy" },
    ],
  },
  {
    id: "text",
    section: "Shape & layout",
    label: "Text size",
    hint: "Bigger or smaller words across the site.",
    options: [
      { id: "compact", label: "Compact" },
      { id: "default", label: "Default" },
      { id: "large", label: "Large" },
    ],
  },
  {
    id: "navcase",
    section: "Navigation",
    label: "Top tabs",
    hint: "Capital letters or normal case in the top bar.",
    options: [
      { id: "caps", label: "ALL CAPS" },
      { id: "normal", label: "Normal" },
    ],
  },
  {
    id: "docklabels",
    section: "Navigation",
    label: "Dock labels",
    hint: "Words under the bottom dock icons on phones.",
    options: [
      { id: "show", label: "Show" },
      { id: "hide", label: "Icons only" },
    ],
  },
];

export type SiteCustomisation = Record<string, string>;

export const DEFAULT_CUSTOMISATION: SiteCustomisation = {
  accent: "default",
  glass: "balanced",
  glassstyle: "default",
  blur: "default",
  borders: "default",
  contrast: "default",
  glow: "default",
  depth: "on",
  wallpaperdim: "none",
  corners: "soft",
  buttons: "pill",
  width: "default",
  spacing: "default",
  text: "default",
  navcase: "caps",
  docklabels: "show",
};

/** Keep only known groups/options, exactly like normalizeCustomisation. */
export function normalizeCustomisation(raw: unknown): SiteCustomisation {
  const source = asRecord(raw);
  const result: SiteCustomisation = { ...DEFAULT_CUSTOMISATION };
  for (const group of CUSTOMISATION_GROUPS) {
    const value = source[group.id];
    if (typeof value === "string" && group.options.some((o) => o.id === value)) result[group.id] = value;
  }
  return result;
}

export function normalizeWallpaperTheme(raw: unknown): string {
  return WALLPAPER_THEMES.some((t) => t.id === raw) ? (raw as string) : DEFAULT_WALLPAPER_THEME;
}

// --- Games / retention / monitoring registries -----------------------

export interface GameMeta {
  name: string;
  unit: string;
  lowerBetter?: boolean;
}
export const GAMES_META: Readonly<Record<string, GameMeta>> = {
  typing: { name: "Key Rush", unit: "WPM" },
  reaction: { name: "Blink Reflex", unit: "ms", lowerBetter: true },
  stop: { name: "Blind Stop", unit: "wins" },
  word: { name: "Word Duel", unit: "pts" },
  trivia: { name: "Brain Rush", unit: "pts" },
  memory: { name: "Pair Up", unit: "pts" },
  merge: { name: "Merge 2048", unit: "pts" },
  snake: { name: "Sky Snake", unit: "pts" },
  mines: { name: "Minefield", unit: "pts" },
};

export const RETENTION = {
  defaultDays: 90,
  minDays: 30,
  maxDays: 3650,
  scheduleLabel: "Monthly on the 1st at 03:37 UTC",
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
  ] as readonly (readonly [string, string])[],
  lifetimeStats: [
    ["page_views", "Page views"],
    ["unique_visitors", "Unique visitors"],
    ["access_logs", "Access logs"],
    ["users", "Users ever"],
    ["jam_rooms", "Jam rooms"],
    ["jam_joins", "Jam joins"],
    ["jam_tracks_queued", "Jam tracks queued"],
    ["jam_tracks_played", "Jam tracks played"],
    ["jam_chat_messages", "Jam chat messages"],
    ["jam_surround_uses", "Jam Surround uses"],
    ["games", "Game plays"],
    ["game_players", "Game players"],
    ["push_subscriptions", "Push subscriptions ever"],
    ["lost_found_items", "Lost & Found items"],
  ] as readonly (readonly [string, string])[],
} as const;

export const ADMIN_COUNT_CARDS: readonly (readonly [string, string])[] = [
  ["onlineNow", "Online now"],
  ["pushDevices", "Alerts devices"],
  ["activeJamRooms", "Jam rooms live"],
  ["gamesPlaysToday", "Game plays today"],
  ["lostFoundOpen", "Lost & Found open"],
];

export const SIGNIN_STAT_CARDS: readonly (readonly [string, string])[] = [
  ["one_tap_shown", "One Tap shown"],
  ["one_tap_success", "One Tap success"],
  ["oauth_started", "Google redirect started"],
  ["oauth_success", "Google redirect success"],
];

export { BRANCHES };

// --- Small shared helpers --------------------------------------------

export type AdminRecord = Record<string, unknown>;

export function asRecord(value: unknown): AdminRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as AdminRecord) : {};
}
export function asArray(value: unknown): AdminRecord[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}
export function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
export function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}
export function statValue(source: AdminRecord, key: string): string {
  const value = source[key];
  return value === null || value === undefined ? "0" : String(value);
}

export async function adminClient(): Promise<SupabaseClient> {
  return getSupabaseBrowserClient();
}

interface QueryError {
  message: string;
  code?: string;
}
interface QueryResult<T> {
  data: T | null;
  error: QueryError | null;
}

function throwIfError<T>(result: QueryResult<T>): T | null {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

/** Page through EVERY row (legacy fetchAllRows); display is never capped. */
export async function fetchAllRows<T extends AdminRecord>(
  factory: (from: number, to: number) => PromiseLike<QueryResult<unknown>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += ADMIN_LIMITS.fetchPageSize) {
    const { data, error } = await factory(from, from + ADMIN_LIMITS.fetchPageSize - 1);
    if (error) throw new Error(error.message);
    const page = asArray(data) as T[];
    rows.push(...page);
    if (!Array.isArray(data) || data.length < ADMIN_LIMITS.fetchPageSize) return rows;
  }
}

async function rpcRecord(fn: string, args?: AdminRecord): Promise<AdminRecord> {
  const supabase = await adminClient();
  const result = (await supabase.rpc(fn, args)) as QueryResult<unknown>;
  const data = throwIfError(result);
  // Object-returning RPCs come back as the object itself; a one-row
  // set wrapping that object is unwrapped the same way.
  return asRecord(Array.isArray(data) ? data[0] : data);
}

async function rpcRows(fn: string): Promise<AdminRecord[]> {
  const supabase = await adminClient();
  return fetchAllRows((from, to) => supabase.rpc(fn).range(from, to) as PromiseLike<QueryResult<unknown>>);
}

/** CSV download with the legacy formula-injection guard on cells. */
export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const cell = (value: string | number) => {
    const text = String(value ?? "");
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// --- site_settings ----------------------------------------------------

/** Raw values for keys; missing keys are simply absent. */
export async function fetchSettings(keys: readonly string[]): Promise<Record<string, string>> {
  const supabase = await adminClient();
  const { data, error } = await supabase
    .from(ADMIN_TABLES.siteSettings)
    .select("key, value")
    .in("key", [...keys]);
  if (error) throw new Error(error.message);
  return Object.fromEntries(asArray(data).map((row) => [str(row.key), str(row.value)]));
}

export async function fetchSettingValue(key: string): Promise<string | null> {
  const values = await fetchSettings([key]);
  return key in values ? values[key] : null;
}

/**
 * Legacy saveSiteSettingsPairs: upsert, and if the INSERT policy is not
 * there yet, fall back to per-key updates that must each hit a row.
 */
export async function saveSettingsPairs(pairs: { key: string; value: string }[]): Promise<void> {
  const supabase = await adminClient();
  const upsert = await supabase.from(ADMIN_TABLES.siteSettings).upsert(pairs, { onConflict: "key" });
  if (!upsert.error) return;
  const updates = await Promise.all(
    pairs.map((entry) =>
      supabase
        .from(ADMIN_TABLES.siteSettings)
        .update({ value: entry.value })
        .eq("key", entry.key)
        .select("key"),
    ),
  );
  const failed = updates.find((result) => result.error || !result.data?.length);
  if (failed) {
    throw new Error(
      failed.error?.message ?? "A setting could not be saved. Check admin access and try again.",
    );
  }
}

export async function saveSettingFlag(key: string, enabled: boolean): Promise<void> {
  await saveSettingsPairs([{ key, value: String(enabled) }]);
}

/** Toggle state + its stat cards in one load (legacy panel loaders). */
export async function fetchToggleState(
  def: AdminToggleDef,
): Promise<{ enabled: boolean; stats: AdminRecord }> {
  const [value, stats] = await Promise.all([
    fetchSettingValue(def.key).catch(() => null),
    def.statsRpc ? rpcRecord(def.statsRpc).catch(() => ({})) : Promise.resolve({}),
  ]);
  return { enabled: value !== "false", stats };
}

// --- Identity helpers (legacy adminIdentityName / pills) -------------

export interface AdminUser {
  id: string;
  email: string;
  display_name: string;
  username: string;
  avatar_url: string;
  branch: string;
  batch_year: number | null;
  app_role: string;
  is_active: boolean;
  created_at: string;
}

function toAdminUser(row: AdminRecord): AdminUser {
  return {
    id: str(row.id),
    email: str(row.email),
    display_name: str(row.display_name),
    username: normalizeUsername(row.username),
    avatar_url: str(row.avatar_url),
    branch: str(row.branch),
    batch_year: row.batch_year === null || row.batch_year === undefined ? null : num(row.batch_year),
    app_role: str(row.app_role),
    is_active: row.is_active !== false,
    created_at: str(row.created_at),
  };
}

/** Display name first, @username when blank/email-like, never bare. */
export function adminIdentityName(entry: { display_name?: string; username?: string }): string {
  const name = str(entry.display_name).trim();
  if (name && !name.includes("@")) return name;
  const username = normalizeUsername(entry.username);
  if (username) return `@${username}`;
  return name || "Unnamed user";
}

/** "CSE · 2026 batch" pill text, or "" when neither is set. */
export function branchBatchLabel(entry: { branch?: string; batch_year?: number | null }): string {
  return [entry.branch, entry.batch_year ? `${entry.batch_year} batch` : ""].filter(Boolean).join(" · ");
}

export type AdminRole = "user" | "laundry_staff" | "admin";

export function effectiveRole(user: AdminUser, currentAdminId: string | null): AdminRole {
  if (user.app_role === "admin" || user.app_role === "laundry_staff") return user.app_role;
  // Older admin_list_users() may not return app_role; the signed-in
  // admin is known from the verified session claim.
  return currentAdminId && user.id === currentAdminId ? "admin" : "user";
}

const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "staff",
  "support",
  "help",
  "thedayboard",
  "dayboard",
  "signin",
  "signup",
  "login",
  "logout",
  "profile",
  "settings",
  "system",
  "root",
  "null",
  "undefined",
  "api",
  "ethers",
  "ethersclub",
]);

export function validateAdminUsername(raw: string): { valid: boolean; normalized: string; error: string } {
  const normalized = normalizeUsername(raw);
  if (!normalized) return { valid: false, normalized, error: "Choose a unique username." };
  if (normalized.length < 3 || normalized.length > 24) {
    return { valid: false, normalized, error: "Username must be 3 to 24 characters." };
  }
  if (!/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(normalized) || /[._-]{2}/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Use lowercase letters, numbers, and single dots, underscores, or hyphens.",
    };
  }
  if (RESERVED_USERNAMES.has(normalized))
    return { valid: false, normalized, error: "This username is reserved." };
  return { valid: true, normalized, error: "" };
}

export function validateAdminDisplayName(raw: string): { valid: boolean; normalized: string; error: string } {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length < 2)
    return { valid: false, normalized, error: "Display name must be at least 2 characters." };
  if (normalized.length > 40)
    return { valid: false, normalized, error: "Display name must be 40 characters or fewer." };
  return { valid: true, normalized, error: "" };
}

// --- Overview / traffic ----------------------------------------------

export interface PulseSummary {
  laundryToken: number | null;
  laundryUpdatedAt: string;
  users: AdminUser[];
  authGateRequired: boolean;
  hiddenSections: number;
  themeEnabled: boolean;
  counts: AdminRecord;
  online: { username: string; display_name: string }[];
}

export async function fetchPulseSummary(): Promise<PulseSummary> {
  const supabase = await adminClient();
  const [laundry, users, visibility, settings, counts, online] = await Promise.allSettled([
    supabase.from(ADMIN_TABLES.laundryStatus).select("ready_token, updated_at").eq("id", 1).maybeSingle(),
    rpcRows(ADMIN_RPCS.adminListUsers),
    supabase.from(ADMIN_TABLES.sectionVisibility).select("section_key, is_public"),
    fetchSettings([ADMIN_SETTING_KEYS.themeEnabled]),
    rpcRecord(ADMIN_RPCS.adminSiteCounts),
    rpcRows(ADMIN_RPCS.adminOnlineUsers),
  ]);
  const settled = [laundry, users, visibility, settings, counts, online];
  if (settled.every((result) => result.status === "rejected")) {
    throw new Error("Live pulse could not be loaded. Check your connection and try again.");
  }
  const laundryRow = laundry.status === "fulfilled" ? asRecord(laundry.value.data) : {};
  const visibilityRows = visibility.status === "fulfilled" ? asArray(visibility.value.data) : [];
  // Count live from the registry only: stale DB rows for removed
  // sections must not inflate the hidden count.
  const knownKeys = new Set(VISIBILITY_SECTIONS.map((s) => s.key));
  const byKey = new Map(
    visibilityRows
      .filter((r) => knownKeys.has(str(r.section_key)))
      .map((r) => [str(r.section_key), r.is_public]),
  );
  return {
    laundryToken: laundryRow.ready_token === undefined ? null : num(laundryRow.ready_token),
    laundryUpdatedAt: str(laundryRow.updated_at),
    users: users.status === "fulfilled" ? users.value.map(toAdminUser) : [],
    authGateRequired: byKey.get("auth") === false,
    hiddenSections: VISIBILITY_SECTIONS.filter((s) => s.key !== "auth" && byKey.get(s.key) === false).length,
    themeEnabled:
      (settings.status === "fulfilled" ? settings.value[ADMIN_SETTING_KEYS.themeEnabled] : undefined) !==
      "false",
    counts: counts.status === "fulfilled" ? counts.value : {},
    online:
      online.status === "fulfilled"
        ? online.value.map((p) => ({
            username: normalizeUsername(p.username),
            display_name: str(p.display_name),
          }))
        : [],
  };
}

export interface TrafficAnalytics {
  today: number;
  week: number;
  all: number;
  lifetimePageViews: number;
  breakdown: Record<string, number>;
}

export async function fetchTrafficAnalytics(): Promise<TrafficAnalytics> {
  const data = await rpcRecord(ADMIN_RPCS.getSiteTrafficAnalytics);
  const breakdown: Record<string, number> = {};
  for (const [path, views] of Object.entries(asRecord(data.breakdown))) breakdown[path] = num(views);
  return {
    today: num(data.today),
    week: num(data.week),
    all: num(data.all),
    lifetimePageViews: num(data.lifetimePageViews),
    breakdown,
  };
}

// --- Users & roles -----------------------------------------------------

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  return (await rpcRows(ADMIN_RPCS.adminListUsers)).map(toAdminUser);
}

export async function setUserRole(email: string, role: AdminRole): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase.rpc(ADMIN_RPCS.adminSetUserRole, { p_email: email, p_role: role });
  if (error) {
    throw new Error(
      error.code === "PGRST202"
        ? "Run supabase-migration-social-admin.sql in Supabase SQL Editor first."
        : error.message || "Could not update role.",
    );
  }
}

export async function updateUserProfile(input: {
  userId: string;
  displayName: string | null;
  username: string | null;
  isActive: boolean;
}): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase.rpc(ADMIN_RPCS.adminUpdateUserProfile, {
    p_user_id: input.userId,
    p_display_name: input.displayName,
    p_username: input.username,
    p_clear_avatar: false,
    p_is_active: input.isActive,
  });
  if (error) {
    throw new Error(
      error.code === "PGRST202"
        ? "Run the latest SQL migrations in Supabase SQL Editor first."
        : error.message || "Could not update user profile.",
    );
  }
}

/** Permanent delete (admin_delete_user). Only ever called from the
 *  typed-email + press-and-hold confirm in the edit-user modal. */
export async function deleteUserCompletely(userId: string): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase.rpc(ADMIN_RPCS.adminDeleteUser, { target_user_id: userId });
  if (error) throw new Error(error.message || "User could not be deleted.");
}

// --- Access logs -------------------------------------------------------

export interface AccessLogEntry {
  display_name: string;
  username: string;
  email: string;
  avatar_url: string;
  page_path: string;
  session_id: string;
  created_at: string;
  total_count: number;
}

export async function fetchAccessLogsPage(
  offset: number,
  limit: number,
  query: string,
): Promise<{ rows: AccessLogEntry[]; total: number }> {
  const supabase = await adminClient();
  const { data, error } = await supabase.rpc(ADMIN_RPCS.adminListAccessLogs, {
    p_limit: limit,
    p_offset: offset,
    p_search: query || null,
  });
  if (error) {
    const missing =
      ["PGRST202", "PGRST205", "42P01"].includes(error.code ?? "") ||
      /does not exist|schema cache/i.test(error.message ?? "");
    throw new Error(
      missing
        ? "No access logs yet. Run database/migrations/supabase-migration-access-logs-pagination.sql in Supabase SQL Editor to start recording them."
        : `Access logs could not be loaded: ${error.message}`,
    );
  }
  const rows = asArray(data).map((row) => ({
    display_name: str(row.display_name),
    username: normalizeUsername(row.username),
    email: str(row.email),
    avatar_url: str(row.avatar_url),
    page_path: str(row.page_path) || "/",
    session_id: str(row.session_id),
    created_at: str(row.created_at),
    total_count: num(row.total_count),
  }));
  return { rows, total: rows[0]?.total_count ?? offset + rows.length };
}

// --- Jam ---------------------------------------------------------------

export interface JamRoom {
  code: string;
  host_name: string;
  is_playing: boolean;
  provider: string;
  track_title: string;
  track_url: string;
  queued_tracks: number;
  messages: number;
  member_count: number;
  created_at: string;
  members: { name: string; is_host: boolean }[];
}

export interface JamAdminData {
  rooms: JamRoom[];
  stats: AdminRecord;
  extraStats: Record<string, AdminRecord>;
}

export async function fetchJamAdmin(): Promise<JamAdminData> {
  const [rooms, stats, multi, queueVote, queueAgain, replay, sleepTimer, playNext] = await Promise.all([
    rpcRows(ADMIN_RPCS.adminJamRooms),
    rpcRecord(ADMIN_RPCS.adminJamStats),
    rpcRecord(ADMIN_RPCS.adminJamMultiSpeakerStats).catch(() => ({})),
    rpcRecord(ADMIN_RPCS.adminJamQueueVoteStats).catch(() => ({})),
    rpcRecord(ADMIN_RPCS.adminJamQueueAgainStats).catch(() => ({})),
    rpcRecord(ADMIN_RPCS.adminJamReplayStats).catch(() => ({})),
    rpcRecord(ADMIN_RPCS.adminJamSleepTimerStats).catch(() => ({})),
    rpcRecord(ADMIN_RPCS.adminJamQueuePlayNextStats).catch(() => ({})),
  ]);
  return {
    rooms: rooms.map((room) => ({
      code: str(room.code),
      host_name: str(room.host_name),
      is_playing: room.is_playing === true,
      provider: str(room.provider),
      track_title: str(room.track_title),
      track_url: str(room.track_url),
      queued_tracks: num(room.queued_tracks),
      messages: num(room.messages),
      member_count: num(room.member_count),
      created_at: str(room.created_at),
      members: asArray(room.members).map((m) => ({ name: str(m.name), is_host: m.is_host === true })),
    })),
    stats,
    extraStats: { multi, queueVote, queueAgain, replay, sleepTimer, playNext },
  };
}

export async function closeJamRoom(code: string): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase.rpc(ADMIN_RPCS.adminCloseJamRoom, { p_code: code });
  if (error) throw new Error(error.message);
}

/** Realtime reload when rooms/membership change (legacy admin-jam).
 *  One shared channel however many panels ask (legacy guarded the
 *  same way); callbacks fan out, last unsubscribe removes it. */
const jamAdminListeners = new Set<() => void>();
let jamAdminChannel: ReturnType<SupabaseClient["channel"]> | null = null;

export async function subscribeJamAdmin(onChange: () => void): Promise<() => void> {
  jamAdminListeners.add(onChange);
  if (!jamAdminChannel) {
    const supabase = await adminClient();
    const notify = () => {
      for (const listener of jamAdminListeners) listener();
    };
    jamAdminChannel = supabase
      .channel(ADMIN_CHANNELS.adminJam)
      .on("postgres_changes", { event: "*", schema: "public", table: ADMIN_TABLES.listeningRooms }, notify)
      .on("postgres_changes", { event: "*", schema: "public", table: ADMIN_TABLES.listeningMembers }, notify)
      .subscribe();
  }
  return () => {
    jamAdminListeners.delete(onChange);
    if (jamAdminListeners.size === 0 && jamAdminChannel) {
      const channel = jamAdminChannel;
      jamAdminChannel = null;
      void adminClient().then((supabase) => supabase.removeChannel(channel));
    }
  };
}

// --- Games -------------------------------------------------------------

export interface GamePlayerStat {
  plays: number;
  best: number | null;
  wins: number;
  lastPlayed: string;
}
export interface GamePlayer {
  display_name: string;
  username: string;
  games: Record<string, GamePlayerStat>;
}

export interface GamesAdminData {
  players: GamePlayer[];
  lifetime: AdminRecord;
  presence: { display_name: string; game: string }[];
}

export async function fetchGamesAdmin(): Promise<GamesAdminData> {
  const supabase = await adminClient();
  const [players, lifetime, presence] = await Promise.all([
    rpcRows(ADMIN_RPCS.adminGamePlayerStats),
    rpcRecord(ADMIN_RPCS.adminLifetimeStats).catch(() => ({})),
    supabase
      .from(ADMIN_TABLES.gamePresence)
      .select("user_id, display_name, game, last_seen_at")
      .gt("last_seen_at", new Date(Date.now() - 90 * 1000).toISOString())
      .order("last_seen_at", { ascending: false }),
  ]);
  return {
    players: players.map((row) => {
      const games: Record<string, GamePlayerStat> = {};
      for (const [gameId, raw] of Object.entries(asRecord(row.games))) {
        const stat = asRecord(raw);
        games[gameId] = {
          plays: num(stat.plays),
          best: stat.best === null || stat.best === undefined ? null : num(stat.best),
          wins: num(stat.wins),
          lastPlayed: str(stat.lastPlayed),
        };
      }
      return { display_name: str(row.display_name), username: normalizeUsername(row.username), games };
    }),
    lifetime: asRecord(asRecord(lifetime).games),
    presence: asArray(presence.data).map((p) => ({ display_name: str(p.display_name), game: str(p.game) })),
  };
}

/** Per-game leaderboard, ranked exactly like legacy gameLeaderboard. */
export function gameLeaderboard(players: GamePlayer[], gameId: string): GamePlayer[] {
  const meta = GAMES_META[gameId];
  return players
    .filter((entry) => (entry.games[gameId]?.plays ?? 0) > 0)
    .sort((a, b) => {
      const sa = a.games[gameId];
      const sb = b.games[gameId];
      if (sa.best === null && sb.best !== null) return 1;
      if (sb.best === null && sa.best !== null) return -1;
      if (sa.best !== null && sb.best !== null && sa.best !== sb.best) {
        return meta?.lowerBetter ? sa.best - sb.best : sb.best - sa.best;
      }
      return sb.plays - sa.plays || new Date(sb.lastPlayed).getTime() - new Date(sa.lastPlayed).getTime();
    });
}

export function gameBestLabel(gameId: string, stat: GamePlayerStat | undefined): string {
  if (!stat || stat.best === null) return "—";
  return `${stat.best} ${GAMES_META[gameId]?.unit ?? ""}`.trim();
}

// --- Laundry -----------------------------------------------------------

export interface LaundryAdminState {
  readyToken: number | null;
  updatedAt: string;
  publicBoard: string;
}

export async function fetchLaundryAdmin(): Promise<LaundryAdminState> {
  const supabase = await adminClient();
  const { data, error } = await supabase
    .from(ADMIN_TABLES.laundryStatus)
    .select("ready_token, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = asRecord(data);
  let publicBoard = "Live public board: unreachable";
  try {
    const res = await fetch(FIRESTORE_LAUNDRY_STATUS_URL);
    if (res.ok) {
      const doc = asRecord(await res.json());
      const fields = asRecord(doc.fields);
      const ready = asRecord(fields.readyThrough);
      const value = ready.integerValue ?? ready.doubleValue;
      publicBoard =
        value !== undefined
          ? `Live public board: #${String(value).padStart(3, "0")}`
          : "Live public board: active";
    }
  } catch {
    // Keep the unreachable label, as legacy.
  }
  return {
    readyToken: row.ready_token === undefined ? null : num(row.ready_token),
    updatedAt: str(row.updated_at),
    publicBoard,
  };
}

export async function saveLaundryToken(nextToken: number): Promise<void> {
  const supabase = await adminClient();
  const { data, error } = await supabase
    .from(ADMIN_TABLES.laundryStatus)
    .update({ ready_token: nextToken })
    .eq("id", 1)
    .select("id");
  if (error || !data?.length) {
    throw new Error(
      `${error?.message ?? "No laundry row was updated. Check admin access."}. Run supabase-migration-admin-controls.sql if admin role lacks update permission.`,
    );
  }
  // Best-effort ready push, exactly like legacy sendPushEvent("laundry").
  await sendPushEvent({ action: "laundry" }).catch(() => null);
}

// --- Push (broadcast + subscribers) ------------------------------------

/** POST /api/push with the session bearer, legacy sendPushEvent shape. */
export async function sendPushEvent(payload: AdminRecord): Promise<AdminRecord | null> {
  const supabase = await adminClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  try {
    const response = await fetch("/api/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = (await response.json().catch(() => null)) as AdminRecord | null;
    if (!result) return { error: "Push server is unavailable on this host." };
    if (!response.ok && !result.error) return { error: "Push notifications are unavailable." };
    return result;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Push could not be sent." };
  }
}

export interface PushSubscribers {
  people: { name: string; username: string; email: string; devices: number; userId: string }[];
  totalDevices: number;
  stats: { linkedDevices: number; anonymousDevices: number; laundryWatchers: number } | null;
}

export async function fetchPushSubscribers(): Promise<PushSubscribers> {
  const data = await rpcRecord(ADMIN_RPCS.adminListPushSubscriptions);
  const stats = asRecord(data.stats);
  return {
    people: asArray(data.people).map((person) => ({
      name: str(person.name),
      username: normalizeUsername(person.username),
      email: str(person.email),
      devices: num(person.devices),
      userId: str(person.userId),
    })),
    totalDevices: num(data.totalDevices),
    stats: data.stats
      ? {
          linkedDevices: num(stats.linkedDevices),
          anonymousDevices: num(stats.anonymousDevices),
          laundryWatchers: num(stats.laundryWatchers),
        }
      : null,
  };
}

export async function resetPushSubscriptions(): Promise<number> {
  const data = await rpcRecord(ADMIN_RPCS.adminResetPushSubscriptions);
  return num(data.removed);
}

// --- Mess / Bus editors --------------------------------------------------

export async function fetchMessMenuSetting(): Promise<MessMenu | null> {
  const value = await fetchSettingValue(ADMIN_SETTING_KEYS.messMenuData);
  if (value === null) {
    throw new Error("Mess settings are not initialized. Run supabase-migration-mess-menu.sql first.");
  }
  if (!value) return null;
  const parsed = messMenuSchema.safeParse(JSON.parse(value));
  if (!parsed.success) throw new Error("The saved mess menu has an invalid format.");
  return parsed.data;
}

export async function saveMessMenuSetting(menu: MessMenu): Promise<void> {
  const parsed = messMenuSchema.safeParse(menu);
  if (!parsed.success) {
    throw new Error(
      "Enter valid start and end times for every meal. End times must be later than start times.",
    );
  }
  await saveSettingsPairs([{ key: ADMIN_SETTING_KEYS.messMenuData, value: JSON.stringify(parsed.data) }]);
}

const BUS_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const DAY_ALIASES: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** Legacy busScheduleToText: one "HH:MM From > To (Mon,Wed)" per line. */
export function busScheduleToText(entries: BusEntry[]): string {
  return entries
    .map((entry) => {
      const days = [...entry.days].sort((a, b) => a - b).join();
      const standard = days === [1, 2, 3, 4, 5].join() || days === [0, 6].join();
      const suffix = standard
        ? ""
        : ` (${entry.days.map((day) => BUS_DAY_NAMES[day].slice(0, 3)).join(",")})`;
      return `${entry.time} ${entry.from} > ${entry.to}${suffix}`;
    })
    .join("\n");
}

/** Legacy parseBusScheduleText, same errors. */
export function parseBusScheduleText(text: string, defaultDays: number[]): BusEntry[] {
  const entries: BusEntry[] = [];
  for (const line of text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)) {
    const match = line.match(/^(\d{1,2}:\d{2})\s+(.+?)\s*>\s*(.+?)(?:\s*\(([^)]+)\))?$/);
    if (!match) throw new Error(`Could not read line: "${line}". Use "06:00 LNMIIT > Raja Park".`);
    const [, time, from, to, dayList] = match;
    const normalizedTime = time.padStart(5, "0");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(normalizedTime))
      throw new Error(`Invalid time in line: "${line}".`);
    let days = defaultDays;
    if (dayList) {
      const parsed = dayList.split(",").map((part) => DAY_ALIASES[part.trim().slice(0, 3).toLowerCase()]);
      if (parsed.some((day) => day === undefined)) {
        throw new Error(`Invalid days in line: "${line}". Use e.g. (Mon) or (Mon,Wed,Fri).`);
      }
      days = parsed as number[];
    }
    entries.push({ from: from.trim(), to: to.trim(), time: normalizedTime, days });
  }
  if (!entries.length) throw new Error("Add at least one departure.");
  return entries;
}

export async function fetchBusScheduleSetting(): Promise<BusSchedule | null> {
  const value = await fetchSettingValue(ADMIN_SETTING_KEYS.busScheduleData);
  if (!value) return null;
  const parsed = busScheduleSchema.safeParse(JSON.parse(value));
  if (!parsed.success) throw new Error("The saved bus schedule has an invalid format.");
  return parsed.data;
}

export async function saveBusScheduleSetting(schedule: BusSchedule): Promise<void> {
  const parsed = busScheduleSchema.safeParse(schedule);
  if (!parsed.success) throw new Error("Check the schedule format and try again.");
  await saveSettingsPairs([{ key: ADMIN_SETTING_KEYS.busScheduleData, value: JSON.stringify(parsed.data) }]);
}

// --- Lost & Found review -------------------------------------------------

export interface LostFoundAdminItem {
  id: string;
  item_type: string;
  title: string;
  description: string;
  contact: string;
  photo_url: string;
  status: string;
  created_at: string;
}

export async function fetchLostFoundAdminItems(): Promise<LostFoundAdminItem[]> {
  const supabase = await adminClient();
  const rows = await fetchAllRows(
    (from, to) =>
      supabase
        .from(ADMIN_TABLES.lostFoundItems)
        .select("id,item_type,title,description,contact,photo_url,status,created_at")
        .order("created_at", { ascending: false })
        .range(from, to) as PromiseLike<QueryResult<unknown>>,
  );
  return rows.map((row) => ({
    id: str(row.id),
    item_type: str(row.item_type),
    title: str(row.title),
    description: str(row.description),
    contact: str(row.contact),
    photo_url: str(row.photo_url),
    status: str(row.status),
    created_at: str(row.created_at),
  }));
}

export async function reviewLostFoundItem(id: string, status: "approved" | "rejected"): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase
    .from(ADMIN_TABLES.lostFoundItems)
    .update({ status, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteLostFoundItem(id: string): Promise<void> {
  const supabase = await adminClient();
  const { data: item } = await supabase
    .from(ADMIN_TABLES.lostFoundItems)
    .select("photo_url")
    .eq("id", id)
    .maybeSingle();
  const { error } = await supabase.from(ADMIN_TABLES.lostFoundItems).delete().eq("id", id);
  if (error) throw new Error(error.message);
  const photoPath = str(asRecord(item).photo_url).split("/lost-found-photos/")[1];
  if (photoPath) {
    void supabase.storage.from(ADMIN_BUCKETS.lostFoundPhotos).remove([decodeURIComponent(photoPath)]);
  }
}

// --- Curriculum editor ---------------------------------------------------

export interface CurriculumCourse {
  code: string;
  course: string;
  credits: string;
}
export interface CurriculumSemester {
  total: string;
  note: string;
  courses: CurriculumCourse[];
}
export type CurriculumData = Record<string, { semesters: CurriculumSemester[] }>;

function normalizeCurriculumData(raw: unknown): CurriculumData {
  const source = asRecord(raw);
  const result: CurriculumData = {};
  for (const [branch, value] of Object.entries(source)) {
    const semesters = asArray(asRecord(value).semesters).map((semester) => ({
      total: str(semester.total),
      note: str(semester.note),
      courses: asArray(semester.courses).map((course) => ({
        code: str(course.code),
        course: str(course.course),
        credits: str(course.credits),
      })),
    }));
    if (semesters.length) result[branch] = { semesters };
  }
  return result;
}

/** Saved curriculum, or null when nothing is stored yet (defaults). */
export async function fetchCurriculumSetting(): Promise<CurriculumData | null> {
  const value = await fetchSettingValue(ADMIN_SETTING_KEYS.curriculumData);
  if (!value) return null;
  return normalizeCurriculumData(JSON.parse(value));
}

export async function saveCurriculumSetting(data: CurriculumData): Promise<void> {
  for (const branch of Object.values(data)) {
    for (const semester of branch.semesters) {
      for (const course of semester.courses) {
        if (!course.code.trim() || !course.course.trim() || !(Number(course.credits) > 0)) {
          throw new Error("Check that every course has a name, code, and positive credit value.");
        }
      }
    }
  }
  const supabase = await adminClient();
  const { error } = await supabase
    .from(ADMIN_TABLES.siteSettings)
    .upsert({ key: ADMIN_SETTING_KEYS.curriculumData, value: JSON.stringify(data) }, { onConflict: "key" });
  if (error) {
    throw new Error(
      `Curriculum could not be saved: ${error.message}. Run supabase-migration-curriculum-editor.sql in Supabase.`,
    );
  }
}

// --- Academic dates ------------------------------------------------------

export interface AcademicDateRow {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string;
  date_type: string;
  details: string;
  source_url: string;
}

export async function fetchAcademicDatesAdmin(): Promise<AcademicDateRow[]> {
  const supabase = await adminClient();
  const rows = await fetchAllRows(
    (from, to) =>
      supabase
        .from(ADMIN_TABLES.academicDates)
        .select("id, title, starts_on, ends_on, date_type, details, source_url")
        .order("starts_on")
        .order("title")
        .range(from, to) as PromiseLike<QueryResult<unknown>>,
  );
  return rows.map((row) => ({
    id: str(row.id),
    title: str(row.title),
    starts_on: str(row.starts_on),
    ends_on: str(row.ends_on),
    date_type: str(row.date_type),
    details: str(row.details),
    source_url: str(row.source_url),
  }));
}

export async function saveAcademicDate(input: {
  id?: string;
  title: string;
  dateType: string;
  startsOn: string;
  endsOn: string | null;
  details: string | null;
  sourceUrl: string | null;
}): Promise<void> {
  const supabase = await adminClient();
  const payload: AdminRecord = {
    title: input.title,
    date_type: input.dateType,
    starts_on: input.startsOn,
    ends_on: input.endsOn,
    details: input.details,
    source_url: input.sourceUrl,
  };
  if (input.id) payload.id = input.id;
  const { error } = await supabase.from(ADMIN_TABLES.academicDates).upsert(payload).select("id").single();
  if (error) throw new Error(`Could not save date: ${error.message}`);
}

export async function deleteAcademicDate(id: string): Promise<void> {
  const supabase = await adminClient();
  const { error } = await supabase.from(ADMIN_TABLES.academicDates).delete().eq("id", id);
  if (error) throw new Error(`Could not delete date: ${error.message}`);
}

// --- Page access / order / customisation --------------------------------

export interface VisibilityState {
  /** key -> is_public, registry keys only. */
  byKey: Record<string, boolean>;
  themeEnabled: boolean;
}

export async function fetchVisibility(): Promise<VisibilityState> {
  const supabase = await adminClient();
  // Seed missing registry rows first (legacy loadVisibility), so every
  // toggle below updates a real row. Removed sections are never seeded.
  const defaults = VISIBILITY_SECTIONS.map((s) => ({ section_key: s.key, is_public: true }));
  const { error: seedError } = await supabase
    .from(ADMIN_TABLES.sectionVisibility)
    .upsert(defaults, { onConflict: "section_key", ignoreDuplicates: true });
  if (seedError) throw new Error(seedError.message);
  const [{ data, error }, themeValue] = await Promise.all([
    supabase.from(ADMIN_TABLES.sectionVisibility).select("section_key, is_public").order("section_key"),
    fetchSettingValue(ADMIN_SETTING_KEYS.themeEnabled),
  ]);
  if (error) throw new Error(error.message);
  const knownKeys = new Set(VISIBILITY_SECTIONS.map((s) => s.key));
  const byKey: Record<string, boolean> = {};
  for (const row of asArray(data)) {
    if (knownKeys.has(str(row.section_key))) byKey[str(row.section_key)] = row.is_public !== false;
  }
  return { byKey, themeEnabled: themeValue !== "false" };
}

export async function setSectionVisibility(key: string, isPublic: boolean): Promise<boolean> {
  const supabase = await adminClient();
  const { data, error } = await supabase
    .from(ADMIN_TABLES.sectionVisibility)
    .update({ is_public: isPublic })
    .eq("section_key", key)
    .select("section_key, is_public")
    .maybeSingle();
  if (error || !data) throw new Error("Could not save that visibility change.");
  return asRecord(data).is_public !== false;
}

export async function setAllSectionsPublic(isPublic: boolean): Promise<void> {
  const supabase = await adminClient();
  const keys = VISIBILITY_SECTIONS.filter((s) => s.key !== "auth").map((s) => s.key);
  const { error } = await supabase
    .from(ADMIN_TABLES.sectionVisibility)
    .update({ is_public: isPublic })
    .in("section_key", keys);
  if (error) {
    throw new Error(
      isPublic
        ? `Could not update sections: ${error.message}`
        : `Could not pause public sections: ${error.message}`,
    );
  }
}

/** theme_enabled lives in site_settings; legacy updates the row only. */
export async function setThemeEnabled(enabled: boolean): Promise<void> {
  const supabase = await adminClient();
  const { data, error } = await supabase
    .from(ADMIN_TABLES.siteSettings)
    .update({ value: String(enabled) })
    .eq("key", ADMIN_SETTING_KEYS.themeEnabled)
    .select("key,value")
    .maybeSingle();
  if (error || !data) {
    throw new Error(
      error
        ? `Could not save theme setting: ${error.message}`
        : "Theme setting is missing. Run site identity migration first.",
    );
  }
}

export async function fetchNavOrder(): Promise<string[]> {
  const value = await fetchSettingValue(ADMIN_SETTING_KEYS.navOrder).catch(() => null);
  const allowed = new Set(ORDERABLE_SECTIONS.map((s) => s.path));
  const saved = [
    ...new Set(
      (value?.split(",") ?? [])
        .map(
          (item) =>
            `/${item
              .trim()
              .replace(/^\//, "")
              .replace(/\.html$/, "")}`,
        )
        .filter((path) => allowed.has(path)),
    ),
  ];
  return [...saved, ...ORDERABLE_SECTIONS.map((s) => s.path).filter((path) => !saved.includes(path))];
}

export async function saveNavOrder(order: string[]): Promise<void> {
  await saveSettingsPairs([{ key: ADMIN_SETTING_KEYS.navOrder, value: order.join(",") }]);
}

export interface SiteCustomisationState {
  wallpaperTheme: string;
  customisation: SiteCustomisation;
}

export async function fetchSiteCustomisation(): Promise<SiteCustomisationState> {
  const values = await fetchSettings([ADMIN_SETTING_KEYS.wallpaperTheme, ADMIN_SETTING_KEYS.customisation]);
  let customisation: unknown = null;
  try {
    customisation = values[ADMIN_SETTING_KEYS.customisation]
      ? JSON.parse(values[ADMIN_SETTING_KEYS.customisation])
      : null;
  } catch {
    customisation = null;
  }
  return {
    wallpaperTheme: normalizeWallpaperTheme(values[ADMIN_SETTING_KEYS.wallpaperTheme]),
    customisation: normalizeCustomisation(customisation),
  };
}

export async function saveSiteCustomisation(state: SiteCustomisationState): Promise<void> {
  await saveSettingsPairs([
    { key: ADMIN_SETTING_KEYS.wallpaperTheme, value: state.wallpaperTheme },
    { key: ADMIN_SETTING_KEYS.customisation, value: JSON.stringify(state.customisation) },
  ]);
}

// --- Site identity / profile rules / health ------------------------------

export interface SiteSettingsForm {
  siteName: string;
  siteCredit: string;
  defaultTheme: string;
  googleOneTapEnabled: boolean;
  profileSetupRequired: boolean;
  avatarUploadsEnabled: boolean;
  pushNotificationsEnabled: boolean;
}

export async function fetchSiteSettingsForm(): Promise<SiteSettingsForm> {
  const values = await fetchSettings([
    ADMIN_SETTING_KEYS.siteName,
    ADMIN_SETTING_KEYS.siteCredit,
    ADMIN_SETTING_KEYS.defaultTheme,
    ADMIN_SETTING_KEYS.googleOneTapEnabled,
    ADMIN_SETTING_KEYS.profileSetupRequired,
    ADMIN_SETTING_KEYS.profileAvatarUploadsEnabled,
    ADMIN_SETTING_KEYS.pushNotificationsEnabled,
  ]);
  return {
    siteName: values[ADMIN_SETTING_KEYS.siteName] || "TheDayBoard",
    siteCredit: values[ADMIN_SETTING_KEYS.siteCredit] || "",
    defaultTheme: values[ADMIN_SETTING_KEYS.defaultTheme] === "light" ? "light" : "dusk",
    googleOneTapEnabled: values[ADMIN_SETTING_KEYS.googleOneTapEnabled] !== "false",
    profileSetupRequired: values[ADMIN_SETTING_KEYS.profileSetupRequired] !== "false",
    avatarUploadsEnabled: values[ADMIN_SETTING_KEYS.profileAvatarUploadsEnabled] !== "false",
    pushNotificationsEnabled: values[ADMIN_SETTING_KEYS.pushNotificationsEnabled] !== "false",
  };
}

export async function saveSiteSettingsForm(form: SiteSettingsForm): Promise<void> {
  await saveSettingsPairs([
    { key: ADMIN_SETTING_KEYS.siteName, value: form.siteName.trim() },
    { key: ADMIN_SETTING_KEYS.siteCredit, value: form.siteCredit.trim() },
    { key: ADMIN_SETTING_KEYS.defaultTheme, value: form.defaultTheme },
    { key: ADMIN_SETTING_KEYS.googleOneTapEnabled, value: String(form.googleOneTapEnabled) },
    { key: ADMIN_SETTING_KEYS.profileSetupRequired, value: String(form.profileSetupRequired) },
    { key: ADMIN_SETTING_KEYS.profileAvatarUploadsEnabled, value: String(form.avatarUploadsEnabled) },
    { key: ADMIN_SETTING_KEYS.pushNotificationsEnabled, value: String(form.pushNotificationsEnabled) },
  ]);
}

export async function fetchSigninStats(): Promise<AdminRecord> {
  return rpcRecord(ADMIN_RPCS.adminSigninStats).catch(() => ({}));
}

export interface RetentionState {
  enabled: boolean;
  days: number;
  schedule: string;
  totalRowsCleaned: number;
  lastRun: { finished_at: string; trigger: string; rows_cleaned: number; details: AdminRecord } | null;
  lifetime: AdminRecord;
}

export async function fetchRetention(): Promise<RetentionState> {
  const data = await rpcRecord(ADMIN_RPCS.adminRetentionStats);
  const last = asRecord(data.lastRun);
  return {
    enabled: data.enabled !== false,
    days: num(data.days) || RETENTION.defaultDays,
    schedule: str(data.schedule) || RETENTION.scheduleLabel,
    totalRowsCleaned: num(data.totalRowsCleaned),
    lastRun: data.lastRun
      ? {
          finished_at: str(last.finished_at),
          trigger: str(last.trigger),
          rows_cleaned: num(last.rows_cleaned),
          details: asRecord(last.details),
        }
      : null,
    lifetime: asRecord(data.lifetime),
  };
}

export async function saveRetention(enabled: boolean, days: number): Promise<void> {
  await saveSettingsPairs([
    { key: ADMIN_SETTING_KEYS.operationalRetentionEnabled, value: String(enabled) },
    { key: ADMIN_SETTING_KEYS.operationalRetentionDays, value: String(days) },
  ]);
}

export async function runRetentionCleanup(): Promise<number> {
  const data = await rpcRecord(ADMIN_RPCS.adminRunRetentionCleanup);
  return num(data.rows_cleaned);
}

export interface HealthCheckResult {
  label: string;
  ok: boolean;
}

export async function runHealthChecks(): Promise<HealthCheckResult[]> {
  const supabase = await adminClient();
  const checks: [string, () => PromiseLike<QueryResult<unknown>>][] = [
    ["Site settings", () => supabase.from(ADMIN_TABLES.siteSettings).select("key").limit(1)],
    [
      "Section visibility",
      () => supabase.from(ADMIN_TABLES.sectionVisibility).select("section_key").limit(1),
    ],
    ["User profiles", () => supabase.from(ADMIN_TABLES.userProfiles).select("id,username").limit(1)],
    ["Username RPC", () => supabase.rpc(ADMIN_RPCS.checkUsernameAvailable, { candidate: "test_check" })],
    ["Avatars bucket", () => supabase.storage.from(ADMIN_BUCKETS.avatars).list("", { limit: 1 })],
    ["Laundry status", () => supabase.from(ADMIN_TABLES.laundryStatus).select("ready_token").limit(1)],
    ["Academic dates", () => supabase.from(ADMIN_TABLES.academicDates).select("id").limit(1)],
    ["Lost & Found", () => supabase.from(ADMIN_TABLES.lostFoundItems).select("id").limit(1)],
    ["Access logs", () => supabase.rpc(ADMIN_RPCS.adminListAccessLogs, { p_limit: 1 })],
    ["Push subscriptions", () => supabase.rpc(ADMIN_RPCS.adminListPushSubscriptions)],
  ];
  return Promise.all(
    checks.map(async ([label, run]) => {
      try {
        const result = await run();
        return { label, ok: !result.error };
      } catch {
        return { label, ok: false };
      }
    }),
  );
}

export interface ClientErrorsPage {
  today: number;
  week: number;
  total: number;
  rows: { page_path: string; message: string; kind: string; created_at: string }[];
}

export async function fetchClientErrors(offset: number): Promise<ClientErrorsPage> {
  const data = await rpcRecord(ADMIN_RPCS.adminClientErrors, {
    p_limit: ADMIN_LIMITS.clientErrorPageSize,
    p_offset: offset,
  });
  return {
    today: num(data.today),
    week: num(data.week),
    total: num(data.total),
    rows: asArray(data.rows).map((row) => ({
      page_path: str(row.page_path),
      message: str(row.message),
      kind: str(row.kind),
      created_at: str(row.created_at),
    })),
  };
}
