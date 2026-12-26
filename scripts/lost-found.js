import { supabase } from "./supabase.js";
import { watchTables } from "./live-updates.js";
import { TABLES, BUCKETS, CHANNELS, SITE_SETTING_KEYS, RPCS, LOST_FOUND } from "./config.js";
import { fetchAllRows, icsEscape, icsFold } from "./helpers.js?v=20261226-groupmealsearchgrouptripstatus726";

const form = document.querySelector("#lostFoundForm");
const status = document.querySelector("#lfFormStatus");
const listings = document.querySelector("#lostFoundListings");
const reportToggle = document.querySelector("#toggleReportForm");
const reportPanel = document.querySelector("#lfReportPanel");
let activeFilter = "all";
let activeCategory = "all";
const FILTERS = LOST_FOUND.filters;
let filtersEnabled = true;
let approvedItems = [];
const SHARE = LOST_FOUND.share;
let shareEnabled = true;
const COPY_LISTING = LOST_FOUND.copyListing ?? {};
let copyListingEnabled = true;
const WATCH = LOST_FOUND.watch;
let watchEnabled = true;
let watchUserId = null;
const CLAIMS = LOST_FOUND.claims;
const TRACKER = CLAIMS.tracker ?? {};
const TRACKER_COPY = TRACKER.copy ?? {};
const HANDOVER = CLAIMS.handover ?? {};
const HANDOVER_CAL = HANDOVER.calendarExport ?? {};
const PHOTOS = LOST_FOUND.photos;
let photosEnabled = true;
const EDIT = LOST_FOUND.edit;
let editEnabled = true;
const MATCHES = LOST_FOUND.matches;
const PARTY = LOST_FOUND.searchParty ?? {};
const COPY_PARTY = PARTY.copy ?? {};
let partyCopyEnabled = true;
let searchPartyEnabled = false;
let partyEl = null;
let partyDraft = { item: "", lastSeen: "" };
let matchesEnabled = true;
let matchViewRecorded = false;
let editingItemId = null;
const editFeedback = {}; // item_id -> plain-text status line
function editOwnerHtml(item) {
  if (!editEnabled || !watchUserId || item.owner_id !== watchUserId) return "";
  if (editingItemId !== item.id) {
    return `<button type="button" class="lf-claim" data-lf-edit="${escapeHtml(item.id)}">${EDIT.buttonLabel}</button>${editFeedback[item.id] ? `<span class="lf-photo-feedback" role="status">${escapeHtml(editFeedback[item.id])}</span>` : ""}`;
  }
  const options = EDIT.typeOptions.map(([value, label]) =>
    `<option value="${value}"${item.item_type === value ? " selected" : ""}>${label}</option>`).join("");
  return `<form class="lf-edit-form" data-lf-edit-form="${escapeHtml(item.id)}"><label>${EDIT.typeLabel}<select name="item_type">${options}</select></label><label>${EDIT.titleLabel}<input name="title" maxlength="${EDIT.maxTitleChars}" required value="${escapeHtml(item.title)}"></label><label>${EDIT.descriptionLabel}<textarea name="description" maxlength="${EDIT.maxDescriptionChars}" rows="4" required>${escapeHtml(item.description)}</textarea></label><label>${EDIT.contactLabel}<input name="contact" maxlength="${EDIT.maxContactChars}" required value="${escapeHtml(item.contact)}"></label><div class="lf-claim-actions"><button type="submit" class="lf-claim-send">${EDIT.saveLabel}</button><button type="button" class="lf-claim-send" data-lf-edit-cancel="1">${EDIT.cancelLabel}</button></div>${editFeedback[item.id] ? `<p class="lf-claim-status" role="status">${escapeHtml(editFeedback[item.id])}</p>` : ""}</form>`;
}
let itemPhotos = {}; // item_id -> [{id,url}] extra photos, in order
const selectedPhoto = {}; // item_id -> gallery index shown
const photoFeedback = {}; // item_id -> plain-text status line
const galleryOf = (item) => {
  const main = item.photo_url ? [{ id: null, url: item.photo_url }] : [];
  return photosEnabled ? [...main, ...(itemPhotos[item.id] ?? [])] : main;
};
function galleryHtml(item) {
  const gallery = galleryOf(item);
  if (!gallery.length) {
    return `<div class="lf-item-photo"><span aria-hidden="true">${item.item_type === "lost" ? "?" : "&#10003;"}</span></div>`;
  }
  const index = Math.min(selectedPhoto[item.id] || 0, gallery.length - 1);
  const thumbs = gallery.length > 1
    ? `<div class="lf-thumbs">${gallery.map((photo, i) =>
        `<button type="button" class="lf-thumb" data-lf-thumb="${escapeHtml(item.id)}:${i}" aria-pressed="${i === index}" aria-label="${escapeHtml(PHOTOS.photoLabel.replace("{n}", i + 1).replace("{title}", item.title))}"><img src="${escapeHtml(photo.url)}" alt="" loading="lazy"></button>`).join("")}</div>`
    : "";
  return `<div class="lf-item-photo"><img src="${escapeHtml(gallery[index].url)}" alt="Photo of ${escapeHtml(item.title)}" loading="lazy"></div>${thumbs}`;
}
function photoOwnerHtml(item) {
  if (!photosEnabled || !watchUserId || item.owner_id !== watchUserId) return "";
  const gallery = galleryOf(item);
  const index = Math.min(selectedPhoto[item.id] || 0, Math.max(gallery.length - 1, 0));
  const selected = gallery[index];
  return `${gallery.length < PHOTOS.maxPhotos ? `<button type="button" class="lf-photo-action" data-lf-add-photos="${escapeHtml(item.id)}">${PHOTOS.addLabel}</button>` : ""}${selected?.id ? `<button type="button" class="lf-photo-action" data-lf-remove-photo="${escapeHtml(item.id)}:${escapeHtml(selected.id)}">${PHOTOS.removeLabel}</button>` : ""}${photoFeedback[item.id] ? `<span class="lf-photo-feedback" role="status">${escapeHtml(photoFeedback[item.id])}</span>` : ""}`;
}
async function uploadPhotoFiles(files) {
  const urls = [];
  for (const photo of files) {
    if (!PHOTOS.mimeTypes.includes(photo.type) || photo.size > PHOTOS.maxBytes) {
      throw new Error(PHOTOS.tooLargeLabel);
    }
    const path = `${crypto.randomUUID()}.${PHOTOS.extensions[photo.type]}`;
    const { error } = await supabase.storage
      .from(BUCKETS.lostFoundPhotos).upload(path, photo,
        { contentType: photo.type, upsert: false });
    if (error) throw error;
    urls.push(supabase.storage.from(BUCKETS.lostFoundPhotos)
      .getPublicUrl(path).data.publicUrl);
  }
  return urls;
}
let claimsEnabled = true;
let myClaims = []; // rows from lost_found_claims where I am a party
let claimMessages = {}; // claim_id -> [messages]
let claimUsernames = {}; // user_id -> username
let claimDraftItem = null; // listing being claimed (composer open)
let claimStatus = "";
let trackerEnabled = true;
let trackerFilter = "all";
let trackerViewRecorded = false;
let trackerCopyEnabled = true;
let trackerCopyText = "";
let handoverEnabled = true;
let handoverCalendarEnabled = true;
let claimHandovers = {}; // claim_id -> handover row (parties only)
let handoversLoaded = false;
let handoversFailed = false;
let myWatches = []; // own rows: {id,item_id,item_title,resolved_at}
const watchingIds = () => new Set(myWatches.filter((w) => !w.resolved_at && w.item_id).map((w) => w.item_id));
const sharedItemId = new URLSearchParams(window.location.search).get(SHARE.queryParam);
let sharedItemShown = false;
// Pure link builder (unit-tested by extraction): origin + central path
// + encoded listing id, so a shared link opens this exact listing.
function buildLostFoundShareUrl(item, origin) {
  return `${origin}${SHARE.path}?${SHARE.queryParam}=${encodeURIComponent(item.id)}`;
}
// Pure listing-text builder (unit-tested by extraction):
// type/title/description/contact from the central template.
function buildListingCopyText(item) {
  return (COPY_LISTING.text ?? "")
    .replace("{type}", SHARE.typeLabels[item.item_type] || SHARE.typeLabels.lost)
    .replace("{title}", item.title)
    .replace("{description}", item.description)
    .replace("{contact}", item.contact);
}
function shareCopy(template, item) {
  return template
    .replace("{type}", SHARE.typeLabels[item.item_type] || SHARE.typeLabels.lost)
    .replace("{title}", item.title)
    .replace("{description}", item.description || "");
}
const escapeHtml = (value) => String(value ?? "").replace(/[&<>\'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

// Pure classifier (unit-tested by extraction): first central keyword
// match in the listing's own words wins, otherwise Other.
function categoryOf(item) {
  const text = `${item.title || ""} ${item.description || ""}`.toLowerCase();
  return FILTERS.categories.find((category) =>
    category.keywords.some((keyword) => text.includes(keyword)))
    || FILTERS.categories[FILTERS.categories.length - 1];
}
function recordFilterUse() {
  // Count only (never which filter); fire-and-forget on a real change.
  void Promise.resolve(supabase.rpc(RPCS.recordLostFoundFilter)).catch(() => {});
}
function renderFilterBar() {
  const statusRow = document.querySelector(".lf-filters");
  let bar = document.querySelector("#lfCategoryFilters");
  if (!filtersEnabled) {
    bar?.remove();
    if (statusRow) statusRow.hidden = true;
    activeFilter = "all"; activeCategory = "all";
    document.querySelectorAll("[data-filter]").forEach((filter) =>
      filter.setAttribute("aria-pressed", String(filter.dataset.filter === "all")));
    return;
  }
  if (statusRow) statusRow.hidden = false;
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "lfCategoryFilters";
    bar.className = "lf-category-filters";
    listings.before(bar);
  }
  bar.replaceChildren();
  [{ id: "all", label: FILTERS.allLabel }, ...FILTERS.categories]
    .forEach((category) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = category.label;
      button.setAttribute("aria-pressed", String(activeCategory === category.id));
      button.addEventListener("click", () => {
        if (activeCategory === category.id) return;
        activeCategory = category.id;
        recordFilterUse();
        renderFilterBar();
        renderListings();
      });
      bar.append(button);
    });
}

