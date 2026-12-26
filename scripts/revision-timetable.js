// Academics revision timetable planner (v571 BIG): your
// own day-by-day revision plan up to your exam dates,
// weighted by your own syllabus coverage, flashcards
// due, open assignments, marks average and exam planner
// dates. Choose the exam or date range, daily minutes
// and subjects, save the plan, mark sessions done or
// missed, and regenerate the remaining days without
// losing completed sessions. Copy central in
// ACADEMICS.revisionTimetable. Signed-out / feature off
// shows nothing (no sign-in prompt, no public counts,
// no reminders, no ratings); the tab hides with the
// panel.
import { RPCS, ACADEMICS, LIVE } from "./config.js";
import { supabase } from "./supabase.js";
import { icsEscape, icsDate, icsFold } from "./helpers.js";

const RT = ACADEMICS.revisionTimetable ?? {};
const CAL = RT.calendarExport ?? {};
const panel = document.querySelector("#revisionTimetableView");
const tab = document.querySelector("#revisionTimetableTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const parseDate = (value) => {
    const [year, month, day] = String(value ?? "").split("-")
      .map(Number);
    return year && month && day
      ? new Date(year, month - 1, day) : null;
  };
  const isoDate = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  const addDays = (value, days) => {
    const date = parseDate(value);
    if (!date) return value;
    date.setDate(date.getDate() + days);
    return isoDate(date);
  };
  const dateLine = (value) => {
    const date = parseDate(value);
    return date ? date.toLocaleDateString(undefined,
      { weekday: "short", day: "numeric", month: "short",
        year: "numeric" }) : String(value ?? "");
  };
  const todayIso = () => isoDate(new Date());

  // Pure helpers (unit-tested by extraction): a subject
  // weighs more when its syllabus is less covered, more
  // flashcards are due, assignments are open, marks are
  // weaker or its exam is soon.
  function subjectWeight(subject, startDate, cfg) {
    const weights = cfg.weights ?? {};
    let weight = weights.base ?? 10;
    if (Number.isFinite(Number(subject?.syllabusPercent))
        && subject?.syllabusPercent !== null
        && subject?.syllabusPercent !== undefined) {
      weight += Math.max(0, 100 - Number(subject.syllabusPercent))
        * (weights.syllabusGap ?? 0);
    }
    weight += Math.min(Number(subject?.flashcardsDue) || 0,
      weights.flashcardsCap ?? 0) * (weights.flashcardsDue ?? 0);
    weight += Math.min(Number(subject?.assignmentsPending) || 0,
      weights.assignmentsCap ?? 0) * (weights.assignments ?? 0);
    if (subject?.marksAverage !== null
        && subject?.marksAverage !== undefined
        && Number.isFinite(Number(subject.marksAverage))) {
      weight += Math.max(0, 100 - Number(subject.marksAverage))
        * (weights.marksGap ?? 0);
    }
    if (subject?.examDate && startDate) {
      const days = Math.round(
        (parseDate(subject.examDate) - parseDate(startDate))
        / 86400000);
      if (days >= 0 && days <= (weights.examSoonDays ?? 0)) {
        weight += (weights.examSoon ?? 0)
          * (1 - days / ((weights.examSoonDays ?? 1) + 1));
      }
    }
    return weight;
  }
  function sessionFocus(subject, startDate, cfg) {
    const weights = cfg.weights ?? {};
    const parts = [
      [Math.min(Number(subject?.flashcardsDue) || 0,
          weights.flashcardsCap ?? 0)
        * (weights.flashcardsDue ?? 0), cfg.focusFlashcards],
      [subject?.syllabusPercent === null
          || subject?.syllabusPercent === undefined ? 0
          : Math.max(0, 100 - Number(subject.syllabusPercent))
            * (weights.syllabusGap ?? 0), cfg.focusSyllabus],
      [Math.min(Number(subject?.assignmentsPending) || 0,
          weights.assignmentsCap ?? 0)
        * (weights.assignments ?? 0), cfg.focusAssignments],
      [subject?.marksAverage === null
          || subject?.marksAverage === undefined ? 0
          : Math.max(0, 100 - Number(subject.marksAverage))
            * (weights.marksGap ?? 0), cfg.focusMarks],
    ].sort((a, b) => b[0] - a[0]);
    if (parts[0][0] > 0) return parts[0][1] ?? "";
    if (subject?.examDate && startDate
        && Math.round((parseDate(subject.examDate)
          - parseDate(startDate)) / 86400000)
          <= (weights.examSoonDays ?? 0)) {
      return cfg.focusExam ?? "";
    }
    return cfg.focusSteady ?? "";
  }
  // Build sessions day by day: each day's minutes split
  // into session chunks, shared between subjects by
  // weight (weakest / least covered gets most), never
  // scheduling a subject on or after its own exam date.
  // capacityByDate can shrink a day (regeneration).
  function buildRevisionTimetable(input, cfg) {
    const subjects = (input?.subjects ?? [])
      .filter((subject) => subject?.subject);
    const start = parseDate(input?.startDate);
    const end = parseDate(input?.endDate);
    if (!subjects.length || !start || !end || end < start) {
      return [];
    }
    const weighted = subjects.map((subject) => ({
      subject: subject.subject,
      examDate: subject.examDate ?? null,
      weight: subjectWeight(subject, input.startDate, cfg),
      focus: sessionFocus(subject, input.startDate, cfg),
      assigned: 0,
    }));
    const sessions = [];
    let counter = 0;
    for (let day = new Date(start); day <= end;
        day.setDate(day.getDate() + 1)) {
      const date = isoDate(day);
      let capacity = input.capacityByDate?.[date]
        ?? input.dailyMinutes;
      capacity = Math.max(0, Math.min(capacity,
        input.dailyMinutes));
      const chunks = [];
      while (capacity > 0) {
        let chunk = Math.min(cfg.sessionMinutes ?? 45, capacity);
        if (capacity - chunk > 0
            && capacity - chunk < (cfg.minSessionMinutes ?? 20)) {
          chunk = capacity;
        }
        chunks.push(chunk);
        capacity -= chunk;
      }
      let previous = "";
      for (const chunk of chunks) {
        const eligible = weighted.filter((entry) =>
          !entry.examDate || date < entry.examDate);
        if (!eligible.length) break;
        const pool = eligible.length > 1
          ? eligible.filter((entry) =>
              entry.subject !== previous)
          : eligible;
        const pick = [...pool].sort((a, b) =>
          (b.weight / (b.assigned + chunk))
          - (a.weight / (a.assigned + chunk))
          || a.subject.localeCompare(b.subject))[0];
        pick.assigned += chunk;
        previous = pick.subject;
        counter += 1;
        sessions.push({
          id: `${input.idPrefix ?? "s"}-${date}-${counter}`,
          date, subject: pick.subject, minutes: chunk,
          focus: pick.focus, status: "planned",
        });
      }
    }
    return sessions;
  }
  // Regenerate from today: done/missed sessions (and past
  // planned ones) are kept exactly; future planned days
  // are rebuilt with whatever daily minutes completed
  // sessions have not already used.
  function regenerateRevisionTimetable(plan, input, cfg) {
    const today = input?.today ?? todayIso();
    const kept = (plan?.sessions ?? []).filter((session) =>
      session.status !== "planned" || session.date < today);
    const usedByDate = {};
    for (const session of kept) {
      if (session.date >= today
          && session.status !== "planned") {
        usedByDate[session.date] = (usedByDate[session.date] ?? 0)
          + (Number(session.minutes) || 0);
      }
    }
    const startDate = input.startDate > today
      ? input.startDate : today;
    const capacityByDate = {};
    for (const [date, used] of Object.entries(usedByDate)) {
      capacityByDate[date] = Math.max(0,
        input.dailyMinutes - used);
    }
    const fresh = startDate <= input.endDate
      ? buildRevisionTimetable({ ...input, startDate,
          capacityByDate }, cfg)
      : [];
    return [...kept, ...fresh].sort((a, b) =>
      String(a.date).localeCompare(String(b.date))
      || String(a.id).localeCompare(String(b.id)));
  }

  // Calendar export (v572 SMALL): your saved planned
  // sessions as an .ics file, one all-day event per
  // session, same shape as the Dates exports (shared
  // escaping/folding helpers, no reminder alarms).
  // Pure builder (unit-tested by extraction).
  function buildRevisionTimetableIcs(plan, cfg) {
    const planned = [...(plan?.sessions ?? [])]
      .filter((session) => session.status === "planned"
        && session.date)
      .sort((a, b) => String(a.date).localeCompare(String(b.date))
        || String(a.id).localeCompare(String(b.id)));
    const stamp = new Date().toISOString()
      .replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const lines = [
      "BEGIN:VCALENDAR",
      `PRODID:${cfg.prodId}`,
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(cfg.calendarName)}`,
    ];
    planned.forEach((session, index) => {
      const slug = String(session.subject || "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "revision";
      lines.push(
        "BEGIN:VEVENT",
        `UID:${session.date}-${index}-${slug}@${cfg.uidDomain}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(session.date)}`,
        `DTEND;VALUE=DATE:${icsDate(addDays(session.date, 1))}`,
        `SUMMARY:${icsEscape(fill(cfg.eventTitle, {
          subject: session.subject ?? "",
          minutes: session.minutes ?? "",
        }))}`,
        `DESCRIPTION:${icsEscape(fill(cfg.eventDescription, {
          focus: session.focus ?? "",
        }))}`,
        "STATUS:CONFIRMED",
        "END:VEVENT",
      );
    });
    lines.push("END:VCALENDAR");
    return `${lines.map(icsFold).join("\r\n")}\r\n`;
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-rt-kicker></p><h2 data-rt-title></h2></div><p data-rt-hint></p></div>
    <form class="timetable-form" data-rt-form>
      <label><span data-rt-exam-label></span><select data-rt-exam></select></label>
      <label><span data-rt-start-label></span><input type="date" required data-rt-start></label>
      <label><span data-rt-end-label></span><input type="date" required data-rt-end></label>
      <label><span data-rt-daily-label></span><input type="number" required data-rt-daily></label>
      <button type="submit" class="timetable-add" data-rt-generate></button>
      <button type="button" class="timetable-add" data-rt-regenerate hidden></button>
      <button type="button" class="timetable-delete" data-rt-delete hidden></button>
      <button type="button" class="timetable-add" data-rt-calendar hidden></button>
    </form>
    <p class="timetable-status" data-rt-subjects-label></p>
    <div data-rt-subjects></div>
    <form class="timetable-form" data-rt-add-form>
      <label><span data-rt-add-label></span><input data-rt-add-input></label>
      <button type="submit" class="timetable-add" data-rt-add></button>
    </form>
    <p class="timetable-status" data-rt-status role="status"></p>
    <p class="timetable-status" data-rt-summary></p>
    <div class="timetable-week" data-rt-list></div>`;
  const el = (name) => panel.querySelector(`[data-rt-${name}]`);
  el("kicker").textContent = RT.kicker ?? "";
  el("title").textContent = RT.title ?? "";
  el("hint").textContent = RT.hint ?? "";
  el("exam-label").textContent = RT.examLabel ?? "";
  el("start-label").textContent = RT.startLabel ?? "";
  el("end-label").textContent = RT.endLabel ?? "";
  el("daily-label").textContent = RT.dailyLabel ?? "";
  el("subjects-label").textContent = RT.subjectsLabel ?? "";
  el("add-label").textContent = RT.addSubjectLabel ?? "";
  el("add-input").placeholder = RT.addSubjectPlaceholder ?? "";
  el("add-input").maxLength = RT.subjectMaxLength ?? 80;
  el("add").textContent = RT.addSubject ?? "";
  el("generate").textContent = RT.generateLabel ?? "";
  el("regenerate").textContent = RT.regenerateLabel ?? "";
  el("delete").textContent = RT.deleteLabel ?? "";
  el("calendar").textContent = CAL.label ?? "";
  const dailyInput = el("daily");
  dailyInput.min = RT.minDailyMinutes ?? 15;
  dailyInput.max = RT.maxDailyMinutes ?? 720;
  dailyInput.value = RT.defaultDailyMinutes ?? 120;
  el("start").value = todayIso();
  el("end").value = addDays(todayIso(), 13);
  if (tab && RT.tabLabel) tab.textContent = RT.tabLabel;
  const status = el("status");
  const summary = el("summary");
  const list = el("list");
  status.textContent = RT.loading ?? "";

  let subjects = [];
  let plan = null;
  let selected = new Set();
  let extraSubjects = [];
  let counted = false;
  let calendarExportEnabled = false;
  let signature = "";

  const allSubjects = () => {
    const byName = new Map(subjects.map((subject) =>
      [subject.subject.toLowerCase(), subject]));
    for (const name of extraSubjects) {
      if (!byName.has(name.toLowerCase())) {
        byName.set(name.toLowerCase(), { subject: name });
      }
    }
    return [...byName.values()];
  };
  const signalLine = (subject) => {
    const parts = [];
    if (subject.examDate) {
      parts.push(fill(RT.signalExam,
        { date: dateLine(subject.examDate) }));
    }
    if (subject.syllabusPercent !== null
        && subject.syllabusPercent !== undefined) {
      parts.push(fill(RT.signalSyllabus,
        { percent: subject.syllabusPercent }));
    }
    if (Number(subject.flashcardsDue) > 0) {
      parts.push(fill(RT.signalFlashcards,
        { count: subject.flashcardsDue }));
    }
    if (Number(subject.assignmentsPending) > 0) {
      parts.push(fill(RT.signalAssignments,
        { count: subject.assignmentsPending }));
    }
    if (subject.marksAverage !== null
        && subject.marksAverage !== undefined) {
      parts.push(fill(RT.signalMarks,
        { percent: subject.marksAverage }));
    }
    return fill(RT.subjectSignal, {
      subject: subject.subject,
      signals: parts.length ? parts.join(" · ")
        : (RT.signalNone ?? ""),
    });
  };

  function renderSubjects() {
    const host = el("subjects");
    host.replaceChildren();
    const rows = allSubjects();
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = RT.noSubjects ?? "";
      host.append(empty);
      return;
    }
    for (const subject of rows) {
      const row = document.createElement("p");
      row.className = "timetable-class";
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected.has(
        subject.subject.toLowerCase());
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          selected.add(subject.subject.toLowerCase());
        } else {
          selected.delete(subject.subject.toLowerCase());
        }
      });
      const text = document.createElement("span");
      text.textContent = signalLine(subject);
      label.append(checkbox, text);
      row.append(label);
      host.append(row);
    }
  }

  function renderExamOptions() {
    const select = el("exam");
    const current = select.value;
    select.replaceChildren();
    const custom = document.createElement("option");
    custom.value = "";
    custom.textContent = RT.examCustom ?? "";
    select.append(custom);
    for (const subject of subjects) {
      if (!subject.examDate) continue;
      const option = document.createElement("option");
      option.value = subject.subject;
      option.textContent = fill(RT.examOption, {
        subject: subject.subject,
        date: dateLine(subject.examDate),
      });
      select.append(option);
    }
    select.value = [...select.options]
      .some((option) => option.value === current)
      ? current : "";
  }

  function renderPlan() {
    el("regenerate").hidden = !plan;
    el("delete").hidden = !plan;
    el("calendar").hidden = !plan || !calendarExportEnabled;
    list.replaceChildren();
    const sessions = plan?.sessions ?? [];
    summary.textContent = plan ? fill(RT.summaryLine, {
      done: sessions.filter((s) => s.status === "done").length,
      total: sessions.length,
      missed: sessions.filter((s) => s.status === "missed")
        .length,
      minutes: sessions.reduce(
        (sum, s) => sum + (Number(s.minutes) || 0), 0),
      start: dateLine(plan.startDate),
      end: dateLine(plan.endDate),
    }) : "";
    if (!plan) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = RT.empty ?? "";
      list.append(empty);
      return;
    }
    let currentDate = "";
    let block = null;
    for (const session of sessions) {
      if (session.date !== currentDate) {
        currentDate = session.date;
        block = document.createElement("div");
        block.className = "timetable-day";
        const heading = document.createElement("h3");
        heading.textContent = fill(RT.dayLine,
          { date: dateLine(session.date) });
        block.append(heading);
        list.append(block);
      }
      const row = document.createElement("p");
      row.className = "timetable-class";
      const text = document.createElement("span");
      const statusLabel = session.status === "done"
        ? RT.statusDone : session.status === "missed"
          ? RT.statusMissed : RT.statusPlanned;
      text.textContent = `${fill(RT.sessionLine, {
        subject: session.subject,
        minutes: session.minutes,
        focus: session.focus ?? "",
      })} · ${statusLabel}`;
      row.append(text);
      for (const [next, label] of [
        ["done", RT.markDone], ["missed", RT.markMissed],
        ["planned", RT.markPlanned]]) {
        if (session.status === next) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "timetable-add";
        button.textContent = label ?? "";
        button.addEventListener("click", async () => {
          button.disabled = true;
          const { data: result, error } = await supabase.rpc(
            RPCS.setRevisionTimetableSession,
            { p_session_id: session.id, p_status: next });
          if (error || result?.ok === false) {
            status.textContent = RT.markFailed ?? "";
            button.disabled = false;
            return;
          }
          status.textContent = "";
          if (plan && Array.isArray(result.sessions)) {
            plan = { ...plan, sessions: result.sessions };
          }
          signature = "";
          renderPlan();
        });
        row.append(button);
      }
      block.append(row);
    }
  }

  function hideAll() {
    panel.dataset.rtHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  const chosenSubjects = () => allSubjects().filter((subject) =>
    selected.has(subject.subject.toLowerCase()));

  async function savePlan(regenerated) {
    const chosen = chosenSubjects();
    const startDate = el("start").value;
    const endDate = el("end").value;
    const dailyMinutes = Number(dailyInput.value);
    const days = startDate && endDate
      ? Math.round((parseDate(endDate) - parseDate(startDate))
          / 86400000) + 1 : 0;
    if (!chosen.length || chosen.length > (RT.maxSubjects ?? 20)
        || !startDate || !endDate || days < 1
        || days > (RT.maxDays ?? 92)
        || dailyMinutes < (RT.minDailyMinutes ?? 15)
        || dailyMinutes > (RT.maxDailyMinutes ?? 720)) {
      status.textContent = fill(RT.invalidLabel, {
        days: RT.maxDays ?? 92,
        min: RT.minDailyMinutes ?? 15,
        max: RT.maxDailyMinutes ?? 720,
      });
      return;
    }
    const input = {
      subjects: chosen, startDate, endDate, dailyMinutes,
      idPrefix: regenerated ? `g${Date.now().toString(36)}` : "s",
      today: todayIso(),
    };
    const sessions = regenerated && plan
      ? regenerateRevisionTimetable(plan, input, RT)
      : buildRevisionTimetable(input, RT);
    if (!sessions.length) {
      status.textContent = fill(RT.invalidLabel, {
        days: RT.maxDays ?? 92,
        min: RT.minDailyMinutes ?? 15,
        max: RT.maxDailyMinutes ?? 720,
      });
      return;
    }
    const subjectNames = [...new Set([
      ...chosen.map((subject) => subject.subject),
      ...sessions.map((session) => session.subject),
    ])];
    const generate = el("generate");
    const regenerate = el("regenerate");
    generate.disabled = true;
    regenerate.disabled = true;
    generate.textContent = RT.generatingLabel ?? "";
    const { data: result, error } = await supabase.rpc(
      RPCS.saveRevisionTimetable, {
        p_exam_label: el("exam").value || "",
        p_start_date: startDate,
        p_end_date: endDate,
        p_daily_minutes: dailyMinutes,
        p_subjects: subjectNames,
        p_sessions: sessions,
        p_regenerated: regenerated,
      });
    generate.disabled = false;
    regenerate.disabled = false;
    generate.textContent = RT.generateLabel ?? "";
    if (error || result?.ok === false) {
      status.textContent = RT.saveFailed ?? "";
      return;
    }
    plan = {
      examLabel: el("exam").value || "", startDate, endDate,
      dailyMinutes, subjects: subjectNames, sessions,
    };
    status.textContent = regenerated
      ? (RT.regeneratedLabel ?? "") : (RT.savedLabel ?? "");
    signature = "";
    renderPlan();
  }

  el("form").addEventListener("submit", (event) => {
    event.preventDefault();
    void savePlan(false);
  });
  el("regenerate").addEventListener("click", () => {
    void savePlan(true);
  });
  el("delete").addEventListener("click", async () => {
    const button = el("delete");
    button.disabled = true;
    const { data: result, error } = await supabase.rpc(
      RPCS.deleteRevisionTimetable);
    button.disabled = false;
    if (error || result?.ok === false) {
      status.textContent = RT.deleteFailed ?? "";
      return;
    }
    plan = null;
    status.textContent = RT.deletedLabel ?? "";
    signature = "";
    renderPlan();
  });
  el("calendar").addEventListener("click", () => {
    if (!plan || !calendarExportEnabled) return;
    const planned = (plan.sessions ?? [])
      .filter((session) => session.status === "planned");
    if (!planned.length) {
      status.textContent = CAL.noPlannedLabel ?? "";
      return;
    }
    try {
      const blob = new Blob(
        [buildRevisionTimetableIcs(plan, CAL)],
        { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = CAL.fileName ?? "revision-timetable.ics";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url),
        CAL.feedbackMs ?? 2500);
      status.textContent = CAL.doneLabel ?? "";
      // Count only (no subjects/dates); the server counts
      // planned sessions from your own saved plan.
      void Promise.resolve(supabase.rpc(
        RPCS.recordRevisionTimetableCalendarExport))
        .catch(() => {});
    } catch {
      status.textContent = CAL.failedLabel ?? "";
    }
  });
  el("exam").addEventListener("change", (event) => {
    const subject = subjects.find((row) =>
      row.subject === event.target.value);
    if (!subject?.examDate) return;
    selected.add(subject.subject.toLowerCase());
    const until = addDays(subject.examDate, -1);
    el("end").value = until >= el("start").value
      ? until : subject.examDate;
    renderSubjects();
  });
  el("add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = el("add-input");
    const name = input.value.trim().slice(
      0, RT.subjectMaxLength ?? 80);
    if (!name) return;
    if (!allSubjects().some((subject) =>
        subject.subject.toLowerCase() === name.toLowerCase())) {
      extraSubjects = [...extraSubjects, name];
    }
    selected.add(name.toLowerCase());
    input.value = "";
    renderSubjects();
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(
        RPCS.myRevisionTimetable, { p_count_view: !counted });
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      counted = true;
      calendarExportEnabled =
        result?.calendarExportEnabled !== false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      const first = !signature;
      signature = nextSignature;
      subjects = Array.isArray(result?.subjects)
        ? result.subjects : [];
      plan = result?.plan ?? null;
      if (first) {
        selected = new Set((plan?.subjects?.length
          ? plan.subjects
          : subjects.map((subject) => subject.subject))
          .map((name) => String(name).toLowerCase()));
        if (plan) {
          el("start").value = plan.startDate;
          el("end").value = plan.endDate;
          dailyInput.value = plan.dailyMinutes;
        } else if (subjects.some((s) => s.examDate)) {
          const soonest = subjects.filter((s) => s.examDate)
            .sort((a, b) => a.examDate.localeCompare(b.examDate))[0];
          const until = addDays(soonest.examDate, -1);
          if (until >= el("start").value) el("end").value = until;
        }
        status.textContent = "";
      }
      renderExamOptions();
      if (first && plan?.examLabel) {
        el("exam").value = plan.examLabel;
      }
      renderSubjects();
      renderPlan();
    } catch (error) {
      console.warn("Revision timetable could not load.", error);
      if (!counted) status.textContent = RT.failed ?? "";
    }
  }
  void load();
  window.setInterval(() => { void load(); },
    LIVE?.homeTickMs ?? 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void load();
  });
}
