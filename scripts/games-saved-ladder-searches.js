// Games saved ladder searches (v683 BIG):
// your own saved searches only -- a keyword
// plus an optional central ladder game (or
// any game). On open, each saved search
// shows a plain line naming the friends
// ladders you belong to (organiser or
// accepted member) that match (keyword in
// the ladder name or game; a chosen game
// restricts), with state and week exactly
// as the ladder panel shows them, worked
// out on the server; standings, scores and
// member counts are never in the payload.
// Nothing about a match is stored and no
// alerts are sent. Edit or delete your
// own, and search your own saved searches,
// with a plain All plus each central
// ladder game present in your own saved
// searches as a game filter (v684 SMALL;
// any-game searches only under All).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// GAMES.savedLadderSearches, game ids
// central in GAMES.friendsLadder.games,
// names in GAMES.meta, state wording in
// GAMES.friendsLadder.labels. Signed-out
// hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, GAMES }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = GAMES.savedLadderSearches ?? {};
const LADDER = GAMES.friendsLadder ?? {};
const META = GAMES.meta ?? {};
const GAME_IDS = Array.isArray(LADDER.games)
  ? LADDER.games : [];
const gameName = (id) => META[id]?.name ?? id ?? "";
const panel = document.querySelector(
  "#gamesSavedLadderSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // title, central kind label and progress.
  function ladderSavedOwnMatches(saved, query,
      anyGame, nameOf) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.game
        ? (nameOf?.(saved.game) ?? saved.game)
        : (anyGame ?? ""), saved?.game]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function ladderSavedGameOptions(items,
      gameIds, nameOf, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.game).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(gameIds ?? [])
        .filter((id) => present.has(id))
        .map((id) => [id, nameOf?.(id) ?? id])];
  }
  function ladderSavedGameMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.game ?? "").trim() === key;
  }
  function ladderSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function ladderSavedMatchLines(matches, lines,
      labels, nameOf) {
    return (matches ?? []).map((item) => {
      const closed = item?.status === "closed";
      return fill(closed
        ? lines.matchNameClosed : lines.matchName, {
        title: item?.title ?? "",
        game: nameOf?.(item?.game) ?? item?.game ?? "",
        state: closed
          ? (labels?.statusClosed ?? "")
          : (labels?.statusOpen ?? ""),
        week: fill(lines.weekLine, {
          start: item?.weekStart ?? "",
          end: item?.weekEnd ?? "",
        }),
      });
    });
  }


  let items = [];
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

  const note = (text, cls = "play-club-empty") => {
    const el = document.createElement("p");
    el.className = cls;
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
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "play-club-form";
    return row;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "play-club-empty";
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
    return { keyword: "", game: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.game
          && !GAME_IDS.includes(draft.game))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveGamesSavedLadderSearch, {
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
    const form = document.createElement("div");
    form.className = "play-club-form";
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
    const gameSelect = document.createElement("select");
    gameSelect.setAttribute("aria-label",
      SS.gameLabel ?? "");
    for (const [optionValue, optionLabel]
        of [["", SS.anyGame],
          ...GAME_IDS.map((id) => [id, gameName(id)])]) {
      const el = document.createElement("option");
      el.value = optionValue;
      el.textContent = optionLabel ?? "";
      gameSelect.append(el);
    }
    gameSelect.value = GAME_IDS.includes(draft.game)
      ? draft.game : "";
    gameSelect.addEventListener("change", () => {
      draft.game = gameSelect.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.gameLabel, gameSelect));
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
      game: item.game ? gameName(item.game)
        : SS.anyGame })));
    if (enabled && parentEnabled) {
      const matches = ladderSavedMatchLines(
        item.matches, SS, LADDER.labels, gameName);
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
          game: item.game ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteGamesSavedLadderSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "play-club-title"),
      note(SS.hint, "play-club-intro"));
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
        ? SS.featureOff : SS.ladderOff));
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
      const GF = SS.gameFilter ?? {};
      if (gameFilterEnabled) {
        const options = ladderSavedGameOptions(
          items, GAME_IDS, gameName, GF.allLabel);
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
                .recordGamesSavedLadderSearchGameFilter) {
              void supabase.rpc(RPCS
                .recordGamesSavedLadderSearchGameFilter)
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
    const visible = ladderSavedSortItems(
      items.filter((item) =>
        ladderSavedGameMatches(item,
          enabled && parentEnabled && gameFilterEnabled
            ? gameFilter : "all")
        && ladderSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyGame, gameName)));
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
        RPCS.myGamesSavedLadderSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextGameFilterEnabled =
        result?.gameFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextGameFilterEnabled,
          next]);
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
        ?.gamesSavedLadderSearchesLive
        || "games-saved-ladder-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.gamesSavedLadderSearches,
          TABLES.gameFriendsLadders,
          TABLES.gameFriendsLadderMembers]) {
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
