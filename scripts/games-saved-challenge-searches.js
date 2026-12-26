// Games saved challenge searches (v639 BIG):
// your own saved searches only -- a keyword plus
// an optional central challenge game. On open,
// each saved search shows a plain line naming
// challenges from your own challenge history
// that match it, worked out from your own
// history; nothing about a match is stored and
// no alerts are sent. Edit or delete your own,
// and search your own saved searches. Nobody
// else sees them; no counts are shown. A plain
// All plus each game in your saved searches
// filters them with the own-search text. Copy and
// limits central in GAMES.savedChallengeSearches,
// game ids in GAMES.multiplayer.games, names in
// GAMES.meta. Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, GAMES }
  from "./config.js";
import { supabase } from "./supabase.js";
import { fetchAllRows } from "./helpers.js";

const SS = GAMES.savedChallengeSearches ?? {};
const META = GAMES.meta ?? {};
const GAME_IDS = Array.isArray(GAMES.multiplayer?.games)
  ? GAMES.multiplayer.games : [];
const panel = document.querySelector(
  "#gamesSavedChallengeSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const gameName = (id) => META[id]?.name ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own-history
  // challenges a saved search matches. History rows
  // carry game, status and the other @username.
  function gamesSavedMatches(saved, query, nameOf) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, nameOf?.(saved?.game),
      saved?.game]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function gamesSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function gamesSavedGameOptions(items, gameIds,
      nameOf, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.game).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(gameIds ?? []).filter((id) => present.has(id))
        .map((id) => [id, nameOf?.(id) ?? id])];
  }
  function gamesSavedGameMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.game ?? "").trim() === key;
  }
  function gamesSavedHistoryMatches(saved, history,
      nameOf, line, lineNoName) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase().replace(/^@+/, "");
    const game = String(saved?.game ?? "").trim();
    if (!key) return [];
    const seen = new Set();
    const out = [];
    for (const challenge of history ?? []) {
      if (game && challenge?.game !== game) continue;
      const name = String(nameOf?.(challenge?.game)
        ?? challenge?.game ?? "").trim();
      const username = String(challenge?.username ?? "")
        .trim().replace(/^@+/, "");
      const status = String(challenge?.status ?? "").trim();
      const haystack = [name, challenge?.game, username,
        `@${username}`, status].join(" ").toLowerCase();
      if (!name || !haystack.includes(key)) continue;
      const dedupe = `${challenge.game}|`
        + `${username.toLowerCase()}|${status}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push(fill(username ? line : lineNoName, {
        game: name, username, status }));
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
        || (draft.game && !GAME_IDS.includes(draft.game))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveGamesSavedChallengeSearch, {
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
    if (enabled) {
      if (historyFailed) {
        wrap.append(note(SS.historyUnavailable));
      } else {
        const matches = gamesSavedHistoryMatches(
          item, history, gameName, SS.matchChallenge,
          SS.matchChallengeNoName);
        wrap.append(note(matches.length
          ? fill(SS.matchLine, {
              challenges: matches.join(
                SS.matchJoin ?? ", ") })
          : SS.noMatchLine));
      }
    }
    const actions = formRow();
    if (enabled) {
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
        RPCS.deleteGamesSavedChallengeSearch,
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
    if (!enabled) {
      panel.append(note(SS.featureOff));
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
        const options = gamesSavedGameOptions(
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
                .recordGamesSavedChallengeSearchGameFilter) {
              void supabase.rpc(RPCS
                .recordGamesSavedChallengeSearchGameFilter)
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
    const visible = gamesSavedSortItems(items.filter((item) =>
      gamesSavedGameMatches(item,
        enabled && gameFilterEnabled
          ? gameFilter : "all")
      && gamesSavedMatches(item,
        enabled ? searchQuery : "", gameName)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && gameFilterEnabled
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

  async function loadHistory(userId) {
    const result = await fetchAllRows((from, to) => supabase
      .from(TABLES.gameChallenges)
      .select("game,status,challenger_id,opponent_id")
      .or(`challenger_id.eq.${userId},`
        + `opponent_id.eq.${userId}`)
      .order("created_at", { ascending: false })
      .range(from, to));
    if (result?.error || !Array.isArray(result?.data)) {
      return { error: result?.error ?? true, data: [] };
    }
    const otherIds = [...new Set(result.data.map((row) =>
      row.challenger_id === userId
        ? row.opponent_id : row.challenger_id)
      .filter(Boolean))];
    const names = new Map();
    if (otherIds.length) {
      const profiles = await fetchAllRows((from, to) =>
        supabase.from(TABLES.userProfiles)
          .select("id,username")
          .in("id", otherIds)
          .range(from, to));
      if (profiles?.error) {
        return { error: profiles.error, data: [] };
      }
      for (const profile of profiles?.data ?? []) {
        names.set(profile.id, profile.username ?? "");
      }
    }
    return { error: null, data: result.data.map((row) => ({
      game: row.game,
      status: row.status,
      username: names.get(row.challenger_id === userId
        ? row.opponent_id : row.challenger_id) ?? "",
    })) };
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
            RPCS.myGamesSavedChallengeSearches,
            { p_count_view: countView }),
          loadHistory(userId),
        ]);
      if (error) throw error;
      historyFailed = Boolean(historyResult?.error);
      history = !historyFailed
        && Array.isArray(historyResult?.data)
        ? historyResult.data : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextGameFilterEnabled =
        result?.gameFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextGameFilterEnabled,
          next, history, historyFailed]);
      enabled = nextEnabled;
      gameFilterEnabled = nextGameFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !gameFilterEnabled) {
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
        ?.gamesSavedChallengeSearchesLive
        || "games-saved-challenge-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gamesSavedChallengeSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameChallenges },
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
