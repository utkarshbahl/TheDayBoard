// People saved searches (v633 BIG, kind filter
// v634 SMALL): your own saved
// searches only -- a keyword plus Everyone or Online
// only. On open, each saved search shows a plain line
// naming the matching @usernames from existing people
// data; blocked people never show, nothing about a
// match is stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches. Nobody else sees them; no counts are
// shown. Copy and limits central in
// PEOPLE.savedSearches. Signed-out hides the panel;
// text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = PEOPLE.savedSearches ?? {};
const FILTERS = SS.filters ?? [];
const panel = document.querySelector("#peopleSavedSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): whether a
  // saved search matches the own-search text, labels,
  // sort, and the match line names.
  function peopleSavedFilterLabel(saved, filters) {
    return (filters ?? []).find(
      ([value]) => value === saved?.filter)?.[1]
      ?? saved?.filter ?? "";
  }
  function peopleSavedMatches(saved, query, filters) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      peopleSavedFilterLabel(saved, filters)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function peopleSavedKindMatches(saved, kind) {
    return !kind || kind === "any"
      || saved?.filter === kind;
  }
  function peopleSavedKindOptions(filters, allLabel) {
    return [["any", allLabel ?? ""],
      ...(filters ?? [])];
  }
  function peopleSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function peopleSavedMatchNames(item) {
    return (Array.isArray(item?.matches)
      ? item.matches : [])
      .map((name) => String(name ?? ""))
      .filter(Boolean);
  }

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let kindFilter = "any";
  let kindFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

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
    return { keyword: "", filter: FILTERS[0]?.[0] ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !FILTERS.some(([value]) => value === draft.filter)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_filter: draft.filter,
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
    const filter = document.createElement("select");
    filter.className = "people-recent-search";
    filter.setAttribute("aria-label", SS.filterLabel ?? "");
    for (const [value, label] of FILTERS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.filter === value;
      filter.append(option);
    }
    filter.addEventListener("change", () => {
      draft.filter = filter.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.filterLabel, filter));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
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
      filter: peopleSavedFilterLabel(item, FILTERS) })));
    if (enabled) {
      const names = peopleSavedMatchNames(item);
      wrap.append(note(names.length
        ? fill(SS.matchLine, {
            names: names.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          filter: item.filter ?? freshDraft().filter,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeopleSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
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
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      kindFilter = "any";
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
      panel.append(field(SS.searchLabel, search));
      const KF = SS.kindFilter ?? {};
      if (kindFilterEnabled) {
        const options = peopleSavedKindOptions(
          FILTERS, KF.allLabel);
        if (!options.some(([value]) =>
            value === kindFilter)) {
          kindFilter = "any";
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
            if (RPCS.recordPeopleSavedSearchKindFilter) {
              void supabase.rpc(
                RPCS.recordPeopleSavedSearchKindFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === kindFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        kindFilter = "any";
      }
    }
    const visible = peopleSavedSortItems(items.filter((item) =>
      peopleSavedKindMatches(item,
        enabled && kindFilterEnabled ? kindFilter : "any")
      && peopleSavedMatches(item, enabled ? searchQuery : "",
        FILTERS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && kindFilterEnabled
            && kindFilter !== "any"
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
      const { data: result, error } =
        await supabase.rpc(RPCS.myPeopleSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextKindFilterEnabled =
        result?.kindFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextKindFilterEnabled, next]);
      enabled = nextEnabled;
      kindFilterEnabled = nextKindFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !kindFilterEnabled) {
        kindFilter = "any";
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
      const base = CHANNELS?.peopleSavedSearchesLive
        || "people-saved-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleSavedSearches },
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
