import { DEFAULT_MESS_MENU, MESS_DAYS, isValidMessMenuData, renderMessMenuTable } from "./mess-menu-data.js";
import { rebuildServiceViews, watchTables } from "./live-updates.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, RPCS, MESS_MENU } from "./config.js";

const table = document.getElementById("messMenuSource");
const status = document.getElementById("messMenuStatus");
const CACHE_KEY = STORAGE_KEYS.messMenuCache;
const SHARE = MESS_MENU.share;
const WEEK_SEARCH = MESS_MENU.weekSearch;
const FAVOURITES = MESS_MENU.favourites;
const PLANNER = MESS_MENU.mealPlanner;
const COPY_PLAN = PLANNER.copy;
const NUTRITION = PLANNER.nutrition ?? {};
const COPY_NUTRITION = NUTRITION.copy ?? {};
const COPY_DAY = MESS_MENU.copyDay;
const COPY_WEEK = MESS_MENU.copyWeek;
const MEAL_DIARY = MESS_MENU.mealDiary ?? {};
const COPY_DIARY = MEAL_DIARY.copy ?? {};
const shareButton = document.getElementById("messShareToday");
let hasSavedMenu = false;
let currentMenu = DEFAULT_MESS_MENU;
let shareEnabled = true;
let weekSearchEnabled = true;
let weekSearchRecorded = false;
let weekSearchTimer = null;
let favouritesEnabled = true;
let favouriteDishes = [];
let favouritesLoaded = false;
let plannerEnabled = true;
let planPicks = [];
let plannerLoaded = false;
let copyPlanEnabled = true;
let nutritionEnabled = true;
let nutritionViewRecorded = false;
let copyNutritionEnabled = true;
let copyDayEnabled = true;
let copyWeekEnabled = true;
let mealDiaryEnabled = true;
let copyDiaryEnabled = true;
function formatShareTime(value) {
  const [hours, minutes] = value.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

// Pure text builder (unit-tested by extraction): today's meals with
// timings and the full-menu link. Everyday/staples are excluded.
function buildMessShareText(menu, dayIndex, dayName, dateLabel, url) {
  const period = dayIndex >= 5 ? "weekend" : "weekday";
  const lines = [SHARE.heading.replace("{day}", dayName).replace("{date}", dateLabel), ""];
  menu.meals.forEach((meal) => {
    const timing = menu.timings[period].find((item) => item.name === meal.name);
    const time = timing
      ? `${formatShareTime(timing.start)}\u2013${formatShareTime(timing.end)}`
      : "";
    lines.push(SHARE.mealHeading.replace("{meal}", meal.name).replace("{time}", time));
    lines.push(SHARE.mealItems.replace("{items}", meal.dailyItems[dayIndex] || ""), "");
  });
  lines.push(SHARE.footer.replace("{url}", url));
  return lines.join("\n");
}

function syncShareButton() {
  if (!shareButton) return;
  shareButton.textContent = SHARE.buttonLabel;
  shareButton.hidden = !shareEnabled;
}

async function loadShareSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("key,value")
      .in("key", [SITE_SETTING_KEYS.messMenuShareEnabled,
        SITE_SETTING_KEYS.messWeekSearchEnabled,
        SITE_SETTING_KEYS.messFavouritesEnabled,
        SITE_SETTING_KEYS.messCopyDayEnabled,
        SITE_SETTING_KEYS.messCopyWeekEnabled,
        SITE_SETTING_KEYS.messMealPlannerEnabled,
        SITE_SETTING_KEYS.messCopyMealPlanEnabled,
        SITE_SETTING_KEYS.messNutritionSummaryEnabled,
        SITE_SETTING_KEYS.messCopyNutritionSummaryEnabled,
        SITE_SETTING_KEYS.messMealDiaryEnabled,
        SITE_SETTING_KEYS.messMealDiaryCopyEnabled,
        SITE_SETTING_KEYS.messGroupMealPlanEnabled,
        SITE_SETTING_KEYS.messGroupMealCopyEnabled]);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (row.key === SITE_SETTING_KEYS.messMenuShareEnabled) {
          shareEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messWeekSearchEnabled) {
          weekSearchEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messFavouritesEnabled) {
          favouritesEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messCopyDayEnabled) {
          copyDayEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messCopyWeekEnabled) {
          copyWeekEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messMealPlannerEnabled) {
          plannerEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messCopyMealPlanEnabled) {
          copyPlanEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messNutritionSummaryEnabled) {
          nutritionEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messCopyNutritionSummaryEnabled) {
          copyNutritionEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messMealDiaryEnabled) {
          mealDiaryEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messMealDiaryCopyEnabled) {
          copyDiaryEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messGroupMealPlanEnabled) {
          groupMealEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.messGroupMealCopyEnabled) {
          groupMealCopyEnabled = row.value !== "false";
        }
      }
    }
  } catch (error) {
    console.warn("Mess menu share setting could not be loaded.", error);
  }
  syncShareButton();
  syncWeekSearch();
  syncFavourites();
  syncCopyDay();
  syncCopyWeek();
  renderMealPlanner();
  renderMealDiary();
  renderGroupMealPlan();
}

// Copy a day (MESS_MENU.copyDay): plain text of one chosen day,
// clipboard only (never the share sheet, no link). Count-only.
function buildMessCopyDayText(menu, dayIndex, dayName) {
  const period = dayIndex >= 5 ? "weekend" : "weekday";
  const lines = [COPY_DAY.heading.replace("{day}", dayName), ""];
  menu.meals.forEach((meal) => {
    const timing = menu.timings[period].find((item) => item.name === meal.name);
    const time = timing
      ? `${formatShareTime(timing.start)}\u2013${formatShareTime(timing.end)}`
      : "";
    lines.push(COPY_DAY.mealLine.replace("{meal}", meal.name)
      .replace("{time}", time)
      .replace("{items}", meal.dailyItems[dayIndex] || ""));
  });
  return lines.join("\n");
}
function syncCopyDay() {
  const wrap = document.getElementById("messCopyDay");
  if (!wrap) return;
  wrap.hidden = !copyDayEnabled;
  const label = document.getElementById("messCopyDayLabel");
  if (label) label.textContent = COPY_DAY.dayLabel;
  const select = document.getElementById("messCopyDaySelect");
  if (select && !select.options.length) {
    MESS_DAYS.forEach((day, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = day;
      select.append(option);
    });
    select.value = String((new Date().getDay() + 6) % 7);
  }
  const button = document.getElementById("messCopyDayButton");
  if (button && !button.dataset.feedback) button.textContent = COPY_DAY.label;
}
document.getElementById("messCopyDayButton")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!copyDayEnabled || !isValidMessMenuData(currentMenu)) return;
    const dayIndex = Number(
      document.getElementById("messCopyDaySelect")?.value ?? 0);
    const text = buildMessCopyDayText(
      currentMenu, dayIndex, MESS_DAYS[dayIndex]);
    try {
      await navigator.clipboard.writeText(text);
      button.dataset.feedback = "1";
      button.textContent = COPY_DAY.copiedLabel;
      // Count only (never the day); on a real copy only.
      void import("./supabase.js")
        .then(({ supabase }) => supabase.rpc(RPCS.recordMessCopyDay))
        .catch(() => {});
    } catch {
      button.dataset.feedback = "1";
      button.textContent = COPY_DAY.failedLabel;
    }
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_DAY.label;
    }, COPY_DAY.feedbackMs);
  });

