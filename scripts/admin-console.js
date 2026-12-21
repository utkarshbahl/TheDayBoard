import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=2";
import { installSiteNavigation, updateSiteNavigationOrder } from "./site-navigation.js?v=20261221-cleanurls";
import { initializeCurriculumAdmin, loadCurriculumAdmin } from "./curriculum-admin.js";
import { DEFAULT_MESS_MENU, MESS_DAYS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, busScheduleToText, isValidBusSchedule, parseBusScheduleText } from "./bus-data.js";
import {
  NAVIGATION_ORDER as orderedSections,
  PAGE_TITLE_BY_PATH as pageNames,
  VISIBILITY_SECTIONS as sections,
} from "./site-sections.js?v=20261221-cleanurls";
import {
  getInitials,
  isSafeAvatarUrl,
  normalizeUsername,
  validateDisplayName,
  validateUsername,
} from "./profile-utils.js";
import "./brand.js?v=20261221-cleanurls";
import "./ui-polish.js?v=20261216-cool-theme";
import "./traffic.js?v=20261217-traffic-refresh";
import { TABLES, EXTERNAL_URLS } from "./config.js";

installSiteNavigation();

const byId = (id) => document.getElementById(id);
// Admin popups: one open/close path for every .admin-modal so background
// scroll locks, the card scrolls internally, and backdrop/Escape close.
function syncAdminModalScrollLock() {
  const anyOpen = [...document.querySelectorAll(".admin-modal")].some((modal) => !modal.hidden);
  document.documentElement.classList.toggle("admin-modal-open", anyOpen);
}
function openAdminModal(id) {
  const modal = byId(id);
  if (!modal) return;
  modal.hidden = false;
  const form = modal.querySelector(".admin-modal-form");
  if (form) form.scrollTop = 0;
  syncAdminModalScrollLock();
  modal.querySelector(".admin-modal-head button")?.focus({ preventScroll: true });
}
function closeAdminModal(id) {
  const modal = byId(id);
  if (modal) modal.hidden = true;
  syncAdminModalScrollLock();
}
document.querySelectorAll(".admin-modal").forEach((modal) => {
  modal.addEventListener("click", (event) => {
    if (event.target !== modal) return;
    if (modal.id === "adminUserModal") closeUserModal();
    else if (modal.id === "adminSurveyModal") closeSurveyModal();
    else closeAdminModal(modal.id);
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!byId("adminUserModal")?.hidden) closeUserModal();
  else if (!byId("adminSurveyModal")?.hidden) closeSurveyModal();
});

let overviewRefreshTimer = null;
let overviewRefreshPending = false;
let activeAdminSection = "traffic";
const ADMIN_SECTION_GROUPS = [
  { label: "Dashboard", sections: [{ id: "traffic", label: "Overview" }] },
  { label: "People", sections: [{ id: "users", label: "Users & Profiles" }, { id: "messages", label: "Private Messages" }, { id: "logs", label: "Access Logs" }, { id: "games", label: "Games Stats" }, { id: "jam", label: "Jam Rooms" }] },
  { label: "Campus", sections: [{ id: "laundry", label: "Laundry" }, { id: "mess", label: "Mess" }, { id: "bus", label: "Bus" }, { id: "surveys", label: "Opinions" }, { id: "lost-found", label: "Lost & Found" }] },
  { label: "Academics", sections: [{ id: "curriculum", label: "Curriculum" }, { id: "dates", label: "Holidays & Dates" }] },
  { label: "Website", sections: [{ id: "visibility", label: "Pages & Notices" }, { id: "order", label: "Navigation Order" }, { id: "settings", label: "Settings & Health" }] },
];
const ADMIN_SECTIONS = ADMIN_SECTION_GROUPS.flatMap((group) => group.sections);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && activeAdminSection === "traffic") void loadOverviewData();
});
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);
const csvCell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

function downloadCsv(filename, headers, rows) {
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function withRequestTimeout(request, timeoutMs = 20000) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error("The request timed out. Check your connection and try again.")), timeoutMs);
  });
  return Promise.race([request, timeout]).finally(() => window.clearTimeout(timeoutId));
}

async function saveSiteSettingsPairs(pairs) {
  const upsertResult = await supabase.from(TABLES.siteSettings).upsert(pairs, { onConflict: "key" });
  if (!upsertResult.error) return null;
  // Fallback for environments where site_settings INSERT policy hasn't been added yet
  const updates = await Promise.all(
    pairs.map((entry) => supabase.from(TABLES.siteSettings).update({ value: entry.value }).eq("key", entry.key)),
  );
  return updates.find((result) => result.error)?.error ?? null;
}

function bindToggleButtons(root = document) {
  root.querySelectorAll(".toggle-button[data-toggle-for]").forEach((button) => {
    if (button.dataset.bound === "true") return;
    const input = byId(button.dataset.toggleFor);
    if (!input) return;
    if (!button.hasAttribute("aria-label")) button.setAttribute("aria-label", button.textContent.trim());
    const sync = () => {
      button.dataset.checked = String(input.checked);
      button.setAttribute("aria-pressed", String(input.checked));
    };
    button._syncToggle = sync;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      input.checked = !input.checked;
      sync();
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    sync();
  });
}

function syncToggleButtons(root = document) {
  root.querySelectorAll(".toggle-button[data-toggle-for]").forEach((button) => button._syncToggle?.());
}

let adminUsers = [];
let currentAdminId = null;
let adminAccessLogs = [];
let dataMonitorSnapshot = [];
let dataMonitorExtraRows = [];
let userFilterMode = "all";
let editingUserId = null;

let adminSurveys = [];
let selectedAdminSurveyId = null;
let surveyResultsLoaded = false;
let editingSurveyId = null;
let currentSurveyDetails = { questions: [], responses: [], answers: [] };

const themeToggle = byId("adminThemeToggle");
const themeLabel = themeToggle?.querySelector("[data-theme-toggle-label]");

function initializeTheme() {
  if (!themeToggle || !themeLabel) return;
  const root = document.documentElement;
  const applyTheme = (theme) => {
    const isDusk = theme === "dusk";
    root.dataset.theme = isDusk ? "dusk" : "light";
    themeToggle.setAttribute("aria-pressed", String(isDusk));
    themeLabel.textContent = isDusk ? "Dark" : "Light";
  };

  let theme = "light";
  try {
    const savedTheme = localStorage.getItem("lnmiit-theme");
    theme = savedTheme === "dusk" || savedTheme === "light" ? savedTheme : "light";
  } catch (error) {
    console.error("Theme preference could not be read.", error);
  }
  applyTheme(theme);

  themeToggle.addEventListener("click", () => {
    const next = root.dataset.theme === "dusk" ? "light" : "dusk";
    try {
      localStorage.setItem("lnmiit-theme", next);
    } catch (error) {
      console.error("Theme preference could not be saved.", error);
    }
    applyTheme(next);
  });

  supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", "theme_enabled")
    .maybeSingle()
    .then(({ data, error }) => {
      if (error) {
        console.error("Theme availability could not be loaded.", error);
        return;
      }
      if (data?.value === "false") {
        applyTheme("light");
        themeToggle.hidden = true;
        try {
          localStorage.setItem("lnmiit-theme", "light");
        } catch (storageError) {
          console.error("Light theme preference could not be saved.", storageError);
        }
      }
    });
}

function showLogin(message = "") {
  byId("adminLogin").classList.remove("hidden");
  byId("analyticsPanel").classList.add("hidden");
  byId("adminSectionNav")?.classList.add("hidden");
  byId("adminMessage").textContent = message;
}

function showAdmin() {
  byId("adminLogin").classList.add("hidden");
  byId("analyticsPanel").classList.remove("hidden");
  byId("adminSectionNav")?.classList.remove("hidden");
}

function createSectionNav() {
  if (byId("adminSectionNav")) return;
  const nav = document.createElement("nav");
  nav.id = "adminSectionNav";
  nav.className = "admin-section-nav";
  nav.setAttribute("aria-label", "Admin sections");
  nav.innerHTML = `<input type="search" class="admin-section-search" placeholder="Search settings…" aria-label="Search admin settings">${ADMIN_SECTION_GROUPS.map((group) => `<details class="admin-section-group" data-section-group><summary>${group.label}</summary><div class="admin-section-group-items">${group.sections.map(({ id, label }) => `<button type="button" data-section="${id}">${label}</button>`).join("")}</div></details>`).join("")}`;

  byId("analyticsPanel").before(nav);
  byId("refreshTraffic")?.addEventListener("click", () => void loadOverviewData());
  byId("exportTraffic")?.addEventListener("click", exportTraffic);

  nav.addEventListener("click", (event) => {
    const summary = event.target.closest(".admin-section-group > summary");
    if (summary) {
      // One dropdown open at a time.
      nav.querySelectorAll(".admin-section-group[open]").forEach((group) => {
        if (group !== summary.parentElement) group.open = false;
      });
      return;
    }
    const button = event.target.closest("[data-section]");
    if (button) {
      nav.querySelectorAll(".admin-section-group[open]").forEach((group) => { group.open = false; });
      setSection(button.dataset.section);
    }
  });
  document.addEventListener("click", (event) => {
    if (!nav.contains(event.target)) {
      nav.querySelectorAll(".admin-section-group[open]").forEach((group) => { group.open = false; });
    }
  });
  nav.querySelector(".admin-section-search").addEventListener("input", (event) => {
    const query = event.target.value.trim().toLowerCase();
    nav.querySelectorAll("[data-section-group]").forEach((group) => {
      let visible = 0;
      group.querySelectorAll("[data-section]").forEach((button) => {
        const match = !query || button.textContent.toLowerCase().includes(query) || group.querySelector("summary").textContent.toLowerCase().includes(query);
        button.hidden = !match;
        if (match) visible += 1;
      });
      group.hidden = visible === 0;
      group.open = Boolean(query) && visible > 0;
    });
  });

  byId("adminPulseGrid")?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-jump-section]");
    if (card) setSection(card.dataset.jumpSection);
  });
}

