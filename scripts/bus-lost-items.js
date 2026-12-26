// Bus lost item reports (v605 BIG): signed-in Bus
// panel integrated with Lost & Found. Report an item
// lost or found on a bus (route from the central bus
// schedule stops, date, earliest/latest time window,
// item category from the central Lost & Found
// categories, description, seat area), optionally
// create a Lost & Found listing through the existing
// listing insert or link one of your own, see match
// suggestions against opposite open reports on the
// same route and date in the same category with plain
// reasons, message the other person through the
// existing private conversation, and mark your own
// report resolved or closed. Open reports are
// signed-in visible, blocked pairs never see or
// message each other, own-only edit/close. Copy and
// limits central in BUS.lostItems; categories central
// in LOST_FOUND.filters. Signed-out hides the panel;
// text rendered with textContent only.
import { RPCS, TABLES, CHANNELS, BUS, LOST_FOUND }
  from "./config.js";
import { supabase } from "./supabase.js";

const BL = BUS.lostItems ?? {};
const L = BL.labels ?? {};
const CATEGORIES = LOST_FOUND.filters?.categories ?? [];
const panel = document.querySelector("#busLostItems");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): window
  // overlap, match ranking with reasons, search, list
  // membership and owner actions.
  function busLostMinutes(time) {
    const [hours, minutes] = String(time ?? "")
      .split(":").map(Number);
    return Number.isFinite(hours)
      && Number.isFinite(minutes)
      ? hours * 60 + minutes : null;
  }
  function busLostOverlap(a, b) {
    const start = Math.max(busLostMinutes(a?.earliest),
      busLostMinutes(b?.earliest));
    const end = Math.min(busLostMinutes(a?.latest),
      busLostMinutes(b?.latest));
    return start === null || end === null || start > end
      ? null : { start, end, minutes: end - start };
  }
  function rankBusLostMatches(mine, reports) {
    const matches = [];
    for (const report of reports ?? []) {
      if (report.mine || report.status !== "open") {
        continue;
      }
      let best = null;
      for (const own of mine ?? []) {
        if (own.status !== "open"
            || own.kind === report.kind
            || own.from !== report.from
            || own.to !== report.to
            || own.date !== report.date
            || own.category !== report.category) continue;
        const overlap = busLostOverlap(own, report);
        const score = overlap ? overlap.minutes + 1 : 0;
        if (!best || score > best.score) {
          best = { report, own, overlap, score };
        }
      }
      if (best) matches.push(best);
    }
    return matches.sort((a, b) => b.score - a.score
      || String(b.report.date)
        .localeCompare(String(a.report.date))
      || String(a.report.earliest)
        .localeCompare(String(b.report.earliest))
      || String(a.report.username ?? "")
        .localeCompare(String(b.report.username ?? "")));
  }
  function busLostMatchesSearch(report, query,
      categoryLabel) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [report?.username, report?.from, report?.to,
      report?.description, report?.seatArea,
      report?.date, categoryLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  function busLostInList(report, list) {
    if (!report) return false;
    if (list === "mine") return Boolean(report.mine);
    if (list === "open") {
      return report.status === "open";
    }
    return false;
  }
  // Kind filter (v606 SMALL): All shows both kinds.
  function busLostMatchesKind(report, kind) {
    return !kind || kind === "all"
      || report?.kind === kind;
  }
  function busLostActions(report, enabled) {
    const actions = [];
    if (!report) return actions;
    if (report.mine && report.status === "open") {
      if (enabled) actions.push("edit");
      actions.push("resolve", "close");
    }
    if (enabled && !report.mine
        && report.status === "open") {
      actions.push("message");
    }
    return actions;
  }

  let reports = [];
  let myListings = [];
  let stops = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedOut = false;
  let userId = null;
  let activeList = (BL.lists ?? [])[0]?.[0] ?? "mine";
  let kindFilter = "all";
  let kindFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const categoryLabel = (id) => CATEGORIES
    .find((category) => category.id === id)?.label ?? id;
  const line = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "bus-planner-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, build) => {
    const label = document.createElement("label");
    label.className = "bus-planner-field";
    label.append(document.createTextNode(labelText ?? ""),
      build());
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
  const selectInput = (options, value, labelText,
      onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      option.selected = optionValue === value;
      select.append(option);
    }
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
  };
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    return Number.isFinite(day) && day <= today
      && day >= today
        - (Number(BL.maxDaysBack) || 30) * 86400000;
  };
  const timeLabel = (minutes) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(Math.floor(minutes / 60))}:`
      + `${pad(minutes % 60)}`;
  };

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? L.actionFailed ?? "";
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
  const actReport = (report, action, doneText) =>
    runAction(`${action}:${report.id}`,
      RPCS.actBusLostItemReport,
      { p_report_id: report.id, p_action: action },
      doneText, L.actionFailed);

  function freshDraft() {
    return {
      kind: (BL.kinds ?? [])[0]?.[0] ?? "lost",
      from: stops[0] ?? "",
      to: stops.find((stop) => stop !== stops[0]) ?? "",
      date: todayKey(), earliest: "", latest: "",
      category: CATEGORIES[0]?.id ?? "",
      description: "", seatArea: "",
      listing: "none", contact: "",
    };
  }
  function renderForm() {
    if (!draft) draft = freshDraft();
    if (!stops.includes(draft.from)) {
      draft.from = stops[0] ?? "";
    }
    if (!stops.includes(draft.to)
        || draft.to === draft.from) {
      draft.to = stops.find(
        (stop) => stop !== draft.from) ?? "";
    }
    const wrap = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "bus-planner-controls";
    const listingOptions = [
      ["none", L.listingNone],
      ["create", L.listingCreate],
      ...myListings
        .filter((listing) =>
          listing.itemType === draft.kind)
        .map((listing) => [listing.id, fill(
          L.listingLink, { title: listing.title })]),
    ];
    if (!listingOptions.some(
        ([value]) => value === draft.listing)) {
      draft.listing = "none";
    }
    controls.append(
      field(L.kind, () => selectInput(BL.kinds ?? [],
        draft.kind, L.kind, (value) => {
          draft.kind = value; render();
        })),
      field(L.from, () => selectInput(
        stops.map((stop) => [stop, stop]), draft.from,
        L.from, (value) => { draft.from = value; })),
      field(L.to, () => selectInput(
        stops.map((stop) => [stop, stop]), draft.to,
        L.to, (value) => { draft.to = value; })),
      field(L.date, () => textInput(draft.date, "", null,
        L.date, (value) => { draft.date = value; },
        "date")),
      field(L.earliest, () => textInput(draft.earliest,
        "", null, L.earliest,
        (value) => { draft.earliest = value; }, "time")),
      field(L.latest, () => textInput(draft.latest, "",
        null, L.latest,
        (value) => { draft.latest = value; }, "time")),
      field(L.category, () => selectInput(
        CATEGORIES.map((category) =>
          [category.id, category.label]), draft.category,
        L.category, (value) => {
          draft.category = value;
        })),
      field(L.description, () => textInput(
        draft.description, L.descriptionPlaceholder,
        BL.descriptionMax, L.description,
        (value) => { draft.description = value; })),
      field(L.seatArea, () => textInput(draft.seatArea,
        L.seatAreaPlaceholder, BL.seatAreaMax, L.seatArea,
        (value) => { draft.seatArea = value; })),
      field(L.listingChoice, () => selectInput(
        listingOptions, draft.listing, L.listingChoice,
        (value) => { draft.listing = value; render(); })));
    if (draft.listing === "create") {
      controls.append(field(L.listingContact,
        () => textInput(draft.contact,
          L.listingContactPlaceholder,
          BL.listingContactMax, L.listingContact,
          (value) => { draft.contact = value; })));
    }
    wrap.append(controls);
    if (draft.listing === "create") {
      wrap.append(line(L.listingHint,
        "bus-planner-hint"));
    }
    const row = line("");
    row.append(btn(busy.has("save") ? L.posting
      : editingId ? L.saveChanges : L.post,
    () => void saveReport(), busy.has("save")));
    if (editingId) {
      row.append(btn(L.cancelEdit, () => {
        editingId = null;
        draft = null;
        statusText = "";
        render();
      }));
    }
    wrap.append(row);
    return wrap;
  }

  async function saveReport() {
    const description = draft.description.trim();
    const seatArea = draft.seatArea.trim();
    const contact = draft.contact.trim();
    if (!draft.from || !draft.to
        || draft.from === draft.to
        || !stops.includes(draft.from)
        || !stops.includes(draft.to)
        || !validDate(draft.date)
        || !draft.earliest || !draft.latest
        || draft.earliest > draft.latest
        || !CATEGORIES.some(
          (category) => category.id === draft.category)
        || !description
        || description.length > (BL.descriptionMax ?? 500)
        || seatArea.length > (BL.seatAreaMax ?? 120)) {
      statusText = L.invalid ?? "";
      render();
      return;
    }
    if (draft.listing === "create"
        && (!contact
          || contact.length
            > (BL.listingContactMax ?? 120))) {
      statusText = L.listingInvalid ?? "";
      render();
      return;
    }
    let listingId = draft.listing === "none"
      || draft.listing === "create"
      ? null : draft.listing;
    if (draft.listing === "create") {
      // Existing Lost & Found listing path (lost-found.js):
      // direct insert, usual approval before it shows.
      listingId = crypto.randomUUID();
      const title = description.slice(
        0, BL.listingTitleMax ?? 90);
      const listingDescription = [
        description,
        fill(L.reportLine, {
          username: "", kind: L.kindLabels?.[draft.kind],
          category: categoryLabel(draft.category),
          date: draft.date, earliest: draft.earliest,
          latest: draft.latest, from: draft.from,
          to: draft.to,
        }).replace(/^@ · /, ""),
        seatArea ? fill(L.seatLine, { seatArea }) : "",
      ].filter(Boolean).join("\n").slice(
        0, BL.listingDescriptionMax ?? 1200);
      busy.add("save");
      render();
      const { error } = await supabase
        .from(TABLES.lostFoundItems).insert({
          id: listingId,
          item_type: draft.kind,
          title,
          description: listingDescription,
          contact,
          photo_url: null,
          owner_id: userId,
        });
      busy.delete("save");
      if (error) {
        statusText = L.listingFailed ?? "";
        render();
        return;
      }
    }
    const createdListing = draft.listing === "create";
    const ok = await runAction("save",
      RPCS.saveBusLostItemReport, {
        p_id: editingId,
        p_kind: draft.kind,
        p_from: draft.from,
        p_to: draft.to,
        p_date: draft.date,
        p_earliest: draft.earliest,
        p_latest: draft.latest,
        p_category: draft.category,
        p_description: description,
        p_seat_area: seatArea,
        p_listing_id: listingId,
      }, createdListing ? L.postedWithListing
        : editingId ? L.saved : L.posted,
      L.postFailed);
    if (ok) {
      editingId = null;
      draft = null;
      activeList = "mine";
      render();
    }
  }

  async function messageReport(report) {
    if (!userId || !report.userId || busy.has("message")) {
      return;
    }
    busy.add("message");
    render();
    try {
      const { data, error } = await supabase.rpc(
        RPCS.recordBusLostItemMessage,
        { p_report_id: report.id });
      if (error || data?.ok === false) {
        throw error ?? new Error("no");
      }
      // Existing conversation pattern (people.js): insert
      // the sorted pair, fall back to the existing row.
      const ids = [userId, report.userId].sort();
      let result = await supabase
        .from(TABLES.directConversations)
        .insert({ user_one: ids[0], user_two: ids[1] })
        .select("id").maybeSingle();
      if (result.error?.code === "23505") {
        result = await supabase
          .from(TABLES.directConversations)
          .select("id").eq("user_one", ids[0])
          .eq("user_two", ids[1]).maybeSingle();
      }
      if (result.error || !result.data) {
        throw result.error ?? new Error("no conversation");
      }
      location.href =
        `/people?c=${encodeURIComponent(result.data.id)}`;
    } catch {
      busy.delete("message");
      statusText = L.messageFailed ?? "";
      render();
    }
  }

  function renderReport(report, match = null) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = fill(L.reportLine, {
      username: report.username ?? "",
      kind: L.kindLabels?.[report.kind] ?? report.kind,
      category: categoryLabel(report.category),
      date: report.date ?? "",
      earliest: report.earliest ?? "",
      latest: report.latest ?? "",
      from: report.from ?? "",
      to: report.to ?? "",
    }) + (report.status !== "open"
      ? ` · ${L.statusLabels?.[report.status]
        ?? report.status}` : "");
    head.append(title);
    wrap.append(head, line(report.description));
    if (report.seatArea) {
      wrap.append(line(fill(L.seatLine,
        { seatArea: report.seatArea })));
    }
    if (match) {
      wrap.append(line(fill(L.matchForLine,
        { description: match.own.description ?? "" })));
      wrap.append(line(match.overlap
        ? fill(L.matchReasonWindow, {
          start: timeLabel(match.overlap.start),
          end: timeLabel(match.overlap.end) })
        : L.matchReason));
    }
    if (report.listingId) {
      const listingRow = line(fill(L.listingLine,
        { title: report.listingTitle ?? "" })
        + ` · ${report.listingStatus === "approved"
          ? L.listingApproved : L.listingPending}`);
      if (report.listingStatus === "approved") {
        const link = document.createElement("a");
        link.href = `${LOST_FOUND.share?.path
          ?? "/lost-found"}?${LOST_FOUND.share
          ?.queryParam ?? "item"}=${encodeURIComponent(
          report.listingId)}`;
        link.textContent = L.viewListing ?? "";
        listingRow.append(document.createTextNode(" "),
          link);
      }
      wrap.append(listingRow);
    }
    const actions = busLostActions(report, enabled);
    const row = line("");
    if (actions.includes("edit")) {
      row.append(btn(L.edit, () => {
        editingId = report.id;
        draft = {
          kind: report.kind, from: report.from,
          to: report.to, date: report.date,
          earliest: report.earliest,
          latest: report.latest,
          category: report.category,
          description: report.description ?? "",
          seatArea: report.seatArea ?? "",
          listing: report.listingId ?? "none",
          contact: "",
        };
        statusText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    if (actions.includes("resolve")) {
      row.append(btn(L.resolve, () => void actReport(
        report, "resolve", L.resolved),
      busy.has(`resolve:${report.id}`)));
    }
    if (actions.includes("close")) {
      row.append(btn(L.close, () => void actReport(
        report, "close", L.closed),
      busy.has(`close:${report.id}`)));
    }
    if (actions.includes("message")) {
      row.append(btn(L.message,
        () => void messageReport(report),
        busy.has("message")));
    }
    if (row.childNodes.length) wrap.append(row);
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(L.title, "bus-planner-title"),
      line(L.intro, "bus-planner-hint"));
    if (signedOut) {
      panel.append(line(L.signIn));
      return;
    }
    if (!loaded) {
      panel.append(line(L.loading));
      return;
    }
    if (failed && !reports.length) {
      panel.append(line(L.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(L.featureOff));
      if (activeList !== "mine") activeList = "mine";
    } else {
      panel.append(renderForm());
      const searchRow = document.createElement("div");
      searchRow.className = "bus-planner-controls";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = BL.searchMax ?? 120;
      search.placeholder = L.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        L.searchLabel ?? "");
      search.dataset.blSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-bl-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(L.searchLabel, () => search));
      panel.append(searchRow);
    }
    const listsRow = line("");
    for (const [value, label] of BL.lists ?? []) {
      if (!enabled && value !== "mine") continue;
      const chip = btn(
        value === activeList ? `${label} ✓` : label,
        () => { activeList = value; render(); });
      chip.setAttribute("aria-pressed",
        String(value === activeList));
      listsRow.append(chip);
    }
    panel.append(listsRow);
    const KF = BL.kindFilter ?? {};
    if (enabled && kindFilterEnabled) {
      const kindRow = line("");
      const kindLabel = document.createElement("span");
      kindLabel.textContent = KF.label ?? "";
      kindRow.append(kindLabel);
      for (const [value, label] of KF.options ?? []) {
        const chip = btn(value === kindFilter
          ? `${label} \u2713` : label, () => {
          if (kindFilter === value) return;
          kindFilter = value;
          render();
          if (RPCS.recordBusLostItemKindFilter) {
            void supabase.rpc(
              RPCS.recordBusLostItemKindFilter)
              .catch(() => {});
          }
        });
        chip.setAttribute("aria-pressed",
          String(value === kindFilter));
        kindRow.append(chip);
      }
      panel.append(kindRow);
    }
    const searched = (report) => busLostMatchesSearch(
      report, searchQuery, categoryLabel(report.category))
      && busLostMatchesKind(report,
        enabled && kindFilterEnabled ? kindFilter : "all");
    const kindEmpty = enabled && kindFilterEnabled
      && kindFilter !== "all";
    if (activeList === "matches") {
      const mine = reports.filter((report) => report.mine);
      const matches = rankBusLostMatches(mine, reports)
        .filter((match) => searched(match.report));
      if (!matches.length) {
        panel.append(line(kindEmpty ? KF.empty
          : searchQuery.trim()
            ? L.emptySearch : L.empty?.matches));
        return;
      }
      for (const match of matches) {
        panel.append(renderReport(match.report, match));
      }
      return;
    }
    const rows = reports
      .filter((report) =>
        busLostInList(report, activeList) && searched(report))
      .sort((a, b) => String(b.date)
        .localeCompare(String(a.date))
        || String(b.createdAt ?? "")
          .localeCompare(String(a.createdAt ?? "")));
    if (!rows.length) {
      panel.append(line(kindEmpty ? KF.empty
        : searchQuery.trim()
          ? L.emptySearch : L.empty?.[activeList]));
      return;
    }
    for (const report of rows) {
      panel.append(renderReport(report));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        signedOut = true;
        loaded = true;
        render();
        return;
      }
      signedOut = false;
      userId = sessionData.session.user.id;
      const { data: result, error } = await supabase.rpc(
        RPCS.myBusLostItems,
        { p_count_view: countView });
      if (error) throw error;
      const nextReports = Array.isArray(result?.reports)
        ? result.reports : [];
      const nextListings = Array.isArray(result?.myListings)
        ? result.myListings : [];
      const nextStops = Array.isArray(result?.stops)
        ? result.stops : [];
      const nextEnabled = result?.enabled !== false;
      kindFilterEnabled =
        result?.kindFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, kindFilterEnabled, nextReports,
          nextListings, nextStops]);
      enabled = nextEnabled;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        reports = nextReports;
        myListings = nextListings;
        stops = nextStops;
        render();
      }
    } catch (error) {
      console.warn("Bus item reports could not load.",
        error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      if (!userId) return;
      const base = CHANNELS?.busLostItemsLive
        || "bus-lost-items-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.busLostItemReports },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(BL.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
