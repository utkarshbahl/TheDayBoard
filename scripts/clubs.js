import { CHANNELS, CLUBS, CLUBS_COPY_ANNOUNCEMENT, CLUBS_COPY_INFO, CLUBS_INTEREST, CLUBS_SHARE, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
const clubs = CLUBS.items;
const labels = CLUBS.labels;
const SHARE = CLUBS_SHARE;
const COPY_INFO = CLUBS_COPY_INFO;
const COPY_ANN = CLUBS_COPY_ANNOUNCEMENT;
const INTEREST = CLUBS_INTEREST;
const ANN = CLUBS.announcements ?? {};
const SEARCH = CLUBS.search ?? {};
const ANN_SEARCH = CLUBS.announcementSearch ?? {};
const PLANNER = CLUBS.planner ?? {};
const COPY_PLANNER = PLANNER.copy ?? {};
const EVENTS = CLUBS.eventPlanner ?? {};
const COPY_EVENTS = EVENTS.copy ?? {};
const DIARY = CLUBS.diary ?? {};
const COPY_DIARY = DIARY.copy ?? {};
const CREW = CLUBS.eventCrew ?? {};
const COPY_CREW = CREW.copy ?? {};
const VOL = CLUBS.volunteerShifts ?? {};
const VOL_CLUB_FILTER = VOL.clubFilter ?? {};

const directory = document.querySelector("#clubDirectory");
const count = document.querySelector(".club-count");
const filters = document.querySelectorAll(".club-filter");

let shareEnabled = true;
let copyInfoEnabled = true;
let copyAnnouncementEnabled = true;
let interestEnabled = true;
let interestLoaded = false;
let interestUserId = null;
let myInterest = new Set();
let announcementsEnabled = true;
let searchEnabled = true;
let searchQuery = "";
let searchCounted = false;
let searchTimer = null;
let announcementSearchEnabled = true;
let announcementSearchQuery = "";
let announcementSearchCounted = false;
let announcementSearchTimer = null;
let canPostAnnouncements = false;
let plannerEnabled = true;
let copyPlannerEnabled = true;
let eventPlannerEnabled = true;
let copyEventPlannerEnabled = true;
let eventsLoaded = false;
let myEvents = [];
let eventStatus = "";
let eventDraft = { club: "", title: "", date: "", time: "", place: "" };
let diaryEnabled = true;
let diaryCopyEnabled = true;
let diaryLoaded = false;
let diaryFailed = false;
let diaryEntries = [];
let diaryTotal = 0;
let diarySummary = null;
let diaryStatus = "";
let diaryEditingId = null;
let diaryCounted = false;
let diaryDraft = { club: "", date: "", note: "", role: "" };
let plannerLoaded = false;
let plannerStatusBySlug = new Map();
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
// Copy club info (CLUBS_COPY_INFO): plain text only, no link.
function buildClubCopyText(club) {
  const [type, name, focus, description] = club;
  return [
    COPY_INFO.heading.replace("{name}", name)
      .replace("{category}", labels[type] || type),
    "",
    COPY_INFO.focusLine.replace("{focus}", focus),
    "",
    description,
  ].join("\n");
}
// Copy announcement (CLUBS_COPY_ANNOUNCEMENT): plain text only,
// no link; only announcements the viewer can already see.
function buildAnnouncementCopyText(clubName, item, dateLabel) {
  const handle = item.username
    ? `@${String(item.username).replace(/^@+/, "")}` : "";
  return [
    COPY_ANN.heading.replace("{name}", clubName),
    "",
    String(item.body ?? ""),
    "",
    COPY_ANN.byLine.replace("{handle}", handle)
      .replace("{date}", dateLabel),
  ].join("\n");
}
const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

function announcementHtml(slug, clubName) {
  if (!announcementsEnabled) return "";
  const items = announcementsBySlug.get(slug) || [];
  if (!items.length && !canPostAnnouncements) return "";
  const when = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const list = items.map((item) => `<li><p>${escapeHtml(item.body)}</p><p class="club-announcement-meta">${escapeHtml((ANN.byLine ?? "").replace("{handle}", item.username ? `@${String(item.username).replace(/^@+/, "")}` : "").replace("{date}", when(item.created_at)))}</p>${copyAnnouncementEnabled ? `<button type="button" class="club-interest-btn" data-club-announcement-copy="${escapeHtml(item.id)}" data-club-slug="${escapeHtml(slug)}" data-club-name="${escapeHtml(clubName)}">${COPY_ANN.buttonLabel}</button>` : ""}${canPostAnnouncements ? `<button type="button" class="club-interest-btn" data-club-announcement-delete="${escapeHtml(item.id)}" data-club-slug="${escapeHtml(slug)}">${ANN.deleteLabel}</button>` : ""}</li>`).join("");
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
  return `<article class="club-card${slug === sharedClubSlug ? " is-shared-target" : ""}" data-club-slug="${escapeHtml(slug)}"><span class="club-card-category">${labels[type]}</span><h2>${name}</h2><p>${description}</p><p class="club-card-focus">${focus}</p>${interest}${announcementHtml(slug, name)}${shareEnabled ? `<button type="button" class="club-share-btn" data-club-share="${escapeHtml(slug)}">${SHARE.buttonLabel}</button>` : ""}${copyInfoEnabled ? `<button type="button" class="club-share-btn" data-club-copy="${escapeHtml(slug)}">${COPY_INFO.buttonLabel}</button>` : ""}</article>`;
}

// Search/filter (CLUBS.search): plain text over name, focus,
// description and category, combined with the category buttons.
// No result count is shown anywhere.
function clubMatches(club, query) {
  if (!query) return true;
  const [type, name, focus, description] = club;
  return [name, focus, description, labels[type] || type]
    .join(" ").toLowerCase().includes(query);
}
// Announcement search (CLUBS.announcementSearch): plain text over
// the announcements this viewer can already see, filtering to
// clubs with a matching announcement. No result count is shown.
function announcementMatches(club, query) {
  if (!query) return true;
  const items = announcementsBySlug.get(clubSlug(club[1])) || [];
  return items.some((item) =>
    String(item.body ?? "").toLowerCase().includes(query));
}
// Personal club planner (CLUBS.planner): own interested clubs with
// the announcements already visible to this viewer and a private
// plan status each. Pure digest builder (unit-tested by
// extraction): joining/going first, then watching, then unset.
function buildClubPlannerDigest(clubList, interest, annBySlug, statusBySlug) {
  const order = new Map((PLANNER.statuses || [])
    .map(([key], index) => [key, index]));
  return clubList
    .filter((club) => interest.has(clubSlug(club[1])))
    .map((club) => {
      const slug = clubSlug(club[1]);
      return { club, slug, status: statusBySlug.get(slug) || null,
        announcements: annBySlug.get(slug) || [] };
    })
    .sort((a, b) => (order.get(a.status) ?? order.size)
      - (order.get(b.status) ?? order.size)
      || a.club[1].localeCompare(b.club[1]));
}
// Copy club planner (CLUBS.planner.copy): own planner as plain
// text, clipboard only, no link. Pure builder (unit-tested by
// extraction): digest order, plan status, visible announcements.
function buildClubPlannerCopyText(digest) {
  const statusLabel = new Map(PLANNER.statuses || []);
  const blocks = digest.map(({ club, status, announcements }) => {
    const lines = [COPY_PLANNER.line
      .replace("{name}", club[1])
      .replace("{category}", labels[club[0]] || club[0])
      .replace("{status}", statusLabel.get(status) || COPY_PLANNER.noStatus)];
    if (announcementsEnabled) {
      announcements.forEach((item) => lines.push(
        COPY_PLANNER.announcementLine.replace("{body}", item.body ?? "")));
    }
    return lines.join("\n");
  });
  return [COPY_PLANNER.heading, "", blocks.join("\n\n")].join("\n");
}
function renderPlanner() {
  const wrap = document.querySelector("#clubPlanner");
  if (!wrap) return;
  wrap.hidden = !plannerEnabled || !interestEnabled
    || !interestUserId || !plannerLoaded;
  if (wrap.hidden) return;
  document.querySelector("#clubPlannerTitle").textContent = PLANNER.title ?? "";
  document.querySelector("#clubPlannerHint").textContent = PLANNER.hint ?? "";
  const list = document.querySelector("#clubPlannerList");
  const digest = buildClubPlannerDigest(
    clubs, myInterest, announcementsBySlug, plannerStatusBySlug);
  const copyButton = document.querySelector("#clubPlannerCopy");
  if (copyButton) {
    copyButton.hidden = !copyPlannerEnabled || !digest.length;
    if (!copyButton.dataset.feedback) {
      copyButton.textContent = COPY_PLANNER.label ?? "";
    }
  }
  if (!digest.length) {
    list.innerHTML = `<p class="club-search-empty">${escapeHtml(PLANNER.empty ?? "")}</p>`;
    return;
  }
  const when = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  list.innerHTML = digest.map(({ club, slug, status, announcements }) => {
    const buttons = (PLANNER.statuses || []).map(([key, label]) =>
      `<button type="button" class="club-interest-btn" data-club-plan="${escapeHtml(slug)}" data-club-plan-status="${escapeHtml(key)}" aria-pressed="${status === key}">${escapeHtml(label)}${status === key ? " \u2713" : ""}</button>`).join("");
    const ann = !announcementsEnabled ? ""
      : announcements.length
        ? `<ul class="club-announcement-list">${announcements.map((item) =>
          `<li><p>${escapeHtml(item.body)}</p><p class="club-announcement-meta">${escapeHtml(when(item.created_at))}</p></li>`).join("")}</ul>`
        : `<p class="club-announcement-meta">${escapeHtml(PLANNER.noAnnouncements ?? "")}</p>`;
    return `<article class="club-planner-item"><span class="club-card-category">${escapeHtml(labels[club[0]] || club[0])}</span><h3>${escapeHtml(club[1])}</h3><div class="club-interest-row">${buttons}</div>${ann}</article>`;
  }).join("");
}
async function refreshPlanner(supabase) {
  if (!plannerEnabled || !interestUserId) return false;
  const { data, error } = await supabase.rpc(RPCS.myClubPlanner);
  if (error || !Array.isArray(data)) return false;
  plannerStatusBySlug = new Map(data
    .filter((row) => row.club_slug && row.status)
    .map((row) => [row.club_slug, row.status]));
  plannerLoaded = true;
  renderPlanner();
  return true;
}
document.querySelector("#clubPlanner")
  ?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-club-plan]");
    if (!button || !plannerEnabled || !interestUserId
        || button.disabled) return;
    const slug = button.dataset.clubPlan;
    const next = plannerStatusBySlug.get(slug)
      === button.dataset.clubPlanStatus
      ? null : button.dataset.clubPlanStatus;
    const statusEl = document.querySelector("#clubPlannerStatus");
    button.disabled = true;
    try {
      const supabase = await loadSupabase();
      const { error } = await supabase.rpc(RPCS.setClubPlannerStatus,
        { p_club_slug: slug, p_status: next });
      if (error) throw error;
      if (next) plannerStatusBySlug.set(slug, next);
      else plannerStatusBySlug.delete(slug);
      if (statusEl) statusEl.textContent = next
        ? PLANNER.savedText : PLANNER.clearedText;
    } catch {
      if (statusEl) statusEl.textContent = PLANNER.failedText;
    }
    renderPlanner();
  });

document.querySelector("#clubPlannerCopy")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!copyPlannerEnabled || !plannerEnabled || !interestUserId) return;
    const digest = buildClubPlannerDigest(
      clubs, myInterest, announcementsBySlug, plannerStatusBySlug);
    if (!digest.length) return;
    try {
      await navigator.clipboard.writeText(buildClubPlannerCopyText(digest));
      button.textContent = COPY_PLANNER.copiedLabel;
      // Count only (never the planner); fire-and-forget.
      void loadSupabase()
        .then((supabase) => supabase.rpc(RPCS.recordClubsCopyPlanner))
        .catch(() => {});
    } catch {
      button.textContent = COPY_PLANNER.failedLabel;
    }
    button.dataset.feedback = "true";
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_PLANNER.label ?? "";
    }, COPY_PLANNER.feedbackMs);
  });

