import "./section-visibility.js?v=20261016";
import "./brand.js?v=20261212";
import "./ui-polish.js";
import { supabase } from "./supabase.js";

const getSafeReturnPath = () => {
  const requestedPath = new URLSearchParams(location.search).get("return");
  if (!requestedPath || !requestedPath.startsWith("/") || requestedPath.startsWith("//")) return "/";
  return requestedPath;
};

const { data: authSetting, error: authSettingError } = await supabase
  .from("site_section_visibility")
  .select("is_public")
  .eq("section_key", "auth")
  .maybeSingle();
if (authSettingError) console.error("Sign-in requirement could not be loaded.", authSettingError);
const { data: { session: initialSession }, error: initialSessionError } = await supabase.auth.getSession();
if (initialSessionError) console.error("Authentication state could not be loaded.", initialSessionError);
if (authSetting?.is_public === false && !initialSession) {
  const returnPath = `${location.pathname}${location.search}`;
  const signInUrl = new URL("signin.html", location.href);
  signInUrl.searchParams.set("return", returnPath);
  location.replace(signInUrl.href);
  throw new Error("Authentication required.");
}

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

personalizeUserInterface(initialSession);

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

const navLayoutStyle = document.createElement("style");
navLayoutStyle.textContent = `
  @media (min-width: 901px) { .nav { width: fit-content; max-width: calc(100% - 32px); justify-content: flex-start; gap: 28px; } .nav-start { flex: 0 0 auto; min-width: 0; } .nav-links { flex: 0 1 auto; justify-content: flex-start; gap: clamp(18px, 2vw, 30px); } .nav-link { white-space: nowrap; } .nav-actions { flex: 0 0 auto; margin-left: 0; } }
  .nav-link[hidden], .campus-nav-link[hidden], .service-card[hidden] { display: none !important; }
  .enhanced-ui body { background: radial-gradient(circle at 8% -10%, rgba(200,139,85,.26), transparent 26rem), radial-gradient(circle at 96% 18%, rgba(200,139,85,.12), transparent 22rem), var(--paper); }
  .enhanced-ui .nav { border-bottom: 1px solid transparent; transition: border-color .25s ease, background-color .25s ease; }
  .enhanced-ui .nav:hover { border-color: var(--line); }
  .enhanced-ui .brand-mark { box-shadow: none; transition: transform .25s ease; }
  .enhanced-ui .brand:hover .brand-mark { transform: scale(1.02); }
  .enhanced-ui .nav-link { position: relative; padding: 7px 0; transition: color .2s ease, transform .2s ease; }
  .enhanced-ui .nav-link::after { position: absolute; right: 0; bottom: 1px; left: 0; height: 2px; border-radius: 999px; background: var(--accent); content: ""; transform: scaleX(0); transform-origin: right; transition: transform .22s ease; }
  .enhanced-ui .nav-link:hover { opacity: 1; transform: translateY(-1px); }
  .enhanced-ui .nav-link:hover::after, .enhanced-ui .nav-link[aria-current=page]::after { transform: scaleX(1); transform-origin: left; }
  .enhanced-ui .theme-toggle { box-shadow: 0 3px 0 rgba(20,40,31,.08); transition: transform .2s ease, box-shadow .2s ease !important; }
  .enhanced-ui .theme-toggle:hover { transform: translateY(-2px); box-shadow: 0 6px 0 rgba(20,40,31,.1); }
  .enhanced-ui .service-card, .enhanced-ui .placement-record, .enhanced-ui .survey-card, .enhanced-ui .club-card, .enhanced-ui .route-group, .enhanced-ui .course-panel, .enhanced-ui .map-frame { transition: transform .25s ease, box-shadow .25s ease, border-color .25s ease; }
  .enhanced-ui .service-card:hover, .enhanced-ui .placement-record:hover, .enhanced-ui .club-card:hover, .enhanced-ui .route-group:hover { transform: translateY(-4px); border-color: rgba(20,40,31,.55); box-shadow: 0 12px 24px rgba(20,40,31,.09); }
  .enhanced-ui .placement-stat, .enhanced-ui .traffic-stat, .enhanced-ui .survey-choice { transition: transform .22s ease, box-shadow .22s ease; }
  .enhanced-ui .placement-stat:hover, .enhanced-ui .traffic-stat:hover, .enhanced-ui .survey-choice:hover { transform: translateY(-3px); box-shadow: 0 9px 20px rgba(20,40,31,.09); }
  .enhanced-ui [data-reveal] { opacity: 0; transform: translateY(16px); transition: opacity .55s ease, transform .55s cubic-bezier(.16,1,.3,1); }
  .enhanced-ui [data-reveal].is-revealed { opacity: 1; transform: none; }
  @media (max-width: 700px) { .enhanced-ui body { background: var(--paper); } }
  @media (prefers-reduced-motion: reduce) { .enhanced-ui *, .enhanced-ui *::before, .enhanced-ui *::after { transition-duration: .01ms !important; animation-duration: .01ms !important; } .enhanced-ui [data-reveal] { opacity: 1; transform: none; } }
`;
document.head.append(navLayoutStyle);

