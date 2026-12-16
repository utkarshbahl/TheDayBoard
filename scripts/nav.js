import "./section-visibility.js?v=20261216-registry-v2";
import "./brand.js?v=20261224";
import "./ui-polish.js?v=20261216-cool-theme";
import "./traffic.js?v=20261216-registry";
import "./command-palette.js?v=3";
import { HOME_PAGE_CARDS, NAVIGATION_ORDER } from "./site-sections.js";
import {
  clearCachedProfile,
  getInitials,
  isSafeAvatarUrl,
  readCachedProfile,
  writeCachedProfile,
} from "./profile-utils.js";

const THEME_KEY = "lnmiit-theme";
const THEME_ENABLED_CACHE_KEY = "dayboard-theme-enabled";
const NAV_ORDER_CACHE_KEY = "dayboard-nav-order-v1";
const NAV_ORDER = NAVIGATION_ORDER.map(([path]) => path);
const NAV_ORDER_SET = new Set(NAV_ORDER);
const root = document.documentElement;

function installQuickNavigation() {
  if (document.querySelector(".dayboard-quick-nav")) return;
  const nav = document.createElement("nav");
  nav.className = "dayboard-quick-nav";
  nav.setAttribute("aria-label", "Quick navigation");
  const current = (location.pathname.split("/").pop() || "index.html").replace(/\.html$/i, "");
  const links = [
    ["index.html", "Home", "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6"],
    ["people.html", "People", "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"],
    ["profile.html", "Profile", "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"],
  ];
  links.forEach(([href, label, iconPath]) => {
    const link = document.createElement("a");
    link.className = "nav-link";
    link.href = href;
    if (href === "people.html") link.dataset.feature = "people-messages";
    link.setAttribute("aria-label", label);
    link.title = label;
    link.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${iconPath}"/></svg><span class="dayboard-nav-label">${label}</span>`;
    if (current === href.replace(/\.html$/i, "") || (href === "people.html" && current === "messages")) link.setAttribute("aria-current", "page");
    nav.append(link);
  });
  document.body.append(nav);
}

installQuickNavigation();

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
  const chip = document.getElementById("homeProfileChip");
  const chipAvatar = document.getElementById("homeProfileChipAvatar");
  const chipHandle = document.getElementById("homeProfileChipHandle");

  if (!session) {
    document.querySelectorAll("[data-user-name]").forEach((element) => {
      element.textContent = "there";
    });
    if (chip) chip.hidden = true;
    return;
  }

  const name = getUserName(session, profile);
  document.querySelectorAll("[data-user-name]").forEach((element) => {
    element.textContent = name;
  });

  if (chip && chipAvatar && chipHandle) {
    const metadata = session.user?.user_metadata ?? {};
    const displayName = profile?.display_name || metadata.full_name || metadata.name || "";
    const username = profile?.username || "";
    const avatarUrl =
      profile?.avatar_url !== undefined && profile?.avatar_url !== null
        ? profile.avatar_url
        : metadata.avatar_url || metadata.picture || "";
    chipAvatar.replaceChildren();
    if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = "";
      chipAvatar.append(img);
    } else {
      chipAvatar.textContent = getInitials(displayName, username, session.user?.email);
    }
    chipHandle.textContent = username ? `@${username}` : (displayName || "Set up @username");
    chip.hidden = false;
  }
};

const updateSignInState = (session, profile = null) => {
  document.querySelectorAll(".sign-in-link").forEach((link) => {
    if (!session) {
      link.setAttribute("href", "signin.html");
      link.textContent = "Sign in";
      link.setAttribute("aria-label", "Sign in");
      link.classList.remove("is-signed-in");
      link.removeAttribute("title");
      return;
    }

    const email = session.user?.email || "your account";
    const metadata = session.user?.user_metadata ?? {};
    const displayName = profile?.display_name || metadata.full_name || metadata.name || "";
    const username = profile?.username || "";
    const avatarUrl =
      profile?.avatar_url !== undefined && profile?.avatar_url !== null
        ? profile.avatar_url
        : metadata.avatar_url || metadata.picture || "";
    const labelText = displayName || (username ? `@${username}` : "Profile");
    const initials = getInitials(displayName, username, email);

    link.setAttribute("href", "profile.html");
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

    const label = document.createElement("span");
    label.className = "nav-profile-label";
    label.textContent = labelText;

    link.append(avatar, label);
    const titleLabel = username ? `${labelText} (@${username})` : email;
    link.setAttribute("aria-label", `Profile for ${titleLabel}`);
    link.title = `Edit profile (${titleLabel})`;
    link.classList.add("is-signed-in");
    requestAnimationFrame(updateProfileNameVisibility);
  });
};

const updateProfileNameVisibility = () => {
  document.querySelectorAll(".nav").forEach((nav) => {
    const label = nav.querySelector(".sign-in-link.is-signed-in .nav-profile-label");
    if (!label) return;
    label.hidden = false;
    if (nav.scrollWidth > nav.clientWidth + 16) label.hidden = true;
  });
};

window.addEventListener("resize", updateProfileNameVisibility, { passive: true });
document.fonts?.ready.then(updateProfileNameVisibility);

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
  const order = values
    .map((path) => String(path).trim())
    .filter((path, index, paths) => NAV_ORDER_SET.has(path) && paths.indexOf(path) === index);
  return order.length ? order : null;
};

