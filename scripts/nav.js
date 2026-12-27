import "./site-chrome.js?v=20261226-fix838";
import "./section-visibility.js?v=20261226-fix838";
import "./brand.js?v=20261226-fix838";
import "./ui-polish.js?v=20261226-fix838";
import "./traffic.js?v=20261226-fix838";
import { HOME_PAGE_CARDS, NAVIGATION_ORDER } from "./site-sections.js?v=20261226-fix838";
import { installSiteNavigation, updateSiteNavigationOrder } from "./site-navigation.js?v=20261226-fix838";
import {
  clearCachedProfile,
  getInitials,
  identityLabel,
  isSafeAvatarUrl,
  readCachedProfile,
  writeCachedProfile,
} from "./profile-utils.js?v=20261226-fix838";
import { applyPersonalWallpaperTheme, loadSiteCustomisation } from "./site-customisation.js?v=20261226-fix838";
import { LIMITS, TIMEOUTS, LIVE, TABLES, RPCS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";
import { startPresenceHeartbeat, stopPresenceHeartbeat } from "./presence.js?v=20261226-fix838";
import { rememberLastGoogleAccount, suppressGoogleOneTap } from "./google-auth.js?v=20261226-fix838";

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
  if (cachedProfile?.id) {
    const cachedName = [cachedProfile.display_name, cachedProfile.name,
      cachedProfile.username ? `@${String(cachedProfile.username).replace(/^@+/, "")}` : ""]
      .map((v) => String(v || "").trim()).find(Boolean) || "";
    const firstName = cachedName.startsWith("@") ? cachedName : cachedName.split(/\s+/).filter(Boolean)[0] || "";
    if (firstName) document.querySelectorAll("[data-user-name]").forEach((el) => { el.textContent = firstName; });
    if (cachedProfile.avatar_url && isSafeAvatarUrl(cachedProfile.avatar_url)) {
      document.querySelectorAll(".sign-in-link").forEach((link) => {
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

// Noncritical modules load at idle so first paint / first tap stay instant.
const whenIdle = (fn) => {
  if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: TIMEOUTS.idleTimeoutMs });
  else setTimeout(fn, TIMEOUTS.idleFallbackMs);
};
let commandPalettePromise = null;
const loadCommandPalette = () => {
  commandPalettePromise ??= import("./command-palette.js?v=20261226-fix838").catch(() => null);
  return commandPalettePromise;
};
whenIdle(loadCommandPalette);
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") void loadCommandPalette();
}, { passive: true });
// Incoming calls ring on every signed-in page, not only People:
// mount the global call overlay as soon as a session is known.
let globalCallsUserId = null;
const mountGlobalCalls = (supabase, session) => {
  if (!session?.user?.id || globalCallsUserId === session.user.id) return;
  globalCallsUserId = session.user.id;
  void import("./message-calls.js?v=20261226-fix838")
    .then((mod) => mod.initGlobalCalls({ supabase, session }))
    .catch(() => { globalCallsUserId = null; });
};
let pushModulePromise = null;
const mountPushNotifications = (session) => {
  // The alerts button only lives on the home page; do not download the
  // push module on every other page just to find no host for it.
  if (!document.querySelector(".home-meta-line")) return;
  pushModulePromise ??= import("./push-notifications.js?v=20261226-fix838").catch(() => null);
  void pushModulePromise.then((mod) => mod?.mountPushNotifications(session));
};
// Some pages do not include offline-prompt.js, so the service worker
// (offline support + push) never registered there. Load it at idle
// from here instead; it is idempotent on pages that include it directly.
whenIdle(() => { void import("./offline-prompt.js?v=20261226-fix838").catch(() => null); });
// Jam handy bar: only download it when this tab is in a room and the
// current page is not the Jam page itself (which has full controls).
try {
  if (sessionStorage.getItem(STORAGE_KEYS.jamRoom) &&
      !/^\/(listen|signin)(?:\.html)?\/?$/i.test(location.pathname)) {
    void import("./jam-mini.js?v=20261226-fix838")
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
      link.setAttribute("href", "/signin");
      link.textContent = "Sign in";
      link.setAttribute("aria-label", "Sign in");
      link.classList.remove("is-signed-in");
      link.removeAttribute("title");
      return;
    }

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

const setPeopleUnreadBadge = (count) => {
  const link = document.querySelector('.dayboard-quick-nav [data-feature="people-messages"]');
  if (!link) return;
  const unreadCount = Number.isFinite(count) ? Math.max(0, count) : 0;
  const label = link.querySelector(".dayboard-nav-label");
  let badge = link.querySelector(".dayboard-unread-badge");
  if (!unreadCount) {
    badge?.remove();
    link.setAttribute("aria-label", "People");
    link.title = "People";
    if (label) label.textContent = "People";
    return;
  }
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "dayboard-unread-badge";
    badge.setAttribute("aria-hidden", "true");
    link.append(badge);
  }
  badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  const personLabel = `${unreadCount} ${unreadCount === 1 ? "person" : "people"} sent you unread messages`;
  link.setAttribute("aria-label", personLabel);
  link.title = personLabel;
  if (label) label.textContent = `People (${unreadCount > 99 ? "99+" : unreadCount})`;
};

let unreadCountRefreshVersion = 0;
let unreadRefreshInFlight = null;
const refreshPeopleUnreadBadge = (supabase, session) => {
  // Realtime is primary; the LIVE unread poll dedupes in-flight.
  unreadRefreshInFlight ??= refreshPeopleUnreadBadgeOnce(supabase, session)
    .finally(() => { unreadRefreshInFlight = null; });
  return unreadRefreshInFlight;
};
const refreshPeopleUnreadBadgeOnce = async (supabase, session) => {
  const refreshVersion = ++unreadCountRefreshVersion;
  if (!session) {
    setPeopleUnreadBadge(0);
    return;
  }
  const { data, error } = await supabase.rpc(RPCS.getUnreadDirectMessageCount);
  if (refreshVersion !== unreadCountRefreshVersion) return;
  if (error) {
    console.error("Unread direct-message count could not be loaded.", error);
    return;
  }
  setPeopleUnreadBadge(Number(data) || 0);
};

let messageToastHost = null;
let pendingMessageNotifications = [];
const isViewingMessages = () => (
  Boolean(document.querySelector("#conversationList"))
  && document.visibilityState === "visible"
  && document.hasFocus()
);

const getConversationUrl = (conversationId) => (
  conversationId ? `/people?c=${encodeURIComponent(conversationId)}` : "/people"
);

const getMessagePreview = (messageBody) => {
  const preview = String(messageBody ?? "").replace(/\s+/g, " ").trim();
  return preview.length > LIMITS.toastPreviewChars ? `${preview.slice(0, LIMITS.toastPreviewChars - 3)}...` : preview;
};

const showMessageToast = (conversationId = null, messageBody = "", senderName = "Someone") => {
  if (!messageToastHost) {
    messageToastHost = document.createElement("div");
    messageToastHost.className = "dayboard-message-toast-host";
    messageToastHost.setAttribute("role", "status");
    messageToastHost.setAttribute("aria-live", "polite");
    messageToastHost.setAttribute("aria-relevant", "additions");
    document.body.append(messageToastHost);
  }
  const toast = document.createElement("article");
  toast.className = "dayboard-message-toast";
  const copy = document.createElement("div");
  copy.className = "dayboard-message-toast-copy";
  const title = document.createElement("strong");
  title.textContent = senderName;
  const description = document.createElement("span");
  description.textContent = getMessagePreview(messageBody) || "Someone sent you a message.";
  copy.append(title, description);
  const actions = document.createElement("div");
  actions.className = "dayboard-message-toast-actions";
  const open = document.createElement("a");
  open.href = conversationId ? getConversationUrl(conversationId) : "/people";
  // Whole toast is the tap target; a visible "Open" only stretched
  // the popup and pushed × far away from a short message.
  open.className = "sr-only";
  open.textContent = `Open message from ${senderName}`;
  actions.append(open);
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "dayboard-message-toast-dismiss";
  dismiss.setAttribute("aria-label", "Dismiss message notification");
  dismiss.textContent = "×";
  dismiss.addEventListener("click", (event) => { event.stopPropagation(); toast.remove(); });
  toast.append(copy, actions, dismiss);
  messageToastHost.append(toast);
  while (messageToastHost.children.length > LIMITS.messageToastsMax) messageToastHost.firstElementChild?.remove();
  window.setTimeout(() => toast.remove(), TIMEOUTS.messageToastMs);
};

const getMessageSenderName = async (supabase, conversationId) => {
  const { data, error } = await supabase.rpc(RPCS.listDirectConversations);
  if (error) {
    console.error("Message sender name could not be loaded.", error);
    return "Someone";
  }
  const conversation = data?.find((item) => item.conversation_id === conversationId);
  if (!conversation) {
    console.warn("Message sender was not present in the conversation list.", conversationId);
    return "Someone";
  }
  return identityLabel(conversation, "Someone");
};

const notifyIncomingMessage = async (supabase, conversationId, messageBody) => {
  if (isViewingMessages()) return;
  const senderName = await getMessageSenderName(supabase, conversationId);
  if (isViewingMessages()) return;
  if (document.visibilityState !== "visible" || !document.hasFocus()) {
    pendingMessageNotifications.push({
      conversationId,
      messageBody: getMessagePreview(messageBody),
      senderName,
    });
    if (pendingMessageNotifications.length > 3) pendingMessageNotifications.shift();
    return;
  }
  showMessageToast(conversationId, messageBody, senderName);
};

const showPendingMessageNotifications = () => {
  if (!pendingMessageNotifications.length || document.visibilityState !== "visible") return;
  if (isViewingMessages()) {
    pendingMessageNotifications = [];
    return;
  }
  const queuedMessages = pendingMessageNotifications;
  pendingMessageNotifications = [];
  queuedMessages.forEach(({ conversationId, messageBody, senderName }) => {
    showMessageToast(conversationId, messageBody, senderName);
  });
};

document.addEventListener("visibilitychange", showPendingMessageNotifications);
window.addEventListener("focus", showPendingMessageNotifications);

let unreadMessageChannel = null;
let unreadMessagePoll = null;
let unreadMessageUserId = null;
const watchPeopleUnreadBadge = (supabase, session) => {
  if (!session) {
    setPeopleUnreadBadge(0);
    if (unreadMessageChannel) void supabase.removeChannel(unreadMessageChannel);
    unreadMessageChannel = null;
    unreadMessageUserId = null;
    if (unreadMessagePoll !== null) window.clearInterval(unreadMessagePoll);
    unreadMessagePoll = null;
    return;
  }
  if (unreadMessageChannel && unreadMessageUserId !== session.user.id) {
    void supabase.removeChannel(unreadMessageChannel);
    unreadMessageChannel = null;
    unreadMessageUserId = null;
  }
  void refreshPeopleUnreadBadge(supabase, session);
  if (!unreadMessageChannel) {
    unreadMessageUserId = session.user.id;
    unreadMessageChannel = supabase
      .channel(CHANNELS.peopleUnreadMessageCount)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directMessages }, ({ new: message }) => {
        if (message.sender_id !== session.user.id) {
          void refreshPeopleUnreadBadge(supabase, session);
          void notifyIncomingMessage(supabase, message.conversation_id, message.body);
        }
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Unread message count live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    window.addEventListener("pagehide", () => {
      if (unreadMessageChannel) void supabase.removeChannel(unreadMessageChannel);
    }, { once: true });
  }
  if (unreadMessagePoll === null) {
    unreadMessagePoll = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshPeopleUnreadBadge(supabase, session);
    }, LIVE.unreadPollMs);
  }
};