function setSection(section) {
  if (section === "monitor") section = "traffic";
  if (!ADMIN_SECTIONS.some((item) => item.id === section)) section = "traffic";
  activeAdminSection = section;
  try {
    localStorage.setItem("dayboard-admin-section", section);
  } catch (error) {
    console.error("Admin section preference could not be saved.", error);
  }

  byId("adminOverviewSection")?.classList.toggle("is-admin-section-hidden", section !== "traffic");
  byId("usersAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "users");
  byId("accessLogsPanel")?.classList.toggle("is-admin-section-hidden", section !== "logs");
  byId("gamesStatsPanel")?.classList.toggle("is-admin-section-hidden", section !== "games");
  byId("jamAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "jam");
  byId("laundryAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "laundry");
  byId("messAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "mess");
  byId("busAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "bus");
  byId("surveyAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "surveys");
  byId("lostFoundAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "lost-found");
  byId("privateMessagesAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "messages");
  byId("curriculumAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "curriculum");
  byId("datesAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "dates");
  byId("sectionVisibilityPanel")?.classList.toggle("is-admin-section-hidden", section !== "visibility");
  byId("orderAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "order");
  byId("settingsAdminPanel")?.classList.toggle("is-admin-section-hidden", section !== "settings");

  if (section === "traffic") {
    void loadOverviewData();
    if (overviewRefreshTimer === null) {
      overviewRefreshTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") void loadAnalytics();
      }, 30000);
    }
  } else if (overviewRefreshTimer !== null) {
    window.clearInterval(overviewRefreshTimer);
    overviewRefreshTimer = null;
  }
  if (section === "users") void loadUsers(true);
  if (section === "logs") void loadAccessLogs(true);
  if (section === "games") void loadGamesStats(true);
  if (section === "jam") void loadJamAdmin(true);
  if (section === "laundry") void loadLaundryAdmin();
  if (section === "mess") void loadMessSettings();
  if (section === "bus") void loadBusSettings();
  if (section === "surveys" && !surveyResultsLoaded) {
    surveyResultsLoaded = true;
    void loadSurveyResults();
  }
  if (section === "lost-found") void loadLostFoundAdmin();
  if (section === "messages") void loadPrivateMessagesAdmin();
  if (section === "curriculum") loadCurriculumAdmin();
  if (section === "dates") void loadAcademicDatesAdmin();
  if (section === "visibility") { void loadPageNotices(); FEATURE_PANELS.forEach((config) => void loadFeaturePanel(config.id)); }
  if (section === "order") void loadOrder();
  if (section === "settings") void loadSettings();

  document.querySelectorAll("[data-section]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.section === section);
  });
  document.querySelectorAll("[data-section-group]").forEach((group) => {
    group.classList.toggle("is-active", Boolean(group.querySelector(`[data-section="${section}"]`)));
  });
  if (location.hash !== `#${section}`) history.replaceState(null, "", `#${section}`);
  window.scrollTo({ top: 0, behavior: "instant" });
}

function createDataMonitorPanel() {
  if (byId("dataMonitorPanel")) return;
  const panel = document.createElement("section");
  panel.id = "dataMonitorPanel";
  panel.className = "data-monitor-panel";
  panel.innerHTML = `<div class="admin-panel-heading"><div><p class="section-kicker">LIVE DATA INVENTORY</p><h2>Data monitor</h2><p>Traffic, storage, and live records across the site.</p></div><div class="data-monitor-actions"><button type="button" class="admin-secondary-btn" id="exportDataMonitor">Export snapshot</button><button type="button" class="admin-secondary-btn" id="refreshDataMonitor">Refresh data</button></div></div><p id="dataMonitorUpdated" class="data-monitor-updated" aria-live="polite">Not refreshed yet</p><div id="dataMonitorGrid" class="data-monitor-grid"><p>Loading data sources...</p></div><section class="data-monitor-detail"><h3>Traffic by page</h3><p>Anonymous page views and visitors. Visitor counts use temporary session IDs, not student accounts.</p><div id="dataMonitorTrafficSummary" class="data-monitor-traffic-summary"></div><div id="dataMonitorTrend" class="data-monitor-trend"></div><details class="admin-collapsible"><summary>Page views table</summary><div class="data-monitor-table-wrap"><table class="data-monitor-table"><thead><tr><th>Page</th><th>30-day views</th><th>30-day visitors</th><th>7-day views</th><th>Last visit</th></tr></thead><tbody id="dataMonitorPageRows"><tr><td colspan="5">Loading traffic insights...</td></tr></tbody></table></div></details></section><section class="data-monitor-detail"><h3>File storage</h3><p>Object counts and sizes by Supabase Storage bucket.</p><div id="dataMonitorStorageSummary" class="data-monitor-traffic-summary"></div><div class="data-monitor-table-wrap"><table class="data-monitor-table"><thead><tr><th>Bucket</th><th>Files</th><th>Storage used</th></tr></thead><tbody id="dataMonitorStorageRows"><tr><td colspan="3">Loading storage usage...</td></tr></tbody></table></div></section><div class="data-monitor-shortcuts"><button type="button" data-jump-section="users">Users &amp; profiles</button><button type="button" data-jump-section="surveys">Opinions &amp; responses</button><button type="button" data-jump-section="lost-found">Lost &amp; Found</button><button type="button" data-jump-section="visibility">Pages &amp; notices</button><button type="button" data-jump-section="settings">Global settings</button></div>`;
  byId("adminOverviewSection").append(panel);
  byId("refreshDataMonitor").addEventListener("click", () => void loadDataMonitor());
  byId("exportDataMonitor").addEventListener("click", () => downloadCsv("dayboard-data-monitor.csv", ["Data source", "Count", "Details", "Available"], [...dataMonitorSnapshot, ...dataMonitorExtraRows].map((row) => [row.label, row.value, row.detail, row.ok ? "Yes" : "No"])));
  panel.addEventListener("click", (event) => {
    const button = event.target.closest("[data-jump-section]");
    if (button) setSection(button.dataset.jumpSection);
  });
}

async function loadDataMonitor() {
  const grid = byId("dataMonitorGrid");
  if (!grid) return;
  grid.innerHTML = "<p>Checking managed data...</p>";
  const count = async (query) => {
    const result = await query;
    if (result.error) throw result.error;
    return result.count ?? 0;
  };
  const sources = [
    ["Student profiles", async () => {
      const { data, error } = await supabase.rpc("admin_list_users");
      if (error) throw error;
      return { value: (data ?? []).length, detail: "Accounts available to admin" };
    }],
    ["Surveys", async () => ({ value: await count(supabase.from("surveys").select("id", { count: "exact", head: true })), detail: "Questionnaires in the system" })],
    ["Survey responses", async () => ({ value: await count(supabase.from("survey_responses").select("id", { count: "exact", head: true })), detail: "Submitted responses" })],
    ["Lost & Found", async () => {
      const [pending, approved] = await Promise.all([
        count(supabase.from("lost_found_items").select("id", { count: "exact", head: true }).eq("status", "pending")),
        count(supabase.from("lost_found_items").select("id", { count: "exact", head: true }).eq("status", "approved")),
      ]);
      return { value: pending, detail: `${approved} approved posts / pending review` };
    }],
    ["Page controls", async () => {
      const { data, error } = await supabase.from("site_section_visibility").select("section_key,is_public");
      if (error) throw error;
      const rows = data ?? [];
      return { value: rows.filter((row) => row.is_public).length, detail: `${rows.filter((row) => !row.is_public).length} hidden / ${rows.length} managed sections public` };
    }],
    ["Site settings", async () => ({ value: await count(supabase.from(TABLES.siteSettings).select("key", { count: "exact", head: true })), detail: "Global configuration values" })],
    ["Academic dates", async () => ({ value: await count(supabase.from("academic_dates").select("id", { count: "exact", head: true })), detail: "Holidays, breaks, and calendar events" })],
    ["Placement tracker", async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch(`${EXTERNAL_URLS.placementsApi}/statistics`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        if (!payload.success) throw new Error("The tracker returned an invalid response.");
        return { value: payload.data?.totalUniqueCompanies ?? 0, detail: "Companies in live placement tracker" };
      } finally { window.clearTimeout(timeout); }
    }],
  ];
  const results = await Promise.all(sources.map(async ([label, run]) => {
    try { return { label, ...(await withRequestTimeout(run(), 20000)), ok: true }; }
    catch (error) { return { label, value: "Unavailable", detail: error.message || "Check the table setup and admin permissions.", ok: false }; }
  }));
  dataMonitorSnapshot = results;
  grid.innerHTML = results.map((item) => `<article class="data-monitor-card" data-ok="${item.ok}"><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong><small>${escapeHtml(item.detail)}</small></article>`).join("");
  await loadExtendedInsights();
  byId("dataMonitorUpdated").textContent = `Last checked ${new Date().toLocaleString()}`;
}

function formatDataSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(2)} GB`;
}

async function loadExtendedInsights() {
  const { data, error } = await supabase.rpc("admin_get_site_insights", { p_days: 30 });
  if (error || !data) {
    const unavailable = `<tr><td colspan="5">Extended insights unavailable. Run database/migrations/supabase-migration-admin-insights.sql in Supabase SQL Editor. ${escapeHtml(error?.message || "")}</td></tr>`;
    byId("dataMonitorPageRows").innerHTML = unavailable;
    byId("dataMonitorTrend").innerHTML = "";
    byId("dataMonitorTrafficSummary").innerHTML = "";
    byId("dataMonitorStorageRows").innerHTML = `<tr><td colspan="3">${escapeHtml(error?.message || "Run the admin insights migration.")}</td></tr>`;
    return;
  }
  const traffic = data.traffic ?? {};
  const metrics = data.metrics ?? {};
  const detailCards = [
    metrics.surveys && { label: "Survey publication", value: `${Number(metrics.surveys.published ?? 0)} live`, detail: `${Number(metrics.surveys.drafts ?? 0)} drafts / ${Number(metrics.surveys.new_30d ?? 0)} created in 30 days` },
    metrics.survey_responses && { label: "Survey response activity", value: Number(metrics.survey_responses.total ?? 0).toLocaleString(), detail: `${Number(metrics.survey_responses.new_30d ?? 0)} submitted in 30 days / latest ${metrics.survey_responses.latest ? new Date(metrics.survey_responses.latest).toLocaleDateString() : "none"}` },
    metrics.lost_found && { label: "Lost & Found moderation", value: `${Number(metrics.lost_found.pending ?? 0)} pending`, detail: `${Number(metrics.lost_found.approved ?? 0)} approved / ${Number(metrics.lost_found.rejected ?? 0)} rejected / ${Number(metrics.lost_found.new_30d ?? 0)} new in 30 days` },
    metrics.page_controls && { label: "Public page controls", value: `${Number(metrics.page_controls.public ?? 0)} public`, detail: `${Number(metrics.page_controls.hidden ?? 0)} hidden / ${Number(metrics.page_controls.total ?? 0)} managed` },
    metrics.site_settings && { label: "Site configuration", value: `${Number(metrics.site_settings.total ?? 0)} settings`, detail: `Curriculum data ${metrics.site_settings.curriculum_data ? "present" : "missing"} / mess menu data ${metrics.site_settings.mess_menu_data ? "present" : "missing"}` },
    metrics.laundry && { label: "Laundry status", value: metrics.laundry.ready_token ?? "Unavailable", detail: `Ready token / last updated ${metrics.laundry.updated_at ? new Date(metrics.laundry.updated_at).toLocaleString() : "unknown"}` },
  ].filter(Boolean);
  const grid = byId("dataMonitorGrid");
  for (const card of grid.querySelectorAll('[data-insight-card="true"]')) card.remove();
  grid.insertAdjacentHTML("beforeend", detailCards.map((card) => `<article class="data-monitor-card" data-insight-card="true" data-ok="true"><span>${escapeHtml(card.label)}</span><strong>${escapeHtml(card.value)}</strong><small>${escapeHtml(card.detail)}</small></article>`).join(""));
  const profiles = metrics.profiles;
  const profileCard = dataMonitorSnapshot.find((row) => row.label === "Student profiles");
  if (profiles && profileCard) {
    profileCard.value = Number(profiles.total ?? 0).toLocaleString();
    profileCard.detail = `${Number(profiles.active ?? 0).toLocaleString()} active / ${Number(profiles.suspended ?? 0).toLocaleString()} suspended / ${Number(profiles.new_30d ?? 0).toLocaleString()} new in 30 days`;
    const card = [...byId("dataMonitorGrid").querySelectorAll(".data-monitor-card")].find((element) => element.querySelector("span")?.textContent === "Student profiles");
    if (card) {
      card.querySelector("strong").textContent = profileCard.value;
      card.querySelector("small").textContent = profileCard.detail;
    }
  }
  byId("dataMonitorTrafficSummary").innerHTML = [
    ["30-DAY VISITORS", traffic.visitors_window], ["30-DAY PAGE VIEWS", traffic.page_views_window],
    ["7-DAY VISITORS", traffic.visitors_7d], ["ALL-TIME VISITORS", traffic.visitors_all],
  ].map(([label, value]) => `<article><small>${label}</small><strong>${Number(value ?? 0).toLocaleString()}</strong></article>`).join("");
  const days = traffic.daily ?? [];
  const maxVisitors = Math.max(1, ...days.map((day) => Number(day.visitors) || 0));
  byId("dataMonitorTrend").innerHTML = days.map((day) => `<div class="data-monitor-day" title="${escapeHtml(day.date)}: ${Number(day.visitors).toLocaleString()} visitors, ${Number(day.page_views).toLocaleString()} views"><span style="--bar-height:${Math.max(3, (Number(day.visitors) / maxVisitors) * 100)}%"></span><small>${escapeHtml(String(day.date).slice(5))}</small></div>`).join("");
  const measuredPages = new Map((traffic.pages ?? []).map((page) => [page.page_path, page]));
  const pages = Object.entries(pageNames).map(([page_path, title]) => ({
    page_path,
    ...(measuredPages.get(page_path) ?? {}),
    page_title: title,
  }));
  for (const page of traffic.pages ?? []) {
    if (!pageNames[page.page_path]) pages.push(page);
  }
  byId("dataMonitorPageRows").innerHTML = pages.map((page) => `<tr><td>${escapeHtml(page.page_title || pageNames[page.page_path] || page.page_path)}</td><td>${Number(page.views_window ?? 0).toLocaleString()}</td><td>${Number(page.visitors_window ?? 0).toLocaleString()}</td><td>${Number(page.views_7d ?? 0).toLocaleString()}</td><td>${page.last_seen ? escapeHtml(new Date(page.last_seen).toLocaleString()) : "-"}</td></tr>`).join("");
  const buckets = data.storage_buckets ?? [];
  const objectCount = buckets.reduce((sum, bucket) => sum + Number(bucket.objects ?? 0), 0);
  const storageBytes = buckets.reduce((sum, bucket) => sum + Number(bucket.bytes ?? 0), 0);
  byId("dataMonitorStorageSummary").innerHTML = [["TOTAL FILES", objectCount], ["STORAGE USED", formatDataSize(storageBytes)]].map(([label, value]) => `<article><small>${label}</small><strong>${typeof value === "number" ? value.toLocaleString() : escapeHtml(value)}</strong></article>`).join("");
  byId("dataMonitorStorageRows").innerHTML = buckets.length ? buckets.map((bucket) => `<tr><td>${escapeHtml(bucket.bucket)}</td><td>${Number(bucket.objects ?? 0).toLocaleString()}</td><td>${formatDataSize(bucket.bytes)}</td></tr>`).join("") : '<tr><td colspan="3">No storage objects found.</td></tr>';
  const metricRows = Object.entries(metrics).flatMap(([key, value]) => Object.entries(value ?? {}).map(([name, metricValue]) => ({
    label: `Metric: ${key} / ${name}`,
    value: metricValue ?? "",
    detail: "Database insight",
    ok: true,
  })));
  dataMonitorExtraRows = [
    ...metricRows,
    ...pages.map((page) => ({ label: `Page: ${pageNames[page.page_path] || page.page_path}`, value: page.views_window ?? 0, detail: `${page.visitors_window ?? 0} visitors / ${page.views_7d ?? 0} views in the last 7 days`, ok: true })),
    ...buckets.map((bucket) => ({ label: `Storage: ${bucket.bucket}`, value: bucket.objects ?? 0, detail: `${formatDataSize(bucket.bytes)} used`, ok: true })),
  ];
}


// --- Feature toggles (rendered inside Pages & Notices) ----------------
// Split & Spend / Home Page toggles stored in site_settings and
// enforced by the client pages. Page public/hidden lives in the
// visibility list in the same panel.
const FEATURE_PANELS = [
  { id: "split", label: "Split & Spend", blurb: "Expense tracking and bill splitting.", toggles: [
    ["split_enabled", "Split & Spend enabled", "Turn the whole feature off for everyone."],
    ["split_shared_enabled", "Shared expenses", "Expenses split with @username friends appear on their accounts."],
  ]},
  { id: "home", label: "Home Page", blurb: "Home dashboard and first-visit experience.", toggles: [
    ["home_dashboard_enabled", "Campus dashboard", "Show the live meal / bus / laundry dashboard on Home."],
  ]},
];

function createFeaturePanels() {
  FEATURE_PANELS.forEach((config) => {
    if (byId(`featurePanel-${config.id}`)) return;
    const panel = document.createElement("section");
    panel.id = `featurePanel-${config.id}`;
    panel.className = "feature-admin";
    const toggleRow = (key, label, detail) => `
      <div class="settings-toggle-card">
        <div><strong>${escapeHtml(label)}</strong><small>${escapeHtml(detail)}</small></div>
        <input type="checkbox" id="featureToggle-${key}" hidden>
        <button type="button" class="toggle-button" data-toggle-for="featureToggle-${key}" data-feature-setting="${key}" aria-label="${escapeHtml(label)}"></button>
      </div>`;
    panel.innerHTML = `
      <div class="admin-panel-heading"><div>
        <h3>${escapeHtml(config.label)}</h3>
        <p>${escapeHtml(config.blurb)}</p>
      </div></div>
      <p id="featureMessage-${config.id}" class="settings-admin-message" role="status"></p>
      <div class="settings-toggle-grid">
        ${config.toggles.map(([key, label, detail]) => toggleRow(key, label, detail)).join("")}
      </div>`;
    if (config.id === "split") {
      const danger = document.createElement("div");
      danger.className = "settings-toggle-card split-reset-card";
      danger.innerHTML = `<div><strong>Reset all splits &amp; spends</strong>
        <small>Permanently deletes every expense, shared split and settlement for all users. This cannot be undone.</small></div>
        <button type="button" class="admin-danger-btn" id="splitResetAll">Reset everyone</button>`;
      panel.append(danger);
      danger.querySelector("#splitResetAll").addEventListener("click", async (event) => {
        const message = byId("featureMessage-split");
        if (!confirm("Delete ALL Split & Spend data for every user? This cannot be undone.")) return;
        if (!confirm("Are you absolutely sure? Every expense and balance will be wiped.")) return;
        event.target.disabled = true;
        message.textContent = "Resetting…";
        const results = await Promise.all([
          supabase.from("split_shared_expenses").delete().not("id", "is", null),
          supabase.from("split_shared_settlements").delete().not("id", "is", null),
          supabase.from("split_expenses").delete().not("owner", "is", null),
        ]);
        event.target.disabled = false;
        await saveSiteSettingsPairs([{ key: "split_reset_at", value: new Date().toISOString() }]);
        const failed = results.find((result) => result.error);
        message.textContent = failed
          ? `Reset failed: ${failed.error.message} (run supabase-migration-split-admin-reset.sql if you have not yet).`
          : "All Split & Spend data has been reset for everyone.";
      });
    }
    const visibilityHost = byId("sectionVisibilityPanel");
    if (visibilityHost && visibilityHost.dataset.subpage && visibilityHost.dataset.subpage !== "features") panel.hidden = true;
    (visibilityHost || byId("analyticsPanel")).append(panel);
    bindToggleButtons(panel);
    panel.querySelectorAll("[data-feature-setting]").forEach((button) => {
      const input = byId(button.dataset.toggleFor);
      input.addEventListener("change", async () => {
        const key = button.dataset.featureSetting;
        const message = byId(`featureMessage-${config.id}`);
        button.disabled = true;
        const error = await saveSiteSettingsPairs([{ key, value: String(input.checked) }]);
        button.disabled = false;
        message.textContent = error ? error.message : "Saved. Applies live on open pages.";
      });
    });
  });
}

// Extra toggles inside existing Campus panels.
function addPanelToggle(panelId, key, label, detail) {
  const panel = byId(panelId);
  if (!panel || byId(`featureToggle-${key}`)) return;
  const card = document.createElement("div");
  card.className = "settings-toggle-card";
  card.innerHTML = `<div><strong>${escapeHtml(label)}</strong><small>${escapeHtml(detail)}</small></div>
    <input type="checkbox" id="featureToggle-${key}" hidden>
    <button type="button" class="toggle-button" data-toggle-for="featureToggle-${key}" aria-label="${escapeHtml(label)}"></button>`;
  panel.append(card);
  bindToggleButtons(card);
  const input = byId(`featureToggle-${key}`);
  supabase.from(TABLES.siteSettings).select("value").eq("key", key).maybeSingle()
    .then(({ data }) => {
      input.checked = data?.value !== "false";
      card.querySelector(".toggle-button")?._syncToggle?.();
    })
    .catch(() => {});
  input.addEventListener("change", async () => {
    const error = await saveSiteSettingsPairs([{ key, value: String(input.checked) }]);
    if (error) console.error(error.message);
  });
}

async function loadFeaturePanel(id) {
  const config = FEATURE_PANELS.find((item) => item.id === id);
  if (!config) return;
  const message = byId(`featureMessage-${id}`);
  try {
    const keys = config.toggles.map(([key]) => key);
    if (keys.length) {
      const { data } = await supabase.from(TABLES.siteSettings).select("key, value").in("key", keys);
      const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
      keys.forEach((key) => {
        const input = byId(`featureToggle-${key}`);
        if (!input) return;
        input.checked = values[key] !== "false";
        const button = document.querySelector(`[data-toggle-for="featureToggle-${key}"]`);
        if (button) {
          button.dataset.checked = String(input.checked);
          button.setAttribute("aria-pressed", String(input.checked));
        }
      });
    }
  } catch (error) {
    if (message) message.textContent = error.message;
  }
}

function createLostFoundAdminPanel() {
  if (byId("lostFoundAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "lostFoundAdminPanel";
  panel.className = "lost-found-admin is-admin-section-hidden";
  panel.innerHTML = `<div class="admin-panel-heading"><div><p class="section-kicker">CAMPUS COMMUNITY</p><h2>Lost &amp; Found review</h2><p>Approve posts to publish them, reject posts that should not appear, or delete a post once the item is found and returned.</p></div><button type="button" class="admin-secondary-btn" id="refreshLostFound">Refresh</button></div><p id="lostFoundAdminMessage" class="settings-admin-message" role="status"></p><div id="lostFoundAdminList" class="lost-found-admin-list"><p>Loading posts…</p></div>`;
  byId("analyticsPanel").append(panel);
  byId("refreshLostFound").addEventListener("click", () => void loadLostFoundAdmin());
  panel.addEventListener("click", async (event) => {
    const deleteButton = event.target.closest("[data-lf-delete]");
    if (deleteButton) {
      if (!confirm("Delete this Lost & Found post permanently? Use this once the item has been found and returned.")) return;
      deleteButton.disabled = true;
      const { data: item } = await supabase.from("lost_found_items").select("photo_url").eq("id", deleteButton.dataset.lfDelete).maybeSingle();
      const { error } = await supabase.from("lost_found_items").delete().eq("id", deleteButton.dataset.lfDelete);
      if (error) {
        byId("lostFoundAdminMessage").textContent = error.message;
        deleteButton.disabled = false;
        return;
      }
      const photoPath = item?.photo_url?.split("/lost-found-photos/")[1];
      if (photoPath) void supabase.storage.from("lost-found-photos").remove([decodeURIComponent(photoPath)]);
      byId("lostFoundAdminMessage").textContent = "Post deleted.";
      void loadLostFoundAdmin();
      return;
    }
    const button = event.target.closest("[data-lf-action]");
    if (!button) return;
    button.disabled = true;
    const { error } = await supabase.from("lost_found_items").update({ status: button.dataset.lfAction, reviewed_at: new Date().toISOString() }).eq("id", button.dataset.id);
    if (error) {
      byId("lostFoundAdminMessage").textContent = error.message;
      button.disabled = false;
      return;
    }
    byId("lostFoundAdminMessage").textContent = `Post ${button.dataset.lfAction}.`;
    void loadLostFoundAdmin();
  });
}

async function loadLostFoundAdmin() {
  const list = byId("lostFoundAdminList");
  if (!list) return;
  list.innerHTML = "<p>Loading posts…</p>";
  const { data, error } = await supabase.from("lost_found_items").select("id,item_type,title,description,contact,photo_url,status,created_at").order("created_at", { ascending: false });
  if (error) {
    list.innerHTML = `<p>Could not load submissions. Run database/migrations/supabase-migration-lost-found.sql in the Supabase SQL Editor. (${escapeHtml(error.message)})</p>`;
    return;
  }
  if (!data?.length) { list.innerHTML = "<p>No submissions yet.</p>"; return; }
  list.innerHTML = data.map((item) => `<article class="lost-found-admin-row"><div class="lost-found-admin-body">${item.photo_url ? `<img src="${escapeHtml(item.photo_url)}" alt="">` : ""}<div><div class="lost-found-admin-meta"><span>${escapeHtml(item.item_type.toUpperCase())}</span><span data-status="${escapeHtml(item.status)}">${escapeHtml(item.status.toUpperCase())}</span><time>${new Date(item.created_at).toLocaleString()}</time></div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><p><strong>Contact:</strong> ${escapeHtml(item.contact)}</p></div></div><div class="lost-found-admin-actions">${item.status === "pending" ? `<button class="admin-primary-btn" type="button" data-lf-action="approved" data-id="${escapeHtml(item.id)}">Approve</button><button class="admin-danger-btn" type="button" data-lf-action="rejected" data-id="${escapeHtml(item.id)}">Reject</button>` : ""}<button class="admin-danger-btn" type="button" data-lf-delete="${escapeHtml(item.id)}">${item.status === "approved" ? "Delete (found &amp; returned)" : "Delete"}</button></div></article>`).join("");
}

// --- Overview & Traffic ---

async function loadOverviewData() {
  if (overviewRefreshPending) return;
  overviewRefreshPending = true;
  try {
    await Promise.allSettled([loadAnalytics(), loadPulseSummary(), loadDataMonitor()]);
  } finally {
    overviewRefreshPending = false;
  }
}

async function loadPulseSummary() {
  const [laundryResult, usersResult, visibilityResult, settingsResult] = await Promise.allSettled([
    supabase.from("laundry_status").select("ready_token, updated_at").eq("id", 1).maybeSingle(),
    supabase.rpc("admin_list_users"),
    supabase.from("site_section_visibility").select("section_key, is_public"),
    supabase.from(TABLES.siteSettings).select("key, value").in("key", ["announcement_text", "announcement_visible", "theme_enabled"]),
  ]);

  if (laundryResult.status === "fulfilled" && laundryResult.value.data) {
    const token = String(laundryResult.value.data.ready_token ?? 0).padStart(3, "0");
    byId("pulseLaundryToken").textContent = `#${token}`;
    byId("pulseLaundryMeta").textContent = `Updated ${new Date(laundryResult.value.data.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }

  if (usersResult.status === "fulfilled" && !usersResult.value.error) {
    const users = usersResult.value.data ?? [];
    const withUsername = users.filter((u) => Boolean(u.username)).length;
    byId("pulseUsersCount").textContent = String(users.length);
    byId("pulseUsersMeta").textContent = `${withUsername} with @username`;
  }

  if (visibilityResult.status === "fulfilled" && !visibilityResult.value.error) {
    const rows = visibilityResult.value.data ?? [];
    const authRow = rows.find((r) => r.section_key === "auth");
    const hiddenCount = rows.filter((r) => r.section_key !== "auth" && r.is_public === false).length;
    byId("pulseAuthGate").textContent = authRow?.is_public === false ? "Required" : "Optional";
    byId("pulseSectionsMeta").textContent = hiddenCount ? `${hiddenCount} hidden section${hiddenCount === 1 ? "" : "s"}` : "All sections public";
  }

  if (settingsResult.status === "fulfilled" && !settingsResult.value.error) {
    const map = Object.fromEntries((settingsResult.value.data ?? []).map((r) => [r.key, r.value]));
    const activeBanner = map.announcement_visible === "true" && map.announcement_text?.trim();
    byId("pulseAnnouncement").textContent = activeBanner ? "Live" : "Off";
    byId("pulseThemeMeta").textContent = map.theme_enabled === "false" ? "Light mode locked" : "Light & Dusk enabled";
  }
}

async function loadAnalytics() {
  const status = byId("trafficStatus");
  if (status) status.textContent = "Updating visit analytics…";
  let result;
  try {
    result = await supabase.rpc("get_site_traffic_analytics");
  } catch (error) {
    console.error("Traffic analytics could not be refreshed.", error);
    if (status) status.textContent = `Traffic analytics could not be refreshed: ${error.message || "Check your connection and try again."}`;
    return;
  }
  const { data, error } = result;
  if (error) {
    console.error("Traffic analytics could not be refreshed.", error);
    if (status) status.textContent = `Traffic analytics could not be refreshed: ${error.message}`;
    return;
  }
  byId("todayViews").textContent = data.today ?? 0;
  byId("weekViews").textContent = data.week ?? 0;
  byId("allViews").textContent = data.all ?? 0;
  const breakdown = data.breakdown ?? {};
  const maxViews = Math.max(1, ...Object.keys(pageNames).map((path) => Number(breakdown[path] ?? 0)));
  byId("trafficBreakdown").replaceChildren(
    ...Object.entries(pageNames).map(([path, name]) => {
      const views = Number(breakdown[path] ?? 0);
      const pct = Math.round((views / maxViews) * 100);
      const row = document.createElement("div");
      row.className = "traffic-row";
      row.innerHTML = `<span>${escapeHtml(name)}</span><div class="traffic-bar-track"><div class="traffic-bar-fill" style="width:${pct}%"></div></div><span>${views} views</span>`;
      return row;
    }),
  );
  if (status) status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}. Totals are unique visits; the page list shows views.`;
}

async function exportTraffic() {
  try {
    const { data } = await supabase.rpc("get_site_traffic_analytics");
    const breakdown = data?.breakdown || {};
    downloadCsv(
      "thedayboard-traffic.csv",
      ["Page", "Views (last 7 days)"],
      Object.entries(pageNames).map(([path, name]) => [name, breakdown[path] ?? 0]),
    );
  } catch (error) {
    console.error("Traffic export failed.", error);
  }
}

// --- Users & Profiles Management ---

function createUsersPanel() {
  const panel = document.createElement("section");
  panel.id = "usersAdminPanel";
  panel.className = "users-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">IDENTITY &amp; PROFILES</p>
      <h2>Users &amp; profiles</h2>
      <p>Inspect registered Google accounts, personalized photos, display names, unique <code>@usernames</code>, and manage account status.</p>
    </div>
    <div class="users-stats-grid">
      <article class="users-admin-total"><small>TOTAL USERS</small><span id="usersAdminTotal">-</span></article>
      <article class="users-admin-total"><small>WITH @USERNAME</small><span id="usersAdminHandles">-</span></article>
      <article class="users-admin-total"><small>CUSTOM PHOTO</small><span id="usersAdminPhotos">-</span></article>
      <article class="users-admin-total"><small>DISABLED</small><span id="usersAdminDisabled">-</span></article>
    </div>
    <section class="admin-promote-card" aria-label="Promote user by Gmail">
      <div class="settings-group-heading">
        <h3>Promote or assign role by Gmail</h3>
        <p>Promote any registered Google account to Admin or Laundry Staff (takes effect on their next token refresh or sign-in).</p>
      </div>
      <form id="promoteUserForm" class="admin-promote-form">
        <input id="promoteUserEmail" type="email" placeholder="student@gmail.com" required aria-label="User email address">
        <select id="promoteUserRole" aria-label="Role to assign">
          <option value="admin">Admin</option>
          <option value="laundry_staff">Laundry Staff</option>
          <option value="user">Standard User</option>
        </select>
        <button type="submit" id="promoteUserBtn" class="admin-primary-btn">Apply role</button>
      </form>
      <p id="promoteUserMessage" class="settings-admin-message" role="status"></p>
    </section>
    <div class="users-toolbar">
      <div class="users-filter-tabs" role="tablist" aria-label="Filter users">
        <button type="button" class="users-filter-tab is-active" data-user-filter="all">All</button>
        <button type="button" class="users-filter-tab" data-user-filter="with-handle">With @username</button>
        <button type="button" class="users-filter-tab" data-user-filter="missing-handle">No @username</button>
        <button type="button" class="users-filter-tab" data-user-filter="disabled">Disabled</button>
      </div>
      <div class="admin-data-actions" style="margin:0">
        <button type="button" id="refreshUsers">Refresh</button>
        <button type="button" id="exportUsers">Export CSV</button>
      </div>
    </div>
    <input id="usersAdminFilter" class="users-admin-filter" type="search" placeholder="Search by display name, @username, or email" aria-label="Search users">
    <div id="usersAdminList" class="users-admin-list"><p>Loading users...</p></div>
  `;
  byId("analyticsPanel").append(panel);

  byId("refreshUsers").addEventListener("click", () => void loadUsers(true));
  byId("exportUsers").addEventListener("click", exportUsers);
  byId("usersAdminFilter").addEventListener("input", renderUsers);
  panel.querySelectorAll(".users-filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      userFilterMode = tab.dataset.userFilter;
      panel.querySelectorAll(".users-filter-tab").forEach((btn) => btn.classList.toggle("is-active", btn === tab));
      renderUsers();
    });
  });

  panel.addEventListener("click", (event) => {
    const editBtn = event.target.closest("[data-edit-user-id]");
    if (editBtn) {
      openUserModal(editBtn.dataset.editUserId);
    }
  });

  byId("promoteUserForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const msg = byId("promoteUserMessage");
    const btn = byId("promoteUserBtn");
    const email = byId("promoteUserEmail").value.trim();
    const role = byId("promoteUserRole").value;
    btn.disabled = true;
    msg.textContent = "Updating role...";
    const { error } = await supabase.rpc("admin_set_user_role", { p_email: email, p_role: role });
    btn.disabled = false;
    if (error) {
      msg.textContent = error.code === "PGRST202"
        ? "Run supabase-migration-social-admin.sql in Supabase SQL Editor first."
        : error.message || "Could not update role.";
      return;
    }
    byId("promoteUserEmail").value = "";
    msg.textContent = `Updated ${email} to ${role}. They will have this role on their next refresh/sign-in.`;
    await loadUsers(true);
  });

  wireUserModal();
  return panel;
}

function renderAvatarElement(avatarUrl, initials) {
  const wrapper = document.createElement("span");
  wrapper.className = "admin-user-avatar";
  if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
    const img = document.createElement("img");
    img.src = avatarUrl;
    img.alt = "";
    wrapper.append(img);
  } else {
    wrapper.textContent = initials;
  }
  return wrapper;
}

function effectiveRole(user) {
  if (user.app_role) return user.app_role;
  // Older admin_list_users() may not return app_role; the signed-in
  // admin is known from the session claim.
  return currentAdminId && user.id === currentAdminId ? "admin" : "user";
}

function renderUsers() {
  const list = byId("usersAdminList");
  const filter = byId("usersAdminFilter")?.value.trim().toLowerCase() || "";
  if (!list) return;

  const filtered = adminUsers.filter((user) => {
    const matchesSearch = `${user.display_name || ""} ${user.username ? `@${user.username}` : ""} ${user.email || ""}`
      .toLowerCase()
      .includes(filter);
    if (!matchesSearch) return false;
    if (userFilterMode === "with-handle") return Boolean(user.username);
    if (userFilterMode === "missing-handle") return !user.username;
    if (userFilterMode === "disabled") return user.is_active === false;
    return true;
  });

  if (!filtered.length) {
    list.innerHTML = "<p>No matching users.</p>";
    return;
  }

  list.replaceChildren(
    ...filtered.map((user) => {
      const row = document.createElement("div");
      row.className = "users-admin-row";
      const active = user.is_active !== false;
      const initials = getInitials(user.display_name, user.username, user.email);

      const identity = document.createElement("div");
      identity.className = "admin-user-identity";
      identity.append(renderAvatarElement(user.avatar_url, initials));

      const copy = document.createElement("div");
      copy.className = "admin-user-copy";
      const effective = effectiveRole(user);
      const role = effective !== "user" ? effective : "";
      copy.innerHTML = `
        <div class="admin-user-headline">
          <strong>${escapeHtml(user.display_name || "Unnamed user")}</strong>
          ${user.username ? `<span class="admin-username-pill">@${escapeHtml(user.username)}</span>` : ""}
          ${role ? `<span class="admin-role-pill" data-role="${escapeHtml(role)}">${escapeHtml(role === "admin" ? "ADMIN" : "STAFF")}</span>` : ""}
          <span class="admin-status-pill${active ? "" : " is-disabled"}">${active ? "Active" : "Disabled"}</span>
        </div>
        <small>${escapeHtml(user.email || "No email")}</small>
      `;
      identity.append(copy);

      const actions = document.createElement("div");
      actions.className = "admin-user-actions";
      actions.innerHTML = `
        <time class="users-admin-date">${new Date(user.created_at).toLocaleDateString()}</time>
        <button type="button" class="admin-secondary-btn" data-edit-user-id="${escapeHtml(user.id)}">Manage</button>
      `;

      row.append(identity, actions);
      return row;
    }),
  );
}

async function loadUsers(refresh = false) {
  const list = byId("usersAdminList");
  const total = byId("usersAdminTotal");
  if (!list || !total || (list.dataset.loaded === "true" && !refresh)) return;
  list.innerHTML = "<p>Loading users...</p>";
  const { data, error } = await supabase.rpc("admin_list_users");
  if (error) {
    list.innerHTML = `<p>Users could not be loaded: ${escapeHtml(error.message || "Unknown database error")}</p>`;
    console.error("Admin users could not be loaded.", error);
    return;
  }
  const users = data ?? [];
  adminUsers = users;
  total.textContent = String(users.length);
  byId("usersAdminHandles").textContent = String(users.filter((u) => Boolean(u.username)).length);
  byId("usersAdminPhotos").textContent = String(users.filter((u) => Boolean(u.avatar_url)).length);
  byId("usersAdminDisabled").textContent = String(users.filter((u) => u.is_active === false).length);
  list.dataset.loaded = "true";
  renderUsers();
}

function exportUsers() {
  if (!adminUsers.length) return;
  downloadCsv(
    "thedayboard-users.csv",
    ["Display Name", "Username", "Email", "Has Photo", "Status", "Signed Up"],
    adminUsers.map((user) => [
      user.display_name || "Unnamed user",
      user.username ? `@${user.username}` : "",
      user.email || "",
      user.avatar_url ? "Yes" : "No",
      user.is_active === false ? "Disabled" : "Active",
      new Date(user.created_at).toISOString(),
    ]),
  );
}

function openUserModal(userId) {
  const user = adminUsers.find((item) => item.id === userId);
  if (!user) return;
  editingUserId = user.id;

  const avatar = byId("modalUserAvatar");
  avatar.replaceChildren();
  const initials = getInitials(user.display_name, user.username, user.email);
  if (user.avatar_url && isSafeAvatarUrl(user.avatar_url)) {
    const img = document.createElement("img");
    img.src = user.avatar_url;
    img.alt = "";
    avatar.append(img);
  } else {
    avatar.textContent = initials;
  }

  byId("modalUserEmail").textContent = user.email || "No email";
  byId("modalUserJoined").textContent = `Joined ${new Date(user.created_at).toLocaleDateString()}`;
  byId("modalUserDisplayName").value = user.display_name || "";
  byId("modalUserUsername").value = user.username || "";
  if (byId("modalUserRole")) byId("modalUserRole").value = effectiveRole(user);
  byId("modalUserActive").checked = user.is_active !== false;
  byId("adminUserModalMessage").textContent = "";
  const deleteConfirm = byId("modalDeleteUserConfirm");
  const deleteBtn = byId("modalDeleteUserBtn");
  if (deleteConfirm) deleteConfirm.value = "";
  if (deleteBtn) {
    deleteBtn.disabled = true;
    deleteBtn.textContent = user.id === currentAdminId ? "Cannot delete yourself" : "Delete user";
  }
  openAdminModal("adminUserModal");
}

function closeUserModal() {
  editingUserId = null;
  closeAdminModal("adminUserModal");
}

function wireUserModal() {
  byId("modalDeleteUserConfirm")?.addEventListener("input", (event) => {
    const user = adminUsers.find((item) => item.id === editingUserId);
    const btn = byId("modalDeleteUserBtn");
    if (btn) btn.disabled = !user || user.id === currentAdminId || event.target.value.trim().toLowerCase() !== String(user.email || "").toLowerCase();
  });
  byId("modalDeleteUserBtn")?.addEventListener("click", async () => {
    const user = adminUsers.find((item) => item.id === editingUserId);
    const btn = byId("modalDeleteUserBtn");
    const msg = byId("adminUserModalMessage");
    if (!user || user.id === currentAdminId) return;
    if (!window.confirm(`Delete ${user.email || user.display_name || "this user"} and all their data permanently? This cannot be undone.`)) return;
    btn.disabled = true;
    btn.textContent = "Deleting...";
    const { error } = await supabase.rpc("admin_delete_user", { target_user_id: user.id });
    if (error) {
      btn.disabled = false;
      btn.textContent = "Delete user";
      msg.textContent = error.message || "User could not be deleted.";
      return;
    }
    closeUserModal();
    await loadUsers(true);
    void loadPulseSummary();
  });
  byId("adminUserModalClose")?.addEventListener("click", closeUserModal);
  byId("adminUserModalCancel")?.addEventListener("click", closeUserModal);
  byId("adminUserModalForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!editingUserId) return;
    const msg = byId("adminUserModalMessage");
    const saveBtn = byId("adminUserModalSave");

    const rawName = byId("modalUserDisplayName").value;
    const cleanName = rawName.trim() ? validateDisplayName(rawName) : { valid: true, normalized: "" };
    if (!cleanName.valid) {
      msg.textContent = cleanName.error;
      return;
    }

    const rawUsername = normalizeUsername(byId("modalUserUsername").value);
    if (rawUsername) {
      const usernameCheck = validateUsername(rawUsername);
      if (!usernameCheck.valid) {
        msg.textContent = usernameCheck.error;
        return;
      }
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    msg.textContent = "";

    const { error } = await supabase.rpc("admin_update_user_profile", {
      p_user_id: editingUserId,
      p_display_name: cleanName.normalized || null,
      p_username: rawUsername || null,
      p_clear_avatar: false,
      p_is_active: byId("modalUserActive").checked,
    });

    const user = adminUsers.find((u) => u.id === editingUserId);
    const nextRole = byId("modalUserRole")?.value;
    let roleError = null;
    if (!error && user && nextRole && nextRole !== effectiveRole(user) && user.email) {
      ({ error: roleError } = await supabase.rpc("admin_set_user_role", {
        p_email: user.email,
        p_role: nextRole,
      }));
    }

    saveBtn.disabled = false;
    saveBtn.textContent = "Save profile";

    if (error || roleError) {
      const err = error || roleError;
      msg.textContent =
        err.code === "PGRST202"
          ? "Run the latest SQL migrations in Supabase SQL Editor first."
          : err.message || "Could not update user profile.";
      return;
    }

    closeUserModal();
    await loadUsers(true);
    void loadPulseSummary();
  });
}

// --- Access Logs (Website Fetches & Auto-Sign-In) ---

function createAccessLogsPanel() {
  const panel = document.createElement("section");
  panel.id = "accessLogsPanel";
  panel.className = "users-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">ACCOUNT ACTIVITY &amp; AUTO-SIGN-IN</p>
      <h2>Access logs</h2>
      <p>Every time a signed-in user opens or fetches the website (including auto-signin sessions), the account, page, and timestamp are recorded here.</p>
    </div>
    <div class="admin-data-actions">
      <button type="button" id="refreshAccessLogs">Refresh logs</button>
      <button type="button" id="exportAccessLogs">Export CSV</button>
    </div>
    <input id="accessLogsFilter" class="users-admin-filter" type="search" placeholder="Filter by name, @username, Gmail, or page path (e.g. /laundry)" aria-label="Filter access logs">
    <div id="accessLogsList" class="users-admin-list"><p>Loading access logs...</p></div>
  `;
  byId("analyticsPanel").append(panel);

  byId("refreshAccessLogs").addEventListener("click", () => void loadAccessLogs(true));
  byId("exportAccessLogs").addEventListener("click", exportAccessLogs);
  byId("accessLogsFilter").addEventListener("input", renderAccessLogs);
  return panel;
}

function renderAccessLogs() {
  const list = byId("accessLogsList");
  const q = byId("accessLogsFilter")?.value.trim().toLowerCase() || "";
  if (!list) return;

  const filtered = adminAccessLogs.filter((entry) =>
    `${entry.display_name || ""} ${entry.username ? `@${entry.username}` : ""} ${entry.email || ""} ${entry.page_path || ""}`
      .toLowerCase()
      .includes(q),
  );

  if (!filtered.length) {
    list.innerHTML = "<p>No matching access logs yet.</p>";
    return;
  }

  list.replaceChildren(
    ...filtered.map((entry) => {
      const row = document.createElement("div");
      row.className = "access-log-row";
      const initials = getInitials(entry.display_name, entry.username, entry.email);

      const identity = document.createElement("div");
      identity.className = "admin-user-identity";
      identity.append(renderAvatarElement(entry.avatar_url, initials));

      const copy = document.createElement("div");
      copy.className = "admin-user-copy";
      copy.innerHTML = `
        <div class="admin-user-headline">
          <strong>${escapeHtml(entry.display_name || "Unnamed user")}</strong>
          ${entry.username ? `<span class="admin-username-pill">@${escapeHtml(entry.username)}</span>` : ""}
        </div>
        <small>${escapeHtml(entry.email || "No email")}</small>
      `;
      identity.append(copy);

      const meta = document.createElement("div");
      meta.className = "access-log-meta";
      const timeStr = new Date(entry.created_at).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      });
      meta.innerHTML = `<span class="access-log-path">${escapeHtml(entry.page_path || "/")}</span><time class="users-admin-date">${escapeHtml(timeStr)}</time>`;

      row.append(identity, meta);
      return row;
    }),
  );
}

async function loadAccessLogs(refresh = false) {
  const list = byId("accessLogsList");
  if (!list || (list.dataset.loaded === "true" && !refresh)) return;
  list.innerHTML = "<p>Loading access logs...</p>";
  const { data, error } = await supabase.rpc("admin_list_access_logs", { p_limit: 200 });
  if (error) {
    const missing =
      ["PGRST202", "PGRST205", "42P01"].includes(error.code) ||
      /does not exist|schema cache/i.test(error.message ?? "");
    list.innerHTML = missing
      ? `<p>No access logs yet. Run <code>database/migrations/supabase-migration-restore-access-logs.sql</code> in Supabase SQL Editor to start recording them.</p>`
      : `<p>Access logs could not be loaded: ${escapeHtml(error.message)}</p>`;
    return;
  }
  adminAccessLogs = data ?? [];
  list.dataset.loaded = "true";
  renderAccessLogs();
}

function exportAccessLogs() {
  if (!adminAccessLogs.length) return;
  downloadCsv(
    "thedayboard-access-logs.csv",
    ["Timestamp", "Display Name", "Username", "Email", "Page Path", "Session ID"],
    adminAccessLogs.map((entry) => [
      new Date(entry.created_at).toISOString(),
      entry.display_name || "",
      entry.username ? `@${entry.username}` : "",
      entry.email || "",
      entry.page_path || "/",
      entry.session_id || "",
    ]),
  );
}


// --- Games Stats (per-user usage) ---

let adminGameStats = [];

function createGamesStatsPanel() {
  if (byId("gamesStatsPanel")) return byId("gamesStatsPanel");
  const panel = document.createElement("section");
  panel.id = "gamesStatsPanel";
  panel.className = "users-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">GAMES CORNER USAGE</p>
      <h2>Games stats</h2>
      <p>Per-user plays, best scores and last played across Typing Speed, Reaction Time and Perfect Stop. Recorded when a signed-in user finishes a game.</p>
    </div>
    <div class="admin-data-actions">
      <button type="button" id="refreshGamesStats">Refresh stats</button>
      <button type="button" id="exportGamesStats">Export CSV</button>
    </div>
    <div id="gamesStatsSummary"></div>
    <div id="gamesLivePlayers"></div>
    <input id="gamesStatsFilter" class="users-admin-filter" type="search" placeholder="Filter by name or @username" aria-label="Filter games stats">
    <div id="gamesStatsList" class="users-admin-list"><p>Loading games stats...</p></div>
  `;
  byId("analyticsPanel").append(panel);
  byId("refreshGamesStats").addEventListener("click", () => void loadGamesStats(true));
  byId("exportGamesStats").addEventListener("click", exportGamesStats);
  byId("gamesStatsFilter").addEventListener("input", renderGamesStats);
  return panel;
}

function renderGamesStats() {
  const list = byId("gamesStatsList");
  if (!list) return;
  const q = byId("gamesStatsFilter")?.value.trim().toLowerCase() || "";
  const filtered = adminGameStats.filter((entry) =>
    `${entry.display_name || ""} ${entry.username ? `@${entry.username}` : ""}`.toLowerCase().includes(q));
  if (!filtered.length) {
    list.innerHTML = "<p>No games played yet by signed-in users.</p>";
    return;
  }
  list.replaceChildren(...filtered.map((entry) => {
    const row = document.createElement("div");
    row.className = "access-log-row";
    const identity = document.createElement("div");
    identity.className = "admin-user-identity";
    identity.append(renderAvatarElement(entry.avatar_url, getInitials(entry.display_name, entry.username, "")));
    const copy = document.createElement("div");
    copy.className = "admin-user-copy";
    copy.innerHTML = `
      <div class="admin-user-headline">
        <strong>${escapeHtml(entry.display_name || "Unnamed user")}</strong>
          ${entry.username ? `<span class="admin-username-pill">@${escapeHtml(entry.username)}</span>` : ""}
      </div>
      <small>${entry.totalPlays} plays · last played ${escapeHtml(entry.lastPlayedLabel)}</small>
    `;
    identity.append(copy);
    const meta = document.createElement("div");
    meta.className = "games-stats-meta";
    meta.innerHTML = `
      <span class="access-log-path">Typing ${entry.typingPlays} · best ${entry.bestWpm ?? "—"} WPM</span>
      <span class="access-log-path">Reaction ${entry.reactionPlays} · best ${entry.bestReaction ?? "—"} ms</span>
      <span class="access-log-path">Perfect Stop ${entry.stopPlays} · ${entry.stopWins} wins</span>
    `;
    row.append(identity, meta);
    return row;
  }));
}

async function loadGamesStats(refresh = false) {
  const list = byId("gamesStatsList");
  if (!list || (list.dataset.loaded === "true" && !refresh)) return;
  list.innerHTML = "<p>Loading games stats...</p>";
  const { data: events, error } = await supabase
    .from(TABLES.gameEvents)
    .select("user_id, game, score, accuracy, duration_seconds, won, players, created_at")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) {
    list.innerHTML = `<p>Games stats could not be loaded: ${escapeHtml(error.message)}</p>`;
    return;
  }
  const byUser = new Map();
  for (const event of events ?? []) {
    const entry = byUser.get(event.user_id) ?? {
      user_id: event.user_id, totalPlays: 0, typingPlays: 0, reactionPlays: 0,
      stopPlays: 0, stopWins: 0, bestWpm: null, bestReaction: null, lastPlayed: event.created_at,
    };
    entry.totalPlays += 1;
    if (event.created_at > entry.lastPlayed) entry.lastPlayed = event.created_at;
    if (event.game === "typing") {
      entry.typingPlays += 1;
      if (event.score != null) entry.bestWpm = Math.max(entry.bestWpm ?? 0, Number(event.score));
    } else if (event.game === "reaction") {
      entry.reactionPlays += 1;
      if (event.score != null) {
        entry.bestReaction = entry.bestReaction == null
          ? Number(event.score) : Math.min(entry.bestReaction, Number(event.score));
      }
    } else if (event.game === "stop") {
      entry.stopPlays += 1;
      if (event.won) entry.stopWins += 1;
    }
    byUser.set(event.user_id, entry);
  }
  const ids = [...byUser.keys()];
  if (ids.length) {
    const { data: profiles } = await supabase
      .from(TABLES.userProfiles)
      .select("id, display_name, username, avatar_url")
      .in("id", ids);
    for (const profile of profiles ?? []) {
      const entry = byUser.get(profile.id);
      if (entry) Object.assign(entry, profile);
    }
  }
  adminGameStats = [...byUser.values()]
    .map((entry) => ({
      ...entry,
      lastPlayedLabel: new Date(entry.lastPlayed).toLocaleString("en-IN", {
        day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
      }),
    }))
    .sort((a, b) => b.totalPlays - a.totalPlays);
  list.dataset.loaded = "true";
  renderGamesStats();
  void renderGamesSummary(events ?? []);
}

function statCards(cards) {
  return `<div class="admin-stat-grid">${cards.map(([label, value]) =>
    `<div class="admin-stat-card"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`).join("")}</div>`;
}

function trendBars(days) {
  const max = Math.max(1, ...days.map((day) => day.count));
  return `<div class="admin-trend" aria-label="Last 7 days">${days.map((day) =>
    `<div class="admin-trend-day"><span class="admin-trend-bar" style="height:${Math.round((day.count / max) * 100)}%"></span><small>${escapeHtml(day.label)}</small><small>${day.count}</small></div>`).join("")}</div>`;
}

function last7Days(events, dateOf) {
  const days = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(); date.setDate(date.getDate() - offset);
    const key = date.toDateString();
    days.push({
      label: date.toLocaleDateString("en-IN", { weekday: "narrow" }),
      count: events.filter((event) => new Date(dateOf(event)).toDateString() === key).length,
    });
  }
  return days;
}

async function renderGamesSummary(events) {
  const summary = byId("gamesStatsSummary");
  const live = byId("gamesLivePlayers");
  if (!summary) return;
  const today = new Date().toDateString();
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const perGame = { typing: 0, reaction: 0, stop: 0 };
  let bestWpm = null, bestReaction = null, stopWins = 0;
  for (const event of events) {
    if (perGame[event.game] != null) perGame[event.game] += 1;
    if (event.game === "typing" && event.score != null)
      bestWpm = Math.max(bestWpm ?? 0, Number(event.score));
    if (event.game === "reaction" && event.score != null)
      bestReaction = bestReaction == null ? Number(event.score)
        : Math.min(bestReaction, Number(event.score));
    if (event.game === "stop" && event.won) stopWins += 1;
  }
  summary.innerHTML = `
    ${statCards([
      ["Total plays", events.length],
      ["Plays today", events.filter((e) => new Date(e.created_at).toDateString() === today).length],
      ["Plays (7 days)", events.filter((e) => new Date(e.created_at).getTime() >= weekAgo).length],
      ["Players", new Set(events.map((e) => e.user_id)).size],
      ["Typing plays", perGame.typing],
      ["Reaction plays", perGame.reaction],
      ["Perfect Stop plays", perGame.stop],
      ["Best typing", bestWpm == null ? "—" : `${bestWpm} WPM`],
      ["Best reaction", bestReaction == null ? "—" : `${bestReaction} ms`],
      ["Perfect Stop wins", stopWins],
    ])}
    <h3 class="admin-subheading">Plays, last 7 days</h3>
    ${trendBars(last7Days(events, (event) => event.created_at))}
    <h3 class="admin-subheading">Top players</h3>
    <div class="admin-chip-row">${adminGameStats.slice(0, 5).map((entry) =>
      `<span class="access-log-path">${escapeHtml(entry.display_name || entry.username || "Player")} · ${entry.totalPlays} plays</span>`).join("") || "<span>No plays yet.</span>"}</div>
    <h3 class="admin-subheading">Recent players</h3>
    <div class="admin-chip-row">${[...adminGameStats]
      .sort((a, b) => new Date(b.lastPlayed) - new Date(a.lastPlayed)).slice(0, 8)
      .map((entry) => `<span class="access-log-path">${escapeHtml(entry.display_name || entry.username || "Player")} · ${escapeHtml(entry.lastPlayedLabel)}</span>`).join("") || "<span>No plays yet.</span>"}</div>`;
  if (live) {
    const { data: presence } = await supabase.from(TABLES.gamePresence)
      .select("user_id, display_name, game, last_seen_at")
      .gt("last_seen_at", new Date(Date.now() - 90 * 1000).toISOString())
      .order("last_seen_at", { ascending: false });
    live.innerHTML = `<h3 class="admin-subheading">Playing now (${presence?.length ?? 0})</h3>
      <div class="admin-chip-row">${(presence ?? []).map((person) =>
        `<span class="access-log-path">${escapeHtml(person.display_name)} · ${escapeHtml(person.game || "games")}</span>`).join("") || "<span>Nobody in Games right now.</span>"}</div>`;
  }
}

function exportGamesStats() {
  if (!adminGameStats.length) return;
  downloadCsv(
    "thedayboard-games-stats.csv",
    ["Display Name", "Username", "Total Plays", "Typing Plays", "Best WPM", "Reaction Plays", "Best Reaction ms", "Perfect Stop Plays", "Perfect Stop Wins", "Last Played"],
    adminGameStats.map((entry) => [
      entry.display_name || "", entry.username || "", entry.totalPlays,
      entry.typingPlays, entry.bestWpm ?? "", entry.reactionPlays,
      entry.bestReaction ?? "", entry.stopPlays, entry.stopWins,
      new Date(entry.lastPlayed).toISOString(),
    ]),
  );
}


// --- Jam Rooms (active rooms, members, stats) ---

let jamAdminChannel = null;
let jamReloadTimer = null;

function createJamPanel() {
  if (byId("jamAdminPanel")) return byId("jamAdminPanel");
  const panel = document.createElement("section");
  panel.id = "jamAdminPanel";
  panel.className = "users-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">JAM</p>
      <h2>Jam rooms</h2>
      <p>Every active room and everyone in it, live. Close a room to end it for all listeners. Jam visibility is in Pages &amp; Notices.</p>
    </div>
    <div class="admin-data-actions">
      <button type="button" id="refreshJamAdmin">Refresh</button>
    </div>
    <div id="jamStatsSummary"></div>
    <div id="jamRoomsList" class="users-admin-list"><p>Loading Jam rooms...</p></div>
  `;
  byId("analyticsPanel").append(panel);
  byId("refreshJamAdmin").addEventListener("click", () => void loadJamAdmin(true));
  // Realtime: reload when rooms or membership change.
  jamAdminChannel = supabase.channel("admin-jam")
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms },
      () => scheduleJamReload())
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningMembers },
      () => scheduleJamReload())
    .subscribe();
  return panel;
}