// Copy week (MESS_MENU.copyWeek): plain text of all seven days,
// clipboard only (never the share sheet, no link). Count-only.
function buildMessCopyWeekText(menu, days) {
  const parts = [COPY_WEEK.heading];
  days.forEach((dayName, dayIndex) => {
    parts.push("", buildMessCopyDayText(menu, dayIndex, dayName));
  });
  return parts.join("\n");
}
function syncCopyWeek() {
  const button = document.getElementById("messCopyWeekButton");
  if (!button) return;
  button.hidden = !copyWeekEnabled;
  if (!button.dataset.feedback) button.textContent = COPY_WEEK.label;
}
document.getElementById("messCopyWeekButton")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!copyWeekEnabled || !isValidMessMenuData(currentMenu)) return;
    try {
      await navigator.clipboard.writeText(
        buildMessCopyWeekText(currentMenu, MESS_DAYS));
      button.dataset.feedback = "1";
      button.textContent = COPY_WEEK.copiedLabel;
      // Count only; on a real copy only.
      void import("./supabase.js")
        .then(({ supabase }) => supabase.rpc(RPCS.recordMessCopyWeek))
        .catch(() => {});
    } catch {
      button.dataset.feedback = "1";
      button.textContent = COPY_WEEK.failedLabel;
    }
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_WEEK.label;
    }, COPY_WEEK.feedbackMs);
  });

// Pure search (unit-tested by extraction): every day/meal whose items
// mention the dish, plus everyday shared items once per meal.
function searchMessWeek(menu, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q || !isValidMessMenuData(menu)) return [];
  const results = [];
  menu.meals.forEach((meal) => {
    if (meal.shared.toLowerCase().includes(q)) {
      results.push({ day: WEEK_SEARCH.everyDay, meal: meal.name, items: meal.shared });
    }
    meal.dailyItems.forEach((items, dayIndex) => {
      if (items.toLowerCase().includes(q)) {
        results.push({ day: MESS_DAYS[dayIndex], meal: meal.name, items });
      }
    });
  });
  return results;
}

function renderWeekSearch() {
  const box = document.getElementById("messWeekSearchResults");
  const input = document.getElementById("messWeekSearchInput");
  if (!box || !input) return;
  const query = input.value.trim();
  box.replaceChildren();
  if (!weekSearchEnabled || query.length < WEEK_SEARCH.minChars) return;
  const results = searchMessWeek(currentMenu, query);
  if (!results.length) {
    const empty = document.createElement("p");
    empty.className = "mess-week-search-line";
    empty.textContent = WEEK_SEARCH.noMatch;
    box.append(empty);
  }
  for (const result of results) {
    const line = document.createElement("p");
    line.className = "mess-week-search-line";
    line.textContent = WEEK_SEARCH.line
      .replace("{day}", result.day)
      .replace("{meal}", result.meal)
      .replace("{items}", result.items);
    box.append(line);
  }
  if (!weekSearchRecorded) {
    weekSearchRecorded = true;
    // Count only (never the dish); once per page visit.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordMessWeekSearch))
      .catch(() => {});
  }
}

function syncWeekSearch() {
  const wrap = document.getElementById("messWeekSearch");
  if (!wrap) return;
  wrap.hidden = !weekSearchEnabled;
  const label = document.getElementById("messWeekSearchLabel");
  if (label) label.textContent = WEEK_SEARCH.label;
  const input = document.getElementById("messWeekSearchInput");
  if (input) input.placeholder = WEEK_SEARCH.placeholder;
  if (!weekSearchEnabled && input) input.value = "";
  renderWeekSearch();
}

document.getElementById("messWeekSearchInput")
  ?.addEventListener("input", () => {
    clearTimeout(weekSearchTimer);
    weekSearchTimer = setTimeout(renderWeekSearch, WEEK_SEARCH.debounceMs);
  });


// --- Own favourite dishes (private plain-text list) -----------------
// Signed-in only; signed-out visitors never see the section and are
// never asked to sign in here. No ratings, no counts, nobody else
// sees the list. A favourite on today's menu is named in one line.
function favouritesToday(menu, dishes, dayIndex) {
  if (!isValidMessMenuData(menu)) return [];
  const todayText = menu.meals
    .map((meal) => `${meal.dailyItems[dayIndex] || ""}, ${meal.shared}`)
    .join(", ").toLowerCase();
  return dishes.filter((dish) =>
    todayText.includes(dish.toLowerCase()));
}
function renderFavourites() {
  renderMealPlanner();
  renderMealDiary();
  renderGroupMealPlan();
  const wrap = document.getElementById("messFavourites");
  if (!wrap) return;
  wrap.hidden = !favouritesEnabled || !favouritesLoaded;
  if (wrap.hidden) return;
  document.getElementById("messFavouritesTitle").textContent =
    FAVOURITES.title;
  document.getElementById("messFavouritesLabel").textContent =
    FAVOURITES.label;
  const input = document.getElementById("messFavouritesInput");
  input.placeholder = FAVOURITES.placeholder;
  input.maxLength = FAVOURITES.maxChars;
  document.getElementById("messFavouritesAdd").textContent =
    FAVOURITES.addLabel;
  const dayIndex = (new Date().getDay() + 6) % 7;
  const onToday = favouritesToday(currentMenu, favouriteDishes, dayIndex);
  const today = document.getElementById("messFavouritesToday");
  today.hidden = !onToday.length;
  today.textContent = onToday.length
    ? FAVOURITES.todayLine.replace("{dishes}", onToday.join(", ")) : "";
  const list = document.getElementById("messFavouritesList");
  list.replaceChildren();
  if (!favouriteDishes.length) {
    const empty = document.createElement("p");
    empty.className = "mess-favourites-note";
    empty.textContent = FAVOURITES.emptyText;
    list.append(empty);
  }
  for (const dish of favouriteDishes) {
    const line = document.createElement("p");
    line.className = "mess-favourites-line";
    const name = document.createElement("span");
    name.textContent = dish;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "mess-favourites-remove";
    remove.textContent = FAVOURITES.removeLabel;
    remove.addEventListener("click", () => void removeFavourite(dish));
    line.append(name, remove);
    list.append(line);
  }
}
function syncFavourites() { renderFavourites(); }
async function loadFavourites() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return; // signed out: stay hidden
    const { data, error } = await supabase
      .rpc(RPCS.myMessFavouriteDishes);
    if (error || !Array.isArray(data)) return;
    favouriteDishes = data.map((row) => row.dish).filter(Boolean);
    favouritesLoaded = true;
  } catch { /* favourites stay hidden rather than erroring the page */ }
  renderFavourites();
}
async function removeFavourite(dish) {
  const status = document.getElementById("messFavouritesStatus");
  try {
    const { supabase } = await import("./supabase.js");
    const { error } = await supabase
      .rpc(RPCS.removeMessFavouriteDish, { p_dish: dish });
    if (error) throw error;
    favouriteDishes = favouriteDishes.filter((item) => item !== dish);
    status.textContent = FAVOURITES.removedText;
  } catch { status.textContent = FAVOURITES.failedText; }
  renderFavourites();
}
document.getElementById("messFavouritesForm")
  ?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("messFavouritesInput");
    const status = document.getElementById("messFavouritesStatus");
    const dish = input.value.trim().replace(/\s+/g, " ");
    if (!favouritesEnabled || dish.length < FAVOURITES.minChars) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data, error } = await supabase
        .rpc(RPCS.addMessFavouriteDish, { p_dish: dish });
      if (error) throw error;
      const saved = data?.dish || dish;
      if (!favouriteDishes.some((item) =>
        item.toLowerCase() === saved.toLowerCase()))
        favouriteDishes = [...favouriteDishes, saved]
          .sort((a, b) => a.localeCompare(b));
      input.value = "";
      status.textContent = FAVOURITES.addedText;
    } catch (error) {
      status.textContent = error?.message || FAVOURITES.failedText;
    }
    renderFavourites();
  });


