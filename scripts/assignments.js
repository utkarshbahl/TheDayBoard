// Academics assignment tracker: own assignments (subject, title,
// due date, status), plain text and private. Copy central in
// ACADEMICS.assignments. Signed-out / feature off shows nothing
// (no sign-in prompt, no public counts); the tab hides with the
// panel. No reminders.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const AS = ACADEMICS.assignments ?? {};
const STATUSES = Array.isArray(AS.statuses) ? AS.statuses : [];
const panel = document.querySelector("#assignmentsView");
const tab = document.querySelector("#assignmentsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const istToday = () => new Intl.DateTimeFormat("en-CA",
    { timeZone: "Asia/Kolkata" }).format(new Date());
  const statusLabel = (id) =>
    STATUSES.find((status) => status.id === id)?.label ?? id;
  // Pure order (unit-tested by extraction): open assignments by
  // due date first, done ones last (also by due date).
  function sortAssignments(entries) {
    return [...entries].sort((a, b) =>
      Number(a.status === "done") - Number(b.status === "done")
      || String(a.dueOn).localeCompare(String(b.dueOn))
      || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  }
  // Pure due wording (unit-tested by extraction).
  function dueWhen(dueOn, today) {
    const days = Math.round(
      (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`))
      / 86400000);
    if (days === 0) return AS.whenToday ?? "";
    if (days === 1) return AS.whenTomorrow ?? "";
    if (days === -1) return AS.whenYesterday ?? "";
    return days > 1
      ? fill(AS.whenInDays, { count: days })
      : fill(AS.whenDaysAgo, { count: -days });
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-as-kicker></p><h2></h2></div><p data-as-hint></p></div>
    <form class="timetable-form" data-as-form>
      <label><span data-as-subject-label></span><input name="subject" required data-as-subject></label>
      <label><span data-as-title-label></span><input name="title" required data-as-title></label>
      <label><span data-as-due-label></span><input name="due" type="date" required data-as-due></label>
      <label><span data-as-status-label></span><select name="status" data-as-status></select></label>
      <button type="submit" class="timetable-add" data-as-add></button>
    </form>
    <p class="timetable-status" data-as-message role="status"></p>
    <p class="timetable-class" data-as-filter hidden></p>
    <p class="timetable-class" data-as-summary hidden></p>
    <p class="timetable-class" data-as-overdue hidden></p>
    <p class="timetable-class" data-as-export-row hidden><button type="button" class="timetable-add" data-as-export></button></p>
    <div class="timetable-week" data-as-list></div>`;
  panel.querySelector("[data-as-kicker]").textContent = AS.kicker ?? "";
  panel.querySelector("h2").textContent = AS.title ?? "";
  panel.querySelector("[data-as-hint]").textContent = AS.hint ?? "";
  panel.querySelector("[data-as-subject-label]").textContent =
    AS.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-as-subject]");
  subjectInput.placeholder = AS.subjectPlaceholder ?? "";
  subjectInput.maxLength = AS.subjectMaxLength ?? 80;
  panel.querySelector("[data-as-title-label]").textContent =
    AS.titleLabel ?? "";
  const titleInput = panel.querySelector("[data-as-title]");
  titleInput.placeholder = AS.titlePlaceholder ?? "";
  titleInput.maxLength = AS.titleMaxLength ?? 160;
  panel.querySelector("[data-as-due-label]").textContent = AS.dueLabel ?? "";
  panel.querySelector("[data-as-status-label]").textContent =
    AS.statusLabel ?? "";
  const statusSelect = panel.querySelector("[data-as-status]");
  STATUSES.forEach((status) => {
    const option = document.createElement("option");
    option.value = status.id;
    option.textContent = status.label;
    statusSelect.append(option);
  });
  const addButton = panel.querySelector("[data-as-add]");
  addButton.textContent = AS.addLabel ?? "";
  if (tab && AS.tabLabel) tab.textContent = AS.tabLabel;
  const message = panel.querySelector("[data-as-message]");
  const summary = panel.querySelector("[data-as-summary]");
  const list = panel.querySelector("[data-as-list]");
  const filterRow = panel.querySelector("[data-as-filter]");
  const overdueLine = panel.querySelector("[data-as-overdue]");
  const exportRow = panel.querySelector("[data-as-export-row]");
  const exportButton = panel.querySelector("[data-as-export]");
  const EXPORT = AS.export ?? {};
  let exportEnabled = true;
  let exportFeedbackTimer = null;
  // Pure overdue summary (unit-tested by extraction): open only.
  function assignmentSummary(list_, today) {
    const open = list_.filter((e) => e.status !== "done");
    const days = (dueOn) => Math.round(
      (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`))
      / 86400000);
    return {
      overdue: open.filter((e) => days(e.dueOn) < 0).length,
      dueToday: open.filter((e) => days(e.dueOn) === 0).length,
      dueWeek: open.filter((e) => days(e.dueOn) > 0
        && days(e.dueOn) <= (EXPORT.weekDays ?? 7)).length,
      open: open.length,
    };
  }
  const icsEscape = (value) => String(value ?? "")
    .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
  const icsFold = (line) => {
    const chars = Array.from(line);
    if (chars.length <= 75) return line;
    const parts = [chars.slice(0, 75).join("")];
    for (let at = 75; at < chars.length; at += 74) {
      parts.push(` ${chars.slice(at, at + 74).join("")}`);
    }
    return parts.join("\r\n");
  };
  // Pure .ics builder (unit-tested by extraction): one all-day
  // event per open assignment, DTEND the day after (exclusive),
  // no reminders.
  function buildAssignmentsIcs(list_, stamp) {
    const lines = ["BEGIN:VCALENDAR", `PRODID:${EXPORT.prodId}`,
      "VERSION:2.0", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(EXPORT.calendarName)}`];
    list_.filter((e) => e.status !== "done").forEach((entry, index) => {
      const end = new Date(Date.parse(`${entry.dueOn}T00:00:00Z`) + 86400000)
        .toISOString().slice(0, 10).replaceAll("-", "");
      lines.push("BEGIN:VEVENT",
        `UID:assignment-${entry.id ?? index}@${EXPORT.uidDomain}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${String(entry.dueOn).replaceAll("-", "")}`,
        `DTEND;VALUE=DATE:${end}`,
        `SUMMARY:${icsEscape(fill(EXPORT.eventTitle,
          { subject: entry.subject, title: entry.title }))}`,
        `DESCRIPTION:${icsEscape(fill(EXPORT.eventDescription,
          { status: statusLabel(entry.status) }))}`,
        "STATUS:CONFIRMED", "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return `${lines.map(icsFold).join("\r\n")}\r\n`;
  }
  exportButton.addEventListener("click", () => {
    const open = entries.filter((e) => e.status !== "done");
    if (!exportEnabled || !open.length) return;
    const showFeedback = (label) => {
      exportButton.textContent = label;
      clearTimeout(exportFeedbackTimer);
      exportFeedbackTimer = setTimeout(() => {
        exportFeedbackTimer = null;
        exportButton.textContent = EXPORT.buttonLabel ?? "";
      }, EXPORT.feedbackMs ?? 2500);
    };
    try {
      const stamp = new Date().toISOString()
        .replace(/[-:]/g, "").replace(/\.\d{3}/, "");
      const blob = new Blob([buildAssignmentsIcs(entries, stamp)],
        { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = EXPORT.fileName ?? "assignments.ics";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), EXPORT.feedbackMs ?? 2500);
      showFeedback(EXPORT.doneLabel ?? "");
      void supabase.rpc(RPCS.recordAssignmentsExport,
        { p_rows: open.length }).catch(() => {});
    } catch {
      showFeedback(EXPORT.failedLabel ?? "");
    }
  });
  const FILTER = AS.filter ?? {};
  const FILTER_OPTIONS = Array.isArray(FILTER.options) ? FILTER.options : [];
  let entries = [];
  let filterEnabled = true;
  let activeFilter = FILTER.defaultId ?? "all";
  // Pure filter (unit-tested by extraction).
  function filterAssignments(list_, filterId) {
    if (filterId === "open") return list_.filter((e) => e.status !== "done");
    if (["todo", "doing", "done"].includes(filterId)) {
      return list_.filter((e) => e.status === filterId);
    }
    return [...list_];
  }
  function renderFilter() {
    filterRow.hidden = !filterEnabled || !entries.length;
    filterRow.replaceChildren();
    if (filterRow.hidden) return;
    FILTER_OPTIONS.forEach((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timetable-add";
      button.textContent = option.label
        + (option.id === activeFilter ? (FILTER.activeSuffix ?? "") : "");
      button.addEventListener("click", () => {
        activeFilter = option.id;
        void supabase.rpc(RPCS.recordAssignmentsFilter,
          { p_filter: option.id });
        render();
      });
      filterRow.append(button);
    });
  }

  function hideAll() {
    panel.dataset.assignmentsHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  function render() {
    entries = sortAssignments(entries);
    renderFilter();
    const visible = filterEnabled
      ? filterAssignments(entries, activeFilter) : entries;
    summary.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(AS.summaryLine, {
        open: entries.filter((entry) => entry.status !== "done").length,
        done: entries.filter((entry) => entry.status === "done").length,
      });
    }
    const counts = assignmentSummary(entries, istToday());
    overdueLine.hidden = !exportEnabled || !entries.length;
    if (!overdueLine.hidden) {
      overdueLine.textContent = fill(EXPORT.summaryLine, counts);
    }
    exportRow.hidden = !exportEnabled || !counts.open;
    if (!exportFeedbackTimer) {
      exportButton.textContent = EXPORT.buttonLabel ?? "";
    }
    list.replaceChildren();
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = entries.length
        ? (FILTER.emptyFiltered ?? AS.empty ?? "") : (AS.empty ?? "");
      list.append(empty);
      return;
    }
    visible.forEach((entry) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const when = new Date(`${entry.dueOn}T00:00:00Z`)
        .toLocaleDateString(undefined,
          { day: "numeric", month: "short", timeZone: "UTC" });
      text.textContent = fill(AS.line, {
        subject: entry.subject, title: entry.title, date: when,
        when: dueWhen(entry.dueOn, istToday()),
        status: statusLabel(entry.status),
      });
      line.append(text);
      STATUSES.filter((status) => status.id !== entry.status)
        .forEach((status) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "timetable-add";
          button.textContent = status.label;
          button.addEventListener("click", async () => {
            button.disabled = true;
            const { data: result, error } = await supabase.rpc(
              RPCS.setAssignmentStatus,
              { p_id: entry.id, p_status: status.id });
            if (error || !result?.entry) {
              message.textContent = AS.failedLabel ?? "";
              button.disabled = false;
              return;
            }
            entries = entries.map((item) =>
              item.id === entry.id ? result.entry : item);
            message.textContent = AS.statusSavedLabel ?? "";
            render();
          });
          line.append(button);
        });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = AS.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteAssignment,
          { p_id: entry.id });
        if (error) {
          message.textContent = AS.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        entries = entries.filter((item) => item.id !== entry.id);
        message.textContent = AS.deletedLabel ?? "";
        render();
      });
      line.append(remove);
      list.append(line);
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(RPCS.myAssignments);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      filterEnabled = result?.filterEnabled !== false;
      exportEnabled = result?.exportEnabled !== false;
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Assignments could not load.", error);
      message.textContent = AS.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-as-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const title = form.title.value.trim();
      const due = form.due.value;
      const status = form.status.value;
      if (!subject || !title || !due
          || !STATUSES.some((item) => item.id === status)) {
        message.textContent = AS.failedLabel ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = AS.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addAssignment, {
          p_subject: subject, p_title: title,
          p_due_on: due, p_status: status,
        });
      addButton.disabled = false;
      addButton.textContent = AS.addLabel ?? "";
      if (error || !result?.entry) {
        message.textContent = AS.failedLabel ?? "";
        return;
      }
      entries = [result.entry, ...entries];
      form.reset();
      message.textContent = AS.addedLabel ?? "";
      render();
    });

  void load();
}
