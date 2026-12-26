// Academics revision planner (v471 BIG): own exam/topic spaced
// revision schedule, plain text and private. Sessions sit at
// ACADEMICS.revisionPlanner.intervalsDays before the exam date;
// tick each done as you revise. Copy central in config.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts, no reminders); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const RP = ACADEMICS.revisionPlanner ?? {};
const panel = document.querySelector("#revisionPlannerView");
const tab = document.querySelector("#revisionPlannerTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const intervals = Array.isArray(RP.intervalsDays)
    ? RP.intervalsDays : [];
  const parseDate = (value) => {
    const [year, month, day] = String(value).split("-").map(Number);
    return year && month && day ? new Date(year, month - 1, day) : null;
  };
  const dateLine = (date) => date.toLocaleDateString(undefined,
    { day: "numeric", month: "short", year: "numeric" });
  // Whole days from today (local) to a session date; pure.
  const daysFromToday = (date) => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(),
      now.getDate());
    return Math.round((date - start) / 86400000);
  };
  const whenLine = (date) => {
    const days = daysFromToday(date);
    if (days === 0) return RP.whenToday ?? "";
    if (days === 1) return RP.whenTomorrow ?? "";
    return fill(days > 0 ? RP.whenInDays : RP.whenOverdue,
      { count: Math.abs(days) });
  };
  const sessionsOf = (plan) => intervals.map((offset) => {
    const exam = parseDate(plan.examDate);
    const date = exam
      ? new Date(exam.getFullYear(), exam.getMonth(),
        exam.getDate() - offset)
      : null;
    return { offset, date,
      done: (plan.doneOffsets ?? []).includes(offset) };
  }).filter((session) => session.date)
    .sort((a, b) => a.date - b.date);

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-rp-kicker></p><h2 data-rp-title></h2></div><p data-rp-hint></p></div>
    <form class="timetable-form" data-rp-form>
      <label><span data-rp-subject-label></span><input name="subject" maxlength="${RP.subjectMaxLength ?? 80}" required data-rp-subject></label>
      <label><span data-rp-topic-label></span><input name="topic" maxlength="${RP.topicMaxLength ?? 120}" required data-rp-topic></label>
      <label><span data-rp-date-label></span><input name="examDate" type="date" required data-rp-date></label>
      <button type="submit" class="timetable-add" data-rp-add></button>
    </form>
    <p class="timetable-status" data-rp-status role="status"></p>
    <p class="timetable-status" data-rp-summary></p>
    <div class="timetable-week" data-rp-list></div>`;
  panel.querySelector("[data-rp-kicker]").textContent = RP.kicker ?? "";
  panel.querySelector("[data-rp-title]").textContent = RP.title ?? "";
  panel.querySelector("[data-rp-hint]").textContent = RP.hint ?? "";
  panel.querySelector("[data-rp-subject-label]").textContent =
    RP.subjectLabel ?? "";
  panel.querySelector("[data-rp-subject]").placeholder =
    RP.subjectPlaceholder ?? "";
  panel.querySelector("[data-rp-topic-label]").textContent =
    RP.topicLabel ?? "";
  panel.querySelector("[data-rp-topic]").placeholder =
    RP.topicPlaceholder ?? "";
  panel.querySelector("[data-rp-date-label]").textContent =
    RP.dateLabel ?? "";
  const addButton = panel.querySelector("[data-rp-add]");
  addButton.textContent = RP.addLabel ?? "";
  if (tab && RP.tabLabel) tab.textContent = RP.tabLabel;
  const status = panel.querySelector("[data-rp-status]");
  const summary = panel.querySelector("[data-rp-summary]");
  const list = panel.querySelector("[data-rp-list]");
  let plans = [];

  function hideAll() {
    panel.dataset.rpHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  const sortPlans = () => plans.sort((a, b) =>
    String(a.examDate).localeCompare(String(b.examDate))
    || a.subject.localeCompare(b.subject)
    || a.topic.localeCompare(b.topic));

  function render() {
    list.replaceChildren();
    const all = plans.flatMap(sessionsOf);
    summary.textContent = plans.length ? fill(RP.summaryLine, {
      due: all.filter((s) => !s.done && daysFromToday(s.date) <= 0).length,
      done: all.filter((s) => s.done).length,
      total: all.length,
    }) : "";
    if (!plans.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = RP.empty ?? "";
      list.append(empty);
      return;
    }
    plans.forEach((plan) => {
      const block = document.createElement("div");
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const exam = parseDate(plan.examDate);
      text.textContent = fill(RP.line, {
        subject: plan.subject, topic: plan.topic,
        date: exam ? dateLine(exam) : plan.examDate,
      });
      line.append(text);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = RP.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteRevisionPlan,
          { p_plan_id: plan.id });
        if (error) {
          status.textContent = RP.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        plans = plans.filter((item) => item.id !== plan.id);
        status.textContent = RP.deletedLabel ?? "";
        render();
      });
      line.append(remove);
      block.append(line);

      sessionsOf(plan).forEach((session) => {
        const row = document.createElement("p");
        row.className = "timetable-class";
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = session.done;
        checkbox.addEventListener("change", async () => {
          checkbox.disabled = true;
          const { data: result, error } = await supabase.rpc(
            RPCS.toggleRevisionSession, {
              p_plan_id: plan.id, p_offset_days: session.offset,
              p_done: checkbox.checked,
            });
          if (error || !result?.plan) {
            status.textContent = RP.failedLabel ?? "";
            checkbox.checked = session.done;
            checkbox.disabled = false;
            return;
          }
          status.textContent = "";
          plans = plans.map((item) =>
            item.id === result.plan.id ? result.plan : item);
          sortPlans();
          render();
        });
        const sessionText = document.createElement("span");
        sessionText.textContent = fill(RP.sessionLine, {
          date: dateLine(session.date), when: whenLine(session.date),
        }) + (session.done ? ` · ${RP.sessionDone ?? ""}` : "");
        label.append(checkbox, sessionText);
        row.append(label);
        block.append(row);
      });
      list.append(block);
    });
  }

  panel.querySelector("[data-rp-form]").addEventListener("submit",
    async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const topic = form.topic.value.trim();
      const examDate = form.examDate.value;
      if (plans.some((plan) =>
        plan.subject.toLowerCase() === subject.toLowerCase()
        && plan.topic.toLowerCase() === topic.toLowerCase()
        && plan.examDate === examDate)) {
        status.textContent = RP.alreadyAdded ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = RP.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addRevisionPlan,
        { p_subject: subject, p_topic: topic, p_exam_date: examDate });
      addButton.disabled = false;
      addButton.textContent = RP.addLabel ?? "";
      if (error || !result?.plan) {
        status.textContent = RP.failedLabel ?? "";
        return;
      }
      plans = [...plans, result.plan];
      sortPlans();
      form.reset();
      status.textContent = RP.addedLabel ?? "";
      render();
    });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(
        RPCS.myRevisionPlanner);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      plans = Array.isArray(result?.plans) ? result.plans : [];
      sortPlans();
      render();
    } catch (error) {
      console.warn("Revision planner could not load.", error);
      status.textContent = RP.failedLabel ?? "";
    }
  }
  void load();
}
