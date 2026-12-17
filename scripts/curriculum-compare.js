import { curriculumOrder } from "./curriculum-data.js?v=20261220-curriculum-refresh";
import { loadCurriculum } from "./curriculum-runtime.js";

const button = document.getElementById("compareCurriculumButton");
const panel = document.getElementById("curriculumComparePanel");
const branchA = document.getElementById("compareBranchA");
const semesterA = document.getElementById("compareSemesterA");
const branchB = document.getElementById("compareBranchB");
const semesterB = document.getElementById("compareSemesterB");
const results = document.getElementById("curriculumCompareResults");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

async function initializeComparison() {
  const curriculum = await loadCurriculum();
  if (!(button && panel && branchA && semesterA && branchB && semesterB && results)) return;
  const savedBranch = localStorage.getItem("curriculum-branch");
  const initialBranch = savedBranch === "ME" ? "MME" : curriculum[savedBranch] ? savedBranch : "CSE";
  const otherBranch = curriculumOrder[(curriculumOrder.indexOf(initialBranch) + 1) % curriculumOrder.length];
  branchA.innerHTML = curriculumOrder.map((branch) => `<option value="${escapeHtml(branch)}">${escapeHtml(branch)}</option>`).join("");
  branchB.innerHTML = branchA.innerHTML;
  branchA.value = initialBranch;
  branchB.value = otherBranch;

  function fillSemesters(select, branch, selected = 1) {
    const count = curriculum[branch].semesters.length;
    const semester = Math.min(Math.max(Number(selected) || 1, 1), count);
    select.innerHTML = Array.from({ length: count }, (_, index) =>
      `<option value="${index + 1}">Semester ${index + 1}</option>`,
    ).join("");
    select.value = String(semester);
  }

  fillSemesters(semesterA, branchA.value, Number(localStorage.getItem("curriculum-semester") || 0) + 1);
  fillSemesters(semesterB, branchB.value, Number(semesterA.value));

  const courseIdentity = (course) => {
    const name = course.course.toLocaleLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
    if (/^(program|open) elective\b|^four elective courses$|^project \+ two elective courses$|^internship \+ two elective courses$/.test(name)) return null;
    return name
      .replace(/\blaboratory\b/g, "lab")
      .split(/\s+/)
      .map((word) => word.endsWith("ies") && word.length > 4
        ? `${word.slice(0, -3)}y`
        : word.endsWith("s") && word.length > 3 && !/(ss|us|is|ics)$/.test(word)
          ? word.slice(0, -1)
          : word)
      .join(" ");
  };

  function renderCourseList(courses, commonNames) {
    return `<ul class="curriculum-compare-list">${courses.map((course) => {
      const shared = commonNames.has(courseIdentity(course));
      return `<li class="${shared ? "is-shared" : ""}"><span><strong>${escapeHtml(course.course)}</strong><small>${escapeHtml(course.code)} · ${escapeHtml(course.credits)} credits</small></span><em>${shared ? "Shared" : "Different"}</em></li>`;
    }).join("")}</ul>`;
  }

  function renderComparison() {
    const branchOne = branchA.value;
    const branchTwo = branchB.value;
    const semOneIndex = Number(semesterA.value) - 1;
    const semTwoIndex = Number(semesterB.value) - 1;
    const semOne = curriculum[branchOne].semesters[semOneIndex];
    const semTwo = curriculum[branchTwo].semesters[semTwoIndex];
    const namesOne = new Set(semOne.courses.map(courseIdentity).filter(Boolean));
    const namesTwo = new Set(semTwo.courses.map(courseIdentity).filter(Boolean));
    const commonNames = new Set([...namesOne].filter((name) => namesTwo.has(name)));
    const titleOne = `${branchOne} · Semester ${semOneIndex + 1}`;
    const titleTwo = `${branchTwo} · Semester ${semTwoIndex + 1}`;
    results.innerHTML = `
      <p class="curriculum-compare-summary">${commonNames.size} shared course${commonNames.size === 1 ? "" : "s"} by equivalent title. Generic elective placeholders are listed separately.</p>
      <div class="curriculum-compare-columns">
        <article class="curriculum-compare-side"><header><h3>${escapeHtml(titleOne)}</h3><span>${escapeHtml(semOne.total)}</span></header>${renderCourseList(semOne.courses, commonNames)}</article>
        <article class="curriculum-compare-side"><header><h3>${escapeHtml(titleTwo)}</h3><span>${escapeHtml(semTwo.total)}</span></header>${renderCourseList(semTwo.courses, commonNames)}</article>
      </div>`;
  }

  branchA.addEventListener("change", () => {
    fillSemesters(semesterA, branchA.value, semesterA.value);
    if (!panel.hidden) renderComparison();
  });
  branchB.addEventListener("change", () => {
    fillSemesters(semesterB, branchB.value, semesterB.value);
    if (!panel.hidden) renderComparison();
  });
  [semesterA, semesterB].forEach((select) => select.addEventListener("change", () => {
    if (!panel.hidden) renderComparison();
  }));
  button.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    button.textContent = panel.hidden ? "Compare branches and semesters" : "Close comparison";
    if (!panel.hidden) renderComparison();
  });
}

initializeComparison().catch((error) => console.warn("Curriculum comparison could not be initialized.", error));
