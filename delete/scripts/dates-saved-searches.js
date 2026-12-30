// Dates saved date searches (v641 BIG): your own
// saved searches only -- a keyword plus an
// optional central type (official types plus your
// own planner types). On open, each saved search
// shows a plain line naming official dates and
// your own dates that match it, worked out from
// those dates; nothing about a match is stored
// and no reminders are sent. Edit or delete your
// own, and search your own saved searches.
// A plain All plus each type in your saved
// searches filters them with the own-search
// text. Nobody else sees them; no counts are
// shown.
// Copy and limits central in DATES.savedSearches,
// types in ACADEMIC_DATES.typeLabels and
// DATES.planner.types. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMIC_DATES, DATES }
  from "./config.js";
import { supabase } from "./supabase.js";
import { fetchAllRows } from "./helpers.js";

const SS = DATES.savedSearches ?? {};
const TYPES = [];
for (const [id, label] of Object.entries(
    ACADEMIC_DATES.typeLabels ?? {})) {
  if (!TYPES.some((type) => type.id === id)) {
    TYPES.push({ id, label });
  }
}
for (const type of DATES.planner?.types ?? []) {
  if (type?.id && !TYPES.some((row) => row.id === type.id)) {
    TYPES.push({ id: type.id, label: type.label ?? type.id });
  }
}
const typeLabel = (id) =>
  TYPES.find((type) => type.id === id)?.label ?? id;
const panel = document.querySelector("#datesSavedSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the official
  // and own dates a saved search matches. Entries
  // are {title, date, type, typeLabel, source,
  // detail}.
  function datesSavedMatches(saved, query, labelOf) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.type,
      labelOf?.(saved?.type)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function datesSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function datesSavedTypeOptions(items, types,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.type).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(types ?? []).filter((type) =>
        present.has(type.id))
        .map((type) => [type.id, type.label])];
  }
  function datesSavedTypeMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.type ?? "").trim() === key;
  }
  function datesSavedDateMatches(saved, entries, line) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const type = String(saved?.type ?? "").trim();
    if (!key) return [];
    const seen = new Set();
    const out = [];
    const sorted = [...(entries ?? [])].sort((a, b) =>
      String(a?.date ?? "").localeCompare(String(b?.date ?? ""))
      || String(a?.title ?? "")
        .localeCompare(String(b?.title ?? "")));
    for (const entry of sorted) {
      if (type && entry?.type !== type) continue;
      const title = String(entry?.title ?? "").trim();
      const date = String(entry?.date ?? "").trim();
      const entryType = String(entry?.typeLabel ?? "").trim();
      const source = String(entry?.source ?? "").trim();
      const haystack = [title, date, entryType, source,
        entry?.detail].join(" ").toLowerCase();
      if (!title || !haystack.includes(key)) continue;
      const dedupe = `${title.toLowerCase()}|${date}|${source}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push(fill(line, {
        title, date, source, type: entryType }));
    }
    return out;
  }

  let items = [];
  let entries = [];
  let datesFailed = false;
  let enabled = true;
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

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "dates-countdown-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "calendar-link";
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
    row.className = "dates-planner-form";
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
    return { keyword: "", type: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.type
          && !TYPES.some((type) => type.id === draft.type))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveDatesSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_type: draft.type,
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
    for (const value of TYPES) {
      const option = document.createElement("option");
      option.value = value.id;
      option.textContent = value.label;
      type.append(option);
    }
    type.value = TYPES.some((row) => row.id === draft.type)
      ? draft.type : "";
    type.addEventListener("change", () => {
      draft.type = type.value;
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
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      type: item.type ? typeLabel(item.type) : SS.anyType })));
    if (enabled) {
      if (datesFailed) {
        wrap.append(note(SS.datesUnavailable));
      } else {
        const matches = datesSavedDateMatches(
          item, entries, SS.matchDate);
        wrap.append(note(matches.length
          ? fill(SS.matchLine, {
              dates: matches.join(SS.matchJoin ?? ", ") })
          : SS.noMatchLine));
      }
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          type: item.type ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteDatesSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.className = "dates-planner-title";
    title.textContent = SS.title ?? "";
    const intro = document.createElement("p");
    intro.className = "dates-countdown-hint";
    intro.textContent = SS.hint ?? "";
    panel.append(title, intro);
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
      status.className = "dates-countdown-status";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled) {
      panel.append(note(SS.featureOff));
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
        const options = datesSavedTypeOptions(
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
            if (RPCS.recordDatesSavedSearchTypeFilter) {
              void supabase.rpc(
                RPCS.recordDatesSavedSearchTypeFilter)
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
    const visible = datesSavedSortItems(
      items.filter((item) =>
        datesSavedTypeMatches(item,
          enabled && typeFilterEnabled
            ? typeFilter : "all")
        && datesSavedMatches(
          item, enabled ? searchQuery : "", typeLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && typeFilterEnabled
            && typeFilter !== "all"
            ? (SS.typeFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
    }
  }

  async function loadEntries() {
    const [official, own] = await Promise.all([
      fetchAllRows((from, to) => supabase
        .from(TABLES.academicDates)
        .select("id, title, starts_on, ends_on, date_type, details")
        .order("starts_on").order("title").range(from, to)),
      (async () => {
        const rows = [];
        let total = null;
        while (total === null || rows.length < total) {
          const { data, error } = await supabase.rpc(
            RPCS.myDatesPlanner, {
              p_limit: DATES.planner?.pageSize ?? 50,
              p_offset: rows.length,
              p_count_view: false });
          if (error || !data) {
            return { error: error ?? true, data: [] };
          }
          if (data.enabled === false) {
            return { error: null, data: [], off: true };
          }
          total = Number(data.total) || 0;
          const page = Array.isArray(data.items)
            ? data.items : [];
          rows.push(...page);
          if (!page.length) break;
        }
        return { error: null, data: rows };
      })(),
    ]);
    if (official?.error || own?.error) {
      return { error: true, data: [] };
    }
    const out = [];
    for (const row of official.data ?? []) {
      out.push({
        title: row.title, date: row.starts_on,
        type: row.date_type,
        typeLabel: typeLabel(row.date_type),
        source: SS.officialLabel, detail: row.details ?? "",
      });
    }
    for (const row of own.data ?? []) {
      out.push({
        title: row.title, date: row.date,
        type: row.type, typeLabel: typeLabel(row.type),
        source: SS.ownLabel, detail: row.note ?? "",
      });
    }
    return { error: null, data: out };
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
      const [{ data: result, error }, entriesResult] =
        await Promise.all([
          supabase.rpc(RPCS.myDatesSavedSearches,
            { p_count_view: countView }),
          loadEntries(),
        ]);
      if (error) throw error;
      datesFailed = Boolean(entriesResult?.error);
      entries = !datesFailed
        && Array.isArray(entriesResult?.data)
        ? entriesResult.data : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextTypeFilterEnabled =
        result?.typeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextTypeFilterEnabled,
          next, entries, datesFailed]);
      enabled = nextEnabled;
      typeFilterEnabled = nextTypeFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !typeFilterEnabled) {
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
      const base = CHANNELS?.datesSavedSearchesLive
        || "dates-saved-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.datesSavedSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicDates },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.datesPersonalPlanner },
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
