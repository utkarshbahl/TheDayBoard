// Jam saved artist searches (v674 BIG): your
// own saved searches only -- a keyword plus a
// scope from the central options (all, your
// followed artists, or your Jam history). On
// open, each saved search shows a plain line
// naming artists from your own followed artists
// and/or your own Jam history that match it
// (artist name only, deduped case-insensitively,
// worked out on the server from your own rows
// only; no play counts); tapping an artist in a
// room fills the existing Jam song search.
// Nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// your own saved searches, with a plain All plus
// Followed and/or History scope filter (v675
// SMALL; the All filter shows every saved
// search, including ones saved with the all
// scope, while Followed and History show only
// saved searches saved with that exact scope).
// Nobody else sees
// them; no counts are shown. Copy and limits
// central in LISTENING.savedArtistSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, LISTENING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = LISTENING.savedArtistSearches ?? {};
const SCOPE_OPTIONS = Array.isArray(SS.scopeOptions)
  ? SS.scopeOptions : [];
const panel = document.querySelector(
  "#jamSavedArtistSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // scope label, own-search matching, sort, and
  // the deduped artist names a search matches.
  function jamArtistScopeLabel(scope, options) {
    return (options ?? []).find(
      (option) => option.id === scope)?.label
      ?? scope ?? "";
  }
  function jamArtistOwnMatches(saved, query, options) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      jamArtistScopeLabel(saved?.scope, options)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function jamArtistSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  // Scope filter options: the All filter (value
  // "all", shows every saved search, including
  // ones saved with the all scope) plus each
  // other central scope present in your own saved
  // searches. There is no separate chip for the
  // all scope; Followed and History chips show
  // only saved searches with that exact scope.
  function jamArtistScopeFilterOptions(items,
      options, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.scope).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(options ?? [])
        .filter((option) => option.id !== "all"
          && present.has(option.id))
        .map((option) => [option.id, option.label])];
  }
  function jamArtistScopeFilterMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.scope ?? "").trim() === key;
  }
  function jamArtistMatchNames(matches) {
    const seen = new Set();
    const out = [];
    for (const match of matches ?? []) {
      const name = String(match ?? "").trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
    return out;
  }

  let items = [];
  let enabled = true;
  let followedEnabled = true;
  let historyEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let scopeFilter = "all";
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
      RPCS.saveJamSavedArtistSearch, {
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

  function tapArtist(artist) {
    const input = document.querySelector(
      "[data-search] input");
    if (!input) {
      messageText = SS.joinRoomFirst ?? "";
      render();
      return;
    }
    input.value = artist;
    input.dispatchEvent(new Event("input",
      { bubbles: true }));
    input.scrollIntoView?.({ block: "nearest" });
    input.focus();
    if (RPCS.recordJamSavedArtistSearchTap) {
      void supabase.rpc(RPCS.recordJamSavedArtistSearchTap)
        .then(() => {}, () => {});
    }
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      scope: jamArtistScopeLabel(item.scope,
        SCOPE_OPTIONS) })));
    if (enabled) {
      const names = jamArtistMatchNames(item.matches);
      if (!names.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(SS.matchLine);
        names.forEach((artist, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? ", "));
          }
          const open = btn(fill(SS.matchTitle,
            { artist }), () => tapArtist(artist));
          open.setAttribute("aria-label",
            fill(SS.tapLabel, { artist }));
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
        RPCS.deleteJamSavedArtistSearch,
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
      scopeFilter = "all";
    } else if (!followedEnabled && !historyEnabled) {
      panel.append(note(SS.sourcesOff));
      searchQuery = "";
      scopeFilter = "all";
    } else {
      if (!followedEnabled) {
        panel.append(note(SS.followedOff));
      }
      if (!historyEnabled) {
        panel.append(note(SS.historyOff));
      }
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
        const options = jamArtistScopeFilterOptions(
          items, SCOPE_OPTIONS, SF.allLabel);
        if (!options.some(([value]) =>
            value === scopeFilter)) {
          scopeFilter = "all";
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
                .recordJamSavedArtistSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordJamSavedArtistSearchScopeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === scopeFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        scopeFilter = "all";
      }
    }
    const visible = jamArtistSortItems(items.filter(
      (item) => jamArtistScopeFilterMatches(item,
          enabled && (followedEnabled || historyEnabled)
            && scopeFilterEnabled
            ? scopeFilter : "all")
        && jamArtistOwnMatches(item,
          enabled && (followedEnabled || historyEnabled)
            ? searchQuery : "", SCOPE_OPTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && (followedEnabled || historyEnabled)
            && scopeFilterEnabled
            && scopeFilter !== "all"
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
        RPCS.myJamSavedArtistSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextFollowed =
        result?.followedEnabled !== false;
      const nextHistory =
        result?.historyEnabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextFollowed, nextHistory,
          nextScopeFilterEnabled, next]);
      enabled = nextEnabled;
      followedEnabled = nextFollowed;
      historyEnabled = nextHistory;
      scopeFilterEnabled = nextScopeFilterEnabled;
      if (!enabled
          || (!followedEnabled && !historyEnabled)) {
        searchQuery = "";
      }
      if (!enabled || !scopeFilterEnabled
          || (!followedEnabled && !historyEnabled)) {
        scopeFilter = "all";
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
        ?.jamSavedArtistSearchesLive
        || "jam-saved-artist-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.jamSavedArtistSearches,
          TABLES.jamFollowedArtists,
          TABLES.jamMyHistory]) {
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