function renderListings() {
  const items = approvedItems.filter((item) =>
    (activeFilter === "all" || item.item_type === activeFilter)
    && (activeCategory === "all" || categoryOf(item).id === activeCategory));
  if (!items.length) {
    listings.innerHTML = `<p class="lf-empty">${approvedItems.length ? FILTERS.emptyLabel : "No approved listings yet. Be the first to post."}</p>`;
    renderMatches();
    return;
  }
  listings.innerHTML = items.map((item) => `<article class="lf-item-card${item.id === sharedItemId ? " is-shared-target" : ""}" data-lf-id="${escapeHtml(item.id)}">${galleryHtml(item)}<div class="lf-item-content"><span class="lf-item-badge" data-type="${item.item_type}">${SHARE.typeLabels[item.item_type] || SHARE.typeLabels.lost}</span><span class="lf-item-category">${escapeHtml(categoryOf(item).label)}</span><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><div class="lf-contact"><small>CONTACT</small>${/^\S+@\S+\.\S+$/.test(item.contact) ? `<a href="mailto:${escapeHtml(item.contact)}">${escapeHtml(item.contact)}</a>` : `<span>${escapeHtml(item.contact)}</span>`}</div><time datetime="${escapeHtml(item.created_at)}">Posted ${new Date(item.created_at).toLocaleDateString()}</time>${shareEnabled ? `<button type="button" class="lf-share" data-lf-share="${escapeHtml(item.id)}">${SHARE.buttonLabel}</button>` : ""}${copyListingEnabled ? `<button type="button" class="lf-share" data-lf-copy="${escapeHtml(item.id)}">${COPY_LISTING.buttonLabel}</button>` : ""}${claimsEnabled && watchUserId && item.owner_id && item.owner_id !== watchUserId ? `<button type="button" class="lf-claim" data-lf-claim="${escapeHtml(item.id)}">${CLAIMS.buttonLabel}</button>` : claimsEnabled && watchUserId && item.owner_id === watchUserId ? `<span class="lf-own">${CLAIMS.ownLabel}</span><button type="button" class="lf-claim" data-lf-view-claims="1">${CLAIMS.viewLabel}</button>` : ""}${photoOwnerHtml(item)}${editOwnerHtml(item)}${searchPartyEnabled && watchUserId && item.item_type === "lost" && item.owner_id === watchUserId ? `<button type="button" class="lf-claim" data-lf-party="${escapeHtml(item.title)}">${PARTY.startLabel}</button>` : ""}${watchEnabled && watchUserId ? `<button type="button" class="lf-watch" data-lf-watch="${escapeHtml(item.id)}" aria-pressed="${watchingIds().has(item.id)}" title="${escapeHtml(WATCH.hint)}">${watchingIds().has(item.id) ? WATCH.watchingLabel : WATCH.buttonLabel}</button>` : ""}</div></article>`).join("");
  renderMatches();
  if (sharedItemId && !sharedItemShown) {
    const target = listings.querySelector(`[data-lf-id="${CSS.escape(sharedItemId)}"]`);
    if (target) {
      sharedItemShown = true;
      target.scrollIntoView({ block: "center" });
    }
  }
}

// Pure scorer (unit-tested by extraction): category, shared words
// (title words weigh more) and shared place words, all central.
function matchWords(item) {
  const stop = new Set(MATCHES.stopWords);
  const words = (text) => new Set(String(text || "").toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= MATCHES.minWordChars && !stop.has(word)));
  return { title: words(item.title),
    all: words(`${item.title || ""} ${item.description || ""}`) };
}
function matchScore(lost, found) {
  const lostWords = matchWords(lost);
  const foundWords = matchWords(found);
  const shared = [...lostWords.all].filter((word) => foundWords.all.has(word));
  const sharedTitle = shared.filter((word) =>
    lostWords.title.has(word) && foundWords.title.has(word));
  const places = MATCHES.placeWords.filter((place) =>
    lostWords.all.has(place) && foundWords.all.has(place));
  const category = categoryOf(lost);
  const sameCategory = category.id !== "other"
    && category.id === categoryOf(found).id;
  const score = (sameCategory ? MATCHES.weights.category : 0)
    + sharedTitle.length * MATCHES.weights.titleWord
    + (shared.length - sharedTitle.length) * MATCHES.weights.word
    + places.length * MATCHES.weights.place;
  const reasons = [];
  if (sameCategory) reasons.push(
    MATCHES.reasonCategory.replace("{category}", category.label));
  const plainShared = shared.filter((word) => !places.includes(word));
  if (plainShared.length) reasons.push(
    MATCHES.reasonWords.replace("{words}", plainShared.join(", ")));
  if (places.length) reasons.push(
    MATCHES.reasonPlaces.replace("{places}", places.join(", ")));
  return { score, reasons };
}
function recordMatch(kind) {
  // Count only (never which listing); fire-and-forget.
  void Promise.resolve(supabase.rpc(RPCS.recordLostFoundMatch,
    { p_kind: kind })).catch(() => {});
}
function renderMatches() {
  let box = document.querySelector("#lfMatches");
  const mine = matchesEnabled && watchUserId
    ? approvedItems.filter((item) =>
        item.item_type === "lost" && item.owner_id === watchUserId)
    : [];
  const groups = mine.map((lost) => ({
    lost,
    found: approvedItems
      .filter((item) => item.item_type === "found"
        && item.owner_id !== watchUserId)
      .map((item) => ({ item, ...matchScore(lost, item) }))
      .filter((match) => match.score >= MATCHES.minScore)
      .sort((a, b) => b.score - a.score
        || String(b.item.created_at).localeCompare(String(a.item.created_at))),
  })).filter((group) => group.found.length);
  if (!groups.length) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "lfMatches";
    box.className = "lf-claims";
    listings.before(box);
  }
  box.innerHTML = `<h2>${MATCHES.panelTitle}</h2><p class="lf-claim-hint">${MATCHES.panelHint}</p>${groups.map((group) => `<div class="lf-claim-thread"><h3>${escapeHtml(MATCHES.forLabel.replace("{title}", group.lost.title))}</h3>${group.found.map((match) => `<p class="lf-claim-msg"><strong>${escapeHtml(match.item.title)}</strong> \u00b7 ${escapeHtml(match.reasons.join(MATCHES.reasonJoin))}<span class="lf-claim-actions"><button type="button" class="lf-claim-send" data-lf-match-view="${escapeHtml(match.item.id)}">${MATCHES.viewLabel}</button>${claimsEnabled && match.item.owner_id ? `<button type="button" class="lf-claim-send" data-lf-match-claim="${escapeHtml(match.item.id)}">${CLAIMS.buttonLabel}</button>` : ""}</span></p>`).join("")}</div>`).join("")}`;
  if (!matchViewRecorded) {
    matchViewRecorded = true;
    recordMatch("view");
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


// Pure tracker builder (unit-tested by extraction): own claims
// only (caller passes rows where I am a party), needs-you first
// then most recently updated. Needs you = still open/accepted
// and the other person spoke last, or it is on your listing
// (accept/close, then handover/resolve, are yours to do).
function buildClaimTracker(claims, messages, me) {
  const rows = (claims ?? []).map((claim) => {
    const msgs = messages?.[claim.id] ?? [];
    const last = msgs[msgs.length - 1] ?? null;
    const isOwner = claim.owner_id === me;
    const active = claim.status === "open" || claim.status === "accepted";
    const needsYou = active && (isOwner
      || (last && last.sender_id !== me));
    const next = !active
      ? (claim.status === "resolved" ? TRACKER.nextResolved
        : TRACKER.nextClosed)
      : last && last.sender_id !== me ? TRACKER.nextReply
      : isOwner && claim.status === "open" ? TRACKER.nextOwnerOpen
      : isOwner ? TRACKER.nextOwnerAccepted
      : claim.status === "open" ? TRACKER.nextClaimantOpen
      : TRACKER.nextClaimantAccepted;
    return { claim, isOwner, active, needsYou, next,
      messageCount: msgs.length,
      lastFromMe: last ? last.sender_id === me : null };
  }).sort((a, b) => Number(b.needsYou) - Number(a.needsYou)
    || Date.parse(b.claim.updated_at ?? 0)
      - Date.parse(a.claim.updated_at ?? 0));
  return { rows,
    total: rows.length,
    needs: rows.filter((r) => r.needsYou).length,
    open: rows.filter((r) => r.active).length,
    done: rows.filter((r) => !r.active).length };
}
// Pure copy text (unit-tested by extraction): heading, summary,
// then each visible row as title / line / meta / next.
function buildTrackerCopyText(heading, summary, rows) {
  return [heading, summary, ...(rows ?? []).flatMap((row) =>
    ["", row.title, row.line, row.meta, row.next])]
    .filter((line) => line != null && line !== undefined).join("\n");
}
function renderClaimTracker() {
  let box = document.querySelector("#lfClaimTracker");
  const show = trackerEnabled && claimsEnabled && watchUserId;
  if (!show) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "lfClaimTracker";
    box.className = "lf-claims";
    listings.before(box);
  }
  const tracker = buildClaimTracker(myClaims, claimMessages, watchUserId);
  const visible = tracker.rows.filter((row) =>
    trackerFilter === "all" ? true
    : trackerFilter === "needs" ? row.needsYou
    : trackerFilter === "open" ? row.active : !row.active);
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const filters = (TRACKER.filters ?? []).map(([id, label]) =>
    `<button type="button" class="lf-claim-send" data-lf-tracker-filter="${escapeHtml(id)}" aria-pressed="${trackerFilter === id}">${escapeHtml(label)}</button>`).join("");
  const rowData = visible.map((row) => {
    const claim = row.claim;
    const otherId = row.isOwner ? claim.claimant_id : claim.owner_id;
    const other = claimUsernames[otherId] || "user";
    const lastFrom = row.lastFromMe === null ? TRACKER.lastNone
      : row.lastFromMe ? TRACKER.lastYou
      : fill(TRACKER.lastThem, { username: other });
    return { row, claim,
      title: claim.item_title,
      line: fill(TRACKER.rowLine, { role: row.isOwner ? TRACKER.roleOwner : TRACKER.roleClaimant, username: other, status: CLAIMS.statusLabels[claim.status] || claim.status }),
      meta: fill(TRACKER.metaLine, { messages: row.messageCount, lastFrom, date: new Date(claim.updated_at).toLocaleDateString() }),
      next: row.next ?? "" };
  });
  trackerCopyText = buildTrackerCopyText(TRACKER_COPY.heading,
    fill(TRACKER.summaryLine, tracker), rowData);
  const rows = rowData.map(({ row, claim, line, meta, next }) =>
    `<div class="lf-claim-thread" data-lf-claim-thread="${escapeHtml(claim.id)}"><h3>${escapeHtml(claim.item_title)}${row.needsYou ? ` <small>${escapeHtml(TRACKER.needsMark)}</small>` : ""}</h3><p class="lf-claim-msg">${escapeHtml(line)}</p><p class="lf-claim-msg">${escapeHtml(meta)}</p><p class="lf-claim-msg">${escapeHtml(next)}</p><div class="lf-claim-actions"><button type="button" class="lf-claim-send" data-lf-tracker-jump="${escapeHtml(claim.id)}">${escapeHtml(TRACKER.jumpLabel)}</button></div></div>`).join("");
  const copyBtn = trackerCopyEnabled && visible.length
    ? `<button type="button" class="lf-claim-send" data-lf-tracker-copy="1">${escapeHtml(fill(TRACKER_COPY.label, { count: visible.length }))}</button>` : "";
  box.innerHTML = `<h2>${escapeHtml(TRACKER.panelTitle)}</h2><p class="lf-claim-hint">${escapeHtml(TRACKER.panelHint)}</p>${tracker.total ? `<p class="lf-claim-hint">${escapeHtml(fill(TRACKER.summaryLine, tracker))}</p><div class="lf-claim-actions">${filters}${copyBtn}</div>${rows || `<p>${escapeHtml(TRACKER.filterEmptyLabel)}</p>`}` : `<p>${escapeHtml(TRACKER.emptyLabel)}</p>`}`;
}