window.addEventListener("dayboard:unread-messages-changed", () => {
  void supabasePromise.then((supabase) => {
    if (!supabase) return;
    return supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        console.error("Unread message count could not be refreshed.", error);
        return;
      }
      return refreshPeopleUnreadBadge(supabase, data.session ?? null);
    });
  });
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
  if (!/^\/(signin|about|privacy|terms)(?:\.html)?\/?$/i.test(location.pathname)) {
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
    applyPersonalWallpaperTheme(null);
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
    .select("id, display_name, username, avatar_url, wallpaper_theme, is_active, updated_at")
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
  if ("wallpaper_theme" in data) applyPersonalWallpaperTheme(data.wallpaper_theme);
  writeCachedProfile(session.user.id, data);
  updateSignInState(session, data);
  personalizeUserInterface(session, data);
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
    mountGlobalCalls(supabase, session);
    if (session) startPresenceHeartbeat(supabase, session); else stopPresenceHeartbeat();
    void syncUserProfile(supabase, session, event);
    if (event !== "INITIAL_SESSION") {
      window.setTimeout(() => watchPeopleUnreadBadge(supabase, session), 0);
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
  watchPeopleUnreadBadge(supabase, session);
  mountGlobalCalls(supabase, session);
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

  document.documentElement.classList.remove("auth-check-pending");
  document.documentElement.classList.add("dayboard-ready");

  if (!sessionResult.error) {
    await syncUserProfile(supabase, session);
  }
  if (!session && !sessionResult.error && !/^\/(signin|about|privacy|terms)(?:\.html)?\/?$/i.test(location.pathname)) {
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
  document.documentElement.classList.remove("auth-check-pending");
  document.documentElement.classList.add("dayboard-ready");
});
// Service-worker update checks live in offline-prompt.js / site-shell.js
// behind one shared LIVE.swUpdateCheckMs throttle; no extra check here.
