// Academics study room slot booking (v606 BIG):
// signed-in panel to book a bookable study space from
// Admin config for a date and central time slot, with
// group size within capacity, purpose, subject and
// members invited by @username. Capacity and the
// waitlist are enforced server-side; details and
// @usernames show only to organiser and members, other
// signed-in people see seats left only. Copy, rooms
// fallback, slots and limits central in
// ACADEMICS.studyRoomSlots. Signed-out hides the tab
// (no sign-in prompt, no public counts); text is
// rendered with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SR = ACADEMICS.studyRoomSlots ?? {};
const panel = document.querySelector("#studyRoomSlotsView");
const tab = document.querySelector("#studyRoomSlotsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): seats
  // left, list membership, actions by role and status,
  // and invite parsing.
  function studyRoomSeatsLeft(capacity, bookedSeats) {
    return Math.max(0, (Number(capacity) || 0)
      - (Number(bookedSeats) || 0));
  }
  function studyRoomInList(booking, list, today) {
    if (!booking) return false;
    if (list === "today") return booking.date === today;
    if (list === "upcoming") {
      return booking.date > today
        && ["booked", "waitlisted", "started"]
          .includes(booking.status);
    }
    return true;
  }
  function studyRoomActions(booking, enabled, today) {
    const actions = [];
    if (!booking) return actions;
    const live = ["booked", "waitlisted", "started"]
      .includes(booking.status);
    if (booking.mine && live) {
      if (enabled && booking.status === "booked"
          && booking.date === today) actions.push("start");
      if (booking.status === "started"
          || booking.status === "booked") {
        actions.push("done");
      }
      actions.push("cancel");
      if (enabled && live) actions.push("invite");
    }
    if (!booking.mine && live
        && booking.myMemberStatus === "invited") {
      if (enabled) actions.push("accept");
      actions.push("decline");
    }
    if (!booking.mine && live
        && booking.myMemberStatus === "joined") {
      actions.push("leave");
    }
    return actions;
  }
  // Date filter (v607 SMALL, unit-tested by
  // extraction): All, or the IST today / tomorrow /
  // this-week (today plus weekDays-1) date range.
  function studyRoomDateRange(filter, today, weekDays) {
    if (!filter || filter === "all") return null;
    const base = Date.parse(`${today}T00:00:00Z`);
    if (!Number.isFinite(base)) return null;
    const key = (offset) => new Date(
      base + offset * 86400000).toISOString().slice(0, 10);
    if (filter === "today") return [today, today];
    if (filter === "tomorrow") return [key(1), key(1)];
    if (filter === "week") {
      return [today, key(Math.max(1,
        Number(weekDays) || 7) - 1)];
    }
    return null;
  }
  function studyRoomMatchesDateFilter(date, filter,
      today, weekDays) {
    const range = studyRoomDateRange(filter, today,
      weekDays);
    if (!range) return true;
    return String(date ?? "") >= range[0]
      && String(date ?? "") <= range[1];
  }
  function studyRoomFilterDates(filter, today, weekDays,
      fallbackDate) {
    const range = studyRoomDateRange(filter, today,
      weekDays);
    if (!range) return [fallbackDate];
    const dates = [];
    for (let at = Date.parse(`${range[0]}T00:00:00Z`);
        at <= Date.parse(`${range[1]}T00:00:00Z`);
        at += 86400000) {
      dates.push(new Date(at).toISOString().slice(0, 10));
    }
    return dates;
  }
  function parseStudyRoomInvites(text) {
    return [...new Set(String(text ?? "")
      .split(/[\s,]+/)
      .map((name) => name.trim().replace(/^@+/, "")
        .toLowerCase())
      .filter(Boolean))];
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-srs-kicker></p><h2></h2></div><p data-srs-hint></p></div>
    <p class="timetable-status" data-srs-message role="status"></p>
    <div data-srs-body></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-srs-kicker]").textContent = SR.kicker ?? "";
  panel.querySelector("h2").textContent = SR.title ?? "";
  q("[data-srs-hint]").textContent = SR.hint ?? "";
  if (tab && SR.tabLabel) tab.textContent = SR.tabLabel;
  const message = q("[data-srs-message]");
  const body = q("[data-srs-body]");

  let rooms = SR.rooms ?? [];
  let bookings = [];
  let availability = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = (SR.lists ?? [])[0]?.[0] ?? "today";
  let dateFilter = "all";
  let dateFilterEnabled = true;
  let signature = "";
  let userId = "";
  const busy = new Set();
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: SR.timeZone ?? "Asia/Kolkata" });
  const draft = {
    roomKey: "", date: todayKey(),
    slot: (SR.slots ?? [])[0]?.[0] ?? "",
    groupSize: 2, purpose: "", subject: "", invites: "",
  };
  const slotLabel = (key) => (SR.slots ?? [])
    .find(([value]) => value === key)?.[1] ?? key;
  const line = (text, cls = "timetable-class") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false,
      danger = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = danger
      ? "timetable-delete" : "timetable-add";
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
  const textInput = (value, placeholder, max, labelText,
      onInput, type = "text") => {
    const input = document.createElement("input");
    input.type = type;
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input",
      () => onInput(input.value));
    input.addEventListener("change",
      () => onInput(input.value));
    return input;
  };
  const selectInput = (options, value, labelText,
      onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      option.selected = optionValue === value;
      select.append(option);
    }
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
  };

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return null;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? SR.actionFailed
        ?? "";
      render();
      return null;
    }
    const text = typeof doneText === "function"
      ? doneText(data) : doneText;
    message.textContent = text ?? "";
    signature = "";
    await load(false, true);
    message.textContent = text ?? "";
    return data;
  }
  const act = (booking, action, doneText, username) =>
    runAction(`${action}:${booking.id}`,
      RPCS.actAcademicsStudyRoomBooking, {
        p_booking_id: booking.id, p_action: action,
        p_username: username ?? null,
      }, doneText, SR.actionFailed);

  function renderForm() {
    if (!rooms.some((room) => room.key === draft.roomKey)) {
      draft.roomKey = rooms[0]?.key ?? "";
    }
    const room = rooms.find(
      (entry) => entry.key === draft.roomKey);
    const form = document.createElement("form");
    form.className = "timetable-form";
    const title = line(SR.bookTitle);
    const strong = document.createElement("strong");
    strong.textContent = SR.bookTitle ?? "";
    title.replaceChildren(strong);
    form.append(title);
    const size = textInput(String(draft.groupSize), "",
      null, SR.groupSizeLabel, (value) => {
        draft.groupSize = Number(value) || 0;
      }, "number");
    size.min = "1";
    size.max = String(room?.capacity ?? 1);
    size.step = "1";
    const date = textInput(draft.date, "", null,
      SR.dateLabel, (value) => {
        draft.date = value; render();
      }, "date");
    date.min = todayKey();
    const maxDate = new Date(Date.parse(
      `${todayKey()}T00:00:00Z`)
      + (Number(SR.maxDaysAhead) || 14) * 86400000);
    date.max = maxDate.toISOString().slice(0, 10);
    form.append(
      field(SR.roomLabel, selectInput(
        rooms.map((entry) => [entry.key, fill(
          SR.roomOption, { name: entry.name,
            capacity: entry.capacity })]),
        draft.roomKey, SR.roomLabel, (value) => {
          draft.roomKey = value; render();
        })),
      field(SR.dateLabel, date),
      field(SR.slotLabel, selectInput(SR.slots ?? [],
        draft.slot, SR.slotLabel, (value) => {
          draft.slot = value;
        })),
      field(SR.groupSizeLabel, size),
      field(SR.purposeLabel, textInput(draft.purpose,
        SR.purposePlaceholder, SR.purposeMaxLength,
        SR.purposeLabel, (value) => {
          draft.purpose = value;
        })),
      field(SR.subjectLabel, textInput(draft.subject,
        SR.subjectPlaceholder, SR.subjectMaxLength,
        SR.subjectLabel, (value) => {
          draft.subject = value;
        })),
      field(SR.invitesLabel, textInput(draft.invites,
        SR.invitesPlaceholder, null, SR.invitesLabel,
        (value) => { draft.invites = value; })));
    form.append(line(SR.invitesHint));
    const submit = btn(busy.has("book")
      ? SR.bookingLabel : SR.bookLabel, () => {},
      busy.has("book"));
    submit.type = "submit";
    form.append(submit);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void book();
    });
    return form;
  }

  async function book() {
    const room = rooms.find(
      (entry) => entry.key === draft.roomKey);
    const invites = parseStudyRoomInvites(draft.invites);
    const purpose = draft.purpose.trim();
    const subject = draft.subject.trim();
    if (!room || !draft.date
        || draft.date < todayKey()
        || !(SR.slots ?? []).some(
          ([value]) => value === draft.slot)
        || !Number.isInteger(draft.groupSize)
        || draft.groupSize < 1
        || draft.groupSize > room.capacity
        || !purpose
        || purpose.length > (SR.purposeMaxLength ?? 160)
        || !subject
        || subject.length > (SR.subjectMaxLength ?? 80)
        || invites.length > draft.groupSize - 1
        || invites.some((name) => name.length
          > (SR.usernameMaxLength ?? 40))) {
      message.textContent = SR.bookFailed ?? "";
      return;
    }
    const data = await runAction("book",
      RPCS.bookAcademicsStudyRoomSlot, {
        p_room_key: draft.roomKey, p_date: draft.date,
        p_slot: draft.slot, p_group_size: draft.groupSize,
        p_purpose: purpose, p_subject: subject,
        p_invite_usernames: invites,
      }, (result) => result?.status === "waitlisted"
        ? SR.waitlisted : SR.booked, SR.bookFailed);
    if (data) {
      draft.purpose = "";
      draft.subject = "";
      draft.invites = "";
      activeList = draft.date === todayKey()
        ? "today" : "upcoming";
      render();
    }
  }

  function renderAvailability() {
    const wrap = document.createElement("div");
    wrap.className = "timetable-week";
    const dates = studyRoomFilterDates(
      dateFilterEnabled ? dateFilter : "all", todayKey(),
      SR.dateFilter?.weekDays, draft.date);
    for (const date of dates) {
    const title = line(fill(SR.availabilityTitle,
      { date }));
    const strong = document.createElement("strong");
    strong.textContent = title.textContent;
    title.replaceChildren(strong);
    wrap.append(title);
    for (const room of rooms) {
      for (const [slot] of SR.slots ?? []) {
        const booked = availability.find((entry) =>
          entry.roomKey === room.key
          && entry.date === date
          && entry.slot === slot)?.bookedSeats ?? 0;
        const seatsLeft = studyRoomSeatsLeft(
          room.capacity, booked);
        wrap.append(line(seatsLeft > 0
          ? fill(SR.availabilityLine, {
              room: room.name, slot: slotLabel(slot),
              seatsLeft })
          : fill(SR.availabilityFull, {
              room: room.name, slot: slotLabel(slot) })));
      }
    }
    }
    return wrap;
  }

  function renderBooking(booking) {
    const wrap = document.createElement("div");
    const head = line("");
    const strong = document.createElement("strong");
    strong.textContent = fill(SR.bookingLine, {
      room: booking.roomName, date: booking.date,
      slot: slotLabel(booking.slot),
      groupSize: booking.groupSize,
    }) + ` \u00b7 ${SR.statusLabels?.[booking.status]
      ?? booking.status}`;
    head.append(strong);
    wrap.append(head,
      line(fill(SR.purposeLine,
        { purpose: booking.purpose })),
      line(fill(SR.subjectLine,
        { subject: booking.subject })),
      line(fill(SR.organiserLine,
        { username: booking.organiserUsername })));
    const members = booking.members ?? [];
    wrap.append(line(members.length
      ? fill(SR.membersLine, { members: members.map(
          (member) => `@${member.username}`
            + (member.status === "invited"
              ? (SR.memberInvitedSuffix ?? "") : ""))
          .join(SR.joiner ?? ", ") })
      : SR.noMembersLine));
    const actions = studyRoomActions(
      booking, enabled, todayKey());
    const row = line("");
    const doneTexts = {
      cancel: SR.cancelled, start: SR.started,
      done: SR.done, accept: SR.accepted,
      decline: SR.declined, leave: SR.left,
    };
    const labels = {
      cancel: SR.cancelLabel, start: SR.startLabel,
      done: SR.doneLabel, accept: SR.acceptLabel,
      decline: SR.declineLabel, leave: SR.leaveLabel,
    };
    for (const action of actions) {
      if (action === "invite") continue;
      row.append(btn(labels[action], () => void act(
        booking, action, doneTexts[action]),
        busy.has(`${action}:${booking.id}`),
        action === "cancel" || action === "decline"));
    }
    if (booking.mine && actions.length) {
      for (const member of members) {
        row.append(btn(fill(SR.removeLabel,
          { username: member.username }),
          () => void act(booking, "remove_member",
            SR.removed, member.username),
          busy.has(`remove_member:${booking.id}`), true));
      }
    }
    if (row.childNodes.length) wrap.append(row);
    if (actions.includes("invite")
        && members.length < booking.groupSize - 1) {
      const inviteRow = document.createElement("form");
      inviteRow.className = "timetable-form";
      const input = textInput("", SR.invitePlaceholder,
        SR.usernameMaxLength, SR.invitesLabel, () => {});
      const submit = btn(SR.inviteLabel, () => {},
        busy.has(`invite:${booking.id}`));
      submit.type = "submit";
      inviteRow.append(field(SR.invitesLabel, input),
        submit);
      inviteRow.addEventListener("submit", (event) => {
        event.preventDefault();
        const names = parseStudyRoomInvites(input.value);
        if (names.length !== 1) {
          message.textContent = SR.actionFailed ?? "";
          return;
        }
        void act(booking, "invite", SR.invited, names[0]);
      });
      wrap.append(inviteRow);
    }
    return wrap;
  }

  function render() {
    body.replaceChildren();
    if (!loaded) {
      body.append(line(SR.loading, "timetable-empty"));
      return;
    }
    if (failed && !bookings.length) {
      body.append(line(SR.unavailable, "timetable-empty"));
      return;
    }
    if (!enabled) {
      body.append(line(SR.featureOff));
    } else {
      body.append(renderForm(), renderAvailability());
    }
    const listsRow = line("");
    for (const [value, label] of SR.lists ?? []) {
      const chip = btn(value === activeList
        ? `${label} \u2713` : label,
        () => { activeList = value; render(); });
      chip.setAttribute("aria-pressed",
        String(value === activeList));
      listsRow.append(chip);
    }
    body.append(listsRow);
    const DF = SR.dateFilter ?? {};
    if (enabled && dateFilterEnabled) {
      const dateRow = line("");
      dateRow.setAttribute("aria-label", DF.label ?? "");
      const dateLabel = document.createElement("span");
      dateLabel.textContent = DF.label ?? "";
      dateRow.append(dateLabel);
      for (const [value, label] of DF.options ?? []) {
        const chip = btn(value === dateFilter
          ? `${label} \u2713` : label, () => {
          if (dateFilter === value) return;
          dateFilter = value;
          render();
          // Count only; never which range was picked.
          if (RPCS.recordAcademicsStudyRoomDateFilter) {
            void supabase.rpc(
              RPCS.recordAcademicsStudyRoomDateFilter)
              .catch(() => {});
          }
        });
        chip.setAttribute("aria-pressed",
          String(value === dateFilter));
        dateRow.append(chip);
      }
      body.append(dateRow);
    }
    const rows = bookings
      .filter((booking) => studyRoomInList(
        booking, activeList, todayKey())
        && studyRoomMatchesDateFilter(booking.date,
          enabled && dateFilterEnabled ? dateFilter : "all",
          todayKey(), DF.weekDays))
      .sort((a, b) => String(a.date)
        .localeCompare(String(b.date))
        || String(a.slot).localeCompare(String(b.slot))
        || String(a.createdAt ?? "")
          .localeCompare(String(b.createdAt ?? "")));
    if (!rows.length) {
      body.append(line(enabled && dateFilterEnabled
          && dateFilter !== "all"
        ? SR.dateFilter?.empty : SR.empty?.[activeList],
        "timetable-empty"));
      return;
    }
    const list = document.createElement("div");
    list.className = "timetable-week";
    for (const booking of rows) {
      list.append(renderBooking(booking));
    }
    body.append(list);
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      userId = sessionData?.session?.user?.id ?? "";
      if (!userId) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsStudyRoomSlots,
        { p_count_view: countView });
      if (error) throw error;
      const nextRooms = Array.isArray(result?.rooms)
        && result.rooms.length ? result.rooms : rooms;
      const nextBookings = Array.isArray(result?.bookings)
        ? result.bookings : [];
      const nextAvailability =
        Array.isArray(result?.availability)
          ? result.availability : [];
      const nextEnabled = result?.enabled !== false;
      dateFilterEnabled =
        result?.dateFilterEnabled !== false;
      if (!dateFilterEnabled) dateFilter = "all";
      const nextSignature = JSON.stringify(
        [nextEnabled, dateFilterEnabled, nextRooms,
          nextBookings, nextAvailability]);
      enabled = nextEnabled;
      rooms = nextRooms;
      bookings = nextBookings;
      availability = nextAvailability;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Study room slots could not load.",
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
      const id = sessionData?.session?.user?.id;
      if (!id) return;
      const base = CHANNELS?.academicsStudyRoomSlotsLive
        || "academics-study-room-slots-live";
      supabase.channel(`${base}:${id}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsStudyRoomBookings },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsStudyRoomMembers },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SR.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
