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
};
// UPI deep-link schemes. "any" uses the generic upi:// scheme so the
// phone offers every installed UPI app; the rest open one app directly.
export const UPI_APPS = [
  { id: "any", label: "Any UPI app", scheme: "upi://pay" },
  { id: "gpay", label: "Google Pay", scheme: "tez://upi/pay" },
  { id: "phonepe", label: "PhonePe", scheme: "phonepe://pay" },
  { id: "paytm", label: "Paytm", scheme: "paytmmp://pay" },
  { id: "bhim", label: "BHIM", scheme: "bhim://pay" },
];
export const UPI_QR_LIB_URL = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";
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
export const TIMEOUTS = { debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000 };
export const LIMITS = { messagePageSize: 50, searchResults: 20 };
if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, STORAGE_KEYS, TIMEOUTS, LIMITS, UPI_APPS, WEATHER };
}
