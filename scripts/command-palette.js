import { SITE_SECTIONS } from "./site-sections.js";
const PAGES = [
  { title: "Home", subtitle: "Campus services and shortcuts", href: "index.html", kind: "Page" },
  { title: "Laundry Status", subtitle: "Live collection token & My Token Watcher", href: "laundry.html", kind: "Service", key: "laundry" },
  { title: "Mess Menu", subtitle: "Today's meal & weekly dining timetable", href: "mess-menu.html", kind: "Service", key: "mess" },
  { title: "Bus Timings", subtitle: "LNMIIT, Raja Park & Ajmeri Gate departures", href: "bus-timings.html", kind: "Service", key: "bus" },
  { title: "Academics", subtitle: "Curriculum, grade tracker & SGPA / CGPA", href: "curriculum.html", kind: "Academics", key: "curriculum" },
  { title: "Campus Map", subtitle: "Campus buildings & landmarks", href: "campus-map.html", kind: "Service", key: "campus-map" },
  { title: "Placements", subtitle: "Batch 2027 placement stats & company tracker", href: "placements.html", kind: "Service", key: "placements" },
  { title: "Campus Clubs", subtitle: "29 technical, cultural & sports clubs", href: "clubs.html", kind: "Community", key: "clubs" },
  { title: "Campus Opinions", subtitle: "Polls & anonymous campus surveys", href: "surveys.html", kind: "Community", key: "surveys" },
  { title: "Eateries", subtitle: "Campus canteens & food spots", href: "eateries.html", kind: "Service", key: "eateries" },
  { title: "Lost & Found", subtitle: "Report and find lost items on campus", href: "lost-found.html", kind: "Community", key: "lost-found" },
  { title: "Split & Spend", subtitle: "Track spending, split bills, settle with UPI", href: "split.html", kind: "Money", key: "split" },
  { title: "My Profile", subtitle: "Personalize photo, display name & @username", href: "profile.html", kind: "Account" },
];

const CLUB_ITEMS = [
  "Astronomy", "Cipher", "Cybros", "E-Cell", "Finlogue", "Phoenix", "Qbit", "TEDxLNMIIT",
  "Aaveg", "Capriccio", "Eminence", "Fundoo", "Imagination", "Insignia", "Rendition", "Sankalp", "Vignette",
  "Badminton", "Basketball", "Carrom", "Chess", "Cricket", "Football", "Kabaddi", "Lawn Tennis", "Squash", "Table Tennis", "Volleyball", "Zenith",
].map((name) => ({
  title: `${name} Club`,
  subtitle: "Campus club directory",
  href: "clubs.html",
  kind: "Club",
}));

const STATIC_ITEMS = [...PAGES, ...CLUB_ITEMS];

let modal = null;
let inputEl = null;
let resultsEl = null;
let activeIndex = 0;
let currentResults = [];
let chordPending = 0;

function ensureModal() {
  if (modal) return;
  modal = document.createElement("div");
  modal.className = "cmdk-modal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="cmdk-dialog" role="dialog" aria-modal="true" aria-label="Quick campus search">
      <div class="cmdk-input-row">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
        <input class="cmdk-input" type="search" placeholder="Search pages, clubs, or campus tools..." aria-label="Search campus">
        <button type="button" class="cmdk-close">ESC</button>
      </div>
      <div class="cmdk-results"></div>
    </div>
  `;
  document.body.append(modal);
  inputEl = modal.querySelector(".cmdk-input");
  resultsEl = modal.querySelector(".cmdk-results");

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closePalette();
  });
  modal.querySelector(".cmdk-close").addEventListener("click", closePalette);
  inputEl.addEventListener("input", () => void updateResults());
  inputEl.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex = Math.min(currentResults.length - 1, activeIndex + 1);
      highlightSelected();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      highlightSelected();
    } else if (event.key === "Enter" && currentResults[activeIndex]) {
      event.preventDefault();
      if (isModern()) activateCurrent();
      else window.location.href = currentResults[activeIndex].href;
    } else if (event.key === "Tab" && isModern()) {
      event.preventDefault(); inputEl.focus();
    }
  });
}

function highlightSelected() {
  resultsEl?.querySelectorAll(".cmdk-item").forEach((el, index) => {
    el.classList.toggle("is-selected", index === activeIndex); el.setAttribute("aria-selected", index === activeIndex ? "true" : "false"); if (index === activeIndex) inputEl?.setAttribute("aria-activedescendant", el.id || "");
  });
}

function updateResults() {
  if (isModern()) { renderModern(); return; }
  const raw = inputEl.value.trim();
  const q = raw.toLowerCase();

  const hiddenSet = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  const staticMatches = STATIC_ITEMS.filter((item) => {
    if (item.key && hiddenSet.has(item.key)) return false;
    if (item.kind === "Club" && hiddenSet.has("clubs")) return false;
    return !q || `${item.title} ${item.subtitle} ${item.kind}`.toLowerCase().includes(q);
  }).slice(0, 8);

  currentResults = staticMatches;
  activeIndex = 0;

  if (!currentResults.length) {
    resultsEl.innerHTML = `<p class="cmdk-empty">No matches found for "${raw.replace(/[<>&"]/g, "")}".</p>`;
    return;
  }

  resultsEl.replaceChildren(
    ...currentResults.map((item, idx) => {
      const link = document.createElement("a");
      link.className = `cmdk-item${idx === 0 ? " is-selected" : ""}`;
      link.href = item.href;

      const left = document.createElement("div");
      left.className = "cmdk-item-left";

      const copy = document.createElement("div");
      copy.className = "cmdk-item-copy";
      const strong = document.createElement("strong");
      strong.textContent = item.title;
      const small = document.createElement("small");
      small.textContent = item.subtitle;
      copy.append(strong, small);
      left.append(copy);

      const badge = document.createElement("span");
      badge.className = "cmdk-kind";
      badge.textContent = item.kind;

      link.append(left, badge);
      return link;
    }),
  );
}

