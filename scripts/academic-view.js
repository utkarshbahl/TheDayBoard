import { STORAGE_KEYS } from "./config.js";
const tabs = [...document.querySelectorAll(".academic-view-tab")];
const views = new Map(tabs.map((tab) => [
  tab.id === "curriculumTab" ? "curriculum"
    : tab.id === "sgpaTab" ? "sgpa"
      : tab.id === "cgpaTab" ? "cgpa"
        : tab.id === "subjectDashboardTab" ? "subjectDashboard"
          : tab.id === "timetableTab" ? "timetable"
          : tab.id === "attendanceTab" ? "attendance"
            : tab.id === "examPlannerTab" ? "examPlanner"
              : tab.id === "revisionPlannerTab" ? "revisionPlanner"
              : tab.id === "revisionTimetableTab" ? "revisionTimetable"
              : tab.id === "syllabusCoverageTab" ? "syllabusCoverage"
              : tab.id === "studyLogTab" ? "studyLog"
              : tab.id === "flashcardsTab" ? "flashcards"
              : tab.id === "assignmentsTab" ? "assignments"
              : tab.id === "teamAssignmentsTab" ? "teamAssignments"
              : tab.id === "marksTab" ? "marks"
              : tab.id === "semesterPlannerTab" ? "semesterPlanner"
              : tab.id === "studyRoomsTab" ? "studyRooms"
              : tab.id === "revisionClubTab" ? "revisionClub"
              : tab.id === "notesTab" ? "notes"
              : tab.id === "resourcesTab" ? "resources"
              : tab.id === "resourceRequestsTab" ? "resourceRequests"
              : tab.id === "doubtSessionsTab" ? "doubtSessions"
              : tab.id === "studyRoomSlotsTab" ? "studyRoomSlots"
              : tab.id === "labPartnersTab" ? "labPartners"
              : tab.id === "noteReviewsTab" ? "noteReviews"
              : tab.id === "pyqTrackerTab" ? "pyqTracker"
              : tab.id === "backlogTrackerTab" ? "backlogTracker"
              : tab.id === "certificateVaultTab" ? "certificateVault"
              : tab.id === "formulaSheetVaultTab" ? "formulaSheetVault"
              : "gradeTracker",
  { tab, panel: document.getElementById(tab.getAttribute("aria-controls")) },
]));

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

  try {
    localStorage.setItem(STORAGE_KEYS.academicHelpView, view);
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
  setView(localStorage.getItem(STORAGE_KEYS.academicHelpView) || "curriculum");
} catch (_) {
  setView("curriculum");
}
