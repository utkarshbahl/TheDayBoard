import { CLUBS, CLUBS_SHARE, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
const clubs = CLUBS.items;
const labels = CLUBS.labels;
const SHARE = CLUBS_SHARE;

const directory = document.querySelector("#clubDirectory");
const count = document.querySelector(".club-count");
const filters = document.querySelectorAll(".club-filter");

let shareEnabled = true;
let activeCategory = "all";
const sharedClubSlug = new URLSearchParams(window.location.search).get(SHARE.queryParam);
let sharedClubShown = false;

// Clubs have no database id, so the deep link uses a stable slug from
// the club name (e.g. "Lawn Tennis" -> "lawn-tennis").
function clubSlug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
// Pure link/text builders (unit-tested by extraction).
function buildClubShareUrl(club, origin) {
  return `${origin}${SHARE.path}?${SHARE.queryParam}=${encodeURIComponent(clubSlug(club[1]))}`;
}
function buildClubShareText(club, origin) {
  const [type, name, focus, description] = club;
  return [
    SHARE.heading.replace("{name}", name).replace("{category}", labels[type] || type),
    "",
    SHARE.focusLine.replace("{focus}", focus),
    "",
    description,
    "",
    SHARE.footer.replace("{url}", buildClubShareUrl(club, origin)),
  ].join("\n");
}
const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

function card(club) {
  const [type, name, focus, description] = club;
  const slug = clubSlug(name);
  return `<article class="club-card${slug === sharedClubSlug ? " is-shared-target" : ""}" data-club-slug="${escapeHtml(slug)}"><span class="club-card-category">${labels[type]}</span><h2>${name}</h2><p>${description}</p><p class="club-card-focus">${focus}</p>${shareEnabled ? `<button type="button" class="club-share-btn" data-club-share="${escapeHtml(slug)}">${SHARE.buttonLabel}</button>` : ""}</article>`;
}

function render(category) {
  activeCategory = category;
  const categories = category === "all" ? Object.keys(labels) : [category];
  const visible = category === "all" ? clubs : clubs.filter(([type]) => type === category);
  directory.innerHTML = categories.map((type) => {
    const group = clubs.filter(([clubType]) => clubType === type);
    return `<section class="club-group" aria-labelledby="${type}Clubs"><div class="club-group-heading"><h2 id="${type}Clubs">${labels[type]}</h2><span>${group.length} clubs</span></div><div class="club-grid">${group.map(card).join("")}</div></section>`;
  }).join("");
  count.textContent = `${visible.length} ${visible.length === 1 ? "club" : "clubs"} shown`;
  // A shared link always lands on the full list, so its club is
  // visible whatever filter was last used; scroll to it once.
  if (sharedClubSlug && !sharedClubShown) {
    const target = directory.querySelector(`[data-club-slug="${CSS.escape(sharedClubSlug)}"]`);
    if (target) {
      sharedClubShown = true;
      target.scrollIntoView({ block: "center" });
    }
  }
}

filters.forEach((filter) => filter.addEventListener("click", () => {
  filters.forEach((item) => item.classList.toggle("is-active", item === filter));
  render(filter.dataset.category);
}));

// The directory itself is static config, so the data client loads
// lazily only for the Admin toggle and share counting; rendering
// never waits on it.
let supabaseClient = null;
async function loadSupabase() {
  if (!supabaseClient) {
    supabaseClient = (await import("./supabase.js")).supabase;
  }
  return supabaseClient;
}

directory.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-club-share]");
  if (!button || !shareEnabled) return;
  const club = clubs.find((entry) => clubSlug(entry[1]) === button.dataset.clubShare);
  if (!club) return;
  const url = buildClubShareUrl(club, window.location.origin);
  const showFeedback = (label) => {
    button.textContent = label;
    setTimeout(() => { button.textContent = SHARE.buttonLabel; }, SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void loadSupabase()
      .then((supabase) => supabase.rpc(RPCS.recordClubsShare))
      .catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({
        title: SHARE.title.replace("{name}", club[1]),
        text: buildClubShareText(club, window.location.origin),
        url,
      });
      showFeedback(SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(buildClubShareText(club, window.location.origin));
      showFeedback(SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(SHARE.failedLabel);
  }
});

render("all");

// Honour the Admin toggle (default on): if it is off, re-render
// without the share buttons.
void loadSupabase()
  .then((supabase) => supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.clubsShareEnabled).maybeSingle())
  .then(({ data, error }) => {
    if (!error && data?.value === "false" && shareEnabled) {
      shareEnabled = false;
      render(activeCategory);
    }
  })
  .catch(() => {});