// Pure handover actions (unit-tested by extraction): which
// buttons a party gets for each handover state. Owner marks
// handed over, claimant confirms/disputes, the other party
// accepts or counter-proposes a proposal.
function handoverActions(claim, handover, me, enabled) {
  if (!claim || (me !== claim.owner_id && me !== claim.claimant_id))
    return [];
  const isOwner = me === claim.owner_id;
  const state = handover?.status ?? "none";
  if (state === "confirmed") return [];
  if (!enabled)
    return state === "handed_over" && !isOwner ? ["confirm"]
      : ["proposed", "agreed"].includes(state) ? ["cancel"] : [];
  if (claim.status !== "accepted") return [];
  if (["none", "cancelled", "disputed"].includes(state))
    return state === "disputed" && !isOwner
      ? ["propose", "confirm"] : ["propose"];
  if (state === "proposed")
    return handover.proposed_by === me ? ["cancel"]
      : ["accept", "counter", "cancel"];
  if (state === "agreed")
    return isOwner ? ["handed_over", "cancel"] : ["cancel"];
  if (state === "handed_over")
    return isOwner ? [] : ["confirm", "dispute"];
  return [];
}
// Pure handover calendar helpers (unit-tested by extraction):
// only an agreed handover with a future time can be added,
// and the .ics carries no reminder alarm.
function canExportHandover(handover, now) {
  if (!handover || handover.status !== "agreed"
      || !handover.meet_at) return false;
  const when = new Date(handover.meet_at).getTime();
  return !Number.isNaN(when) && when > now;
}
function handoverIcsDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}
function buildHandoverIcs(claim, handover, other, cfg) {
  const start = new Date(handover.meet_at);
  const end = new Date(start.getTime()
    + (cfg.durationMinutes ?? 30) * 60000);
  const fillText = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [
    "BEGIN:VCALENDAR",
    `PRODID:${cfg.prodId}`,
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(cfg.calendarName)}`,
    "BEGIN:VEVENT",
    `UID:handover-${handover.id}@${cfg.uidDomain}`,
    `DTSTAMP:${handoverIcsDateTime(new Date())}`,
    `DTSTART:${handoverIcsDateTime(start)}`,
    `DTEND:${handoverIcsDateTime(end)}`,
    `SUMMARY:${icsEscape(fillText(cfg.eventTitle,
      { title: claim.item_title ?? "" }))}`,
    `DESCRIPTION:${icsEscape(fillText(cfg.eventDescription, {
      username: other ?? "", place: handover.place ?? "" }))}`,
    `LOCATION:${icsEscape(handover.place ?? "")}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map((line) => icsFold(line)).join("\r\n") + "\r\n";
}
function handoverHtml(claim, other) {
  const handover = claimHandovers[claim.id] ?? null;
  if (!handoverEnabled && !handover) return "";
  if (claim.status !== "accepted" && !handover) return "";
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const nameOf = (id) => id === watchUserId
    ? (CLAIMS.youLabel ?? "You")
    : (claimUsernames[id] || other || "user");
  const when = handover?.meet_at
    ? new Date(handover.meet_at).toLocaleString() : "";
  const lines = {
    proposed: fill(HANDOVER.proposedLine,
      { username: nameOf(handover?.proposed_by),
        place: handover?.place ?? "", when }),
    agreed: fill(HANDOVER.agreedLine,
      { place: handover?.place ?? "", when }),
    handed_over: fill(HANDOVER.handedOverLine,
      { username: nameOf(claim.owner_id),
        claimant: nameOf(claim.claimant_id) }),
    confirmed: HANDOVER.confirmedLine ?? "",
    cancelled: fill(HANDOVER.cancelledLine,
      { username: nameOf(handover?.cancelled_by),
        reason: handover?.cancel_reason ?? "" }),
    disputed: fill(HANDOVER.disputedLine,
      { username: nameOf(claim.claimant_id),
        note: handover?.dispute_note ?? "" }),
  };
  const actions = handoverActions(claim, handover, watchUserId,
    handoverEnabled);
  const labels = { propose: HANDOVER.proposeLabel,
    accept: HANDOVER.acceptLabel, counter: HANDOVER.counterLabel,
    handed_over: HANDOVER.handedOverLabel,
    confirm: HANDOVER.confirmLabel, cancel: HANDOVER.cancelLabel,
    dispute: HANDOVER.disputeLabel };
  const calendarBtn = handoverEnabled && handoverCalendarEnabled
    && canExportHandover(handover, Date.now())
    ? `<button type="button" class="lf-claim-send" data-lf-handover-calendar="${escapeHtml(claim.id)}">${escapeHtml(HANDOVER_CAL.label ?? "")}</button>` : "";
  const needsPlan = actions.some((a) => a === "propose" || a === "counter");
  const needsNote = actions.some((a) => a === "cancel" || a === "dispute");
  const status = !handoversLoaded && !handover
    ? (HANDOVER.loading ?? "")
    : handoversFailed && !handover ? (HANDOVER.failedLoad ?? "")
    : handover ? (lines[handover.status] ?? "")
    : (HANDOVER.noneLabel ?? "");
  return `<div class="lf-handover"><p class="lf-claim-msg"><strong>${escapeHtml(HANDOVER.title ?? "")}</strong> \u00b7 ${escapeHtml(fill(HANDOVER.hint, { username: other }))}</p>${status ? `<p class="lf-claim-msg" role="status">${escapeHtml(status)}</p>` : ""}${needsPlan ? `<label>${escapeHtml(HANDOVER.placeLabel ?? "")}<input class="lf-claim-input" type="text" maxlength="${HANDOVER.maxPlaceChars ?? 120}" placeholder="${escapeHtml(HANDOVER.placePlaceholder ?? "")}" data-lf-handover-field="place" data-claim="${escapeHtml(claim.id)}"></label><label>${escapeHtml(HANDOVER.whenLabel ?? "")}<input class="lf-claim-input" type="datetime-local" data-lf-handover-field="when" data-claim="${escapeHtml(claim.id)}"></label>` : ""}${needsNote ? `<label>${escapeHtml(HANDOVER.noteLabel ?? "")}<input class="lf-claim-input" type="text" maxlength="${HANDOVER.maxNoteChars ?? 200}" placeholder="${escapeHtml(HANDOVER.notePlaceholder ?? "")}" data-lf-handover-field="note" data-claim="${escapeHtml(claim.id)}"></label>` : ""}${actions.length || calendarBtn ? `<div class="lf-claim-actions">${actions.map((action) => `<button type="button" class="lf-claim-send" data-lf-handover-action="${action}" data-claim="${escapeHtml(claim.id)}">${escapeHtml(labels[action] ?? action)}</button>`).join("")}${calendarBtn}</div>` : ""}</div>`;
}

function renderClaims() {
  renderClaimTracker();
  let box = document.querySelector("#lfClaims");
  const show = claimsEnabled && watchUserId && (myClaims.length || claimDraftItem);
  if (!show) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "lfClaims";
    box.className = "lf-claims";
    listings.before(box);
  }
  const draft = claimDraftItem ? `<div class="lf-claim-thread"><h3>${escapeHtml(CLAIMS.startTitle.replace("{title}", claimDraftItem.title))}</h3><textarea class="lf-claim-input" data-lf-claim-draft rows="3" maxlength="${CLAIMS.maxMessageChars}" placeholder="${escapeHtml(CLAIMS.placeholder)}"></textarea><div class="lf-claim-actions"><button type="button" class="lf-claim-send" data-lf-claim-start="${escapeHtml(claimDraftItem.id)}">${CLAIMS.sendLabel}</button><button type="button" class="lf-claim-send" data-lf-claim-cancel="1">${CLAIMS.cancelLabel}</button></div></div>` : "";
  const threads = myClaims.map((claim) => {
    const otherId = claim.owner_id === watchUserId ? claim.claimant_id : claim.owner_id;
    const other = claimUsernames[otherId] || "user";
    const open = claim.status === "open" || claim.status === "accepted";
    const msgs = (claimMessages[claim.id] ?? []).map((m) => `<p class="lf-claim-msg${m.sender_id === watchUserId ? " is-mine" : ""}"><strong>${m.sender_id === watchUserId ? CLAIMS.youLabel : "@" + escapeHtml(other)}</strong> ${escapeHtml(m.body)}</p>`).join("");
    const ownerActions = claim.owner_id === watchUserId && open
      ? `${claim.status === "open" ? `<button type="button" class="lf-claim-send" data-lf-claim-action="accept" data-claim="${escapeHtml(claim.id)}">${CLAIMS.acceptLabel}</button>` : ""}<button type="button" class="lf-claim-send" data-lf-claim-action="resolve" data-claim="${escapeHtml(claim.id)}">${CLAIMS.resolveLabel}</button><button type="button" class="lf-claim-send" data-lf-claim-action="close" data-claim="${escapeHtml(claim.id)}">${CLAIMS.closeLabel}</button>`
      : claim.claimant_id === watchUserId && open
        ? `<button type="button" class="lf-claim-send" data-lf-claim-action="close" data-claim="${escapeHtml(claim.id)}">${CLAIMS.withdrawLabel}</button>` : "";
    return `<div class="lf-claim-thread" data-lf-claim-thread="${escapeHtml(claim.id)}"><h3>${escapeHtml(claim.item_title)} <small>${escapeHtml(CLAIMS.withLabel.replace("{username}", other))} \u00b7 ${escapeHtml(CLAIMS.statusLabels[claim.status] || claim.status)}</small></h3><div class="lf-claim-msgs">${msgs}</div>${handoverHtml(claim, other)}${open ? `<textarea class="lf-claim-input" data-lf-claim-reply="${escapeHtml(claim.id)}" rows="2" maxlength="${CLAIMS.maxMessageChars}" placeholder="${escapeHtml(CLAIMS.replyPlaceholder)}"></textarea>` : ""}<div class="lf-claim-actions">${open ? `<button type="button" class="lf-claim-send" data-lf-claim-send="${escapeHtml(claim.id)}">${CLAIMS.sendLabel}</button>` : ""}${ownerActions}</div></div>`;
  }).join("");
  const savedDrafts = {};
  box.querySelectorAll("textarea, input[data-lf-handover-field]").forEach((t) => {
    const key = t.dataset.lfHandoverField
      ? `handover:${t.dataset.claim}:${t.dataset.lfHandoverField}`
      : t.dataset.lfClaimDraft !== undefined ? "draft" : t.dataset.lfClaimReply;
    if (key && t.value) savedDrafts[key] = t.value;
  });
  box.innerHTML = `<h2>${CLAIMS.panelTitle}</h2><p class="lf-claim-hint">${CLAIMS.panelHint}</p>${claimStatus ? `<p class="lf-claim-status" role="status">${escapeHtml(claimStatus)}</p>` : ""}${draft}${threads || (claimDraftItem ? "" : `<p>${CLAIMS.emptyLabel}</p>`)}`;
  box.querySelectorAll("textarea, input[data-lf-handover-field]").forEach((t) => {
    const key = t.dataset.lfHandoverField
      ? `handover:${t.dataset.claim}:${t.dataset.lfHandoverField}`
      : t.dataset.lfClaimDraft !== undefined ? "draft" : t.dataset.lfClaimReply;
    if (key && savedDrafts[key]) t.value = savedDrafts[key];
  });
}

