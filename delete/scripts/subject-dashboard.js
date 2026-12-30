// Academics subject dashboard: one card per own subject
// combining existing data only (attendance, marks trend, grade
// planner target + latest what-if expected marks, syllabus
// coverage, flashcards due, assignments pending), weakest
// subject named in plain text, subject search on this device.
// Copy central in ACADEMICS.subjectDashboard. Signed-out /
// feature off shows nothing (no sign-in prompt, no public
// counts); the tab hides with the panel.
import { RPCS, ACADEMICS, SITE_SETTING_KEYS, TABLES } from "./config.js";
import { supabase } from "./supabase.js";

const SD = ACADEMICS.subjectDashboard ?? {};
const SDCOPY = SD.copy ?? {};
const panel = document.querySelector("#subjectDashboardView");
const tab = document.querySelector("#subjectDashboardTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const fmt = (value) => {
    const number = Number(value);
    return Number.isFinite(number)
      ? String(Math.round(number * 10) / 10) : "";
  };
  // Pure helpers (unit-tested by extraction): a subject's score
  // is the average of the percentages it has (attendance, marks
  // average, syllabus); weakest needs enough signals.
  function subjectScore(subject) {
    const parts = [
      subject?.attendance?.percent,
      subject?.marks?.averagePercent,
      subject?.syllabus?.percent,
    ].map(Number).filter(Number.isFinite);
    return parts.length
      ? { score: parts.reduce((sum, part) => sum + part, 0)
            / parts.length, signals: parts.length }
      : null;
  }
  function weakestSubject(subjects, minSignals) {
    let weakest = null;
    for (const subject of subjects ?? []) {
      const scored = subjectScore(subject);
      if (!scored || scored.signals < (minSignals ?? 2)) continue;
      if (!weakest || scored.score < weakest.score) {
        weakest = { subject: subject.subject, score: scored.score };
      }
    }
    return weakest;
  }
  function marksDirection(slope, steadyBand, labels) {
    if (slope === null || slope === undefined
        || !Number.isFinite(Number(slope))) return "";
    const value = Number(slope);
    return value > (steadyBand ?? 1) ? labels.improvingLabel
      : value < -(steadyBand ?? 1) ? labels.dippingLabel
        : labels.steadyLabel;
  }
  function subjectLines(subject, gradePlan, cfg, fmtDate) {
    const lines = [];
    lines.push(subject.attendance?.percent !== null
        && subject.attendance?.percent !== undefined
      ? fill(cfg.attendanceLine, {
          percent: fmt(subject.attendance.percent),
          present: subject.attendance.present ?? 0,
          absent: subject.attendance.absent ?? 0 })
      : cfg.attendanceNone ?? "");
    if (subject.marks) {
      const direction = marksDirection(
        subject.marks.slope, cfg.steadyBand, cfg);
      lines.push(direction
        ? fill(cfg.marksLine, { direction,
            latest: fmt(subject.marks.latestPercent),
            average: fmt(subject.marks.averagePercent),
            tests: subject.marks.tests ?? 0 })
        : fill(cfg.marksOneLine, {
            latest: fmt(subject.marks.latestPercent),
            average: fmt(subject.marks.averagePercent),
            tests: subject.marks.tests ?? 0 }));
    } else lines.push(cfg.marksNone ?? "");
    if (gradePlan?.targetCgpa !== null
        && gradePlan?.targetCgpa !== undefined) {
      lines.push(fill(cfg.gradeLine, {
        target: fmt(gradePlan.targetCgpa),
        current: fmt(gradePlan.currentCgpa),
        needed: fmt(gradePlan.neededSgpa),
        credits: fmt(gradePlan.creditsLeft) }));
    }
    if (subject.expectedMarks !== null
        && subject.expectedMarks !== undefined) {
      lines.push(fill(cfg.gradeExpectedLine,
        { marks: fmt(subject.expectedMarks) }));
    }
    lines.push(subject.syllabus?.percent !== null
        && subject.syllabus?.percent !== undefined
      ? fill(cfg.syllabusLine, {
          percent: fmt(subject.syllabus.percent),
          covered: subject.syllabus.covered ?? 0,
          total: subject.syllabus.total ?? 0 })
      : cfg.syllabusNone ?? "");
    lines.push(Number(subject.flashcards?.total) > 0
      ? fill(cfg.flashcardsLine, {
          due: subject.flashcards.due ?? 0,
          total: subject.flashcards.total })
      : cfg.flashcardsNone ?? "");
    const pending = Number(subject.assignments?.pending) || 0;
    if (pending > 0) {
      let line = fill(cfg.assignmentsLine, { pending });
      if (Number(subject.assignments.overdue) > 0) {
        line += fill(cfg.assignmentsOverdueSuffix,
          { overdue: subject.assignments.overdue });
      }
      if (subject.assignments.nextDue) {
        line += fill(cfg.assignmentsNextSuffix,
          { date: fmtDate(subject.assignments.nextDue) });
      }
      lines.push(line);
    } else lines.push(cfg.assignmentsNone ?? "");
    return lines.filter(Boolean);
  }


  // Copy subjects summary (ACADEMICS.subjectDashboard.copy):
  // heading, summary, weakest line, then each subject with the
  // same lines its card shows. Pure (unit-tested by extraction).
  function subjectsSummaryText(subjects, gradePlan, cfg, copyCfg,
      fmtDate) {
    const weakest = weakestSubject(subjects, cfg.minWeakestSignals);
    const due = (subjects ?? []).reduce((sum, subject) =>
      sum + (Number(subject.flashcards?.due) || 0), 0);
    const pending = (subjects ?? []).reduce((sum, subject) =>
      sum + (Number(subject.assignments?.pending) || 0), 0);
    const lines = [copyCfg.heading ?? ""];
    if (subjects?.length) {
      lines.push(fill(cfg.summaryLine,
        { subjects: subjects.length, due, pending }));
    }
    if (weakest) {
      lines.push(fill(cfg.weakestLine,
        { subject: weakest.subject, score: fmt(weakest.score) }));
    }
    for (const subject of subjects ?? []) {
      lines.push("");
      lines.push(fill(copyCfg.subjectHeading,
        { subject: subject.subject }));
      for (const text of subjectLines(subject, gradePlan, cfg,
          fmtDate)) lines.push(text);
    }
    return lines.filter((line, index) =>
      line !== "" || index > 0).join("\n");
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-sd-kicker></p><h2 data-sd-title></h2></div><p data-sd-hint></p></div>
    <p class="timetable-status" data-sd-status role="status"></p>
    <p class="timetable-class" data-sd-summary hidden></p>
    <p class="timetable-class" data-sd-weakest hidden></p>
    <p class="timetable-class" data-sd-copy-row hidden><button type="button" class="timetable-delete" data-sd-copy></button></p>
    <div class="timetable-form" data-sd-search-row hidden>
      <label><span data-sd-search-label></span><input type="search" autocomplete="off" data-sd-search></label>
      <button type="button" class="timetable-add" data-sd-search-clear hidden></button>
    </div>
    <div class="timetable-week" data-sd-list></div>`;
  panel.querySelector("[data-sd-kicker]").textContent = SD.kicker ?? "";
  panel.querySelector("[data-sd-title]").textContent = SD.title ?? "";
  panel.querySelector("[data-sd-hint]").textContent = SD.hint ?? "";
  if (tab && SD.tabLabel) tab.textContent = SD.tabLabel;
  const status = panel.querySelector("[data-sd-status]");
  const summary = panel.querySelector("[data-sd-summary]");
  const weakestLine = panel.querySelector("[data-sd-weakest]");
  const searchRow = panel.querySelector("[data-sd-search-row]");
  const searchInput = panel.querySelector("[data-sd-search]");
  const searchClear = panel.querySelector("[data-sd-search-clear]");
  const list = panel.querySelector("[data-sd-list]");
  const copyRow = panel.querySelector("[data-sd-copy-row]");
  const copyButton = panel.querySelector("[data-sd-copy]");
  copyButton.textContent = SDCOPY.label ?? "";
  let copyEnabled = true;
  panel.querySelector("[data-sd-search-label]").textContent =
    SD.searchLabel ?? "";
  searchInput.placeholder = SD.searchPlaceholder ?? "";
  searchClear.textContent = SD.searchClear ?? "";
  let subjects = [];
  let gradePlan = null;
  let query = "";
  let searchTimer = null, searchCountedKey = "";

  const fmtDate = (value) => new Date(`${value}T00:00:00`)
    .toLocaleDateString("en-IN",
      { day: "numeric", month: "short", year: "numeric" });

  function hideAll() {
    panel.dataset.sdHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function render() {
    const weakest = weakestSubject(subjects, SD.minWeakestSignals);
    const due = subjects.reduce(
      (sum, subject) => sum + (Number(subject.flashcards?.due) || 0), 0);
    const pending = subjects.reduce((sum, subject) =>
      sum + (Number(subject.assignments?.pending) || 0), 0);
    summary.hidden = !subjects.length;
    if (subjects.length) {
      summary.textContent = fill(SD.summaryLine, {
        subjects: subjects.length, due, pending });
    }
    weakestLine.hidden = !weakest;
    if (weakest) {
      weakestLine.textContent = fill(SD.weakestLine, {
        subject: weakest.subject, score: fmt(weakest.score) });
    }
    copyRow.hidden = !copyEnabled || !subjects.length;
    searchRow.hidden = subjects.length < 2;
    searchClear.hidden = !query;
    const shown = query
      ? subjects.filter((subject) => String(subject.subject)
          .toLowerCase().includes(query))
      : subjects;
    list.replaceChildren();
    if (!subjects.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SD.empty ?? "";
      list.append(empty);
      return;
    }
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SD.searchNoMatch ?? "";
      list.append(empty);
      return;
    }
    for (const subject of shown) {
      const card = document.createElement("div");
      card.className = "timetable-day";
      const heading = document.createElement("h3");
      heading.textContent = weakest
          && weakest.subject === subject.subject
        ? `${subject.subject} · ${SD.weakestTag ?? ""}`
        : subject.subject;
      card.append(heading);
      for (const text of subjectLines(subject, gradePlan, SD, fmtDate)) {
        const line = document.createElement("p");
        line.className = "timetable-class";
        line.textContent = text;
        card.append(line);
      }
      list.append(card);
    }
  }
  copyButton.addEventListener("click", async () => {
    if (!copyEnabled || !subjects.length) return;
    try {
      await navigator.clipboard.writeText(subjectsSummaryText(
        subjects, gradePlan, SD, SDCOPY, fmtDate));
      copyButton.textContent = SDCOPY.copiedLabel ?? "";
      void supabase.rpc(RPCS.recordSubjectDashboardCopy,
        { p_subjects: subjects.length }).then(() => {}, () => {});
    } catch {
      copyButton.textContent = SDCOPY.failedLabel ?? "";
    }
    window.setTimeout(() => {
      copyButton.textContent = SDCOPY.label ?? "";
    }, SDCOPY.feedbackMs ?? 2500);
  });
  searchInput.addEventListener("input", () => {
    query = searchInput.value.trim().toLowerCase();
    render();
    window.clearTimeout(searchTimer);
    if (!query || query === searchCountedKey) return;
    searchTimer = window.setTimeout(() => {
      searchCountedKey = query;
      void supabase.rpc(RPCS.recordSubjectDashboardSearch)
        .then(() => {}, () => {});
    }, SD.searchDebounceMs ?? 900);
  });
  searchClear.addEventListener("click", () => {
    searchInput.value = "";
    query = "";
    render();
    searchInput.focus();
  });

  async function load() {
    status.textContent = SD.loading ?? "";
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const [{ data: result, error }, copySetting] =
        await Promise.all([
          supabase.rpc(RPCS.mySubjectDashboard),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS.subjectDashboardCopyEnabled)
            .maybeSingle(),
        ]);
      copyEnabled = copySetting?.data?.value !== "false";
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      subjects = Array.isArray(result?.subjects) ? result.subjects : [];
      gradePlan = result?.gradePlan ?? null;
      status.textContent = "";
      render();
    } catch (error) {
      console.warn("Subject dashboard could not load.", error);
      status.textContent = SD.failed ?? "";
    }
  }
  void load();
}
