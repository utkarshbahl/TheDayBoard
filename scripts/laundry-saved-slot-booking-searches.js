// Laundry saved slot-booking searches
// (v687 BIG): your own saved searches
// only -- a keyword plus an optional
// central load type from
// LAUNDRY.slotBooking.loadTypes and an
// optional central day from
// LAUNDRY.savedSlotSearches.days (the
// same lists, no duplicates). On open,
// each saved search shows a plain line
// naming your own slot bookings that
// match it (day/date, slot, load type
// and status/position exactly as slot
// booking shows them to you; no
// booking id is ever in the payload;
// keyword matches day, slot, load or
// status), worked out on the server
// from your own bookings only; nothing
// about a match is stored and no
// alerts are sent. Edit or delete your
// own, and search your own saved
// searches, with a plain All plus
// each central load type present in
// your own saved searches as a load
// filter (v688 SMALL; any-load
// searches only under All). Nobody
// else sees them; no counts are
// shown. Copy and limits
// central in
// LAUNDRY.savedSlotBookingSearches.
// Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, LAUNDRY }
  from "./config.js";
import { supabase } from "./supabase.js";

const SB = LAUNDRY.slotBooking ?? {};
const SS = LAUNDRY.savedSlotBookingSearches ?? {};
const LOADS = SB.loadTypes ?? [];
const DAYS = LAUNDRY.savedSlotSearches?.days ?? [];
const panel = document.querySelector(
  "#laundrySavedSlotBookingSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const dayLabel = (day) => DAYS
    .find(([id]) => id === day)?.[1] ?? day ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing slot booking's own central
  // templates and day labels.
  function laundrySlotBookingSavedMatches(saved, query,
      days, anyLoad, anyDay) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const day = saved?.day
      ? (days ?? []).find(([id]) =>
          id === saved.day)?.[1] ?? ""
      : (anyDay ?? "");
    return [saved?.keyword, saved?.loadType,
      saved?.loadType || anyLoad, saved?.day, day]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function laundrySlotBookingSavedLoadOptions(items,
      loads, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.loadType).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(loads ?? [])
        .filter((load) => present.has(load))
        .map((load) => [load, load])];
  }
  function laundrySlotBookingSavedLoadMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all").trim();
    if (!key || key === (allValue ?? "all")) return true;
    return String(item?.loadType ?? "").trim() === key;
  }
  function laundrySlotBookingSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function laundrySlotBookingSavedDayLabel(date, days) {
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return "";
    // Central days are Monday first.
    const index = (parsed.getUTCDay() + 6) % 7;
    return (days ?? [])[index]?.[1] ?? "";
  }
  function laundrySlotBookingSavedMatchLines(matches,
      days, today, todayLabel, tomorrowLabel,
      statusLabels, bookingLine, dayDateLine,
      waitlistLine, queueLine, positionJoin) {
    const dateText = (date) => {
      if (date === today) return todayLabel ?? date;
      const next = new Date(`${today}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      if (!Number.isNaN(next.getTime())
          && date === next.toISOString().slice(0, 10)) {
        return tomorrowLabel ?? date;
      }
      return date ?? "";
    };
    return (matches ?? []).map((booking) => {
      const line = fill(bookingLine, {
        date: fill(dayDateLine, {
          day: laundrySlotBookingSavedDayLabel(
            booking?.date, days),
          date: dateText(booking?.date),
        }).trim(),
        slot: booking?.slotLabel ?? "",
        load: booking?.loadType ?? "",
        status: statusLabels?.[booking?.status]
          ?? booking?.status ?? "",
      });
      if (booking?.position == null) return line;
      return line + (positionJoin ?? " · ")
        + fill(booking?.status === "waitlisted"
          ? waitlistLine : queueLine,
          { position: booking.position });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let today = "";
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let loadFilter = SS.loadFilter?.allValue ?? "all";
  let loadFilterEnabled = true;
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
    return { keyword: "", loadType: "", day: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.loadType && !LOADS
          .includes(draft.loadType))
        || (draft.day && !DAYS
          .some(([id]) => id === draft.day))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveLaundrySavedSlotBookingSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_load_type: draft.loadType,
        p_day: draft.day,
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
    const load = document.createElement("select");
    load.setAttribute("aria-label", SS.loadLabel ?? "");
    const anyLoad = document.createElement("option");
    anyLoad.value = "";
    anyLoad.textContent = SS.anyLoad ?? "";
    load.append(anyLoad);
    for (const value of LOADS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      load.append(option);
    }
    load.value = LOADS.includes(draft.loadType)
      ? draft.loadType : "";
    load.addEventListener("change", () => {
      draft.loadType = load.value;
    });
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
    day.value = DAYS.some(([id]) => id === draft.day)
      ? draft.day : "";
    day.addEventListener("change", () => {
      draft.day = day.value;
    });
    form.append(field(SS.keywordLabel, keyword),
      field(SS.loadLabel, load),
      field(SS.dayLabel, day));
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
      load: item.loadType || SS.anyLoad,
      day: item.day ? dayLabel(item.day) : SS.anyDay })));
    if (enabled && parentEnabled) {
      const matches = laundrySlotBookingSavedMatchLines(
        item.matches, DAYS, today, SB.todayLabel,
        SB.tomorrowLabel, SB.statusLabels, SB.myLine,
        SS.dayDateLine, SB.waitlistLine, SB.queueLine,
        SS.positionJoin);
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
          loadType: item.loadType ?? "",
          day: item.day ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteLaundrySavedSlotBookingSearch,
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
        ? SS.featureOff : SS.bookingOff));
      searchQuery = "";
      loadFilter = SS.loadFilter?.allValue ?? "all";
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
      const LF = SS.loadFilter ?? {};
      const allValue = LF.allValue ?? "all";
      if (loadFilterEnabled) {
        const options =
          laundrySlotBookingSavedLoadOptions(
            items, LOADS, LF.allLabel, allValue);
        if (!options.some(([value]) =>
            value === loadFilter)) {
          loadFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = LF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === loadFilter
            ? `${label} \u2713` : label, () => {
            if (loadFilter === value) return;
            loadFilter = value;
            render();
            if (RPCS
                .recordLaundrySavedSlotBookingSearchLoadFilter) {
              void supabase.rpc(RPCS
                .recordLaundrySavedSlotBookingSearchLoadFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === loadFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        loadFilter = allValue;
      }
    }
    const visible = laundrySlotBookingSavedSortItems(
      items.filter((item) =>
        laundrySlotBookingSavedLoadMatches(item,
          enabled && parentEnabled && loadFilterEnabled
            ? loadFilter
            : (SS.loadFilter?.allValue ?? "all"),
          SS.loadFilter?.allValue ?? "all")
        && laundrySlotBookingSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          DAYS, SS.anyLoad, SS.anyDay)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && loadFilterEnabled
            && loadFilter !== (SS.loadFilter?.allValue ?? "all")
            ? (SS.loadFilter?.empty ?? SS.emptySearch)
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
        RPCS.myLaundrySavedSlotBookingSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextLoadFilterEnabled =
        result?.loadFilterEnabled !== false;
      const nextToday = result?.today ?? "";
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextLoadFilterEnabled, nextToday, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      loadFilterEnabled = nextLoadFilterEnabled;
      today = nextToday;
      if (!enabled || !parentEnabled) {
        searchQuery = "";
        loadFilter = SS.loadFilter?.allValue ?? "all";
      }
      if (!loadFilterEnabled) {
        loadFilter = SS.loadFilter?.allValue ?? "all";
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
        ?.laundrySavedSlotBookingSearchesLive
        || "laundry-saved-slot-booking-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.laundrySavedSlotBookingSearches,
          TABLES.laundrySlotBookings]) {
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
