// Split saved settlement searches (v680 BIG):
// your own saved searches only -- a keyword plus
// an optional status from the group settlement
// day history filter's own central list. On
// open, each saved search shows a plain line
// naming the group settlements you are a member
// of that match it (group, settlement date and
// status as the settlement day panel shows
// them, plus your own snapshot lines; keyword
// matches the group name, status or a line
// @username), worked out on the server from
// settlements in your own groups only; nothing
// about a match is stored and no alerts are
// sent. Edit or delete your own, and search
// your own saved searches, with a plain All
// plus each central status in your own saved
// searches as a status filter (v681 SMALL;
// any-status searches only under All, central
// history order). Nobody else sees
// them; no counts are shown. Copy and limits
// central in SPLIT.settlementSavedSearches,
// statuses in SPLIT_GROUPS.settlementDay
// .historyFilter. Signed-out hides the panel;
// text renders with textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT,
  SPLIT_GROUPS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.settlementSavedSearches ?? {};
const SD = SPLIT_GROUPS.settlementDay ?? {};
const STATUSES = (SD.historyFilter?.options ?? [])
  .filter(([id]) => id !== "all");
const panel = document.querySelector(
  "#splitSavedSettlementSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const amountText = (paise) => {
    const value = (Number(paise) || 0) / 100;
    return `${SS.amountPrefix ?? ""}${Math.abs(value)
      .toLocaleString(SS.amountLocale ?? "en-IN",
        { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
  };
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // using the settlement day panel's own line
  // template for your own snapshot lines.
  function splitSettlementSavedMatches(saved, query,
      anyStatus, statuses) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.status
        ? labelOf(statuses, saved.status)
        : (anyStatus ?? ""),
      saved?.status ?? ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function splitSettlementSavedStatusFilterOptions(
      items, allLabel, allValue, statuses) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.status ?? ""))
      .filter(Boolean));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(statuses ?? [])
        .filter(([id]) => present.has(id))];
  }
  function splitSettlementSavedStatusFilterMatches(
      item, filter, allValue) {
    const key = String(filter ?? "").trim();
    if (!key || key === String(allValue ?? "all"))
      return true;
    return String(item?.status ?? "") === key;
  }
  function splitSettlementSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function splitSettlementSavedMatchLines(matches,
      lines, statuses, lineTemplate, formatAmount) {
    return (matches ?? []).map((item) => {
      const own = (item?.lines ?? []).map((line) =>
        fill(lineTemplate, {
          from: line?.fromUsername ?? "",
          to: line?.toUsername ?? "",
          amount: formatAmount(line?.amountPaise) }));
      return fill(lines.matchName, {
        group: item?.groupName ?? "",
        date: String(item?.settlementDate ?? "")
          .slice(0, 10),
        status: labelOf(statuses, item?.status),
        own: own.length
          ? fill(lines.ownLines, {
              lines: own.join(lines.lineJoin ?? ", ") })
          : "" });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = SS.statusFilter?.allValue ?? "all";
  let statusFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "split-empty";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "split-inline-form";
    return row;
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
    return { keyword: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveSplitSavedSettlementSearch, {
        p_id: editingId,
        p_keyword: keyword,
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
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const select = document.createElement("select");
    select.setAttribute("aria-label",
      SS.statusLabel ?? "");
    for (const [optionValue, optionLabel]
        of [["", SS.anyStatus], ...STATUSES]) {
      const el = document.createElement("option");
      el.value = optionValue;
      el.textContent = optionLabel ?? "";
      select.append(el);
    }
    select.value = STATUSES
      .some(([id]) => id === draft.status)
      ? draft.status : "";
    select.addEventListener("change", () => {
      draft.status = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.statusLabel, select),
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
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      status: item.status
        ? labelOf(STATUSES, item.status)
        : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = splitSettlementSavedMatchLines(
        item.matches, SS, STATUSES, SD.line,
        amountText);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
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
        RPCS.deleteSplitSavedSettlementSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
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
        ? SS.featureOff : SS.settlementOff));
      searchQuery = "";
      statusFilter = SS.statusFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      const searchRow = formRow();
      searchRow.append(field(SS.searchLabel, search));
      panel.append(searchRow);
      const SF = SS.statusFilter ?? {};
      const allValue = SF.allValue ?? "all";
      if (statusFilterEnabled) {
        const options =
          splitSettlementSavedStatusFilterOptions(
            items, SF.allLabel, allValue, STATUSES);
        if (!options.some(([value]) =>
            value === statusFilter)) {
          statusFilter = allValue;
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === statusFilter
            ? `${label} \u2713` : label, () => {
            if (statusFilter === value) return;
            statusFilter = value;
            render();
            if (RPCS
                .recordSplitSavedSettlementSearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedSettlementSearchStatusFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === statusFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        statusFilter = allValue;
      }
    }
    const visible = splitSettlementSavedSortItems(
      items.filter((item) =>
        splitSettlementSavedStatusFilterMatches(item,
          enabled && parentEnabled
            && statusFilterEnabled
            ? statusFilter
            : (SS.statusFilter?.allValue ?? "all"),
          SS.statusFilter?.allValue ?? "all")
        && splitSettlementSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyStatus, STATUSES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && statusFilterEnabled
            && statusFilter !== String(
              SS.statusFilter?.allValue ?? "all")
            ? (SS.statusFilter?.empty ?? SS.emptySearch)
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
        RPCS.mySplitSavedSettlementSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextStatusFilter =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextStatusFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      statusFilterEnabled = nextStatusFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !statusFilterEnabled) {
        statusFilter = SS.statusFilter?.allValue ?? "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Saved searches could not load.",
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
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS
        ?.splitSavedSettlementSearchesLive
        || "split-saved-settlement-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.splitSavedSettlementSearches,
          TABLES.splitGroupSettlementDays,
          TABLES.splitGroupSettlementLines]) {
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
