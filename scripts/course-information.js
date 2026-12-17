import { supabase } from "./supabase.js";
import { loadCurriculum } from "./curriculum-runtime.js";
import { curriculumOrder } from "./curriculum-data.js";

const programSelect = document.querySelector("#courseInformationProgram");
const semesterSelect = document.querySelector("#courseInformationSemester");
const status = document.querySelector("#courseInformationStatus");
const list = document.querySelector("#courseInformationCourses");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

let catalog = [];
let offerings = [];
let programs = {};

function renderCourses() {
  const program = programSelect.value;
  const semester = Number(semesterSelect.value);
  const courseIds = new Set(offerings
    .filter((offering) => offering.program_key === program && Number(offering.semester) === semester)
    .map((offering) => offering.course_id));
  const courses = catalog
    .filter((course) => courseIds.has(course.id))
    .sort((first, second) => first.course_title.localeCompare(second.course_title));

  status.textContent = `${courses.length} course${courses.length === 1 ? "" : "s"} for ${programs[program]?.name || program}, semester ${semester}.`;
  list.innerHTML = courses.length ? courses.map((course) => `
    <article class="course-information-card">
      <div class="course-information-card-heading">
        <span class="course-information-code">${escapeHtml(course.course_code)}</span>
        <span class="course-information-credits">${course.credits === null ? "Credits not listed" : `${escapeHtml(course.credits)} credits`}</span>
      </div>
      <h3>${escapeHtml(course.course_title)}</h3>
      <dl class="course-information-meta">
        ${course.course_type ? `<div><dt>Type</dt><dd>${escapeHtml(course.course_type)}</dd></div>` : ""}
        ${course.prerequisites ? `<div><dt>Prerequisite</dt><dd>${escapeHtml(course.prerequisites)}</dd></div>` : ""}
        ${course.total_contact_hours ? `<div><dt>Contact hours</dt><dd>${escapeHtml(course.total_contact_hours)}</dd></div>` : ""}
      </dl>
      ${course.learning_objective ? `<p class="course-information-objective">${escapeHtml(course.learning_objective)}</p>` : ""}
      <details class="course-information-details">
        <summary>Full course details <span aria-hidden="true">+</span></summary>
        <div class="course-information-detail-content">
          ${course.learning_objective ? `<section><h4>Learning objective</h4><p>${escapeHtml(course.learning_objective)}</p></section>` : ""}
          ${course.course_outcomes?.length ? `<section><h4>Course outcomes</h4><ol>${course.course_outcomes.map((outcome) => `<li>${escapeHtml(outcome)}</li>`).join("")}</ol></section>` : ""}
          ${course.course_topics ? `<section><h4>Syllabus topics</h4><div class="course-information-syllabus">${escapeHtml(course.course_topics).replace(/\n/g, "<br>")}</div></section>` : ""}
          ${course.references_text ? `<section><h4>Textbooks and references</h4><div class="course-information-syllabus">${escapeHtml(course.references_text).replace(/\n/g, "<br>")}</div></section>` : ""}
          <a class="course-information-link" href="${escapeHtml(course.cif_path)}" target="_blank" rel="noopener noreferrer">Open original CIF PDF</a>
        </div>
      </details>
    </article>`).join("") : `<p class="course-information-empty">No course information is available for this program and semester yet.</p>`;
}

function fillSemesters() {
  const semesters = [...new Set(offerings
    .filter((offering) => offering.program_key === programSelect.value)
    .map((offering) => Number(offering.semester)))].sort((a, b) => a - b);
  semesterSelect.innerHTML = semesters.map((semester) => `<option value="${semester}">Semester ${semester}</option>`).join("");
  semesterSelect.disabled = !semesters.length;
  renderCourses();
}

async function loadCourseInformation() {
  try {
    const [coursesResult, offeringsResult, curriculum] = await Promise.all([
      supabase.from("course_information").select("id,course_code,course_title,credits,course_type,prerequisites,total_contact_hours,learning_objective,course_outcomes,course_topics,references_text,cif_path").eq("is_active", true),
      supabase.from("course_information_offerings").select("course_id,program_key,semester"),
      loadCurriculum(),
    ]);
    if (coursesResult.error) throw coursesResult.error;
    if (offeringsResult.error) throw offeringsResult.error;
    catalog = coursesResult.data || [];
    offerings = offeringsResult.data || [];
    programs = curriculum;

    const availablePrograms = [...new Set(offerings.map((offering) => offering.program_key))];
    availablePrograms.sort((first, second) => {
      const firstIndex = curriculumOrder.indexOf(first);
      const secondIndex = curriculumOrder.indexOf(second);
      if (firstIndex === -1 && secondIndex === -1) return first.localeCompare(second);
      if (firstIndex === -1) return 1;
      if (secondIndex === -1) return -1;
      return firstIndex - secondIndex;
    });
    programSelect.innerHTML = availablePrograms.map((key) =>
      `<option value="${escapeHtml(key)}">${escapeHtml(programs[key]?.name || key)}</option>`,
    ).join("");
    programSelect.disabled = !availablePrograms.length;
    programSelect.addEventListener("change", fillSemesters);
    semesterSelect.addEventListener("change", renderCourses);
    fillSemesters();
  } catch (error) {
    status.textContent = "Course information could not be loaded.";
    list.innerHTML = `<p class="course-information-empty">${escapeHtml(error.message || "Check the course information database migration.")}</p>`;
    programSelect.disabled = true;
    semesterSelect.disabled = true;
  }
}

void loadCourseInformation();
