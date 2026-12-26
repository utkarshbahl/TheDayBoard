import { STORAGE_KEYS, RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";
import { curriculumOrder } from "./curriculum-data.js?v=20261226-grouptripsearchgroupplanstatus725";
import { loadCurriculum } from "./curriculum-runtime.js";
import { escapeHtml } from "./helpers.js";

const gradePoints = { A: 10, AB: 9, B: 8, BC: 7, C: 6, CD: 5, D: 4, F: 0 };
const storageKey = STORAGE_KEYS.cgpaGrades;
const branchSelect = document.getElementById("cgpaBranch");
const semestersElement = document.getElementById("cgpaSemesters");
const valueElement = document.getElementById("cgpaValue");
const summaryElement = document.getElementById("cgpaSummary");
const clearButton = document.getElementById("cgpaClear");


async function initializeCgpa() {
  if (!branchSelect || !semestersElement || !valueElement || !summaryElement || !clearButton) return;
  const curriculum = await loadCurriculum();
  let savedGrades = {};
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) savedGrades = saved;
  } catch (error) {
    console.warn("Saved CGPA grades could not be read.", error);
  }

  branchSelect.innerHTML = curriculumOrder.map((branch) =>
    `<option value="${escapeHtml(branch)}">${escapeHtml(branch)} · ${escapeHtml(curriculum[branch].name)}</option>`,
  ).join("");
  const storedBranch = localStorage.getItem(STORAGE_KEYS.curriculumBranch);
  const initialBranch = storedBranch === "ME" ? "MME" : storedBranch;
  branchSelect.value = curriculum[initialBranch] ? initialBranch : curriculumOrder[0];

  const save = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(savedGrades));
    } catch (error) {
      console.warn("CGPA grades could not be saved.", error);
    }
  };

  const calculate = () => {
    const branch = branchSelect.value;
    const grades = savedGrades[branch] || {};
    let weightedPoints = 0;
    let credits = 0;
    let gradedCourses = 0;
    let directSemesters = 0;
    curriculum[branch].semesters.forEach((semester, semesterIndex) => {
      const directSgpa = Number(grades._semesterSgpa?.[semesterIndex]);
      if (grades._semesterSgpa?.[semesterIndex] !== undefined && Number.isFinite(directSgpa) && directSgpa >= 0 && directSgpa <= 10) {
        const semesterCredits = semester.courses.reduce((sum, course) => sum + Number(course.credits), 0);
        weightedPoints += directSgpa * semesterCredits;
        credits += semesterCredits;
        directSemesters += 1;
        return;
      }
      semester.courses.forEach((course, courseIndex) => {
        const key = `${semesterIndex}-${courseIndex}`;
        const grade = grades[key];
        if (!Object.hasOwn(gradePoints, grade)) return;
        weightedPoints += gradePoints[grade] * Number(course.credits);
        credits += Number(course.credits);
        gradedCourses += 1;
      });
    });
    valueElement.textContent = credits ? (weightedPoints / credits).toFixed(2) : "0.00";
    summaryElement.textContent = credits
      ? [directSemesters ? `${directSemesters} semester SGPA${directSemesters === 1 ? "" : "s"}` : "", gradedCourses ? `${gradedCourses} course${gradedCourses === 1 ? "" : "s"}` : "", `${credits} credits`].filter(Boolean).join(" · ")
      : "Select grades to calculate your cumulative GPA.";
  };

  const render = () => {
    const branch = branchSelect.value;
    const grades = savedGrades[branch] || {};
    semestersElement.innerHTML = curriculum[branch].semesters.map((semester, semesterIndex) => `
      <details class="cgpa-semester"${semesterIndex === 0 ? " open" : ""}>
        <summary><strong>Semester ${semesterIndex + 1}</strong><span>${escapeHtml(semester.total)}</span></summary>
        ${semester.note ? `<p class="cgpa-semester-note">${escapeHtml(semester.note)}</p>` : ""}
        <label class="cgpa-semester-direct">Or enter this semester's SGPA <span>Uses all semester credits and takes priority over course grades.</span><input type="number" min="0" max="10" step="0.01" inputmode="decimal" data-semester-sgpa="${semesterIndex}" value="${escapeHtml(grades._semesterSgpa?.[semesterIndex] ?? "")}" placeholder="0.00" aria-label="SGPA for semester ${semesterIndex + 1}"></label>
        <div class="cgpa-course-list">${semester.courses.map((course, courseIndex) => {
          const key = `${semesterIndex}-${courseIndex}`;
          const optionGroup = semester.note?.includes("Choose one") ? ` data-option-group="semester-${semesterIndex}"` : "";
          const options = Object.entries(gradePoints).map(([grade, points]) =>
            `<option value="${grade}"${grades[key] === grade ? " selected" : ""}>${grade} · ${points}</option>`,
          ).join("");
          return `<label class="cgpa-course"><span><strong>${escapeHtml(course.course)}</strong><small>${escapeHtml(course.code)} · ${escapeHtml(course.credits)} credits</small></span><select data-course-key="${key}"${optionGroup} aria-label="Grade for ${escapeHtml(course.course)}, semester ${semesterIndex + 1}"><option value="">Grade</option>${options}</select></label>`;
        }).join("")}</div>
      </details>`).join("");
    semestersElement.querySelectorAll("select[data-course-key]").forEach((select) => {
      select.addEventListener("change", () => {
        savedGrades[branch] ||= {};
        if (select.dataset.optionGroup && select.value) {
          semestersElement.querySelectorAll(`[data-option-group="${select.dataset.optionGroup}"]`).forEach((option) => {
            if (option === select) return;
            option.value = "";
            delete savedGrades[branch][option.dataset.courseKey];
          });
        }
        if (select.value) savedGrades[branch][select.dataset.courseKey] = select.value;
        else delete savedGrades[branch][select.dataset.courseKey];
        save();
        calculate();
      });
    });
    semestersElement.querySelectorAll("input[data-semester-sgpa]").forEach((input) => {
      input.addEventListener("change", () => {
        savedGrades[branch] ||= {};
        const semesterIndex = input.dataset.semesterSgpa;
        const sgpa = Number(input.value);
        if (input.value === "") {
          delete savedGrades[branch]._semesterSgpa?.[semesterIndex];
        } else if (Number.isFinite(sgpa) && sgpa >= 0 && sgpa <= 10) {
          savedGrades[branch]._semesterSgpa ||= {};
          savedGrades[branch]._semesterSgpa[semesterIndex] = sgpa.toFixed(2);
          input.value = sgpa.toFixed(2);
        } else {
          input.value = savedGrades[branch]._semesterSgpa?.[semesterIndex] ?? "";
          return;
        }
        save();
        calculate();
      });
    });
    calculate();
  };

  branchSelect.addEventListener("change", render);
  clearButton.addEventListener("click", () => {
    delete savedGrades[branchSelect.value];
    save();
    render();
  });
  render();
}

