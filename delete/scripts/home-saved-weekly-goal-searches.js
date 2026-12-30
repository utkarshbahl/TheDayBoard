// Home saved weekly goal searches (v682
// BIG): your own saved searches only -- a
// keyword plus an optional goal kind from
// the central weekly goal kinds (or all
// kinds). On open, each saved search shows
// a plain line naming your own weekly
// goals for the current week that match
// (keyword in the title or kind; a chosen
// kind restricts), with progress exactly
// as the planner shows it, worked out on
// the server from your own goals only.
// Nothing about a match is stored and no
// alerts are sent. Edit or delete your
// own, and search your own saved searches,
// with a plain All plus each central goal
// kind in your own saved searches as a kind
// filter (v683 SMALL; any-kind searches
// only under All, central kind order).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// HOME.weeklyGoals.savedSearches, kinds
// central in HOME.weeklyGoals. Signed-out
// hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, HOME }
  from "./config.js";
import { supabase } from "./supabase.js";

const WG = HOME.weeklyGoals ?? {};
const SS = WG.savedSearches ?? {};
const KINDS = WG.kinds ?? [];
const panel = document.querySelector(
  "#homeSavedWeeklyGoalSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // title, central kind label and progress.
  function weeklyGoalSavedOwnMatches(saved, query,
      allKinds) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.kind
        ? (KINDS.find((kind) =>
            kind.id === saved.kind)?.label
          ?? saved.kind)
        : (allKinds ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function weeklyGoalSavedKindFilterOptions(
      items, allLabel, allValue, kinds) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.kind ?? ""))
      .filter(Boolean));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(kinds ?? [])
        .filter((kind) => present.has(kind.id))
        .map((kind) => [kind.id, kind.label])];
  }
  function weeklyGoalSavedKindFilterMatches(
      item, filter, allValue) {
    const key = String(filter ?? "").trim();
    if (!key || key === String(allValue ?? "all"))
      return true;
    return String(item?.kind ?? "") === key;
  }
  function weeklyGoalSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function weeklyGoalSavedMatchLines(matches, lines,
      kinds) {
    return (matches ?? []).map((item) => {
      const kindLabel = (kinds ?? []).find(
        (kind) => kind.id === item?.kind)?.label
        ?? item?.kind ?? "";
      return fill(item?.done
        ? lines.matchDoneName : lines.matchName, {
        title: item?.title || kindLabel,
        kind: kindLabel,
        progress: item?.progress ?? 0,
        target: item?.target ?? 0,
        unit: item?.unit ?? "",
      });
    });
  }


  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let kindFilter = SS.kindFilter?.allValue ?? "all";
  let kindFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls;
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
    return { keyword: "", kind: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.kind
          && !KINDS.some((kind) => kind.id === draft.kind))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveHomeWeeklyGoalSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_kind: draft.kind,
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
    form.className = "bus-planner-controls";
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "bus-planner-input";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const kindSelect = document.createElement("select");
    kindSelect.className = "bus-planner-input";
    kindSelect.setAttribute("aria-label",
      SS.kindLabel ?? "");
    for (const [optionValue, optionLabel]
        of [["", SS.allKinds],
          ...KINDS.map((kind) => [kind.id, kind.label])]) {
      const el = document.createElement("option");
      el.value = optionValue;
      el.textContent = optionLabel ?? "";
      kindSelect.append(el);
    }
    kindSelect.value = KINDS.some((kind) => kind.id === draft.kind)
      ? draft.kind : "";
    kindSelect.addEventListener("change", () => {
      draft.kind = kindSelect.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.kindLabel, kindSelect));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel
      : SS.addLabel,
      () => void saveSearch(), busy.has("save")));
    if (editingId) {
      actions.append(document.createTextNode(" "),
        btn(SS.cancelEditLabel, () => {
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
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      kind: item.kind
        ? (KINDS.find((kind) =>
            kind.id === item.kind)?.label ?? item.kind)
        : SS.allKinds })));
    if (enabled && parentEnabled) {
      const matches = weeklyGoalSavedMatchLines(
        item.matches, SS, KINDS);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          kind: item.kind ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteHomeWeeklyGoalSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "home-day-summary-title"),
      note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = note("");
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
        ? SS.featureOff : SS.plannerOff));
      searchQuery = "";
      kindFilter = SS.kindFilter?.allValue ?? "all";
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
      panel.append(field(SS.searchLabel, search));
      const KF = SS.kindFilter ?? {};
      const allValue = KF.allValue ?? "all";
      if (kindFilterEnabled) {
        const options =
          weeklyGoalSavedKindFilterOptions(
            items, KF.allLabel, allValue, KINDS);
        if (!options.some(([value]) =>
            value === kindFilter)) {
          kindFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = KF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === kindFilter
            ? `${label} \u2713` : label, () => {
            if (kindFilter === value) return;
            kindFilter = value;
            render();
            if (RPCS
                .recordHomeWeeklyGoalSavedSearchKindFilter) {
              void supabase.rpc(RPCS
                .recordHomeWeeklyGoalSavedSearchKindFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === kindFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        kindFilter = allValue;
      }
    }
    const visible = weeklyGoalSavedSortItems(
      items.filter((item) =>
        weeklyGoalSavedKindFilterMatches(item,
          enabled && parentEnabled
            && kindFilterEnabled
            ? kindFilter
            : (SS.kindFilter?.allValue ?? "all"),
          SS.kindFilter?.allValue ?? "all")
        && weeklyGoalSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.allKinds)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && kindFilterEnabled
            && kindFilter !== String(
              SS.kindFilter?.allValue ?? "all")
            ? (SS.kindFilter?.empty ?? SS.emptySearch)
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
        RPCS.myHomeWeeklyGoalSavedSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextKindFilter =
        result?.kindFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextKindFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      kindFilterEnabled = nextKindFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !kindFilterEnabled) {
        kindFilter = SS.kindFilter?.allValue ?? "all";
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
        ?.homeWeeklyGoalSavedSearchesLive
        || "home-weekly-goal-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.homeWeeklyGoalSavedSearches,
          TABLES.homeWeeklyGoals]) {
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
