// Bus saved pass searches (v667 BIG): your own
// saved searches only -- a keyword plus an
// optional pass type from the central
// BUS.passTracker.types. On open, each saved
// search shows a plain line naming your own bus
// passes that match it (name, type, expiry and
// status as the tracker shows them, with trips
// left or unlimited as the tracker shows;
// keyword matches name, type or route stops),
// worked out on the server from your own passes
// only; nothing about a match is stored and no
// alerts are sent. Edit or delete your own, and
// search your own saved searches, with a plain
// All plus each central pass type present in
// your own saved searches as a type filter
// (v668 SMALL; any-type searches only under
// All). Nobody else sees them; no counts
// are shown. Copy and
// limits central in BUS.savedPassSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, BUS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = BUS.savedPassSearches ?? {};
const TYPES = BUS.passTracker?.types ?? [];
const STATUSES = BUS.passTracker?.statuses ?? [];
const TRACKER_LABELS = BUS.passTracker?.labels ?? {};
const anchor = document.querySelector(
  "#busPassTracker");
if (anchor) {
  const panel = document.createElement("section");
  panel.className = "bus-planner";
  panel.id = "busSavedPassSearches";
  panel.hidden = true;
  panel.setAttribute("aria-live", "polite");
  anchor.after(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const typeName = (id) => TYPES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function busPassSavedMatches(saved, query,
      types, anyType) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const type = saved?.passType
      ? (types ?? []).find(([id]) =>
          id === saved.passType)?.[1] ?? ""
      : (anyType ?? "");
    return [saved?.keyword, saved?.passType, type]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function busPassSavedTypeOptions(items,
      types, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.passType).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(types ?? [])
        .filter(([id]) => present.has(id))];
  }
  function busPassSavedTypeMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.passType ?? "").trim() === key;
  }
  function busPassSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function busPassSavedMatchLines(matches, types,
      statuses, line, tripsLine, unlimitedLine,
      tripsJoin) {
    return (matches ?? []).map((pass) => {
      const base = fill(line, {
        name: pass?.name ?? "",
        type: (types ?? []).find(([id]) =>
          id === pass?.passType)?.[1]
          ?? pass?.passType ?? "",
        expiry: pass?.expiryDate ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === pass?.status)?.[1]
          ?? pass?.status ?? "" });
      const trips = pass?.tripsLeft === null
          || pass?.tripsLeft === undefined
        ? (unlimitedLine ?? "")
        : fill(tripsLine, { left: pass.tripsLeft });
      return trips
        ? `${base}${tripsJoin ?? ""}${trips}` : base;
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let typeFilter = "all";
  let typeFilterEnabled = true;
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
    return { keyword: "", passType: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.passType && !TYPES
          .some(([id]) => id === draft.passType))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveBusSavedPassSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_pass_type: draft.passType,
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
    const type = document.createElement("select");
    type.setAttribute("aria-label", SS.typeLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyType ?? "";
    type.append(any);
    for (const [value, label] of TYPES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      type.append(option);
    }
    type.value = TYPES.some(([value]) =>
      value === draft.passType) ? draft.passType : "";
    type.addEventListener("change", () => {
      draft.passType = type.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.typeLabel, type),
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
    const head = note("");
    const title = document.createElement("strong");
    title.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    head.append(title);
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      type: item.passType
        ? typeName(item.passType) : SS.anyType }),
      "bus-planner-hint"));
    if (enabled && parentEnabled) {
      const matches = busPassSavedMatchLines(
        item.matches, TYPES, STATUSES, SS.matchName,
        TRACKER_LABELS.tripsLeftLine,
        TRACKER_LABELS.unlimitedLine, SS.tripsJoin);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          passType: item.passType ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteBusSavedPassSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "bus-planner-title"),
      note(SS.hint, "bus-planner-hint"));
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
      const status = note(messageText,
        "bus-planner-hint");
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.trackerOff));
      searchQuery = "";
      typeFilter = "all";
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
      const TF = SS.typeFilter ?? {};
      if (typeFilterEnabled) {
        const options =
          busPassSavedTypeOptions(
            items, TYPES, TF.allLabel);
        if (!options.some(([value]) =>
            value === typeFilter)) {
          typeFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = TF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === typeFilter
            ? `${label} \u2713` : label, () => {
            if (typeFilter === value) return;
            typeFilter = value;
            render();
            if (RPCS
                .recordBusSavedPassSearchTypeFilter) {
              void supabase.rpc(RPCS
                .recordBusSavedPassSearchTypeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === typeFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        typeFilter = "all";
      }
    }
    const visible = busPassSavedSortItems(
      items.filter((item) =>
        busPassSavedTypeMatches(item,
          enabled && parentEnabled && typeFilterEnabled
            ? typeFilter : "all")
        && busPassSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          TYPES, SS.anyType)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && typeFilterEnabled
            && typeFilter !== "all"
            ? (SS.typeFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty, "bus-planner-hint"));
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
        RPCS.myBusSavedPassSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextTypeFilterEnabled =
        result?.typeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextTypeFilterEnabled,
          next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      typeFilterEnabled = nextTypeFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !typeFilterEnabled) {
        typeFilter = "all";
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
        ?.busSavedPassSearchesLive
        || "bus-saved-pass-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.busSavedPassSearches,
          TABLES.busPasses]) {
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
