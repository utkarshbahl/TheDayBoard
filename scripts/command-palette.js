import { TIMEOUTS, LIMITS } from "./config.js";
const PAGES = [
  { title: "Home", subtitle: "Campus services and shortcuts", href: "/", kind: "Page" },
  { title: "Laundry Status", subtitle: "Live collection token & My Token Watcher", href: "/laundry", kind: "Service", key: "laundry" },
  { title: "Mess Menu", subtitle: "Today's meal & weekly dining timetable", href: "/mess-menu", kind: "Service", key: "mess" },
  { title: "Bus Timings", subtitle: "Campus, Raja Park & Ajmeri Gate departures", href: "/bus-timings", kind: "Service", key: "bus" },
  { title: "Academics", subtitle: "Curriculum, grade tracker & SGPA / CGPA", href: "/curriculum", kind: "Academics", key: "curriculum" },
  { title: "Placements", subtitle: "Batch 2027 placement stats & company tracker", href: "/placements", kind: "Service", key: "placements" },
  { title: "Campus Clubs", subtitle: "29 technical, cultural & sports clubs", href: "/clubs", kind: "Community", key: "clubs" },
  { title: "Lost & Found", subtitle: "Report and find lost items on campus", href: "/lost-found", kind: "Community", key: "lost-found" },
  { title: "Split & Spend", subtitle: "Track spending, split bills, settle up manually", href: "/split", kind: "Money", key: "split" },
  { title: "Academic Dates", subtitle: "Holidays, exams & academic calendar", href: "/dates", kind: "Academics", key: "dates" },
  { title: "Coding Leaderboard", subtitle: "Coding profiles & campus rankings", href: "/coding-leaderboard", kind: "Community", key: "coding-leaderboard" },
  { title: "Games Corner", subtitle: "Typing speed, reaction time & Perfect Stop", href: "/games", kind: "Games", key: "games" },
  { title: "Jam", subtitle: "Group listening rooms, in sync", href: "/listen", kind: "Music", key: "listen" },
  { title: "People & Messages", subtitle: "Find people and message them", href: "/people", kind: "Messages", key: "people-messages" },
  { title: "About", subtitle: "About TheDayBoard & get the app", href: "/about", kind: "Page", key: "about" },
  { title: "My Profile", subtitle: "Personalize photo, display name & @username", href: "/profile", kind: "Account" },
];

const CLUB_ITEMS = [
  "Astronomy", "Cipher", "Cybros", "E-Cell", "Finlogue", "Phoenix", "Qbit", "TEDx",
  "Aaveg", "Capriccio", "Eminence", "Fundoo", "Imagination", "Insignia", "Rendition", "Sankalp", "Vignette",
  "Badminton", "Basketball", "Carrom", "Chess", "Cricket", "Football", "Kabaddi", "Lawn Tennis", "Squash", "Table Tennis", "Volleyball", "Zenith",
].map((name) => ({
  title: `${name} Club`,
  subtitle: "Campus club directory",
  href: "/clubs",
  kind: "Club",
}));

const STATIC_ITEMS = [...PAGES, ...CLUB_ITEMS];

let modal = null;
let inputEl = null;
let resultsEl = null;
let activeIndex = 0;
let currentResults = [];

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
      window.location.href = currentResults[activeIndex].href;
    }
  });
}

function highlightSelected() {
  resultsEl?.querySelectorAll(".cmdk-item").forEach((el, index) => {
    el.classList.toggle("is-selected", index === activeIndex);
  });
}

function updateResults() {
  const raw = inputEl.value.trim();
  const q = raw.toLowerCase();

  const hiddenSet = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  const staticMatches = STATIC_ITEMS.filter((item) => {
    if (item.key && hiddenSet.has(item.key)) return false;
    if (item.kind === "Club" && hiddenSet.has("clubs")) return false;
    return !q || `${item.title} ${item.subtitle} ${item.kind}`.toLowerCase().includes(q);
  }).slice(0, LIMITS.commandPaletteResults);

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
  window.setTimeout(() => inputEl.focus(), TIMEOUTS.commandPaletteFocusMs);
}

function closePalette() {
  if (modal) modal.hidden = true;
}

function mountTriggerButton() {
  // Search pill removed from the top bar; palette stays on Ctrl/Cmd+K and "/".
}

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
  }
});
