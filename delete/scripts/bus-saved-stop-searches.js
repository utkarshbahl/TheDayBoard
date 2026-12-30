// Bus saved stop searches (v644 BIG): your own
// saved searches only -- a keyword plus All
// directions, Leaving campus or Heading to campus.
// On open, each saved search shows a plain line
// naming the central schedule stops that match it,
// with the next bus touching each stop in that
// direction when the schedule has one, worked out
// from the central schedule. Nothing about a match
// is stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches,
// with a plain All plus each central direction
// present in your own saved searches as a
// direction filter (v645 SMALL) composing with
// that search.
// Nobody else sees them; no counts are shown. Copy
// and limits central in BUS.savedStopSearches (the
// campus stop and day names in BUS_SHARE).
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, SITE_SETTING_KEYS,
  BUS, BUS_SHARE } from "./config.js";
import { DEFAULT_BUS_SCHEDULE, isValidBusSchedule }
  from "./bus-data.js";
import { supabase } from "./supabase.js";

const SS = BUS.savedStopSearches ?? {};
const DIRECTIONS = SS.directions ?? [];
const panel = document.querySelector(
  "#busSavedStopSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // own-search matching, direction label, sort, and
  // the central stops a saved search matches, each
  // with its next bus in that direction. A stop
  // matches by keyword; a direction keeps only
  // stops a bus in that direction touches (leaving
  // campus departs the campus stop, heading to
  // campus arrives there).
  function busSavedDirectionLabel(saved, directions) {
    return (directions ?? []).find(
      ([value]) => value === saved?.direction)?.[1]
      ?? saved?.direction ?? "";
  }
  function busSavedMatches(saved, query, directions) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      busSavedDirectionLabel(saved, directions)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function busSavedDirectionOptions(items, directions,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.direction));
    return [["any", allLabel ?? "All"],
      ...(directions ?? []).filter(([value]) =>
        present.has(value))];
  }
  function busSavedDirectionMatches(saved, filter) {
    return !filter || filter === "any"
      || saved?.direction === filter;
  }
  function busSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function busSavedFormatTime(value) {
    const [hours, minutes] = String(value ?? "")
      .split(":").map(Number);
    if (!Number.isFinite(hours)
        || !Number.isFinite(minutes)) return "";
    const suffix = hours >= 12 ? "PM" : "AM";
    return `${hours % 12 || 12}:${
      String(minutes).padStart(2, "0")} ${suffix}`;
  }
  function busSavedStopMatches(saved, entries, campus,
      now, lookaheadDays) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const direction = String(saved?.direction ?? "all");
    if (!key) return [];
    const inDirection = (entry) =>
      direction === "from_campus"
        ? entry.from === campus && entry.to !== campus
        : direction === "to_campus"
          ? entry.to === campus && entry.from !== campus
          : true;
    const stops = [];
    for (const entry of entries ?? []) {
      for (const stop of [entry?.from, entry?.to]) {
        if (stop && !stops.includes(stop)
            && stop.toLowerCase().includes(key)
            && (entries ?? []).some((other) =>
              inDirection(other)
              && (other.from === stop
                || other.to === stop))) {
          stops.push(stop);
        }
      }
    }
    return stops.map((stop) => {
      let next = null;
      for (let offset = 0;
          offset < (lookaheadDays || 8); offset += 1) {
        const day = new Date(now);
        day.setDate(day.getDate() + offset);
        for (const entry of entries ?? []) {
          if (!inDirection(entry)
              || (entry.from !== stop
                && entry.to !== stop)
              || !entry.days?.includes(day.getDay())) {
            continue;
          }
          const [hours, minutes] = String(entry.time)
            .split(":").map(Number);
          const departure = new Date(day);
          departure.setHours(hours, minutes, 0, 0);
          if (departure < now) continue;
          if (!next || departure < next.departure) {
            next = { ...entry, departure, offset };
          }
        }
      }
      return { stop, next };
    });
  }

  let items = [];
  let entries = [];
  let scheduleFailed = false;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let directionFilter = "any";
  let directionFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "bus-planner-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "bus-planner-field";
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
    return { keyword: "",
      direction: DIRECTIONS[0]?.[0] ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !DIRECTIONS.some(([value]) =>
          value === draft.direction)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveBusSavedStopSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_direction: draft.direction,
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
    form.className = "bus-planner-controls";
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
    const direction = document.createElement("select");
    direction.setAttribute("aria-label",
      SS.directionLabel ?? "");
    for (const [value, label] of DIRECTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.direction === value;
      direction.append(option);
    }
    direction.addEventListener("change", () => {
      draft.direction = direction.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.directionLabel, direction));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel
      : SS.addLabel,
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
      direction: busSavedDirectionLabel(
        item, DIRECTIONS) })));
    if (enabled) {
      if (scheduleFailed) {
        wrap.append(note(SS.scheduleUnavailable));
      } else {
        const matches = busSavedStopMatches(item,
          entries, BUS_SHARE.campusStop, new Date(),
          SS.lookaheadDays);
        if (!matches.length) {
          wrap.append(note(SS.noMatchLine));
        } else {
          const parts = matches.map(({ stop, next }) =>
            next ? fill(SS.stopNextLine, {
              stop,
              day: next.offset === 0
                ? BUS_SHARE.todayLabel
                : next.offset === 1
                  ? BUS_SHARE.tomorrowLabel
                  : BUS_SHARE.dayNames[
                      next.departure.getDay()],
              time: busSavedFormatTime(next.time),
              from: next.from, to: next.to })
              : fill(SS.stopNoBusLine, { stop }));
          wrap.append(note(
            `${SS.matchLine ?? ""} ${
              parts.join(SS.matchJoin ?? "; ")}`));
        }
      }
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          direction: item.direction
            ?? freshDraft().direction,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteBusSavedStopSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "bus-planner-title"),
      note(SS.hint));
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
      directionFilter = "any";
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
      const row = document.createElement("div");
      row.className = "bus-planner-controls";
      row.append(field(SS.searchLabel, search));
      panel.append(row);
      const DF = SS.directionFilter ?? {};
      if (directionFilterEnabled) {
        const options = busSavedDirectionOptions(
          items, DIRECTIONS, DF.allLabel);
        if (!options.some(([value]) =>
            value === directionFilter)) {
          directionFilter = "any";
        }
        const filterRow = note("");
        filterRow.append(document.createTextNode(
          `${DF.label ?? ""} `));
        for (const [value, label] of options) {
          const chip = btn(value === directionFilter
            ? `${label} \u2713` : label, () => {
            if (directionFilter === value) return;
            directionFilter = value;
            render();
            if (RPCS
                .recordBusSavedStopSearchDirectionFilter) {
              void supabase.rpc(RPCS
                .recordBusSavedStopSearchDirectionFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === directionFilter));
          filterRow.append(chip,
            document.createTextNode(" "));
        }
        panel.append(filterRow);
      } else {
        directionFilter = "any";
      }
    }
    const visible = busSavedSortItems(
      items.filter((item) =>
        busSavedDirectionMatches(item,
          enabled && directionFilterEnabled
            ? directionFilter : "any")
        && busSavedMatches(
          item, enabled ? searchQuery : "", DIRECTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && directionFilterEnabled
            && directionFilter !== "any"
            ? (SS.directionFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
    }
  }

  async function loadSchedule() {
    try {
      const { data, error } = await supabase
        .from(TABLES.siteSettings)
        .select("value")
        .eq("key", SITE_SETTING_KEYS.busScheduleData)
        .maybeSingle();
      if (error) throw error;
      const schedule = data?.value
        ? JSON.parse(data.value) : DEFAULT_BUS_SCHEDULE;
      if (!isValidBusSchedule(schedule)) {
        throw new Error("Saved bus schedule is invalid.");
      }
      return [...(schedule.weekday || []),
        ...(schedule.weekend || [])];
    } catch {
      // The built-in central schedule is the same
      // fallback the timetable itself shows.
      return [...(DEFAULT_BUS_SCHEDULE.weekday || []),
        ...(DEFAULT_BUS_SCHEDULE.weekend || [])];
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
      const [{ data: result, error }, nextEntries] =
        await Promise.all([
          supabase.rpc(RPCS.myBusSavedStopSearches,
            { p_count_view: countView }),
          loadSchedule(),
        ]);
      if (error) throw error;
      entries = nextEntries;
      scheduleFailed = !entries.length;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextDirectionFilterEnabled =
        result?.directionFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextDirectionFilterEnabled,
          next, entries, scheduleFailed,
          new Date().toDateString()]);
      enabled = nextEnabled;
      directionFilterEnabled =
        nextDirectionFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !directionFilterEnabled) {
        directionFilter = "any";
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
      const base = CHANNELS?.busSavedStopSearchesLive
        || "bus-saved-stop-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*",
            schema: "public",
            table: TABLES.busSavedStopSearches },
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
