import { TRAFFIC_PAGE_PATHS } from "./site-sections.js?v=20261221-nosettingssearch301";

const pagePath = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";

function getVisitorId() {
  try {
    const cachedId = sessionStorage.getItem("lnmiit-campus-session-id");
    if (cachedId) return cachedId;
    if (!crypto.randomUUID) return null;
    const visitorId = crypto.randomUUID();
    sessionStorage.setItem("lnmiit-campus-session-id", visitorId);
    return visitorId;
  } catch {
    return null;
  }
}

const visitorId = getVisitorId();
if (TRAFFIC_PAGE_PATHS.has(pagePath) && visitorId) {
  void import("./supabase.js").then(({ supabase }) => supabase.from("site_page_views").insert({ page_path: pagePath, visitor_id: visitorId }).then(({ error }) => {
    if (error) console.warn("Page view could not be recorded.", { pagePath, error });
  })).catch((error) => {
    console.warn("Page view could not be recorded.", { pagePath, error });
  });
}
