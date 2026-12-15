import { curriculum as defaults, curriculumOrder } from "./curriculum-data.js";
import { loadCurriculum } from "./curriculum-runtime.js";
import { calculateMarksProgress } from "./marks-calculation.js";
import { supabase } from "./supabase.js";

const grades = ["A", "AB", "B", "BC", "C", "CD", "D", "F"];
let curriculum = defaults;
const branches = curriculumOrder;
const curriculumReady = loadCurriculum().then((saved) => { curriculum = saved; }).catch((error) => {
  console.warn("Saved curriculum could not be loaded; using built-in courses in the marks calculator.", error);
});
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
})[character]);

function getCourses(branch, semester) {
  return curriculum[branch]?.semesters[semester - 1]?.courses ?? [];
}

function createSemesterTabs(root, onSelect) {
  const render = (branch) => {
    const count = curriculum[branch]?.semesters.length ?? 8;
    if (publicSemester > count) publicSemester = 1;
    root.innerHTML = Array.from({ length: count }, (_, index) => {
      const semester = index + 1;
      const active = semester === publicSemester;
      return `<button type="button" class="marks-semester-tab${active ? " is-active" : ""}" role="tab" aria-selected="${active}" data-semester="${semester}">Sem ${semester}</button>`;
    }).join("");
  };
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-semester]");
    if (button) {
      publicSemester = Number(button.dataset.semester);
      render(publicBranch);
      onSelect(publicSemester);
    }
  });
  render(publicBranch);
  return render;
}

let publicSemester = 1;
let publicBranch = branches[0];
let publicCourse = null;
let publicSchemes = null;
let publicInitialized = false;
let publicSchemeRequest = 0;
let renderPublicSemesterTabs = () => {};

function renderPublicSemester() {
  const content = byId("marksCalculatorContent");
  if (!content) return;
  const courses = getCourses(publicBranch, publicSemester);
  if (!courses.some((course) => course.code === publicCourse?.code && course.course === publicCourse?.course)) {
    publicCourse = courses[0] ?? null;
  }
  content.innerHTML = `
    <div class="marks-filter-row">
      <label>Branch<select id="marksBranchSelect">${branches.map((branch) => `<option value="${escapeHtml(branch)}"${branch === publicBranch ? " selected" : ""}>${escapeHtml(branch)} · ${escapeHtml(curriculum[branch].name)}</option>`).join("")}</select></label>
      <label>Course<select id="marksCourseSelect">${courses.map((course, index) => `<option value="${index}"${course.code === publicCourse?.code && course.course === publicCourse?.course ? " selected" : ""}>${escapeHtml(course.code)} — ${escapeHtml(course.course)}</option>`).join("")}</select></label>
    </div>
    <div id="marksCourseCalculator" class="marks-course-calculator"><p>Loading assessment setup…</p></div>`;
  byId("marksBranchSelect").addEventListener("change", (event) => {
    publicBranch = event.target.value;
    publicSemester = Math.min(publicSemester, curriculum[publicBranch].semesters.length);
    renderPublicSemesterTabs(publicBranch);
    publicCourse = null;
    publicSchemes = null;
    renderPublicSemester();
    loadPublicSchemes();
  });
  byId("marksCourseSelect").addEventListener("change", (event) => {
    publicCourse = courses[Number(event.target.value)] ?? null;
    renderPublicCourseCalculator();
  });
  renderPublicCourseCalculator();
}

async function loadPublicSchemes() {
  const requestId = ++publicSchemeRequest;
  const branch = publicBranch;
  const semester = publicSemester;
  const { data, error } = await supabase.from("course_mark_schemes")
    .select("course_code,course_name,assessments,grade_cutoffs")
    .eq("semester", semester);
  if (requestId !== publicSchemeRequest || publicSemester !== semester || publicBranch !== branch) return;
  if (error) {
    console.error("Marks calculator setup could not be loaded.", error);
    const calculator = byId("marksCourseCalculator");
    if (calculator) calculator.innerHTML = `<p class="marks-message is-error">Assessment setups could not be loaded. Please try again later.</p>`;
    return;
  }
  publicSchemes = data ?? [];
  renderPublicCourseCalculator();
}

