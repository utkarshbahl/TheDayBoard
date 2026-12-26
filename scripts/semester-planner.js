// Academics semester planner: own planned courses per semester
// (course, optional code, credits), plain text and private. Copy
// central in ACADEMICS.semesterPlanner. Signed-out / feature off
// shows nothing (no sign-in prompt, no public counts); the tab
// hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const SP = ACADEMICS.semesterPlanner ?? {};
const panel = document.querySelector("#semesterPlannerView");
const tab = document.querySelector("#semesterPlannerTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): group by semester
  // with credit totals, trim trailing .0.
  function formatCredits(value) {
    const number = Number(value) || 0;
    return Number.isInteger(number) ? String(number)
      : String(Math.round(number * 100) / 100);
  }
  function groupSemesterCourses(entries) {
    const groups = new Map();
    [...entries].sort((a, b) =>
      (Number(a.semester) - Number(b.semester))
      || String(a.course).localeCompare(String(b.course)))
      .forEach((entry) => {
        const semester = Number(entry.semester);
        if (!groups.has(semester)) groups.set(semester, []);
        groups.get(semester).push(entry);
      });
    return [...groups.entries()].map(([semester, courses]) => ({
      semester, courses,
      credits: courses.reduce(
        (sum, entry) => sum + (Number(entry.credits) || 0), 0),
    }));
  }
  function semesterPlannerTotals(entries) {
    return {
      semesters: new Set(entries.map((e) => Number(e.semester))).size,
      count: entries.length,
      credits: entries.reduce(
        (sum, entry) => sum + (Number(entry.credits) || 0), 0),
    };
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-sp-kicker></p><h2></h2></div><p data-sp-hint></p></div>
    <form class="timetable-form" data-sp-form>
      <label><span data-sp-semester-label></span><input name="semester" type="number" min="1" step="1" required data-sp-semester></label>
      <label><span data-sp-course-label></span><input name="course" required data-sp-course></label>
      <label><span data-sp-code-label></span><input name="code" data-sp-code></label>
      <label><span data-sp-credits-label></span><input name="credits" type="number" min="0" step="any" required data-sp-credits></label>
      <button type="submit" class="timetable-add" data-sp-add></button>
    </form>
    <p class="timetable-status" data-sp-message role="status"></p>
    <p class="timetable-class" data-sp-summary hidden></p>
    <div class="timetable-week" data-sp-list></div>`;
  panel.querySelector("[data-sp-kicker]").textContent = SP.kicker ?? "";
  panel.querySelector("h2").textContent = SP.title ?? "";
  panel.querySelector("[data-sp-hint]").textContent = SP.hint ?? "";
  panel.querySelector("[data-sp-semester-label]").textContent =
    SP.semesterLabel ?? "";
  panel.querySelector("[data-sp-semester]").max = SP.maxSemester ?? 12;
  panel.querySelector("[data-sp-course-label]").textContent =
    SP.courseLabel ?? "";
  const courseInput = panel.querySelector("[data-sp-course]");
  courseInput.placeholder = SP.coursePlaceholder ?? "";
  courseInput.maxLength = SP.courseMaxLength ?? 80;
  panel.querySelector("[data-sp-code-label]").textContent =
    SP.codeLabel ?? "";
  const codeInput = panel.querySelector("[data-sp-code]");
  codeInput.placeholder = SP.codePlaceholder ?? "";
  codeInput.maxLength = SP.codeMaxLength ?? 20;
  panel.querySelector("[data-sp-credits-label]").textContent =
    SP.creditsLabel ?? "";
  panel.querySelector("[data-sp-credits]").max = SP.maxCredits ?? 30;
  const addButton = panel.querySelector("[data-sp-add]");
  addButton.textContent = SP.addLabel ?? "";
  if (tab && SP.tabLabel) tab.textContent = SP.tabLabel;
  const message = panel.querySelector("[data-sp-message]");
  const summary = panel.querySelector("[data-sp-summary]");
  const list = panel.querySelector("[data-sp-list]");
  let entries = [];

  function hideAll() {
    panel.dataset.semesterPlannerHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  function render() {
    const totals = semesterPlannerTotals(entries);
    summary.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(SP.overallLine, {
        semesters: totals.semesters, count: totals.count,
        credits: formatCredits(totals.credits),
      });
    }
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SP.empty ?? "";
      list.append(empty);
      return;
    }
    groupSemesterCourses(entries).forEach((group) => {
      const head = document.createElement("p");
      head.className = "timetable-class";
      head.textContent = fill(SP.semesterLine, {
        semester: group.semester, count: group.courses.length,
        credits: formatCredits(group.credits),
      });
      list.append(head);
      group.courses.forEach((entry) => {
        const line = document.createElement("p");
        line.className = "timetable-class";
        const text = document.createElement("span");
        text.textContent = fill(entry.code ? SP.codeLine : SP.line, {
          course: entry.course, code: entry.code ?? "",
          credits: formatCredits(entry.credits),
        });
        line.append(text);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "timetable-delete";
        remove.textContent = SP.deleteLabel ?? "";
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          const { error } = await supabase.rpc(
            RPCS.deleteSemesterCourse, { p_id: entry.id });
          if (error) {
            message.textContent = SP.deleteFailedLabel ?? "";
            remove.disabled = false;
            return;
          }
          entries = entries.filter((item) => item.id !== entry.id);
          message.textContent = SP.deletedLabel ?? "";
          render();
        });
        line.append(remove);
        list.append(line);
      });
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } =
        await supabase.rpc(RPCS.mySemesterCourses);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Semester planner could not load.", error);
      message.textContent = SP.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-sp-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const semester = Number(form.semester.value);
      const course = form.course.value.trim();
      const code = form.code.value.trim();
      const credits = Number(form.credits.value);
      if (!course || !Number.isInteger(semester) || semester < 1
          || semester > (SP.maxSemester ?? 12)
          || !Number.isFinite(credits) || credits <= 0
          || credits > (SP.maxCredits ?? 30)) {
        message.textContent = SP.failedLabel ?? "";
        return;
      }
      if (entries.some((entry) => Number(entry.semester) === semester
          && String(entry.course).toLowerCase()
            === course.toLowerCase())) {
        message.textContent = SP.alreadyAdded ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = SP.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addSemesterCourse, {
          p_semester: semester, p_course: course,
          p_code: code || null, p_credits: credits,
        });
      addButton.disabled = false;
      addButton.textContent = SP.addLabel ?? "";
      if (error || !result?.entry) {
        message.textContent = SP.failedLabel ?? "";
        return;
      }
      entries = [result.entry, ...entries];
      form.reset();
      message.textContent = SP.addedLabel ?? "";
      render();
    });

  void load();
}
