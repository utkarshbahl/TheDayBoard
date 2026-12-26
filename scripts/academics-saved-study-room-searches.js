// Academics saved study-room searches
// (v685 BIG): your own saved searches
// only -- a keyword plus an optional
// bookable space from the Admin config
// (the same spaces the booking panel
// shows, sent by the server; no
// duplicate list) and an optional time
// slot from the central
// ACADEMICS.studyRoomSlots.slots. On
// open, each saved search shows a plain
// line naming the spaces that match it
// (keyword in the space name) with the
// capacity and today's seats left per
// slot exactly as the booking panel
// shows them, worked out on the server;
// other people's bookings and names are
// never in the payload, nothing about a
// match is stored and no alerts are
// sent. Edit or delete your own, and
// search your own saved searches, with
// a plain All plus each central slot
// present in your own saved searches
// as a slot filter (v686 SMALL;
// any-slot searches only under All).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// ACADEMICS.savedStudyRoomSearches.
// Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SR = ACADEMICS.studyRoomSlots ?? {};
const SS = ACADEMICS.savedStudyRoomSearches ?? {};
const SLOTS = SR.slots ?? [];
const host = document.querySelector("#studyRoomSlotsView");
if (host) {
  const panel = document.createElement("div");
  panel.id = "academicsSavedStudyRoomSearches";
  panel.hidden = true;
  host.append(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const slotLabel = (slot) => SLOTS
    .find(([value]) => value === slot)?.[1] ?? slot ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function acadStudyRoomSavedMatches(saved, query,
      rooms, slots, anySpace, anySlot) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const room = saved?.roomKey
      ? (rooms ?? []).find((entry) =>
          entry.key === saved.roomKey)?.name ?? ""
      : (anySpace ?? "");
    const slot = saved?.slot
      ? (slots ?? []).find(([value]) =>
          value === saved.slot)?.[1] ?? ""
      : (anySlot ?? "");
    return [saved?.keyword, saved?.roomKey, room,
      saved?.slot, slot]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function acadStudyRoomSavedSlotOptions(items,
      slots, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.slot).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(slots ?? [])
        .filter(([id]) => present.has(id))];
  }
  function acadStudyRoomSavedSlotMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all").trim();
    if (!key || key === (allValue ?? "all")) return true;
    return String(item?.slot ?? "").trim() === key;
  }
  function acadStudyRoomSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function acadStudyRoomSavedMatchLines(matches,
      slots, lines) {
    const labelOf = (slot) => (slots ?? [])
      .find(([value]) => value === slot)?.[1] ?? slot ?? "";
    return (matches ?? []).map((space) => {
      const availability = (space?.slots ?? [])
        .map((entry) => {
          const seatsLeft = Math.max(0,
            Number(entry?.seatsLeft) || 0);
          return fill(seatsLeft > 0
            ? lines.availabilityLine
            : lines.availabilityFull, {
            slot: labelOf(entry?.slot),
            seatsLeft });
        }).join(lines.availabilityJoin ?? "; ");
      return fill(lines.matchName, {
        space: space?.name ?? "",
        capacity: space?.capacity ?? "",
        availability });
    });
  }

  let items = [];
  let rooms = SR.rooms ?? [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let slotFilter = SS.slotFilter?.allValue ?? "all";
  let slotFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "timetable-class";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "timetable-delete";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "timetable-class";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const roomName = (key) => rooms
    .find((room) => room.key === key)?.name ?? key ?? "";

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
    return { keyword: "", roomKey: "", slot: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.roomKey && !rooms
          .some((room) => room.key === draft.roomKey))
        || (draft.slot && !SLOTS
          .some(([value]) => value === draft.slot))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedStudyRoomSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_room_key: draft.roomKey,
        p_slot: draft.slot,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function selectField(labelText, anyLabel, options,
      value, onChange) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, label] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = label;
      select.append(option);
    }
    select.value = options
      .some(([optionValue]) => optionValue === value)
      ? value : "";
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return field(labelText, select);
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
    form.append(
      field(SS.keywordLabel, keyword),
      selectField(SS.spaceLabel, SS.anySpace,
        rooms.map((room) => [room.key, fill(
          SR.roomOption ?? "{name}", {
            name: room.name, capacity: room.capacity })]),
        draft.roomKey,
        (value) => { draft.roomKey = value; }),
      selectField(SS.slotLabel, SS.anySlot, SLOTS,
        draft.slot,
        (value) => { draft.slot = value; }));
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

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      space: item.roomKey
        ? roomName(item.roomKey) : SS.anySpace,
      slot: item.slot ? slotLabel(item.slot) : SS.anySlot })));
    if (enabled && parentEnabled) {
      const matches = acadStudyRoomSavedMatchLines(
        item.matches, SLOTS, SS);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          roomKey: item.roomKey ?? "",
          slot: item.slot ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedStudyRoomSearch,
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
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.bookingOff));
      searchQuery = "";
      slotFilter = SS.slotFilter?.allValue ?? "all";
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
      const SF = SS.slotFilter ?? {};
      const allValue = SF.allValue ?? "all";
      if (slotFilterEnabled) {
        const options =
          acadStudyRoomSavedSlotOptions(
            items, SLOTS, SF.allLabel, allValue);
        if (!options.some(([value]) =>
            value === slotFilter)) {
          slotFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === slotFilter
            ? `${label} \u2713` : label, () => {
            if (slotFilter === value) return;
            slotFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedStudyRoomSearchSlotFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedStudyRoomSearchSlotFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === slotFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      }
    }
    const visible = acadStudyRoomSavedSortItems(
      items.filter((item) =>
        acadStudyRoomSavedSlotMatches(item,
          enabled && parentEnabled && slotFilterEnabled
            ? slotFilter
            : (SS.slotFilter?.allValue ?? "all"),
          SS.slotFilter?.allValue ?? "all")
        && acadStudyRoomSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          rooms, SLOTS, SS.anySpace, SS.anySlot)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && slotFilterEnabled
            && slotFilter !== (SS.slotFilter?.allValue ?? "all")
            ? (SS.slotFilter?.empty ?? SS.emptySearch)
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
        RPCS.myAcademicsSavedStudyRoomSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextRooms = Array.isArray(result?.rooms)
        && result.rooms.length ? result.rooms : rooms;
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextSlotFilterEnabled =
        result?.slotFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextSlotFilterEnabled, nextRooms, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      slotFilterEnabled = nextSlotFilterEnabled;
      rooms = nextRooms;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !slotFilterEnabled) {
        slotFilter = SS.slotFilter?.allValue ?? "all";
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
        ?.academicsSavedStudyRoomSearchesLive
        || "academics-saved-study-room-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedStudyRoomSearches,
          TABLES.academicsStudyRoomBookings]) {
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