// Club event planner (CLUBS.eventPlanner): own private events for
// interested clubs, by date. Pure builder (unit-tested by
// extraction): upcoming first (soonest first), past/done last.
function clubEventDayDiff(dateISO, todayISO) {
  const day = 86400000;
  return Math.round((Date.parse(`${dateISO}T00:00:00Z`)
    - Date.parse(`${todayISO}T00:00:00Z`)) / day);
}
function buildClubEventPlan(events, todayISO) {
  const rows = (events ?? []).map((event) => ({
    ...event, diff: clubEventDayDiff(event.event_date, todayISO),
  })).sort((a, b) => (a.done - b.done)
    || (a.diff < 0) - (b.diff < 0)
    || (a.diff < 0 ? b.diff - a.diff : a.diff - b.diff)
    || String(a.event_time ?? "").localeCompare(String(b.event_time ?? ""))
    || String(a.title).localeCompare(String(b.title)));
  const upcoming = rows.filter((row) => !row.done && row.diff >= 0);
  return {
    rows, upcoming,
    week: upcoming.filter((row) => row.diff <= 6),
    later: upcoming.filter((row) => row.diff > 6),
    past: rows.filter((row) => row.done || row.diff < 0),
    next: upcoming[0] ?? null,
    clubs: new Set(upcoming.map((row) => row.club_slug)).size,
  };
}
function clubEventWhen(diff) {
  if (diff === 0) return EVENTS.whenToday;
  if (diff === 1) return EVENTS.whenTomorrow;
  if (diff > 1) return (EVENTS.whenInDays ?? "").replace("{days}", diff);
  if (diff === -1) return EVENTS.whenYesterday;
  return (EVENTS.whenDaysAgo ?? "").replace("{days}", -diff);
}
function renderEventPlanner() {
  const wrap = document.querySelector("#clubEventPlanner");
  if (!wrap) return;
  wrap.hidden = !eventPlannerEnabled || !interestEnabled
    || !interestUserId || !eventsLoaded;
  if (wrap.hidden) return;
  document.querySelector("#clubEventPlannerTitle").textContent =
    EVENTS.title ?? "";
  document.querySelector("#clubEventPlannerHint").textContent =
    EVENTS.hint ?? "";
  const interested = clubs.filter((club) => myInterest.has(clubSlug(club[1])));
  const form = document.querySelector("#clubEventForm");
  form.hidden = !interested.length;
  if (interested.length) {
    document.querySelector("#clubEventClubLabel").textContent = EVENTS.clubLabel;
    document.querySelector("#clubEventTitleLabel").textContent = EVENTS.titleLabel;
    document.querySelector("#clubEventDateLabel").textContent = EVENTS.dateLabel;
    document.querySelector("#clubEventTimeLabel").textContent = EVENTS.timeLabel;
    document.querySelector("#clubEventPlaceLabel").textContent = EVENTS.placeLabel;
    const titleInput = document.querySelector("#clubEventTitle");
    titleInput.placeholder = EVENTS.titlePlaceholder ?? "";
    titleInput.maxLength = EVENTS.maxTitle ?? 80;
    const placeInput = document.querySelector("#clubEventPlace");
    placeInput.placeholder = EVENTS.placePlaceholder ?? "";
    placeInput.maxLength = EVENTS.maxPlace ?? 80;
    const select = document.querySelector("#clubEventClub");
    select.innerHTML = interested.map((club) =>
      `<option value="${escapeHtml(clubSlug(club[1]))}">${escapeHtml(club[1])}</option>`).join("");
    if (interested.some((club) => clubSlug(club[1]) === eventDraft.club)) {
      select.value = eventDraft.club;
    }
    eventDraft.club = select.value;
    titleInput.value = eventDraft.title;
    document.querySelector("#clubEventDate").value = eventDraft.date;
    document.querySelector("#clubEventTime").value = eventDraft.time;
    placeInput.value = eventDraft.place;
    const add = document.querySelector("#clubEventAdd");
    if (!add.disabled) add.textContent = EVENTS.addLabel;
  }
  const todayISO = new Date().toLocaleDateString("en-CA");
  const plan = buildClubEventPlan(myEvents, todayISO);
  const clubName = new Map(clubs.map((club) => [clubSlug(club[1]), club[1]]));
  document.querySelector("#clubEventPlannerSummary").textContent =
    (EVENTS.summaryLine ?? "").replace("{upcoming}", plan.upcoming.length)
      .replace("{week}", plan.week.length).replace("{clubs}", plan.clubs)
    + " \u00b7 " + (plan.next
      ? (EVENTS.nextLine ?? "").replace("{title}", plan.next.title)
          .replace("{club}", clubName.get(plan.next.club_slug) ?? "")
          .replace("{when}", clubEventWhen(plan.next.diff))
      : EVENTS.noNext ?? "");
  document.querySelector("#clubEventPlannerStatus").textContent = eventStatus;
  const copyEventsButton = document.querySelector("#clubEventPlannerCopy");
  if (copyEventsButton) {
    copyEventsButton.hidden = !copyEventPlannerEnabled || !myEvents.length;
    if (!copyEventsButton.dataset.feedback) {
      copyEventsButton.textContent = COPY_EVENTS.label ?? "";
    }
  }
  const list = document.querySelector("#clubEventList");
  if (!interested.length) {
    list.innerHTML = `<p class="club-search-empty">${escapeHtml(EVENTS.noInterest ?? "")}</p>`;
    return;
  }
  if (!plan.rows.length) {
    list.innerHTML = `<p class="club-search-empty">${escapeHtml(EVENTS.empty ?? "")}</p>`;
    return;
  }
  const item = (row) => {
    const date = new Date(`${row.event_date}T00:00:00`);
    const dateLabel = Number.isNaN(date.getTime()) ? row.event_date
      : date.toLocaleDateString(undefined,
          { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const meta = [clubName.get(row.club_slug) ?? "", dateLabel,
      clubEventWhen(row.diff),
      row.event_time ? String(row.event_time).slice(0, 5) : "",
      row.place ?? "", row.done ? EVENTS.doneMark : ""]
      .filter(Boolean).join(" \u00b7 ");
    const ann = announcementsEnabled
      ? (announcementsBySlug.get(row.club_slug) || [])[0] : null;
    return `<article class="club-planner-item"><h3>${escapeHtml(row.title)}</h3><p class="club-announcement-meta">${escapeHtml(meta)}</p>${ann ? `<p class="club-announcement-meta">${escapeHtml((EVENTS.announcementLine ?? "").replace("{body}", ann.body ?? ""))}</p>` : ""}<div class="club-interest-row"><button type="button" class="club-interest-btn" data-club-event-done="${escapeHtml(row.id)}" aria-pressed="${Boolean(row.done)}">${escapeHtml(row.done ? EVENTS.undoLabel : EVENTS.doneLabel)}</button><button type="button" class="club-interest-btn" data-club-event-delete="${escapeHtml(row.id)}">${escapeHtml(EVENTS.deleteLabel)}</button>${crewEnabled && !row.done ? `<button type="button" class="club-interest-btn" data-club-event-crew="${escapeHtml(row.id)}">${escapeHtml(CREW.startLabel)}</button>` : ""}</div></article>`;
  };
  list.innerHTML = [[EVENTS.groupWeek, plan.week],
    [EVENTS.groupLater, plan.later], [EVENTS.groupPast, plan.past]]
    .filter(([, rows]) => rows.length)
    .map(([label, rows]) =>
      `<h3 class="club-event-group">${escapeHtml(label ?? "")}</h3>${rows.map(item).join("")}`)
    .join("");
}
async function refreshEvents(supabase) {
  if (!eventPlannerEnabled || !interestUserId) return false;
  const { data, error } = await supabase.rpc(RPCS.myClubEvents);
  if (error || !Array.isArray(data)) return false;
  myEvents = data;
  eventsLoaded = true;
  renderEventPlanner();
  return true;
}
document.querySelector("#clubEventForm")
  ?.addEventListener("input", (event) => {
    eventDraft = {
      club: document.querySelector("#clubEventClub").value,
      title: document.querySelector("#clubEventTitle").value,
      date: document.querySelector("#clubEventDate").value,
      time: document.querySelector("#clubEventTime").value,
      place: document.querySelector("#clubEventPlace").value,
    };
    void event;
  });
document.querySelector("#clubEventForm")
  ?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!eventPlannerEnabled || !interestUserId) return;
    const add = document.querySelector("#clubEventAdd");
    if (add.disabled || !eventDraft.club || !eventDraft.title.trim()
        || !eventDraft.date) return;
    add.disabled = true;
    add.textContent = EVENTS.addingLabel;
    try {
      const supabase = await loadSupabase();
      const { error } = await supabase.rpc(RPCS.addClubEvent, {
        p_club_slug: eventDraft.club,
        p_title: eventDraft.title.trim(),
        p_event_date: eventDraft.date,
        p_event_time: eventDraft.time || null,
        p_place: eventDraft.place.trim() || null,
      });
      if (error) throw error;
      eventDraft = { club: eventDraft.club, title: "", date: "",
        time: "", place: "" };
      eventStatus = EVENTS.addedText;
      await refreshEvents(supabase);
    } catch {
      eventStatus = EVENTS.failedText;
    }
    add.disabled = false;
    renderEventPlanner();
  });
document.querySelector("#clubEventList")
  ?.addEventListener("click", async (event) => {
    const crewButton = event.target.closest("[data-club-event-crew]");
    if (crewButton && crewEnabled && interestUserId) {
      const row = myEvents.find((entry) =>
        String(entry.id) === crewButton.dataset.clubEventCrew);
      if (row) {
        crewDraft = { club: row.club_slug, title: row.title,
          date: row.event_date,
          time: row.event_time ? String(row.event_time).slice(0, 5) : "",
          place: row.place ?? "" };
        crewStatus = "";
        renderCrew();
        document.querySelector("#clubEventCrew")
          ?.scrollIntoView({ behavior: "smooth" });
      }
      return;
    }
    const doneButton = event.target.closest("[data-club-event-done]");
    const deleteButton = event.target.closest("[data-club-event-delete]");
    const button = doneButton || deleteButton;
    if (!button || !eventPlannerEnabled || !interestUserId
        || button.disabled) return;
    button.disabled = true;
    try {
      const supabase = await loadSupabase();
      if (deleteButton) {
        const { error } = await supabase.rpc(RPCS.deleteClubEvent,
          { p_id: deleteButton.dataset.clubEventDelete });
        if (error) throw error;
        eventStatus = EVENTS.deletedText;
      } else {
        const row = myEvents.find((entry) =>
          String(entry.id) === doneButton.dataset.clubEventDone);
        const { error } = await supabase.rpc(RPCS.setClubEventDone,
          { p_id: doneButton.dataset.clubEventDone,
            p_done: !row?.done });
        if (error) throw error;
        eventStatus = "";
      }
      await refreshEvents(supabase);
    } catch {
      eventStatus = EVENTS.failedText;
      renderEventPlanner();
    }
  });

// Copy event planner (CLUBS.eventPlanner.copy): own events as
// plain text, clipboard only. Pure builder (unit-tested by
// extraction): heading, summary, then grouped event lines.
function buildClubEventCopyText(plan, clubName) {
  const line = (row) => {
    const when = [row.event_date, clubEventWhen(row.diff),
      row.event_time ? String(row.event_time).slice(0, 5) : "",
      row.place ?? "", row.done ? EVENTS.doneMark : ""]
      .filter(Boolean).join(" \u00b7 ");
    return (COPY_EVENTS.line ?? "")
      .replace("{title}", row.title)
      .replace("{club}", clubName.get(row.club_slug) ?? "")
      .replace("{when}", when);
  };
  const groups = [[EVENTS.groupWeek, plan.week],
    [EVENTS.groupLater, plan.later], [EVENTS.groupPast, plan.past]]
    .filter(([, rows]) => rows.length)
    .map(([label, rows]) => [label, ...rows.map(line)].join("\n"));
  const summary = (EVENTS.summaryLine ?? "")
    .replace("{upcoming}", plan.upcoming.length)
    .replace("{week}", plan.week.length)
    .replace("{clubs}", plan.clubs);
  return [COPY_EVENTS.heading, summary, "", groups.join("\n\n")].join("\n");
}
document.querySelector("#clubEventPlannerCopy")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!copyEventPlannerEnabled || !eventPlannerEnabled
        || !interestUserId || !myEvents.length) return;
    const todayISO = new Date().toLocaleDateString("en-CA");
    const plan = buildClubEventPlan(myEvents, todayISO);
    const clubName = new Map(clubs.map((club) => [clubSlug(club[1]), club[1]]));
    try {
      await navigator.clipboard.writeText(
        buildClubEventCopyText(plan, clubName));
      button.textContent = COPY_EVENTS.copiedLabel;
      // Count only (never the events); fire-and-forget.
      void loadSupabase()
        .then((supabase) => supabase.rpc(
          RPCS.recordClubsCopyEventPlanner,
          { p_events: myEvents.length }))
        .catch(() => {});
    } catch {
      button.textContent = COPY_EVENTS.failedLabel;
    }
    button.dataset.feedback = "true";
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_EVENTS.label ?? "";
    }, COPY_EVENTS.feedbackMs);
  });