// --- Personal meal planner (MESS_MENU.mealPlanner) ------------------
// The week's schedule of when your own favourite dishes are on;
// pick the meals you plan to go for. Picks are private, signed-in
// only, and nobody else sees them. Pure builder (unit-tested by
// extraction): one entry per day/meal/favourite on that menu.
function buildMealPlanWeek(menu, dishes) {
  if (!isValidMessMenuData(menu)) return [];
  const found = [];
  MESS_DAYS.forEach((dayName, dayIndex) => {
    menu.meals.forEach((meal) => {
      const text = `${meal.dailyItems[dayIndex] || ""}, ${meal.shared}`
        .toLowerCase();
      dishes.forEach((dish) => {
        if (text.includes(dish.toLowerCase()))
          found.push({ dayIndex, dayName, meal: meal.name, dish });
      });
    });
  });
  return found;
}
const pickKey = (entry) =>
  `${entry.dayIndex}|${entry.meal.toLowerCase()}|${entry.dish.toLowerCase()}`;
function renderMealPlanner() {
  const wrap = document.getElementById("messMealPlanner");
  if (!wrap) return;
  wrap.hidden = !plannerEnabled || !favouritesEnabled || !plannerLoaded;
  if (wrap.hidden) return;
  document.getElementById("messMealPlannerTitle").textContent = PLANNER.title;
  document.getElementById("messMealPlannerHint").textContent = PLANNER.hint;
  const picked = new Set(planPicks.map(pickKey));
  const summary = document.getElementById("messMealPlannerSummary");
  summary.textContent = planPicks.length === 1 ? PLANNER.summaryOne
    : PLANNER.summaryMany.replace("{count}", planPicks.length);
  const clear = document.getElementById("messMealPlannerClear");
  clear.hidden = !planPicks.length;
  clear.textContent = PLANNER.clearLabel;
  const copy = document.getElementById("messMealPlannerCopy");
  if (copy) {
    copy.hidden = !copyPlanEnabled || !planPicks.length;
    if (!copy.dataset.feedback) copy.textContent = COPY_PLAN.label;
  }
  renderNutritionSummary();
  const list = document.getElementById("messMealPlannerList");
  list.replaceChildren();
  const note = (text) => {
    const el = document.createElement("p");
    el.className = "mess-favourites-note"; el.textContent = text;
    list.append(el);
  };
  if (!favouriteDishes.length) { note(PLANNER.noFavourites); return; }
  const week = buildMealPlanWeek(currentMenu, favouriteDishes);
  if (!week.length) { note(PLANNER.none); return; }
  const todayIndex = (new Date().getDay() + 6) % 7;
  for (const entry of week) {
    const isPicked = picked.has(pickKey(entry));
    const line = document.createElement("p");
    line.className = "mess-favourites-line";
    const name = document.createElement("span");
    name.textContent = PLANNER.line
      .replace("{day}", entry.dayIndex === todayIndex
        ? PLANNER.todayDay.replace("{day}", entry.dayName) : entry.dayName)
      .replace("{meal}", entry.meal).replace("{dish}", entry.dish);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "mess-favourites-remove";
    toggle.textContent = isPicked ? PLANNER.pickedLabel : PLANNER.pickLabel;
    toggle.setAttribute("aria-pressed", String(isPicked));
    toggle.addEventListener("click", () => void toggleMealPick(entry, !isPicked));
    line.append(name, toggle);
    list.append(line);
  }
}
// Nutrition-ish summary (MESS_MENU.mealPlanner.nutrition): rough
// groups over your own picks from dish names. Pure builder
// (unit-tested by extraction): per-category counts (a pick can
// count in several groups; unmatched picks land in the last
// group), per-day picks + protein-ish counts, and picked days
// with nothing protein-ish. No ratings, no calories.
function buildNutritionSummary(picks) {
  const categories = (NUTRITION.categories ?? []).map((cat) => ({
    key: cat.key, label: cat.label, keywords: cat.keywords ?? [], count: 0 }));
  const fallback = categories[categories.length - 1];
  const days = MESS_DAYS.map((dayName, dayIndex) => ({
    dayIndex, dayName, count: 0, protein: 0 }));
  for (const pick of picks ?? []) {
    const dish = String(pick.dish ?? "").toLowerCase();
    let matched = false;
    for (const cat of categories) {
      if (cat.keywords.some((word) => dish.includes(word))) {
        cat.count += 1; matched = true;
        if (cat.key === "protein" && days[pick.dayIndex])
          days[pick.dayIndex].protein += 1;
      }
    }
    if (!matched && fallback) fallback.count += 1;
    if (days[pick.dayIndex]) days[pick.dayIndex].count += 1;
  }
  return { categories, days,
    gapDays: days.filter((d) => d.count > 0 && d.protein === 0)
      .map((d) => d.dayName) };
}
// Copy picks summary (MESS_MENU.mealPlanner.nutrition.copy):
// own summary as plain text, clipboard only, no link. Pure
// builder (unit-tested by extraction).
function buildNutritionCopyText(picks) {
  const summary = buildNutritionSummary(picks);
  const fill = (tpl, vals) => Object.entries(vals).reduce(
    (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
  const lines = [COPY_NUTRITION.heading, "", NUTRITION.hint ?? "", ""];
  for (const cat of summary.categories)
    if (cat.count) lines.push(fill(NUTRITION.categoryLine, cat));
  lines.push("");
  for (const day of summary.days)
    lines.push(day.count ? fill(NUTRITION.dayLine,
      { day: day.dayName, count: day.count, protein: day.protein })
      : fill(NUTRITION.dayNone, { day: day.dayName }));
  lines.push("", summary.gapDays.length
    ? fill(NUTRITION.gapLine,
        { days: summary.gapDays.join(NUTRITION.daysJoin ?? ", ") })
    : NUTRITION.noGap ?? "");
  return lines.join("\n");
}
function renderNutritionSummary() {
  const box = document.getElementById("messMealPlannerNutrition");
  if (!box) return;
  box.hidden = !nutritionEnabled;
  box.replaceChildren();
  if (box.hidden) return;
  const line = (text, cls = "mess-favourites-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; box.append(el);
  };
  line(NUTRITION.title ?? "", "mess-favourites-today");
  line(NUTRITION.hint ?? "", "mess-favourites-note");
  if (!planPicks.length) { line(NUTRITION.empty ?? "", "mess-favourites-note"); return; }
  const summary = buildNutritionSummary(planPicks);
  const fill = (tpl, vals) => Object.entries(vals).reduce(
    (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
  for (const cat of summary.categories)
    if (cat.count) line(fill(NUTRITION.categoryLine, cat));
  for (const day of summary.days)
    line(day.count ? fill(NUTRITION.dayLine,
      { day: day.dayName, count: day.count, protein: day.protein })
      : fill(NUTRITION.dayNone, { day: day.dayName }));
  line(summary.gapDays.length
    ? fill(NUTRITION.gapLine,
        { days: summary.gapDays.join(NUTRITION.daysJoin ?? ", ") })
    : NUTRITION.noGap ?? "", "mess-favourites-note");
  if (copyNutritionEnabled) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "mess-favourites-remove";
    copyButton.textContent = COPY_NUTRITION.label ?? "";
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          buildNutritionCopyText(planPicks));
        copyButton.textContent = COPY_NUTRITION.copiedLabel;
        // Count only (never the picks); fire-and-forget.
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(
            RPCS.recordMessCopyNutritionSummary,
            { p_picks: Math.min(planPicks.length,
                COPY_NUTRITION.maxPicksCounted ?? 60) }))
          .catch(() => {});
      } catch {
        copyButton.textContent = COPY_NUTRITION.failedLabel;
      }
      setTimeout(() => {
        if (copyButton.isConnected) {
          copyButton.textContent = COPY_NUTRITION.label ?? "";
        }
      }, COPY_NUTRITION.feedbackMs);
    });
    box.append(copyButton);
  }
  if (!nutritionViewRecorded) {
    nutritionViewRecorded = true;
    // Count only (never the picks); once per page load.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(
        RPCS.recordMessNutritionSummaryView,
        { p_picks: Math.min(planPicks.length,
            NUTRITION.maxPicksCounted ?? 60) }))
      .catch(() => {});
  }
}
async function toggleMealPick(entry, picked) {
  const status = document.getElementById("messMealPlannerStatus");
  try {
    const { supabase } = await import("./supabase.js");
    const { error } = await supabase.rpc(RPCS.setMessMealPlanPick, {
      p_day: entry.dayIndex, p_meal: entry.meal,
      p_dish: entry.dish, p_picked: picked });
    if (error) throw error;
    planPicks = picked ? [...planPicks, entry]
      : planPicks.filter((item) => pickKey(item) !== pickKey(entry));
    status.textContent = "";
  } catch (error) {
    status.textContent = error?.message || PLANNER.failedText;
  }
  renderMealPlanner();
}
// Copy meal plan (MESS_MENU.mealPlanner.copy): own picks as plain
// text, clipboard only, no link. Pure builder (unit-tested by
// extraction): picks in week order under one heading.
function buildMealPlanCopyText(picks) {
  const lines = [COPY_PLAN.heading, ""];
  [...picks]
    .sort((a, b) => a.dayIndex - b.dayIndex
      || a.meal.localeCompare(b.meal) || a.dish.localeCompare(b.dish))
    .forEach((pick) => lines.push(PLANNER.line
      .replace("{day}", MESS_DAYS[pick.dayIndex] || "")
      .replace("{meal}", pick.meal).replace("{dish}", pick.dish)));
  return lines.join("\n");
}
document.getElementById("messMealPlannerCopy")
  ?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (!copyPlanEnabled || !planPicks.length) return;
    try {
      await navigator.clipboard.writeText(buildMealPlanCopyText(planPicks));
      button.textContent = COPY_PLAN.copiedLabel;
      // Count only (never the picks); fire-and-forget.
      void import("./supabase.js")
        .then(({ supabase }) => supabase.rpc(RPCS.recordMessCopyMealPlan))
        .catch(() => {});
    } catch {
      button.textContent = COPY_PLAN.failedLabel;
    }
    button.dataset.feedback = "true";
    setTimeout(() => {
      delete button.dataset.feedback;
      button.textContent = COPY_PLAN.label;
    }, COPY_PLAN.feedbackMs);
  });
