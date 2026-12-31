import { supabase } from "./supabase.js";
import { watchTables } from "./live-updates.js";
import { TABLES, BUCKETS, CHANNELS, SITE_SETTING_KEYS, LIMITS, RPCS, LOST_FOUND } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261231-fix996";

const form = document.querySelector("#lostFoundForm");
const status = document.querySelector("#lfFormStatus");
const listings = document.querySelector("#lostFoundListings");
const reportToggle = document.querySelector("#toggleReportForm");
const reportPanel = document.querySelector("#lfReportPanel");
let activeFilter = "all";
let approvedItems = [];
const SHARE = LOST_FOUND.share;
let shareEnabled = true;
const WATCH = LOST_FOUND.watch;
let watchEnabled = true;
let watchUserId = null;
let myWatches = []; // own rows: {id,item_id,item_title,resolved_at}
const watchingIds = () => new Set(myWatches.filter((w) => !w.resolved_at && w.item_id).map((w) => w.item_id));
const sharedItemId = new URLSearchParams(window.location.search).get(SHARE.queryParam);
let sharedItemShown = false;
// Pure link builder (unit-tested by extraction): origin + central path
// + encoded listing id, so a shared link opens this exact listing.
function buildLostFoundShareUrl(item, origin) {
  return `${origin}${SHARE.path}?${SHARE.queryParam}=${encodeURIComponent(item.id)}`;
}
function shareCopy(template, item) {
  return template
    .replace("{type}", SHARE.typeLabels[item.item_type] || SHARE.typeLabels.lost)
    .replace("{title}", item.title)
    .replace("{description}", item.description || "");
}
const escapeHtml = (value) => String(value ?? "").replace(/[&<>\'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

function renderListings() {
  const items = activeFilter === "all" ? approvedItems : approvedItems.filter((item) => item.item_type === activeFilter);
  if (!items.length) {
    listings.innerHTML = `<p class="lf-empty">${approvedItems.length ? "No listings in this category." : "No approved listings yet. Be the first to post."}<button type="button" class="primary-button btn-primary" data-lf-report>Report an item</button></p>`;
    listings.querySelector("[data-lf-report]")?.addEventListener("click", () => document.getElementById("toggleReportForm")?.click());
    return;
  }
  listings.innerHTML = items.map((item) => `<article class="lf-item-card${item.id === sharedItemId ? " is-shared-target" : ""}" data-lf-id="${escapeHtml(item.id)}"><div class="lf-item-photo">${item.photo_url ? `<img src="${escapeHtml(item.photo_url)}" alt="Photo of ${escapeHtml(item.title)}" loading="lazy">` : `<span aria-hidden="true">${item.item_type === "lost" ? "?" : "&#10003;"}</span>`}</div><div class="lf-item-content"><span class="lf-item-badge" data-type="${item.item_type}">${SHARE.typeLabels[item.item_type] || SHARE.typeLabels.lost}</span><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><div class="lf-contact"><small>CONTACT</small>${/^\S+@\S+\.\S+$/.test(item.contact) ? `<a href="mailto:${escapeHtml(item.contact)}">${escapeHtml(item.contact)}</a>` : `<span>${escapeHtml(item.contact)}</span>`}</div><time datetime="${escapeHtml(item.created_at)}">Posted ${new Date(item.created_at).toLocaleDateString()}</time>${shareEnabled ? `<button type="button" class="lf-share" data-lf-share="${escapeHtml(item.id)}">${SHARE.buttonLabel}</button>` : ""}${watchEnabled && watchUserId ? `<button type="button" class="lf-watch" data-lf-watch="${escapeHtml(item.id)}" aria-pressed="${watchingIds().has(item.id)}" title="${escapeHtml(WATCH.hint)}">${watchingIds().has(item.id) ? WATCH.watchingLabel : WATCH.buttonLabel}</button>` : ""}</div></article>`).join("");
  if (sharedItemId && !sharedItemShown) {
    const target = listings.querySelector(`[data-lf-id="${CSS.escape(sharedItemId)}"]`);
    if (target) {
      sharedItemShown = true;
      target.scrollIntoView({ block: "center" });
    }
  }
}

function renderWatchNotices() {
  let box = document.querySelector("#lfWatchNotices");
  const resolved = myWatches.filter((w) => w.resolved_at);
  if (!resolved.length) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("div");
    box.id = "lfWatchNotices";
    box.className = "lf-watch-notices";
    box.setAttribute("aria-live", "polite");
    listings.before(box);
  }
  box.innerHTML = resolved.map((w) => `<p class="lf-watch-notice"><strong>${escapeHtml(WATCH.resolvedTitle)}:</strong> ${escapeHtml(WATCH.resolvedText.replace("{title}", w.item_title))}<button type="button" class="lf-watch-dismiss" data-lf-watch-dismiss="${escapeHtml(w.id)}">${WATCH.dismissLabel}</button></p>`).join("");
}

async function loadWatches() {
  if (!watchUserId) return;
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundWatches).select("id,item_id,item_title,resolved_at").eq("user_id", watchUserId).order("created_at", { ascending: false }).range(from, to));
  if (error) return;
  myWatches = data ?? [];
  renderWatchNotices();
  renderListings();
}

