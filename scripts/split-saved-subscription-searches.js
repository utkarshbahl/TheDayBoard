// Split saved subscription searches (v673
// BIG): your own saved searches only -- a
// keyword plus an optional cycle from the
// central SPLIT.subscriptions cycles and/or an
// optional category from the central
// SPLIT.budgets.categories (the same lists, no
// duplicates). On open, each saved search shows
// a plain line naming your own subscriptions
// that match it (name, amount, cycle, category,
// status and next renewal as the tracker shows
// them; keyword matches name or category),
// worked out on the server from your own
// subscriptions only; nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// SPLIT.savedSubscriptionSearches. The panel
// sits near the subscription tracker;
// signed-out hides it; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT }
  from "./config.js";
import { formatMoney } from "./helpers.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.savedSubscriptionSearches ?? {};
const CYCLES = SPLIT.subscriptions?.cycles ?? [];
const STATUSES = SPLIT.subscriptions?.statuses ?? [];
const CATEGORIES = SPLIT.budgets?.categories ?? [];
const panel = document.querySelector(
  "#splitSavedSubscriptionSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const cycleName = (id) => CYCLES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function subscriptionSavedMatches(saved, query,
      cycles, anyCycle, anyCategory) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const cycle = saved?.cycle
      ? (cycles ?? []).find(([id]) =>
          id === saved.cycle)?.[1] ?? ""
      : (anyCycle ?? "");
    return [saved?.keyword, saved?.cycle, cycle,
      saved?.category || (anyCategory ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function subscriptionSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function subscriptionSavedCycleFilterMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key || key === String(allValue ?? "any")
        .toLowerCase()
      || String(saved?.cycle ?? "").trim().toLowerCase()
        === key;
  }
  function subscriptionSavedCycleFilterOptions(items,
      cycles, allLabel, allValue) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.cycle ?? "").trim().toLowerCase()));
    return [[allValue ?? "any", allLabel ?? ""],
      ...(cycles ?? []).filter(([id]) =>
        present.has(String(id).toLowerCase()))];
  }
  function subscriptionSavedMatchLines(matches,
      cycles, statuses, line, money) {
    return (matches ?? []).map((sub) => fill(line, {
      name: sub?.name ?? "",
      amount: money((Number(sub?.amountPaise) || 0)
        / 100),
      cycle: (cycles ?? []).find(([id]) =>
        id === sub?.cycle)?.[1] ?? sub?.cycle ?? "",
      category: sub?.category ?? "",
      status: (statuses ?? []).find(([id]) =>
        id === sub?.status)?.[1] ?? sub?.status ?? "",
      date: sub?.renewalDate ?? "" }));
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let cycleFilter = SS.cycleFilter?.allValue ?? "any";
  let cycleFilterEnabled = true;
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
    return { keyword: "", cycle: "", category: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.cycle && !CYCLES
          .some(([id]) => id === draft.cycle))
        || (draft.category
          && !CATEGORIES.includes(draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveSplitSavedSubscriptionSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_cycle: draft.cycle,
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
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.cycleLabel, selectInput(CYCLES,
        SS.anyCycle, draft.cycle, SS.cycleLabel,
        (value) => { draft.cycle = value; })),
      field(SS.categoryLabel, selectInput(
        CATEGORIES.map((category) =>
          [category, category]),
        SS.anyCategory, draft.category, SS.categoryLabel,
        (value) => { draft.category = value; })),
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
      cycle: item.cycle
        ? cycleName(item.cycle) : SS.anyCycle,
      category: item.category || SS.anyCategory })));
    if (enabled && parentEnabled) {
      const matches = subscriptionSavedMatchLines(
        item.matches, CYCLES, STATUSES, SS.matchName,
        formatMoney);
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
          cycle: item.cycle ?? "",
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
        RPCS.deleteSplitSavedSubscriptionSearch,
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
        ? SS.featureOff : SS.trackerOff));
      searchQuery = "";
      cycleFilter = SS.cycleFilter?.allValue ?? "any";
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
      const CF = SS.cycleFilter ?? {};
      const allValue = CF.allValue ?? "any";
      if (cycleFilterEnabled) {
        const options =
          subscriptionSavedCycleFilterOptions(
            items, CYCLES, CF.allLabel, allValue);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === cycleFilter.toLowerCase())) {
          cycleFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === cycleFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (cycleFilter.toLowerCase()
                === value.toLowerCase()) return;
            cycleFilter = value;
            render();
            if (RPCS
                .recordSplitSavedSubscriptionSearchCycleFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedSubscriptionSearchCycleFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === cycleFilter.toLowerCase()));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        cycleFilter = allValue;
      }
    }
    const visible = subscriptionSavedSortItems(
      items.filter((item) =>
        subscriptionSavedCycleFilterMatches(item,
            enabled && parentEnabled
                && cycleFilterEnabled
              ? cycleFilter
              : (SS.cycleFilter?.allValue ?? "any"),
            SS.cycleFilter?.allValue ?? "any")
          && subscriptionSavedMatches(item,
            enabled && parentEnabled ? searchQuery : "",
            CYCLES, SS.anyCycle, SS.anyCategory)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && cycleFilterEnabled
            && cycleFilter.toLowerCase() !== String(
              SS.cycleFilter?.allValue ?? "any")
              .toLowerCase()
            ? (SS.cycleFilter?.empty ?? SS.emptySearch)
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
        RPCS.mySplitSavedSubscriptionSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextCycleFilterEnabled =
        result?.cycleFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextCycleFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      cycleFilterEnabled = nextCycleFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !cycleFilterEnabled) {
        cycleFilter = SS.cycleFilter?.allValue ?? "any";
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
        ?.splitSavedSubscriptionSearchesLive
        || "split-saved-subscription-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.splitSavedSubscriptionSearches,
          TABLES.splitSubscriptions]) {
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