document.getElementById("messMealPlannerClear")
  ?.addEventListener("click", async () => {
    const status = document.getElementById("messMealPlannerStatus");
    try {
      const { supabase } = await import("./supabase.js");
      const { error } = await supabase.rpc(RPCS.clearMessMealPlan);
      if (error) throw error;
      planPicks = [];
      status.textContent = PLANNER.clearedText;
    } catch { status.textContent = PLANNER.failedText; }
    renderMealPlanner();
  });
async function loadMealPlan() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return; // signed out: stay hidden
    const { data, error } = await supabase.rpc(RPCS.myMessMealPlan);
    if (error || !Array.isArray(data)) return;
    planPicks = data.map((row) => ({ dayIndex: row.day_index,
      meal: row.meal, dish: row.dish })).filter((row) => row.dish);
    plannerLoaded = true;
  } catch { /* planner stays hidden rather than erroring the page */ }
  renderMealPlanner();
}

// --- Personal meal diary (MESS_MENU.mealDiary) ----------------------
// Log meals you actually ate: date, meal, dishes picked from that
// day's menu (favourites marked) or typed yourself. Private,
// signed-in only (signed-out visitors never see it), no ratings.
// Weekly summary + edit/delete own. Pure helpers (unit-tested by
// extraction): menu dish list, dish toggle, summary lines.
const mealDiaryState = { entries: [], total: 0, summary: null,
  enabled: true, loaded: false, loading: false, failed: false,
  signedIn: false, status: "", editingId: null, counted: false,
  copyFeedback: "",
  form: null };
