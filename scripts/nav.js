import "./site-chrome.js?v=1";
import "./section-visibility.js?v=20261219-live";
import "./brand.js?v=20261221-bg321";
import "./ui-polish.js?v=20261216-cool-theme";
import "./traffic.js?v=20261217-traffic-refresh";
import { HOME_PAGE_CARDS, NAVIGATION_ORDER } from "./site-sections.js?v=20261221-bg321";
import { installSiteNavigation, updateSiteNavigationOrder } from "./site-navigation.js?v=20261221-bg321";
import {
  clearCachedProfile,
  getInitials,
  isSafeAvatarUrl,
  readCachedProfile,
  writeCachedProfile,
} from "./profile-utils.js?v=20261221-username-labels";

const THEME_KEY = "lnmiit-theme";
const THEME_ENABLED_CACHE_KEY = "dayboard-theme-enabled";
const NAV_ORDER_CACHE_KEY = "dayboard-nav-order-v1";
const NAV_ORDER = NAVIGATION_ORDER.map(([path]) => path);
const NAV_ORDER_SET = new Set(NAV_ORDER);
const root = document.documentElement;

installSiteNavigation();

// Noncritical modules load at idle so first paint / first tap stay instant.
const whenIdle = (fn) => {
  if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: 2500 });
  else setTimeout(fn, 1200);
};
let commandPalettePromise = null;
const loadCommandPalette = () => {
  commandPalettePromise ??= import("./command-palette.js?v=20261221-bg321").catch(() => null);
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
  pushModulePromise ??= import("./push-notifications.js?v=20261221-bg321").catch(() => null);
  void pushModulePromise.then((mod) => mod?.mountPushNotifications(session));
};
// Some pages do not include offline-prompt.js, so the service worker
// (offline support + push) never registered there. Load it at idle
// from here instead; it is idempotent on pages that include it directly.
whenIdle(() => { void import("./offline-prompt.js?v=20261221-bg321").catch(() => null); });


const getUserName = (session, profile = null) => {
  const metadata = session?.user?.user_metadata ?? {};
  return (
    profile?.display_name ||
    (profile?.username ? `@${profile.username}` : "") ||
    metadata.full_name ||
    metadata.name ||
    session?.user?.email?.split("@")[0] ||
    "there"
  );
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
    element.textContent = name.startsWith("@") ? name : name.split(/\s+/)[0];
  });

};