function renderPublicCourseCalculator() {
  const calculator = byId("marksCourseCalculator");
  if (!calculator || !publicCourse) return;
  if (publicSchemes === null) {
    calculator.innerHTML = "<p>Loading assessment setup…</p>";
    return;
  }
  const scheme = publicSchemes.find((entry) => entry.course_code === publicCourse.code && entry.course_name === publicCourse.course);
  if (!scheme || !Array.isArray(scheme.assessments) || !scheme.assessments.length || !grades.every((grade) => Number.isFinite(Number(scheme.grade_cutoffs?.[grade])))) {
    calculator.innerHTML = `<p class="marks-message">Grade cutoffs for <strong>${escapeHtml(publicCourse.course)}</strong> have not been set up yet.</p>`;
    return;
  }
  const totalMaximum = scheme.assessments.reduce((sum, assessment) => sum + Number(assessment.max_marks), 0);
  calculator.innerHTML = `
    <div class="marks-course-heading"><div><p class="section-kicker">${escapeHtml(publicCourse.code)}</p><h3>${escapeHtml(publicCourse.course)}</h3></div><p>Total marks <strong>${totalMaximum}</strong></p></div>
    <form id="marksProgressForm">
      <div class="marks-entry-list">${scheme.assessments.map((assessment, index) => `
        <label class="marks-entry"><span>${escapeHtml(assessment.name)}<small>Out of ${escapeHtml(assessment.max_marks)}</small></span><input type="number" min="0" max="${escapeHtml(assessment.max_marks)}" step="any" inputmode="decimal" data-score-index="${index}" aria-label="${escapeHtml(assessment.name)} marks earned"></label>`).join("")}
      </div>
      <div class="marks-target-row"><label>Target grade<select id="marksTargetGrade">${grades.map((grade) => `<option value="${grade}">${grade}</option>`).join("")}</select></label><p>Required total: <strong id="marksRequiredTotal">—</strong> / ${escapeHtml(totalMaximum)}</p></div>
      <p id="marksProgressResult" class="marks-progress-result" role="status">Enter your marks to see what remains.</p>
    </form>`;
  const form = byId("marksProgressForm");
  form.addEventListener("input", updateProgressResult);
  form.addEventListener("change", updateProgressResult);
  updateProgressResult();

  function updateProgressResult() {
    const scores = scheme.assessments.map((assessment, index) => {
      const input = form.querySelector(`[data-score-index="${index}"]`);
      input.setCustomValidity("");
      if (input.value === "") return null;
      const score = Number(input.value);
      if (!Number.isFinite(score) || score < 0 || score > Number(assessment.max_marks)) {
        input.setCustomValidity(`Enter a score from 0 to ${assessment.max_marks}.`);
        return null;
      }
      return score;
    });
    const invalid = form.querySelector(":invalid");
    const result = byId("marksProgressResult");
    if (invalid) {
      result.textContent = invalid.validationMessage;
      result.classList.add("is-error");
      return;
    }
    result.classList.remove("is-error");
    const grade = byId("marksTargetGrade").value;
    const progress = calculateMarksProgress(scheme.assessments, scores, scheme.grade_cutoffs, grade);
    byId("marksRequiredTotal").textContent = String(scheme.grade_cutoffs[grade]);
    if (progress.alreadyMet) {
      result.textContent = `You have already reached the ${grade} cutoff with ${progress.earned} marks.`;
    } else if (!progress.achievable) {
      result.textContent = `You need ${progress.needed} more marks for ${grade}, but only ${progress.remainingMaximum} marks remain possible.`;
    } else {
      result.textContent = `You need ${progress.needed} more marks across the remaining assessments (up to ${progress.remainingMaximum}). That is an average of ${progress.requiredAverage.toFixed(1)}% on the remaining marks.`;
    }
  }
}

async function initializePublicCalculator() {
  if (publicInitialized || !byId("marksSemesterTabs")) return;
  publicInitialized = true;
  await curriculumReady;
  renderPublicSemesterTabs = createSemesterTabs(byId("marksSemesterTabs"), (semester) => {
    publicSchemes = null;
    renderPublicSemester();
    loadPublicSchemes();
  });
  renderPublicSemester();
  loadPublicSchemes();
}

let adminInitialized = false;
let adminConfigRequest = 0;

function defaultAssessments(course) {
  if (course.code !== "EC111") return [];
  return [
    { name: "Quiz 1", max_marks: 10 },
    { name: "Quiz 2", max_marks: 10 },
    { name: "Quiz 3", max_marks: 10 },
    { name: "Quiz 4", max_marks: 10 },
    { name: "Mid Sem", max_marks: 20 },
    { name: "End Sem", max_marks: 40 },
  ];
}

