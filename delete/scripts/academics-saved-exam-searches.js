// Academics saved exam searches (v653 BIG,
// subject filter v654 SMALL):
// your own saved searches only -- a keyword plus
// an optional subject (subjects and topics are
// your own words in the exam planner, there is
// no central exam type or subject list). On
// open, each saved search shows a plain line
// naming your own exam planner entries that
// match it, worked out from your entries;
// nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees
// them; no counts are shown. Copy and limits
// central in ACADEMICS.examPlanner.savedSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.examPlanner?.savedSearches ?? {};
const host = document.querySelector("#examPlannerView");
if (host) {
  const panel = document.createElement("div");
  host.append(panel);
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const dateLine = (examDate) => {
    const [year, month, day] = String(examDate ?? "")
      .split("-").map(Number);
    if (!year || !month || !day) return String(examDate ?? "");
    return new Date(year, month - 1, day)
      .toLocaleDateString(undefined,
        { day: "numeric", month: "short", year: "numeric" });
  };
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own exam
  // planner entries a saved search matches.
  function examSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function examSavedSubjectFilterMatches(saved, filter,
      allValue) {
    const key = String(filter ?? "").trim().toLowerCase();
    return !key
      || key === String(allValue ?? "any").toLowerCase()
      || String(saved?.subject ?? "").trim().toLowerCase()
        === key;
  }
  function examSavedSubjectFilterOptions(items, allLabel,
      allValue) {
    const seen = new Map();
    for (const item of items ?? []) {
      const subject = String(item?.subject ?? "").trim();
      if (subject && !seen.has(subject.toLowerCase())) {
        seen.set(subject.toLowerCase(), subject);
      }
    }
    return [[allValue ?? "any", allLabel ?? ""],
      ...[...seen.values()]
        .sort((a, b) => a.localeCompare(b))
        .map((subject) => [subject, subject])];
  }
  function examSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function examSavedEntryMatches(saved, entries, matchName) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const subject = String(saved?.subject ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    return [...(entries ?? [])]
      .sort((a, b) =>
        String(a?.examDate ?? "")
          .localeCompare(String(b?.examDate ?? ""))
        || String(a?.subject ?? "")
          .localeCompare(String(b?.subject ?? "")))
      .filter((entry) =>
        [entry?.subject,
          ...(entry?.topics ?? []).map((topic) =>
            topic?.label)]
          .some((value) => String(value ?? "")
            .toLowerCase().includes(key))
        && (!subject || String(entry?.subject ?? "")
          .toLowerCase().includes(subject)))
      .map((entry) => fill(matchName, {
        subject: entry.subject ?? "",
        date: dateLine(entry.examDate) }));
  }

  let items = [];
  let entries = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = SS.subjectFilter?.allValue ?? "any";
  let subjectFilterEnabled = true;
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
    return { keyword: "", subject: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    const subject = draft.subject.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || subject.length > (SS.subjectMaxLength ?? 80)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedExamSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: subject,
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
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const subject = document.createElement("input");
    subject.type = "text";
    subject.autocomplete = "off";
    subject.value = draft.subject;
    subject.placeholder = SS.subjectPlaceholder ?? "";
    subject.maxLength = SS.subjectMaxLength ?? 80;
    subject.setAttribute("aria-label", SS.subjectLabel ?? "");
    subject.addEventListener("input", () => {
      draft.subject = subject.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.subjectLabel, subject));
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
      subject: item.subject || SS.anySubject })));
    if (enabled) {
      const matches = examSavedEntryMatches(
        item, entries, SS.matchName);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          subject: item.subject ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedExamSearch,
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
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      subjectFilter = SS.subjectFilter?.allValue ?? "any";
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
      const SF = SS.subjectFilter ?? {};
      const allValue = SF.allValue ?? "any";
      if (subjectFilterEnabled) {
        const options = examSavedSubjectFilterOptions(
          items, SF.allLabel, allValue);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === subjectFilter.toLowerCase())) {
          subjectFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === subjectFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (subjectFilter.toLowerCase()
                === value.toLowerCase()) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedExamSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedExamSearchSubjectFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === subjectFilter.toLowerCase()));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        subjectFilter = allValue;
      }
    }
    const visible = examSavedSortItems(items.filter((item) =>
      examSavedSubjectFilterMatches(item,
          enabled && subjectFilterEnabled
            ? subjectFilter
            : (SS.subjectFilter?.allValue ?? "any"),
          SS.subjectFilter?.allValue ?? "any")
        && examSavedMatches(item,
          enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && subjectFilterEnabled
            && subjectFilter.toLowerCase() !== String(
              SS.subjectFilter?.allValue ?? "any")
              .toLowerCase()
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
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const [{ data: result, error },
        { data: plannerResult, error: plannerError }] =
        await Promise.all([
          supabase.rpc(
            RPCS.myAcademicsSavedExamSearches,
            { p_count_view: countView }),
          supabase.rpc(RPCS.myExamPlanner),
        ]);
      if (error) throw error;
      if (!plannerError
          && plannerResult?.enabled === false) {
        panel.hidden = true;
        return;
      }
      entries = !plannerError
        && Array.isArray(plannerResult?.subjects)
        ? plannerResult.subjects : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      subjectFilterEnabled =
        result?.subjectFilterEnabled !== false;
      if (!subjectFilterEnabled) {
        subjectFilter = SS.subjectFilter?.allValue ?? "any";
      }
      const nextSignature = JSON.stringify(
        [nextEnabled, subjectFilterEnabled, next, entries]);
      enabled = nextEnabled;
      if (!enabled) {
        searchQuery = "";
        subjectFilter = SS.subjectFilter?.allValue ?? "any";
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
        ?.academicsSavedExamSearchesLive
        || "academics-saved-exam-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedExamSearches,
          TABLES.examPlannerSubjects]) {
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