// Group event crew (CLUBS.eventCrew): a crew per club event —
// join by code, roles, shared tasks checklist, notes.
// Member-only. Pure helpers (unit-tested by extraction):
// sections, task progress/line.
function buildClubCrewSections(crews) {
  const key = (crew) => `${crew.date ?? ""} ${crew.time ?? ""}`;
  const upcoming = (crews ?? [])
    .filter((crew) => crew.status === "upcoming")
    .sort((a, b) => key(a).localeCompare(key(b)));
  const past = (crews ?? [])
    .filter((crew) => crew.status !== "upcoming")
    .sort((a, b) => key(b).localeCompare(key(a)));
  return { upcoming, past };
}
function clubCrewFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
function clubCrewTaskLine(task) {
  return clubCrewFill(CREW.taskLine, {
    mark: task.done ? CREW.taskDoneMark : CREW.taskOpenMark,
    title: task.title ?? "",
    assignee: task.assigneeUsername
      ? `@${task.assigneeUsername}` : CREW.unassigned });
}
function clubCrewProgressLine(crew) {
  const tasks = crew.tasks ?? [];
  if (!tasks.length) return "";
  return clubCrewFill(CREW.taskProgress, {
    done: tasks.filter((task) => task.done).length,
    total: tasks.length });
}
// Copy crew (CLUBS.eventCrew.copy): one crew as plain text,
// clipboard only. Pure builder (unit-tested by extraction).
function buildClubCrewCopyText(crew, clubName) {
  const date = new Date(`${crew.date}T00:00:00`);
  const dateLabel = Number.isNaN(date.getTime()) ? crew.date
    : date.toLocaleDateString(undefined, { weekday: "short",
        day: "numeric", month: "short", year: "numeric" });
  const lines = [
    clubCrewFill(COPY_CREW.heading, { title: crew.title ?? "",
      club: clubName ?? crew.clubSlug ?? "" }),
    clubCrewFill(COPY_CREW.whenLine, { date: dateLabel,
      time: crew.time ? ` \u00b7 ${String(crew.time).slice(0, 5)}` : "",
      place: crew.place ? ` \u00b7 ${crew.place}` : "" })];
  if (crew.status === "cancelled") lines.push(COPY_CREW.cancelledLine);
  lines.push("", COPY_CREW.membersTitle);
  (crew.members ?? []).forEach((member) => lines.push(
    clubCrewFill(COPY_CREW.memberLine, {
      username: member.username ?? "",
      role: member.role || CREW.roleNone })));
  if ((crew.tasks ?? []).length) {
    lines.push("", COPY_CREW.tasksTitle);
    crew.tasks.forEach((task) => lines.push(clubCrewFill(
      COPY_CREW.taskLine, {
        mark: task.done ? CREW.taskDoneMark : CREW.taskOpenMark,
        title: task.title ?? "",
        assignee: task.assigneeUsername
          ? `@${task.assigneeUsername}` : CREW.unassigned })));
  }
  if ((crew.notes ?? []).length) {
    lines.push("", COPY_CREW.notesTitle);
    crew.notes.forEach((note) => lines.push(clubCrewFill(
      COPY_CREW.noteLine, { username: note.username ?? "",
        body: note.body })));
  }
  return lines.join("\n");
}
let crewEnabled = true;
let crewCopyEnabled = true;
let crewLoaded = false;
let crewFailed = false;
let crewCounted = false;
let myCrews = [];
let crewStatus = "";
let crewDraft = { club: "", title: "", date: "", time: "", place: "" };
let crewJoinCode = "";
async function crewAction(run, done) {
  try {
    const supabase = await loadSupabase();
    const { data, error } = await run(supabase);
    if (error || data?.ok === false) throw error ?? new Error("no");
    crewStatus = done(data);
    crewLoaded = false;
    await refreshCrews(supabase);
  } catch {
    crewStatus = done(null);
    renderCrew();
  }
}
function renderCrew() {
  const wrap = document.querySelector("#clubEventCrew");
  const body = document.querySelector("#clubEventCrewBody");
  if (!wrap || !body) return;
  wrap.hidden = !crewEnabled || !interestUserId;
  if (wrap.hidden) return;
  document.querySelector("#clubEventCrewTitle").textContent =
    CREW.title ?? "";
  document.querySelector("#clubEventCrewHint").textContent =
    CREW.hint ?? "";
  document.querySelector("#clubEventCrewStatus").textContent =
    crewStatus;
  const noteDrafts = {};
  body.querySelectorAll("[data-crew-note]").forEach((input) => {
    if (input.value) noteDrafts[input.dataset.crewNote] = input.value;
  });
  const taskDrafts = {};
  body.querySelectorAll("[data-crew-task]").forEach((input) => {
    if (input.value) taskDrafts[input.dataset.crewTask] = input.value;
  });
  body.replaceChildren();
  const line = (text, cls = "club-announcement-meta") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; body.append(el);
    return el;
  };
  const head = (text) => line(text, "club-event-group");
  const button = (label, onClick) => {
    const el = document.createElement("button");
    el.type = "button"; el.className = "club-interest-btn";
    el.textContent = label ?? "";
    el.addEventListener("click", onClick); return el;
  };
  if (!crewLoaded && !crewFailed) { line(CREW.loading); return; }
  if (crewFailed && !crewLoaded) { line(CREW.failed); return; }
  const clubName = new Map(clubs.map((club) =>
    [clubSlug(club[1]), club[1]]));
  const field = (labelText, input) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, input); return label;
  };
  const textInput = (value, placeholder, max) => {
    const input = document.createElement("input");
    input.type = "text"; input.autocomplete = "off";
    input.value = value ?? ""; input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    return input;
  };
  const form = document.createElement("form");
  form.className = "club-event-form";
  form.addEventListener("submit", (e) => e.preventDefault());
  const clubSelect = document.createElement("select");
  clubs.forEach((club) => {
    const option = document.createElement("option");
    option.value = clubSlug(club[1]); option.textContent = club[1];
    clubSelect.append(option);
  });
  if (crewDraft.club) clubSelect.value = crewDraft.club;
  const titleInput = textInput(crewDraft.title,
    CREW.eventPlaceholder, CREW.maxTitle);
  const dateInput = document.createElement("input");
  dateInput.type = "date"; dateInput.value = crewDraft.date;
  const timeInput = document.createElement("input");
  timeInput.type = "time"; timeInput.value = crewDraft.time;
  const placeInput = textInput(crewDraft.place,
    CREW.placePlaceholder, CREW.maxPlace);
  const syncDraft = () => { crewDraft = {
    club: clubSelect.value, title: titleInput.value,
    date: dateInput.value, time: timeInput.value,
    place: placeInput.value }; };
  form.addEventListener("input", syncDraft);
  form.append(field(CREW.clubLabel, clubSelect),
    field(CREW.eventLabel, titleInput),
    field(CREW.dateLabel, dateInput),
    field(CREW.timeLabel, timeInput),
    field(CREW.placeLabel, placeInput),
    button(CREW.create, () => { syncDraft();
      void crewAction((supabase) => supabase.rpc(
        RPCS.createClubEventCrew, {
          p_club_slug: crewDraft.club,
          p_title: crewDraft.title.trim(),
          p_event_date: crewDraft.date || null,
          p_event_time: crewDraft.time || null,
          p_place: crewDraft.place.trim() || null }),
        (data) => (data?.ok ? CREW.created : CREW.createFailed)); }));
  body.append(form);
  const joinForm = document.createElement("form");
  joinForm.className = "club-event-form";
  joinForm.addEventListener("submit", (e) => e.preventDefault());
  const codeInput = textInput(crewJoinCode, CREW.joinPlaceholder,
    CREW.codeLength);
  codeInput.addEventListener("input",
    () => { crewJoinCode = codeInput.value; });
  joinForm.append(codeInput, button(CREW.join, () =>
    void crewAction((supabase) => supabase.rpc(
      RPCS.joinClubEventCrew, { p_code: codeInput.value }),
      (data) => (!data?.ok ? CREW.joinFailed
        : data.already ? CREW.joinAlready : CREW.joined))));
  body.append(joinForm);
  const { upcoming, past } = buildClubCrewSections(myCrews);
  if (!upcoming.length && !past.length) line(CREW.empty);
  const renderOne = (crew) => {
    const article = document.createElement("article");
    article.className = "club-planner-item";
    const add = (el) => { article.append(el); return el; };
    const p = (text, cls = "club-announcement-meta") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text; return add(el);
    };
    const h = document.createElement("h3");
    h.textContent = clubCrewFill(CREW.crewLine, {
      title: crew.title ?? "",
      club: clubName.get(crew.clubSlug) ?? crew.clubSlug ?? "" });
    add(h);
    const date = new Date(`${crew.date}T00:00:00`);
    const dateLabel = Number.isNaN(date.getTime()) ? crew.date
      : date.toLocaleDateString(undefined, { weekday: "short",
          day: "numeric", month: "short", year: "numeric" });
    p(clubCrewFill(CREW.whenLine, { date: dateLabel,
      time: crew.time ? ` · ${String(crew.time).slice(0, 5)}` : "",
      place: crew.place ? ` · ${crew.place}` : "" })
      + (crew.status === "cancelled" ? ` · ${CREW.cancelled}` : ""));
    p(clubCrewFill(CREW.codeLine, { code: crew.code ?? "" }));
    p(CREW.membersTitle, "club-event-group");
    (crew.members ?? []).forEach((member) => {
      const tags = [member.isMe ? CREW.you : "",
        member.isCreator ? CREW.creator : ""]
        .filter(Boolean).join(", ");
      p(clubCrewFill(CREW.memberLine, {
        username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
        role: member.role || CREW.roleNone }));
    });
    if (crew.status === "upcoming") {
      const roleRow = document.createElement("form");
      roleRow.className = "club-event-form";
      roleRow.addEventListener("submit", (e) => e.preventDefault());
      const roleSelect = document.createElement("select");
      roleSelect.setAttribute("aria-label", CREW.myRoleLabel ?? "");
      (CREW.roles ?? []).forEach((role) => {
        const option = document.createElement("option");
        option.value = role; option.textContent = role;
        option.selected = role === crew.myRole;
        roleSelect.append(option);
      });
      roleRow.append(field(CREW.myRoleLabel, roleSelect),
        button(CREW.saveRole, () => void crewAction(
          (supabase) => supabase.rpc(RPCS.setClubEventCrewRole,
            { p_crew: crew.id, p_role: roleSelect.value }),
          (data) => (data?.ok ? CREW.savedRole
            : CREW.saveRoleFailed))));
      add(roleRow);
    }
    p(CREW.tasksTitle, "club-event-group");
    const progress = clubCrewProgressLine(crew);
    if (progress) p(progress);
    if (!(crew.tasks ?? []).length) p(CREW.tasksEmpty);
    (crew.tasks ?? []).forEach((task) => {
      const row = document.createElement("p");
      row.className = "club-announcement-meta";
      const text = document.createElement("span");
      text.textContent = clubCrewTaskLine(task);
      row.append(text);
      if (crew.status === "upcoming") {
        row.append(button(task.done ? CREW.taskUndoLabel
          : CREW.taskDoneLabel, () => void crewAction(
          (supabase) => supabase.rpc(
            RPCS.setClubEventCrewTaskDone,
            { p_task: task.id, p_done: !task.done }),
          (data) => (data?.ok ? "" : CREW.taskFailed))));
      }
      if (task.isMine || crew.isCreator) {
        row.append(button(CREW.deleteTask, () => void crewAction(
          (supabase) => supabase.rpc(
            RPCS.deleteClubEventCrewTask, { p_task: task.id }),
          (data) => (data?.ok ? "" : CREW.taskFailed))));
      }
      add(row);
    });
    if (crew.status === "upcoming") {
      const taskRow = document.createElement("form");
      taskRow.className = "club-event-form";
      taskRow.addEventListener("submit", (e) => e.preventDefault());
      const taskInput = textInput(taskDrafts[crew.id] ?? "",
        CREW.taskPlaceholder, CREW.taskMax);
      taskInput.setAttribute("data-crew-task", crew.id);
      const assignee = document.createElement("select");
      assignee.setAttribute("aria-label", CREW.assigneeLabel ?? "");
      const none = document.createElement("option");
      none.value = ""; none.textContent = CREW.unassigned;
      assignee.append(none);
      (crew.members ?? []).forEach((member) => {
        if (!member.username) return;
        const option = document.createElement("option");
        option.value = member.username;
        option.textContent = `@${member.username}`;
        assignee.append(option);
      });
      taskRow.append(taskInput,
        field(CREW.assigneeLabel, assignee),
        button(CREW.addTask, () => void crewAction(
          (supabase) => supabase.rpc(RPCS.addClubEventCrewTask,
            { p_crew: crew.id, p_title: taskInput.value,
              p_assignee: assignee.value || null }),
          (data) => (data?.ok ? "" : CREW.taskFailed))));
      add(taskRow);
    }
    p(CREW.notesTitle, "club-event-group");
    if (!(crew.notes ?? []).length) p(CREW.notesEmpty);
    (crew.notes ?? []).forEach((note) => {
      const row = document.createElement("p");
      row.className = "club-announcement-meta";
      const text = document.createElement("span");
      text.textContent = clubCrewFill(CREW.noteLine,
        { username: note.username ?? "", body: note.body });
      row.append(text);
      if (note.isMe) {
        row.append(button(CREW.deleteNote, () => void crewAction(
          (supabase) => supabase.rpc(
            RPCS.deleteClubEventCrewNote, { p_note: note.id }),
          (data) => (data?.ok ? "" : CREW.noteFailed))));
      }
      add(row);
    });
    if (crew.status === "upcoming") {
      const noteRow = document.createElement("form");
      noteRow.className = "club-event-form";
      noteRow.addEventListener("submit", (e) => e.preventDefault());
      const noteInput = textInput(noteDrafts[crew.id] ?? "",
        CREW.notePlaceholder, CREW.noteMax);
      noteInput.setAttribute("data-crew-note", crew.id);
      noteRow.append(noteInput, button(CREW.addNote, () =>
        void crewAction((supabase) => supabase.rpc(
          RPCS.addClubEventCrewNote,
          { p_crew: crew.id, p_body: noteInput.value }),
          (data) => (data?.ok ? "" : CREW.noteFailed))));
      add(noteRow);
    }
    {
      const actions = document.createElement("div");
      actions.className = "club-interest-row";
      if (crewCopyEnabled) {
        const copyButton = button(COPY_CREW.label, async () => {
          if (copyButton.disabled) return;
          copyButton.disabled = true;
          try {
            await navigator.clipboard.writeText(
              buildClubCrewCopyText(crew,
                clubName.get(crew.clubSlug)));
            copyButton.textContent = COPY_CREW.copiedLabel;
            const supabase = await loadSupabase();
            void Promise.resolve(supabase.rpc(
              RPCS.recordClubEventCrewCopy,
              { p_crew: crew.id })).catch(() => {});
          } catch {
            copyButton.textContent = COPY_CREW.failedLabel;
          }
          setTimeout(() => {
            copyButton.disabled = false;
            copyButton.textContent = COPY_CREW.label ?? "";
          }, COPY_CREW.feedbackMs);
        });
        actions.append(copyButton);
      }
      if (crew.status !== "cancelled") actions.append(
        button(crew.isCreator ? CREW.cancel
        : CREW.leave, () => {
        if (!window.confirm(crew.isCreator ? CREW.cancelConfirm
          : CREW.leaveConfirm)) return;
        void crewAction((supabase) => supabase.rpc(
          RPCS.leaveClubEventCrew, { p_crew: crew.id }),
          (data) => (!data?.ok ? CREW.leaveFailed
            : data.cancelled ? CREW.cancelledDone : CREW.left));
        }));
      if (actions.childElementCount) add(actions);
    }
    body.append(article);
  };
  if (upcoming.length) { head(CREW.upcomingTitle);
    upcoming.forEach(renderOne); }
  if (past.length) { head(CREW.pastTitle);
    past.forEach(renderOne); }
}
async function refreshCrews(supabase) {
  if (!crewEnabled || !interestUserId) return false;
  renderCrew();
  const countView = !crewCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myClubEventCrews, { p_count_view: countView });
  if (error || !data) { crewFailed = true; renderCrew(); return false; }
  if (countView) crewCounted = true;
  crewEnabled = data.enabled !== false;
  crewCopyEnabled = data.copyEnabled !== false;
  myCrews = Array.isArray(data.crews) ? data.crews : [];
  crewLoaded = true; crewFailed = false;
  renderCrew();
  return true;
}

// Volunteer shifts (CLUBS.volunteerShifts): organiser opens
// a call for a central club with roles/shifts, signed-in
// people sign up/withdraw, organiser approves/declines,
// marks checked-in/no-show after the shift, closes call.
// Pure helpers (unit-tested by extraction): sections,
// search, slots left, status label.
function volunteerSlotsLeft(shift) {
  return Math.max(0, (shift?.slots ?? 0)
    - (shift?.approvedCount ?? 0));
}
function volunteerStatusLabel(status) {
  return VOL.statusLabels?.[status] ?? status ?? "";
}
function buildVolunteerSections(calls) {
  const list = [...(calls ?? [])].sort((a, b) =>
    `${a.date ?? ""} ${a.title ?? ""}`
      .localeCompare(`${b.date ?? ""} ${b.title ?? ""}`));
  const myShifts = [];
  list.forEach((call) => (call.shifts ?? []).forEach((shift) => {
    if (shift.mySignup) myShifts.push({ call, shift,
      signup: shift.mySignup });
  }));
  return {
    open: list.filter((call) => call.status === "open"),
    mine: list.filter((call) => (call.shifts ?? [])
      .some((shift) => shift.mySignup)),
    organising: list.filter((call) => call.isOrganizer),
    myShifts,
  };
}
function filterVolunteerCalls(calls, query, clubName) {
  const needle = String(query ?? "").trim()
    .toLocaleLowerCase().replace(/^@/, "");
  if (!needle) return [...(calls ?? [])];
  return (calls ?? []).filter((call) => [
    clubName?.get(call.clubSlug), call.clubSlug, call.title,
    call.place, call.organizerUsername,
    ...(call.shifts ?? []).map((shift) => shift.role),
    ...(call.signups ?? []).map((row) => row.username),
  ].some((value) => String(value ?? "")
    .toLocaleLowerCase().includes(needle)));
}
// Club filter (CLUBS.volunteerShifts.clubFilter): plain All
// plus central clubs present in own or open calls, composing
// with sections and search. Pure helpers for unit extraction.
function volunteerClubFilterOptions(calls, clubOrder) {
  const present = new Set((calls ?? [])
    .filter((call) => call.status === "open" || call.isOrganizer
      || (call.shifts ?? []).some((shift) => shift.mySignup))
    .map((call) => call.clubSlug));
  return (clubOrder ?? []).filter((slug) => present.has(slug));
}
function filterVolunteerByClub(calls, clubSlug) {
  if (!clubSlug || clubSlug === "all") return [...(calls ?? [])];
  return (calls ?? []).filter((call) =>
    call.clubSlug === clubSlug);
}
let volClubFilterEnabled = true;
let volClubFilter = "all";
let volEnabled = true;
let volLoaded = false;
let volFailed = false;
let volCounted = false;
let volCalls = [];
let volStatus = "";
let volSearch = "";
let volChannel = null;
let volDraft = { club: "", title: "", date: "", place: "",
  note: "", shifts: [{ role: "", start: "", end: "",
    slots: VOL.minSlots ?? 1 }] };
