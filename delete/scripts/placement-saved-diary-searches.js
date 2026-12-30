// Placements saved diary searches
// (v728 BIG): your own saved searches
// only -- a keyword plus an optional
// central stage (PLACEMENTS
// .applicationDiary.stages, the same
// list, no duplicate). On open, each
// saved search shows a plain line
// naming only your own application
// diary entries that match (company,
// date and stage only; keyword matches
// company, stage, note or next step,
// and note/next step are never in the
// payload), worked out on the server
// for you only. Nothing about a match
// is stored and no alerts are sent.
// Edit or delete your own, and search
// your own saved searches, with a plain
// All plus each stage in your own saved
// searches filtering them by stage,
// composing with the own-search text;
// any-stage searches only under All
// (v729 SMALL). Nobody
// else sees them; no counts are
// shown. Copy and limits central in
// PLACEMENTS.savedDiarySearches. The
// panel sits after the application
// diary; signed-out hides it; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = PLACEMENTS.savedDiarySearches ?? {};
const STAGE_OPTIONS = (PLACEMENTS
  .applicationDiary?.stages ?? [])
  .map((stage) => [stage, stage]);
const panel = document.querySelector(
  "#placementSavedDiarySearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const stageName = (slug) => STAGE_OPTIONS
    .find(([value]) => value === slug)?.[1] ?? slug ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function placementDiarySavedMatches(saved, query,
      anyStage) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.stage || (anyStage ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function placementDiarySavedStageOptions(items,
      stages, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.stage).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(stages ?? [])
        .filter(([stage]) => present.has(stage))];
  }
  function placementDiarySavedStageMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.stage ?? "").trim() === key;
  }
  function placementDiarySavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function placementDiarySavedMatchLines(matches,
      lines) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        company: item?.company ?? "",
        date: item?.date ?? "",
        stage: item?.stage ?? "",
      }));
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let stageFilter =
    SS.stageFilter?.allValue ?? "all";
  let stageFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "placement-tracker-empty";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "";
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
    row.className = "placement-tracker-form";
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
    return { keyword: "", stage: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.stage && !STAGE_OPTIONS
          .some(([slug]) => slug === draft.stage))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePlacementSavedDiarySearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_stage: draft.stage,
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
    const select = document.createElement("select");
    select.setAttribute("aria-label", SS.stageLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyStage ?? "";
    select.append(any);
    for (const [value, label] of STAGE_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = STAGE_OPTIONS
      .some(([value]) => value === draft.stage)
      ? draft.stage : "";
    select.addEventListener("change", () => {
      draft.stage = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.stageLabel, select),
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
    wrap.className = "";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      stage: item.stage
        ? stageName(item.stage) : SS.anyStage })));
    if (enabled && parentEnabled) {
      const matches = placementDiarySavedMatchLines(
        item.matches, SS);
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
          stage: item.stage ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePlacementSavedDiarySearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "placement-tracker-title";
    title.textContent = SS.title ?? "";
    const intro = note(SS.hint);
    intro.className = "placement-tracker-intro";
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
      status.className = "placement-tracker-status";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.diaryOff));
      searchQuery = "";
      stageFilter =
        SS.stageFilter?.allValue ?? "all";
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
      const GF = SS.stageFilter ?? {};
      if (stageFilterEnabled) {
        const options =
          placementDiarySavedStageOptions(items,
            STAGE_OPTIONS, GF.allLabel, GF.allValue);
        if (!options.some(([value]) =>
            value === stageFilter)) {
          stageFilter = GF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === stageFilter
            ? `${label} \u2713` : label, () => {
            if (stageFilter === value) return;
            stageFilter = value;
            render();
            if (RPCS
                .recordPlacementSavedDiarySearchStageFilter) {
              void supabase.rpc(RPCS
                .recordPlacementSavedDiarySearchStageFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === stageFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        stageFilter = GF.allValue ?? "all";
      }
    }
    const visible = placementDiarySavedSortItems(
      items.filter((item) =>
        placementDiarySavedStageMatches(item,
          enabled && parentEnabled
            && stageFilterEnabled
            ? stageFilter
            : (SS.stageFilter?.allValue ?? "all"),
          SS.stageFilter?.allValue ?? "all")
        && placementDiarySavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyStage)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && stageFilterEnabled
            && stageFilter
              !== (SS.stageFilter?.allValue ?? "all")
            ? (SS.stageFilter?.empty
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
        RPCS.myPlacementSavedDiarySearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextStageFilterEnabled =
        result?.stageFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextStageFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      stageFilterEnabled =
        nextStageFilterEnabled;
      if (!enabled || !parentEnabled
          || !stageFilterEnabled) {
        stageFilter =
          SS.stageFilter?.allValue ?? "all";
      }
      if (!enabled || !parentEnabled) searchQuery = "";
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
        ?.placementSavedDiarySearchesLive
        || "placement-saved-diary-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.placementSavedDiarySearches]) {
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
