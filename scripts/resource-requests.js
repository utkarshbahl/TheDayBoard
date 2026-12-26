// Academics resource requests (v579 BIG): signed-in board
// to ask for study material and offer helpful links.
// Distinct from own Resources links and the study room
// board. Copy and limits central in
// ACADEMICS.resourceRequests. Signed-out hides the tab
// (no sign-in prompt, no public counts); text is rendered
// with textContent only, links only when http/https.
import { RPCS, TABLES, CHANNELS, ACADEMICS, SITE_SETTING_KEYS } from "./config.js";
import { supabase } from "./supabase.js";

const RR = ACADEMICS.resourceRequests ?? {};
const RRCF = RR.categoryFilter ?? {};
const panel = document.querySelector("#resourceRequestsView");
const tab = document.querySelector("#resourceRequestsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): which list a
  // request belongs to, search matching, link validation.
  function resourceRequestInList(request, list) {
    if (!request) return false;
    if (list === "open") return request.status === "open" && !request.mine;
    if (list === "mine") return Boolean(request.mine);
    if (list === "helping") return Boolean(request.helping);
    if (list === "fulfilled") {
      return request.status === "fulfilled"
        && Boolean(request.mine || request.helping);
    }
    return false;
  }
  function resourceRequestMatchesSearch(request, query) {
    const key = String(query ?? "").trim().toLowerCase().replace(/^@+/, "");
    if (!key) return true;
    return [request?.subject, request?.topic, request?.category,
      request?.needed, request?.requesterUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Pure category filter (unit-tested by extraction):
  // All, or requests in that central category.
  function filterResourceRequestsByCategory(requests, category) {
    if (!category || category === "all") return requests ?? [];
    return (requests ?? []).filter(
      (request) => request.category === category);
  }
  function validResourceRequestUrl(value) {
    try {
      const url = new URL(String(value ?? "").trim());
      return url.protocol === "https:" || url.protocol === "http:";
    } catch { return false; }
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-rr-kicker></p><h2></h2></div><p data-rr-hint></p></div>
    <form class="timetable-form" data-rr-form>
      <label><span data-rr-subject-label></span><input name="subject" required data-rr-subject></label>
      <label><span data-rr-topic-label></span><input name="topic" required data-rr-topic></label>
      <label><span data-rr-category-label></span><select name="category" data-rr-category></select></label>
      <label><span data-rr-needed-label></span><input name="needed" required data-rr-needed></label>
      <label><span data-rr-note-label></span><input name="note" data-rr-note></label>
      <button type="submit" class="timetable-add" data-rr-post></button>
    </form>
    <p class="timetable-status" data-rr-message role="status"></p>
    <p class="timetable-class" data-rr-search-row>
      <label><span data-rr-search-label></span>
      <input type="search" data-rr-search></label>
    </p>
    <p class="timetable-class" data-rr-category-filter></p>
    <p class="timetable-class" data-rr-lists></p>
    <div class="timetable-week" data-rr-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-rr-kicker]").textContent = RR.kicker ?? "";
  panel.querySelector("h2").textContent = RR.title ?? "";
  q("[data-rr-hint]").textContent = RR.hint ?? "";
  if (tab && RR.tabLabel) tab.textContent = RR.tabLabel;
  const form = q("[data-rr-form]");
  const fields = [
    ["subject", RR.subjectLabel, RR.subjectPlaceholder, RR.subjectMaxLength],
    ["topic", RR.topicLabel, RR.topicPlaceholder, RR.topicMaxLength],
    ["needed", RR.neededLabel, RR.neededPlaceholder, RR.neededMaxLength],
    ["note", RR.noteLabel, RR.notePlaceholder, RR.noteMaxLength],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-rr-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-rr-${name}]`);
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
  }
  q("[data-rr-category-label]").textContent = RR.categoryLabel ?? "";
  const categorySelect = q("[data-rr-category]");
  for (const category of RR.categories ?? []) {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    categorySelect.append(option);
  }
  const postButton = q("[data-rr-post]");
  postButton.textContent = RR.postLabel ?? "";
  const message = q("[data-rr-message]");
  const searchRow = q("[data-rr-search-row]");
  const searchInput = q("[data-rr-search]");
  q("[data-rr-search-label]").textContent = RR.searchLabel ?? "";
  searchInput.placeholder = RR.searchPlaceholder ?? "";
  searchInput.maxLength = RR.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", RR.searchLabel ?? "");
  const categoryFilterRow = q("[data-rr-category-filter]");
  const listsRow = q("[data-rr-lists]");
  const list = q("[data-rr-list]");

  let requests = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "open";
  let activeCategory = "all";
  let categoryFilterEnabled = true;
  let searchQuery = "";
  let signature = "";
  const offerDrafts = new Map();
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
    if (busy.has(key)) return;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? RR.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }

  function renderOffer(request, offer) {
    const line = document.createElement("p");
    line.className = "timetable-class";
    const who = document.createElement("span");
    who.textContent = offer.mine
      ? `${RR.yourOffer ?? ""} · ${RR.offerStatusLabels?.[offer.status] ?? offer.status}`
      : `@${offer.username ?? ""} · ${RR.offerStatusLabels?.[offer.status] ?? offer.status}`;
    line.append(who);
    if (offer.note) {
      const noteEl = document.createElement("span");
      noteEl.textContent = offer.note;
      line.append(noteEl);
    }
    if (validResourceRequestUrl(offer.url)) {
      const open = document.createElement("a");
      open.href = offer.url;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.textContent = RR.openLinkLabel ?? "";
      line.append(open);
    }
    if (request.mine && request.status === "open"
        && offer.status === "offered" && enabled) {
      line.append(actionButton(RR.acceptLabel, () => void runAction(
        `accept:${offer.id}`, RPCS.respondAcademicsResourceRequest,
        { p_request_id: request.id, p_offer_id: offer.id,
          p_action: "accept" },
        RR.accepted, RR.actionFailed), busy.has(`accept:${offer.id}`)));
    }
    if (offer.mine && offer.status === "offered") {
      line.append(actionButton(RR.withdrawLabel, () => void runAction(
        `withdraw:${offer.id}`, RPCS.withdrawAcademicsResourceOffer,
        { p_offer_id: offer.id }, RR.withdrawn, RR.actionFailed),
        busy.has(`withdraw:${offer.id}`)));
    }
    return line;
  }

  function renderOfferForm(request) {
    const wrap = document.createElement("p");
    wrap.className = "timetable-class";
    const draft = offerDrafts.get(request.id) ?? { url: "", note: "" };
    const urlLabel = document.createElement("label");
    const urlText = document.createElement("span");
    urlText.textContent = RR.offerUrlLabel ?? "";
    const urlInput = document.createElement("input");
    urlInput.type = "url";
    urlInput.value = draft.url;
    urlInput.placeholder = RR.offerUrlPlaceholder ?? "";
    urlInput.maxLength = RR.urlMaxLength ?? 500;
    urlInput.setAttribute("aria-label", RR.offerUrlLabel ?? "");
    urlInput.addEventListener("input", () => {
      offerDrafts.set(request.id,
        { ...offerDrafts.get(request.id), url: urlInput.value });
    });
    urlLabel.append(urlText, urlInput);
    const noteLabel = document.createElement("label");
    const noteText = document.createElement("span");
    noteText.textContent = RR.offerNoteLabel ?? "";
    const noteInput = document.createElement("input");
    noteInput.value = draft.note;
    noteInput.placeholder = RR.offerNotePlaceholder ?? "";
    noteInput.maxLength = RR.offerNoteMaxLength ?? 200;
    noteInput.setAttribute("aria-label", RR.offerNoteLabel ?? "");
    noteInput.addEventListener("input", () => {
      offerDrafts.set(request.id,
        { ...offerDrafts.get(request.id), note: noteInput.value });
    });
    noteLabel.append(noteText, noteInput);
    const send = actionButton(RR.offerLabel, async () => {
      const url = urlInput.value.trim();
      const offerNote = noteInput.value.trim();
      if (!validResourceRequestUrl(url)
          || url.length > (RR.urlMaxLength ?? 500)
          || offerNote.length > (RR.offerNoteMaxLength ?? 200)) {
        message.textContent = RR.offerFailed ?? "";
        return;
      }
      send.disabled = true;
      send.textContent = RR.offeringLabel ?? "";
      const ok = await runAction(`offer:${request.id}`,
        RPCS.offerAcademicsResourceRequest,
        { p_request_id: request.id, p_url: url, p_note: offerNote },
        RR.offered, RR.offerFailed);
      if (ok) offerDrafts.delete(request.id);
    }, busy.has(`offer:${request.id}`));
    wrap.append(urlLabel, noteLabel, send);
    return wrap;
  }

  function render() {
    form.hidden = !enabled;
    searchRow.hidden = !enabled;
    if (!enabled && activeList === "open") activeList = "mine";
    categoryFilterRow.replaceChildren();
    categoryFilterRow.hidden = !enabled || !categoryFilterEnabled;
    if (enabled && categoryFilterEnabled) {
      categoryFilterRow.setAttribute("aria-label", RRCF.label ?? "");
      for (const category of [RRCF.allLabel ?? "All",
          ...(RR.categories ?? [])]) {
        const value = category === (RRCF.allLabel ?? "All")
          ? "all" : category;
        const chip = actionButton(
          value === activeCategory ? `${category} \u2713` : category,
          () => {
            if (activeCategory === value) return;
            activeCategory = value;
            render();
            // Count only; never which category was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordAcademicsResourceRequestCategoryFilter))
              .catch(() => {});
          });
        chip.setAttribute("aria-pressed",
          String(activeCategory === value));
        categoryFilterRow.append(chip);
      }
    }
    listsRow.replaceChildren();
    for (const [value, label] of RR.lists ?? []) {
      if (!enabled && value === "open") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timetable-delete";
      button.textContent = value === activeList ? `${label} ✓` : label;
      button.setAttribute("aria-pressed", String(value === activeList));
      button.addEventListener("click", () => {
        activeList = value;
        render();
      });
      listsRow.append(button);
    }
    list.replaceChildren();
    if (!loaded) { note(RR.loading ?? ""); return; }
    if (failed && !requests.length) { note(RR.unavailable ?? ""); return; }
    if (!enabled) note(RR.featureOff ?? "");
    const visible = filterResourceRequestsByCategory(
      requests, enabled && categoryFilterEnabled
        ? activeCategory : "all").filter((request) =>
      resourceRequestInList(request, activeList)
      && (!enabled || activeList !== "open"
        || resourceRequestMatchesSearch(request, searchQuery))
      && (activeList !== "open" || !searchQuery.trim()
        || resourceRequestMatchesSearch(request, searchQuery)));
    if (!visible.length) {
      note(enabled && categoryFilterEnabled
          && activeCategory !== "all"
        ? (RRCF.empty ?? "")
        : searchQuery.trim() && activeList === "open"
          ? (RR.emptySearch ?? "")
          : (RR.empty?.[activeList] ?? ""));
      return;
    }
    for (const request of visible) {
      const head = document.createElement("p");
      head.className = "timetable-class";
      const title = document.createElement("strong");
      title.textContent = `${request.subject} · ${request.topic}`;
      const by = document.createElement("span");
      by.textContent = fill(RR.byLine, {
        username: request.requesterUsername ?? "",
        category: request.category ?? "",
      });
      const status = document.createElement("span");
      status.textContent = RR.statusLabels?.[request.status]
        ?? request.status;
      head.append(title, by, status);
      list.append(head);
      const needed = document.createElement("p");
      needed.className = "timetable-class";
      needed.textContent = fill(RR.neededLine,
        { needed: request.needed ?? "" });
      list.append(needed);
      if (request.note) {
        const noteEl = document.createElement("p");
        noteEl.className = "timetable-class";
        noteEl.textContent = request.note;
        list.append(noteEl);
      }
      const offers = Array.isArray(request.offers) ? request.offers : [];
      if (request.mine && offers.length) {
        const offersHead = document.createElement("p");
        offersHead.className = "timetable-class";
        offersHead.textContent = RR.offersTitle ?? "";
        list.append(offersHead);
      }
      for (const offer of offers) list.append(renderOffer(request, offer));
      if (enabled && !request.mine && request.status === "open"
          && !request.helping) {
        list.append(renderOfferForm(request));
      }
      if (request.mine) {
        const actions = document.createElement("p");
        actions.className = "timetable-class";
        if (request.status === "open") {
          actions.append(actionButton(RR.closeLabel, () => void runAction(
            `close:${request.id}`, RPCS.respondAcademicsResourceRequest,
            { p_request_id: request.id, p_offer_id: null,
              p_action: "close" },
            RR.closed, RR.actionFailed), busy.has(`close:${request.id}`)));
        }
        actions.append(actionButton(RR.deleteLabel, () => void runAction(
          `delete:${request.id}`, RPCS.deleteAcademicsResourceRequest,
          { p_request_id: request.id }, RR.deleted, RR.actionFailed),
          busy.has(`delete:${request.id}`)));
        list.append(actions);
      }
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsResourceRequests, { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.requests) ? result.requests : [];
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify([nextEnabled, next]);
      enabled = nextEnabled;
      requests = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Resource requests could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subject = form.subject.value.trim();
    const topic = form.topic.value.trim();
    const category = categorySelect.value;
    const needed = form.needed.value.trim();
    const noteValue = form.note.value.trim();
    if (!subject || !topic || !needed
        || !(RR.categories ?? []).includes(category)
        || subject.length > (RR.subjectMaxLength ?? 80)
        || topic.length > (RR.topicMaxLength ?? 120)
        || needed.length > (RR.neededMaxLength ?? 200)
        || noteValue.length > (RR.noteMaxLength ?? 200)) {
      message.textContent = RR.postFailed ?? "";
      return;
    }
    postButton.disabled = true;
    postButton.textContent = RR.postingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.createAcademicsResourceRequest, {
        p_subject: subject, p_topic: topic, p_category: category,
        p_needed: needed, p_note: noteValue,
      });
    postButton.disabled = false;
    postButton.textContent = RR.postLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = RR.postFailed ?? "";
      return;
    }
    form.reset();
    message.textContent = RR.posted ?? "";
    activeList = "mine";
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    if (searchQuery.trim()) activeList = "open";
    render();
  });

  render();
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key",
      SITE_SETTING_KEYS.academicsResourceRequestsCategoryFilterEnabled)
    .maybeSingle().then(({ data, error }) => {
      if (error) return;
      categoryFilterEnabled = data?.value !== "false";
      if (!categoryFilterEnabled) activeCategory = "all";
      render();
    }).catch(() => {});
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.academicsResourceRequestsLive
        || "academics-resource-requests-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsResourceRequests },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsResourceRequestOffers },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(RR.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
