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
  surveys: "surveys",
  surveyQuestions: "survey_questions",
  surveyResponses: "survey_responses",
  surveyAnswers: "survey_answers",
  openSurveyIndex: "open_survey_index",
  splitExpenses: "split_expenses",
  splitSharedExpenses: "split_shared_expenses",
  splitSharedSettlements: "split_shared_settlements",
  codingProfiles: "coding_profiles",
  sitePageViews: "site_page_views",
  busLiveShares: "bus_live_shares",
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
};
// Weather is always LNMIIT, Jamdoli, Jaipur only (official coordinates
// 26.93641, 75.92381) — never the visitor's location.
export const WEATHER = {
  label: "LNMIIT · Jamdoli",
  latitude: 26.93641,
  longitude: 75.92381,
  timezone: "Asia/Kolkata",
  apiUrl: "https://api.open-meteo.com/v1/forecast",
  cacheMs: 30 * 60 * 1000,
};
// External service URLs — single source of truth. Feature scripts
// import from here instead of repeating literals.
export const EXTERNAL_URLS = {
  siteOrigin: "https://thedayboard.vercel.app",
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
export const AVATAR_PRESETS = [
  {
    id: "pine",
    label: "Pine & Ochre",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%2314281f'/%3E%3Cstop offset='100%25' stop-color='%232e4a3d'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Ccircle cx='98' cy='28' r='34' fill='%23c88b55' fill-opacity='.28'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f5f1ea'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23c88b55'/%3E%3C/svg%3E",
  },
  {
    id: "ochre",
    label: "Warm Ochre",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%23c88b55'/%3E%3Cstop offset='100%25' stop-color='%23a66838'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Ccircle cx='28' cy='102' r='38' fill='%2320262d' fill-opacity='.18'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23ffffff'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%2320262d'/%3E%3C/svg%3E",
  },
  {
    id: "slate",
    label: "Dusk Slate",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%2320262d'/%3E%3Cstop offset='100%25' stop-color='%23435565'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Cpath d='M0 24L128 96v32H0z' fill='%23e6b866' fill-opacity='.18'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23e6b866'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23f3eee6'/%3E%3C/svg%3E",
  },
  {
    id: "terracotta",
    label: "Campus Brick",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%238c4c38'/%3E%3Ccircle cx='64' cy='64' r='54' fill='none' stroke='%23f5f1ea' stroke-opacity='.22' stroke-width='2'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f5f1ea'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23f5f1ea' fill-opacity='.85'/%3E%3C/svg%3E",
  },
  {
    id: "sage",
    label: "Desert Sage",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%234d6357'/%3E%3Ccircle cx='96' cy='96' r='44' fill='%23e6b866' fill-opacity='.25'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23faf8f4'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%2314281f'/%3E%3C/svg%3E",
  },
  {
    id: "ink",
    label: "Midnight Ink",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%2311151b'/%3E%3Ccircle cx='28' cy='26' r='32' fill='%23e6b866' fill-opacity='.22'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f3eee6'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23e6b866'/%3E%3C/svg%3E",
  },
];

// Games Corner settings and typing passages.
export const GAMES = {
  reactionMinDelayMs: 1200,
  reactionMaxDelayMs: 4500,
  stopTargetMinSeconds: 2,
  stopTargetMaxSeconds: 9.99,
  typingPassages: [
    "the quick brown fox jumps over the lazy dog while the morning sun rises over the quiet campus and students hurry to their first class of the day",
    "a good habit is built one small step at a time and the secret is to keep going even when progress feels slow because steady effort always wins",
    "she packed her bag with books and a bottle of water then walked across the green lawn toward the library to finish her notes before lunch",
    "technology moves fast but clear thinking moves faster so take a breath read the question twice and write the simplest solution that works well",
    "the train rolled into the station under a pale evening sky and travellers gathered their bags while vendors called out for hot tea and snacks",
  ],
};
export const TIMEOUTS = { debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000 };
export const LIMITS = { messagePageSize: 50, searchResults: 20 };
if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, STORAGE_KEYS, TIMEOUTS, LIMITS, WEATHER, EXTERNAL_URLS, AVATAR_PRESETS, BUS_LIVE, GAMES };
}
