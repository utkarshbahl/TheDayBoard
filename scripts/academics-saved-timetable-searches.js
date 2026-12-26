// Academics saved timetable searches (v663 BIG,
// day filter v664 SMALL):
// your own saved searches only -- a keyword plus
// an optional day from the central timetable
// days. On open, each saved search shows a plain
// line naming your own classes that match it
// (keyword in the subject, room or day), worked
// out from your classes; nothing about a match
// is stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches. Nobody else sees them; no counts
// are shown. Copy and limits central in
// ACADEMICS.timetable.savedSearches, days in
// ACADEMICS.timetable.days. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const TT = ACADEMICS.timetable ?? {};
const SS = TT.savedSearches ?? {};
const DAYS = TT.days ?? [];
const host = document.querySelector("#timetableView");
if (host) {
  const panel = document.createElement("div");
  host.append(panel);
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const dayLabel = (weekday) => DAYS.find(
    (day) => Number(day.value) === Number(weekday))
    ?.label ?? "";
  const formatTime = (value) => {
    const [hour, minute] = String(value).slice(0, 5)
      .split(":").map(Number);
    if (!Number.isFinite(hour)
        || !Number.isFinite(minute)) return String(value ?? "");
    return `${hour % 12 || 12}:${
      String(minute).padStart(2, "0")} ${
      hour >= 12 ? "PM" : "AM"}`;
  };
  const timeText = (row) => row?.endsAt
    ? fill(TT.timeRange, {
        start: formatTime(row.startsAt),
        end: formatTime(row.endsAt) })
    : formatTime(row?.startsAt);
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own
  // classes a saved search matches.
  function acadTimetableSavedMatches(saved, query, days) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const day = (days ?? []).find(
      (entry) => Number(entry.value)
        === Number(saved?.weekday))?.label ?? "";
    return [saved?.keyword, day]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function acadTimetableSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function acadTimetableSavedDayMatches(saved, weekday) {
    if (weekday === null || weekday === undefined
        || weekday === "all") return true;
    return saved?.weekday !== null
      && saved?.weekday !== undefined
      && Number(saved.weekday) === Number(weekday);
  }
  function acadTimetableSavedDayOptions(items, days,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.weekday)
      .filter((weekday) => weekday !== null
        && weekday !== undefined)
      .map(Number));
    return [["all", allLabel ?? ""],
      ...(days ?? [])
        .filter((day) => present.has(Number(day.value)))
        .map((day) => [String(day.value), day.label])];
  }
  function acadTimetableSavedClassMatches(saved, classes,
      days, nameLine, roomLine, format) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const dayOrder = new Map((days ?? []).map(
      (day, index) => [Number(day.value), index]));
    const labelOf = (weekday) => (days ?? []).find(
      (day) => Number(day.value) === Number(weekday))
      ?.label ?? "";
    return [...(classes ?? [])]
      .sort((a, b) =>
        (dayOrder.get(Number(a?.weekday)) ?? 99)
          - (dayOrder.get(Number(b?.weekday)) ?? 99)
        || String(a?.startsAt ?? "")
          .localeCompare(String(b?.startsAt ?? ""))
        || String(a?.subject ?? "")
          .localeCompare(String(b?.subject ?? "")))
      .filter((row) => (saved?.weekday === null
            || saved?.weekday === undefined
            || Number(row?.weekday)
              === Number(saved.weekday))
        && [row?.subject, row?.room,
          labelOf(row?.weekday)]
          .some((value) => String(value ?? "")
            .toLowerCase().includes(key)))
      .map((row) => fill(row?.room ? roomLine : nameLine, {
        subject: row.subject ?? "",
        day: labelOf(row.weekday),
        time: format(row),
        room: row.room ?? "" }));
  }

  let items = [];
  let classes = [];
  let enabled = true;
  let parentEnabled = true;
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
    return { keyword: "", weekday: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.weekday !== ""
          && !DAYS.some((day) => String(day.value)
            === String(draft.weekday)))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedTimetableSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_weekday: draft.weekday === ""
          ? null : Number(draft.weekday),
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
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const select = document.createElement("select");
    select.setAttribute("aria-label", SS.dayLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyDay ?? "";
    select.append(any);
    for (const day of DAYS) {
      const el = document.createElement("option");
      el.value = String(day.value);
      el.textContent = day.label;
      select.append(el);
    }
    select.value = DAYS.some((day) => String(day.value)
      === String(draft.weekday)) ? String(draft.weekday) : "";
    select.addEventListener("change", () => {
      draft.weekday = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.dayLabel, select));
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
      day: item.weekday === null
          || item.weekday === undefined
        ? SS.anyDay : dayLabel(item.weekday) })));
    if (enabled && parentEnabled) {
      const matches = acadTimetableSavedClassMatches(
        item, classes, DAYS, SS.matchName,
        SS.matchRoomName, timeText);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          weekday: item.weekday === null
              || item.weekday === undefined
            ? "" : String(item.weekday),
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedTimetableSearch,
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
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.timetableOff));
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
      search.setAttribute("aria-label",
        SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      panel.append(field(SS.searchLabel, search));
      const DF = SS.dayFilter ?? {};
      if (dayFilterEnabled) {
        const options = acadTimetableSavedDayOptions(
          items, DAYS, DF.allLabel);
        if (!options.some(([value]) => value === dayFilter)) {
          dayFilter = "all";
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = DF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === dayFilter
            ? `${label} \u2713` : label, () => {
            if (dayFilter === value) return;
            dayFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedTimetableSearchDayFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedTimetableSearchDayFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === dayFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        dayFilter = "all";
      }
    }
    const visible = acadTimetableSavedSortItems(
      items.filter((item) =>
        acadTimetableSavedDayMatches(item,
          enabled && parentEnabled && dayFilterEnabled
            ? dayFilter : "all")
        && acadTimetableSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          DAYS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && dayFilterEnabled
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
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedTimetableSearches,
        { p_count_view: countView });
      if (error) throw error;
      classes = Array.isArray(result?.classes)
        ? result.classes : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextDayFilter =
        result?.dayFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextDayFilter,
          next, classes]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      dayFilterEnabled = nextDayFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled || !dayFilterEnabled) {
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
      console.warn("Saved searches could not load.",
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
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS
        ?.academicsSavedTimetableSearchesLive
        || "academics-saved-timetable-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedTimetableSearches,
          TABLES.personalTimetable]) {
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
