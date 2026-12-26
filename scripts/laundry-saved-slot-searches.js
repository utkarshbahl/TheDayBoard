// Laundry saved slot searches (v642 BIG): your
// own saved searches only -- a preferred day
// (any day or one central weekday) and a
// preferred time window (any time or one
// central slot from LAUNDRY.slotBooking.slots),
// with at least one of the two picked. On open,
// each saved search shows a plain line naming
// upcoming slots with places that match it,
// worked out from slot booking availability;
// nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// your own saved searches, with a plain All plus
// each day in your saved searches as a day
// filter. Nobody else sees
// them; no counts are shown beyond slots left
// in that line, as in slot booking. Copy and
// limits central in LAUNDRY.savedSlotSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, LAUNDRY }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = LAUNDRY.savedSlotSearches ?? {};
const SB = LAUNDRY.slotBooking ?? {};
const DAYS = SS.days ?? [];
const SLOTS = SB.slots ?? [];
const dayLabel = (id) => !id ? (SS.anyDay ?? "")
  : (DAYS.find(([day]) => day === id)?.[1] ?? id);
const slotLabel = (id) => !id ? (SS.anySlot ?? "")
  : (SLOTS.find((slot) => slot.id === id)?.label ?? id);
const panel = document.querySelector(
  "#laundrySavedSlotSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the upcoming
  // slots with places a saved search matches.
  // Days are central [id, label] pairs Monday
  // first; slots are central slotBooking slots.
  function laundrySavedMatches(saved, query,
      labelOfDay, labelOfSlot) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.day, saved?.slotId,
      labelOfDay?.(saved?.day),
      labelOfSlot?.(saved?.slotId)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function laundrySavedDayOptions(items, days,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.day).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(days ?? []).filter(([day]) =>
        present.has(day))];
  }
  function laundrySavedDayMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.day ?? "").trim() === key;
  }
  function laundrySavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.day ?? "")
        .localeCompare(String(b.day ?? ""))
      || String(a.slotId ?? "")
        .localeCompare(String(b.slotId ?? "")));
  }
  function laundrySavedSlotMatches(saved, availability,
      days, slots, capacity, today, nowHour) {
    const day = String(saved?.day ?? "").trim();
    const slotId = String(saved?.slotId ?? "").trim();
    if (!day && !slotId) return [];
    const dayIndex = (days ?? [])
      .findIndex(([id]) => id === day);
    if (day && dayIndex < 0) return [];
    const wantedWeekday = day ? (dayIndex + 1) % 7 : null;
    const slotOf = (id) => (slots ?? [])
      .find((slot) => slot.id === id);
    if (slotId && !slotOf(slotId)) return [];
    const out = [];
    const sorted = [...(availability ?? [])].sort((a, b) =>
      String(a?.date ?? "").localeCompare(String(b?.date ?? ""))
      || (slotOf(a?.slotId)?.startHour ?? 0)
        - (slotOf(b?.slotId)?.startHour ?? 0));
    for (const row of sorted) {
      const date = String(row?.date ?? "").trim();
      const slot = slotOf(row?.slotId);
      if (!date || !slot) continue;
      if (slotId && row.slotId !== slotId) continue;
      if (today && (date < today
          || (date === today
            && Number(slot.startHour) <= Number(nowHour)))) {
        continue;
      }
      if (wantedWeekday !== null) {
        const parsed = new Date(`${date}T00:00:00Z`);
        if (Number.isNaN(parsed.getTime())
            || parsed.getUTCDay() !== wantedWeekday) {
          continue;
        }
      }
      const left = Math.max(0, (Number(capacity) || 0)
        - (Number(row.booked) || 0));
      if (left <= 0) continue;
      out.push({ date, slotId: row.slotId,
        slotLabel: slot.label ?? row.slotId, left });
    }
    return out;
  }

  let items = [];
  let availability = [];
  let today = "";
  let bookingEnabled = true;
  let availabilityFailed = false;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let dayFilter = "all";
  let dayFilterEnabled = true;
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
    el.className = "mess-favourites-add";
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
    row.className = "mess-favourites-form";
    return row;
  };
  const istHour = () => Number(new Intl.DateTimeFormat(
    "en-GB", { hour: "numeric", hourCycle: "h23",
      timeZone: "Asia/Kolkata" }).format(new Date()));
  const dateText = (date) => {
    if (date === today) return SS.todayLabel ?? date;
    const next = new Date(`${today}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    if (date === next.toISOString().slice(0, 10)) {
      return SS.tomorrowLabel ?? date;
    }
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime())
      ? parsed.toLocaleDateString(undefined,
        { weekday: "short", day: "numeric", month: "short",
          timeZone: "UTC" }) : date;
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
    return { day: "", slotId: "" };
  }

  async function saveSearch() {
    if ((!draft.day && !draft.slotId)
        || (draft.day
          && !DAYS.some(([day]) => day === draft.day))
        || (draft.slotId
          && !SLOTS.some((slot) => slot.id === draft.slotId))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveLaundrySavedSlotSearch, {
        p_id: editingId,
        p_day: draft.day,
        p_slot: draft.slotId,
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
    const day = document.createElement("select");
    day.setAttribute("aria-label", SS.dayLabel ?? "");
    const anyDay = document.createElement("option");
    anyDay.value = "";
    anyDay.textContent = SS.anyDay ?? "";
    day.append(anyDay);
    for (const [value, label] of DAYS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      day.append(option);
    }
    day.value = DAYS.some(([value]) => value === draft.day)
      ? draft.day : "";
    day.addEventListener("change", () => {
      draft.day = day.value;
    });
    const slot = document.createElement("select");
    slot.setAttribute("aria-label", SS.slotLabel ?? "");
    const anySlot = document.createElement("option");
    anySlot.value = "";
    anySlot.textContent = SS.anySlot ?? "";
    slot.append(anySlot);
    for (const value of SLOTS) {
      const option = document.createElement("option");
      option.value = value.id;
      option.textContent = value.label;
      slot.append(option);
    }
    slot.value = SLOTS.some((row) => row.id === draft.slotId)
      ? draft.slotId : "";
    slot.addEventListener("change", () => {
      draft.slotId = slot.value;
    });
    form.append(
      field(SS.dayLabel, day),
      field(SS.slotLabel, slot),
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
    const head = note(fill(SS.itemLine, {
      day: dayLabel(item.day),
      slot: slotLabel(item.slotId) }));
    head.className = "mess-favourites-line";
    wrap.append(head);
    if (enabled) {
      if (!bookingEnabled) {
        wrap.append(note(SS.slotBookingOff));
      } else if (availabilityFailed
          || !availability.length) {
        wrap.append(note(SS.availabilityUnavailable));
      } else {
        const matches = laundrySavedSlotMatches(
          item, availability, DAYS, SLOTS,
          SB.capacity, today, istHour());
        wrap.append(note(matches.length
          ? fill(SS.matchLine, {
              slots: matches.map((match) =>
                fill(SS.matchSlot, {
                  date: dateText(match.date),
                  slot: match.slotLabel,
                  left: match.left }))
                .join(SS.matchJoin ?? ", ") })
          : SS.noMatchLine));
      }
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          day: item.day ?? "",
          slotId: item.slotId ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteLaundrySavedSlotSearch,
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
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      dayFilter = "all";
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
      const DF = SS.dayFilter ?? {};
      if (dayFilterEnabled) {
        const options = laundrySavedDayOptions(
          items, DAYS, DF.allLabel);
        if (!options.some(([value]) =>
            value === dayFilter)) {
          dayFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = DF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === dayFilter
            ? `${label} \u2713` : label, () => {
            if (dayFilter === value) return;
            dayFilter = value;
            render();
            if (RPCS.recordLaundrySavedSlotSearchDayFilter) {
              void supabase.rpc(
                RPCS.recordLaundrySavedSlotSearchDayFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === dayFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        dayFilter = "all";
      }
    }
    const visible = laundrySavedSortItems(
      items.filter((item) =>
        laundrySavedDayMatches(item,
          enabled && dayFilterEnabled
            ? dayFilter : "all")
        && laundrySavedMatches(
          item, enabled ? searchQuery : "",
          dayLabel, slotLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && dayFilterEnabled
            && dayFilter !== "all"
            ? (SS.dayFilter?.empty ?? SS.emptySearch)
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
      const [{ data: result, error }, slotsResult] =
        await Promise.all([
          supabase.rpc(RPCS.myLaundrySavedSlotSearches,
            { p_count_view: countView }),
          supabase.rpc(RPCS.myLaundrySlotBookings,
            { p_count_view: false }),
        ]);
      if (error) throw error;
      availabilityFailed = Boolean(slotsResult?.error)
        || !Array.isArray(slotsResult?.data?.availability);
      availability = !availabilityFailed
        ? slotsResult.data.availability : [];
      bookingEnabled =
        slotsResult?.data?.enabled !== false;
      today = slotsResult?.data?.today ?? "";
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextDayFilterEnabled =
        result?.dayFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextDayFilterEnabled,
          next, availability, today,
          bookingEnabled, availabilityFailed]);
      enabled = nextEnabled;
      dayFilterEnabled = nextDayFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !dayFilterEnabled) {
        dayFilter = "all";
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
      const base = CHANNELS?.laundrySavedSlotSearchesLive
        || "laundry-saved-slot-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.laundrySavedSlotSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.laundrySlotBookings },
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