async function volAction(run, done) {
  try {
    const supabase = await loadSupabase();
    const { data, error } = await run(supabase);
    if (error || data?.ok === false) throw error ?? new Error("no");
    volStatus = done(data);
    volLoaded = false;
    await refreshVolunteer(supabase);
  } catch {
    volStatus = done(null);
    renderVolunteer();
  }
}
function renderVolunteer() {
  const wrap = document.querySelector("#clubVolunteer");
  const body = document.querySelector("#clubVolunteerBody");
  if (!wrap || !body) return;
  wrap.hidden = !volEnabled || !interestUserId;
  if (wrap.hidden) return;
  document.querySelector("#clubVolunteerTitle").textContent =
    VOL.title ?? "";
  document.querySelector("#clubVolunteerHint").textContent =
    VOL.hint ?? "";
  document.querySelector("#clubVolunteerStatus").textContent =
    volStatus;
  const focusedSearch = document.activeElement
    === body.querySelector("[data-vol-search]");
  body.replaceChildren();
  const line = (text, cls = "club-announcement-meta") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text ?? "";
    body.append(el); return el;
  };
  const head = (text) => line(text, "club-event-group");
  const button = (label, onClick) => {
    const el = document.createElement("button");
    el.type = "button"; el.className = "club-interest-btn";
    el.textContent = label ?? "";
    el.addEventListener("click", onClick); return el;
  };
  if (!volLoaded && !volFailed) { line(VOL.loading); return; }
  if (volFailed && !volLoaded) { line(VOL.failed); return; }
  const clubName = new Map(clubs.map((club) =>
    [clubSlug(club[1]), club[1]]));
  const field = (labelText, input) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, input); return label;
  };
  const textInput = (value, placeholder, max) => {
    const input = document.createElement("input");
    input.type = "text"; input.autocomplete = "off";
    input.value = value ?? ""; input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    return input;
  };
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  const dateLabel = (date) => {
    const parsed = new Date(`${date}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? date ?? ""
      : parsed.toLocaleDateString(undefined, { weekday: "short",
          day: "numeric", month: "short", year: "numeric" });
  };
  // Create form
  const form = document.createElement("form");
  form.className = "club-event-form";
  form.addEventListener("submit", (e) => e.preventDefault());
  const clubSelect = document.createElement("select");
  clubs.forEach((club) => {
    const option = document.createElement("option");
    option.value = clubSlug(club[1]); option.textContent = club[1];
    clubSelect.append(option);
  });
  if (volDraft.club) clubSelect.value = volDraft.club;
  const titleInput = textInput(volDraft.title,
    VOL.titlePlaceholder, VOL.maxTitle);
  const dateInput = document.createElement("input");
  dateInput.type = "date"; dateInput.value = volDraft.date;
  const placeInput = textInput(volDraft.place,
    VOL.placePlaceholder, VOL.maxPlace);
  const noteInput = textInput(volDraft.note,
    VOL.notePlaceholder, VOL.maxNote);
  const shiftRows = [];
  const syncDraft = () => { volDraft = {
    club: clubSelect.value, title: titleInput.value,
    date: dateInput.value, place: placeInput.value,
    note: noteInput.value,
    shifts: shiftRows.map((row) => ({ role: row.role.value,
      start: row.start.value, end: row.end.value,
      slots: Number(row.slots.value) })) }; };
  form.addEventListener("input", syncDraft);
  form.append(field(VOL.clubLabel, clubSelect),
    field(VOL.titleLabel, titleInput),
    field(VOL.dateLabel, dateInput),
    field(VOL.placeLabel, placeInput),
    field(VOL.noteLabel, noteInput));
  volDraft.shifts.forEach((shift, index) => {
    const role = textInput(shift.role, VOL.rolePlaceholder,
      VOL.maxRole);
    const start = document.createElement("input");
    start.type = "time"; start.value = shift.start ?? "";
    const end = document.createElement("input");
    end.type = "time"; end.value = shift.end ?? "";
    const slots = document.createElement("input");
    slots.type = "number"; slots.min = VOL.minSlots ?? 1;
    slots.max = VOL.maxSlots ?? 50;
    slots.value = shift.slots ?? VOL.minSlots ?? 1;
    shiftRows.push({ role, start, end, slots });
    form.append(field(VOL.roleLabel, role),
      field(VOL.startLabel, start), field(VOL.endLabel, end),
      field(VOL.slotsLabel, slots));
    if (volDraft.shifts.length > 1) {
      form.append(button(VOL.removeShift, () => {
        syncDraft(); volDraft.shifts.splice(index, 1);
        renderVolunteer();
      }));
    }
  });
  if (volDraft.shifts.length < (VOL.maxShifts ?? 12)) {
    form.append(button(VOL.addShift, () => {
      syncDraft();
      volDraft.shifts.push({ role: "", start: "", end: "",
        slots: VOL.minSlots ?? 1 });
      renderVolunteer();
    }));
  }
  form.append(button(VOL.create, () => { syncDraft();
    void volAction((supabase) => supabase.rpc(
      RPCS.createClubVolunteerCall, {
        p_club_slug: volDraft.club,
        p_title: volDraft.title.trim(),
        p_event_date: volDraft.date || null,
        p_place: volDraft.place.trim() || null,
        p_note: volDraft.note.trim() || null,
        p_shifts: volDraft.shifts.map((shift) => ({
          role: shift.role.trim(), start: shift.start || null,
          end: shift.end || null, slots: shift.slots })) }),
      (data) => {
        if (data?.ok) volDraft = { club: "", title: "",
          date: "", place: "", note: "",
          shifts: [{ role: "", start: "", end: "",
            slots: VOL.minSlots ?? 1 }] };
        return data?.ok ? VOL.created : VOL.createFailed;
      }); }));
  body.append(form);
  // Search
  const searchRow = document.createElement("div");
  searchRow.className = "club-search";
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.setAttribute("data-vol-search", "");
  searchInput.placeholder = VOL.searchPlaceholder ?? "";
  searchInput.setAttribute("aria-label", VOL.searchLabel ?? "");
  searchInput.maxLength = VOL.searchMaxLength ?? 80;
  searchInput.value = volSearch;
  searchInput.addEventListener("input", () => {
    volSearch = searchInput.value; renderVolunteer();
  });
  searchRow.append(searchInput);
  body.append(searchRow);
  const clubOptions = volClubFilterEnabled
    ? volunteerClubFilterOptions(volCalls,
        clubs.map((club) => clubSlug(club[1]))) : [];
  if (!clubOptions.includes(volClubFilter)) volClubFilter = "all";
  if (volClubFilterEnabled && clubOptions.length) {
    const filterRow = document.createElement("div");
    filterRow.className = "club-interest-row";
    const filterLabel = document.createElement("span");
    filterLabel.className = "club-announcement-meta";
    filterLabel.textContent = VOL_CLUB_FILTER.label ?? "";
    filterRow.append(filterLabel);
    const choices = [["all", VOL_CLUB_FILTER.allLabel],
      ...clubOptions.map((slug) =>
        [slug, clubName.get(slug) ?? slug])];
    choices.forEach(([value, label]) => {
      const choice = button(label, () => {
        if (volClubFilter === value) return;
        volClubFilter = value;
        renderVolunteer();
        void loadSupabase().then((supabase) => supabase.rpc(
          RPCS.recordClubsVolunteerClubFilter))
          .then(() => {}, () => {});
      });
      choice.setAttribute("aria-pressed",
        String(volClubFilter === value));
      filterRow.append(choice);
    });
    body.append(filterRow);
  }
  const shown = filterVolunteerCalls(
    volClubFilterEnabled
      ? filterVolunteerByClub(volCalls, volClubFilter)
      : volCalls, volSearch, clubName);
  const sections = buildVolunteerSections(shown);
  if (volSearch.trim() && !shown.length) line(VOL.searchEmpty);
  else if (volClubFilterEnabled && volClubFilter !== "all"
      && !shown.length) line(VOL_CLUB_FILTER.empty);
  const signupAction = (shiftId, action, done) =>
    void volAction((supabase) => supabase.rpc(
      RPCS.actClubVolunteerSignup,
      { p_shift: shiftId, p_action: action }),
      (data) => (data?.ok ? done : VOL.manageFailed));
  const renderCall = (call) => {
    const article = document.createElement("article");
    article.className = "club-planner-item";
    const add = (el) => { article.append(el); return el; };
    const p = (text, cls = "club-announcement-meta") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text ?? "";
      return add(el);
    };
    const h = document.createElement("h3");
    h.textContent = fill(VOL.callLine, { title: call.title,
      club: clubName.get(call.clubSlug) ?? call.clubSlug });
    add(h);
    p(fill(VOL.whenLine, { date: dateLabel(call.date),
      place: call.place ? ` · ${call.place}` : "" })
      + (call.status === "closed" ? ` · ${VOL.closedTag}` : ""));
    if (call.organizerUsername) p(fill(VOL.byLine,
      { username: call.organizerUsername }));
    if (call.note) p(call.note);
    (call.shifts ?? []).forEach((shift) => {
      const left = volunteerSlotsLeft(shift);
      const row = document.createElement("p");
      row.className = "club-announcement-meta";
      const text = document.createElement("span");
      text.textContent = fill(VOL.shiftLine, { role: shift.role,
        start: String(shift.start ?? "").slice(0, 5),
        end: String(shift.end ?? "").slice(0, 5) })
        + ` · ${left > 0 ? fill(VOL.slotsLeft,
            { left, slots: shift.slots }) : VOL.fullTag}`
        + (shift.mySignup ? ` · ${volunteerStatusLabel(
            shift.mySignup.status)}` : "");
      row.append(text);
      const mine = shift.mySignup;
      const active = mine && ["pending", "approved"]
        .includes(mine.status);
      if (!call.isOrganizer && call.status === "open"
          && !active) {
        row.append(button(VOL.signUp, () =>
          signupAction(shift.id, "signup", VOL.signedUp)));
      }
      if (active) {
        row.append(button(VOL.withdraw, () =>
          signupAction(shift.id, "withdraw", VOL.withdrawn)));
      }
      add(row);
    });
    if (call.isOrganizer) {
      p(VOL.signupsTitle, "club-event-group");
      if (!(call.signups ?? []).length) p(VOL.signupsEmpty);
      (call.signups ?? []).forEach((row) => {
        const el = document.createElement("p");
        el.className = "club-announcement-meta";
        const text = document.createElement("span");
        text.textContent = fill(VOL.signupLine, {
          username: row.username ?? "", role: row.role,
          status: volunteerStatusLabel(row.status) });
        el.append(text);
        const act = (action, label, done) =>
          el.append(button(label, () => void volAction(
            (supabase) => supabase.rpc(
              RPCS.actClubVolunteerSignup,
              { p_signup: row.id, p_action: action }),
            (data) => (data?.ok ? done : VOL.manageFailed))));
        if (row.status === "pending") {
          act("approve", VOL.approve, VOL.approved);
          act("decline", VOL.decline, VOL.declined);
        }
        if (row.status === "approved") {
          act("checked_in", VOL.checkIn, VOL.checkedIn);
          act("no_show", VOL.noShow, VOL.noShowDone);
        }
        add(el);
      });
      if (call.status === "open") {
        const actions = document.createElement("div");
        actions.className = "club-interest-row";
        actions.append(button(VOL.closeCall, () => {
          if (!window.confirm(VOL.closeConfirm)) return;
          void volAction((supabase) => supabase.rpc(
            RPCS.actClubVolunteerCall,
            { p_call: call.id, p_action: "close" }),
            (data) => (data?.ok ? VOL.closed
              : VOL.closeFailed));
        }));
        add(actions);
      }
    }
    body.append(article);
  };
  const section = (title, list, empty) => {
    head(title);
    if (!list.length) line(empty);
    list.forEach(renderCall);
  };
  section(VOL.openTitle, sections.open, VOL.openEmpty);
  section(VOL.mineTitle, sections.mine, VOL.mineEmpty);
  section(VOL.organisingTitle, sections.organising,
    VOL.organisingEmpty);
  head(VOL.myShiftsTitle);
  if (!sections.myShifts.length) line(VOL.myShiftsEmpty);
  sections.myShifts.forEach(({ call, shift, signup }) => {
    const row = document.createElement("p");
    row.className = "club-announcement-meta";
    const text = document.createElement("span");
    text.textContent = fill(VOL.myShiftLine, {
      title: call.title,
      club: clubName.get(call.clubSlug) ?? call.clubSlug,
      date: dateLabel(call.date), role: shift.role,
      start: String(shift.start ?? "").slice(0, 5),
      end: String(shift.end ?? "").slice(0, 5),
      status: volunteerStatusLabel(signup.status) });
    row.append(text);
    if (["pending", "approved"].includes(signup.status)) {
      row.append(button(VOL.withdraw, () =>
        signupAction(shift.id, "withdraw", VOL.withdrawn)));
    }
    body.append(row);
  });
  if (focusedSearch) {
    const again = body.querySelector("[data-vol-search]");
    if (again) { again.focus();
      again.setSelectionRange(again.value.length,
        again.value.length); }
  }
}
async function refreshVolunteer(supabase) {
  if (!volEnabled || !interestUserId) return false;
  renderVolunteer();
  const countView = !volCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myClubVolunteerShifts, { p_count_view: countView });
  if (error || !data) { volFailed = true; renderVolunteer();
    return false; }
  if (countView) volCounted = true;
  volEnabled = data.enabled !== false;
  volCalls = Array.isArray(data.calls) ? data.calls : [];
  volLoaded = true; volFailed = false;
  renderVolunteer();
  return true;
}


// Equipment inventory (CLUBS.equipment): organiser lists
// equipment for a central club, signed-in people request
// to borrow, organiser approves/declines, borrower
// confirms received and marks returned, organiser
// confirms the return. Pure helpers (unit-tested by
// extraction): availability, status label, sections,
// search.
const EQUIP = CLUBS.equipment ?? {};
function equipmentAvailable(item) {
  return Math.max(0, item?.available ?? 0);
}
function equipmentStatusLabel(status) {
  return EQUIP.statusLabels?.[status] ?? status ?? "";
}
function buildEquipmentSections(items, loans) {
  const itemList = [...(items ?? [])];
  const loanList = [...(loans ?? [])];
  return {
    browse: itemList.filter((item) =>
      item.status === "active"),
    mine: loanList.filter((loan) => loan.isBorrower),
    organising: itemList.filter((item) =>
      item.isOrganiser),
    loans: loanList.filter((loan) =>
      (EQUIP.loanStatuses ?? []).includes(loan.status)),
  };
}
function equipmentMatchesSearch(values, query) {
  const needle = String(query ?? "").trim()
    .toLocaleLowerCase().replace(/^@/, "");
  if (!needle) return true;
  return (values ?? []).some((value) =>
    String(value ?? "").toLocaleLowerCase()
      .replace(/^@/, "").includes(needle));
}
function filterEquipmentItems(items, query, clubName,
    categoryLabel) {
  return (items ?? []).filter((item) =>
    equipmentMatchesSearch([
      clubName?.get(item.clubSlug), item.clubSlug,
      item.name, categoryLabel?.get(item.category),
      item.category, item.organiserUsername,
      item.conditionNote], query));
}
// Category filter (CLUBS.equipment.categoryFilter):
// plain All plus the central categories present in the
// inventory, composing with lists and search. Pure
// helpers (unit-tested by extraction).
function equipmentCategoryFilterOptions(items, loans,
    categories) {
  const present = new Set([
    ...(items ?? []).map((item) => item?.category),
    ...(loans ?? []).map((loan) => loan?.category),
  ].filter(Boolean));
  return (categories ?? []).filter(([value]) =>
    present.has(value));
}
function equipmentMatchesCategory(row, categoryFilter) {
  if (!categoryFilter || categoryFilter === "all") {
    return true;
  }
  return row?.category === categoryFilter;
}
function filterEquipmentLoans(loans, query, clubName,
    categoryLabel) {
  return (loans ?? []).filter((loan) =>
    equipmentMatchesSearch([
      clubName?.get(loan.clubSlug), loan.clubSlug,
      loan.itemName, categoryLabel?.get(loan.category),
      loan.category, loan.borrowerUsername,
      loan.organiserUsername, loan.note], query));
}
let equipEnabled = true;
let equipLoaded = false;
let equipFailed = false;
let equipCounted = false;
let equipItems = [];
let equipLoans = [];
let equipStatus = "";
let equipSearch = "";
let equipCategoryFilter = "all";
let equipCategoryFilterEnabled = true;
let equipChannel = null;
let equipEditingId = null;
let equipDraft = { club: "", name: "", category: "",
  quantity: EQUIP.minQuantity ?? 1, condition: "" };
const equipBorrowDrafts = new Map();
async function equipAction(run, done) {
  try {
    const supabase = await loadSupabase();
    const { data, error } = await run(supabase);
    if (error || data?.ok === false) throw error ?? new Error("no");
    equipStatus = done(data);
    equipLoaded = false;
    await refreshEquipment(supabase);
  } catch {
    equipStatus = done(null);
    renderEquipment();
  }
}
function renderEquipment() {
  const wrap = document.querySelector("#clubEquipment");
  const body = document.querySelector("#clubEquipmentBody");
  if (!wrap || !body) return;
  wrap.hidden = !equipEnabled || !interestUserId;
  if (wrap.hidden) return;
  document.querySelector("#clubEquipmentTitle").textContent =
    EQUIP.title ?? "";
  document.querySelector("#clubEquipmentHint").textContent =
    EQUIP.hint ?? "";
  document.querySelector("#clubEquipmentStatus").textContent =
    equipStatus;
  const focusedSearch = document.activeElement
    === body.querySelector("[data-equip-search]");
  body.replaceChildren();
  const line = (text, cls = "club-announcement-meta") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text ?? "";
    body.append(el); return el;
  };
  const head = (text) => line(text, "club-event-group");
  const button = (label, onClick) => {
    const el = document.createElement("button");
    el.type = "button"; el.className = "club-interest-btn";
    el.textContent = label ?? "";
    el.addEventListener("click", onClick); return el;
  };
  if (!equipLoaded && !equipFailed) { line(EQUIP.loading); return; }
  if (equipFailed && !equipLoaded) { line(EQUIP.failed); return; }
  const clubName = new Map(clubs.map((club) =>
    [clubSlug(club[1]), club[1]]));
  const categoryLabel = new Map(EQUIP.categories ?? []);
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  const dateLabel = (date) => {
    const parsed = new Date(`${date}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? date ?? ""
      : parsed.toLocaleDateString(undefined, { weekday: "short",
          day: "numeric", month: "short", year: "numeric" });
  };
  const field = (labelText, input) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, input); return label;
  };
  const textInput = (value, placeholder, max) => {
    const input = document.createElement("input");
    input.type = "text"; input.autocomplete = "off";
    input.value = value ?? ""; input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    return input;
  };
  const loanAction = (loan, action, done) =>
    void equipAction((supabase) => supabase.rpc(
      RPCS.actClubEquipmentLoan,
      { p_loan: loan.id, p_action: action }),
      (data) => (data?.ok ? done : EQUIP.actionFailed));
  const renderLoan = (loan, parent) => {
    const row = document.createElement("p");
    row.className = "club-announcement-meta";
    const text = document.createElement("span");
    text.textContent = fill(EQUIP.loanLine, {
      quantity: loan.quantity, item: loan.itemName,
      club: clubName.get(loan.clubSlug) ?? loan.clubSlug,
      date: dateLabel(loan.returnBy),
      status: equipmentStatusLabel(loan.status) })
      + ` · ${fill(EQUIP.loanPeopleLine, {
          borrower: loan.borrowerUsername,
          organiser: loan.organiserUsername })}`
      + (loan.note ? ` · ${loan.note}` : "");
    row.append(text);
    const act = (action, label, done) =>
      row.append(button(label, () =>
        loanAction(loan, action, done)));
    if (loan.isOrganiser && loan.status === "requested") {
      act("approve", EQUIP.approve, EQUIP.approved);
      act("decline", EQUIP.decline, EQUIP.declined);
    }
    if (loan.isBorrower
        && ["requested", "approved"].includes(loan.status)) {
      act("cancel", EQUIP.cancel, EQUIP.cancelled);
    }
    if (loan.isBorrower && loan.status === "approved") {
      act("received", EQUIP.confirmReceived,
        EQUIP.receivedDone);
    }
    if (loan.isBorrower && loan.status === "received") {
      act("mark_returned", EQUIP.markReturned,
        EQUIP.returnMarkedDone);
    }
    if (loan.isOrganiser
        && loan.status === "return_marked") {
      act("confirm_return", EQUIP.confirmReturn,
        EQUIP.returnConfirmedDone);
    }
    parent.append(row);
  };
  // Add / edit form
  const form = document.createElement("form");
  form.className = "club-event-form";
  form.addEventListener("submit", (e) => e.preventDefault());
  const clubSelect = document.createElement("select");
  clubs.forEach((club) => {
    const option = document.createElement("option");
    option.value = clubSlug(club[1]); option.textContent = club[1];
    clubSelect.append(option);
  });
  if (equipDraft.club) clubSelect.value = equipDraft.club;
  const nameInput = textInput(equipDraft.name,
    EQUIP.namePlaceholder, EQUIP.maxName);
  const categorySelect = document.createElement("select");
  (EQUIP.categories ?? []).forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value; option.textContent = label;
    categorySelect.append(option);
  });
  if (equipDraft.category) {
    categorySelect.value = equipDraft.category;
  }
  const quantityInput = document.createElement("input");
  quantityInput.type = "number";
  quantityInput.min = EQUIP.minQuantity ?? 1;
  quantityInput.max = EQUIP.maxQuantity ?? 100;
  quantityInput.value = equipDraft.quantity
    ?? EQUIP.minQuantity ?? 1;
  const conditionInput = textInput(equipDraft.condition,
    EQUIP.conditionPlaceholder, EQUIP.maxCondition);
  const syncDraft = () => { equipDraft = {
    club: clubSelect.value, name: nameInput.value,
    category: categorySelect.value,
    quantity: Number(quantityInput.value),
    condition: conditionInput.value }; };
  form.addEventListener("input", syncDraft);
  form.append(field(EQUIP.clubLabel, clubSelect),
    field(EQUIP.nameLabel, nameInput),
    field(EQUIP.categoryLabel, categorySelect),
    field(EQUIP.quantityLabel, quantityInput),
    field(EQUIP.conditionLabel, conditionInput));
  const resetDraft = () => {
    equipEditingId = null;
    equipDraft = { club: "", name: "", category: "",
      quantity: EQUIP.minQuantity ?? 1, condition: "" };
  };
  form.append(button(
    equipEditingId ? EQUIP.saveItem : EQUIP.addItem, () => {
      syncDraft();
      const args = {
        p_club_slug: equipDraft.club,
        p_name: equipDraft.name.trim(),
        p_category: equipDraft.category
          || categorySelect.value,
        p_quantity: equipDraft.quantity,
        p_condition_note: equipDraft.condition.trim() || null };
      if (equipEditingId) {
        const itemId = equipEditingId;
        void equipAction((supabase) => supabase.rpc(
          RPCS.actClubEquipmentItem,
          { p_item: itemId, p_action: "edit", ...args }),
          (data) => {
            if (data?.ok) resetDraft();
            return data?.ok ? EQUIP.saved : EQUIP.editFailed;
          });
      } else {
        void equipAction((supabase) => supabase.rpc(
          RPCS.createClubEquipmentItem, args),
          (data) => {
            if (data?.ok) resetDraft();
            return data?.ok ? EQUIP.added : EQUIP.addFailed;
          });
      }
    }));
  if (equipEditingId) {
    form.append(button(EQUIP.cancelEdit, () => {
      resetDraft(); renderEquipment();
    }));
  }
  body.append(form);
  // Search
  const searchRow = document.createElement("div");
  searchRow.className = "club-search";
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.setAttribute("data-equip-search", "");
  searchInput.placeholder = EQUIP.searchPlaceholder ?? "";
  searchInput.setAttribute("aria-label",
    EQUIP.searchLabel ?? "");
  searchInput.maxLength = EQUIP.searchMaxLength ?? 80;
  searchInput.value = equipSearch;
  searchInput.addEventListener("input", () => {
    equipSearch = searchInput.value; renderEquipment();
  });
  searchRow.append(searchInput);
  body.append(searchRow);
  const categoryOptions = equipCategoryFilterEnabled
    ? equipmentCategoryFilterOptions(equipItems,
        equipLoans, EQUIP.categories ?? []) : [];
  if (!categoryOptions.some(([value]) =>
      value === equipCategoryFilter)) {
    equipCategoryFilter = "all";
  }
  if (equipCategoryFilterEnabled && categoryOptions.length) {
    const filterRow = document.createElement("div");
    filterRow.className = "club-interest-row";
    filterRow.setAttribute("aria-label",
      EQUIP.categoryFilter?.label ?? "");
    const filterLabel = document.createElement("span");
    filterLabel.className = "club-announcement-meta";
    filterLabel.textContent =
      EQUIP.categoryFilter?.label ?? "";
    filterRow.append(filterLabel);
    for (const [value, text] of [
        ["all", EQUIP.categoryFilter?.allLabel ?? "All"],
        ...categoryOptions]) {
      const option = button(
        value === equipCategoryFilter
          ? `${text} \u2713` : text, () => {
          if (equipCategoryFilter === value) return;
          equipCategoryFilter = value;
          renderEquipment();
          // Count only; never which category was picked.
          void loadSupabase().then((supabase) =>
            supabase.rpc(
              RPCS.recordClubsEquipmentCategoryFilter))
            .then(() => {}, () => {});
        });
      option.setAttribute("aria-pressed",
        String(value === equipCategoryFilter));
      filterRow.append(option);
    }
    body.append(filterRow);
  }
  const activeCategory = equipCategoryFilterEnabled
    ? equipCategoryFilter : "all";
  const shownItems = filterEquipmentItems(equipItems,
    equipSearch, clubName, categoryLabel)
    .filter((item) =>
      equipmentMatchesCategory(item, activeCategory));
  const shownLoans = filterEquipmentLoans(equipLoans,
    equipSearch, clubName, categoryLabel)
    .filter((loan) =>
      equipmentMatchesCategory(loan, activeCategory));
  const sections = buildEquipmentSections(shownItems,
    shownLoans);
  if (!shownItems.length && !shownLoans.length
      && activeCategory !== "all") {
    line(EQUIP.categoryFilter?.empty ?? EQUIP.searchEmpty);
  } else if (equipSearch.trim() && !shownItems.length
      && !shownLoans.length) line(EQUIP.searchEmpty);
  const renderItem = (item, withRequests) => {
    const article = document.createElement("article");
    article.className = "club-planner-item";
    const add = (el) => { article.append(el); return el; };
    const p = (text, cls = "club-announcement-meta") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text ?? "";
      return add(el);
    };
    const h = document.createElement("h3");
    h.textContent = fill(EQUIP.itemLine, { name: item.name,
      club: clubName.get(item.clubSlug) ?? item.clubSlug })
      + (item.status === "retired"
        ? ` · ${EQUIP.retiredTag}` : "");
    add(h);
    const available = equipmentAvailable(item);
    p(available > 0 || item.status !== "active"
      ? fill(EQUIP.metaLine, {
          category: categoryLabel.get(item.category)
            ?? item.category,
          available, quantity: item.quantity })
      : `${categoryLabel.get(item.category) ?? item.category}`
        + ` · ${EQUIP.noneAvailable}`);
    if (item.organiserUsername) p(fill(EQUIP.byLine,
      { username: item.organiserUsername }));
    if (item.conditionNote) p(fill(EQUIP.conditionLine,
      { note: item.conditionNote }));
    if (!item.isOrganiser && item.status === "active") {
      const draft = equipBorrowDrafts.get(item.id)
        ?? { quantity: EQUIP.minQuantity ?? 1, date: "",
             note: "" };
      const borrowForm = document.createElement("form");
      borrowForm.className = "club-event-form";
      borrowForm.addEventListener("submit",
        (e) => e.preventDefault());
      const qty = document.createElement("input");
      qty.type = "number"; qty.min = EQUIP.minQuantity ?? 1;
      qty.max = item.quantity; qty.value = draft.quantity;
      const date = document.createElement("input");
      date.type = "date"; date.value = draft.date;
      const note = textInput(draft.note,
        EQUIP.notePlaceholder, EQUIP.maxNote);
      const sync = () => equipBorrowDrafts.set(item.id, {
        quantity: Number(qty.value), date: date.value,
        note: note.value });
      borrowForm.addEventListener("input", sync);
      borrowForm.append(
        field(EQUIP.borrowQuantityLabel, qty),
        field(EQUIP.returnByLabel, date),
        field(EQUIP.noteLabel, note),
        button(EQUIP.request, () => {
          sync();
          const saved = equipBorrowDrafts.get(item.id);
          void equipAction((supabase) => supabase.rpc(
            RPCS.requestClubEquipmentLoan, {
              p_item: item.id,
              p_quantity: saved.quantity,
              p_return_by: saved.date || null,
              p_note: saved.note.trim() || null }),
            (data) => {
              if (data?.ok) equipBorrowDrafts.delete(item.id);
              return data?.ok ? EQUIP.requested
                : EQUIP.requestFailed;
            });
        }));
      add(borrowForm);
    }
    if (item.isOrganiser && item.status === "active") {
      const actions = document.createElement("div");
      actions.className = "club-interest-row";
      actions.append(button(EQUIP.editItem, () => {
        equipEditingId = item.id;
        equipDraft = { club: item.clubSlug, name: item.name,
          category: item.category,
          quantity: item.quantity,
          condition: item.conditionNote ?? "" };
        renderEquipment();
        document.querySelector("#clubEquipment")
          ?.scrollIntoView({ behavior: "smooth",
            block: "start" });
      }));
      actions.append(button(EQUIP.retireItem, () => {
        if (!window.confirm(EQUIP.retireConfirm)) return;
        void equipAction((supabase) => supabase.rpc(
          RPCS.actClubEquipmentItem, {
            p_item: item.id, p_action: "retire",
            p_club_slug: null, p_name: null,
            p_category: null, p_quantity: null,
            p_condition_note: null }),
          (data) => (data?.ok ? EQUIP.retired
            : EQUIP.retireFailed));
      }));
      add(actions);
    }
    if (withRequests) {
      p(EQUIP.requestsTitle, "club-event-group");
      const itemLoans = shownLoans.filter((loan) =>
        loan.itemId === item.id);
      if (!itemLoans.length) p(EQUIP.requestsEmpty);
      itemLoans.forEach((loan) => renderLoan(loan, article));
    }
    body.append(article);
  };
  head(EQUIP.browseTitle);
  if (!sections.browse.length) line(EQUIP.browseEmpty);
  sections.browse.forEach((item) => renderItem(item, false));
  head(EQUIP.mineTitle);
  if (!sections.mine.length) line(EQUIP.mineEmpty);
  sections.mine.forEach((loan) => renderLoan(loan, body));
  head(EQUIP.organisingTitle);
  if (!sections.organising.length) line(EQUIP.organisingEmpty);
  sections.organising.forEach((item) =>
    renderItem(item, true));
  head(EQUIP.loansTitle);
  if (!sections.loans.length) line(EQUIP.loansEmpty);
  sections.loans.forEach((loan) => renderLoan(loan, body));
  if (focusedSearch) {
    const again = body.querySelector("[data-equip-search]");
    if (again) { again.focus();
      again.setSelectionRange(again.value.length,
        again.value.length); }
  }
}
async function refreshEquipment(supabase) {
  if (!equipEnabled || !interestUserId) return false;
  renderEquipment();
  const countView = !equipCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myClubEquipment, { p_count_view: countView });
  if (error || !data) { equipFailed = true;
    renderEquipment(); return false; }
  if (countView) equipCounted = true;
  equipEnabled = data.enabled !== false;
  equipItems = Array.isArray(data.items) ? data.items : [];
  equipLoans = Array.isArray(data.loans) ? data.loans : [];
  equipLoaded = true; equipFailed = false;
  renderEquipment();
  return true;
}

