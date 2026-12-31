import "./site-chrome.js?v=20261231-fix1048";
import "./section-visibility.js?v=20261231-fix1048";
import "./brand.js?v=20261231-fix1048";
import "./ui-polish.js?v=20261231-fix1048";
import "./traffic.js?v=20261231-fix1048";
import { HOME_PAGE_CARDS, NAVIGATION_ORDER } from "./site-sections.js?v=20261231-fix1048";
import { installSiteNavigation, updateSiteNavigationOrder } from "./site-navigation.js?v=20261231-fix1048";
import {
  clearCachedProfile,
  getInitials,
  identityLabel,
  isSafeAvatarUrl,
  readCachedProfile,
  writeCachedProfile,
} from "./profile-utils.js?v=20261231-fix1048";
import { loadSiteCustomisation } from "./site-customisation.js?v=20261231-fix1048";
import { LIMITS, TIMEOUTS, LIVE, TABLES, RPCS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS, PROFILE } from "./config.js";
import { startPresenceHeartbeat, stopPresenceHeartbeat } from "./presence.js?v=20261231-fix1048";
import { rememberLastGoogleAccount, suppressGoogleOneTap } from "./google-auth.js?v=20261231-fix1048";

window.__dayboardNavStarted = true;
const THEME_KEY = STORAGE_KEYS.theme;
const THEME_ENABLED_CACHE_KEY = STORAGE_KEYS.themeEnabled;
const NAV_ORDER_CACHE_KEY = STORAGE_KEYS.navOrder;
const NAV_ORDER = NAVIGATION_ORDER.map(([path]) => path);
const NAV_ORDER_SET = new Set(NAV_ORDER);
const root = document.documentElement;

installSiteNavigation();

// Returning signed-in users must never flash "Sign in" / "Hi, there." while
// the session restores: paint the cached profile (pfp + greeting name)
// immediately; the session sync below confirms or clears it.
try {
  const cachedProfile = JSON.parse(localStorage.getItem(STORAGE_KEYS.profileCache) || "null");
  // Only paint the cache if it belongs to the stored session user: after
  // an account is deleted/recreated (new id) or a different account signs
  // in on this device, the old name/avatar must not reappear.
  const sessionUserId = (() => { try {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
    const raw = key ? JSON.parse(localStorage.getItem(key) || "null") : null;
    return raw?.user?.id || raw?.currentSession?.user?.id || null;
  } catch { return null; } })();
  if (cachedProfile?.id && sessionUserId && cachedProfile.id !== sessionUserId) clearCachedProfile();
  else if (cachedProfile?.id) {
    const cachedName = [cachedProfile.display_name, cachedProfile.name,
      cachedProfile.username ? `@${String(cachedProfile.username).replace(/^@+/, "")}` : ""]
      .map((v) => String(v || "").trim()).find(Boolean) || "";
    const firstName = cachedName.startsWith("@") ? cachedName : cachedName.split(/\s+/).filter(Boolean)[0] || "";
    if (firstName) document.querySelectorAll("[data-user-name]").forEach((el) => { el.textContent = firstName; });
    if (cachedProfile.avatar_url && isSafeAvatarUrl(cachedProfile.avatar_url)) {
      document.querySelectorAll(".sign-in-link").forEach((link) => {
        link.hidden = false;
        link.setAttribute("href", "/profile");
        link.classList.add("is-signed-in");
        link.setAttribute("aria-label", "Profile");
        const avatar = document.createElement("span");
        avatar.className = "nav-profile-avatar";
        avatar.setAttribute("aria-hidden", "true");
        const img = document.createElement("img");
        img.src = cachedProfile.avatar_url;
        img.alt = "";
        avatar.append(img);
        link.replaceChildren(avatar);
      });
    }
  }
} catch { /* no cached profile: session sync paints the real state */ }
// Nav links + cached avatar are painted: reveal the bar. Until here the
// static logo + theme pill placeholder stays hidden (inline critical CSS
// in site-shell.js), so it can never flash on any page incl. sign-in.
root.classList.add("nav-built");

