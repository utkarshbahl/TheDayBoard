import { supabase } from "./supabase.js";
import { getInitials, isSafeAvatarUrl, validateUsername } from "./profile-utils.js";

const PAGES = [
  { title: "Home", subtitle: "Today pulse, study strip & shortcuts", href: "index.html", kind: "Page" },
  { title: "Laundry Status", subtitle: "Live collection token & My Token Watcher", href: "laundry.html", kind: "Service", key: "laundry" },
  { title: "Mess Menu", subtitle: "Today's meal & weekly dining timetable", href: "mess-menu.html", kind: "Service", key: "mess" },
  { title: "Bus Timings", subtitle: "LNMIIT, Raja Park & Ajmeri Gate departures", href: "bus-timings.html", kind: "Service", key: "bus" },
  { title: "Academics & Marks", subtitle: "Curriculum, grade tracker & SGPA / marks calculator", href: "curriculum.html", kind: "Academics", key: "curriculum" },
  { title: "Campus Map", subtitle: "Campus buildings & landmarks", href: "campus-map.html", kind: "Service", key: "campus-map" },
  { title: "Placements", subtitle: "Batch 2027 placement stats & company tracker", href: "placements.html", kind: "Service", key: "placements" },
  { title: "Campus Clubs", subtitle: "29 technical, cultural & sports clubs", href: "clubs.html", kind: "Community", key: "clubs" },
  { title: "Campus Opinions", subtitle: "Polls & anonymous campus surveys", href: "surveys.html", kind: "Community", key: "surveys" },
  { title: "Eateries", subtitle: "Campus canteens & food spots", href: "eateries.html", kind: "Service", key: "eateries" },
  { title: "Study Room & Countdowns", subtitle: "Group focus timer, study board & synced dates", href: "study.html", kind: "Social", key: "study" },
  { title: "Wi-Fi Speed Test", subtitle: "Check this device's connection to TheDayBoard", href: "speed-test.html", kind: "Other", key: "speed-test" },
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

const style = document.createElement("style");
style.textContent = `
  .cmdk-trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 5px 10px;
    border: 1px solid var(--glass-border);
    border-radius: 999px;
    background: var(--glass-strong);
    color: var(--muted);
    font: 700 10px "DM Mono", monospace;
    cursor: pointer;
    white-space: nowrap;
    box-shadow: var(--glass-highlight);
  }
  .cmdk-trigger:hover { border-color: var(--accent); color: var(--ink); }
  .cmdk-trigger svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 2; }
  .cmdk-kbd { padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line); font-size: 9px; }
  html[data-theme="dusk"] .cmdk-trigger { background: var(--glass-strong) !important; color: var(--muted) !important; border-color: var(--glass-border) !important; }
  html[data-theme="dusk"] .cmdk-trigger:hover { color: var(--ink) !important; border-color: var(--accent) !important; }
  @media (max-width: 820px) { .cmdk-kbd { display: none; } }
  @media (max-width: 560px) { .cmdk-trigger { width: 32px; padding: 0; justify-content: center; } .cmdk-trigger-text { display: none; } }

  .cmdk-modal {
    position: fixed;
    inset: 0;
    z-index: 200;
    display: grid;
    place-items: start center;
    padding: min(12vh, 90px) 16px 24px;
    background: rgba(14, 18, 24, .58);
    backdrop-filter: blur(8px);
  }
  .cmdk-modal[hidden] { display: none !important; }
  .cmdk-dialog {
    width: min(100%, 560px);
    overflow: hidden;
    border: 1px solid var(--glass-border);
    border-radius: 18px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--glass-shadow);
  }
  .cmdk-input-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
  }
  .cmdk-input-row svg { width: 17px; height: 17px; color: var(--muted); stroke: currentColor; fill: none; stroke-width: 2; flex: 0 0 17px; }
  .cmdk-input {
    flex: 1;
    min-width: 0;
    border: 0 !important;
    background: transparent !important;
    box-shadow: none !important;
    color: var(--ink);
    font: 500 14px Manrope, Arial, sans-serif;
    outline: none !important;
  }
  .cmdk-close {
    padding: 4px 8px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--surface-muted);
    color: var(--muted);
    font: 700 10px "DM Mono", monospace;
    cursor: pointer;
  }
  html[data-theme="dusk"] .cmdk-close { background: var(--surface-muted) !important; color: var(--muted) !important; border-color: var(--line) !important; }
  .cmdk-results {
    max-height: min(56vh, 400px);
    overflow-y: auto;
    padding: 8px;
    display: grid;
    gap: 4px;
  }
  .cmdk-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 11px;
    color: var(--ink);
    text-decoration: none;
    transition: background-color .12s ease;
  }
  .cmdk-item:hover, .cmdk-item.is-selected {
    background: var(--menu-hover);
  }
  .cmdk-item-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .cmdk-item-avatar {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: 0 0 28px;
    border-radius: 50%;
    overflow: hidden;
    background: var(--card-dark);
    color: var(--on-dark);
    border: 1px solid var(--accent);
    font: 700 10px "DM Mono", monospace;
  }
  .cmdk-item-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cmdk-item-copy { min-width: 0; display: grid; gap: 2px; }
  .cmdk-item-copy strong { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmdk-item-copy small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmdk-kind {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
    color: var(--muted);
    font: 700 9px "DM Mono", monospace;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .cmdk-empty { padding: 24px; text-align: center; color: var(--muted); font-size: 13px; margin: 0; }
`;
document.head.append(style);

let modal = null;
let inputEl = null;
let resultsEl = null;
let activeIndex = 0;
let currentResults = [];
let lookupSeq = 0;

function ensureModal() {
  if (modal) return;
  modal = document.createElement("div");
  modal.className = "cmdk-modal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="cmdk-dialog" role="dialog" aria-modal="true" aria-label="Quick campus search">
      <div class="cmdk-input-row">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
        <input class="cmdk-input" type="search" placeholder="Search pages, clubs, study room, or @username..." aria-label="Search campus">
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

async function lookupExactMember(query) {
  if (!query.startsWith("@")) return [];
  const check = validateUsername(query);
  if (!check.valid) return [];
  try {
    const { data, error } = await supabase.rpc("lookup_profile_by_username", {
      p_username: check.normalized,
    });
    if (error || !data?.length) return [];
    return data;
  } catch {
    return [];
  }
}

async function updateResults() {
  const seq = ++lookupSeq;
  const raw = inputEl.value.trim();
  const q = raw.toLowerCase();

  const hiddenSet = new Set((document.documentElement.dataset.hiddenSections || "").split(/\s+/).filter(Boolean));
  const staticMatches = STATIC_ITEMS.filter((item) => {
    if (item.key && hiddenSet.has(item.key)) return false;
    if (item.kind === "Club" && hiddenSet.has("clubs")) return false;
    return !q || `${item.title} ${item.subtitle} ${item.kind}`.toLowerCase().includes(q);
  }).slice(0, 8);

  const exactMembers = await lookupExactMember(q);
  if (seq !== lookupSeq) return;

  const memberMatches = exactMembers.map((m) => ({
    title: m.display_name || `@${m.username}`,
    subtitle: `@${m.username} · Exact profile match`,
    href: "study.html",
    kind: m.is_studying ? "Focusing" : "Profile",
    avatarUrl: m.avatar_url,
    initials: getInitials(m.display_name, m.username, ""),
  }));

  currentResults = q.startsWith("@") ? [...memberMatches, ...staticMatches.slice(0, 3)] : staticMatches;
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

      if (item.initials) {
        const av = document.createElement("span");
        av.className = "cmdk-item-avatar";
        if (item.avatarUrl && isSafeAvatarUrl(item.avatarUrl)) {
          const img = document.createElement("img");
          img.src = item.avatarUrl;
          img.alt = "";
          av.append(img);
        } else {
          av.textContent = item.initials;
        }
        left.append(av);
      }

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
