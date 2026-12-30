// Academics exam planner: own subjects with an exam date and a
// syllabus checklist, plain text and private. Copy central in
// ACADEMICS.examPlanner. Signed-out / feature off shows nothing (no
// sign-in prompt, no public counts, no reminders); the tab hides
// with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const EP = ACADEMICS.examPlanner ?? {};
const panel = document.querySelector("#examPlannerView");
const tab = document.querySelector("#examPlannerTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Whole days from today (local) to the exam date; pure.
  const daysUntil = (examDate, today = new Date()) => {
    const start = new Date(today.getFullYear(), today.getMonth(),
      today.getDate());
    const [year, month, day] = String(examDate).split("-").map(Number);
    if (!year || !month || !day) return null;
    return Math.round(
      (new Date(year, month - 1, day) - start) / 86400000);
  };
  const whenLine = (examDate) => {
    const days = daysUntil(examDate);
    if (days === null) return "";
    if (days === 0) return EP.whenToday ?? "";
    if (days === 1) return EP.whenTomorrow ?? "";
    if (days === -1) return EP.whenYesterday ?? "";
    return fill(days > 0 ? EP.whenInDays : EP.whenDaysAgo,
      { count: Math.abs(days) });
  };
  const dateLine = (examDate) => {
    const [year, month, day] = String(examDate).split("-").map(Number);
    if (!year || !month || !day) return String(examDate ?? "");
    return new Date(year, month - 1, day).toLocaleDateString(undefined,
      { day: "numeric", month: "short", year: "numeric" });
  };

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-ep-kicker></p><h2 data-ep-title></h2></div><p data-ep-hint></p></div>
    <form class="timetable-form" data-ep-form>
      <label><span data-ep-subject-label></span><input name="subject" maxlength="${EP.subjectMaxLength ?? 80}" required data-ep-subject></label>
      <label><span data-ep-date-label></span><input name="examDate" type="date" required data-ep-date></label>
      <button type="submit" class="timetable-add" data-ep-add></button>
    </form>
    <p class="timetable-status" data-ep-status role="status"></p>
    <div data-ep-countdown></div>
    <p><button type="button" class="timetable-delete" data-ep-sort hidden></button></p>
    <div class="timetable-week" data-ep-list></div>`;
  panel.querySelector("[data-ep-kicker]").textContent = EP.kicker ?? "";
  panel.querySelector("[data-ep-title]").textContent = EP.title ?? "";
  panel.querySelector("[data-ep-hint]").textContent = EP.hint ?? "";
  panel.querySelector("[data-ep-subject-label]").textContent =
    EP.subjectLabel ?? "";
  panel.querySelector("[data-ep-subject]").placeholder =
    EP.subjectPlaceholder ?? "";
  panel.querySelector("[data-ep-date-label]").textContent =
    EP.dateLabel ?? "";
  const addButton = panel.querySelector("[data-ep-add]");
  addButton.textContent = EP.addLabel ?? "";
  if (tab && EP.tabLabel) tab.textContent = EP.tabLabel;
  const status = panel.querySelector("[data-ep-status]");
  const list = panel.querySelector("[data-ep-list]");
  const sortButton = panel.querySelector("[data-ep-sort]");
  let subjects = [];
  // Sort by date (EP.sort): soonest first by default, plain-text
  // toggle to latest first. Counted once per visit; the order
  // itself is never stored anywhere.
  const countdownBox = panel.querySelector("[data-ep-countdown]");
  let countdownEnabled = true;
  let countdownCounted = false;
  let countdownCopyEnabled = true;
  let sortLatestFirst = false;
  let sortEnabled = true;
  let sortCounted = false;
  const syncSortButton = () => {
    if (!sortButton) return;
    sortButton.hidden = !sortEnabled || !subjects.length;
    sortButton.textContent = fill(EP.sort?.labels?.button, {
      order: sortLatestFirst
        ? (EP.sort?.labels?.latest ?? "")
        : (EP.sort?.labels?.soonest ?? ""),
    });
  };

  function hideAll() {
    panel.dataset.epHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  const sortSubjects = () => subjects.sort((a, b) => {
    const byDate = String(a.examDate).localeCompare(String(b.examDate));
    return (sortLatestFirst && sortEnabled ? -byDate : byDate)
      || a.subject.localeCompare(b.subject);
  });
  sortButton?.addEventListener("click", () => {
    sortLatestFirst = !sortLatestFirst;
    sortSubjects();
    syncSortButton();
    render();
    if (!sortCounted) {
      sortCounted = true;
      void supabase.rpc(RPCS.recordExamPlannerSort);
    }
  });
  const replaceSubject = (row) => {
    subjects = subjects.map((item) => item.id === row.id ? row : item);
    sortSubjects();
    render();
  };

  // Exam countdown board (EP.countdown): own upcoming exams
  // grouped by how soon, checklist progress and pace. Plain
  // text, built on this device; a view is counted once per
  // visit with only how many exams were shown.
  function renderCountdown() {
    if (!countdownBox) return;
    countdownBox.replaceChildren();
    const CD = EP.countdown ?? {};
    if (!countdownEnabled) return;
    const upcoming = subjects
      .map((row) => ({ row, days: daysUntil(row.examDate) }))
      .filter((item) => item.days !== null && item.days >= 0)
      .sort((a, b) => a.days - b.days
        || a.row.subject.localeCompare(b.row.subject));
    const heading = document.createElement("h3");
    heading.textContent = CD.title ?? "";
    countdownBox.append(heading);
    const hint = document.createElement("p");
    hint.className = "timetable-empty";
    hint.textContent = CD.hint ?? "";
    countdownBox.append(hint);
    if (!upcoming.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = CD.empty ?? "";
      countdownBox.append(empty);
      return;
    }
    const topicsOf = (row) =>
      Array.isArray(row.topics) ? row.topics : [];
    const leftOf = (row) =>
      topicsOf(row).filter((topic) => !topic.done).length;
    const copyLines = [CD.copy?.titleLine ?? CD.title ?? ""];
    const next = upcoming[0];
    const nextLine = document.createElement("p");
    nextLine.className = "timetable-class";
    nextLine.textContent = fill(CD.nextLine, {
      subject: next.row.subject, date: dateLine(next.row.examDate),
      when: whenLine(next.row.examDate),
    });
    countdownBox.append(nextLine);
    copyLines.push(nextLine.textContent);
    const weekDays = CD.weekDays ?? 7;
    const summary = document.createElement("p");
    summary.className = "timetable-class";
    summary.textContent = fill(CD.summaryLine, {
      exams: upcoming.length,
      week: upcoming.filter((item) => item.days <= weekDays).length,
      weekDays,
      topicsLeft: upcoming.reduce(
        (sum, item) => sum + leftOf(item.row), 0),
    });
    countdownBox.append(summary);
    copyLines.push(summary.textContent);
    let floor = -1;
    for (const group of CD.groups ?? []) {
      const rows = upcoming.filter((item) => item.days > floor
        && (group.maxDays === null || group.maxDays === undefined
          || item.days <= group.maxDays));
      if (group.maxDays !== null && group.maxDays !== undefined)
        floor = group.maxDays;
      if (!rows.length) continue;
      const label = document.createElement("p");
      label.className = "timetable-class";
      const strong = document.createElement("strong");
      strong.textContent = group.label ?? "";
      label.append(strong);
      countdownBox.append(label);
      copyLines.push("", `${group.label ?? ""}:`);
      rows.forEach(({ row, days }) => {
        const topics = topicsOf(row);
        const done = topics.length - leftOf(row);
        const left = leftOf(row);
        const line = document.createElement("p");
        line.className = "timetable-class";
        const main = document.createElement("span");
        main.textContent = fill(CD.line, {
          subject: row.subject, date: dateLine(row.examDate),
          when: whenLine(row.examDate),
        });
        const detail = document.createElement("span");
        detail.textContent = !topics.length
          ? (CD.noTopicsLine ?? "")
          : left === 0 ? (CD.allDoneLine ?? "")
          : `${fill(CD.progressLine, {
              done, total: topics.length,
              pct: Math.round((done / topics.length) * 100), left,
            })} \u00b7 ${days === 0
              ? fill(CD.paceTodayLine, { left })
              : fill(CD.paceLine,
                  { pace: Math.ceil(left / days) })}`;
        line.append(main, detail);
        countdownBox.append(line);
        copyLines.push(`- ${main.textContent} \u00b7 ${detail.textContent}`);
      });
    }
    if (countdownCopyEnabled && CD.copy) {
      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "timetable-delete";
      copyButton.textContent = CD.copy.button ?? "";
      copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(copyLines.join("\n"));
          copyButton.textContent = CD.copy.copied ?? "";
          void supabase.rpc(RPCS.recordExamCountdownCopy,
            { p_count: upcoming.length }).then(() => {}, () => {});
        } catch {
          copyButton.textContent = CD.copy.failed ?? "";
        }
        setTimeout(() => {
          copyButton.textContent = CD.copy.button ?? "";
        }, CD.copy.feedbackMs ?? 2000);
      });
      const copyRow = document.createElement("p");
      copyRow.append(copyButton);
      countdownBox.append(copyRow);
    }
    if (!countdownCounted) {
      countdownCounted = true;
      void supabase.rpc(RPCS.recordExamCountdownView,
        { p_count: upcoming.length }).then(() => {}, () => {});
    }
  }

  function render() {
    syncSortButton();
    renderCountdown();
    list.replaceChildren();
    if (!subjects.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = EP.empty ?? "";
      list.append(empty);
      return;
    }
    subjects.forEach((row) => {
      const topics = Array.isArray(row.topics) ? row.topics : [];
      const done = topics.filter((topic) => topic.done).length;
      const block = document.createElement("div");

      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      text.textContent = fill(EP.line, {
        subject: row.subject, date: dateLine(row.examDate),
        when: whenLine(row.examDate),
      });
      line.append(text);
      const progress = document.createElement("span");
      progress.textContent = topics.length
        ? fill(EP.progressLine, { done, total: topics.length })
        : (EP.noTopics ?? "");
      line.append(progress);
      const dateInput = document.createElement("input");
      dateInput.type = "date";
      dateInput.value = row.examDate;
      dateInput.setAttribute("aria-label",
        fill(EP.changeDateLabel, { subject: row.subject }));
      dateInput.addEventListener("change", async () => {
        if (!dateInput.value || dateInput.value === row.examDate) return;
        dateInput.disabled = true;
        const { data: result, error } = await supabase.rpc(
          RPCS.updateExamSubjectDate,
          { p_subject_id: row.id, p_exam_date: dateInput.value });
        if (error || !result?.subject) {
          status.textContent = EP.failedLabel ?? "";
          dateInput.disabled = false;
          dateInput.value = row.examDate;
          return;
        }
        status.textContent = EP.dateSavedLabel ?? "";
        replaceSubject(result.subject);
      });
      line.append(dateInput);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = EP.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteExamSubject,
          { p_subject_id: row.id });
        if (error) {
          status.textContent = EP.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        subjects = subjects.filter((item) => item.id !== row.id);
        status.textContent = EP.deletedLabel ?? "";
        render();
      });
      line.append(remove);
      block.append(line);

      topics.forEach((topic) => {
        const topicLine = document.createElement("p");
        topicLine.className = "timetable-class";
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(topic.done);
        checkbox.addEventListener("change", async () => {
          checkbox.disabled = true;
          const { data: result, error } = await supabase.rpc(
            RPCS.toggleExamTopic, {
              p_subject_id: row.id, p_topic_id: topic.id,
              p_done: checkbox.checked,
            });
          if (error || !result?.subject) {
            status.textContent = EP.failedLabel ?? "";
            checkbox.checked = Boolean(topic.done);
            checkbox.disabled = false;
            return;
          }
          status.textContent = "";
          replaceSubject(result.subject);
        });
        const topicText = document.createElement("span");
        topicText.textContent = topic.label;
        label.append(checkbox, topicText);
        topicLine.append(label);
        const removeTopic = document.createElement("button");
        removeTopic.type = "button";
        removeTopic.className = "timetable-delete";
        removeTopic.textContent = EP.deleteTopicLabel ?? "";
        removeTopic.setAttribute("aria-label",
          fill(EP.deleteTopicAria, { topic: topic.label }));
        removeTopic.addEventListener("click", async () => {
          removeTopic.disabled = true;
          const { data: result, error } = await supabase.rpc(
            RPCS.deleteExamTopic,
            { p_subject_id: row.id, p_topic_id: topic.id });
          if (error || !result?.subject) {
            status.textContent = EP.deleteFailedLabel ?? "";
            removeTopic.disabled = false;
            return;
          }
          status.textContent = "";
          replaceSubject(result.subject);
        });
        topicLine.append(removeTopic);
        block.append(topicLine);
      });

      const topicForm = document.createElement("form");
      topicForm.className = "timetable-form";
      const topicLabel = document.createElement("label");
      const topicLabelText = document.createElement("span");
      topicLabelText.textContent = EP.topicLabel ?? "";
      const topicInput = document.createElement("input");
      topicInput.maxLength = EP.topicMaxLength ?? 120;
      topicInput.required = true;
      topicInput.placeholder = EP.topicPlaceholder ?? "";
      topicLabel.append(topicLabelText, topicInput);
      const topicButton = document.createElement("button");
      topicButton.type = "submit";
      topicButton.className = "timetable-add";
      topicButton.textContent = EP.addTopicLabel ?? "";
      topicForm.append(topicLabel, topicButton);
      topicForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const labelText = topicInput.value.trim();
        if (!labelText) return;
        if (topics.some((topic) =>
          topic.label.toLowerCase() === labelText.toLowerCase())) {
          status.textContent = EP.topicAlreadyAdded ?? "";
          return;
        }
        topicButton.disabled = true;
        topicButton.textContent = EP.addingLabel ?? "";
        const { data: result, error } = await supabase.rpc(
          RPCS.addExamTopic,
          { p_subject_id: row.id, p_label: labelText });
        if (error || !result?.subject) {
          status.textContent = EP.failedLabel ?? "";
          topicButton.disabled = false;
          topicButton.textContent = EP.addTopicLabel ?? "";
          return;
        }
        status.textContent = "";
        replaceSubject(result.subject);
      });
      block.append(topicForm);
      list.append(block);
    });
  }

  panel.querySelector("[data-ep-form]").addEventListener("submit",
    async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const examDate = form.examDate.value;
      if (subjects.some((row) =>
        row.subject.toLowerCase() === subject.toLowerCase()
        && row.examDate === examDate)) {
        status.textContent = EP.alreadyAdded ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = EP.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addExamSubject,
        { p_subject: subject, p_exam_date: examDate });
      addButton.disabled = false;
      addButton.textContent = EP.addLabel ?? "";
      if (error || !result?.subject) {
        status.textContent = EP.failedLabel ?? "";
        return;
      }
      subjects = [...subjects, result.subject];
      sortSubjects();
      form.reset();
      status.textContent = EP.addedLabel ?? "";
      render();
    });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(RPCS.myExamPlanner);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      sortEnabled = result?.sortEnabled !== false;
      countdownEnabled = result?.countdownEnabled !== false;
      countdownCopyEnabled = result?.countdownCopyEnabled !== false;
      subjects = Array.isArray(result?.subjects) ? result.subjects : [];
      sortSubjects();
      render();
    } catch (error) {
      console.warn("Exam planner could not load.", error);
      status.textContent = EP.failedLabel ?? "";
    }
  }
  void load();
}