function menuDishesFor(menu, dayIndex, mealName) {
  if (!isValidMessMenuData(menu)) return [];
  const meal = menu.meals.find((item) =>
    item.name.toLowerCase() === String(mealName ?? "").toLowerCase());
  if (!meal) return [];
  const seen = new Set(); const dishes = [];
  for (const part of `${meal.dailyItems[dayIndex] || ""}, ${meal.shared}`
      .split(",")) {
    const dish = part.trim().replace(/\s+/g, " ");
    if (!dish || seen.has(dish.toLowerCase())) continue;
    seen.add(dish.toLowerCase()); dishes.push(dish);
  }
  return dishes;
}
function toggleDiaryDish(picked, dish) {
  const list = picked ?? [];
  return list.some((item) => item.toLowerCase() === dish.toLowerCase())
    ? list.filter((item) => item.toLowerCase() !== dish.toLowerCase())
    : [...list, dish];
}
function diaryFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
function buildMealDiarySummaryLines(summary, favouritesOnToday, planned) {
  if (!summary) return [];
  const lines = [diaryFill(MEAL_DIARY.summaryLine,
    { week: summary.weekMeals ?? 0, total: summary.total ?? 0 })];
  if (summary.mostDish) lines.push(diaryFill(MEAL_DIARY.mostDish,
    { dish: summary.mostDish, count: summary.mostDishCount ?? 0 }));
  if (favouritesOnToday?.length) lines.push(diaryFill(
    MEAL_DIARY.favouriteToday,
    { dishes: favouritesOnToday.join(MEAL_DIARY.dishesJoin ?? ", ") }));
  if (planned !== null && planned !== undefined) lines.push(diaryFill(
    MEAL_DIARY.planLine,
    { planned, logged: summary.weekMeals ?? 0 }));
  return lines;
}
// Copy meal diary (MEAL_DIARY.copy): own weekly summary and
// recent meals as plain text, clipboard only, no link. Pure
// helper (unit-tested by extraction).
function buildMealDiaryCopyText(summary, entries, total) {
  const recent = (entries ?? []).slice(0, COPY_DIARY.maxRecent ?? 10);
  const lines = [COPY_DIARY.heading, ""];
  buildMealDiarySummaryLines(summary, [], null)
    .forEach((text) => lines.push(text));
  lines.push("", COPY_DIARY.recentHeading);
  recent.forEach((entry) => lines.push(diaryFill(
    COPY_DIARY.entryLine, {
      date: new Date(`${entry.date}T00:00:00`).toLocaleDateString(
        "en-GB", { day: "numeric", month: "short", year: "numeric" }),
      meal: entry.meal,
      dishes: (entry.dishes ?? []).join(MEAL_DIARY.dishesJoin ?? ", ") })));
  if ((total ?? recent.length) > recent.length) {
    lines.push(diaryFill(COPY_DIARY.showingLine,
      { shown: recent.length, total }));
  }
  return lines.join("\n");
}
function mealDiaryToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
function renderMealDiary() {
  const wrap = document.getElementById("messMealDiary");
  if (!wrap) return;
  wrap.hidden = !mealDiaryEnabled || mealDiaryState.enabled === false
    || !mealDiaryState.signedIn;
  if (wrap.hidden) return;
  const current = {
    date: wrap.querySelector("[data-diary-date]")?.value,
    meal: wrap.querySelector("[data-diary-meal]")?.value,
    free: wrap.querySelector("[data-diary-free]")?.value,
  };
  if (current.date || current.meal) {
    mealDiaryState.form = { ...(mealDiaryState.form ?? {}),
      date: current.date || mealDiaryState.form?.date,
      meal: current.meal || mealDiaryState.form?.meal,
      free: current.free ?? "" };
  }
  wrap.replaceChildren();
  const line = (text, cls = "mess-favourites-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; wrap.append(el);
    return el;
  };
  const button = (label, onClick, cls = "mess-favourites-remove") => {
    const el = document.createElement("button");
    el.type = "button"; el.className = cls; el.textContent = label;
    el.addEventListener("click", onClick); return el;
  };
  const title = document.createElement("h2");
  title.textContent = MEAL_DIARY.title ?? "";
  wrap.append(title);
  line(MEAL_DIARY.intro, "mess-favourites-note");
  if (!mealDiaryState.loaded && !mealDiaryState.failed) {
    line(MEAL_DIARY.loading, "mess-favourites-note"); return;
  }
  if (mealDiaryState.failed && !mealDiaryState.loaded) {
    line(MEAL_DIARY.unavailable, "mess-favourites-note"); return;
  }
  const dayIndex = (new Date().getDay() + 6) % 7;
  const onToday = favouritesToday(currentMenu, favouriteDishes, dayIndex);
  if (mealDiaryState.summary && mealDiaryState.total) {
    line(MEAL_DIARY.summaryTitle, "mess-favourites-today");
    buildMealDiarySummaryLines(mealDiaryState.summary, onToday,
      plannerLoaded ? planPicks.length : null)
      .forEach((text) => line(text));
  } else if (onToday.length) {
    line(diaryFill(MEAL_DIARY.favouriteToday,
      { dishes: onToday.join(MEAL_DIARY.dishesJoin ?? ", ") }),
      "mess-favourites-today");
  }
  if (copyDiaryEnabled && mealDiaryState.total) {
    const copyRow = document.createElement("div");
    copyRow.className = "mess-favourites-form";
    copyRow.append(button(
      mealDiaryState.copyFeedback || COPY_DIARY.label, async () => {
        try {
          const recent = mealDiaryState.entries
            .slice(0, COPY_DIARY.maxRecent ?? 10);
          await navigator.clipboard.writeText(buildMealDiaryCopyText(
            mealDiaryState.summary, mealDiaryState.entries,
            mealDiaryState.total));
          mealDiaryState.copyFeedback = COPY_DIARY.copiedLabel;
          const { supabase } = await import("./supabase.js");
          void supabase.rpc(RPCS.recordMessMealDiaryCopy,
            { p_meals: recent.length }).then(() => {}, () => {});
        } catch {
          mealDiaryState.copyFeedback = COPY_DIARY.failedLabel;
        }
        renderMealDiary();
        setTimeout(() => {
          mealDiaryState.copyFeedback = "";
          renderMealDiary();
        }, COPY_DIARY.feedbackMs ?? 2500);
      }));
    wrap.append(copyRow);
  }
  const meals = isValidMessMenuData(currentMenu)
    ? currentMenu.meals.map((meal) => meal.name)
    : (MEAL_DIARY.fallbackMeals ?? []);
  const form = mealDiaryState.form ?? {};
  const formDate = form.date || mealDiaryToday();
  const formMeal = meals.includes(form.meal) ? form.meal : meals[0];
  const picked = form.picked ?? [];
  const controls = document.createElement("form");
  controls.className = "mess-favourites-form";
  controls.addEventListener("submit", (event) => event.preventDefault());
  const dateInput = document.createElement("input");
  dateInput.type = "date"; dateInput.setAttribute("data-diary-date", "");
  dateInput.value = formDate;
  dateInput.setAttribute("aria-label", MEAL_DIARY.dateLabel ?? "");
  dateInput.addEventListener("change", () => {
    mealDiaryState.form = { ...form, date: dateInput.value,
      meal: formMeal, picked };
    renderMealDiary();
  });
  const mealSelect = document.createElement("select");
  mealSelect.setAttribute("data-diary-meal", "");
  mealSelect.setAttribute("aria-label", MEAL_DIARY.mealLabel ?? "");
  meals.forEach((meal) => {
    const option = document.createElement("option");
    option.value = meal; option.textContent = meal;
    option.selected = meal === formMeal;
    mealSelect.append(option);
  });
  mealSelect.addEventListener("change", () => {
    mealDiaryState.form = { ...form, date: formDate,
      meal: mealSelect.value, picked };
    renderMealDiary();
  });
  controls.append(dateInput, mealSelect);
  wrap.append(controls);
  line(MEAL_DIARY.dishesLabel, "mess-favourites-today");
  line(MEAL_DIARY.dishesHint, "mess-favourites-note");
  const formDay = (new Date(`${formDate}T00:00:00`).getDay() + 6) % 7;
  const menuDishes = menuDishesFor(currentMenu, formDay, formMeal);
  const picksRow = document.createElement("div");
  picksRow.className = "mess-favourites-form";
  menuDishes.forEach((dish) => {
    const isFavourite = favouriteDishes.some((item) =>
      dish.toLowerCase().includes(item.toLowerCase()));
    const isPicked = picked.some((item) =>
      item.toLowerCase() === dish.toLowerCase());
    const label = isPicked
      ? diaryFill(MEAL_DIARY.pickedMark, { dish })
      : isFavourite ? diaryFill(MEAL_DIARY.favouriteMark, { dish })
      : dish;
    const pick = button(label, () => {
      mealDiaryState.form = { ...form, date: formDate, meal: formMeal,
        picked: toggleDiaryDish(picked, dish) };
      renderMealDiary();
    }, isFavourite
      ? "mess-favourites-remove mess-favourites-today"
      : "mess-favourites-remove");
    pick.setAttribute("aria-pressed", String(isPicked));
    picksRow.append(pick);
  });
  wrap.append(picksRow);
  const freeForm = document.createElement("form");
  freeForm.className = "mess-favourites-form";
  const freeLabel = document.createElement("label");
  freeLabel.textContent = MEAL_DIARY.freeLabel ?? "";
  const freeInput = document.createElement("input");
  freeInput.type = "text"; freeInput.setAttribute("data-diary-free", "");
  freeInput.placeholder = MEAL_DIARY.freePlaceholder ?? "";
  freeInput.maxLength = MEAL_DIARY.maxDishChars ?? 80;
  freeInput.value = form.free ?? "";
  const addButton = document.createElement("button");
  addButton.type = "submit"; addButton.className = "mess-favourites-add";
  addButton.textContent = MEAL_DIARY.addDish ?? "";
  freeForm.append(freeLabel, freeInput, addButton);
  freeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const dish = freeInput.value.trim().replace(/\s+/g, " ");
    if (!dish) return;
    mealDiaryState.form = { ...form, date: formDate, meal: formMeal,
      free: "", picked: picked.some((item) =>
        item.toLowerCase() === dish.toLowerCase())
        ? picked : [...picked, dish] };
    renderMealDiary();
  });
  wrap.append(freeForm);
  line(picked.length
    ? diaryFill(MEAL_DIARY.pickedLine,
        { dishes: picked.join(MEAL_DIARY.dishesJoin ?? ", ") })
    : MEAL_DIARY.nonePicked, "mess-favourites-note");
  const actions = document.createElement("div");
  actions.className = "mess-favourites-form";
  actions.append(button(mealDiaryState.editingId
    ? MEAL_DIARY.saveChanges : MEAL_DIARY.logMeal, async () => {
    if (!formDate || !formMeal || !picked.length) {
      mealDiaryState.status = MEAL_DIARY.invalid;
      renderMealDiary(); return;
    }
    await saveMealDiaryEntry({ id: mealDiaryState.editingId,
      date: formDate, meal: formMeal, dishes: picked },
      mealDiaryState.editingId ? MEAL_DIARY.updated : MEAL_DIARY.logged);
  }, "mess-favourites-add"));
  if (mealDiaryState.editingId) {
    actions.append(button(MEAL_DIARY.cancelEdit, () => {
      mealDiaryState.editingId = null; mealDiaryState.form = null;
      mealDiaryState.status = ""; renderMealDiary();
    }));
  }
  wrap.append(actions);
  if (!mealDiaryState.total) line(MEAL_DIARY.empty, "mess-favourites-note");
  mealDiaryState.entries.forEach((entry) => {
    const row = document.createElement("p");
    row.className = "mess-favourites-line";
    const text = document.createElement("span");
    text.textContent = diaryFill(MEAL_DIARY.entryLine, {
      date: new Date(`${entry.date}T00:00:00`).toLocaleDateString(
        "en-GB", { day: "numeric", month: "short", year: "numeric" }),
      meal: entry.meal,
      dishes: (entry.dishes ?? []).join(MEAL_DIARY.dishesJoin ?? ", ") });
    row.append(text,
      button(MEAL_DIARY.edit, () => {
        mealDiaryState.editingId = entry.id;
        mealDiaryState.form = { date: entry.date, meal: entry.meal,
          picked: [...(entry.dishes ?? [])], free: "" };
        mealDiaryState.status = ""; renderMealDiary();
      }),
      button(MEAL_DIARY.remove, async () => {
        try {
          const { supabase } = await import("./supabase.js");
          const { data, error } = await supabase.rpc(
            RPCS.deleteMessMealDiary, { p_id: entry.id });
          if (error || data?.ok === false) throw error ?? new Error("no");
          if (mealDiaryState.editingId === entry.id) {
            mealDiaryState.editingId = null; mealDiaryState.form = null;
          }
          mealDiaryState.status = MEAL_DIARY.deleted;
          mealDiaryState.loaded = false;
          await loadMealDiary();
        } catch {
          mealDiaryState.status = MEAL_DIARY.actionFailed;
          renderMealDiary();
        }
      }));
    wrap.append(row);
  });
  if (mealDiaryState.total > mealDiaryState.entries.length) {
    line(diaryFill(MEAL_DIARY.showing,
      { shown: mealDiaryState.entries.length,
        total: mealDiaryState.total }), "mess-favourites-note");
    wrap.append(button(MEAL_DIARY.loadMore,
      () => void loadMealDiary(true)));
  }
  if (mealDiaryState.status) {
    line(mealDiaryState.status, "mess-favourites-note");
  }
}
async function saveMealDiaryEntry(entry, successLabel) {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(RPCS.saveMessMealDiary, {
      p_id: entry.id ?? null, p_date: entry.date, p_meal: entry.meal,
      p_dishes: entry.dishes });
    if (error || data?.ok === false) throw error ?? new Error("no");
    mealDiaryState.editingId = null; mealDiaryState.form = null;
    mealDiaryState.status = successLabel;
    mealDiaryState.loaded = false;
    await loadMealDiary();
  } catch {
    mealDiaryState.status = MEAL_DIARY.actionFailed;
    renderMealDiary();
  }
}
async function loadMealDiary(append = false) {
  if (mealDiaryState.loading) return;
  if (mealDiaryState.loaded && !append) { renderMealDiary(); return; }
  mealDiaryState.loading = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data: session } = await supabase.auth.getSession();
    if (!session?.session?.user) {
      mealDiaryState.signedIn = false; mealDiaryState.loading = false;
      renderMealDiary(); return;
    }
    mealDiaryState.signedIn = true;
    renderMealDiary();
    const countView = !mealDiaryState.counted && !append;
    const { data, error } = await supabase.rpc(RPCS.myMessMealDiary, {
      p_limit: MEAL_DIARY.pageSize,
      p_offset: append ? mealDiaryState.entries.length : 0,
      p_count_view: countView });
    if (error) throw error;
    if (countView) mealDiaryState.counted = true;
    mealDiaryState.enabled = data?.enabled !== false;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    mealDiaryState.entries = append
      ? mealDiaryState.entries.concat(entries) : entries;
    mealDiaryState.total = Number(data?.total) || 0;
    mealDiaryState.summary = data?.summary ?? null;
    mealDiaryState.loaded = true; mealDiaryState.failed = false;
  } catch { mealDiaryState.failed = true; }
  mealDiaryState.loading = false;
  renderMealDiary();
}