// Noncritical modules load at idle so first paint / first tap stay instant.
const whenIdle = (fn) => {
  if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: TIMEOUTS.idleTimeoutMs });
  else setTimeout(fn, TIMEOUTS.idleFallbackMs);
};
let commandPalettePromise = null;
const loadCommandPalette = () => {
  commandPalettePromise ??= import("./command-palette.js?v=20261231-fix1048").catch(() => null);
  return commandPalettePromise;
};
whenIdle(loadCommandPalette);
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") void loadCommandPalette();
}, { passive: true });
let pushModulePromise = null;
const mountPushNotifications = (session) => {
  // The alerts button only lives on the home page; do not download the
  // push module on every other page just to find no host for it.
  if (!document.querySelector(".home-meta-line")) return;
  pushModulePromise ??= import("./push-notifications.js?v=20261231-fix1048").catch(() => null);
  void pushModulePromise.then((mod) => mod?.mountPushNotifications(session));
};
// Some pages do not include offline-prompt.js, so the service worker
// (offline support + push) never registered there. Load it at idle
// from here instead; it is idempotent on pages that include it directly.
whenIdle(() => { void import("./offline-prompt.js?v=20261231-fix1048").catch(() => null); });
// Jam handy bar: only download it when this tab is in a room and the
// current page is not the Jam page itself (which has full controls).
try {
  if (sessionStorage.getItem(STORAGE_KEYS.jamRoom) &&
      !/^\/(listen|signin)(?:\.html)?\/?$/i.test(location.pathname)) {
    void import("./jam-mini.js?v=20261231-fix1048")
      .then((mod) => mod.mountJamMini()).catch(() => null);
  }
} catch { /* storage unavailable: no handy bar */ }


const getUserName = (session, profile = null) => {
  const metadata = session?.user?.user_metadata ?? {};
  const cached = session?.user?.id ? readCachedProfile(session.user.id) : null;
  const candidates = [
    profile?.display_name, profile?.name,
    cached?.display_name, cached?.name,
    metadata.full_name, metadata.name, metadata.given_name,
    profile?.username ? `@${String(profile.username).replace(/^@+/, "")}` : "",
    cached?.username ? `@${String(cached.username).replace(/^@+/, "")}` : "",
    metadata.username ? `@${String(metadata.username).replace(/^@+/, "")}` : "",
    session?.user?.email?.split("@")[0],
  ];
  return candidates.map((v) => String(v || "").trim()).find(Boolean) || "there";
};

const personalizeUserInterface = (session, profile = null) => {
  if (!session) {
    document.querySelectorAll("[data-user-name]").forEach((element) => {
      element.textContent = "there";
    });
    return;
  }

  const name = getUserName(session, profile);
  document.querySelectorAll("[data-user-name]").forEach((element) => {
    element.textContent = name.startsWith("@") ? name : name.split(/\s+/).filter(Boolean)[0] || "there";
  });

};

const updateSignInState = (session, profile = null) => {
  document.querySelectorAll(".sign-in-link").forEach((link) => {
    if (!session) {
      // No Sign in button in the nav bar: hide it signed-out; it only
      // appears as the profile avatar once signed in.
      link.hidden = true;
      link.classList.remove("is-signed-in");
      link.removeAttribute("title");
      return;
    }
    link.hidden = false;

    const email = session.user?.email || "your account";
    const metadata = session.user?.user_metadata ?? {};
    const username = profile?.username || "";
    const avatarUrl =
      profile?.avatar_url !== undefined && profile?.avatar_url !== null
        ? profile.avatar_url
        : metadata.avatar_url || metadata.picture || "";
    const displayName = profile?.display_name || metadata.full_name || metadata.name || "";
    const labelText = displayName || (username ? `@${username}` : "Profile");
    const initials = getInitials(displayName, username, email);

    link.setAttribute("href", "/profile");
    link.replaceChildren();

    const avatar = document.createElement("span");
    avatar.className = "nav-profile-avatar";
    avatar.setAttribute("aria-hidden", "true");
    if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = "";
      avatar.append(img);
    } else {
      avatar.textContent = initials;
    }

    link.append(avatar);
    const titleLabel = username ? `${labelText} (@${username})` : email;
    link.setAttribute("aria-label", `Profile for ${titleLabel}`);
    link.title = `Edit profile (${titleLabel})`;
    link.classList.add("is-signed-in");
  });
};


