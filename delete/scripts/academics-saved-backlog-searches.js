// Academics saved backlog searches (v677 BIG):
// your own saved searches only -- a keyword plus
// an optional subject chosen from the subjects
// present in your own backlog (subjects are your
// own words, so there is no central subject
// list) and an optional reason, priority and
// status from the backlog tracker's own central
// lists. On open, each saved search shows a
// plain line naming your own backlog entries
// that match it (subject, topic, status,
// priority and the clear-by line as the tracker
// shows them; keyword matches subject or topic,
// never notes), worked out on the server from
// your own backlog only; nothing about a match
// is stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches, with a plain All plus each subject
// in your own saved searches as a subject
// filter (v678 SMALL; any-subject searches only
// under All, alphabetical because subjects are
// your own words). Nobody else sees them; no
// counts are shown. Copy and limits central in
// ACADEMICS.savedBacklogSearches, reasons,
// priorities and statuses in
// ACADEMICS.backlogTracker. The panel sits
// beside the backlog tracker and follows its
// tab; signed-out hides it; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.savedBacklogSearches ?? {};
const BL = ACADEMICS.backlogTracker ?? {};
const REASONS = BL.reasons ?? [];
const PRIORITIES = BL.priorities ?? [];
const STATUSES = BL.statuses ?? [];
const panel = document.querySelector(
  "#backlogSavedSearchesView");
