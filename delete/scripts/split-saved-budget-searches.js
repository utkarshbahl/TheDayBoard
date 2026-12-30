// Split saved budget searches (v654 BIG): your
// own saved searches only -- a keyword plus an
// optional central category. On open, each
// saved search shows a plain line naming your
// own monthly budgets that match it (keyword
// in the category or amount), worked out from
// your own budgets; nothing about a match is
// stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches, with a plain All plus each
// category in your saved searches as a
// category filter (v655 SMALL). Nobody else
// sees them; no counts are shown. Copy and
// limits central in
// SPLIT.budgetSavedSearches, categories in
// SPLIT.budgets.categories. Signed-out hides
// the panel; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, SPLIT }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.budgetSavedSearches ?? {};
const CATEGORIES = SPLIT.budgets?.categories ?? [];
const panel = document.querySelector(
  "#splitSavedBudgetSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const amountText = (amount) => {
    const value = Number(amount) || 0;
    return `${SS.amountPrefix ?? ""}${Math.abs(value)
      .toLocaleString(SS.amountLocale ?? "en-IN",
        { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
  };
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own
  // budgets a saved search matches.
  function splitBudgetSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.category]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function splitBudgetSavedCategoryFilterMatches(
      saved, filter, allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key || key === String(allValue ?? "any")
        .toLowerCase()
      || String(saved?.category ?? "").trim().toLowerCase()
        === key;
  }
  function splitBudgetSavedCategoryFilterOptions(
      items, categories, allLabel, allValue) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.category ?? "").trim().toLowerCase()));
    return [[allValue ?? "any", allLabel ?? ""],
      ...(categories ?? []).filter((category) =>
        present.has(String(category).toLowerCase()))
        .map((category) => [category, category])];
  }
  function splitBudgetSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function splitBudgetSavedBudgetMatches(saved, budgets,
      categories, nameLine, formatAmount) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const category = String(saved?.category ?? "").trim();
    if (!key) return [];
    const order = new Map((categories ?? []).map(
      (name, index) => [name, index]));
    return [...(budgets ?? [])]
      .sort((a, b) => (order.get(a?.category) ?? 999)
        - (order.get(b?.category) ?? 999))
      .filter((budget) =>
        [budget?.category, String(budget?.amount ?? ""),
          formatAmount(budget?.amount)]
          .some((value) => String(value ?? "")
            .toLowerCase().includes(key))
        && (!category
          || String(budget?.category ?? "") === category))
      .map((budget) => fill(nameLine, {
        category: budget.category ?? "",
        amount: formatAmount(budget.amount) }));
  }

  let items = [];
  let budgets = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = SS.categoryFilter?.allValue ?? "any";
  let categoryFilterEnabled = true;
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
    return { keyword: "", category: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category
          && !CATEGORIES.includes(draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveSplitSavedBudgetSearch, {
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
      SS.categoryLabel ?? "");
    for (const optionValue of ["", ...CATEGORIES]) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionValue
        || SS.anyCategory || "";
      select.append(option);
    }
    select.value = CATEGORIES.includes(draft.category)
      ? draft.category : "";
    select.addEventListener("change", () => {
      draft.category = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.categoryLabel, select),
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
      category: item.category || SS.anyCategory })));
    if (enabled) {
      const matches = splitBudgetSavedBudgetMatches(
        item, budgets, CATEGORIES, SS.matchName,
        amountText);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          category: item.category ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteSplitSavedBudgetSearch,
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
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      categoryFilter = SS.categoryFilter?.allValue ?? "any";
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
      const CF = SS.categoryFilter ?? {};
      const allValue = CF.allValue ?? "any";
      if (categoryFilterEnabled) {
        const options =
          splitBudgetSavedCategoryFilterOptions(
            items, CATEGORIES, CF.allLabel, allValue);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === categoryFilter.toLowerCase())) {
          categoryFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === categoryFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (categoryFilter.toLowerCase()
                === value.toLowerCase()) return;
            categoryFilter = value;
            render();
            if (RPCS
                .recordSplitSavedBudgetSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedBudgetSearchCategoryFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === categoryFilter.toLowerCase()));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        categoryFilter = allValue;
      }
    }
    const visible = splitBudgetSavedSortItems(
      items.filter((item) =>
        splitBudgetSavedCategoryFilterMatches(item,
          enabled && categoryFilterEnabled
            ? categoryFilter
            : (SS.categoryFilter?.allValue ?? "any"),
          SS.categoryFilter?.allValue ?? "any")
        && splitBudgetSavedMatches(
          item, enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && categoryFilterEnabled
            && categoryFilter.toLowerCase() !== String(
              SS.categoryFilter?.allValue ?? "any")
              .toLowerCase()
            ? (SS.categoryFilter?.empty ?? SS.emptySearch)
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
        RPCS.mySplitSavedBudgetSearches,
        { p_count_view: countView });
      if (error) throw error;
      if (result?.parentEnabled === false) {
        panel.hidden = true;
        return;
      }
      budgets = Array.isArray(result?.budgets)
        ? result.budgets : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextCategoryFilterEnabled =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextCategoryFilterEnabled,
          next, budgets]);
      enabled = nextEnabled;
      categoryFilterEnabled = nextCategoryFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !categoryFilterEnabled) {
        categoryFilter =
          SS.categoryFilter?.allValue ?? "any";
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
        ?.splitSavedBudgetSearchesLive
        || "split-saved-budget-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.splitSavedBudgetSearches },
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