const authErrorParams = new URLSearchParams(`${location.search}${location.hash.replace(/^#/, "&")}`);
const authError = authErrorParams.get("error_description") || authErrorParams.get("error");
if (authError) {
  const notice = document.createElement("p");
  notice.className = "auth-status-notice";
  notice.setAttribute("role", "alert");
  notice.textContent = `Sign-in could not be completed: ${authError.replace(/\+/g, " ")}`;
  document.querySelector("main")?.prepend(notice);
  history.replaceState(null, "", location.pathname);
}

const normalizeNavigationOrder = (value) => {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const savedOrder = values
    .map((path) => String(path).trim().replace(/^\//, "").replace(/\.html$/, "")).map((path) => `/${path}`)
    .filter((path, index, paths) => NAV_ORDER_SET.has(path) && paths.indexOf(path) === index);
  const order = [...savedOrder, ...NAV_ORDER.filter((path) => !savedOrder.includes(path))];
  return order.length ? order : null;
};

function installHomeCards() {
  const grid = document.querySelector('.service-grid[aria-label="Pages"]');
  if (!grid || grid.dataset.registryReady === "true") return;
  grid.dataset.registryReady = "true";
  const hiddenSections = new Set((root.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  grid.replaceChildren(...HOME_PAGE_CARDS.map((entry, index) => {
    const card = document.createElement("a");
    card.className = "service-card";
    card.href = entry.path;
    card.dataset.feature = entry.visibilityKey;
    card.hidden = hiddenSections.has(entry.visibilityKey);

    const title = document.createElement("strong");
    title.textContent = entry.title;
    const description = document.createElement("small");
    description.textContent = entry.description;
    card.append(title, description);
    return card;
  }));
}

const applyNavigationOrder = (value) => {
  const order = normalizeNavigationOrder(value);
  if (!order) return;

  updateSiteNavigationOrder(order);

  const grid = document.querySelector('.service-grid[aria-label="Pages"]');
  if (grid) {
    const cards = new Map([...grid.querySelectorAll(":scope > .service-card")].map((card) => [
      new URL(card.href, location.href).pathname.replace(/\.html$/, ""),
      card,
    ]));
    order.forEach((path) => {
      const card = cards.get(path);
      if (card) grid.append(card);
    });
    [...grid.querySelectorAll(":scope > .service-card")].forEach((card, index) => {
      const number = card.querySelector(".service-number");
      if (number) number.textContent = String(index + 1).padStart(2, "0");
    });
  }

  const dashboard = document.querySelector(".campus-dashboard .dashboard-grid");
  if (dashboard) {
    const cards = new Map([...dashboard.querySelectorAll(":scope > .dashboard-card")].map((card) => [
      new URL(card.href, location.href).pathname.replace(/\.html$/, ""),
      card,
    ]));
    order.forEach((path) => {
      const card = cards.get(path);
      if (card) dashboard.append(card);
    });
  }
};

installHomeCards();

const readLocalSetting = (key) => {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn(`Saved setting ${key} could not be read.`, error);
    return null;
  }
};

const writeLocalSetting = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn(`Setting ${key} could not be saved.`, error);
  }
};

const cachedNavOrder = normalizeNavigationOrder(readLocalSetting(NAV_ORDER_CACHE_KEY));
if (cachedNavOrder) applyNavigationOrder(cachedNavOrder);

const themeToggle = document.querySelector(".theme-toggle");
const themeLabel = themeToggle?.querySelector("[data-theme-toggle-label]");
const applyTheme = (theme) => {
  const dusk = theme === "dusk";
  root.dataset.theme = dusk ? "dusk" : "light";
  themeToggle?.setAttribute("aria-pressed", String(dusk));
  if (themeLabel) themeLabel.textContent = dusk ? "Dark" : "Light";
};

applyTheme(root.dataset.theme === "dusk" ? "dusk" : "light");
themeToggle?.addEventListener("click", () => {
  const theme = root.dataset.theme === "dusk" ? "light" : "dusk";
  writeLocalSetting(THEME_KEY, theme);
  applyTheme(theme);
});

document.querySelectorAll(".campus-menu").forEach((menu) => {
  const trigger = menu.querySelector("summary");
  const links = menu.querySelectorAll(".campus-nav-link");
  const close = () => menu.removeAttribute("open");
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      event.preventDefault();
      close();
      trigger.focus();
    }
  });
  links.forEach((link) => link.addEventListener("click", close));
});

