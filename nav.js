import "./section-visibility.js?v=20261016";
import "./brand.js?v=20261212";
import "./ui-polish.js";

const THEME_KEY = "lnmiit-theme";
const THEME_ENABLED_CACHE_KEY = "dayboard-theme-enabled";
const NAV_ORDER_CACHE_KEY = "dayboard-nav-order-v1";
const NAV_ORDER = [
  "laundry.html",
  "mess-menu.html",
  "bus-timings.html",
  "curriculum.html",
  "campus-map.html",
  "placements.html",
  "clubs.html",
  "surveys.html",
  "eateries.html",
];
const NAV_ORDER_SET = new Set(NAV_ORDER);
const root = document.documentElement;

const getUserName = (session) => {
  const metadata = session?.user?.user_metadata ?? {};
  return metadata.full_name || metadata.name || session?.user?.email?.split("@")[0] || "there";
};

const personalizeUserInterface = (session) => {
  if (!session) return;
  const name = getUserName(session);
  document.querySelectorAll("[data-user-name]").forEach((element) => {
    element.textContent = name;
  });
};

const updateSignInState = (session) => {
  document.querySelectorAll(".sign-in-link").forEach((link) => {
    if (!session) {
      link.textContent = "Sign in";
      link.setAttribute("aria-label", "Sign in");
      link.classList.remove("is-signed-in");
      link.removeAttribute("title");
      return;
    }
    const email = session.user?.email || "your account";
    link.textContent = "Signed in";
    link.setAttribute("aria-label", `Signed in as ${email}`);
    link.title = session.user?.email || "Signed in";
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
  const order = values
    .map((path) => String(path).trim())
    .filter((path, index, paths) => NAV_ORDER_SET.has(path) && paths.indexOf(path) === index);
  return order.length ? order : null;
};

const applyNavigationOrder = (value) => {
  const order = normalizeNavigationOrder(value);
  if (!order) return;

  document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
    const links = new Map([...nav.querySelectorAll("a[href]")].map((link) => [link.getAttribute("href"), link]));
    order.forEach((path) => {
      const link = links.get(path);
      if (link) nav.append(link);
    });
  });

  const grid = document.querySelector(".service-grid");
  if (!grid) return;
  const cards = new Map([...grid.querySelectorAll(".service-card")].map((card) => [
    new URL(card.href, location.href).pathname.split("/").pop() || "index.html",
    card,
  ]));
  order.forEach((path) => {
    const card = cards.get(path);
    if (card) grid.append(card);
  });
};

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
  if (typeof data?.value !== "string") return;
  const order = normalizeNavigationOrder(data.value);
  if (!order) return;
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

async function initializeAuthentication() {
  const supabase = await supabasePromise;
  if (!supabase) return;

  supabase.auth.onAuthStateChange((_event, session) => {
    updateSignInState(session);
    personalizeUserInterface(session);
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
  if (authSettingResult.data?.is_public === false && !session) {
    const returnPath = `${location.pathname}${location.search}`;
    const signInUrl = new URL("signin.html", location.href);
    signInUrl.searchParams.set("return", returnPath);
    location.replace(signInUrl.href);
    return;
  }

  if (!sessionResult.error) {
    updateSignInState(session);
    personalizeUserInterface(session);
  }
  if (!session && (location.hash.includes("access_token") || location.search.includes("code="))) {
    authSessionNotice("Your Google sign-in returned, but this browser did not save the session. Please sign in again from this same site address.");
  }
}

void loadNavigationOrder().catch((error) => console.error("Navigation order could not be loaded.", error));
void applyThemeAvailability().catch((error) => console.error("Theme availability could not be loaded.", error));
void initializeAuthentication().catch((error) => console.error("Authentication state could not be loaded.", error));
