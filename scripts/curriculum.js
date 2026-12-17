import { curriculum as defaults, curriculumOrder } from "./curriculum-data.js";
import { loadCurriculum } from "./curriculum-runtime.js";
import { supabase } from "./supabase.js";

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
let courseCatalog = [];
let courseOfferings = [];
let cifDetailsLoadError = false;
const courseDetailsById = new Map();
if (branch === "ME") branch = "MME";
if (!curriculum[branch]) branch = "CSE";

const normalizeTitle = (value) => String(value || "")
  .toLowerCase()
  .replace(/&/g, " and ")
  .replace(/[^a-z0-9 ]/g, " ")
  .split(/\s+/)
  .filter((word) => word && !["the", "and", "of", "for", "in", "course"].includes(word))
  .map((word) => word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word);

function findCourseInformation(course, semesterNumber) {
  const wantedTokens = new Set(normalizeTitle(course.course));
  const offeredIds = new Set(courseOfferings
    .filter((offering) => offering.program_key === branch && Number(offering.semester) === semesterNumber)
    .map((offering) => offering.course_id));
  const wantedCode = String(course.code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  let best = null;
  let bestScore = 0;
  for (const candidate of courseCatalog) {
    if (offeredIds.size && !offeredIds.has(candidate.id)) continue;
    const candidateTokens = new Set(normalizeTitle(candidate.course_title));
    const sharedTokens = [...wantedTokens].filter((token) => candidateTokens.has(token)).length;
    const titleScore = sharedTokens / Math.max(1, new Set([...wantedTokens, ...candidateTokens]).size);
    const candidateCode = String(candidate.course_code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const score = titleScore + (wantedCode && candidateCode === wantedCode ? 0.2 : 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return bestScore >= 0.24 ? best : null;
}

function renderInformation(course) {
  const section = (title, body, className = "") => body
    ? `<section class="curriculum-detail-section ${className}"><h4>${title}</h4>${body}</section>`
    : "";
  const facts = [
    ["Course type", course.course_type],
    ["Prerequisite", course.prerequisites],
    ["Contact hours", course.total_contact_hours],
    ["Term", course.term_label],
  ].filter(([, value]) => value);
  const courseFacts = facts.length
    ? `<dl class="curriculum-course-facts">${facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`
    : "";
  const assessmentRows = Array.isArray(course.assessment_items) ? course.assessment_items : [];
  const assessmentTable = assessmentRows.length
    ? `<div class="curriculum-detail-table-wrap"><table class="curriculum-detail-table"><thead><tr><th>Assessment</th><th>Weightage</th><th>Related outcomes</th></tr></thead><tbody>${assessmentRows.map((row) => `<tr><th>${escapeHtml(row.item)}</th><td>${escapeHtml(row.weightage)}</td><td>${escapeHtml(row.course_outcomes)}</td></tr>`).join("")}</tbody></table></div>`
    : "";
  const outcomes = Array.isArray(course.course_outcomes) ? course.course_outcomes : [];
  const originalCif = course.cif_path
    ? `<a class="curriculum-detail-pdf" href="${escapeHtml(course.cif_path)}" target="_blank" rel="noopener noreferrer">Open source CIF PDF</a>`
    : "";
  return `<div class="curriculum-course-detail">
    ${courseFacts}
    ${section("Learning objective", course.learning_objective ? `<p>${escapeHtml(course.learning_objective)}</p>` : "")}
    ${section("Course outcomes", outcomes.length ? `<ol>${outcomes.map((outcome) => `<li>${escapeHtml(outcome)}</li>`).join("")}</ol>` : "")}
    ${section("Syllabus and course topics", course.course_topics ? `<pre>${escapeHtml(course.course_topics)}</pre>` : "")}
    ${section("Assessment and marks breakdown", assessmentTable)}
    ${section("CO–PO / PSO mapping", course.co_po_matrices ? `<pre class="curriculum-matrix">${escapeHtml(course.co_po_matrices)}</pre>` : "")}
    ${section("Textbooks and references", course.references_text ? `<p>${escapeHtml(course.references_text)}</p>` : "")}
    ${course.complete_content ? `<details class="curriculum-full-cif"><summary>Complete CIF transcription · all pages</summary><pre>${escapeHtml(course.complete_content)}</pre></details>` : ""}
    ${originalCif}
  </div>`;
}

function renderCurriculum() {
  const selected = curriculum[branch];
  semesterIndex = Math.min(Math.max(semesterIndex, 0), selected.semesters.length - 1);
  const semester = selected.semesters[semesterIndex];
  const semesterNumber = semesterIndex + 1;

  branchTabs.innerHTML = curriculumOrder.map((key) =>
    `<button class="filter-tab ${key === branch ? "is-active" : ""}" role="tab" aria-selected="${key === branch}" data-branch="${escapeHtml(key)}">${escapeHtml(key)}</button>`,
  ).join("");
  semesterTabs.innerHTML = selected.semesters.map((item, index) =>
    `<button class="semester-tab ${index === semesterIndex ? "is-active" : ""}" aria-pressed="${index === semesterIndex}" data-semester="${index}">Sem ${index + 1}</button>`,
  ).join("");
  courseBranch.textContent = `${branch} · ${branch.startsWith("DUAL") ? "B.TECH.-M.TECH." : "B.TECH"}`;
  courseSemester.textContent = `Semester ${semesterNumber}`;
  courseCredits.textContent = semester.total;
  courseDetailsById.clear();
  courseRows.innerHTML = semester.courses.map((course, index) => {
    const information = findCourseInformation(course, semesterNumber);
    const detailId = `courseDetail${semesterIndex}${index}`;
    if (information) courseDetailsById.set(detailId, information);
    const button = information
      ? `<button class="curriculum-expand-button" type="button" data-course-detail="${detailId}" aria-expanded="false" aria-controls="${detailId}">View CIF details <span aria-hidden="true">+</span></button>`
      : "";
    return `<tr class="curriculum-course-row"><td>${escapeHtml(course.code)}</td><td>${escapeHtml(course.course)}</td><td>${escapeHtml(course.credits)}</td><td class="curriculum-detail-action">${button}</td></tr>
      ${information ? `<tr id="${detailId}" class="curriculum-detail-row" hidden><td colspan="4"><div data-course-detail-content></div></td></tr>` : ""}`;
  }).join("");
  courseNote.textContent = [semester.note, cifDetailsLoadError ? "Course CIF details are not loaded. Run the updated course information migration." : ""].filter(Boolean).join(" ");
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
courseRows.addEventListener("click", (event) => {
  const button = event.target.closest("[data-course-detail]");
  if (!button) return;
  const row = document.getElementById(button.dataset.courseDetail);
  const isExpanded = button.getAttribute("aria-expanded") === "true";
  button.setAttribute("aria-expanded", String(!isExpanded));
  row.hidden = isExpanded;
  if (!isExpanded) {
    const container = row.querySelector("[data-course-detail-content]");
    if (!container.hasChildNodes()) container.innerHTML = renderInformation(courseDetailsById.get(button.dataset.courseDetail));
  }
  button.querySelector("span").textContent = isExpanded ? "+" : "−";
  button.firstChild.textContent = isExpanded ? "View CIF details " : "Hide CIF details ";
});

renderCurriculum();
Promise.all([
  loadCurriculum(),
  supabase.from("course_information").select("id,course_code,course_title,course_type,prerequisites,total_contact_hours,term_label,learning_objective,course_outcomes,course_topics,references_text,assessment_items,co_po_matrices,complete_content,cif_path").eq("is_active", true),
  supabase.from("course_information_offerings").select("course_id,program_key,semester"),
]).then(([savedCurriculum, coursesResult, offeringsResult]) => {
  curriculum = savedCurriculum;
  if (!curriculum[branch]) branch = "CSE";
  if (!coursesResult.error && !offeringsResult.error) {
    courseCatalog = coursesResult.data || [];
    courseOfferings = offeringsResult.data || [];
  } else {
    cifDetailsLoadError = true;
    console.warn("Course CIF details are unavailable. Apply the updated course information migration.", coursesResult.error || offeringsResult.error);
  }
  renderCurriculum();
}).catch((error) => console.warn("Saved curriculum could not be loaded; showing built-in courses.", error));
