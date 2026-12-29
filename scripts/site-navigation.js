import { ADMIN_SHORTCUTS, NAVIGATION_ORDER, QUICK_NAVIGATION, SITE_SECTIONS } from "./site-sections.js?v=20261226-fix901";

import { ADMIN_ACTIONS, HEADER_ACTIONS } from "./site-sections.js?v=20261226-fix901";

const pageFile = () => location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
const isAdmin = document.body.classList.contains("admin-page");


const menuIcon = (key) => {
  const wrap = document.createElement("span");
  wrap.className = "campus-link-icon";
  wrap.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const section = SITE_SECTIONS.find((item) => item.id === key || item.visibilityKey === key);
  const registryIcon = section?.navigation?.iconPath ?? section?.verticalNavigation?.iconPath ?? section?.quickNavigation?.iconPath ?? section?.navigationIconPath;
  path.setAttribute("d", registryIcon || "M5 12h14M13 6l6 6-6 6");
  svg.append(path); wrap.append(svg); return wrap;
};

const svgIcon = (iconPath) => {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", iconPath);
  icon.append(shape);
  return icon;
};

const createSectionLink = ([path, label, sectionKey], className) => {
  const link = document.createElement("a");
  link.className = className;
  link.href = path;
  link.dataset.feature = sectionKey ?? "";
  if (path === pageFile()) link.setAttribute("aria-current", "page");
  if (className === "campus-nav-link") {
    const title = document.createElement("span");
    title.textContent = label;
    const arrow = document.createElement("span");
    arrow.className = "campus-link-arrow";
    arrow.setAttribute("aria-hidden", "true");
    link.append(menuIcon(sectionKey), title, arrow);
  } else {
    link.textContent = label;
  }
  return link;
};

const createAdminShortcut = ({ path, label }, className) => {
  const link = document.createElement("a");
  link.className = className;
  link.href = path;
  link.dataset.adminShortcut = "true";
  if (path === pageFile()) link.setAttribute("aria-current", "page");
  if (className === "campus-nav-link") {
    const title = document.createElement("span");
    title.textContent = label;
    const arrow = document.createElement("span");
    arrow.className = "campus-link-arrow";
    arrow.setAttribute("aria-hidden", "true");
    link.append(menuIcon(path.includes("staff") ? "staff" : "home"), title, arrow);
  } else {
    link.textContent = label;
  }
  return link;
};

function installNavigationLinks() {
  const hiddenSections = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  document.querySelectorAll(".campus-dropdown").forEach((nav) => {
    let label = [...nav.children].find((child) => child.classList.contains("campus-dropdown-label"));
    if (nav.classList.contains("campus-dropdown")) {
      if (!label) {
        label = document.createElement("span");
        label.className = "campus-dropdown-label";
      }
      label.textContent = "Menu";
    }
    const entries = NAVIGATION_ORDER
      .filter((entry) => entry[3] !== "vertical")
      .map((entry) => createSectionLink(entry, nav.classList.contains("campus-dropdown") ? "campus-nav-link" : "nav-link"));
    entries.forEach((link) => {
      link.hidden = hiddenSections.has(link.dataset.feature);
    });
    if (isAdmin && nav.classList.contains("campus-dropdown")) {
      entries.push(...ADMIN_SHORTCUTS.map((entry) => createAdminShortcut(entry, nav.classList.contains("campus-dropdown") ? "campus-nav-link" : "nav-link")));
    }
    nav.replaceChildren(...(label ? [label] : []), ...entries);
    nav.setAttribute("aria-label", isAdmin ? "Site navigation" : "Navigation");
  });
}

function installQuickNavigation() {
  if (document.querySelector(".dayboard-quick-nav")) return;
  const nav = document.createElement("nav");
  nav.className = "dayboard-quick-nav";
  nav.setAttribute("aria-label", "Quick navigation");
  const current = pageFile();
  QUICK_NAVIGATION.forEach(({ path, label, iconPath, featureKey, activePaths = [] }) => {
    const link = document.createElement("a");
    link.className = "nav-link";
    link.href = path;
    if (featureKey) link.dataset.feature = featureKey;
    link.setAttribute("aria-label", label);
    link.title = label;
    const icon = svgIcon(iconPath);
    const text = document.createElement("span");
    text.className = "dayboard-nav-label";
    text.textContent = label;
    link.append(icon, text);
    if ([path, ...activePaths].includes(current)) link.setAttribute("aria-current", "page");
    nav.append(link);
  });
  document.body.append(nav);
}

function installHeaderActions() {
  const actions = document.querySelector(".nav-actions");
  if (!actions) return;
  const entries = isAdmin ? ADMIN_ACTIONS : HEADER_ACTIONS;
  entries.forEach(({ path, label, className }) => {
    const link = document.createElement("a");
    link.className = className || "nav-link admin-site-action";
    link.href = path;
    if (isAdmin) link.dataset.adminShortcut = "true";
    link.textContent = label;
    actions.insertBefore(link, actions.firstChild);
  });
}

export function updateSiteNavigationOrder(order) {
  document.querySelectorAll(".campus-dropdown, .dayboard-quick-nav").forEach((nav) => {
    const links = new Map([...nav.querySelectorAll(":scope > a[href]")].map((link) => [link.getAttribute("href"), link]));
    order.forEach((path) => {
      const link = links.get(path);
      if (link) nav.append(link);
    });
    nav.querySelectorAll(":scope > [data-admin-shortcut]").forEach((link) => nav.append(link));
  });
}

function installInFlowMenu() {
  const menu = document.querySelector(".campus-menu");
  const dropdown = menu?.querySelector(".campus-dropdown");
  const nav = menu?.closest(".nav");
  if (!menu || !dropdown || !nav || document.querySelector(".campus-menu-bubble")) return;
  const bubble = document.createElement("div");
  bubble.className = "campus-menu-bubble wrap";
  bubble.hidden = true;
  dropdown.classList.add("in-flow");
  bubble.append(dropdown);
  nav.after(bubble);
  document.body.append(bubble);
  menu.addEventListener("toggle", () => { bubble.hidden = !menu.open; });
  dropdown.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
}

export function installSiteNavigation() {
  // Clean top bar: mark the current section (utility subpages count
  // as Utilities) for the light-blue active state.
  const current = pageFile();
  const utilityPaths = ["/laundry", "/mess-menu", "/bus-timings", "/curriculum", "/academic-dates", "/placements", "/clubs", "/lost-found"];
  document.querySelectorAll(".nav-links a[href]").forEach((link) => {
    const path = link.getAttribute("href");
    if (path === current || (path === "/" && utilityPaths.includes(current))) {
      link.setAttribute("aria-current", "page");
    }
  });
  const caret = document.querySelector(".nav-caret");
  const dropdown = document.querySelector(".nav-dropdown");
  if (caret && dropdown) {
    const setOpen = (open) => { dropdown.classList.toggle("is-open", open); caret.setAttribute("aria-expanded", String(open)); };
    caret.addEventListener("click", () => setOpen(!dropdown.classList.contains("is-open")));
    dropdown.addEventListener("mouseenter", () => setOpen(true));
    dropdown.addEventListener("mouseleave", () => setOpen(false));
    dropdown.addEventListener("focusout", (e) => { if (!dropdown.contains(e.relatedTarget)) setOpen(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { setOpen(false); caret.focus(); } });
    document.addEventListener("click", (e) => { if (!dropdown.contains(e.target)) setOpen(false); });
  }
  installNavigationLinks();
  installInFlowMenu();
  installQuickNavigation();
  installHeaderActions();
}
