// People campus help board (v592 BIG): signed-in panel
// to post a help request, browse and search open
// requests, offer help, and walk a request through
// accept-one, helper marks done and requester confirms;
// either side cancels an accepted request with a reason
// and each side keeps a private note after completion.
// Copy and limits central in PEOPLE.helpBoard.
// Signed-out hides the panel; text is rendered with
// textContent only, @username labels, offer details
// participant-only and notes own-only (the board read
// only returns my offers and my note).
import { RPCS, TABLES, CHANNELS, PEOPLE, SITE_SETTING_KEYS } from "./config.js";
import { supabase } from "./supabase.js";

const HB = PEOPLE.helpBoard ?? {};
const HBCF = HB.categoryFilter ?? {};
const panel = document.querySelector("#peopleHelpBoard");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): which list
  // a request belongs to, and search matching.
  function helpRequestInList(request, list) {
    if (!request) return false;
    if (list === "open") {
      return request.status === "open" && !request.mine;
    }
    if (list === "mine") return Boolean(request.mine);
    if (list === "helping") {
      return Boolean(request.amHelper)
        || ["offered", "accepted"]
          .includes(request.myOfferStatus);
    }
    if (list === "completed") {
      return request.status === "completed"
        && Boolean(request.mine || request.amHelper);
    }
    return false;
  }
  function helpMatchesSearch(request, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [request?.category, request?.title,
      request?.requesterUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }

  // Pure category filter (unit-tested by extraction):
  // All, or requests in that central category.
  function filterHelpByCategory(requests, category) {
    if (!category || category === "all") return requests ?? [];
    return (requests ?? []).filter(
      (request) => request.category === category);
  }

  let requests = [];
  let offers = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "open";
  let activeCategory = "all";
  let categoryFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  const busy = new Set();
  const draft = { category: "", title: "", details: "",
    neededBy: "", place: "" };
  const offerDrafts = new Map();
  const cancelDrafts = new Map();
  const noteDrafts = new Map();

  const line = (text, cls = "people-profile-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "people-profile-close";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, build) => {
    const label = document.createElement("label");
    label.textContent = labelText ?? "";
    label.append(build());
    return label;
  };
  const textInput = (value, placeholder, max, labelText, onInput) => {
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input", () => onInput(input.value));
    return input;
  };
  const dateInput = (value, labelText, onInput) => {
    const input = document.createElement("input");
    input.type = "date";
    input.value = value ?? "";
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input", () => onInput(input.value));
    input.addEventListener("change", () => onInput(input.value));
    return input;
  };
  const selectInput = (options, value, labelText, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  };
  const todayKey = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };
  const validDate = (value) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && value >= todayKey();

  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? HB.actionFailed ?? "";
      render();
      return false;
    }
    statusText = doneText ?? "";
    await load(false, true);
    statusText = doneText ?? "";
    render();
    return true;
  }

  function renderPostForm() {
    const wrap = document.createElement("div");
    if (!draft.category) draft.category = HB.categories?.[0] ?? "";
    wrap.append(
      field(HB.categoryLabel, () => selectInput(
        (HB.categories ?? []).map((c) => [c, c]),
        draft.category, HB.categoryLabel,
        (value) => { draft.category = value; })),
      field(HB.titleLabel, () => textInput(
        draft.title, HB.titlePlaceholder, HB.titleMaxLength,
        HB.titleLabel, (value) => { draft.title = value; })),
      field(HB.detailsLabel, () => textInput(
        draft.details, HB.detailsPlaceholder,
        HB.detailsMaxLength, HB.detailsLabel,
        (value) => { draft.details = value; })),
      field(HB.neededByLabel, () => dateInput(
        draft.neededBy, HB.neededByLabel,
        (value) => { draft.neededBy = value; })),
      field(HB.placeLabel, () => textInput(
        draft.place, HB.placePlaceholder, HB.placeMaxLength,
        HB.placeLabel, (value) => { draft.place = value; })));
    wrap.append(btn(
      busy.has("post") ? HB.postingLabel : HB.postLabel,
      async () => {
        const title = draft.title.trim();
        const details = draft.details.trim();
        const place = draft.place.trim();
        if (!title || !details || !place
            || !(HB.categories ?? []).includes(draft.category)
            || title.length > (HB.titleMaxLength ?? 100)
            || details.length > (HB.detailsMaxLength ?? 500)
            || place.length > (HB.placeMaxLength ?? 100)
            || !validDate(draft.neededBy)) {
          statusText = HB.postFailed ?? "";
          render();
          return;
        }
        const ok = await runAction("post",
          RPCS.createPeopleHelpRequest, {
            p_category: draft.category, p_title: title,
            p_details: details, p_needed_by: draft.neededBy,
            p_place: place,
          }, HB.posted, HB.postFailed);
        if (ok) {
          draft.title = "";
          draft.details = "";
          draft.neededBy = "";
          draft.place = "";
          activeList = "mine";
          render();
        }
      }, busy.has("post")));
    return wrap;
  }

  function renderOfferForm(request) {
    const wrap = document.createElement("div");
    const entry = offerDrafts.get(request.id) ?? { note: "" };
    offerDrafts.set(request.id, entry);
    wrap.append(
      line(HB.offerTitle, "people-profile-title"),
      field(HB.offerNoteLabel, () => textInput(
        entry.note, HB.offerNotePlaceholder,
        HB.offerNoteMaxLength, HB.offerNoteLabel,
        (value) => { entry.note = value; })));
    wrap.append(btn(
      busy.has(`offer:${request.id}`)
        ? HB.offeringLabel : HB.offerLabel,
      async () => {
        const note = entry.note.trim();
        if (!note
            || note.length > (HB.offerNoteMaxLength ?? 300)) {
          statusText = HB.offerFailed ?? "";
          render();
          return;
        }
        const ok = await runAction(`offer:${request.id}`,
          RPCS.offerPeopleHelp, {
            p_request_id: request.id, p_note: note,
          }, HB.offered, HB.offerFailed);
        if (ok) {
          offerDrafts.delete(request.id);
          activeList = "helping";
          render();
        }
      }, busy.has(`offer:${request.id}`)));
    return wrap;
  }

  function renderOffers(request) {
    const wrap = document.createElement("div");
    const mine = offers.filter(
      (offer) => offer.requestId === request.id);
    if (!mine.length) return wrap;
    wrap.append(line(HB.offersTitle, "people-profile-title"));
    for (const offer of mine) {
      wrap.append(line(fill(HB.offerLine, {
        username: offer.helperUsername ?? "",
        status: HB.offerStatusLabels?.[offer.status]
          ?? offer.status ?? "",
      })));
      if (offer.note) wrap.append(line(offer.note));
      const actions = line("");
      if (request.mine && offer.status === "offered"
          && request.status === "open") {
        if (enabled) {
          actions.append(btn(HB.acceptLabel, () => void runAction(
            `accept:${offer.id}`, RPCS.actPeopleHelpOffer,
            { p_offer_id: offer.id, p_action: "accept" },
            HB.accepted, HB.actionFailed),
            busy.has(`accept:${offer.id}`)));
        }
        actions.append(btn(HB.declineLabel, () => void runAction(
          `decline:${offer.id}`, RPCS.actPeopleHelpOffer,
          { p_offer_id: offer.id, p_action: "decline" },
          HB.declined, HB.actionFailed),
          busy.has(`decline:${offer.id}`)));
      }
      if (offer.mineHelper && offer.status === "offered") {
        actions.append(btn(HB.withdrawLabel, () => void runAction(
          `withdraw:${offer.id}`, RPCS.actPeopleHelpOffer,
          { p_offer_id: offer.id, p_action: "withdraw" },
          HB.withdrawn, HB.actionFailed),
          busy.has(`withdraw:${offer.id}`)));
      }
      wrap.append(actions);
    }
    return wrap;
  }

  function renderNoteForm(request) {
    const wrap = document.createElement("div");
    if (!noteDrafts.has(request.id)) {
      noteDrafts.set(request.id, { body: request.myNote ?? "" });
    }
    const entry = noteDrafts.get(request.id);
    wrap.append(
      line(HB.noteTitle, "people-profile-title"),
      line(HB.noteHint),
      field(HB.noteLabel, () => textInput(
        entry.body, HB.notePlaceholder, HB.noteMaxLength,
        HB.noteLabel, (value) => { entry.body = value; })));
    wrap.append(btn(HB.noteSaveLabel, async () => {
      const body = entry.body.trim();
      if (!body || body.length > (HB.noteMaxLength ?? 500)) {
        statusText = HB.noteFailed ?? "";
        render();
        return;
      }
      await runAction(`note:${request.id}`,
        RPCS.savePeopleHelpNote, {
          p_request_id: request.id, p_body: body,
        }, HB.noteSaved, HB.noteFailed);
    }, busy.has(`note:${request.id}`)));
    return wrap;
  }

  function renderRequest(request) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = request.title ?? "";
    head.append(title);
    wrap.append(head, line(fill(HB.byLine, {
      username: request.requesterUsername ?? "",
      category: request.category ?? "",
    })));
    if (request.details) wrap.append(line(request.details));
    wrap.append(line(fill(HB.neededByLine, {
      date: request.neededBy ?? "",
      place: request.place ?? "",
    })));
    if (request.mine || request.amHelper
        || request.myOfferStatus) {
      wrap.append(line(
        HB.statusLabels?.[request.status]
          ?? request.status ?? ""));
    }
    if (request.helperUsername) {
      wrap.append(line(fill(HB.helperLine,
        { username: request.helperUsername })));
    }
    if (request.cancelReason) {
      wrap.append(line(fill(HB.cancelReasonLine,
        { reason: request.cancelReason })));
    }
    if (!request.mine && request.myOfferStatus) {
      wrap.append(line(fill(HB.myOfferLine, {
        status: HB.offerStatusLabels?.[request.myOfferStatus]
          ?? request.myOfferStatus,
      })));
    }
    if (enabled && !request.mine
        && request.status === "open"
        && !["offered", "accepted"]
          .includes(request.myOfferStatus)) {
      wrap.append(renderOfferForm(request));
    }
    if (request.mine || request.myOfferStatus) {
      wrap.append(renderOffers(request));
    }
    const actions = line("");
    if (request.amHelper && request.status === "accepted") {
      actions.append(btn(HB.doneLabel, () => void runAction(
        `done:${request.id}`, RPCS.actPeopleHelpRequest,
        { p_request_id: request.id, p_action: "done" },
        HB.done, HB.actionFailed),
        busy.has(`done:${request.id}`)));
    }
    if (request.mine && request.status === "done_marked") {
      actions.append(btn(HB.confirmLabel, () => void runAction(
        `confirm:${request.id}`, RPCS.actPeopleHelpRequest,
        { p_request_id: request.id, p_action: "confirm" },
        HB.confirmed, HB.actionFailed),
        busy.has(`confirm:${request.id}`)));
    }
    wrap.append(actions);
    const canCancel = (request.mine
        && ["open", "accepted", "done_marked"]
          .includes(request.status))
      || (request.amHelper
        && ["accepted", "done_marked"]
          .includes(request.status));
    if (canCancel) {
      const entry = cancelDrafts.get(request.id)
        ?? { reason: "" };
      cancelDrafts.set(request.id, entry);
      const cancelWrap = document.createElement("div");
      cancelWrap.append(field(HB.cancelReasonLabel,
        () => textInput(
          entry.reason, HB.cancelReasonPlaceholder,
          HB.cancelReasonMaxLength, HB.cancelReasonLabel,
          (value) => { entry.reason = value; })));
      cancelWrap.append(btn(HB.cancelLabel, async () => {
        const reason = entry.reason.trim();
        if (!reason
            || reason.length
              > (HB.cancelReasonMaxLength ?? 200)) {
          statusText = HB.actionFailed ?? "";
          render();
          return;
        }
        const ok = await runAction(`cancel:${request.id}`,
          RPCS.actPeopleHelpRequest, {
            p_request_id: request.id, p_action: "cancel",
            p_reason: reason,
          }, HB.cancelled, HB.actionFailed);
        if (ok) cancelDrafts.delete(request.id);
      }, busy.has(`cancel:${request.id}`)));
      wrap.append(cancelWrap);
    }
    if (request.status === "completed"
        && (request.mine || request.amHelper)) {
      wrap.append(renderNoteForm(request));
    }
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(HB.title, "people-profile-title"),
      line(HB.intro));
    if (!loaded) { panel.append(line(HB.loading)); return; }
    if (failed && !requests.length) {
      panel.append(line(HB.unavailable));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(HB.featureOff));
      if (activeList === "open") activeList = "mine";
    } else {
      panel.append(renderPostForm());
      const searchLabel = document.createElement("label");
      searchLabel.textContent = HB.searchLabel ?? "";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = HB.searchMaxLength ?? 80;
      search.placeholder = HB.searchPlaceholder ?? "";
      search.setAttribute("aria-label", HB.searchLabel ?? "");
      search.dataset.hbSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        if (searchQuery.trim()) activeList = "open";
        render();
        const again = panel.querySelector("[data-hb-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchLabel.append(search);
      panel.append(searchLabel);
      if (categoryFilterEnabled) {
        const filterRow = line("");
        filterRow.setAttribute("aria-label",
          HBCF.label ?? "");
        for (const category of [HBCF.allLabel ?? "All",
            ...(HB.categories ?? [])]) {
          const value = category === (HBCF.allLabel ?? "All")
            ? "all" : category;
          const chip = btn(
            value === activeCategory
              ? `${category} \u2713` : category,
            () => {
              if (activeCategory === value) return;
              activeCategory = value;
              render();
              // Count only; never which category was picked.
              void Promise.resolve(supabase.rpc(
                RPCS.recordPeopleHelpBoardCategoryFilter))
                .catch(() => {});
            });
          chip.setAttribute("aria-pressed",
            String(activeCategory === value));
          filterRow.append(chip);
        }
        panel.append(filterRow);
      }
    }
    const listsRow = line("");
    for (const [value, label] of HB.lists ?? []) {
      if (!enabled && value === "open") continue;
      const chip = btn(value === activeList ? `${label} ✓` : label,
        () => { activeList = value; render(); });
      chip.setAttribute("aria-pressed", String(value === activeList));
      listsRow.append(chip);
    }
    panel.append(listsRow);
    const visible = filterHelpByCategory(requests,
      enabled && categoryFilterEnabled
        ? activeCategory : "all").filter((request) =>
      helpRequestInList(request, activeList)
      && (activeList !== "open"
        || helpMatchesSearch(request, searchQuery)));
    if (!visible.length) {
      panel.append(line(
        enabled && categoryFilterEnabled
            && activeCategory !== "all"
          ? HBCF.empty
          : activeList === "open" && searchQuery.trim()
            ? HB.emptySearch : HB.empty?.[activeList]));
      return;
    }
    for (const request of visible) {
      panel.append(renderRequest(request));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeopleHelpBoard, { p_count_view: countView });
      if (error) throw error;
      const nextRequests = Array.isArray(result?.requests)
        ? result.requests : [];
      const nextOffers = Array.isArray(result?.offers)
        ? result.offers : [];
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextRequests, nextOffers]);
      enabled = nextEnabled;
      requests = nextRequests;
      offers = nextOffers;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Help board could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key",
      SITE_SETTING_KEYS.peopleHelpBoardCategoryFilterEnabled)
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
      const base = CHANNELS?.peopleHelpBoardLive
        || "people-help-board-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleHelpRequests },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleHelpOffers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleHelpNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(HB.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
