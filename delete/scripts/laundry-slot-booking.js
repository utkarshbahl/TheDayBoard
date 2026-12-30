// Laundry slot booking queue (v588 BIG): signed-in
// Laundry panel, distinct from the token board and
// staff desk. Book one wash slot (date + central time
// slot + load type), one active booking per person,
// queue order per slot by booking time, central
// capacity enforced server-side with a waitlist that
// auto-promotes when a place frees. Own booking and
// slots-left are functional counts only; @usernames
// show only to laundry staff/admin (server decides).
// No alerts, reminders, ratings or public counts.
// Copy/slots/capacity central in LAUNDRY.slotBooking.
// Signed-out hides the panel (no sign-in prompt).
import { RPCS, TABLES, CHANNELS, LAUNDRY }
  from "./config.js";
import { supabase } from "./supabase.js";

const SB = LAUNDRY.slotBooking ?? {};
const DF = SB.dateFilter ?? {};
const panel = document.querySelector("#laundrySlotBooking");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value ?? "")),
    text ?? "");
  // Pure helpers (unit-tested by extraction): capacity,
  // waitlist status, past slots, list membership.
  function laundrySlotLeft(capacity, booked) {
    return Math.max(0, (Number(capacity) || 0)
      - (Number(booked) || 0));
  }
  function laundrySlotStatusFor(capacity, booked) {
    return laundrySlotLeft(capacity, booked) > 0
      ? "booked" : "waitlisted";
  }
  function laundrySlotPast(date, startHour, today, nowHour) {
    if (!date || !today) return false;
    if (date < today) return true;
    return date === today
      && Number(startHour) <= Number(nowHour);
  }
  function laundrySlotInList(booking, list, today) {
    if (!booking) return false;
    if (list === "mine") return Boolean(booking.mine);
    if (list === "today") return booking.date === today;
    if (list === "upcoming") return booking.date > today;
    return false;
  }
  // Date filter (LAUNDRY.slotBooking.dateFilter): plain
  // All/Today/Tomorrow/This week over campus-time dates,
  // composing with the Today/My booking/Upcoming lists.
  // Pure helpers (unit-tested by extraction).
  function laundrySlotIstDate(now, timeZone) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone ?? "Asia/Kolkata",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now ?? new Date());
  }
  function laundrySlotDateMatches(date, filter, today,
      weekDays) {
    if (!filter || filter === "all") return true;
    if (!date || !today) return false;
    const base = new Date(`${today}T00:00:00Z`);
    if (Number.isNaN(base.getTime())) return true;
    const iso = (offset) => new Date(base.getTime()
      + offset * 86400000).toISOString().slice(0, 10);
    if (filter === "today") return date === iso(0);
    if (filter === "tomorrow") return date === iso(1);
    if (filter === "week") {
      return date >= iso(0)
        && date < iso(Math.max(1, weekDays ?? 7));
    }
    return true;
  }
  const slotById = (id) => (SB.slots ?? [])
    .find((slot) => slot.id === id) ?? {};
  const dateText = (date) => {
    if (date === state.today) return SB.todayLabel ?? date;
    const next = new Date(`${state.today}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    if (date === next.toISOString().slice(0, 10)) {
      return SB.tomorrowLabel ?? date;
    }
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime())
      ? parsed.toLocaleDateString(undefined,
        { weekday: "short", day: "numeric", month: "short",
          timeZone: "UTC" }) : date;
  };
  const istHour = () => Number(new Intl.DateTimeFormat("en-GB",
    { hour: "numeric", hourCycle: "h23",
      timeZone: "Asia/Kolkata" }).format(new Date()));

  panel.innerHTML = `
    <h2 data-sb-title></h2>
    <p class="mess-favourites-note" data-sb-hint></p>
    <form class="mess-favourites-form" data-sb-book>
      <label><span data-sb-date-label></span>
        <input data-sb-date type="date" required></label>
      <label><span data-sb-slot-label></span>
        <select data-sb-slot required></select></label>
      <label><span data-sb-load-label></span>
        <select data-sb-load required></select></label>
      <button class="mess-favourites-add" type="submit"
        data-sb-book-btn></button>
    </form>
    <p class="mess-favourites-note" data-sb-message
      role="status"></p>
    <div data-sb-mine></div>
    <div class="mess-favourites-form" data-sb-tabs
      role="tablist"></div>
    <div class="mess-favourites-form" data-sb-date-filter
      role="group"></div>
    <div data-sb-list></div>`;
  const el = (name) => panel.querySelector(`[data-sb-${name}]`);
  el("title").textContent = SB.title ?? "";
  el("hint").textContent = SB.hint ?? "";
  el("date-label").textContent = SB.dateLabel ?? "";
  el("slot-label").textContent = SB.slotLabel ?? "";
  el("load-label").textContent = SB.loadLabel ?? "";
  el("book-btn").textContent = SB.bookLabel ?? "";
  for (const load of SB.loadTypes ?? []) {
    const option = document.createElement("option");
    option.value = load;
    option.textContent = load;
    el("load").append(option);
  }
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  const mineBox = el("mine");
  message.textContent = SB.loading ?? "";

  const state = { enabled: true, isStaff: false, today: "",
    myBooking: null, queue: [], availability: [],
    dateFilterEnabled: true };
  let dateFilter = "all";
  let loaded = false;
  let failed = false;
  let counted = false;
  let activeList = "today";
  let signature = "";
  const busy = new Set();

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
  async function act(key, args, doneText, failText) {
    if (busy.has(key)) return null;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(
      RPCS.manageLaundrySlotBooking, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? SB.actionFailed ?? "";
      render();
      return null;
    }
    if (doneText) message.textContent = doneText;
    signature = "";
    await load();
    return data;
  }
  const availabilityFor = (date, slotId) =>
    state.availability.find((row) =>
      row.date === date && row.slotId === slotId)
    ?? { booked: 0, waitlisted: 0 };

  function renderSlotOptions() {
    const select = el("slot");
    const chosen = select.value;
    const date = el("date").value || state.today;
    select.replaceChildren();
    for (const slot of SB.slots ?? []) {
      const row = availabilityFor(date, slot.id);
      const left = laundrySlotLeft(SB.capacity, row.booked);
      const past = laundrySlotPast(date, slot.startHour,
        state.today, istHour());
      const option = document.createElement("option");
      option.value = slot.id;
      option.disabled = past;
      option.textContent = fill(past ? SB.slotOptionPast
        : left > 0 ? SB.slotOption : SB.slotOptionFull,
        { label: slot.label, left });
      select.append(option);
    }
    const keep = [...select.options]
      .find((option) => option.value === chosen
        && !option.disabled);
    select.value = keep ? chosen
      : ([...select.options].find((option) => !option.disabled)
        ?.value ?? "");
  }

  function bookingLine(booking, staff) {
    const values = {
      username: booking.username ?? "",
      date: dateText(booking.date),
      slot: slotById(booking.slotId).label ?? booking.slotId,
      load: booking.loadType ?? "",
      status: SB.statusLabels?.[booking.status]
        ?? booking.status,
    };
    const row = text("p", "mess-favourites-line", "");
    row.append(text("span", "",
      fill(staff ? SB.staffLine : SB.myLine, values)));
    const key = `act:${booking.id}`;
    if (booking.mine
        && ["booked", "waitlisted"].includes(booking.status)) {
      row.append(actionButton(SB.cancelLabel,
        () => void act(key, { p_booking_id: booking.id,
          p_action: "cancel" }, SB.cancelledDone,
          SB.actionFailed), busy.has(key)));
    }
    if (booking.mine && state.enabled
        && booking.status === "booked"
        && booking.date === state.today) {
      row.append(actionButton(SB.startLabel,
        () => void act(key, { p_booking_id: booking.id,
          p_action: "start" }, SB.startedDone,
          SB.actionFailed), busy.has(key)));
    }
    if (booking.mine && state.enabled
        && booking.status === "started") {
      row.append(actionButton(SB.doneLabel,
        () => void act(key, { p_booking_id: booking.id,
          p_action: "done" }, SB.doneDone,
          SB.actionFailed), busy.has(key)));
    }
    if (staff && state.isStaff && state.enabled
        && ["booked", "started"].includes(booking.status)) {
      row.append(actionButton(SB.noShowLabel,
        () => void act(key, { p_booking_id: booking.id,
          p_action: "no_show" }, SB.noShowDone,
          SB.actionFailed), busy.has(key)));
      row.append(actionButton(SB.completeLabel,
        () => void act(key, { p_booking_id: booking.id,
          p_action: "complete" }, SB.completeDone,
          SB.actionFailed), busy.has(key)));
    }
    return row;
  }

  function renderMine() {
    mineBox.replaceChildren();
    if (!loaded || failed) return;
    if (!state.enabled) {
      mineBox.append(text("p", "mess-favourites-note",
        SB.featureOff ?? ""));
    }
    const booking = state.myBooking;
    if (!booking) return;
    mineBox.append(text("p", "mess-favourites-today",
      SB.myBookingTitle ?? ""));
    mineBox.append(bookingLine(booking, false));
    if (booking.status === "waitlisted"
        && booking.position) {
      mineBox.append(text("p", "mess-favourites-note",
        fill(SB.waitlistLine,
          { position: booking.position })));
    } else if (booking.position) {
      mineBox.append(text("p", "mess-favourites-note",
        fill(SB.queueLine, { position: booking.position })));
    }
  }

  function availabilityRows(dates) {
    const rows = [];
    for (const date of dates) {
      for (const slot of SB.slots ?? []) {
        if (laundrySlotPast(date, slot.startHour,
            state.today, istHour())) continue;
        const row = availabilityFor(date, slot.id);
        const left = laundrySlotLeft(SB.capacity, row.booked);
        rows.push(text("p", "mess-favourites-line",
          fill(left > 0 ? SB.availabilityLine
            : SB.availabilityFullLine, {
            date: dateText(date), slot: slot.label,
            left, capacity: SB.capacity ?? 0,
          })));
      }
    }
    return rows;
  }

  function render() {
    el("book").hidden = !state.enabled || !loaded;
    if (state.today && !el("date").value) {
      el("date").value = state.today;
    }
    if (state.today) {
      el("date").min = state.today;
      const max = new Date(`${state.today}T00:00:00Z`);
      max.setUTCDate(max.getUTCDate()
        + Math.max(0, (Number(SB.maxDaysAhead) || 7) - 1));
      el("date").max = max.toISOString().slice(0, 10);
    }
    renderSlotOptions();
    renderMine();
    tabs.replaceChildren();
    for (const [id, label] of SB.lists ?? []) {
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
    const filterRow = el("date-filter");
    filterRow.replaceChildren();
    filterRow.hidden = !state.dateFilterEnabled || !loaded;
    if (state.dateFilterEnabled && loaded) {
      filterRow.setAttribute("aria-label", DF.label ?? "");
      filterRow.append(text("span",
        "mess-favourites-note", DF.label ?? ""));
      for (const [value, label] of DF.options ?? []) {
        const option = text("button",
          value === dateFilter
            ? "mess-favourites-add" : "mess-favourites-remove",
          label);
        option.type = "button";
        option.setAttribute("aria-pressed",
          String(value === dateFilter));
        option.addEventListener("click", () => {
          if (dateFilter === value) return;
          dateFilter = value;
          void supabase.rpc(
            RPCS.recordLaundrySlotDateFilter)
            .then(() => {}, () => {});
          render();
        });
        filterRow.append(option);
      }
    }
    const dateMatches = (date) =>
      !state.dateFilterEnabled
      || laundrySlotDateMatches(date, dateFilter,
        state.today || laundrySlotIstDate(null,
          DF.timeZone), DF.weekDays);
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "mess-favourites-note",
        SB.loading ?? ""));
      return;
    }
    if (failed && !state.today) {
      list.append(text("p", "mess-favourites-note",
        SB.failed ?? ""));
      return;
    }
    if (activeList === "mine") {
      if (!state.myBooking
          || !dateMatches(state.myBooking.date)) {
        list.append(text("p", "mess-favourites-note",
          state.myBooking && dateFilter !== "all"
            ? DF.empty ?? "" : SB.empty?.mine ?? ""));
      } else {
        list.append(bookingLine(state.myBooking, false));
      }
      return;
    }
    const dates = [...new Set(state.availability
      .map((row) => row.date))]
      .filter((date) => (activeList === "today"
        ? date === state.today : date > state.today)
        && dateMatches(date))
      .sort();
    const rows = availabilityRows(dates);
    if (!rows.length) {
      list.append(text("p", "mess-favourites-note",
        dateFilter !== "all" && state.dateFilterEnabled
          ? DF.empty ?? "" : SB.empty?.[activeList] ?? ""));
    }
    for (const row of rows) list.append(row);
    if (state.isStaff) {
      list.append(text("p", "mess-favourites-today",
        SB.staffTitle ?? ""));
      const queue = state.queue.filter((booking) =>
        laundrySlotInList(booking, activeList, state.today)
        && dateMatches(booking.date));
      if (!queue.length) {
        list.append(text("p", "mess-favourites-note",
          SB.staffEmpty ?? ""));
      }
      for (const booking of queue) {
        list.append(bookingLine(booking, true));
      }
    }
  }

  el("date").addEventListener("change", () => render());
  el("book").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = el("book-btn");
    button.disabled = true;
    button.textContent = SB.bookingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.bookLaundrySlot, {
        p_date: el("date").value,
        p_slot: el("slot").value,
        p_load: el("load").value,
      });
    button.disabled = false;
    button.textContent = SB.bookLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = SB.bookFailed ?? "";
      return;
    }
    message.textContent = data?.status === "waitlisted"
      ? (SB.waitlisted ?? "") : (SB.booked ?? "");
    activeList = "mine";
    signature = "";
    await load();
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myLaundrySlotBookings, { p_count_view: !counted });
      if (error) throw error;
      counted = true;
      panel.hidden = false;
      loaded = true;
      failed = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      state.enabled = result?.enabled !== false;
      state.dateFilterEnabled =
        result?.dateFilterEnabled !== false;
      state.isStaff = Boolean(result?.isStaff);
      state.today = result?.today ?? "";
      state.myBooking = result?.myBooking ?? null;
      state.queue = Array.isArray(result?.queue)
        ? result.queue : [];
      state.availability = Array.isArray(result?.availability)
        ? result.availability : [];
      if (message.textContent === (SB.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Wash slots could not load.", error);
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
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.laundrySlotLive
        || "laundry-slot-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.laundrySlotBookings },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SB.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
