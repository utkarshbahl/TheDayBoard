const grades = ["A", "AB", "B", "BC", "C", "CD", "D", "F"];
const subjects = [
  { id: "tce", label: "TCE" },
  { id: "code", label: "CODE" },
  { id: "clp", label: "CLP" },
  { id: "pps", label: "PPS" },
  { id: "be", label: "BE" },
  { id: "be-lab", label: "BE-LAB" },
];
const CACHE_KEY = "thedayboard-grade-cutoffs-v1";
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

function getLatestUpdate(snapshot) {
  const times = snapshot.docs
    .map((document) => document.data().updatedAt?.toMillis?.() ?? 0)
    .filter((timestamp) => Number.isFinite(timestamp) && timestamp > 0);
  return times.length ? Math.max(...times) : null;
}

async function connectToLiveSummaries() {
  const [appModule, firestore] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js"),
  ]);
  const app = appModule.getApps().find((item) => item.name === "thedayboard-grade-readonly")
    ?? appModule.initializeApp({
      apiKey: "AIzaSyCyN0TSjlH0HIOA5sDVqRGEPpBLym0eTzs",
      authDomain: "grades-f9f5e.firebaseapp.com",
      projectId: "grades-f9f5e",
      storageBucket: "grades-f9f5e.firebasestorage.app",
      messagingSenderId: "155274999672",
      appId: "1:155274999672:web:6900a48bbd2b0949b33a8d",
    }, "thedayboard-grade-readonly");
  const database = firestore.getFirestore(app);
  firestore.onSnapshot(
    firestore.collection(database, "summaries"),
    { includeMetadataChanges: true },
    (snapshot) => {
      const summaries = {};
      snapshot.forEach((document) => {
        const subject = subjects.find((item) => item.id === document.id);
        if (!subject) return;
        const data = document.data();
        summaries[document.id] = Object.fromEntries(grades.flatMap((grade) =>
          typeof data[grade] === "number" && Number.isFinite(data[grade]) ? [[grade, data[grade]]] : [],
        ));
      });
      if (!Object.keys(summaries).length && (snapshot.metadata.fromCache || !navigator.onLine)) {
        status.textContent = !navigator.onLine
          ? hasSavedSummaries
            ? "Offline. Showing the last saved grade summaries."
            : "Offline. No saved grade summaries are available on this device."
          : hasSavedSummaries
            ? "Showing saved summaries while live updates connect."
            : "Connecting to live grade reports.";
        return;
      }
      const timestamp = getLatestUpdate(snapshot);
      renderSummaries(summaries);
      const saved = saveSummaries(summaries, timestamp);
      if (saved) hasSavedSummaries = Object.keys(summaries).length > 0;
      formatUpdated(timestamp);
      status.textContent = timestamp
        ? "Live updates connected. New aggregate reports will appear automatically."
        : "Live updates connected. Waiting for the first aggregate reports.";
    },
    (error) => {
      console.error("Live grade summaries could not be loaded.", error);
      status.textContent = "Live updates are unavailable. Showing the last saved summaries, if available.";
    },
  );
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
    connectToLiveSummaries().catch((error) => {
      connectionStarted = false;
      console.error("Grade tracker could not connect to live updates.", error);
      status.textContent = "Live updates are unavailable. Showing the last saved summaries, if available.";
    });
  };
  window.addEventListener("online", startLiveUpdates);
  window.addEventListener("offline", startLiveUpdates);
  startLiveUpdates();
}