function installNavigationLinks() {
  const managedNavigation = [
    [".nav-links", "nav-link"],
    [".campus-dropdown", "campus-nav-link"],
  ];
  const currentPage = location.pathname.split("/").pop() || "index.html";
  const hiddenSections = new Set((root.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));

  managedNavigation.forEach(([selector, className]) => {
    document.querySelectorAll(selector).forEach((nav) => {
      const existingLinks = new Map([...nav.querySelectorAll(":scope > a[href]")].map((link) => [link.getAttribute("href"), link]));
      const startLinks = [existingLinks.get("index.html")].filter(Boolean);
      const endLinks = [existingLinks.get("profile.html")].filter(Boolean);
      const sectionLinks = NAVIGATION_ORDER.map(([path, label, sectionKey]) => {
        const link = existingLinks.get(path) ?? document.createElement("a");
        link.className = className;
        link.href = path;
        link.dataset.feature = sectionKey;
        link.hidden = hiddenSections.has(sectionKey);
        if (path === currentPage) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
        if (className === "campus-nav-link") {
          const title = document.createElement("span");
          title.textContent = label;
          const arrow = document.createElement("span");
          arrow.className = "campus-link-arrow";
          arrow.setAttribute("aria-hidden", "true");
          link.replaceChildren(title, arrow);
        } else {
          link.textContent = label;
        }
        return link;
      });
      const labels = [...nav.children].filter((child) => child.classList.contains("campus-dropdown-label"));
      nav.replaceChildren(...labels, ...startLinks, ...sectionLinks, ...endLinks);
    });
  });
}

function installHomeCards() {
  const grid = document.querySelector('.service-grid[aria-label="Pages"]');
  if (!grid || grid.dataset.registryReady === "true") return;
  grid.dataset.registryReady = "true";
  const hiddenSections = new Set((root.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  grid.replaceChildren(...HOME_PAGE_CARDS.map((entry, index) => {
    const card = document.createElement("a");
    card.className = "service-card";
    card.href = entry.path.replace(/^\//, "") + ".html";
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

  document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
    const links = new Map([...nav.querySelectorAll("a[href]")].map((link) => [link.getAttribute("href"), link]));
    const homeLink = links.get("index.html");
    const profileLink = links.get("profile.html");
    if (homeLink) nav.append(homeLink);
    order.forEach((path) => {
      const link = links.get(path);
      if (link) nav.append(link);
    });
    if (profileLink) nav.append(profileLink);
  });

  const grid = document.querySelector('.service-grid[aria-label="Pages"]');
  if (grid) {
    const cards = new Map([...grid.querySelectorAll(":scope > .service-card")].map((card) => [
      new URL(card.href, location.href).pathname.split("/").pop() || "index.html",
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
      new URL(card.href, location.href).pathname.split("/").pop() || "index.html",
      card,
    ]));
    order.forEach((path) => {
      const card = cards.get(path);
      if (card) dashboard.append(card);
    });
  }
};

installNavigationLinks();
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

const updateLiveTime = () => {
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date());
  document.querySelectorAll("[data-last-updated]").forEach((element) => {
    element.textContent = `Current time: ${time} IST`;
  });
};

updateLiveTime();
window.setInterval(updateLiveTime, 60_000);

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
  conversationId ? `people.html?c=${encodeURIComponent(conversationId)}` : "people.html"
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
  open.href = conversationId ? getConversationUrl(conversationId) : "people.html";
  open.textContent = "Open";
  actions.append(open);
  if ("Notification" in window && window.Notification.permission === "default") {
    const enable = document.createElement("button");
    enable.type = "button";
    enable.textContent = "Enable alerts";
    enable.addEventListener("click", async () => {
      try {
        const permission = await window.Notification.requestPermission();
        enable.textContent = permission === "granted" ? "Alerts enabled" : "Alerts blocked";
        enable.disabled = true;
      } catch (error) {
        console.error("Browser notification permission could not be requested.", error);
        enable.textContent = "Could not enable";
        enable.disabled = true;
      }
    }, { once: true });
    actions.append(enable);
  }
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

const showBrowserMessageNotification = (conversationId, messageBody, senderName) => {
  if (!("Notification" in window) || window.Notification.permission !== "granted") return false;
  try {
    const notification = new window.Notification(`New message from ${senderName}`, {
      body: getMessagePreview(messageBody) || "Someone sent you a message.",
      icon: "assets/ethers-club-icon.png",
      tag: "thedayboard-direct-message",
      silent: true,
    });
    notification.addEventListener("click", () => {
      window.focus();
      window.location.assign(getConversationUrl(conversationId));
      notification.close();
    }, { once: true });
    return true;
  } catch (error) {
    console.error("Browser message notification could not be shown.", error);
    return false;
  }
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
    if (showBrowserMessageNotification(conversationId, messageBody, senderName)) return;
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
    if (error && error.code !== "PGRST202") {
      console.warn("Access log could not be recorded.", error.message);
    }
  });
}

async function syncUserProfile(supabase, session) {
  activeNavSession = session;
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

  const session = sessionResult.data?.session ?? null;
  watchPeopleUnreadBadge(supabase, session);
  const isSignInPage = /^\/signin(?:\.html)?\/?$/i.test(location.pathname);
  if (!isSignInPage && authSettingResult.data?.is_public === false && !session) {
    const returnPath = `${location.pathname}${location.search}`;
    const signInUrl = new URL("signin.html", location.href);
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
void applyThemeAvailability().catch((error) => console.error("Theme availability could not be loaded.", error));
void initializeAuthentication().catch((error) => {
  console.error("Authentication state could not be loaded.", error);
  document.documentElement.classList.remove("auth-check-pending");
  document.documentElement.classList.add("dayboard-ready");
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.update())).catch(() => {});
}
