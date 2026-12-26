// Split saved savings searches (v658 BIG,
// scope filter v659 SMALL):
// your own saved searches only -- a keyword
// plus a scope (all my savings, my personal
// savings goals, or my group savings clubs).
// On open, each saved search shows a plain
// line naming your own savings goals and the
// savings clubs you are in that match it
// (keyword in the name or amount), worked out
// from your own goals and clubs; nothing
// about a match is stored and no alerts are
// sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees
// them; no counts are shown. Copy, scopes and
// limits central in SPLIT.savingsSavedSearches.
// Signed-out hides the panel; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.savingsSavedSearches ?? {};
const SCOPES = SS.scopeOptions ?? [];
const panel = document.querySelector(
  "#splitSavedSavingsSearches");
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
  const scopeLabel = (id) => SCOPES.find(
    (option) => option.id === id)?.label ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own
  // savings a saved search matches by scope.
  function splitSavingsSavedMatches(saved, query,
      labelForScope) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.scope,
      labelForScope ? labelForScope(saved?.scope) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function splitSavingsScopeFilterMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key || key === String(allValue ?? "any")
        .toLowerCase()
      || String(saved?.scope ?? "").trim().toLowerCase()
        === key;
  }
  function splitSavingsScopeFilterOptions(items,
      options, allLabel, allValue) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.scope ?? "").trim().toLowerCase()));
    return [[allValue ?? "any", allLabel ?? ""],
      ...(options ?? []).filter((option) =>
        present.has(String(option.id).toLowerCase()))
        .map((option) => [option.id, option.label])];
  }
  function splitSavingsSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function splitSavingsSavedSavingsMatches(saved,
      goals, clubs, goalName, clubName,
      formatAmount) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const scope = String(saved?.scope ?? "all");
    if (!key) return [];
    const hit = (name, amounts) =>
      [name, ...amounts.flatMap((amount) =>
        [String(amount ?? ""), formatAmount(amount)])]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key));
    const names = [];
    if (scope === "all" || scope === "personal") {
      for (const goal of [...(goals ?? [])].sort((a, b) =>
          String(a?.title ?? "")
            .localeCompare(String(b?.title ?? "")))) {
        if (hit(goal?.title, [goal?.target, goal?.saved])) {
          names.push(fill(goalName,
            { name: goal.title ?? "" }));
        }
      }
    }
    if (scope === "all" || scope === "group") {
      for (const club of [...(clubs ?? [])].sort((a, b) =>
          String(a?.name ?? "")
            .localeCompare(String(b?.name ?? "")))) {
        if (hit(club?.name,
            [club?.goalAmount, club?.savedTotal])) {
          names.push(fill(clubName,
            { name: club.name ?? "" }));
        }
      }
    }
    return names;
  }

  let items = [];
  let goals = [];
  let clubs = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let scopeFilter = SS.scopeFilter?.allValue ?? "any";
  let scopeFilterEnabled = true;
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
    return { keyword: "",
      scope: SCOPES[0]?.id ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !SCOPES.some((option) =>
          option.id === draft.scope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveSplitSavedSavingsSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_scope: draft.scope,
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
      SS.scopeLabel ?? "");
    for (const option of SCOPES) {
      const el = document.createElement("option");
      el.value = option.id;
      el.textContent = option.label ?? option.id;
      select.append(el);
    }
    select.value = SCOPES.some((option) =>
      option.id === draft.scope)
      ? draft.scope : (SCOPES[0]?.id ?? "all");
    select.addEventListener("change", () => {
      draft.scope = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.scopeLabel, select),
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
      scope: scopeLabel(item.scope) })));
    if (enabled && parentEnabled) {
      const matches = splitSavingsSavedSavingsMatches(
        item, goals, clubs, SS.matchNameGoal,
        SS.matchNameClub, amountText);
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
          scope: item.scope ?? SCOPES[0]?.id ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteSplitSavedSavingsSearch,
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
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.savingsOff));
      searchQuery = "";
      scopeFilter = SS.scopeFilter?.allValue ?? "any";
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
      const SF = SS.scopeFilter ?? {};
      const allValue = SF.allValue ?? "any";
      if (scopeFilterEnabled) {
        const options = splitSavingsScopeFilterOptions(
          items, SCOPES, SF.allLabel, allValue);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === scopeFilter.toLowerCase())) {
          scopeFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === scopeFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (scopeFilter.toLowerCase()
                === value.toLowerCase()) return;
            scopeFilter = value;
            render();
            if (RPCS
                .recordSplitSavedSavingsSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedSavingsSearchScopeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === scopeFilter.toLowerCase()));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        scopeFilter = allValue;
      }
    }
    const visible = splitSavingsSavedSortItems(
      items.filter((item) =>
        splitSavingsScopeFilterMatches(item,
          enabled && parentEnabled && scopeFilterEnabled
            ? scopeFilter
            : (SS.scopeFilter?.allValue ?? "any"),
          SS.scopeFilter?.allValue ?? "any")
        && splitSavingsSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          scopeLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && scopeFilterEnabled
            && scopeFilter.toLowerCase() !== String(
              SS.scopeFilter?.allValue ?? "any")
              .toLowerCase()
            ? (SS.scopeFilter?.empty ?? SS.emptySearch)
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
        RPCS.mySplitSavedSavingsSearches,
        { p_count_view: countView });
      if (error) throw error;
      goals = Array.isArray(result?.goals)
        ? result.goals : [];
      clubs = Array.isArray(result?.clubs)
        ? result.clubs : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextScopeFilterEnabled,
          next, goals, clubs]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      scopeFilterEnabled = nextScopeFilterEnabled;
      if (!enabled || !parentEnabled
          || !scopeFilterEnabled) {
        scopeFilter = SS.scopeFilter?.allValue ?? "any";
      }
      if (!enabled || !parentEnabled) searchQuery = "";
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
        ?.splitSavedSavingsSearchesLive
        || "split-saved-savings-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.splitSavedSavingsSearches,
          TABLES.splitSavingsGoals,
          TABLES.splitSavingsClubs]) {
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
