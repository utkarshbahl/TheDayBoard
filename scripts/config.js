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
  directMessageReactions: "direct_message_reactions",
  conversationMembers: "conversation_members",
  directMessagePins: "direct_message_pins",
  directMessageStars: "direct_message_stars",
  directConversationPreferences: "direct_conversation_preferences",
  directCalls: "direct_calls",
  directCallSignals: "direct_call_signals",
  groupCalls: "group_calls",
  groupCallParticipants: "group_call_participants",
  groupCallSignals: "group_call_signals",
  retentionCleanupRuns: "retention_cleanup_runs",
  lifetimeStatCounters: "lifetime_stat_counters",
  lostFoundItems: "lost_found_items",
  lostFoundWatches: "lost_found_watches",
  lostFoundClaims: "lost_found_claims",
  lostFoundClaimMessages: "lost_found_claim_messages",
  clubInterests: "club_interests",
  clubAnnouncements: "club_announcements",
  academicDates: "academic_dates",
  laundryStatus: "laundry_status",
  laundryTokenHistory: "laundry_token_history",
  splitExpenses: "split_expenses",
  splitSharedExpenses: "split_shared_expenses",
  splitSharedSettlements: "split_shared_settlements",
  codingProfiles: "coding_profiles",
  sitePageViews: "site_page_views",
  busLiveShares: "bus_live_shares",
  busLiveGroups: "bus_live_groups",
  busLiveGroupMembers: "bus_live_group_members",
  gameEvents: "game_events",
  listeningRooms: "listening_rooms",
  listeningQueue: "listening_queue",
  listeningMessages: "listening_messages",
  listeningMembers: "listening_members",
  listeningHistory: "listening_history",
  jamMyHistory: "jam_my_history",
  jamPlaylists: "jam_playlists",
  jamPlaylistItems: "jam_playlist_items",
  listeningSkipVotes: "listening_skip_votes",
  listeningQueueVotes: "listening_queue_votes",
  gamePresence: "game_presence",
  gameChallenges: "game_challenges",
  gameTournamentEntries: "game_tournament_entries",
  gameTeamChallenges: "game_team_challenges",
  gameTeamChallengeMembers: "game_team_challenge_members",
  userPresence: "user_presence",
  splitGroups: "split_groups",
  splitGroupMembers: "split_group_members",
  splitGroupExpenses: "split_group_expenses",
  splitGroupSettlements: "split_group_settlements",
  gamePersonalBestRecords: "game_personal_best_records",
  gameStreakRecords: "game_streak_records",
  jamChatRooms: "jam_chat_rooms",
  splitRecurringTemplates: "split_recurring_templates",
  datesCountdownPins: "dates_countdown_pins",
  personalTimetable: "personal_timetable_classes",
};
// Supabase RPC names, storage buckets and realtime channel names —
// single source of truth, same rule as TABLES above.
export const RPCS = {
  adminClearDirectMessages: "admin_clear_direct_messages",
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
  recordJamMyHistoryPlay: "record_jam_my_history_play",
  adminJamMyHistoryStats: "admin_jam_my_history_stats",
  createJamPlaylist: "create_jam_playlist",
  renameJamPlaylist: "rename_jam_playlist",
  deleteJamPlaylist: "delete_jam_playlist",
  loadJamPlaylist: "load_jam_playlist",
  importJamPlaylist: "import_jam_playlist",
  adminJamPlaylistStats: "admin_jam_playlist_stats",
  recordMessageDraftSaved: "record_message_draft_saved",
  adminMessageDraftStats: "admin_message_draft_stats",
  adminJamReplayStats: "admin_jam_replay_stats",
  recordDatesCalendarDownload: "record_dates_calendar_download",
  adminDatesCalendarStats: "admin_dates_calendar_stats",
  recordLostFoundShare: "record_lost_found_share",
  adminLostFoundShareStats: "admin_lost_found_share_stats",
  adminLostFoundWatchStats: "admin_lost_found_watch_stats",
  startLostFoundClaim: "start_lost_found_claim",
  sendLostFoundClaimMessage: "send_lost_found_claim_message",
  respondLostFoundClaim: "respond_lost_found_claim",
  adminLostFoundClaimStats: "admin_lost_found_claim_stats",
  recordMessMenuShare: "record_mess_menu_share",
  adminMessMenuShareStats: "admin_mess_menu_share_stats",
  recordBusShare: "record_bus_share",
  adminBusShareStats: "admin_bus_share_stats",
  recordLaundryShare: "record_laundry_share",
  adminLaundryShareStats: "admin_laundry_share_stats",
  recordLaundryToken: "record_laundry_token",
  adminLaundryTokenHistoryStats: "admin_laundry_token_history_stats",
  recordClubsShare: "record_clubs_share",
  adminClubsShareStats: "admin_clubs_share_stats",
  clubMyInterests: "club_my_interests",
  adminClubsInterestStats: "admin_clubs_interest_stats",
  clubAnnouncementsState: "club_announcements_state",
  postClubAnnouncement: "post_club_announcement",
  deleteClubAnnouncement: "delete_club_announcement",
  adminClubAnnouncementsStats: "admin_club_announcements_stats",
  recordJamHistorySearch: "record_jam_history_search",
  adminJamHistorySearchStats: "admin_jam_history_search_stats",
  recordSplitShare: "record_split_share",
  adminSplitShareStats: "admin_split_share_stats",
  sendSplitNudge: "send_split_nudge",
  adminSplitNudgeStats: "admin_split_nudge_stats",
  adminListAccessLogs: "admin_list_access_logs",
  adminListDirectMessages: "admin_list_direct_messages",
  adminMessageReactionPinStats: "admin_message_reaction_pin_stats",
  recordMessageThreadSearch: "record_message_thread_search",
  adminMessageThreadSearchStats: "admin_message_thread_search_stats",
  adminMessageStarredStats: "admin_message_starred_stats",
  forwardDirectMessage: "forward_direct_message",
  adminMessageForwardStats: "admin_message_forward_stats",
  createGroupConversation: "create_group_conversation",
  listGroupMembers: "list_group_members",
  addGroupMember: "add_group_member",
  removeGroupMember: "remove_group_member",
  leaveGroupConversation: "leave_group_conversation",
  renameGroupConversation: "rename_group_conversation",
  adminMessageGroupStats: "admin_message_group_stats",
  adminDirectCallStats: "admin_direct_call_stats",
  recordCallCaptionUse: "record_call_caption_use",
  adminCallCaptionStats: "admin_call_caption_stats",
  createGroupCall: "create_group_call",
  inviteGroupCall: "invite_group_call",
  respondGroupCall: "respond_group_call",
  groupCallParticipantProfiles: "group_call_participant_profiles",
  cleanupGroupCalls: "cleanup_group_calls",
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
  getUnreadDirectMessageCount: "get_unread_direct_message_count",
  listDirectConversations: "list_direct_conversations",
  logUserAccess: "log_user_access",
  lookupProfileByUsername: "lookup_profile_by_username",
  markDirectConversationRead: "mark_direct_conversation_read",
  transferListeningHost: "transfer_listening_host",
  createListeningRoom: "create_listening_room",
  listPublicJamRooms: "list_public_jam_rooms",
  setJamRoomVisibility: "set_jam_room_visibility",
  recordJamLyricsUse: "record_jam_lyrics_use",
  createGameChallenge: "create_game_challenge",
  respondGameChallenge: "respond_game_challenge",
  submitGameChallengeScore: "submit_game_challenge_score",
  listGameChallenges: "list_game_challenges",
  recordGameRematch: "record_game_rematch",
  adminGameRematchStats: "admin_game_rematch_stats",
  gameTournamentLeaderboard: "game_tournament_leaderboard",
  adminGameTournamentStats: "admin_game_tournament_stats",
  createTeamChallenge: "create_team_challenge",
  respondTeamChallenge: "respond_team_challenge",
  submitTeamChallengeScore: "submit_team_challenge_score",
  listTeamChallenges: "list_team_challenges",
  adminGameTeamChallengeStats: "admin_game_team_challenge_stats",
  recordMessageMuteDuration: "record_message_mute_duration",
  adminMessageMuteDurationStats: "admin_message_mute_duration_stats",
  profileStatuses: "profile_statuses",
  mySplitGroups: "my_split_groups",
  createSplitGroup: "create_split_group",
  addSplitGroupMember: "add_split_group_member",
  removeSplitGroupMember: "remove_split_group_member",
  leaveSplitGroup: "leave_split_group",
  deleteSplitGroup: "delete_split_group",
  addSplitGroupExpense: "add_split_group_expense",
  deleteSplitGroupExpense: "delete_split_group_expense",
  settleSplitGroupTransfer: "settle_split_group_transfer",
  adminSplitGroupStats: "admin_split_group_stats",
  myGamePersonalBests: "my_game_personal_bests",
  adminGamePersonalBestStats: "admin_game_personal_best_stats",
  myGameStreak: "my_game_streak",
  adminGameStreakStats: "admin_game_streak_stats",
  startJamInChat: "start_jam_in_chat",
  recordJamChatJoin: "record_jam_chat_join",
  adminJamInChatStats: "admin_jam_in_chat_stats",
  recordCodingCompare: "record_coding_compare",
  adminCodingCompareStats: "admin_coding_compare_stats",
  adminProfileStatusStats: "admin_profile_status_stats",
  adminUpgradeStats: "admin_upgrade_stats",
  createBusLiveGroup: "create_bus_live_group",
  joinBusLiveGroup: "join_bus_live_group",
  inviteBusLiveGroup: "invite_bus_live_group",
  leaveBusLiveGroup: "leave_bus_live_group",
  endBusLiveGroup: "end_bus_live_group",
  myBusLiveGroup: "my_bus_live_group",
  adminBusLiveGroupStats: "admin_bus_live_group_stats",
  recordBusStopFavourite: "record_bus_stop_favourite",
  adminBusStopFavouriteStats: "admin_bus_stop_favourite_stats",
  mySplitRecurring: "my_split_recurring",
  createSplitRecurring: "create_split_recurring",
  setSplitRecurringPaused: "set_split_recurring_paused",
  deleteSplitRecurring: "delete_split_recurring",
  adminSplitRecurringStats: "admin_split_recurring_stats",
  myDatesCountdown: "my_dates_countdown",
  setDatesCountdownPin: "set_dates_countdown_pin",
  adminDatesCountdownStats: "admin_dates_countdown_stats",
  myTimetable: "my_timetable",
  addTimetableClass: "add_timetable_class",
  deleteTimetableClass: "delete_timetable_class",
  adminTimetableStats: "admin_timetable_stats",
  recordBusRouteSwap: "record_bus_route_swap",
  adminBusRouteMemoryStats: "admin_bus_route_memory_stats",
};
export const BUCKETS = {
  avatars: "avatars",
  directMessageAttachments: "direct-message-attachments",
  lostFoundPhotos: "lost-found-photos",
};
export const CHANNELS = {
  adminJam: "admin-jam",
  directMessageReadReceipts: "direct-message-read-receipts",
  directMessagesLive: "direct-messages-live",
  directCallsLive: "direct-calls-live",
  directCallLogsLive: "direct-call-logs-live",
  groupCallsLive: "group-calls-live",
  callCaptionsLive: "call-captions-live",
  userPresenceLive: "user-presence-live",
  adminPresenceLive: "admin-presence-live",
  peopleUnreadMessageCount: "people-unread-message-count",
  splitShared: "split-shared",
  splitGroups: "split-groups",
  gameChallengesLive: "game-challenges-live",
  gameTournamentsLive: "game-tournaments-live",
  gameTeamChallengesLive: "game-team-challenges-live",
  jamLiveRooms: "jam-live-rooms",
  lostFoundWatchLive: "lost-found-watch-live",
  lostFoundClaimsLive: "lost-found-claims-live",
  splitRecurring: "split-recurring",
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
  { label: "Messages", sections: [
    { id: "messages", label: "Message Controls", panelId: "privateMessagesAdminPanel" },
    { id: "calls", label: "Calls & Stats", panelId: "callAdminPanel" },
    { id: "message-list", label: "Message List", panelId: "messageListAdminPanel" },
    { id: "message-rules", label: "Message Rules", panelId: "messageRulesAdminPanel" },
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
    { id: "clubs", label: "Clubs", panelId: "clubsAdminPanel" },
    { id: "split", label: "Split & Spend", panelId: "splitAdminPanel" },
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
  splitSpend: "thedayboard-split-spend-v1",
  weather: "thedayboard-lnmiit-weather-v1",
  gamesTypingBest: "thedayboard-games-typing-best-v1",
  gamesWordBest: "thedayboard-games-word-best-v1",
  gamesTriviaBest: "thedayboard-games-trivia-best-v1",
  gamesMemoryBest: "thedayboard-games-memory-best-v1",
  gamesMergeBest: "thedayboard-games-merge-best-v1",
  gamesSnakeBest: "thedayboard-games-snake-best-v1",
  gamesMinesBest: "thedayboard-games-mines-best-v1",
  jamRoom: "thedayboard-jam-room-v1",
  jamMultiSpeaker: "thedayboard-jam-multi-speaker-v1",
  jamRoomState: "thedayboard-jam-room-state-v1",
  codingStatsCache: "thedayboard-coding-stats-v3",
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
  busStopFavourites: "thedayboard-bus-stop-favourites-v1",
  busRouteMemory: "thedayboard-bus-route-memory-v1",
  messMenuCache: "thedayboard-mess-menu-v1",
  laundryReadyTokenCache: "thedayboard-laundry-ready-token-v1",
  cgpaGrades: "thedayboard-cgpa-grades-v1",
  gradeCutoffsCache: "thedayboard-grade-cutoffs-v1",
  pinnedServices: "dayboard-pinned-services",
  navOrder: "dayboard-nav-order-v1",
  lastAccessLog: "dayboard-last-access-log-v1",
  authRequired: "dayboard-auth-required",
  campusSessionId: "lnmiit-campus-session-id",
  profileCache: "dayboard-user-profile-v1",
  messageDraftPrefix: "dayboard-message-draft-v1",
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
  busLiveGroupEnabled: "bus_live_group_enabled",
  busStopFavouritesEnabled: "bus_stop_favourites_enabled",
  busRouteMemoryEnabled: "bus_route_memory_enabled",
  timetableEnabled: "timetable_enabled",
  clubsShareEnabled: "clubs_share_enabled",
  clubsInterestEnabled: "clubs_interest_enabled",
  clubsAnnouncementsEnabled: "clubs_announcements_enabled",
  curriculumData: "curriculum_data",
  datesCalendarDownloadEnabled: "dates_calendar_download_enabled",
  defaultTheme: "default_theme",
  homeDashboardEnabled: "home_dashboard_enabled",
  jamMiniPlayerEnabled: "jam_mini_player_enabled",
  jamMultiSpeakerEnabled: "jam_multi_speaker_enabled",
  jamLiveRoomsEnabled: "jam_live_rooms_enabled",
  jamLyricsEnabled: "jam_lyrics_enabled",
  jamQueueVotingEnabled: "jam_queue_voting_enabled",
  jamQueueDragEnabled: "jam_queue_drag_enabled",
  jamQueueAgainEnabled: "jam_queue_again_enabled",
  jamReplayEnabled: "jam_replay_enabled",
  jamSleepTimerEnabled: "jam_sleep_timer_enabled",
  jamMyHistoryEnabled: "jam_my_history_enabled",
  jamHistorySearchEnabled: "jam_history_search_enabled",
  jamQueuePlayNextEnabled: "jam_queue_play_next_enabled",
  jamPlaylistsEnabled: "jam_playlists_enabled",
  jamInChatEnabled: "jam_in_chat_enabled",
  codingCompareEnabled: "coding_compare_enabled",
  gamesMultiplayerEnabled: "games_multiplayer_enabled",
  gamesTournamentsEnabled: "games_tournaments_enabled",
  gamesRematchEnabled: "games_rematch_enabled",
  gamesTeamChallengesEnabled: "games_team_challenges_enabled",
  gamesStreaksEnabled: "games_streaks_enabled",
  splitGroupsEnabled: "split_groups_enabled",
  splitRecurringEnabled: "split_recurring_enabled",
  datesCountdownEnabled: "dates_countdown_enabled",
  gamesPersonalBestsEnabled: "games_personal_bests_enabled",
  laundryNotice: "laundry_notice",
  laundryShareEnabled: "laundry_share_enabled",
  laundryTokenHistoryEnabled: "laundry_token_history_enabled",
  lostFoundSubmissionsEnabled: "lost_found_submissions_enabled",
  lostFoundShareEnabled: "lost_found_share_enabled",
  lostFoundWatchEnabled: "lost_found_watch_enabled",
  lostFoundClaimsEnabled: "lost_found_claims_enabled",
  messMenuData: "mess_menu_data",
  messMenuShareEnabled: "mess_menu_share_enabled",
  navOrder: "nav_order",
  placementsNotice: "placements_notice",
  privateMessageArchiveEnabled: "private_message_archive_enabled",
  privateMessageCallsEnabled: "private_message_calls_enabled",
  privateMessageGroupCallsEnabled: "private_message_group_calls_enabled",
  privateMessageCallScreenShareEnabled: "private_message_call_screen_share_enabled",
  privateMessageCallRingtoneEnabled: "private_message_call_ringtone_enabled",
  privateMessageCallLogEnabled: "private_message_call_log_enabled",
  privateMessageCallTurnEnabled: "private_message_call_turn_enabled",
  privateMessageCallCaptionsEnabled: "private_message_call_captions_enabled",
  privateMessageAttachmentMaxBytes: "private_message_attachment_max_bytes",
  privateMessageAttachmentMimeTypes: "private_message_attachment_mime_types",
  privateMessageAttachmentUrlTtlSeconds: "private_message_attachment_url_ttl_seconds",
  privateMessageAttachmentsEnabled: "private_message_attachments_enabled",
  privateMessageConversationDeletionEnabled: "private_message_conversation_deletion_enabled",
  privateMessageDeletionEnabled: "private_message_deletion_enabled",
  privateMessageEditWindowMinutes: "private_message_edit_window_minutes",
  privateMessageEditingEnabled: "private_message_editing_enabled",
  privateMessageHistoryPageSize: "private_message_history_page_size",
  privateMessageInboxSearchEnabled: "private_message_inbox_search_enabled",
  privateMessageMaxAttachmentsPerMessage: "private_message_max_attachments_per_message",
  privateMessageMuteEnabled: "private_message_mute_enabled",
  privateMessageMuteDurationsEnabled: "private_message_mute_durations_enabled",
  privateMessageRepliesEnabled: "private_message_replies_enabled",
  privateMessageReactionsEnabled: "private_message_reactions_enabled",
  privateMessagePinnedEnabled: "private_message_pinned_enabled",
  privateMessageThreadSearchEnabled: "private_message_thread_search_enabled",
  privateMessageStarredEnabled: "private_message_starred_enabled",
  privateMessageForwardEnabled: "private_message_forward_enabled",
  privateMessageGroupsEnabled: "private_message_groups_enabled",
  privateMessageDraftsEnabled: "private_message_drafts_enabled",
  privateMessageRetentionDays: "private_message_retention_days",
  privateMessagesEnabled: "private_messages_enabled",
  operationalRetentionEnabled: "operational_retention_enabled",
  operationalRetentionDays: "operational_retention_days",
  googleOneTapEnabled: "google_one_tap_enabled",
  profileAvatarUploadsEnabled: "profile_avatar_uploads_enabled",
  profileStatusEnabled: "profile_status_enabled",
  profileSetupRequired: "profile_setup_required",
  pushNotificationsEnabled: "push_notifications_enabled",
  siteCredit: "site_credit",
  siteName: "site_name",
  splitEnabled: "split_enabled",
  splitShareEnabled: "split_share_enabled",
  splitNudgeEnabled: "split_nudge_enabled",
  splitResetAt: "split_reset_at",
  splitSharedEnabled: "split_shared_enabled",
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
    ["messagesToday", "Messages today"],
    ["callsToday", "Calls today"],
    ["callsLive", "Calls live"],
    ["gamesPlaysToday", "Game plays today"],
    ["lostFoundOpen", "Lost & Found open"],
    ["busLiveNow", "Bus Live sharing"],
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
  { id: "spacing", section: "Shape & layout", label: "Spacing", hint: "Every gap, margin and padding on the site, together.", options: [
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
  leetcodeStatsApi: "/api/leetcode-stats",
  firebaseApp: "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js",
  firebaseFirestore: "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js",
  firestoreLaundryStatus: "https://firestore.googleapis.com/v1/projects/laundry-lnm/databases/(default)/documents/laundry/status",
  placementsApi: "https://placement27.vercel.app/api",
  supabaseUrl: "https://xlepegdbvdrtyvjzhgxm.supabase.co",
  supabasePublishableKey: "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2",
  supabaseLib: "https://esm.sh/@supabase/supabase-js@2",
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
// Bus Live Share: opt-in rider location, no history kept.
export const BUS_LIVE = {
  routes: ["LNMIIT \u2192 Raja Park", "LNMIIT \u2192 Ajmeri Gate", "Raja Park \u2192 LNMIIT", "Ajmeri Gate \u2192 LNMIIT"],
  expiryMs: 90 * 60 * 1000,
  staleMs: 2 * 60 * 1000,
  pollMs: 15 * 1000,
  minUpdateMs: 10 * 1000,
  mapZoom: 14,
  geoTimeoutMs: 20000,
  geoMaximumAgeMs: 5000,
  // Bus group: friends on the same bus. Create with the route above
  // + a destination stop, join by code or invite by @username.
  // Members sharing live see each other and a rough ETA estimate to
  // the destination from their live position (straight-line distance
  // x roadFactor at avgSpeedKmh — labelled an estimate, never exact).
  // Admin toggle key SITE_SETTING_KEYS.busLiveGroupEnabled (default
  // on); off hides the group block and blocks create/join/invite,
  // leaving/ending always works. Groups expire with expiryMs.
  group: {
    maxMembers: 20,
    codeLength: 6,
    avgSpeedKmh: 22,
    roadFactor: 1.3,
    earthRadiusKm: 6371,
    stops: [
      { name: "LNMIIT", latitude: WEATHER.latitude, longitude: WEATHER.longitude },
      { name: "Raja Park", latitude: 26.8905, longitude: 75.8193 },
      { name: "Ajmeri Gate", latitude: 26.9175, longitude: 75.818 },
    ],
    labels: {
      title: "Bus group",
      intro: "On the same bus as friends? Start a group, share the code, and see each other live with a rough ETA to your stop.",
      destination: "Destination stop",
      create: "Create bus group",
      creating: "Creating\u2026",
      created: "Group created. Share the code with friends on the bus.",
      createFailed: "Group could not be created. Leave any current group first, then try again.",
      joinPlaceholder: "Group code",
      join: "Join with code",
      joining: "Joining\u2026",
      joined: "You joined the bus group.",
      joinFailed: "No live bus group with that code. Check it and try again.",
      codeLine: "Group code: {code}",
      routeLine: "{route} \u00b7 to {stop}",
      expiresLine: "Ends by {time} or when the creator ends it.",
      invitePlaceholder: "Invite by @username",
      invite: "Invite",
      inviting: "Inviting\u2026",
      invited: "Invited. They will see the group here next time they open Bus.",
      inviteAlready: "Already in this group.",
      inviteFailed: "Could not invite. Check the @username \u2014 they may already be in a bus group.",
      leave: "Leave group",
      end: "End group for everyone",
      leaveConfirm: "Leave this bus group?",
      endConfirm: "End this bus group for everyone?",
      left: "You left the bus group.",
      ended: "Bus group ended.",
      leaveFailed: "Could not leave the group. Try again.",
      you: "you",
      creator: "creator",
      sharingLive: "sharing live",
      notSharing: "not sharing live yet",
      stale: "location may be old",
      etaLine: "est. ~{minutes} min to {stop} (rough estimate)",
      etaHere: "est. at {stop} now (rough estimate)",
      etaUnknown: "ETA unavailable until they share live",
      membersLine: "{count} in this group",
      unavailable: "Bus group is unavailable right now.",
      adminToggle: "Bus group",
      adminTitle: "Bus Live group",
      adminDetail: "Friends on the same bus create/join a group by code or @username invite and see each other live with a rough ETA. Off hides groups and blocks create/join/invite; leaving/ending always works.",
      adminOn: "Bus group on.",
      adminOff: "Bus group off.",
      adminSaveFailed: "Bus group setting could not save. Try again.",
    },
    adminStats: [
      ["busGroupsCreated", "Bus groups created"],
      ["busGroupsToday", "Bus groups today"],
      ["busGroupsLive", "Bus groups live now"],
      ["busGroupMembersLive", "Group members live now"],
      ["busGroupJoins", "Code joins"],
      ["busGroupJoinsToday", "Code joins today"],
      ["busGroupInvites", "@username invites"],
      ["busGroupInvitesToday", "@username invites today"],
    ],
  },
  // Stop favourites: star stops (plain text), routes touching a
  // favourite stop come first in the schedule. Stored on this device
  // only (STORAGE_KEYS.busStopFavourites); Admin counts favourite
  // adds recorded when starred, not current local favourites.
  // Admin toggle key SITE_SETTING_KEYS.busStopFavouritesEnabled.
  favourites: {
    labels: {
      title: "Favourite stops",
      hint: "Star a stop and its routes come first in the schedule. Saved on this device.",
      star: "\u2605 {stop}",
      unstar: "\u2606 {stop}",
      starAction: "Favourite {stop}",
      unstarAction: "Remove {stop} from favourites",
      adminToggle: "Stop favourites",
      adminTitle: "Bus stop favourites",
      adminDetail: "Star stops on the Bus page; their routes come first in the schedule. Favourites are saved on each device, so counts below are recorded favourite adds, not current favourites. Off hides the stars and the reordering.",
      adminOn: "Stop favourites on.",
      adminOff: "Stop favourites off.",
      adminSaveFailed: "Stop favourites setting could not save. Try again.",
    },
    adminStats: [
      ["busFavouriteAdds", "Favourite adds recorded"],
      ["busFavouriteAddsToday", "Favourite adds today"],
    ],
  },
  // Route memory: last route (with direction) + destination stop
  // picked in Bus Live are remembered on this device only
  // (STORAGE_KEYS.busRouteMemory) and restored next visit; the swap
  // button flips direction. Admin toggle key
  // SITE_SETTING_KEYS.busRouteMemoryEnabled (default on); off hides
  // swap, stops remembering/restoring, and blocks swap counting.
  // Counts are recorded swaps only, never anyone's route or stop.
  routeMemory: {
    labels: {
      swap: "Swap direction \u21c4",
      remembered: "Last route and stop are remembered on this device.",
      adminToggle: "Route memory",
      adminTitle: "Bus route memory",
      adminDetail: "Bus Live remembers the last route, direction and destination stop on each device and offers a plain-text swap-direction button. Routes and stops stay on the device; counts below are recorded swaps only. Off hides swap and stops remembering or restoring.",
      adminOn: "Route memory on.",
      adminOff: "Route memory off.",
      adminSaveFailed: "Route memory setting could not save. Try again.",
    },
    adminStats: [
      ["busRouteSwaps", "Direction swaps recorded"],
      ["busRouteSwapsToday", "Direction swaps today"],
    ],
  },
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
  liveRooms: {
    title: "Live now", emptyText: "No public rooms right now. Create one and make it public.",
    joinLabel: "Join", publicLabel: "Public", privateLabel: "Private",
    makePublicLabel: "Make public", makePrivateLabel: "Make private",
    refreshMs: 5000, membersLabel: "in room", playingLabel: "Playing", pausedLabel: "Paused",
    hostLabel: "Host", unavailableText: "Live rooms are currently unavailable.",
    visibilitySavedText: "Room visibility saved.", visibilityFailedText: "Could not change room visibility.",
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
  },
  // One-tap replay of the current song for the whole room:
  // restarts it from 0, synced, instead of re-queueing it.
  replay: {
    label: "Play again",
    busyLabel: "Restarting…",
    doneText: "Playing again from the start for everyone.",
    failedText: "Could not restart the song. Try again.",
  },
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
  // Personal Jam history on the lobby: songs you queued or played
  // now, across rooms. Own rows only; Load more pages through all
  // of it (no display cap).
  myHistory: {
    title: "Recently played by you",
    emptyText: "Nothing here yet. Queue or play a song in a room and it will show up here.",
    loadingText: "Loading your Jam history…",
    unavailableText: "Your Jam history is currently unavailable.",
    queuedLabel: "Queued by you",
    playedLabel: "Played by you",
    loadMoreLabel: "Load more",
    pageSize: 20,
    // Search your own Jam history inside a room and Queue again
    // into that room. Own rows only; results page with Load more
    // (no display cap). Toggle: SITE_SETTING_KEYS
    // .jamHistorySearchEnabled (needs My history on too).
    search: {
      title: "Search your Jam history",
      placeholder: "Search songs you queued or played\u2026",
      hintText: "Type to search your own Jam history, then queue a song again into this room.",
      searchingText: "Searching your Jam history\u2026",
      emptyText: "No songs in your Jam history match that.",
      failedText: "Your Jam history could not be searched. Try again.",
      minLength: 2,
      debounceMs: 300,
      pageSize: 20,
      adminToggleLabel: "History search",
      adminToggleTitle: "Jam history search + Queue again",
      adminToggleDetail: "Inside a room, search your own Jam history and queue a song again into the room. Needs My history on. Off hides the search.",
      adminStats: [
        ["jamHistorySearches", "History searches"],
        ["jamHistorySearchesToday", "History searches today"],
        ["jamHistoryRequeues", "Queued again from history"],
        ["jamHistoryRequeuesToday", "Queued again from history today"],
      ],
    },
  },
  // Personal playlists: save a room queue / recently played as a
  // named list, queue-all into any room you are in, rename/delete,
  // share by code (code imports a copy for another signed-in user).
  // Own rows only; writes go through RPCs. maxItems mirrors the
  // create_jam_playlist check in the v398 migration.
  playlists: {
    title: "Your playlists",
    nameMaxLength: 60,
    maxItems: 500,
    codeLength: 8,
    labels: {
      empty: "No playlists yet. Save a room queue or its recently played songs as one.",
      loading: "Loading your playlists…",
      unavailable: "Your playlists are currently unavailable.",
      namePlaceholder: "Playlist name",
      saveQueue: "Save queue as playlist",
      saveHistory: "Save recently played as playlist",
      save: "Save playlist",
      saving: "Saving…",
      saved: "Saved {name} ({count} songs). Its code is {code}.",
      queueEmpty: "The queue is empty, so there is nothing to save yet.",
      historyEmpty: "Nothing played yet, so there is nothing to save yet.",
      tooLong: "That is too many songs for one playlist.",
      saveFailed: "Playlist could not be saved. Try again.",
      songs: "{count} songs",
      song: "1 song",
      code: "Code {code}",
      copyCode: "Copy code",
      copied: "Copied",
      queueAll: "Queue all",
      queueing: "Queueing…",
      queued: "Queued {count} songs from {name}.",
      queuedNone: "Those songs are already in the queue.",
      queueFailed: "Playlist could not be queued. Try again.",
      rename: "Rename",
      renamePrompt: "New name for this playlist",
      renamed: "Playlist renamed.",
      renameFailed: "Playlist could not be renamed. Try again.",
      remove: "Delete",
      deleteConfirm: "Delete playlist {name}? Its code will stop working.",
      deleted: "Playlist deleted.",
      deleteFailed: "Playlist could not be deleted. Try again.",
      importTitle: "Add a playlist by code",
      importPlaceholder: "Playlist code",
      importLabel: "Add playlist",
      importing: "Adding…",
      imported: "Added {name} ({count} songs) to your playlists.",
      importedOwn: "That code is already one of your playlists.",
      importFailed: "No playlist with that code. Check it and try again.",
      off: "Playlists are currently turned off.",
      adminToggle: "Playlists",
      adminTitle: "Jam playlists",
      adminDetail: "Save a room queue or recently played as a named personal playlist, queue it into any room, and share it by code so another signed-in person can import a copy. Off hides playlists and blocks saving, queueing and importing; existing playlists stay saved.",
    },
    adminStats: [
      ["playlistsCreated", "Playlists created"],
      ["playlistsCreatedToday", "Playlists created today"],
      ["playlistsNow", "Playlists now"],
      ["playlistSongsNow", "Playlist songs now"],
      ["playlistPeople", "People with playlists"],
      ["playlistsLoaded", "Playlists queued into rooms"],
      ["playlistsLoadedToday", "Playlists queued today"],
      ["playlistsImported", "Playlists imported by code"],
      ["playlistsImportedToday", "Playlists imported today"],
    ],
  },
  hostTransferStaleMs: 5 * 60 * 1000,
  // Jam rooms started from a Messages chat (MESSAGES.jamInChat copy):
  // the join link is the existing room link, tagged from=chat so a
  // join that started in a chat is counted once per person per day.
  jamInChat: {
    joinPath: "/listen?room={code}&from=chat",
    roomLinkPattern: "\\/listen\\?room=(\\d{6})",
    fromParam: "from",
    fromValue: "chat",
  },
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
  memoryPairs: 8, memorySymbols: ["★","♥","◆","●","▲","■","✿","☀"],
  memoryFlipBackMs: 700,
  mergeSize: 4, mergeTarget: 2048, mergeAnimMs: 170, mergeSpawnFourChance: 0.1,
  snakeCells: 20, snakeStartMs: 170, snakeMinMs: 80, snakeSpeedUpMs: 4,
  minesRows: 9, minesCols: 9, minesCount: 10,
  // Central start/end overlay copy for every game (one system, all games).
  overlay: { readyLabel: "Ready", playLabel: "Play", againLabel: "Play again",
    allGamesLabel: "All games", keepGoingLabel: "Keep going", burstPieces: 26 },
  multiplayer: {
    title: "Challenge a friend", intro: "Pick a game, enter their @username, and play live at the same time.",
    usernamePlaceholder: "@username", challengeLabel: "Challenge", incomingLabel: "Incoming challenges",
    outgoingLabel: "Your challenges", acceptLabel: "Accept", declineLabel: "Decline", cancelLabel: "Cancel",
    waitingLabel: "Waiting for them to accept…", startingLabel: "Starting in", resultWinLabel: "You win!",
    resultLoseLabel: "You lose", resultDrawLabel: "Draw", refreshMs: 5000,
    inviteExpiryMs: 5 * 60 * 1000, startDelayMs: 5000, scoreWaitMs: 3 * 60 * 1000,
    games: ["typing", "reaction", "trivia", "memory", "merge", "snake", "mines", "word"],
    unavailableText: "Multiplayer challenges are currently unavailable.",
    sentText: "Challenge sent.", failedText: "Challenge could not be sent. Check the @username.",
    opponentScoreLabel: "Opponent", yourScoreLabel: "You", liveLabel: "Live challenge",
    finishLabel: "Finish and submit score", submittedText: "Score submitted. Waiting for opponent…",
    typingDurationSeconds: 30, reactionFoulMs: 9999,
    durationsMs: { typing: 35000, reaction: 20000, trivia: 180000, memory: 120000,
      merge: 120000, snake: 120000, mines: 180000, word: 180000 },
    labels: { game: "Game", opponent: "Opponent", outgoing: "Sent challenges",
      active: "Live now", recent: "Recent results", cancel: "Cancel", open: "Open",
      empty: "No challenges yet — send one above.", you: "You", vs: "vs", foul: "Foul",
      waitingOpponent: "Score in — waiting for your opponent…",
      playing: "Live — your score submits when you finish or time runs out.",
      submitted: "Score submitted.", retryScore: "Retry score", dismiss: "Dismiss",
      pending: "Pending", declined: "Declined", expired: "Expired", cancelled: "Cancelled",
      completed: "Completed", activeStatus: "Live", startsIn: "starts in", endsIn: "ends in",
      expiresIn: "expires in", sent: "Challenge sent — waiting for them to accept.",
      accepted: "Accepted — get ready!", unavailable: "Challenges are unavailable right now.",
      enterUsername: "Enter your opponent's @username.", selfChallenge: "You cannot challenge yourself.",
      timeUp: "Time up — submitting your current score.", score: "score",
      incoming: "Incoming challenge",
      scoreWait: "Still waiting — the result lands here as soon as they finish." },
  },
  // Rematch: after a completed challenge result, one plain-text tap
  // sends a fresh challenge for the same game to the same @username
  // through the existing challenge create. Copy lives here.
  rematch: {
    label: "Rematch",
    sentText: "Rematch sent — waiting for them to accept.",
    failedText: "Rematch could not be sent. Try again.",
    unavailableText: "Rematches are unavailable right now.",
  },
  // Team challenges: 2v2 for the scored games above. You pick a
  // teammate and two opponents by @username; once everyone accepts,
  // each person plays the game once (same seeded setup for all four)
  // and the two team totals decide it. Copy lives here, plain text.
  teamChallenges: {
    title: "Team challenge 2v2",
    intro: "Pick a teammate and two opponents by @username. Once everyone accepts, each of you plays once — your first finished score counts and the team totals decide it.",
    refreshMs: 8000,
    labels: {
      game: "Game", teammate: "Your teammate", opponentOne: "Opponent 1",
      opponentTwo: "Opponent 2", usernamePlaceholder: "@username",
      create: "Send team challenge", sending: "Sending…",
      sent: "Team challenge sent — waiting for everyone to accept.",
      failed: "Team challenge could not be sent. Check the @usernames.",
      fillAll: "Enter your teammate and both opponents by @username.",
      distinct: "Pick three different people, none of them you.",
      empty: "No team challenges yet — send one above.",
      incoming: "Team invites for you", open: "Open team challenges",
      recent: "Recent team results", accept: "Accept", decline: "Decline",
      cancel: "Cancel", play: "Play your game", you: "You",
      yourTeam: "Your team", otherTeam: "Opponents", vs: "vs",
      waitingAccept: "Waiting for {names} to accept",
      acceptedYou: "You accepted — waiting for the rest of the team.",
      allIn: "Everyone is in — play your game when you are ready.",
      waitingScores: "Waiting for {names} to play",
      scoreIn: "Your score is in — waiting for the rest.",
      submitted: "Score submitted for your team.",
      submitFailed: "Your team score could not be submitted. Open the challenge and try Play again.",
      playingNote: "Team challenge: finish this game and your score counts for your team.",
      win: "Your team wins!", lose: "Your team loses", draw: "Draw",
      pending: "Pending", active: "Live", completed: "Completed",
      declined: "Declined", cancelled: "Cancelled", expired: "Expired",
      expiresIn: "expires in", noScore: "not played yet",
      unavailable: "Team challenges are unavailable right now.",
      adminToggle: "Team challenges",
      adminTitle: "Games team challenges 2v2",
      adminDetail: "Two-versus-two challenges for the scored games: a teammate and two opponents by @username, everyone accepts, each plays once with the same seeded setup and the combined team totals decide it. Turning off hides the panel and blocks new challenges and accepts; open challenges can still finish.",
      adminOn: "Team challenges on.", adminOff: "Team challenges off.",
      adminSaveFailed: "Team challenges setting could not save. Try again.",
    },
    adminStats: [
      ["teamCreated", "Team challenges created"],
      ["teamCreatedToday", "Team challenges today"],
      ["teamAccepted", "Team invites accepted"],
      ["teamScores", "Team scores submitted"],
      ["teamCompleted", "Team challenges completed"],
      ["teamCompletedToday", "Team challenges completed today"],
      ["teamPendingNow", "Team challenges pending now"],
      ["teamActiveNow", "Team challenges live now"],
    ],
  },
  // Weekly tournaments: one per scored game (the multiplayer list above),
  // Monday-Sunday. Entering is free; your best score from real plays that
  // week is your rank. Copy lives here, visuals in styles/games.css.
  tournament: {
    title: "Weekly tournament",
    intro: "Enter a game, then play it any time this week — your best score is your rank. New week, clean board every Monday.",
    pageSize: 25, refreshMs: 30000,
    labels: { enter: "Enter tournament", entered: "You are in", withdraw: "Withdraw",
      play: "Play", loadMore: "Load more", showing: "Showing", of: "of",
      entrants: "entrants", entrant: "entrant", yourRank: "Your rank",
      best: "best", plays: "plays", playSingular: "play", noScore: "No score yet",
      empty: "No entrants yet this week — be the first in.",
      weekOf: "Week of", to: "to",
      unavailable: "Tournaments are unavailable right now.",
      enterFailed: "Could not enter. Try again.",
      withdrawFailed: "Could not withdraw. Try again.",
      enteredText: "You are in — play this week and your best score counts.",
      withdrawnText: "Withdrawn. You can enter again any time this week." },
  },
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
    typing: { hubText: "Type the endless passage. How fast are your fingers?", hubTag: "Solo · 30–60s", name: "Key Rush", unit: "WPM", icon: "⌨", tagline: "Type the endless passage. Green is right, red is wrong.", start: "Start typing", endIcon: "⚑" },
    reaction: { hubText: "Wait for green, then tap before you can think.", hubTag: "Solo · reflex", name: "Blink Reflex", unit: "ms", lowerBetter: true, icon: "ϟ", tagline: "Wait for green, then tap as fast as you can. Early is a foul.", start: "Start", endIcon: "ϟ" },
    stop: { hubText: "Stop the invisible timer dead on target. Pass the phone.", hubTag: "2–4 players · same phone", name: "Blind Stop", unit: "wins", winsBest: true, icon: "◷", tagline: "Stop the invisible timer dead on target. Pass the phone each turn.", start: "Set up players", endIcon: "★" },
    word: { hubText: "Guess the secret 5-letter word in six tries — solo, or a friend sets it.", hubTag: "Solo / duel · word", name: "Word Duel", unit: "pts", icon: "Aa", tagline: "Guess the 5-letter word in six tries. Green right, blue near, grey out.", start: "New solo word", endIcon: "✦" },
    trivia: { hubText: "Ten questions, fifteen seconds each. Fast answers score more.", hubTag: "Solo · trivia", name: "Brain Rush", unit: "pts", icon: "?", tagline: "Ten questions, fifteen seconds each. Fast answers score more.", start: "Start quiz", endIcon: "?" },
    memory: { hubText: "Flip the cards and match all eight pairs in as few moves as you can.", hubTag: "Solo · memory", name: "Pair Up", unit: "pts", icon: "▦", tagline: "Flip cards and match all eight pairs in as few moves as you can.", start: "Shuffle & play", endIcon: "✦" },
    merge: { hubText: "Slide the tiles, merge the numbers, chase the 2048 tile.", hubTag: "Solo · puzzle", name: "Merge 2048", unit: "pts", icon: "2⁴", tagline: "Slide tiles, merge same numbers, chase the 2048 tile.", start: "New game", endIcon: "2⁴" },
    snake: { hubText: "Eat, grow, speed up — just do not bite yourself.", hubTag: "Solo · arcade", name: "Sky Snake", unit: "pts", icon: "∿", tagline: "Eat the red food, grow longer, do not bite yourself or the walls.", start: "Start", endIcon: "✹" },
    mines: { hubText: "Clear the board without stepping on one of the ten mines.", hubTag: "Solo · logic", name: "Minefield", unit: "pts", icon: "✹", tagline: "Reveal every safe square. Numbers count neighbouring mines. Flag the rest.", start: "New board", endIcon: "✹" },
  },
  // Sentence bank: scripts/games-sentences.js (Games page only).
};
export const TIMEOUTS = {
  debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000,
  messageActionsHideMs: 900, messageActionsTouchHideMs: 2500, messageToastMs: 8000,
  adminOverviewRefreshMs: 30000, adminAuthRetryMs: 800, adminRequestMs: 20000,
  busScheduleWaitMs: 2500, idleTimeoutMs: 2500, idleFallbackMs: 1200,
  commandPaletteFocusMs: 20, datesRequestMs: 8000, placementsRequestMs: 15000,
  leetcodeUpstreamMs: 8000, homeLaundryWaitMs: 9000, shareFeedbackMs: 1400,
  liveReloadDebounceMs: 400, usernameCheckDebounceMs: 320,
  splitSyncDebounceMs: 800, laundryUpdatedTickMs: 60000, clockTickMs: 60000,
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
  // Codeforces/LeetCode are never hammered. Cache key v3.
  statsCacheMs: 60 * 1000,
  codeforcesStatusGapMs: 2100,
  solvedCacheMs: 60 * 1000,
  refreshMinGapMs: 15 * 1000,
  requestTimeoutMs: 8000,
  labels: {
    loading: "Loading campus profiles…",
    updating: "Updating live coding stats…",
    justUpdated: "Live coding stats are already up to date.",
    refresh: "Refresh data",
    refreshing: "Refreshing…",
    ranked: "Ranked by the average campus percentile of each available platform rating. A missing or unrated platform is skipped; solved counts are shown for context.",
  },
  // Solved = the profile total (every accepted submission), never a
  // unique-problem count. Codeforces counts OK verdicts in
  // user.status; LeetCode's "All" accepted count is already that
  // total. Cache key bumped to v2 so stale unique counts are gone.
  // Rank shows once per row: first column on desktop, inline next
  // to @username on mobile (styles/coding-leaderboard.css).
  rankPadLength: 2,
  // Compare two people side by side by @username, reusing the live
  // board values (profile-total solved counts included). Plain-text
  // rows only; only a count is recorded for Admin.
  compare: {
    labels: {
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
      adminDetail: "Pick two people on the Coding leaderboard and see Codeforces and LeetCode rating and solved counts side by side, from the same live values as the board. Off hides compare; the board stays.",
    },
    rows: [
      ["campus", "Campus rating"],
      ["cfRating", "Codeforces rating"],
      ["cfSolved", "Codeforces solved"],
      ["lcRating", "LeetCode rating"],
      ["lcSolved", "LeetCode solved"],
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
  leetcodeCacheSeconds: 60, leetcodeBatchMax: 100, leetcodeStaleSeconds: 120,
  // maxlength for Admin/curriculum form fields (template attributes).
  fieldMax: { short: 40, credits: 50, name: 80, title: 120, courseName: 160,
    notice: 200, announcement: 240, link: 300, details: 500 },
};
// Chat photos: compress on selection so send + receive are fast; decode-wait
// cap so photos paint with the messages without ever hanging the thread.
export const MESSAGES = {
  photoMaxDimension: 1600, photoCompressAboveBytes: 350 * 1024,
  photoQuality: 0.82, photoDecodeWaitMs: 1500,
  imageExtensions: ["jpg","jpeg","png","webp","gif","heic","heif","avif"],
  webSafeImageTypes: ["image/jpeg","image/png","image/webp","image/gif"],
  typingOverthinkingMs: 7000, typingIdleMs: 10000, longPressMs: 450,
  replyPreviewChars: 90, editMaxLength: 2000,
  composerMaxHeightPx: 160, signedUrlRefreshMarginMs: 60000,
  // One reaction per person per message; the database check constraint
  // mirrors this exact set, so change both together.
  reactionEmojis: ["❤️", "😂", "👍", "😮", "😢", "🙏"],
  pinnedMaxPerConversation: 3,
  pinnedJumpLoadAttempts: 10, pinnedFlashMs: 1600,
  // Search inside one conversation: full-history text match (same
  // retention window as the thread), jump to a match loading older
  // pages as needed. Only the search count is recorded for Admin
  // stats; the query text is never stored anywhere.
  threadSearch: {
    minChars: 2,
    loadAttempts: 40,
    labels: {
      placeholder: "Search in this chat",
      ariaLabel: "Search in this chat",
      older: "Older",
      newer: "Newer",
      count: "{current} of {total}",
      noMatches: "No matches",
      failed: "Search could not run. Please try again.",
      notLoaded: "That message could not be loaded. Load older messages and try again.",
      adminToggle: "Chat search",
      adminTitle: "Allow searching inside a chat",
      adminDetail: "Find a word in the open conversation and jump to it. Only how many searches happen is counted, never what was searched.",
    },
    adminStats: [
      ["threadSearchesTotal", "Chat searches"],
      ["threadSearchesToday", "Chat searches today"],
    ],
  },
  // Starred messages: star any message for yourself only (own-only
  // rows, the other person never sees them), then jump back to it
  // from the Starred list in the inbox. Copy lives here; the list
  // reuses the pinned-bar rows and the action pill gains one icon.
  starred: {
    jumpLoadAttempts: 40,
    labels: {
      star: "Star message",
      unstar: "Unstar message",
      toggle: "Starred",
      empty: "No starred messages yet. Star a message and it will show up here.",
      failed: "Message could not be starred. Please try again.",
      unstarFailed: "Message could not be unstarred. Please try again.",
      notLoaded: "That starred message could not be loaded. Load older messages and try again.",
      adminToggle: "Starred messages",
      adminTitle: "Allow starring messages",
      adminDetail: "Star a message for yourself only and jump back to it from the Starred list. Existing stars stay visible and can still be removed when turned off.",
    },
    adminStats: [
      ["starredTotal", "Messages starred"],
      ["starredToday", "Starred today"],
      ["starredNow", "Starred now"],
      ["starredUsers", "People with stars"],
    ],
  },
  // Forward a text message to another existing conversation from
  // the message action pill. The picker is plain-text rows (pinned
  // pattern) labelled by @username only; attachments never move.
  forward: {
    labels: {
      forward: "Forward message",
      pickerLabel: "Forward to",
      cancel: "Cancel forwarding",
      empty: "No other conversations yet. Start another chat first, then forward here.",
      textOnly: "Text only — attachments are not forwarded.",
      done: "Forwarded to {name}.",
      failed: "Message could not be forwarded. Please try again.",
      off: "Forwarding is turned off.",
      adminToggle: "Forward messages",
      adminTitle: "Allow forwarding messages",
      adminDetail: "Forward a text message to another existing conversation from the message actions. Attachments are never forwarded.",
    },
    adminStats: [
      ["forwardedTotal", "Messages forwarded"],
      ["forwardedToday", "Forwarded today"],
    ],
  },
  // Group chats: a named group conversation with several @username
  // members, reusing the same thread, composer, reactions, pins,
  // stars, search and forward as direct chats. The creator manages
  // members; anyone can leave. Copy lives here, plain-text controls.
  groups: {
    maxMembers: 50,
    nameMaxLength: 60,
    labels: {
      newGroup: "New group",
      createTitle: "Create a group",
      namePlaceholder: "Group name",
      membersPlaceholder: "@username, @username",
      membersHint: "Add at least two people by exact @username, separated by commas.",
      create: "Create group",
      cancel: "Cancel",
      creating: "Creating group…",
      created: "Group created.",
      tooFew: "Add at least two people by @username.",
      tooMany: "A group can have up to {max} people.",
      unknown: "Could not find: {names}. Check the @usernames and try again.",
      invalidName: "Give the group a name first.",
      off: "Group chats are turned off.",
      failed: "Group could not be created. Please try again.",
      members: "Group members",
      memberCount: "{count} members",
      creator: "creator",
      you: "You",
      online: "online",
      offline: "offline",
      addPlaceholder: "@username",
      add: "Add",
      added: "{name} added to the group.",
      alreadyMember: "{name} is already in this group.",
      addUnknown: "No discoverable profile found for {name}.",
      addFailed: "That person could not be added. Please try again.",
      remove: "Remove",
      removeConfirm: "Remove {name} from this group?",
      removed: "{name} removed from the group.",
      removeFailed: "That member could not be removed. Please try again.",
      rename: "Rename",
      renamed: "Group renamed.",
      renameFailed: "Group could not be renamed. Please try again.",
      leave: "Leave group",
      leaveConfirm: "Leave {name}? You will stop seeing new messages in this group.",
      left: "You left {name}.",
      leaveFailed: "You could not leave this group. Please try again.",
      membersFailed: "Group members could not be loaded.",
      adminToggle: "Group chats",
      adminTitle: "Allow group chats in Messages",
      adminDetail: "Create a named group with several people and message together. Turning this off stops new groups and member changes; existing groups stay readable and anyone can still leave.",
    },
    adminStats: [
      ["groupsTotal", "Groups created"],
      ["groupsToday", "Groups created today"],
      ["groupsNow", "Groups now"],
      ["groupMembers", "Group members"],
      ["groupMessages", "Group messages"],
      ["groupMessagesToday", "Group messages today"],
    ],
  },
  // Drafts: unsent composer text saved per conversation on this
  // device only (direct + group), restored on reopen/switch and
  // cleared on send. Draft text never leaves the device; only a
  // count is recorded for Admin, once per chat per visit.
  drafts: {
    labels: {
      adminToggle: "Message drafts",
      adminTitle: "Keep unsent drafts per chat",
      adminDetail: "Unsent text is kept per conversation on the person's own device only and restored when they reopen that chat; sending clears it. Draft text is never stored on the server. Off stops saving and restoring drafts.",
    },
    adminStats: [
      ["draftsSaved", "Message drafts saved"],
      ["draftsSavedToday", "Message drafts saved today"],
    ],
  },
  // Jam in chat: start a Jam room from a direct/group thread
  // (plain-text item in the thread settings menu). The room is the
  // existing one-room-per-host Jam room; a plain message with the
  // room link is posted in the chat and renders a one-tap Join Jam
  // link under it. The message template mirrors the SQL in
  // supabase-migration-jam-in-chat-coding-compare-20261225.sql —
  // change both together.
  jamInChat: {
    messageTemplate: "Jam room started by @{username} — tap Join Jam to listen together: /listen?room={code}",
    labels: {
      start: "Start Jam",
      starting: "Starting Jam…",
      created: "Jam room {code} started — Join Jam link posted in this chat. Tap it to open your room.",
      alreadyHosting: "You are already hosting Jam room {code} — Join Jam link posted in this chat again.",
      alreadyPosted: "Jam room {code} link is already in this chat — tap Join Jam on that message.",
      inOtherRoom: "You are already in Jam room {code}. Leave that room first, then start Jam here.",
      join: "Join Jam",
      openOwn: "Open your Jam room",
      inThisRoom: "You are in this Jam · Open room",
      off: "Jam in chat is currently turned off.",
      failed: "Jam could not be started. Please try again.",
      adminToggle: "Jam in chat",
      adminTitle: "Start Jam from a chat",
      adminDetail: "Start Jam in the thread settings of a direct or group chat posts a one-tap Join Jam link in that chat, using the host's one Jam room. Off hides Start Jam and blocks starting; existing rooms and links keep working.",
    },
    adminStats: [
      ["jamChatStarted", "Jam rooms started from chat"],
      ["jamChatStartedToday", "Started from chat today"],
      ["jamChatInvites", "Join Jam links posted"],
      ["jamChatInvitesToday", "Join Jam links today"],
      ["jamChatJoins", "Joins from chat"],
      ["jamChatJoinsToday", "Joins from chat today"],
      ["jamChatActiveNow", "Chat Jam rooms live now"],
      ["jamChatConversations", "Chats with Jam"],
    ],
  },
  // Mute durations: muting a chat can last 1 hour, 8 hours or
  // forever. A timed mute stops silencing alerts on its own when it
  // runs out; older forever mutes keep working as they are.
  muteDurations: {
    options: [
      { id: "1h", hours: 1, label: "Mute for 1 hour" },
      { id: "8h", hours: 8, label: "Mute for 8 hours" },
      { id: "forever", hours: null, label: "Mute forever" },
    ],
    labels: {
      mute: "Mute", unmute: "Unmute",
      mutedUntil: "Muted until {time}",
      mutedForever: "Muted forever",
      unmuted: "Chat unmuted.",
      failed: "Mute could not be updated. Try again.",
      adminToggle: "Mute durations",
      adminTitle: "Mute a chat for 1 hour, 8 hours or forever",
      adminDetail: "Muting a conversation offers 1 hour, 8 hours or forever; a timed mute stops silencing alerts by itself when it runs out. Turning off brings back the single Mute option; timed mutes already set still run out on time.",
    },
    adminStats: [
      ["muteDurationsTotal", "Mute durations chosen"],
      ["muteDurationsToday", "Mute durations today"],
      ["muteOneHour", "Muted for 1 hour"],
      ["muteEightHours", "Muted for 8 hours"],
      ["muteForever", "Muted forever"],
      ["mutedTimedNow", "Chats muted on a timer now"],
      ["mutedForeverNow", "Chats muted forever now"],
    ],
  },
  labels: {
    react: "React",
    reactWith: "React with",
    removeReaction: "Remove your reaction",
    reactionFailed: "Reaction could not be saved. Please try again.",
    pin: "Pin message",
    unpin: "Unpin message",
    pinned: "Pinned",
    pinnedByYou: "You",
    pinFailed: "Message could not be pinned. Please try again.",
    unpinFailed: "Message could not be unpinned. Please try again.",
    pinLimit: "Only 3 messages can be pinned in one conversation. Unpin one first.",
    pinnedNotLoaded: "That pinned message could not be loaded. Load older messages and try again.",
    adminReactionsToggle: "Reactions",
    adminReactionsTitle: "Allow message reactions",
    adminReactionsDetail: "One emoji reaction per person per message. Existing reactions stay visible when turned off.",
    adminPinnedToggle: "Pinned messages",
    adminPinnedTitle: "Allow pinned messages",
    adminPinnedDetail: "Up to 3 pinned messages per conversation, shown at the top of the chat. Existing pins stay visible and can still be unpinned when turned off.",
  },
  adminStats: [
    ["reactionsTotal", "Reactions total"], ["reactionsToday", "Reactions today"],
    ["pinnedTotal", "Pinned messages"], ["pinnedConversations", "Chats with pins"],
  ],
  // Fallbacks when the private_message_* site settings are unset; Admin
  // shows these same defaults, so both read from here.
  defaults: {
    retentionDays: 7, historyPageSize: 50, historyPageSizeMin: 10,
    editWindowMinutes: 15, maxAttachments: 5,
    maxAttachmentsMax: 20, attachmentMaxBytes: 10 * 1024 * 1024,
    attachmentMimeTypes: "image/jpeg,image/png,image/webp,application/pdf",
    attachmentUrlTtlSeconds: 3600, attachmentUrlTtlMinSeconds: 300,
    attachmentUrlTtlMaxSeconds: 604800,
  },
};
// Voice/video calls in Messages (WebRTC; Supabase rows carry
// offer/answer + ICE candidates only). Media is peer-to-peer when a
// direct path exists. The free public Open Relay TURN entries below
// are only a fallback for strict NAT/firewall pairs: shared public
// credentials, no SLA, and the provider can rate-limit/revoke them,
// so Admin can switch the relay off. A private TURN account would
// replace those entries; no paid service is assumed here.
export const CALLS = {
  ringTimeoutMs: 45000,
  connectTimeoutMs: 30000,
  iceCandidatePoolSize: 4,
  iceRestartAfterMs: 8000,
  iceRestartGraceMs: 5000,
  iceRestartMaxAttempts: 2,
  terminalStatuses: ["declined", "cancelled", "missed", "ended", "failed"],
  qualityPollMs: 3000,
  qualityWeakRttMs: 400,
  qualityWeakLossRatio: 0.08,
  ringtone: { frequencyHz: 880, beepMs: 700, gapMs: 1300, gain: 0.04, vibratePattern: [350, 250, 350] },
  featureDefaults: { screenShare: true, ringtone: true, turnRelay: true, groupCalls: true, captions: true },
  // Live captions: each person who turns them on transcribes their
  // own microphone in their browser and shares the text live with
  // the call. Caption text is never stored anywhere.
  captions: { clearAfterMs: 4000, restartDelayMs: 300, broadcastThrottleMs: 250, maxChars: 240 },
  group: { maxParticipants: 8, minInviteesToStart: 2, conversionDelayMs: 1500 },
  // Flip camera only where a front/rear pair can actually exist: a
  // coarse-pointer (touch) device reporting both facing modes, or —
  // where capabilities are unavailable — more than one camera. A
  // laptop's single webcam (or extra USB cams) never shows it.
  flipCamera: { coarsePointerQuery: "(pointer: coarse)", facingModes: ["user", "environment"] },
  iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"] },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
        "turns:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  media: {
    audio: { echoCancellation: true, noiseSuppression: true },
    video: { facingMode: "user" },
  },
  labels: {
    voice: "Voice call",
    video: "Video call",
    calling: "Calling",
    incomingVoice: "Incoming voice call",
    incomingVideo: "Incoming video call",
    connecting: "Connecting…",
    accept: "Accept",
    decline: "Decline",
    cancel: "Cancel",
    end: "End call",
    mute: "Mute",
    unmute: "Unmute",
    cameraOff: "Camera off",
    cameraOn: "Camera on",
    flipCamera: "Flip camera",
    speaker: "Speaker",
    earpiece: "Earpiece",
    shareScreen: "Share screen",
    captions: "Captions",
    captionsUnsupported: "Captions are not supported on this browser.",
    captionsBlocked: "Captions need microphone access in this browser.",
    captionsFailed: "Captions could not start on this device.",
    stopSharing: "Stop sharing",
    minimise: "Minimise",
    expand: "Expand call",
    qualityGood: "Connection good",
    qualityWeak: "Connection weak",
    cameraOffState: "Camera off",
    screenShareFailed: "Screen sharing could not start on this device.",
    you: "You",
    unavailable: "Calls are currently unavailable.",
    busy: "One of you is already in a call.",
    noAnswer: "No answer.",
    declined: "Call declined.",
    ended: "Call ended.",
    failed: "Call could not connect. Check your network and try again.",
    permission: "Allow microphone/camera access to make calls.",
    permissionBlocked: "Microphone/camera is blocked for this site. Allow it in your browser site settings, then try again.",
    noDevice: "No microphone/camera found on this device.",
    unsupported: "Calls are not supported in this browser.",
    reconnecting: "Reconnecting…",
    addPeople: "Add people",
    groupVoice: "Group voice call",
    groupVideo: "Group video call",
    incomingGroupVoice: "Incoming group voice call",
    incomingGroupVideo: "Incoming group video call",
    groupCalling: "Calling",
    groupWaiting: "Waiting for people to join…",
    groupPeople: "people",
    groupPerson: "person",
    leave: "Leave call",
    invitePeople: "Invite people",
    choosePeople: "Choose people",
    startGroupCall: "Start group call",
    sendInvites: "Send invites",
    cancelInvite: "Cancel",
    searchUsername: "Exact @username",
    addByUsername: "Add",
    noInviteCandidates: "No conversations yet. Add someone by exact @username.",
    usernameNotFound: "No person found with that @username.",
    alreadySelected: "Already selected.",
    cannotInviteSelf: "You cannot invite yourself.",
    alreadyInCall: "Already in this call.",
    groupFull: "This group call is full (8 people).",
    chooseMorePeople: "Choose at least 2 people for a group call.",
    chooseOnePerson: "Choose at least 1 person.",
    invitesSent: "Invites sent.",
    someBusy: "Some people are already in a call and were not invited.",
    everyoneBusy: "Everyone invited is already in a call.",
    groupUnavailable: "Group calls are currently unavailable.",
    addingPeople: "Adding people…",
    ringing: "Ringing",
    joined: "In call",
    declinedState: "Declined",
    missedState: "No answer",
    leftState: "Left",
    failedState: "Could not connect",
    youState: "You",
  },
  logLabels: {
    incomingVoice: "Incoming voice call",
    incomingVideo: "Incoming video call",
    outgoingVoice: "Outgoing voice call",
    outgoingVideo: "Outgoing video call",
    missedVoice: "Missed voice call",
    missedVideo: "Missed video call",
    declinedVoice: "Voice call declined",
    declinedVideo: "Video call declined",
    cancelledVoice: "Cancelled voice call",
    cancelledVideo: "Cancelled video call",
    noAnswerVoice: "Voice call · No answer",
    noAnswerVideo: "Video call · No answer",
    failedVoice: "Voice call could not connect",
    failedVideo: "Video call could not connect",
    groupVoice: "Group voice call",
    groupVideo: "Group video call",
    groupDeclinedVoice: "Group voice call declined",
    groupDeclinedVideo: "Group video call declined",
    groupMissedVoice: "Missed group voice call",
    groupMissedVideo: "Missed group video call",
    groupFailedVoice: "Group voice call could not connect",
    groupFailedVideo: "Group video call could not connect",
  },
  adminStats: [
    ["total", "Calls total"], ["today", "Calls today"], ["live", "Calls live"],
    ["voice", "Voice calls"], ["video", "Video calls"], ["answered", "Answered"],
    ["missedOrDeclined", "Missed / declined"], ["avgSeconds", "Avg seconds"],
    ["screenShares", "Screen shares"], ["callLogs", "Call logs in chat"],
    ["groupTotal", "Group calls total"], ["groupToday", "Group calls today"],
    ["groupLive", "Group calls live"], ["groupParticipants", "Group participants"],
    ["groupAvgSeconds", "Group avg seconds"], ["groupMaxParticipants", "Largest group"],
    ["captionsTotal", "Captions turned on"], ["captionsToday", "Captions today"],
  ],
};
// Operational retention cleanup. Detail rows older than the Admin
// period may be removed, but lifetime/daily aggregate counters are
// maintained by database triggers and are never deleted, so every
// Admin total stays unchanged. User messages, accounts and profiles
// are never touched by this cleanup.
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
    ["busLiveShares", "Expired Bus Live shares"],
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
    ["messages", "Messages"],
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
    ["bus_live_shares", "Bus Live shares"],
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
], announcements: {
  // Plain-text announcements on the club card. Clubs have no owner
  // field, so posting is Admin-only (honest copy in Admin); an
  // announcement shows only to signed-in people who marked that
  // club "I'm interested" (and to admins, to manage them). No
  // counts are ever shown. Toggle: SITE_SETTING_KEYS
  // .clubsAnnouncementsEnabled; off hides them and blocks posting.
  title: "Announcements",
  maxLength: 500,
  placeholder: "Write an announcement for people interested in this club\u2026",
  postLabel: "Post announcement",
  postingLabel: "Posting\u2026",
  postedLabel: "Announcement posted \u2713",
  failedLabel: "Could not post. Try again.",
  deleteLabel: "Delete",
  deletingLabel: "Deleting\u2026",
  deleteFailedLabel: "Could not delete. Try again.",
  byLine: "{handle} \u00b7 {date}",
  adminToggleLabel: "Announcements",
  adminToggleTitle: "Club announcements",
  adminToggleDetail: "Admins post a plain-text announcement on a club card; only signed-in people who marked that club I\u2019m interested see it (clubs have no owner field, so posting is Admin-only). Off hides announcements and blocks posting.",
  adminOn: "Club announcements on.",
  adminOff: "Club announcements off.",
  adminSaveFailed: "Club announcements setting could not save. Try again.",
  adminStats: [
    ["clubAnnouncementsPosted", "Announcements posted"],
    ["clubAnnouncementsPostedToday", "Posted today"],
    ["clubAnnouncementsLive", "Announcements live"],
    ["clubsWithAnnouncements", "Clubs with announcements"],
  ],
} };
export const PROFILE = {
  usernameMin: 3, usernameMax: 24, displayNameMin: 2, displayNameMax: 40,
  maxUploadBytes: 5 * 1024 * 1024, cropStagePx: 240, exportAvatarPx: 256,
};
// Profile status: one optional preset emoji + short text, set on your
// own Profile and shown as a plain secondary line wherever your
// identity already shows (People, Messages). The database check
// constraint mirrors this exact emoji set and length, so change both
// together. Copy lives here, visuals in styles/profile.css and
// styles/people.css.
export const PROFILE_STATUS = {
  maxLength: 80,
  emojis: ["📚", "🎧", "🎮", "⚽", "☕", "🌙", "🔥", "✨"],
  labels: {
    title: "Profile status",
    note: "Optional",
    intro: "A short line under your name in People and Messages. Pick an emoji, add a few words, or both.",
    textLabel: "Status",
    placeholder: "e.g. In the library till late",
    emojiLabel: "Status emoji",
    noEmoji: "No emoji",
    save: "Save status",
    saving: "Saving…",
    clear: "Clear",
    saved: "Status saved — it now shows in People and Messages.",
    cleared: "Status cleared.",
    empty: "Write a status or pick an emoji first.",
    saveFailed: "Status could not be saved. Please try again.",
    adminToggle: "Profile status",
    adminTitle: "Allow profile status",
    adminDetail: "A short emoji + text status on each profile, shown in People and Messages. Turning off hides every status and blocks new ones; existing statuses stay stored.",
    adminOn: "Profile status on.",
    adminOff: "Profile status off.",
    adminSaveFailed: "Profile status setting could not save. Try again.",
  },
  adminStats: [
    ["statusUsersNow", "With a status now"], ["statusSetToday", "Statuses set today"],
    ["statusTotal", "Statuses set total"],
  ],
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


// Dates personal countdown: pin one academic date; a plain-text days
// left line shows on Dates and home. Private to each person (own-only
// pin, count-only Admin stats, never shown to anyone else). Copy here,
// visuals reuse existing plain-text patterns. Admin toggle key is
// SITE_SETTING_KEYS.datesCountdownEnabled (default on); off hides the
// pin controls and lines and blocks new pins (unpinning still works).
export const DATES = {
  countdown: {
    title: "Your countdown",
    pinLabel: "Pin date",
    pinnedLabel: "Pinned \u2713",
    unpinLabel: "Unpin",
    selectLabel: "Pin an academic date",
    selectPlaceholder: "Choose an upcoming date",
    hint: "Pin one date and see the days left here and on home. Only you see it.",
    line: "{title} \u00b7 {days}",
    daysLeft: "{count} days left",
    dayLeft: "1 day left",
    today: "today",
    tomorrow: "tomorrow",
    started: "started {count} days ago",
    startedOne: "started yesterday",
    dateLine: "{date}",
    failedLabel: "Could not save your pin. Try again.",
    adminToggleLabel: "Countdown pin",
    adminToggleTitle: "Dates countdown pin",
    adminToggleDetail: "Each person pins one academic date and sees a private plain-text days-left line on Dates and home. Counts only in Admin, never public. Off hides the pin and lines and blocks new pins.",
    adminOn: "Countdown pin on.",
    adminOff: "Countdown pin off.",
    adminSaveFailed: "Countdown pin setting could not save. Try again.",
    adminStats: [
      ["datesCountdownPinsTotal", "Dates pinned"],
      ["datesCountdownPinsToday", "Pinned today"],
      ["datesCountdownPinnedNow", "Pinned now"],
    ],
  },
};

// Academics personal timetable: each person adds their own classes
// (subject, day, start/end time, room); a plain-text weekly view on
// Academics and a plain-text today line on home. Private to each
// person (own-only rows, count-only Admin stats, never shown to
// anyone else, no public counts). Copy here; visuals reuse existing
// plain-text/input patterns. Admin toggle key is
// SITE_SETTING_KEYS.timetableEnabled (default on); off hides the tab
// content and home line and blocks adding (deleting still works).
// weekday uses the JS day number (0 = Sunday).
export const ACADEMICS = {
  timetable: {
    tabLabel: "My timetable",
    title: "My timetable",
    hint: "Add your own classes and see your week here and today's classes on home. Only you see them.",
    subjectLabel: "Subject",
    subjectPlaceholder: "e.g. Data Structures",
    dayLabel: "Day",
    startLabel: "Starts",
    endLabel: "Ends (optional)",
    roomLabel: "Room (optional)",
    roomPlaceholder: "e.g. LT-2",
    addLabel: "Add class",
    addingLabel: "Adding\u2026",
    deleteLabel: "Delete",
    empty: "No classes yet. Add your first class above.",
    dayEmpty: "No classes",
    classLine: "{time} \u00b7 {subject}",
    roomLine: "{time} \u00b7 {subject} \u00b7 {room}",
    timeRange: "{start}\u2013{end}",
    failedLabel: "Could not save that class. Check the subject and times, then try again.",
    deleteFailedLabel: "Could not delete that class. Try again.",
    homeTitle: "Today's classes",
    homeLine: "{title}: {classes}",
    homeClassLine: "{time} {subject}",
    homeRoomLine: "{time} {subject} ({room})",
    days: [
      { value: 1, label: "Monday" },
      { value: 2, label: "Tuesday" },
      { value: 3, label: "Wednesday" },
      { value: 4, label: "Thursday" },
      { value: 5, label: "Friday" },
      { value: 6, label: "Saturday" },
      { value: 0, label: "Sunday" },
    ],
    adminToggleLabel: "My timetable",
    adminToggleTitle: "Personal timetable",
    adminToggleDetail: "Each person adds their own classes (subject, day, time, room) and sees a private plain-text weekly view on Academics plus today's classes on home. Counts only in Admin, never public. Off hides the timetable and home line and blocks adding; deleting still works.",
    adminOn: "Personal timetable on.",
    adminOff: "Personal timetable off.",
    adminSaveFailed: "Personal timetable setting could not save. Try again.",
    adminStats: [
      ["timetableClassesAdded", "Classes added"],
      ["timetableClassesToday", "Classes added today"],
      ["timetableClassesNow", "Classes saved now"],
      ["timetablePeopleNow", "People with a timetable"],
    ],
  },
};

// Lost & Found listing share/copy-link. Copy lives here, visuals in
// styles/lost-found.css. The Admin toggle key is
// SITE_SETTING_KEYS.lostFoundShareEnabled (default on); off hides the
// share button and blocks share counting. Shared links carry the
// listing id so the page can scroll to and highlight that listing.
// Public counts rule: social-proof/aggregate totals that can look low
// (clubs shown/interested, riders sharing, tournament entrants/plays,
// rating counts, record totals) are Admin-only and never displayed
// publicly. Functional counts stay: Jam/group members in the room,
// votes needed, online presence, reaction counts, own unread/personal
// stats (solved/streak/bests/balances).
export const PUBLIC_COUNTS = {
  socialProofTotals: false,
  clubsShownLabel: "",
  ridersSharingLabel: "Riders sharing",
  noRidersSharingLabel: "No riders sharing",
};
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
  // Claim chat: a signed-in claimant messages the listing owner in-app
  // (plain-text thread on this page, parties only). Owner can accept,
  // close, or mark the listing resolved (which unlists it). Listings
  // posted signed-out have no linked owner, so no claim button shows.
  claims: {
    buttonLabel: "Claim / message owner",
    ownLabel: "Your listing",
    viewLabel: "View claims",
    panelTitle: "Claim chats",
    panelHint: "Only you and the other person can see each claim chat.",
    startTitle: "Message the owner about \u201c{title}\u201d",
    placeholder: "Say why it is yours, or where you found it\u2026",
    sendLabel: "Send",
    replyPlaceholder: "Reply\u2026",
    acceptLabel: "Accept claim",
    closeLabel: "Close claim",
    withdrawLabel: "Withdraw claim",
    resolveLabel: "Mark listing resolved",
    cancelLabel: "Cancel",
    statusLabels: { open: "Open", accepted: "Accepted", closed: "Closed", resolved: "Resolved" },
    withLabel: "with @{username}",
    youLabel: "You",
    failedLabel: "Could not send. Try again.",
    emptyLabel: "No claim chats yet.",
    maxMessageChars: 1000,
    adminToggleLabel: "Claim chat",
    adminToggleTitle: "Lost & Found claim chat",
    adminToggleDetail: "Claim/message-owner chats on approved listings; off hides claim buttons and blocks new claims and messages.",
    adminOn: "Claim chat on.",
    adminOff: "Claim chat off.",
    adminSaveFailed: "Claim chat setting could not save. Try again.",
    adminStats: [
      ["lostFoundClaimsTotal", "Claims started"],
      ["lostFoundClaimsToday", "Claims today"],
      ["lostFoundClaimsOpen", "Claims open now"],
      ["lostFoundClaimMessagesTotal", "Claim messages"],
      ["lostFoundClaimsAccepted", "Claims accepted"],
      ["lostFoundClaimsResolved", "Listings resolved via claim"],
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

// Laundry token history: your own past slip tokens, plain-text list in
// the token watcher. Own-only (RLS), recorded when you set a token
// while signed in; Admin toggle/stats below. No public counts.
export const LAUNDRY_HISTORY = {
  title: "Your past tokens",
  emptyLabel: "Tokens you set while signed in will show here.",
  entryLabel: "#{token} \u00b7 {date}",
  adminToggleLabel: "Token history",
  adminToggleTitle: "Laundry token history",
  adminToggleDetail: "Own past-token list in the Laundry watcher; off hides it and blocks recording.",
  adminOn: "Token history on.",
  adminOff: "Token history off.",
  adminSaveFailed: "Token history setting could not save. Try again.",
  adminStats: [
    ["laundryTokensRecordedTotal", "Tokens recorded"],
    ["laundryTokensRecordedToday", "Recorded today"],
    ["laundryTokenHistoryUsers", "People with history"],
  ],
};
// Clubs "Share club": share-sheet/copy link per club card; the link
// carries ?club=<slug> so it opens scrolled to that club, highlighted.
// Copy lives here, visuals in styles/styles.css (.club-share-btn,
// shared with .mess-share-btn) and styles/clubs.css (highlight). The
// Admin toggle key is SITE_SETTING_KEYS.clubsShareEnabled (default
// on); off hides the buttons and blocks share counting.
export const CLUBS_SHARE = {
  buttonLabel: "Share club",
  copiedLabel: "Link copied \u2713",
  sharedLabel: "Shared \u2713",
  failedLabel: "Could not share",
  feedbackMs: 2500,
  path: "/clubs",
  queryParam: "club",
  title: "{name}",
  heading: "{name} \u2014 {category}",
  focusLine: "{focus}",
  footer: "See the club: {url}",
  adminToggleLabel: "Club share",
  adminToggleTitle: "Club share link",
  adminToggleDetail: "Share/copy-link button on each club card; off hides the buttons.",
  adminOn: "Club share on.",
  adminOff: "Club share off.",
  adminSaveFailed: "Club share setting could not save. Try again.",
  adminStats: [
    ["clubsSharesTotal", "Clubs shared"],
    ["clubsSharesToday", "Clubs shared today"],
  ],
};

// Clubs "I'm interested": plain-text toggle per club card for
// signed-in users only (signed-out see nothing, never a sign-in
// prompt). How many people are interested is never shown publicly:
// club_my_interests() returns only the caller's own marked slugs,
// and counts live in Admin stats only. Copy lives here, visuals in
// styles/styles.css (.club-interest-btn, shared with
// .club-share-btn). Admin toggle key is
// SITE_SETTING_KEYS.clubsInterestEnabled (default on); off hides
// the toggle and blocks new marks (removing still works
// server-side, but the button is hidden).
export const CLUBS_INTEREST = {
  buttonLabel: "I\u2019m interested",
  activeLabel: "Interested \u2713",
  busyLabel: "Saving\u2026",
  failedLabel: "Could not save",
  feedbackMs: 2500,
  adminToggleLabel: "Club interest",
  adminToggleTitle: "Club interest toggle",
  adminToggleDetail: "I\u2019m interested toggle on each club card for signed-in users; interest counts show only in Admin stats, never publicly. Off hides the toggle and blocks new marks.",
  adminOn: "Club interest on.",
  adminOff: "Club interest off.",
  adminSaveFailed: "Club interest setting could not save. Try again.",
  adminStats: [
    ["clubsInterestTotal", "Interest marked"],
    ["clubsInterestToday", "Interest marked today"],
    ["clubsInterestedNow", "Interested now"],
    ["clubsWithInterest", "Clubs with interest"],
  ],
};

// Split & Spend "Share settle-up summary": share-sheet/copy text of
// who owes whom from the Balances list. Copy lives here, visuals in
// styles/styles.css (.split-share-btn, shared with .club-share-btn).
// The Admin toggle key is SITE_SETTING_KEYS.splitShareEnabled
// (default on); off hides the button and blocks share counting. The
// button only shows when real balances exist. Linked friends are
// named by @username only; name-only friends keep their typed name.
export const SPLIT_SHARE = {
  buttonLabel: "Share settle-up summary",
  copiedLabel: "Summary copied \u2713",
  sharedLabel: "Shared \u2713",
  failedLabel: "Could not share",
  feedbackMs: 2500,
  path: "/split",
  title: "Settle-up summary",
  heading: "Settle-up summary",
  owesYouLine: "{name} owes you {amount}",
  youOweLine: "You owe {name} {amount}",
  footer: "Settle up: {url}",
  adminToggleLabel: "Settle-up share",
  adminToggleTitle: "Settle-up summary share",
  adminToggleDetail: "Share/copy button for who owes whom on the Split & Spend page; off hides the button.",
  adminOn: "Settle-up share on.",
  adminOff: "Settle-up share off.",
  adminSaveFailed: "Settle-up share setting could not save. Try again.",
  adminStats: [
    ["splitSharesTotal", "Summaries shared"],
    ["splitSharesToday", "Summaries shared today"],
  ],
};

// Split settle nudge: plain-text button on a Balances row where a
// linked @username friend owes you. It sends one existing-system
// direct message (amount + settle link) via the send_split_nudge RPC,
// which enforces rateLimitPerDayPerPair per IST day server-side.
// Name-only friends never get a nudge. Admin toggle key is
// SITE_SETTING_KEYS.splitNudgeEnabled (default on).
export const SPLIT_NUDGE = {
  buttonLabel: "Nudge",
  sendingLabel: "Nudging\u2026",
  sentLabel: "Nudged \u2713",
  rateLimitedLabel: "Already nudged today",
  failedLabel: "Could not nudge",
  disabledLabel: "Nudges are off",
  feedbackMs: 2500,
  rateLimitPerDayPerPair: 1,
  path: "/split",
  messageTemplate: "Hi @{username}, gentle nudge from Split & Spend: you owe me {amount}. Settle up here: {url}",
  adminToggleLabel: "Settle nudge",
  adminToggleTitle: "Split settle nudge",
  adminToggleDetail: "Nudge button on Balances rows where a linked @username friend owes you; sends them a message with the amount and settle link, once per day per pair. Off hides the button and blocks sending.",
  adminOn: "Settle nudge on.",
  adminOff: "Settle nudge off.",
  adminSaveFailed: "Settle nudge setting could not save. Try again.",
  adminStats: [
    ["splitNudgesTotal", "Nudges sent"],
    ["splitNudgesToday", "Nudges sent today"],
  ],
};

// Split groups: named groups of linked @username members sharing
// expenses. Who paid + split among chosen members (default everyone),
// per-member group balances and a settle-all summary (fewest
// transfers). Only the person owed money marks a transfer settled,
// same as personal Split. Leaving/removing needs a settled balance;
// the creator deleting a group removes it for everyone. Copy lives
// here, visuals reuse styles/split.css. Admin toggle key is
// SITE_SETTING_KEYS.splitGroupsEnabled (default on); off hides the
// section and blocks changes, leaving always works.
export const SPLIT_GROUPS = {
  maxMembers: 50,
  categories: ["Food", "Travel", "Groceries", "Entertainment", "Shopping", "Bills", "Other"],
  nameMax: 40,
  labels: {
    title: "Split groups",
    intro: "Named groups for shared expenses — roommates, trips, anything. Everyone in the group sees its expenses and balances.",
    createTitle: "New group",
    namePlaceholder: "Group name (e.g. Roommates)",
    membersPlaceholder: "@usernames, separated by spaces or commas",
    create: "Create group",
    creating: "Creating…",
    created: "Group created.",
    createFailed: "Group could not be created. Check the name and @usernames.",
    empty: "No split groups yet. Create one with friends by @username.",
    signedOut: "Sign in to use split groups with friends by @username.",
    off: "Split groups are currently turned off.",
    unavailable: "Split groups are unavailable right now.",
    members: "{count} members",
    memberOne: "1 member",
    creator: "creator",
    you: "You",
    addMemberPlaceholder: "Add by @username",
    addMember: "Add member",
    memberAdded: "Member added.",
    memberAlready: "Already in this group.",
    memberAddFailed: "Member could not be added. Check the @username.",
    removeMember: "Remove",
    removeConfirm: "Remove @{username} from {name}? Only possible once their group balance is settled.",
    memberRemoved: "Member removed.",
    memberRemoveFailed: "Member could not be removed. Their group balance must be settled first.",
    leave: "Leave group",
    leaveConfirm: "Leave {name}? Only possible once your group balance is settled. Past group expenses stay for the others.",
    left: "You left the group.",
    leaveFailed: "You could not leave. Settle your group balance first.",
    deleteGroup: "Delete group",
    deleteConfirm: "Delete {name} for everyone? Its expenses and settlements are removed from every member's balances. This cannot be undone.",
    deleted: "Group deleted for everyone.",
    deleteFailed: "Group could not be deleted.",
    balancesTitle: "Group balances",
    allSettled: "All settled up in this group.",
    isOwed: "is owed {amount}",
    owes: "owes {amount}",
    settled: "settled up",
    settleAllTitle: "Settle all",
    settleAllLine: "@{from} pays @{to} {amount}",
    settleAllDone: "Nothing to settle — everyone is even.",
    markSettled: "Mark settled",
    transferSettled: "Marked settled.",
    transferFailed: "Could not mark that settled. Try again.",
    onlyOwedMarks: "Only @{username} can mark this settled",
    addExpenseTitle: "Add group expense",
    expenseTitlePlaceholder: "What for? (e.g. Groceries)",
    amountPlaceholder: "Amount (₹)",
    paidBy: "Paid by",
    splitAmong: "Split among",
    addExpense: "Add to group",
    expenseAdded: "Added — now visible to the whole group.",
    expenseFailed: "Group expense could not be added. Try again.",
    expensesTitle: "Group expenses",
    noExpenses: "No group expenses yet.",
    paidByLine: "paid by @{username}",
    splitAmongLine: "split among {count}",
    deleteExpense: "Delete",
    expenseDeleted: "Group expense deleted.",
    expenseDeleteFailed: "Group expense could not be deleted.",
    adminToggle: "Split groups",
    adminTitle: "Split groups",
    adminDetail: "Named groups of @username members sharing expenses, with group balances and a settle-all summary. Turning off hides groups and blocks changes; existing groups stay saved and leaving always works.",
    adminOn: "Split groups on.",
    adminOff: "Split groups off.",
    adminSaveFailed: "Split groups setting could not save. Try again.",
  },
  adminStats: [
    ["splitGroupsCreated", "Groups created"],
    ["splitGroupsToday", "Groups created today"],
    ["splitGroupsNow", "Groups now"],
    ["splitGroupMembersNow", "Group members now"],
    ["splitGroupExpenses", "Group expenses"],
    ["splitGroupExpensesToday", "Group expenses today"],
    ["splitGroupSettlements", "Group settlements"],
    ["splitGroupSettlementsToday", "Group settlements today"],
  ],
};


// Split recurring expenses: weekly/monthly shared templates with
// linked @username friends. Due ones are added as normal shared
// expenses when a participant opens Split (no background scheduler is
// claimed; the copy says so). Owner can pause/resume/delete; past
// expenses stay. Copy here, visuals reuse styles/split.css. Admin
// toggle key is SITE_SETTING_KEYS.splitRecurringEnabled (default on);
// off hides the section and blocks creating/auto-adding, existing
// templates and expenses stay saved.
export const SPLIT_RECURRING = {
  cadences: [
    { id: "weekly", label: "Weekly" },
    { id: "monthly", label: "Monthly" },
  ],
  categories: ["Food", "Travel", "Groceries", "Entertainment", "Shopping", "Bills", "Other"],
  titleMax: 80,
  labels: {
    title: "Recurring expenses",
    intro: "Rent, subscriptions, weekly groceries \u2014 set it once with linked friends by @username. Due ones are added here when you or a participant next opens Split; nothing runs in the background.",
    createTitle: "New recurring expense",
    titleField: "What for?",
    titlePlaceholder: "What for? (e.g. Rent)",
    amountPlaceholder: "Amount (\u20b9)",
    cadence: "Repeats",
    firstDue: "First due",
    paidBy: "Paid by",
    splitWith: "Split with",
    create: "Set recurring",
    creating: "Setting\u2026",
    created: "Recurring expense set.",
    createFailed: "Could not set that. Check the title, amount, date and friends.",
    needFriend: "Add a linked friend by @username first, then split a recurring expense with them.",
    empty: "No recurring expenses yet.",
    signedOut: "Sign in to set recurring expenses with friends by @username.",
    off: "Recurring expenses are currently turned off.",
    unavailable: "Recurring expenses are unavailable right now.",
    nextDue: "next {date}",
    pausedLine: "paused",
    everyWeek: "weekly",
    everyMonth: "monthly",
    paidByLine: "paid by @{username}",
    withLine: "with {usernames}",
    ownerLine: "set by @{username}",
    pause: "Pause",
    resume: "Resume",
    paused: "Paused. It will not be added while paused.",
    resumed: "Resumed. Due ones add when Split is opened.",
    pauseFailed: "Could not change that. Try again.",
    deleteLabel: "Delete",
    deleteConfirm: "Delete this recurring expense? Expenses already added stay; no new ones will be added.",
    deleted: "Recurring expense deleted.",
    deleteFailed: "Could not delete that. Try again.",
    addedLine: "Added {count} due recurring expenses.",
    adminToggle: "Recurring expenses",
    adminTitle: "Split recurring expenses",
    adminDetail: "Weekly/monthly shared expense templates with linked @username friends, auto-added when a participant opens Split. Turning off hides the section and blocks creating and auto-adding; existing templates and expenses stay saved.",
    adminOn: "Recurring expenses on.",
    adminOff: "Recurring expenses off.",
    adminSaveFailed: "Recurring expenses setting could not save. Try again.",
  },
  adminStats: [
    ["splitRecurringCreated", "Templates created"],
    ["splitRecurringToday", "Created today"],
    ["splitRecurringNow", "Templates now"],
    ["splitRecurringPausedNow", "Paused now"],
    ["splitRecurringGenerated", "Expenses auto-added"],
    ["splitRecurringGeneratedToday", "Auto-added today"],
  ],
};

if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS, PROFILE, PROFILE_STATUS, ACADEMIC_DATES, DATES, ACADEMICS, PUBLIC_COUNTS, LOST_FOUND, MESS_MENU, LAUNDRY_HISTORY, BUS_SHARE, LAUNDRY_SHARE, CLUBS_SHARE, CLUBS_INTEREST, SPLIT_SHARE, SPLIT_NUDGE, SPLIT_GROUPS, SPLIT_RECURRING, FIREBASE, WALLPAPER_THEMES, DEFAULT_WALLPAPER_THEME, CUSTOMISATION_GROUPS, DEFAULT_CUSTOMISATION, TIMEOUTS, LIMITS, CODING, MESSAGES, CALLS, RETENTION, AUTH, WEATHER, EXTERNAL_URLS, BUS_LIVE, GAMES, LISTENING, PUSH };
}
