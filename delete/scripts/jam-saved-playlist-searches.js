// Jam saved playlist searches (v655 BIG):
// your own saved searches only -- a keyword
// plus a scope from the central options (all
// your playlists, your own, or ones shared
// with you to edit). On open, each saved
// search shows a plain line naming your
// playlists that match it (keyword in the
// name or owner @username); tapping a match
// opens that playlist in Your playlists.
// Nothing about a match is stored and no
// alerts are sent. Edit or delete your own,
// and search your own saved searches, with a
// plain All plus each scope in your own saved
// searches filter working with that search.
// Nobody else sees them; no counts are shown.
// Copy
// and limits central in
// LISTENING.savedPlaylistSearches. Signed-out
// hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, LISTENING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = LISTENING.savedPlaylistSearches ?? {};
const SCOPE_OPTIONS = Array.isArray(SS.scopeOptions)
  ? SS.scopeOptions : [];
const panel = document.querySelector(
  "#jamSavedPlaylistSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // scope label, own-search matching, sort, and
  // the playlists a saved search matches.
  function jamPlaylistScopeLabel(scope, options) {
    return (options ?? []).find(
      (option) => option.id === scope)?.label
      ?? scope ?? "";
  }
  function jamPlaylistOwnMatches(saved, query, options) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      jamPlaylistScopeLabel(saved?.scope, options)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function jamPlaylistSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function jamPlaylistScopeMatches(scope, playlist) {
    if (!scope || scope === "all") return true;
    if (scope === "own") return playlist?.isOwner === true;
    if (scope === "collaborative") {
      return playlist?.isOwner !== true;
    }
    return false;
  }
  function jamPlaylistScopeOptions(items, options,
      allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.scope).filter(Boolean));
    return [[allValue ?? "any", allLabel ?? "All"],
      ...(options ?? [])
        .filter((option) => present.has(option.id))
        .map((option) => [option.id, option.label])];
  }
  function jamPlaylistScopeFilterMatches(item, filter,
      allValue) {
    const key = String(filter ?? allValue ?? "any").trim();
    if (!key || key === (allValue ?? "any")) return true;
    return String(item?.scope ?? "").trim() === key;
  }
  function jamPlaylistMatches(saved, playlists) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase().replace(/^@/, "");
    if (!key) return [];
    return (playlists ?? []).filter((playlist) =>
      jamPlaylistScopeMatches(saved?.scope, playlist)
      && [playlist?.name, playlist?.ownerUsername]
        .some((value) => String(value ?? "")
          .toLowerCase().replace(/^@/, "")
          .includes(key)));
  }

  let items = [];
  let playlists = [];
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
    el.className = "listen-status";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "listen-btn";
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
    row.className = "listen-form";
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
      RPCS.saveJamSavedPlaylistSearch, {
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

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      scope: jamPlaylistScopeLabel(item.scope,
        SCOPE_OPTIONS) })));
    if (enabled) {
      const matches = jamPlaylistMatches(item, playlists);
      if (!matches.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(SS.matchLine);
        matches.forEach((playlist, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? ", "));
          }
          const scope = jamPlaylistScopeLabel(
            playlist.isOwner ? "own" : "collaborative",
            SCOPE_OPTIONS);
          const open = btn(fill(
            playlist.isOwner
              ? SS.matchTitle : SS.matchTitleShared, {
              name: playlist.name ?? "",
              owner: playlist.ownerUsername ?? "",
              scope,
            }), () => {
            const target = document.querySelector(
              fill(SS.openButtonSelector, {
                id: playlist.id ?? "" }));
            if (target) {
              target.scrollIntoView({ block: "center" });
              target.click();
            } else {
              panel.scrollIntoView({ block: "start" });
            }
          });
          open.setAttribute("aria-label",
            fill(SS.openLabel, {
              name: playlist.name ?? "" }));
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
        RPCS.deleteJamSavedPlaylistSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.className = "listen-section-title";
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
      if (scopeFilterEnabled) {
        const options = jamPlaylistScopeOptions(
          items, SCOPE_OPTIONS, SF.allLabel,
          SF.allValue);
        if (!options.some(([value]) =>
            value === scopeFilter)) {
          scopeFilter = SF.allValue ?? "any";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === scopeFilter
            ? `${label} \u2713` : label, () => {
            if (scopeFilter === value) return;
            scopeFilter = value;
            render();
            if (RPCS
                .recordJamSavedPlaylistSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordJamSavedPlaylistSearchScopeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === scopeFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        scopeFilter = SF.allValue ?? "any";
      }
    }
    const visible = jamPlaylistSortItems(items.filter(
      (item) => jamPlaylistScopeFilterMatches(item,
          enabled && scopeFilterEnabled
            ? scopeFilter
            : (SS.scopeFilter?.allValue ?? "any"),
          SS.scopeFilter?.allValue)
        && jamPlaylistOwnMatches(item,
          enabled ? searchQuery : "", SCOPE_OPTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && scopeFilterEnabled
            && scopeFilter
              !== (SS.scopeFilter?.allValue ?? "any")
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
        RPCS.myJamSavedPlaylistSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      if (result?.parentEnabled === false) {
        panel.hidden = true;
        return;
      }
      const nextPlaylists = Array.isArray(result?.playlists)
        ? result.playlists : [];
      const nextEnabled = result?.enabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextScopeFilterEnabled,
          next, nextPlaylists]);
      enabled = nextEnabled;
      scopeFilterEnabled = nextScopeFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !scopeFilterEnabled) {
        scopeFilter = SS.scopeFilter?.allValue ?? "any";
      }
      items = next;
      playlists = nextPlaylists;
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
        ?.jamSavedPlaylistSearchesLive
        || "jam-saved-playlist-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamSavedPlaylistSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamPlaylists },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamPlaylistEditors },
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
