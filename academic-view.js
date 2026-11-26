import { getApps, initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { collection, getFirestore, onSnapshot } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const tabs = [...document.querySelectorAll(".academic-view-tab")];
const views = new Map(tabs.map((tab) => [
  tab.id === "curriculumTab" ? "curriculum" : tab.id === "sgpaTab" ? "sgpa" : "grade-tracker",
  { tab, panel: document.getElementById(tab.getAttribute("aria-controls")) },
]));
const gradeSubjects = [
  { id: "tce", label: "TCE" },
  { id: "code", label: "CODE" },
  { id: "clp", label: "CLP" },
  { id: "pps", label: "PPS" },
  { id: "be", label: "BE" },
  { id: "be-lab", label: "BE-LAB" },
];
const gradeColumns = ["A", "AB", "B", "BC", "C", "CD", "D", "F"];
const gradeTrackerRows = document.querySelector("#gradeTrackerRows");
const gradeTrackerStatus = document.querySelector("#gradeTrackerStatus");
let stopWatchingGradeTracker;

const renderGradeTracker = (summaries) => {
  gradeTrackerRows.replaceChildren();
  gradeSubjects.forEach(({ id, label }) => {
    const summary = summaries[id] || {};
    const row = document.createElement("tr");
    const subject = document.createElement("th");
    subject.scope = "row";
    subject.textContent = label;
    row.append(subject);

    gradeColumns.forEach((grade) => {
      const cell = document.createElement("td");
      const value = summary[grade];
      cell.textContent = typeof value === "number" && Number.isFinite(value) ? String(value) : "—";
      row.append(cell);
    });

    const passing = gradeColumns
      .filter((grade) => grade !== "F")
      .map((grade) => summary[grade])
      .filter((value) => typeof value === "number" && Number.isFinite(value));
    const passingCell = document.createElement("td");
    passingCell.textContent = passing.length ? String(Math.min(...passing)) : "—";
    row.append(passingCell);
    gradeTrackerRows.append(row);
  });
};

const startGradeTracker = () => {
  if (stopWatchingGradeTracker) return;
  const firebaseConfig = {
    apiKey: "AIzaSyCyN0TSjlH0HIOA5sDVqRGEPpBLym0eTzs",
    authDomain: "grades-f9f5e.firebaseapp.com",
    projectId: "grades-f9f5e",
    storageBucket: "grades-f9f5e.firebasestorage.app",
    messagingSenderId: "155274999672",
    appId: "1:155274999672:web:6900a48bbd2b0949b33a8d",
  };
  const app = getApps().find(({ name }) => name === "grade-tracker-source")
    || initializeApp(firebaseConfig, "grade-tracker-source");
  renderGradeTracker({});
  gradeTrackerStatus.textContent = "Connecting to live grade data…";
  stopWatchingGradeTracker = onSnapshot(
    collection(getFirestore(app), "summaries"),
    (snapshot) => {
      const summaries = {};
      snapshot.forEach((document) => {
        summaries[document.id] = document.data();
      });
      renderGradeTracker(summaries);
      gradeTrackerStatus.textContent = snapshot.empty
        ? "Live updates connected · no cutoffs reported yet."
        : "Live updates connected.";
      gradeTrackerStatus.setAttribute("role", "status");
    },
    (error) => {
      console.error("Grade tracker data could not be loaded.", error);
      gradeTrackerStatus.textContent = error.code === "permission-denied"
        ? "The tracker has denied access to live cutoffs."
        : "Live grade data could not be loaded. Select this tab to retry.";
      gradeTrackerStatus.setAttribute("role", "alert");
      stopWatchingGradeTracker = undefined;
    },
  );
};

const setView = (view, focusTab = false) => {
  if (!views.has(view)) view = "curriculum";
  const activeView = views.get(view);

  views.forEach(({ tab, panel }, key) => {
    const selected = key === view;
    panel.hidden = !selected;
    tab.classList.toggle("is-active", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focusTab) tab.focus();
  });

  if (view === "grade-tracker") startGradeTracker();

  try {
    localStorage.setItem("academic-help-view", view);
  } catch (_) {}
};

tabs.forEach((tab) => {
  const view = [...views].find(([, entry]) => entry.tab === tab)[0];
  tab.addEventListener("click", () => setView(view));
  tab.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = [...views.keys()].indexOf(view);
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? views.size - 1
        : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + views.size) % views.size;
    setView([...views.keys()][nextIndex], true);
  });
});

try {
  setView(localStorage.getItem("academic-help-view") || "curriculum");
} catch (_) {
  setView("curriculum");
}