const trackerPanel = document.querySelector(
  "#backlogTrackerView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, subject options
  // present in your own backlog, and the plain
  // match lines from the server match payload,
  // using the tracker's own clear-by, overdue
  // and cleared lines.
  function backlogSavedMatches(saved, query,
      anySubject, anyReason, anyPriority, anyStatus,
      reasons, priorities, statuses) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject,
      saved?.subject ? "" : (anySubject ?? ""),
      saved?.reason
        ? labelOf(reasons, saved.reason)
        : (anyReason ?? ""),
      saved?.priority
        ? labelOf(priorities, saved.priority)
        : (anyPriority ?? ""),
      saved?.status
        ? labelOf(statuses, saved.status)
        : (anyStatus ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function backlogSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function backlogSavedSubjectOptions(subjects,
      current) {
    const present = [...new Set((subjects ?? [])
      .map((subject) => String(subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    const kept = String(current ?? "").trim();
    if (kept && !present.includes(kept)) {
      present.push(kept);
      present.sort((a, b) => a.localeCompare(b));
    }
    return present.map((subject) => [subject, subject]);
  }
  function backlogSavedSubjectMatches(saved,
      subject) {
    if (!subject || subject === "all") return true;
    return Boolean(saved?.subject)
      && saved.subject === subject;
  }
  // Subjects are your own words, so the central
  // rule is alphabetical order (the same order
  // the subject picker uses).
  function backlogSavedSubjectFilterOptions(items,
      allLabel) {
    const present = [...new Set((items ?? [])
      .map((item) => String(item?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    return [["all", allLabel ?? ""],
      ...present.map((subject) => [subject, subject])];
  }
  function backlogSavedMatchLines(matches, lines,
      priorities, statuses, today) {
    return (matches ?? []).map((entry) => {
      const clearBy = String(entry?.clearBy ?? "")
        .slice(0, 10);
      const when = entry?.status === "cleared"
        ? fill(lines.clearedLine, {
            date: String(entry?.clearedOn ?? "")
              .slice(0, 10)
              || (lines.notSetLine ?? "") })
        : clearBy && clearBy < String(today ?? "")
          ? fill(lines.overdueLine, { date: clearBy })
          : clearBy
            ? fill(lines.clearByLine, { date: clearBy })
            : (lines.noClearByLine ?? "");
      return fill(lines.matchName, {
        subject: entry?.subject ?? "",
        topic: entry?.topic ?? "",
        status: labelOf(statuses, entry?.status),
        priority: fill(lines.priorityLine, {
          priority: labelOf(priorities,
            entry?.priority) }),
        when });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let subjectFilterEnabled = true;
  let subjects = [];
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(trackerPanel?.hidden);
  };
  if (trackerPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      trackerPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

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
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "timetable-class";
    return row;
  };
  const selectInput = (options, anyLabel, value,
      labelText, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = options.some(([optionValue]) =>
      optionValue === value) ? value : "";
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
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
    return { keyword: "", subject: "", reason: "",
      priority: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || draft.subject.trim().length
          > (SS.subjectMaxLength ?? 80)
        || (draft.subject
          && !backlogSavedSubjectOptions(subjects,
            editingId ? draft.subject : "")
            .some(([id]) => id === draft.subject))
        || (draft.reason && !REASONS
          .some(([id]) => id === draft.reason))
        || (draft.priority && !PRIORITIES
          .some(([id]) => id === draft.priority))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedBacklogSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: draft.subject,
        p_reason: draft.reason,
        p_priority: draft.priority,
        p_status: draft.status,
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
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.subjectLabel, selectInput(
        backlogSavedSubjectOptions(subjects,
          editingId ? draft.subject : ""),
        SS.anySubject, draft.subject, SS.subjectLabel,
        (value) => { draft.subject = value; })),
      field(SS.reasonLabel, selectInput(
        REASONS, SS.anyReason, draft.reason,
        SS.reasonLabel,
        (value) => { draft.reason = value; })),
      field(SS.priorityLabel, selectInput(
        PRIORITIES, SS.anyPriority, draft.priority,
        SS.priorityLabel,
        (value) => { draft.priority = value; })),
      field(SS.statusLabel, selectInput(
        STATUSES, SS.anyStatus, draft.status,
        SS.statusLabel,
        (value) => { draft.status = value; })),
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
      subject: item.subject || SS.anySubject,
      reason: item.reason
        ? labelOf(REASONS, item.reason) : SS.anyReason,
      priority: item.priority
        ? labelOf(PRIORITIES, item.priority)
        : SS.anyPriority,
      status: item.status
        ? labelOf(STATUSES, item.status)
        : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = backlogSavedMatchLines(
        item.matches, {
          matchName: SS.matchName,
          priorityLine: BL.priorityLine,
          overdueLine: BL.overdueLine,
          clearByLine: BL.clearByLine,
          clearedLine: BL.clearedLine,
          noClearByLine: BL.noClearByLine,
          notSetLine: BL.notSetLine },
        PRIORITIES, STATUSES,
        new Date().toISOString().slice(0, 10));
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
          subject: item.subject ?? "",
          reason: item.reason ?? "",
          priority: item.priority ?? "",
          status: item.status ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedBacklogSearch,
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
        ? SS.featureOff : SS.trackerOff));
      searchQuery = "";
      subjectFilter = "all";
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
      const SF = SS.subjectFilter ?? {};
      if (subjectFilterEnabled) {
        const options = backlogSavedSubjectFilterOptions(
          items, SF.allLabel);
        if (!options.some(([value]) =>
            value === subjectFilter)) {
          subjectFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === subjectFilter
            ? `${label} \u2713` : label, () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedBacklogSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedBacklogSearchSubjectFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === subjectFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        subjectFilter = "all";
      }
    }
    const visible = backlogSavedSortItems(
      items.filter((item) =>
        backlogSavedSubjectMatches(item,
          enabled && parentEnabled
            && subjectFilterEnabled
            ? subjectFilter : "all")
        && backlogSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anySubject, SS.anyReason, SS.anyPriority,
          SS.anyStatus, REASONS, PRIORITIES, STATUSES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && subjectFilterEnabled
            && subjectFilter !== "all"
            ? (SS.subjectFilter?.empty ?? SS.emptySearch)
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
        signedIn = false;
        syncVisibility();
        return;
      }
      signedIn = true;
      syncVisibility();
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedBacklogSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextSubjectFilter =
        result?.subjectFilterEnabled !== false;
      const nextSubjects = Array.isArray(result?.subjects)
        ? result.subjects : [];
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextSubjectFilter,
          nextSubjects, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      subjectFilterEnabled = nextSubjectFilter;
      subjects = nextSubjects;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !subjectFilterEnabled) {
        subjectFilter = "all";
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
        ?.academicsSavedBacklogSearchesLive
        || "academics-saved-backlog-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedBacklogSearches,
          TABLES.academicsBacklogItems]) {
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