// Footer + its live clock are rendered centrally by scripts/site-chrome.js.

const revealTargets = document.querySelectorAll(".service-card, .placement-stat, .placement-record, .club-card, .route-group, .course-panel, .notice-card");
if ("IntersectionObserver" in window && document.documentElement.dataset.motion !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const revealObserver = new IntersectionObserver((entries, observer) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add("is-revealed");
    observer.unobserve(entry.target);
  }), { threshold: 0.08 });
  revealTargets.forEach((target, index) => {
    target.dataset.reveal = "";
    target.style.transitionDelay = `${Math.min(index % LIMITS.navStaggerSteps * TIMEOUTS.navStaggerMs, TIMEOUTS.navStaggerCapMs)}ms`;
    revealObserver.observe(target);
  });
} else revealTargets.forEach((target) => target.classList.add("is-revealed"));

const supabasePromise = import("./supabase.js")
  .then(({ supabase }) => supabase)
  .catch((error) => {
    console.error("Supabase client could not be loaded.", error);
    return null;
  });

async function loadNavigationOrder() {
  const supabase = await supabasePromise;
  if (!supabase) return;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.navOrder)
    .maybeSingle();
  if (error) {
    console.error("Navigation order could not be loaded.", error);
    return;
  }
  const order = normalizeNavigationOrder(data?.value) ?? NAV_ORDER;
  applyNavigationOrder(order);
  writeLocalSetting(NAV_ORDER_CACHE_KEY, order.join(","));
}

async function applyThemeAvailability() {
  const supabase = await supabasePromise;
  if (!supabase) return;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.themeEnabled)
    .maybeSingle();
  if (error) {
    console.error("Theme availability could not be loaded.", error);
    return;
  }
  const enabled = data?.value !== "false";
  root.dataset.themeEnabled = String(enabled);
  document.querySelectorAll(".theme-toggle").forEach((toggle) => {
    toggle.hidden = !enabled;
  });
  writeLocalSetting(THEME_ENABLED_CACHE_KEY, String(enabled));
  if (!enabled) {
    applyTheme("light");
    writeLocalSetting(THEME_KEY, "light");
  }
}

const authSessionNotice = (message) => {
  const notice = document.createElement("p");
  notice.className = "auth-status-notice";
  notice.setAttribute("role", "status");
  notice.textContent = message;
  document.querySelector("main")?.prepend(notice);
};

let activeNavSession = null;

function logAuthenticatedPageFetch(supabase, session) {
  if (!session?.user?.id) return;
  const path = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
  const throttleKey = STORAGE_KEYS.lastAccessLog;
  const now = Date.now();
  try {
    const prev = JSON.parse(sessionStorage.getItem(throttleKey) || "null");
    if (prev && prev.userId === session.user.id && prev.path === path && now - Number(prev.ts) < 15000) {
      return;
    }
    sessionStorage.setItem(throttleKey, JSON.stringify({ userId: session.user.id, path, ts: now }));
  } catch {}
  let sessionId = null;
  try {
    sessionId = sessionStorage.getItem(STORAGE_KEYS.campusSessionId);
  } catch {}
  void supabase.rpc(RPCS.logUserAccess, { p_page_path: path, p_session_id: sessionId }).then(({ error }) => {
    if (
      error &&
      !["PGRST202", "PGRST205", "42P01"].includes(error.code) &&
      !/does not exist|schema cache/i.test(error.message ?? "")
    ) {
      console.warn("Access log could not be recorded.", error.message);
    }
  });
}