initializeCgpa().catch((error) => console.warn("Saved curriculum could not be loaded for CGPA.", error));

// My semesters: own semester SGPA + credits saved to the account,
// plain text and private (copy central in ACADEMICS.cgpa). Signed
// out / feature off shows nothing (no sign-in prompt, no public
// counts); the branch calculator above is unchanged.
async function initializeMySemesters() {
  const CG = ACADEMICS.cgpa ?? {};
  const box = document.getElementById("cgpaMySemesters");
  if (!box) return;
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  const fmt = (n) => Number(n).toFixed(2).replace(/\.?0+$/, "");
  box.innerHTML = `
    <div class="academic-help-heading"><div><h2 data-cg-title></h2></div><p data-cg-hint></p></div>
    <form class="timetable-form" data-cg-form>
      <label><span data-cg-semester-label></span><input name="semester" type="number" min="1" max="${CG.maxSemester ?? 12}" step="1" inputmode="numeric" required></label>
      <label><span data-cg-sgpa-label></span><input name="sgpa" type="number" min="0" max="10" step="0.01" inputmode="decimal" required placeholder="0.00"></label>
      <label><span data-cg-credits-label></span><input name="credits" type="number" min="0.5" max="${CG.maxCredits ?? 60}" step="0.5" inputmode="decimal" required></label>
      <button type="submit" class="timetable-add" data-cg-save></button>
      <button type="button" class="timetable-add" data-cg-cancel hidden></button>
    </form>
    <p class="timetable-status" data-cg-status role="status"></p>
    <p class="timetable-class" data-cg-overall hidden></p>
    <div class="timetable-week" data-cg-list></div>`;
  box.querySelector("[data-cg-title]").textContent = CG.title ?? "";
  box.querySelector("[data-cg-hint]").textContent = CG.hint ?? "";
  box.querySelector("[data-cg-semester-label]").textContent = CG.semesterLabel ?? "";
  box.querySelector("[data-cg-sgpa-label]").textContent = CG.sgpaLabel ?? "";
  box.querySelector("[data-cg-credits-label]").textContent = CG.creditsLabel ?? "";
  const form = box.querySelector("[data-cg-form]");
  const saveButton = box.querySelector("[data-cg-save]");
  const cancelButton = box.querySelector("[data-cg-cancel]");
  const status = box.querySelector("[data-cg-status]");
  const overall = box.querySelector("[data-cg-overall]");
  const list = box.querySelector("[data-cg-list]");
  saveButton.textContent = CG.addLabel ?? "";
  cancelButton.textContent = CG.cancelLabel ?? "";
  let rows = [];
  let editing = null;

  const resetForm = () => {
    editing = null;
    form.reset();
    saveButton.textContent = CG.addLabel ?? "";
    cancelButton.hidden = true;
  };
  cancelButton.addEventListener("click", () => { resetForm(); status.textContent = ""; });

  function render() {
    const credits = rows.reduce((sum, row) => sum + Number(row.credits), 0);
    overall.hidden = !rows.length;
    if (rows.length) {
      const cgpa = rows.reduce((sum, row) =>
        sum + Number(row.sgpa) * Number(row.credits), 0) / credits;
      overall.textContent = fill(CG.overallLine, {
        cgpa: cgpa.toFixed(2), semesters: rows.length, credits: fmt(credits),
      });
    }
    list.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = CG.empty ?? "";
      list.append(empty);
      return;
    }
    rows.forEach((row) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      text.textContent = fill(CG.line, {
        semester: row.semester, sgpa: Number(row.sgpa).toFixed(2),
        credits: fmt(row.credits),
      });
      line.append(text);
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "timetable-add";
      edit.textContent = CG.editLabel ?? "";
      edit.addEventListener("click", () => {
        editing = row.semester;
        form.semester.value = row.semester;
        form.sgpa.value = Number(row.sgpa).toFixed(2);
        form.credits.value = fmt(row.credits);
        saveButton.textContent = CG.updateLabel ?? "";
        cancelButton.hidden = false;
        form.sgpa.focus();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = CG.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteCgpaSemester,
          { p_semester: row.semester });
        if (error) {
          status.textContent = CG.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        rows = rows.filter((item) => item.semester !== row.semester);
        if (editing === row.semester) resetForm();
        status.textContent = CG.deletedLabel ?? "";
        render();
      });
      line.append(edit, remove);
      list.append(line);
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    saveButton.textContent = CG.savingLabel ?? "";
    const { data: result, error } = await supabase.rpc(RPCS.saveCgpaSemester, {
      p_semester: Math.trunc(Number(form.semester.value)),
      p_sgpa: Number(form.sgpa.value),
      p_credits: Number(form.credits.value),
    });
    saveButton.disabled = false;
    if (error || !result?.semester) {
      saveButton.textContent = editing ? (CG.updateLabel ?? "") : (CG.addLabel ?? "");
      status.textContent = CG.failedLabel ?? "";
      return;
    }
    rows = [...rows.filter((row) => row.semester !== result.semester.semester),
      result.semester].sort((a, b) => a.semester - b.semester);
    resetForm();
    status.textContent = CG.savedLabel ?? "";
    render();
  });

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session?.user?.id) return;
  const { data: result, error } = await supabase.rpc(RPCS.myCgpaSemesters);
  if (error || result?.enabled === false) return;
  rows = Array.isArray(result?.semesters) ? result.semesters : [];
  box.hidden = false;
  render();
}
initializeMySemesters().catch((error) =>
  console.warn("My semesters could not be loaded.", error));

