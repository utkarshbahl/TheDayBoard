// Laundry credit tracker (v621 BIG, wash filter v622 SMALL): your own
// laundry credits only on the Laundry page -- name,
// central wash type, expiry date, credits total and
// left, and a note. Use a credit to count left down
// with a use history, plain expired, expiring or
// used-up line, search plus status filter, edit or
// delete your own. Nobody else sees your credits;
// no counts are shown and there are no alerts.
// Copy and limits central in LAUNDRY.creditTracker.
// Signed-out hides the panel; text rendered with
// textContent only.
import { RPCS, TABLES, CHANNELS, LAUNDRY }
  from "./config.js";
import { supabase } from "./supabase.js";

const CT = LAUNDRY.creditTracker ?? {};
const L = CT.labels ?? {};
const panel = document.querySelector("#laundryCreditTracker");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): derived
  // status, search and status-filter matching.
  function laundryCreditStatus(credit, today, expiringDays) {
    if (!credit) return "active";
    if (credit.expiryDate && today
        && credit.expiryDate < today) return "expired";
    if (Number(credit.left) <= 0) return "used_up";
    if (credit.expiryDate && today) {
      const days = Math.round(
        (Date.parse(`${credit.expiryDate}T00:00:00Z`)
          - Date.parse(`${today}T00:00:00Z`)) / 86400000);
      if (Number.isFinite(days) && days >= 0
          && days <= (Number(expiringDays) || 0)) {
        return "expiring";
      }
    }
    return "active";
  }
  function laundryCreditMatchesStatus(credit, status,
      today, expiringDays) {
    if (!status || status === "all") return true;
    const derived = laundryCreditStatus(credit, today,
      expiringDays);
    if (status === "active") {
      return derived === "active"
        || derived === "expiring";
    }
    return derived === status;
  }
  function laundryCreditMatchesSearch(credit, query,
      washLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [credit?.name, washLabel, credit?.note,
      credit?.expiryDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function laundryCreditWashTypesPresent(credits,
      washTypes) {
    const present = new Set((credits ?? [])
      .map((credit) => credit?.washType));
    return (washTypes ?? [])
      .filter(([value]) => present.has(value));
  }
  function laundryCreditMatchesWash(credit, wash) {
    if (!wash || wash === "all") return true;
    return credit?.washType === wash;
  }
  function laundryCreditCanUse(credit, today, expiringDays) {
    const status = laundryCreditStatus(credit, today,
      expiringDays);
    return status === "active" || status === "expiring";
  }

  let credits = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedOut = false;
  let userId = null;
  let statusFilter = "all";
  let washFilter = "all";
  let washFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const washLabel = (id) => (CT.washTypes ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const line = (text, cls = "mess-favourites-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "mess-favourites-add";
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
    if (type === "number") {
      input.min = "0";
      input.max = String(CT.maxCredits ?? 10000);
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
      washType: (CT.washTypes ?? [])[0]?.[0] ?? "",
      expiryDate: "", total: "", left: "", note: "",
    };
  }
  function renderForm() {
    if (!draft) draft = freshDraft();
    const wrap = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "mess-favourites-form";
    controls.append(
      field(L.name, () => textInput(draft.name,
        L.namePlaceholder, CT.nameMax, L.name,
        (value) => { draft.name = value; })),
      field(L.washType, () => selectInput(
        CT.washTypes ?? [], draft.washType, L.washType,
        (value) => { draft.washType = value; })),
      field(L.expiryDate, () => textInput(
        draft.expiryDate, "", null, L.expiryDate,
        (value) => { draft.expiryDate = value; },
        "date")),
      field(L.total, () => textInput(draft.total, "",
        null, L.total,
        (value) => { draft.total = value; }, "number")),
      field(L.left, () => textInput(draft.left,
        L.leftPlaceholder, null, L.left,
        (value) => { draft.left = value; }, "number")),
      field(L.note, () => textInput(draft.note,
        L.notePlaceholder, CT.noteMax, L.note,
        (value) => { draft.note = value; })));
    wrap.append(controls);
    const row = line("", "mess-favourites-form");
    row.append(btn(editingId ? L.saveChanges : L.add,
      () => void saveCredit(), busy.has("save")));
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

  const parseCount = (value) => {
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
    const span = (Number(CT.maxDateYears) || 5)
      * 366 * 86400000;
    return day >= today - span && day <= today + span;
  };

  async function saveCredit() {
    const name = draft.name.trim();
    const note = draft.note.trim();
    const total = parseCount(draft.total);
    let left = parseCount(draft.left);
    if (left === null && total !== null) left = total;
    const max = Number(CT.maxCredits) || 10000;
    if (!name || name.length > (CT.nameMax ?? 80)
        || !(CT.washTypes ?? []).some(
          ([value]) => value === draft.washType)
        || !validDate(draft.expiryDate)
        || total === null || Number.isNaN(total)
        || Number.isNaN(left)
        || total < 1 || total > max
        || left === null || left < 0 || left > max
        || left > total
        || note.length > (CT.noteMax ?? 200)) {
      statusText = L.invalid ?? "";
      render();
      return;
    }
    const ok = await runAction("save", RPCS.saveLaundryCredit, {
      p_id: editingId,
      p_name: name,
      p_wash_type: draft.washType,
      p_expiry_date: draft.expiryDate,
      p_total: total,
      p_left: left,
      p_note: note,
    }, editingId ? L.saved : L.added, L.saveFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderCredit(credit) {
    const wrap = document.createElement("div");
    const today = todayKey();
    const status = laundryCreditStatus(credit, today,
      CT.expiringDays);
    const head = line("", "mess-favourites-line");
    const title = document.createElement("strong");
    title.textContent = fill(L.creditLine, {
      name: credit.name ?? "",
      washType: washLabel(credit.washType),
    });
    head.append(title);
    wrap.append(head);
    wrap.append(line(fill(L.leftLine, {
      left: credit.left, total: credit.total,
    })));
    wrap.append(line(fill(L.expiryLine, {
      expiry: credit.expiryDate ?? "",
    })));
    if (status === "expired") {
      wrap.append(line(fill(L.expiredLine, {
        expiry: credit.expiryDate ?? "",
      })));
    } else if (status === "used_up") {
      wrap.append(line(L.usedUpLine));
    } else if (status === "expiring") {
      wrap.append(line(fill(L.expiringLine, {
        expiry: credit.expiryDate ?? "",
      })));
    }
    if (credit.note) wrap.append(line(credit.note));
    const uses = Array.isArray(credit.uses)
      ? credit.uses : [];
    wrap.append(line(L.historyTitle));
    if (!uses.length) {
      wrap.append(line(L.historyEmpty));
    } else {
      for (const use of uses) {
        wrap.append(line(fill(L.historyLine, {
          date: use.usedOn ?? "",
        })));
      }
    }
    const row = line("", "mess-favourites-form");
    if (enabled && laundryCreditCanUse(credit, today,
        CT.expiringDays)) {
      row.append(btn(L.useCredit, () => void runAction(
        `use:${credit.id}`, RPCS.useLaundryCredit,
        { p_credit_id: credit.id }, L.used,
        L.useFailed), busy.has(`use:${credit.id}`)));
    }
    if (enabled) {
      row.append(btn(L.edit, () => {
        editingId = credit.id;
        draft = {
          name: credit.name ?? "",
          washType: credit.washType ?? "",
          expiryDate: credit.expiryDate ?? "",
          total: credit.total ?? "",
          left: credit.left ?? "",
          note: credit.note ?? "",
        };
        statusText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    row.append(btn(L.delete, () => {
      if (!window.confirm(L.deleteConfirm ?? "")) return;
      void runAction(`delete:${credit.id}`,
        RPCS.deleteLaundryCredit, { p_id: credit.id },
        L.deleted, L.deleteFailed);
    }, busy.has(`delete:${credit.id}`)));
    wrap.append(row);
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    const title = document.createElement("h2");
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
    if (failed && !credits.length) {
      panel.append(line(L.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(L.featureOff));
      statusFilter = "all";
      washFilter = "all";
    } else {
      panel.append(renderForm());
      const searchRow = document.createElement("div");
      searchRow.className = "mess-favourites-form";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = CT.searchMax ?? 120;
      search.placeholder = L.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        L.searchLabel ?? "");
      search.dataset.lcSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-lc-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(L.searchLabel,
        () => search));
      panel.append(searchRow);
      const statusRow = line("", "mess-favourites-form");
      const statusLabel = document.createElement("span");
      statusLabel.textContent = L.statusLabel ?? "";
      statusRow.append(statusLabel);
      for (const [value, label] of CT.statuses ?? []) {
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
      const washCfg = CT.washFilter ?? {};
      if (!washFilterEnabled) washFilter = "all";
      if (washFilterEnabled) {
        const washRow = line("", "mess-favourites-form");
        const washLabelEl = document.createElement("span");
        washLabelEl.textContent = washCfg.label ?? "";
        washRow.append(washLabelEl);
        for (const [value, label] of
            [["all", washCfg.allLabel ?? "All"],
             ...laundryCreditWashTypesPresent(credits,
               CT.washTypes)]) {
          const chip = btn(value === washFilter
            ? `${label} \u2713` : label, () => {
            if (washFilter === value) return;
            washFilter = value;
            render();
            void supabase.rpc(
              RPCS.recordLaundryCreditWashFilter)
              .catch(() => {});
          });
          chip.setAttribute("aria-pressed",
            String(value === washFilter));
          washRow.append(chip);
        }
        panel.append(washRow);
      }
    }
    const today = todayKey();
    const rows = credits
      .filter((credit) => laundryCreditMatchesSearch(credit,
          searchQuery, washLabel(credit.washType))
        && laundryCreditMatchesStatus(credit,
          enabled ? statusFilter : "all", today,
          CT.expiringDays)
        && laundryCreditMatchesWash(credit,
          enabled && washFilterEnabled
            ? washFilter : "all"))
      .sort((a, b) => String(a.expiryDate ?? "")
        .localeCompare(String(b.expiryDate ?? ""))
        || String(a.name ?? "")
          .localeCompare(String(b.name ?? "")));
    if (!rows.length) {
      panel.append(line(credits.length
        ? (enabled && washFilterEnabled
            && washFilter !== "all"
            ? (CT.washFilter ?? {}).empty ?? L.emptySearch
            : L.emptySearch)
        : L.empty));
      return;
    }
    for (const credit of rows) {
      panel.append(renderCredit(credit));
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
        RPCS.myLaundryCredits, { p_count_view: countView });
      if (error) throw error;
      const nextCredits = Array.isArray(result?.credits)
        ? result.credits : [];
      const nextEnabled = result?.enabled !== false;
      const nextWashFilterEnabled =
        result?.washFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextWashFilterEnabled, nextCredits]);
      enabled = nextEnabled;
      washFilterEnabled = nextWashFilterEnabled;
      if (!enabled || !washFilterEnabled) {
        washFilter = "all";
      }
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        credits = nextCredits;
        render();
      }
    } catch (error) {
      console.warn("Laundry credits could not load.", error);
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
      const base = CHANNELS?.laundryCreditLive
        || "laundry-credit-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.laundryCredits },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.laundryCreditUses },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(CT.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
