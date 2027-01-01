import { STORAGE_KEYS, watchFirebaseData } from "./config.js";
const grades = ["A", "AB", "B", "BC", "C", "CD", "D", "F"];
const subjects = [
  { id: "tce", label: "TCE" },
  { id: "code", label: "CODE" },
  { id: "clp", label: "CLP" },
  { id: "pps", label: "PPS" },
  { id: "be", label: "BE" },
  { id: "be-lab", label: "BE-LAB" },
];
const CACHE_KEY = STORAGE_KEYS.gradeCutoffsCache;
const rows = document.getElementById("gradeTrackerRows");
const status = document.getElementById("gradeTrackerStatus");
const updated = document.getElementById("gradeTrackerUpdated");
let hasSavedSummaries = false;
let connectionStarted = false;

function renderSummaries(summaries) {
  const fragment = document.createDocumentFragment();
  subjects.forEach(({ id, label }) => {
    const summary = summaries[id] ?? {};
    const row = document.createElement("tr");
    const subject = document.createElement("th");
    subject.scope = "row";
    subject.textContent = label;
    row.append(subject);
    grades.forEach((grade) => {
      const cell = document.createElement("td");
      const marks = summary[grade];
      cell.textContent = typeof marks === "number" && Number.isFinite(marks) ? String(marks) : "—";
      row.append(cell);
    });
    const passing = document.createElement("td");
    passing.textContent = typeof summary.D === "number" && Number.isFinite(summary.D) ? String(summary.D) : "—";
    row.append(passing);
    fragment.append(row);
  });
  rows.replaceChildren(fragment);
}

function readCachedSummaries() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!cached || typeof cached.summaries !== "object" || !cached.summaries) return null;
    return cached;
  } catch (error) {
    console.warn("Saved grade summaries could not be read.", error);
    return null;
  }
}

function saveSummaries(summaries, timestamp) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ summaries, timestamp }));
    return true;
  } catch (error) {
    console.warn("Grade summaries could not be saved for offline viewing.", error);
    return false;
  }
}

function formatUpdated(timestamp) {
  const date = timestamp ? new Date(timestamp) : null;
  updated.textContent = date && Number.isFinite(date.getTime())
    ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "—";
}

function connectToLiveSummaries() {
  watchFirebaseData("grades", (data) => {
    const summaries = {};
    for (const [id, summary] of Object.entries(data?.summaries || {})) {
      if (!subjects.some((item) => item.id === id)) continue;
      summaries[id] = Object.fromEntries(grades.flatMap((grade) =>
        typeof summary?.[grade] === "number" && Number.isFinite(summary[grade]) ? [[grade, summary[grade]]] : [],
      ));
    }
    const timestamp = data?.updatedAt ? Date.parse(data.updatedAt) : null;
    renderSummaries(summaries);
    const saved = saveSummaries(summaries, timestamp);
    if (saved) hasSavedSummaries = Object.keys(summaries).length > 0;
    formatUpdated(timestamp);
    status.textContent = timestamp
      ? "Live updates connected. New aggregate reports will appear automatically."
      : "Live updates connected. Waiting for the first aggregate reports.";
  }, (error) => {
    console.error("Live grade summaries could not be loaded.", error);
    status.textContent = "Live updates are unavailable. Showing the last saved summaries, if available.";
  });
}

const cached = readCachedSummaries();
if (cached) {
  hasSavedSummaries = Object.keys(cached.summaries).length > 0;
  renderSummaries(cached.summaries);
  formatUpdated(cached.timestamp);
  status.textContent = "Showing saved summaries while live updates connect.";
}

if (rows && status && updated) {
  const startLiveUpdates = () => {
    if (!navigator.onLine) {
      status.textContent = hasSavedSummaries
        ? "Offline. Showing the last saved grade summaries."
        : "Offline. No saved grade summaries are available on this device.";
      return;
    }
    if (connectionStarted) return;
    connectionStarted = true;
    connectToLiveSummaries();
  };
  window.addEventListener("online", startLiveUpdates);
  window.addEventListener("offline", startLiveUpdates);
  startLiveUpdates();
}
