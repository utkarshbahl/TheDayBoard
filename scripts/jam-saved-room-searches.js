// Jam saved room searches (v649 BIG): your own
// saved searches only -- a keyword plus a scope
// from the central options (all live rooms,
// public, or private). On open, each saved
// search shows a plain line naming live rooms
// that match it, worked out from the live rooms
// you can see; tapping a match joins that room.
// A private room only shows to its host or
// someone in it. Nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// LISTENING.savedRoomSearches. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, LISTENING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = LISTENING.savedRoomSearches ?? {};
const SCOPE_OPTIONS = Array.isArray(SS.scopeOptions)
  ? SS.scopeOptions : [];
const panel = document.querySelector(
  "#jamSavedRoomSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // scope label, own-search matching, sort, and
  // the live rooms a saved search matches.
  function jamRoomScopeLabel(scope, options) {
    return (options ?? []).find(
      (option) => option.id === scope)?.label
      ?? scope ?? "";
  }
  function jamRoomOwnMatches(saved, query, options) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      jamRoomScopeLabel(saved?.scope, options)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function jamRoomSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function jamRoomScopeMatches(scope, room) {
    if (!scope || scope === "all") return true;
    if (scope === "public") return room?.isPublic === true;
    if (scope === "private") return room?.isPublic !== true;
    return false;
  }
  function jamRoomScopeFilterMatches(saved, filter,
      allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key || key === String(allValue ?? "any")
        .toLowerCase()
      || String(saved?.scope ?? "").trim().toLowerCase()
        === key;
  }
  function jamRoomScopeFilterOptions(items, options,
      allLabel, allValue) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.scope ?? "").trim().toLowerCase()));
    return [[allValue ?? "any", allLabel ?? ""],
      ...(options ?? []).filter((option) =>
        present.has(String(option.id).toLowerCase()))
        .map((option) => [option.id, option.label])];
  }
  function jamRoomMatches(saved, rooms) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase().replace(/^@/, "");
    if (!key) return [];
    return (rooms ?? []).filter((room) =>
      jamRoomScopeMatches(saved?.scope, room)
      && [room?.hostUsername, room?.trackTitle,
        room?.trackSubtitle]
        .some((value) => String(value ?? "")
          .toLowerCase().replace(/^@/, "")
          .includes(key)));
  }

  let items = [];
  let rooms = [];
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
      RPCS.saveJamSavedRoomSearch, {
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
      scope: jamRoomScopeLabel(item.scope,
        SCOPE_OPTIONS) })));
    if (enabled) {
      const matches = jamRoomMatches(item, rooms);
      if (!matches.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(SS.matchLine);
        matches.forEach((room, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? ", "));
          }
          const scope = jamRoomScopeLabel(
            room.isPublic ? "public" : "private",
            SCOPE_OPTIONS);
          const open = btn(fill(
            room.trackTitle
              ? SS.matchTitle : SS.matchTitleNoTrack, {
              host: room.hostUsername ?? "",
              track: room.trackTitle ?? "",
              scope,
            }), () => {
            window.location.assign(fill(SS.joinPath, {
              code: room.code ?? "" }));
          });
          open.setAttribute("aria-label",
            fill(SS.openLabel, {
              host: room.hostUsername ?? "" }));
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
        RPCS.deleteJamSavedRoomSearch,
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
      const allValue = SF.allValue ?? "any";
      if (scopeFilterEnabled) {
        const options = jamRoomScopeFilterOptions(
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
                .recordJamSavedRoomSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordJamSavedRoomSearchScopeFilter)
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
    const visible = jamRoomSortItems(items.filter(
      (item) => jamRoomScopeFilterMatches(item,
          enabled && scopeFilterEnabled
            ? scopeFilter
            : (SS.scopeFilter?.allValue ?? "any"),
          SS.scopeFilter?.allValue ?? "any")
        && jamRoomOwnMatches(item,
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
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myJamSavedRoomSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextRooms = Array.isArray(result?.rooms)
        ? result.rooms : [];
      const nextEnabled = result?.enabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextScopeFilterEnabled, next,
          nextRooms]);
      enabled = nextEnabled;
      scopeFilterEnabled = nextScopeFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !scopeFilterEnabled) {
        scopeFilter = SS.scopeFilter?.allValue ?? "any";
      }
      items = next;
      rooms = nextRooms;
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
        ?.jamSavedRoomSearchesLive
        || "jam-saved-room-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamSavedRoomSearches },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 15000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
