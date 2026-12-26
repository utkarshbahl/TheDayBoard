// Games saved tournament searches (v656 BIG,
// game filter v657 SMALL):
// your own saved searches only -- a keyword plus
// an optional central tournament game. On open,
// each saved search shows a plain line naming
// this week's weekly tournaments that match it
// and whether you are in each one; tapping a
// match opens that tournament. Nothing about a
// match is stored and no alerts are sent. Edit
// or delete your own, and search your own saved
// searches. Nobody else sees them; no counts
// are shown. Copy and limits central in
// GAMES.savedTournamentSearches, game ids in
// GAMES.multiplayer.games, names in GAMES.meta,
// tournament wording in GAMES.tournament.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, GAMES }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = GAMES.savedTournamentSearches ?? {};
const META = GAMES.meta ?? {};
const GAME_IDS = Array.isArray(GAMES.multiplayer?.games)
  ? GAMES.multiplayer.games : [];
const panel = document.querySelector(
  "#gamesSavedTournamentSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const gameName = (id) => META[id]?.name ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and this week's
  // tournaments a saved search matches. Entries
  // are your own current-week game ids only.
  function gamesTournamentOwnMatches(saved, query,
      nameOf) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, nameOf?.(saved?.game),
      saved?.game]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function gamesTournamentGameOptions(items, gameIds,
      nameOf, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.game).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(gameIds ?? []).filter((id) => present.has(id))
        .map((id) => [id, nameOf?.(id) ?? id])];
  }
  function gamesTournamentGameMatches(item, filter,
      allValue) {
    const key = String(filter ?? "").trim();
    if (!key || key === String(allValue ?? "all")) {
      return true;
    }
    return String(item?.game ?? "").trim() === key;
  }
  function gamesTournamentSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function gamesTournamentMatches(saved, gameIds,
      entries, nameOf, words) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const game = String(saved?.game ?? "").trim();
    if (!key) return [];
    const entered = new Set(entries ?? []);
    const out = [];
    for (const id of gameIds ?? []) {
      if (game && id !== game) continue;
      const name = String(nameOf?.(id) ?? id ?? "").trim();
      if (!name) continue;
      const isIn = entered.has(id);
      const haystack = [name, id, words?.tournament,
        isIn ? words?.entered : words?.notEntered]
        .join(" ").toLowerCase();
      if (!haystack.includes(key)) continue;
      out.push({ game: id, name, entered: isIn });
    }
    return out;
  }

  let items = [];
  let entries = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let gameFilter = SS.gameFilter?.allValue ?? "all";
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
        || (draft.game && !GAME_IDS.includes(draft.game))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveGamesSavedTournamentSearch, {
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
    const game = document.createElement("select");
    game.setAttribute("aria-label", SS.gameLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyGame ?? "";
    game.append(any);
    for (const id of GAME_IDS) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = gameName(id);
      game.append(option);
    }
    game.value = GAME_IDS.includes(draft.game)
      ? draft.game : "";
    game.addEventListener("change", () => {
      draft.game = game.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.gameLabel, game),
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
      game: item.game ? gameName(item.game) : SS.anyGame })));
    if (enabled && parentEnabled) {
      const matches = gamesTournamentMatches(
        item, GAME_IDS, entries, gameName, {
          tournament: GAMES.tournament?.title ?? "",
          entered: SS.enteredLabel,
          notEntered: SS.notEnteredLabel,
        });
      if (!matches.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(SS.matchLine);
        matches.forEach((match, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? ", "));
          }
          const open = btn(fill(
            match.entered
              ? SS.matchEntered : SS.matchTitle, {
              game: match.name,
              tournament: GAMES.tournament?.title ?? "",
              entered: SS.enteredLabel,
            }), () => {
            const tab = document.querySelector(
              fill(SS.openTabSelector, {
                game: match.game }));
            const target = document.querySelector(
              SS.openPanelSelector ?? "");
            if (tab) tab.click();
            (target ?? panel).scrollIntoView(
              { block: "start" });
          });
          open.setAttribute("aria-label",
            fill(SS.openLabel, { game: match.name }));
          line.append(open);
        });
        wrap.append(line);
      }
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
        RPCS.deleteGamesSavedTournamentSearch,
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
        ? SS.featureOff : SS.tournamentsOff));
      searchQuery = "";
      gameFilter = SS.gameFilter?.allValue ?? "all";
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
      const allValue = GF.allValue ?? "all";
      if (gameFilterEnabled) {
        const options = gamesTournamentGameOptions(
          items, GAME_IDS, gameName,
          GF.allLabel, allValue);
        if (!options.some(([value]) =>
            value === gameFilter)) {
          gameFilter = allValue;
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
                .recordGamesSavedTournamentSearchGameFilter) {
              void supabase.rpc(RPCS
                .recordGamesSavedTournamentSearchGameFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === gameFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        gameFilter = allValue;
      }
    }
    const visible = gamesTournamentSortItems(items.filter(
      (item) => gamesTournamentGameMatches(item,
          enabled && parentEnabled && gameFilterEnabled
            ? gameFilter
            : (SS.gameFilter?.allValue ?? "all"),
          SS.gameFilter?.allValue ?? "all")
        && gamesTournamentOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          gameName)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && gameFilterEnabled
            && gameFilter !== String(
              SS.gameFilter?.allValue ?? "all")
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
        RPCS.myGamesSavedTournamentSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEntries = Array.isArray(result?.entries)
        ? result.entries : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextGameFilterEnabled =
        result?.gameFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextGameFilterEnabled,
          next, nextEntries]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      gameFilterEnabled = nextGameFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !gameFilterEnabled) {
        gameFilter = SS.gameFilter?.allValue ?? "all";
      }
      items = next;
      entries = nextEntries;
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
        ?.gamesSavedTournamentSearchesLive
        || "games-saved-tournament-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gamesSavedTournamentSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameTournamentEntries },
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
