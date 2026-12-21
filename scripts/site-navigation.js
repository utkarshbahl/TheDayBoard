import { ADMIN_SHORTCUTS, NAVIGATION_ORDER, QUICK_NAVIGATION } from "./site-sections.js?v=20261221-cleanurls";

import { ADMIN_ACTIONS, HEADER_ACTIONS } from "./site-sections.js?v=20261221-cleanurls";

const pageFile = () => location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
const isAdmin = document.body.classList.contains("admin-page");


const MENU_ICONS = {
  laundry: "M5 3h14v18H5zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8 6h.01",
  mess: "M7 3v8M4 3v4a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9",
  bus: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11H4zM4 10h16M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
  "campus-map": "M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  curriculum: "M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h14",
  dates: "M5 5h14v16H5zM5 10h14M9 3v4M15 3v4",
  placements: "M3 8h18v12H3zM9 8V5a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v3M3 13h18",
  clubs: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-3 3-5 6-5s6 2 6 5M16 4a4 4 0 0 1 0 7M22 21c0-3-2-4-4-5",
  surveys: "M4 5h16v11H9l-5 4z",
  eateries: "M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a3 3 0 0 1 0 6h-2M8 3v3M12 3v3",
  "lost-found": "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4-4",
  home: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6",
  staff: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
};
const menuIcon = (key) => {
  const wrap = document.createElement("span");
  wrap.className = "campus-link-icon";
  wrap.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", MENU_ICONS[key] || "M5 12h14M13 6l6 6-6 6");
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
  document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
    let label = [...nav.children].find((child) => child.classList.contains("campus-dropdown-label"));
    const closeButton = [...nav.children].find((child) => child.classList.contains("campus-menu-close"));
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
    nav.replaceChildren(...(label ? [label] : []), ...(closeButton ? [closeButton] : []), ...entries);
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
  document.querySelectorAll(".nav-links, .campus-dropdown, .dayboard-quick-nav").forEach((nav) => {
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
  menu.addEventListener("toggle", () => { bubble.hidden = !menu.open; });
  dropdown.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
}

export function installSiteNavigation() {
  installNavigationLinks();
  installInFlowMenu();
  installQuickNavigation();
  installHeaderActions();
}