function scheduleJamReload() {
  if (activeAdminSection !== "jam") return;
  clearTimeout(jamReloadTimer);
  jamReloadTimer = setTimeout(() => void loadJamAdmin(true), 600);
}

const JAM_PROVIDER_LABELS = { youtube: "YouTube", spotify: "Spotify" };

async function loadJamAdmin(refresh = false) {
  const list = byId("jamRoomsList");
  const summary = byId("jamStatsSummary");
  if (!list || (list.dataset.loaded === "true" && !refresh)) return;
  const [roomsResult, statsResult] = await Promise.all([
    supabase.rpc("admin_jam_rooms"),
    supabase.rpc("admin_jam_stats"),
  ]);
  if (roomsResult.error || statsResult.error) {
    list.innerHTML = `<p>Jam admin could not load: ${escapeHtml(
      (roomsResult.error || statsResult.error).message)}</p>`;
    return;
  }
  const stats = statsResult.data ?? {};
  const platformTotal = (stats.platform_split ?? [])
    .reduce((sum, row) => sum + Number(row.tracks || 0), 0);
  summary.innerHTML = `
    ${statCards([
      ["Active rooms", stats.active_rooms ?? 0],
      ["Rooms created", stats.total_rooms ?? 0],
      ["Rooms today", stats.rooms_today ?? 0],
      ["Listeners now", stats.listeners_now ?? 0],
      ["Peak listeners", stats.listeners_peak ?? 0],
      ["Total joins", stats.total_joins ?? 0],
      ["Tracks queued", stats.tracks_queued ?? 0],
      ["Tracks played", stats.tracks_played ?? 0],
      ["Queued now", stats.queued_now ?? 0],
      ["Chat messages", stats.chat_messages ?? 0],
      ["Skip votes", stats.skip_votes ?? 0],
      ["Host transfers", stats.host_transfers ?? 0],
    ])}
    <h3 class="admin-subheading">Platform split</h3>
    <div class="admin-chip-row">${(stats.platform_split ?? []).map((row) =>
      `<span class="access-log-path">${escapeHtml(JAM_PROVIDER_LABELS[row.provider] ?? row.provider)} · ${row.tracks} tracks${platformTotal ? ` (${Math.round((row.tracks / platformTotal) * 100)}%)` : ""}</span>`).join("") || "<span>No tracks yet.</span>"}</div>
    <h3 class="admin-subheading">Top tracks</h3>
    <div class="admin-chip-row">${(stats.top_tracks ?? []).map((row) =>
      `<span class="access-log-path">${escapeHtml(JAM_PROVIDER_LABELS[row.provider] ?? row.provider ?? "")} · ${escapeHtml(row.track_title || row.track_url)} · ${row.plays}×</span>`).join("") || "<span>No tracks yet.</span>"}</div>
    <h3 class="admin-subheading">Top hosts</h3>
    <div class="admin-chip-row">${(stats.top_hosts ?? []).map((row) =>
      `<span class="access-log-path">${escapeHtml(row.host_name)} · ${row.rooms} rooms</span>`).join("") || "<span>No rooms yet.</span>"}</div>
    <h3 class="admin-subheading">Rooms created, last 7 days</h3>
    ${trendBars(last7Days(
      (stats.trend_7d ?? []).flatMap((row) =>
        Array.from({ length: Number(row.rooms || 0) }, () => ({ day: row.day }))),
      (event) => event.day))}`;
  const rooms = roomsResult.data ?? [];
  list.innerHTML = rooms.length ? "" : "<p>No active Jam rooms right now.</p>";
  list.replaceChildren(...rooms.map((room) => {
    const row = document.createElement("div");
    row.className = "access-log-row";
    const members = room.members ?? [];
    row.innerHTML = `
      <div class="admin-user-copy">
        <div class="admin-user-headline">
          <strong>Room ${escapeHtml(room.code)}</strong>
          <span class="admin-username-pill">Host: ${escapeHtml(room.host_name)}</span>
          <span class="access-log-path">${room.is_playing ? "Playing" : "Paused"}${room.provider ? ` · ${escapeHtml(JAM_PROVIDER_LABELS[room.provider] ?? room.provider)}` : ""}</span>
        </div>
        <small>${room.track_url ? escapeHtml(room.track_title || room.track_url) : "Nothing playing yet"}
          · ${room.queued_tracks} queued · ${room.messages} messages
          · started ${escapeHtml(new Date(room.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}</small>
        <div class="admin-chip-row">
          <span class="access-log-path">${room.member_count} in room</span>
          ${members.map((member) =>
            `<span class="access-log-path">${escapeHtml(member.name)}${member.is_host ? " · host" : ""}</span>`).join("")}
        </div>
      </div>
      <div class="admin-data-actions">
        <button type="button" class="admin-danger-btn" data-close-jam="${escapeHtml(room.code)}">Close room</button>
      </div>`;
    return row;
  }));
  if (!rooms.length) list.innerHTML = "<p>No active Jam rooms right now.</p>";
  list.querySelectorAll("[data-close-jam]").forEach((button) =>
    button.addEventListener("click", async () => {
      const code = button.dataset.closeJam;
      if (!confirm(`Close Jam room ${code} for everyone in it?`)) return;
      button.disabled = true;
      const { error } = await supabase.rpc("admin_close_jam_room", { p_code: code });
      if (error) { button.disabled = false; alert(`Could not close the room: ${error.message}`); return; }
      void loadJamAdmin(true);
    }));
  list.dataset.loaded = "true";
}

