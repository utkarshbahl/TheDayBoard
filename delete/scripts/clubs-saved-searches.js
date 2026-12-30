// Clubs saved searches (v632 BIG): your own saved
// searches only -- a keyword plus a category from
// the central CLUBS labels (or all categories). On
// open, each saved search shows a plain line naming
// the clubs in the central CLUBS list that match
// it, worked out on this device; nothing about a
// match is sent or stored and no alerts are sent.
// Edit or delete your own, and search your own
// saved searches. Nobody else sees your saved
// searches; no counts are shown. Copy and limits
// central in CLUBS.savedSearches. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, CLUBS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CLUBS.savedSearches ?? {};
const LABELS = CLUBS.labels ?? {};
const CLUB_ITEMS = CLUBS.items ?? [];
const host = document.querySelector(".clubs-page");
const anchor = document.querySelector("#clubSearchBox");
if (host && anchor) {
  const panel = document.createElement("section");
  panel.className = "club-planner";
  panel.id = "clubsSavedSearches";
  panel.hidden = true;
  anchor.before(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): whether
  // a central club matches a saved search, whether a
  // saved search matches the own-search text, labels.
  function clubSavedMatchesClub(saved, club, labels) {
    if (saved?.category && saved.category !== "all"
        && club?.[0] !== saved.category) return false;
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase();
    if (!key) return false;
    return [club?.[1], club?.[2], club?.[3],
      labels?.[club?.[0]]]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function clubSavedMatches(saved, query, labels,
      allLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const categoryLabel = saved?.category === "all"
      ? (allLabel ?? "")
      : (labels?.[saved?.category] ?? "");
    return [saved?.keyword, categoryLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function clubSavedCategoryMatches(saved, filter) {
    return !filter || filter === "all"
      || saved?.category === filter;
  }
  function clubSavedCategoryOptions(items, labels,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.category));
    return [["all", allLabel ?? ""],
      ...Object.entries(labels ?? {})
        .filter(([value]) => present.has(value))];
  }
  function clubSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = "all";
  let categoryFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "club-planner-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "club-share-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, build) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, build());
    return label;
  };
  const categoryLabel = (id) => id === "all"
    ? (SS.allCategoriesLabel ?? "")
    : (LABELS[id] ?? id ?? "");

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
    return { keyword: "", category: "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (!keyword
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category !== "all"
          && !Object.hasOwn(LABELS, draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveClubsSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_category: draft.category,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = document.createElement("div");
    form.className = "club-event-form";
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
    const category = document.createElement("select");
    category.setAttribute("aria-label",
      SS.categoryLabel ?? "");
    for (const [value, label] of [
      ["all", SS.allCategoriesLabel ?? ""],
      ...Object.entries(LABELS)]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.category === value;
      category.append(option);
    }
    category.addEventListener("change", () => {
      draft.category = category.value;
    });
    form.append(
      field(SS.keywordLabel, () => keyword),
      field(SS.categoryLabel, () => category));
    const actions = document.createElement("div");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
      () => void saveSearch(), busy.has("save")));
    if (editingId) {
      actions.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    form.append(actions);
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.className = "club-planner-item";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      category: categoryLabel(item.category) })));
    const matches = CLUB_ITEMS.filter((club) =>
      clubSavedMatchesClub(item, club, LABELS));
    wrap.append(note(matches.length
      ? fill(SS.matchLine, { names: matches
          .map((club) => club[1] ?? "")
          .join(SS.matchJoin ?? ", ") })
      : SS.noMatchLine));
    const actions = document.createElement("div");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          category: item.category ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteClubsSavedSearch,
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
      const row = document.createElement("div");
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      categoryFilter = "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const searchWrap = document.createElement("div");
      searchWrap.className = "club-event-form";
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
      searchWrap.append(field(SS.searchLabel, () => search));
      panel.append(searchWrap);
      const CF = SS.categoryFilter ?? {};
      if (categoryFilterEnabled) {
        const options = clubSavedCategoryOptions(
          items, LABELS, CF.allLabel);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = "all";
        }
        const row = document.createElement("div");
        const name = document.createElement("span");
        name.className = "club-planner-hint";
        name.textContent = CF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === categoryFilter
            ? `${label} \u2713` : label, () => {
            if (categoryFilter === value) return;
            categoryFilter = value;
            render();
            if (RPCS.recordClubsSavedSearchCategoryFilter) {
              void supabase.rpc(
                RPCS.recordClubsSavedSearchCategoryFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        categoryFilter = "all";
      }
    }
    const visible = clubSavedSortItems(items.filter((item) =>
      clubSavedCategoryMatches(item,
        enabled && categoryFilterEnabled
          ? categoryFilter : "all")
      && clubSavedMatches(item, enabled ? searchQuery : "",
        LABELS, SS.allCategoriesLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && categoryFilterEnabled
            && categoryFilter !== "all"
            ? (SS.categoryFilter?.empty ?? SS.emptySearch)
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
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } =
        await supabase.rpc(RPCS.myClubsSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextCategoryFilterEnabled =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextCategoryFilterEnabled, next]);
      enabled = nextEnabled;
      categoryFilterEnabled = nextCategoryFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !categoryFilterEnabled) {
        categoryFilter = "all";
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
      const base = CHANNELS?.clubsSavedSearchesLive
        || "clubs-saved-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.clubSavedSearches },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
