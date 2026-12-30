// Split saved group searches (v648 BIG): your
// own saved searches only -- a keyword plus a
// scope from the central options (all my groups,
// created by me, or member of). On open, each
// saved search shows a plain line naming your
// own split groups that match it, worked out
// from your groups; tapping a match opens that
// group. Nothing about a match is stored and no
// alerts are sent. Edit or delete your own, and
// search your own saved searches. Nobody else
// sees them; no counts are shown. Copy and
// limits central in SPLIT.groupSavedSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = SPLIT.groupSavedSearches ?? {};
const SCOPE_OPTIONS = Array.isArray(SS.scopeOptions)
  ? SS.scopeOptions : [];
const panel = document.querySelector(
  "#splitSavedGroupSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // scope label, own-search matching, sort, and
  // the own groups a saved search matches.
  function splitGroupScopeLabel(scope, options) {
    return (options ?? []).find(
      (option) => option.id === scope)?.label
      ?? scope ?? "";
  }
  function splitGroupOwnMatches(saved, query, options) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      splitGroupScopeLabel(saved?.scope, options)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function splitGroupSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function splitGroupScopeMatches(scope, group, meId) {
    if (!scope || scope === "all") return true;
    if (scope === "creator")
      return group?.createdBy === meId;
    if (scope === "member")
      return group?.createdBy !== meId;
    return false;
  }
  function splitGroupScopeFilterMatches(saved, filter,
      allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key || key === String(allValue ?? "any")
        .toLowerCase()
      || String(saved?.scope ?? "").trim().toLowerCase()
        === key;
  }
  function splitGroupScopeFilterOptions(items, options,
      allLabel, allValue) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.scope ?? "").trim().toLowerCase()));
    return [[allValue ?? "any", allLabel ?? ""],
      ...(options ?? []).filter((option) =>
        present.has(String(option.id).toLowerCase()))
        .map((option) => [option.id, option.label])];
  }
  function splitGroupMatches(saved, groups, meId) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase().replace(/^@/, "");
    if (!key) return [];
    return (groups ?? []).filter((group) =>
      splitGroupScopeMatches(saved?.scope, group, meId)
      && [group?.name,
        ...(group?.members ?? []).map(
          (member) => member?.username)]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key)));
  }

  let items = [];
  let groups = [];
  let meId = null;
  let enabled = true;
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
      scope: SCOPE_OPTIONS[0]?.id ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !SCOPE_OPTIONS.some((option) =>
          option.id === draft.scope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveSplitSavedGroupSearch, {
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
    const scope = document.createElement("select");
    scope.setAttribute("aria-label", SS.scopeLabel ?? "");
    for (const option of SCOPE_OPTIONS) {
      const el = document.createElement("option");
      el.value = option.id;
      el.textContent = option.label;
      el.selected = draft.scope === option.id;
      scope.append(el);
    }
    scope.addEventListener("change", () => {
      draft.scope = scope.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.scopeLabel, scope),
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

  function openGroup(group) {
    const target = document.getElementById(
      `${SS.groupAnchorPrefix ?? "splitGroup-"}${group.id}`)
      ?? document.getElementById(SS.groupsCardId ?? "");
    if (target) {
      target.scrollIntoView({ block: "start" });
    }
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      scope: splitGroupScopeLabel(item.scope,
        SCOPE_OPTIONS) })));
    if (enabled) {
      const matches = splitGroupMatches(
        item, groups, meId);
      if (!matches.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(SS.matchLine);
        matches.forEach((group, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? ", "));
          }
          const open = btn(fill(SS.matchTitle, {
            name: group.name ?? "" }),
            () => openGroup(group));
          open.setAttribute("aria-label",
            fill(SS.openLabel, {
              name: group.name ?? "" }));
          line.append(open);
        });
        wrap.append(line);
      }
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          scope: item.scope ?? freshDraft().scope,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteSplitSavedGroupSearch,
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
        const options = splitGroupScopeFilterOptions(
          items, SCOPE_OPTIONS, SF.allLabel, allValue);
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
                .recordSplitSavedGroupSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordSplitSavedGroupSearchScopeFilter)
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
    const visible = splitGroupSortItems(items.filter(
      (item) => splitGroupScopeFilterMatches(item,
          enabled && scopeFilterEnabled
            ? scopeFilter
            : (SS.scopeFilter?.allValue ?? "any"),
          SS.scopeFilter?.allValue ?? "any")
        && splitGroupOwnMatches(item,
          enabled ? searchQuery : "", SCOPE_OPTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && scopeFilterEnabled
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
      meId = userId;
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.mySplitSavedGroupSearches,
        { p_count_view: countView });
      if (error) throw error;
      if (result?.parentEnabled === false) {
        panel.hidden = true;
        return;
      }
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextGroups = Array.isArray(result?.groups)
        ? result.groups : [];
      const nextEnabled = result?.enabled !== false;
      scopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      if (!scopeFilterEnabled) {
        scopeFilter = SS.scopeFilter?.allValue ?? "any";
      }
      const nextSignature = JSON.stringify(
        [nextEnabled, scopeFilterEnabled, next, nextGroups]);
      enabled = nextEnabled;
      if (!enabled) searchQuery = "";
      items = next;
      groups = nextGroups;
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
        ?.splitSavedGroupSearchesLive
        || "split-saved-group-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.splitSavedGroupSearches },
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