async function loadClaims() {
  if (!watchUserId || !claimsEnabled) { renderClaims(); return; }
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundClaims)
    .select("id,item_id,item_title,owner_id,claimant_id,status,created_at,updated_at")
    .or(`owner_id.eq.${watchUserId},claimant_id.eq.${watchUserId}`)
    .order("updated_at", { ascending: false }).range(from, to));
  if (error) return;
  myClaims = data ?? [];
  if (myClaims.length) {
    const ids = myClaims.map((c) => c.id);
    const [msgs, profiles, handovers] = await Promise.all([
      fetchAllRows((from, to) => supabase.from(TABLES.lostFoundClaimMessages)
        .select("id,claim_id,sender_id,body,created_at").in("claim_id", ids)
        .order("created_at", { ascending: true }).range(from, to)),
      supabase.from(TABLES.userProfiles).select("id,username")
        .in("id", [...new Set(myClaims.flatMap((c) => [c.owner_id, c.claimant_id]))]),
      fetchAllRows((from, to) => supabase.from(TABLES.lostFoundHandovers)
        .select("id,claim_id,status,place,meet_at,proposed_by,cancel_reason,cancelled_by,dispute_note,handed_over_at,confirmed_at,updated_at")
        .in("claim_id", ids).range(from, to)),
    ]);
    handoversFailed = Boolean(handovers.error);
    claimHandovers = {};
    (handovers.data ?? []).forEach((h) => { claimHandovers[h.claim_id] = h; });
    claimMessages = {};
    (msgs.data ?? []).forEach((m) => { (claimMessages[m.claim_id] ??= []).push(m); });
    claimUsernames = Object.fromEntries((profiles.data ?? []).map((r) => [r.id, r.username]));
  }
  handoversLoaded = true;
  renderClaims();
  if (trackerEnabled && !trackerViewRecorded) {
    trackerViewRecorded = true;
    void supabase.rpc(RPCS.recordLostFoundClaimTrackerView,
      { p_has_claims: myClaims.length > 0 })
      .then(({ error }) => {
        if (error) console.warn("Claim tracker count failed.", error);
      });
  }
}

async function loadListings() {
  listings.innerHTML = "<p>Loading listings...</p>";
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundItems).select("id,item_type,title,description,contact,photo_url,created_at,owner_id").eq("status", "approved").order("created_at", { ascending: false }).range(from, to));
  if (error) {
    listings.innerHTML = "<p class=\"lf-empty\">Listings are temporarily unavailable. Please try again later.</p>";
    console.error("Lost and found listings could not be loaded:", error.message);
    return;
  }
  approvedItems = data ?? [];
  itemPhotos = {};
  if (photosEnabled && approvedItems.length) {
    const extras = await fetchAllRows((from, to) => supabase
      .from(TABLES.lostFoundItemPhotos).select("id,item_id,photo_url,position")
      .in("item_id", approvedItems.map((item) => item.id))
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }).range(from, to));
    (extras.data ?? []).forEach((row) => {
      (itemPhotos[row.item_id] ??= []).push({ id: row.id, url: row.photo_url });
    });
  }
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
  if (!filtersEnabled || activeFilter === button.dataset.filter) return;
  activeFilter = button.dataset.filter;
  recordFilterUse();
  document.querySelectorAll("[data-filter]").forEach((filter) => filter.setAttribute("aria-pressed", String(filter === button)));
  renderListings();
}));

document.addEventListener("click", async (event) => {
  const trackerFilterBtn = event.target.closest("[data-lf-tracker-filter]");
  if (trackerFilterBtn && trackerEnabled) {
    trackerFilter = trackerFilterBtn.dataset.lfTrackerFilter;
    renderClaimTracker();
    return;
  }
  const trackerCopyBtn = event.target.closest("[data-lf-tracker-copy]");
  if (trackerCopyBtn && trackerCopyEnabled && trackerCopyText) {
    try {
      await navigator.clipboard.writeText(trackerCopyText);
      trackerCopyBtn.textContent = TRACKER_COPY.copiedLabel;
      // Count only; never titles, people or the copied text.
      void Promise.resolve(
        supabase.rpc(RPCS.recordLostFoundClaimTrackerCopy)).catch(() => {});
    } catch { trackerCopyBtn.textContent = TRACKER_COPY.failedLabel; }
    setTimeout(() => renderClaimTracker(),
      TRACKER_COPY.feedbackMs ?? 2500);
    return;
  }
  const trackerJump = event.target.closest("[data-lf-tracker-jump]");
  if (trackerJump && trackerEnabled) {
    document.querySelector(
      `[data-lf-claim-thread="${CSS.escape(trackerJump.dataset.lfTrackerJump)}"]`)
      ?.scrollIntoView({ block: "center" });
    return;
  }
  const calendarBtn = event.target.closest("[data-lf-handover-calendar]");
  if (calendarBtn && handoverCalendarEnabled) {
    const claimId = calendarBtn.dataset.lfHandoverCalendar;
    const claim = myClaims.find((c) => c.id === claimId);
    const handover = claimHandovers[claimId];
    if (!claim || !canExportHandover(handover, Date.now())) {
      claimStatus = HANDOVER_CAL.failedLabel ?? "";
      renderClaims(); return;
    }
    calendarBtn.disabled = true;
    try {
      const otherId = claim.owner_id === watchUserId
        ? claim.claimant_id : claim.owner_id;
      const blob = new Blob([buildHandoverIcs(claim, handover,
        claimUsernames[otherId] || "user", HANDOVER_CAL)],
        { type: "text/calendar;charset=utf-8" });
      // Counted server-side against the agreed, future
      // handover before the download starts, so export off
      // or no longer upcoming blocks it.
      const { data: result, error } = await supabase.rpc(
        RPCS.recordLostFoundHandoverCalendarExport,
        { p_claim_id: claimId });
      if (error || result?.ok === false) {
        claimStatus = HANDOVER_CAL.failedLabel ?? "";
        renderClaims(); return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = HANDOVER_CAL.fileName ?? "handover.ics";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url),
        HANDOVER_CAL.feedbackMs ?? 2500);
      claimStatus = HANDOVER_CAL.doneLabel ?? "";
    } catch {
      claimStatus = HANDOVER_CAL.failedLabel ?? "";
    }
    renderClaims();
    return;
  }
  const handoverBtn = event.target.closest("[data-lf-handover-action]");
  if (handoverBtn) {
    const claimId = handoverBtn.dataset.claim;
    const action = handoverBtn.dataset.lfHandoverAction;
    const field = (name) => document.querySelector(
      `input[data-lf-handover-field="${name}"][data-claim="${CSS.escape(claimId)}"]`)?.value ?? "";
    const place = field("place").trim();
    const when = field("when");
    const note = field("note").trim();
    if ((action === "propose" || action === "counter")
        && (!place || !when || Number.isNaN(Date.parse(when))
          || Date.parse(when) <= Date.now())) {
      claimStatus = HANDOVER.invalidLabel ?? ""; renderClaims(); return;
    }
    if ((action === "cancel" || action === "dispute") && !note) {
      claimStatus = HANDOVER.reasonLabel ?? ""; renderClaims(); return;
    }
    handoverBtn.disabled = true;
    const { error } = await supabase.rpc(RPCS.updateLostFoundHandover, {
      p_claim_id: claimId, p_action: action,
      p_place: place || null,
      p_meet_at: when ? new Date(when).toISOString() : null,
      p_note: note || null });
    claimStatus = error ? (HANDOVER.failedLabel ?? "") : "";
    if (!error && action === "confirm") { renderFilterBar(); void loadListings(); }
    await loadClaims();
    return;
  }
  const startBtn = event.target.closest("[data-lf-claim-start]");
  const sendBtn = event.target.closest("[data-lf-claim-send]");
  const actionBtn = event.target.closest("[data-lf-claim-action]");
  if (event.target.closest("[data-lf-claim-cancel]")) { claimDraftItem = null; renderClaims(); return; }
  if (startBtn || sendBtn || actionBtn) {
    const btn = startBtn || sendBtn || actionBtn;
    btn.disabled = true;
    let error = null;
    if (startBtn) {
      const body = document.querySelector("[data-lf-claim-draft]")?.value ?? "";
      ({ error } = await supabase.rpc(RPCS.startLostFoundClaim, { p_item_id: startBtn.dataset.lfClaimStart, p_message: body }));
      if (!error) claimDraftItem = null;
    } else if (sendBtn) {
      const body = document.querySelector(`[data-lf-claim-reply="${CSS.escape(sendBtn.dataset.lfClaimSend)}"]`)?.value ?? "";
      ({ error } = await supabase.rpc(RPCS.sendLostFoundClaimMessage, { p_claim_id: sendBtn.dataset.lfClaimSend, p_body: body }));
    } else {
      ({ error } = await supabase.rpc(RPCS.respondLostFoundClaim, { p_claim_id: actionBtn.dataset.claim, p_action: actionBtn.dataset.lfClaimAction }));
      if (!error && actionBtn.dataset.lfClaimAction === "resolve") renderFilterBar();
void loadListings();
    }
    claimStatus = error ? CLAIMS.failedLabel : "";
    await loadClaims();
    return;
  }
  const matchView = event.target.closest("[data-lf-match-view]");
  if (matchView && matchesEnabled) {
    recordMatch("open");
    activeFilter = "all"; activeCategory = "all";
    document.querySelectorAll("[data-filter]").forEach((filter) =>
      filter.setAttribute("aria-pressed", String(filter.dataset.filter === "all")));
    renderFilterBar();
    renderListings();
    const target = listings.querySelector(
      `[data-lf-id="${CSS.escape(matchView.dataset.lfMatchView)}"]`);
    if (target) {
      target.classList.add("is-shared-target");
      target.scrollIntoView({ block: "center" });
    }
    return;
  }
  const matchClaim = event.target.closest("[data-lf-match-claim]");
  if (matchClaim && matchesEnabled && claimsEnabled && watchUserId) {
    recordMatch("open");
    claimDraftItem = approvedItems.find(
      (entry) => entry.id === matchClaim.dataset.lfMatchClaim) ?? null;
    claimStatus = "";
    renderClaims();
    document.querySelector("#lfClaims")?.scrollIntoView({ block: "center" });
    document.querySelector("[data-lf-claim-draft]")?.focus();
    return;
  }
  const dismiss = event.target.closest("[data-lf-watch-dismiss]");
  if (!dismiss) return;
  dismiss.disabled = true;
  const { error } = await supabase.from(TABLES.lostFoundWatches).delete().eq("id", dismiss.dataset.lfWatchDismiss);
  if (!error) { myWatches = myWatches.filter((w) => w.id !== dismiss.dataset.lfWatchDismiss); renderWatchNotices(); }
  else dismiss.disabled = false;
});

