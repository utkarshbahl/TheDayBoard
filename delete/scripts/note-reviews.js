// Academics note reviews (v610 BIG): signed-in peer
// note review exchange. Submit your own notes to a
// specific @username or open to volunteers; the
// reviewer accepts or declines, comments in plain
// text and marks reviewed or changes suggested; the
// submitter replies, resolves, reopens or deletes
// their own. Distinct from resource requests and the
// own Notes vault. Copy and limits central in
// ACADEMICS.noteReviews. Signed-out hides the tab (no
// sign-in prompt, no public counts); text is rendered
// with textContent only, links only when http/https.
import { RPCS, TABLES, CHANNELS, SITE_SETTING_KEYS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const NR = ACADEMICS.noteReviews ?? {};
const panel = document.querySelector("#noteReviewsView");
const tab = document.querySelector("#noteReviewsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): which list
  // a review belongs to, search matching, link check.
  function noteReviewInList(review, list) {
    if (!review) return false;
    if (list === "open") {
      return review.status === "open" && !review.mine;
    }
    if (list === "mine") return Boolean(review.mine);
    if (list === "toMe") return Boolean(review.toMe);
    if (list === "resolved") {
      return review.status === "resolved"
        && Boolean(review.mine || review.toMe);
    }
    return false;
  }
  function noteReviewMatchesSearch(review, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [review?.subject, review?.topic, review?.title,
      review?.submitterUsername, review?.reviewerUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Subject filter (v611 SMALL): subjects present in
  // your lists, plain All plus each subject.
  function noteReviewSubjectsPresent(reviews) {
    return [...new Set((reviews ?? [])
      .map((review) => String(review?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }
  function noteReviewMatchesSubject(review, subject) {
    if (!subject || subject === "all") return true;
    return String(review?.subject ?? "").trim() === subject;
  }
  function validNoteReviewUrl(value) {
    try {
      const url = new URL(String(value ?? "").trim());
      return (url.protocol === "https:"
        || url.protocol === "http:")
        && url.hostname.includes(".");
    } catch { return false; }
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-nr-kicker></p><h2></h2></div><p data-nr-hint></p></div>
    <form class="timetable-form" data-nr-form>
      <label><span data-nr-subject-label></span><input name="subject" required data-nr-subject></label>
      <label><span data-nr-topic-label></span><input name="topic" required data-nr-topic></label>
      <label><span data-nr-title-label></span><input name="title" required data-nr-title></label>
      <label><span data-nr-url-label></span><input name="url" type="url" required data-nr-url></label>
      <label><span data-nr-note-label></span><input name="note" data-nr-note></label>
      <label><span data-nr-reviewer-label></span><input name="reviewer" data-nr-reviewer></label>
      <button type="submit" class="timetable-add" data-nr-post></button>
    </form>
    <p class="timetable-status" data-nr-message role="status"></p>
    <p class="timetable-class" data-nr-search-row>
      <label><span data-nr-search-label></span>
      <input type="search" data-nr-search></label>
    </p>
    <p class="timetable-class" data-nr-subject-filter></p>
    <p class="timetable-class" data-nr-lists></p>
    <div class="timetable-week" data-nr-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-nr-kicker]").textContent = NR.kicker ?? "";
  panel.querySelector("h2").textContent = NR.title ?? "";
  q("[data-nr-hint]").textContent = NR.hint ?? "";
  if (tab && NR.tabLabel) tab.textContent = NR.tabLabel;
  const form = q("[data-nr-form]");
  const fields = [
    ["subject", NR.subjectLabel, NR.subjectPlaceholder,
      NR.subjectMaxLength],
    ["topic", NR.topicLabel, NR.topicPlaceholder,
      NR.topicMaxLength],
    ["title", NR.titleLabel, NR.titlePlaceholder,
      NR.titleMaxLength],
    ["url", NR.urlLabel, NR.urlPlaceholder, NR.urlMaxLength],
    ["note", NR.noteLabel, NR.notePlaceholder, NR.noteMaxLength],
    ["reviewer", NR.reviewerLabel, NR.reviewerPlaceholder,
      NR.searchMaxLength],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-nr-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-nr-${name}]`);
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
  }
  const postButton = q("[data-nr-post]");
  postButton.textContent = NR.postLabel ?? "";
  const message = q("[data-nr-message]");
  const searchRow = q("[data-nr-search-row]");
  const searchInput = q("[data-nr-search]");
  q("[data-nr-search-label]").textContent = NR.searchLabel ?? "";
  searchInput.placeholder = NR.searchPlaceholder ?? "";
  searchInput.maxLength = NR.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", NR.searchLabel ?? "");
  const subjectFilterRow = q("[data-nr-subject-filter]");
  const listsRow = q("[data-nr-lists]");
  const list = q("[data-nr-list]");

  let reviews = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "open";
  let searchQuery = "";
  let subjectFilter = "all";
  let subjectFilterEnabled = true;
  let signature = "";
  const commentDrafts = new Map();
  const busy = new Set();

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function note(text) {
    const empty = document.createElement("p");
    empty.className = "timetable-empty";
    empty.textContent = text;
    list.append(empty);
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "timetable-delete";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? NR.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }
  function respond(review, action, doneText) {
    return actionButton(
      NR[`${action}Label`] ?? action,
      () => void runAction(`${action}:${review.id}`,
        RPCS.respondAcademicsNoteReview,
        { p_review_id: review.id, p_action: action },
        doneText, NR.actionFailed),
      busy.has(`${action}:${review.id}`));
  }
  function manage(review, action, doneText) {
    return actionButton(
      NR[`${action}Label`] ?? action,
      () => void runAction(`${action}:${review.id}`,
        RPCS.manageAcademicsNoteReview,
        { p_review_id: review.id, p_action: action },
        doneText, NR.actionFailed),
      busy.has(`${action}:${review.id}`));
  }

  function renderComments(review) {
    const comments = Array.isArray(review.comments)
      ? review.comments : [];
    if (!comments.length) return;
    const head = document.createElement("p");
    head.className = "timetable-class";
    head.textContent = NR.commentsTitle ?? "";
    list.append(head);
    for (const comment of comments) {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const who = document.createElement("span");
      who.textContent = `@${comment.username ?? ""}`;
      const body = document.createElement("span");
      body.textContent = comment.body ?? "";
      line.append(who, body);
      list.append(line);
    }
  }

  function renderCommentForm(review) {
    const wrap = document.createElement("p");
    wrap.className = "timetable-class";
    const label = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = NR.commentLabel ?? "";
    const input = document.createElement("input");
    input.value = commentDrafts.get(review.id) ?? "";
    input.placeholder = NR.commentPlaceholder ?? "";
    input.maxLength = NR.commentMaxLength ?? 500;
    input.setAttribute("aria-label", NR.commentLabel ?? "");
    input.addEventListener("input", () => {
      commentDrafts.set(review.id, input.value);
    });
    label.append(text, input);
    const send = actionButton(NR.commentSendLabel, async () => {
      const body = input.value.trim();
      if (!body || body.length > (NR.commentMaxLength ?? 500)) {
        message.textContent = NR.commentFailed ?? "";
        return;
      }
      const ok = await runAction(`comment:${review.id}`,
        RPCS.commentAcademicsNoteReview,
        { p_review_id: review.id, p_body: body },
        NR.commentSent, NR.commentFailed);
      if (ok) commentDrafts.delete(review.id);
    }, busy.has(`comment:${review.id}`));
    wrap.append(label, send);
    return wrap;
  }

  function render() {
    form.hidden = !enabled;
    searchRow.hidden = !enabled;
    if (!enabled && activeList === "open") activeList = "mine";
    subjectFilterRow.replaceChildren();
    const presentSubjects =
      noteReviewSubjectsPresent(reviews);
    if (subjectFilter !== "all"
        && !presentSubjects.includes(subjectFilter)) {
      subjectFilter = "all";
    }
    subjectFilterRow.hidden = !(enabled
      && subjectFilterEnabled && presentSubjects.length);
    if (enabled && subjectFilterEnabled
        && presentSubjects.length) {
      const SF = NR.subjectFilter ?? {};
      const label = document.createElement("span");
      label.textContent = SF.label ?? "";
      subjectFilterRow.append(label);
      for (const value of ["all", ...presentSubjects]) {
        const text = value === "all"
          ? (SF.allLabel ?? "All") : value;
        const chip = actionButton(
          value === subjectFilter ? `${text} \u2713` : text,
          () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS.recordAcademicsNoteReviewSubjectFilter) {
              void supabase.rpc(
                RPCS.recordAcademicsNoteReviewSubjectFilter)
                .catch(() => {});
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === subjectFilter));
        subjectFilterRow.append(chip);
      }
    }
    listsRow.replaceChildren();
    for (const [value, label] of NR.lists ?? []) {
      if (!enabled && value === "open") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timetable-delete";
      button.textContent = value === activeList
        ? `${label} \u2713` : label;
      button.setAttribute("aria-pressed",
        String(value === activeList));
      button.addEventListener("click", () => {
        activeList = value;
        render();
      });
      listsRow.append(button);
    }
    list.replaceChildren();
    if (!loaded) { note(NR.loading ?? ""); return; }
    if (failed && !reviews.length) {
      note(NR.unavailable ?? "");
      return;
    }
    if (!enabled) note(NR.featureOff ?? "");
    const visible = reviews.filter((review) =>
      noteReviewInList(review, activeList)
      && noteReviewMatchesSubject(review,
        subjectFilterEnabled ? subjectFilter : "all")
      && noteReviewMatchesSearch(review, searchQuery));
    if (!visible.length) {
      note(subjectFilterEnabled && subjectFilter !== "all"
        ? (NR.subjectFilter?.empty ?? NR.emptySearch ?? "")
        : searchQuery.trim()
          ? (NR.emptySearch ?? "")
          : (NR.empty?.[activeList] ?? ""));
      return;
    }
    for (const review of visible) {
      const head = document.createElement("p");
      head.className = "timetable-class";
      const title = document.createElement("strong");
      title.textContent = review.title ?? "";
      const subject = document.createElement("span");
      subject.textContent =
        `${review.subject ?? ""} \u00b7 ${review.topic ?? ""}`;
      const by = document.createElement("span");
      by.textContent = fill(NR.byLine, {
        username: review.submitterUsername ?? "",
      });
      const status = document.createElement("span");
      status.textContent = NR.statusLabels?.[review.status]
        ?? review.status;
      head.append(title, subject, by, status);
      if (review.reviewerUsername) {
        const reviewer = document.createElement("span");
        reviewer.textContent = fill(NR.reviewerLine, {
          username: review.reviewerUsername,
        });
        head.append(reviewer);
      } else if (review.status === "open") {
        const open = document.createElement("span");
        open.textContent = NR.openLine ?? "";
        head.append(open);
      }
      if (validNoteReviewUrl(review.url)) {
        const open = document.createElement("a");
        open.href = review.url;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = NR.openLinkLabel ?? "";
        head.append(open);
      }
      list.append(head);
      if (review.note) {
        const noteEl = document.createElement("p");
        noteEl.className = "timetable-class";
        noteEl.textContent = review.note;
        list.append(noteEl);
      }
      const participant = Boolean(review.mine || review.toMe);
      if (participant) renderComments(review);
      const actions = document.createElement("p");
      actions.className = "timetable-class";
      if (enabled && !review.mine && review.status === "open") {
        const volunteer = respond(review, "accept", NR.accepted);
        volunteer.textContent = NR.volunteerLabel ?? "";
        actions.append(volunteer);
      }
      if (review.toMe && review.status === "requested") {
        if (enabled) {
          actions.append(respond(review, "accept", NR.accepted));
        }
        actions.append(respond(review, "decline", NR.declined));
      }
      if (enabled && review.toMe
          && ["accepted", "changes"].includes(review.status)) {
        actions.append(respond(review, "reviewed", NR.reviewed));
        if (review.status === "accepted") {
          actions.append(respond(review, "changes", NR.changes));
        }
      }
      if (review.mine
          && ["accepted", "reviewed", "changes"]
            .includes(review.status)) {
        actions.append(manage(review, "resolve", NR.resolved));
      }
      if (review.mine
          && ["resolved", "reviewed", "changes", "declined"]
            .includes(review.status)) {
        actions.append(manage(review, "reopen", NR.reopened));
      }
      if (review.mine) {
        actions.append(manage(review, "delete", NR.deleted));
      }
      if (actions.children.length) list.append(actions);
      if (enabled && participant
          && ["accepted", "reviewed", "changes"]
            .includes(review.status)) {
        list.append(renderCommentForm(review));
      }
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        hideAll();
        return;
      }
      const [{ data: result, error }, filterSetting] =
        await Promise.all([
          supabase.rpc(RPCS.myAcademicsNoteReviews,
            { p_count_view: countView }),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS
              .academicsNoteReviewsSubjectFilterEnabled)
            .maybeSingle(),
        ]);
      if (error) throw error;
      subjectFilterEnabled =
        filterSetting?.data?.value !== "false";
      const next = Array.isArray(result?.reviews)
        ? result.reviews : [];
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, subjectFilterEnabled, next]);
      enabled = nextEnabled;
      reviews = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Note reviews could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subject = form.subject.value.trim();
    const topic = form.topic.value.trim();
    const title = form.title.value.trim();
    const url = form.url.value.trim();
    const noteValue = form.note.value.trim();
    const reviewer = form.reviewer.value.trim()
      .replace(/^@+/, "");
    if (!subject || !topic || !title
        || !validNoteReviewUrl(url)
        || subject.length > (NR.subjectMaxLength ?? 80)
        || topic.length > (NR.topicMaxLength ?? 120)
        || title.length > (NR.titleMaxLength ?? 120)
        || url.length > (NR.urlMaxLength ?? 500)
        || noteValue.length > (NR.noteMaxLength ?? 240)) {
      message.textContent = NR.postFailed ?? "";
      return;
    }
    postButton.disabled = true;
    postButton.textContent = NR.postingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.createAcademicsNoteReview, {
        p_subject: subject, p_topic: topic, p_title: title,
        p_url: url, p_note: noteValue,
        p_reviewer_username: reviewer || null,
      });
    postButton.disabled = false;
    postButton.textContent = NR.postLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = NR.postFailed ?? "";
      return;
    }
    form.reset();
    message.textContent = NR.posted ?? "";
    activeList = "mine";
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.academicsNoteReviewsLive
        || "academics-note-reviews-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsNoteReviews },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsNoteReviewComments },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(NR.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
