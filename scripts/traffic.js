import { TABLES, STORAGE_KEYS } from "./config.js";
import { TRAFFIC_PAGE_PATHS } from "./site-sections.js?v=20261226-grouptripsearchgroupplanstatus725";

const pagePath = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";

function getVisitorId() {
  try {
    const cachedId = sessionStorage.getItem(STORAGE_KEYS.campusSessionId);
    if (cachedId) return cachedId;
    if (!crypto.randomUUID) return null;
    const visitorId = crypto.randomUUID();
    sessionStorage.setItem(STORAGE_KEYS.campusSessionId, visitorId);
    return visitorId;
  } catch {
    return null;
  }
}

const visitorId = getVisitorId();
if (TRAFFIC_PAGE_PATHS.has(pagePath) && visitorId) {
  void import("./supabase.js").then(({ supabase }) => supabase.from(TABLES.sitePageViews).insert({ page_path: pagePath, visitor_id: visitorId }).then(({ error }) => {
    if (error) console.warn("Page view could not be recorded.", { pagePath, error });
  })).catch((error) => {
    console.warn("Page view could not be recorded.", { pagePath, error });
  });
}