document.documentElement.classList.add("enhanced-ui");
const addEateriesNavigation = () => {
  const isEateriesPage = /\/eateries(?:\.html)?\/?$/.test(location.pathname);
  document.querySelectorAll(".nav-links").forEach((nav) => {
    if (nav.querySelector('a[href="eateries.html"]')) return;
    const link = document.createElement("a");
    link.className = "nav-link";
    link.href = "eateries.html";
    link.textContent = "Eateries";
    if (isEateriesPage) link.setAttribute("aria-current", "page");
    nav.append(link);
  });
  document.querySelectorAll(".campus-dropdown").forEach((nav) => {
    if (nav.querySelector('a[href="eateries.html"]')) return;
    const link = document.createElement("a");
    link.className = "campus-nav-link";
    link.href = "eateries.html";
    link.innerHTML = '<span>Eateries</span><span class="campus-link-arrow" aria-hidden="true"></span>';
    if (isEateriesPage) link.setAttribute("aria-current", "page");
    nav.append(link);
  });
};
addEateriesNavigation();
document.querySelectorAll(".nav-start").forEach((navStart) => {
  if (navStart.querySelector(".mobile-home-link")) return;
  const homeLink = document.createElement("a");
  homeLink.className = "mobile-home-link";
  homeLink.href = "index.html";
  homeLink.setAttribute("aria-label", "Home");
  homeLink.title = "Home";
  homeLink.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-6h6v6"></path></svg>';
  navStart.prepend(homeLink);
});
const applyNavigationOrder = async () => {
  const { data, error } = await supabase.from("site_settings").select("value").eq("key", "nav_order").maybeSingle();
  if (error || !data?.value) {
    if (error) console.error("Navigation order could not be loaded.", error);
    return;
  }
  const order = data.value.split(",").map((path) => path.trim()).filter(Boolean);
  document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
    const links = new Map([...nav.querySelectorAll("a[href]")].map((link) => [link.getAttribute("href"), link]));
    order.forEach((path) => {
      const link = links.get(path);
      if (link) nav.append(link);
    });
  });
  const grid = document.querySelector(".service-grid");
  if (grid) {
    const cards = new Map([...grid.querySelectorAll(".service-card")].map((card) => [new URL(card.href, location.href).pathname.split("/").pop() || "index.html", card]));
    order.forEach((path) => {
      const card = cards.get(path);
      if (card) grid.append(card);
    });
  }
};
applyNavigationOrder();
document.querySelectorAll('.chat-link, .floating-chat-link, .service-card[href="chatbot.html"]').forEach((element) => element.remove());
/* Retired chatbot integration.
supabase.from("site_settings").select("value").eq("key", "chatbot_enabled").maybeSingle().then(({ data, error }) => {
  if (error) {
    console.error("Chatbot visibility could not be loaded.", error);
    return;
  }
  if (data?.value === "false") {
    document.querySelectorAll(".chat-link, .floating-chat-link").forEach((link) => link.remove());
    return;
  }
  if (!document.querySelector(".floating-chat-link")) {
    const floatingChat = document.createElement("a");
    floatingChat.className = "floating-chat-link";
    floatingChat.href = "chatbot.html";
    floatingChat.setAttribute("aria-label", "Open AI Chat");
    floatingChat.innerHTML = '<span aria-hidden="true">✦</span><b>AI Chat</b>';
    document.body.append(floatingChat);
  }
}).catch((error) => console.error("Chatbot visibility could not be loaded.", error)); */
document.querySelectorAll(".nav-actions").forEach((actions) => {
  /* if (!actions.querySelector(".chat-link")) {
    const chatLink = document.createElement("a");
    chatLink.className = "chat-link";
    chatLink.href = "chatbot.html";
    chatLink.textContent = "AI Chat";
    actions.prepend(chatLink);
  } */
  if (!actions.querySelector(".sign-in-link")) {
    const link = document.createElement("a");
    link.className = "sign-in-link";
    link.href = "signin.html";
    link.textContent = "Sign in";
    actions.prepend(link);
  }
});
const updateSignInState = (session) => {
  document.querySelectorAll(".sign-in-link").forEach((link) => {
    if (!session) {
      link.textContent = "Sign in";
      link.setAttribute("aria-label", "Sign in");
      link.classList.remove("is-signed-in");
      return;
    }
    link.textContent = "Signed in";
    link.setAttribute("aria-label", `Signed in as ${session.user.email || "your account"}`);
    link.title = session.user.email || "Signed in";
    link.classList.add("is-signed-in");
  });
};

