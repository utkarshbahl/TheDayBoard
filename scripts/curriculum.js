import { STORAGE_KEYS } from "./config.js";
import { curriculum as defaults, curriculumOrder } from "./curriculum-data.js?v=20261231-fix1046";
import { loadCurriculum } from "./curriculum-runtime.js";
import { escapeHtml } from "./helpers.js?v=20261231-fix1046";

const branchSelect = document.querySelector("#branchSelect");
const semesterSelect = document.querySelector("#semesterSelect");
const branchTabs = document.querySelector("#branchTabs");
const semesterTabs = document.querySelector("#semesterTabs");
const courseRows = document.querySelector("#courseRows");
const courseBranch = document.querySelector("#courseBranch");
const courseSemester = document.querySelector("#courseSemester");
const courseCredits = document.querySelector("#courseCredits");
const courseNote = document.querySelector("#courseNote");


let curriculum = defaults;
let branch = localStorage.getItem(STORAGE_KEYS.curriculumBranch) || "CSE";
let semesterIndex = Number(localStorage.getItem(STORAGE_KEYS.curriculumSemester) || 0);
if (branch === "ME") branch = "MME";
if (!curriculum[branch]) branch = "CSE";

function renderCurriculum() {
  const selected = curriculum[branch];
  semesterIndex = Math.min(Math.max(semesterIndex, 0), selected.semesters.length - 1);
  const semester = selected.semesters[semesterIndex];

  branchSelect.innerHTML = curriculumOrder.map((key) =>
    `<option value="${escapeHtml(key)}" ${key === branch ? "selected" : ""}>${escapeHtml(key)}</option>`,
  ).join("");
  semesterSelect.innerHTML = selected.semesters.map((item, index) =>
    `<option value="${index}" ${index === semesterIndex ? "selected" : ""}>Semester ${index + 1}</option>`,
  ).join("");
  branchTabs.innerHTML = curriculumOrder.map((key) =>
    `<button type="button" class="filter-tab${key === branch ? " is-active" : ""}" data-branch="${escapeHtml(key)}" aria-pressed="${key === branch}">${escapeHtml(key)}</button>`,
  ).join("");
  semesterTabs.innerHTML = selected.semesters.map((item, index) =>
    `<button type="button" class="semester-tab${index === semesterIndex ? " is-active" : ""}" data-semester="${index}" aria-pressed="${index === semesterIndex}">Semester ${index + 1}</button>`,
  ).join("");
  courseBranch.textContent = `${branch} · ${branch.startsWith("DUAL") ? "B.TECH.-M.TECH." : "B.TECH"}`;
  courseSemester.textContent = `Semester ${semesterIndex + 1}`;
  courseCredits.textContent = semester.total;
  courseRows.innerHTML = semester.courses.map(({ code, course, credits }) =>
    `<tr><td>${escapeHtml(code)}</td><td>${escapeHtml(course)}</td><td>${escapeHtml(credits)}</td></tr>`,
  ).join("");
  courseNote.textContent = semester.note || "";
  localStorage.setItem(STORAGE_KEYS.curriculumBranch, branch);
  localStorage.setItem(STORAGE_KEYS.curriculumSemester, String(semesterIndex));
}

branchTabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-branch]");
  if (!button || button.dataset.branch === branch) return;
  branch = button.dataset.branch;
  semesterIndex = Math.min(semesterIndex, curriculum[branch].semesters.length - 1);
  renderCurriculum();
});
semesterTabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-semester]");
  if (!button) return;
  semesterIndex = Number(button.dataset.semester);
  renderCurriculum();
});
branchSelect.addEventListener("change", (event) => {
  const selectedBranch = event.target.value;
  if (!selectedBranch) return;
  branch = selectedBranch;
  semesterIndex = Math.min(semesterIndex, curriculum[branch].semesters.length - 1);
  renderCurriculum();
});
semesterSelect.addEventListener("change", (event) => {
  const selectedSemester = event.target.value;
  if (selectedSemester === undefined) return;
  semesterIndex = Number(selectedSemester);
  renderCurriculum();
});

renderCurriculum();
loadCurriculum().then((savedCurriculum) => {
  curriculum = savedCurriculum;
  if (!curriculum[branch]) branch = "CSE";
  renderCurriculum();
}).catch((error) => console.warn("Saved curriculum could not be loaded; showing built-in courses.", error));
