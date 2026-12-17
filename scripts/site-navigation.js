import { ADMIN_SHORTCUTS, NAVIGATION_ORDER, QUICK_NAVIGATION } from "./site-sections.js";

import { ADMIN_ACTIONS, HEADER_ACTIONS } from "./site-sections.js";

const pageFile = () => location.pathname.split("/").pop() || "index.html";
const isAdmin = document.body.classList.contains("admin-page");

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
    link.append(title, arrow);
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
    link.append(title, arrow);
  } else {
    link.textContent = label;
  }
  return link;
};

function installNavigationLinks() {
  const hiddenSections = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  document.querySelectorAll(".nav-links, .campus-dropdown").forEach((nav) => {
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
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.setAttribute("d", iconPath);
    icon.append(shape);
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

export function installSiteNavigation() {
  installNavigationLinks();
  installQuickNavigation();
  installHeaderActions();
}