const authSessionNotice = (message) => {
  const notice = document.createElement("p");
  notice.className = "auth-status-notice";
  notice.setAttribute("role", "status");
  notice.textContent = message;
  document.querySelector("main")?.prepend(notice);
};

supabase.auth.getSession()
  .then(({ data: { session }, error }) => {
    if (error) {
      console.error("Sign-in state could not be loaded.", error);
      return;
    }
    updateSignInState(session);
    if (!session && (location.hash.includes("access_token") || location.search.includes("code="))) {
      authSessionNotice("Your Google sign-in returned, but this browser did not save the session. Please sign in again from this same site address.");
    }
  })
  .catch((error) => console.error("Sign-in state could not be loaded.", error));
supabase.auth.onAuthStateChange((_event, session) => {
  updateSignInState(session);
  personalizeUserInterface(session);
});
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

const isOpinionsPage = /\/surveys(?:\.html)?\/?$/.test(location.pathname);
const isClubsPage = /\/clubs(?:\.html)?\/?$/.test(location.pathname);
const isPlacementsPage = /\/placements(?:\.html)?\/?$/.test(location.pathname);
function setNavLabel(path, label) {
  document.querySelectorAll(`.nav-link[href="${path}"], .campus-nav-link[href="${path}"]`).forEach((link) => {
    if (link.classList.contains("campus-nav-link")) {
      link.innerHTML = `<span>${label}</span><span class="campus-link-arrow" aria-hidden="true"></span>`;
    } else {
      link.textContent = label;
    }
  });
}
[
  ["laundry.html", "Laundry"], ["mess-menu.html", "Mess"], ["bus-timings.html", "Bus"],
  ["curriculum.html", "Academics"], ["campus-map.html", "Map"], ["clubs.html", "Clubs"],
  ["surveys.html", "Opinions"], ["placements.html", "Placements"],
].forEach(([path, label]) => setNavLabel(path, label));
document.querySelectorAll('.service-card[href="curriculum.html"] strong').forEach((title) => { title.innerHTML = "<b>Academics</b>"; });
document.querySelectorAll(".service-grid").forEach((grid) => {
  if (grid.querySelector('a[href="placements.html"]')) return;
  const card = document.createElement("a");
  card.className = "service-card";
  card.href = "placements.html";
  card.innerHTML = '<span class="service-number">08</span><strong><b>Placements</b></strong><small>Follow live Batch 2027 placement updates.</small><i aria-hidden="true">\u2192</i>';
  grid.append(card);
});
document.querySelectorAll(".nav-links").forEach((nav) => {
  if (nav.querySelector('a[href="placements.html"]')) return;
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = "placements.html";
  link.textContent = "Placements";
  if (isPlacementsPage) link.setAttribute("aria-current", "page");
  nav.insertBefore(link, nav.querySelector('a[href="clubs.html"], a[href="surveys.html"]'));
});
document.querySelectorAll(".campus-dropdown").forEach((nav) => {
  if (nav.querySelector('a[href="placements.html"]')) return;
  const link = document.createElement("a");
  link.className = "campus-nav-link";
  link.href = "placements.html";
  link.innerHTML = '<span>Placements</span><span class="campus-link-arrow" aria-hidden="true"></span>';
  if (isPlacementsPage) link.setAttribute("aria-current", "page");
  nav.insertBefore(link, nav.querySelector('a[href="clubs.html"], a[href="surveys.html"]'));
});
document.querySelectorAll(".nav-links").forEach((nav) => {
  if (nav.querySelector('a[href="clubs.html"]')) return;
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = "clubs.html";
  link.textContent = "Clubs";
  if (isClubsPage) link.setAttribute("aria-current", "page");
  nav.insertBefore(link, nav.querySelector('a[href="surveys.html"]'));
});
document.querySelectorAll(".campus-dropdown").forEach((nav) => {
  if (nav.querySelector('a[href="clubs.html"]')) return;
  const link = document.createElement("a");
  link.className = "campus-nav-link";
  link.href = "clubs.html";
  link.innerHTML = '<span>Clubs</span><span class="campus-link-arrow" aria-hidden="true"></span>';
  if (isClubsPage) link.setAttribute("aria-current", "page");
  nav.insertBefore(link, nav.querySelector('a[href="surveys.html"]'));
});
document.querySelectorAll(".nav-links").forEach((nav) => {
  if (nav.querySelector('a[href="surveys.html"]')) return;
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = "surveys.html";
  link.textContent = "Opinions";
  if (isOpinionsPage) link.setAttribute("aria-current", "page");
  nav.append(link);
});
document.querySelectorAll(".campus-dropdown").forEach((nav) => {
  if (nav.querySelector('a[href="surveys.html"]')) return;
  const link = document.createElement("a");
  link.className = "campus-nav-link";
  link.href = "surveys.html";
  link.innerHTML = '<span>Opinions</span><span class="campus-link-arrow" aria-hidden="true"></span>';
  if (isOpinionsPage) link.setAttribute("aria-current", "page");
  nav.append(link);
});