async function loadListings() {
  listings.innerHTML = '<div class=\"skeleton-grid\" aria-hidden=\"true\"><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div><div class=\"skeleton-card\" aria-hidden=\"true\"><span class=\"skeleton-bar skeleton-photo\"></span><span class=\"skeleton-bar skeleton-line\"></span><span class=\"skeleton-bar skeleton-line skeleton-line-short\"></span></div></div>';
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundItems).select("id,item_type,title,description,contact,photo_url,created_at").eq("status", "approved").order("created_at", { ascending: false }).range(from, to));
  if (error) {
    listings.innerHTML = "<p class=\"lf-empty\">Listings are temporarily unavailable. Please try again later.</p>";
    console.error("Lost and found listings could not be loaded:", error.message);
    return;
  }
  approvedItems = data ?? [];
  renderListings();
}

reportToggle.addEventListener("click", () => {
  const isOpen = reportToggle.getAttribute("aria-expanded") === "true";
  reportToggle.setAttribute("aria-expanded", String(!isOpen));
  reportToggle.textContent = isOpen ? "Report an item" : "Close form";
  reportPanel.hidden = isOpen;
  if (!isOpen) reportPanel.querySelector("input[name=title]").focus();
});

document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
  activeFilter = button.dataset.filter;
  document.querySelectorAll("[data-filter]").forEach((filter) => filter.setAttribute("aria-pressed", String(filter === button)));
  renderListings();
}));

document.addEventListener("click", async (event) => {
  const dismiss = event.target.closest("[data-lf-watch-dismiss]");
  if (!dismiss) return;
  dismiss.disabled = true;
  const { error } = await supabase.from(TABLES.lostFoundWatches).delete().eq("id", dismiss.dataset.lfWatchDismiss);
  if (!error) { myWatches = myWatches.filter((w) => w.id !== dismiss.dataset.lfWatchDismiss); renderWatchNotices(); }
  else dismiss.disabled = false;
});

