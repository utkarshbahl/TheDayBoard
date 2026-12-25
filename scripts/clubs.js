import { CLUBS, CLUBS_INTEREST, CLUBS_SHARE, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
const clubs = CLUBS.items;
const labels = CLUBS.labels;
const SHARE = CLUBS_SHARE;
const INTEREST = CLUBS_INTEREST;
const ANN = CLUBS.announcements ?? {};

const directory = document.querySelector("#clubDirectory");
const count = document.querySelector(".club-count");
const filters = document.querySelectorAll(".club-filter");

let shareEnabled = true;
let interestEnabled = true;
let interestLoaded = false;
let interestUserId = null;
let myInterest = new Set();
let announcementsEnabled = true;
let canPostAnnouncements = false;
let announcementsBySlug = new Map();
const announcementDrafts = new Map();
const announcementStatus = new Map();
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

function announcementHtml(slug) {
  if (!announcementsEnabled) return "";
  const items = announcementsBySlug.get(slug) || [];
  if (!items.length && !canPostAnnouncements) return "";
  const when = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const list = items.map((item) => `<li><p>${escapeHtml(item.body)}</p><p class="club-announcement-meta">${escapeHtml((ANN.byLine ?? "").replace("{handle}", item.username ? `@${String(item.username).replace(/^@+/, "")}` : "").replace("{date}", when(item.created_at)))}</p>${canPostAnnouncements ? `<button type="button" class="club-interest-btn" data-club-announcement-delete="${escapeHtml(item.id)}" data-club-slug="${escapeHtml(slug)}">${ANN.deleteLabel}</button>` : ""}</li>`).join("");
  const form = canPostAnnouncements
    ? `<textarea class="club-announcement-input" data-club-announcement-input="${escapeHtml(slug)}" maxlength="${ANN.maxLength}" placeholder="${escapeHtml(ANN.placeholder ?? "")}" aria-label="${escapeHtml(ANN.title ?? "")}">${escapeHtml(announcementDrafts.get(slug) || "")}</textarea><button type="button" class="club-interest-btn" data-club-announcement-post="${escapeHtml(slug)}">${ANN.postLabel}</button>`
    : "";
  const status = announcementStatus.get(slug)
    ? `<p class="club-announcement-meta" role="status">${escapeHtml(announcementStatus.get(slug))}</p>` : "";
  return `<div class="club-announcements"><p class="club-announcements-title">${escapeHtml(ANN.title ?? "")}</p>${list ? `<ul class="club-announcement-list">${list}</ul>` : ""}${form}${status}</div>`;
}

function card(club) {
  const [type, name, focus, description] = club;
  const slug = clubSlug(name);
  const mine = myInterest.has(slug);
  // Own toggle only: how many people are interested is never shown
  // publicly (Admin stats only), so signed-out cards show nothing here.
  const interest = interestEnabled && interestLoaded && interestUserId
    ? `<div class="club-interest-row"><button type="button" class="club-interest-btn" data-club-interest="${escapeHtml(slug)}" aria-pressed="${mine}">${mine ? INTEREST.activeLabel : INTEREST.buttonLabel}</button></div>`
    : "";
  return `<article class="club-card${slug === sharedClubSlug ? " is-shared-target" : ""}" data-club-slug="${escapeHtml(slug)}"><span class="club-card-category">${labels[type]}</span><h2>${name}</h2><p>${description}</p><p class="club-card-focus">${focus}</p>${interest}${announcementHtml(slug)}${shareEnabled ? `<button type="button" class="club-share-btn" data-club-share="${escapeHtml(slug)}">${SHARE.buttonLabel}</button>` : ""}</article>`;
}

function render(category) {
  activeCategory = category;
  const categories = category === "all" ? Object.keys(labels) : [category];
  const visible = category === "all" ? clubs : clubs.filter(([type]) => type === category);
  directory.innerHTML = categories.map((type) => {
    const group = clubs.filter(([clubType]) => clubType === type);
    return `<section class="club-group" aria-labelledby="${type}Clubs"><div class="club-group-heading"><h2 id="${type}Clubs">${labels[type]}</h2></div><div class="club-grid">${group.map(card).join("")}</div></section>`;
  }).join("");
  count.textContent = ""; // PUBLIC_COUNTS: no public clubs total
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

// Announcements the caller may see: the server returns only clubs
// they marked interested (admins see all, to post/manage). No
// counts ever reach the client.
async function refreshAnnouncements(supabase) {
  if (!announcementsEnabled || !interestUserId) return false;
  const { data, error } = await supabase.rpc(RPCS.clubAnnouncementsState);
  if (error || !data) return false;
  canPostAnnouncements = Boolean(data.canPost);
  announcementsBySlug = new Map();
  for (const item of Array.isArray(data.announcements) ? data.announcements : []) {
    const list = announcementsBySlug.get(item.club_slug) || [];
    list.push(item);
    announcementsBySlug.set(item.club_slug, list);
  }
  render(activeCategory);
  return true;
}

async function refreshInterest(supabase) {
  const { data, error } = await supabase.rpc(RPCS.clubMyInterests);
  if (error || !data) return false;
  myInterest = new Set(Array.isArray(data.mine) ? data.mine : []);
  interestLoaded = true;
  render(activeCategory);
  return true;
}

directory.addEventListener("input", (event) => {
  const input = event.target.closest("[data-club-announcement-input]");
  if (input) announcementDrafts.set(input.dataset.clubAnnouncementInput, input.value);
});

directory.addEventListener("click", async (event) => {
  const postButton = event.target.closest("[data-club-announcement-post]");
  if (postButton && announcementsEnabled && canPostAnnouncements) {
    const slug = postButton.dataset.clubAnnouncementPost;
    const body = (announcementDrafts.get(slug) || "").trim();
    if (!body || postButton.disabled) return;
    postButton.disabled = true;
    postButton.textContent = ANN.postingLabel;
    try {
      const supabase = await loadSupabase();
      const { error } = await supabase.rpc(RPCS.postClubAnnouncement,
        { p_club_slug: slug, p_body: body });
      if (error) throw error;
      announcementDrafts.delete(slug);
      announcementStatus.set(slug, ANN.postedLabel);
      await refreshAnnouncements(supabase);
    } catch {
      announcementStatus.set(slug, ANN.failedLabel);
      render(activeCategory);
    }
    return;
  }
  const deleteButton = event.target.closest("[data-club-announcement-delete]");
  if (deleteButton && announcementsEnabled && canPostAnnouncements) {
    const slug = deleteButton.dataset.clubSlug;
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    deleteButton.textContent = ANN.deletingLabel;
    try {
      const supabase = await loadSupabase();
      const { error } = await supabase.rpc(RPCS.deleteClubAnnouncement,
        { p_id: deleteButton.dataset.clubAnnouncementDelete });
      if (error) throw error;
      announcementStatus.delete(slug);
      await refreshAnnouncements(supabase);
    } catch {
      announcementStatus.set(slug, ANN.deleteFailedLabel);
      render(activeCategory);
    }
    return;
  }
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
      await refreshAnnouncements(supabase);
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

// Honour the Admin toggles (default on) and load own interest state:
// signed-in users get their toggle; no count is fetched or shown.
void loadSupabase()
  .then(async (supabase) => {
    const [settings, session] = await Promise.all([
      supabase.from(TABLES.siteSettings).select("key,value")
        .in("key", [SITE_SETTING_KEYS.clubsShareEnabled,
                    SITE_SETTING_KEYS.clubsInterestEnabled,
                    SITE_SETTING_KEYS.clubsAnnouncementsEnabled]),
      supabase.auth.getSession(),
    ]);
    for (const row of settings.data || []) {
      if (row.value !== "false") continue;
      if (row.key === SITE_SETTING_KEYS.clubsShareEnabled) shareEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsInterestEnabled) interestEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsAnnouncementsEnabled) announcementsEnabled = false;
    }
    interestUserId = session.data?.session?.user?.id || null;
    if (interestEnabled && interestUserId) {
      await refreshInterest(supabase);
    }
    if (announcementsEnabled && interestUserId) {
      await refreshAnnouncements(supabase);
    }
    render(activeCategory);
    // Live audit (v400): own interest state refreshes when the tab
    // returns, so a change on another device shows without reload.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && interestUserId) {
        if (interestEnabled) void refreshInterest(supabase);
        if (announcementsEnabled) void refreshAnnouncements(supabase);
      }
    });
  })
  .catch(() => {});