// A deleted account's stored session still looks valid locally (the JWT
// has not expired), so getSession() alone never logs them out. Validate
// against the server: getUser() fails with an auth error once the auth
// user is gone. Network/offline errors must never sign anyone out.
let forcedSignOutStarted = false;
async function forceSignOutRemovedAccount(supabase) {
  if (forcedSignOutStarted) return;
  forcedSignOutStarted = true;
  activeNavSession = null;
  clearCachedProfile();
  // One Tap must not silently sign the removed account straight back in
  // (that would recreate it); local scope clears this device's session
  // without needing the deleted server session.
  suppressGoogleOneTap();
  try { await supabase.auth.signOut({ scope: "local" }); } catch { /* already gone */ }
  if (!/^\/signin(?:\.html)?\/?$/i.test(location.pathname)) {
    location.replace(new URL("/signin", location.href).href);
  }
}

const AUTH_REJECTED_STATUSES = new Set([400, 401, 403, 404]);
async function validateSessionWithServer(supabase, session) {
  if (!session?.user?.id) return true;
  try {
    let { data, error } = await supabase.auth.getUser();
    if (!data?.user && error && AUTH_REJECTED_STATUSES.has(error.status)) {
      // Expired access token vs deleted user look alike: one refresh
      // attempt separates them (a deleted user's refresh also fails).
      const refreshed = await supabase.auth.refreshSession().catch(() => null);
      if (refreshed?.data?.session) {
        ({ data, error } = await supabase.auth.getUser());
      }
    }
    if (data?.user) return true;
    if (error && AUTH_REJECTED_STATUSES.has(error.status)) {
      await forceSignOutRemovedAccount(supabase);
      return false;
    }
  } catch { /* offline/transient: keep the session */ }
  return true;
}

async function syncUserProfile(supabase, session, authEvent = "") {
  // A spurious null (INITIAL_SESSION before storage restore, token refresh
  // in flight) must never overwrite a known signed-in pfp/greeting with
  // "Sign in" / "there" — only a real sign-out clears it.
  if (!session && activeNavSession && authEvent !== "SIGNED_OUT") return;
  activeNavSession = session;
  mountPushNotifications(session);
  if (!session) {
    clearCachedProfile();
    updateSignInState(null, null);
    personalizeUserInterface(null, null);
    return;
  }

  rememberLastGoogleAccount(session);
  logAuthenticatedPageFetch(supabase, session);

  const cached = readCachedProfile(session.user.id);
  updateSignInState(session, cached);
  personalizeUserInterface(session, cached);

  let { data, error } = await supabase
    .from(TABLES.userProfiles)
    .select("id, display_name, username, avatar_url, is_active, batch_year, branch, updated_at")
    .eq("id", session.user.id)
    .maybeSingle();
  if (error?.code === "42703") {
    ({ data, error } = await supabase
      .from(TABLES.userProfiles)
      .select("id, display_name, username, avatar_url, is_active, updated_at")
      .eq("id", session.user.id)
      .maybeSingle());
  }

  if (activeNavSession?.user?.id !== session.user.id) return;
  if (error || !data) return;
  // Suspended by an admin (Account active unchecked): sign out here too,
  // not just block data access behind a still-signed-in shell.
  if (data.is_active === false) {
    await forceSignOutRemovedAccount(supabase);
    return;
  }
  data = await ensureBatchBranch(supabase, session, data);
  writeCachedProfile(session.user.id, data);
  updateSignInState(session, data);
  personalizeUserInterface(session, data);
}


