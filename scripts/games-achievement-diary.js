// Games achievement diary (v627 BIG): your own
// diary entries only, never public -- game from
// the central GAMES.meta, title, date (never
// future), optional score and note. Search plus
// a game filter; edit or delete your own. No
// badge picker, no public counts. Copy and
// limits central in GAMES.achievementDiary.
// Signed-out hides the panel (no sign-in
// prompt); text renders with textContent only.
import { RPCS, TABLES, CHANNELS, GAMES }
  from "./config.js";
import { supabase } from "./supabase.js";

const AD = GAMES.achievementDiary ?? {};
const MF = AD.monthFilter ?? {};
const META = GAMES.meta ?? {};
const panel = document.querySelector(
  "#gamesAchievementDiary");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // score parsing, date checks, search/filter match.
  function diaryScore(value, cfg) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    if (!/^\d+$/.test(text)) return undefined;
    const score = Number(text);
    if (!Number.isSafeInteger(score) || score < 0
        || score > (Number(cfg?.scoreMax)
          || 999999999)) return undefined;
    return score;
  }
  function diaryValidDate(value, today) {
    const text = String(value ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const date = new Date(`${text}T00:00:00Z`);
    if (Number.isNaN(date.getTime())
        || date.toISOString().slice(0, 10) !== text) {
      return false;
    }
    return !today || text <= today;
  }
  function diaryMonthKey(item) {
    const text = String(item?.achievedOn ?? "");
    return /^\d{4}-\d{2}-\d{2}$/.test(text)
      ? text.slice(0, 7) : "";
  }
  function diaryMonths(items) {
    return [...new Set((items ?? [])
      .map((item) => diaryMonthKey(item))
      .filter(Boolean))].sort().reverse();
  }
  function diaryMonthLabel(key, cfg) {
    const names = Array.isArray(cfg?.monthNames)
      ? cfg.monthNames : [];
    const month = Number(String(key ?? "").slice(5, 7));
    const name = names[month - 1] ?? String(key ?? "");
    return `${name} ${String(key ?? "").slice(0, 4)}`.trim();
  }
  function diaryMatches(item, query, game, gameName,
      month = "all") {
    if (month && month !== "all"
        && diaryMonthKey(item) !== month) return false;
    if (game && game !== "all"
        && item?.game !== game) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.title, item?.note, gameName]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  const localToday = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };

  panel.innerHTML = `
    <p class="play-club-title" data-ad-title></p>
    <p class="play-club-intro" data-ad-intro></p>
    <form class="play-club-form" data-ad-form>
      <label><span data-ad-game-label></span><select name="game" data-ad-game></select></label>
      <label><span data-ad-title-label></span><input name="title" data-ad-entry-title autocomplete="off"></label>
      <label><span data-ad-date-label></span><input name="date" type="date" data-ad-date></label>
      <label><span data-ad-score-label></span><input name="score" type="number" data-ad-score autocomplete="off"></label>
      <label><span data-ad-note-label></span><input name="note" data-ad-note autocomplete="off"></label>
      <button type="submit" data-ad-add></button>
      <button type="button" data-ad-cancel hidden></button>
    </form>
    <p class="play-club-status" role="status" data-ad-message></p>
    <div data-ad-search-row>
      <label><span data-ad-search-label></span>
      <input type="search" data-ad-search></label>
    </div>
    <div data-ad-game-filter></div>
    <div data-ad-month-filter></div>
    <div data-ad-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-ad-title]").textContent = AD.title ?? "";
  q("[data-ad-intro]").textContent = AD.intro ?? "";
  const form = q("[data-ad-form]");
  const gameSelect = q("[data-ad-game]");
  q("[data-ad-game-label]").textContent = AD.gameLabel ?? "";
  for (const [id, meta] of Object.entries(META)) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = meta?.name ?? id;
    gameSelect.append(option);
  }
  const titleInput = q("[data-ad-entry-title]");
  q("[data-ad-title-label]").textContent =
    AD.titleLabel ?? "";
  titleInput.placeholder = AD.titlePlaceholder ?? "";
  titleInput.maxLength = AD.titleMaxLength ?? 80;
  const dateInput = q("[data-ad-date]");
  q("[data-ad-date-label]").textContent = AD.dateLabel ?? "";
  dateInput.max = localToday();
  const scoreInput = q("[data-ad-score]");
  q("[data-ad-score-label]").textContent =
    AD.scoreLabel ?? "";
  scoreInput.placeholder = AD.scorePlaceholder ?? "";
  scoreInput.min = "0";
  scoreInput.max = String(AD.scoreMax ?? 999999999);
  scoreInput.step = "1";
  const noteInput = q("[data-ad-note]");
  q("[data-ad-note-label]").textContent = AD.noteLabel ?? "";
  noteInput.placeholder = AD.notePlaceholder ?? "";
  noteInput.maxLength = AD.noteMaxLength ?? 280;
  const addButton = q("[data-ad-add]");
  addButton.textContent = AD.addLabel ?? "";
  const cancelButton = q("[data-ad-cancel]");
  cancelButton.textContent = AD.cancelEditLabel ?? "";
  const message = q("[data-ad-message]");
  const searchInput = q("[data-ad-search]");
  q("[data-ad-search-label]").textContent =
    AD.searchLabel ?? "";
  searchInput.placeholder = AD.searchPlaceholder ?? "";
  searchInput.maxLength = AD.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", AD.searchLabel ?? "");
  const gameRow = q("[data-ad-game-filter]");
  const monthRow = q("[data-ad-month-filter]");
  const list = q("[data-ad-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let gameFilter = "all";
  let monthFilter = "all";
  let monthFilterEnabled = true;
  let editingId = null;
  let signature = "";
  const busy = new Set();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }

  function render() {
    form.hidden = !enabled;
    q("[data-ad-search-row]").hidden = !enabled;
    addButton.textContent = editingId
      ? (AD.saveLabel ?? "") : (AD.addLabel ?? "");
    cancelButton.hidden = !editingId;
    dateInput.max = localToday();
    if (!enabled || !monthFilterEnabled) {
      monthFilter = "all";
    }
    if (!enabled) {
      gameFilter = "all";
      searchQuery = "";
      if (searchInput.value) searchInput.value = "";
    }
    if (gameFilter !== "all" && !META[gameFilter]) {
      gameFilter = "all";
    }
    gameRow.replaceChildren();
    if (enabled && items.length) {
      gameRow.append(text("p", "play-club-empty",
        AD.gameFilterLabel ?? ""));
      const values = [["all", AD.allLabel ?? "All"],
        ...Object.entries(META)
          .map(([id, meta]) => [id, meta?.name ?? id])];
      for (const [value, chipLabel] of values) {
        const chip = actionButton(
          value === gameFilter
            ? `${chipLabel} ✓` : chipLabel,
          () => {
            if (value !== gameFilter) {
              gameFilter = value;
              render();
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === gameFilter));
        gameRow.append(chip, document.createTextNode(" "));
      }
    }
    monthRow.replaceChildren();
    const months = diaryMonths(items);
    if (monthFilter !== "all"
        && !months.includes(monthFilter)) {
      monthFilter = "all";
    }
    if (enabled && monthFilterEnabled && items.length) {
      monthRow.append(text("p", "play-club-empty",
        MF.label ?? ""));
      for (const value of ["all", ...months]) {
        const chipLabel = value === "all"
          ? (AD.allLabel ?? "All")
          : diaryMonthLabel(value, MF);
        const chip = actionButton(
          value === monthFilter
            ? `${chipLabel} \u2713` : chipLabel,
          () => {
            if (value === monthFilter) return;
            monthFilter = value;
            if (value !== "all") {
              void supabase.rpc(
                RPCS.recordGamesAchievementDiaryMonthFilter)
                .then(() => {}, () => {});
            }
            render();
          });
        chip.setAttribute("aria-pressed",
          String(value === monthFilter));
        monthRow.append(chip, document.createTextNode(" "));
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "play-club-empty",
        AD.loading ?? ""));
      return;
    }
    if (failed && !items.length) {
      list.append(text("p", "play-club-empty",
        AD.unavailable ?? ""));
      list.append(actionButton(AD.retryLabel ?? "Try again",
        () => void load(false, true)));
      return;
    }
    if (!enabled) {
      list.append(text("p", "play-club-empty",
        AD.featureOff ?? ""));
    }
    const visible = items
      .filter((item) => diaryMatches(item,
        enabled ? searchQuery : "",
        enabled ? gameFilter : "all",
        META[item?.game]?.name ?? item?.game,
        enabled && monthFilterEnabled
          ? monthFilter : "all"))
      .sort((a, b) =>
        String(b.achievedOn ?? "")
          .localeCompare(String(a.achievedOn ?? ""))
        || String(a.title ?? "")
          .localeCompare(String(b.title ?? "")));
    if (!visible.length) {
      list.append(text("p", "play-club-empty",
        items.length ? (AD.emptySearch ?? "")
          : (AD.empty ?? "")));
      return;
    }
    if (editingId) {
      list.append(text("p", "play-club-empty",
        AD.editingLine ?? ""));
    }
    for (const item of visible) {
      const box = document.createElement("div");
      const meta = META[item.game] ?? {};
      box.append(text("p", "play-club-empty",
        fill(AD.itemLine, {
          title: item.title,
          game: meta.name ?? item.game,
        })));
      let detail = fill(AD.detailLine,
        { date: item.achievedOn });
      if (item.score !== null && item.score !== undefined) {
        detail += ` · ${fill(AD.scoreLine, {
          score: item.score,
          unit: meta.unit ?? "",
        })}`.trimEnd();
      }
      box.append(text("p", "play-club-empty", detail));
      if (item.note) {
        box.append(text("p", "play-club-empty", item.note));
      }
      const actions = document.createElement("p");
      actions.className = "play-club-empty";
      if (enabled) {
        actions.append(actionButton(AD.editLabel, () => {
          editingId = item.id;
          gameSelect.value = item.game ?? gameSelect.value;
          titleInput.value = item.title ?? "";
          dateInput.value = item.achievedOn ?? "";
          scoreInput.value = item.score === null
            || item.score === undefined
            ? "" : String(item.score);
          noteInput.value = item.note ?? "";
          render();
          titleInput.focus();
        }), document.createTextNode(" "));
      }
      actions.append(actionButton(AD.deleteLabel, async () => {
        if (!window.confirm(AD.deleteLabel ?? "")) return;
        if (busy.has(item.id)) return;
        busy.add(item.id);
        render();
        const { data, error } = await supabase.rpc(
          RPCS.deleteGamesAchievementDiaryEntry,
          { p_id: item.id });
        busy.delete(item.id);
        if (error || data?.ok === false) {
          message.textContent = AD.deleteFailed ?? "";
          render();
          return;
        }
        if (editingId === item.id) {
          editingId = null;
          form.reset();
        }
        message.textContent = AD.deleted ?? "";
        await load(false, true);
      }, busy.has(item.id)));
      box.append(actions);
      list.append(box);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myGamesAchievementDiary,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.entries)
        ? result.entries : [];
      const nextEnabled = result?.enabled !== false;
      const nextMonthEnabled =
        result?.monthFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextMonthEnabled, next]);
      enabled = nextEnabled;
      monthFilterEnabled = nextMonthEnabled;
      items = next;
      loaded = true;
      failed = false;
      panel.hidden = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn(
        "Achievement diary could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = titleInput.value.trim();
    const note = noteInput.value.trim();
    const score = diaryScore(scoreInput.value, AD);
    if (!META[gameSelect.value]
        || !title || title.length > (AD.titleMaxLength ?? 80)
        || !diaryValidDate(dateInput.value, localToday())
        || score === undefined
        || note.length > (AD.noteMaxLength ?? 280)) {
      message.textContent = AD.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = AD.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveGamesAchievementDiaryEntry, {
        p_id: editingId,
        p_game: gameSelect.value,
        p_title: title,
        p_achieved_on: dateInput.value,
        p_score: score,
        p_note: note,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = AD.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (AD.saved ?? "") : (AD.added ?? "");
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.gamesAchievementDiaryLive
        || "games-achievement-diary-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gamesAchievementDiary },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(AD.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