// Personal club diary (CLUBS.diary): own private activity log
// per club, interested-clubs summary, upcoming planner events
// and monthly summary. Pure builder (unit-tested by
// extraction): summary lines from server summary + own
// interest/plans + own upcoming events.
function buildClubDiarySummaryLines(summary, clubName) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [];
  if (summary && summary.total) {
    lines.push(fill(DIARY.summaryLine, {
      month: summary.monthEntries ?? 0,
      monthPlural: summary.monthEntries === 1 ? "y" : "ies",
      total: summary.total ?? 0, clubs: summary.clubsLogged ?? 0 }));
    if (summary.mostClubSlug) lines.push(fill(DIARY.mostLine, {
      club: clubName.get(summary.mostClubSlug) ?? summary.mostClubSlug,
      count: summary.mostClubCount ?? 0 }));
    if (summary.lastDate) {
      const last = new Date(`${summary.lastDate}T00:00:00`);
      lines.push(fill(DIARY.lastLine, { date:
        Number.isNaN(last.getTime()) ? summary.lastDate
          : last.toLocaleDateString(undefined,
              { day: "numeric", month: "short", year: "numeric" }) }));
    }
  }
  return lines;
}
function buildClubDiaryLines(summary, digest, upcoming, clubName) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = buildClubDiarySummaryLines(summary, clubName);
  const statusLabel = new Map(PLANNER.statuses || []);
  lines.push(DIARY.interestedTitle);
  if (digest.length) digest.forEach(({ club, status }) =>
    lines.push(fill(DIARY.interestedLine, { name: club[1],
      status: statusLabel.get(status) || DIARY.noStatus })));
  else lines.push(DIARY.interestedEmpty);
  lines.push(DIARY.upcomingTitle);
  const soon = (upcoming ?? []).slice(0, DIARY.maxUpcoming ?? 5);
  if (soon.length) soon.forEach((row) =>
    lines.push(fill(DIARY.upcomingLine, { title: row.title,
      club: clubName.get(row.club_slug) ?? "",
      when: [row.event_date, clubEventWhen(row.diff),
        row.event_time ? String(row.event_time).slice(0, 5) : ""]
        .filter(Boolean).join(" \u00b7 ") })));
  else lines.push(DIARY.upcomingEmpty);
  return lines;
}
function renderDiary() {
  const wrap = document.querySelector("#clubDiary");
  if (!wrap) return;
  wrap.hidden = !diaryEnabled || !interestUserId;
  if (wrap.hidden) return;
  document.querySelector("#clubDiaryTitle").textContent = DIARY.title ?? "";
  document.querySelector("#clubDiaryHint").textContent = DIARY.hint ?? "";
  const summaryEl = document.querySelector("#clubDiarySummary");
  const form = document.querySelector("#clubDiaryForm");
  const list = document.querySelector("#clubDiaryList");
  const more = document.querySelector("#clubDiaryMore");
  document.querySelector("#clubDiaryStatus").textContent = diaryStatus;
  const copyButton = document.querySelector("#clubDiaryCopy");
  if (copyButton) {
    copyButton.hidden = !diaryCopyEnabled || !diaryLoaded
      || !diaryEntries.length;
    if (!copyButton.dataset.feedback) {
      copyButton.textContent = COPY_DIARY.label ?? "";
    }
  }
  if (!diaryLoaded && !diaryFailed) {
    summaryEl.innerHTML = `<p class="club-announcement-meta">${escapeHtml(DIARY.loading ?? "")}</p>`;
    form.hidden = true; list.innerHTML = ""; more.hidden = true;
    return;
  }
  if (diaryFailed && !diaryLoaded) {
    summaryEl.innerHTML = `<p class="club-announcement-meta">${escapeHtml(DIARY.unavailable ?? "")}</p>`;
    form.hidden = true; list.innerHTML = ""; more.hidden = true;
    return;
  }
  const clubName = new Map(clubs.map((club) =>
    [clubSlug(club[1]), club[1]]));
  const digest = interestEnabled
    ? buildClubPlannerDigest(clubs, myInterest,
        announcementsBySlug, plannerStatusBySlug) : [];
  const todayISO = new Date().toLocaleDateString("en-CA");
  const upcoming = eventPlannerEnabled
    ? buildClubEventPlan(myEvents, todayISO).upcoming : [];
  summaryEl.innerHTML = buildClubDiaryLines(
    diarySummary, digest, upcoming, clubName)
    .map((text) => `<p class="club-announcement-meta">${escapeHtml(text)}</p>`)
    .join("");
  form.hidden = false;
  document.querySelector("#clubDiaryClubLabel").textContent = DIARY.clubLabel;
  document.querySelector("#clubDiaryDateLabel").textContent = DIARY.dateLabel;
  document.querySelector("#clubDiaryNoteLabel").textContent = DIARY.noteLabel;
  document.querySelector("#clubDiaryRoleLabel").textContent = DIARY.roleLabel;
  const select = document.querySelector("#clubDiaryClub");
  select.innerHTML = clubs.map((club) =>
    `<option value="${escapeHtml(clubSlug(club[1]))}">${escapeHtml(club[1])}</option>`).join("");
  if (clubs.some((club) => clubSlug(club[1]) === diaryDraft.club)) {
    select.value = diaryDraft.club;
  }
  diaryDraft.club = select.value;
  const dateInput = document.querySelector("#clubDiaryDate");
  dateInput.value = diaryDraft.date || todayISO;
  diaryDraft.date = dateInput.value;
  const noteInput = document.querySelector("#clubDiaryNote");
  noteInput.placeholder = DIARY.notePlaceholder ?? "";
  noteInput.maxLength = DIARY.maxNote ?? 500;
  noteInput.value = diaryDraft.note;
  const roleInput = document.querySelector("#clubDiaryRole");
  roleInput.placeholder = DIARY.rolePlaceholder ?? "";
  roleInput.maxLength = DIARY.maxRole ?? 60;
  roleInput.value = diaryDraft.role;
  const add = document.querySelector("#clubDiaryAdd");
  if (!add.disabled) add.textContent = diaryEditingId
    ? DIARY.saveChanges : DIARY.addLabel;
  const cancel = document.querySelector("#clubDiaryCancel");
  cancel.hidden = !diaryEditingId;
  cancel.textContent = DIARY.cancelEdit ?? "";
  if (!diaryEntries.length) {
    list.innerHTML = `<p class="club-search-empty">${escapeHtml(DIARY.empty ?? "")}</p>`;
  } else {
    list.innerHTML = diaryEntries.map((row) => {
      const date = new Date(`${row.date}T00:00:00`);
      const dateLabel = Number.isNaN(date.getTime()) ? row.date
        : date.toLocaleDateString(undefined,
            { weekday: "short", day: "numeric", month: "short", year: "numeric" });
      const meta = (DIARY.entryMeta ?? "")
        .replace("{club}", clubName.get(row.clubSlug) ?? row.clubSlug)
        .replace("{date}", dateLabel);
      const role = row.role ? `<p class="club-announcement-meta">${escapeHtml((DIARY.roleLine ?? "").replace("{role}", row.role))}</p>` : "";
      return `<article class="club-planner-item"><h3>${escapeHtml(row.note)}</h3><p class="club-announcement-meta">${escapeHtml(meta)}</p>${role}<div class="club-interest-row"><button type="button" class="club-interest-btn" data-club-diary-edit="${escapeHtml(row.id)}">${escapeHtml(DIARY.editLabel)}</button><button type="button" class="club-interest-btn" data-club-diary-delete="${escapeHtml(row.id)}">${escapeHtml(DIARY.deleteLabel)}</button></div></article>`;
    }).join("");
  }
  more.hidden = diaryTotal <= diaryEntries.length;
  if (!more.hidden) {
    more.textContent = `${DIARY.loadMore} \u00b7 ${(DIARY.showing ?? "")
      .replace("{shown}", diaryEntries.length)
      .replace("{total}", diaryTotal)}`;
  }
}
async function refreshDiary(supabase, append = false) {
  if (!diaryEnabled || !interestUserId) return false;
  try {
    const countView = !diaryCounted && !append;
    const { data, error } = await supabase.rpc(RPCS.myClubDiary, {
      p_limit: DIARY.pageSize ?? 10,
      p_offset: append ? diaryEntries.length : 0,
      p_count_view: countView });
    if (error || !data) throw error ?? new Error("no");
    if (countView) diaryCounted = true;
    diaryEnabled = data.enabled !== false;
    if (data.copyEnabled === false) diaryCopyEnabled = false;
    const entries = Array.isArray(data.entries) ? data.entries : [];
    diaryEntries = append ? diaryEntries.concat(entries) : entries;
    diaryTotal = Number(data.total) || 0;
    diarySummary = data.summary ?? null;
    diaryLoaded = true; diaryFailed = false;
  } catch { diaryFailed = true; }
  renderDiary();
  return diaryLoaded;
}
document.querySelector("#clubDiaryForm")
  ?.addEventListener("input", () => {
    diaryDraft = {
      club: document.querySelector("#clubDiaryClub").value,
      date: document.querySelector("#clubDiaryDate").value,
      note: document.querySelector("#clubDiaryNote").value,
      role: document.querySelector("#clubDiaryRole").value,
    };
  });
