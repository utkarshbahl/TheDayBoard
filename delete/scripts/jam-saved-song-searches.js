// Jam saved song searches (v638 BIG): your own
// saved searches only -- a keyword plus an
// optional artist. On open, each saved search
// shows a plain line naming songs from your own
// Jam history that match it, worked out from
// your own history; nothing about a match is
// stored and no alerts are sent. Tap a saved
// search in a room to fill the existing Jam
// song search with it. Edit or delete your own,
// and search your own saved searches. Nobody
// else sees them; no counts are shown. Copy and
// limits central in LISTENING.savedSongSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, LISTENING }
  from "./config.js";
import { supabase } from "./supabase.js";
import { fetchAllRows } from "./helpers.js";

const SS = LISTENING.savedSongSearches ?? {};
const panel = document.querySelector(
  "#jamSavedSongSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, the own-history
  // songs a saved search matches, and the text a
  // tap puts into the room song search.
  function jamSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.artist]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function jamSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function jamSavedQuery(saved) {
    return [saved?.keyword, saved?.artist]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean).join(" ");
  }
  function jamSavedArtistOptions(items, allLabel) {
    const seen = new Map();
    for (const item of items ?? []) {
      const artist = String(item?.artist ?? "").trim();
      if (artist && !seen.has(artist.toLowerCase())) {
        seen.set(artist.toLowerCase(), artist);
      }
    }
    return [["all", allLabel ?? "All"],
      ...[...seen.values()]
        .sort((a, b) => a.localeCompare(b))
        .map((artist) => [artist, artist])];
  }
  function jamSavedArtistMatches(item, filter) {
    const key = String(filter ?? "all").trim().toLowerCase();
    if (!key || key === "all") return true;
    return String(item?.artist ?? "").trim().toLowerCase()
      === key;
  }
  function jamSavedHistoryMatches(saved, history,
      titleLine, titleArtistLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const artist = String(saved?.artist ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const seen = new Set();
    const out = [];
    for (const song of history ?? []) {
      const title = String(song?.track_title ?? "").trim();
      const subtitle =
        String(song?.track_subtitle ?? "").trim();
      const haystack = `${title} ${subtitle}`.toLowerCase();
      if (!title || !haystack.includes(key)
          || (artist && !haystack.includes(artist))) {
        continue;
      }
      const dedupe = `${title.toLowerCase()}|`
        + subtitle.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push(fill(subtitle ? titleArtistLine : titleLine, {
        title, artist: subtitle }));
    }
    return out;
  }

  let items = [];
  let history = [];
  let historyFailed = false;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let artistFilter = "all";
  let artistFilterEnabled = true;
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
    return { keyword: "", artist: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    const artist = draft.artist.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || artist.length > (SS.artistMaxLength ?? 80)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveJamSavedSongSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_artist: artist,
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
    const artist = document.createElement("input");
    artist.type = "text";
    artist.autocomplete = "off";
    artist.value = draft.artist;
    artist.placeholder = SS.artistPlaceholder ?? "";
    artist.maxLength = SS.artistMaxLength ?? 80;
    artist.setAttribute("aria-label", SS.artistLabel ?? "");
    artist.addEventListener("input", () => {
      draft.artist = artist.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.artistLabel, artist),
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

  function tapSearch(item) {
    const input = document.querySelector(
      "[data-search] input");
    if (!input) {
      messageText = SS.joinRoomFirst ?? "";
      render();
      return;
    }
    input.value = jamSavedQuery(item);
    input.dispatchEvent(new Event("input",
      { bubbles: true }));
    input.scrollIntoView?.({ block: "nearest" });
    input.focus();
    if (RPCS.recordJamSavedSongSearchTap) {
      void supabase.rpc(RPCS.recordJamSavedSongSearchTap)
        .then(() => {}, () => {});
    }
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    if (enabled) {
      const tap = btn(fill(SS.itemLine, {
        keyword: item.keyword ?? "" }),
        () => tapSearch(item));
      tap.setAttribute("aria-label",
        fill(SS.tapLabel, { query: jamSavedQuery(item) }));
      const row = formRow();
      row.append(tap);
      wrap.append(row);
    } else {
      wrap.append(note(fill(SS.itemLine, {
        keyword: item.keyword ?? "" })));
    }
    wrap.append(note(fill(SS.metaLine, {
      artist: item.artist || SS.anyArtist })));
    if (enabled) {
      if (historyFailed) {
        wrap.append(note(SS.historyUnavailable));
      } else {
        const matches = jamSavedHistoryMatches(
          item, history, SS.matchTitle,
          SS.matchTitleArtist);
        wrap.append(note(matches.length
          ? fill(SS.matchLine, {
              titles: matches.join(SS.matchJoin ?? ", ") })
          : SS.noMatchLine));
      }
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          artist: item.artist ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteJamSavedSongSearch,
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
      artistFilter = "all";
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
      const AF = SS.artistFilter ?? {};
      if (artistFilterEnabled) {
        const options = jamSavedArtistOptions(
          items, AF.allLabel);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === artistFilter.toLowerCase())) {
          artistFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = AF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === artistFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (artistFilter.toLowerCase()
                === value.toLowerCase()) return;
            artistFilter = value;
            render();
            if (RPCS
                .recordJamSavedSongSearchArtistFilter) {
              void supabase.rpc(RPCS
                .recordJamSavedSongSearchArtistFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === artistFilter.toLowerCase()));
          row.append(chip);
        }
        panel.append(row);
      } else {
        artistFilter = "all";
      }
    }
    const visible = jamSavedSortItems(items.filter((item) =>
      jamSavedArtistMatches(item,
        enabled && artistFilterEnabled
          ? artistFilter : "all")
      && jamSavedMatches(item, enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && artistFilterEnabled
            && artistFilter !== "all"
            ? (SS.artistFilter?.empty ?? SS.emptySearch)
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
      const [{ data: result, error }, historyResult] =
        await Promise.all([
          supabase.rpc(
            RPCS.myJamSavedSongSearches,
            { p_count_view: countView }),
          fetchAllRows((from, to) => supabase
            .from(TABLES.jamMyHistory)
            .select("track_title,track_subtitle")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .range(from, to)),
        ]);
      if (error) throw error;
      historyFailed = Boolean(historyResult?.error);
      history = !historyFailed
        && Array.isArray(historyResult?.data)
        ? historyResult.data : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextArtistFilterEnabled =
        result?.artistFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextArtistFilterEnabled,
          next, history, historyFailed]);
      enabled = nextEnabled;
      artistFilterEnabled = nextArtistFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !artistFilterEnabled) {
        artistFilter = "all";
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
        ?.jamSavedSongSearchesLive
        || "jam-saved-song-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamSavedSongSearches },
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
