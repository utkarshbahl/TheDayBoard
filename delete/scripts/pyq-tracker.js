// Academics PYQ tracker (v613 BIG): own previous-year
// question papers with an attempt log per paper.
// Derived status, best/latest score percentage and a
// per-subject summary; search plus subject/status
// filters, plus a plain All years + years present in
// your own papers filter (v614, newest first). Own-only,
// link only (no file upload), no
// public counts, no ratings. Copy and limits central
// in ACADEMICS.pyqTracker. Signed-out hides the tab
// (no sign-in prompt); text renders with textContent
// only, links only when http/https.
import { RPCS, TABLES, CHANNELS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const PYQ = ACADEMICS.pyqTracker ?? {};
const panel = document.querySelector("#pyqTrackerView");
const tab = document.querySelector("#pyqTrackerTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): score
  // percentage, derived status/best/latest, subject
  // summary, filters and link check.
  function pyqScorePercent(score, total) {
    const s = Number(score), t = Number(total);
    if (!Number.isFinite(s) || !Number.isFinite(t) || t <= 0) {
      return null;
    }
    return Math.round((s / t) * 1000) / 10;
  }
  function pyqPaperState(paper) {
    const attempts = [...(paper?.attempts ?? [])].sort((a, b) =>
      String(a.attemptedOn ?? "").localeCompare(
        String(b.attemptedOn ?? ""))
      || String(a.createdAt ?? "").localeCompare(
        String(b.createdAt ?? "")));
    const percents = attempts
      .map((attempt) => pyqScorePercent(
        attempt.score, paper?.totalMarks))
      .filter((value) => value !== null);
    return {
      attempts,
      status: attempts.length ? "attempted" : "not-started",
      bestPercent: percents.length ? Math.max(...percents) : null,
      latestPercent: percents.length
        ? percents[percents.length - 1] : null,
      latestScore: attempts.length
        ? attempts[attempts.length - 1].score : null,
    };
  }
  function pyqSubjectSummary(papers) {
    const bySubject = new Map();
    for (const paper of papers ?? []) {
      const subject = String(paper?.subject ?? "").trim();
      if (!subject) continue;
      const state = pyqPaperState(paper);
      const row = bySubject.get(subject) ?? {
        subject, papers: 0, attempted: 0, bestPercents: [],
      };
      row.papers += 1;
      if (state.status === "attempted") row.attempted += 1;
      if (state.bestPercent !== null) {
        row.bestPercents.push(state.bestPercent);
      }
      bySubject.set(subject, row);
    }
    return [...bySubject.values()]
      .sort((a, b) => a.subject.localeCompare(b.subject))
      .map((row) => ({
        subject: row.subject,
        papers: row.papers,
        attempted: row.attempted,
        averageBestPercent: row.bestPercents.length
          ? Math.round((row.bestPercents.reduce(
              (sum, value) => sum + value, 0)
              / row.bestPercents.length) * 10) / 10
          : null,
      }));
  }
  function pyqSubjectsPresent(papers) {
    return [...new Set((papers ?? [])
      .map((paper) => String(paper?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }
  function pyqYearsPresent(papers) {
    return [...new Set((papers ?? [])
      .map((paper) => Number(paper?.year))
      .filter((year) => Number.isInteger(year)))]
      .sort((a, b) => b - a);
  }
  function pyqMatches(paper, query, subject, status, year) {
    if (year && year !== "all"
        && Number(paper?.year) !== Number(year)) {
      return false;
    }
    if (subject && subject !== "all"
        && String(paper?.subject ?? "").trim() !== subject) {
      return false;
    }
    if (status && status !== "all"
        && pyqPaperState(paper).status !== status) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const examLabel = (PYQ.examTypes ?? [])
      .find(([id]) => id === paper?.examType)?.[1] ?? "";
    return [paper?.subject, paper?.year, paper?.examType,
      examLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function validPyqUrl(value) {
    try {
      const url = new URL(String(value ?? "").trim());
      return (url.protocol === "https:"
        || url.protocol === "http:")
        && url.hostname.includes(".");
    } catch { return false; }
  }
  function formatPyqNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return Number.isInteger(number) ? String(number)
      : String(Math.round(number * 100) / 100);
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-pyq-kicker></p><h2></h2></div><p data-pyq-hint></p></div>
    <form class="timetable-form" data-pyq-form>
      <label><span data-pyq-subject-label></span><input name="subject" required data-pyq-subject></label>
      <label><span data-pyq-year-label></span><input name="year" type="number" required data-pyq-year></label>
      <label><span data-pyq-exam-label></span><select name="examType" data-pyq-exam></select></label>
      <label><span data-pyq-url-label></span><input name="url" type="url" data-pyq-url></label>
      <label><span data-pyq-total-label></span><input name="totalMarks" type="number" min="0" step="any" data-pyq-total></label>
      <button type="submit" class="timetable-add" data-pyq-add></button>
      <button type="button" class="timetable-delete" data-pyq-cancel hidden></button>
    </form>
    <p class="timetable-status" data-pyq-message role="status"></p>
    <p class="timetable-class" data-pyq-search-row>
      <label><span data-pyq-search-label></span>
      <input type="search" data-pyq-search></label>
    </p>
    <p class="timetable-class" data-pyq-subject-filter></p>
    <p class="timetable-class" data-pyq-status-filter></p>
    <p class="timetable-class" data-pyq-year-filter></p>
    <div class="timetable-week" data-pyq-summary></div>
    <div class="timetable-week" data-pyq-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-pyq-kicker]").textContent = PYQ.kicker ?? "";
  panel.querySelector("h2").textContent = PYQ.title ?? "";
  q("[data-pyq-hint]").textContent = PYQ.hint ?? "";
  if (tab && PYQ.tabLabel) tab.textContent = PYQ.tabLabel;
  const form = q("[data-pyq-form]");
  const examSelect = q("[data-pyq-exam]");
  for (const [id, label] of PYQ.examTypes ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    examSelect.append(option);
  }
  const fields = [
    ["subject", PYQ.subjectLabel, PYQ.subjectPlaceholder,
      PYQ.subjectMaxLength],
    ["year", PYQ.yearLabel, PYQ.yearPlaceholder, null],
    ["url", PYQ.urlLabel, PYQ.urlPlaceholder, PYQ.urlMaxLength],
    ["total", PYQ.totalMarksLabel, PYQ.totalMarksPlaceholder, null],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-pyq-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-pyq-${name}]`);
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
  }
  q("[data-pyq-exam-label]").textContent = PYQ.examTypeLabel ?? "";
  form.year.min = PYQ.yearMin ?? 2000;
  form.year.max = PYQ.yearMax ?? 2100;
  form.totalMarks.max = PYQ.totalMarksMax ?? 10000;
  const addButton = q("[data-pyq-add]");
  addButton.textContent = PYQ.addLabel ?? "";
  const cancelButton = q("[data-pyq-cancel]");
  cancelButton.textContent = PYQ.cancelEditLabel ?? "";
  const message = q("[data-pyq-message]");
  const searchRow = q("[data-pyq-search-row]");
  const searchInput = q("[data-pyq-search]");
  q("[data-pyq-search-label]").textContent = PYQ.searchLabel ?? "";
  searchInput.placeholder = PYQ.searchPlaceholder ?? "";
  searchInput.maxLength = PYQ.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", PYQ.searchLabel ?? "");
  const subjectFilterRow = q("[data-pyq-subject-filter]");
  const statusFilterRow = q("[data-pyq-status-filter]");
  const yearFilterRow = q("[data-pyq-year-filter]");
  const summaryBox = q("[data-pyq-summary]");
  const list = q("[data-pyq-list]");

  let papers = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let statusFilter = "all";
  let yearFilter = "all";
  let yearFilterEnabled = true;
  let editingId = null;
  let signature = "";
  const busy = new Set();
  const attemptDrafts = new Map();

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function note(parent, text) {
    const empty = document.createElement("p");
    empty.className = "timetable-empty";
    empty.textContent = text;
    parent.append(empty);
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "timetable-delete";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? PYQ.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }
  function chipRow(row, label, values, active, onPick) {
    row.replaceChildren();
    if (!values.length) { row.hidden = true; return; }
    row.hidden = false;
    const text = document.createElement("span");
    text.textContent = label ?? "";
    row.append(text);
    for (const [value, chipLabel] of values) {
      const chip = actionButton(
        value === active ? `${chipLabel} \u2713` : chipLabel,
        () => { if (value !== active) onPick(value); });
      chip.setAttribute("aria-pressed", String(value === active));
      row.append(chip);
    }
  }
  function scoreText(score, total) {
    const percent = pyqScorePercent(score, total);
    return percent !== null
      ? fill(PYQ.scorePercent, { percent: formatPyqNumber(percent) })
      : fill(PYQ.scoreOnly, { score: formatPyqNumber(score) });
  }

  function renderAttemptForm(paper) {
    const wrap = document.createElement("p");
    wrap.className = "timetable-class";
    const draft = attemptDrafts.get(paper.id) ?? {};
    const inputs = {};
    const specs = [
      ["date", PYQ.attemptDateLabel, "date", draft.date ?? ""],
      ["score", PYQ.attemptScoreLabel, "number", draft.score ?? ""],
      ["time", PYQ.attemptTimeLabel, "number", draft.time ?? ""],
      ["notes", PYQ.attemptNotesLabel, "text", draft.notes ?? ""],
    ];
    for (const [name, label, type, value] of specs) {
      const holder = document.createElement("label");
      const text = document.createElement("span");
      text.textContent = label ?? "";
      const input = document.createElement("input");
      input.type = type;
      input.value = value;
      if (name === "score") { input.min = "0"; input.step = "any"; }
      if (name === "time") {
        input.min = "1";
        input.max = PYQ.timeMinutesMax ?? 1440;
      }
      if (name === "notes") {
        input.placeholder = PYQ.attemptNotesPlaceholder ?? "";
        input.maxLength = PYQ.notesMaxLength ?? 240;
      }
      input.setAttribute("aria-label", label ?? "");
      input.addEventListener("input", () => {
        attemptDrafts.set(paper.id, {
          ...(attemptDrafts.get(paper.id) ?? {}),
          [name]: input.value,
        });
      });
      inputs[name] = input;
      holder.append(text, input);
      wrap.append(holder);
    }
    wrap.append(actionButton(PYQ.logAttemptLabel, async () => {
      const score = Number(inputs.score.value);
      const time = inputs.time.value.trim()
        ? Number(inputs.time.value) : null;
      const notes = inputs.notes.value.trim();
      const today = new Date().toISOString().slice(0, 10);
      if (!inputs.date.value || inputs.date.value > today
          || inputs.score.value.trim() === ""
          || !Number.isFinite(score) || score < 0
          || score > (PYQ.scoreMax ?? 10000)
          || (paper.totalMarks !== null
            && paper.totalMarks !== undefined
            && score > Number(paper.totalMarks))
          || (time !== null && (!Number.isInteger(time)
            || time < 1 || time > (PYQ.timeMinutesMax ?? 1440)))
          || notes.length > (PYQ.notesMaxLength ?? 240)) {
        message.textContent = PYQ.attemptFailed ?? "";
        return;
      }
      const ok = await runAction(`attempt:${paper.id}`,
        RPCS.logAcademicsPyqAttempt, {
          p_paper_id: paper.id,
          p_attempted_on: inputs.date.value,
          p_score: score,
          p_time_minutes: time,
          p_notes: notes,
        }, PYQ.attemptLogged, PYQ.attemptFailed);
      if (ok) attemptDrafts.delete(paper.id);
    }, busy.has(`attempt:${paper.id}`)));
    return wrap;
  }

  function render() {
    form.hidden = !enabled;
    searchRow.hidden = false;
    addButton.textContent = editingId
      ? (PYQ.saveLabel ?? "") : (PYQ.addLabel ?? "");
    cancelButton.hidden = !editingId;
    const presentSubjects = pyqSubjectsPresent(papers);
    if (subjectFilter !== "all"
        && !presentSubjects.includes(subjectFilter)) {
      subjectFilter = "all";
    }
    chipRow(subjectFilterRow, PYQ.subjectFilterLabel,
      presentSubjects.length
        ? [["all", PYQ.allLabel ?? "All"],
          ...presentSubjects.map((subject) => [subject, subject])]
        : [],
      subjectFilter,
      (value) => { subjectFilter = value; render(); });
    chipRow(statusFilterRow, PYQ.statusFilterLabel,
      papers.length ? (PYQ.statuses ?? []) : [],
      statusFilter,
      (value) => { statusFilter = value; render(); });
    const presentYears = pyqYearsPresent(papers);
    if (!yearFilterEnabled || (yearFilter !== "all"
        && !presentYears.includes(Number(yearFilter)))) {
      yearFilter = "all";
    }
    chipRow(yearFilterRow, PYQ.yearFilter?.label,
      yearFilterEnabled && presentYears.length
        ? [["all", PYQ.yearFilter?.allLabel ?? "All years"],
          ...presentYears.map((year) => [String(year), String(year)])]
        : [],
      yearFilter,
      (value) => {
        yearFilter = value;
        render();
        // Count only; never which year was picked.
        void Promise.resolve(supabase.rpc(
          RPCS.recordAcademicsPyqYearFilter)).catch(() => {});
      });
    summaryBox.replaceChildren();
    if (loaded && !failed && papers.length) {
      const head = document.createElement("p");
      head.className = "timetable-class";
      const strong = document.createElement("strong");
      strong.textContent = PYQ.summaryTitle ?? "";
      head.append(strong);
      summaryBox.append(head);
      for (const row of pyqSubjectSummary(papers)) {
        const line = document.createElement("p");
        line.className = "timetable-class";
        line.textContent = fill(PYQ.summaryLine, {
          subject: row.subject,
          attempted: row.attempted,
          papers: row.papers,
          average: row.averageBestPercent !== null
            ? fill(PYQ.scorePercent, {
              percent: formatPyqNumber(row.averageBestPercent) })
            : (PYQ.summaryNoAverage ?? ""),
        });
        summaryBox.append(line);
      }
    }
    list.replaceChildren();
    if (!loaded) { note(list, PYQ.loading ?? ""); return; }
    if (failed && !papers.length) {
      note(list, PYQ.unavailable ?? "");
      return;
    }
    if (!enabled) note(list, PYQ.featureOff ?? "");
    const visible = papers.filter((paper) =>
      pyqMatches(paper, searchQuery, subjectFilter, statusFilter,
        yearFilterEnabled ? yearFilter : "all"));
    if (!visible.length) {
      note(list, papers.length
        ? (PYQ.emptySearch ?? "") : (PYQ.empty ?? ""));
      return;
    }
    for (const paper of visible) {
      const state = pyqPaperState(paper);
      const examLabel = (PYQ.examTypes ?? [])
        .find(([id]) => id === paper.examType)?.[1]
        ?? paper.examType ?? "";
      const head = document.createElement("p");
      head.className = "timetable-class";
      const title = document.createElement("strong");
      title.textContent = fill(PYQ.paperLine, {
        subject: paper.subject ?? "",
        examType: examLabel,
        year: paper.year ?? "",
      });
      head.append(title);
      const status = document.createElement("span");
      status.textContent = fill(PYQ.statusLine, {
        status: PYQ.statusLabels?.[state.status] ?? state.status,
      });
      head.append(status);
      if (paper.totalMarks !== null
          && paper.totalMarks !== undefined) {
        const total = document.createElement("span");
        total.textContent = fill(PYQ.totalMarksLine, {
          total: formatPyqNumber(paper.totalMarks),
        });
        head.append(total);
      }
      if (state.attempts.length) {
        const bestAttempt = state.attempts.reduce((best, attempt) =>
          Number(attempt.score) > Number(best.score)
            ? attempt : best, state.attempts[0]);
        const best = document.createElement("span");
        best.textContent = fill(PYQ.bestLine, {
          best: scoreText(bestAttempt.score, paper.totalMarks),
        });
        const latest = document.createElement("span");
        latest.textContent = fill(PYQ.latestLine, {
          latest: scoreText(state.latestScore, paper.totalMarks),
        });
        head.append(best, latest);
      } else {
        const none = document.createElement("span");
        none.textContent = PYQ.noScoreLine ?? "";
        head.append(none);
      }
      if (paper.url && validPyqUrl(paper.url)) {
        const open = document.createElement("a");
        open.href = paper.url;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = PYQ.openLinkLabel ?? "";
        head.append(open);
      }
      list.append(head);
      if (editingId === paper.id) {
        note(list, PYQ.editingLine ?? "");
      }
      if (state.attempts.length) {
        const attemptsHead = document.createElement("p");
        attemptsHead.className = "timetable-class";
        attemptsHead.textContent = PYQ.attemptsTitle ?? "";
        list.append(attemptsHead);
        for (const attempt of state.attempts) {
          const line = document.createElement("p");
          line.className = "timetable-class";
          const body = document.createElement("span");
          body.textContent = fill(PYQ.attemptLine, {
            date: String(attempt.attemptedOn ?? "").slice(0, 10),
            score: scoreText(attempt.score, paper.totalMarks),
          });
          line.append(body);
          if (attempt.timeMinutes) {
            const time = document.createElement("span");
            time.textContent = fill(PYQ.attemptTimeLine, {
              minutes: attempt.timeMinutes,
            });
            line.append(time);
          }
          if (attempt.notes) {
            const notes = document.createElement("span");
            notes.textContent = attempt.notes;
            line.append(notes);
          }
          line.append(actionButton(PYQ.deleteAttemptLabel,
            () => void runAction(`del-attempt:${attempt.id}`,
              RPCS.deleteAcademicsPyqAttempt,
              { p_attempt_id: attempt.id },
              PYQ.attemptDeleted, PYQ.actionFailed),
            busy.has(`del-attempt:${attempt.id}`)));
          list.append(line);
        }
      }
      const actions = document.createElement("p");
      actions.className = "timetable-class";
      if (enabled) {
        actions.append(actionButton(PYQ.editLabel, () => {
          editingId = paper.id;
          form.subject.value = paper.subject ?? "";
          form.year.value = paper.year ?? "";
          examSelect.value = paper.examType ?? examSelect.value;
          form.url.value = paper.url ?? "";
          form.totalMarks.value = paper.totalMarks ?? "";
          render();
          form.subject.focus();
        }));
      }
      actions.append(actionButton(PYQ.deleteLabel,
        () => void runAction(`delete:${paper.id}`,
          RPCS.deleteAcademicsPyqPaper,
          { p_paper_id: paper.id },
          PYQ.deleted, PYQ.deleteFailed),
        busy.has(`delete:${paper.id}`)));
      list.append(actions);
      if (enabled) list.append(renderAttemptForm(paper));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        hideAll();
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsPyqPapers, { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.papers)
        ? result.papers : [];
      const nextEnabled = result?.enabled !== false;
      const nextYearFilterEnabled =
        result?.yearFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextYearFilterEnabled, next]);
      enabled = nextEnabled;
      yearFilterEnabled = nextYearFilterEnabled;
      papers = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("PYQ tracker could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subject = form.subject.value.trim();
    const year = Number(form.year.value);
    const examType = examSelect.value;
    const url = form.url.value.trim();
    const totalMarks = form.totalMarks.value.trim()
      ? Number(form.totalMarks.value) : null;
    if (!subject
        || subject.length > (PYQ.subjectMaxLength ?? 80)
        || !Number.isInteger(year)
        || year < (PYQ.yearMin ?? 2000)
        || year > (PYQ.yearMax ?? 2100)
        || !(PYQ.examTypes ?? []).some(([id]) => id === examType)
        || (url && (!validPyqUrl(url)
          || url.length > (PYQ.urlMaxLength ?? 500)))
        || (totalMarks !== null && (!Number.isFinite(totalMarks)
          || totalMarks <= 0
          || totalMarks > (PYQ.totalMarksMax ?? 10000)))) {
      message.textContent = PYQ.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = PYQ.addingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveAcademicsPyqPaper, {
        p_paper_id: editingId,
        p_subject: subject,
        p_year: year,
        p_exam_type: examType,
        p_url: url,
        p_total_marks: totalMarks,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = PYQ.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (PYQ.saved ?? "") : (PYQ.added ?? "");
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.academicsPyqLive
        || "academics-pyq-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsPyqPapers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsPyqAttempts },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(PYQ.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
