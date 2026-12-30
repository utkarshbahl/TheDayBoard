// Bus pass tracker (v619 BIG): your own bus passes
// only on the Bus page -- name, central pass type,
// route from the central bus schedule stops (free
// text within the central max only if no stops are
// available), start and expiry dates, optional trips
// total and left, and a note. Log a trip to count
// trips left down (unlimited passes just add to the
// history), plain expired, expiring or used-up line,
// search plus status filter, edit or delete your
// own. Nobody else sees your passes; no counts are
// shown. Copy and limits central in BUS.passTracker.
// Signed-out hides the panel; text rendered with
// textContent only.
import { RPCS, TABLES, CHANNELS, BUS }
  from "./config.js";
import { supabase } from "./supabase.js";

const BP = BUS.passTracker ?? {};
const L = BP.labels ?? {};
const panel = document.querySelector("#busPassTracker");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): derived
  // status, search and status-filter matching.
  function busPassStatus(pass, today, expiringDays) {
    if (!pass) return "active";
    if (pass.expiryDate && today
        && pass.expiryDate < today) return "expired";
    if (pass.tripsLeft !== null
        && pass.tripsLeft !== undefined
        && Number(pass.tripsLeft) <= 0) return "used_up";
    if (pass.expiryDate && today) {
      const days = Math.round(
        (Date.parse(`${pass.expiryDate}T00:00:00Z`)
          - Date.parse(`${today}T00:00:00Z`)) / 86400000);
      if (Number.isFinite(days) && days >= 0
          && days <= (Number(expiringDays) || 0)) {
        return "expiring";
      }
    }
    return "active";
  }
  function busPassMatchesStatus(pass, status, today,
      expiringDays) {
    if (!status || status === "all") return true;
    const derived = busPassStatus(pass, today,
      expiringDays);
    if (status === "active") {
      return derived === "active"
        || derived === "expiring";
    }
    return derived === status;
  }
  function busPassMatchesSearch(pass, query, typeLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [pass?.name, typeLabel, pass?.from, pass?.to,
      pass?.note, pass?.startDate, pass?.expiryDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  // Type filter (v620 SMALL): All plus the central
  // pass types present in your own passes, in central
  // order; composing with search and status.
  function busPassTypesPresent(passes, types) {
    const present = new Set((passes ?? [])
      .map((pass) => pass?.passType));
    return (types ?? []).filter(([id]) => present.has(id));
  }
  function busPassMatchesType(pass, filter) {
    return !filter || filter === "all"
      || pass?.passType === filter;
  }
  function busPassCanLog(pass, today, expiringDays) {
    const status = busPassStatus(pass, today,
      expiringDays);
    return status === "active" || status === "expiring";
  }

  let passes = [];
  let stops = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedOut = false;
  let userId = null;
  let statusFilter = "all";
  let typeFilter = "all";
  let typeFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const typeLabel = (id) => (BP.types ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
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
    if (type === "number") {
      input.min = "0";
      input.max = String(BP.maxTrips ?? 10000);
      input.step = "1";
      input.inputMode = "numeric";
    }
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

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? L.saveFailed ?? "";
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

  function freshDraft() {
    return {
      name: "",
      type: (BP.types ?? [])[0]?.[0] ?? "",
      from: stops[0] ?? "",
      to: stops.find((stop) => stop !== stops[0]) ?? "",
      startDate: todayKey(), expiryDate: "",
      tripsTotal: "", tripsLeft: "", note: "",
    };
  }
  function renderForm() {
    if (!draft) draft = freshDraft();
    const useStops = stops.length >= 2;
    if (useStops) {
      if (!stops.includes(draft.from)) {
        draft.from = stops[0] ?? "";
      }
      if (!stops.includes(draft.to)
          || draft.to === draft.from) {
        draft.to = stops.find(
          (stop) => stop !== draft.from) ?? "";
      }
    }
    const routeField = (labelText, key) => field(
      labelText, () => useStops
        ? selectInput(stops.map((stop) => [stop, stop]),
          draft[key], labelText,
          (value) => { draft[key] = value; })
        : textInput(draft[key], "", BP.routeMax,
          labelText, (value) => { draft[key] = value; }));
    const wrap = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "bus-planner-controls";
    controls.append(
      field(L.name, () => textInput(draft.name,
        L.namePlaceholder, BP.nameMax, L.name,
        (value) => { draft.name = value; })),
      field(L.type, () => selectInput(BP.types ?? [],
        draft.type, L.type,
        (value) => { draft.type = value; })),
      routeField(L.from, "from"),
      routeField(L.to, "to"),
      field(L.startDate, () => textInput(draft.startDate,
        "", null, L.startDate,
        (value) => { draft.startDate = value; },
        "date")),
      field(L.expiryDate, () => textInput(
        draft.expiryDate, "", null, L.expiryDate,
        (value) => { draft.expiryDate = value; },
        "date")),
      field(L.tripsTotal, () => textInput(
        draft.tripsTotal, L.tripsPlaceholder, null,
        L.tripsTotal,
        (value) => { draft.tripsTotal = value; },
        "number")),
      field(L.tripsLeft, () => textInput(draft.tripsLeft,
        L.tripsPlaceholder, null, L.tripsLeft,
        (value) => { draft.tripsLeft = value; },
        "number")),
      field(L.note, () => textInput(draft.note,
        L.notePlaceholder, BP.noteMax, L.note,
        (value) => { draft.note = value; })));
    wrap.append(controls);
    const row = line("");
    row.append(btn(editingId ? L.saveChanges : L.add,
      () => void savePass(), busy.has("save")));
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

  const parseTrips = (value) => {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const number = Number(text);
    return Number.isInteger(number) ? number : NaN;
  };
  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(day)) return false;
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    const span = (Number(BP.maxDateYears) || 5)
      * 366 * 86400000;
    return day >= today - span && day <= today + span;
  };

  async function savePass() {
    const name = draft.name.trim();
    const from = draft.from.trim();
    const to = draft.to.trim();
    const note = draft.note.trim();
    const tripsTotal = parseTrips(draft.tripsTotal);
    let tripsLeft = parseTrips(draft.tripsLeft);
    if (tripsLeft === null && tripsTotal !== null) {
      tripsLeft = tripsTotal;
    }
    const maxTrips = Number(BP.maxTrips) || 10000;
    const stopsOk = stops.length >= 2
      ? stops.includes(from) && stops.includes(to)
      : from.length <= (BP.routeMax ?? 80)
        && to.length <= (BP.routeMax ?? 80);
    if (!name || name.length > (BP.nameMax ?? 80)
        || !(BP.types ?? []).some(
          ([value]) => value === draft.type)
        || !from || !to || from === to || !stopsOk
        || !validDate(draft.startDate)
        || !validDate(draft.expiryDate)
        || draft.expiryDate < draft.startDate
        || Number.isNaN(tripsTotal)
        || Number.isNaN(tripsLeft)
        || (tripsTotal !== null
          && (tripsTotal < 0 || tripsTotal > maxTrips))
        || (tripsLeft !== null
          && (tripsLeft < 0 || tripsLeft > maxTrips))
        || (tripsTotal !== null && tripsLeft !== null
          && tripsLeft > tripsTotal)
        || note.length > (BP.noteMax ?? 200)) {
      statusText = L.invalid ?? "";
      render();
      return;
    }
    const ok = await runAction("save", RPCS.saveBusPass, {
      p_id: editingId,
      p_name: name,
      p_pass_type: draft.type,
      p_from_stop: from,
      p_to_stop: to,
      p_start_date: draft.startDate,
      p_expiry_date: draft.expiryDate,
      p_trips_total: tripsTotal,
      p_trips_left: tripsLeft,
      p_note: note,
    }, editingId ? L.saved : L.added, L.saveFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderPass(pass) {
    const wrap = document.createElement("div");
    const today = todayKey();
    const status = busPassStatus(pass, today,
      BP.expiringDays);
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = fill(L.passLine, {
      name: pass.name ?? "",
      type: typeLabel(pass.passType),
      from: pass.from ?? "", to: pass.to ?? "",
    });
    head.append(title);
    wrap.append(head);
    wrap.append(line(fill(L.datesLine, {
      start: pass.startDate ?? "",
      expiry: pass.expiryDate ?? "",
    })));
    if (pass.tripsTotal !== null
        && pass.tripsTotal !== undefined
        && pass.tripsLeft !== null
        && pass.tripsLeft !== undefined) {
      wrap.append(line(fill(L.tripsLine, {
        left: pass.tripsLeft, total: pass.tripsTotal,
      })));
    } else if (pass.tripsLeft !== null
        && pass.tripsLeft !== undefined) {
      wrap.append(line(fill(L.tripsLeftLine, {
        left: pass.tripsLeft,
      })));
    } else {
      wrap.append(line(L.unlimitedLine));
    }
    if (status === "expired") {
      wrap.append(line(fill(L.expiredLine, {
        expiry: pass.expiryDate ?? "",
      })));
    } else if (status === "used_up") {
      wrap.append(line(L.usedUpLine));
    } else if (status === "expiring") {
      wrap.append(line(fill(L.expiringLine, {
        expiry: pass.expiryDate ?? "",
      })));
    }
    if (pass.note) wrap.append(line(pass.note));
    const trips = Array.isArray(pass.trips)
      ? pass.trips : [];
    wrap.append(line(L.historyTitle));
    if (!trips.length) {
      wrap.append(line(L.historyEmpty,
        "bus-planner-hint"));
    } else {
      for (const trip of trips) {
        wrap.append(line(fill(L.historyLine, {
          date: trip.takenOn ?? "",
        }), "bus-planner-hint"));
      }
    }
    const row = line("");
    if (enabled && busPassCanLog(pass, today,
        BP.expiringDays)) {
      row.append(btn(L.logTrip, () => void runAction(
        `log:${pass.id}`, RPCS.logBusPassTrip,
        { p_pass_id: pass.id }, L.tripLogged,
        L.logFailed), busy.has(`log:${pass.id}`)));
    }
    if (enabled) {
      row.append(btn(L.edit, () => {
        editingId = pass.id;
        draft = {
          name: pass.name ?? "",
          type: pass.passType ?? "",
          from: pass.from ?? "", to: pass.to ?? "",
          startDate: pass.startDate ?? "",
          expiryDate: pass.expiryDate ?? "",
          tripsTotal: pass.tripsTotal ?? "",
          tripsLeft: pass.tripsLeft ?? "",
          note: pass.note ?? "",
        };
        statusText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    row.append(btn(L.delete, () => {
      if (!window.confirm(L.deleteConfirm ?? "")) return;
      void runAction(`delete:${pass.id}`,
        RPCS.deleteBusPass, { p_id: pass.id },
        L.deleted, L.deleteFailed);
    }, busy.has(`delete:${pass.id}`)));
    wrap.append(row);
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
    if (failed && !passes.length) {
      panel.append(line(L.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(L.featureOff));
      statusFilter = "all";
      typeFilter = "all";
    } else {
      panel.append(renderForm());
      const searchRow = document.createElement("div");
      searchRow.className = "bus-planner-controls";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = BP.searchMax ?? 120;
      search.placeholder = L.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        L.searchLabel ?? "");
      search.dataset.bpSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-bp-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(L.searchLabel,
        () => search));
      panel.append(searchRow);
      const statusRow = line("");
      const statusLabel = document.createElement("span");
      statusLabel.textContent = L.statusLabel ?? "";
      statusRow.append(statusLabel);
      for (const [value, label] of BP.statuses ?? []) {
        const chip = btn(value === statusFilter
          ? `${label} ✓` : label, () => {
          statusFilter = value;
          render();
        });
        chip.setAttribute("aria-pressed",
          String(value === statusFilter));
        statusRow.append(chip);
      }
      panel.append(statusRow);
      const typeCfg = BP.typeFilter ?? {};
      if (!typeFilterEnabled) typeFilter = "all";
      if (typeFilterEnabled) {
        const typeRow = line("");
        const typeLabelEl = document.createElement("span");
        typeLabelEl.textContent = typeCfg.label ?? "";
        typeRow.append(typeLabelEl);
        for (const [value, label] of
            [["all", typeCfg.allLabel ?? "All"],
             ...busPassTypesPresent(passes, BP.types)]) {
          const chip = btn(value === typeFilter
            ? `${label} \u2713` : label, () => {
            if (typeFilter === value) return;
            typeFilter = value;
            render();
            void supabase.rpc(RPCS.recordBusPassTypeFilter)
              .catch(() => {});
          });
          chip.setAttribute("aria-pressed",
            String(value === typeFilter));
          typeRow.append(chip);
        }
        panel.append(typeRow);
      }
    }
    const today = todayKey();
    const rows = passes
      .filter((pass) => busPassMatchesSearch(pass,
          searchQuery, typeLabel(pass.passType))
        && busPassMatchesStatus(pass,
          enabled ? statusFilter : "all", today,
          BP.expiringDays)
        && busPassMatchesType(pass,
          enabled && typeFilterEnabled
            ? typeFilter : "all"))
      .sort((a, b) => String(a.expiryDate ?? "")
        .localeCompare(String(b.expiryDate ?? ""))
        || String(a.name ?? "")
          .localeCompare(String(b.name ?? "")));
    if (!rows.length) {
      panel.append(line(passes.length
        ? (enabled && typeFilterEnabled
            && typeFilter !== "all"
            ? (BP.typeFilter ?? {}).empty ?? L.emptySearch
            : L.emptySearch)
        : L.empty));
      return;
    }
    for (const pass of rows) {
      panel.append(renderPass(pass));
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
        RPCS.myBusPasses, { p_count_view: countView });
      if (error) throw error;
      const nextPasses = Array.isArray(result?.passes)
        ? result.passes : [];
      const nextStops = Array.isArray(result?.stops)
        ? result.stops : [];
      const nextEnabled = result?.enabled !== false;
      const nextTypeFilterEnabled =
        result?.typeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextTypeFilterEnabled,
         nextPasses, nextStops]);
      enabled = nextEnabled;
      typeFilterEnabled = nextTypeFilterEnabled;
      if (!enabled || !typeFilterEnabled) {
        typeFilter = "all";
      }
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        passes = nextPasses;
        stops = nextStops;
        render();
      }
    } catch (error) {
      console.warn("Bus passes could not load.", error);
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
      const base = CHANNELS?.busPassLive
        || "bus-pass-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.busPasses },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.busPassTrips },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(BP.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