const updateSignInState = (session, profile = null) => {
  document.querySelectorAll(".sign-in-link").forEach((link) => {
    if (!session) {
      link.setAttribute("href", "/signin");
      link.textContent = "Sign in";
      link.setAttribute("aria-label", "Sign in");
      link.classList.remove("is-signed-in");
      document.querySelectorAll('.dayboard-quick-nav [data-feature="profile"]').forEach((quick) => { quick.querySelector(".dayboard-nav-avatar")?.remove(); quick.classList.remove("has-avatar"); });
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
    document.querySelectorAll('.dayboard-quick-nav [data-feature="profile"]').forEach((quick) => {
      quick.querySelector(".dayboard-nav-avatar")?.remove();
      quick.classList.remove("has-avatar");
      if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
        const photo = document.createElement("img");
        photo.className = "dayboard-nav-avatar";
        photo.src = avatarUrl;
        photo.alt = "";
        quick.prepend(photo);
        quick.classList.add("has-avatar");
      }
    });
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

    const number = document.createElement("span");
    number.className = "service-number";
    number.textContent = String(index + 4).padStart(2, "0");
    const title = document.createElement("strong");
    title.textContent = entry.title;
    const description = document.createElement("small");
    description.textContent = entry.description;
    const arrow = document.createElement("i");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "→";
    card.append(number, title, description, arrow);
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
      if (number) number.textContent = String(index + 4).padStart(2, "0");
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

const revealTargets = document.querySelectorAll(".service-card, .placement-stat, .placement-record, .survey-choice, .club-card, .route-group, .course-panel, .map-frame, .notice-card");
if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const revealObserver = new IntersectionObserver((entries, observer) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add("is-revealed");
    observer.unobserve(entry.target);
  }), { threshold: 0.08 });
  revealTargets.forEach((target, index) => {
    target.dataset.reveal = "";
    target.style.transitionDelay = `${Math.min(index % 6 * 45, 225)}ms`;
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
const refreshPeopleUnreadBadge = async (supabase, session) => {
  const refreshVersion = ++unreadCountRefreshVersion;
  if (!session) {
    setPeopleUnreadBadge(0);
    return;
  }
  const { data, error } = await supabase.rpc("get_unread_direct_message_count");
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
  return preview.length > 240 ? `${preview.slice(0, 237)}...` : preview;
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
  title.textContent = `${senderName} sent you a message`;
  const description = document.createElement("span");
  description.textContent = getMessagePreview(messageBody) || "Someone sent you a message.";
  copy.append(title, description);
  const actions = document.createElement("div");
  actions.className = "dayboard-message-toast-actions";
  const open = document.createElement("a");
  open.href = conversationId ? getConversationUrl(conversationId) : "/people";
  open.textContent = "Open";
  actions.append(open);
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "dayboard-message-toast-dismiss";
  dismiss.setAttribute("aria-label", "Dismiss message notification");
  dismiss.textContent = "×";
  dismiss.addEventListener("click", () => toast.remove());
  toast.append(copy, actions, dismiss);
  messageToastHost.append(toast);
  while (messageToastHost.children.length > 3) messageToastHost.firstElementChild?.remove();
  window.setTimeout(() => toast.remove(), 8000);
};

const getMessageSenderName = async (supabase, conversationId) => {
  const { data, error } = await supabase.rpc("list_direct_conversations");
  if (error) {
    console.error("Message sender name could not be loaded.", error);
    return "Someone";
  }
  const conversation = data?.find((item) => item.conversation_id === conversationId);
  if (!conversation) {
    console.warn("Message sender was not present in the conversation list.", conversationId);
    return "Someone";
  }
  return conversation.display_name || (conversation.username ? `@${conversation.username}` : "Someone");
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
      .channel("people-unread-message-count")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, ({ new: message }) => {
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
    }, 30000);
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
    .from("site_settings")
    .select("value")
    .eq("key", "nav_order")
    .maybeSingle();
  if (error) {
    console.error("Navigation order could not be loaded.", error);
    return;
  }
  const order = normalizeNavigationOrder(data?.value) ?? NAV_ORDER;
  applyNavigationOrder(order);
  writeLocalSetting(NAV_ORDER_CACHE_KEY, order.join(","));
}


// Auto-contrast ink for the admin background colour: every surface
// token derives from --paper + --bg-ink in tokens.css.
const inkForBackground = (hex) => {
  const n = parseInt(String(hex).slice(1), 16);
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = 0.2126 * lin(n >> 16 & 255) + 0.7152 * lin(n >> 8 & 255) + 0.0722 * lin(n & 255);
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "#161616" : "#f6f6f6";
};
async function loadBackgroundColors() {
  const supabase = await supabasePromise;
  if (!supabase) return;
  const { data, error } = await supabase.from("site_settings").select("key,value")
    .in("key", ["background_light", "background_dark"]);
  if (error) { console.error("Background colours could not be loaded.", error); return; }
  const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const valid = (v) => /^#[0-9a-f]{6}$/i.test(v || "") ? v.toLowerCase() : null;
  const colors = { light: valid(map.background_light) || "#f2ead8", dusk: valid(map.background_dark) || "#17181a" };
  try { localStorage.setItem("dayboard-background-v1", JSON.stringify(colors)); } catch {}
  const theme = root.dataset.theme === "dusk" ? "dusk" : "light";
  root.style.setProperty("--paper", colors[theme]);
  root.style.setProperty("--bg-ink", inkForBackground(colors[theme]));
  root.style.backgroundColor = colors[theme];
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = colors[theme];
}

async function applyThemeAvailability() {
  const supabase = await supabasePromise;
  if (!supabase) return;
  const { data, error } = await supabase
    .from("site_settings")
    .select("value")
    .eq("key", "theme_enabled")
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
  const throttleKey = "dayboard-last-access-log-v1";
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
    sessionId = sessionStorage.getItem("lnmiit-campus-session-id");
  } catch {}
  void supabase.rpc("log_user_access", { p_page_path: path, p_session_id: sessionId }).then(({ error }) => {
    if (
      error &&
      !["PGRST202", "PGRST205", "42P01"].includes(error.code) &&
      !/does not exist|schema cache/i.test(error.message ?? "")
    ) {
      console.warn("Access log could not be recorded.", error.message);
    }
  });
}

async function syncUserProfile(supabase, session) {
  activeNavSession = session;
  mountPushNotifications(session);
  if (!session) {
    clearCachedProfile();
    updateSignInState(null, null);
    personalizeUserInterface(null, null);
    return;
  }

  logAuthenticatedPageFetch(supabase, session);

  const cached = readCachedProfile(session.user.id);
  updateSignInState(session, cached);
  personalizeUserInterface(session, cached);

  const { data, error } = await supabase
    .from("user_profiles")
    .select("id, display_name, username, avatar_url, updated_at")
    .eq("id", session.user.id)
    .maybeSingle();

  if (error || !data) return;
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
    void syncUserProfile(supabase, session);
    if (event !== "INITIAL_SESSION") {
      window.setTimeout(() => watchPeopleUnreadBadge(supabase, session), 0);
    }
  });

  const [authSettingResult, sessionResult] = await Promise.all([
    supabase
      .from("site_section_visibility")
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
  watchPeopleUnreadBadge(supabase, session);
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
  if (!session && (location.hash.includes("access_token") || location.search.includes("code="))) {
    authSessionNotice("Your Google sign-in returned, but this browser did not save the session. Please sign in again from this same site address.");
  }
}

void loadNavigationOrder().catch((error) => console.error("Navigation order could not be loaded.", error));
void loadBackgroundColors().catch((error) => console.error("Background colours could not be loaded.", error));
void applyThemeAvailability().catch((error) => console.error("Theme availability could not be loaded.", error));
void initializeAuthentication().catch((error) => {
  console.error("Authentication state could not be loaded.", error);
  document.documentElement.classList.remove("auth-check-pending");
  document.documentElement.classList.add("dayboard-ready");
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.update())).catch(() => {});
}
