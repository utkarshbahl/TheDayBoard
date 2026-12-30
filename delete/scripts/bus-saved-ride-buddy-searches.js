// Bus saved ride-buddy searches
// (v688 BIG): your own saved searches
// only -- a keyword plus an optional
// central direction from
// BUS.savedStopSearches.directions and
// an optional central stop from the bus
// schedule (the same lists, no
// duplicates; stops come in the read
// payload). On open, each saved search
// shows a plain line naming your own
// ride plans that match it (from/to
// stops, date, time window and status
// exactly as ride buddy matching shows
// them to you, with matched buddies
// only as @username and blocked pairs
// excluded; keyword matches stop,
// direction or status), worked out on
// the server from your own plans only;
// nothing about a match is stored and
// no alerts are sent. Edit or delete
// your own, and search your own saved
// searches, with a plain All plus each
// central direction in your saved searches
// as a direction filter (v689 SMALL).
// Nobody else sees them; no
// counts are shown. Copy and limits
// central in BUS.rideBuddy.savedSearches.
// Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, BUS }
  from "./config.js";
import { supabase } from "./supabase.js";

const RIDE = BUS.rideBuddy ?? {};
const RIDE_LABELS = RIDE.labels ?? {};
const SS = RIDE.savedSearches ?? {};
const DIRECTIONS = BUS.savedStopSearches?.directions ?? [];
const panel = document.querySelector(
  "#busSavedRideBuddySearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const directionLabel = (direction) => DIRECTIONS
    .find(([id]) => id === direction)?.[1]
    ?? direction ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing ride buddy matching's own central
  // plan line and cancelled tag.
  function busRideBuddySavedMatches(saved, query,
      directions, anyStop) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const direction = (directions ?? []).find(([id]) =>
      id === saved?.direction)?.[1] ?? "";
    return [saved?.keyword, saved?.direction, direction,
      saved?.stop, saved?.stop || anyStop]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function busRideBuddySavedDirectionMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.direction ?? "") === key;
  }
  function busRideBuddySavedDirectionOptions(items,
      allValue, allLabel, directions) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.direction ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(directions ?? [])
        .filter(([id]) => id !== (allValue ?? "all")
          && present.has(id))];
  }
  function busRideBuddySavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function busRideBuddySavedTimeLabel(value) {
    const [hours, minutes] = String(value ?? "")
      .split(":").map(Number);
    if (!Number.isFinite(hours)
        || !Number.isFinite(minutes)) return "";
    const suffix = hours >= 12 ? "PM" : "AM";
    return `${hours % 12 || 12}:${
      String(minutes).padStart(2, "0")} ${suffix}`;
  }
  function busRideBuddySavedDateLabel(date) {
    const parsed = new Date(`${date}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return date ?? "";
    return parsed.toLocaleDateString("en-GB",
      { weekday: "short", day: "numeric",
        month: "short" });
  }
  function busRideBuddySavedMatchLines(matches,
      planLine, activeLabel, cancelledTag, statusJoin,
      buddyLine, buddyJoin, usernameLine) {
    return (matches ?? []).map((plan) => {
      let line = fill(planLine, {
        date: busRideBuddySavedDateLabel(plan?.date),
        earliest: busRideBuddySavedTimeLabel(
          plan?.earliest),
        latest: busRideBuddySavedTimeLabel(plan?.latest),
        from: plan?.from ?? "",
        to: plan?.to ?? "",
      }) + (statusJoin ?? " · ")
        + (plan?.status === "cancelled"
          ? (cancelledTag ?? plan.status)
          : (activeLabel ?? plan?.status ?? ""));
      const buddies = (plan?.buddies ?? [])
        .filter(Boolean)
        .map((username) => fill(usernameLine,
          { username }));
      if (buddies.length) {
        line += (statusJoin ?? " · ")
          + fill(buddyLine, {
            buddies: buddies.join(buddyJoin ?? ", ") });
      }
      return line;
    });
  }

  let items = [];
  let stops = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let directionFilter =
    SS.directionFilter?.allValue ?? "all";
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
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "bus-planner-controls";
    return row;
  };
  // Sit right after ride buddy matching when it
  // is on the page; the static spot is the
  // fallback while it loads or while it is off.
  function placeNearRideBuddy() {
    const ride = document.getElementById("busRideBuddy");
    if (ride && panel.previousElementSibling !== ride) {
      ride.after(panel);
    }
  }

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
    return { keyword: "", direction: "", stop: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.direction && !DIRECTIONS.some(([id]) =>
          id === draft.direction && id !== "all"))
        || (draft.stop && !stops.includes(draft.stop))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveBusRideBuddySavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_direction: draft.direction,
        p_stop: draft.stop,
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
      option.value = value === "all" ? "" : value;
      option.textContent = label;
      direction.append(option);
    }
    direction.value = DIRECTIONS.some(([id]) =>
      id === draft.direction && id !== "all")
      ? draft.direction : "";
    direction.addEventListener("change", () => {
      draft.direction = direction.value;
    });
    const stop = document.createElement("select");
    stop.setAttribute("aria-label", SS.stopLabel ?? "");
    const anyStop = document.createElement("option");
    anyStop.value = "";
    anyStop.textContent = SS.anyStop ?? "";
    stop.append(anyStop);
    for (const value of stops) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      stop.append(option);
    }
    stop.value = stops.includes(draft.stop)
      ? draft.stop : "";
    stop.addEventListener("change", () => {
      draft.stop = stop.value;
    });
    form.append(field(SS.keywordLabel, keyword),
      field(SS.directionLabel, direction),
      field(SS.stopLabel, stop));
    const actions = formRow();
    actions.append(btn(editingId ? SS.saveLabel
      : SS.addLabel,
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
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      direction: item.direction
        ? directionLabel(item.direction)
        : directionLabel("all"),
      stop: item.stop || SS.anyStop })));
    if (enabled && parentEnabled) {
      const matches = busRideBuddySavedMatchLines(
        item.matches, RIDE_LABELS.planLine,
        SS.activeLabel, RIDE_LABELS.cancelledTag,
        SS.statusJoin, SS.buddyLine, SS.buddyJoin,
        SS.usernameLine);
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
          direction: item.direction ?? "",
          stop: item.stop ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteBusRideBuddySavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    placeNearRideBuddy();
    panel.replaceChildren();
    panel.append(note(SS.title, "bus-planner-title"),
      note(SS.hint));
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
    if (!enabled || !parentEnabled
        || !directionFilterEnabled) {
      directionFilter =
        SS.directionFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.matchingOff));
      searchQuery = "";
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
      const searchRow = formRow();
      searchRow.append(field(SS.searchLabel, search));
      panel.append(searchRow);
      const DF = SS.directionFilter ?? {};
      if (directionFilterEnabled) {
        const options =
          busRideBuddySavedDirectionOptions(items,
            DF.allValue, DF.allLabel, DIRECTIONS);
        if (!options.some(([value]) =>
            value === directionFilter)) {
          directionFilter = DF.allValue ?? "all";
        }
        const row = formRow();
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (directionFilter === value) return;
            directionFilter = value;
            void supabase.rpc(RPCS
              .recordBusRideBuddySavedSearchDirectionFilter)
              .catch(() => {});
            render();
          });
          if (directionFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip);
        }
        panel.append(field(DF.label, row));
      }
    }
    const visible = busRideBuddySavedSortItems(
      items.filter((item) =>
        busRideBuddySavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          DIRECTIONS, SS.anyStop)
        && busRideBuddySavedDirectionMatches(item,
          enabled && parentEnabled
            && directionFilterEnabled
            ? directionFilter
            : (SS.directionFilter?.allValue ?? "all"),
          SS.directionFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (directionFilterEnabled
            && directionFilter
              !== (SS.directionFilter?.allValue ?? "all")
            ? (SS.directionFilter?.empty
              ?? SS.emptySearch)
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
        RPCS.myBusRideBuddySavedSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextStops = Array.isArray(result?.stops)
        ? result.stops.filter((stop) =>
            typeof stop === "string" && stop)
        : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.directionFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter,
         nextStops, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      directionFilterEnabled = nextFilter;
      stops = nextStops;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !directionFilterEnabled) {
        directionFilter =
          SS.directionFilter?.allValue ?? "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      } else {
        placeNearRideBuddy();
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
        ?.busRideBuddySavedSearchesLive
        || "bus-ride-buddy-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.busRideBuddySavedSearches,
          TABLES.busRideBuddyPlans]) {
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