// Complete-your-profile step: shown after sign-in, before entering the
// site, whenever batch or branch is missing. Non-cancellable — no Later,
// no backdrop/Escape close; only a successful save closes it. Never on
// the sign-in card. A choice saved by the old sign-in-card fields is
// still applied here once and cleared.
const batchOptions = (sel) => { const now=new Date().getFullYear();
  for(let y=now+PROFILE.batchYearsAhead;y>=now-PROFILE.batchYearsBack;y-=1)
    sel.insertAdjacentHTML("beforeend",`<option value="${y}">${y} batch</option>`); };
const branchOptions = (sel) => PROFILE.branches.forEach(b=>
  sel.insertAdjacentHTML("beforeend",`<option value="${b}">${b}</option>`));
async function ensureBatchBranch(supabase, session, data){
  if(!session||!data) return data;
  if(data.batch_year && data.branch) return data;
  try{ const pend=JSON.parse(localStorage.getItem(STORAGE_KEYS.pendingBatchBranch)||"null");
    if(pend?.batch_year&&pend?.branch){
      const {data:upd,error}=await supabase.from(TABLES.userProfiles)
        .update({batch_year:Number(pend.batch_year),branch:pend.branch})
        .eq("id",session.user.id).select("id, display_name, username, avatar_url, is_active, batch_year, branch, updated_at").maybeSingle();
      if(!error&&upd){ localStorage.removeItem(STORAGE_KEYS.pendingBatchBranch); return upd; }
    } }catch{}
  if(/^\/signin(?:\.html)?\/?$/i.test(location.pathname)) return data;
  if(document.querySelector(".batch-branch-prompt")) return data;
  const wrap=document.createElement("div"); wrap.className="batch-branch-prompt";
  wrap.innerHTML=`<div class="batch-branch-card" role="dialog" aria-modal="true" aria-label="Complete your profile">
    <h2>Complete your profile</h2><p>Pick your batch and branch to enter TheDayBoard.</p>
    <label>Batch<select id="bbBatch"><option value="">Select batch</option></select></label>
    <label>Branch<select id="bbBranch"><option value="">Select branch</option></select></label>
    <button type="button" class="btn-primary" id="bbSave">Save and continue</button>
    <p class="batch-branch-error" id="bbError" role="alert"></p></div>`;
  document.body.append(wrap);
  document.documentElement.classList.add("batch-branch-open");
  const bSel=wrap.querySelector("#bbBatch"), brSel=wrap.querySelector("#bbBranch");
  batchOptions(bSel); branchOptions(brSel);
  if(data.batch_year) bSel.value=String(data.batch_year);
  if(data.branch) brSel.value=data.branch;
  // Non-cancellable: backdrop click and Escape do nothing.
  wrap.addEventListener("click",(e)=>{ if(e.target===wrap) (bSel.value?brSel:bSel).focus(); });
  wrap.addEventListener("keydown",(e)=>{ if(e.key==="Escape"){ e.preventDefault(); e.stopPropagation(); } });
  (bSel.value?brSel:bSel).focus();
  const saveBtn=wrap.querySelector("#bbSave");
  saveBtn.addEventListener("click",async()=>{
    const err=wrap.querySelector("#bbError");
    if(!bSel.value||!brSel.value){ err.textContent="Pick your batch and branch."; (bSel.value?brSel:bSel).focus(); return; }
    err.textContent=""; saveBtn.disabled=true; saveBtn.textContent="Saving…";
    const {error}=await supabase.from(TABLES.userProfiles)
      .update({batch_year:Number(bSel.value),branch:brSel.value}).eq("id",session.user.id);
    if(error){ err.textContent="Could not save. Try again."; saveBtn.disabled=false; saveBtn.textContent="Save and continue"; }
    else { document.documentElement.classList.remove("batch-branch-open"); wrap.remove(); } });
  return data;
}

window.addEventListener("dayboard:profile-updated", (event) => {
  if (!activeNavSession || !event.detail) return;
  updateSignInState(activeNavSession, event.detail);
  personalizeUserInterface(activeNavSession, event.detail);
});

