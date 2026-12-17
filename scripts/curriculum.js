import { curriculum as defaults, curriculumOrder } from "./curriculum-data.js?v=20261220-curriculum-refresh";
import { loadCurriculum } from "./curriculum-runtime.js";

const branchTabs = document.querySelector("#branchTabs");
const semesterTabs = document.querySelector("#semesterTabs");
const courseRows = document.querySelector("#courseRows");
const courseBranch = document.querySelector("#courseBranch");
const courseSemester = document.querySelector("#courseSemester");
const courseCredits = document.querySelector("#courseCredits");
const courseNote = document.querySelector("#courseNote");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

let curriculum = defaults;
let branch = localStorage.getItem("curriculum-branch") || "CSE";
let semesterIndex = Number(localStorage.getItem("curriculum-semester") || 0);
if (branch === "ME") branch = "MME";
if (!curriculum[branch]) branch = "CSE";

function renderCurriculum() {
  const selected = curriculum[branch];
  semesterIndex = Math.min(Math.max(semesterIndex, 0), selected.semesters.length - 1);
  const semester = selected.semesters[semesterIndex];

  branchTabs.innerHTML = curriculumOrder.map((key) =>
    `<button class="filter-tab ${key === branch ? "is-active" : ""}" role="tab" aria-selected="${key === branch}" data-branch="${escapeHtml(key)}">${escapeHtml(key)}</button>`,
  ).join("");
  semesterTabs.innerHTML = selected.semesters.map((item, index) =>
    `<button class="semester-tab ${index === semesterIndex ? "is-active" : ""}" aria-pressed="${index === semesterIndex}" data-semester="${index}">Sem ${index + 1}</button>`,
  ).join("");
  courseBranch.textContent = `${branch} · ${branch.startsWith("DUAL") ? "B.TECH.-M.TECH." : "B.TECH"}`;
  courseSemester.textContent = `Semester ${semesterIndex + 1}`;
  courseCredits.textContent = semester.total;
  courseRows.innerHTML = semester.courses.map(({ code, course, credits }) =>
    `<tr><td>${escapeHtml(code)}</td><td>${escapeHtml(course)}</td><td>${escapeHtml(credits)}</td></tr>`,
  ).join("");
  courseNote.textContent = semester.note || "";
  localStorage.setItem("curriculum-branch", branch);
  localStorage.setItem("curriculum-semester", String(semesterIndex));
}

branchTabs.addEventListener("click", (event) => {
  const selectedBranch = event.target.closest("[data-branch]")?.dataset.branch;
  if (!selectedBranch) return;
  branch = selectedBranch;
  semesterIndex = Math.min(semesterIndex, curriculum[branch].semesters.length - 1);
  renderCurriculum();
});
semesterTabs.addEventListener("click", (event) => {
  const selectedSemester = event.target.closest("[data-semester]")?.dataset.semester;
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