function addAssessmentRow(container, assessment = {}) {
  const row = document.createElement("div");
  row.className = "marks-admin-assessment";
  row.innerHTML = `<label>Exam name<input type="text" maxlength="80" required value="${escapeHtml(assessment.name)}" placeholder="e.g. Quiz 1"></label><label>Out of<input type="number" min="0.01" step="any" required value="${escapeHtml(assessment.max_marks ?? "")}" placeholder="10"></label><button type="button" class="marks-remove-assessment" aria-label="Remove exam">Remove</button>`;
  row.querySelector("button").addEventListener("click", () => row.remove());
  container.append(row);
}

function renderAdminAssessmentRows(assessments) {
  const container = byId("marksAdminAssessments");
  container.replaceChildren();
  assessments.forEach((assessment) => addAssessmentRow(container, assessment));
}

function getAdminSelection() {
  const option = byId("marksAdminCourse")?.selectedOptions[0];
  if (!option) return null;
  return {
    semester: Number(byId("marksAdminSemester").value),
    branch: byId("marksAdminBranch").value,
    course_code: option.dataset.code,
    course_name: option.dataset.name,
  };
}

function updateAdminCourses() {
  const branch = byId("marksAdminBranch").value;
  const semesterSelect = byId("marksAdminSemester");
  const requestedSemester = Number(semesterSelect.value) || 1;
  const semesterCount = curriculum[branch].semesters.length;
  semesterSelect.innerHTML = Array.from({ length: semesterCount }, (_, index) =>
    `<option value="${index + 1}">Semester ${index + 1}</option>`,
  ).join("");
  semesterSelect.value = String(Math.min(requestedSemester, semesterCount));
  const semester = Number(semesterSelect.value);
  const courses = getCourses(branch, semester);
  byId("marksAdminCourse").innerHTML = courses.map((course, index) => `<option value="${index}" data-code="${escapeHtml(course.code)}" data-name="${escapeHtml(course.course)}">${escapeHtml(course.code)} — ${escapeHtml(course.course)}</option>`).join("");
  loadAdminCourseScheme();
}

async function loadAdminCourseScheme() {
  const selection = getAdminSelection();
  if (!selection) return;
  const requestId = ++adminConfigRequest;
  const message = byId("marksAdminMessage");
  message.textContent = "Loading course setup…";
  const { data, error } = await supabase.from("course_mark_schemes").select("assessments,grade_cutoffs")
    .eq("semester", selection.semester)
    .eq("course_code", selection.course_code)
    .eq("course_name", selection.course_name)
    .maybeSingle();
  if (requestId !== adminConfigRequest) return;
  if (error) {
    message.textContent = `Course setup could not be loaded: ${error.message}. Check that the marks calculator migration has been run.`;
    console.error("Marks calculator admin setup could not be loaded.", error);
    return;
  }
  renderAdminAssessmentRows(data?.assessments ?? defaultAssessments({ code: selection.course_code }));
  grades.forEach((grade) => {
    byId(`marksCutoff${grade}`).value = data?.grade_cutoffs?.[grade] ?? (grade === "F" ? 0 : "");
  });
  message.textContent = data ? "Saved setup loaded." : "No setup saved yet. Add exam marks and grade cutoffs, then save.";
}