listings.addEventListener("click", async (event) => {
  const partyButton = event.target.closest("[data-lf-party]");
  if (partyButton && searchPartyEnabled) {
    partyDraft = { item: partyButton.dataset.lfParty, lastSeen: "" };
    renderParties();
    partyEl?.scrollIntoView({ behavior: "smooth", block: "start" });
    partyEl?.querySelector("#partyLastSeen")?.focus();
    return;
  }
  const editButton = event.target.closest("[data-lf-edit]");
  if (editButton && editEnabled && watchUserId) {
    editingItemId = editButton.dataset.lfEdit;
    delete editFeedback[editingItemId];
    renderListings();
    listings.querySelector(`[data-lf-edit-form="${CSS.escape(editingItemId)}"] input[name="title"]`)?.focus();
    return;
  }
  if (event.target.closest("[data-lf-edit-cancel]")) {
    editingItemId = null;
    renderListings();
    return;
  }
  const thumb = event.target.closest("[data-lf-thumb]");
  if (thumb) {
    const [itemId, index] = thumb.dataset.lfThumb.split(":");
    selectedPhoto[itemId] = Number(index) || 0;
    renderListings();
    return;
  }
  const addPhotos = event.target.closest("[data-lf-add-photos]");
  if (addPhotos && photosEnabled && watchUserId) {
    let picker = document.querySelector("#lfAddPhotosInput");
    if (!picker) {
      picker = document.createElement("input");
      picker.type = "file";
      picker.id = "lfAddPhotosInput";
      picker.accept = PHOTOS.accept;
      picker.multiple = true;
      picker.hidden = true;
      document.body.append(picker);
      picker.addEventListener("change", async () => {
        const item = approvedItems.find((entry) => entry.id === picker.dataset.itemId);
        const files = [...(picker.files ?? [])];
        picker.value = "";
        if (!item || !files.length) return;
        if (galleryOf(item).length + files.length > PHOTOS.maxPhotos) {
          photoFeedback[item.id] = PHOTOS.tooManyLabel;
          renderListings();
          return;
        }
        photoFeedback[item.id] = PHOTOS.addingLabel;
        renderListings();
        try {
          const urls = await uploadPhotoFiles(files);
          const { error } = await supabase.rpc(RPCS.addLostFoundItemPhotos,
            { p_item_id: item.id, p_photo_urls: urls });
          if (error) throw error;
          photoFeedback[item.id] = PHOTOS.addedLabel;
          await loadListings();
        } catch {
          photoFeedback[item.id] = PHOTOS.failedLabel;
          renderListings();
        }
      });
    }
    picker.dataset.itemId = addPhotos.dataset.lfAddPhotos;
    picker.click();
    return;
  }
  const removePhoto = event.target.closest("[data-lf-remove-photo]");
  if (removePhoto && watchUserId) {
    const [itemId, photoId] = removePhoto.dataset.lfRemovePhoto.split(":");
    removePhoto.disabled = true;
    removePhoto.textContent = PHOTOS.removingLabel;
    const { data: result, error } = await supabase.rpc(
      RPCS.deleteLostFoundItemPhoto, { p_id: photoId });
    if (error) {
      photoFeedback[itemId] = PHOTOS.failedLabel;
      renderListings();
      return;
    }
    if (result?.path) {
      void supabase.storage.from(BUCKETS.lostFoundPhotos)
        .remove([decodeURIComponent(result.path)]).catch(() => {});
    }
    selectedPhoto[itemId] = 0;
    photoFeedback[itemId] = PHOTOS.removedLabel;
    await loadListings();
    return;
  }
  const claimButton = event.target.closest("[data-lf-claim]");
  if (claimButton && claimsEnabled && watchUserId) {
    claimDraftItem = approvedItems.find((entry) => entry.id === claimButton.dataset.lfClaim) ?? null;
    claimStatus = "";
    renderClaims();
    document.querySelector("#lfClaims")?.scrollIntoView({ block: "center" });
    document.querySelector("[data-lf-claim-draft]")?.focus();
    return;
  }
  if (event.target.closest("[data-lf-view-claims]")) {
    void loadClaims().then(() => document.querySelector("#lfClaims")?.scrollIntoView({ block: "center" }));
    return;
  }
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
  const copyButton = event.target.closest("[data-lf-copy]");
  if (copyButton) {
    if (!copyListingEnabled) return;
    const copyItem = approvedItems.find((entry) => entry.id === copyButton.dataset.lfCopy);
    if (!copyItem) return;
    try {
      await navigator.clipboard.writeText(buildListingCopyText(copyItem));
      copyButton.textContent = COPY_LISTING.copiedLabel;
      // Count only; never which listing or the copied text.
      void Promise.resolve(supabase.rpc(RPCS.recordLostFoundCopyListing)).catch(() => {});
    } catch { copyButton.textContent = COPY_LISTING.failedLabel; }
    setTimeout(() => { copyButton.textContent = COPY_LISTING.buttonLabel; },
      COPY_LISTING.feedbackMs ?? 2500);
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

listings.addEventListener("submit", async (event) => {
  const editForm = event.target.closest("[data-lf-edit-form]");
  if (!editForm) return;
  event.preventDefault();
  const itemId = editForm.dataset.lfEditForm;
  const values = new FormData(editForm);
  const submit = editForm.querySelector("button[type=submit]");
  submit.disabled = true;
  submit.textContent = EDIT.savingLabel;
  const { data: result, error } = await supabase.rpc(RPCS.editLostFoundItem, {
    p_id: itemId,
    p_item_type: values.get("item_type"),
    p_title: String(values.get("title")).trim(),
    p_description: String(values.get("description")).trim(),
    p_contact: String(values.get("contact")).trim(),
  });
  if (error || !result?.item) {
    editFeedback[itemId] = EDIT.failedLabel;
    renderListings();
    return;
  }
  approvedItems = approvedItems.map((item) =>
    item.id === itemId ? { ...item, ...result.item } : item);
  editingItemId = null;
  editFeedback[itemId] = EDIT.savedLabel;
  renderListings();
});
const photoInput = form.querySelector('input[name="photo"]');
let photoPreviewUrls = [];
function syncPhotoForm() {
  const label = form.querySelector("#lfPhotoLabel");
  const hint = form.querySelector("#lfPhotoHint");
  if (label) label.textContent = PHOTOS.formLabel;
  if (hint) hint.textContent = photosEnabled ? PHOTOS.formHint : PHOTOS.formHintSingle;
  if (photoInput) {
    photoInput.accept = PHOTOS.accept;
    photoInput.multiple = photosEnabled;
  }
}
photoInput?.addEventListener("change", () => {
  photoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  photoPreviewUrls = [];
  form.querySelector(".lf-photo-previews")?.remove();
  const files = [...(photoInput.files ?? [])];
  if (!files.length) return;
  const box = document.createElement("div");
  box.className = "lf-photo-previews";
  files.slice(0, PHOTOS.maxPhotos).forEach((photo) => {
    const preview = document.createElement("img");
    preview.className = "lf-photo-preview";
    preview.alt = PHOTOS.previewAlt;
    const url = URL.createObjectURL(photo);
    photoPreviewUrls.push(url);
    preview.src = url;
    preview.addEventListener("error", () => {
      preview.remove();
      status.textContent = PHOTOS.tooLargeLabel;
    }, { once: true });
    box.append(preview);
  });
  photoInput.after(box);
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  const values = new FormData(form);
  const files = [...(photoInput?.files ?? [])].filter((file) => file.size);
  const maxFiles = photosEnabled ? PHOTOS.maxPhotos : 1;
  if (files.length > maxFiles) {
    status.textContent = PHOTOS.tooManyLabel;
    return;
  }
  status.textContent = "Submitting...";
  submit.disabled = true;
  try {
    const urls = files.length ? await uploadPhotoFiles(files) : [];
    const itemId = crypto.randomUUID();
    const { error } = await supabase.from(TABLES.lostFoundItems).insert({
      id: itemId,
      item_type: values.get("item_type"),
      title: String(values.get("title")).trim(),
      description: String(values.get("description")).trim(),
      contact: String(values.get("contact")).trim(),
      photo_url: urls[0] ?? vaultListingPhotoUrl ?? null,
      owner_id: watchUserId,
    });
    if (error) throw error;
    let extraFailed = false;
    if (urls.length > 1) {
      const { error: extraError } = await supabase.rpc(
        RPCS.addLostFoundItemPhotos,
        { p_item_id: itemId, p_photo_urls: urls.slice(1) });
      extraFailed = Boolean(extraError);
    }
    vaultListingPhotoUrl = null;
    form.reset();
    form.querySelector(".lf-photo-previews")?.remove();
    photoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    photoPreviewUrls = [];
    status.textContent = extraFailed
      ? PHOTOS.submittedExtraFailed
      : "Thanks! Your post is awaiting admin approval and will appear here once approved.";
  } catch (error) {
    status.textContent = error.message?.includes("lost_found_items") || error.message?.includes("lost-found-photos") ? "Lost & Found setup is not complete yet. Please contact the site admin." : (error.message || "Your post could not be submitted. Please try again.");
  } finally {
    submit.disabled = false;
  }
});

syncPhotoForm();
void loadListings();
supabase.from(TABLES.siteSettings).select("key, value")
  .in("key", [SITE_SETTING_KEYS.lostFoundSubmissionsEnabled, SITE_SETTING_KEYS.lostFoundShareEnabled, SITE_SETTING_KEYS.lostFoundWatchEnabled, SITE_SETTING_KEYS.lostFoundClaimsEnabled, SITE_SETTING_KEYS.lostFoundFiltersEnabled, SITE_SETTING_KEYS.lostFoundPhotosEnabled, SITE_SETTING_KEYS.lostFoundEditEnabled, SITE_SETTING_KEYS.lostFoundMatchesEnabled, SITE_SETTING_KEYS.lostFoundCopyListingEnabled, SITE_SETTING_KEYS.lostFoundClaimTrackerEnabled, SITE_SETTING_KEYS.lostFoundClaimTrackerCopyEnabled, SITE_SETTING_KEYS.lostFoundHandoverEnabled, SITE_SETTING_KEYS.lostFoundHandoverCalendarExportEnabled])
  .then(({ data, error }) => {
    if (error) return;
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    if (values[SITE_SETTING_KEYS.lostFoundSubmissionsEnabled] === "false") {
      reportToggle?.remove();
      if (status) status.textContent = "Submissions are currently closed by the admin.";
    }
    const nextShareEnabled = values[SITE_SETTING_KEYS.lostFoundShareEnabled] !== "false";
    const nextWatchEnabled = values[SITE_SETTING_KEYS.lostFoundWatchEnabled] !== "false";
    claimsEnabled = values[SITE_SETTING_KEYS.lostFoundClaimsEnabled] !== "false";
    filtersEnabled = values[SITE_SETTING_KEYS.lostFoundFiltersEnabled] !== "false";
    const nextPhotosEnabled = values[SITE_SETTING_KEYS.lostFoundPhotosEnabled] !== "false";
    editEnabled = values[SITE_SETTING_KEYS.lostFoundEditEnabled] !== "false";
    matchesEnabled = values[SITE_SETTING_KEYS.lostFoundMatchesEnabled] !== "false";
    copyListingEnabled = values[SITE_SETTING_KEYS.lostFoundCopyListingEnabled] !== "false";
    trackerEnabled = values[SITE_SETTING_KEYS.lostFoundClaimTrackerEnabled] !== "false";
    trackerCopyEnabled = values[SITE_SETTING_KEYS.lostFoundClaimTrackerCopyEnabled] !== "false";
    handoverEnabled = values[SITE_SETTING_KEYS.lostFoundHandoverEnabled] !== "false";
    handoverCalendarEnabled = values[SITE_SETTING_KEYS.lostFoundHandoverCalendarExportEnabled] !== "false";
    if (!editEnabled) editingItemId = null;
    if (nextPhotosEnabled !== photosEnabled) {
      photosEnabled = nextPhotosEnabled;
      syncPhotoForm();
      void loadListings();
    }
    renderFilterBar();
    if (!claimsEnabled) { document.querySelector("#lfClaims")?.remove(); document.querySelector("#lfClaimTracker")?.remove(); } else void loadClaims();
    if (!trackerEnabled) document.querySelector("#lfClaimTracker")?.remove();
    {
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
  void loadClaims();
  renderListings();
  supabase.channel(`${CHANNELS.lostFoundClaimsLive}:${watchUserId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.lostFoundClaims }, () => void loadClaims())
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.lostFoundClaimMessages }, () => void loadClaims())
    .on("postgres_changes", { event: "*", schema: "public", table: TABLES.lostFoundHandovers }, () => void loadClaims())
    .subscribe();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void loadClaims();
  });
  supabase.channel(`${CHANNELS.lostFoundWatchLive}:${watchUserId}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.lostFoundWatches, filter: `user_id=eq.${watchUserId}` }, () => void loadWatches())
    .subscribe();
}).catch(() => {});

// Personal item vault (LOST_FOUND.vault): own saved items +
// summary; Mark lost starts a prefilled lost listing in the
// report form (vault photo rides along if none is added),
// Mark found puts it back with you. Signed-out visitors see
// nothing; off hides it. Pure builders (unit-tested by
// extraction).
const VAULT = LOST_FOUND.vault ?? {};
let vaultListingPhotoUrl = null;
let vaultEl = null;
let vaultItems = [];
let vaultTotal = 0;
let vaultSummary = null;
let vaultLoaded = false;
let vaultFailed = false;
let vaultCounted = false;
let vaultEditingId = null;
let vaultStatus = "";
let vaultDraft = { name: "", category: "", place: "", note: "" };
const VAULT_COPY = VAULT.copy ?? {};
let vaultCopyEnabled = true;
let vaultCopyFeedback = "";
function buildVaultSummaryLines(summary) {
  if (!summary || !summary.total) return [];
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [fill(VAULT.summaryLine, {
    total: summary.total ?? 0, withMe: summary.withMe ?? 0,
    lost: summary.lost ?? 0, categories: summary.categories ?? 0,
    categoriesPlural: summary.categories === 1 ? "y" : "ies" })];
  if (summary.lostNames?.length) {
    lines.push(fill(VAULT.lostLine,
      { names: summary.lostNames.join(", ") }));
  }
  return lines;
}
function buildVaultListingPrefill(item) {
  return {
    title: (VAULT.listingTitle ?? "").replace("{name}", item.name),
    description: (VAULT.listingDescription ?? "")
      .replace("{name}", item.name)
      .replace("{category}", item.category)
      .replace("{place}", item.place)
      .replace("{note}", item.note
        ? (VAULT.listingNote ?? "").replace("{note}", item.note) : ""),
  };
}
// Copy item vault (LOST_FOUND.vault.copy): own summary +
// items as plain text, clipboard only. Pure builder
// (unit-tested by extraction).
function buildVaultCopyText(summary, items, total) {
  const lines = [VAULT_COPY.heading ?? "",
    ...buildVaultSummaryLines(summary), ""];
  for (const item of items ?? []) {
    lines.push((VAULT_COPY.itemLine ?? "")
      .replace("{name}", item.name)
      .replace("{category}", item.category)
      .replace("{place}", item.place)
      .replace("{status}",
        VAULT.statusLabels?.[item.status] ?? item.status));
    if (item.note) lines.push((VAULT_COPY.noteLine ?? "")
      .replace("{note}", item.note));
  }
  if ((total ?? (items ?? []).length) > (items ?? []).length) {
    lines.push((VAULT_COPY.showing ?? "")
      .replace("{shown}", (items ?? []).length)
      .replace("{total}", total));
  }
  return lines.join("\n");
}
function renderVault() {
  if (!vaultEl || vaultEl.hidden) return;
  const head = `<h2>${VAULT.title}</h2>
    <p class="lf-claim-hint">${VAULT.intro}</p>`;
  if (!vaultLoaded && !vaultFailed) {
    vaultEl.innerHTML = `${head}<p class="lf-claim-hint">${VAULT.loading}</p>`;
    return;
  }
  if (vaultFailed && !vaultLoaded) {
    vaultEl.innerHTML = `${head}<p class="lf-claim-hint">${VAULT.unavailable}</p>`;
    return;
  }
  const summary = buildVaultSummaryLines(vaultSummary)
    .map((line) => `<p class="lf-claim-hint">${escapeHtml(line)}</p>`).join("");
  const categoryOptions = FILTERS.categories.map((category) =>
    `<option value="${escapeHtml(category.label)}"${category.label === (vaultDraft.category || FILTERS.categories[0].label) ? " selected" : ""}>${escapeHtml(category.label)}</option>`).join("");
  const list = vaultItems.length
    ? `<div class="lf-listings">${vaultItems.map((item) => `
      <article class="lf-item-card">
        ${item.photoUrl
          ? `<div class="lf-item-photo"><img src="${escapeHtml(item.photoUrl)}" alt="${escapeHtml(VAULT.photoAlt.replace("{name}", item.name))}" loading="lazy"></div>`
          : `<div class="lf-item-photo"><span aria-hidden="true">${item.status === "lost" ? "?" : "&#10003;"}</span></div>`}
        <div class="lf-item-content">
          <span class="lf-item-badge" data-type="${item.status === "lost" ? "lost" : "found"}">${escapeHtml(VAULT.statusLabels[item.status] ?? item.status)}</span>
          <h3>${escapeHtml(item.name)}</h3>
          <p>${escapeHtml(VAULT.metaLine.replace("{category}", item.category).replace("{place}", item.place))}${item.note ? `\n${escapeHtml(item.note)}` : ""}</p>
          ${item.status === "lost"
            ? `<button type="button" class="lf-claim" data-vault-found="${escapeHtml(item.id)}">${VAULT.markFoundLabel}</button>`
            : `<button type="button" class="lf-claim" data-vault-lost="${escapeHtml(item.id)}">${VAULT.markLostLabel}</button>`}
          <button type="button" class="lf-claim" data-vault-edit="${escapeHtml(item.id)}">${VAULT.editLabel}</button>
          <button type="button" class="lf-claim" data-vault-delete="${escapeHtml(item.id)}">${VAULT.removeLabel}</button>
        </div>
      </article>`).join("")}</div>`
    : `<p class="lf-claim-hint">${VAULT.empty}</p>`;
  const more = vaultTotal > vaultItems.length
    ? `<button type="button" class="lf-claim" id="vaultMore">${VAULT.loadMore} · ${escapeHtml(VAULT.showing.replace("{shown}", vaultItems.length).replace("{total}", vaultTotal))}</button>` : "";
  const copyButton = vaultCopyEnabled && vaultItems.length
    ? `<div class="lf-claim-actions"><button type="button" class="lf-claim" id="vaultCopy">${escapeHtml(vaultCopyFeedback || VAULT_COPY.label || "")}</button></div>` : "";
  vaultEl.innerHTML = `${head}${summary}${copyButton}
    <form id="vaultForm">
      <label>${VAULT.nameLabel}<input id="vaultName" type="text" maxlength="${VAULT.nameMax}" placeholder="${VAULT.namePlaceholder}" autocomplete="off" value="${escapeHtml(vaultDraft.name)}"></label>
      <label>${VAULT.categoryLabel}<select id="vaultCategory">${categoryOptions}</select></label>
      <label>${VAULT.placeLabel}<input id="vaultPlace" type="text" maxlength="${VAULT.placeMax}" placeholder="${VAULT.placePlaceholder}" autocomplete="off" value="${escapeHtml(vaultDraft.place)}"></label>
      <label>${VAULT.noteLabel}<input id="vaultNote" type="text" maxlength="${VAULT.noteMax}" placeholder="${VAULT.notePlaceholder}" autocomplete="off" value="${escapeHtml(vaultDraft.note)}"></label>
      <label>${VAULT.photoLabel}<input id="vaultPhoto" type="file" accept="${PHOTOS.accept}"><small>${VAULT.photoHint}</small></label>
      <div class="lf-claim-actions">
        <button type="submit" class="lf-submit" id="vaultAdd">${vaultEditingId ? VAULT.saveChanges : VAULT.addLabel}</button>
        ${vaultEditingId ? `<button type="button" class="lf-claim" id="vaultCancel">${VAULT.cancelEdit}</button>` : ""}
      </div>
      <p role="status">${escapeHtml(vaultStatus)}</p>
    </form>
    ${list}${more}`;
}
async function refreshVault(append = false) {
  const countView = !vaultCounted && !append;
  const { data, error } = await supabase.rpc(RPCS.myLostFoundVault, {
    p_limit: VAULT.pageSize,
    p_offset: append ? vaultItems.length : 0,
    p_count_view: countView });
  if (error || !data) { vaultFailed = true; renderVault(); return false; }
  if (data.enabled === false) { vaultEl.hidden = true; return false; }
  if (countView) vaultCounted = true;
  const items = Array.isArray(data.items) ? data.items : [];
  vaultItems = append ? vaultItems.concat(items) : items;
  vaultTotal = Number(data.total) || 0;
  vaultSummary = data.summary ?? null;
  vaultLoaded = true; vaultFailed = false;
  renderVault();
  return true;
}
function resetVaultDraft() {
  vaultEditingId = null;
  vaultDraft = { name: "", category: "", place: "", note: "" };
}
async function setVaultStatus(item, nextStatus, button) {
  if (button.disabled) return;
  button.disabled = true;
  const { data, error } = await supabase.rpc(
    RPCS.setLostFoundVaultStatus,
    { p_id: item.id, p_status: nextStatus });
  if (error || data?.ok === false) {
    vaultStatus = VAULT.failed; renderVault(); return;
  }
  if (nextStatus === "lost") {
    const prefill = buildVaultListingPrefill(item);
    vaultListingPhotoUrl = item.photoUrl ?? null;
    const typeInput = form.querySelector(
      'input[name="item_type"][value="lost"]');
    if (typeInput) typeInput.checked = true;
    form.querySelector('input[name="title"]').value = prefill.title;
    form.querySelector('textarea[name="description"]').value =
      prefill.description;
    if (reportPanel) reportPanel.hidden = false;
    reportToggle?.setAttribute("aria-expanded", "true");
    vaultStatus = VAULT.markedLost;
    await refreshVault();
    reportPanel?.scrollIntoView({ behavior: "smooth", block: "start" });
    form.querySelector('input[name="contact"]')?.focus();
    return;
  }
  vaultStatus = VAULT.markedFound;
  await refreshVault();
}
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.lostFoundVaultEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.lostFoundVaultCopyEnabled)
    .maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, copySetting, session]) => {
  if (copySetting.data?.value === "false") vaultCopyEnabled = false;
  if (setting.data?.value === "false"
      || !session.data?.session?.user) return;
  vaultEl = document.createElement("section");
  vaultEl.id = "lfVault";
  vaultEl.className = "lf-claims lf-form-card";
  vaultEl.setAttribute("aria-live", "polite");
  document.querySelector(".lf-listing-section")
    ?.before(vaultEl);
  vaultEl.addEventListener("input", () => {
    vaultDraft = {
      name: vaultEl.querySelector("#vaultName")?.value ?? "",
      category: vaultEl.querySelector("#vaultCategory")?.value ?? "",
      place: vaultEl.querySelector("#vaultPlace")?.value ?? "",
      note: vaultEl.querySelector("#vaultNote")?.value ?? "",
    };
  });
  vaultEl.addEventListener("submit", async (event) => {
    if (event.target.id !== "vaultForm") return;
    event.preventDefault();
    const addButton = vaultEl.querySelector("#vaultAdd");
    if (addButton.disabled) return;
    if (!vaultDraft.name.trim() || !vaultDraft.place.trim()) {
      vaultStatus = VAULT.invalid; renderVault(); return;
    }
    addButton.disabled = true;
    try {
      const photoFile = vaultEl.querySelector("#vaultPhoto")
        ?.files?.[0];
      const existing = vaultItems.find((item) =>
        String(item.id) === String(vaultEditingId));
      const photoUrl = photoFile
        ? (await uploadPhotoFiles([photoFile]))[0]
        : (existing?.photoUrl ?? null);
      const { data, error } = await supabase.rpc(
        RPCS.saveLostFoundVaultItem, {
          p_id: vaultEditingId,
          p_name: vaultDraft.name.trim(),
          p_category: vaultEl.querySelector("#vaultCategory").value,
          p_place: vaultDraft.place.trim(),
          p_note: vaultDraft.note.trim() || null,
          p_photo_url: photoUrl });
      if (error || data?.ok === false) throw error ?? new Error("no");
      resetVaultDraft();
      vaultStatus = VAULT.added;
      await refreshVault();
    } catch {
      vaultStatus = VAULT.failed; renderVault();
    }
  });
  vaultEl.addEventListener("click", async (event) => {
    if (event.target.closest("#vaultCopy")) {
      const button = event.target.closest("#vaultCopy");
      if (!vaultCopyEnabled || !vaultItems.length
          || button.disabled) return;
      button.disabled = true;
      try {
        await navigator.clipboard.writeText(buildVaultCopyText(
          vaultSummary, vaultItems, vaultTotal));
        vaultCopyFeedback = VAULT_COPY.copiedLabel;
        void Promise.resolve(supabase.rpc(
          RPCS.recordLostFoundVaultCopy,
          { p_items: vaultItems.length })).catch(() => {});
      } catch {
        vaultCopyFeedback = VAULT_COPY.failedLabel;
      }
      renderVault();
      setTimeout(() => { vaultCopyFeedback = ""; renderVault(); },
        VAULT_COPY.feedbackMs);
      return;
    }
    const findItem = (id) => vaultItems.find((item) =>
      String(item.id) === id);
    const lostButton = event.target.closest("[data-vault-lost]");
    if (lostButton) {
      const item = findItem(lostButton.dataset.vaultLost);
      if (item) await setVaultStatus(item, "lost", lostButton);
      return;
    }
    const foundButton = event.target.closest("[data-vault-found]");
    if (foundButton) {
      const item = findItem(foundButton.dataset.vaultFound);
      if (item) await setVaultStatus(item, "with_me", foundButton);
      return;
    }
    const editButton = event.target.closest("[data-vault-edit]");
    if (editButton) {
      const item = findItem(editButton.dataset.vaultEdit);
      if (!item) return;
      vaultEditingId = item.id;
      vaultDraft = { name: item.name, category: item.category,
        place: item.place, note: item.note ?? "" };
      vaultStatus = "";
      renderVault();
      return;
    }
    const deleteButton = event.target.closest("[data-vault-delete]");
    if (deleteButton) {
      if (deleteButton.disabled) return;
      deleteButton.disabled = true;
      const { data, error } = await supabase.rpc(
        RPCS.deleteLostFoundVaultItem,
        { p_id: deleteButton.dataset.vaultDelete });
      if (error || data?.ok === false) {
        vaultStatus = VAULT.failed; renderVault(); return;
      }
      if (String(vaultEditingId) === deleteButton.dataset.vaultDelete) {
        resetVaultDraft();
      }
      vaultStatus = VAULT.removed;
      await refreshVault();
      return;
    }
    if (event.target.closest("#vaultCancel")) {
      resetVaultDraft(); vaultStatus = ""; renderVault(); return;
    }
    if (event.target.closest("#vaultMore")) await refreshVault(true);
  });
  renderVault();
  await refreshVault();
}).catch(() => {});