// --- Laundry Live Control ---

function createLaundryPanel() {
  const panel = document.createElement("section");
  panel.id = "laundryAdminPanel";
  panel.className = "laundry-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">LIVE SERVICE COUNTER</p>
      <h2>Laundry control</h2>
      <p>Inspect and update the live laundry ready token stored in Supabase, compare with the public Firestore board, and set an optional Laundry page notice.</p>
    </div>
    <div class="laundry-admin-grid">
      <div class="laundry-admin-live-card">
        <span class="pulse-kicker">SUPABASE READY TOKEN</span>
        <strong id="adminLaundryToken">—</strong>
        <small id="adminLaundryUpdated">Loading...</small>
        <small id="adminLaundryFirebase" style="margin-top:8px">Public board: checking...</small>
      </div>
      <form id="laundryAdminForm" class="laundry-admin-controls-card">
        <div>
          <span class="pulse-kicker">QUICK ADJUST</span>
          <div class="laundry-quick-steps" style="margin-top:8px">
            <button type="button" class="laundry-step-btn" data-token-delta="-5">-5</button>
            <button type="button" class="laundry-step-btn" data-token-delta="-1">-1</button>
            <button type="button" class="laundry-step-btn" data-token-delta="1">+1</button>
            <button type="button" class="laundry-step-btn" data-token-delta="5">+5</button>
            <button type="button" class="laundry-step-btn" id="adminLaundryReset">Reset 0</button>
          </div>
        </div>
        <label>Ready token number
          <input id="adminLaundryInput" type="number" min="0" step="1" required>
        </label>
        <label>Optional Laundry page notice
          <input id="adminLaundryNotice" type="text" maxlength="200" placeholder="e.g. Counter closed 2–3 PM for lunch">
        </label>
        <div class="settings-admin-actions" style="margin-top:4px">
          <button type="submit" id="adminLaundrySave" class="admin-primary-btn">Update laundry board</button>
          <p id="adminLaundryMessage" class="settings-admin-message" role="status"></p>
        </div>
      </form>
    </div>
  `;
  byId("analyticsPanel").append(panel);

  panel.querySelectorAll("[data-token-delta]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = byId("adminLaundryInput");
      const next = Math.max(0, (Number(input.value) || 0) + Number(btn.dataset.tokenDelta));
      input.value = String(next);
    });
  });

  byId("adminLaundryReset").addEventListener("click", () => {
    byId("adminLaundryInput").value = "0";
  });

  byId("laundryAdminForm").addEventListener("submit", saveLaundryAdmin);
  return panel;
}

async function loadLaundryAdmin() {
  const message = byId("adminLaundryMessage");
  const [{ data, error }, noticeResult] = await Promise.all([
    supabase.from("laundry_status").select("ready_token, updated_at").eq("id", 1).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", "laundry_notice").maybeSingle(),
  ]);

  if (error) {
    message.textContent = `Could not load laundry status: ${error.message}`;
  } else if (data) {
    byId("adminLaundryToken").textContent = String(data.ready_token).padStart(3, "0");
    byId("adminLaundryInput").value = String(data.ready_token);
    byId("adminLaundryUpdated").textContent = `Updated ${new Date(data.updated_at).toLocaleString()}`;
  }

  if (!noticeResult.error && noticeResult.data) {
    byId("adminLaundryNotice").value = noticeResult.data.value || "";
  }

  try {
    const res = await fetch(
      EXTERNAL_URLS.firestoreLaundryStatus,
    );
    if (res.ok) {
      const doc = await res.json();
      const val = doc?.fields?.readyThrough?.integerValue ?? doc?.fields?.readyThrough?.doubleValue;
      byId("adminLaundryFirebase").textContent =
        val !== undefined ? `Live public board: #${String(val).padStart(3, "0")}` : "Live public board: active";
    }
  } catch {
    byId("adminLaundryFirebase").textContent = "Live public board: unreachable";
  }
}

async function saveLaundryAdmin(event) {
  event.preventDefault();
  const btn = byId("adminLaundrySave");
  const msg = byId("adminLaundryMessage");
  const nextToken = Number(byId("adminLaundryInput").value);
  const notice = byId("adminLaundryNotice").value.trim();

  if (!Number.isInteger(nextToken) || nextToken < 0) {
    msg.textContent = "Enter a valid non-negative integer token.";
    return;
  }

  btn.disabled = true;
  msg.textContent = "Saving...";
  const [{ error: tokenError }, noticeError] = await Promise.all([
    supabase.from("laundry_status").update({ ready_token: nextToken }).eq("id", 1),
    saveSiteSettingsPairs([{ key: "laundry_notice", value: notice }]),
  ]);
  btn.disabled = false;
  if (!tokenError) void sendPushEvent(supabase, { action: "laundry" });

  if (tokenError) {
    msg.textContent = `Could not update token: ${tokenError.message}. Run supabase-migration-admin-controls.sql if admin role lacks update permission.`;
    return;
  }
  if (noticeError) {
    msg.textContent = `Token updated, but notice failed: ${noticeError.message}`;
    return;
  }

  byId("adminLaundryToken").textContent = String(nextToken).padStart(3, "0");
  byId("adminLaundryUpdated").textContent = `Updated ${new Date().toLocaleTimeString()}`;
  msg.textContent = "Laundry token and notice saved.";
  void loadPulseSummary();
}

// --- Mess Menu & Timings ---

let activeMessMealFilter = "all";

