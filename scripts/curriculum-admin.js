import { curriculumOrder } from "./curriculum-data.js?v=20261226-placementdiarysearchclubfilter728";
import { getCurriculumLoadError, loadCurriculum, setCurriculumData, validateCurriculumData } from "./curriculum-runtime.js";
import { supabase } from "./supabase.js";
import { escapeHtml } from "./helpers.js";
import { TABLES, SITE_SETTING_KEYS, LIMITS } from "./config.js";

const byId = (id) => document.getElementById(id);

let curriculum = null;
let loadedSuccessfully = false;

export function initializeCurriculumAdmin() {
  if (byId("curriculumAdminPanel")) return;
  const panel = document.createElement("section");
  panel.id = "curriculumAdminPanel";
  panel.className = "curriculum-admin is-admin-section-hidden";
  panel.innerHTML = `
    <div class="admin-panel-heading">
      <p class="section-kicker">ACADEMIC CONTENT</p>
      <h2>Edit course curricula</h2>
      <p>Correct course names, course codes, credits, semester totals, and notes for every degree program. You can also add, remove, and reorder courses.</p>
    </div>
    <div class="curriculum-admin-selects">
      <label>Branch<select id="curriculumAdminBranch"></select></label>
      <label>Semester<select id="curriculumAdminSemester"></select></label>
    </div>
    <div class="curriculum-admin-semester-fields">
      <label>Displayed semester credits<input id="curriculumAdminTotal" type="text" maxlength="${LIMITS.fieldMax.credits}" placeholder="22 credits"></label>
      <label>Semester note<textarea id="curriculumAdminNote" rows="2" maxlength="${LIMITS.fieldMax.details}" placeholder="Optional curriculum note"></textarea></label>
    </div>
    <div class="curriculum-admin-course-heading"><h3>Courses in this semester</h3><button id="curriculumAdminAddCourse" class="admin-secondary-btn" type="button">Add course</button></div>
    <div id="curriculumAdminCourses" class="curriculum-admin-courses"></div>
    <div class="settings-admin-actions curriculum-admin-actions"><button id="curriculumAdminSave" class="admin-primary-btn" type="button">Save curriculum changes</button><p id="curriculumAdminMessage" class="settings-admin-message" role="status"></p></div>`;
  byId("analyticsPanel").append(panel);

  byId("curriculumAdminBranch").innerHTML = curriculumOrder.map((branch) =>
    `<option value="${escapeHtml(branch)}">${escapeHtml(branch)}</option>`,
  ).join("");
  byId("curriculumAdminBranch").addEventListener("change", () => {
    fillSemesterSelect();
    renderSemesterEditor();
  });
  byId("curriculumAdminSemester").addEventListener("change", renderSemesterEditor);
  byId("curriculumAdminTotal").addEventListener("input", () => { currentSemester().total = byId("curriculumAdminTotal").value; });
  byId("curriculumAdminNote").addEventListener("input", () => { currentSemester().note = byId("curriculumAdminNote").value; });
  byId("curriculumAdminCourses").addEventListener("input", updateCourseFromInput);
  byId("curriculumAdminCourses").addEventListener("click", handleCourseAction);
  byId("curriculumAdminAddCourse").addEventListener("click", () => {
    currentSemester().courses.push({ code: "NEW", course: "New course", credits: "3" });
    renderCourseRows();
    byId("curriculumAdminCourses").lastElementChild?.querySelector("input[data-field='course']")?.focus();
  });
  byId("curriculumAdminSave").addEventListener("click", saveCurriculum);
}

function currentSemester() {
  const branch = byId("curriculumAdminBranch").value;
  const semesterIndex = Number(byId("curriculumAdminSemester").value) - 1;
  return curriculum?.[branch]?.semesters?.[semesterIndex];
}

function fillSemesterSelect() {
  const branch = byId("curriculumAdminBranch").value;
  const semesters = curriculum?.[branch]?.semesters ?? [];
  byId("curriculumAdminSemester").innerHTML = semesters.map((semester, index) =>
    `<option value="${index + 1}">Semester ${index + 1}</option>`,
  ).join("");
}

function renderSemesterEditor() {
  const semester = currentSemester();
  if (!semester) return;
  byId("curriculumAdminTotal").value = semester.total ?? "";
  byId("curriculumAdminNote").value = semester.note ?? "";
  renderCourseRows();
}