// --- Group meal plan (MESS_MENU.groupMealPlan) -------------------
// Plan a mess meal with friends: create a meal group for a date
// and meal, join by code, members mark coming/not, menu dishes
// for that meal shown with your own favourites highlighted,
// notes. Member-only, signed-in only, no ratings/public counts.
// Pure helpers (unit-tested by extraction): sections, dish lines.
const GROUP_MEAL = MESS_MENU.groupMealPlan ?? {};
const COPY_GROUP_MEAL = GROUP_MEAL.copy ?? {};
const groupMealState = { plans: [], enabled: true, loaded: false,
  loading: false, failed: false, signedIn: false, status: "",
  counted: false, form: null, copyEnabled: true, copyStatus: {} };
let groupMealEnabled = true;
let groupMealCopyEnabled = true;
// Copy meal plan (groupMealPlan.copy): one meal group as
// plain text, clipboard only. Pure builder (unit-tested by
// extraction): heading, date/meal, code, menu, members
// coming, notes.
function buildGroupMealCopyText(plan, dishes) {
  const lines = [COPY_GROUP_MEAL.heading,
    diaryFill(COPY_GROUP_MEAL.planLine, { meal: plan.meal,
      date: groupMealDateLabel(plan.date) })
      + (plan.status === "cancelled"
        ? ` \u00b7 ${COPY_GROUP_MEAL.cancelled}` : ""),
    diaryFill(COPY_GROUP_MEAL.codeLine, { code: plan.code }),
    "", COPY_GROUP_MEAL.menuTitle,
    dishes?.length
      ? dishes.join(COPY_GROUP_MEAL.dishesJoin ?? ", ")
      : COPY_GROUP_MEAL.menuNone,
    "", COPY_GROUP_MEAL.membersTitle];
  (plan.members ?? []).forEach((member) => {
    const state = member.coming === true ? GROUP_MEAL.coming
      : member.coming === false ? GROUP_MEAL.notComing
      : GROUP_MEAL.undecided;
    lines.push(diaryFill(COPY_GROUP_MEAL.memberLine,
      { username: member.username ?? "", state }));
  });
  if ((plan.notes ?? []).length) {
    lines.push("", COPY_GROUP_MEAL.notesTitle,
      ...plan.notes.map((note) =>
        diaryFill(COPY_GROUP_MEAL.noteLine,
          { username: note.username ?? "", body: note.body })));
  }
  return lines.join("\n");
}
function buildGroupMealSections(plans) {
  const key = (plan) => `${plan.date ?? ""} ${plan.meal ?? ""}`;
  const upcoming = (plans ?? [])
    .filter((plan) => plan.status === "upcoming")
    .sort((a, b) => key(a).localeCompare(key(b)));
  const past = (plans ?? [])
    .filter((plan) => plan.status !== "upcoming")
    .sort((a, b) => key(b).localeCompare(key(a)));
  return { upcoming, past };
}
function groupMealDishLines(menu, plan, favourites) {
  const dayIndex = (new Date(`${plan.date}T00:00:00`).getDay() + 6) % 7;
  return menuDishesFor(menu, dayIndex, plan.meal).map((dish) =>
    (favourites ?? []).some((item) =>
      dish.toLowerCase().includes(item.toLowerCase()))
      ? diaryFill(GROUP_MEAL.favouriteMark, { dish }) : dish);
}
function groupMealDateLabel(iso) {
  return iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(
    "en-IN", { weekday: "short", day: "numeric", month: "short",
      year: "numeric" }) : "";
}
async function groupMealAction(run, done) {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await run(supabase);
    if (error || data?.ok === false) throw error ?? new Error("no");
    groupMealState.status = done(data);
    groupMealState.loaded = false;
    await loadGroupMealPlans();
  } catch {
    groupMealState.status = done(null);
    renderGroupMealPlan();
  }
}
function renderGroupMealPlan() {
  const wrap = document.getElementById("messGroupMealPlan");
  if (!wrap) return;
  wrap.hidden = !groupMealEnabled
    || groupMealState.enabled === false || !groupMealState.signedIn;
  if (wrap.hidden) return;
  const current = {
    date: wrap.querySelector("[data-group-meal-date]")?.value,
    meal: wrap.querySelector("[data-group-meal-meal]")?.value,
    code: wrap.querySelector("[data-group-meal-code]")?.value,
  };
  if (current.date || current.meal || current.code) {
    groupMealState.form = { ...(groupMealState.form ?? {}),
      date: current.date || groupMealState.form?.date,
      meal: current.meal || groupMealState.form?.meal,
      code: current.code ?? "" };
  }
  const noteDrafts = {};
  wrap.querySelectorAll("[data-group-meal-note]").forEach((input) => {
    if (input.value) noteDrafts[input.dataset.groupMealNote] = input.value;
  });
  wrap.replaceChildren();
  const line = (text, cls = "mess-favourites-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; wrap.append(el);
    return el;
  };
  const button = (label, onClick, cls = "mess-favourites-remove") => {
    const el = document.createElement("button");
    el.type = "button"; el.className = cls; el.textContent = label;
    el.addEventListener("click", onClick); return el;
  };
  const title = document.createElement("h2");
  title.textContent = GROUP_MEAL.title ?? "";
  wrap.append(title);
  line(GROUP_MEAL.intro, "mess-favourites-note");
  if (!groupMealState.loaded && !groupMealState.failed) {
    line(GROUP_MEAL.loading, "mess-favourites-note"); return;
  }
  if (groupMealState.failed && !groupMealState.loaded) {
    line(GROUP_MEAL.failed, "mess-favourites-note"); return;
  }
  const meals = isValidMessMenuData(currentMenu)
    ? currentMenu.meals.map((meal) => meal.name)
    : (GROUP_MEAL.fallbackMeals ?? []);
  const form = groupMealState.form ?? {};
  const formDate = form.date || mealDiaryToday();
  const formMeal = meals.includes(form.meal) ? form.meal : meals[0];
  const controls = document.createElement("form");
  controls.className = "mess-favourites-form";
  controls.addEventListener("submit", (event) => event.preventDefault());
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.setAttribute("data-group-meal-date", "");
  dateInput.value = formDate;
  dateInput.setAttribute("aria-label", GROUP_MEAL.dateLabel ?? "");
  const mealSelect = document.createElement("select");
  mealSelect.setAttribute("data-group-meal-meal", "");
  mealSelect.setAttribute("aria-label", GROUP_MEAL.mealLabel ?? "");
  meals.forEach((meal) => {
    const option = document.createElement("option");
    option.value = meal; option.textContent = meal;
    option.selected = meal === formMeal;
    mealSelect.append(option);
  });
  controls.append(dateInput, mealSelect,
    button(GROUP_MEAL.create, () => void groupMealAction(
      (supabase) => supabase.rpc(RPCS.createMessGroupMealPlan,
        { p_date: dateInput.value || null,
          p_meal: mealSelect.value }),
      (data) => (data?.ok ? GROUP_MEAL.created
        : GROUP_MEAL.createFailed)), "mess-favourites-add"));
  wrap.append(controls);
  const joinRow = document.createElement("form");
  joinRow.className = "mess-favourites-form";
  joinRow.addEventListener("submit", (event) => event.preventDefault());
  const codeInput = document.createElement("input");
  codeInput.type = "text";
  codeInput.setAttribute("data-group-meal-code", "");
  codeInput.maxLength = GROUP_MEAL.codeLength ?? 6;
  codeInput.placeholder = GROUP_MEAL.joinPlaceholder ?? "";
  codeInput.autocomplete = "off";
  codeInput.value = form.code ?? "";
  joinRow.append(codeInput,
    button(GROUP_MEAL.join, () => void groupMealAction(
      (supabase) => supabase.rpc(RPCS.joinMessGroupMealPlan,
        { p_code: codeInput.value }),
      (data) => (!data?.ok ? GROUP_MEAL.joinFailed
        : data.already ? GROUP_MEAL.joinAlready
        : GROUP_MEAL.joined))));
  wrap.append(joinRow);
  const { upcoming, past } = buildGroupMealSections(groupMealState.plans);
  if (!upcoming.length && !past.length) {
    line(GROUP_MEAL.empty, "mess-favourites-note");
  }
  const renderPlan = (plan) => {
    line(diaryFill(GROUP_MEAL.planLine, { meal: plan.meal,
      date: groupMealDateLabel(plan.date) })
      + (plan.status === "cancelled"
        ? ` · ${GROUP_MEAL.cancelled}` : ""),
      "mess-favourites-today");
    line(diaryFill(GROUP_MEAL.codeLine, { code: plan.code }));
    const dishes = groupMealDishLines(currentMenu, plan,
      favouriteDishes);
    line(`${GROUP_MEAL.dishesTitle}: ${dishes.length
      ? dishes.join(GROUP_MEAL.dishesJoin ?? ", ")
      : GROUP_MEAL.dishesNone}`);
    if (groupMealCopyEnabled
        && groupMealState.copyEnabled !== false) {
      const copyRow = document.createElement("div");
      copyRow.className = "mess-favourites-form";
      copyRow.append(button(
        groupMealState.copyStatus[plan.id]
          || COPY_GROUP_MEAL.label, async () => {
          try {
            await navigator.clipboard.writeText(
              buildGroupMealCopyText(plan, dishes));
            groupMealState.copyStatus[plan.id] =
              COPY_GROUP_MEAL.copiedLabel;
            // Member-checked count only (never text);
            // fire-and-forget on a real copy.
            void import("./supabase.js").then(({ supabase }) =>
              supabase.rpc(RPCS.recordMessGroupMealCopy,
                { p_plan: plan.id })).catch(() => {});
          } catch {
            groupMealState.copyStatus[plan.id] =
              COPY_GROUP_MEAL.failedLabel;
          }
          renderGroupMealPlan();
          setTimeout(() => {
            delete groupMealState.copyStatus[plan.id];
            renderGroupMealPlan();
          }, COPY_GROUP_MEAL.feedbackMs);
        }));
      wrap.append(copyRow);
    }
    line(GROUP_MEAL.membersTitle, "mess-favourites-today");
    (plan.members ?? []).forEach((member) => {
      const tags = [member.isMe ? GROUP_MEAL.you : "",
        member.isCreator ? GROUP_MEAL.creator : ""]
        .filter(Boolean).join(", ");
      const state = member.coming === true ? GROUP_MEAL.coming
        : member.coming === false ? GROUP_MEAL.notComing
        : GROUP_MEAL.undecided;
      line(diaryFill(GROUP_MEAL.memberLine,
        { username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
          state }));
    });
    if (plan.status === "upcoming") {
      const marks = document.createElement("div");
      marks.className = "mess-favourites-form";
      const mark = (label, coming) => {
        const el = button(label, () => void groupMealAction(
          (supabase) => supabase.rpc(RPCS.setMessGroupMealComing,
            { p_plan: plan.id, p_coming: coming }),
          (data) => (data?.ok ? "" : GROUP_MEAL.markFailed)));
        el.setAttribute("aria-pressed",
          String(plan.myComing === coming));
        return el;
      };
      marks.append(mark(GROUP_MEAL.markComing, true),
        mark(GROUP_MEAL.markNotComing, false));
      if (plan.myComing !== null && plan.myComing !== undefined) {
        marks.append(mark(GROUP_MEAL.clearMark, null));
      }
      wrap.append(marks);
    }
    line(GROUP_MEAL.notesTitle, "mess-favourites-today");
    if (!(plan.notes ?? []).length) {
      line(GROUP_MEAL.notesEmpty, "mess-favourites-note");
    }
    (plan.notes ?? []).forEach((note) => {
      const row = document.createElement("p");
      row.className = "mess-favourites-line";
      const text = document.createElement("span");
      text.textContent = diaryFill(GROUP_MEAL.noteLine,
        { username: note.username ?? "", body: note.body });
      row.append(text);
      if (note.isMe) {
        row.append(button(GROUP_MEAL.deleteNote,
          () => void groupMealAction(
            (supabase) => supabase.rpc(
              RPCS.deleteMessGroupMealNote, { p_note: note.id }),
            (data) => (data?.ok ? "" : GROUP_MEAL.noteFailed))));
      }
      wrap.append(row);
    });
    if (plan.status === "upcoming") {
      const noteRow = document.createElement("form");
      noteRow.className = "mess-favourites-form";
      noteRow.addEventListener("submit",
        (event) => event.preventDefault());
      const noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.setAttribute("data-group-meal-note", plan.id);
      noteInput.maxLength = GROUP_MEAL.noteMax ?? 300;
      noteInput.placeholder = GROUP_MEAL.notePlaceholder ?? "";
      noteInput.autocomplete = "off";
      noteInput.value = noteDrafts[plan.id] ?? "";
      noteRow.append(noteInput,
        button(GROUP_MEAL.addNote, () => void groupMealAction(
          (supabase) => supabase.rpc(RPCS.addMessGroupMealNote,
            { p_plan: plan.id, p_body: noteInput.value }),
          (data) => (data?.ok ? "" : GROUP_MEAL.noteFailed))));
      wrap.append(noteRow);
    }
    if (plan.status !== "cancelled") {
      const actions = document.createElement("div");
      actions.className = "mess-favourites-form";
      actions.append(button(plan.isCreator
        ? GROUP_MEAL.cancel : GROUP_MEAL.leave, () => {
        if (!window.confirm(plan.isCreator
          ? GROUP_MEAL.cancelConfirm : GROUP_MEAL.leaveConfirm)) return;
        void groupMealAction(
          (supabase) => supabase.rpc(RPCS.leaveMessGroupMealPlan,
            { p_plan: plan.id }),
          (data) => (!data?.ok ? GROUP_MEAL.leaveFailed
            : data.cancelled ? GROUP_MEAL.cancelledDone
            : GROUP_MEAL.left));
      }));
      wrap.append(actions);
    }
  };
  if (upcoming.length) {
    line(GROUP_MEAL.upcomingTitle, "mess-favourites-today");
    upcoming.forEach(renderPlan);
  }
  if (past.length) {
    line(GROUP_MEAL.pastTitle, "mess-favourites-today");
    past.forEach(renderPlan);
  }
  if (groupMealState.status) {
    line(groupMealState.status, "mess-favourites-note");
  }
}
async function loadGroupMealPlans() {
  if (groupMealState.loading) return;
  if (groupMealState.loaded) { renderGroupMealPlan(); return; }
  groupMealState.loading = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data: session } = await supabase.auth.getSession();
    if (!session?.session?.user) {
      groupMealState.signedIn = false;
      groupMealState.loading = false;
      renderGroupMealPlan(); return;
    }
    groupMealState.signedIn = true;
    renderGroupMealPlan();
    const countView = !groupMealState.counted;
    const { data, error } = await supabase.rpc(
      RPCS.myMessGroupMealPlans, { p_count_view: countView });
    if (error) throw error;
    if (countView) groupMealState.counted = true;
    groupMealState.enabled = data?.enabled !== false;
    groupMealState.copyEnabled = data?.copyEnabled !== false;
    groupMealState.plans = Array.isArray(data?.plans)
      ? data.plans : [];
    groupMealState.loaded = true; groupMealState.failed = false;
  } catch { groupMealState.failed = true; }
  groupMealState.loading = false;
  renderGroupMealPlan();
}

