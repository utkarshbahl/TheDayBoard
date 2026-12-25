import { CLUBS, CLUBS_INTEREST, CLUBS_SHARE, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
const clubs = CLUBS.items;
const labels = CLUBS.labels;
const SHARE = CLUBS_SHARE;
const INTEREST = CLUBS_INTEREST;

const directory = document.querySelector("#clubDirectory");
const count = document.querySelector(".club-count");
const filters = document.querySelectorAll(".club-filter");

let shareEnabled = true;
let interestEnabled = true;
let interestLoaded = false;
let interestUserId = null;
let interestCounts = {};
let myInterest = new Set();
let interestChannel = null;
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

function formatInterestCount(total) {
  return total === 1 ? INTEREST.countOneLabel
    : INTEREST.countLabel.replace("{count}", String(total));
}

function card(club) {
  const [type, name, focus, description] = club;
  const slug = clubSlug(name);
  const mine = myInterest.has(slug);
  const interest = interestEnabled && interestLoaded
    ? `<div class="club-interest-row">${interestUserId ? `<button type="button" class="club-interest-btn" data-club-interest="${escapeHtml(slug)}" aria-pressed="${mine}">${mine ? INTEREST.activeLabel : INTEREST.buttonLabel}</button>` : ""}<span class="club-interest-count">${formatInterestCount(interestCounts[slug] || 0)}</span></div>`
    : "";
  return `<article class="club-card${slug === sharedClubSlug ? " is-shared-target" : ""}" data-club-slug="${escapeHtml(slug)}"><span class="club-card-category">${labels[type]}</span><h2>${name}</h2><p>${description}</p><p class="club-card-focus">${focus}</p>${interest}${shareEnabled ? `<button type="button" class="club-share-btn" data-club-share="${escapeHtml(slug)}">${SHARE.buttonLabel}</button>` : ""}</article>`;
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
// lazily only for the Admin toggles, share counting and interest; rendering
// never waits on it.
let supabaseClient = null;
async function loadSupabase() {
  if (!supabaseClient) {
    supabaseClient = (await import("./supabase.js")).supabase;
  }
  return supabaseClient;
}

async function refreshInterest(supabase) {
  const { data, error } = await supabase.rpc(RPCS.clubInterestCounts);
  if (error || !data) return false;
  interestCounts = data.counts || {};
  myInterest = new Set(Array.isArray(data.mine) ? data.mine : []);
  interestLoaded = true;
  render(activeCategory);
  return true;
}

directory.addEventListener("click", async (event) => {
  const interestButton = event.target.closest("[data-club-interest]");
  if (interestButton && interestEnabled && interestUserId) {
    const slug = interestButton.dataset.clubInterest;
    const mine = myInterest.has(slug);
    interestButton.disabled = true;
    interestButton.textContent = INTEREST.busyLabel;
    try {
      const supabase = await loadSupabase();
      const query = mine
        ? supabase.from(TABLES.clubInterests).delete()
            .eq("club_slug", slug).eq("user_id", interestUserId)
        : supabase.from(TABLES.clubInterests)
            .insert({ club_slug: slug, user_id: interestUserId });
      const { error } = await query;
      if (error) throw error;
      await refreshInterest(supabase);
      // Tell other open Clubs pages to refresh their counts live.
      void interestChannel?.send({ type: "broadcast", event: INTEREST.event, payload: { slug } });
    } catch {
      interestButton.disabled = false;
      interestButton.textContent = INTEREST.failedLabel;
      setTimeout(() => render(activeCategory), INTEREST.feedbackMs);
    }
    return;
  }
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

// Honour the Admin toggles (default on) and load interest state:
// signed-in users get the toggle, everyone sees the live count.
void loadSupabase()
  .then(async (supabase) => {
    const [settings, session] = await Promise.all([
      supabase.from(TABLES.siteSettings).select("key,value")
        .in("key", [SITE_SETTING_KEYS.clubsShareEnabled,
                    SITE_SETTING_KEYS.clubsInterestEnabled]),
      supabase.auth.getSession(),
    ]);
    for (const row of settings.data || []) {
      if (row.value !== "false") continue;
      if (row.key === SITE_SETTING_KEYS.clubsShareEnabled) shareEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsInterestEnabled) interestEnabled = false;
    }
    interestUserId = session.data?.session?.user?.id || null;
    if (interestEnabled) {
      interestChannel = supabase.channel(INTEREST.channel)
        .on("broadcast", { event: INTEREST.event },
          () => { void refreshInterest(supabase); })
        .subscribe();
      await refreshInterest(supabase);
    }
    render(activeCategory);
  })
  .catch(() => {});
