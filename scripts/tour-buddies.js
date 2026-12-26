// People campus tour buddies (v604 BIG): signed-in
// People panel labelled Tour buddies. Opt in as a
// guide (central areas/topics, languages, availability,
// note, active/paused), browse/search active guides by
// area, language or @username, ranked by shared
// interest/availability words with reasons, and request
// a tour from a specific guide. The guide accepts,
// declines or reschedules; either side cancels or marks
// completed; after completion each side keeps a private
// note only they can see. Guide listings are signed-in
// visible (blocked excluded, paused hidden from others),
// requests participant-only, notes own-only. Copy and
// limits central in PEOPLE.tourBuddies. Signed-out hides
// the panel; text rendered with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const TB = PEOPLE.tourBuddies ?? {};
const TBAF = TB.areaFilter ?? {};
const panel = document.querySelector("#peopleTourBuddies");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): word
  // matching/ranking, search, list membership, actions.
  function tourWords(text, stopWords) {
    const stop = new Set(stopWords ?? []);
    return [...new Set(String(text ?? "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2
        && !stop.has(word)))];
  }
  function tourGuideMatch(guide, interestText,
      availabilityText, stopWords) {
    const interestWords = tourWords(interestText,
      stopWords);
    const availabilityWords = tourWords(
      availabilityText, stopWords);
    const guideInterest = new Set(tourWords(
      [...(guide?.areas ?? []), guide?.languages ?? "",
        guide?.note ?? ""].join(" "), stopWords));
    const guideAvailability = new Set(tourWords(
      guide?.availability ?? "", stopWords));
    const sharedInterests = interestWords
      .filter((word) => guideInterest.has(word));
    const sharedAvailability = availabilityWords
      .filter((word) => guideAvailability.has(word));
    return {
      score: sharedInterests.length * 2
        + sharedAvailability.length,
      sharedInterests,
      sharedAvailability,
    };
  }
  function tourGuideMatchesSearch(guide, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [...(guide?.areas ?? []),
      guide?.languages, guide?.username]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Area filter (v605 SMALL, unit-tested by
  // extraction): central areas present in active
  // guides, in central order; All, or guides listing
  // that area.
  function tourAreasPresent(guides, areas) {
    return (areas ?? []).filter((area) =>
      (guides ?? []).some((guide) => guide.active
        && (guide.areas ?? []).includes(area)));
  }
  function filterTourGuidesByArea(guides, area) {
    if (!area || area === "all") return guides ?? [];
    return (guides ?? []).filter((guide) =>
      (guide.areas ?? []).includes(area));
  }
  function tourRequestInList(request, list) {
    if (!request) return false;
    const live = ["requested", "accepted", "rescheduled"]
      .includes(request.status);
    if (list === "mine") {
      return Boolean(request.mine) && live;
    }
    if (list === "tome") {
      return Boolean(request.guideMine) && live;
    }
    if (list === "completed") {
      return ["completed", "cancelled", "declined"]
        .includes(request.status)
        && Boolean(request.mine || request.guideMine);
    }
    return false;
  }
  function tourRequestActions(request, enabled) {
    const actions = [];
    if (!request) return actions;
    if (enabled && request.guideMine
        && request.status === "requested") {
      actions.push("accept", "decline", "reschedule");
    }
    if (enabled && request.guideMine
        && request.status === "accepted") {
      actions.push("reschedule");
    }
    if (enabled && request.mine
        && request.status === "rescheduled") {
      actions.push("acceptReschedule",
        "declineReschedule");
    }
    if ((request.mine || request.guideMine)
        && ["requested", "accepted", "rescheduled"]
          .includes(request.status)) {
      actions.push("cancel");
    }
    if ((request.mine || request.guideMine)
        && request.status === "accepted") {
      actions.push("complete");
    }
    return actions;
  }

  let guides = [];
  let requests = [];
  let myGuide = null;
  let enabled = true;
  let areaFilterEnabled = true;
  let activeArea = "all";
  let loaded = false;
  let failed = false;
  let activeList = (TB.lists ?? [])[0]?.[0] ?? "guides";
  let searchQuery = "";
  let matchInterests = "";
  let matchAvailability = "";
  let statusText = "";
  let signature = "";
  let guideDraft = null;
  const busy = new Set();
  const requestDrafts = new Map();
  const rescheduleDrafts = new Map();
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
  const textInput = (value, placeholder, max, labelText,
      onInput, type = "text") => {
    const input = document.createElement("input");
    input.type = type;
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input",
      () => onInput(input.value));
    input.addEventListener("change",
      () => onInput(input.value));
    return input;
  };
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    return Number.isFinite(day) && day >= today
      && day <= today
        + (Number(TB.maxDaysAhead) || 90) * 86400000;
  };

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? TB.actionFailed ?? "";
      render();
      return false;
    }
    statusText = doneText ?? "";
    signature = "";
    await load(false, true);
    statusText = doneText ?? "";
    render();
    return true;
  }
  const updateRequest = (request, action, doneText,
      extra = {}) => runAction(`${action}:${request.id}`,
    RPCS.updatePeopleTourRequest,
    { p_request_id: request.id, p_action: action,
      p_proposed_date: extra.date ?? null,
      p_proposed_window: extra.window ?? "" },
    doneText, TB.actionFailed);

  function renderGuideForm() {
    if (!guideDraft) {
      guideDraft = {
        areas: [...(myGuide?.areas ?? [])],
        languages: myGuide?.languages ?? "",
        availability: myGuide?.availability ?? "",
        note: myGuide?.note ?? "",
        active: myGuide ? Boolean(myGuide.active) : true,
      };
    }
    const wrap = document.createElement("div");
    wrap.append(line(TB.guideFormTitle,
      "people-profile-title"));
    const areasRow = line("");
    areasRow.setAttribute("aria-label",
      TB.areasLabel ?? "");
    for (const area of TB.areas ?? []) {
      const picked = guideDraft.areas.includes(area);
      const chip = btn(picked ? `${area} ✓` : area, () => {
        guideDraft.areas = picked
          ? guideDraft.areas.filter((a) => a !== area)
          : [...guideDraft.areas, area];
        render();
      });
      chip.setAttribute("aria-pressed", String(picked));
      areasRow.append(chip);
    }
    wrap.append(line(TB.areasLabel), areasRow,
      field(TB.languagesLabel, () => textInput(
        guideDraft.languages, TB.languagesPlaceholder,
        TB.languagesMax, TB.languagesLabel,
        (value) => { guideDraft.languages = value; })),
      field(TB.availabilityLabel, () => textInput(
        guideDraft.availability,
        TB.availabilityPlaceholder, TB.availabilityMax,
        TB.availabilityLabel,
        (value) => { guideDraft.availability = value; })),
      field(TB.guideNoteLabel, () => textInput(
        guideDraft.note, TB.guideNotePlaceholder,
        TB.guideNoteMax, TB.guideNoteLabel,
        (value) => { guideDraft.note = value; })));
    const activeRow = line("");
    const activeChip = btn(
      guideDraft.active
        ? `${TB.activeLabel ?? ""} ✓`
        : (TB.pausedLabel ?? ""), () => {
        guideDraft.active = !guideDraft.active;
        render();
      });
    activeChip.setAttribute("aria-pressed",
      String(guideDraft.active));
    activeRow.append(activeChip);
    wrap.append(activeRow, btn(
      busy.has("guide") ? TB.savingLabel : TB.saveGuideLabel,
      async () => {
        const languages = guideDraft.languages.trim();
        const availability =
          guideDraft.availability.trim();
        const note = guideDraft.note.trim();
        if (!guideDraft.areas.length
            || guideDraft.areas.some(
              (area) => !(TB.areas ?? []).includes(area))
            || !languages || !availability
            || languages.length > (TB.languagesMax ?? 120)
            || availability.length
              > (TB.availabilityMax ?? 200)
            || note.length > (TB.guideNoteMax ?? 500)) {
          statusText = TB.guideFailed ?? "";
          render();
          return;
        }
        const ok = await runAction("guide",
          RPCS.savePeopleTourGuide, {
            p_areas: guideDraft.areas,
            p_languages: languages,
            p_availability: availability,
            p_note: note,
            p_active: guideDraft.active,
          }, guideDraft.active
            ? TB.guideSaved : TB.guidePaused,
          TB.guideFailed);
        if (ok) guideDraft = null;
      }, busy.has("guide")));
    return wrap;
  }

  function renderRequestForm(guide) {
    const key = guide.username;
    if (!requestDrafts.has(key)) {
      requestDrafts.set(key, { date: "", window: "",
        groupSize: String(TB.groupSizeMin ?? 1),
        interests: "", note: "" });
    }
    const entry = requestDrafts.get(key);
    const wrap = document.createElement("div");
    wrap.append(line(fill(TB.requestTitle,
      { username: guide.username }),
      "people-profile-title"),
      field(TB.dateLabel, () => textInput(
        entry.date, "", null, TB.dateLabel,
        (value) => { entry.date = value; }, "date")),
      field(TB.windowLabel, () => textInput(
        entry.window, TB.windowPlaceholder, TB.windowMax,
        TB.windowLabel,
        (value) => { entry.window = value; })),
      field(TB.groupSizeLabel, () => textInput(
        entry.groupSize, "", null, TB.groupSizeLabel,
        (value) => { entry.groupSize = value; },
        "number")),
      field(TB.interestsLabel, () => textInput(
        entry.interests, TB.interestsPlaceholder,
        TB.interestsMax, TB.interestsLabel,
        (value) => { entry.interests = value; })),
      field(TB.requestNoteLabel, () => textInput(
        entry.note, TB.requestNotePlaceholder,
        TB.requestNoteMax, TB.requestNoteLabel,
        (value) => { entry.note = value; })));
    wrap.append(btn(TB.requestLabel, async () => {
      const groupSize = Number(entry.groupSize);
      const windowText = entry.window.trim();
      const interests = entry.interests.trim();
      const note = entry.note.trim();
      if (!validDate(entry.date) || !windowText
          || windowText.length > (TB.windowMax ?? 120)
          || !Number.isInteger(groupSize)
          || groupSize < (TB.groupSizeMin ?? 1)
          || groupSize > (TB.groupSizeMax ?? 10)
          || interests.length > (TB.interestsMax ?? 300)
          || note.length > (TB.requestNoteMax ?? 500)) {
        statusText = TB.requestFailed ?? "";
        render();
        return;
      }
      const ok = await runAction(`request:${key}`,
        RPCS.requestPeopleTour, {
          p_guide_username: guide.username,
          p_tour_date: entry.date,
          p_time_window: windowText,
          p_group_size: groupSize,
          p_interests: interests,
          p_note: note,
        }, TB.requested, TB.requestFailed);
      if (ok) {
        requestDrafts.delete(key);
        activeList = "mine";
        render();
      }
    }, busy.has(`request:${key}`)));
    return wrap;
  }

  function renderGuide(guide) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = `@${guide.username ?? ""}`;
    head.append(title);
    wrap.append(head,
      line(fill(TB.guideAreasLine,
        { areas: (guide.areas ?? []).join(", ") })),
      line(fill(TB.guideLanguagesLine,
        { languages: guide.languages ?? "" })),
      line(fill(TB.guideAvailabilityLine,
        { availability: guide.availability ?? "" })));
    if (guide.note) wrap.append(line(guide.note));
    if (guide.mine) {
      wrap.append(line(guide.active
        ? TB.myGuideActive : TB.myGuidePaused));
    }
    const match = tourGuideMatch(guide, matchInterests,
      matchAvailability, TB.matchStopWords);
    if (match.score > 0) {
      const reasons = [];
      if (match.sharedInterests.length) {
        reasons.push(fill(TB.matchInterestsReason,
          { words: match.sharedInterests.join(", ") }));
      }
      if (match.sharedAvailability.length) {
        reasons.push(fill(TB.matchAvailabilityReason,
          { words: match.sharedAvailability.join(", ") }));
      }
      wrap.append(line(fill(TB.matchLine,
        { reasons: reasons.join(" · ") })));
    }
    if (enabled && !guide.mine && guide.active) {
      wrap.append(renderRequestForm(guide));
    }
    return wrap;
  }

  function renderRescheduleForm(request) {
    if (!rescheduleDrafts.has(request.id)) {
      rescheduleDrafts.set(request.id,
        { date: "", window: "" });
    }
    const entry = rescheduleDrafts.get(request.id);
    const wrap = document.createElement("div");
    wrap.append(
      field(TB.proposedDateLabel, () => textInput(
        entry.date, "", null, TB.proposedDateLabel,
        (value) => { entry.date = value; }, "date")),
      field(TB.proposedWindowLabel, () => textInput(
        entry.window, TB.windowPlaceholder, TB.windowMax,
        TB.proposedWindowLabel,
        (value) => { entry.window = value; })));
    wrap.append(btn(TB.rescheduleLabel, async () => {
      const windowText = entry.window.trim();
      if (!validDate(entry.date) || !windowText
          || windowText.length > (TB.windowMax ?? 120)) {
        statusText = TB.actionFailed ?? "";
        render();
        return;
      }
      const ok = await updateRequest(request,
        "reschedule", TB.rescheduled,
        { date: entry.date, window: windowText });
      if (ok) rescheduleDrafts.delete(request.id);
    }, busy.has(`reschedule:${request.id}`)));
    return wrap;
  }

  function renderNoteForm(request) {
    if (!noteDrafts.has(request.id)) {
      noteDrafts.set(request.id,
        { body: request.myPrivateNote ?? "" });
    }
    const entry = noteDrafts.get(request.id);
    const wrap = document.createElement("div");
    wrap.append(line(TB.privateNoteTitle,
      "people-profile-title"),
      field(TB.privateNoteLabel, () => textInput(
        entry.body, TB.privateNotePlaceholder,
        TB.privateNoteMax, TB.privateNoteLabel,
        (value) => { entry.body = value; })));
    wrap.append(btn(TB.savePrivateNoteLabel, async () => {
      if (entry.body.length > (TB.privateNoteMax ?? 2000)) {
        statusText = TB.privateNoteFailed ?? "";
        render();
        return;
      }
      await runAction(`note:${request.id}`,
        RPCS.savePeopleTourPrivateNote, {
          p_request_id: request.id, p_note: entry.body,
        }, TB.privateNoteSaved, TB.privateNoteFailed);
    }, busy.has(`note:${request.id}`)));
    return wrap;
  }

  function renderRequest(request) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = fill(TB.requestLine, {
      guide: request.guideUsername ?? "",
      requester: request.requesterUsername ?? "",
      status: TB.statusLabels?.[request.status]
        ?? request.status ?? "",
    });
    head.append(title);
    wrap.append(head, line(fill(TB.whenLine, {
      date: request.tourDate ?? "",
      window: request.timeWindow ?? "",
      groupSize: request.groupSize ?? "",
    })));
    if (request.status === "rescheduled"
        && request.proposedDate) {
      wrap.append(line(fill(TB.proposedLine, {
        date: request.proposedDate,
        window: request.proposedWindow ?? "",
      })));
    }
    if (request.interests) {
      wrap.append(line(fill(TB.interestsLine,
        { interests: request.interests })));
    }
    if (request.note) wrap.append(line(request.note));
    const actions = tourRequestActions(request, enabled);
    const row = line("");
    const add = (action, label, rpcAction, done) => {
      if (actions.includes(action)) {
        row.append(btn(label, () => void updateRequest(
          request, rpcAction, done),
          busy.has(`${rpcAction}:${request.id}`)));
      }
    };
    add("accept", TB.acceptLabel, "accept", TB.accepted);
    add("decline", TB.declineLabel, "decline",
      TB.declined);
    add("acceptReschedule", TB.acceptRescheduleLabel,
      "accept_reschedule", TB.rescheduleAccepted);
    add("declineReschedule", TB.declineRescheduleLabel,
      "decline", TB.declined);
    add("complete", TB.completeLabel, "complete",
      TB.completed);
    add("cancel", TB.cancelLabel, "cancel", TB.cancelled);
    if (row.childNodes.length) wrap.append(row);
    if (actions.includes("reschedule")) {
      wrap.append(renderRescheduleForm(request));
    }
    if (request.status === "completed") {
      wrap.append(renderNoteForm(request));
    }
    return wrap;
  }

  function searchField(labelText, value, placeholder,
      max, dataName, onInput) {
    const label = document.createElement("label");
    label.textContent = labelText ?? "";
    const input = document.createElement("input");
    input.type = "search";
    input.autocomplete = "off";
    input.value = value;
    input.maxLength = max ?? 120;
    input.placeholder = placeholder ?? "";
    input.setAttribute("aria-label", labelText ?? "");
    input.dataset[dataName] = "1";
    input.addEventListener("input", () => {
      onInput(input.value);
      render();
      const again = panel.querySelector(
        `[data-${dataName.replace(/[A-Z]/g,
          (c) => `-${c.toLowerCase()}`)}]`);
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length,
          again.value.length);
      }
    });
    label.append(input);
    return label;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(TB.title, "people-profile-title"),
      line(TB.intro));
    if (!loaded) {
      panel.append(line(TB.loading));
      return;
    }
    if (failed && !guides.length && !requests.length
        && !myGuide) {
      panel.append(line(TB.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(TB.featureOff));
      if (activeList === "guides") activeList = "mine";
    } else {
      panel.append(renderGuideForm());
      panel.append(
        searchField(TB.searchLabel, searchQuery,
          TB.searchPlaceholder, TB.searchMax, "tbSearch",
          (value) => {
            searchQuery = value;
            if (value.trim()) activeList = "guides";
          }),
        searchField(TB.matchInterestsLabel,
          matchInterests, TB.matchInterestsPlaceholder,
          TB.matchMax, "tbMatchInterests",
          (value) => { matchInterests = value; }),
        searchField(TB.matchAvailabilityLabel,
          matchAvailability,
          TB.matchAvailabilityPlaceholder, TB.matchMax,
          "tbMatchAvailability",
          (value) => { matchAvailability = value; }));
    }
    if (enabled && areaFilterEnabled
        && activeList === "guides") {
      const present = tourAreasPresent(guides, TB.areas);
      if (activeArea !== "all"
          && !present.includes(activeArea)) {
        activeArea = "all";
      }
      const areaRow = line("");
      areaRow.setAttribute("aria-label",
        TBAF.label ?? "");
      for (const area of [TBAF.allLabel ?? "All",
          ...present]) {
        const value = area === (TBAF.allLabel ?? "All")
          ? "all" : area;
        const chip = btn(
          value === activeArea ? `${area} \u2713` : area,
          () => {
            if (activeArea === value) return;
            activeArea = value;
            render();
            // Count only; never which area was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordPeopleTourAreaFilter))
              .catch(() => {});
          });
        chip.setAttribute("aria-pressed",
          String(value === activeArea));
        areaRow.append(chip);
      }
      panel.append(areaRow);
    }
    const listsRow = line("");
    for (const [value, label] of TB.lists ?? []) {
      if (!enabled && value === "guides") continue;
      const chip = btn(
        value === activeList ? `${label} ✓` : label,
        () => { activeList = value; render(); });
      chip.setAttribute("aria-pressed",
        String(value === activeList));
      listsRow.append(chip);
    }
    panel.append(listsRow);
    if (activeList === "guides") {
      const rows = filterTourGuidesByArea(guides,
          areaFilterEnabled ? activeArea : "all")
        .filter((guide) =>
          tourGuideMatchesSearch(guide, searchQuery))
        .map((guide) => ({ guide,
          score: tourGuideMatch(guide, matchInterests,
            matchAvailability, TB.matchStopWords).score }))
        .sort((a, b) => b.score - a.score
          || String(a.guide.username ?? "")
            .localeCompare(String(b.guide.username ?? "")))
        .map((entry) => entry.guide);
      if (!rows.length) {
        panel.append(line(areaFilterEnabled
            && activeArea !== "all"
          ? TBAF.empty
          : searchQuery.trim()
            ? TB.emptySearch : TB.empty?.guides));
        return;
      }
      for (const guide of rows) {
        panel.append(renderGuide(guide));
      }
      return;
    }
    const rows = requests.filter((request) =>
      tourRequestInList(request, activeList));
    if (!rows.length) {
      panel.append(line(TB.empty?.[activeList]));
      return;
    }
    for (const request of rows) {
      panel.append(renderRequest(request));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeopleTourBuddies,
        { p_count_view: countView });
      if (error) throw error;
      const nextGuides = Array.isArray(result?.guides)
        ? result.guides : [];
      const nextRequests = Array.isArray(result?.requests)
        ? result.requests : [];
      const nextEnabled = result?.enabled !== false;
      const nextAreaFilterEnabled =
        result?.areaFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextAreaFilterEnabled, nextGuides,
          nextRequests, result?.myGuide ?? null]);
      enabled = nextEnabled;
      areaFilterEnabled = nextAreaFilterEnabled;
      if (!areaFilterEnabled) activeArea = "all";
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        guides = nextGuides;
        requests = nextRequests;
        myGuide = result?.myGuide ?? null;
        render();
      }
    } catch (error) {
      console.warn("Tour buddies could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.peopleTourBuddiesLive
        || "people-tour-buddies-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleTourGuides },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleTourRequests },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleTourPrivateNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(TB.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