document.querySelector("#clubDiaryCancel")
  ?.addEventListener("click", () => {
    diaryEditingId = null;
    diaryDraft = { club: diaryDraft.club, date: "", note: "", role: "" };
    diaryStatus = "";
    renderDiary();
  });
document.querySelector("#clubDiaryForm")
  ?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!diaryEnabled || !interestUserId) return;
    const add = document.querySelector("#clubDiaryAdd");
    if (add.disabled) return;
    if (!diaryDraft.club || !diaryDraft.date
        || !diaryDraft.note.trim()) {
      diaryStatus = DIARY.invalidText;
      renderDiary();
      return;
    }
    add.disabled = true;
    try {
      const supabase = await loadSupabase();
      const { data, error } = await supabase.rpc(
        RPCS.saveClubDiaryEntry, {
          p_id: diaryEditingId, p_club_slug: diaryDraft.club,
          p_date: diaryDraft.date, p_note: diaryDraft.note.trim(),
          p_role: diaryDraft.role.trim() || null });
      if (error || data?.ok === false) throw error ?? new Error("no");
      diaryEditingId = null;
      diaryDraft = { club: diaryDraft.club, date: "", note: "", role: "" };
      diaryStatus = DIARY.addedText;
      diaryLoaded = false;
      await refreshDiary(supabase);
    } catch {
      diaryStatus = DIARY.failedText;
    }
    add.disabled = false;
    renderDiary();
  });
document.querySelector("#clubDiaryList")
  ?.addEventListener("click", async (event) => {
    const editButton = event.target.closest("[data-club-diary-edit]");
    if (editButton) {
      const row = diaryEntries.find((entry) =>
        String(entry.id) === editButton.dataset.clubDiaryEdit);
      if (!row) return;
      diaryEditingId = row.id;
      diaryDraft = { club: row.clubSlug, date: row.date,
        note: row.note, role: row.role ?? "" };
      diaryStatus = "";
      renderDiary();
      return;
    }
    const deleteButton = event.target.closest("[data-club-diary-delete]");
    if (!deleteButton || !interestUserId || deleteButton.disabled) return;
    deleteButton.disabled = true;
    try {
      const supabase = await loadSupabase();
      const { data, error } = await supabase.rpc(
        RPCS.deleteClubDiaryEntry,
        { p_id: deleteButton.dataset.clubDiaryDelete });
      if (error || data?.ok === false) throw error ?? new Error("no");
      if (diaryEditingId === deleteButton.dataset.clubDiaryDelete) {
        diaryEditingId = null;
        diaryDraft = { club: diaryDraft.club, date: "", note: "", role: "" };
      }
      diaryStatus = DIARY.deletedText;
      diaryLoaded = false;
      await refreshDiary(supabase);
    } catch {
      diaryStatus = DIARY.failedText;
      renderDiary();
    }
  });
document.querySelector("#clubDiaryMore")
  ?.addEventListener("click", async () => {
    const supabase = await loadSupabase();
    await refreshDiary(supabase, true);
  });

