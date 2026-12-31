const gradePoints = {
  A: 10,
  AB: 9,
  B: 8,
  BC: 7,
  C: 6,
  CD: 5,
  D: 4,
  F: 0,
};

const rowsElement = document.querySelector("#sgpaRows");
const courseRowsElement = document.querySelector("#courseRows");
const valueElement = document.querySelector("#sgpaValue");
const summaryElement = document.querySelector("#sgpaSummary");

if (rowsElement && courseRowsElement && valueElement && summaryElement) {
  const calculate = () => {
    let weightedPoints = 0;
    let gradedCredits = 0;
    let gradedCourses = 0;

    rowsElement.querySelectorAll(".sgpa-grade").forEach((select) => {
      if (!select.value) return;
      const credits = Number(select.dataset.credits);
      weightedPoints += gradePoints[select.value] * credits;
      gradedCredits += credits;
      gradedCourses += 1;
    });

    valueElement.textContent = gradedCredits ? (weightedPoints / gradedCredits).toFixed(2) : "0.00";
    summaryElement.textContent = gradedCredits
      ? `${gradedCourses} course${gradedCourses === 1 ? "" : "s"} \u00b7 ${gradedCredits} graded credits`
      : "Select grades to see your weighted average.";
  };

  const render = () => {
    const courses = [...courseRowsElement.querySelectorAll("tr")]
      .map((row) => {
        const cells = row.querySelectorAll("td");
        return {
          code: cells[0]?.textContent.trim() || "",
          name: cells[1]?.textContent.trim() || "",
          credits: Number(cells[2]?.textContent.trim()),
        };
      })
      .filter((course) => course.name && Number.isFinite(course.credits));

    // Build with textContent only: course name/code come from DOM text
    // and must never be reinterpreted as HTML (CodeQL).
    rowsElement.replaceChildren(...courses.map((course) => {
      const label = document.createElement("label");
      label.className = "sgpa-row";
      const courseSpan = document.createElement("span");
      courseSpan.className = "sgpa-course";
      const strong = document.createElement("strong");
      strong.textContent = course.name;
      const code = document.createElement("span");
      code.textContent = course.code;
      courseSpan.append(strong, code);
      const credits = document.createElement("span");
      credits.className = "sgpa-credits";
      credits.textContent = `${course.credits} credits`;
      const select = document.createElement("select");
      select.className = "sgpa-grade";
      select.dataset.credits = String(course.credits);
      select.setAttribute("aria-label", `Grade for ${course.name}`);
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "Grade";
      select.append(placeholder, ...Object.keys(gradePoints).map((grade) => {
        const option = document.createElement("option");
        option.value = grade;
        option.textContent = `${grade} \u00b7 ${gradePoints[grade]}`;
        return option;
      }));
      select.addEventListener("change", calculate);
      label.append(courseSpan, credits, select);
      return label;
    }));
    calculate();
  };

  const observer = new MutationObserver(render);
  observer.observe(courseRowsElement, { childList: true });
  render();
}
