const tabs = [...document.querySelectorAll(".academic-view-tab")];
const views = new Map(tabs.map((tab) => [
  tab.id === "curriculumTab" ? "curriculum"
    : tab.id === "sgpaTab" ? "sgpa"
      : tab.id === "marksCalculatorTab" ? "marks"
        : "grade-tracker",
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

  if (view === "grade-tracker") {
    const frame = activeView.panel.querySelector("iframe[data-src]");
    if (frame) {
      frame.src = frame.dataset.src;
      delete frame.dataset.src;
    }

    if (view === "marks") {
      document.dispatchEvent(new CustomEvent("marks-calculator-open"));
    }
  }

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