shareButton?.addEventListener("click", async () => {
  if (!shareEnabled || !isValidMessMenuData(currentMenu)) return;
  const now = new Date();
  const dayIndex = (now.getDay() + 6) % 7;
  const dayName = MESS_DAYS[dayIndex];
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric",
  }).format(now);
  const url = `${window.location.origin}${SHARE.path}`;
  const text = buildMessShareText(currentMenu, dayIndex, dayName, dateLabel, url);
  const showFeedback = (label) => {
    shareButton.textContent = label;
    setTimeout(syncShareButton, SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordMessMenuShare))
      .catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({ title: SHARE.title.replace("{day}", dayName), text });
      showFeedback(SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(text);
      showFeedback(SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(SHARE.failedLabel);
  }
});

function applySavedMenu(menu) {
  currentMenu = menu;
  renderMessMenuTable(table, menu);
  renderWeekSearch();
  renderFavourites();
  renderMealDiary();
  renderGroupMealPlan();
  hasSavedMenu = true;
  document.dispatchEvent(new Event("mess-menu-updated"));
}

function showLoadError(message, error) {
  console.error(message, error);
  if (status) status.textContent = hasSavedMenu
    ? "Showing the last saved menu; live updates could not be loaded."
    : "Showing the built-in menu because saved mess settings could not be loaded.";
}

