// Lost & Found saved searches (v631 BIG): your own
// saved searches only -- a keyword plus a kind (All,
// Lost or Found) and a category from the central
// filter list (or all categories). On open, each
// saved search shows a plain line naming the current
// approved listings that match it, worked out on
// this device from the public listings using the
// central category keywords; nothing about a match
// is sent or stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches. Distinct from watching one listing.
// Nobody else sees your saved searches; no counts
// are shown. Copy and limits central in
// LOST_FOUND.savedSearches. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, LOST_FOUND }
  from "./config.js";
import { supabase } from "./supabase.js";
import { fetchAllRows }
  from "./helpers.js?v=20261226-placementdiarysearchclubfilter728";

const SS = LOST_FOUND.savedSearches ?? {};
const CATEGORIES = LOST_FOUND.filters?.categories ?? [];
const host = document.querySelector(".lostfound-page");
const listingSection =
  document.querySelector(".lf-listing-section");
if (host && listingSection) {
  const panel = document.createElement("section");
  panel.className = "lf-claims";
  panel.id = "lostFoundSavedSearches";
  panel.hidden = true;
  listingSection.before(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): central
  // category of a listing, whether a listing matches
  // a saved search, whether a saved search matches
  // the own-search text, and labels.
  function savedCategoryOf(item, categories) {
    const text = (`${item?.title || ""} `
      + `${item?.description || ""}`).toLowerCase();
    return (categories ?? []).find((category) =>
      (category.keywords ?? []).some((keyword) =>
        text.includes(keyword)))
      || (categories ?? [])[(categories ?? []).length - 1]
      || { id: "other", label: "Other" };
  }
  function savedListingMatches(saved, item, categories) {
    if (saved?.kind && saved.kind !== "all"
        && item?.item_type !== saved.kind) return false;
    if (saved?.category && saved.category !== "all"
        && savedCategoryOf(item, categories).id
          !== saved.category) return false;
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase();
    if (!key) return false;
    return `${item?.title || ""} ${item?.description || ""}`
      .toLowerCase().includes(key);
  }
  function savedMatches(saved, query, kinds, categories) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const kindLabel = (kinds ?? [])
      .find(([id]) => id === saved?.kind)?.[1] ?? "";
    const categoryLabel = saved?.category === "all"
      ? "" : ((categories ?? [])
        .find((c) => c.id === saved?.category)?.label ?? "");
    return [saved?.keyword, kindLabel, categoryLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function savedKindMatches(saved, kind) {
    return !kind || kind === "all" || saved?.kind === kind;
  }
  function savedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }

  let items = [];
  let listings = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let kindFilter = "all";
  let kindFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "lf-claim-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "lf-claim-send";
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
  const kindLabel = (id) => (SS.kinds ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const categoryLabel = (id) => id === "all"
    ? (SS.allCategoriesLabel ?? "")
    : (CATEGORIES.find((c) => c.id === id)?.label ?? id ?? "");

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
    return { keyword: "", kind: "all", category: "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (!keyword
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !(SS.kinds ?? []).some(([id]) => id === draft.kind)
        || (draft.category !== "all"
          && !CATEGORIES.some((c) => c.id === draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveLostFoundSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_kind: draft.kind,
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
    form.className = "lf-claim-thread";
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "lf-claim-input";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const kind = document.createElement("select");
    kind.className = "lf-claim-input";
    kind.setAttribute("aria-label", SS.kindLabel ?? "");
    for (const [value, label] of SS.kinds ?? []) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.kind === value;
      kind.append(option);
    }
    kind.addEventListener("change", () => {
      draft.kind = kind.value;
    });
    const category = document.createElement("select");
    category.className = "lf-claim-input";
    category.setAttribute("aria-label",
      SS.categoryLabel ?? "");
    for (const [value, label] of [
      ["all", SS.allCategoriesLabel ?? "" ],
      ...CATEGORIES.map((c) => [c.id, c.label])]) {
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
      field(SS.kindLabel, () => kind),
      field(SS.categoryLabel, () => category));
    const actions = document.createElement("div");
    actions.className = "lf-claim-actions";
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
    wrap.className = "lf-claim-thread";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      kind: kindLabel(item.kind),
      category: categoryLabel(item.category) })));
    const matches = listings.filter((listing) =>
      savedListingMatches(item, listing, CATEGORIES));
    wrap.append(note(matches.length
      ? fill(SS.matchLine, { titles: matches
          .map((listing) => listing.title ?? "")
          .join(SS.matchJoin ?? ", ") })
      : SS.noMatchLine));
    const actions = document.createElement("div");
    actions.className = "lf-claim-actions";
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          kind: item.kind ?? "all",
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
        RPCS.deleteLostFoundSavedSearch,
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
      row.className = "lf-claim-actions";
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      kindFilter = "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "lf-claim-input";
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
      panel.append(field(SS.searchLabel, () => search));
      const KF = SS.kindFilter ?? {};
      if (kindFilterEnabled) {
        const kindRow = document.createElement("div");
        kindRow.className = "lf-claim-actions";
        const kindName = document.createElement("span");
        kindName.className = "lf-claim-hint";
        kindName.textContent = KF.label ?? "";
        kindRow.append(kindName);
        for (const [value, label] of SS.kinds ?? []) {
          const chip = btn(value === kindFilter
            ? `${label} \u2713` : label, () => {
            if (kindFilter === value) return;
            kindFilter = value;
            render();
            if (RPCS.recordLostFoundSavedSearchKindFilter) {
              void supabase.rpc(
                RPCS.recordLostFoundSavedSearchKindFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === kindFilter));
          kindRow.append(chip);
        }
        panel.append(kindRow);
      } else {
        kindFilter = "all";
      }
    }
    const visible = savedSortItems(items.filter((item) =>
      savedKindMatches(item,
        enabled && kindFilterEnabled ? kindFilter : "all")
      && savedMatches(item, enabled ? searchQuery : "",
        SS.kinds, CATEGORIES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && kindFilterEnabled
            && kindFilter !== "all"
            ? (SS.kindFilter?.empty ?? SS.emptySearch)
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
      const [{ data: result, error }, listingResult] =
        await Promise.all([
          supabase.rpc(RPCS.myLostFoundSavedSearches,
            { p_count_view: countView }),
          fetchAllRows((from, to) => supabase
            .from(TABLES.lostFoundItems)
            .select("id,item_type,title,description")
            .eq("status", "approved")
            .order("created_at", { ascending: false })
            .range(from, to)),
        ]);
      if (error) throw error;
      if (listingResult.error) throw listingResult.error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextKindFilterEnabled =
        result?.kindFilterEnabled !== false;
      const nextListings = listingResult.data ?? [];
      const nextSignature = JSON.stringify(
        [nextEnabled, nextKindFilterEnabled, next,
          nextListings]);
      enabled = nextEnabled;
      kindFilterEnabled = nextKindFilterEnabled;
      if (!enabled || !kindFilterEnabled) kindFilter = "all";
      if (!enabled) searchQuery = "";
      items = next;
      listings = nextListings;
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
      const base = CHANNELS?.lostFoundSavedSearchesLive
        || "lost-found-saved-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.lostFoundSavedSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.lostFoundItems },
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