// Grade planner: own target CGPA plan saved to the account, plain
// text and private (copy central in ACADEMICS.gradePlanner).
// Signed out / feature off shows nothing (no sign-in prompt, no
// public counts); needed SGPA is worked out on the page.
// Pure line builder (unit-tested by extraction).
function buildGradePlannerLine(plan, GP) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  const current = Number(plan?.currentCgpa), done = Number(plan?.creditsDone);
  const target = Number(plan?.targetCgpa), left = Number(plan?.creditsLeft);
  if (![current, done, target, left].every(Number.isFinite)
      || current < 0 || current > 10 || target < 0 || target > 10
      || done < 0 || left <= 0) return GP.empty ?? "";
  const needed = (target * (done + left) - current * done) / left;
  const credits = left.toFixed(2).replace(/\.?0+$/, "");
  if (needed > 10) return fill(GP.unreachableLine, {
    target: target.toFixed(2), credits,
    max: ((current * done + 10 * left) / (done + left)).toFixed(2),
  });
  return fill(needed <= 0 ? GP.alreadyLine : GP.neededLine, {
    target: target.toFixed(2), credits,
    needed: Math.max(needed, 0).toFixed(2),
  });
}
async function initializeGradePlanner() {
  const GP = ACADEMICS.gradePlanner ?? {};
  const box = document.getElementById("cgpaGradePlanner");
  if (!box) return;
  box.innerHTML = `
    <div class="academic-help-heading"><div><h2 data-gp-title></h2></div><p data-gp-hint></p></div>
    <form class="timetable-form" data-gp-form>
      <label><span data-gp-current-label></span><input name="currentCgpa" type="number" min="0" max="10" step="0.01" inputmode="decimal" required placeholder="0.00"></label>
      <label><span data-gp-done-label></span><input name="creditsDone" type="number" min="0" max="${GP.maxCredits ?? 400}" step="0.5" inputmode="decimal" required></label>
      <label><span data-gp-target-label></span><input name="targetCgpa" type="number" min="0" max="10" step="0.01" inputmode="decimal" required placeholder="0.00"></label>
      <label><span data-gp-left-label></span><input name="creditsLeft" type="number" min="0.5" max="${GP.maxCredits ?? 400}" step="0.5" inputmode="decimal" required></label>
      <button type="submit" class="timetable-add" data-gp-save></button>
      <button type="button" class="timetable-delete" data-gp-clear hidden></button>
    </form>
    <p class="timetable-status" data-gp-status role="status"></p>
    <p class="timetable-class" data-gp-line></p>`;
  box.querySelector("[data-gp-title]").textContent = GP.title ?? "";
  box.querySelector("[data-gp-hint]").textContent = GP.hint ?? "";
  box.querySelector("[data-gp-current-label]").textContent = GP.currentCgpaLabel ?? "";
  box.querySelector("[data-gp-done-label]").textContent = GP.creditsDoneLabel ?? "";
  box.querySelector("[data-gp-target-label]").textContent = GP.targetCgpaLabel ?? "";
  box.querySelector("[data-gp-left-label]").textContent = GP.creditsLeftLabel ?? "";
  const form = box.querySelector("[data-gp-form]");
  const saveButton = box.querySelector("[data-gp-save]");
  const clearButton = box.querySelector("[data-gp-clear]");
  const status = box.querySelector("[data-gp-status]");
  const line = box.querySelector("[data-gp-line]");
  saveButton.textContent = GP.saveLabel ?? "";
  clearButton.textContent = GP.clearLabel ?? "";
  const readPlan = () => ({
    currentCgpa: Number(form.currentCgpa.value),
    creditsDone: Number(form.creditsDone.value),
    targetCgpa: Number(form.targetCgpa.value),
    creditsLeft: Number(form.creditsLeft.value),
  });
  const render = () => { line.textContent = buildGradePlannerLine(readPlan(), GP); };
  form.addEventListener("input", render);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    saveButton.textContent = GP.savingLabel ?? "";
    const plan = readPlan();
    const { data: result, error } = await supabase.rpc(RPCS.saveGradePlanner, {
      p_current_cgpa: plan.currentCgpa, p_credits_done: plan.creditsDone,
      p_target_cgpa: plan.targetCgpa, p_credits_left: plan.creditsLeft,
    });
    saveButton.disabled = false;
    saveButton.textContent = GP.saveLabel ?? "";
    if (error || !result?.plan) { status.textContent = GP.failedLabel ?? ""; return; }
    clearButton.hidden = false;
    status.textContent = GP.savedLabel ?? "";
    render();
  });
  clearButton.addEventListener("click", async () => {
    clearButton.disabled = true;
    const { error } = await supabase.rpc(RPCS.deleteGradePlanner);
    clearButton.disabled = false;
    if (error) { status.textContent = GP.deleteFailedLabel ?? ""; return; }
    form.reset();
    clearButton.hidden = true;
    status.textContent = GP.clearedLabel ?? "";
    render();
  });
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session?.user?.id) return;
  const { data: result, error } = await supabase.rpc(RPCS.myGradePlanner);
  if (error || result?.enabled === false) return;
  if (result?.plan) {
    form.currentCgpa.value = Number(result.plan.currentCgpa).toFixed(2);
    form.creditsDone.value = result.plan.creditsDone;
    form.targetCgpa.value = Number(result.plan.targetCgpa).toFixed(2);
    form.creditsLeft.value = result.plan.creditsLeft;
    clearButton.hidden = false;
  }
  box.hidden = false;
  render();
}
initializeGradePlanner().catch((error) =>
  console.warn("Grade planner could not be loaded.", error));