// Copy club diary (CLUBS.diary.copy): monthly summary +
// recent entries as plain text, clipboard only. Pure
// builder (unit-tested by extraction).
function buildClubDiaryCopyText(summary, entries, total, clubName) {
  const recent = (entries ?? []).slice(0, COPY_DIARY.maxRecent ?? 10);
  const lines = [COPY_DIARY.heading ?? "",
    ...buildClubDiarySummaryLines(summary, clubName), "",
    COPY_DIARY.recentTitle ?? ""];
  for (const row of recent) {
    const date = new Date(`${row.date}T00:00:00`);
    const dateLabel = Number.isNaN(date.getTime()) ? row.date
      : date.toLocaleDateString(undefined,
          { day: "numeric", month: "short", year: "numeric" });
    lines.push((COPY_DIARY.entryLine ?? "")
      .replace("{date}", dateLabel)
      .replace("{club}", clubName.get(row.clubSlug) ?? row.clubSlug)
      .replace("{note}", row.note ?? ""));
    if (row.role) lines.push((DIARY.roleLine ?? "")
      .replace("{role}", row.role));
  }
  if ((total ?? recent.length) > recent.length) {
    lines.push((COPY_DIARY.showing ?? "")
      .replace("{shown}", recent.length)
      .replace("{total}", total));
  }
  return lines.join("\n");
}
document.querySelector("#clubDiaryCopy")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!diaryCopyEnabled || !diaryEnabled || !interestUserId
        || !diaryEntries.length || button.disabled) return;
    const clubName = new Map(clubs.map((club) =>
      [clubSlug(club[1]), club[1]]));
    const recent = diaryEntries.slice(0, COPY_DIARY.maxRecent ?? 10);
    try {
      await navigator.clipboard.writeText(buildClubDiaryCopyText(
        diarySummary, diaryEntries, diaryTotal, clubName));
      button.textContent = COPY_DIARY.copiedLabel;
      loadSupabase()
        .then((supabase) => supabase.rpc(RPCS.recordClubsDiaryCopy,
          { p_entries: recent.length }))
        .catch(() => {});
    } catch {
      button.textContent = COPY_DIARY.failedLabel;
    }
    button.dataset.feedback = "true";
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_DIARY.label ?? "";
    }, COPY_DIARY.feedbackMs);
  });

function render(category) {
  activeCategory = category;
  const categories = category === "all" ? Object.keys(labels) : [category];
  const query = searchEnabled ? searchQuery : "";
  const annQuery = announcementSearchEnabled && announcementsEnabled
    ? announcementSearchQuery : "";
  const annSearchBox = document.querySelector("#clubAnnouncementSearchBox");
  if (annSearchBox) {
    annSearchBox.hidden = !(announcementSearchEnabled
      && announcementsEnabled && interestUserId
      && announcementsBySlug.size);
  }
  const groups = categories.map((type) => ({
    type,
    group: clubs.filter(([clubType]) => clubType === type)
      .filter((club) => clubMatches(club, query))
      .filter((club) => announcementMatches(club, annQuery)),
  })).filter(({ group }) => group.length);
  directory.innerHTML = groups.length ? groups.map(({ type, group }) =>
    `<section class="club-group" aria-labelledby="${type}Clubs"><div class="club-group-heading"><h2 id="${type}Clubs">${labels[type]}</h2></div><div class="club-grid">${group.map(card).join("")}</div></section>`
  ).join("") : `<p class="club-search-empty">${escapeHtml(annQuery ? (ANN_SEARCH.noMatch ?? "") : (SEARCH.noMatch ?? ""))}</p>`;
  count.textContent = ""; // PUBLIC_COUNTS: no public clubs total
  renderPlanner();
  renderEventPlanner();
  renderDiary();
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

const searchBox = document.querySelector("#clubSearchBox");
const searchInput = document.querySelector("#clubSearch");
if (searchBox && searchInput) {
  document.querySelector("#clubSearchLabel").textContent = SEARCH.label ?? "";
  searchInput.placeholder = SEARCH.placeholder ?? "";
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQuery = searchInput.value.trim().toLowerCase();
    render(activeCategory);
      // Count-only, once per visit, query text never recorded.
      if (!searchCounted && searchQuery.length >= (SEARCH.minChars ?? 2)) {
        searchCounted = true;
        void loadSupabase()
          .then((supabase) => supabase.rpc(RPCS.recordClubsSearch))
          .catch(() => {});
      }
    }, SEARCH.debounceMs ?? 400);
  });
}