function createMarksAdminPanel() {
  if (byId("marksAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "marksAdminPanel";
  panel.className = "marks-admin-panel is-admin-section-hidden";
  panel.innerHTML = `<h2>Marks calculator setup</h2>
    <p>Choose a semester, branch, and course. Add any number of assessments and set the total marks needed for each grade. A setup is shared across branches when semester, course code, and course name match. Basic Electronics in Sem 1 starts with the 4 quizzes + mid-sem + end-sem template.</p>
    <form id="marksAdminForm">
      <div class="marks-admin-selects">
        <label>Semester<select id="marksAdminSemester">${Array.from({ length: curriculum[branches[0]].semesters.length }, (_, index) => `<option value="${index + 1}">Semester ${index + 1}</option>`).join("")}</select></label>
        <label>Branch<select id="marksAdminBranch">${branches.map((branch) => `<option value="${escapeHtml(branch)}">${escapeHtml(branch)}</option>`).join("")}</select></label>
        <label>Course<select id="marksAdminCourse"></select></label>
      </div>
      <div class="marks-admin-editor"><div class="marks-admin-editor-heading"><div><h3>Assessments</h3><p>Each row is one exam or quiz and its maximum marks.</p></div><button id="marksAddAssessment" type="button">Add exam</button></div><div id="marksAdminAssessments"></div></div>
      <div class="marks-admin-grade-grid"><h3>Grade cutoffs</h3><p>Enter the total marks required for each grade, out of the combined assessment maximum.</p>${grades.map((grade) => `<label>${grade}<input id="marksCutoff${grade}" type="number" min="0" step="any" required></label>`).join("")}</div>
      <div class="marks-admin-actions"><button type="submit">Save course setup</button><p id="marksAdminMessage" role="status"></p></div>
    </form>`;
  byId("analyticsPanel").append(panel);
  byId("marksAdminSemester").addEventListener("change", updateAdminCourses);
  byId("marksAdminBranch").addEventListener("change", updateAdminCourses);
  byId("marksAdminCourse").addEventListener("change", loadAdminCourseScheme);
  byId("marksAddAssessment").addEventListener("click", () => addAssessmentRow(byId("marksAdminAssessments")));
  byId("marksAdminForm").addEventListener("submit", saveAdminCourseScheme);
  updateAdminCourses();
}

async function saveAdminCourseScheme(event) {
  event.preventDefault();
  const selection = getAdminSelection();
  const message = byId("marksAdminMessage");
  const assessments = [...byId("marksAdminAssessments").querySelectorAll(".marks-admin-assessment")].map((row) => ({
    name: row.querySelector('input[type="text"]').value.trim(),
    max_marks: Number(row.querySelector('input[type="number"]').value),
  }));
  if (!selection || !assessments.length || assessments.some((item) => !item.name || !Number.isFinite(item.max_marks) || item.max_marks <= 0)) {
    message.textContent = "Add at least one named assessment with a maximum mark greater than zero.";
    return;
  }
  const totalMaximum = assessments.reduce((sum, item) => sum + item.max_marks, 0);
  const gradeCutoffs = Object.fromEntries(grades.map((grade) => [grade, Number(byId(`marksCutoff${grade}`).value)]));
  if (grades.some((grade) => byId(`marksCutoff${grade}`).value === "" || !Number.isFinite(gradeCutoffs[grade]) || gradeCutoffs[grade] < 0 || gradeCutoffs[grade] > totalMaximum)) {
    message.textContent = `Enter every grade cutoff between 0 and ${totalMaximum}.`;
    return;
  }
  if (grades.slice(1).some((grade, index) => gradeCutoffs[grade] > gradeCutoffs[grades[index]])) {
    message.textContent = "Grade cutoffs must descend from A through F.";
    return;
  }
  const button = event.submitter || event.currentTarget.querySelector('[type="submit"]');
  button.disabled = true;
  message.textContent = "Saving…";
  const { error } = await supabase.from("course_mark_schemes").upsert({
    semester: selection.semester,
    course_code: selection.course_code,
    course_name: selection.course_name,
    assessments,
    grade_cutoffs: gradeCutoffs,
  }, { onConflict: "semester,course_code,course_name" });
  button.disabled = false;
  if (error) {
    message.textContent = `Course setup could not be saved: ${error.message}`;
    console.error("Marks calculator setup could not be saved.", error);
    return;
  }
  message.textContent = "Course setup saved.";
  if (publicSemester === selection.semester && publicBranch === selection.branch) loadPublicSchemes();
}

export async function initializeMarksAdmin() {
  if (adminInitialized || !byId("analyticsPanel")) return;
  await curriculumReady;
  if (adminInitialized) return;
  adminInitialized = true;
  createMarksAdminPanel();
}

export function loadMarksAdmin() {
  if (byId("marksAdminPanel")) loadAdminCourseScheme();
}

window.addEventListener("dayboard:curriculum-updated", (event) => {
  curriculum = event.detail;
  if (publicInitialized) {
    publicSemester = Math.min(publicSemester, curriculum[publicBranch].semesters.length);
    publicSchemes = null;
    renderPublicSemesterTabs(publicBranch);
    renderPublicSemester();
    void loadPublicSchemes();
  }
  const branchSelect = byId("marksAdminBranch");
  if (branchSelect) {
    const selectedBranch = curriculum[branchSelect.value] ? branchSelect.value : branches[0];
    branchSelect.innerHTML = branches.map((branch) =>
      `<option value="${escapeHtml(branch)}">${escapeHtml(branch)}</option>`,
    ).join("");
    branchSelect.value = selectedBranch;
    updateAdminCourses();
  }
});

if (byId("marksCalculatorView")) {
  void initializePublicCalculator();
  document.addEventListener("marks-calculator-open", () => void initializePublicCalculator());
}
