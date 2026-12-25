import { supabase } from "./supabase.js";
import { signOutGoogle, startGoogleOAuth } from "./google-auth.js?v=20261225-clubannouncementsjamhistory408";
import { sendPushEvent } from "./push-notifications.js?v=20261225-clubannouncementsjamhistory408";
import { installSiteNavigation, updateSiteNavigationOrder } from "./site-navigation.js?v=20261225-clubannouncementsjamhistory408";
import { initializeCurriculumAdmin, loadCurriculumAdmin } from "./curriculum-admin.js";
import { DEFAULT_MESS_MENU, MESS_DAYS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, busScheduleToText, isValidBusSchedule, parseBusScheduleText } from "./bus-data.js";
import {
  NAVIGATION_ORDER as orderedSections,
  PAGE_TITLE_BY_PATH as pageNames,
  VISIBILITY_SECTIONS as sections,
} from "./site-sections.js?v=20261225-clubannouncementsjamhistory408";
import {
  getInitials,
  identityLabel,
  isSafeAvatarUrl,
  normalizeUsername,
  validateDisplayName,
  validateUsername,
} from "./profile-utils.js?v=20261225-clubannouncementsjamhistory408";
import "./brand.js?v=20261225-clubannouncementsjamhistory408";
import "./ui-polish.js?v=20261225-clubannouncementsjamhistory408";
import "./traffic.js?v=20261225-clubannouncementsjamhistory408";
import { APP_DOWNLOAD, PRESENCE, GAMES, TABLES, EXTERNAL_URLS, LIMITS, LISTENING, CUSTOMISATION_GROUPS, DEFAULT_CUSTOMISATION, DEFAULT_WALLPAPER_THEME, SITE_SETTING_KEYS, WALLPAPER_THEMES, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, TIMEOUTS, MESSAGES, CALLS, RETENTION, AUTH, THEME, PROFILE_STATUS, ACADEMIC_DATES, LOST_FOUND, MESS_MENU, BUS_SHARE, BUS_LIVE, LAUNDRY_SHARE, LAUNDRY_HISTORY, CLUBS, CLUBS_SHARE, CLUBS_INTEREST, SPLIT_SHARE, SPLIT_NUDGE, SPLIT_GROUPS, SPLIT_RECURRING, DATES, ACADEMICS, CODING, LIVE, resolveInitialTheme, ADMIN_SECTION_GROUPS, ADMIN_SECTION_ALIASES } from "./config.js";
import { startPresenceHeartbeat, stopPresenceHeartbeat, subscribePresence } from "./presence.js?v=20261225-clubannouncementsjamhistory408";
import { fetchAllRows } from "./helpers.js?v=20261225-clubannouncementsjamhistory408";
import { applyCustomisation, applySiteWallpaperTheme, loadSiteCustomisation, normalizeCustomisation, normalizeWallpaperTheme } from "./site-customisation.js?v=20261225-clubannouncementsjamhistory408";

installSiteNavigation();
void loadSiteCustomisation(supabase);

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
    else closeAdminModal(modal.id);
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!byId("adminUserModal")?.hidden) closeUserModal();
});

let overviewRefreshTimer = null;
let overviewRefreshPending = false;
let adminPresenceChannel = null;
let adminPresenceRefreshTimer = null;
let activeAdminSection = "traffic";
const ADMIN_SECTIONS = ADMIN_SECTION_GROUPS.flatMap((group) => group.sections);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (activeAdminSection === "traffic" || activeAdminSection === "traffic-stats")) void loadOverviewData();
});
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);
const csvCell = (value) => { const text = String(value ?? ""); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };

// Admin identity rows: display name first, @username when the name is
// blank (or an email fallback from admin_list_users), never a bare
// "Unnamed user" while a handle exists.
function adminIdentityName(entry) {
  const name = String(entry?.display_name || "").trim();
  if (name && !name.includes("@")) return name;
  const username = normalizeUsername(entry?.username);
  if (username) return `@${username}`;
  return name || "Unnamed user";
}
function adminUsernamePill(entry) {
  const username = normalizeUsername(entry?.username);
  if (!username || adminIdentityName(entry) === `@${username}`) return "";
  return `<span class="admin-username-pill">@${escapeHtml(username)}</span>`;
}

function downloadCsv(filename, headers, rows) {
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function withRequestTimeout(request, timeoutMs = TIMEOUTS.adminRequestMs) {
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
    pairs.map((entry) => supabase.from(TABLES.siteSettings).update({ value: entry.value }).eq("key", entry.key).select("key")),
  );
  const failed = updates.find((result) => result.error || !result.data?.length);
  return failed?.error ?? (failed ? new Error("A setting could not be saved. Check admin access and try again.") : null);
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
    input.addEventListener("change", sync);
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
let adminAccessLogsTotal = 0;
let adminAccessLogsQuery = "";
let adminAccessLogsLoading = false;
let adminAccessLogsRequest = 0;
let adminAccessLogsFilterTimer = null;
let lastTrafficAnalytics = null;
let userFilterMode = "all";
let editingUserId = null;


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

  applyTheme(resolveInitialTheme());

  themeToggle.addEventListener("click", () => {
    const next = root.dataset.theme === "dusk" ? "light" : "dusk";
    try {
      localStorage.setItem(STORAGE_KEYS.theme, next);
    } catch (error) {
      console.error("Theme preference could not be saved.", error);
    }
    applyTheme(next);
  });

  supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.themeEnabled)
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
          localStorage.setItem(STORAGE_KEYS.theme, "light");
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
  nav.innerHTML = ADMIN_SECTION_GROUPS.map((group) => `<details class="admin-section-group" data-section-group><summary>${group.label}</summary><div class="admin-section-group-items">${group.sections.map(({ id, label }) => `<button type="button" data-section="${id}">${label}</button>`).join("")}</div></details>`).join("");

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
  byId("adminPulseGrid")?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-jump-section]");
    if (card) setSection(card.dataset.jumpSection);
  });
}

// One loader per section type; split sections that share a data
// source (Messages family, Settings family, Jam family) reuse the
// same loader, which fills every sub-panel by element id.
const ADMIN_SECTION_LOADERS = {
  traffic: () => loadOverviewData(),
  "traffic-stats": () => loadOverviewData(),
  users: () => loadUsers(true),
  roles: () => loadUsers(true),
  logs: () => loadAccessLogs(true),
  messages: () => loadPrivateMessagesAdmin(),
  calls: () => loadPrivateMessagesAdmin(),
  "message-list": () => loadPrivateMessagesAdmin(),
  "message-rules": () => loadSettings(),
  jam: () => loadJamAdmin(true),
  "jam-controls": () => loadJamAdmin(true),
  "jam-stats": () => loadJamAdmin(true),
  games: () => loadGamesStats(true),
  laundry: () => loadLaundryAdmin(),
  mess: () => loadMessSettings(),
  bus: () => loadBusSettings(),
  "lost-found": () => loadLostFoundAdmin(),
  clubs: () => loadClubsAdmin(),
  split: () => loadSplitAdmin(),
  curriculum: () => loadCurriculumAdmin(),
  dates: () => loadAcademicDatesAdmin(),
  visibility: () => { void loadVisibility(byId("sectionVisibilityPanel")); },
  notices: () => loadPageNotices(),
  features: () => FEATURE_PANELS.forEach((config) => void loadFeaturePanel(config.id)),
  customisation: () => loadCustomisationAdmin(),
  order: () => loadOrder(),
  identity: () => { void loadSettings(); void loadSigninAdmin(); },
  "profile-rules": () => loadSettings(),
  announcement: () => loadSettings(),
  push: () => loadSettings(),
  health: () => { void loadSettings(); void loadRetentionAdmin(); },
};
// Shared status/action rows follow the admin into whichever split
// section they are using, so feedback is never hidden in another panel.
const ADMIN_SHARED_ROWS = [
  { elementId: "privateMessagesAdminMessage", sections: ["messages", "calls", "message-list"] },
  { elementId: "settingsAdminActions", sections: ["identity", "profile-rules", "message-rules", "announcement", "push"] },
];

function setSection(section) {
  section = ADMIN_SECTION_ALIASES[section] ?? section;
  const target = ADMIN_SECTIONS.find((item) => item.id === section)
    ?? ADMIN_SECTIONS.find((item) => item.id === "traffic");
  section = target.id;
  activeAdminSection = section;
  try {
    localStorage.setItem(STORAGE_KEYS.adminSection, section);
  } catch (error) {
    console.error("Admin section preference could not be saved.", error);
  }

  ADMIN_SECTIONS.forEach((item) => {
    byId(item.panelId)?.classList.toggle("is-admin-section-hidden", item.id !== section);
  });
  ADMIN_SHARED_ROWS.forEach(({ elementId, sections }) => {
    const row = byId(elementId);
    if (row && sections.includes(section)) byId(target.panelId)?.append(row);
  });
  const clearAnnouncement = byId("clearAnnouncementBtn");
  if (clearAnnouncement) clearAnnouncement.hidden = section !== "announcement";

  if (section === "traffic" || section === "traffic-stats") {
    if (overviewRefreshTimer === null) {
      overviewRefreshTimer = window.setInterval(() => {
        if (document.visibilityState === "visible") void loadOverviewData();
      }, TIMEOUTS.adminOverviewRefreshMs);
    }
  } else if (overviewRefreshTimer !== null) {
    window.clearInterval(overviewRefreshTimer);
    overviewRefreshTimer = null;
  }
  void ADMIN_SECTION_LOADERS[section]?.();

  document.querySelectorAll("[data-section]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.section === section);
  });
  document.querySelectorAll("[data-section-group]").forEach((group) => {
    group.classList.toggle("is-active", Boolean(group.querySelector(`[data-section="${section}"]`)));
  });
  if (location.hash !== `#${section}`) history.replaceState(null, "", `#${section}`);
  window.scrollTo({ top: 0, behavior: "instant" });
}

// Split mixed panels into one-type-per-section panels. Nodes are
// moved, not rebuilt, so every existing binding and loader (which
// fills elements by id) keeps working unchanged.
function makeSplitPanel(sourcePanel, id, kicker, title, blurb) {
  if (byId(id)) return byId(id);
  const panel = document.createElement("section");
  panel.id = id;
  panel.className = `${sourcePanel.className.replace("is-admin-section-hidden", "").trim()} is-admin-section-hidden`;
  panel.innerHTML = `<div class="admin-panel-heading"><p class="section-kicker">${kicker}</p><h2>${title}</h2><p>${blurb}</p></div>`;
  sourcePanel.after(panel);
  return panel;
}
function retitlePanel(panel, kicker, title, blurb) {
  const heading = panel?.querySelector(".admin-panel-heading");
  if (!heading) return;
  heading.innerHTML = `<p class="section-kicker">${kicker}</p><h2>${title}</h2><p>${blurb}</p>`;
}
function splitMixedAdminPanels() {
  // Overview (pulse/counts/online) vs Traffic (visits).
  const overview = byId("adminOverviewSection");
  if (overview && !byId("adminTrafficSection")) {
    const traffic = makeSplitPanel(overview, "adminTrafficSection", "SITE VISITS", "Traffic", "Visit counts and page views. Each open visit is counted once; no student identities are collected.");
    const online = byId("adminOnlineUsers");
    [...overview.children].slice([...overview.children].indexOf(online) + 1)
      .forEach((node) => traffic.append(node));
  }
  // Users (list) vs Roles (assign by Gmail).
  const users = byId("usersAdminPanel");
  if (users) {
    const roles = makeSplitPanel(users, "rolesAdminPanel", "PEOPLE", "Roles", "Promote or demote registered accounts. Changes apply on their next sign-in or token refresh.");
    const promote = users.querySelector(".admin-promote-card");
    if (promote) roles.append(promote);
    retitlePanel(users, "PEOPLE", "Users", "Registered accounts, @usernames, photos and account status.");
  }
  // Jam Rooms (live) vs Jam Controls (toggles) vs Jam Stats.
  const jam = byId("jamAdminPanel");
  if (jam) {
    const controls = makeSplitPanel(jam, "jamControlsAdminPanel", "JAM", "Jam controls", "Handy bar and Surround switches for Jam.");
    jam.querySelectorAll(".settings-toggle-card, .listen-status").forEach((node) => controls.append(node));
    const stats = makeSplitPanel(jam, "jamStatsAdminPanel", "JAM", "Jam stats", "Rooms, listeners, tracks and chat activity.");
    const summary = byId("jamStatsSummary");
    if (summary) stats.append(summary);
    retitlePanel(jam, "JAM", "Jam rooms", "Every active room and everyone in it, live. Close a room to end it for all listeners.");
  }
  // Messages: Controls / Calls & Stats / List.
  const messages = byId("privateMessagesAdminPanel");
  if (messages) {
    const calls = makeSplitPanel(messages, "callAdminPanel", "MESSAGES", "Calls & stats", "Voice/video call switches and call usage.");
    const callControls = document.createElement("div");
    callControls.className = "private-messages-admin-controls";
    ["messageCallsToggle", "groupCallsToggle", "callScreenShareToggle", "callRingtoneToggle", "callLogToggle", "callTurnToggle", "callCaptionsToggle"]
      .forEach((id) => { const button = byId(id); if (button) callControls.append(button); });
    calls.append(callControls);
    const callStats = byId("messageCallStats");
    if (callStats) calls.append(callStats);
    const listPanel = makeSplitPanel(messages, "messageListAdminPanel", "MESSAGES", "Message list", "Recent private messages. Remove messages that break the rules.");
    const lifetimeBlock = byId("messageLifetimeStats");
    if (lifetimeBlock) listPanel.append(lifetimeBlock);
    const listBlock = byId("privateMessagesAdminList");
    if (listBlock) listPanel.append(listBlock);
    const loadMore = byId("privateMessagesLoadMore");
    if (loadMore) listPanel.append(loadMore);
    retitlePanel(messages, "MESSAGES", "Message controls", "Master switch for direct messages.");
  }
  // Page Access vs Page Notices vs Feature Toggles.
  const visibility = byId("sectionVisibilityPanel");
  if (visibility) {
    const notices = makeSplitPanel(visibility, "noticesAdminPanel", "WEBSITE", "Page notices", "Short banner on individual pages. Leave blank to hide.");
    const noticesForm = byId("pageNoticesForm");
    if (noticesForm) notices.append(noticesForm);
    const features = makeSplitPanel(visibility, "featuresAdminPanel", "WEBSITE", "Feature toggles", "Turn whole features on or off for everyone.");
    visibility.querySelectorAll(".feature-admin").forEach((node) => features.append(node));
    retitlePanel(visibility, "WEBSITE", "Page access", "Public access and sign-in requirement per section, plus Light/Dark availability.");
  }
  // Settings groups each become their own section; Identity keeps
  // the form, Save actions follow the admin (see ADMIN_SHARED_ROWS).
  const settings = byId("settingsAdminPanel");
  if (settings) {
    const groups = [...settings.querySelectorAll(".settings-group")];
    const targets = [
      null,
      ["profileRulesAdminPanel", "WEBSITE", "Profile rules", "How students create and customise their profile."],
      ["messageRulesAdminPanel", "MESSAGES", "Message rules", "Chat history, editing, attachments and message tools. The master private-messages switch is in Message Controls."],
      ["announcementAdminPanel", "WEBSITE", "Announcement", "Dismissible banner at the top of public pages."],
      ["pushAdminPanel", "WEBSITE", "Push notifications", "Web push switch, broadcast, and opted-in devices. Each person must opt in on their device."],
      ["healthAdminPanel", "WEBSITE", "System health", "Database, RPC and storage diagnostics, plus local cache clearing."],
    ];
    groups.forEach((group, index) => {
      const target = targets[index];
      if (!target) return;
      const panel = makeSplitPanel(settings, target[0], target[1], target[2], target[3]);
      group.hidden = false;
      panel.append(group);
    });
    const actions = settings.querySelector("#siteSettingsForm > .settings-admin-actions");
    if (actions) {
      actions.id = "settingsAdminActions";
      const save = actions.querySelector("button[type='submit']");
      if (save) {
        save.type = "button";
        save.addEventListener("click", (event) => void saveSettings(event));
      }
    }
    retitlePanel(settings, "WEBSITE", "Site identity", "Site name, credit, APK download and default theme.");
  }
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
  { id: "coding", label: "Coding leaderboard", blurb: "Campus Codeforces and LeetCode board.", toggles: [
    [SITE_SETTING_KEYS.codingCompareEnabled, CODING.compare.labels.adminTitle, CODING.compare.labels.adminDetail],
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
    if (config.id === "coding") {
      const stats = document.createElement("div");
      stats.id = "codingCompareStats";
      panel.append(stats);
    }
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
          supabase.from(TABLES.splitSharedExpenses).delete().not("id", "is", null),
          supabase.from(TABLES.splitSharedSettlements).delete().not("id", "is", null),
          supabase.from(TABLES.splitExpenses).delete().not("owner", "is", null),
        ]);
        event.target.disabled = false;
        await saveSiteSettingsPairs([{ key: SITE_SETTING_KEYS.splitResetAt, value: new Date().toISOString() }]);
        const failed = results.find((result) => result.error);
        message.textContent = failed
          ? `Reset failed: ${failed.error.message} (run supabase-migration-split-admin-reset.sql if you have not yet).`
          : "All Split & Spend data has been reset for everyone.";
      });
    }
    const visibilityHost = byId("sectionVisibilityPanel");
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
    if (id === "coding") {
      const host = byId("codingCompareStats");
      const stats = await supabase.rpc(RPCS.adminCodingCompareStats);
      if (host) host.innerHTML = stats.error || !stats.data ? ""
        : statCards(CODING.compare.adminStats.map(([key, label]) =>
            [label, stats.data[key] ?? 0]));
    }
  } catch (error) {
    if (message) message.textContent = error.message;
  }
}


// --- Customisation (Admin default wallpaper + sitewide choices) -----
let siteCustomisationState = {
  wallpaperTheme: DEFAULT_WALLPAPER_THEME,
  customisation: { ...DEFAULT_CUSTOMISATION },
};
let wallpaperStats = null;

function renderCustomisationAdmin() {
  const wallpaperGrid = byId("adminWallpaperGrid");
  if (wallpaperGrid) {
    wallpaperGrid.replaceChildren(...WALLPAPER_THEMES.map((theme) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "wallpaper-theme-choice";
      button.dataset.wallpaperChoice = theme.id;
      button.setAttribute("aria-pressed", String(siteCustomisationState.wallpaperTheme === theme.id));
      const swatch = document.createElement("span");
      swatch.className = "wallpaper-theme-swatch";
      swatch.dataset.wallpaperSwatch = theme.id;
      const label = document.createElement("span");
      label.textContent = theme.label;
      button.append(swatch, label);
      button.addEventListener("click", () => void chooseSiteWallpaper(theme.id));
      return button;
    }));
  }
  const statsHost = byId("adminWallpaperStats");
  if (statsHost) {
    if (!wallpaperStats) statsHost.textContent = "Personal wallpaper counts could not be loaded.";
    else {
      const counts = new Map(wallpaperStats.map((row) => [row.wallpaper_theme, Number(row.users) || 0]));
      const parts = [`Site default: ${counts.get("site-default") || 0}`];
      for (const theme of WALLPAPER_THEMES) parts.push(`${theme.label}: ${counts.get(theme.id) || 0}`);
      statsHost.textContent = `People using — ${parts.join(" · ")}`;
    }
  }
  const groupsHost = byId("adminCustomisationGroups");
  if (groupsHost) {
    const groupNodes = [];
    let currentSection = null;
    for (const group of CUSTOMISATION_GROUPS) {
      if (group.section && group.section !== currentSection) {
        currentSection = group.section;
        const subhead = document.createElement("h3");
        subhead.className = "customisation-section";
        subhead.textContent = currentSection;
        groupNodes.push(subhead);
      }
      groupNodes.push((() => {
      const wrap = document.createElement("div");
      wrap.className = "customisation-group";
      const head = document.createElement("div");
      head.className = "customisation-group-head";
      const title = document.createElement("strong");
      title.textContent = group.label;
      const hint = document.createElement("small");
      hint.textContent = group.hint;
      head.append(title, hint);
      const options = document.createElement("div");
      options.className = "customisation-options";
      options.setAttribute("role", "group");
      options.setAttribute("aria-label", group.label);
      for (const option of group.options) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "customisation-choice";
        button.textContent = option.label;
        button.setAttribute("aria-pressed", String(siteCustomisationState.customisation[group.id] === option.id));
        button.addEventListener("click", () => void chooseSiteCustomisation(group.id, option.id));
        options.append(button);
      }
      wrap.append(head, options);
      return wrap;
      })());
    }
    groupsHost.replaceChildren(...groupNodes);
  }
}

