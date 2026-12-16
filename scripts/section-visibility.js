const CACHE_KEY = "dayboard-section-visibility-v1";
const sections = {
  laundry: { path: "/laundry", label: "Laundry status" },
  mess: { path: "/mess-menu", label: "Mess menu" },
  bus: { path: "/bus-timings", label: "Bus timings" },
  curriculum: { path: "/curriculum", label: "Academics" },
  placements: { path: "/placements", label: "Placements" },
  "campus-map": { path: "/campus-map", label: "Campus map" },
  clubs: { path: "/clubs", label: "Campus clubs" },
  surveys: { path: "/surveys", label: "Campus opinions" },
  eateries: { path: "/eateries", label: "Eateries" },
  study: { path: "/study", label: "Study room & countdowns" },
  other: { paths: ["/other", "/speed-test"], label: "Other" },
};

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
  message.style.cssText =
    "max-width:760px;margin:80px auto;padding:38px;border:1px solid var(--line);border-radius:12px;background:var(--surface);";
  message.querySelector("h1").style.cssText =
    "margin:0;font-size:clamp(30px,5vw,51px);letter-spacing:-2px;line-height:1.05;";
  message.querySelector("p:last-child").style.cssText =
    "margin:16px 0 0;color:var(--muted);";
  document.querySelector("main")?.append(message);
};

function applyVisibility(rows) {
  const visibility = new Map(rows.map((row) => [row.section_key, row.is_public]));
  const hiddenSections = rows.filter((row) => row.is_public === false).map((row) => row.section_key);
  if (hiddenSections.length) {
    document.documentElement.dataset.hiddenSections = hiddenSections.join(" ");
  } else {
    delete document.documentElement.dataset.hiddenSections;
  }

  document.querySelectorAll(".nav-link, .campus-nav-link, .service-card").forEach((link) => {
    const key = getSectionKey(normalizePath(new URL(link.href, location.href).pathname));
    link.hidden = Boolean(key && visibility.get(key) === false);
  });

  document.querySelectorAll("[data-feature]").forEach((element) => {
    element.hidden = visibility.get(element.dataset.feature) === false;
  });

  const studyLink = visibility.get("study-board") === false && visibility.get("countdowns") === false;
  const currentSection = getSectionKey(currentPath);
  const isPublic =
    (!currentSection || visibility.get(currentSection) !== false) &&
    !(currentSection === "study" && studyLink);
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
if (cachedRows) applyVisibility(cachedRows);

async function initialize() {
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from("site_section_visibility")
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