const annSearchBox = document.querySelector("#clubAnnouncementSearchBox");
const annSearchInput = document.querySelector("#clubAnnouncementSearch");
if (annSearchBox && annSearchInput) {
  document.querySelector("#clubAnnouncementSearchLabel").textContent =
    ANN_SEARCH.label ?? "";
  annSearchInput.placeholder = ANN_SEARCH.placeholder ?? "";
  annSearchInput.addEventListener("input", () => {
    clearTimeout(announcementSearchTimer);
    announcementSearchTimer = setTimeout(() => {
      announcementSearchQuery = annSearchInput.value.trim().toLowerCase();
      render(activeCategory);
      // Count-only, once per visit, query text never recorded.
      if (!announcementSearchCounted
          && announcementSearchQuery.length >= (ANN_SEARCH.minChars ?? 2)) {
        announcementSearchCounted = true;
        void loadSupabase()
          .then((supabase) =>
            supabase.rpc(RPCS.recordClubsAnnouncementSearch))
          .catch(() => {});
      }
    }, ANN_SEARCH.debounceMs ?? 400);
  });
}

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
  const copyAnnButton = event.target.closest("[data-club-announcement-copy]");
  if (copyAnnButton && copyAnnouncementEnabled && announcementsEnabled) {
    const item = (announcementsBySlug.get(copyAnnButton.dataset.clubSlug) || [])
      .find((entry) => String(entry.id) ===
        copyAnnButton.dataset.clubAnnouncementCopy);
    if (!item) return;
    const date = new Date(item.created_at);
    const dateLabel = Number.isNaN(date.getTime()) ? ""
      : date.toLocaleDateString(undefined,
        { day: "numeric", month: "short", year: "numeric" });
    try {
      await navigator.clipboard.writeText(buildAnnouncementCopyText(
        copyAnnButton.dataset.clubName, item, dateLabel));
      copyAnnButton.textContent = COPY_ANN.copiedLabel;
      // Count only (never which club/announcement); fire-and-forget.
      void loadSupabase()
        .then((supabase) => supabase.rpc(RPCS.recordClubsCopyAnnouncement))
        .catch(() => {});
    } catch {
      copyAnnButton.textContent = COPY_ANN.failedLabel;
    }
    setTimeout(() => { copyAnnButton.textContent = COPY_ANN.buttonLabel; },
      COPY_ANN.feedbackMs);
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
      await refreshEvents(supabase);
    } catch {
      interestButton.disabled = false;
      interestButton.textContent = INTEREST.failedLabel;
      setTimeout(() => render(activeCategory), INTEREST.feedbackMs);
    }
    return;
  }
  const copyButton = event.target.closest("[data-club-copy]");
  if (copyButton && copyInfoEnabled) {
    const club = clubs.find((entry) =>
      clubSlug(entry[1]) === copyButton.dataset.clubCopy);
    if (!club) return;
    try {
      await navigator.clipboard.writeText(buildClubCopyText(club));
      copyButton.textContent = COPY_INFO.copiedLabel;
      // Count only (never which club); fire-and-forget.
      void loadSupabase()
        .then((supabase) => supabase.rpc(RPCS.recordClubsCopyInfo))
        .catch(() => {});
    } catch {
      copyButton.textContent = COPY_INFO.failedLabel;
    }
    setTimeout(() => { copyButton.textContent = COPY_INFO.buttonLabel; },
      COPY_INFO.feedbackMs);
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

// Club member directory (v618 BIG): own memberships
// (central club + role) with opt-in visibility to
// signed-in people, search by club/role/@username,
// Message via the same conversation-ensure path as
// People, edit/leave own. No counts shown. Copy
// central in CLUBS.memberDirectory.
const MEMBER_DIR = CLUBS.memberDirectory ?? {};
let memberDirEnabled = true;
let memberDirLoaded = false;
let memberDirFailed = false;
let memberDirMine = [];
let memberDirMembers = [];
let memberDirStatus = "";
let memberDirEditingId = null;
let memberDirSearch = "";
let memberDirRoleFilter = "all";
let memberDirRoleFilterEnabled = true;
let memberDirCounted = false;
let memberDirChannel = null;
let memberDirDraft = { club: "", role: "", visible: false };
// Pure helper (unit-tested by extraction): search
// matches club name, role label or @username.
function memberDirectoryMatches(member, query, clubName,
    roleLabel) {
  const key = String(query ?? "").trim().toLowerCase()
    .replace(/^@+/, "");
  if (!key) return true;
  return [clubName, roleLabel, member?.username,
      member?.clubSlug]
    .some((value) => String(value ?? "").toLowerCase()
      .includes(key));
}
// Role filter (v619 SMALL): All plus the central
// roles present in the shown directory, in central
// order; composing with search.
function memberDirectoryRolesPresent(members, roles) {
  const present = new Set((members ?? [])
    .map((member) => member?.role));
  return (roles ?? []).filter(([id]) => present.has(id));
}
function memberDirectoryMatchesRole(member, filter) {
  return !filter || filter === "all"
    || member?.role === filter;
}
function memberDirRoleLabel(role) {
  return (MEMBER_DIR.roles ?? [])
    .find(([id]) => id === role)?.[1] ?? role ?? "";
}
function memberDirClubName(slug) {
  return clubs.find((club) => clubSlug(club[1]) === slug)?.[1]
    ?? slug ?? "";
}
function renderMemberDirectory() {
  const wrap = document.querySelector("#clubMemberDirectory");
  if (!wrap) return;
  wrap.hidden = !interestUserId;
  if (wrap.hidden) return;
  document.querySelector("#clubMemberDirectoryTitle")
    .textContent = MEMBER_DIR.title ?? "";
  document.querySelector("#clubMemberDirectoryHint")
    .textContent = MEMBER_DIR.hint ?? "";
  document.querySelector("#clubMemberDirectoryStatus")
    .textContent = memberDirStatus;
  const body = document.querySelector("#clubMemberDirectoryBody");
  if (!memberDirLoaded) {
    body.innerHTML = `<p class="club-announcement-meta">${escapeHtml(memberDirFailed ? (MEMBER_DIR.unavailable ?? "") : (MEMBER_DIR.loading ?? ""))}</p>`;
    return;
  }
  if (!body.querySelector("[data-md-skeleton]")) {
    body.innerHTML = `
      <p class="club-announcement-meta" data-md-off></p>
      <form class="club-event-form" data-md-form data-md-skeleton>
        <label><span data-md-club-label></span><select data-md-club></select></label>
        <label><span data-md-role-label></span><select data-md-role></select></label>
        <label><span data-md-visible-label></span><input type="checkbox" data-md-visible></label>
        <button type="submit" class="club-share-btn" data-md-add></button>
        <button type="button" class="club-share-btn" data-md-cancel hidden></button>
      </form>
      <p class="club-announcement-meta" data-md-editing></p>
      <h3 data-md-mine-title></h3>
      <div data-md-mine></div>
      <div data-md-directory>
        <h3 data-md-directory-title></h3>
        <div class="club-search"><label class="sr-only" data-md-search-label></label><input type="search" data-md-search autocomplete="off"></div>
        <div class="club-interest-row" data-md-role-filter></div>
        <div data-md-members></div>
      </div>`;
    const clubSelect = body.querySelector("[data-md-club]");
    clubSelect.innerHTML = clubs.map((club) =>
      `<option value="${escapeHtml(clubSlug(club[1]))}">${escapeHtml(club[1])}</option>`).join("");
    body.querySelector("[data-md-role]").innerHTML =
      (MEMBER_DIR.roles ?? []).map(([id, label]) =>
        `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("");
    if (!memberDirDraft.club) memberDirDraft.club = clubSelect.value;
    if (!memberDirDraft.role) {
      memberDirDraft.role = (MEMBER_DIR.roles ?? [])[0]?.[0] ?? "";
    }
  }
  const q = (sel) => body.querySelector(sel);
  q("[data-md-off]").textContent = memberDirEnabled
    ? "" : (MEMBER_DIR.featureOff ?? "");
  q("[data-md-off]").hidden = memberDirEnabled;
  const form = q("[data-md-form]");
  form.hidden = !memberDirEnabled;
  q("[data-md-club-label]").textContent = MEMBER_DIR.clubLabel ?? "";
  q("[data-md-role-label]").textContent = MEMBER_DIR.roleLabel ?? "";
  q("[data-md-visible-label]").textContent =
    MEMBER_DIR.visibleLabel ?? "";
  q("[data-md-club]").value = memberDirDraft.club;
  q("[data-md-role]").value = memberDirDraft.role;
  q("[data-md-visible]").checked = memberDirDraft.visible;
  q("[data-md-add]").textContent = memberDirEditingId
    ? (MEMBER_DIR.saveLabel ?? "") : (MEMBER_DIR.addLabel ?? "");
  const cancel = q("[data-md-cancel]");
  cancel.hidden = !memberDirEditingId;
  cancel.textContent = MEMBER_DIR.cancelLabel ?? "";
  q("[data-md-editing]").textContent = memberDirEditingId
    ? (MEMBER_DIR.editingLine ?? "") : "";
  q("[data-md-mine-title]").textContent = MEMBER_DIR.mineTitle ?? "";
  q("[data-md-mine]").innerHTML = memberDirMine.length
    ? memberDirMine.map((row) => {
        const line = (MEMBER_DIR.mineLine ?? "")
          .replace("{club}", memberDirClubName(row.clubSlug))
          .replace("{role}", memberDirRoleLabel(row.role));
        const vis = row.visible
          ? MEMBER_DIR.visibleLine : MEMBER_DIR.hiddenLine;
        return `<article class="club-planner-item"><h3>${escapeHtml(line)}</h3><p class="club-announcement-meta">${escapeHtml(vis ?? "")}</p><div class="club-interest-row">${memberDirEnabled ? `<button type="button" class="club-interest-btn" data-md-edit="${escapeHtml(row.id)}">${escapeHtml(MEMBER_DIR.editLabel ?? "")}</button>` : ""}<button type="button" class="club-interest-btn" data-md-leave="${escapeHtml(row.id)}">${escapeHtml(MEMBER_DIR.leaveLabel ?? "")}</button></div></article>`;
      }).join("")
    : `<p class="club-search-empty">${escapeHtml(MEMBER_DIR.mineEmpty ?? "")}</p>`;
  const directory = q("[data-md-directory]");
  directory.hidden = !memberDirEnabled;
  if (!memberDirEnabled) return;
  q("[data-md-directory-title]").textContent =
    MEMBER_DIR.directoryTitle ?? "";
  const search = q("[data-md-search]");
  q("[data-md-search-label]").textContent =
    MEMBER_DIR.searchLabel ?? "";
  search.placeholder = MEMBER_DIR.searchPlaceholder ?? "";
  search.maxLength = MEMBER_DIR.searchMaxLength ?? 80;
  search.setAttribute("aria-label", MEMBER_DIR.searchLabel ?? "");
  if (search.value !== memberDirSearch) {
    search.value = memberDirSearch;
  }
  const roleFilter = MEMBER_DIR.roleFilter ?? {};
  const roleFilterOn = memberDirRoleFilterEnabled;
  if (!roleFilterOn) memberDirRoleFilter = "all";
  const roleRow = q("[data-md-role-filter]");
  if (roleRow) {
    roleRow.hidden = !roleFilterOn;
    roleRow.innerHTML = roleFilterOn
      ? `<span class="club-announcement-meta">${escapeHtml(roleFilter.label ?? "")}</span>`
        + [["all", roleFilter.allLabel ?? "All"],
            ...memberDirectoryRolesPresent(
              memberDirMembers, MEMBER_DIR.roles)]
          .map(([id, label]) =>
            `<button type="button" class="club-interest-btn" data-md-role-filter-btn="${escapeHtml(id)}" aria-pressed="${memberDirRoleFilter === id}">${escapeHtml(memberDirRoleFilter === id ? `${label} \u2713` : label)}</button>`)
          .join("")
      : "";
  }
  const visibleMembers = memberDirMembers.filter((member) =>
    memberDirectoryMatches(member, memberDirSearch,
      memberDirClubName(member.clubSlug),
      memberDirRoleLabel(member.role))
    && memberDirectoryMatchesRole(member,
      roleFilterOn ? memberDirRoleFilter : "all"));
  q("[data-md-members]").innerHTML = visibleMembers.length
    ? visibleMembers.map((member) => {
        const line = (MEMBER_DIR.memberLine ?? "")
          .replace("{username}",
            String(member.username ?? "").replace(/^@+/, ""))
          .replace("{club}", memberDirClubName(member.clubSlug))
          .replace("{role}", memberDirRoleLabel(member.role));
        const action = member.isMe
          ? `<span class="club-announcement-meta">${escapeHtml(MEMBER_DIR.youLabel ?? "")}</span>`
          : `<button type="button" class="club-interest-btn" data-md-message="${escapeHtml(member.userId)}">${escapeHtml(MEMBER_DIR.messageLabel ?? "")}</button>`;
        return `<article class="club-planner-item"><h3>${escapeHtml(line)}</h3><div class="club-interest-row">${action}</div></article>`;
      }).join("")
    : `<p class="club-search-empty">${escapeHtml(memberDirMembers.length ? (roleFilterOn && memberDirRoleFilter !== "all" ? ((MEMBER_DIR.roleFilter ?? {}).empty ?? "") : (MEMBER_DIR.searchEmpty ?? "")) : (MEMBER_DIR.directoryEmpty ?? ""))}</p>`;
}
async function refreshMemberDirectory(supabase) {
  if (!interestUserId) return false;
  try {
    const countView = !memberDirCounted;
    const { data, error } = await supabase.rpc(
      RPCS.clubMemberDirectory, { p_count_view: countView });
    if (error || !data) throw error ?? new Error("no");
    if (countView) memberDirCounted = true;
    memberDirEnabled = data.enabled !== false;
    memberDirRoleFilterEnabled =
      data.roleFilterEnabled !== false;
    if (!memberDirEnabled
        || !memberDirRoleFilterEnabled) {
      memberDirRoleFilter = "all";
    }
    memberDirMine = Array.isArray(data.mine) ? data.mine : [];
    memberDirMembers = Array.isArray(data.members)
      ? data.members : [];
    memberDirLoaded = true;
    memberDirFailed = false;
  } catch { memberDirFailed = true; }
  renderMemberDirectory();
  return memberDirLoaded;
}
document.querySelector("#clubMemberDirectoryBody")
  ?.addEventListener("input", (event) => {
    const body = event.currentTarget;
    if (event.target.matches("[data-md-search]")) {
      memberDirSearch = event.target.value;
      renderMemberDirectory();
      return;
    }
    memberDirDraft = {
      club: body.querySelector("[data-md-club]")?.value ?? "",
      role: body.querySelector("[data-md-role]")?.value ?? "",
      visible: Boolean(
        body.querySelector("[data-md-visible]")?.checked),
    };
  });
document.querySelector("#clubMemberDirectoryBody")
  ?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!memberDirEnabled || !interestUserId) return;
    const add = event.currentTarget.querySelector("[data-md-add]");
    if (add?.disabled) return;
    if (add) add.disabled = true;
    try {
      const supabase = await loadSupabase();
      const { data, error } = await supabase.rpc(
        RPCS.saveClubMembership, {
          p_id: memberDirEditingId,
          p_club_slug: memberDirDraft.club,
          p_role: memberDirDraft.role,
          p_visible: memberDirDraft.visible });
      if (error || data?.ok === false) throw error ?? new Error("no");
      memberDirStatus = memberDirEditingId
        ? MEMBER_DIR.saved : MEMBER_DIR.added;
      memberDirEditingId = null;
      await refreshMemberDirectory(supabase);
    } catch {
      memberDirStatus = MEMBER_DIR.failed ?? "";
      renderMemberDirectory();
    }
    if (add) add.disabled = false;
  });
document.querySelector("#clubMemberDirectoryBody")
  ?.addEventListener("click", async (event) => {
    const roleButton = event.target.closest(
      "[data-md-role-filter-btn]");
    if (roleButton) {
      const value = roleButton.dataset.mdRoleFilterBtn;
      if (memberDirRoleFilter !== value) {
        memberDirRoleFilter = value;
        renderMemberDirectory();
        void loadSupabase().then((supabase) =>
          supabase.rpc(RPCS.recordClubsMemberRoleFilter))
          .catch(() => {});
      }
      return;
    }
    if (event.target.closest("[data-md-cancel]")) {
      memberDirEditingId = null;
      memberDirStatus = "";
      renderMemberDirectory();
      return;
    }
    const editButton = event.target.closest("[data-md-edit]");
    if (editButton) {
      const row = memberDirMine.find((entry) =>
        String(entry.id) === editButton.dataset.mdEdit);
      if (!row) return;
      memberDirEditingId = row.id;
      memberDirDraft = { club: row.clubSlug, role: row.role,
        visible: Boolean(row.visible) };
      memberDirStatus = "";
      renderMemberDirectory();
      return;
    }
    const leaveButton = event.target.closest("[data-md-leave]");
    if (leaveButton && interestUserId && !leaveButton.disabled) {
      if (!window.confirm(MEMBER_DIR.leaveConfirm ?? "")) return;
      leaveButton.disabled = true;
      try {
        const supabase = await loadSupabase();
        const { data, error } = await supabase.rpc(
          RPCS.leaveClubMembership,
          { p_id: leaveButton.dataset.mdLeave });
        if (error || data?.ok === false) {
          throw error ?? new Error("no");
        }
        if (memberDirEditingId === leaveButton.dataset.mdLeave) {
          memberDirEditingId = null;
        }
        memberDirStatus = MEMBER_DIR.left ?? "";
        await refreshMemberDirectory(supabase);
      } catch {
        memberDirStatus = MEMBER_DIR.failed ?? "";
        renderMemberDirectory();
      }
      return;
    }
    const messageButton = event.target.closest("[data-md-message]");
    if (messageButton && interestUserId
        && !messageButton.disabled) {
      messageButton.disabled = true;
      try {
        const supabase = await loadSupabase();
        const peerId = messageButton.dataset.mdMessage;
        const ids = [interestUserId, peerId].sort();
        let { data: conversation, error } = await supabase
          .from(TABLES.directConversations)
          .insert({ user_one: ids[0], user_two: ids[1] })
          .select("id").maybeSingle();
        if (error?.code === "23505") {
          const existing = await supabase
            .from(TABLES.directConversations).select("id")
            .eq("user_one", ids[0]).eq("user_two", ids[1])
            .maybeSingle();
          conversation = existing.data;
          error = existing.error;
        }
        if (error || !conversation) {
          throw error || new Error("no conversation");
        }
        location.href =
          `/people?c=${encodeURIComponent(conversation.id)}`;
      } catch {
        memberDirStatus = MEMBER_DIR.messageFailed ?? "";
        renderMemberDirectory();
      }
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
                    SITE_SETTING_KEYS.clubsCopyInfoEnabled,
                    SITE_SETTING_KEYS.clubsCopyAnnouncementEnabled,
                    SITE_SETTING_KEYS.clubsInterestEnabled,
                    SITE_SETTING_KEYS.clubsAnnouncementsEnabled,
                    SITE_SETTING_KEYS.clubsSearchEnabled,
                    SITE_SETTING_KEYS.clubsAnnouncementSearchEnabled,
                    SITE_SETTING_KEYS.clubsPlannerEnabled,
                    SITE_SETTING_KEYS.clubsCopyPlannerEnabled,
                    SITE_SETTING_KEYS.clubsEventPlannerEnabled,
                    SITE_SETTING_KEYS.clubsCopyEventPlannerEnabled,
                    SITE_SETTING_KEYS.clubsDiaryEnabled,
                    SITE_SETTING_KEYS.clubsDiaryCopyEnabled,
                    SITE_SETTING_KEYS.clubsEventCrewEnabled,
                    SITE_SETTING_KEYS.clubsVolunteerShiftsEnabled,
                    SITE_SETTING_KEYS.clubsVolunteerClubFilterEnabled,
                    SITE_SETTING_KEYS.clubsEquipmentEnabled,
                    SITE_SETTING_KEYS
                      .clubsEquipmentCategoryFilterEnabled,
                    SITE_SETTING_KEYS.clubsMemberDirectoryEnabled,
                    SITE_SETTING_KEYS
                      .clubsMemberDirectoryRoleFilterEnabled]),
      supabase.auth.getSession(),
    ]);
    for (const row of settings.data || []) {
      if (row.value !== "false") continue;
      if (row.key === SITE_SETTING_KEYS.clubsShareEnabled) shareEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsCopyInfoEnabled) copyInfoEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsCopyAnnouncementEnabled) copyAnnouncementEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsInterestEnabled) interestEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsAnnouncementsEnabled) announcementsEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsSearchEnabled) searchEnabled = false;
      if (row.key === SITE_SETTING_KEYS.clubsAnnouncementSearchEnabled) {
        announcementSearchEnabled = false;
        announcementSearchQuery = "";
      }
      if (row.key === SITE_SETTING_KEYS.clubsPlannerEnabled) {
        plannerEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsCopyPlannerEnabled) {
        copyPlannerEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsEventPlannerEnabled) {
        eventPlannerEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsCopyEventPlannerEnabled) {
        copyEventPlannerEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsDiaryEnabled) {
        diaryEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsDiaryCopyEnabled) {
        diaryCopyEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsEventCrewEnabled) {
        crewEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS.clubsVolunteerShiftsEnabled) {
        volEnabled = false;
      }
      if (row.key
          === SITE_SETTING_KEYS.clubsVolunteerClubFilterEnabled) {
        volClubFilterEnabled = false;
        volClubFilter = "all";
      }
      if (row.key === SITE_SETTING_KEYS.clubsEquipmentEnabled) {
        equipEnabled = false;
      }
      if (row.key === SITE_SETTING_KEYS
          .clubsEquipmentCategoryFilterEnabled) {
        equipCategoryFilterEnabled = false;
        equipCategoryFilter = "all";
      }
      if (row.key === SITE_SETTING_KEYS.clubsMemberDirectoryEnabled) {
        memberDirEnabled = false;
        memberDirRoleFilter = "all";
      }
      if (row.key === SITE_SETTING_KEYS
          .clubsMemberDirectoryRoleFilterEnabled) {
        memberDirRoleFilterEnabled = false;
        memberDirRoleFilter = "all";
      }
    }
    if (searchBox) searchBox.hidden = !searchEnabled;
    interestUserId = session.data?.session?.user?.id || null;
    if (interestEnabled && interestUserId) {
      await refreshInterest(supabase);
    }
    if (announcementsEnabled && interestUserId) {
      await refreshAnnouncements(supabase);
    }
    if (plannerEnabled && interestUserId) {
      await refreshPlanner(supabase);
    }
    if (eventPlannerEnabled && interestUserId) {
      await refreshEvents(supabase);
    }
    if (crewEnabled && interestUserId) {
      renderCrew();
      await refreshCrews(supabase);
    }
    if (diaryEnabled && interestUserId) {
      renderDiary();
      await refreshDiary(supabase);
    }
    if (volEnabled && interestUserId) {
      renderVolunteer();
      await refreshVolunteer(supabase);
      if (!volChannel) {
        volChannel = supabase.channel(CHANNELS.clubVolunteerLive)
          .on("postgres_changes", { event: "*",
            schema: "public",
            table: TABLES.clubVolunteerCalls },
            () => { void refreshVolunteer(supabase); })
          .on("postgres_changes", { event: "*",
            schema: "public",
            table: TABLES.clubVolunteerSignups },
            () => { void refreshVolunteer(supabase); })
          .subscribe();
        window.setInterval(() => {
          if (volEnabled && interestUserId
              && document.visibilityState === "visible") {
            void refreshVolunteer(supabase);
          }
        }, VOL.refreshMs ?? 60000);
      }
    }
    if (equipEnabled && interestUserId) {
      renderEquipment();
      await refreshEquipment(supabase);
      if (!equipChannel) {
        equipChannel = supabase.channel(CHANNELS.clubEquipmentLive)
          .on("postgres_changes", { event: "*",
            schema: "public",
            table: TABLES.clubEquipmentItems },
            () => { void refreshEquipment(supabase); })
          .on("postgres_changes", { event: "*",
            schema: "public",
            table: TABLES.clubEquipmentLoans },
            () => { void refreshEquipment(supabase); })
          .subscribe();
        window.setInterval(() => {
          if (equipEnabled && interestUserId
              && document.visibilityState === "visible") {
            void refreshEquipment(supabase);
          }
        }, EQUIP.refreshMs ?? 60000);
      }
    }
    if (interestUserId) {
      renderMemberDirectory();
      await refreshMemberDirectory(supabase);
      if (!memberDirChannel) {
        memberDirChannel = supabase
          .channel(CHANNELS.clubMemberDirectoryLive)
          .on("postgres_changes", { event: "*",
            schema: "public",
            table: TABLES.clubMemberDirectory },
            () => { void refreshMemberDirectory(supabase); })
          .subscribe();
        window.setInterval(() => {
          if (interestUserId
              && document.visibilityState === "visible") {
            void refreshMemberDirectory(supabase);
          }
        }, MEMBER_DIR.refreshMs ?? 30000);
      }
    }
    render(activeCategory);
    // Live audit (v400): own interest state refreshes when the tab
    // returns, so a change on another device shows without reload.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && interestUserId) {
        if (interestEnabled) void refreshInterest(supabase);
        if (announcementsEnabled) void refreshAnnouncements(supabase);
        if (plannerEnabled) void refreshPlanner(supabase);
        if (eventPlannerEnabled) void refreshEvents(supabase);
        if (crewEnabled) void refreshCrews(supabase);
        if (diaryEnabled) void refreshDiary(supabase);
        if (volEnabled) void refreshVolunteer(supabase);
        if (equipEnabled) void refreshEquipment(supabase);
        void refreshMemberDirectory(supabase);
      }
    });
  })
  .catch(() => {});