async function saveSiteCustomisation(message) {
  const error = await saveSiteSettingsPairs([
    { key: SITE_SETTING_KEYS.wallpaperTheme, value: siteCustomisationState.wallpaperTheme },
    { key: SITE_SETTING_KEYS.customisation, value: JSON.stringify(siteCustomisationState.customisation) },
  ]);
  if (message) message.textContent = error
    ? `Could not save: ${error.message}`
    : "Saved. People with their own wallpaper keep theirs; everyone else picks this up on next load.";
  return error;
}

async function chooseSiteWallpaper(themeId) {
  const previous = siteCustomisationState.wallpaperTheme;
  siteCustomisationState.wallpaperTheme = applySiteWallpaperTheme(themeId);
  renderCustomisationAdmin();
  if (await saveSiteCustomisation(byId("adminCustomisationMessage"))) {
    siteCustomisationState.wallpaperTheme = applySiteWallpaperTheme(previous);
    renderCustomisationAdmin();
  }
}

async function chooseSiteCustomisation(groupId, optionId) {
  const previous = { ...siteCustomisationState.customisation };
  siteCustomisationState.customisation = applyCustomisation({ ...previous, [groupId]: optionId });
  renderCustomisationAdmin();
  if (await saveSiteCustomisation(byId("adminCustomisationMessage"))) {
    siteCustomisationState.customisation = applyCustomisation(previous);
    renderCustomisationAdmin();
  }
}

async function loadCustomisationAdmin() {
  const { data: stats, error: statsError } = await supabase.rpc(RPCS.adminWallpaperThemeStats);
  wallpaperStats = statsError ? null : (stats ?? []);
  const loaded = await loadSiteCustomisation(supabase);
  if (loaded) siteCustomisationState = loaded;
  else {
    siteCustomisationState = {
      wallpaperTheme: normalizeWallpaperTheme(localStorage.getItem(STORAGE_KEYS.wallpaper)),
      customisation: normalizeCustomisation(Object.fromEntries(
        CUSTOMISATION_GROUPS.map((group) => [group.id, document.documentElement.dataset[group.id]]),
      )),
    };
  }
  renderCustomisationAdmin();
}