function createMessPanel() {
  const panel = document.createElement("section");
  panel.id = "messAdminPanel";
  panel.className = "mess-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">MESS MANAGEMENT</p>
      <h2>Mess menu &amp; timings</h2>
      <p>Update meal times, shared items, and the 7-day menu. Filter by meal below or reset to the built-in default menu.</p>
    </div>
    <div id="messMealTabs" class="mess-meal-tabs" role="tablist" aria-label="Filter mess meals"></div>
    <form id="messSettingsForm">
      <div id="messMealEditors"><p>Choose Mess to load the current menu.</p></div>
      <div class="mess-admin-actions">
        <button type="submit" class="admin-primary-btn">Save mess menu and times</button>
        <button type="button" id="resetMessDefault" class="admin-secondary-btn">Load built-in default menu</button>
        <p id="messSettingsMessage" role="status"></p>
      </div>
    </form>
  `;
  byId("analyticsPanel").append(panel);
  byId("messSettingsForm").addEventListener("submit", saveMessSettings);
  byId("resetMessDefault").addEventListener("click", async () => {
    const msg = byId("messSettingsMessage");
    try {
      const defaults = await loadDefaultMessSettings();
      renderMessSettings(defaults);
      msg.textContent = "Loaded built-in menu defaults. Click Save to publish.";
    } catch (error) {
      msg.textContent = error.message;
    }
  });
  return panel;
}

async function loadDefaultMessSettings() {
  return structuredClone(DEFAULT_MESS_MENU);
}

function applyMessMealFilter() {
  const editors = document.querySelectorAll("#messMealEditors .mess-meal-editor");
  editors.forEach((editor) => {
    editor.hidden = activeMessMealFilter !== "all" && editor.dataset.mealName !== activeMessMealFilter;
  });
  document.querySelectorAll("#messMealTabs .mess-meal-tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.mealFilter === activeMessMealFilter);
  });
}

function renderMessSettings(data) {
  const tabsRoot = byId("messMealTabs");
  if (tabsRoot) {
    const filters = ["all", ...data.meals.map((meal) => meal.name)];
    tabsRoot.innerHTML = filters
      .map(
        (name) =>
          `<button type="button" class="mess-meal-tab${name === activeMessMealFilter ? " is-active" : ""}" data-meal-filter="${escapeHtml(name)}">${name === "all" ? "All meals" : escapeHtml(name)}</button>`,
      )
      .join("");
    tabsRoot.querySelectorAll(".mess-meal-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        activeMessMealFilter = tab.dataset.mealFilter;
        applyMessMealFilter();
      });
    });
  }

  byId("messMealEditors").innerHTML = data.meals
    .map((meal, index) => {
      const timeFields = ["weekday", "weekend"]
        .map((period) => {
          const timing = data.timings[period].find((item) => item.name === meal.name);
          const periodName = period === "weekday" ? "Weekday" : "Weekend";
          return `<label>${periodName} start<input type="time" data-period="${period}" data-boundary="start" value="${escapeHtml(timing.start)}" required></label><label>${periodName} end<input type="time" data-period="${period}" data-boundary="end" value="${escapeHtml(timing.end)}" required></label>`;
        })
        .join("");
      const dailyItems = meal.dailyItems
        .map(
          (item, dayIndex) =>
            `<label>${MESS_DAYS[dayIndex]} menu items<textarea data-day-index="${dayIndex}" rows="2">${escapeHtml(item)}</textarea></label>`,
        )
        .join("");
      return `<details class="admin-collapsible mess-meal-editor" data-meal-name="${escapeHtml(meal.name)}"><summary>${escapeHtml(meal.name)} editor</summary><h4>Meal times</h4><div class="mess-time-fields">${timeFields}</div><label>Shared / daily staple items<textarea data-field="shared" rows="2">${escapeHtml(meal.shared)}</textarea></label><h4>Daily menu</h4><div class="mess-daily-fields">${dailyItems}</div></details>`;
    })
    .join("");
  applyMessMealFilter();
}

async function loadMessSettings() {
  const panel = byId("messAdminPanel");
  const message = byId("messSettingsMessage");
  if (!panel || panel.dataset.loaded === "true") return;
  message.textContent = "Loading current mess menu...";
  let result;
  try {
    result = await supabase.from(TABLES.siteSettings).select("value").eq("key", "mess_menu_data").maybeSingle();
  } catch (error) {
    message.textContent = "Mess settings could not be loaded. Check your connection and try again.";
    console.error("Mess settings could not be loaded.", error);
    return;
  }
  if (result.error) {
    message.textContent = `Mess settings could not be loaded: ${result.error.message}`;
    return;
  }
  if (!result.data) {
    message.textContent = "Mess settings are not initialized. Run supabase-migration-mess-menu.sql first.";
    return;
  }
  try {
    const data = result.data.value ? JSON.parse(result.data.value) : await loadDefaultMessSettings();
    if (!isValidMessMenuData(data)) throw new Error("The saved mess menu has an invalid format.");
    renderMessSettings(data);
    panel.dataset.loaded = "true";
    message.textContent = result.data.value ? "Saved menu loaded." : "Current menu loaded. Save your changes to publish them.";
  } catch (error) {
    message.textContent = `Mess settings could not be prepared: ${error.message}`;
  }
}

async function saveMessSettings(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const message = byId("messSettingsMessage");
  const editors = [...form.querySelectorAll(".mess-meal-editor")];
  const data = {
    meals: editors.map((editor) => ({
      name: editor.dataset.mealName,
      shared: editor.querySelector('[data-field="shared"]').value.trim(),
      dailyItems: [...editor.querySelectorAll("[data-day-index]")].map((input) => input.value.trim()),
    })),
    timings: Object.fromEntries(
      ["weekday", "weekend"].map((period) => [
        period,
        editors.map((editor) => ({
          name: editor.dataset.mealName,
          start: editor.querySelector(`[data-period="${period}"][data-boundary="start"]`).value,
          end: editor.querySelector(`[data-period="${period}"][data-boundary="end"]`).value,
        })),
      ]),
    ),
  };
  if (!isValidMessMenuData(data)) {
    message.textContent = "Enter valid start and end times for every meal. End times must be later than start times.";
    return;
  }
  button.disabled = true;
  message.textContent = "Saving mess menu...";
  const error = await saveSiteSettingsPairs([{ key: "mess_menu_data", value: JSON.stringify(data) }]);
  button.disabled = false;
  if (error) {
    message.textContent = `Mess menu could not be saved: ${error.message}`;
    return;
  }
  byId("messAdminPanel").dataset.loaded = "true";
  message.textContent = "Mess menu and times saved.";
}

// --- Bus Schedule ---

function createBusPanel() {
  const panel = document.createElement("section");
  panel.id = "busAdminPanel";
  panel.className = "mess-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">BUS MANAGEMENT</p>
      <h2>Bus timings</h2>
      <p>One departure per line: <code>06:00 LNMIIT &gt; Raja Park</code>. Weekday lines run Monday to Friday and weekend lines Saturday to Sunday unless you add days, e.g. <code>07:00 LNMIIT &gt; Ajmeri Gate (Mon)</code>.</p>
    </div>
    <form id="busSettingsForm" class="bus-admin-form">
      <details class="admin-collapsible"><summary>Bus departures editor</summary>
      <div class="bus-admin-columns">
        <label class="bus-admin-field"><span>Weekday departures <small>Mon–Fri</small></span><textarea id="busWeekdayText" rows="18" spellcheck="false" placeholder="06:00 LNMIIT > Raja Park"></textarea></label>
        <label class="bus-admin-field"><span>Weekend departures <small>Sat–Sun</small></span><textarea id="busWeekendText" rows="18" spellcheck="false" placeholder="07:00 LNMIIT > Ajmeri Gate"></textarea></label>
      </div></details>
      <div class="mess-admin-actions">
        <button type="submit" class="admin-primary-btn">Save bus timings</button>
        <button type="button" id="resetBusDefault" class="admin-secondary-btn">Load built-in default schedule</button>
        <p id="busSettingsMessage" role="status"></p>
      </div>
    </form>
  `;
  byId("analyticsPanel").append(panel);
  byId("busSettingsForm").addEventListener("submit", saveBusSettings);
  byId("resetBusDefault").addEventListener("click", () => {
    renderBusSettings(structuredClone(DEFAULT_BUS_SCHEDULE));
    byId("busSettingsMessage").textContent = "Loaded built-in schedule defaults. Click Save to publish.";
  });
  return panel;
}

function renderBusSettings(schedule) {
  byId("busWeekdayText").value = busScheduleToText(schedule.weekday);
  byId("busWeekendText").value = busScheduleToText(schedule.weekend);
}

async function loadBusSettings() {
  const panel = byId("busAdminPanel");
  const message = byId("busSettingsMessage");
  if (!panel || panel.dataset.loaded === "true") return;
  message.textContent = "Loading current bus schedule...";
  let result;
  try {
    result = await supabase.from(TABLES.siteSettings).select("value").eq("key", "bus_schedule_data").maybeSingle();
  } catch (error) {
    message.textContent = "Bus settings could not be loaded. Check your connection and try again.";
    console.error("Bus settings could not be loaded.", error);
    return;
  }
  if (result.error) {
    message.textContent = `Bus settings could not be loaded: ${result.error.message}`;
    return;
  }
  try {
    const data = result.data?.value ? JSON.parse(result.data.value) : structuredClone(DEFAULT_BUS_SCHEDULE);
    if (!isValidBusSchedule(data)) throw new Error("The saved bus schedule has an invalid format.");
    renderBusSettings(data);
    panel.dataset.loaded = "true";
    message.textContent = result.data?.value
      ? "Saved schedule loaded."
      : "Built-in schedule loaded. Save your changes to publish them (run supabase-migration-bus-schedule.sql first if saving fails).";
  } catch (error) {
    message.textContent = `Bus settings could not be prepared: ${error.message}`;
  }
}

async function saveBusSettings(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const message = byId("busSettingsMessage");
  let data;
  try {
    data = {
      weekday: parseBusScheduleText(byId("busWeekdayText").value, [1, 2, 3, 4, 5]),
      weekend: parseBusScheduleText(byId("busWeekendText").value, [0, 6]),
    };
  } catch (error) {
    message.textContent = error.message;
    return;
  }
  if (!isValidBusSchedule(data)) {
    message.textContent = "Check the schedule format and try again.";
    return;
  }
  button.disabled = true;
  message.textContent = "Saving bus timings...";
  const error = await saveSiteSettingsPairs([{ key: "bus_schedule_data", value: JSON.stringify(data) }]);
  button.disabled = false;
  if (error) {
    message.textContent = `Bus timings could not be saved: ${error.message}. Run supabase-migration-bus-schedule.sql in Supabase first.`;
    return;
  }
  byId("busAdminPanel").dataset.loaded = "true";
  message.textContent = "Bus timings saved.";
}

// --- Campus Opinions / Surveys ---

function questionEditor(number) {
  const question = document.createElement("fieldset");
  question.className = "survey-question-editor";
  question.innerHTML = `<div class="survey-question-editor-header"><strong>Question ${number}</strong><button type="button" class="remove-survey-question admin-secondary-btn">Remove</button></div><label>Question<input class="survey-question-prompt" type="text" maxlength="500" required></label><label>Answer type<select class="survey-question-type"><option value="mcq">Multiple choice</option><option value="written">Written answer</option></select></label><div class="survey-options"><input type="text" maxlength="200" placeholder="Option 1" required><input type="text" maxlength="200" placeholder="Option 2" required><input type="text" maxlength="200" placeholder="Option 3"><input type="text" maxlength="200" placeholder="Option 4"></div>`;
  question.querySelector(".survey-question-type").addEventListener("change", (event) => {
    const options = question.querySelector(".survey-options");
    const isMcq = event.target.value === "mcq";
    options.hidden = !isMcq;
    options.querySelectorAll("input").forEach((input, index) => {
      input.required = isMcq && index < 2;
    });
  });
  question.querySelector(".remove-survey-question").addEventListener("click", () => {
    question.remove();
    renumberQuestions();
  });
  return question;
}

function renumberQuestions() {
  document.querySelectorAll(".survey-question-editor").forEach((question, index) => {
    question.querySelector("strong").textContent = `Question ${index + 1}`;
  });
}