function restoreCachedMenu() {
  if (!table) return;
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!isValidMessMenuData(saved)) return;
    applySavedMenu(saved);
  } catch (error) {
    console.warn("Saved offline mess menu could not be restored.", error);
  }
}

async function loadSavedMessMenu() {
  if (!table) return;
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.messMenuData)
    .maybeSingle();
  if (error) {
    showLoadError("Saved mess menu could not be loaded.", error);
    return;
  }
  if (!data) {
    if (status) status.textContent = hasSavedMenu
      ? "Showing the last saved menu; live updates are not initialized."
      : "Run the mess menu migration to enable saved menu updates.";
    return;
  }
  if (!data.value) return;
  try {
    const menu = JSON.parse(data.value);
    if (!isValidMessMenuData(menu)) throw new Error("Saved mess menu has an invalid format.");
    applySavedMenu(menu);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(menu));
    } catch (error) {
      console.warn("Live mess menu could not be saved for offline viewing.", error);
    }
  } catch (error) {
    showLoadError("Saved mess menu could not be applied.", error);
  }
}

// The table in mess-menu.html is an empty shell now; render the built-in
// menu first, then let cached/Supabase data replace it. service-tables.js
// builds the today/next-meal views from the table, so it loads after the
// first render and re-renders on "mess-menu-updated".
if (table) renderMessMenuTable(table, DEFAULT_MESS_MENU);
restoreCachedMenu();
syncShareButton();
syncWeekSearch();
syncCopyDay();
syncCopyWeek();
void loadShareSetting();
void loadFavourites();
void loadMealPlan();
void loadMealDiary();
void loadGroupMealPlans();
import("./service-tables.js?v=20261226-grouptripsearchgroupplanstatus725");
loadSavedMessMenu().catch((error) => showLoadError("Saved mess menu request failed.", error));
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadSavedMessMenu();
  await rebuildServiceViews();
});