listings.addEventListener("click", async (event) => {
  const watchButton = event.target.closest("[data-lf-watch]");
  if (watchButton && watchEnabled && watchUserId) {
    const item = approvedItems.find((entry) => entry.id === watchButton.dataset.lfWatch);
    if (!item) return;
    watchButton.disabled = true;
    const existing = myWatches.find((w) => w.item_id === item.id && !w.resolved_at);
    const { data, error } = existing
      ? await supabase.from(TABLES.lostFoundWatches).delete().eq("id", existing.id).select("id")
      : await supabase.from(TABLES.lostFoundWatches).insert({ item_id: item.id, user_id: watchUserId, item_title: item.title, item_type: item.item_type }).select("id,item_id,item_title,resolved_at").single();
    if (error) {
      watchButton.textContent = WATCH.failedLabel;
      setTimeout(() => renderListings(), WATCH.feedbackMs);
      return;
    }
    myWatches = existing ? myWatches.filter((w) => w.id !== existing.id) : [data, ...myWatches];
    renderListings();
    return;
  }
  const button = event.target.closest("[data-lf-share]");
  if (!button || !shareEnabled) return;
  const item = approvedItems.find((entry) => entry.id === button.dataset.lfShare);
  if (!item) return;
  const url = buildLostFoundShareUrl(item, window.location.origin);
  const showFeedback = (label) => {
    button.textContent = label;
    setTimeout(() => { button.textContent = SHARE.buttonLabel; }, SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void Promise.resolve(supabase.rpc(RPCS.recordLostFoundShare)).catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({
        title: shareCopy(SHARE.shareTitle, item),
        text: shareCopy(SHARE.shareText, item),
        url,
      });
      showFeedback(SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(`${shareCopy(SHARE.shareText, item)}\n\n${url}`);
      showFeedback(SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(SHARE.failedLabel);
  }
});

const photoInput = form.querySelector('input[name="photo"]');
let photoPreviewUrl = "";
photoInput?.addEventListener("change", () => {
  const photo = photoInput.files?.[0];
  let preview = form.querySelector(".lf-photo-preview");
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = "";
  if (!photo) { preview?.remove(); return; }
  if (!preview) { preview = document.createElement("img"); preview.className = "lf-photo-preview"; preview.alt = "Selected photo preview"; photoInput.after(preview); }
  photoPreviewUrl = URL.createObjectURL(photo);
  preview.src = photoPreviewUrl;
  preview.addEventListener("error", () => { preview.remove(); status.textContent = "That photo could not be previewed. Choose a JPEG, PNG, or WebP photo."; }, { once: true });
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  const values = new FormData(form);
  const photo = values.get("photo");
  status.textContent = "Submitting...";
  submit.disabled = true;
  let photoUrl = null;
  try {
    if (photo?.size) {
      if (!/^image\/(jpeg|png|webp)$/.test(photo.type) || photo.size > LIMITS.lostFoundPhotoMaxBytes) throw new Error("Choose a JPEG, PNG, or WebP photo up to 2 MB.");
      const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[photo.type];
      const path = `${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(BUCKETS.lostFoundPhotos).upload(path, photo, { contentType: photo.type, upsert: false });
      if (uploadError) throw uploadError;
      photoUrl = supabase.storage.from(BUCKETS.lostFoundPhotos).getPublicUrl(path).data.publicUrl;
    }
    const { error } = await supabase.from(TABLES.lostFoundItems).insert({ item_type: values.get("item_type"), title: String(values.get("title")).trim(), description: String(values.get("description")).trim(), contact: String(values.get("contact")).trim(), photo_url: photoUrl });
    if (error) throw error;
    form.reset(); form.querySelector(".lf-photo-preview")?.remove(); if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl); photoPreviewUrl = "";
    status.textContent = "Thanks! Your post is awaiting admin approval and will appear here once approved.";
  } catch (error) {
    status.textContent = error.message?.includes("lost_found_items") || error.message?.includes("lost-found-photos") ? "Lost & Found setup is not complete yet. Please contact the site admin." : (error.message || "Your post could not be submitted. Please try again.");
  } finally {
    submit.disabled = false;
  }
});

void loadListings();
supabase.from(TABLES.siteSettings).select("key, value")
  .in("key", [SITE_SETTING_KEYS.lostFoundSubmissionsEnabled, SITE_SETTING_KEYS.lostFoundShareEnabled, SITE_SETTING_KEYS.lostFoundWatchEnabled])
  .then(({ data, error }) => {
    if (error) return;
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    if (values[SITE_SETTING_KEYS.lostFoundSubmissionsEnabled] === "false") {
      reportToggle?.remove();
      if (status) status.textContent = "Submissions are currently closed by the admin.";
    }
    const nextShareEnabled = values[SITE_SETTING_KEYS.lostFoundShareEnabled] !== "false";
    const nextWatchEnabled = values[SITE_SETTING_KEYS.lostFoundWatchEnabled] !== "false";
    if (nextShareEnabled !== shareEnabled || nextWatchEnabled !== watchEnabled) {
      shareEnabled = nextShareEnabled;
      watchEnabled = nextWatchEnabled;
      if (!watchEnabled) document.querySelector("#lfWatchNotices")?.remove();
      else renderWatchNotices();
      renderListings();
    }
  })
  .catch(() => {});
void watchTables([TABLES.lostFoundItems], loadListings);
// Watch state is per signed-in user; signed-out visitors simply get no
// toggle (no sign-in prompt here). Realtime on own watch rows makes a
// resolution appear on this page while it is open; the same notice is
// shown on return until dismissed. No push notification is sent.
void supabase.auth.getSession().then(({ data }) => {
  watchUserId = data?.session?.user?.id ?? null;
  if (!watchUserId) return;
  void loadWatches();
  supabase.channel(`${CHANNELS.lostFoundWatchLive}:${watchUserId}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.lostFoundWatches, filter: `user_id=eq.${watchUserId}` }, () => void loadWatches())
    .subscribe();
}).catch(() => {});
