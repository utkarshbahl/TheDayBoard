// Dates saved leave searches (v670 BIG): your
// own saved searches only -- a keyword plus an
// optional reason and/or status from the central
// DATES.leavePlanner lists (the same lists, no
// duplicate). On open, each saved search shows a
// plain line naming your own leave entries that
// match it (title, from-to dates, reason, status
// and destination as the planner shows them;
// never notes; keyword matches title, reason or
// destination), worked out on the server from
// your own leave only; nothing about a match is
// stored and no reminders are sent. Edit or
// delete your own, and search your own saved
// searches, with a plain All plus each central
// reason present in your own saved searches as
// a reason filter (v671 SMALL; any-reason
// searches only under All). Nobody else sees
// them; no counts are
// shown. Copy and limits central in
// DATES.savedLeaveSearches. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, DATES }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = DATES.savedLeaveSearches ?? {};
const REASONS = DATES.leavePlanner?.reasons ?? [];
const STATUSES = DATES.leavePlanner?.statuses ?? [];
const panel = document.querySelector(
  "#datesSavedLeaveSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const reasonName = (id) => REASONS
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const statusName = (id) => STATUSES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function datesLeaveSavedMatches(saved, query,
      reasons, statuses, anyReason, anyStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const reason = saved?.reason
      ? (reasons ?? []).find(([id]) =>
          id === saved.reason)?.[1] ?? ""
      : (anyReason ?? "");
    const status = saved?.status
      ? (statuses ?? []).find(([id]) =>
          id === saved.status)?.[1] ?? ""
      : (anyStatus ?? "");
    return [saved?.keyword, saved?.reason, reason,
      saved?.status, status]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function datesLeaveSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function datesLeaveSavedMatchLines(matches,
      reasons, statuses, line, lineDestination) {
    return (matches ?? []).map((plan) =>
      fill(plan?.destination ? lineDestination : line, {
        title: plan?.title ?? "",
        from: plan?.fromDate ?? "",
        to: plan?.toDate ?? "",
        reason: (reasons ?? []).find(([id]) =>
          id === plan?.reason)?.[1]
          ?? plan?.reason ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === plan?.status)?.[1]
          ?? plan?.status ?? "",
        destination: plan?.destination ?? "" }));
  }

  function datesLeaveSavedReasonOptions(items,
      reasons, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.reason)
      .filter((id) => id && id !== "any"));
    return [["all", allLabel ?? "All"],
      ...(reasons ?? [])
        .filter(([id]) => present.has(id))];
  }
  function datesLeaveSavedReasonMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.reason ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let reasonFilter = "all";
  let reasonFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "dates-planner-note") => {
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
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.append(document.createTextNode(labelText ?? ""),
      control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "dates-planner-form";
    return row;
  };
  const selectInput = (options, anyLabel, value,
      labelText, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = options.some(([optionValue]) =>
      optionValue === value) ? value : "";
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
      messageText = failText ?? SS.actionFailed ?? "";
      render();
      return false;
    }
    messageText = doneText ?? "";
    signature = "";
    await load(false, true);
    messageText = doneText ?? "";
    render();
    return true;
  }

  function freshDraft() {
    return { keyword: "", reason: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.reason && !REASONS
          .some(([id]) => id === draft.reason))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveDatesSavedLeaveSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_reason: draft.reason,
        p_status: draft.status,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = formRow();
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.reasonLabel, selectInput(REASONS,
        SS.anyReason, draft.reason, SS.reasonLabel,
        (value) => { draft.reason = value; })),
      field(SS.statusLabel, selectInput(STATUSES,
        SS.anyStatus, draft.status, SS.statusLabel,
        (value) => { draft.status = value; })),
      btn(editingId ? SS.saveLabel : SS.addLabel,
        () => void saveSearch(), busy.has("save")));
    if (editingId) {
      form.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    const head = note("");
    const title = document.createElement("strong");
    title.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    head.append(title);
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      reason: item.reason
        ? reasonName(item.reason) : SS.anyReason,
      status: item.status
        ? statusName(item.status) : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = datesLeaveSavedMatchLines(
        item.matches, REASONS, STATUSES, SS.matchName,
        SS.matchNameDestination);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          reason: item.reason ?? "",
          status: item.status ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteDatesSavedLeaveSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.className = "dates-planner-title";
    title.textContent = SS.title ?? "";
    panel.append(title, note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = formRow();
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.plannerOff));
      searchQuery = "";
      reasonFilter = "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label", SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector("[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      const searchRow = formRow();
      searchRow.append(field(SS.searchLabel, search));
      panel.append(searchRow);
      const RF = SS.reasonFilter ?? {};
      if (reasonFilterEnabled) {
        const options =
          datesLeaveSavedReasonOptions(
            items, REASONS, RF.allLabel);
        if (!options.some(([value]) =>
            value === reasonFilter)) {
          reasonFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = RF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === reasonFilter
            ? `${label} \u2713` : label, () => {
            if (reasonFilter === value) return;
            reasonFilter = value;
            render();
            if (RPCS
                .recordDatesSavedLeaveSearchReasonFilter) {
              void supabase.rpc(RPCS
                .recordDatesSavedLeaveSearchReasonFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === reasonFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        reasonFilter = "all";
      }
    }
    const visible = datesLeaveSavedSortItems(
      items.filter((item) =>
        datesLeaveSavedReasonMatches(item,
          enabled && parentEnabled && reasonFilterEnabled
            ? reasonFilter : "all")
        && datesLeaveSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          REASONS, STATUSES, SS.anyReason, SS.anyStatus)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && reasonFilterEnabled
            && reasonFilter !== "all"
            ? (SS.reasonFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myDatesSavedLeaveSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextReasonFilterEnabled =
        result?.reasonFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextReasonFilterEnabled,
          next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      reasonFilterEnabled = nextReasonFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !reasonFilterEnabled) {
        reasonFilter = "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Saved searches could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS
        ?.datesSavedLeaveSearchesLive
        || "dates-saved-leave-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.datesSavedLeaveSearches,
          TABLES.datesLeavePlans]) {
        if (!table) continue;
        channel.on("postgres_changes",
          { event: "*", schema: "public", table },
          () => void load());
      }
      channel.subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