// Grade what-if simulator: own saved scenarios (subjects,
// credits, expected marks %), plain text and private (copy
// central in ACADEMICS.whatIf). Signed out / feature off shows
// nothing (no sign-in prompt, no public counts). Expected
// marks map to an estimated grade point by the central bands;
// SGPA + projected CGPA are worked out on the page.
// Pure helpers (unit-tested by extraction).
function whatIfPoints(marks, WI) {
  const band = (WI.bands ?? []).find((b) => Number(marks) >= b.minMarks);
  return band ? band.points : 0;
}
function whatIfResult(scenario, WI) {
  const subjects = Array.isArray(scenario?.subjects) ? scenario.subjects : [];
  const credits = subjects.reduce((sum, s) => sum + Number(s.credits || 0), 0);
  if (!subjects.length || !(credits > 0)) return null;
  const weighted = subjects.reduce((sum, s) =>
    sum + whatIfPoints(s.marks, WI) * Number(s.credits || 0), 0);
  const sgpa = weighted / credits;
  const current = Number(scenario.currentCgpa), done = Number(scenario.creditsDone);
  const hasCurrent = Number.isFinite(current) && current >= 0 && current <= 10
    && Number.isFinite(done) && done > 0;
  return { credits, sgpa,
    cgpa: hasCurrent ? (current * done + weighted) / (done + credits) : null };
}
async function initializeWhatIf() {
  const WI = ACADEMICS.whatIf ?? {};
  const box = document.getElementById("cgpaWhatIf");
  if (!box) return;
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  const fmt = (n) => Number(n).toFixed(2).replace(/\.?0+$/, "");
  box.innerHTML = `
    <div class="academic-help-heading"><div><h2 data-wi-title></h2></div><p data-wi-hint></p></div>
    <form class="timetable-form" data-wi-meta>
      <label><span data-wi-name-label></span><input name="name" maxlength="${WI.nameMaxLength ?? 60}" autocomplete="off"></label>
      <label><span data-wi-current-label></span><input name="currentCgpa" type="number" min="0" max="10" step="0.01" inputmode="decimal" placeholder="0.00"></label>
      <label><span data-wi-done-label></span><input name="creditsDone" type="number" min="0" max="${WI.maxCredits ?? 400}" step="0.5" inputmode="decimal"></label>
    </form>
    <form class="timetable-form" data-wi-add>
      <label><span data-wi-subject-label></span><input name="subject" maxlength="${WI.subjectMaxLength ?? 80}" autocomplete="off" required></label>
      <label><span data-wi-credits-label></span><input name="credits" type="number" min="0.5" max="${WI.maxSubjectCredits ?? 30}" step="0.5" inputmode="decimal" required></label>
      <label><span data-wi-marks-label></span><input name="marks" type="number" min="0" max="100" step="0.5" inputmode="decimal" required></label>
      <button type="submit" class="timetable-add" data-wi-add-button></button>
    </form>
    <p class="timetable-status" data-wi-status role="status"></p>
    <div class="timetable-week" data-wi-subjects></div>
    <p class="timetable-class" data-wi-result hidden></p>
    <p><button type="button" class="timetable-add" data-wi-save></button> <button type="button" class="timetable-add" data-wi-copy hidden></button></p>
    <div class="timetable-week" data-wi-saved></div>`;
  const q = (s) => box.querySelector(s);
  q("[data-wi-title]").textContent = WI.title ?? "";
  q("[data-wi-hint]").textContent = WI.hint ?? "";
  q("[data-wi-name-label]").textContent = WI.nameLabel ?? "";
  q("[data-wi-name-label]").nextElementSibling.placeholder = WI.namePlaceholder ?? "";
  q("[data-wi-current-label]").textContent = WI.currentCgpaLabel ?? "";
  q("[data-wi-done-label]").textContent = WI.creditsDoneLabel ?? "";
  q("[data-wi-subject-label]").textContent = WI.subjectLabel ?? "";
  q("[data-wi-subject-label]").nextElementSibling.placeholder = WI.subjectPlaceholder ?? "";
  q("[data-wi-credits-label]").textContent = WI.creditsLabel ?? "";
  q("[data-wi-marks-label]").textContent = WI.marksLabel ?? "";
  q("[data-wi-add-button]").textContent = WI.addSubjectLabel ?? "";
  const meta = q("[data-wi-meta]"), addForm = q("[data-wi-add]");
  const status = q("[data-wi-status]"), subjectsBox = q("[data-wi-subjects]");
  const result = q("[data-wi-result]"), saveButton = q("[data-wi-save]");
  const savedBox = q("[data-wi-saved]");
  saveButton.textContent = WI.saveLabel ?? "";
  const COPY = WI.copy ?? {};
  const copyButton = q("[data-wi-copy]");
  copyButton.textContent = COPY.buttonLabel ?? "";
  let copyEnabled = false;
  const scenarioText = (scenario) => {
    const lines = [fill(COPY.titleLine,
      { name: scenario.name || (COPY.untitled ?? "") })];
    if (scenario.currentCgpa !== null && scenario.currentCgpa !== undefined
        && scenario.creditsDone !== null && scenario.creditsDone !== undefined) {
      lines.push(fill(COPY.currentLine, { cgpa: fmt(scenario.currentCgpa),
        credits: fmt(scenario.creditsDone) }));
    }
    (scenario.subjects ?? []).forEach((s) => lines.push(fill(WI.subjectLine,
      { subject: s.subject, credits: fmt(s.credits), marks: fmt(s.marks),
        points: whatIfPoints(s.marks, WI) })));
    const r = whatIfResult(scenario, WI);
    if (r) lines.push(fill(r.cgpa === null ? WI.resultNoCurrent : WI.resultLine,
      { sgpa: r.sgpa.toFixed(2), credits: fmt(r.credits),
        cgpa: r.cgpa === null ? "" : r.cgpa.toFixed(2) }));
    return lines.join("\n");
  };
  const copyScenario = async (scenario) => {
    if (!(scenario.subjects ?? []).length) {
      status.textContent = COPY.empty ?? ""; return;
    }
    try {
      await navigator.clipboard.writeText(scenarioText(scenario));
      status.textContent = COPY.done ?? "";
      void supabase.rpc(RPCS.recordGradeWhatIfCopy).then(() => {}, () => {});
    } catch { status.textContent = COPY.failed ?? ""; }
  };
  copyButton.addEventListener("click", () => void copyScenario(readScenario()));
  let subjects = [], saved = [];
  const readScenario = () => ({
    name: meta.name.value.trim(),
    currentCgpa: meta.currentCgpa.value === "" ? null : Number(meta.currentCgpa.value),
    creditsDone: meta.creditsDone.value === "" ? null : Number(meta.creditsDone.value),
    subjects });
  function render() {
    subjectsBox.replaceChildren();
    if (!subjects.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = WI.emptySubjects ?? "";
      subjectsBox.append(empty);
    }
    subjects.forEach((s, index) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      text.textContent = fill(WI.subjectLine, { subject: s.subject,
        credits: fmt(s.credits), marks: fmt(s.marks),
        points: whatIfPoints(s.marks, WI) });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "timetable-delete";
      remove.textContent = WI.removeLabel ?? "";
      remove.addEventListener("click", () => {
        subjects = subjects.filter((_, i) => i !== index); render(); });
      line.append(text, remove); subjectsBox.append(line);
    });
    const r = whatIfResult(readScenario(), WI);
    result.hidden = !r;
    if (r) result.textContent = fill(
      r.cgpa === null ? WI.resultNoCurrent : WI.resultLine,
      { sgpa: r.sgpa.toFixed(2), credits: fmt(r.credits),
        cgpa: r.cgpa === null ? "" : r.cgpa.toFixed(2) });
    savedBox.replaceChildren();
    if (!saved.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = WI.emptySaved ?? "";
      savedBox.append(empty);
    }
    saved.forEach((scenario) => {
      const r2 = whatIfResult(scenario, WI);
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      text.textContent = r2 ? fill(
        r2.cgpa === null ? WI.savedLineNoCurrent : WI.savedLine,
        { name: scenario.name, sgpa: r2.sgpa.toFixed(2),
          cgpa: r2.cgpa === null ? "" : r2.cgpa.toFixed(2),
          subjects: scenario.subjects.length }) : scenario.name;
      const load = document.createElement("button");
      load.type = "button"; load.className = "timetable-add";
      load.textContent = WI.loadLabel ?? "";
      load.addEventListener("click", () => {
        meta.name.value = scenario.name;
        meta.currentCgpa.value = scenario.currentCgpa ?? "";
        meta.creditsDone.value = scenario.creditsDone ?? "";
        subjects = scenario.subjects.map((s) => ({ ...s }));
        status.textContent = WI.loadedLabel ?? ""; render(); });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "timetable-delete";
      remove.textContent = WI.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteGradeWhatIf,
          { p_id: scenario.id });
        if (error) { status.textContent = WI.deleteFailedLabel ?? "";
          remove.disabled = false; return; }
        saved = saved.filter((s) => s.id !== scenario.id);
        status.textContent = WI.deletedLabel ?? ""; render(); });
      line.append(text, load);
      if (copyEnabled) {
        const copy = document.createElement("button");
        copy.type = "button"; copy.className = "timetable-add";
        copy.textContent = COPY.buttonLabel ?? "";
        copy.addEventListener("click", () => void copyScenario(scenario));
        line.append(copy);
      }
      line.append(remove); savedBox.append(line);
    });
  }
  meta.addEventListener("input", render);
  addForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const subject = addForm.subject.value.trim();
    const credits = Number(addForm.credits.value);
    const marks = Number(addForm.marks.value);
    if (!subject || !(credits > 0) || credits > (WI.maxSubjectCredits ?? 30)
        || !(marks >= 0) || marks > 100
        || subjects.length >= (WI.maxSubjects ?? 20)) {
      status.textContent = WI.subjectFailedLabel ?? ""; return; }
    subjects = [...subjects, { subject, credits, marks }];
    addForm.reset(); status.textContent = ""; render();
    addForm.subject.focus();
  });
  saveButton.addEventListener("click", async () => {
    saveButton.disabled = true;
    saveButton.textContent = WI.savingLabel ?? "";
    const scenario = readScenario();
    const { data: res, error } = await supabase.rpc(RPCS.saveGradeWhatIf, {
      p_name: scenario.name, p_current_cgpa: scenario.currentCgpa,
      p_credits_done: scenario.creditsDone, p_subjects: scenario.subjects });
    saveButton.disabled = false;
    saveButton.textContent = WI.saveLabel ?? "";
    if (error || !res?.scenario) {
      status.textContent = WI.failedLabel ?? ""; return; }
    saved = [res.scenario, ...saved.filter((s) => s.id !== res.scenario.id)];
    status.textContent = WI.savedLabel ?? ""; render();
  });
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session?.user?.id) return;
  const { data: res, error } = await supabase.rpc(RPCS.myGradeWhatIf);
  if (error || res?.enabled === false) return;
  saved = Array.isArray(res?.scenarios) ? res.scenarios : [];
  copyEnabled = res?.copyEnabled !== false;
  copyButton.hidden = !copyEnabled;
  box.hidden = false;
  render();
}
initializeWhatIf().catch((error) =>
  console.warn("Grade what-if could not be loaded.", error));