export function openCommandPalette() {
  ensureModal();
  modal.hidden = false;
  inputEl.value = "";
  void updateResults();
  window.setTimeout(() => inputEl.focus(), 20);
}

function closePalette() {
  if (modal) modal.hidden = true;
}

function mountTriggerButton() {
  const navActions = document.querySelector(".nav-actions");
  if (!navActions || navActions.querySelector(".cmdk-trigger")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cmdk-trigger";
  button.setAttribute("aria-label", "Quick search (Ctrl+K or /)");
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg><span class="cmdk-trigger-text">Search</span><span class="cmdk-kbd">⌘K</span>`;
  button.addEventListener("click", openCommandPalette);
  navActions.prepend(button);
}

// ---- Modern palette (Step 7): gated to data-ui="modern" ----
const isModern = () => document.documentElement.dataset.ui === "modern";
const RECENT_KEY = "dayboard-recent-pages";
function fuzzy(q, text) {
  if (!q) return 1;
  let score = 0, qi = 0;
  for (const ch of text.toLowerCase()) {
    if (ch === q[qi]) { score += 2; qi++; if (qi === q.length) break; }
  }
  return qi === q.length ? score : 0;
}
function modernPages() {
  const hiddenSet = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  return SITE_SECTIONS.filter((x) => x.nav && x.path && !x.nav.adminOnly && !(x.visibilityKey && hiddenSet.has(x.visibilityKey)))
    .map((x) => ({ title: x.title, subtitle: x.nav.keywords || "", href: x.path === "/" ? "index.html" : `${x.path.slice(1)}.html`,
      kind: x.nav.group, shortcut: x.nav.shortcut, keywords: x.nav.keywords || "", group: "Pages" }));
}
function modernActions() {
  return [
    { title: "Toggle theme", subtitle: "Light / dark", kind: "Action", group: "Actions", run: () => document.querySelector("[data-m-theme],.theme-toggle")?.click() },
    { title: "Open alerts", subtitle: "Announcements", kind: "Action", group: "Actions", run: () => document.querySelector("[data-m-alerts]")?.click() },
    { title: "Start new message", subtitle: "People & Messages", kind: "Action", group: "Actions", href: "people.html" },
    { title: "Collapse sidebar", subtitle: "Toggle navigation rail", kind: "Action", group: "Actions", run: () => document.querySelector("[data-m-collapse]")?.click() },
  ];
}
function recentPages(pages) {
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return ids.map((h) => pages.find((p) => p.href === h)).filter(Boolean).slice(0, 5)
      .map((p) => ({ ...p, group: "Recent" }));
  } catch { return []; }
}
function recordRecent() {
  if (!isModern()) return;
  const here = location.pathname.split("/").pop() || "index.html";
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").filter((h) => h !== here);
    localStorage.setItem(RECENT_KEY, JSON.stringify([here, ...ids].slice(0, 5)));
  } catch {}
}
function renderModern() {
  const q = inputEl.value.trim().toLowerCase();
  const pages = modernPages();
  const scored = (items) => items.map((i) => [fuzzy(q, `${i.title} ${i.keywords || ""} ${i.subtitle}`), i])
    .filter(([sc]) => sc > 0).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
  const groups = q
    ? [["Pages", scored(pages).slice(0, 8)], ["Actions", scored(modernActions())]]
    : [["Recent", recentPages(pages)], ["Pages", pages.slice(0, 6)], ["Actions", modernActions()]];
  currentResults = groups.flatMap(([, items]) => items);
  activeIndex = 0;
  resultsEl.setAttribute("role", "listbox");
  if (!currentResults.length) {
    resultsEl.innerHTML = `<p class="cmdk-empty">No matches. Try “laundry”, “mess” or “split”.</p>`;
    return;
  }
  const nodes = [];
  let idx = 0;
  for (const [label, items] of groups) {
    if (!items.length) continue;
    const head = document.createElement("p");
    head.className = "cmdk-group"; head.textContent = label; nodes.push(head);
    for (const item of items) {
      const el = document.createElement(item.href ? "a" : "button");
      el.className = `cmdk-item${idx === 0 ? " is-selected" : ""}`;
      el.id = `cmdk-opt-${idx}`; el.setAttribute("role", "option");
      el.setAttribute("aria-selected", idx === 0 ? "true" : "false");
      if (item.href) el.href = item.href; else el.type = "button";
      const copy = document.createElement("span"); copy.className = "cmdk-item-copy";
      const strong = document.createElement("strong"); strong.textContent = item.title;
      const small = document.createElement("small"); small.textContent = item.kind;
      copy.append(strong, small);
      el.append(copy);
      if (item.shortcut) {
        const kbd = document.createElement("span"); kbd.className = "cmdk-kbd";
        kbd.textContent = item.shortcut.toUpperCase(); el.append(kbd);
      }
      const myIdx = idx;
      el.addEventListener("click", (e) => { if (item.run) { e.preventDefault(); closePalette(); item.run(); } });
      el.addEventListener("mouseenter", () => { activeIndex = myIdx; highlightSelected(); });
      nodes.push(el); idx++;
    }
  }
  resultsEl.replaceChildren(...nodes);
  inputEl.setAttribute("aria-activedescendant", "cmdk-opt-0");
}
function activateCurrent() {
  const item = currentResults[activeIndex];
  if (!item) return;
  closePalette();
  if (item.run) item.run();
  else if (item.href) window.location.href = item.href;
}
let cheat = null;
function toggleCheatSheet() {
  if (!cheat) {
    cheat = document.createElement("div");
    cheat.className = "cmdk-modal"; cheat.hidden = true;
    const rows = modernPages().filter((p) => p.shortcut)
      .map((p) => `<div class="cmdk-cheat-row"><span>${p.title}</span><span class="cmdk-kbd">${p.shortcut.toUpperCase()}</span></div>`).join("");
    cheat.innerHTML = `<div class="cmdk-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <div class="cmdk-input-row"><strong>Keyboard shortcuts</strong><button type="button" class="cmdk-close">ESC</button></div>
      <div class="cmdk-results"><div class="cmdk-cheat-row"><span>Search</span><span class="cmdk-kbd">Ctrl K / /</span></div>${rows}</div></div>`;
    document.body.append(cheat);
    cheat.addEventListener("click", (e) => { if (e.target === cheat) cheat.hidden = true; });
    cheat.querySelector(".cmdk-close").addEventListener("click", () => { cheat.hidden = true; });
  }
  cheat.hidden = !cheat.hidden;
}

recordRecent();
mountTriggerButton();

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (modal && !modal.hidden) closePalette();
    else openCommandPalette();
  } else if (event.key === "/" && !isTyping) {
    event.preventDefault();
    openCommandPalette();
  } else if (event.key === "Escape" && modal && !modal.hidden) {
    closePalette();
  } else if (isModern() && !isTyping && event.key === "?") {
    event.preventDefault(); toggleCheatSheet();
  } else if (isModern() && !isTyping && event.key.toLowerCase() === "g" && !event.metaKey && !event.ctrlKey) {
    chordPending = Date.now();
  } else if (isModern() && !isTyping && chordPending && Date.now() - chordPending < 900) {
    const target = modernPages().find((p) => p.shortcut === `g ${event.key.toLowerCase()}`);
    chordPending = 0;
    if (target) { event.preventDefault(); window.location.href = target.href; }
  }
});
