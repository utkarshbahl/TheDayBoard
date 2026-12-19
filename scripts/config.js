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
  msgListWidth: "dayboard-modern-msg-list-w",
  msgDensity: "dayboard-modern-msg-density",
};
export const TIMEOUTS = { debounceMs: 250, toastMs: 3200, loaderMaxMs: 6000 };
export const LIMITS = { messagePageSize: 50, searchResults: 20 };
export const UI_VERSION = {
  settingKey: "ui_version",
  cacheKey: "dayboard-ui-version-v1",
  values: ["classic", "modern", "modern_admin_preview"],
  fallback: "classic",
};
export const FLAGS = {
  glass: true,
  glideIndicator: true,
  viewTransitions: true,
  glanceChips: false,
  density: true,
  pins: true,
  scrollTitle: true,
};
if (typeof window !== "undefined") {
  window.DayBoardConfig = { TABLES, STORAGE_KEYS, TIMEOUTS, LIMITS, UI_VERSION, FLAGS };
}