function createCustomisationPanel() {
  if (byId("customisationAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "customisationAdminPanel";
  panel.className = "customisation-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">WEBSITE LOOK</p>
      <h2>Customisation</h2>
      <p>Default look for the entire website. The wallpaper is the site default — anyone can pick their own in Profile. Every other choice applies to everyone, in light and dark mode.</p>
    </div>
    <div class="customisation-preview" aria-hidden="true">
      <span class="customisation-preview-dot"></span>
      <span class="customisation-preview-text">Aa</span>
      <span class="customisation-preview-bubble">Sender bubble</span>
      <span class="customisation-preview-link">Accent link</span>
    </div>
    <div class="customisation-group">
      <div class="customisation-group-head"><strong>Default wallpaper theme</strong><small>For everyone who has not picked their own in Profile.</small></div>
      <div class="wallpaper-theme-grid" id="adminWallpaperGrid" role="group" aria-label="Default wallpaper theme"></div>
      <p class="settings-admin-message" id="adminWallpaperStats" role="status"></p>
    </div>
    <div id="adminCustomisationGroups"></div>
    <div class="customisation-actions">
      <button type="button" id="adminCustomisationReset" class="admin-secondary-btn">Reset to defaults</button>
      <p id="adminCustomisationMessage" class="settings-admin-message" role="status" aria-live="polite"></p>
    </div>`;
  byId("analyticsPanel").append(panel);
  panel.querySelector("#adminCustomisationReset").addEventListener("click", async () => {
    const previous = {
      wallpaperTheme: siteCustomisationState.wallpaperTheme,
      customisation: { ...siteCustomisationState.customisation },
    };
    siteCustomisationState = {
      wallpaperTheme: applySiteWallpaperTheme(DEFAULT_WALLPAPER_THEME),
      customisation: applyCustomisation(DEFAULT_CUSTOMISATION),
    };
    renderCustomisationAdmin();
    if (await saveSiteCustomisation(byId("adminCustomisationMessage"))) {
      siteCustomisationState = {
        wallpaperTheme: applySiteWallpaperTheme(previous.wallpaperTheme),
        customisation: applyCustomisation(previous.customisation),
      };
      renderCustomisationAdmin();
    }
  });
  renderCustomisationAdmin();
}

function createLostFoundAdminPanel() {
  if (byId("lostFoundAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "lostFoundAdminPanel";
  panel.className = "lost-found-admin is-admin-section-hidden";
  panel.innerHTML = `<div class="admin-panel-heading"><div><p class="section-kicker">CAMPUS COMMUNITY</p><h2>Lost &amp; Found review</h2><p>Approve posts to publish them, reject posts that should not appear, or delete a post once the item is found and returned.</p></div><button type="button" class="admin-secondary-btn" id="refreshLostFound">Refresh</button></div><label class="settings-toggle-card"><input id="lostFoundShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="lostFoundShareSetting">${LOST_FOUND.share.adminToggleLabel}</button><span><strong>${LOST_FOUND.share.adminToggleTitle}</strong><small>${LOST_FOUND.share.adminToggleDetail}</small></span></label><p class="listen-status" id="lostFoundShareStatus" role="status"></p><div id="lostFoundShareStats"></div><label class="settings-toggle-card"><input id="lostFoundWatchSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="lostFoundWatchSetting">${LOST_FOUND.watch.adminToggleLabel}</button><span><strong>${LOST_FOUND.watch.adminToggleTitle}</strong><small>${LOST_FOUND.watch.adminToggleDetail}</small></span></label><p class="listen-status" id="lostFoundWatchStatus" role="status"></p><div id="lostFoundWatchStats"></div><label class="settings-toggle-card"><input id="lostFoundClaimsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="lostFoundClaimsSetting">${LOST_FOUND.claims.adminToggleLabel}</button><span><strong>${LOST_FOUND.claims.adminToggleTitle}</strong><small>${LOST_FOUND.claims.adminToggleDetail}</small></span></label><p class="listen-status" id="lostFoundClaimsStatus" role="status"></p><div id="lostFoundClaimsStats"></div><p id="lostFoundAdminMessage" class="settings-admin-message" role="status"></p><div id="lostFoundAdminList" class="lost-found-admin-list"><p>Loading posts…</p></div>`;
  byId("analyticsPanel").append(panel);
  byId("refreshLostFound").addEventListener("click", () => void loadLostFoundAdmin());
  bindToggleButtons(panel);
  byId("lostFoundShareSetting").addEventListener("change", async (event) => {
    const status = byId("lostFoundShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.lostFoundShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? LOST_FOUND.share.adminSaveFailed
      : event.target.checked
        ? LOST_FOUND.share.adminOn
        : LOST_FOUND.share.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("lostFoundWatchSetting").addEventListener("change", async (event) => {
    const status = byId("lostFoundWatchStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.lostFoundWatchEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? LOST_FOUND.watch.adminSaveFailed
      : event.target.checked
        ? LOST_FOUND.watch.adminOn
        : LOST_FOUND.watch.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("lostFoundClaimsSetting").addEventListener("change", async (event) => {
    const status = byId("lostFoundClaimsStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.lostFoundClaimsEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? LOST_FOUND.claims.adminSaveFailed
      : event.target.checked ? LOST_FOUND.claims.adminOn : LOST_FOUND.claims.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  panel.addEventListener("click", async (event) => {
    const deleteButton = event.target.closest("[data-lf-delete]");
    if (deleteButton) {
      if (!confirm("Delete this Lost & Found post permanently? Use this once the item has been found and returned.")) return;
      deleteButton.disabled = true;
      const { data: item } = await supabase.from(TABLES.lostFoundItems).select("photo_url").eq("id", deleteButton.dataset.lfDelete).maybeSingle();
      const { error } = await supabase.from(TABLES.lostFoundItems).delete().eq("id", deleteButton.dataset.lfDelete);
      if (error) {
        byId("lostFoundAdminMessage").textContent = error.message;
        deleteButton.disabled = false;
        return;
      }
      const photoPath = item?.photo_url?.split("/lost-found-photos/")[1];
      if (photoPath) void supabase.storage.from(BUCKETS.lostFoundPhotos).remove([decodeURIComponent(photoPath)]);
      byId("lostFoundAdminMessage").textContent = "Post deleted.";
      void loadLostFoundAdmin();
      return;
    }
    const button = event.target.closest("[data-lf-action]");
    if (!button) return;
    button.disabled = true;
    const { error } = await supabase.from(TABLES.lostFoundItems).update({ status: button.dataset.lfAction, reviewed_at: new Date().toISOString() }).eq("id", button.dataset.id);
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
  const [shareSetting, shareStats, watchSetting, watchStats, claimsSetting, claimsStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.lostFoundShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLostFoundShareStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.lostFoundWatchEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLostFoundWatchStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.lostFoundClaimsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLostFoundClaimStats),
  ]);
  const shareToggle = byId("lostFoundShareSetting");
  if (shareToggle && !shareSetting.error) {
    shareToggle.checked = shareSetting.data?.value !== "false";
    syncToggleButtons(byId("lostFoundAdminPanel"));
  }
  const shareStatsBox = byId("lostFoundShareStats");
  if (shareStatsBox) {
    shareStatsBox.innerHTML = statCards(
      LOST_FOUND.share.adminStats.map(
        ([key, label]) => [label, shareStats.data?.[key] ?? 0]));
  }
  const watchToggle = byId("lostFoundWatchSetting");
  if (watchToggle && !watchSetting.error) {
    watchToggle.checked = watchSetting.data?.value !== "false";
    syncToggleButtons(byId("lostFoundAdminPanel"));
  }
  const watchStatsBox = byId("lostFoundWatchStats");
  if (watchStatsBox) {
    watchStatsBox.innerHTML = statCards(
      LOST_FOUND.watch.adminStats.map(
        ([key, label]) => [label, watchStats.data?.[key] ?? 0]));
  }
  const claimsToggle = byId("lostFoundClaimsSetting");
  if (claimsToggle && !claimsSetting.error) {
    claimsToggle.checked = claimsSetting.data?.value !== "false";
    syncToggleButtons(byId("lostFoundAdminPanel"));
  }
  const claimsStatsBox = byId("lostFoundClaimsStats");
  if (claimsStatsBox) {
    claimsStatsBox.innerHTML = statCards(
      LOST_FOUND.claims.adminStats.map(
        ([key, label]) => [label, claimsStats.data?.[key] ?? 0]));
  }
  list.innerHTML = "<p>Loading posts…</p>";
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundItems).select("id,item_type,title,description,contact,photo_url,status,created_at").order("created_at", { ascending: false }).range(from, to));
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
    await Promise.allSettled([loadAnalytics(), loadPulseSummary()]);
  } finally {
    overviewRefreshPending = false;
  }
}

function watchAdminPresence() {
  if (adminPresenceChannel) return;
  adminPresenceChannel = subscribePresence(supabase, CHANNELS.adminPresenceLive, () => {
    if (activeAdminSection !== "traffic" || document.visibilityState !== "visible") return;
    window.clearTimeout(adminPresenceRefreshTimer);
    adminPresenceRefreshTimer = window.setTimeout(() => void loadPulseSummary(), TIMEOUTS.liveReloadDebounceMs);
    window.setTimeout(() => {
      if (activeAdminSection === "traffic" && document.visibilityState === "visible") void loadPulseSummary();
    }, PRESENCE.leaveGraceMs + PRESENCE.expiryTickMs);
  });
}

async function loadPulseSummary() {
  const [laundryResult, usersResult, visibilityResult, settingsResult, countsResult, onlineResult] = await Promise.allSettled([
    supabase.from(TABLES.laundryStatus).select("ready_token, updated_at").eq("id", 1).maybeSingle(),
    fetchAllRows((from, to) => supabase.rpc(RPCS.adminListUsers).range(from, to)),
    supabase.from(TABLES.sectionVisibility).select("section_key, is_public"),
    supabase.from(TABLES.siteSettings).select("key, value").in("key", [SITE_SETTING_KEYS.announcementText, SITE_SETTING_KEYS.announcementVisible, SITE_SETTING_KEYS.themeEnabled]),
    supabase.rpc(RPCS.adminSiteCounts),
    fetchAllRows((from, to) => supabase.rpc(RPCS.adminOnlineUsers).range(from, to)),
  ]);

  if (countsResult.status === "fulfilled" && !countsResult.value.error && countsResult.value.data) {
    const counts = countsResult.value.data;
    const host = byId("adminSiteCounts");
    if (host) host.innerHTML = statCards(APP_DOWNLOAD.adminCounts.map(([key, label]) => [label, counts[key] ?? 0]));
    const apkCount = byId("androidDownloadCount");
    if (apkCount) apkCount.textContent = `${APP_DOWNLOAD.downloadCountLabel}: ${counts.androidDownloads ?? counts.appDownloads ?? 0}`;
  }

  if (onlineResult.status === "fulfilled" && !onlineResult.value.error) {
    const host = byId("adminOnlineUsers");
    const onlineUsers = onlineResult.value.data ?? [];
    if (host) {
      host.innerHTML = `<h3 class="admin-subheading">${escapeHtml(PRESENCE.labels.onlineList)} (${onlineUsers.length})</h3>` +
        (onlineUsers.length
          ? `<div class="admin-chip-row">${onlineUsers.map((person) =>
              `<span class="access-log-path">${person.username ? `@${escapeHtml(person.username)}` : escapeHtml(person.display_name || "Student")}</span>`).join("")}</div>`
          : `<p class="analytics-subtitle">${escapeHtml(PRESENCE.labels.onlineEmpty)}</p>`);
    }
  }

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
    result = await supabase.rpc(RPCS.getSiteTrafficAnalytics);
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
  lastTrafficAnalytics = data;
  byId("todayViews").textContent = data.today ?? 0;
  byId("weekViews").textContent = data.week ?? 0;
  byId("allViews").textContent = data.all ?? 0;
  if (byId("lifetimePageViews")) byId("lifetimePageViews").textContent = data.lifetimePageViews ?? 0;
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
  if (status) status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}. Totals are unique visits and lifetime page views are preserved forever; the page list shows last-7-days views.`;
}

async function exportTraffic() {
  try {
    // Reuse the analytics already on screen; only query if the
    // overview has not loaded yet.
    const data = lastTrafficAnalytics
      ?? (await supabase.rpc(RPCS.getSiteTrafficAnalytics)).data;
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
    <label class="settings-toggle-card"><input id="profileStatusSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="profileStatusSetting">${PROFILE_STATUS.labels.adminToggle}</button><span><strong>${PROFILE_STATUS.labels.adminTitle}</strong><small>${PROFILE_STATUS.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="profileStatusAdminStatus" role="status"></p>
    <div id="profileStatusStats"></div>
    <section class="admin-promote-card" aria-label="Promote user by Gmail">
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
      <div class="admin-data-actions admin-flush">
        <button type="button" id="refreshUsers">Refresh</button>
        <button type="button" id="exportUsers">Export CSV</button>
      </div>
    </div>
    <input id="usersAdminFilter" class="users-admin-filter" type="search" placeholder="Search by display name, @username, or email" aria-label="Search users">
    <div id="usersAdminList" class="users-admin-list"><p>Loading users...</p></div>
  `;
  byId("analyticsPanel").append(panel);

  byId("profileStatusSetting").addEventListener("change", async (event) => {
    const status = byId("profileStatusAdminStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.profileStatusEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? PROFILE_STATUS.labels.adminSaveFailed
      : event.target.checked ? PROFILE_STATUS.labels.adminOn : PROFILE_STATUS.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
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
    const { error } = await supabase.rpc(RPCS.adminSetUserRole, { p_email: email, p_role: role });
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
          <strong>${escapeHtml(adminIdentityName(user))}</strong>
          ${adminUsernamePill(user)}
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
  const [{ data, error }, statusSetting, statusStats] = await Promise.all([
    fetchAllRows((from, to) => supabase.rpc(RPCS.adminListUsers).range(from, to)),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.profileStatusEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminProfileStatusStats),
  ]);
  const statusToggle = byId("profileStatusSetting");
  if (statusToggle && !statusSetting.error) {
    statusToggle.checked = statusSetting.data?.value !== "false";
    syncToggleButtons(byId("usersAdminPanel"));
  }
  const statusStatsEl = byId("profileStatusStats");
  if (statusStatsEl) {
    const stats = statusStats.data ?? {};
    statusStatsEl.innerHTML = statusStats.error ? "" : statCards(
      PROFILE_STATUS.adminStats.map(([key, label]) => [label, stats[key] ?? 0]));
  }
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
      adminIdentityName(user),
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
    const { error } = await supabase.rpc(RPCS.adminDeleteUser, { target_user_id: user.id });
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

    const { error } = await supabase.rpc(RPCS.adminUpdateUserProfile, {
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
      ({ error: roleError } = await supabase.rpc(RPCS.adminSetUserRole, {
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
    <input id="accessLogsFilter" class="users-admin-filter" type="search" placeholder="Search all logs by name, @username, Gmail, or page path (e.g. /laundry)" aria-label="Search all access logs">
    <p id="accessLogsCount" class="access-logs-count" aria-live="polite"></p>
    <div id="accessLogsList" class="users-admin-list"><p>Loading access logs...</p></div>
    <div class="admin-data-actions access-logs-more-actions">
      <button type="button" id="loadMoreAccessLogs" hidden>Load more</button>
    </div>
  `;
  byId("analyticsPanel").append(panel);

  byId("refreshAccessLogs").addEventListener("click", () => void loadAccessLogs(true));
  byId("exportAccessLogs").addEventListener("click", () => void exportAccessLogs());
  byId("loadMoreAccessLogs").addEventListener("click", () => void loadAccessLogs(false, true));
  byId("accessLogsFilter").addEventListener("input", (event) => {
    window.clearTimeout(adminAccessLogsFilterTimer);
    adminAccessLogsFilterTimer = window.setTimeout(() => {
      adminAccessLogsQuery = event.target.value.trim();
      void loadAccessLogs(true);
    }, TIMEOUTS.debounceMs);
  });
  return panel;
}

function renderAccessLogs() {
  const list = byId("accessLogsList");
  if (!list) return;

  const count = byId("accessLogsCount");
  if (count) {
    count.textContent = adminAccessLogsTotal
      ? `Showing ${adminAccessLogs.length.toLocaleString("en-IN")} of ${adminAccessLogsTotal.toLocaleString("en-IN")} access logs${adminAccessLogsQuery ? " matching your search" : ""}.`
      : "";
  }
  const loadMore = byId("loadMoreAccessLogs");
  if (loadMore) {
    loadMore.hidden = adminAccessLogs.length >= adminAccessLogsTotal;
    loadMore.disabled = adminAccessLogsLoading;
    loadMore.textContent = adminAccessLogsLoading ? "Loading..." : "Load more";
  }

  if (!adminAccessLogs.length) {
    list.innerHTML = "<p>No matching access logs yet.</p>";
    return;
  }

  list.replaceChildren(
    ...adminAccessLogs.map((entry) => {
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
          <strong>${escapeHtml(adminIdentityName(entry))}</strong>
          ${adminUsernamePill(entry)}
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

async function fetchAccessLogsPage(offset, limit, query = adminAccessLogsQuery) {
  return supabase.rpc(RPCS.adminListAccessLogs, {
    p_limit: limit,
    p_offset: offset,
    p_search: query || null,
  });
}

async function loadAccessLogs(refresh = false, append = false) {
  const list = byId("accessLogsList");
  if (!list || (append && adminAccessLogsLoading) || (list.dataset.loaded === "true" && !refresh && !append)) return;
  if (append && adminAccessLogs.length >= adminAccessLogsTotal) return;

  const request = ++adminAccessLogsRequest;
  const offset = append ? adminAccessLogs.length : 0;
  adminAccessLogsLoading = true;
  if (!append) list.innerHTML = "<p>Loading access logs...</p>";
  renderAccessLogsCountOnly();

  const { data, error } = await fetchAccessLogsPage(offset, LIMITS.accessLogPageSize);
  if (request !== adminAccessLogsRequest) return;
  adminAccessLogsLoading = false;

  if (error) {
    const missing =
      ["PGRST202", "PGRST205", "42P01"].includes(error.code) ||
      /does not exist|schema cache/i.test(error.message ?? "");
    if (!append) {
      adminAccessLogs = [];
      adminAccessLogsTotal = 0;
      list.innerHTML = missing
        ? `<p>No access logs yet. Run <code>database/migrations/supabase-migration-access-logs-pagination.sql</code> in Supabase SQL Editor to start recording them.</p>`
        : `<p>Access logs could not be loaded: ${escapeHtml(error.message)}</p>`;
    }
    renderAccessLogsCountOnly();
    return;
  }

  const rows = data ?? [];
  adminAccessLogs = append ? [...adminAccessLogs, ...rows] : rows;
  adminAccessLogsTotal = Number(rows[0]?.total_count ?? (append ? adminAccessLogsTotal : rows.length));
  list.dataset.loaded = "true";
  renderAccessLogs();
}

function renderAccessLogsCountOnly() {
  const count = byId("accessLogsCount");
  if (count && adminAccessLogsTotal) {
    count.textContent = `Showing ${adminAccessLogs.length.toLocaleString("en-IN")} of ${adminAccessLogsTotal.toLocaleString("en-IN")} access logs${adminAccessLogsQuery ? " matching your search" : ""}.`;
  }
  const loadMore = byId("loadMoreAccessLogs");
  if (loadMore) {
    loadMore.hidden = adminAccessLogs.length >= adminAccessLogsTotal;
    loadMore.disabled = adminAccessLogsLoading;
    loadMore.textContent = adminAccessLogsLoading ? "Loading..." : "Load more";
  }
}

async function exportAccessLogs() {
  const button = byId("exportAccessLogs");
  if (!button || button.disabled) return;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = "Preparing export...";
  try {
    const all = [];
    let total = Number.POSITIVE_INFINITY;
    while (all.length < total) {
      const { data, error } = await fetchAccessLogsPage(
        all.length,
        LIMITS.accessLogExportBatchSize,
        adminAccessLogsQuery,
      );
      if (error) throw error;
      const rows = data ?? [];
      if (!rows.length) break;
      total = Number(rows[0]?.total_count ?? rows.length);
      all.push(...rows);
    }
    if (!all.length) return;
    downloadCsv(
      "thedayboard-access-logs.csv",
      ["Timestamp", "Display Name", "Username", "Email", "Page Path", "Session ID"],
      all.map((entry) => [
        new Date(entry.created_at).toISOString(),
        entry.display_name || "",
        entry.username ? `@${entry.username}` : "",
        entry.email || "",
        entry.page_path || "/",
        entry.session_id || "",
      ]),
    );
  } catch (error) {
    const list = byId("accessLogsList");
    if (list) list.insertAdjacentHTML("beforebegin", `<p>Access logs could not be exported: ${escapeHtml(error.message || error)}</p>`);
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

// --- Games Stats (game-wise leaderboards) ---

let adminGameStats = [];

const gameMetaEntries = () => Object.entries(GAMES.meta);

function gameBestLabel(meta, stat) {
  if (!stat || stat.best == null) return "—";
  return `${stat.best} ${meta.unit}`;
}

function gameLeaderboard(gameId, meta) {
  return adminGameStats
    .filter((entry) => entry.games[gameId]?.plays > 0)
    .sort((a, b) => {
      const sa = a.games[gameId];
      const sb = b.games[gameId];
      if (sa.best == null && sb.best != null) return 1;
      if (sb.best == null && sa.best != null) return -1;
      if (sa.best != null && sb.best != null && sa.best !== sb.best) {
        return meta.lowerBetter ? sa.best - sb.best : sb.best - sa.best;
      }
      return sb.plays - sa.plays
        || new Date(sb.lastPlayed) - new Date(sa.lastPlayed);
    });
}

function createGamesStatsPanel() {
  if (byId("gamesStatsPanel")) return byId("gamesStatsPanel");
  const panel = document.createElement("section");
  panel.id = "gamesStatsPanel";
  panel.className = "users-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">GAMES CORNER USAGE</p>
      <h2>Games stats</h2>
      <p>Game-wise leaderboards for all nine games — plays, best score and last played per player, ranked inside each game. Recorded when a signed-in user finishes a game.</p>
    </div>
    <div class="admin-data-actions">
      <button type="button" id="refreshGamesStats">Refresh stats</button>
      <button type="button" id="exportGamesStats">Export CSV</button>
    </div>
    <label class="settings-toggle-card"><input id="gamesMultiplayerSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesMultiplayerSetting">Multiplayer</button><span><strong>Live multiplayer challenges</strong><small>Challenge another @username and play the same game at the same time.</small></span></label>
    <p class="listen-status" id="gamesMultiplayerStatus" role="status"></p>
    <div id="gamesMultiplayerStats"></div>
    <label class="settings-toggle-card"><input id="gamesRematchSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesRematchSetting">Rematch</button><span><strong>Challenge rematch</strong><small>After a multiplayer result, a plain-text Rematch sends a fresh challenge for the same game to the same @username. Turning off hides Rematch; challenges themselves stay.</small></span></label>
    <p class="listen-status" id="gamesRematchStatus" role="status"></p>
    <div id="gamesRematchStats"></div>
    <label class="settings-toggle-card"><input id="gamesTeamChallengesSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesTeamChallengesSetting">${GAMES.teamChallenges.labels.adminToggle}</button><span><strong>${GAMES.teamChallenges.labels.adminTitle}</strong><small>${GAMES.teamChallenges.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="gamesTeamChallengesStatus" role="status"></p>
    <div id="gamesTeamChallengeStats"></div>
    <label class="settings-toggle-card"><input id="gamesTournamentsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesTournamentsSetting">Tournaments</button><span><strong>Weekly tournaments</strong><small>One tournament per game each week; best score that week ranks. Turning off hides the panel and blocks new entries; existing entries stay.</small></span></label>
    <p class="listen-status" id="gamesTournamentsStatus" role="status"></p>
    <div id="gamesTournamentStats"></div>
    <label class="settings-toggle-card"><input id="gamesStreaksSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesStreaksSetting">${GAMES.streaks.labels.adminToggle}</button><span><strong>${GAMES.streaks.labels.adminTitle}</strong><small>${GAMES.streaks.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="gamesStreaksStatus" role="status"></p>
    <div id="gamesStreakStats"></div>
    <label class="settings-toggle-card"><input id="gamesBestsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="gamesBestsSetting">${GAMES.personalBests.labels.adminToggle}</button><span><strong>${GAMES.personalBests.labels.adminTitle}</strong><small>${GAMES.personalBests.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="gamesBestsStatus" role="status"></p>
    <div id="gamesBestsStats"></div>
    <div id="gamesStatsSummary"></div>
    <div id="gamesLivePlayers"></div>
    <input id="gamesStatsFilter" class="users-admin-filter" type="search" placeholder="Filter by game, name or @username" aria-label="Filter games stats">
    <div id="gamesStatsList" class="games-stats-sections"><p>Loading games stats...</p></div>
  `;
  byId("analyticsPanel").append(panel);
  byId("refreshGamesStats").addEventListener("click", () => void loadGamesStats(true));
  byId("exportGamesStats").addEventListener("click", exportGamesStats);
  byId("gamesStatsFilter").addEventListener("input", renderGamesStats);
  bindToggleButtons(panel);
  byId("gamesMultiplayerSetting").addEventListener("change", async (event) => {
    const status = byId("gamesMultiplayerStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesMultiplayerEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? "Multiplayer setting could not save. Try again."
      : event.target.checked ? "Multiplayer challenges on." : "Multiplayer challenges off.";
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("gamesRematchSetting").addEventListener("change", async (event) => {
    const status = byId("gamesRematchStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesRematchEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? "Rematch setting could not save. Try again."
      : event.target.checked ? "Challenge rematch on." : "Challenge rematch off.";
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("gamesTeamChallengesSetting").addEventListener("change", async (event) => {
    const status = byId("gamesTeamChallengesStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesTeamChallengesEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? GAMES.teamChallenges.labels.adminSaveFailed
      : event.target.checked ? GAMES.teamChallenges.labels.adminOn : GAMES.teamChallenges.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("gamesTournamentsSetting").addEventListener("change", async (event) => {
    const status = byId("gamesTournamentsStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesTournamentsEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? "Tournaments setting could not save. Try again."
      : event.target.checked ? "Weekly tournaments on." : "Weekly tournaments off.";
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("gamesBestsSetting").addEventListener("change", async (event) => {
    const status = byId("gamesBestsStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesPersonalBestsEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? GAMES.personalBests.labels.adminSaveFailed
      : event.target.checked ? GAMES.personalBests.labels.adminOn : GAMES.personalBests.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("gamesStreaksSetting").addEventListener("change", async (event) => {
    const status = byId("gamesStreaksStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.gamesStreaksEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error ? GAMES.streaks.labels.adminSaveFailed
      : event.target.checked ? GAMES.streaks.labels.adminOn : GAMES.streaks.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  return panel;
}

function renderGamesStats() {
  const list = byId("gamesStatsList");
  if (!list) return;
  const q = byId("gamesStatsFilter")?.value.trim().toLowerCase() || "";
  const sections = [];
  for (const [gameId, meta] of gameMetaEntries()) {
    const board = gameLeaderboard(gameId, meta);
    const gameMatches = !q || meta.name.toLowerCase().includes(q);
    const rows = board.filter((entry) => gameMatches
      || `${entry.display_name || ""} ${entry.username ? `@${entry.username}` : ""}`.toLowerCase().includes(q));
    if (q && !rows.length) continue;
    const totalPlays = board.reduce((sum, entry) => sum + entry.games[gameId].plays, 0);
    const section = document.createElement("section");
    section.className = "games-stats-section";
    const heading = document.createElement("div");
    heading.className = "games-stats-section-head";
    heading.innerHTML = `
      <h3>${escapeHtml(meta.icon)} ${escapeHtml(meta.name)}</h3>
      <span>${totalPlays} plays · ${board.length} ${board.length === 1 ? "player" : "players"}</span>
    `;
    section.append(heading);
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "games-stats-empty";
      empty.textContent = "No plays yet.";
      section.append(empty);
    }
    rows.forEach((entry) => {
      const stat = entry.games[gameId];
      const row = document.createElement("div");
      row.className = "access-log-row games-stats-row";
      const rank = document.createElement("span");
      rank.className = "games-stats-rank";
      rank.textContent = `#${board.indexOf(entry) + 1}`;
      const identity = document.createElement("div");
      identity.className = "admin-user-identity";
      identity.append(renderAvatarElement(entry.avatar_url, getInitials(entry.display_name, entry.username, "")));
      const copy = document.createElement("div");
      copy.className = "admin-user-copy";
      copy.innerHTML = `
        <div class="admin-user-headline">
          <strong>${escapeHtml(adminIdentityName(entry))}</strong>
          ${adminUsernamePill(entry)}
        </div>
        <small>last played ${escapeHtml(stat.lastPlayedLabel)}</small>
      `;
      identity.append(copy);
      const metaPills = document.createElement("div");
      metaPills.className = "games-stats-meta";
      metaPills.innerHTML = `
        <span class="access-log-path">${stat.plays} plays</span>
        <span class="access-log-path">best ${escapeHtml(gameBestLabel(meta, stat))}</span>
      `;
      row.append(rank, identity, metaPills);
      section.append(row);
    });
    sections.push(section);
  }
  if (!sections.length) {
    list.innerHTML = "<p>No games match that filter.</p>";
    return;
  }
  list.replaceChildren(...sections);
}

async function loadGamesStats(refresh = false) {
  const list = byId("gamesStatsList");
  if (!list || (list.dataset.loaded === "true" && !refresh)) return;
  list.innerHTML = "<p>Loading games stats...</p>";
  // Lifetime aggregates, not raw events: totals/leaderboards stay
  // unchanged even if old game detail is ever cleaned.
  const [aggregateResult, lifetimeResult, multiplayerSetting, upgradeStats,
    tournamentsSetting, tournamentStats, rematchSetting, rematchStats,
    streaksSetting, streakStats, bestsSetting, bestsStats,
    teamSetting, teamStats] = await Promise.all([
    fetchAllRows((from, to) => supabase.rpc(RPCS.adminGamePlayerStats).range(from, to)),
    supabase.rpc(RPCS.adminLifetimeStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesMultiplayerEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminUpgradeStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesTournamentsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminGameTournamentStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesRematchEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminGameRematchStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesStreaksEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminGameStreakStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesPersonalBestsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminGamePersonalBestStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.gamesTeamChallengesEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminGameTeamChallengeStats),
  ]);
  const multiplayerToggle = byId("gamesMultiplayerSetting");
  if (multiplayerToggle && !multiplayerSetting.error) {
    multiplayerToggle.checked = multiplayerSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const tournamentsToggle = byId("gamesTournamentsSetting");
  if (tournamentsToggle && !tournamentsSetting.error) {
    tournamentsToggle.checked = tournamentsSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const tournamentStatsEl = byId("gamesTournamentStats");
  if (tournamentStatsEl) {
    const stats = tournamentStats.data ?? {};
    tournamentStatsEl.innerHTML = tournamentStats.error ? "" : statCards([
      ["Tournament entries", stats.tournamentEntriesTotal ?? 0],
      ["Entries today", stats.tournamentEntriesToday ?? 0],
      ["Entries this week", stats.tournamentEntriesThisWeek ?? 0],
      ["Participants this week", stats.tournamentParticipantsThisWeek ?? 0],
      ["Games entered this week", stats.tournamentGamesThisWeek ?? 0],
    ]);
  }
  const rematchToggle = byId("gamesRematchSetting");
  if (rematchToggle && !rematchSetting.error) {
    rematchToggle.checked = rematchSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const rematchStatsEl = byId("gamesRematchStats");
  if (rematchStatsEl) {
    const stats = rematchStats.data ?? {};
    rematchStatsEl.innerHTML = rematchStats.error ? "" : statCards([
      ["Rematches", stats.rematchesTotal ?? 0],
      ["Rematches today", stats.rematchesToday ?? 0],
      ["Pending rematches", stats.rematchesPending ?? 0],
      ["Players who rematched", stats.rematchPlayers ?? 0],
    ]);
  }
  const streaksToggle = byId("gamesStreaksSetting");
  if (streaksToggle && !streaksSetting.error) {
    streaksToggle.checked = streaksSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const streakStatsEl = byId("gamesStreakStats");
  if (streakStatsEl) {
    const stats = streakStats.data ?? {};
    streakStatsEl.innerHTML = streakStats.error ? "" : statCards(
      GAMES.streaks.adminStats.map(([key, label]) => [label, stats[key] ?? 0]));
  }
  const bestsToggle = byId("gamesBestsSetting");
  if (bestsToggle && !bestsSetting.error) {
    bestsToggle.checked = bestsSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const bestsStatsEl = byId("gamesBestsStats");
  if (bestsStatsEl) {
    const stats = bestsStats.data ?? {};
    bestsStatsEl.innerHTML = bestsStats.error ? "" : statCards(
      GAMES.personalBests.adminStats.map(([key, label]) => [label, stats[key] ?? 0]));
  }
  const teamToggle = byId("gamesTeamChallengesSetting");
  if (teamToggle && !teamSetting.error) {
    teamToggle.checked = teamSetting.data?.value !== "false";
    syncToggleButtons(byId("gamesStatsPanel"));
  }
  const teamStatsEl = byId("gamesTeamChallengeStats");
  if (teamStatsEl) {
    const stats = teamStats.data ?? {};
    teamStatsEl.innerHTML = teamStats.error ? "" : statCards(
      GAMES.teamChallenges.adminStats.map(([key, label]) => [label, stats[key] ?? 0]));
  }
  const multiplayerStats = byId("gamesMultiplayerStats");
  if (multiplayerStats) {
    const stats = upgradeStats.data ?? {};
    multiplayerStats.innerHTML = upgradeStats.error ? "" : statCards([
      ["Challenges", stats.challenges ?? 0], ["Challenges today", stats.challengesToday ?? 0],
      ["Pending now", stats.challengesPending ?? 0], ["Live now", stats.challengesActive ?? 0],
      ["Completed", stats.challengesCompleted ?? 0], ["Accepted", stats.challengesAccepted ?? 0],
      ["Declined", stats.challengesDeclined ?? 0],
    ]);
  }
  if (aggregateResult.error) {
    list.innerHTML = `<p>Games stats could not be loaded: ${escapeHtml(aggregateResult.error.message)}</p>`;
    return;
  }
  const byUser = new Map();
  for (const row of aggregateResult.data ?? []) {
    const meta = GAMES.meta[row.game];
    if (!meta) continue;
    const entry = byUser.get(row.user_id) ?? {
      user_id: row.user_id,
      display_name: row.display_name,
      username: row.username,
      avatar_url: row.avatar_url,
      totalPlays: 0,
      lastPlayed: row.last_played_at,
      games: {},
    };
    const plays = Number(row.plays) || 0;
    const wins = Number(row.wins) || 0;
    entry.totalPlays += plays;
    if (row.last_played_at > entry.lastPlayed) entry.lastPlayed = row.last_played_at;
    entry.games[row.game] = {
      plays,
      wins,
      best: meta.winsBest ? wins : (meta.lowerBetter ? row.min_score : row.max_score),
      lastPlayed: row.last_played_at,
    };
    byUser.set(row.user_id, entry);
  }
  const label = (value) => new Date(value).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
  adminGameStats = [...byUser.values()].map((entry) => ({
    ...entry,
    lastPlayedLabel: label(entry.lastPlayed),
    games: Object.fromEntries(Object.entries(entry.games).map(([gameId, stat]) => [
      gameId, { ...stat, lastPlayedLabel: label(stat.lastPlayed) },
    ])),
  }));
  list.dataset.loaded = "true";
  renderGamesStats();
  void renderGamesSummary(lifetimeResult.data?.games ?? {});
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

async function renderGamesSummary(gamesSummary) {
  const summary = byId("gamesStatsSummary");
  const live = byId("gamesLivePlayers");
  if (!summary) return;
  const perGame = gamesSummary.perGame ?? {};
  const perGameCards = gameMetaEntries().flatMap(([gameId, meta]) => {
    const board = gameLeaderboard(gameId, meta);
    const leader = board[0];
    return [
      [`${meta.name} plays`, perGame[gameId] ?? board.reduce((sum, entry) => sum + entry.games[gameId].plays, 0)],
      [`Best ${meta.name}`, leader
        ? `${gameBestLabel(meta, leader.games[gameId])} · ${identityLabel(leader, "Player")}` : "—"],
    ];
  });
  const trend = (gamesSummary.trend7d ?? []).map((row) => ({
    label: new Date(`${row.day}T00:00:00`).toLocaleDateString("en-IN", { weekday: "narrow" }),
    count: Number(row.count) || 0,
  }));
  summary.innerHTML = `
    <details class="admin-collapsible"><summary>Summary</summary><div>
    ${statCards([
      ["Total plays", gamesSummary.total ?? 0],
      ["Plays today", gamesSummary.today ?? 0],
      ["Plays (7 days)", gamesSummary.week ?? 0],
      ["Players", gamesSummary.players ?? 0],
      ...perGameCards,
    ])}
    <h3 class="admin-subheading">Plays, last 7 days</h3>
    ${trendBars(trend)}
    </div></details>`;
  if (live) {
    const { data: presence } = await supabase.from(TABLES.gamePresence)
      .select("user_id, display_name, game, last_seen_at")
      .gt("last_seen_at", new Date(Date.now() - 90 * 1000).toISOString())
      .order("last_seen_at", { ascending: false });
    live.innerHTML = `<h3 class="admin-subheading">Playing now (${presence?.length ?? 0})</h3>
      <div class="admin-chip-row">${(presence ?? []).map((person) =>
        `<span class="access-log-path">${escapeHtml(person.display_name)} · ${escapeHtml(GAMES.meta[person.game]?.name || "choosing a game")}</span>`).join("") || "<span>Nobody in Games right now.</span>"}</div>`;
  }
}

function exportGamesStats() {
  if (!adminGameStats.length) return;
  const rows = gameMetaEntries().flatMap(([gameId, meta]) =>
    gameLeaderboard(gameId, meta).map((entry, index) => {
      const stat = entry.games[gameId];
      return [
        meta.name, index + 1, adminIdentityName(entry), entry.username || "",
        stat.plays, stat.best ?? "", meta.unit, stat.wins,
        new Date(stat.lastPlayed).toISOString(),
      ];
    }));
  downloadCsv(
    "thedayboard-games-stats.csv",
    ["Game", "Rank", "Display Name", "Username", "Plays", "Best", "Unit", "Wins", "Last Played"],
    rows,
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
    <label class="settings-toggle-card"><input id="jamMiniPlayerSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamMiniPlayerSetting">Handy bar</button><span><strong>Jam handy bar on other sections</strong><small>Right-side vertical controls while in a room; music keeps playing outside Jam.</small></span></label>
    <p class="listen-status" id="jamMiniPlayerStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamMultiSpeakerSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamMultiSpeakerSetting">Surround</button><span><strong>Jam Surround</strong><small>Embedded YouTube search/player below Create/Join, with advanced all-speaker playback and EQ.</small></span></label>
    <p class="listen-status" id="jamMultiSpeakerStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamLiveRoomsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamLiveRoomsSetting">Live rooms</button><span><strong>Jam Live Rooms</strong><small>Hosts can make a room public so anyone signed in can discover and join it.</small></span></label>
    <p class="listen-status" id="jamLiveRoomsStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamLyricsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamLyricsSetting">Lyrics</button><span><strong>Jam synced lyrics / karaoke</strong><small>Free LRCLIB lyrics highlighted in time with the room song.</small></span></label>
    <p class="listen-status" id="jamLyricsStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamQueueVotingSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamQueueVotingSetting">Queue voting</button><span><strong>Jam queue song voting</strong><small>Members vote for queued songs; the most-voted song plays next.</small></span></label>
    <p class="listen-status" id="jamQueueVotingStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamQueueDragSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamQueueDragSetting">Drag reorder</button><span><strong>Jam queue drag to reorder</strong><small>Drag handle on queued songs; up/down buttons stay either way.</small></span></label>
    <p class="listen-status" id="jamQueueDragStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamQueueAgainSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamQueueAgainSetting">Queue again</button><span><strong>Jam queue again</strong><small>One-tap re-queue from Recently played; off hides the buttons.</small></span></label>
    <p class="listen-status" id="jamQueueAgainStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamReplaySetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamReplaySetting">Play again</button><span><strong>Jam play again</strong><small>One-tap restart of the current song for everyone; off hides the button.</small></span></label>
    <p class="listen-status" id="jamReplayStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamSleepTimerSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamSleepTimerSetting">Sleep timer</button><span><strong>Jam sleep timer</strong><small>15/30/60 minute timer in Jam controls that pauses the room when it ends, as long as whoever set it is still in the room. Off hides the controls and a pending timer will not pause.</small></span></label>
    <p class="listen-status" id="jamSleepTimerStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamMyHistorySetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamMyHistorySetting">My history</button><span><strong>Jam Recently played by you</strong><small>Personal list on the Jam page of songs each person queued or played, across rooms. Off hides the list and stops new entries being recorded.</small></span></label>
    <p class="listen-status" id="jamMyHistoryStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamHistorySearchSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamHistorySearchSetting">${LISTENING.myHistory.search.adminToggleLabel}</button><span><strong>${LISTENING.myHistory.search.adminToggleTitle}</strong><small>${LISTENING.myHistory.search.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="jamHistorySearchStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamQueuePlayNextSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamQueuePlayNextSetting">Play next</button><span><strong>Jam queue Play next</strong><small>Any member can tap Play next on a queued song so it plays after the current one, ahead of queue votes for that one song; voting picks up again after it. Off hides Play next and a set song no longer jumps ahead.</small></span></label>
    <p class="listen-status" id="jamQueuePlayNextStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamPlaylistsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamPlaylistsSetting">${LISTENING.playlists.labels.adminToggle}</button><span><strong>${LISTENING.playlists.labels.adminTitle}</strong><small>${LISTENING.playlists.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="jamPlaylistsStatus" role="status"></p>
    <label class="settings-toggle-card"><input id="jamInChatSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="jamInChatSetting">${MESSAGES.jamInChat.labels.adminToggle}</button><span><strong>${MESSAGES.jamInChat.labels.adminTitle}</strong><small>${MESSAGES.jamInChat.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="jamInChatStatus" role="status"></p>
    <div class="admin-data-actions">
      <button type="button" id="refreshJamAdmin">Refresh</button>
    </div>
    <div id="jamStatsSummary"></div>
    <div id="jamRoomsList" class="users-admin-list"><p>Loading Jam rooms...</p></div>
  `;
  byId("analyticsPanel").append(panel);
  byId("refreshJamAdmin").addEventListener("click", () => void loadJamAdmin(true));
  bindToggleButtons(panel);
  byId("jamMiniPlayerSetting").addEventListener("change", async (event) => {
    const status = byId("jamMiniPlayerStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.jamMiniPlayerEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? "Handy bar setting could not save. Try again."
      : event.target.checked ? "Handy bar on." : "Handy bar off.";
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("jamMultiSpeakerSetting").addEventListener("change", async (event) => {
    const status = byId("jamMultiSpeakerStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.jamMultiSpeakerEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? "Surround setting could not save. Try again."
      : event.target.checked ? "Surround on." : "Surround off.";
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  for (const [id, statusId, key, label] of [
    ["jamLiveRoomsSetting", "jamLiveRoomsStatus", SITE_SETTING_KEYS.jamLiveRoomsEnabled, "Live rooms"],
    ["jamLyricsSetting", "jamLyricsStatus", SITE_SETTING_KEYS.jamLyricsEnabled, "Lyrics"],
    ["jamQueueVotingSetting", "jamQueueVotingStatus", SITE_SETTING_KEYS.jamQueueVotingEnabled, "Queue voting"],
    ["jamQueueDragSetting", "jamQueueDragStatus", SITE_SETTING_KEYS.jamQueueDragEnabled, "Drag reorder"],
    ["jamQueueAgainSetting", "jamQueueAgainStatus", SITE_SETTING_KEYS.jamQueueAgainEnabled, "Queue again"],
    ["jamReplaySetting", "jamReplayStatus", SITE_SETTING_KEYS.jamReplayEnabled, "Play again"],
    ["jamSleepTimerSetting", "jamSleepTimerStatus", SITE_SETTING_KEYS.jamSleepTimerEnabled, "Sleep timer"],
    ["jamMyHistorySetting", "jamMyHistoryStatus", SITE_SETTING_KEYS.jamMyHistoryEnabled, "My history"],
    ["jamHistorySearchSetting", "jamHistorySearchStatus", SITE_SETTING_KEYS.jamHistorySearchEnabled, LISTENING.myHistory.search.adminToggleLabel],
    ["jamQueuePlayNextSetting", "jamQueuePlayNextStatus", SITE_SETTING_KEYS.jamQueuePlayNextEnabled, "Play next"],
    ["jamPlaylistsSetting", "jamPlaylistsStatus", SITE_SETTING_KEYS.jamPlaylistsEnabled, "Playlists"],
    ["jamInChatSetting", "jamInChatStatus", SITE_SETTING_KEYS.jamInChatEnabled, MESSAGES.jamInChat.labels.adminToggle],
  ]) {
    byId(id).addEventListener("change", async (event) => {
      const status = byId(statusId);
      const error = await saveSiteSettingsPairs([{ key, value: String(event.target.checked) }]);
      if (status) status.textContent = error ? `${label} setting could not save. Try again.`
        : event.target.checked ? `${label} on.` : `${label} off.`;
      if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
    });
  }
  // Realtime: reload when rooms or membership change.
  jamAdminChannel = supabase.channel(CHANNELS.adminJam)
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
  jamReloadTimer = setTimeout(() => void loadJamAdmin(true), LISTENING.adminReloadMs);
}

// Jam is YouTube-only; label comes from the central Jam config.
const JAM_PROVIDER_LABEL = LISTENING.search.label;

async function loadJamAdmin(refresh = false) {
  const list = byId("jamRoomsList");
  const summary = byId("jamStatsSummary");
  if (!list || (list.dataset.loaded === "true" && !refresh)) return;
  const [roomsResult, statsResult, miniResult, multiResult, multiStatsResult, liveRoomsResult, lyricsResult, upgradeStats, queueVotingResult, queueDragResult, queueVoteStats, queueAgainResult, queueAgainStats, replayResult, replayStats, sleepTimerResult, sleepTimerStats, myHistoryResult, myHistoryStats, historySearchResult, historySearchStats, playNextResult, playNextStats, playlistsResult, playlistStats, jamInChatResult, jamInChatStats] = await Promise.all([
    fetchAllRows((from, to) => supabase.rpc(RPCS.adminJamRooms).range(from, to)),
    supabase.rpc(RPCS.adminJamStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamMiniPlayerEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamMultiSpeakerEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamMultiSpeakerStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamLiveRoomsEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamLyricsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminUpgradeStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamQueueVotingEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamQueueDragEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamQueueVoteStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamQueueAgainEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamQueueAgainStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamReplayEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamReplayStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamSleepTimerEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamSleepTimerStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamMyHistoryEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamMyHistoryStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamHistorySearchEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamHistorySearchStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamQueuePlayNextEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamQueuePlayNextStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamPlaylistsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamPlaylistStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamInChatEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminJamInChatStats),
  ]);
  for (const [id, result] of [["jamLiveRoomsSetting", liveRoomsResult], ["jamLyricsSetting", lyricsResult],
    ["jamQueueVotingSetting", queueVotingResult], ["jamQueueDragSetting", queueDragResult],
    ["jamQueueAgainSetting", queueAgainResult], ["jamReplaySetting", replayResult],
    ["jamSleepTimerSetting", sleepTimerResult],
    ["jamMyHistorySetting", myHistoryResult],
    ["jamHistorySearchSetting", historySearchResult],
    ["jamQueuePlayNextSetting", playNextResult],
    ["jamPlaylistsSetting", playlistsResult],
    ["jamInChatSetting", jamInChatResult]]) {
    const toggle = byId(id);
    if (toggle && !result.error) toggle.checked = result.data?.value !== "false";
  }
  syncToggleButtons(byId("jamAdminPanel"));
  const multiToggle = byId("jamMultiSpeakerSetting");
  if (multiToggle && !multiResult.error) {
    multiToggle.checked = multiResult.data?.value !== "false";
    syncToggleButtons(byId("jamAdminPanel"));
  }
  const miniToggle = byId("jamMiniPlayerSetting");
  if (miniToggle && !miniResult.error) {
    miniToggle.checked = miniResult.data?.value !== "false";
    syncToggleButtons(byId("jamAdminPanel"));
  }
  if (roomsResult.error || statsResult.error) {
    list.innerHTML = `<p>Jam admin could not load: ${escapeHtml(
      (roomsResult.error || statsResult.error).message)}</p>`;
    return;
  }
  const stats = statsResult.data ?? {};
  summary.innerHTML = `
    <details class="admin-collapsible"><summary>Summary</summary><div>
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
      ["Surround uses", multiStatsResult.data?.uses ?? 0],
      ["Surround YouTube", multiStatsResult.data?.youtubeUses ?? 0],
      ["Surround file", multiStatsResult.data?.fileUses ?? 0],
      ["Surround tab audio", multiStatsResult.data?.tabUses ?? 0],
      ["Surround outputs", multiStatsResult.data?.outputsTotal ?? 0],
      ["Public rooms now", upgradeStats.data?.publicRoomsNow ?? 0],
      ["Rooms made public", upgradeStats.data?.roomsMadePublic ?? 0],
      ["Lyrics uses", upgradeStats.data?.lyricsUses ?? 0],
      ["Lyrics found", upgradeStats.data?.lyricsFound ?? 0],
      ["Lyrics not found", upgradeStats.data?.lyricsNotFound ?? 0],
      ["Queue song votes", queueVoteStats.data?.queueVotesTotal ?? 0],
      ["Queue votes today", queueVoteStats.data?.queueVotesToday ?? 0],
      ["Queue votes now", queueVoteStats.data?.queueVotesNow ?? 0],
      ["Rooms with queue votes", queueVoteStats.data?.roomsWithQueueVotesNow ?? 0],
      ["Queued again", queueAgainStats.data?.queueAgainTotal ?? 0],
      ["Queued again today", queueAgainStats.data?.queueAgainToday ?? 0],
      ["Played again", replayStats.data?.replayTotal ?? 0],
      ["Played again today", replayStats.data?.replayToday ?? 0],
      ["Sleep timers set", sleepTimerStats.data?.sleepTimerTotal ?? 0],
      ["Sleep timers today", sleepTimerStats.data?.sleepTimerToday ?? 0],
      ["Sleep timers active now", sleepTimerStats.data?.sleepTimerActiveNow ?? 0],
      ["My history entries", myHistoryStats.data?.myHistoryTotal ?? 0],
      ["My history entries today", myHistoryStats.data?.myHistoryToday ?? 0],
      ["People with Jam history", myHistoryStats.data?.myHistoryPeople ?? 0],
      ...LISTENING.myHistory.search.adminStats.map(([key, label]) =>
        [label, historySearchStats.data?.[key] ?? 0]),
      ["Play next set", playNextStats.data?.playNextTotal ?? 0],
      ["Play next today", playNextStats.data?.playNextToday ?? 0],
      ["Play next set now", playNextStats.data?.playNextNow ?? 0],
      ["Rooms with Play next", playNextStats.data?.roomsWithPlayNextNow ?? 0],
      ...LISTENING.playlists.adminStats.map(([key, label]) =>
        [label, playlistStats.data?.[key] ?? 0]),
      ...MESSAGES.jamInChat.adminStats.map(([key, label]) =>
        [label, jamInChatStats.data?.[key] ?? 0]),
    ])}
    <h3 class="admin-subheading">Top tracks</h3>
    <div class="admin-chip-row">${(stats.top_tracks ?? []).map((row) =>
      `<span class="access-log-path">${escapeHtml(JAM_PROVIDER_LABEL)} · ${escapeHtml(row.track_title || row.track_url)} · ${row.plays}×</span>`).join("") || "<span>No tracks yet.</span>"}</div>
    <h3 class="admin-subheading">Top hosts</h3>
    <div class="admin-chip-row">${(stats.top_hosts ?? []).map((row) =>
      `<span class="access-log-path">${escapeHtml(row.host_name)} · ${row.rooms} rooms</span>`).join("") || "<span>No rooms yet.</span>"}</div>
    <h3 class="admin-subheading">Rooms created, last 7 days</h3>
    ${trendBars(last7Days(
      (stats.trend_7d ?? []).flatMap((row) =>
        Array.from({ length: Number(row.rooms || 0) }, () => ({ day: row.day }))),
      (event) => event.day))}</div></details>`;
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
          <span class="access-log-path">${room.is_playing ? "Playing" : "Paused"}${room.provider ? ` · ${escapeHtml(JAM_PROVIDER_LABEL)}` : ""}</span>
          <span class="access-log-path">${room.is_public ? "Public" : "Private"}</span>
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
      const { error } = await supabase.rpc(RPCS.adminCloseJamRoom, { p_code: code });
      if (error) { button.disabled = false; alert(`Could not close the room: ${error.message}`); return; }
      void loadJamAdmin(true);
    }));
  list.dataset.loaded = "true";
}

// --- Clubs share + interest control ---

function createClubsPanel() {
  if (byId("clubsAdminPanel")) return byId("clubsAdminPanel");
  const panel = document.createElement("section");
  panel.id = "clubsAdminPanel";
  panel.className = "clubs-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">CLUB DIRECTORY</p>
      <h2>Clubs control</h2>
      <p>Share-link button, I\u2019m interested toggle and announcements on each club card (interest counts stay in Admin stats only, never public; announcements are posted by admins and seen only by people interested in that club); shared links open the Clubs page scrolled to that club.</p>
    </div>
    <label class="settings-toggle-card"><input id="clubsShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="clubsShareSetting">${CLUBS_SHARE.adminToggleLabel}</button><span><strong>${CLUBS_SHARE.adminToggleTitle}</strong><small>${CLUBS_SHARE.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="clubsShareStatus" role="status"></p>
    <div id="clubsShareStats"></div>
    <label class="settings-toggle-card"><input id="clubsInterestSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="clubsInterestSetting">${CLUBS_INTEREST.adminToggleLabel}</button><span><strong>${CLUBS_INTEREST.adminToggleTitle}</strong><small>${CLUBS_INTEREST.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="clubsInterestStatus" role="status"></p>
    <div id="clubsInterestStats"></div>
    <label class="settings-toggle-card"><input id="clubsAnnouncementsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="clubsAnnouncementsSetting">${CLUBS.announcements.adminToggleLabel}</button><span><strong>${CLUBS.announcements.adminToggleTitle}</strong><small>${CLUBS.announcements.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="clubsAnnouncementsStatus" role="status"></p>
    <div id="clubsAnnouncementsStats"></div>
  `;
  byId("analyticsPanel").append(panel);
  bindToggleButtons(panel);
  byId("clubsShareSetting").addEventListener("change", async (event) => {
    const status = byId("clubsShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.clubsShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? CLUBS_SHARE.adminSaveFailed
      : event.target.checked
        ? CLUBS_SHARE.adminOn
        : CLUBS_SHARE.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("clubsInterestSetting").addEventListener("change", async (event) => {
    const status = byId("clubsInterestStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.clubsInterestEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? CLUBS_INTEREST.adminSaveFailed
      : event.target.checked
        ? CLUBS_INTEREST.adminOn
        : CLUBS_INTEREST.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("clubsAnnouncementsSetting").addEventListener("change", async (event) => {
    const status = byId("clubsAnnouncementsStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.clubsAnnouncementsEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? CLUBS.announcements.adminSaveFailed
      : event.target.checked
        ? CLUBS.announcements.adminOn
        : CLUBS.announcements.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  return panel;
}

async function loadClubsAdmin() {
  const [shareSetting, shareStats, interestSetting, interestStats, announcementsSetting, announcementsStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.clubsShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminClubsShareStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.clubsInterestEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminClubsInterestStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.clubsAnnouncementsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminClubAnnouncementsStats),
  ]);
  const shareToggle = byId("clubsShareSetting");
  if (shareToggle && !shareSetting.error) {
    shareToggle.checked = shareSetting.data?.value !== "false";
    syncToggleButtons(byId("clubsAdminPanel"));
  }
  const shareStatsBox = byId("clubsShareStats");
  if (shareStatsBox) {
    shareStatsBox.innerHTML = statCards(
      CLUBS_SHARE.adminStats.map(
        ([key, label]) => [label, shareStats.data?.[key] ?? 0]));
  }
  const interestToggle = byId("clubsInterestSetting");
  if (interestToggle && !interestSetting.error) {
    interestToggle.checked = interestSetting.data?.value !== "false";
    syncToggleButtons(byId("clubsAdminPanel"));
  }
  const interestStatsBox = byId("clubsInterestStats");
  if (interestStatsBox) {
    interestStatsBox.innerHTML = statCards(
      CLUBS_INTEREST.adminStats.map(
        ([key, label]) => [label, interestStats.data?.[key] ?? 0]));
  }
  const announcementsToggle = byId("clubsAnnouncementsSetting");
  if (announcementsToggle && !announcementsSetting.error) {
    announcementsToggle.checked = announcementsSetting.data?.value !== "false";
    syncToggleButtons(byId("clubsAdminPanel"));
  }
  const announcementsStatsBox = byId("clubsAnnouncementsStats");
  if (announcementsStatsBox) {
    announcementsStatsBox.innerHTML = statCards(
      CLUBS.announcements.adminStats.map(
        ([key, label]) => [label, announcementsStats.data?.[key] ?? 0]));
  }
}

// --- Split & Spend share control ---

function createSplitPanel() {
  if (byId("splitAdminPanel")) return byId("splitAdminPanel");
  const panel = document.createElement("section");
  panel.id = "splitAdminPanel";
  panel.className = "split-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">SPLIT &amp; SPEND</p>
      <h2>Split &amp; Spend control</h2>
      <p>Share/copy button for the settle-up summary, the settle nudge in the Balances list, named split groups with group balances, and weekly/monthly recurring shared expenses. Whole-feature and shared-expense switches stay in Feature Toggles.</p>
    </div>
    <label class="settings-toggle-card"><input id="splitShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="splitShareSetting">${SPLIT_SHARE.adminToggleLabel}</button><span><strong>${SPLIT_SHARE.adminToggleTitle}</strong><small>${SPLIT_SHARE.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="splitShareStatus" role="status"></p>
    <div id="splitShareStats"></div>
    <label class="settings-toggle-card"><input id="splitNudgeSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="splitNudgeSetting">${SPLIT_NUDGE.adminToggleLabel}</button><span><strong>${SPLIT_NUDGE.adminToggleTitle}</strong><small>${SPLIT_NUDGE.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="splitNudgeStatus" role="status"></p>
    <div id="splitNudgeStats"></div>
    <label class="settings-toggle-card"><input id="splitGroupsSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="splitGroupsSetting">${SPLIT_GROUPS.labels.adminToggle}</button><span><strong>${SPLIT_GROUPS.labels.adminTitle}</strong><small>${SPLIT_GROUPS.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="splitGroupsStatus" role="status"></p>
    <div id="splitGroupsStats"></div>
    <label class="settings-toggle-card"><input id="splitRecurringSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="splitRecurringSetting">${SPLIT_RECURRING.labels.adminToggle}</button><span><strong>${SPLIT_RECURRING.labels.adminTitle}</strong><small>${SPLIT_RECURRING.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="splitRecurringStatus" role="status"></p>
    <div id="splitRecurringStats"></div>
  `;
  byId("analyticsPanel").append(panel);
  bindToggleButtons(panel);
  byId("splitShareSetting").addEventListener("change", async (event) => {
    const status = byId("splitShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.splitShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? SPLIT_SHARE.adminSaveFailed
      : event.target.checked
        ? SPLIT_SHARE.adminOn
        : SPLIT_SHARE.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("splitNudgeSetting").addEventListener("change", async (event) => {
    const status = byId("splitNudgeStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.splitNudgeEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? SPLIT_NUDGE.adminSaveFailed
      : event.target.checked
        ? SPLIT_NUDGE.adminOn
        : SPLIT_NUDGE.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("splitGroupsSetting").addEventListener("change", async (event) => {
    const status = byId("splitGroupsStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.splitGroupsEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? SPLIT_GROUPS.labels.adminSaveFailed
      : event.target.checked
        ? SPLIT_GROUPS.labels.adminOn
        : SPLIT_GROUPS.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("splitRecurringSetting").addEventListener("change", async (event) => {
    const status = byId("splitRecurringStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.splitRecurringEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? SPLIT_RECURRING.labels.adminSaveFailed
      : event.target.checked
        ? SPLIT_RECURRING.labels.adminOn
        : SPLIT_RECURRING.labels.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  return panel;
}

async function loadSplitAdmin() {
  const [shareSetting, shareStats, nudgeSetting, nudgeStats,
    groupsSetting, groupsStats, recurringSetting, recurringStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.splitShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminSplitShareStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.splitNudgeEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminSplitNudgeStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.splitGroupsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminSplitGroupStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.splitRecurringEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminSplitRecurringStats),
  ]);
  const shareToggle = byId("splitShareSetting");
  if (shareToggle && !shareSetting.error) {
    shareToggle.checked = shareSetting.data?.value !== "false";
    syncToggleButtons(byId("splitAdminPanel"));
  }
  const shareStatsBox = byId("splitShareStats");
  if (shareStatsBox) {
    shareStatsBox.innerHTML = statCards(
      SPLIT_SHARE.adminStats.map(
        ([key, label]) => [label, shareStats.data?.[key] ?? 0]));
  }
  const nudgeToggle = byId("splitNudgeSetting");
  if (nudgeToggle && !nudgeSetting.error) {
    nudgeToggle.checked = nudgeSetting.data?.value !== "false";
    syncToggleButtons(byId("splitAdminPanel"));
  }
  const nudgeStatsBox = byId("splitNudgeStats");
  if (nudgeStatsBox) {
    nudgeStatsBox.innerHTML = statCards(
      SPLIT_NUDGE.adminStats.map(
        ([key, label]) => [label, nudgeStats.data?.[key] ?? 0]));
  }
  const groupsToggle = byId("splitGroupsSetting");
  if (groupsToggle && !groupsSetting.error) {
    groupsToggle.checked = groupsSetting.data?.value !== "false";
    syncToggleButtons(byId("splitAdminPanel"));
  }
  const groupsStatsBox = byId("splitGroupsStats");
  if (groupsStatsBox) {
    groupsStatsBox.innerHTML = statCards(
      SPLIT_GROUPS.adminStats.map(
        ([key, label]) => [label, groupsStats.data?.[key] ?? 0]));
  }
  const recurringToggle = byId("splitRecurringSetting");
  if (recurringToggle && !recurringSetting.error) {
    recurringToggle.checked = recurringSetting.data?.value !== "false";
    syncToggleButtons(byId("splitAdminPanel"));
  }
  const recurringStatsBox = byId("splitRecurringStats");
  if (recurringStatsBox) {
    recurringStatsBox.innerHTML = statCards(
      SPLIT_RECURRING.adminStats.map(
        ([key, label]) => [label, recurringStats.data?.[key] ?? 0]));
  }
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
    <label class="settings-toggle-card"><input id="laundryShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="laundryShareSetting">${LAUNDRY_SHARE.adminToggleLabel}</button><span><strong>${LAUNDRY_SHARE.adminToggleTitle}</strong><small>${LAUNDRY_SHARE.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="laundryShareStatus" role="status"></p>
    <div id="laundryShareStats"></div>
    <label class="settings-toggle-card"><input id="laundryHistorySetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="laundryHistorySetting">${LAUNDRY_HISTORY.adminToggleLabel}</button><span><strong>${LAUNDRY_HISTORY.adminToggleTitle}</strong><small>${LAUNDRY_HISTORY.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="laundryHistoryStatus" role="status"></p>
    <div id="laundryHistoryStats"></div>
    <div class="laundry-admin-grid">
      <div class="laundry-admin-live-card">
        <span class="pulse-kicker">SUPABASE READY TOKEN</span>
        <strong id="adminLaundryToken">—</strong>
        <small id="adminLaundryUpdated">Loading...</small>
        <small id="adminLaundryFirebase" class="admin-stack-sm">Public board: checking...</small>
      </div>
      <form id="laundryAdminForm" class="laundry-admin-controls-card">
        <div>
          <span class="pulse-kicker">QUICK ADJUST</span>
          <div class="laundry-quick-steps admin-stack-sm">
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
          <input id="adminLaundryNotice" type="text" maxlength="${LIMITS.fieldMax.notice}" placeholder="e.g. Counter closed 2–3 PM for lunch">
        </label>
        <div class="settings-admin-actions admin-stack-xs">
          <button type="submit" id="adminLaundrySave" class="admin-primary-btn">Update laundry board</button>
          <p id="adminLaundryMessage" class="settings-admin-message" role="status"></p>
        </div>
      </form>
    </div>
  `;
  byId("analyticsPanel").append(panel);
  bindToggleButtons(panel);
  byId("laundryShareSetting").addEventListener("change", async (event) => {
    const status = byId("laundryShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.laundryShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? LAUNDRY_SHARE.adminSaveFailed
      : event.target.checked
        ? LAUNDRY_SHARE.adminOn
        : LAUNDRY_SHARE.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });

  byId("laundryHistorySetting").addEventListener("change", async (event) => {
    const status = byId("laundryHistoryStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.laundryTokenHistoryEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? LAUNDRY_HISTORY.adminSaveFailed
      : event.target.checked ? LAUNDRY_HISTORY.adminOn : LAUNDRY_HISTORY.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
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

async function loadLaundryShareAdmin() {
  const [shareSetting, shareStats, historySetting, historyStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.laundryShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLaundryShareStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.laundryTokenHistoryEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLaundryTokenHistoryStats),
  ]);
  const shareToggle = byId("laundryShareSetting");
  if (shareToggle && !shareSetting.error) {
    shareToggle.checked = shareSetting.data?.value !== "false";
    syncToggleButtons(byId("laundryAdminPanel"));
  }
  const shareStatsBox = byId("laundryShareStats");
  if (shareStatsBox) {
    shareStatsBox.innerHTML = statCards(
      LAUNDRY_SHARE.adminStats.map(
        ([key, label]) => [label, shareStats.data?.[key] ?? 0]));
  }
  const historyToggle = byId("laundryHistorySetting");
  if (historyToggle && !historySetting.error) {
    historyToggle.checked = historySetting.data?.value !== "false";
    syncToggleButtons(byId("laundryAdminPanel"));
  }
  const historyStatsBox = byId("laundryHistoryStats");
  if (historyStatsBox) {
    historyStatsBox.innerHTML = statCards(
      LAUNDRY_HISTORY.adminStats.map(
        ([key, label]) => [label, historyStats.data?.[key] ?? 0]));
  }
}

async function loadLaundryAdmin() {
  void loadLaundryShareAdmin();
  const message = byId("adminLaundryMessage");
  const [{ data, error }, noticeResult] = await Promise.all([
    supabase.from(TABLES.laundryStatus).select("ready_token, updated_at").eq("id", 1).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.laundryNotice).maybeSingle(),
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
  const [tokenResult, noticeError] = await Promise.all([
    supabase.from(TABLES.laundryStatus).update({ ready_token: nextToken }).eq("id", 1).select("id"),
    saveSiteSettingsPairs([{ key: SITE_SETTING_KEYS.laundryNotice, value: notice }]),
  ]);
  btn.disabled = false;
  const tokenError = tokenResult.error || (!tokenResult.data?.length ? new Error("No laundry row was updated. Check admin access.") : null);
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
    <label class="settings-toggle-card"><input id="messMenuShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="messMenuShareSetting">${MESS_MENU.share.adminToggleLabel}</button><span><strong>${MESS_MENU.share.adminToggleTitle}</strong><small>${MESS_MENU.share.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="messMenuShareStatus" role="status"></p>
    <div id="messMenuShareStats"></div>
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
  bindToggleButtons(panel);
  byId("messMenuShareSetting").addEventListener("change", async (event) => {
    const status = byId("messMenuShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.messMenuShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? MESS_MENU.share.adminSaveFailed
      : event.target.checked
        ? MESS_MENU.share.adminOn
        : MESS_MENU.share.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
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

async function loadMessShareAdmin() {
  const [shareSetting, shareStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.messMenuShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminMessMenuShareStats),
  ]);
  const shareToggle = byId("messMenuShareSetting");
  if (shareToggle && !shareSetting.error) {
    shareToggle.checked = shareSetting.data?.value !== "false";
    syncToggleButtons(byId("messAdminPanel"));
  }
  const shareStatsBox = byId("messMenuShareStats");
  if (shareStatsBox) {
    shareStatsBox.innerHTML = statCards(
      MESS_MENU.share.adminStats.map(
        ([key, label]) => [label, shareStats.data?.[key] ?? 0]));
  }

}

// Live form-panel refresh guard (central LIVE): reopening Mess/Bus
// reloads the saved form only when it has no unsaved edits, so a
// refresh can never clobber typing. Stats/toggles always refresh.
function adminFormSnapshot(form) {
  if (!form) return "";
  return [...form.querySelectorAll("input, textarea, select")]
    .map((el) => el.type === "checkbox" || el.type === "radio"
      ? String(el.checked) : el.value).join("\u0001");
}
function markAdminFormClean(panel, form) {
  if (panel && form) panel.dataset.formSnapshot = adminFormSnapshot(form);
}
function adminFormDirty(panel, form) {
  return Boolean(panel?.dataset.loaded === "true" && form
    && panel.dataset.formSnapshot !== undefined
    && panel.dataset.formSnapshot !== adminFormSnapshot(form));
}
const adminFormLoading = new Set();

async function loadMessSettings() {
  const panel = byId("messAdminPanel");
  const message = byId("messSettingsMessage");
  if (!panel) return;
  void loadMessShareAdmin();
  if (adminFormLoading.has("mess")) return;
  if (adminFormDirty(panel, byId("messSettingsForm"))) {
    message.textContent = LIVE.labels.adminFormKept;
    return;
  }
  const reloading = panel.dataset.loaded === "true";
  adminFormLoading.add("mess");
  message.textContent = "Loading current mess menu...";
  let result;
  try {
    result = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.messMenuData).maybeSingle();
  } catch (error) {
    message.textContent = "Mess settings could not be loaded. Check your connection and try again.";
    console.error("Mess settings could not be loaded.", error);
    adminFormLoading.delete("mess");
    return;
  }
  if (result.error) {
    message.textContent = `Mess settings could not be loaded: ${result.error.message}`;
    adminFormLoading.delete("mess");
    return;
  }
  if (!result.data) {
    message.textContent = "Mess settings are not initialized. Run supabase-migration-mess-menu.sql first.";
    adminFormLoading.delete("mess");
    return;
  }
  try {
    const data = result.data.value ? JSON.parse(result.data.value) : await loadDefaultMessSettings();
    if (!isValidMessMenuData(data)) throw new Error("The saved mess menu has an invalid format.");
    renderMessSettings(data);
    panel.dataset.loaded = "true";
    markAdminFormClean(panel, byId("messSettingsForm"));
    message.textContent = reloading && result.data.value
      ? LIVE.labels.adminFormRefreshed
      : result.data.value ? "Saved menu loaded." : "Current menu loaded. Save your changes to publish them.";
  } catch (error) {
    message.textContent = `Mess settings could not be prepared: ${error.message}`;
  } finally {
    adminFormLoading.delete("mess");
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
  const error = await saveSiteSettingsPairs([{ key: SITE_SETTING_KEYS.messMenuData, value: JSON.stringify(data) }]);
  button.disabled = false;
  if (error) {
    message.textContent = `Mess menu could not be saved: ${error.message}`;
    return;
  }
  byId("messAdminPanel").dataset.loaded = "true";
  markAdminFormClean(byId("messAdminPanel"), form);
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
    <label class="settings-toggle-card"><input id="busShareSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="busShareSetting">${BUS_SHARE.adminToggleLabel}</button><span><strong>${BUS_SHARE.adminToggleTitle}</strong><small>${BUS_SHARE.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="busShareStatus" role="status"></p>
    <div id="busShareStats"></div>
    <label class="settings-toggle-card"><input id="busGroupSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="busGroupSetting">${BUS_LIVE.group.labels.adminToggle}</button><span><strong>${BUS_LIVE.group.labels.adminTitle}</strong><small>${BUS_LIVE.group.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="busGroupStatus" role="status"></p>
    <div id="busGroupStats"></div>
    <label class="settings-toggle-card"><input id="busFavouritesSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="busFavouritesSetting">${BUS_LIVE.favourites.labels.adminToggle}</button><span><strong>${BUS_LIVE.favourites.labels.adminTitle}</strong><small>${BUS_LIVE.favourites.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="busFavouritesStatus" role="status"></p>
    <div id="busFavouritesStats"></div>
    <label class="settings-toggle-card"><input id="busRouteMemorySetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="busRouteMemorySetting">${BUS_LIVE.routeMemory.labels.adminToggle}</button><span><strong>${BUS_LIVE.routeMemory.labels.adminTitle}</strong><small>${BUS_LIVE.routeMemory.labels.adminDetail}</small></span></label>
    <p class="listen-status" id="busRouteMemoryStatus" role="status"></p>
    <div id="busRouteMemoryStats"></div>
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
  bindToggleButtons(panel);
  byId("busShareSetting").addEventListener("change", async (event) => {
    const status = byId("busShareStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.busShareEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? BUS_SHARE.adminSaveFailed
      : event.target.checked
        ? BUS_SHARE.adminOn
        : BUS_SHARE.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  [["busGroupSetting", SITE_SETTING_KEYS.busLiveGroupEnabled,
      BUS_LIVE.group.labels, "busGroupStatus"],
   ["busFavouritesSetting", SITE_SETTING_KEYS.busStopFavouritesEnabled,
      BUS_LIVE.favourites.labels, "busFavouritesStatus"],
   ["busRouteMemorySetting", SITE_SETTING_KEYS.busRouteMemoryEnabled,
      BUS_LIVE.routeMemory.labels, "busRouteMemoryStatus"]]
    .forEach(([id, key, labels, statusId]) => {
      byId(id).addEventListener("change", async (event) => {
        const status = byId(statusId);
        const error = await saveSiteSettingsPairs([
          { key, value: String(event.target.checked) }]);
        if (status) status.textContent = error
          ? labels.adminSaveFailed
          : event.target.checked ? labels.adminOn : labels.adminOff;
        if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
      });
    });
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

async function loadBusShareAdmin() {
  const [shareSetting, shareStats, groupSetting, groupStats,
    favouritesSetting, favouritesStats,
    routeMemorySetting, routeMemoryStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busShareEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminBusShareStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busLiveGroupEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminBusLiveGroupStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busStopFavouritesEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminBusStopFavouriteStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busRouteMemoryEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminBusRouteMemoryStats),
  ]);
  [["busShareSetting", shareSetting],
   ["busGroupSetting", groupSetting],
   ["busFavouritesSetting", favouritesSetting],
   ["busRouteMemorySetting", routeMemorySetting]].forEach(([id, setting]) => {
    const toggle = byId(id);
    if (toggle && !setting.error) {
      toggle.checked = setting.data?.value !== "false";
    }
  });
  syncToggleButtons(byId("busAdminPanel"));
  [["busShareStats", BUS_SHARE.adminStats, shareStats],
   ["busGroupStats", BUS_LIVE.group.adminStats, groupStats],
   ["busFavouritesStats", BUS_LIVE.favourites.adminStats, favouritesStats],
   ["busRouteMemoryStats", BUS_LIVE.routeMemory.adminStats, routeMemoryStats]]
    .forEach(([id, stats, result]) => {
      const box = byId(id);
      if (box) {
        box.innerHTML = statCards(stats.map(
          ([key, label]) => [label, result.data?.[key] ?? 0]));
      }
    });
}

async function loadBusSettings() {
  const panel = byId("busAdminPanel");
  const message = byId("busSettingsMessage");
  if (!panel) return;
  void loadBusShareAdmin();
  if (adminFormLoading.has("bus")) return;
  if (adminFormDirty(panel, byId("busSettingsForm"))) {
    message.textContent = LIVE.labels.adminFormKept;
    return;
  }
  const reloading = panel.dataset.loaded === "true";
  adminFormLoading.add("bus");
  message.textContent = "Loading current bus schedule...";
  let result;
  try {
    result = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.busScheduleData).maybeSingle();
  } catch (error) {
    message.textContent = "Bus settings could not be loaded. Check your connection and try again.";
    console.error("Bus settings could not be loaded.", error);
    adminFormLoading.delete("bus");
    return;
  }
  if (result.error) {
    message.textContent = `Bus settings could not be loaded: ${result.error.message}`;
    adminFormLoading.delete("bus");
    return;
  }
  try {
    const data = result.data?.value ? JSON.parse(result.data.value) : structuredClone(DEFAULT_BUS_SCHEDULE);
    if (!isValidBusSchedule(data)) throw new Error("The saved bus schedule has an invalid format.");
    renderBusSettings(data);
    panel.dataset.loaded = "true";
    markAdminFormClean(panel, byId("busSettingsForm"));
    message.textContent = reloading && result.data?.value
      ? LIVE.labels.adminFormRefreshed
      : result.data?.value
        ? "Saved schedule loaded."
        : "Built-in schedule loaded. Save your changes to publish them (run supabase-migration-bus-schedule.sql first if saving fails).";
  } catch (error) {
    message.textContent = `Bus settings could not be prepared: ${error.message}`;
  } finally {
    adminFormLoading.delete("bus");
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
  const error = await saveSiteSettingsPairs([{ key: SITE_SETTING_KEYS.busScheduleData, value: JSON.stringify(data) }]);
  button.disabled = false;
  if (error) {
    message.textContent = `Bus timings could not be saved: ${error.message}. Run supabase-migration-bus-schedule.sql in Supabase first.`;
    return;
  }
  byId("busAdminPanel").dataset.loaded = "true";
  markAdminFormClean(byId("busAdminPanel"),
    byId("busSettingsForm"));
  message.textContent = "Bus timings saved.";
}

function createPrivateMessagesAdminPanel() {
  if (byId("privateMessagesAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "privateMessagesAdminPanel";
  panel.className = "private-messages-admin is-admin-section-hidden";
  panel.innerHTML = `<div class="admin-panel-heading"><p class="section-kicker">PRIVATE MESSAGES</p><h2>Message controls</h2><p>Enable or disable direct messages, review recent messages, and remove messages that break the rules.</p></div><div class="private-messages-admin-controls"><div><strong id="privateMessagesState">Loading…</strong><small>Changes apply immediately.</small></div><button type="button" class="admin-secondary-btn" id="privateMessagesToggle">Loading…</button><button type="button" class="admin-danger-btn" id="privateMessagesClear">Clear all messages</button><button type="button" class="admin-secondary-btn" id="privateMessagesRefresh">Refresh</button><button type="button" class="admin-secondary-btn" id="messageCallsToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="callScreenShareToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="callRingtoneToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="callLogToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="callTurnToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="groupCallsToggle">Loading…</button><button type="button" class="admin-secondary-btn" id="callCaptionsToggle">Loading…</button></div><div id="messageCallStats"></div><div id="messageLifetimeStats"></div><p id="privateMessagesAdminMessage" class="settings-admin-message" role="status"></p><div class="private-messages-admin-list" id="privateMessagesAdminList"></div><button type="button" class="admin-secondary-btn" id="privateMessagesLoadMore" hidden></button>`;
  byId("analyticsPanel").append(panel);
  byId("privateMessagesToggle").addEventListener("click", togglePrivateMessages);
  byId("privateMessagesClear").addEventListener("click", clearPrivateMessages);
  byId("privateMessagesRefresh").addEventListener("click", () => void loadPrivateMessagesAdmin());
  byId("messageCallsToggle").addEventListener("click", toggleMessageCalls);
  byId("callScreenShareToggle").addEventListener("click", () => void toggleCallFeature("callScreenShareToggle", SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled, "Call screen sharing"));
  byId("callRingtoneToggle").addEventListener("click", () => void toggleCallFeature("callRingtoneToggle", SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled, "Incoming call ringtone"));
  byId("callLogToggle").addEventListener("click", () => void toggleCallFeature("callLogToggle", SITE_SETTING_KEYS.privateMessageCallLogEnabled, "Call log in chat"));
  byId("callTurnToggle").addEventListener("click", () => void toggleCallFeature("callTurnToggle", SITE_SETTING_KEYS.privateMessageCallTurnEnabled, "Free TURN relay for calls"));
  byId("groupCallsToggle").addEventListener("click", () => void toggleCallFeature("groupCallsToggle", SITE_SETTING_KEYS.privateMessageGroupCallsEnabled, "Group calls"));
  byId("callCaptionsToggle").addEventListener("click", () => void toggleCallFeature("callCaptionsToggle", SITE_SETTING_KEYS.privateMessageCallCaptionsEnabled, "Call captions"));
  const loadMoreMessages = byId("privateMessagesLoadMore");
  loadMoreMessages.textContent = "Load more messages";
  loadMoreMessages.addEventListener("click", () => void loadMoreAdminMessages());
}

async function loadPrivateMessagesAdmin() {
  const state = byId("privateMessagesState");
  const toggle = byId("privateMessagesToggle");
  const message = byId("privateMessagesAdminMessage");
  const [setting, result, callsSetting, callStats, screenShareSetting, ringtoneSetting, callLogSetting, callTurnSetting, groupCallsSetting, lifetimeStats, captionsSetting, captionStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessagesEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminListDirectMessages, { p_limit: LIMITS.fetchPageSize, p_offset: 0 }),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminDirectCallStats),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallLogEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallTurnEnabled).maybeSingle(),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageGroupCallsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminLifetimeStats),
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessageCallCaptionsEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminCallCaptionStats),
  ]);
  for (const [id, row, label] of [["callScreenShareToggle", screenShareSetting, "screen share"], ["callRingtoneToggle", ringtoneSetting, "ringtone"], ["callLogToggle", callLogSetting, "call log"], ["callTurnToggle", callTurnSetting, "TURN relay"], ["groupCallsToggle", groupCallsSetting, "group calls"], ["callCaptionsToggle", captionsSetting, "call captions"]]) {
    const button = byId(id);
    if (!button) continue;
    const featureEnabled = row.data?.value !== "false";
    button.textContent = featureEnabled ? `Disable ${label}` : `Enable ${label}`;
    button.dataset.enabled = String(featureEnabled);
    button.disabled = Boolean(row.error);
  }
  const callsToggle = byId("messageCallsToggle");
  if (callsToggle) {
    const callsEnabled = callsSetting.data?.value !== "false";
    callsToggle.textContent = callsEnabled ? "Disable calls" : "Enable calls";
    callsToggle.dataset.enabled = String(callsEnabled);
    callsToggle.disabled = Boolean(callsSetting.error);
  }
  const lifetimeHost = byId("messageLifetimeStats");
  if (lifetimeHost) {
    const counters = lifetimeStats.data?.counters ?? {};
    lifetimeHost.innerHTML = lifetimeStats.error ? "" : statCards([
      ["Lifetime messages", counters.messages ?? 0],
      ["Lifetime conversations", counters.conversations ?? 0],
      ["Lifetime direct calls", counters.calls ?? 0],
      ["Lifetime group calls", counters.group_calls ?? 0],
    ]);
  }
  const callStatsHost = byId("messageCallStats");
  if (callStatsHost) {
    callStatsHost.innerHTML = callStats.error || !callStats.data
      ? ""
      : statCards(CALLS.adminStats.map(([key, label]) => [label, { ...callStats.data, ...(captionStats.data || {}) }[key] ?? 0]));
  }
  if (setting.error || !setting.data) { state.textContent = "Controls unavailable"; message.textContent = "Run supabase-migration-private-messages.sql in Supabase first."; toggle.disabled = true; return; }
  const enabled = setting.data.value === "true";
  state.textContent = enabled ? "Private messages are enabled" : "Private messages are disabled";
  toggle.textContent = enabled ? "Disable messaging" : "Enable messaging";
  toggle.dataset.enabled = String(enabled); toggle.disabled = false;
  if (result.error) { message.textContent = `Messages could not be loaded: ${result.error.message}`; return; }
  adminMessageRows = result.data ?? [];
  adminMessageTotal = Number(adminMessageRows[0]?.total_count ?? adminMessageRows.length);
  renderAdminMessageGroups();
}


let adminMessageRows = [];
let adminMessageTotal = 0;
// Messages sorted who-to-who: one dropdown per conversation,
// newest conversation first, messages oldest-to-newest inside.
function renderAdminMessageGroups() {
  const host = byId("privateMessagesAdminList");
  const message = byId("privateMessagesAdminMessage");
  if (!host) return;
  const groups = new Map();
  adminMessageRows.forEach((item) => {
    if (!groups.has(item.conversation_id)) {
      groups.set(item.conversation_id, {
        pair: [item.sender_name, item.recipient_name].sort().join(" ↔ "),
        latest: item.created_at,
        rows: [],
      });
    }
    const group = groups.get(item.conversation_id);
    group.rows.push(item);
    if (item.created_at > group.latest) group.latest = item.created_at;
  });
  const sorted = [...groups.values()].sort((a, b) => b.latest.localeCompare(a.latest));
  host.replaceChildren(...sorted.map((group) => {
    const details = document.createElement("details");
    details.className = "admin-collapsible admin-conversation-group";
    const summary = document.createElement("summary");
    summary.textContent = `${group.pair} · ${group.rows.length} message${group.rows.length === 1 ? "" : "s"} · ${new Date(group.latest).toLocaleString()}`;
    details.append(summary);
    [...group.rows].reverse().forEach((item) => {
      const row = document.createElement("article"); row.className = "private-messages-admin-row";
      const copy = document.createElement("div"); const meta = document.createElement("small");
      meta.textContent = `${item.sender_name} → ${item.recipient_name} · ${new Date(item.created_at).toLocaleString()}`;
      const body = document.createElement("p"); body.textContent = item.body; copy.append(meta, body);
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "admin-secondary-btn"; remove.textContent = "Delete";
      remove.addEventListener("click", async () => { remove.disabled = true; const { error } = await supabase.from(TABLES.directMessages).delete().eq("id", item.id); if (error) { if (message) message.textContent = `Could not delete message: ${error.message}`; remove.disabled = false; return; } void loadPrivateMessagesAdmin(); });
      row.append(copy, remove); details.append(row);
    });
    return details;
  }));
  if (message) message.textContent = `Showing ${adminMessageRows.length} of ${adminMessageTotal} messages in ${sorted.length} conversations.`;
  const loadMore = byId("privateMessagesLoadMore");
  if (loadMore) loadMore.hidden = adminMessageRows.length >= adminMessageTotal;
}
async function loadMoreAdminMessages() {
  const button = byId("privateMessagesLoadMore");
  if (button) button.disabled = true;
  const { data, error } = await supabase.rpc(RPCS.adminListDirectMessages, {
    p_limit: LIMITS.fetchPageSize,
    p_offset: adminMessageRows.length,
  });
  if (button) button.disabled = false;
  if (error) {
    const message = byId("privateMessagesAdminMessage");
    if (message) message.textContent = `More messages could not be loaded: ${error.message}`;
    return;
  }
  adminMessageRows = [...adminMessageRows, ...(data ?? [])];
  adminMessageTotal = Number(data?.[0]?.total_count ?? adminMessageTotal);
  renderAdminMessageGroups();
}

async function togglePrivateMessages() {
  const button = byId("privateMessagesToggle"); const enabled = button.dataset.enabled !== "true";
  button.disabled = true;
  const { error } = await supabase.from(TABLES.siteSettings).update({ value: String(enabled) }).eq("key", SITE_SETTING_KEYS.privateMessagesEnabled);
  button.disabled = false;
  byId("privateMessagesAdminMessage").textContent = error ? `Setting could not be saved: ${error.message}` : `Private messages ${enabled ? "enabled" : "disabled"}.`;
  if (!error) void loadPrivateMessagesAdmin();
}

async function toggleMessageCalls() {
  const button = byId("messageCallsToggle"); const enabled = button.dataset.enabled !== "true";
  button.disabled = true;
  const { error } = await supabase.from(TABLES.siteSettings)
    .upsert({ key: SITE_SETTING_KEYS.privateMessageCallsEnabled, value: String(enabled) }, { onConflict: "key" });
  button.disabled = false;
  byId("privateMessagesAdminMessage").textContent = error ? `Setting could not be saved: ${error.message}` : `Voice/video calls ${enabled ? "enabled" : "disabled"}.`;
  if (!error) void loadPrivateMessagesAdmin();
}

async function toggleCallFeature(buttonId, key, label) {
  const button = byId(buttonId); const enabled = button.dataset.enabled !== "true";
  button.disabled = true;
  const { error } = await supabase.from(TABLES.siteSettings)
    .upsert({ key, value: String(enabled) }, { onConflict: "key" });
  button.disabled = false;
  byId("privateMessagesAdminMessage").textContent = error ? `Setting could not be saved: ${error.message}` : `${label} ${enabled ? "enabled" : "disabled"}.`;
  if (!error) void loadPrivateMessagesAdmin();
}

async function clearPrivateMessages() {
  if (!confirm("Delete every direct message? This cannot be undone.")) return;
  const button = byId("privateMessagesClear"); button.disabled = true;
  const { data, error } = await supabase.rpc(RPCS.adminClearDirectMessages);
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
        <label>Title<input id="academicDateTitle" maxlength="${LIMITS.fieldMax.title}" required placeholder="e.g. Republic Day"></label>
        <label>Type<select id="academicDateType"><option value="holiday">Holiday</option><option value="break">Break / vacation</option><option value="exam">Exam</option><option value="registration">Registration</option><option value="academic">Academic date</option><option value="other">Other</option></select></label>
        <label>Start date<input id="academicDateStart" type="date" required></label>
        <label>End date (optional)<input id="academicDateEnd" type="date"></label>
        <label>Details<input id="academicDateDetails" maxlength="${LIMITS.fieldMax.details}" placeholder="e.g. Subject to appearance of moon"></label>
        <label>Source link<input id="academicDateSource" type="url" maxlength="${LIMITS.fieldMax.details}" placeholder="https://... (optional)"></label>
      </div>
      <div class="settings-admin-actions"><button type="submit" class="admin-primary-btn" id="saveAcademicDate">Save date</button><button type="button" class="admin-secondary-btn" id="cancelAcademicDateEdit" hidden>Cancel edit</button><p id="academicDateMessage" class="settings-admin-message" role="status"></p></div>
    </form>
    <label class="settings-toggle-card"><input id="datesCalendarDownloadSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="datesCalendarDownloadSetting">${ACADEMIC_DATES.calendarDownload.adminToggleLabel}</button><span><strong>${ACADEMIC_DATES.calendarDownload.adminToggleTitle}</strong><small>${ACADEMIC_DATES.calendarDownload.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="datesCalendarDownloadStatus" role="status"></p>
    <div id="datesCalendarStats"></div>
    <label class="settings-toggle-card"><input id="datesCountdownSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="datesCountdownSetting">${DATES.countdown.adminToggleLabel}</button><span><strong>${DATES.countdown.adminToggleTitle}</strong><small>${DATES.countdown.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="datesCountdownStatus" role="status"></p>
    <div id="datesCountdownStats"></div>
    <label class="settings-toggle-card"><input id="timetableSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="timetableSetting">${ACADEMICS.timetable.adminToggleLabel}</button><span><strong>${ACADEMICS.timetable.adminToggleTitle}</strong><small>${ACADEMICS.timetable.adminToggleDetail}</small></span></label>
    <p class="listen-status" id="timetableStatus" role="status"></p>
    <div id="timetableStats"></div>
    <details class="admin-collapsible"><summary>Published dates</summary>
    <div class="admin-data-actions"><button type="button" id="refreshAcademicDates">Refresh list</button></div>
    <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Type</th><th>Title</th><th>Details</th><th>Actions</th></tr></thead><tbody id="academicDateRows"><tr><td colspan="5">Loading dates…</td></tr></tbody></table></div></details>
  `;
  byId("analyticsPanel").append(panel);
  byId("academicDateForm").addEventListener("submit", saveAcademicDate);
  byId("cancelAcademicDateEdit").addEventListener("click", resetAcademicDateForm);
  byId("refreshAcademicDates").addEventListener("click", () => void loadAcademicDatesAdmin());
  byId("academicDateRows").addEventListener("click", handleAcademicDateAction);
  bindToggleButtons(panel);
  byId("datesCalendarDownloadSetting").addEventListener("change", async (event) => {
    const status = byId("datesCalendarDownloadStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.datesCalendarDownloadEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? ACADEMIC_DATES.calendarDownload.adminSaveFailed
      : event.target.checked
        ? ACADEMIC_DATES.calendarDownload.adminOn
        : ACADEMIC_DATES.calendarDownload.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("datesCountdownSetting").addEventListener("change", async (event) => {
    const status = byId("datesCountdownStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.datesCountdownEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? DATES.countdown.adminSaveFailed
      : event.target.checked
        ? DATES.countdown.adminOn
        : DATES.countdown.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
  byId("timetableSetting").addEventListener("change", async (event) => {
    const status = byId("timetableStatus");
    const error = await saveSiteSettingsPairs([
      { key: SITE_SETTING_KEYS.timetableEnabled, value: String(event.target.checked) }]);
    if (status) status.textContent = error
      ? ACADEMICS.timetable.adminSaveFailed
      : event.target.checked
        ? ACADEMICS.timetable.adminOn
        : ACADEMICS.timetable.adminOff;
    if (error) { event.target.checked = !event.target.checked; syncToggleButtons(panel); }
  });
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
  const { error } = await supabase.from(TABLES.academicDates).upsert(payload).select("id").single();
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
  const [calendarSetting, calendarStats,
    countdownSetting, countdownStats,
    timetableSetting, timetableStats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.datesCalendarDownloadEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminDatesCalendarStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.datesCountdownEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminDatesCountdownStats),
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.timetableEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminTimetableStats),
  ]);
  const calendarToggle = byId("datesCalendarDownloadSetting");
  if (calendarToggle && !calendarSetting.error) {
    calendarToggle.checked = calendarSetting.data?.value !== "false";
    syncToggleButtons(byId("datesAdminPanel"));
  }
  const calendarStatsBox = byId("datesCalendarStats");
  if (calendarStatsBox) {
    calendarStatsBox.innerHTML = statCards(
      ACADEMIC_DATES.calendarDownload.adminStats.map(
        ([key, label]) => [label, calendarStats.data?.[key] ?? 0]));
  }
  const countdownToggle = byId("datesCountdownSetting");
  if (countdownToggle && !countdownSetting.error) {
    countdownToggle.checked = countdownSetting.data?.value !== "false";
    syncToggleButtons(byId("datesAdminPanel"));
  }
  const countdownStatsBox = byId("datesCountdownStats");
  if (countdownStatsBox) {
    countdownStatsBox.innerHTML = statCards(
      DATES.countdown.adminStats.map(
        ([key, label]) => [label, countdownStats.data?.[key] ?? 0]));
  }
  const timetableToggle = byId("timetableSetting");
  if (timetableToggle && !timetableSetting.error) {
    timetableToggle.checked = timetableSetting.data?.value !== "false";
    syncToggleButtons(byId("datesAdminPanel"));
  }
  const timetableStatsBox = byId("timetableStats");
  if (timetableStatsBox) {
    timetableStatsBox.innerHTML = statCards(
      ACADEMICS.timetable.adminStats.map(
        ([key, label]) => [label, timetableStats.data?.[key] ?? 0]));
  }
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.academicDates)
    .select("id, title, starts_on, ends_on, date_type, details, source_url")
    .order("starts_on").order("title").range(from, to));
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
    const { error } = await supabase.from(TABLES.academicDates).delete().eq("id", rowId);
    if (error) {
      byId("academicDateMessage").textContent = `Could not delete date: ${error.message}`;
      return;
    }
    await loadAcademicDatesAdmin();
    return;
  }
  const { data, error } = await supabase.from(TABLES.academicDates).select("*").eq("id", rowId).single();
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
      <div class="page-notices-grid">
        <label>Bus timings notice<input id="busNoticeInput" maxlength="${LIMITS.fieldMax.notice}" placeholder="e.g. Sunday schedule active today"></label>
        <label>Placements notice<input id="placementsNoticeInput" maxlength="${LIMITS.fieldMax.notice}" placeholder="e.g. Batch 2027 tracker updated"></label>
        <label>Laundry notice<input id="laundryNoticeNoticeInput" maxlength="${LIMITS.fieldMax.notice}" placeholder="e.g. Token pickup until 8 PM"></label>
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
    const { error } = await supabase.from(TABLES.sectionVisibility).update({ is_public: true }).in("section_key", keys);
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
    const { error } = await supabase.from(TABLES.sectionVisibility).update({ is_public: false }).in("section_key", keys);
    if (error) {
      msg.textContent = `Could not pause public sections: ${error.message}`;
      return;
    }
    await loadVisibility(panel);
    msg.textContent = "All public sections are paused. Admin access remains available.";
    void loadPulseSummary();
  });

  byId("pageNoticesForm").addEventListener("submit", savePageNotices);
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
    .from(TABLES.sectionVisibility)
    .upsert(defaults, { onConflict: "section_key", ignoreDuplicates: true });
  if (seedError) throw seedError;
  const { data, error } = await supabase.from(TABLES.sectionVisibility).select("section_key, is_public").order("section_key");
  if (error) throw error;
  renderVisibility(panel, data ?? []);
  const { data: themeSetting, error: themeError } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.themeEnabled).maybeSingle();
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
    .eq("key", SITE_SETTING_KEYS.themeEnabled)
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
      localStorage.setItem(STORAGE_KEYS.theme, "light");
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
    .from(TABLES.sectionVisibility)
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
    .in("key", [SITE_SETTING_KEYS.busNotice, SITE_SETTING_KEYS.placementsNotice, SITE_SETTING_KEYS.laundryNotice]);
  if (error) return;
  const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  byId("busNoticeInput").value = map.bus_notice || "";
  byId("placementsNoticeInput").value = map.placements_notice || "";
  byId("laundryNoticeNoticeInput").value = map.laundry_notice || "";
}

async function savePageNotices(event) {
  event.preventDefault();
  const msg = byId("pageNoticesMessage");
  msg.textContent = "Saving...";
  const error = await saveSiteSettingsPairs([
    { key: SITE_SETTING_KEYS.busNotice, value: byId("busNoticeInput").value.trim() },
    { key: SITE_SETTING_KEYS.placementsNotice, value: byId("placementsNoticeInput").value.trim() },
    { key: SITE_SETTING_KEYS.laundryNotice, value: byId("laundryNoticeNoticeInput").value.trim() },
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
  const { data } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.navOrder).maybeSingle();
  const allowedPaths = new Set(orderedSections.map(([path]) => path));
  const saved = [...new Set((data?.value?.split(",") ?? []).map((item) => `/${item.trim().replace(/^\//, "").replace(/\.html$/, "")}`).filter((path) => allowedPaths.has(path)))];
  const order = [...saved, ...orderedSections.map(([path]) => path).filter((path) => !saved.includes(path))];
  updateSiteNavigationOrder(order);
  renderOrderItems(order);
}

async function saveOrder() {
  const value = [...document.querySelectorAll(".section-order-item")].map((item) => item.dataset.path).join(",");
  const error = await saveSiteSettingsPairs([{ key: SITE_SETTING_KEYS.navOrder, value }]);
  if (!error) updateSiteNavigationOrder(value.split(","));
  byId("sectionOrderMessage").textContent = error
    ? `Order could not be saved: ${error.message}`
    : "Order saved. Reload public pages to apply.";
}

// --- Settings, Profiles Policy & System Health ---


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
        <div class="settings-fields">
          <label for="siteNameSetting">Site name<input id="siteNameSetting" name="site_name" maxlength="${LIMITS.fieldMax.name}" required></label>
          <label for="siteCreditSetting">Credit or subtitle<input id="siteCreditSetting" name="site_credit" maxlength="${LIMITS.fieldMax.title}"></label>
          <label for="androidApkUrlSetting">Android APK download URL<input id="androidApkUrlSetting" name="android_apk_url" maxlength="${LIMITS.fieldMax.link}" placeholder="https://.../thedayboard.apk"><small>Shown on About. Blank uses the built-in APK download. <span id="androidDownloadCount"></span></small></label>
          <label for="defaultThemeSetting">Default theme for new visitors
            <select id="defaultThemeSetting" name="default_theme">
              <option value="light">Light (Warm Paper)</option>
              <option value="dusk">Dark (Dusk)</option>
            </select>
          </label>
          <label class="settings-toggle-card"><input id="googleOneTapEnabledSetting" class="toggle-input" type="checkbox" checked><button class="toggle-button" type="button" data-toggle-for="googleOneTapEnabledSetting">${AUTH.labels.adminTitle}</button><span><strong>${AUTH.labels.adminTitle}</strong><small>${AUTH.labels.adminDetail}</small></span></label>
          <div id="signinAdminStats" class="admin-span-all"></div>
        </div>
      </section>

      <section class="settings-group">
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
        <div class="settings-fields">
          <label for="messageRetentionDaysSetting">Message retention (days)<input id="messageRetentionDaysSetting" type="number" min="1" max="3650" step="1" required><small>Older messages are removed by the scheduled retention cleanup.</small></label>
          <label for="messageHistoryPageSizeSetting">Messages loaded per page<input id="messageHistoryPageSizeSetting" type="number" min="10" step="1" required></label>
          <label for="messageEditWindowSetting">Message edit window (minutes)<input id="messageEditWindowSetting" type="number" min="1" max="1440" step="1" required></label>
          <label for="messageAttachmentMaxMbSetting">Maximum attachment size (MiB)<input id="messageAttachmentMaxMbSetting" type="number" min="0.1" max="1024" step="0.1" required></label>
          <label for="messageAttachmentCountSetting">Maximum attachments per message<input id="messageAttachmentCountSetting" type="number" min="1" max="20" step="1" required></label>
          <label for="messageAttachmentTypesSetting" class="admin-span-all">Allowed attachment MIME types<input id="messageAttachmentTypesSetting" type="text" maxlength="${LIMITS.fieldMax.details}" required><small>Comma-separated MIME types, for example image/jpeg, image/png, application/pdf.</small></label>
          <label for="messageAttachmentUrlTtlSetting">Attachment link lifetime (seconds)<input id="messageAttachmentUrlTtlSetting" type="number" min="300" max="604800" step="1" required></label>
          <label class="settings-toggle-card"><input id="messageAttachmentsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageAttachmentsEnabledSetting">Attachments</button><span><strong>Allow message attachments</strong><small>Existing attachments remain viewable when turned off.</small></span></label>
          <label class="settings-toggle-card"><input id="messageRepliesEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageRepliesEnabledSetting">Replies</button><span><strong>Allow replies to messages</strong></span></label>
          <label class="settings-toggle-card"><input id="messageEditingEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageEditingEnabledSetting">Editing</button><span><strong>Allow message editing</strong></span></label>
          <label class="settings-toggle-card"><input id="messageDeletionEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageDeletionEnabledSetting">Message deletion</button><span><strong>Allow senders to delete their messages</strong></span></label>
          <label class="settings-toggle-card"><input id="messageArchiveEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageArchiveEnabledSetting">Archive</button><span><strong>Allow conversation archiving</strong></span></label>
          <label class="settings-toggle-card"><input id="messageMuteEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageMuteEnabledSetting">Mute</button><span><strong>Allow conversation muting</strong></span></label>
          <label class="settings-toggle-card"><input id="messageMuteDurationsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageMuteDurationsEnabledSetting">${MESSAGES.muteDurations.labels.adminToggle}</button><span><strong>${MESSAGES.muteDurations.labels.adminTitle}</strong><small>${MESSAGES.muteDurations.labels.adminDetail}</small></span></label>
          <div id="messageMuteDurationStats" class="admin-span-all"></div>
          <label class="settings-toggle-card"><input id="messageConversationDeletionEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageConversationDeletionEnabledSetting">Conversation deletion</button><span><strong>Allow people to delete conversations</strong><small>Deletion removes the conversation and messages for both participants.</small></span></label>
          <label class="settings-toggle-card"><input id="messageInboxSearchEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageInboxSearchEnabledSetting">Inbox search</button><span><strong>Allow inbox search and filters</strong></span></label>
          <label class="settings-toggle-card"><input id="messageReactionsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageReactionsEnabledSetting">${MESSAGES.labels.adminReactionsToggle}</button><span><strong>${MESSAGES.labels.adminReactionsTitle}</strong><small>${MESSAGES.labels.adminReactionsDetail}</small></span></label>
          <label class="settings-toggle-card"><input id="messagePinnedEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messagePinnedEnabledSetting">${MESSAGES.labels.adminPinnedToggle}</button><span><strong>${MESSAGES.labels.adminPinnedTitle}</strong><small>${MESSAGES.labels.adminPinnedDetail}</small></span></label>
          <label class="settings-toggle-card"><input id="messageThreadSearchEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageThreadSearchEnabledSetting">${MESSAGES.threadSearch.labels.adminToggle}</button><span><strong>${MESSAGES.threadSearch.labels.adminTitle}</strong><small>${MESSAGES.threadSearch.labels.adminDetail}</small></span></label>
          <label class="settings-toggle-card"><input id="messageStarredEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageStarredEnabledSetting">${MESSAGES.starred.labels.adminToggle}</button><span><strong>${MESSAGES.starred.labels.adminTitle}</strong><small>${MESSAGES.starred.labels.adminDetail}</small></span></label>
          <div id="messageReactionPinStats" class="admin-span-all"></div>
          <div id="messageThreadSearchStats" class="admin-span-all"></div>
          <label class="settings-toggle-card"><input id="messageForwardEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageForwardEnabledSetting">${MESSAGES.forward.labels.adminToggle}</button><span><strong>${MESSAGES.forward.labels.adminTitle}</strong><small>${MESSAGES.forward.labels.adminDetail}</small></span></label>
          <div id="messageStarredStats" class="admin-span-all"></div>
          <div id="messageForwardStats" class="admin-span-all"></div>
          <label class="settings-toggle-card"><input id="messageGroupsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageGroupsEnabledSetting">${MESSAGES.groups.labels.adminToggle}</button><span><strong>${MESSAGES.groups.labels.adminTitle}</strong><small>${MESSAGES.groups.labels.adminDetail}</small></span></label>
          <div id="messageGroupStats" class="admin-span-all"></div>
          <label class="settings-toggle-card"><input id="messageDraftsEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="messageDraftsEnabledSetting">${MESSAGES.drafts.labels.adminToggle}</button><span><strong>${MESSAGES.drafts.labels.adminTitle}</strong><small>${MESSAGES.drafts.labels.adminDetail}</small></span></label>
          <div id="messageDraftStats" class="admin-span-all"></div>
        </div>
      </section>


      <section class="settings-group">
        <div class="settings-fields">
          <label for="announcementTextSetting" class="admin-span-all">Message<input id="announcementTextSetting" name="announcement_text" maxlength="${LIMITS.fieldMax.announcement}" placeholder="Optional message for every visitor"></label>
          <label for="announcementLinkSetting">Link<input id="announcementLinkSetting" name="announcement_link" maxlength="${LIMITS.fieldMax.link}" placeholder="/laundry or https://..."></label>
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
        <div class="settings-fields">
          <label class="settings-toggle-card">
            <input id="pushNotificationsEnabledSetting" class="toggle-input" type="checkbox">
            <button class="toggle-button" type="button" data-toggle-for="pushNotificationsEnabledSetting">Allow push notifications</button>
            <span><strong>Enable push notifications for everyone</strong><small>Turning this off stops new notifications across all devices. Existing subscriptions remain saved.</small></span>
          </label>
        </div>
        <div class="settings-fields admin-stack">
          <label for="pushBroadcastTitle">Send an update to subscribed devices<input id="pushBroadcastTitle" maxlength="${LIMITS.fieldMax.name}" placeholder="Update from TheDayBoard"></label>
          <label for="pushBroadcastUrl">Open this page<input id="pushBroadcastUrl" maxlength="${LIMITS.fieldMax.link}" value="/"></label>
          <label for="pushBroadcastMessage" class="admin-span-all">Notification message<input id="pushBroadcastMessage" maxlength="${LIMITS.fieldMax.notice}" placeholder="Write a short update"></label>
          <div class="settings-admin-actions admin-span-all admin-flush-top"><button type="button" id="sendPushBroadcast" class="admin-secondary-btn">Send push update</button><p id="pushBroadcastStatus" class="settings-admin-message" role="status"></p></div>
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

    <section class="settings-group admin-stack-lg">
      <div class="retention-admin">
        <div class="admin-panel-heading"><p class="section-kicker">RETENTION</p><h2>${RETENTION.labels.title}</h2><p>${RETENTION.labels.blurb}</p></div>
        <div class="settings-fields">
          <label class="settings-toggle-card"><input id="retentionEnabledSetting" class="toggle-input" type="checkbox"><button class="toggle-button" type="button" data-toggle-for="retentionEnabledSetting">${RETENTION.labels.enabled}</button><span><strong>${RETENTION.labels.enabled}</strong><small>${RETENTION.labels.enabledDetail}</small></span></label>
          <label for="retentionDaysSetting">${RETENTION.labels.days}<input id="retentionDaysSetting" type="number" min="${RETENTION.minDays}" max="${RETENTION.maxDays}" step="1" value="${RETENTION.defaultDays}"><small>${RETENTION.labels.daysDetail}</small></label>
        </div>
        <div class="admin-data-actions">
          <button type="button" id="saveRetentionSettings">${RETENTION.labels.save}</button>
          <button type="button" id="runRetentionCleanup">${RETENTION.labels.runNow}</button>
        </div>
        <p id="retentionAdminStatus" class="settings-admin-message" role="status"></p>
        <div id="retentionAdminStats"></div>
        <div id="retentionAdminCategories"></div>
        <div id="retentionLifetimeStats"></div>
      </div>
      <div class="admin-data-actions">
        <button type="button" id="runHealthCheckBtn">Run health check</button>
        <button type="button" id="clearBrowserCachesBtn">Clear local caches</button>
      </div>
      <div id="healthCheckGrid" class="health-check-grid"></div>
    </section>
  `;
  byId("analyticsPanel").append(panel);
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
    // RPC, not /api/push: listing needs no server secrets and must work
    // on whichever host served Admin (the API route is Vercel-only).
    const { data: result, error } = await fetchAllRows((from, to) => supabase.rpc(RPCS.adminListPushSubscriptions).range(from, to));
    if (error || !result) {
      status.textContent = error?.message || "Could not load push subscriptions.";
      count.textContent = "—";
      list.innerHTML = "<p class=\"push-subscribers-empty\">The subscriber list could not be loaded.</p>";
      return;
    }
    status.textContent = `${result.people.length} people on ${result.totalDevices} device${result.totalDevices === 1 ? "" : "s"}${result.stats ? ` · ${result.stats.linkedDevices} linked · ${result.stats.anonymousDevices} anonymous · ${result.stats.laundryWatchers} laundry watcher${result.stats.laundryWatchers === 1 ? "" : "s"}` : ""}.`;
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
    const { data: result, error } = await supabase.rpc(RPCS.adminResetPushSubscriptions);
    button.disabled = false;
    if (error || !result) status.textContent = error?.message || "Could not reset push subscriptions.";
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
  byId("saveRetentionSettings")?.addEventListener("click", () => void saveRetentionSettings());
  byId("runRetentionCleanup")?.addEventListener("click", () => void runRetentionCleanupNow());
  byId("clearBrowserCachesBtn")?.addEventListener("click", () => {
    [STORAGE_KEYS.siteSettingsCache, STORAGE_KEYS.sectionVisibility, STORAGE_KEYS.navOrder, STORAGE_KEYS.profileCache, STORAGE_KEYS.messMenuCache, STORAGE_KEYS.laundryReadyTokenCache]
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

async function loadRetentionAdmin() {
  const host = byId("retentionAdminStats");
  if (!host) return;
  const { data, error } = await supabase.rpc(RPCS.adminRetentionStats);
  const status = byId("retentionAdminStatus");
  if (error || !data) {
    if (status) status.textContent = RETENTION.labels.loadFailed;
    return;
  }
  byId("retentionEnabledSetting").checked = data.enabled !== false;
  byId("retentionDaysSetting").value = data.days ?? RETENTION.defaultDays;
  syncToggleButtons(byId("healthAdminPanel") || document.body);
  const last = data.lastRun || null;
  const triggerLabel = last?.trigger === "manual"
    ? RETENTION.labels.triggerManual
    : last?.trigger === "skipped"
      ? RETENTION.labels.triggerSkipped
      : RETENTION.labels.triggerScheduled;
  host.innerHTML = statCards([
    [RETENTION.labels.lastRun, last?.finished_at ? `${new Date(last.finished_at).toLocaleString()} · ${triggerLabel}` : RETENTION.labels.neverRun],
    [RETENTION.labels.rowsCleaned, last?.rows_cleaned ?? 0],
    [RETENTION.labels.totalRowsCleaned, data.totalRowsCleaned ?? 0],
    [RETENTION.labels.schedule, data.schedule || RETENTION.scheduleLabel],
    [RETENTION.labels.period, `${data.days ?? RETENTION.defaultDays} ${RETENTION.labels.daysUnit}`],
  ]);
  const categories = byId("retentionAdminCategories");
  if (categories) {
    const details = last?.details ?? {};
    categories.innerHTML = `<h3 class="admin-subheading">${escapeHtml(RETENTION.labels.categoriesTitle)}</h3>`
      + statCards(RETENTION.categories.map(([key, label]) => [label, details[key] ?? 0]));
  }
  const lifetime = byId("retentionLifetimeStats");
  if (lifetime) {
    const counters = data.lifetime ?? {};
    lifetime.innerHTML = `<h3 class="admin-subheading">${escapeHtml(RETENTION.labels.lifetimeTitle)}</h3>`
      + statCards(RETENTION.lifetimeStats.map(([key, label]) => [label, counters[key] ?? 0]));
  }
}

async function saveRetentionSettings() {
  const button = byId("saveRetentionSettings");
  const status = byId("retentionAdminStatus");
  const days = Number(byId("retentionDaysSetting").value);
  if (!Number.isInteger(days) || days < RETENTION.minDays || days > RETENTION.maxDays) {
    status.textContent = RETENTION.labels.invalidDays;
    return;
  }
  button.disabled = true;
  const error = await saveSiteSettingsPairs([
    { key: SITE_SETTING_KEYS.operationalRetentionEnabled, value: String(byId("retentionEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.operationalRetentionDays, value: String(days) },
  ]);
  button.disabled = false;
  status.textContent = error ? `Setting could not be saved: ${error.message}` : RETENTION.labels.saved;
  if (!error) void loadRetentionAdmin();
}

async function runRetentionCleanupNow() {
  const button = byId("runRetentionCleanup");
  const status = byId("retentionAdminStatus");
  button.disabled = true;
  status.textContent = RETENTION.labels.running;
  const { data, error } = await supabase.rpc(RPCS.adminRunRetentionCleanup);
  button.disabled = false;
  if (error) {
    status.textContent = `Cleanup could not run: ${error.message}`;
    return;
  }
  status.textContent = `${RETENTION.labels.rowsCleaned}: ${data?.rows_cleaned ?? 0}.`;
  void loadRetentionAdmin();
}

async function loadSigninAdmin() {
  const host = byId("signinAdminStats");
  if (!host) return;
  const [setting, stats] = await Promise.all([
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.googleOneTapEnabled).maybeSingle(),
    supabase.rpc(RPCS.adminSigninStats),
  ]);
  const toggle = byId("googleOneTapEnabledSetting");
  if (toggle && !setting.error) toggle.checked = setting.data?.value !== "false";
  syncToggleButtons(byId("settingsAdminPanel") || document.body);
  const counters = stats.data ?? {};
  host.innerHTML = stats.error ? "" : `<h3 class="admin-subheading">${escapeHtml(AUTH.labels.adminStatsTitle)}</h3>`
    + statCards(AUTH.adminStats.map(([key, label]) => [label, counters[key] ?? 0]));
}


// Live audit (v400): message-rule stats refresh every time the
// section is opened (and in parallel), instead of freezing at
// first load. Form fields are not touched, so unsaved edits stay.
let messageSettingStatsInFlight = null;
function loadMessageSettingStats() {
  if (messageSettingStatsInFlight) return messageSettingStatsInFlight;
  messageSettingStatsInFlight = (async () => {
    const jobs = [
      [RPCS.adminMessageReactionPinStats, "messageReactionPinStats", MESSAGES.adminStats],
      [RPCS.adminMessageThreadSearchStats, "messageThreadSearchStats", MESSAGES.threadSearch.adminStats],
      [RPCS.adminMessageStarredStats, "messageStarredStats", MESSAGES.starred.adminStats],
      [RPCS.adminMessageForwardStats, "messageForwardStats", MESSAGES.forward.adminStats],
      [RPCS.adminMessageDraftStats, "messageDraftStats", MESSAGES.drafts.adminStats],
      [RPCS.adminMessageGroupStats, "messageGroupStats", MESSAGES.groups.adminStats],
      [RPCS.adminMessageMuteDurationStats, "messageMuteDurationStats", MESSAGES.muteDurations.adminStats],
    ];
    const results = await Promise.all(jobs.map(([rpc]) => supabase.rpc(rpc)));
    jobs.forEach(([, hostId, adminStats], index) => {
      const host = byId(hostId);
      const result = results[index];
      if (host) {
        host.innerHTML = result.error || !result.data ? ""
          : statCards(adminStats.map(([key, label]) =>
              [label, result.data[key] ?? 0]));
      }
    });
  })().finally(() => { messageSettingStatsInFlight = null; });
  return messageSettingStatsInFlight;
}

async function loadSettings() {
  const nameInput = byId("siteNameSetting");
  if (!nameInput) return;
  if (nameInput.dataset.loaded === "true") {
    await loadMessageSettingStats();
    return;
  }
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("key,value")
    .in("key", [
      SITE_SETTING_KEYS.siteName,
      SITE_SETTING_KEYS.siteCredit,
      SITE_SETTING_KEYS.defaultTheme,
      SITE_SETTING_KEYS.profileSetupRequired,
      SITE_SETTING_KEYS.profileAvatarUploadsEnabled,
      SITE_SETTING_KEYS.privateMessageRetentionDays,
      SITE_SETTING_KEYS.privateMessageHistoryPageSize,
      SITE_SETTING_KEYS.privateMessageEditWindowMinutes,
      SITE_SETTING_KEYS.privateMessageAttachmentMaxBytes,
      SITE_SETTING_KEYS.privateMessageAttachmentMimeTypes,
      SITE_SETTING_KEYS.privateMessageMaxAttachmentsPerMessage,
      SITE_SETTING_KEYS.privateMessageAttachmentUrlTtlSeconds,
      SITE_SETTING_KEYS.privateMessageAttachmentsEnabled,
      SITE_SETTING_KEYS.privateMessageRepliesEnabled,
      SITE_SETTING_KEYS.privateMessageEditingEnabled,
      SITE_SETTING_KEYS.privateMessageDeletionEnabled,
      SITE_SETTING_KEYS.privateMessageArchiveEnabled,
      SITE_SETTING_KEYS.privateMessageMuteEnabled,
      SITE_SETTING_KEYS.privateMessageMuteDurationsEnabled,
      SITE_SETTING_KEYS.privateMessageConversationDeletionEnabled,
      SITE_SETTING_KEYS.privateMessageInboxSearchEnabled,
      SITE_SETTING_KEYS.privateMessageReactionsEnabled,
      SITE_SETTING_KEYS.privateMessagePinnedEnabled,
      SITE_SETTING_KEYS.privateMessageThreadSearchEnabled,
      SITE_SETTING_KEYS.privateMessageStarredEnabled,
      SITE_SETTING_KEYS.privateMessageForwardEnabled,
      SITE_SETTING_KEYS.privateMessageGroupsEnabled,
      SITE_SETTING_KEYS.pushNotificationsEnabled,
      SITE_SETTING_KEYS.announcementText,
      SITE_SETTING_KEYS.announcementVisible,
      SITE_SETTING_KEYS.announcementImportant,
      SITE_SETTING_KEYS.announcementLink,
      SITE_SETTING_KEYS.announcementExpires,
      SITE_SETTING_KEYS.androidApkUrl,
    ]);

  if (error) {
    byId("siteSettingsMessage").textContent = `Settings could not be loaded: ${error.message}`;
    return;
  }
  const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  nameInput.value = values.site_name || "TheDayBoard";
  byId("siteCreditSetting").value = values.site_credit || "";
  byId("defaultThemeSetting").value = values.default_theme === "light" ? "light" : THEME.default;
  byId("profileSetupRequiredSetting").checked = values.profile_setup_required !== "false";
  byId("avatarUploadsEnabledSetting").checked = values.profile_avatar_uploads_enabled !== "false";
  byId("messageRetentionDaysSetting").value = values.private_message_retention_days || String(MESSAGES.defaults.retentionDays);
  byId("messageHistoryPageSizeSetting").value = values.private_message_history_page_size || String(MESSAGES.defaults.historyPageSize);
  byId("messageEditWindowSetting").value = values.private_message_edit_window_minutes || String(MESSAGES.defaults.editWindowMinutes);
  byId("messageAttachmentMaxMbSetting").value = (Number(values.private_message_attachment_max_bytes || MESSAGES.defaults.attachmentMaxBytes) / 1048576).toString();
  byId("messageAttachmentCountSetting").value = values.private_message_max_attachments_per_message || String(MESSAGES.defaults.maxAttachments);
  byId("messageAttachmentTypesSetting").value = values.private_message_attachment_mime_types || MESSAGES.defaults.attachmentMimeTypes;
  byId("messageAttachmentUrlTtlSetting").value = values.private_message_attachment_url_ttl_seconds || String(MESSAGES.defaults.attachmentUrlTtlSeconds);
  byId("messageAttachmentsEnabledSetting").checked = values.private_message_attachments_enabled !== "false";
  byId("messageRepliesEnabledSetting").checked = values.private_message_replies_enabled !== "false";
  byId("messageEditingEnabledSetting").checked = values.private_message_editing_enabled !== "false";
  byId("messageDeletionEnabledSetting").checked = values.private_message_deletion_enabled !== "false";
  byId("messageArchiveEnabledSetting").checked = values.private_message_archive_enabled !== "false";
  byId("messageMuteEnabledSetting").checked = values.private_message_mute_enabled !== "false";
  byId("messageMuteDurationsEnabledSetting").checked = values.private_message_mute_durations_enabled !== "false";
  byId("messageConversationDeletionEnabledSetting").checked = values.private_message_conversation_deletion_enabled !== "false";
  byId("messageInboxSearchEnabledSetting").checked = values.private_message_inbox_search_enabled !== "false";
  byId("messageReactionsEnabledSetting").checked = values.private_message_reactions_enabled !== "false";
  byId("messagePinnedEnabledSetting").checked = values.private_message_pinned_enabled !== "false";
  byId("messageThreadSearchEnabledSetting").checked = values.private_message_thread_search_enabled !== "false";
  byId("messageStarredEnabledSetting").checked = values.private_message_starred_enabled !== "false";
  byId("messageForwardEnabledSetting").checked = values.private_message_forward_enabled !== "false";
  byId("messageGroupsEnabledSetting").checked = values.private_message_groups_enabled !== "false";
  byId("messageDraftsEnabledSetting").checked = values.private_message_drafts_enabled !== "false";
  byId("pushNotificationsEnabledSetting").checked = values.push_notifications_enabled !== "false";
  byId("androidApkUrlSetting").value = values.android_apk_url || "";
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
  await loadMessageSettingStats();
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
    || !Number.isInteger(messageSettings.historyPageSize) || messageSettings.historyPageSize < 10
    || !Number.isInteger(messageSettings.editWindowMinutes) || messageSettings.editWindowMinutes < 1 || messageSettings.editWindowMinutes > 1440
    || !Number.isFinite(messageSettings.attachmentMaxBytes) || messageSettings.attachmentMaxBytes < 104858
    || !Number.isInteger(messageSettings.attachmentCount) || messageSettings.attachmentCount < 1 || messageSettings.attachmentCount > 20
    || !Number.isInteger(messageSettings.attachmentUrlTtl) || messageSettings.attachmentUrlTtl < 300 || messageSettings.attachmentUrlTtl > 604800
    || !messageSettings.attachmentTypes.length || messageSettings.attachmentTypes.some((type) => !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(type))) {
    message.textContent = "Check the messaging limits and enter valid MIME types before saving.";
    return;
  }
  const updates = [
    { key: SITE_SETTING_KEYS.siteName, value: byId("siteNameSetting").value.trim() },
    { key: SITE_SETTING_KEYS.siteCredit, value: byId("siteCreditSetting").value.trim() },
    { key: SITE_SETTING_KEYS.defaultTheme, value: byId("defaultThemeSetting").value },
    { key: SITE_SETTING_KEYS.googleOneTapEnabled, value: String(byId("googleOneTapEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.profileSetupRequired, value: String(byId("profileSetupRequiredSetting").checked) },
    { key: SITE_SETTING_KEYS.profileAvatarUploadsEnabled, value: String(byId("avatarUploadsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageRetentionDays, value: String(messageSettings.retentionDays) },
    { key: SITE_SETTING_KEYS.privateMessageHistoryPageSize, value: String(messageSettings.historyPageSize) },
    { key: SITE_SETTING_KEYS.privateMessageEditWindowMinutes, value: String(messageSettings.editWindowMinutes) },
    { key: SITE_SETTING_KEYS.privateMessageAttachmentMaxBytes, value: String(messageSettings.attachmentMaxBytes) },
    { key: SITE_SETTING_KEYS.privateMessageAttachmentMimeTypes, value: messageSettings.attachmentTypes.join(",") },
    { key: SITE_SETTING_KEYS.privateMessageMaxAttachmentsPerMessage, value: String(messageSettings.attachmentCount) },
    { key: SITE_SETTING_KEYS.privateMessageAttachmentUrlTtlSeconds, value: String(messageSettings.attachmentUrlTtl) },
    { key: SITE_SETTING_KEYS.privateMessageAttachmentsEnabled, value: String(byId("messageAttachmentsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageRepliesEnabled, value: String(byId("messageRepliesEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageEditingEnabled, value: String(byId("messageEditingEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageDeletionEnabled, value: String(byId("messageDeletionEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageArchiveEnabled, value: String(byId("messageArchiveEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageMuteEnabled, value: String(byId("messageMuteEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageMuteDurationsEnabled, value: String(byId("messageMuteDurationsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageConversationDeletionEnabled, value: String(byId("messageConversationDeletionEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageInboxSearchEnabled, value: String(byId("messageInboxSearchEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageReactionsEnabled, value: String(byId("messageReactionsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessagePinnedEnabled, value: String(byId("messagePinnedEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageThreadSearchEnabled, value: String(byId("messageThreadSearchEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageStarredEnabled, value: String(byId("messageStarredEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageForwardEnabled, value: String(byId("messageForwardEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageGroupsEnabled, value: String(byId("messageGroupsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.privateMessageDraftsEnabled, value: String(byId("messageDraftsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.pushNotificationsEnabled, value: String(byId("pushNotificationsEnabledSetting").checked) },
    { key: SITE_SETTING_KEYS.androidApkUrl, value: byId("androidApkUrlSetting").value.trim() },
    { key: SITE_SETTING_KEYS.announcementText, value: byId("announcementTextSetting").value.trim() },
    { key: SITE_SETTING_KEYS.announcementLink, value: byId("announcementLinkSetting").value.trim() },
    {
      key: SITE_SETTING_KEYS.announcementExpires,
      value: expiryDate ? expiryDate.toISOString() : "",
    },
    { key: SITE_SETTING_KEYS.announcementVisible, value: String(byId("announcementVisibleSetting").checked) },
    { key: SITE_SETTING_KEYS.announcementImportant, value: String(byId("announcementImportantSetting").checked) },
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
    ["Section visibility", () => supabase.from(TABLES.sectionVisibility).select("section_key").limit(1)],
    ["User profiles", () => supabase.from(TABLES.userProfiles).select("id,username").limit(1)],
    ["Username RPC", () => supabase.rpc(RPCS.checkUsernameAvailable, { candidate: "test_check" })],
    ["Avatars bucket", () => supabase.storage.from(BUCKETS.avatars).list("", { limit: 1 })],
    ["Laundry status", () => supabase.from(TABLES.laundryStatus).select("ready_token").limit(1)],
    ["Academic dates", () => supabase.from(TABLES.academicDates).select("id").limit(1)],
    ["Lost & Found", () => supabase.from(TABLES.lostFoundItems).select("id").limit(1)],
    ["Access logs", () => supabase.rpc(RPCS.adminListAccessLogs, { p_limit: 1 })],
    ["Push subscriptions", () => fetchAllRows((from, to) => supabase.rpc(RPCS.adminListPushSubscriptions).range(from, to))],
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
      await new Promise((resolve) => setTimeout(resolve, TIMEOUTS.adminAuthRetryMs));
    }
  }
  session ??= cachedSession;
  const { data: freshUser, error: userError } = await supabase.auth.getUser()
    .catch(() => ({ data: null, error: true }));
  if (userError || !freshUser?.user) {
    return showLogin("Your session could not be verified just now. You are still signed in — check your connection and reload this page.");
  }
  const { data: profile, error } = await supabase.from(TABLES.userProfiles).select("is_active, display_name, username").eq("id", session.user.id).maybeSingle();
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
  watchAdminPresence();
  createSectionNav();
  createUsersPanel();
  createAccessLogsPanel();
  createGamesStatsPanel();
  createJamPanel();
  createLaundryPanel();
  createMessPanel();
  createBusPanel();
  createLostFoundAdminPanel();
  createClubsPanel();
  createSplitPanel();
  addPanelToggle("lostFoundAdminPanel", "lost_found_submissions_enabled", "Submissions open", "When off, users cannot report new lost/found items.");
  createPrivateMessagesAdminPanel();
  createDatesAdminPanel();
  initializeCurriculumAdmin();
  const visibilityPanel = byId("sectionVisibilityPanel") || createVisibilityPanel();
  createFeaturePanels();
  createCustomisationPanel();
  createOrderPanel();
  createSettingsPanel();
  splitMixedAdminPanels();

  let savedSection = "traffic";
  try {
    const storedSection = location.hash.slice(1) || localStorage.getItem(STORAGE_KEYS.adminSection);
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
  if (session) startPresenceHeartbeat(supabase, session); else stopPresenceHeartbeat();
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
  const { error } = await startGoogleOAuth(supabase, redirectTo);
  if (error) {
    event.currentTarget.disabled = false;
    byId("adminMessage").textContent = error.message || "Google sign-in could not be started.";
  }
});

byId("adminSignOut").addEventListener("click", () => void signOutGoogle(supabase));

initializeTheme();
void initializeAdmin();
