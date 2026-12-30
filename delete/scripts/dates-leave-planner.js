// Dates leave planner (v622 BIG): your own leave
// only on the Dates page -- title, from/to dates,
// central reason, central status, destination and
// notes, with the day count worked out from the
// dates and a plain warning when leave overlaps
// another of your leave plans. Search plus status
// filter, edit or delete your own. Nobody else
// sees your leave; no counts are shown and there
// are no reminders. Copy and limits central in
// DATES.leavePlanner. Signed-out hides the panel;
// text rendered with textContent only.
import { RPCS, TABLES, CHANNELS, DATES }
  from "./config.js";
import { supabase } from "./supabase.js";

const LP = DATES.leavePlanner ?? {};
const L = LP.labels ?? {};
const panel = document.querySelector("#datesLeavePlanner");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): day
  // count, overlap, search and status matching.
  function datesLeaveDays(fromDate, toDate) {
    const from = Date.parse(`${fromDate}T00:00:00Z`);
    const to = Date.parse(`${toDate}T00:00:00Z`);
    if (!Number.isFinite(from) || !Number.isFinite(to)
        || to < from) return null;
    return Math.round((to - from) / 86400000) + 1;
  }
  function datesLeaveOverlaps(plan, plans, excludeId) {
    if (!plan?.fromDate || !plan?.toDate
        || plan.status === "cancelled") return false;
    return (plans ?? []).some((other) =>
      other && other.id !== excludeId
      && other.status !== "cancelled"
      && other.fromDate && other.toDate
      && plan.fromDate <= other.toDate
      && other.fromDate <= plan.toDate);
  }
  function datesLeaveMatchesStatus(plan, status) {
    if (!status || status === "all") return true;
    return plan?.status === status;
  }
  // Reason filter (v623 SMALL): reasons present in
  // your own leave, in central order.
  function datesLeaveReasonsPresent(plans, reasons) {
    const present = new Set((plans ?? [])
      .map((plan) => plan?.reason).filter(Boolean));
    return (reasons ?? [])
      .filter(([id]) => present.has(id));
  }
  function datesLeaveMatchesReason(plan, reason) {
    if (!reason || reason === "all") return true;
    return plan?.reason === reason;
  }
  function datesLeaveMatchesSearch(plan, query,
      reasonLabel, statusLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [plan?.title, reasonLabel, statusLabel,
      plan?.destination, plan?.notes,
      plan?.fromDate, plan?.toDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }

  let plans = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedOut = false;
  let userId = null;
  let statusFilter = "all";
  let reasonFilter = "all";
  let reasonFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const reasonLabel = (id) => (LP.reasons ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const statusLabel = (id) => (LP.statuses ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const daysText = (fromDate, toDate) => {
    const days = datesLeaveDays(fromDate, toDate);
    if (days === null) return "";
    return days === 1 ? L.dayOne ?? ""
      : fill(L.daysMany, { count: days });
  };
  const line = (text, cls = "dates-planner-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "calendar-link";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, build) => {
    const label = document.createElement("label");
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
      title: "", fromDate: "", toDate: "",
      reason: (LP.reasons ?? [])[0]?.[0] ?? "",
      status: (LP.statuses ?? [])[0]?.[0] ?? "",
      destination: "", notes: "",
    };
  }
  function renderForm() {
    if (!draft) draft = freshDraft();
    const wrap = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "dates-planner-form";
    controls.append(
      field(L.titleLabel, () => textInput(draft.title,
        L.titlePlaceholder, LP.titleMax, L.titleLabel,
        (value) => { draft.title = value; })),
      field(L.fromDate, () => textInput(
        draft.fromDate, "", null, L.fromDate,
        (value) => { draft.fromDate = value; render(); },
        "date")),
      field(L.toDate, () => textInput(
        draft.toDate, "", null, L.toDate,
        (value) => { draft.toDate = value; render(); },
        "date")),
      field(L.reason, () => selectInput(
        LP.reasons ?? [], draft.reason, L.reason,
        (value) => { draft.reason = value; })),
      field(L.status, () => selectInput(
        LP.statuses ?? [], draft.status, L.status,
        (value) => { draft.status = value; render(); })),
      field(L.destination, () => textInput(
        draft.destination, L.destinationPlaceholder,
        LP.destinationMax, L.destination,
        (value) => { draft.destination = value; })),
      field(L.notes, () => textInput(draft.notes,
        L.notesPlaceholder, LP.notesMax, L.notes,
        (value) => { draft.notes = value; })));
    wrap.append(controls);
    const days = daysText(draft.fromDate, draft.toDate);
    if (days) {
      wrap.append(line(fill(L.datesLine, {
        from: draft.fromDate, to: draft.toDate, days,
      })));
    }
    if (datesLeaveOverlaps(draft, plans, editingId)) {
      wrap.append(line(L.overlapWarning));
    }
    const row = line("", "dates-planner-form");
    row.append(btn(editingId ? L.saveChanges : L.add,
      () => void savePlan(), busy.has("save")));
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

  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(day)) return false;
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    const span = (Number(LP.maxDateYears) || 5)
      * 366 * 86400000;
    return day >= today - span && day <= today + span;
  };

  async function savePlan() {
    const title = draft.title.trim();
    const destination = draft.destination.trim();
    const notes = draft.notes.trim();
    const days = datesLeaveDays(draft.fromDate,
      draft.toDate);
    if (!title || title.length > (LP.titleMax ?? 80)
        || !validDate(draft.fromDate)
        || !validDate(draft.toDate)
        || days === null
        || days > (Number(LP.maxLeaveDays) || 366)
        || !(LP.reasons ?? []).some(
          ([value]) => value === draft.reason)
        || !(LP.statuses ?? []).some(
          ([value]) => value === draft.status)
        || destination.length
          > (LP.destinationMax ?? 80)
        || notes.length > (LP.notesMax ?? 300)) {
      statusText = L.invalid ?? "";
      render();
      return;
    }
    const ok = await runAction("save",
      RPCS.saveDatesLeavePlan, {
        p_id: editingId,
        p_title: title,
        p_from_date: draft.fromDate,
        p_to_date: draft.toDate,
        p_reason: draft.reason,
        p_status: draft.status,
        p_destination: destination,
        p_notes: notes,
      }, editingId ? L.saved : L.added, L.saveFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderPlan(plan) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = fill(L.leaveLine, {
      title: plan.title ?? "",
      status: statusLabel(plan.status),
    });
    head.append(title);
    wrap.append(head);
    wrap.append(line(fill(L.datesLine, {
      from: plan.fromDate ?? "",
      to: plan.toDate ?? "",
      days: daysText(plan.fromDate, plan.toDate),
    })));
    wrap.append(line(fill(L.reasonLine, {
      reason: reasonLabel(plan.reason),
    })));
    if (plan.destination) {
      wrap.append(line(fill(L.destinationLine, {
        destination: plan.destination,
      })));
    }
    if (plan.notes) wrap.append(line(plan.notes));
    if (datesLeaveOverlaps(plan, plans, plan.id)) {
      wrap.append(line(L.overlapWarning));
    }
    const row = line("", "dates-planner-form");
    if (enabled) {
      row.append(btn(L.edit, () => {
        editingId = plan.id;
        draft = {
          title: plan.title ?? "",
          fromDate: plan.fromDate ?? "",
          toDate: plan.toDate ?? "",
          reason: plan.reason ?? "",
          status: plan.status ?? "",
          destination: plan.destination ?? "",
          notes: plan.notes ?? "",
        };
        statusText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    row.append(btn(L.delete, () => {
      if (!window.confirm(L.deleteConfirm ?? "")) return;
      void runAction(`delete:${plan.id}`,
        RPCS.deleteDatesLeavePlan, { p_id: plan.id },
        L.deleted, L.deleteFailed);
    }, busy.has(`delete:${plan.id}`)));
    wrap.append(row);
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.className = "dates-planner-title";
    title.textContent = L.title ?? "";
    panel.append(title, line(L.intro));
    if (signedOut) {
      panel.append(line(L.signIn));
      return;
    }
    if (!loaded) {
      panel.append(line(L.loading));
      return;
    }
    if (failed && !plans.length) {
      panel.append(line(L.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(L.featureOff));
      statusFilter = "all";
      reasonFilter = "all";
    } else {
      panel.append(renderForm());
      const searchRow = document.createElement("div");
      searchRow.className = "dates-planner-form";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = LP.searchMax ?? 120;
      search.placeholder = L.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        L.searchLabel ?? "");
      search.dataset.dlSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-dl-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(L.searchLabel,
        () => search));
      panel.append(searchRow);
      const statusRow = line("", "dates-planner-form");
      const statusLabelEl = document.createElement("span");
      statusLabelEl.textContent = L.statusLabel ?? "";
      statusRow.append(statusLabelEl);
      for (const [value, label] of
          LP.statusFilters ?? []) {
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
      const reasonCfg = LP.reasonFilter ?? {};
      const reasonsPresent = datesLeaveReasonsPresent(
        plans, LP.reasons);
      if (reasonFilter !== "all" && !reasonsPresent.some(
          ([id]) => id === reasonFilter)) {
        reasonFilter = "all";
      }
      if (!reasonFilterEnabled) reasonFilter = "all";
      if (reasonFilterEnabled && reasonsPresent.length) {
        const reasonRow = line("", "dates-planner-form");
        const reasonLabelEl = document.createElement("span");
        reasonLabelEl.textContent = reasonCfg.label ?? "";
        reasonRow.append(reasonLabelEl);
        for (const [value, label] of
            [["all", reasonCfg.allLabel ?? "All"],
              ...reasonsPresent]) {
          const chip = btn(value === reasonFilter
            ? `${label} \u2713` : label, () => {
            if (reasonFilter === value) return;
            reasonFilter = value;
            render();
            if (value !== "all") {
              void supabase.rpc(
                RPCS.recordDatesLeaveReasonFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === reasonFilter));
          reasonRow.append(chip);
        }
        panel.append(reasonRow);
      }
    }
    const rows = plans
      .filter((plan) => datesLeaveMatchesSearch(plan,
          searchQuery, reasonLabel(plan.reason),
          statusLabel(plan.status))
        && datesLeaveMatchesStatus(plan,
          enabled ? statusFilter : "all")
        && datesLeaveMatchesReason(plan,
          enabled && reasonFilterEnabled
            ? reasonFilter : "all"))
      .sort((a, b) => String(a.fromDate ?? "")
        .localeCompare(String(b.fromDate ?? ""))
        || String(a.title ?? "")
          .localeCompare(String(b.title ?? "")));
    if (!rows.length) {
      panel.append(line(!plans.length ? L.empty
        : enabled && reasonFilterEnabled
          && reasonFilter !== "all"
          ? (LP.reasonFilter ?? {}).empty ?? L.emptySearch
          : L.emptySearch));
      return;
    }
    for (const plan of rows) {
      panel.append(renderPlan(plan));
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
        RPCS.myDatesLeavePlans,
        { p_count_view: countView });
      if (error) throw error;
      const nextPlans = Array.isArray(result?.plans)
        ? result.plans : [];
      const nextEnabled = result?.enabled !== false;
      const nextReasonFilterEnabled =
        result?.reasonFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextReasonFilterEnabled, nextPlans]);
      enabled = nextEnabled;
      reasonFilterEnabled = nextReasonFilterEnabled;
      if (!enabled || !reasonFilterEnabled) {
        reasonFilter = "all";
      }
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        plans = nextPlans;
        render();
      }
    } catch (error) {
      console.warn("Leave planner could not load.", error);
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
      const base = CHANNELS?.datesLeaveLive
        || "dates-leave-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.datesLeavePlans },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(LP.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
