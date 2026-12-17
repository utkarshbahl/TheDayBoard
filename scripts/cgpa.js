import { curriculumOrder } from "./curriculum-data.js?v=20261220-curriculum-refresh";
import { loadCurriculum } from "./curriculum-runtime.js";

const gradePoints = { A: 10, AB: 9, B: 8, BC: 7, C: 6, CD: 5, D: 4, F: 0 };
const storageKey = "thedayboard-cgpa-grades-v1";
const branchSelect = document.getElementById("cgpaBranch");
const semestersElement = document.getElementById("cgpaSemesters");
const valueElement = document.getElementById("cgpaValue");
const summaryElement = document.getElementById("cgpaSummary");
const clearButton = document.getElementById("cgpaClear");
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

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
  const storedBranch = localStorage.getItem("curriculum-branch");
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
