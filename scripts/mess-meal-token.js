// Mess meal token queue (v608 BIG): book one token
// for a central meal, date and central time slot, one
// active token per person per meal and date, queue
// position by booking time, capacity per slot from
// Admin config enforced server-side, a full slot
// waitlists and promotes automatically on cancel,
// served or no-show. Cancel your own, mark served
// your own or as staff/admin, staff mark no-show.
// Lists Today, My token and Upcoming; tokens left is
// functional only, token details owner/staff only
// (RLS + RPCs), plain text via textContent, no
// alerts, reminders, ratings, money or public counts.
// Copy/limits central in MESS_MENU.mealToken.
// Signed-out hides the panel (no sign-in prompt).
import { RPCS, TABLES, CHANNELS, MESS_MENU,
  SITE_SETTING_KEYS }
  from "./config.js";
import { supabase } from "./supabase.js";

const MT = MESS_MENU.mealToken ?? {};
const panel = document.querySelector("#messMealToken");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): list
  // membership, slots for a meal, tokens left, and
  // whether a date is bookable from today.
  function mealTokenInList(token, list, today) {
    if (!token || !today) return false;
    if (list === "today") return token.date === today;
    if (list === "mine") return Boolean(token.mine);
    if (list === "upcoming") return token.date > today;
    return false;
  }
  function mealTokenSlotsForMeal(slots, meal) {
    return (slots ?? []).filter((slot) => slot?.meal === meal);
  }
  function mealTokenTokensLeft(slot, availability,
      meal, date) {
    const row = (availability ?? []).find((entry) =>
      entry?.meal === meal && entry?.date === date
      && entry?.slotKey === slot?.key);
    const booked = Number(row?.bookedTokens) || 0;
    return Math.max(0, (Number(slot?.capacity) || 0) - booked);
  }
  // Meal filter (v609 SMALL): plain All plus the
  // central meals, composing with the lists.
  function mealTokenMatchesMealFilter(token, filter) {
    if (!filter || filter === "all") return true;
    return token?.meal === filter;
  }
  function mealTokenDateValid(date, today, maxDaysAhead) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")
        || !/^\d{4}-\d{2}-\d{2}$/.test(today ?? "")) {
      return false;
    }
    const day = Date.parse(`${date}T00:00:00Z`);
    const start = Date.parse(`${today}T00:00:00Z`);
    if (!Number.isFinite(day) || !Number.isFinite(start)) {
      return false;
    }
    const diff = Math.round((day - start) / 86400000);
    return diff >= 0 && diff <= (Number(maxDaysAhead) || 0);
  }
  const mealLabel = (meal) => (MT.meals ?? [])
    .find(([key]) => key === meal)?.[1] ?? meal ?? "";
  const istToday = () => new Intl.DateTimeFormat("en-CA", {
    timeZone: MT.timeZone ?? "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());

  panel.innerHTML = `
    <h2 data-mt-title></h2>
    <p class="mess-favourites-note" data-mt-hint></p>
    <p class="mess-favourites-today" data-mt-book-title></p>
    <form class="mess-favourites-form" data-mt-book>
      <label><span data-mt-meal-label></span>
        <select data-mt-meal></select></label>
      <label><span data-mt-date-label></span>
        <input data-mt-date type="date" required></label>
      <label><span data-mt-slot-label></span>
        <select data-mt-slot></select></label>
      <button class="mess-favourites-add" type="submit"
        data-mt-book-btn></button>
    </form>
    <div data-mt-availability></div>
    <p class="mess-favourites-note" data-mt-message
      role="status"></p>
    <div class="mess-favourites-form" data-mt-tabs
      role="tablist"></div>
    <div class="mess-favourites-form" data-mt-meal-filter
      role="group" hidden></div>
    <div data-mt-list></div>`;
  const el = (name) => panel.querySelector(`[data-mt-${name}]`);
  el("title").textContent = MT.title ?? "";
  el("hint").textContent = MT.hint ?? "";
  el("book-title").textContent = MT.bookTitle ?? "";
  el("meal-label").textContent = MT.mealLabel ?? "";
  el("date-label").textContent = MT.dateLabel ?? "";
  el("slot-label").textContent = MT.slotLabel ?? "";
  el("book-btn").textContent = MT.bookLabel ?? "";
  el("meal").setAttribute("aria-label", MT.mealLabel ?? "");
  el("date").setAttribute("aria-label", MT.dateLabel ?? "");
  el("slot").setAttribute("aria-label", MT.slotLabel ?? "");
  for (const [value, label] of MT.meals ?? []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    el("meal").append(option);
  }
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  const availabilityBox = el("availability");
  message.textContent = MT.loading ?? "";

  let tokens = [];
  let slots = MT.slots ?? [];
  let availability = [];
  let enabled = true;
  let isStaff = false;
  let loaded = false;
  let failed = false;
  let counted = false;
  let activeList = "today";
  let mealFilter = "all";
  let mealFilterEnabled = true;
  let today = istToday();
  let signature = "";
  const busy = new Set();
  const pick = { meal: (MT.meals ?? [])[0]?.[0] ?? "",
    date: today, slotKey: "" };

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "mess-favourites-remove",
      label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function act(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return null;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? MT.actionFailed ?? "";
      render();
      return null;
    }
    if (doneText) message.textContent = doneText;
    signature = "";
    await load();
    return data;
  }

  function renderBookForm() {
    el("book").hidden = !enabled;
    el("book-title").hidden = !enabled;
    availabilityBox.hidden = !enabled;
    if (!enabled) return;
    if (!(MT.meals ?? []).some(([key]) => key === pick.meal)) {
      pick.meal = (MT.meals ?? [])[0]?.[0] ?? "";
    }
    if (!mealTokenDateValid(pick.date, today,
        MT.maxDaysAhead)) {
      pick.date = today;
    }
    el("meal").value = pick.meal;
    el("date").value = pick.date;
    el("date").min = today;
    const maxDate = new Date(
      Date.parse(`${today}T00:00:00Z`)
      + (Number(MT.maxDaysAhead) || 0) * 86400000);
    el("date").max = maxDate.toISOString().slice(0, 10);
    const mealSlots = mealTokenSlotsForMeal(slots, pick.meal);
    if (!mealSlots.some((slot) => slot.key === pick.slotKey)) {
      pick.slotKey = mealSlots[0]?.key ?? "";
    }
    el("slot").replaceChildren();
    for (const slot of mealSlots) {
      const left = mealTokenTokensLeft(slot, availability,
        pick.meal, pick.date);
      const option = document.createElement("option");
      option.value = slot.key;
      option.textContent = left > 0
        ? fill(MT.slotOption,
          { label: slot.label, tokensLeft: left })
        : fill(MT.slotFullOption, { label: slot.label });
      option.selected = slot.key === pick.slotKey;
      el("slot").append(option);
    }
    el("book-btn").disabled = busy.has("book")
      || !pick.slotKey;
    availabilityBox.replaceChildren();
    availabilityBox.append(text("p", "mess-favourites-today",
      fill(MT.availabilityTitle, {
        meal: mealLabel(pick.meal), date: pick.date,
      })));
    if (!mealSlots.length) {
      availabilityBox.append(text("p",
        "mess-favourites-note", MT.availabilityNone ?? ""));
    }
    for (const slot of mealSlots) {
      const left = mealTokenTokensLeft(slot, availability,
        pick.meal, pick.date);
      availabilityBox.append(text("p", "mess-favourites-note",
        left > 0
          ? fill(MT.availabilityLine,
            { slot: slot.label, tokensLeft: left })
          : fill(MT.availabilityFull, { slot: slot.label })));
    }
  }

  function renderToken(token) {
    const box = document.createElement("div");
    box.append(text("p", "mess-favourites-today",
      fill(MT.tokenLine, {
        meal: mealLabel(token.meal), date: token.date,
        slot: token.slotLabel ?? "",
        status: MT.statusLabels?.[token.status]
          ?? token.status ?? "",
      })));
    if (isStaff && !token.mine && token.username) {
      box.append(text("p", "mess-favourites-note",
        fill(MT.ownerLine, { username: token.username })));
    }
    if (token.position != null
        && ["booked", "waitlisted"].includes(token.status)) {
      box.append(text("p", "mess-favourites-note",
        fill(MT.positionLine, { position: token.position })));
    }
    const actions = text("p", "mess-favourites-line", "");
    if (token.mine
        && ["booked", "waitlisted"].includes(token.status)) {
      actions.append(actionButton(MT.cancelLabel,
        () => void act(`cancel:${token.id}`,
          RPCS.actMessMealToken,
          { p_token_id: token.id, p_action: "cancel" },
          MT.cancelled, MT.actionFailed),
        busy.has(`cancel:${token.id}`)));
    }
    if (token.status === "booked" && token.date === today
        && (token.mine || isStaff)) {
      actions.append(actionButton(MT.servedLabel,
        () => void act(`served:${token.id}`,
          RPCS.actMessMealToken,
          { p_token_id: token.id, p_action: "served" },
          MT.served, MT.actionFailed),
        busy.has(`served:${token.id}`)));
    }
    if (isStaff && token.status === "booked"
        && token.date === today) {
      actions.append(actionButton(MT.noShowLabel,
        () => void act(`no-show:${token.id}`,
          RPCS.actMessMealToken,
          { p_token_id: token.id, p_action: "no_show" },
          MT.noShow, MT.actionFailed),
        busy.has(`no-show:${token.id}`)));
    }
    if (actions.childNodes.length) box.append(actions);
    return box;
  }

  function render() {
    renderBookForm();
    tabs.replaceChildren();
    for (const [id, label] of MT.lists ?? []) {
      const tab = text("button",
        id === activeList
          ? "mess-favourites-add" : "mess-favourites-remove",
        label);
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      tab.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(tab);
    }
    const filterRow = el("meal-filter");
    if (filterRow) {
      const MF = MT.mealFilter ?? {};
      filterRow.hidden = !mealFilterEnabled;
      filterRow.setAttribute("aria-label", MF.label ?? "");
      filterRow.replaceChildren();
      if (mealFilterEnabled) {
        const label = text("span",
          "mess-favourites-note", MF.label ?? "");
        filterRow.append(label);
        for (const [value, mealName] of
            [["all", MF.allLabel ?? "All"],
             ...(MT.meals ?? [])]) {
          const button = text("button",
            value === mealFilter
              ? "mess-favourites-add"
              : "mess-favourites-remove",
            value === mealFilter
              ? `${mealName} \u2713` : mealName);
          button.type = "button";
          button.setAttribute("aria-pressed",
            String(value === mealFilter));
          button.addEventListener("click", () => {
            if (mealFilter === value) return;
            mealFilter = value;
            render();
            // Count only; never which meal was picked.
            if (RPCS.recordMessMealTokenMealFilter) {
              void supabase.rpc(
                RPCS.recordMessMealTokenMealFilter)
                .then(() => {}, () => {});
            }
          });
          filterRow.append(button);
        }
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "mess-favourites-note",
        MT.loading ?? ""));
      return;
    }
    if (failed && !tokens.length) {
      list.append(text("p", "mess-favourites-note",
        MT.failed ?? ""));
      return;
    }
    if (!enabled) {
      list.append(text("p", "mess-favourites-note",
        MT.featureOff ?? ""));
    }
    const rows = tokens.filter((token) =>
      mealTokenInList(token, activeList, today)
      && mealTokenMatchesMealFilter(token,
        mealFilterEnabled ? mealFilter : "all"));
    if (!rows.length) {
      list.append(text("p", "mess-favourites-note",
        mealFilterEnabled && mealFilter !== "all"
          ? (MT.mealFilter?.empty ?? "")
          : (MT.empty?.[activeList] ?? "")));
      return;
    }
    for (const token of rows) list.append(renderToken(token));
  }

  el("meal").addEventListener("change", () => {
    pick.meal = el("meal").value;
    pick.slotKey = "";
    render();
  });
  el("date").addEventListener("change", () => {
    pick.date = el("date").value;
    render();
  });
  el("slot").addEventListener("change", () => {
    pick.slotKey = el("slot").value;
  });
  el("book").addEventListener("submit", async (event) => {
    event.preventDefault();
    pick.meal = el("meal").value;
    pick.date = el("date").value;
    pick.slotKey = el("slot").value;
    if (!pick.slotKey
        || !mealTokenDateValid(pick.date, today,
          MT.maxDaysAhead)) {
      message.textContent = MT.bookFailed ?? "";
      return;
    }
    const button = el("book-btn");
    button.disabled = true;
    button.textContent = MT.bookingLabel ?? "";
    const result = await act("book",
      RPCS.bookMessMealToken, {
        p_meal: pick.meal, p_date: pick.date,
        p_slot_key: pick.slotKey,
      }, null, MT.bookFailed);
    button.disabled = false;
    button.textContent = MT.bookLabel ?? "";
    if (result) {
      message.textContent = result.status === "waitlisted"
        ? (MT.waitlisted ?? "") : (MT.booked ?? "");
      activeList = pick.date === today ? "today" : "upcoming";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myMessMealTokens, { p_count_view: !counted });
      if (error) throw error;
      counted = true;
      try {
        const { data: filterSetting } = await supabase
          .from(TABLES.siteSettings).select("value")
          .eq("key",
            SITE_SETTING_KEYS.messMealTokenMealFilterEnabled)
          .maybeSingle();
        if (filterSetting) {
          mealFilterEnabled =
            filterSetting.value !== "false";
          if (!mealFilterEnabled) mealFilter = "all";
        }
      } catch { /* keep fallback */ }
      enabled = result?.enabled !== false;
      isStaff = result?.isStaff === true;
      today = result?.today ?? istToday();
      panel.hidden = false;
      loaded = true;
      failed = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      tokens = Array.isArray(result?.tokens)
        ? result.tokens : [];
      slots = Array.isArray(result?.slots) && result.slots.length
        ? result.slots : (MT.slots ?? []);
      availability = Array.isArray(result?.availability)
        ? result.availability : [];
      if (message.textContent === (MT.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Meal tokens could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }
  render();
  void (async () => {
    await load();
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.messMealTokenLive
        || "mess-meal-token-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messMealTokens },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(MT.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
