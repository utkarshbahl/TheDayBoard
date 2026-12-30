// Placements saved document searches (v671
// BIG): your own saved searches only -- a
// keyword plus an optional type and/or status
// from the central PLACEMENTS.documentChecklist
// lists (the same lists, no duplicate). On open,
// each saved search shows a plain line naming
// your own documents that match it (name, type,
// status and expiry as the checklist shows them;
// never the link; keyword matches name or type),
// worked out on the server from your own
// documents only; nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches,
// with a plain All plus each central document
// type present in your own saved searches as a
// type filter (v672 SMALL; any-type searches
// only under All). Nobody else sees them; no
// counts are shown.
// Copy and limits central in
// PLACEMENTS.savedDocumentSearches. Signed-out
// hides the panel; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = PLACEMENTS.savedDocumentSearches ?? {};
const TYPES = PLACEMENTS.documentChecklist?.types ?? [];
const STATUSES = PLACEMENTS.documentChecklist?.statuses ?? [];
const panel = document.querySelector(
  "#placementSavedDocumentSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const typeName = (id) => TYPES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const statusName = (id) => STATUSES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function placementDocumentSavedMatches(saved, query,
      types, statuses, anyType, anyStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const type = saved?.docType
      ? (types ?? []).find(([id]) =>
          id === saved.docType)?.[1] ?? ""
      : (anyType ?? "");
    const status = saved?.status
      ? (statuses ?? []).find(([id]) =>
          id === saved.status)?.[1] ?? ""
      : (anyStatus ?? "");
    return [saved?.keyword, saved?.docType, type,
      saved?.status, status]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function placementDocumentSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function placementDocumentSavedMatchLines(matches,
      types, statuses, line, lineExpiry) {
    return (matches ?? []).map((doc) => {
      const type = (types ?? []).find(([id]) =>
        id === doc?.docType)?.[1]
        ?? doc?.docType ?? "";
      return fill(doc?.expiryDate ? lineExpiry : line, {
        name: String(doc?.name ?? "").trim() || type,
        type,
        status: (statuses ?? []).find(([id]) =>
          id === doc?.status)?.[1]
          ?? doc?.status ?? "",
        expiry: doc?.expiryDate ?? "" });
    });
  }

  function placementDocumentSavedTypeOptions(items,
      types, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.docType).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(types ?? [])
        .filter(([id]) => present.has(id))];
  }
  function placementDocumentSavedTypeMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.docType ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let typeFilter = "all";
  let typeFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "placement-tracker-intro") => {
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
    row.className = "placement-tracker-form";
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
    return { keyword: "", docType: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.docType && !TYPES
          .some(([id]) => id === draft.docType))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePlacementSavedDocumentSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_doc_type: draft.docType,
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
      field(SS.typeLabel, selectInput(TYPES,
        SS.anyType, draft.docType, SS.typeLabel,
        (value) => { draft.docType = value; })),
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
      type: item.docType
        ? typeName(item.docType) : SS.anyType,
      status: item.status
        ? statusName(item.status) : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = placementDocumentSavedMatchLines(
        item.matches, TYPES, STATUSES, SS.matchName,
        SS.matchNameExpiry);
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
          docType: item.docType ?? "",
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
        RPCS.deletePlacementSavedDocumentSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.className = "placement-tracker-title";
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
        ? SS.featureOff : SS.checklistOff));
      searchQuery = "";
      typeFilter = "all";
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
      const TF = SS.typeFilter ?? {};
      if (typeFilterEnabled) {
        const options =
          placementDocumentSavedTypeOptions(
            items, TYPES, TF.allLabel);
        if (!options.some(([value]) =>
            value === typeFilter)) {
          typeFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = TF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === typeFilter
            ? `${label} \u2713` : label, () => {
            if (typeFilter === value) return;
            typeFilter = value;
            render();
            if (RPCS
                .recordPlacementSavedDocumentSearchTypeFilter) {
              void supabase.rpc(RPCS
                .recordPlacementSavedDocumentSearchTypeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === typeFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        typeFilter = "all";
      }
    }
    const visible = placementDocumentSavedSortItems(
      items.filter((item) =>
        placementDocumentSavedTypeMatches(item,
          enabled && parentEnabled && typeFilterEnabled
            ? typeFilter : "all")
        && placementDocumentSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          TYPES, STATUSES, SS.anyType, SS.anyStatus)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && typeFilterEnabled
            && typeFilter !== "all"
            ? (SS.typeFilter?.empty ?? SS.emptySearch)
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
        RPCS.myPlacementSavedDocumentSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextTypeFilterEnabled =
        result?.typeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextTypeFilterEnabled,
          next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      typeFilterEnabled = nextTypeFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !typeFilterEnabled) {
        typeFilter = "all";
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
        ?.placementSavedDocumentSearchesLive
        || "placement-saved-document-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.placementSavedDocumentSearches,
          TABLES.placementDocuments]) {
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