function renderCourseRows() {
  const courses = currentSemester()?.courses ?? [];
  byId("curriculumAdminCourses").innerHTML = courses.map((course, index) => `
    <article class="curriculum-admin-course" data-course-index="${index}">
      <label>Course code<input data-field="code" type="text" maxlength="${LIMITS.fieldMax.short}" required value="${escapeHtml(course.code)}"></label>
      <label>Course name<input data-field="course" type="text" maxlength="${LIMITS.fieldMax.courseName}" required value="${escapeHtml(course.course)}"></label>
      <label>Credits<input data-field="credits" type="number" min="0.01" step="any" required value="${escapeHtml(course.credits)}"></label>
      <div class="curriculum-admin-course-actions">
        <button type="button" class="admin-secondary-btn" data-action="up" aria-label="Move course up"${index === 0 ? " disabled" : ""}>↑</button>
        <button type="button" class="admin-secondary-btn" data-action="down" aria-label="Move course down"${index === courses.length - 1 ? " disabled" : ""}>↓</button>
        <button type="button" class="admin-secondary-btn" data-action="delete">Remove</button>
      </div>
    </article>`).join("");
}

function updateCourseFromInput(event) {
  const input = event.target.closest("[data-field]");
  const row = input?.closest("[data-course-index]");
  if (!input || !row) return;
  const course = currentSemester()?.courses[Number(row.dataset.courseIndex)];
  if (!course) return;
  course[input.dataset.field] = input.value;
}

function handleCourseAction(event) {
  const button = event.target.closest("[data-action]");
  const row = button?.closest("[data-course-index]");
  if (!button || !row) return;
  const courses = currentSemester()?.courses;
  const index = Number(row.dataset.courseIndex);
  if (!courses) return;
  if (button.dataset.action === "delete") courses.splice(index, 1);
  else {
    const nextIndex = index + (button.dataset.action === "up" ? -1 : 1);
    if (nextIndex < 0 || nextIndex >= courses.length) return;
    [courses[index], courses[nextIndex]] = [courses[nextIndex], courses[index]];
  }
  renderCourseRows();
}

async function loadCurriculumEditorData() {
  const message = byId("curriculumAdminMessage");
  const saveButton = byId("curriculumAdminSave");
  if (!message || !saveButton) return;
  message.textContent = "Loading the saved curriculum…";
  saveButton.disabled = true;
  curriculum = await loadCurriculum();
  const loadError = getCurriculumLoadError();
  if (loadError) {
    loadedSuccessfully = false;
    message.textContent = `Saved curriculum could not be read: ${loadError.message}. Resolve the database issue before editing to avoid replacing published changes.`;
    return;
  }
  loadedSuccessfully = true;
  fillSemesterSelect();
  renderSemesterEditor();
  saveButton.disabled = false;
  message.textContent = "Curriculum loaded. Changes are saved for all visitors when you save.";
}

async function saveCurriculum() {
  const message = byId("curriculumAdminMessage");
  const saveButton = byId("curriculumAdminSave");
  if (!loadedSuccessfully) {
    message.textContent = "The published curriculum did not load, so changes cannot be saved safely.";
    return;
  }
  let normalized;
  try {
    normalized = validateCurriculumData(curriculum);
  } catch (error) {
    message.textContent = error.message || "Check that every course has a name, code, and positive credit value.";
    return;
  }
  saveButton.disabled = true;
  message.textContent = "Saving curriculum…";
  const { error } = await supabase.from(TABLES.siteSettings).upsert({
    key: SITE_SETTING_KEYS.curriculumData,
    value: JSON.stringify(normalized),
  }, { onConflict: "key" });
  saveButton.disabled = false;
  if (error) {
    message.textContent = `Curriculum could not be saved: ${error.message}. Run supabase-migration-curriculum-editor.sql in Supabase.`;
    return;
  }
  curriculum = setCurriculumData(normalized);
  renderSemesterEditor();
  message.textContent = "Curriculum saved. The updated courses now feed the public curriculum and grade calculators.";
}

export function loadCurriculumAdmin() {
  if (loadedSuccessfully) return;
  void loadCurriculumEditorData();
}
