// Mess saved meal-token searches
// (v686 BIG): your own saved searches
// only -- a keyword plus an optional
// central meal from
// MESS_MENU.mealToken.meals (the same
// list, no duplicate). On open, each
// saved search shows a plain line
// naming your own meal tokens that
// match it (meal, date, slot and
// status/queue position exactly as the
// meal token queue shows them to you;
// the token code/id is never in the
// payload; keyword matches meal, slot
// or status), worked out on the server
// from your own tokens only; nothing
// about a match is stored and no
// alerts are sent. Edit or delete your
// own, and search your own saved
// searches, with a plain All plus
// each central meal present in your
// own saved searches as a meal filter
// (v687 SMALL; any-meal searches only
// under All). Nobody else sees them;
// no counts are shown. Copy and limits
// central in
// MESS_MENU.savedMealTokenSearches.
// Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, MESS_MENU }
  from "./config.js";
import { supabase } from "./supabase.js";

const MT = MESS_MENU.mealToken ?? {};
const SS = MESS_MENU.savedMealTokenSearches ?? {};
const MEALS = MT.meals ?? [];
const panel = document.querySelector(
  "#messSavedMealTokenSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const mealLabel = (meal) => MEALS
    .find(([key]) => key === meal)?.[1] ?? meal ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing the queue's own central templates.
  function messMealTokenSavedMatches(saved, query,
      meals, anyMeal) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const meal = saved?.meal
      ? (meals ?? []).find(([id]) =>
          id === saved.meal)?.[1] ?? ""
      : (anyMeal ?? "");
    return [saved?.keyword, saved?.meal, meal]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function messMealTokenSavedMealOptions(items,
      meals, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.meal).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(meals ?? [])
        .filter(([id]) => present.has(id))];
  }
  function messMealTokenSavedMealMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all").trim();
    if (!key || key === (allValue ?? "all")) return true;
    return String(item?.meal ?? "").trim() === key;
  }
  function messMealTokenSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function messMealTokenSavedMatchLines(matches,
      meals, statusLabels, tokenLine, positionLine,
      positionJoin) {
    return (matches ?? []).map((token) => {
      const line = fill(tokenLine, {
        meal: (meals ?? []).find(([id]) =>
          id === token?.meal)?.[1] ?? token?.meal ?? "",
        date: token?.date ?? "",
        slot: token?.slotLabel ?? "",
        status: statusLabels?.[token?.status]
          ?? token?.status ?? "",
      });
      return token?.position != null
        && ["booked", "waitlisted"].includes(token?.status)
        ? line + (positionJoin ?? " · ")
          + fill(positionLine, { position: token.position })
        : line;
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let mealFilter = SS.mealFilter?.allValue ?? "all";
  let mealFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "mess-favourites-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "mess-favourites-remove";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "mess-favourites-note";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "mess-favourites-form";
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
    return { keyword: "", meal: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.meal && !MEALS
          .some(([id]) => id === draft.meal))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveMessSavedMealTokenSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_meal: draft.meal,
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
    const meal = document.createElement("select");
    meal.setAttribute("aria-label", SS.mealLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyMeal ?? "";
    meal.append(any);
    for (const [value, label] of MEALS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      meal.append(option);
    }
    meal.value = MEALS.some(([id]) => id === draft.meal)
      ? draft.meal : "";
    meal.addEventListener("change", () => {
      draft.meal = meal.value;
    });
    form.append(field(SS.keywordLabel, keyword),
      field(SS.mealLabel, meal));
    const actions = formRow();
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
      () => void saveSearch(), busy.has("save")));
    if (editingId) {
      actions.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    const wrap = document.createElement("div");
    wrap.append(form, actions);
    return wrap;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" }),
      "mess-favourites-today"));
    wrap.append(note(fill(SS.metaLine, {
      meal: item.meal ? mealLabel(item.meal) : SS.anyMeal })));
    if (enabled && parentEnabled) {
      const matches = messMealTokenSavedMatchLines(
        item.matches, MEALS, MT.statusLabels,
        MT.tokenLine, MT.positionLine, SS.positionJoin);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          meal: item.meal ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteMessSavedMealTokenSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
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
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.queueOff));
      searchQuery = "";
      mealFilter = SS.mealFilter?.allValue ?? "all";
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
      const MF = SS.mealFilter ?? {};
      const allValue = MF.allValue ?? "all";
      if (mealFilterEnabled) {
        const options =
          messMealTokenSavedMealOptions(
            items, MEALS, MF.allLabel, allValue);
        if (!options.some(([value]) =>
            value === mealFilter)) {
          mealFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = MF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === mealFilter
            ? `${label} \u2713` : label, () => {
            if (mealFilter === value) return;
            mealFilter = value;
            render();
            if (RPCS
                .recordMessSavedMealTokenSearchMealFilter) {
              void supabase.rpc(RPCS
                .recordMessSavedMealTokenSearchMealFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === mealFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        mealFilter = allValue;
      }
    }
    const visible = messMealTokenSavedSortItems(
      items.filter((item) =>
        messMealTokenSavedMealMatches(item,
          enabled && parentEnabled && mealFilterEnabled
            ? mealFilter
            : (SS.mealFilter?.allValue ?? "all"),
          SS.mealFilter?.allValue ?? "all")
        && messMealTokenSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          MEALS, SS.anyMeal)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && mealFilterEnabled
            && mealFilter !== (SS.mealFilter?.allValue ?? "all")
            ? (SS.mealFilter?.empty ?? SS.emptySearch)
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
        RPCS.myMessSavedMealTokenSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextMealFilterEnabled =
        result?.mealFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextMealFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      mealFilterEnabled = nextMealFilterEnabled;
      if (!enabled || !parentEnabled) {
        searchQuery = "";
        mealFilter = SS.mealFilter?.allValue ?? "all";
      }
      if (!mealFilterEnabled) {
        mealFilter = SS.mealFilter?.allValue ?? "all";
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
        ?.messSavedMealTokenSearchesLive
        || "mess-saved-meal-token-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.messSavedMealTokenSearches,
          TABLES.messMealTokens]) {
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