function createSurveyPanel() {
  if (byId("surveyAdminPanel")) return byId("surveyAdminPanel");
  const panel = document.createElement("section");
  panel.id = "surveyAdminPanel";
  panel.className = "survey-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">FEEDBACK MANAGEMENT</p>
      <h2>Campus opinions</h2>
      <p>Create questionnaires, toggle open/closed state, export responses, and review answers.</p>
    </div>
    <div class="survey-admin-layout">
      <section class="survey-builder">
        <div class="survey-panel-heading">
          <div><h3>Create an opinion</h3><p>Build a questionnaire with multiple-choice or written questions.</p></div>
        </div>
        <form id="surveyEditor">
          <div class="survey-basic-fields">
            <label>Title<input id="surveyTitle" type="text" maxlength="140" required></label>
            <label>Survey password (optional)<input id="surveyPassword" type="password" maxlength="200" autocomplete="new-password" placeholder="Leave blank for public access"></label>
            <label style="grid-column:1 / -1">Description<textarea id="surveyDescription" maxlength="1000"></textarea></label>
            <label class="survey-toggle-card">
              <input id="surveyCollectName" class="toggle-input" type="checkbox">
              <button class="toggle-button" type="button" data-toggle-for="surveyCollectName">Collect names</button>
              <span><strong>Identify respondents</strong><small>Leave off to keep answers anonymous.</small></span>
            </label>
          </div>
          <section class="survey-question-section">
            <div class="survey-panel-heading">
              <div><h4>Questions</h4><p>Add at least one question.</p></div>
              <button class="survey-admin-action admin-secondary-btn" id="addSurveyQuestion" type="button">+ Add question</button>
            </div>
            <div id="surveyQuestionEditors"></div>
          </section>
          <div class="survey-publish-actions">
            <button class="survey-publish admin-primary-btn" type="submit">Publish opinion</button>
            <p class="survey-admin-message" role="status"></p>
          </div>
        </form>
      </section>
      <section class="survey-results">
        <div class="survey-panel-heading">
          <div><h3>Responses</h3><p>Choose an opinion to view results, edit details, or export CSV.</p></div>
        </div>
        <div id="surveyResults"><p>Loading results...</p></div>
      </section>
    </div>
  `;
  byId("analyticsPanel").append(panel);
  bindToggleButtons(panel);
  const editors = panel.querySelector("#surveyQuestionEditors");
  editors.append(questionEditor(1));
  panel.querySelector("#addSurveyQuestion").addEventListener("click", () => editors.append(questionEditor(editors.children.length + 1)));
  panel.querySelector("#surveyEditor").addEventListener("submit", publishSurvey);
  wireSurveyModal();
  return panel;
}

async function publishSurvey(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.querySelector(".survey-admin-message");
  const button = event.submitter || form.querySelector(".survey-publish");
  if (button.disabled) return;
  const questionNodes = [...form.querySelectorAll(".survey-question-editor")];
  const questions = questionNodes.map((node, index) => {
    const type = node.querySelector(".survey-question-type").value;
    const options =
      type === "mcq"
        ? [...node.querySelectorAll(".survey-options input")].map((input) => input.value.trim()).filter(Boolean)
        : [];
    return {
      position: index + 1,
      prompt: node.querySelector(".survey-question-prompt").value.trim(),
      question_type: type,
      options,
    };
  });
  if (!questions.length || questions.some((q) => !q.prompt || (q.question_type === "mcq" && q.options.length < 2))) {
    message.textContent = "Every question needs a prompt, and multiple-choice questions need at least two options.";
    return;
  }
  button.disabled = true;
  message.textContent = "Publishing...";
  message.classList.remove("is-error");
  try {
    const { data: surveyId, error } = await withRequestTimeout(
      supabase.rpc("publish_survey", {
        p_title: byId("surveyTitle").value.trim(),
        p_description: byId("surveyDescription").value.trim(),
        p_collect_name: byId("surveyCollectName").checked,
        p_password: byId("surveyPassword").value,
        p_questions: questions,
      }),
    );
    if (error) throw error;
    form.reset();
    syncToggleButtons(form);
    form.querySelector("#surveyQuestionEditors").replaceChildren(questionEditor(1));
    message.textContent = "Opinion published.";
    selectedAdminSurveyId = surveyId;
    surveyResultsLoaded = true;
    void loadSurveyResults(true);
  } catch (error) {
    console.error("Survey publication failed.", error);
    message.classList.add("is-error");
    message.textContent =
      error?.code === "PGRST202"
        ? "The Opinions database migration has not been run yet."
        : error?.message || "The opinion could not be published.";
  } finally {
    button.disabled = false;
  }
}

async function loadSurveyResults(refresh = false) {
  const target = byId("surveyResults");
  if (!target) return;
  let surveys = adminSurveys;
  let error = null;
  if (refresh || !surveys.length) {
    ({ data: surveys, error } = await supabase
      .from("surveys")
      .select("id,title,description,collect_name,is_published,created_at")
      .order("created_at", { ascending: false }));
  }
  if (error || !surveys?.length) {
    target.innerHTML = "<p>No opinions have been published yet.</p>";
    return;
  }
  adminSurveys = surveys;
  if (!selectedAdminSurveyId || !surveys.some((item) => item.id === selectedAdminSurveyId)) {
    selectedAdminSurveyId = surveys[0].id;
  }
  const survey = surveys.find((item) => item.id === selectedAdminSurveyId);
  const [{ data: questions }, { data: responses }] = await Promise.all([
    supabase.from("survey_questions").select("id,prompt,question_type,options,position").eq("survey_id", survey.id).order("position"),
    supabase.from("survey_responses").select("id,respondent_name,submitted_at").eq("survey_id", survey.id),
  ]);
  const responseIds = (responses ?? []).map((response) => response.id);
  const { data: answers } = responseIds.length
    ? await supabase.from("survey_answers").select("response_id,question_id,answer_text").in("response_id", responseIds)
    : { data: [] };

  currentSurveyDetails = { survey, questions: questions ?? [], responses: responses ?? [], answers: answers ?? [] };
  const responseById = new Map((responses ?? []).map((response) => [response.id, response]));

  target.innerHTML = `<p><strong>${escapeHtml(survey.title)}</strong> · ${responses?.length ?? 0} response${responses?.length === 1 ? "" : "s"} · ${survey.is_published ? "Open" : "Closed"}</p>${(questions ?? [])
    .map((question) => {
      const questionAnswers = (answers ?? []).filter((answer) => answer.question_id === question.id);
      if (question.question_type === "mcq") {
        const counts = new Map(question.options.map((option) => [option, 0]));
        questionAnswers.forEach((answer) => counts.set(answer.answer_text, (counts.get(answer.answer_text) ?? 0) + 1));
        const max = Math.max(1, ...counts.values());
        return `<article class="survey-result-card"><h3>${escapeHtml(question.prompt)}</h3>${[...counts]
          .map(
            ([option, count]) =>
              `<div class="survey-bar-row"><span>${escapeHtml(option)}</span><div class="survey-bar"><i style="width:${Math.round((count / max) * 100)}%"></i></div><strong>${count}</strong></div>`,
          )
          .join("")}</article>`;
      }
      return `<article class="survey-result-card"><h3>${escapeHtml(question.prompt)}</h3>${
        questionAnswers.length
          ? questionAnswers
              .map(
                (answer) =>
                  `<p class="survey-written-answer">${survey.collect_name ? `<small>${escapeHtml(responseById.get(answer.response_id)?.respondent_name || "Unnamed")}</small>` : ""}${escapeHtml(answer.answer_text)}</p>`,
              )
              .join("")
          : "<p>No written responses yet.</p>"
      }</article>`;
    })
    .join("")}`;

  target.insertAdjacentHTML(
    "afterbegin",
    `<label class="survey-result-picker">View or manage opinion<select id="surveyResultPicker">${surveys
      .map((item) => `<option value="${item.id}"${item.id === survey.id ? " selected" : ""}>${escapeHtml(item.title)} (${item.is_published ? "open" : "closed"})</option>`)
      .join("")}</select></label><div class="survey-result-actions"><button type="button" id="editSurvey" class="admin-secondary-btn">Edit details</button><button type="button" id="exportSurveyCsv" class="admin-secondary-btn">Export CSV</button><button type="button" id="deleteSurvey" class="admin-secondary-btn">Delete</button></div>`,
  );
  byId("surveyResultPicker").addEventListener("change", (event) => {
    selectedAdminSurveyId = event.target.value;
    void loadSurveyResults();
  });
  byId("editSurvey").addEventListener("click", openSurveyModal);
  byId("exportSurveyCsv").addEventListener("click", exportSelectedSurveyCsv);
  byId("deleteSurvey").addEventListener("click", deleteSelectedSurvey);
}

function exportSelectedSurveyCsv() {
  const { survey, questions, responses, answers } = currentSurveyDetails;
  if (!survey || !responses.length) return;
  const answerMap = new Map(answers.map((a) => [`${a.response_id}:${a.question_id}`, a.answer_text]));
  const headers = ["Submitted At", ...(survey.collect_name ? ["Respondent"] : []), ...questions.map((q) => q.prompt)];
  const rows = responses.map((resp) => [
    new Date(resp.submitted_at).toISOString(),
    ...(survey.collect_name ? [resp.respondent_name || "Anonymous"] : []),
    ...questions.map((q) => answerMap.get(`${resp.id}:${q.id}`) || ""),
  ]);
  downloadCsv(`opinion-${survey.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`, headers, rows);
}

function openSurveyModal() {
  const survey = adminSurveys.find((item) => item.id === selectedAdminSurveyId);
  if (!survey) return;
  editingSurveyId = survey.id;
  byId("modalSurveyTitle").value = survey.title || "";
  byId("modalSurveyDescription").value = survey.description || "";
  byId("modalSurveyPassword").value = "";
  byId("modalSurveyPublished").checked = Boolean(survey.is_published);
  byId("modalSurveyCollectName").checked = Boolean(survey.collect_name);
  byId("adminSurveyModalMessage").textContent = "";
  openAdminModal("adminSurveyModal");
}

function closeSurveyModal() {
  editingSurveyId = null;
  closeAdminModal("adminSurveyModal");
}

function wireSurveyModal() {
  byId("adminSurveyModalClose")?.addEventListener("click", closeSurveyModal);
  byId("adminSurveyModalCancel")?.addEventListener("click", closeSurveyModal);
  byId("adminSurveyModalForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!editingSurveyId) return;
    const msg = byId("adminSurveyModalMessage");
    const saveBtn = byId("adminSurveyModalSave");
    const title = byId("modalSurveyTitle").value.trim();
    if (!title) {
      msg.textContent = "Opinion title is required.";
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    msg.textContent = "";

    const { error } = await supabase
      .from("surveys")
      .update({
        title,
        description: byId("modalSurveyDescription").value.trim(),
        is_published: byId("modalSurveyPublished").checked,
        collect_name: byId("modalSurveyCollectName").checked,
      })
      .eq("id", editingSurveyId);

    if (error) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save changes";
      msg.textContent = `Could not update opinion: ${error.message}`;
      return;
    }

    const password = byId("modalSurveyPassword").value;
    const { error: passwordError } = await supabase.rpc("set_survey_password", {
      p_survey_id: editingSurveyId,
      p_password: password,
    });

    saveBtn.disabled = false;
    saveBtn.textContent = "Save changes";
    if (passwordError) {
      msg.textContent = "Details saved, but password update failed.";
      return;
    }

    closeSurveyModal();
    void loadSurveyResults(true);
  });
}

async function deleteSelectedSurvey() {
  const survey = adminSurveys.find((item) => item.id === selectedAdminSurveyId);
  if (!survey || !confirm(`Delete "${survey.title}" and all of its responses? This cannot be undone.`)) return;
  const { error } = await supabase.from("surveys").delete().eq("id", survey.id);
  if (error) {
    alert(`The opinion could not be deleted: ${error.message}`);
    return;
  }
  selectedAdminSurveyId = null;
  void loadSurveyResults(true);
}

// --- Pages, Visibility & Service Notices ---

function createPrivateMessagesAdminPanel() {
  if (byId("privateMessagesAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "privateMessagesAdminPanel";
  panel.className = "private-messages-admin is-admin-section-hidden";
  panel.innerHTML = `<div class="admin-panel-heading"><p class="section-kicker">PRIVATE MESSAGES</p><h2>Message controls</h2><p>Enable or disable direct messages, review recent messages, and remove messages that break the rules.</p></div><div class="private-messages-admin-controls"><div><strong id="privateMessagesState">Loading…</strong><small>Changes apply immediately.</small></div><button type="button" class="admin-secondary-btn" id="privateMessagesToggle">Loading…</button><button type="button" class="admin-danger-btn" id="privateMessagesClear">Clear all messages</button><button type="button" class="admin-secondary-btn" id="privateMessagesRefresh">Refresh</button></div><p id="privateMessagesAdminMessage" class="settings-admin-message" role="status"></p><details class="admin-collapsible"><summary>Private messages list</summary><div class="private-messages-admin-list" id="privateMessagesAdminList"></div></details>`;
  byId("analyticsPanel").append(panel);
  byId("privateMessagesToggle").addEventListener("click", togglePrivateMessages);
  byId("privateMessagesClear").addEventListener("click", clearPrivateMessages);
  byId("privateMessagesRefresh").addEventListener("click", () => void loadPrivateMessagesAdmin());
}

async function loadPrivateMessagesAdmin() {
  const state = byId("privateMessagesState");
  const toggle = byId("privateMessagesToggle");
  const message = byId("privateMessagesAdminMessage");
  const [setting, result] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value").eq("key", "private_messages_enabled").maybeSingle(),
    supabase.rpc("admin_list_direct_messages"),
  ]);
  if (setting.error || !setting.data) { state.textContent = "Controls unavailable"; message.textContent = "Run supabase-migration-private-messages.sql in Supabase first."; toggle.disabled = true; return; }
  const enabled = setting.data.value === "true";
  state.textContent = enabled ? "Private messages are enabled" : "Private messages are disabled";
  toggle.textContent = enabled ? "Disable messaging" : "Enable messaging";
  toggle.dataset.enabled = String(enabled); toggle.disabled = false;
  if (result.error) { message.textContent = `Recent messages could not be loaded: ${result.error.message}`; return; }
  const rows = result.data ?? [];
  message.textContent = `${rows.length} recent messages shown (up to 200).`;
  byId("privateMessagesAdminList").replaceChildren(...rows.map((item) => {
    const row = document.createElement("article"); row.className = "private-messages-admin-row";
    const copy = document.createElement("div"); const meta = document.createElement("small"); meta.textContent = `${item.sender_name} · ${new Date(item.created_at).toLocaleString()}`;
    const body = document.createElement("p"); body.textContent = item.body; copy.append(meta, body);
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "admin-secondary-btn"; remove.textContent = "Delete";
    remove.addEventListener("click", async () => { remove.disabled = true; const { error } = await supabase.from("direct_messages").delete().eq("id", item.id); if (error) { message.textContent = `Could not delete message: ${error.message}`; remove.disabled = false; return; } void loadPrivateMessagesAdmin(); });
    row.append(copy, remove); return row;
  }));
}

async function togglePrivateMessages() {
  const button = byId("privateMessagesToggle"); const enabled = button.dataset.enabled !== "true";
  button.disabled = true;
  const { error } = await supabase.from(TABLES.siteSettings).update({ value: String(enabled) }).eq("key", "private_messages_enabled");
  button.disabled = false;
  byId("privateMessagesAdminMessage").textContent = error ? `Setting could not be saved: ${error.message}` : `Private messages ${enabled ? "enabled" : "disabled"}.`;
  if (!error) void loadPrivateMessagesAdmin();
}

async function clearPrivateMessages() {
  if (!confirm("Delete every direct message? This cannot be undone.")) return;
  const button = byId("privateMessagesClear"); button.disabled = true;
  const { data, error } = await supabase.rpc("admin_clear_direct_messages");
  button.disabled = false;
  byId("privateMessagesAdminMessage").textContent = error ? `Messages could not be cleared: ${error.message}` : `Deleted ${data} messages.`;
  if (!error) void loadPrivateMessagesAdmin();
}

function createDatesAdminPanel() {
  if (byId("datesAdminPanel")) return byId("datesAdminPanel");
  const panel = document.createElement("section");
  panel.id = "datesAdminPanel";
  panel.className = "is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">ACADEMIC CALENDAR</p>
      <h2>Holidays &amp; dates</h2>
      <p>Manage the shared dates shown in Academics and the Dates planner. Add the next year's holiday list here; both pages update from this data.</p>
    </div>
    <form id="academicDateForm" class="page-notices-card">
      <input id="academicDateId" type="hidden">
      <div class="settings-group-heading"><h3 id="academicDateFormTitle">Add a date</h3><p>Use a single date or a date range for breaks, exams, and other events.</p></div>
      <div class="page-notices-grid">
        <label>Title<input id="academicDateTitle" maxlength="120" required placeholder="e.g. Republic Day"></label>
        <label>Type<select id="academicDateType"><option value="holiday">Holiday</option><option value="break">Break / vacation</option><option value="exam">Exam</option><option value="registration">Registration</option><option value="academic">Academic date</option><option value="other">Other</option></select></label>
        <label>Start date<input id="academicDateStart" type="date" required></label>
        <label>End date (optional)<input id="academicDateEnd" type="date"></label>
        <label>Details<input id="academicDateDetails" maxlength="500" placeholder="e.g. Subject to appearance of moon"></label>
        <label>Source link<input id="academicDateSource" type="url" maxlength="500" placeholder="https://... (optional)"></label>
      </div>
      <div class="settings-admin-actions"><button type="submit" class="admin-primary-btn" id="saveAcademicDate">Save date</button><button type="button" class="admin-secondary-btn" id="cancelAcademicDateEdit" hidden>Cancel edit</button><p id="academicDateMessage" class="settings-admin-message" role="status"></p></div>
    </form>
    <details class="admin-collapsible"><summary>Published dates</summary>
    <div class="admin-data-actions"><button type="button" id="refreshAcademicDates">Refresh list</button></div>
    <div class="data-monitor-table-wrap"><table class="data-monitor-table"><thead><tr><th>Date</th><th>Type</th><th>Title</th><th>Details</th><th>Actions</th></tr></thead><tbody id="academicDateRows"><tr><td colspan="5">Loading dates…</td></tr></tbody></table></div></details>
  `;
  byId("analyticsPanel").append(panel);
  byId("academicDateForm").addEventListener("submit", saveAcademicDate);
  byId("cancelAcademicDateEdit").addEventListener("click", resetAcademicDateForm);
  byId("refreshAcademicDates").addEventListener("click", () => void loadAcademicDatesAdmin());
  byId("academicDateRows").addEventListener("click", handleAcademicDateAction);
  return panel;
}

function resetAcademicDateForm() {
  byId("academicDateForm").reset();
  byId("academicDateId").value = "";
  byId("academicDateFormTitle").textContent = "Add a date";
  byId("saveAcademicDate").textContent = "Save date";
  byId("cancelAcademicDateEdit").hidden = true;
  byId("academicDateMessage").textContent = "";
}

async function saveAcademicDate(event) {
  event.preventDefault();
  const start = byId("academicDateStart").value;
  const end = byId("academicDateEnd").value || null;
  const message = byId("academicDateMessage");
  if (end && end < start) {
    message.textContent = "The end date must be on or after the start date.";
    return;
  }
  const payload = {
    title: byId("academicDateTitle").value.trim(),
    date_type: byId("academicDateType").value,
    starts_on: start,
    ends_on: end,
    details: byId("academicDateDetails").value.trim() || null,
    source_url: byId("academicDateSource").value.trim() || null,
  };
  if (payload.source_url && !/^https?:\/\//i.test(payload.source_url)) {
    message.textContent = "Source links must start with https:// or http://.";
    return;
  }
  const id = byId("academicDateId").value;
  if (id) payload.id = id;
  byId("saveAcademicDate").disabled = true;
  message.textContent = "Saving…";
  const { error } = await supabase.from("academic_dates").upsert(payload).select("id").single();
  byId("saveAcademicDate").disabled = false;
  if (error) {
    message.textContent = `Could not save date: ${error.message}`;
    return;
  }
  resetAcademicDateForm();
  message.textContent = "Date saved. Academics and the Dates planner now use the updated list.";
  await loadAcademicDatesAdmin();
}

async function loadAcademicDatesAdmin() {
  const tbody = byId("academicDateRows");
  if (!tbody) return;
  const { data, error } = await supabase.from("academic_dates")
    .select("id, title, starts_on, ends_on, date_type, details, source_url")
    .order("starts_on").order("title");
  if (error) {
    tbody.innerHTML = `<tr><td colspan="5">Could not load dates: ${escapeHtml(error.message)}</td></tr>`;
    return;
  }
  if (!data?.length) {
    tbody.innerHTML = '<tr><td colspan="5">No academic dates yet.</td></tr>';
    return;
  }
  const dateLabel = (date) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${date}T12:00:00+05:30`));
  tbody.innerHTML = data.map((row) => `<tr><td>${dateLabel(row.starts_on)}${row.ends_on && row.ends_on !== row.starts_on ? ` – ${dateLabel(row.ends_on)}` : ""}</td><td>${escapeHtml(row.date_type)}</td><td>${escapeHtml(row.title)}${row.source_url ? `<small><a href="${escapeHtml(row.source_url)}" target="_blank" rel="noopener noreferrer">Source</a></small>` : ""}</td><td>${escapeHtml(row.details || "—")}</td><td><button type="button" data-date-action="edit" data-date-id="${escapeHtml(row.id)}">Edit</button> <button type="button" data-date-action="delete" data-date-id="${escapeHtml(row.id)}">Delete</button></td></tr>`).join("");
}

async function handleAcademicDateAction(event) {
  const button = event.target.closest("[data-date-action]");
  if (!button) return;
  const rowId = button.dataset.dateId;
  if (button.dataset.dateAction === "delete") {
    if (!window.confirm("Delete this academic date?")) return;
    const { error } = await supabase.from("academic_dates").delete().eq("id", rowId);
    if (error) {
      byId("academicDateMessage").textContent = `Could not delete date: ${error.message}`;
      return;
    }
    await loadAcademicDatesAdmin();
    return;
  }
  const { data, error } = await supabase.from("academic_dates").select("*").eq("id", rowId).single();
  if (error) {
    byId("academicDateMessage").textContent = `Could not load date: ${error.message}`;
    return;
  }
  byId("academicDateId").value = data.id;
  byId("academicDateTitle").value = data.title;
  byId("academicDateType").value = data.date_type;
  byId("academicDateStart").value = data.starts_on;
  byId("academicDateEnd").value = data.ends_on || "";
  byId("academicDateDetails").value = data.details || "";
  byId("academicDateSource").value = data.source_url || "";
  byId("academicDateFormTitle").textContent = "Edit date";
  byId("saveAcademicDate").textContent = "Update date";
  byId("cancelAcademicDateEdit").hidden = false;
  byId("academicDateForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

function createVisibilityPanel() {
  const panel = document.createElement("section");
  panel.id = "sectionVisibilityPanel";
  panel.className = "section-visibility is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">ACCESS &amp; PAGE CONTROLS</p>
      <h2>Pages, visibility &amp; notices</h2>
      <p>Toggle public access for any campus section, require sign-in across the board, control Light/Dark mode availability, and post per-page notices.</p>
    </div>
    <div class="admin-data-actions">
      <button type="button" id="pauseAllSectionsBtn" class="admin-danger-btn">Pause all public sections</button>
      <button type="button" id="showAllSectionsBtn">Make all sections public</button>
    </div>
    <div class="section-visibility-list"></div>
    <p class="section-visibility-message" role="status"></p>
    <form id="pageNoticesForm" class="page-notices-card">
      <div class="settings-group-heading">
        <h3>Per-page service notices</h3>
        <p>Show a short banner on individual pages without affecting the rest of the site. Leave blank to hide.</p>
      </div>
      <div class="page-notices-grid">
        <label>Bus timings notice<input id="busNoticeInput" maxlength="200" placeholder="e.g. Sunday schedule active today"></label>
        <label>Placements notice<input id="placementsNoticeInput" maxlength="200" placeholder="e.g. Batch 2027 tracker updated"></label>
        <label>Eateries notice<input id="eateriesNoticeInput" maxlength="200" placeholder="e.g. Night canteen open till 2 AM"></label>
        <label>Laundry notice<input id="laundryNoticeNoticeInput" maxlength="200" placeholder="e.g. Token pickup until 8 PM"></label>
      </div>
      <div class="settings-admin-actions">
        <button type="submit" class="admin-primary-btn">Save page notices</button>
        <p id="pageNoticesMessage" class="settings-admin-message" role="status"></p>
      </div>
    </form>
  `;
  byId("analyticsPanel").append(panel);

  panel.addEventListener("click", (event) => {
    const button = event.target.closest(".visibility-toggle, .theme-visibility-toggle");
    if (!button) return;
    if (button.classList.contains("theme-visibility-toggle")) void updateThemeAvailability(panel, button);
    else void updateVisibility(panel, button);
  });

  byId("showAllSectionsBtn").addEventListener("click", async () => {
    const msg = panel.querySelector(".section-visibility-message");
    const keys = sections.filter(([k]) => k !== "auth").map(([k]) => k);
    const { error } = await supabase.from("site_section_visibility").update({ is_public: true }).in("section_key", keys);
    if (error) {
      msg.textContent = `Could not update sections: ${error.message}`;
      return;
    }
    await loadVisibility(panel);
    msg.textContent = "All campus sections are now public.";
    void loadPulseSummary();
  });

  byId("pauseAllSectionsBtn").addEventListener("click", async () => {
    if (!window.confirm("Hide every public section from visitors? You can restore them here with Make all sections public.")) return;
    const msg = panel.querySelector(".section-visibility-message");
    const keys = sections.filter(([key]) => key !== "auth").map(([key]) => key);
    const { error } = await supabase.from("site_section_visibility").update({ is_public: false }).in("section_key", keys);
    if (error) {
      msg.textContent = `Could not pause public sections: ${error.message}`;
      return;
    }
    await loadVisibility(panel);
    msg.textContent = "All public sections are paused. Admin access remains available.";
    void loadPulseSummary();
  });

  byId("pageNoticesForm").addEventListener("submit", savePageNotices);
  addSubpageChips(panel, [["pages","Page access"],["notices","Page notices"],["features","Split & Home"]], (page) => {
    panel.querySelector(".admin-data-actions").hidden = page !== "pages";
    panel.querySelector(".section-visibility-list").hidden = page !== "pages";
    panel.querySelector(".section-visibility-message").hidden = page !== "pages";
    byId("pageNoticesForm").hidden = page !== "notices";
    panel.querySelectorAll(".feature-admin").forEach((el) => { el.hidden = page !== "features"; });
    panel.dataset.subpage = page;
  });
  return panel;
}

function createThemeVisibilityRow() {
  const row = document.createElement("div");
  row.className = "section-visibility-row";
  row.innerHTML = `<strong>Light/Dark mode</strong><button type="button" class="visibility-toggle theme-visibility-toggle" data-theme-enabled="true" disabled aria-label="Change Light/Dark mode availability">Loading</button>`;
  return row;
}

function renderVisibility(panel, rows) {
  // Only sections in the SITE_SECTIONS registry are listed; stale DB
  // rows (e.g. removed features) never appear here.
  const knownKeys = new Set(sections.map(([key]) => key));
  const visibility = new Map(
    rows.filter((row) => knownKeys.has(row.section_key)).map((row) => [row.section_key, row.is_public]),
  );
  panel.querySelector(".section-visibility-list").replaceChildren(
    ...sections.map(([key, label]) => {
      const row = document.createElement("div");
      row.className = "section-visibility-row";
      const name = document.createElement("strong");
      name.textContent = label;
      const button = document.createElement("button");
      const isPublic = visibility.get(key) !== false;
      button.type = "button";
      button.className = "visibility-toggle";
      button.dataset.sectionKey = key;
      button.dataset.isPublic = String(isPublic);
      button.textContent = key === "auth" ? (isPublic ? "Optional" : "Required") : isPublic ? "Public" : "Hidden";
      button.setAttribute("aria-pressed", String(isPublic));
      row.append(name, button);
      return row;
    }),
    createThemeVisibilityRow(),
  );
}

async function loadVisibility(panel) {
  const defaults = sections.map(([section_key]) => ({ section_key, is_public: true }));
  const { error: seedError } = await supabase
    .from("site_section_visibility")
    .upsert(defaults, { onConflict: "section_key", ignoreDuplicates: true });
  if (seedError) throw seedError;
  const { data, error } = await supabase.from("site_section_visibility").select("section_key, is_public").order("section_key");
  if (error) throw error;
  renderVisibility(panel, data ?? []);
  const { data: themeSetting, error: themeError } = await supabase.from(TABLES.siteSettings).select("value").eq("key", "theme_enabled").maybeSingle();
  if (themeError) throw themeError;
  const themeButton = panel.querySelector(".theme-visibility-toggle");
  if (themeButton) {
    const enabled = themeSetting?.value !== "false";
    themeButton.dataset.themeEnabled = String(enabled);
    themeButton.textContent = enabled ? "Enabled" : "Disabled";
    themeButton.dataset.isPublic = String(enabled);
    themeButton.disabled = false;
  }
}

async function updateThemeAvailability(panel, button) {
  const enabled = !(button.dataset.themeEnabled === "true");
  const message = panel.querySelector(".section-visibility-message");
  button.disabled = true;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .update({ value: String(enabled) })
    .eq("key", "theme_enabled")
    .select("key,value")
    .maybeSingle();
  button.disabled = false;
  if (error || !data) {
    message.textContent = error
      ? `Could not save theme setting: ${error.message}`
      : "Theme setting is missing. Run site identity migration first.";
    return;
  }
  button.dataset.themeEnabled = String(enabled);
  button.dataset.isPublic = String(enabled);
  button.textContent = enabled ? "Enabled" : "Disabled";
  if (!enabled) {
    document.documentElement.dataset.theme = "light";
    themeToggle.hidden = true;
    try {
      localStorage.setItem("lnmiit-theme", "light");
    } catch {}
  } else {
    themeToggle.hidden = false;
  }
  message.textContent = enabled ? "Light/Dark mode is enabled." : "Light/Dark mode is disabled.";
  void loadPulseSummary();
}

async function updateVisibility(panel, button) {
  const nextValue = button.dataset.isPublic !== "true";
  button.disabled = true;
  const { data, error } = await supabase
    .from("site_section_visibility")
    .update({ is_public: nextValue })
    .eq("section_key", button.dataset.sectionKey)
    .select("section_key, is_public")
    .maybeSingle();
  button.disabled = false;
  if (error || !data) {
    panel.querySelector(".section-visibility-message").textContent = "Could not save that visibility change.";
    return;
  }
  button.dataset.isPublic = String(data.is_public);
  button.textContent =
    button.dataset.sectionKey === "auth"
      ? data.is_public
        ? "Optional"
        : "Required"
      : data.is_public
        ? "Public"
        : "Hidden";
  button.setAttribute("aria-pressed", String(data.is_public));
  void loadPulseSummary();
}

async function loadPageNotices() {
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("key,value")
    .in("key", ["bus_notice", "placements_notice", "eateries_notice", "laundry_notice"]);
  if (error) return;
  const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  byId("busNoticeInput").value = map.bus_notice || "";
  byId("placementsNoticeInput").value = map.placements_notice || "";
  byId("eateriesNoticeInput").value = map.eateries_notice || "";
  byId("laundryNoticeNoticeInput").value = map.laundry_notice || "";
}

async function savePageNotices(event) {
  event.preventDefault();
  const msg = byId("pageNoticesMessage");
  msg.textContent = "Saving...";
  const error = await saveSiteSettingsPairs([
    { key: "bus_notice", value: byId("busNoticeInput").value.trim() },
    { key: "placements_notice", value: byId("placementsNoticeInput").value.trim() },
    { key: "eateries_notice", value: byId("eateriesNoticeInput").value.trim() },
    { key: "laundry_notice", value: byId("laundryNoticeNoticeInput").value.trim() },
  ]);
  msg.textContent = error ? `Could not save notices: ${error.message}` : "Page notices saved.";
}

// --- Section Order ---

function createOrderPanel() {
  const panel = document.createElement("section");
  panel.id = "orderAdminPanel";
  panel.className = "order-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">NAVIGATION &amp; HOME GRID</p>
      <h2>Section order</h2>
      <p>Drag rows or use the arrow buttons to set the order across desktop navigation, the vertical navigation, mobile navigation, and the home page.</p>
    </div>
    <div id="sectionOrderList" class="section-order-list"></div>
    <div class="settings-admin-actions">
      <button id="saveSectionOrder" type="button" class="admin-primary-btn">Save section order</button>
      <button id="resetSectionOrder" type="button" class="admin-secondary-btn">Reset default order</button>
      <p id="sectionOrderMessage" class="settings-admin-message" role="status"></p>
    </div>
  `;
  byId("analyticsPanel").append(panel);
  byId("saveSectionOrder").addEventListener("click", saveOrder);
  byId("resetSectionOrder").addEventListener("click", () => {
    renderOrderItems(orderedSections.map(([path]) => path));
    byId("sectionOrderMessage").textContent = "Default order loaded. Click Save section order to apply.";
  });
  return panel;
}

function renderOrderItems(order) {
  const list = byId("sectionOrderList");
  list.replaceChildren(
    ...order.map((path) => {
      const item = document.createElement("div");
      item.className = "section-order-item";
      item.draggable = true;
      item.dataset.path = path;
      const label = orderedSections.find(([entry]) => entry === path)?.[1] || path;
      item.innerHTML = `<span class="order-grip" aria-hidden="true">☷</span><strong>${escapeHtml(label)}</strong><div class="order-item-controls"><button type="button" class="order-move-btn" data-move="-1" aria-label="Move ${escapeHtml(label)} up">↑</button><button type="button" class="order-move-btn" data-move="1" aria-label="Move ${escapeHtml(label)} down">↓</button></div>`;
      item.addEventListener("dragstart", () => item.classList.add("is-dragging"));
      item.addEventListener("dragend", () => item.classList.remove("is-dragging"));
      item.addEventListener("dragover", (event) => {
        event.preventDefault();
        const dragging = list.querySelector(".is-dragging");
        if (dragging && dragging !== item) list.insertBefore(dragging, item);
      });
      item.querySelectorAll(".order-move-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const dir = Number(btn.dataset.move);
          if (dir < 0 && item.previousElementSibling) list.insertBefore(item, item.previousElementSibling);
          else if (dir > 0 && item.nextElementSibling) list.insertBefore(item.nextElementSibling, item);
        });
      });
      return item;
    }),
  );
}

async function loadOrder() {
  const { data } = await supabase.from(TABLES.siteSettings).select("value").eq("key", "nav_order").maybeSingle();
  const allowedPaths = new Set(orderedSections.map(([path]) => path));
  const saved = [...new Set((data?.value?.split(",") ?? []).map((item) => `/${item.trim().replace(/^\//, "").replace(/\.html$/, "")}`).filter((path) => allowedPaths.has(path)))];
  const order = [...saved, ...orderedSections.map(([path]) => path).filter((path) => !saved.includes(path))];
  updateSiteNavigationOrder(order);
  renderOrderItems(order);
}

async function saveOrder() {
  const value = [...document.querySelectorAll(".section-order-item")].map((item) => item.dataset.path).join(",");
  const error = await saveSiteSettingsPairs([{ key: "nav_order", value }]);
  if (!error) updateSiteNavigationOrder(value.split(","));
  byId("sectionOrderMessage").textContent = error
    ? `Order could not be saved: ${error.message}`
    : "Order saved. Reload public pages to apply.";
}

// --- Settings, Profiles Policy & System Health ---


// Sub-page chips: show one group at a time inside long panels.
function addSubpageChips(panel, items, apply) {
  if (!panel || panel.querySelector(".admin-subpage-chips")) return;
  const chips = document.createElement("div");
  chips.className = "admin-subpage-chips";
  chips.innerHTML = items.map(([id, label], i) => `<button type="button" data-subpage="${id}" class="${i === 0 ? "is-active" : ""}">${label}</button>`).join("");
  panel.querySelector(".admin-panel-heading")?.after(chips);
  chips.addEventListener("click", (event) => {
    const button = event.target.closest("[data-subpage]");
    if (!button) return;
    chips.querySelectorAll("[data-subpage]").forEach((b) => b.classList.toggle("is-active", b === button));
    apply(button.dataset.subpage);
  });
  apply(items[0][0]);
}

function createSettingsPanel() {
  const panel = document.createElement("section");
  panel.id = "settingsAdminPanel";
  panel.className = "settings-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">SITE CONFIGURATION</p>
      <h2>Settings &amp; system health</h2>
      <p>Manage site identity, visitor announcements, profile policies, default theme, and database status.</p>
    </div>
    <form id="siteSettingsForm">
      <section class="settings-group">
        <div class="settings-group-heading"><h3>Site identity</h3><p>Update the name and subtitle shown across TheDayBoard.</p></div>
        <div class="settings-fields">
          <label for="siteNameSetting">Site name<input id="siteNameSetting" name="site_name" maxlength="80" required></label>
          <label for="siteCreditSetting">Credit or subtitle<input id="siteCreditSetting" name="site_credit" maxlength="120"></label>
          <label for="defaultThemeSetting">Default theme for new visitors
            <select id="defaultThemeSetting" name="default_theme">
              <option value="light">Light (Warm Paper)</option>
              <option value="dusk">Dark (Dusk)</option>
            </select>
          </label>
        </div>
      </section>

      <section class="settings-group">
        <div class="settings-group-heading"><h3>Profile personalization rules</h3><p>Control how students create and customize their DayBoard profile.</p></div>
        <div class="settings-fields">
          <label class="settings-toggle-card">
            <input id="profileSetupRequiredSetting" class="toggle-input" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="profileSetupRequiredSetting">Prompt new users</button>
            <span><strong>Guide new Google sign-ins to Profile Studio</strong><small>Automatically sends first-time users without a @username to complete their profile.</small></span>
          </label>
          <label class="settings-toggle-card">
            <input id="avatarUploadsEnabledSetting" class="toggle-input" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="avatarUploadsEnabledSetting">Allow photo uploads</button>
            <span><strong>Custom profile photo uploads</strong><small>When off, users can still use their Google photo or initials.</small></span>
          </label>
        </div>
      </section>

      <section class="settings-group">
        <div class="settings-group-heading"><h3>Private message controls</h3><p>Set chat history, editing, attachment limits, and the message tools available to students. The master private-messages switch remains in the Messages admin section.</p></div>
        <div class="settings-fields">
          <label for="messageRetentionDaysSetting">Message retention (days)<input id="messageRetentionDaysSetting" type="number" min="1" max="3650" step="1" required><small>Older messages are removed by the scheduled retention cleanup.</small></label>
          <label for="messageHistoryPageSizeSetting">Messages loaded per page<input id="messageHistoryPageSizeSetting" type="number" min="10" max="200" step="1" required></label>
          <label for="messageEditWindowSetting">Message edit window (minutes)<input id="messageEditWindowSetting" type="number" min="1" max="1440" step="1" required></label>
          <label for="messageAttachmentMaxMbSetting">Maximum attachment size (MiB)<input id="messageAttachmentMaxMbSetting" type="number" min="0.1" max="1024" step="0.1" required></label>
          <label for="messageAttachmentCountSetting">Maximum attachments per message<input id="messageAttachmentCountSetting" type="number" min="1" max="20" step="1" required></label>
          <label for="messageAttachmentTypesSetting" style="grid-column:1 / -1">Allowed attachment MIME types<input id="messageAttachmentTypesSetting" type="text" maxlength="500" required><small>Comma-separated MIME types, for example image/jpeg, image/png, application/pdf.</small></label>
          <label for="messageAttachmentUrlTtlSetting">Attachment link lifetime (seconds)<input id="messageAttachmentUrlTtlSetting" type="number" min="300" max="604800" step="1" required></label>
          <label class="settings-toggle-card"><input id="messageAttachmentsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageAttachmentsEnabledSetting">Attachments</button><span><strong>Allow message attachments</strong><small>Existing attachments remain viewable when turned off.</small></span></label>
          <label class="settings-toggle-card"><input id="messageRepliesEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageRepliesEnabledSetting">Replies</button><span><strong>Allow replies to messages</strong></span></label>
          <label class="settings-toggle-card"><input id="messageEditingEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageEditingEnabledSetting">Editing</button><span><strong>Allow message editing</strong></span></label>
          <label class="settings-toggle-card"><input id="messageDeletionEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageDeletionEnabledSetting">Message deletion</button><span><strong>Allow senders to delete their messages</strong></span></label>
          <label class="settings-toggle-card"><input id="messageArchiveEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageArchiveEnabledSetting">Archive</button><span><strong>Allow conversation archiving</strong></span></label>
          <label class="settings-toggle-card"><input id="messageMuteEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageMuteEnabledSetting">Mute</button><span><strong>Allow conversation muting</strong></span></label>
          <label class="settings-toggle-card"><input id="messageConversationDeletionEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageConversationDeletionEnabledSetting">Conversation deletion</button><span><strong>Allow people to delete conversations</strong><small>Deletion removes the conversation and messages for both participants.</small></span></label>
          <label class="settings-toggle-card"><input id="messageInboxSearchEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageInboxSearchEnabledSetting">Inbox search</button><span><strong>Allow inbox search and filters</strong></span></label>
        </div>
      </section>


      <section class="settings-group">
        <div class="settings-group-heading"><h3>Site-wide announcement</h3><p>Show a dismissible message banner at the top of public pages.</p></div>
        <div class="settings-fields">
          <label for="announcementTextSetting" style="grid-column:1 / -1">Message<input id="announcementTextSetting" name="announcement_text" maxlength="240" placeholder="Optional message for every visitor"></label>
          <label for="announcementLinkSetting">Link<input id="announcementLinkSetting" name="announcement_link" maxlength="300" placeholder="/surveys or https://..."></label>
          <label for="announcementExpiresSetting">Expires<input id="announcementExpiresSetting" name="announcement_expires" type="datetime-local"><small id="announcementExpiryStatus" class="announcement-expiry-status">Leave blank to keep it live until you turn it off.</small></label>
          <label class="settings-toggle-card">
            <input id="announcementVisibleSetting" class="toggle-input" name="announcement_visible" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="announcementVisibleSetting">Show announcement</button>
            <span><strong>Visible across the site</strong><small>Visitors see this banner at the top of every page.</small></span>
          </label>
          <label class="settings-toggle-card">
            <input id="announcementImportantSetting" class="toggle-input" name="announcement_important" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="announcementImportantSetting">Mark as important</button>
            <span><strong>Important emphasis</strong><small>Highlights the banner with the current blue-gray theme.</small></span>
          </label>
          <div id="announcementPreview" class="announcement-live-preview" hidden></div>
        </div>
      </section>

      <section class="settings-group">
        <div class="settings-group-heading"><h3>Push notifications</h3><p>Control web push for laundry readiness, direct messages, and future notification features. Each person must opt in on their device.</p></div>
        <div class="settings-fields">
          <label class="settings-toggle-card">
            <input id="pushNotificationsEnabledSetting" class="toggle-input" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="pushNotificationsEnabledSetting">Allow push notifications</button>
            <span><strong>Enable push notifications for everyone</strong><small>Turning this off stops new notifications across all devices. Existing subscriptions remain saved.</small></span>
          </label>
        </div>
        <div class="settings-fields" style="margin-top:14px">
          <label for="pushBroadcastTitle">Send an update to subscribed devices<input id="pushBroadcastTitle" maxlength="80" placeholder="Update from TheDayBoard"></label>
          <label for="pushBroadcastUrl">Open this page<input id="pushBroadcastUrl" maxlength="300" value="/"></label>
          <label for="pushBroadcastMessage" style="grid-column:1 / -1">Notification message<input id="pushBroadcastMessage" maxlength="200" placeholder="Write a short update"></label>
          <div class="settings-admin-actions" style="grid-column:1 / -1;margin-top:0"><button type="button" id="sendPushBroadcast" class="admin-secondary-btn">Send push update</button><p id="pushBroadcastStatus" class="settings-admin-message" role="status"></p></div>
        </div>
        <div class="push-subscriber-toolbar">
          <button type="button" id="refreshPushSubscribers" class="admin-secondary-btn">Refresh opted-in people</button>
          <button type="button" id="resetPushSubscribers" class="admin-danger-btn">Reset all push subscriptions</button>
        </div>
        <div class="push-subscribers-heading"><div><h4>Opted-in devices</h4><p id="pushSubscribersStatus" role="status">Load the list to see opted-in people.</p></div><span id="pushSubscribersCount" class="push-subscriber-count">—</span></div>
        <div id="pushSubscribersList" class="push-subscribers-list" aria-live="polite"><p class="push-subscribers-empty">Select refresh to load the list.</p></div>
      </section>

      <div class="settings-admin-actions">
        <button type="submit" class="admin-primary-btn">Save settings</button>
        <button type="button" id="clearAnnouncementBtn" class="admin-secondary-btn">Clear announcement</button>
        <p id="siteSettingsMessage" class="settings-admin-message" role="status"></p>
      </div>
    </form>

    <section class="settings-group" style="margin-top:20px">
      <div class="settings-group-heading">
        <h3>Database &amp; cache diagnostics</h3>
        <p>Verify Supabase tables, RPCs, and Storage buckets powering the site, or clear cached browser settings.</p>
      </div>
      <div class="admin-data-actions">
        <button type="button" id="runHealthCheckBtn">Run health check</button>
        <button type="button" id="clearBrowserCachesBtn">Clear local caches</button>
      </div>
      <div id="healthCheckGrid" class="health-check-grid"></div>
    </section>
  `;
  byId("analyticsPanel").append(panel);
  const settingsGroups = [...panel.querySelectorAll(".settings-group")];
  const settingsPages = [["identity","Site identity"],["profiles","Profiles"],["messages","Message controls"],["announcement","Announcement"],["push","Push"],["health","Health"]];
  settingsGroups.forEach((group, i) => { group.dataset.settingsPage = settingsPages[i]?.[0] || ""; });
  addSubpageChips(panel, settingsPages, (page) => {
    settingsGroups.forEach((group) => { group.hidden = group.dataset.settingsPage !== page; });
    const actions = panel.querySelector(".settings-admin-actions");
    if (actions) actions.hidden = page === "health";
  });
  byId("siteSettingsForm").addEventListener("submit", saveSettings);
  bindToggleButtons(panel);
  byId("sendPushBroadcast")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = byId("pushBroadcastStatus");
    const title = byId("pushBroadcastTitle").value.trim();
    const message = byId("pushBroadcastMessage").value.trim();
    button.disabled = true;
    status.textContent = "Sending...";
    const result = await sendPushEvent(supabase, {
      action: "broadcast",
      title,
      message,
      url: byId("pushBroadcastUrl").value.trim() || "/",
    });
    button.disabled = false;
    if (!result) status.textContent = "Could not send the update. Check the server configuration.";
    else if (result.disabled) status.textContent = "Push notifications are turned off globally.";
    else if (result.error) status.textContent = result.error;
    else status.textContent = `Sent to ${result.sent} subscribed device${result.sent === 1 ? "" : "s"}.`;
  });

  const refreshPushSubscribers = async () => {
    const list = byId("pushSubscribersList");
    const status = byId("pushSubscribersStatus");
    const count = byId("pushSubscribersCount");
    list.innerHTML = "<p class=\"push-subscribers-empty\">Loading opted-in people…</p>";
    const result = await sendPushEvent(supabase, { action: "list-subscriptions" });
    if (!result || result.error) {
      status.textContent = result?.error || "Could not load push subscriptions.";
      count.textContent = "—";
      list.innerHTML = "<p class=\"push-subscribers-empty\">The subscriber list could not be loaded.</p>";
      return;
    }
    status.textContent = `${result.people.length} people on ${result.totalDevices} device${result.totalDevices === 1 ? "" : "s"}.`;
    count.textContent = String(result.people.length);
    list.innerHTML = result.people.length ? result.people.map((person) => {
      const name = escapeHtml(person.name);
      const initials = escapeHtml((person.name || "?").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase());
      return `<article class="push-subscriber-row${person.userId ? "" : " is-unlinked"}">
        <span class="push-subscriber-avatar" aria-hidden="true">${initials}</span>
        <div class="push-subscriber-identity"><strong>${name}</strong>${person.username ? `<small>@${escapeHtml(person.username)}</small>` : ""}${person.email ? `<small>${escapeHtml(person.email)}</small>` : ""}</div>
        <span class="push-subscriber-devices"><strong>${person.devices}</strong><small>${person.devices === 1 ? "device" : "devices"}</small></span>
      </article>`;
    }).join("") : "<p class=\"push-subscribers-empty\">No active push subscriptions.</p>";
  };
  byId("refreshPushSubscribers")?.addEventListener("click", () => void refreshPushSubscribers());
  byId("resetPushSubscribers")?.addEventListener("click", async (event) => {
    if (!window.confirm("Remove every saved push subscription? All devices will need to opt in again.")) return;
    const button = event.currentTarget;
    const status = byId("pushSubscribersStatus");
    button.disabled = true;
    status.textContent = "Removing subscriptions…";
    const result = await sendPushEvent(supabase, { action: "reset-subscriptions" });
    button.disabled = false;
    if (!result || result.error) status.textContent = result?.error || "Could not reset push subscriptions.";
    else {
      status.textContent = `Removed ${result.removed} push subscription${result.removed === 1 ? "" : "s"}.`;
      await refreshPushSubscribers();
    }
  });

  ["announcementTextSetting", "announcementVisibleSetting", "announcementImportantSetting", "announcementLinkSetting", "announcementExpiresSetting"].forEach((id) => {
    byId(id)?.addEventListener("input", updateAnnouncementPreview);
    byId(id)?.addEventListener("change", updateAnnouncementPreview);
  });

  byId("clearAnnouncementBtn")?.addEventListener("click", () => {
    byId("announcementTextSetting").value = "";
    byId("announcementLinkSetting").value = "";
    byId("announcementExpiresSetting").value = "";
    byId("announcementVisibleSetting").checked = false;
    byId("announcementImportantSetting").checked = false;
    syncToggleButtons(panel);
    updateAnnouncementPreview();
  });

  byId("runHealthCheckBtn")?.addEventListener("click", () => void runHealthCheck());
  byId("clearBrowserCachesBtn")?.addEventListener("click", () => {
    ["dayboard-site-settings-v1", "dayboard-section-visibility-v1", "dayboard-nav-order-v1", "dayboard-user-profile-v1", "thedayboard-mess-menu-v1", "thedayboard-laundry-ready-token-v1"]
      .forEach((key) => {
        try { localStorage.removeItem(key); } catch {}
      });
    byId("siteSettingsMessage").textContent = "Cleared local DayBoard browser caches.";
  });

  return panel;
}

function updateAnnouncementPreview() {
  const preview = byId("announcementPreview");
  if (!preview) return;
  const text = byId("announcementTextSetting").value.trim();
  const visible = byId("announcementVisibleSetting").checked;
  const important = byId("announcementImportantSetting").checked;
  const link = byId("announcementLinkSetting").value.trim();
  const expiryInput = byId("announcementExpiresSetting").value;
  const expiryTime = expiryInput ? new Date(expiryInput).getTime() : null;
  const expiryStatus = byId("announcementExpiryStatus");
  if (expiryStatus) {
    if (!expiryInput) expiryStatus.textContent = "No expiry set. It stays live until you turn it off or replace it.";
    else if (!Number.isFinite(expiryTime)) expiryStatus.textContent = "Enter a valid expiry date.";
    else if (expiryTime <= Date.now()) expiryStatus.textContent = "This date has passed, so the announcement will not appear. Set a future date or clear it.";
    else expiryStatus.textContent = `Will be hidden ${new Date(expiryTime).toLocaleString()}.`;
  }
  if (!text || !visible || (expiryTime !== null && (!Number.isFinite(expiryTime) || expiryTime <= Date.now()))) {
    preview.hidden = true;
    return;
  }
  preview.hidden = false;
  preview.className = `announcement-live-preview${important ? " is-important" : ""}`;
  preview.innerHTML = `<strong>${important ? "IMPORTANT UPDATE" : "CAMPUS UPDATE"}:</strong> ${escapeHtml(text)}${link ? ` <u>Open details</u>` : ""}`;
}

async function loadSettings() {
  const nameInput = byId("siteNameSetting");
  if (!nameInput || nameInput.dataset.loaded === "true") return;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("key,value")
    .in("key", [
      "site_name",
      "site_credit",
      "default_theme",
      "profile_setup_required",
      "profile_avatar_uploads_enabled",
      "private_message_retention_days",
      "private_message_history_page_size",
      "private_message_edit_window_minutes",
      "private_message_attachment_max_bytes",
      "private_message_attachment_mime_types",
      "private_message_max_attachments_per_message",
      "private_message_attachment_url_ttl_seconds",
      "private_message_attachments_enabled",
      "private_message_replies_enabled",
      "private_message_editing_enabled",
      "private_message_deletion_enabled",
      "private_message_archive_enabled",
      "private_message_mute_enabled",
      "private_message_conversation_deletion_enabled",
      "private_message_inbox_search_enabled",
      "push_notifications_enabled",
      "announcement_text",
      "announcement_visible",
      "announcement_important",
      "announcement_link",
      "announcement_expires",
    ]);

  if (error) {
    byId("siteSettingsMessage").textContent = `Settings could not be loaded: ${error.message}`;
    return;
  }
  const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  nameInput.value = values.site_name || "TheDayBoard";
  byId("siteCreditSetting").value = values.site_credit || "";
  byId("defaultThemeSetting").value = values.default_theme === "dusk" ? "dusk" : "light";
  byId("profileSetupRequiredSetting").checked = values.profile_setup_required !== "false";
  byId("avatarUploadsEnabledSetting").checked = values.profile_avatar_uploads_enabled !== "false";
  byId("messageRetentionDaysSetting").value = values.private_message_retention_days || "7";
  byId("messageHistoryPageSizeSetting").value = values.private_message_history_page_size || "50";
  byId("messageEditWindowSetting").value = values.private_message_edit_window_minutes || "15";
  byId("messageAttachmentMaxMbSetting").value = (Number(values.private_message_attachment_max_bytes || 10485760) / 1048576).toString();
  byId("messageAttachmentCountSetting").value = values.private_message_max_attachments_per_message || "5";
  byId("messageAttachmentTypesSetting").value = values.private_message_attachment_mime_types || "image/jpeg,image/png,image/webp,application/pdf";
  byId("messageAttachmentUrlTtlSetting").value = values.private_message_attachment_url_ttl_seconds || "3600";
  byId("messageAttachmentsEnabledSetting").checked = values.private_message_attachments_enabled !== "false";
  byId("messageRepliesEnabledSetting").checked = values.private_message_replies_enabled !== "false";
  byId("messageEditingEnabledSetting").checked = values.private_message_editing_enabled !== "false";
  byId("messageDeletionEnabledSetting").checked = values.private_message_deletion_enabled !== "false";
  byId("messageArchiveEnabledSetting").checked = values.private_message_archive_enabled !== "false";
  byId("messageMuteEnabledSetting").checked = values.private_message_mute_enabled !== "false";
  byId("messageConversationDeletionEnabledSetting").checked = values.private_message_conversation_deletion_enabled !== "false";
  byId("messageInboxSearchEnabledSetting").checked = values.private_message_inbox_search_enabled !== "false";
  byId("pushNotificationsEnabledSetting").checked = values.push_notifications_enabled !== "false";
  byId("announcementTextSetting").value = values.announcement_text || "";
  byId("announcementLinkSetting").value = values.announcement_link || "";
  if (values.announcement_expires) {
    const expiry = new Date(values.announcement_expires);
    byId("announcementExpiresSetting").value = Number.isNaN(expiry.getTime())
      ? ""
      : new Date(expiry.getTime() - expiry.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  } else {
    byId("announcementExpiresSetting").value = "";
  }
  byId("announcementVisibleSetting").checked = values.announcement_visible === "true";
  byId("announcementImportantSetting").checked = values.announcement_important === "true";
  syncToggleButtons(byId("settingsAdminPanel"));
  updateAnnouncementPreview();
  nameInput.dataset.loaded = "true";
  void runHealthCheck();
}

async function saveSettings(event) {
  event.preventDefault();
  const message = byId("siteSettingsMessage");
  const expiryInput = byId("announcementExpiresSetting").value;
  const expiryDate = expiryInput ? new Date(expiryInput) : null;
  if (expiryDate && Number.isNaN(expiryDate.getTime())) {
    message.textContent = "Enter a valid announcement expiry date.";
    return;
  }
  const messageSettings = {
    retentionDays: Number(byId("messageRetentionDaysSetting").value),
    historyPageSize: Number(byId("messageHistoryPageSizeSetting").value),
    editWindowMinutes: Number(byId("messageEditWindowSetting").value),
    attachmentMaxBytes: Math.round(Number(byId("messageAttachmentMaxMbSetting").value) * 1048576),
    attachmentCount: Number(byId("messageAttachmentCountSetting").value),
    attachmentUrlTtl: Number(byId("messageAttachmentUrlTtlSetting").value),
    attachmentTypes: byId("messageAttachmentTypesSetting").value.split(",").map((type) => type.trim()).filter(Boolean),
  };
  if (!Number.isInteger(messageSettings.retentionDays) || messageSettings.retentionDays < 1 || messageSettings.retentionDays > 3650
    || !Number.isInteger(messageSettings.historyPageSize) || messageSettings.historyPageSize < 10 || messageSettings.historyPageSize > 200
    || !Number.isInteger(messageSettings.editWindowMinutes) || messageSettings.editWindowMinutes < 1 || messageSettings.editWindowMinutes > 1440
    || !Number.isFinite(messageSettings.attachmentMaxBytes) || messageSettings.attachmentMaxBytes < 104858
    || !Number.isInteger(messageSettings.attachmentCount) || messageSettings.attachmentCount < 1 || messageSettings.attachmentCount > 20
    || !Number.isInteger(messageSettings.attachmentUrlTtl) || messageSettings.attachmentUrlTtl < 300 || messageSettings.attachmentUrlTtl > 604800
    || !messageSettings.attachmentTypes.length || messageSettings.attachmentTypes.some((type) => !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(type))) {
    message.textContent = "Check the messaging limits and enter valid MIME types before saving.";
    return;
  }
  const updates = [
    { key: "site_name", value: byId("siteNameSetting").value.trim() },
    { key: "site_credit", value: byId("siteCreditSetting").value.trim() },
    { key: "default_theme", value: byId("defaultThemeSetting").value },
    { key: "profile_setup_required", value: String(byId("profileSetupRequiredSetting").checked) },
    { key: "profile_avatar_uploads_enabled", value: String(byId("avatarUploadsEnabledSetting").checked) },
    { key: "private_message_retention_days", value: String(messageSettings.retentionDays) },
    { key: "private_message_history_page_size", value: String(messageSettings.historyPageSize) },
    { key: "private_message_edit_window_minutes", value: String(messageSettings.editWindowMinutes) },
    { key: "private_message_attachment_max_bytes", value: String(messageSettings.attachmentMaxBytes) },
    { key: "private_message_attachment_mime_types", value: messageSettings.attachmentTypes.join(",") },
    { key: "private_message_max_attachments_per_message", value: String(messageSettings.attachmentCount) },
    { key: "private_message_attachment_url_ttl_seconds", value: String(messageSettings.attachmentUrlTtl) },
    { key: "private_message_attachments_enabled", value: String(byId("messageAttachmentsEnabledSetting").checked) },
    { key: "private_message_replies_enabled", value: String(byId("messageRepliesEnabledSetting").checked) },
    { key: "private_message_editing_enabled", value: String(byId("messageEditingEnabledSetting").checked) },
    { key: "private_message_deletion_enabled", value: String(byId("messageDeletionEnabledSetting").checked) },
    { key: "private_message_archive_enabled", value: String(byId("messageArchiveEnabledSetting").checked) },
    { key: "private_message_mute_enabled", value: String(byId("messageMuteEnabledSetting").checked) },
    { key: "private_message_conversation_deletion_enabled", value: String(byId("messageConversationDeletionEnabledSetting").checked) },
    { key: "private_message_inbox_search_enabled", value: String(byId("messageInboxSearchEnabledSetting").checked) },
    { key: "push_notifications_enabled", value: String(byId("pushNotificationsEnabledSetting").checked) },
    { key: "announcement_text", value: byId("announcementTextSetting").value.trim() },
    { key: "announcement_link", value: byId("announcementLinkSetting").value.trim() },
    {
      key: "announcement_expires",
      value: expiryDate ? expiryDate.toISOString() : "",
    },
    { key: "announcement_visible", value: String(byId("announcementVisibleSetting").checked) },
    { key: "announcement_important", value: String(byId("announcementImportantSetting").checked) },
  ];
  if (!updates[0].value) {
    message.textContent = "Site name is required.";
    return;
  }
  const error = await saveSiteSettingsPairs(updates);
  const expiresValue = byId("announcementExpiresSetting").value;
  const expiresAt = expiresValue ? new Date(expiresValue).getTime() : null;
  message.textContent = error
    ? `Settings could not be saved: ${error.message}`
    : byId("announcementVisibleSetting").checked && byId("announcementTextSetting").value.trim() && expiresAt !== null && expiresAt <= Date.now()
      ? "Settings saved, but the expiry date has passed. Clear it or choose a future date to show the announcement."
      : byId("announcementVisibleSetting").checked && byId("announcementTextSetting").value.trim()
        ? "Settings saved. Reload a public page to see the announcement."
        : "Settings saved.";
  if (!error) void loadPulseSummary();
}

async function runHealthCheck() {
  const grid = byId("healthCheckGrid");
  if (!grid) return;
  grid.innerHTML = "<p>Checking database...</p>";
  const checks = [
    ["Site settings", () => supabase.from(TABLES.siteSettings).select("key").limit(1)],
    ["Section visibility", () => supabase.from("site_section_visibility").select("section_key").limit(1)],
    ["User profiles", () => supabase.from("user_profiles").select("id,username").limit(1)],
    ["Username RPC", () => supabase.rpc("check_username_available", { candidate: "test_check" })],
    ["Avatars bucket", () => supabase.storage.from("avatars").list("", { limit: 1 })],
    ["Laundry status", () => supabase.from("laundry_status").select("ready_token").limit(1)],
    ["Surveys", () => supabase.from("surveys").select("id").limit(1)],
    ["Academic dates", () => supabase.from("academic_dates").select("id").limit(1)],
    ["Lost & Found", () => supabase.from("lost_found_items").select("id").limit(1)],
    ["Extended site insights", () => supabase.rpc("admin_get_site_insights", { p_days: 7 })],
    ["Access logs", () => supabase.rpc("admin_list_access_logs", { p_limit: 1 })],
  ];
  const results = await Promise.all(
    checks.map(async ([label, run]) => {
      try {
        const res = await run();
        return { label, ok: !res.error };
      } catch {
        return { label, ok: false };
      }
    }),
  );
  grid.innerHTML = results
    .map(
      (item) =>
        `<div class="health-check-item"><span>${escapeHtml(item.label)}</span><span class="health-pill" data-ok="${item.ok}">${item.ok ? "OK" : "Missing"}</span></div>`,
    )
    .join("");
}

// --- Bootstrap ---

let adminInitRunning = false;
async function initializeAdmin() {
  if (adminInitRunning) return;
  adminInitRunning = true;
  try {
  const { data: { session: cachedSession } } = await supabase.auth.getSession();
  if (!cachedSession) return showLogin();
  // Force a fresh token so a revoked admin role takes effect now,
  // not whenever the cached JWT happens to expire.
  // Verify with a fresh token so a revoked admin role takes effect now.
  // NEVER sign out here: a transient refresh/network failure, or simply
  // not being an admin, must not log the user out of the whole website.
  // Retry the refresh once, then fall back to the cached session and let
  // the server-side role check below decide.
  let session = null;
  for (let attempt = 0; attempt < 2 && !session; attempt += 1) {
    try {
      const { data, error: refreshError } = await supabase.auth.refreshSession();
      if (!refreshError) session = data?.session ?? null;
    } catch { session = null; }
    if (!session && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  session ??= cachedSession;
  const { data: freshUser, error: userError } = await supabase.auth.getUser()
    .catch(() => ({ data: null, error: true }));
  if (userError || !freshUser?.user) {
    return showLogin("Your session could not be verified just now. You are still signed in — check your connection and reload this page.");
  }
  const { data: profile, error } = await supabase.from("user_profiles").select("is_active, display_name, username").eq("id", session.user.id).maybeSingle();
  const isAdmin = session.user.app_metadata?.role === "admin"
    && freshUser.user.app_metadata?.role === "admin";
  if (isAdmin) currentAdminId = session.user.id;
  if (error || !isAdmin || (profile && profile.is_active !== true)) {
    return showLogin("This account is not authorized for the admin dashboard. You are still signed in to the website.");
  }

  const identityEl = byId("adminSessionIdentity");
  if (identityEl) {
    const label = profile?.display_name || session.user.email || "Administrator";
    identityEl.textContent = profile?.username ? `${label} (@${profile.username})` : label;
  }

  showAdmin();
  createSectionNav();
  createDataMonitorPanel();
  createUsersPanel();
  createAccessLogsPanel();
  createGamesStatsPanel();
  createJamPanel();
  createLaundryPanel();
  createMessPanel();
  createBusPanel();
  createSurveyPanel();
  createLostFoundAdminPanel();
  addPanelToggle("lostFoundAdminPanel", "lost_found_submissions_enabled", "Submissions open", "When off, users cannot report new lost/found items.");
  addPanelToggle("surveyAdminPanel", "surveys_responses_enabled", "Responses open", "When off, users cannot submit opinion responses.");
  createPrivateMessagesAdminPanel();
  createDatesAdminPanel();
  initializeCurriculumAdmin();
  const visibilityPanel = byId("sectionVisibilityPanel") || createVisibilityPanel();
  createFeaturePanels();
  createOrderPanel();
  createSettingsPanel();

  let savedSection = "traffic";
  try {
    const storedSection = location.hash.slice(1) || localStorage.getItem("dayboard-admin-section");
    if (storedSection) savedSection = storedSection;
  } catch (storageError) {
    console.error("Admin section preference could not be read.", storageError);
  }
  setSection(savedSection);

  try {
    await Promise.all([loadOverviewData(), loadVisibility(visibilityPanel)]);
  } catch (loadError) {
    console.error("Admin data could not be loaded.", loadError);
  }
  } finally {
    adminInitRunning = false;
  }
}

supabase.auth.onAuthStateChange((event, session) => {
  if (session && (event === "INITIAL_SESSION" || event === "SIGNED_IN")) void initializeAdmin();
  if (!session && event === "SIGNED_OUT") showLogin();
});

byId("adminLoginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  const { error } = await supabase.auth.signInWithPassword({
    email: byId("adminEmail").value.trim(),
    password: byId("adminPassword").value,
  });
  button.disabled = false;
  if (error) showLogin("Check the email and password, then try again.");
});

byId("adminGoogleLogin").addEventListener("click", async (event) => {
  event.currentTarget.disabled = true;
  const redirectTo = new URL("/admin", window.location.href).href;
  const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
  if (error) {
    event.currentTarget.disabled = false;
    byId("adminMessage").textContent = error.message || "Google sign-in could not be started.";
  }
});

byId("adminSignOut").addEventListener("click", () => supabase.auth.signOut());

initializeTheme();
void initializeAdmin();