// Group search party (LOST_FOUND.searchParty): look for a
// lost item together — join by code, members @username,
// places-to-check checklist, notes; owner marks found to
// close. Member-only. Pure helpers (unit-tested by
// extraction).
let myParties = [];
let partyLoaded = false;
let partyFailed = false;
let partyCounted = false;
let partyStatus = "";
let partyJoinCode = "";
function buildSearchPartySections(parties) {
  const key = (party) => party.createdAt ?? "";
  const open = (parties ?? [])
    .filter((party) => party.status === "open")
    .sort((a, b) => key(b).localeCompare(key(a)));
  const past = (parties ?? [])
    .filter((party) => party.status !== "open")
    .sort((a, b) => key(b).localeCompare(key(a)));
  return { open, past };
}
function searchPartyFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
function searchPartyPlaceLine(place) {
  return searchPartyFill(PARTY.placeLine, {
    mark: place.done ? PARTY.placeDoneMark : PARTY.placeOpenMark,
    title: place.title ?? "",
    assignee: place.assigneeUsername
      ? `@${place.assigneeUsername}` : PARTY.unassigned });
}
// Copy search party (LOST_FOUND.searchParty.copy): one
// party as plain text, clipboard only. Pure builder
// (unit-tested by extraction).
function buildSearchPartyCopyText(party) {
  const lines = [searchPartyFill(COPY_PARTY.heading,
    { item: party.item ?? "" })];
  if (party.lastSeen) lines.push(searchPartyFill(
    COPY_PARTY.lastSeenLine, { place: party.lastSeen }));
  if (party.status === "found") lines.push(COPY_PARTY.foundLine);
  if (party.status === "closed") lines.push(COPY_PARTY.closedLine);
  lines.push("", COPY_PARTY.membersTitle);
  (party.members ?? []).forEach((member) => lines.push(
    searchPartyFill(COPY_PARTY.memberLine,
      { username: member.username ?? "" })));
  if ((party.places ?? []).length) {
    lines.push("", COPY_PARTY.placesTitle);
    party.places.forEach((place) => lines.push(searchPartyFill(
      COPY_PARTY.placeLine, {
        mark: place.done ? PARTY.placeDoneMark
          : PARTY.placeOpenMark,
        title: place.title ?? "",
        assignee: place.assigneeUsername
          ? `@${place.assigneeUsername}` : PARTY.unassigned })));
  }
  if ((party.notes ?? []).length) {
    lines.push("", COPY_PARTY.notesTitle);
    party.notes.forEach((note) => lines.push(searchPartyFill(
      COPY_PARTY.noteLine, { username: note.username ?? "",
        body: note.body })));
  }
  return lines.join("\n");
}
function searchPartyProgressLine(party) {
  const places = party.places ?? [];
  if (!places.length) return "";
  return searchPartyFill(PARTY.placeProgress, {
    done: places.filter((place) => place.done).length,
    total: places.length });
}
async function partyAction(run, done) {
  const { data, error } = await run();
  if (error || data?.ok === false) {
    partyStatus = done(null); renderParties(); return;
  }
  partyStatus = done(data);
  partyLoaded = false;
  await refreshParties();
}
function renderParties() {
  if (!partyEl || partyEl.hidden) return;
  const head = `<h2>${PARTY.title}</h2>
    <p class="lf-claim-hint">${PARTY.intro}</p>
    <p role="status">${escapeHtml(partyStatus)}</p>`;
  if (!partyLoaded && !partyFailed) {
    partyEl.innerHTML = `${head}<p class="lf-claim-hint">${PARTY.loading}</p>`;
    return;
  }
  if (partyFailed && !partyLoaded) {
    partyEl.innerHTML = `${head}<p class="lf-claim-hint">${PARTY.failed}</p>`;
    return;
  }
  const noteDrafts = {};
  partyEl.querySelectorAll("[data-party-note-input]").forEach((input) => {
    if (input.value) noteDrafts[input.dataset.partyNoteInput] = input.value;
  });
  const placeDrafts = {};
  partyEl.querySelectorAll("[data-party-place-input]").forEach((input) => {
    if (input.value) placeDrafts[input.dataset.partyPlaceInput] = input.value;
  });
  const { open, past } = buildSearchPartySections(myParties);
  const renderOne = (party) => {
    const isOpen = party.status === "open";
    const members = (party.members ?? []).map((member) => {
      const tags = [member.isMe ? PARTY.you : "",
        member.isCreator ? PARTY.creator : ""]
        .filter(Boolean).join(", ");
      return `<li><span>${escapeHtml(searchPartyFill(PARTY.memberLine,
        { username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}` }))}</span></li>`;
    }).join("");
    const progress = searchPartyProgressLine(party);
    const places = (party.places ?? []).length
      ? `<ul>${party.places.map((place) => `
          <li><span>${escapeHtml(searchPartyPlaceLine(place))}</span>
          ${isOpen ? `<button type="button" class="lf-claim" data-party-place-done="${escapeHtml(place.id)}" data-done="${place.done ? "1" : ""}">${place.done ? PARTY.placeUndoLabel : PARTY.placeDoneLabel}</button>` : ""}
          ${place.isMine || party.isCreator ? `<button type="button" class="lf-claim" data-party-place-delete="${escapeHtml(place.id)}">${PARTY.deletePlace}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="lf-claim-hint">${PARTY.placesEmpty}</p>`;
    const assigneeOptions = `<option value="">${PARTY.unassigned}</option>`
      + (party.members ?? []).filter((member) => member.username)
        .map((member) => `<option value="${escapeHtml(member.username)}">@${escapeHtml(member.username)}</option>`).join("");
    const placeForm = isOpen ? `
      <div class="lf-claim-actions">
        <label class="sr-only" for="partyPlace-${escapeHtml(party.id)}">${PARTY.placesTitle}</label>
        <input id="partyPlace-${escapeHtml(party.id)}" type="text" maxlength="${PARTY.placeMax}" placeholder="${PARTY.placePlaceholder}" autocomplete="off" value="${escapeHtml(placeDrafts[party.id] ?? "")}" data-party-place-input="${escapeHtml(party.id)}">
        <label class="sr-only" for="partyAssignee-${escapeHtml(party.id)}">${PARTY.assigneeLabel}</label>
        <select id="partyAssignee-${escapeHtml(party.id)}" data-party-assignee="${escapeHtml(party.id)}">${assigneeOptions}</select>
        <button type="button" class="lf-claim" data-party-place-add="${escapeHtml(party.id)}">${PARTY.addPlace}</button>
      </div>` : "";
    const notes = (party.notes ?? []).length
      ? `<ul>${party.notes.map((note) => `
          <li><span>${escapeHtml(searchPartyFill(PARTY.noteLine,
            { username: note.username ?? "", body: note.body }))}</span>
          ${note.isMe ? `<button type="button" class="lf-claim" data-party-note-delete="${escapeHtml(note.id)}">${PARTY.deleteNote}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="lf-claim-hint">${PARTY.notesEmpty}</p>`;
    const noteForm = isOpen ? `
      <div class="lf-claim-actions">
        <label class="sr-only" for="partyNote-${escapeHtml(party.id)}">${PARTY.notesTitle}</label>
        <input id="partyNote-${escapeHtml(party.id)}" type="text" maxlength="${PARTY.noteMax}" placeholder="${PARTY.notePlaceholder}" autocomplete="off" value="${escapeHtml(noteDrafts[party.id] ?? "")}" data-party-note-input="${escapeHtml(party.id)}">
        <button type="button" class="lf-claim" data-party-note-add="${escapeHtml(party.id)}">${PARTY.addNote}</button>
      </div>` : "";
    const statusLabel = party.status === "found" ? PARTY.found
      : party.status === "closed" ? PARTY.closed : "";
    return `
      <article class="lf-item-card"><div class="lf-item-content">
        <h3>${escapeHtml(searchPartyFill(PARTY.partyLine, { item: party.item ?? "" }))}${statusLabel ? ` · ${statusLabel}` : ""}</h3>
        ${party.lastSeen ? `<p>${escapeHtml(searchPartyFill(PARTY.lastSeenLine, { place: party.lastSeen }))}</p>` : ""}
        <p>${escapeHtml(searchPartyFill(PARTY.codeLine, { code: party.code ?? "" }))}</p>
        <p>${PARTY.membersTitle}</p>
        <ul>${members}</ul>
        <p>${PARTY.placesTitle}${progress ? ` · ${escapeHtml(progress)}` : ""}</p>
        ${places}${placeForm}
        <p>${PARTY.notesTitle}</p>
        ${notes}${noteForm}
        <div class="lf-claim-actions">${partyCopyEnabled ? `<button type="button" class="lf-claim" data-party-copy="${escapeHtml(party.id)}">${COPY_PARTY.label}</button>` : ""}</div>
        ${isOpen ? `<div class="lf-claim-actions">${party.isCreator ? `<button type="button" class="lf-claim" data-party-found="${escapeHtml(party.id)}">${PARTY.markFound}</button>` : ""}<button type="button" class="lf-claim" data-party-leave="${escapeHtml(party.id)}" data-creator="${party.isCreator ? "1" : ""}">${party.isCreator ? PARTY.close : PARTY.leave}</button></div>` : ""}
      </div></article>`;
  };
  partyEl.innerHTML = `${head}
    <div class="lf-claim-actions">
      <label class="sr-only" for="partyItem">${PARTY.itemLabel}</label>
      <input id="partyItem" type="text" maxlength="${PARTY.itemMax}" placeholder="${PARTY.itemPlaceholder}" autocomplete="off" value="${escapeHtml(partyDraft.item)}">
      <label class="sr-only" for="partyLastSeen">${PARTY.lastSeenLabel}</label>
      <input id="partyLastSeen" type="text" maxlength="${PARTY.lastSeenMax}" placeholder="${PARTY.lastSeenPlaceholder}" autocomplete="off" value="${escapeHtml(partyDraft.lastSeen)}">
      <button id="partyCreate" type="button" class="lf-claim">${PARTY.create}</button>
    </div>
    <div class="lf-claim-actions">
      <label class="sr-only" for="partyJoinCode">${PARTY.joinPlaceholder}</label>
      <input id="partyJoinCode" type="text" maxlength="${PARTY.codeLength}" placeholder="${PARTY.joinPlaceholder}" autocomplete="off" value="${escapeHtml(partyJoinCode)}">
      <button id="partyJoin" type="button" class="lf-claim">${PARTY.join}</button>
    </div>
    ${!open.length && !past.length ? `<p class="lf-claim-hint">${PARTY.empty}</p>` : ""}
    ${open.length ? `<p>${PARTY.openTitle}</p>${open.map(renderOne).join("")}` : ""}
    ${past.length ? `<p>${PARTY.pastTitle}</p>${past.map(renderOne).join("")}` : ""}`;
}
async function refreshParties() {
  if (!searchPartyEnabled) return false;
  renderParties();
  const countView = !partyCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myLostFoundSearchParties, { p_count_view: countView });
  if (error || !data) { partyFailed = true; renderParties(); return false; }
  if (data.enabled === false) {
    searchPartyEnabled = false;
    if (partyEl) partyEl.hidden = true;
    renderListings(); return false;
  }
  if (countView) partyCounted = true;
  partyCopyEnabled = data.copyEnabled !== false;
  myParties = Array.isArray(data.parties) ? data.parties : [];
  partyLoaded = true; partyFailed = false;
  renderParties();
  return true;
}
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.lostFoundSearchPartyEnabled)
    .maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (setting.data?.value === "false"
      || !session.data?.session?.user) return;
  searchPartyEnabled = true;
  partyEl = document.createElement("section");
  partyEl.id = "lfSearchParty";
  partyEl.className = "lf-claims lf-form-card";
  partyEl.setAttribute("aria-live", "polite");
  document.querySelector(".lf-listing-section")?.before(partyEl);
  partyEl.addEventListener("input", (event) => {
    if (event.target.closest("#partyJoinCode")) {
      partyJoinCode = event.target.value; return;
    }
    partyDraft = {
      item: partyEl.querySelector("#partyItem")?.value ?? partyDraft.item,
      lastSeen: partyEl.querySelector("#partyLastSeen")?.value
        ?? partyDraft.lastSeen,
    };
  });
  partyEl.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const pick = (selector, id) => partyEl.querySelector(
      `[${selector}="${CSS.escape(id)}"]`);
    if (button.id === "partyCreate") {
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.createLostFoundSearchParty, {
          p_item: partyDraft.item.trim(),
          p_last_seen: partyDraft.lastSeen.trim() || null }),
        (data) => (data?.ok ? PARTY.created : PARTY.createFailed));
      if (partyStatus === PARTY.created) {
        partyDraft = { item: "", lastSeen: "" }; renderParties();
      }
      return;
    }
    if (button.id === "partyJoin") {
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.joinLostFoundSearchParty, { p_code: partyJoinCode }),
        (data) => (!data?.ok ? PARTY.joinFailed
          : data.already ? PARTY.joinAlready : PARTY.joined));
      return;
    }
    if (button.dataset.partyPlaceAdd) {
      const id = button.dataset.partyPlaceAdd;
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.addLostFoundSearchPartyPlace, {
          p_party: id,
          p_title: pick("data-party-place-input", id)?.value ?? "",
          p_assignee: pick("data-party-assignee", id)?.value || null }),
        (data) => (data?.ok ? "" : PARTY.placeFailed));
      return;
    }
    if (button.dataset.partyPlaceDone) {
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.setLostFoundSearchPartyPlaceDone, {
          p_place: button.dataset.partyPlaceDone,
          p_done: !button.dataset.done }),
        (data) => (data?.ok ? "" : PARTY.placeFailed));
      return;
    }
    if (button.dataset.partyPlaceDelete) {
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.deleteLostFoundSearchPartyPlace,
        { p_place: button.dataset.partyPlaceDelete }),
        (data) => (data?.ok ? "" : PARTY.placeFailed));
      return;
    }
    if (button.dataset.partyNoteAdd) {
      const id = button.dataset.partyNoteAdd;
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.addLostFoundSearchPartyNote, {
          p_party: id,
          p_body: pick("data-party-note-input", id)?.value ?? "" }),
        (data) => (data?.ok ? "" : PARTY.noteFailed));
      return;
    }
    if (button.dataset.partyNoteDelete) {
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.deleteLostFoundSearchPartyNote,
        { p_note: button.dataset.partyNoteDelete }),
        (data) => (data?.ok ? "" : PARTY.noteFailed));
      return;
    }
    if (button.dataset.partyCopy) {
      const party = myParties.find((entry) =>
        String(entry.id) === button.dataset.partyCopy);
      if (!party || !partyCopyEnabled) return;
      button.disabled = true;
      try {
        await navigator.clipboard.writeText(
          buildSearchPartyCopyText(party));
        button.textContent = COPY_PARTY.copiedLabel;
        void Promise.resolve(supabase.rpc(
          RPCS.recordLostFoundSearchPartyCopy,
          { p_party: party.id })).catch(() => {});
      } catch {
        button.textContent = COPY_PARTY.failedLabel;
      }
      setTimeout(() => {
        button.disabled = false;
        button.textContent = COPY_PARTY.label ?? "";
      }, COPY_PARTY.feedbackMs);
      return;
    }
    if (button.dataset.partyFound) {
      if (!window.confirm(PARTY.markFoundConfirm)) return;
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.markLostFoundSearchPartyFound,
        { p_party: button.dataset.partyFound }),
        (data) => (data?.ok ? PARTY.foundDone : PARTY.leaveFailed));
      return;
    }
    if (button.dataset.partyLeave) {
      if (!window.confirm(button.dataset.creator
          ? PARTY.closeConfirm : PARTY.leaveConfirm)) return;
      button.disabled = true;
      await partyAction(() => supabase.rpc(
        RPCS.leaveLostFoundSearchParty,
        { p_party: button.dataset.partyLeave }),
        (data) => (!data?.ok ? PARTY.leaveFailed
          : data.closed ? PARTY.closedDone : PARTY.left));
    }
  });
  renderListings();
  renderParties();
  await refreshParties();
}).catch(() => {});
