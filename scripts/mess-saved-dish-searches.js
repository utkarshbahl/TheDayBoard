// Mess saved dish searches (v634 BIG, meal filter
// v635 SMALL): your own
// saved dish searches only -- a keyword plus any
// meal or a central meal. On open, each saved
// search shows a plain line naming the days and
// meals this week whose menu mentions it, worked
// out from the existing menu table on the page;
// nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees them;
// no counts are shown. Copy and limits central in
// MESS_MENU.savedDishSearches. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, MESS_MENU }
  from "./config.js";
import { MESS_DAYS } from "./mess-menu-data.js";
import { supabase } from "./supabase.js";

const SS = MESS_MENU.savedDishSearches ?? {};
const MEALS = SS.meals ?? [];
const panel = document.querySelector("#messSavedDishSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): meal
  // labels, own-search matching, sort, and the
  // days/meals a saved search matches this week.
  function messSavedMealLabel(saved, meals) {
    return (meals ?? []).find(
      ([value]) => value === saved?.meal)?.[1]
      ?? saved?.meal ?? "";
  }
  function messSavedMatches(saved, query, meals) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      messSavedMealLabel(saved, meals)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function messSavedMealMatches(saved, meal) {
    return !meal || meal === "all"
      || saved?.meal === meal;
  }
  function messSavedMealOptions(items, meals, allLabel) {
    return [["all", allLabel ?? ""],
      ...(meals ?? []).filter(([value]) =>
        (items ?? []).some((item) => item?.meal === value))];
  }
  function messSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function messSavedDishWhen(menuMeals, saved, meals,
      days, everyDay, whenLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const wanted = (meals ?? []).find(
      ([value]) => value === saved?.meal)?.[1] ?? "";
    const anyMeal = !saved?.meal || saved.meal === "any";
    const out = [];
    for (const meal of menuMeals ?? []) {
      if (!anyMeal
          && String(meal?.name ?? "").toLowerCase()
            !== wanted.toLowerCase()) continue;
      if (String(meal?.shared ?? "").toLowerCase()
          .includes(key)) {
        out.push(fill(whenLine,
          { day: everyDay ?? "", meal: meal.name }));
      }
      (meal?.dailyItems ?? []).forEach((items, index) => {
        if (String(items ?? "").toLowerCase()
            .includes(key)) {
          out.push(fill(whenLine, {
            day: (days ?? [])[index] ?? "",
            meal: meal.name }));
        }
      });
    }
    return out;
  }
  // Existing menu from the page table (live menu,
  // re-rendered on mess-menu-updated).
  function menuMealsFromPage() {
    const table = document.getElementById("messMenuSource");
    const rows = table ? [...table.tBodies[0].rows] : [];
    const meals = [];
    for (let i = 0; i + 1 < rows.length; i += 2) {
      const name = rows[i].cells[0]?.textContent
        .replace(/\s+/g, " ").trim() ?? "";
      if (!name) continue;
      meals.push({
        name,
        shared: rows[i].cells[1]?.textContent ?? "",
        dailyItems: [...rows[i + 1].cells].slice(1)
          .map((cell) => cell.textContent ?? ""),
      });
    }
    return meals;
  }

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let mealFilter = "all";
  let mealFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "mess-favourites-note";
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
    return { keyword: "", meal: MEALS[0]?.[0] ?? "any" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !MEALS.some(([value]) => value === draft.meal)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveMessSavedDishSearch, {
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
    const form = document.createElement("div");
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
    for (const [value, label] of MEALS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.meal === value;
      meal.append(option);
    }
    meal.addEventListener("change", () => {
      draft.meal = meal.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.mealLabel, meal));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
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

  function renderItem(item, menuMeals) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      meal: messSavedMealLabel(item, MEALS) })));
    if (enabled) {
      const when = messSavedDishWhen(menuMeals, item,
        MEALS, MESS_DAYS, SS.everyDay, SS.matchWhen);
      wrap.append(note(when.length
        ? fill(SS.matchLine, {
            when: when.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          meal: item.meal ?? freshDraft().meal,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteMessSavedDishSearch,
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
      const row = note("");
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      mealFilter = "all";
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
      panel.append(field(SS.searchLabel, search));
      const MF = SS.mealFilter ?? {};
      if (mealFilterEnabled) {
        const options = messSavedMealOptions(
          items, MEALS, MF.allLabel);
        if (!options.some(([value]) =>
            value === mealFilter)) {
          mealFilter = "all";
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
            if (RPCS.recordMessSavedDishSearchMealFilter) {
              void supabase.rpc(
                RPCS.recordMessSavedDishSearchMealFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === mealFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        mealFilter = "all";
      }
    }
    const visible = messSavedSortItems(items.filter((item) =>
      messSavedMealMatches(item,
        enabled && mealFilterEnabled ? mealFilter : "all")
      && messSavedMatches(item, enabled ? searchQuery : "",
        MEALS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && mealFilterEnabled
            && mealFilter !== "all"
            ? (SS.mealFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    const menuMeals = menuMealsFromPage();
    for (const item of visible) {
      panel.append(renderItem(item, menuMeals));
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
      panel.hidden = false;
      const { data: result, error } =
        await supabase.rpc(RPCS.myMessSavedDishSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextMealFilterEnabled =
        result?.mealFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextMealFilterEnabled, next]);
      enabled = nextEnabled;
      mealFilterEnabled = nextMealFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !mealFilterEnabled) {
        mealFilter = "all";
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
  document.addEventListener("mess-menu-updated", () => {
    if (loaded && !panel.hidden) render();
  });
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.messSavedDishSearchesLive
        || "mess-saved-dish-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messSavedDishSearches },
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
