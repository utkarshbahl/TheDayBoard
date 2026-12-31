import { TABLES, STORAGE_KEYS } from "./config.js";
import { PAGE_SECTION_ROUTES as sections } from "./site-sections.js?v=20261231-fix1043";
import { watchTables } from "./live-updates.js";

const CACHE_KEY = STORAGE_KEYS.sectionVisibility;

const normalizePath = (path) => {
  const normalized = path.replace(/\.html$/, "").replace(/\/index$/, "/");
  return normalized || "/";
};
const currentPath = normalizePath(location.pathname);
const getSectionKey = (path) =>
  Object.entries(sections).find(([, section]) => section.paths?.includes(path) || section.path === path)?.[0];

const readCachedRows = () => {
  try {
    const rows = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return Array.isArray(rows)
      ? rows.filter((row) => row && typeof row.section_key === "string" && typeof row.is_public === "boolean")
      : null;
  } catch (error) {
    console.warn("Saved section visibility could not be read.", error);
    return null;
  }
};

const addUnavailableMessage = (label) => {
  if (document.querySelector(".section-unavailable")) return;
  const message = document.createElement("section");
  message.className = "section-unavailable";
  message.innerHTML = `
    <p class="section-kicker">TEMPORARILY UNAVAILABLE</p>
    <h1>${label} is currently unavailable.</h1>
    <p>Please check back later.</p>
  `;
  document.querySelector("main")?.append(message);
};

function applyVisibility(rows, fromCache = false) {
  const visibility = new Map(rows.map((row) => [row.section_key, row.is_public]));
  const hiddenSections = rows.filter((row) => row.is_public === false).map((row) => row.section_key);
  if (hiddenSections.length) {
    document.documentElement.dataset.hiddenSections = hiddenSections.join(" ");
  } else {
    delete document.documentElement.dataset.hiddenSections;
  }

  document.querySelectorAll(".nav-link, .campus-nav-link, .service-card, .dashboard-card, .quick-access-link").forEach((link) => {
    const key = getSectionKey(normalizePath(new URL(link.href, location.href).pathname));
    link.hidden = Boolean(key && visibility.get(key) === false);
  });

  document.querySelectorAll("[data-feature]").forEach((element) => {
    element.hidden = visibility.get(element.dataset.feature) === false;
  });
  const currentSection = getSectionKey(currentPath);
  // Cached rows may only hide links/cards, never blank the page itself:
  // a stale cache must not hide main content. Home is the shell and is
  // never unavailable. Only fresh rows can hide a non-home section.
  const isPublic = fromCache || !currentSection || currentSection === "home" ||
    visibility.get(currentSection) !== false;
  const main = document.querySelector("main");
  if (isPublic) {
    main?.querySelectorAll('[data-section-visibility-hidden="true"]').forEach((element) => {
      element.hidden = false;
      delete element.dataset.sectionVisibilityHidden;
    });
    document.querySelector(".section-unavailable")?.remove();
    return;
  }

  main?.querySelectorAll(":scope > *:not(nav):not(.section-unavailable)").forEach((element) => {
    element.hidden = true;
    element.dataset.sectionVisibilityHidden = "true";
  });
  addUnavailableMessage(sections[currentSection].label);
}

const cachedRows = readCachedRows();
if (cachedRows) applyVisibility(cachedRows, true);

async function initialize() {
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from(TABLES.sectionVisibility)
    .select("section_key, is_public");
  if (error) {
    console.error("Section visibility could not be loaded.", error);
    return;
  }
  const rows = (data ?? []).filter((row) =>
    row && typeof row.section_key === "string" && typeof row.is_public === "boolean",
  );
  applyVisibility(rows);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(rows));
  } catch (storageError) {
    console.warn("Section visibility could not be cached.", storageError);
  }
}

void initialize().catch((error) => console.error("Section visibility could not be loaded.", error));
void watchTables([TABLES.sectionVisibility], () =>
  initialize().catch((error) => console.error("Section visibility could not be reloaded.", error)),
);