const navOrder = ["laundry.html", "mess-menu.html", "bus-timings.html", "curriculum.html", "campus-map.html", "placements.html", "clubs.html", "surveys.html", "eateries.html"];
document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
  const links = new Map([...nav.querySelectorAll("a[href]")].map((link) => [link.getAttribute("href"), link]));
  navOrder.forEach((path) => {
    const link = links.get(path);
    if (link) nav.append(link);
  });
});

document.querySelectorAll("footer.site-footer-update").forEach((footer) => {
  if (footer.querySelector(".footer-linkedin")) return;
  const link = document.createElement("a");
  link.className = "footer-linkedin";
  link.href = "https://www.linkedin.com/in/utkarsh-bahl-a5a3a1321";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", "Connect with Utkarsh Bahl on LinkedIn");
  link.title = "Connect on LinkedIn";
  link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 8.2H3.3V20h3.2V8.2ZM4.9 3A1.9 1.9 0 1 0 5 6.8 1.9 1.9 0 0 0 4.9 3ZM20.7 20v-6.4c0-3.4-1.8-5-4.3-5-2 0-2.9 1.1-3.4 1.9V8.2H9.8V20H13v-5.8c0-1.5.3-3 2.1-3 1.8 0 1.8 1.7 1.8 3.1V20h3.8Z"/></svg>';
  footer.append(link);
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

const themeVisibilityStyle = document.createElement("style");
themeVisibilityStyle.textContent = ".theme-toggle[hidden]{display:none!important}";
document.head.append(themeVisibilityStyle);

(() => {
  const themeKey = "lnmiit-theme";
  const root = document.documentElement;
  const toggle = document.querySelector(".theme-toggle");
  const label = toggle?.querySelector("[data-theme-toggle-label]");
  if (!toggle || !label) return;

  let storedTheme = "light";
  try {
    const savedTheme = localStorage.getItem(themeKey);
    storedTheme = savedTheme === "dusk" || savedTheme === "light" ? savedTheme : "light";
  } catch (error) {
    console.error("Theme preference could not be read.", error);
  }

  const applyTheme = (theme) => {
    root.dataset.theme = theme;
    toggle.setAttribute("aria-pressed", String(theme === "dusk"));
    label.textContent = theme === "dusk" ? "Dark" : "Light";
  };

  applyTheme(storedTheme === "dusk" ? "dusk" : "light");
  toggle.addEventListener("click", () => {
    const theme = root.dataset.theme === "dusk" ? "light" : "dusk";
    try {
      localStorage.setItem(themeKey, theme);
    } catch (error) {
      console.error("Theme preference could not be saved.", error);
    }
    applyTheme(theme);
  });
})();

async function applyThemeAvailability() {
  const { data, error } = await supabase.from("site_settings").select("value").eq("key", "theme_enabled").maybeSingle();
  if (error) {
    console.error("Theme availability could not be loaded.", error);
    return;
  }
  if (data?.value === "false") {
    document.documentElement.dataset.theme = "light";
    document.querySelectorAll(".theme-toggle").forEach((toggle) => { toggle.hidden = true; });
    try { localStorage.setItem("lnmiit-theme", "light"); } catch (storageError) { console.error("Light theme preference could not be saved.", storageError); }
  }
}
applyThemeAvailability();
