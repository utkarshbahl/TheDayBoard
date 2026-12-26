// Academics saved PYQ searches (v679 BIG):
// your own saved searches only -- a keyword plus
// an optional subject chosen from the subjects
// present in your own PYQ papers (subjects are
// your own words, so there is no central subject
// list) and/or an optional exam type from the
// PYQ tracker's own central list. On open, each
// saved search shows a plain line naming your
// own papers that match it (subject, year, exam
// type, status and best as the tracker shows
// them; keyword matches subject, year or exam
// type, never the link or attempt notes), worked
// out on the server from your own papers only;
// nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// own saved searches, with a plain All plus
// each subject in your own saved searches as
// a subject filter (v680 SMALL; any-subject
// searches only under All, alphabetical).
// Nobody else sees
// them; no counts are shown. Copy and limits
// central in ACADEMICS.savedPyqSearches, exam
// types, status and best lines in
// ACADEMICS.pyqTracker. The panel sits beside
// the PYQ tracker and follows its tab;
// signed-out hides it; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.savedPyqSearches ?? {};
const PYQ = ACADEMICS.pyqTracker ?? {};
const EXAM_TYPES = PYQ.examTypes ?? [];
const panel = document.querySelector(
  "#pyqSavedSearchesView");
const trackerPanel = document.querySelector(
  "#pyqTrackerView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, subject options
  // present in your own papers, and the plain
  // match lines from the server match payload,
  // using the tracker's own status, best, score
  // and no-score lines.
  function pyqSavedMatches(saved, query,
      anySubject, anyExamType, examTypes) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject,
      saved?.subject ? "" : (anySubject ?? ""),
      saved?.examType
        ? labelOf(examTypes, saved.examType)
        : (anyExamType ?? ""),
      saved?.examType ?? ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function pyqSavedSubjectFilterOptions(items,
      allLabel, allValue) {
    const present = [...new Set((items ?? [])
      .map((item) => String(item?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    return [[allValue ?? "all", allLabel ?? ""],
      ...present.map((subject) => [subject, subject])];
  }
  function pyqSavedSubjectFilterMatches(item,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    if (!key || key === String(allValue ?? "all"))
      return true;
    return String(item?.subject ?? "").trim() === key;
  }
  function pyqSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function pyqSavedSubjectOptions(subjects,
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
  function pyqSavedFormatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return Number.isInteger(number) ? String(number)
      : String(Math.round(number * 100) / 100);
  }
  function pyqSavedMatchLines(matches, lines,
      examTypes, statusLabels) {
    return (matches ?? []).map((paper) => {
      const score = Number(paper?.bestScore);
      const total = Number(paper?.totalMarks);
      const hasBest = paper?.bestScore !== null
        && paper?.bestScore !== undefined
        && Number.isFinite(score);
      const percent = hasBest && Number.isFinite(total)
          && total > 0
        ? Math.round((score / total) * 1000) / 10
        : null;
      const best = hasBest
        ? fill(lines.bestLine, {
            best: percent !== null
              ? fill(lines.scorePercent, {
                  percent:
                    pyqSavedFormatNumber(percent) })
              : fill(lines.scoreOnly, {
                  score: pyqSavedFormatNumber(score) }) })
        : (lines.noScoreLine ?? "");
      return fill(lines.matchName, {
        subject: paper?.subject ?? "",
        year: paper?.year ?? "",
        examType: labelOf(examTypes, paper?.examType),
        status: (statusLabels ?? {})[paper?.status]
          ?? paper?.status ?? "",
        best });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = SS.subjectFilter?.allValue ?? "all";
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
    return { keyword: "", subject: "", examType: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || draft.subject.trim().length
          > (SS.subjectMaxLength ?? 80)
        || (draft.subject
          && !pyqSavedSubjectOptions(subjects,
            editingId ? draft.subject : "")
            .some(([id]) => id === draft.subject))
        || (draft.examType && !EXAM_TYPES
          .some(([id]) => id === draft.examType))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedPyqSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: draft.subject,
        p_exam_type: draft.examType,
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
        pyqSavedSubjectOptions(subjects,
          editingId ? draft.subject : ""),
        SS.anySubject, draft.subject, SS.subjectLabel,
        (value) => { draft.subject = value; })),
      field(SS.examTypeLabel, selectInput(
        EXAM_TYPES, SS.anyExamType, draft.examType,
        SS.examTypeLabel,
        (value) => { draft.examType = value; })),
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
      examType: item.examType
        ? labelOf(EXAM_TYPES, item.examType)
        : SS.anyExamType })));
    if (enabled && parentEnabled) {
      const matches = pyqSavedMatchLines(
        item.matches, {
          matchName: SS.matchName,
          bestLine: PYQ.bestLine,
          noScoreLine: PYQ.noScoreLine,
          scorePercent: PYQ.scorePercent,
          scoreOnly: PYQ.scoreOnly },
        EXAM_TYPES, PYQ.statusLabels);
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
          examType: item.examType ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedPyqSearch,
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
      subjectFilter = SS.subjectFilter?.allValue ?? "all";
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
      const allValue = SF.allValue ?? "all";
      if (subjectFilterEnabled) {
        const options = pyqSavedSubjectFilterOptions(
          items, SF.allLabel, allValue);
        if (!options.some(([value]) =>
            value === subjectFilter)) {
          subjectFilter = allValue;
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === subjectFilter
            ? `${label} \u2713` : label, () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedPyqSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedPyqSearchSubjectFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === subjectFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        subjectFilter = allValue;
      }
    }
    const visible = pyqSavedSortItems(
      items.filter((item) =>
        pyqSavedSubjectFilterMatches(item,
          enabled && parentEnabled
            && subjectFilterEnabled
            ? subjectFilter
            : (SS.subjectFilter?.allValue ?? "all"),
          SS.subjectFilter?.allValue ?? "all")
        && pyqSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anySubject, SS.anyExamType, EXAM_TYPES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && subjectFilterEnabled
            && subjectFilter !== String(
              SS.subjectFilter?.allValue ?? "all")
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
        RPCS.myAcademicsSavedPyqSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextSubjects = Array.isArray(result?.subjects)
        ? result.subjects : [];
      const nextSubjectFilter =
        result?.subjectFilterEnabled !== false;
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
        subjectFilter = SS.subjectFilter?.allValue ?? "all";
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
        ?.academicsSavedPyqSearchesLive
        || "academics-saved-pyq-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedPyqSearches,
          TABLES.academicsPyqPapers,
          TABLES.academicsPyqAttempts]) {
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
