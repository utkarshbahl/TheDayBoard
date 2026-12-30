// Split saved shopping searches
// (v700 BIG): your own saved searches only
// -- a keyword plus an optional status
// from the group shopping list's own
// central filters (the same list, no
// duplicates; a list with anything still
// needed is Needed, otherwise Bought when
// it has bought items, Empty when it has
// nothing). On open, each saved search
// shows a plain line naming the group
// shopping lists you belong to that match
// it (group name and status), worked out
// on the server for members only; items,
// prices and the member list are never in
// the payload and nothing about a match
// is stored, no alerts. Keyword matches
// the group name or status. Edit or
// delete your own, and search your own
// saved searches, with a plain All plus
// each central status present in your own
// saved searches as a status filter (v701
// SMALL; any-status searches only under
// All). Nobody else sees them;
// no counts are shown. Copy and limits
// central in SPLIT.shoppingSavedSearches,
// statuses in SPLIT_GROUPS.shopping
// .filters. The panel sits beside the
// split groups (where the shopping lists
// live); signed-out hides it; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT,
  SPLIT_GROUPS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.shoppingSavedSearches ?? {};
const SH = SPLIT_GROUPS.shopping ?? {};
const STATUSES = (SH.filters ?? [])
  .filter(([id]) => id !== "all");
const panel = document.querySelector(
  "#splitSavedShoppingSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusLabel = (id) =>
    STATUSES.find(([value]) => value === id)?.[1]
    ?? (id === "empty" ? SS.emptyStatusLabel : id)
    ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the shopping list's own status
  // wording.
  function splitShoppingSavedOwnMatches(saved, query,
      anyStatus, labelForStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.status || anyStatus,
      labelForStatus
        ? labelForStatus(saved?.status) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function splitShoppingSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function splitShoppingSavedMatchLine(matches,
      entryLine, labelForStatus, matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        group: match?.groupName ?? "",
        status: labelForStatus
          ? labelForStatus(match?.status)
          : match?.status ?? "",
      })).join(matchJoin ?? "; ");
  }

  function splitShoppingSavedStatusOptions(items,
      statuses, labelForStatus, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.status).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(statuses ?? [])
        .filter(([id]) => present.has(id))
        .map(([id]) => [id,
          labelForStatus ? labelForStatus(id) : id])];
  }
  function splitShoppingSavedStatusMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.status ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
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
      RPCS.saveSplitSavedShoppingSearch, {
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
        ? statusLabel(item.status)
        : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const names = splitShoppingSavedMatchLine(
        item.matches, SS.matchEntry, statusLabel,
        SS.matchJoin);
      wrap.append(note(names
        ? fill(SS.matchLine, { names })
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
        RPCS.deleteSplitSavedShoppingSearch,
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
        ? SS.featureOff : SS.shoppingOff));
      searchQuery = "";
      statusFilter = "all";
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
      if (statusFilterEnabled) {
        const options =
          splitShoppingSavedStatusOptions(
            items, STATUSES, statusLabel, SF.allLabel);
        if (!options.some(([value]) =>
            value === statusFilter)) {
          statusFilter = "all";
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
                .recordSplitSavedShoppingSearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedShoppingSearchStatusFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === statusFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        statusFilter = "all";
      }
    }
    const visible = splitShoppingSavedSortItems(
      items.filter((item) =>
        splitShoppingSavedStatusMatches(item,
          enabled && parentEnabled && statusFilterEnabled
            ? statusFilter : "all")
        && splitShoppingSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyStatus, statusLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && statusFilterEnabled
            && statusFilter !== "all"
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
        RPCS.mySplitSavedShoppingSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextStatusFilterEnabled =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextStatusFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      statusFilterEnabled = nextStatusFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !statusFilterEnabled) {
        statusFilter = "all";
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
        ?.splitSavedShoppingSearchesLive
        || "split-saved-shopping-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.splitSavedShoppingSearches,
          TABLES.splitGroups,
          TABLES.splitGroupMembers,
          TABLES.splitGroupShoppingItems]) {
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