async function initializeAuthentication() {
  const supabase = await supabasePromise;
  if (!supabase) return;

  supabase.auth.onAuthStateChange((event, session) => {
    if (session) startPresenceHeartbeat(supabase, session); else stopPresenceHeartbeat();
    void syncUserProfile(supabase, session, event);
    if (event !== "INITIAL_SESSION") {
    }
  });

  const [authSettingResult, sessionResult] = await Promise.all([
    supabase
      .from(TABLES.sectionVisibility)
      .select("is_public")
      .eq("section_key", "auth")
      .maybeSingle(),
    supabase.auth.getSession(),
  ]);
  if (authSettingResult.error) {
    console.error("Sign-in requirement could not be loaded.", authSettingResult.error);
  }
  if (sessionResult.error) {
    console.error("Authentication state could not be loaded.", sessionResult.error);
  }

  try {
    if (authSettingResult.data?.is_public === false) localStorage.setItem(STORAGE_KEYS.authRequired, "1");
    else if (authSettingResult.data) localStorage.removeItem(STORAGE_KEYS.authRequired);
  } catch {}
  let session = sessionResult.data?.session ?? null;
  // A transient getSession failure (offline, token refresh in flight)
  // must not bounce a signed-in user to sign-in: retry via refresh once,
  // and never redirect when the check itself errored.
  if (!session && sessionResult.error) {
    try {
      const refreshed = await supabase.auth.refreshSession();
      session = refreshed.data?.session ?? null;
    } catch { session = null; }
  }
  // Deleted accounts keep a locally-valid session; only the server
  // check below logs them out on reload.
  if (session && !(await validateSessionWithServer(supabase, session))) return;
  if (session) startPresenceHeartbeat(supabase, session);
  // Returning to the app re-checks too (throttled), so a deletion or
  // suspension lands without waiting for a manual reload.
  let lastSessionValidateAt = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !activeNavSession) return;
    if (Date.now() - lastSessionValidateAt < LIVE.sessionValidateMs) return;
    lastSessionValidateAt = Date.now();
    void validateSessionWithServer(supabase, activeNavSession).then((valid) => {
      if (valid && activeNavSession) void syncUserProfile(supabase, activeNavSession);
    });
  });
  const isSignInPage = /^\/signin(?:\.html)?\/?$/i.test(location.pathname);
  if (!isSignInPage && authSettingResult.data?.is_public === false && !session && !sessionResult.error) {
    const returnPath = `${location.pathname}${location.search}`;
    const signInUrl = new URL("/signin", location.href);
    signInUrl.searchParams.set("return", returnPath);
    location.replace(signInUrl.href);
    return;
  }

  document.documentElement.classList.add("dayboard-ready");

  if (!sessionResult.error) {
    await syncUserProfile(supabase, session);
  }
  if (!session && !sessionResult.error && !/^\/signin(?:\.html)?\/?$/i.test(location.pathname)) {
    const url = new URL("/signin", location.href);
    url.searchParams.set("return", location.pathname + location.search);
    location.replace(url.href); return;
  }
  if (!session && (location.hash.includes("access_token") || location.search.includes("code="))) {
    authSessionNotice("Your Google sign-in returned, but this browser did not save the session. Please sign in again from this same site address.");
  }
}

void supabasePromise.then((supabase) => loadSiteCustomisation(supabase)).catch((error) => console.error("Site customisation could not be loaded.", error));
void loadNavigationOrder().catch((error) => console.error("Navigation order could not be loaded.", error));
void applyThemeAvailability().catch((error) => console.error("Theme availability could not be loaded.", error));
void initializeAuthentication().catch((error) => {
  console.error("Authentication state could not be loaded.", error);
  document.documentElement.classList.add("dayboard-ready");
});
// Service-worker update checks live in offline-prompt.js / site-shell.js
// behind one shared LIVE.swUpdateCheckMs throttle; no extra check here.
