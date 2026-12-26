// Games saved achievement searches (v665 BIG):
// your own saved searches only -- a keyword plus
// an optional game from the central GAMES.meta,
// the same list the achievement diary uses. On
// open, each saved search shows a plain line
// naming your own diary entries that match it
// (keyword in the title or game name, never the
// note), worked out from your entries; nothing
// about a match is stored and no alerts are
// sent. Edit or delete your own, and search your
// own saved searches. Nobody else sees them; no
// counts are shown. Copy and limits central in
// GAMES.savedAchievementSearches, games in
// GAMES.meta. Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, GAMES }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = GAMES.savedAchievementSearches ?? {};
const META = GAMES.meta ?? {};
const GAME_OPTIONS = Object.entries(META)
  .map(([id, meta]) => [id, meta?.name ?? id]);
const panel = document.querySelector(
  "#gamesSavedAchievementSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const gameName = (id) => META[id]?.name ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own diary
  // entries a saved search matches.
  function gamesAchievementSavedMatches(saved, query,
      games) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const label = (games ?? [])
      .find(([id]) => id === saved?.game)?.[1] ?? "";
    return [saved?.keyword, saved?.game, label]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function gamesAchievementSavedGameOptions(items,
      games, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.game).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(games ?? [])
        .filter(([id]) => present.has(id))];
  }
  function gamesAchievementSavedGameMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.game ?? "").trim() === key;
  }
  function gamesAchievementSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function gamesAchievementSavedEntryMatches(saved,
      entries, games, nameLine, scoreLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const labelOf = (id) => (games ?? [])
      .find(([gameId]) => gameId === id)?.[1] ?? "";
    return [...(entries ?? [])]
      .sort((a, b) =>
        String(b?.achievedOn ?? "")
          .localeCompare(String(a?.achievedOn ?? ""))
        || String(a?.title ?? "")
          .localeCompare(String(b?.title ?? "")))
      .filter((row) =>
        (!saved?.game || row?.game === saved.game)
        && [row?.title, labelOf(row?.game)]
          .some((value) => String(value ?? "")
            .toLowerCase().includes(key)))
      .map((row) => fill(
        row?.score === null || row?.score === undefined
          ? nameLine : scoreLine, {
          title: row.title ?? "",
          game: labelOf(row.game),
          date: row.achievedOn ?? "",
          score: row.score ?? "",
          unit: META[row?.game]?.unit ?? "" }));
  }

  let items = [];
  let entries = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let gameFilter = "all";
  let gameFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "play-club-empty";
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
    row.className = "play-club-form";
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
    return { keyword: "", game: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.game && !GAME_OPTIONS
          .some(([id]) => id === draft.game))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveGamesSavedAchievementSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_game: draft.game,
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
    const select = document.createElement("select");
    select.setAttribute("aria-label", SS.gameLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyGame ?? "";
    select.append(any);
    for (const [value, label] of GAME_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = GAME_OPTIONS
      .some(([value]) => value === draft.game)
      ? draft.game : "";
    select.addEventListener("change", () => {
      draft.game = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.gameLabel, select),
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
      game: item.game ? gameName(item.game)
        : SS.anyGame })));
    if (enabled && parentEnabled) {
      const matches = gamesAchievementSavedEntryMatches(
        item, entries, GAME_OPTIONS,
        SS.matchName, SS.matchNameScore);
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
          game: item.game ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteGamesSavedAchievementSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "play-club-title";
    title.textContent = SS.title ?? "";
    const intro = document.createElement("p");
    intro.className = "play-club-intro";
    intro.textContent = SS.hint ?? "";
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
      status.className = "play-club-status";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.diaryOff));
      searchQuery = "";
      gameFilter = "all";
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
      const GF = SS.gameFilter ?? {};
      if (gameFilterEnabled) {
        const options =
          gamesAchievementSavedGameOptions(
            items, GAME_OPTIONS, GF.allLabel);
        if (!options.some(([value]) =>
            value === gameFilter)) {
          gameFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === gameFilter
            ? `${label} \u2713` : label, () => {
            if (gameFilter === value) return;
            gameFilter = value;
            render();
            if (RPCS
                .recordGamesSavedAchievementSearchGameFilter) {
              void supabase.rpc(RPCS
                .recordGamesSavedAchievementSearchGameFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === gameFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        gameFilter = "all";
      }
    }
    const visible = gamesAchievementSavedSortItems(
      items.filter((item) =>
        gamesAchievementSavedGameMatches(item,
          enabled && parentEnabled && gameFilterEnabled
            ? gameFilter : "all")
        && gamesAchievementSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          GAME_OPTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && gameFilterEnabled
            && gameFilter !== "all"
            ? (SS.gameFilter?.empty ?? SS.emptySearch)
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
        RPCS.myGamesSavedAchievementSearches,
        { p_count_view: countView });
      if (error) throw error;
      entries = Array.isArray(result?.entries)
        ? result.entries : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextGameFilterEnabled =
        result?.gameFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextGameFilterEnabled,
          next, entries]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      gameFilterEnabled = nextGameFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !gameFilterEnabled) {
        gameFilter = "all";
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
        ?.gamesSavedAchievementSearchesLive
        || "games-saved-achievement-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.gamesSavedAchievementSearches,
          TABLES.gamesAchievementDiary]) {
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
