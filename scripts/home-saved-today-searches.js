// Home saved today searches (v730 BIG;
// Dates saved calendar searches already
// exist as saved date searches, so this
// is the fallback): your own saved
// searches only -- a keyword plus an
// optional central scope (HOME.daySummary
// .today.savedSearches.scopes). On open,
// each saved search shows a plain line
// naming only your own or member today
// items that match (scope, name and
// detail only; keyword matches those,
// and notes, room codes, member lists
// and counts are never matched or in
// the payload), worked out on the
// server for you only. Nothing about a
// match is stored and no alerts are
// sent. Edit or delete your own, and
// search your own saved searches.
// Nobody else sees them; no counts are
// shown, with a plain All plus each
// scope in your own saved searches
// filtering them by scope, composing
// with the own-search text; any-scope
// searches only under All (v731
// SMALL). Copy and limits central in
// HOME.daySummary.today.savedSearches.
// Signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, HOME }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = HOME.daySummary?.today?.savedSearches ?? {};
const SCOPE_OPTIONS = (SS.scopes ?? [])
  .map((scope) => [scope.id, scope.label]);
const panel = document.querySelector(
  "#homeSavedTodaySearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const scopeName = (slug) => SCOPE_OPTIONS
    .find(([value]) => value === slug)?.[1] ?? slug ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function todaySavedMatches(saved, query,
      anyScope) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.scope || (anyScope ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function todaySavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function todaySavedMatchLines(matches,
      lines) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        scope: scopeName(item?.scope),
        name: item?.name ?? "",
        detail: item?.detail ?? "",
      }));
  }

  function todaySavedScopeOptions(items,
      scopes, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.scope).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(scopes ?? [])
        .filter(([scope]) => present.has(scope))];
  }
  function todaySavedScopeMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.scope ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let scopeFilter =
    SS.scopeFilter?.allValue ?? "all";
  let scopeFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "bus-planner-line";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "bus-planner-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "bus-planner-line";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "bus-planner-controls";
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
    return { keyword: "", scope: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.scope && !SCOPE_OPTIONS
          .some(([slug]) => slug === draft.scope))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveHomeSavedTodaySearch, {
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
    keyword.className = "bus-planner-input";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const select = document.createElement("select");
    select.className = "bus-planner-input";
    select.setAttribute("aria-label", SS.scopeLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyScope ?? "";
    select.append(any);
    for (const [value, label] of SCOPE_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = SCOPE_OPTIONS
      .some(([value]) => value === draft.scope)
      ? draft.scope : "";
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
    wrap.className = "";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      scope: item.scope
        ? scopeName(item.scope) : SS.anyScope })));
    if (enabled && parentEnabled) {
      const matches = todaySavedMatchLines(
        item.matches, SS);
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
          scope: item.scope ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteHomeSavedTodaySearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "bus-planner-line";
    title.textContent = SS.title ?? "";
    const intro = note(SS.hint);
    intro.className = "bus-planner-line";
    panel.append(title, intro);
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
      status.className = "bus-planner-line";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.todayOff));
      searchQuery = "";
      scopeFilter =
        SS.scopeFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "bus-planner-input";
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
      const GF = SS.scopeFilter ?? {};
      if (scopeFilterEnabled) {
        const options =
          todaySavedScopeOptions(items,
            SCOPE_OPTIONS, GF.allLabel, GF.allValue);
        if (!options.some(([value]) =>
            value === scopeFilter)) {
          scopeFilter = GF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === scopeFilter
            ? `${label} \u2713` : label, () => {
            if (scopeFilter === value) return;
            scopeFilter = value;
            render();
            if (RPCS
                .recordHomeSavedTodaySearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordHomeSavedTodaySearchScopeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === scopeFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        scopeFilter = GF.allValue ?? "all";
      }
    }
    const visible = todaySavedSortItems(
      items.filter((item) =>
        todaySavedScopeMatches(item,
          enabled && parentEnabled
            && scopeFilterEnabled
            ? scopeFilter
            : (SS.scopeFilter?.allValue ?? "all"),
          SS.scopeFilter?.allValue ?? "all")
        && todaySavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyScope)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && scopeFilterEnabled
            && scopeFilter
              !== (SS.scopeFilter?.allValue ?? "all")
            ? (SS.scopeFilter?.empty
              ?? SS.emptySearch)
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
        RPCS.myHomeSavedTodaySearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextScopeFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      scopeFilterEnabled =
        nextScopeFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !scopeFilterEnabled) {
        scopeFilter =
          SS.scopeFilter?.allValue ?? "all";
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
        ?.homeSavedTodaySearchesLive
        || "home-saved-today-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.homeSavedTodaySearches]) {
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
