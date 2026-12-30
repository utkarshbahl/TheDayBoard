// People saved lend searches (v703
// BIG): your own saved searches only --
// a keyword plus an optional category,
// kind and/or status from the central
// lend & borrow lists (the same lists,
// no duplicates). On open, each saved
// search shows a plain line naming
// lend & borrow posts exactly as the
// board lets you see them (title,
// category, kind, status and the poster
// @username as the board shows them),
// worked out on the server reusing
// board visibility; condition notes,
// notes, dates and loan details are
// never in the payload, blocked people
// are excluded and nothing about a
// match is stored, no alerts. Keyword
// matches title, category, @username
// or status. Edit or delete your own,
// and search your own saved searches,
// with a plain All plus each central
// category in your saved searches as a
// category filter (v704 SMALL).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// PEOPLE.lendBorrow.savedSearches,
// categories, kinds and statuses in
// PEOPLE.lendBorrow. The panel sits
// near the lend & borrow board;
// signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const LB = PEOPLE.lendBorrow ?? {};
const SS = LB.savedSearches ?? {};
const CATEGORIES = LB.categories ?? [];
const STATUSES = Object.entries(LB.postStatusLabels ?? {});
const KINDS = Object.entries(LB.kindLabels ?? {});
const panel = document.querySelector(
  "#peopleSavedLendSearches");
const boardPanel = document.querySelector(
  "#peopleLendBorrow");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusLabel = (id) =>
    STATUSES.find(([value]) => value === id)?.[1]
    ?? id ?? "";
  const kindLabel = (id) =>
    KINDS.find(([value]) => value === id)?.[1]
    ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the board's own status wording.
  function lendSavedOwnMatches(saved, query,
      anyCategory, anyKind, anyStatus,
      labelForKind, labelForStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.category || anyCategory,
      saved?.kind || anyKind,
      labelForKind ? labelForKind(saved?.kind) : "",
      saved?.status || anyStatus,
      labelForStatus ? labelForStatus(saved?.status) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function lendSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function lendSavedCategoryOptions(items,
      categories, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.category).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(categories ?? [])
        .filter((category) => present.has(category))
        .map((category) => [category, category])];
  }
  function lendSavedCategoryMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.category ?? "").trim() === key;
  }
  function lendSavedMatchLine(matches, entryLine,
      labelForKind, labelForStatus, matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        title: match?.title ?? "",
        category: match?.category ?? "",
        kind: labelForKind
          ? labelForKind(match?.kind)
          : match?.kind ?? "",
        status: labelForStatus
          ? labelForStatus(match?.status)
          : match?.status ?? "",
        username: match?.posterUsername ?? "",
      })).join(matchJoin ?? "; ");
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter =
    SS.categoryFilter?.allValue ?? "all";
  let categoryFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(boardPanel?.hidden);
  };
  if (boardPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      boardPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

  const note = (text, cls = "people-profile-line") => {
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
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "people-profile-line";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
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
    return { keyword: "", category: "", kind: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category
          && !CATEGORIES.includes(draft.category))
        || (draft.kind
          && !KINDS.some(([id]) => id === draft.kind))
        || (draft.status
          && !STATUSES.some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleSavedLendSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_category: draft.category,
        p_kind: draft.kind,
        p_status: draft.status,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function selectField(options, value, anyLabel,
      labelText, onChange) {
    const select = document.createElement("select");
    select.className = "people-recent-search";
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      option.selected = value === optionValue;
      select.append(option);
    }
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return select;
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = formRow();
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "people-recent-search";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const category = selectField(
      CATEGORIES.map((name) => [name, name]),
      draft.category, SS.anyCategoryLabel,
      SS.categoryLabel, (value) => {
        draft.category = value;
      });
    const kind = selectField(KINDS, draft.kind,
      SS.anyKindLabel, SS.kindLabel, (value) => {
        draft.kind = value;
      });
    const status = selectField(STATUSES, draft.status,
      SS.anyStatusLabel, SS.statusLabel, (value) => {
        draft.status = value;
      });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.categoryLabel, category),
      field(SS.kindLabel, kind),
      field(SS.statusLabel, status),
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
      keyword: item.keyword ?? "" }),
      "people-profile-title"));
    wrap.append(note(fill(SS.metaLine, {
      category: item.category || SS.anyCategoryLabel,
      kind: item.kind
        ? kindLabel(item.kind)
        : SS.anyKindLabel,
      status: item.status
        ? statusLabel(item.status)
        : SS.anyStatusLabel })));
    if (enabled && parentEnabled) {
      const names = lendSavedMatchLine(
        item.matches, SS.matchEntry, kindLabel,
        statusLabel, SS.matchJoin);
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
          category: item.category ?? "",
          kind: item.kind ?? "",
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
        RPCS.deletePeopleSavedLendSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
      note(SS.hint));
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
        ? SS.featureOff : SS.boardOff));
      searchQuery = "";
      categoryFilter =
        SS.categoryFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "people-recent-search";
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
      const CF = SS.categoryFilter ?? {};
      if (categoryFilterEnabled) {
        const options =
          lendSavedCategoryOptions(items,
            CATEGORIES, CF.allLabel, CF.allValue);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = CF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === categoryFilter
            ? `${label} \u2713` : label, () => {
            if (categoryFilter === value) return;
            categoryFilter = value;
            render();
            if (RPCS
                .recordPeopleSavedLendSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordPeopleSavedLendSearchCategoryFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        categoryFilter = CF.allValue ?? "all";
      }
    }
    const visible =
      lendSavedSortItems(items.filter(
        (item) => lendSavedCategoryMatches(item,
            enabled && parentEnabled
              && categoryFilterEnabled
              ? categoryFilter
              : (SS.categoryFilter?.allValue ?? "all"),
            SS.categoryFilter?.allValue ?? "all")
          && lendSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyCategoryLabel, SS.anyKindLabel,
          SS.anyStatusLabel, kindLabel,
          statusLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && categoryFilterEnabled
            && categoryFilter
              !== (SS.categoryFilter?.allValue ?? "all")
            ? (SS.categoryFilter?.empty
              ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) panel.append(renderItem(item));
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      signedIn = Boolean(sessionData?.session?.user?.id);
      if (!signedIn) {
        syncVisibility();
        return;
      }
      const { data: result, error } =
        await supabase.rpc(
          RPCS.myPeopleSavedLendSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextCategoryFilterEnabled =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextCategoryFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      categoryFilterEnabled =
        nextCategoryFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !categoryFilterEnabled) {
        categoryFilter =
          SS.categoryFilter?.allValue ?? "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      } else {
        syncVisibility();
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
        ?.peopleSavedLendSearchesLive
        || "people-saved-lend-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peopleSavedLendSearches,
          TABLES.peopleLendBorrowPosts]) {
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
