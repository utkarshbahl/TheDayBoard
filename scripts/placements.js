import { EXTERNAL_URLS, TIMEOUTS, LIVE, PLACEMENTS, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
import { supabase } from "./supabase.js";
const API = EXTERNAL_URLS.placementsApi;
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "\u2014").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
let placements = [];

function formatLpa(value) { return value == null ? "\u2014" : `\u20b9${Number(value).toLocaleString("en-IN")} LPA`; }
function formatStipend(value) { return value == null ? "\u2014" : `\u20b9${Number(value).toLocaleString("en-IN")}/mo`; }

function renderStats(stats) {
  byId("placementStats").innerHTML = [
    ["STUDENTS PLACED", stats.studentsPlaced], ["PLACEMENT RATE", `${stats.placementPercentage}%`],
    ["UNIQUE COMPANIES", stats.totalUniqueCompanies], ["AVG. CTC SECURED", formatLpa(stats.averageCTCSecured)],
  ].map(([label, value]) => `<article class="placement-stat"><span>${label}</span><strong>${value ?? "\u2014"}</strong></article>`).join("");
}

function renderPlacements() {
  const search = byId("placementSearch").value.trim().toLowerCase();
  const status = byId("placementStatus").value;
  const branch = byId("placementBranch").value;
  const visible = placements.filter((item) => (!search || `${item.companyName} ${item.role}`.toLowerCase().includes(search)) && (!status || item.status === status) && (!branch || item.eligibleBranches?.includes(branch)));
  const list = byId("placementList");
  if (!visible.length) { list.innerHTML = '<p class="placement-empty">No company records match those filters.</p>'; return; }
  list.innerHTML = visible.map((item) => `<article class="placement-record"><div class="placement-company"><strong>${escapeHtml(item.companyName)}</strong><span>${escapeHtml(item.role)}</span></div><div class="placement-field"><span>TYPE / BRANCHES</span><b>${escapeHtml(item.type)} \u00b7 ${escapeHtml((item.eligibleBranches || []).join(", ") || "All")}</b></div><div class="placement-field"><span>CTC</span><b>${formatLpa(item.ctc)}</b></div><div class="placement-field"><span>STIPEND</span><b>${formatStipend(item.stipend)}</b></div><div><span class="placement-status ${item.status === "Completed" ? "is-completed" : ""}">${escapeHtml(item.status)}</span></div></article>`).join("");
}

let placementsInFlight = null;
function loadPlacements() {
  if (placementsInFlight) return placementsInFlight;
  placementsInFlight = loadPlacementsNow()
    .finally(() => { placementsInFlight = null; });
  return placementsInFlight;
}
async function loadPlacementsNow() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), TIMEOUTS.placementsRequestMs);
  try {
    const [statsResponse, placementsResponse] = await Promise.all([fetch(`${API}/statistics`, { signal: controller.signal }), fetch(`${API}/placements`, { signal: controller.signal })]);
    if (!statsResponse.ok || !placementsResponse.ok) throw new Error("The live tracker is unavailable.");
    const [statsPayload, placementsPayload] = await Promise.all([statsResponse.json(), placementsResponse.json()]);
    if (!statsPayload.success || !placementsPayload.success) throw new Error("The live tracker returned an invalid response.");
    placements = placementsPayload.data || [];
    renderStats(statsPayload.data);
    renderPlacements();
    byId("placementsUpdated").textContent = `Live data \u00b7 updated ${new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date())} IST`;
  } catch (error) {
    console.error("Placement data could not be loaded.", error);
    byId("placementStats").innerHTML = '<p class="placement-empty">Live placement statistics are temporarily unavailable.</p>';
    byId("placementList").innerHTML = '<p class="placement-empty">Could not load company records. Please try again shortly.</p>';
    byId("placementsUpdated").textContent = "Live tracker unavailable.";
  } finally { window.clearTimeout(timeout); }
}

["placementSearch", "placementStatus", "placementBranch"].forEach((id) => byId(id).addEventListener(id === "placementSearch" ? "input" : "change", renderPlacements));
void loadPlacements();
// Live audit (v400): refresh on the central interval + when the
// tab returns, deduped above, instead of one read per visit.
window.setInterval(() => {
  if (!document.hidden) void loadPlacements();
}, LIVE.placementsRefreshMs);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void loadPlacements();
});

// Personal tracker (PLACEMENTS.tracker): own companies/status only,
// plain text. Signed-out visitors see nothing (no sign-in prompt);
// off hides it. Entries come only from the own-only RPC.
const trackerEl = byId("placementTracker");
const TR = PLACEMENTS.tracker;
let trackerEntries = [];
let trackerFilter = "";
let trackerFilterEnabled = true;
let trackerFilterCounted = false;
function renderTracker(status = "") {
  if (!trackerEl || trackerEl.hidden) return;
  const options = (selected) => TR.statuses.map((name) =>
    `<option value="${escapeHtml(name)}"${name === selected ? " selected" : ""}>${escapeHtml(name)}</option>`).join("");
  const visible = trackerFilterEnabled && trackerFilter
    ? trackerEntries.filter((entry) => entry.status === trackerFilter)
    : trackerEntries;
  const filterRow = trackerFilterEnabled && trackerEntries.length ? `
    <div class="placement-tracker-form">
      <label for="trackerFilter">${TR.filter.label}</label>
      <select id="trackerFilter">
        <option value=""${trackerFilter ? "" : " selected"}>${TR.filter.allLabel}</option>
        ${TR.statuses.map((name) => `<option value="${escapeHtml(name)}"${name === trackerFilter ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}
      </select>
    </div>` : "";
  const list = visible.length
    ? `<ul class="placement-tracker-list">${visible.map((entry) => `
        <li><span>${escapeHtml(entry.company)}</span>
          <label class="sr-only" for="trackerStatus-${escapeHtml(entry.id)}">${TR.statusLabel}</label>
          <select id="trackerStatus-${escapeHtml(entry.id)}" data-tracker-status="${escapeHtml(entry.id)}">${options(entry.status)}</select>
          <button type="button" data-tracker-delete="${escapeHtml(entry.id)}">${TR.removeLabel}</button></li>`).join("")}</ul>`
    : `<p class="placement-tracker-empty">${trackerEntries.length ? TR.filter.empty : TR.empty}</p>`;
  trackerEl.innerHTML = `
    <p class="placement-tracker-title">${TR.title}</p>
    <p class="placement-tracker-intro">${TR.intro}</p>
    <div class="placement-tracker-form">
      <label class="sr-only" for="trackerCompany">${TR.companyLabel}</label>
      <input id="trackerCompany" type="text" maxlength="${TR.companyMax}" placeholder="${TR.companyPlaceholder}" autocomplete="off">
      <label class="sr-only" for="trackerNewStatus">${TR.statusLabel}</label>
      <select id="trackerNewStatus">${options(TR.statuses[0])}</select>
      <button id="trackerAdd" type="button">${TR.addLabel}</button>
    </div>
    <p class="placement-tracker-status" role="status">${escapeHtml(status)}</p>
    ${filterRow}
    ${list}`;
}
async function refreshTracker(status = "") {
  const { data, error } = await supabase.rpc(RPCS.myPlacementApplications);
  if (error || !data) return false;
  trackerEntries = Array.isArray(data.entries) ? data.entries : [];
  renderTracker(status);
  return true;
}
trackerEl?.addEventListener("change", async (event) => {
  if (event.target.closest("#trackerFilter")) {
    trackerFilter = event.target.value;
    renderTracker();
    if (trackerFilter && !trackerFilterCounted) {
      trackerFilterCounted = true;
      void supabase.rpc(RPCS.recordPlacementTrackerFilter).catch(() => {});
    }
    return;
  }
  const select = event.target.closest("[data-tracker-status]");
  if (!select) return;
  select.disabled = true;
  const { error } = await supabase.rpc(RPCS.updatePlacementApplicationStatus,
    { p_id: select.dataset.trackerStatus, p_status: select.value });
  if (error) { select.disabled = false; await refreshTracker(TR.failed); return; }
  await refreshTracker(TR.updated);
});
trackerEl?.addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-tracker-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { error } = await supabase.rpc(RPCS.deletePlacementApplication,
      { p_id: deleteButton.dataset.trackerDelete });
    if (error) { deleteButton.disabled = false; await refreshTracker(TR.failed); return; }
    await refreshTracker(TR.removed);
    return;
  }
  if (!event.target.closest("#trackerAdd")) return;
  const addButton = byId("trackerAdd");
  const company = byId("trackerCompany").value.trim();
  const statusEl = trackerEl.querySelector(".placement-tracker-status");
  if (!company) { statusEl.textContent = TR.enterCompany; return; }
  addButton.disabled = true;
  addButton.textContent = TR.addingLabel;
  const { error } = await supabase.rpc(RPCS.addPlacementApplication,
    { p_company: company, p_status: byId("trackerNewStatus").value });
  if (error) {
    addButton.disabled = false;
    addButton.textContent = TR.addLabel;
    statusEl.textContent = error.code === "23505" ? TR.duplicate : TR.failed;
    return;
  }
  await refreshTracker(TR.added);
});
trackerEl?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.closest("#trackerCompany")) {
    event.preventDefault();
    byId("trackerAdd")?.click();
  }
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsTrackerEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsTrackerFilterEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, filterSetting, session]) => {
  trackerFilterEnabled = filterSetting.data?.value !== "false";
  if (!trackerEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  trackerEl.hidden = false;
  renderTracker();
  await refreshTracker();
}).catch(() => {});

// Interview prep tracker (PLACEMENTS.prep): own company/role/stage/
// date/topics checklist only, plain text. Signed-out visitors see
// nothing (no sign-in prompt); off hides it. Entries come only
// from the own-only RPC.
const prepEl = byId("placementPrep");
const PREP = PLACEMENTS.prep;
let prepEntries = [];
const CIRCLE = PLACEMENTS.prepCircle ?? {};
const COPY_CIRCLE = CIRCLE.copy ?? {};
let circleCopyEnabled = true;
let prepCircleEnabled = false;
function prepDateLabel(value) {
  if (!value) return PREP.noDateLine;
  const date = new Date(`${value}T00:00:00`);
  const label = Number.isNaN(date.getTime()) ? value
    : new Intl.DateTimeFormat("en-IN",
        { day: "numeric", month: "short", year: "numeric" }).format(date);
  return PREP.dateLine.replace("{date}", label);
}
function renderPrep(status = "") {
  if (!prepEl || prepEl.hidden) return;
  const options = (selected) => PREP.stages.map((name) =>
    `<option value="${escapeHtml(name)}"${name === selected ? " selected" : ""}>${escapeHtml(name)}</option>`).join("");
  const list = prepEntries.length
    ? `<ul class="placement-tracker-list placement-prep-list">${prepEntries.map((entry) => {
        const topics = Array.isArray(entry.topics) ? entry.topics : [];
        const done = topics.filter((topic) => topic.done).length;
        return `
        <li>
          <span>${escapeHtml(entry.company)}${entry.role ? ` \u00b7 ${escapeHtml(entry.role)}` : ""}</span>
          <label class="sr-only" for="prepStage-${escapeHtml(entry.id)}">${PREP.stageLabel}</label>
          <select id="prepStage-${escapeHtml(entry.id)}" data-prep-stage="${escapeHtml(entry.id)}">${options(entry.stage)}</select>
          <button type="button" data-prep-delete="${escapeHtml(entry.id)}">${PREP.removeLabel}</button>
          ${prepCircleEnabled ? `<button type="button" data-prep-circle="${escapeHtml(entry.company)}" data-prep-circle-topic="${escapeHtml(entry.role || entry.stage || "")}">${CIRCLE.startLabel}</button>` : ""}
          <span class="placement-prep-meta">${escapeHtml(prepDateLabel(entry.interviewDate))}${topics.length ? ` \u00b7 ${escapeHtml(PREP.topicsLine.replace("{done}", done).replace("{total}", topics.length))}` : ""}</span>
          ${topics.length ? `<span class="placement-prep-topics">${topics.map((topic, index) => `
            <label><input type="checkbox" data-prep-topic="${escapeHtml(entry.id)}" data-prep-topic-index="${index}"${topic.done ? " checked" : ""}> <span${topic.done ? ' class="is-done"' : ""}>${escapeHtml(topic.label)}</span></label>`).join("")}</span>` : ""}
        </li>`; }).join("")}</ul>`
    : `<p class="placement-tracker-empty">${PREP.empty}</p>`;
  prepEl.innerHTML = `
    <p class="placement-tracker-title">${PREP.title}</p>
    <p class="placement-tracker-intro">${PREP.intro}</p>
    <div class="placement-tracker-form">
      <label class="sr-only" for="prepCompany">${PREP.companyLabel}</label>
      <input id="prepCompany" type="text" maxlength="${PREP.companyMax}" placeholder="${PREP.companyPlaceholder}" autocomplete="off">
      <label class="sr-only" for="prepRole">${PREP.roleLabel}</label>
      <input id="prepRole" type="text" maxlength="${PREP.roleMax}" placeholder="${PREP.rolePlaceholder}" autocomplete="off">
      <label class="sr-only" for="prepStage">${PREP.stageLabel}</label>
      <select id="prepStage">${options(PREP.stages[0])}</select>
      <label class="sr-only" for="prepDate">${PREP.dateLabel}</label>
      <input id="prepDate" type="date">
      <label class="sr-only" for="prepTopics">${PREP.topicsLabel}</label>
      <input id="prepTopics" type="text" placeholder="${PREP.topicsPlaceholder}" autocomplete="off">
      <button id="prepAdd" type="button">${PREP.addLabel}</button>
    </div>
    <p class="placement-tracker-status" role="status">${escapeHtml(status)}</p>
    ${list}`;
}
async function refreshPrep(status = "") {
  const { data, error } = await supabase.rpc(RPCS.myPlacementInterviewPrep);
  if (error || !data) return false;
  prepEntries = Array.isArray(data.entries) ? data.entries : [];
  renderPrep(status);
  return true;
}
prepEl?.addEventListener("change", async (event) => {
  const topic = event.target.closest("[data-prep-topic]");
  if (topic) {
    topic.disabled = true;
    const { error } = await supabase.rpc(
      RPCS.togglePlacementInterviewPrepTopic,
      { p_id: topic.dataset.prepTopic,
        p_index: Number(topic.dataset.prepTopicIndex),
        p_done: topic.checked });
    if (error) { topic.disabled = false; await refreshPrep(PREP.failed); return; }
    await refreshPrep();
    return;
  }
  const select = event.target.closest("[data-prep-stage]");
  if (!select) return;
  select.disabled = true;
  const { error } = await supabase.rpc(
    RPCS.updatePlacementInterviewPrepStage,
    { p_id: select.dataset.prepStage, p_stage: select.value });
  if (error) { select.disabled = false; await refreshPrep(PREP.failed); return; }
  await refreshPrep(PREP.updated);
});
prepEl?.addEventListener("click", async (event) => {
  const circleButton = event.target.closest("[data-prep-circle]");
  if (circleButton) {
    circleDraft = { company: circleButton.dataset.prepCircle,
      topic: circleButton.dataset.prepCircleTopic || "",
      date: "" };
    circleStatus = "";
    renderCircles();
    byId("placementPrepCircle")?.scrollIntoView(
      { behavior: "smooth", block: "start" });
    return;
  }
  const deleteButton = event.target.closest("[data-prep-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { error } = await supabase.rpc(
      RPCS.deletePlacementInterviewPrep,
      { p_id: deleteButton.dataset.prepDelete });
    if (error) { deleteButton.disabled = false; await refreshPrep(PREP.failed); return; }
    await refreshPrep(PREP.removed);
    return;
  }
  if (!event.target.closest("#prepAdd")) return;
  const addButton = byId("prepAdd");
  const company = byId("prepCompany").value.trim();
  const statusEl = prepEl.querySelector(".placement-tracker-status");
  if (!company) { statusEl.textContent = PREP.enterCompany; return; }
  const topics = [...new Set(byId("prepTopics").value.split(",")
    .map((topic) => topic.trim().slice(0, PREP.topicMax))
    .filter(Boolean))].slice(0, PREP.maxTopics);
  addButton.disabled = true;
  addButton.textContent = PREP.addingLabel;
  const { error } = await supabase.rpc(RPCS.addPlacementInterviewPrep, {
    p_company: company,
    p_role: byId("prepRole").value.trim(),
    p_stage: byId("prepStage").value,
    p_interview_date: byId("prepDate").value || null,
    p_topics: topics,
  });
  if (error) {
    addButton.disabled = false;
    addButton.textContent = PREP.addLabel;
    statusEl.textContent = PREP.failed;
    return;
  }
  await refreshPrep(PREP.added);
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsInterviewPrepEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (!prepEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  prepEl.hidden = false;
  renderPrep();
  await refreshPrep();
}).catch(() => {});

// Company research notes (PLACEMENTS.researchNotes): own private
// note per company, edited in place, plain text. Signed-out
// visitors see nothing (no sign-in prompt); off hides it.
// Entries come only from the own-only RPC.
const notesEl = byId("placementNotes");
const NOTES = PLACEMENTS.researchNotes;
let noteEntries = [];
function noteDateLabel(value) {
  const date = new Date(value);
  const label = Number.isNaN(date.getTime()) ? ""
    : new Intl.DateTimeFormat("en-IN",
        { day: "numeric", month: "short", year: "numeric" }).format(date);
  return label ? NOTES.updatedLine.replace("{date}", label) : "";
}
function renderNotes(status = "") {
  if (!notesEl || notesEl.hidden) return;
  const list = noteEntries.length
    ? `<ul class="placement-tracker-list placement-notes-list">${noteEntries.map((entry) => `
        <li>
          <span>${escapeHtml(entry.company)}</span>
          <button type="button" data-note-save="${escapeHtml(entry.id)}">${NOTES.saveLabel}</button>
          <button type="button" data-note-delete="${escapeHtml(entry.id)}">${NOTES.removeLabel}</button>
          <label class="sr-only" for="noteText-${escapeHtml(entry.id)}">${NOTES.noteLabel} — ${escapeHtml(entry.company)}</label>
          <textarea id="noteText-${escapeHtml(entry.id)}" maxlength="${NOTES.noteMax}" data-note-text="${escapeHtml(entry.id)}">${escapeHtml(entry.note)}</textarea>
          <span class="placement-notes-updated">${escapeHtml(noteDateLabel(entry.updatedAt))}</span>
        </li>`).join("")}</ul>`
    : `<p class="placement-tracker-empty">${NOTES.empty}</p>`;
  notesEl.innerHTML = `
    <p class="placement-tracker-title">${NOTES.title}</p>
    <p class="placement-tracker-intro">${NOTES.intro}</p>
    <div class="placement-tracker-form">
      <label class="sr-only" for="noteCompany">${NOTES.companyLabel}</label>
      <input id="noteCompany" type="text" maxlength="${NOTES.companyMax}" placeholder="${NOTES.companyPlaceholder}" autocomplete="off">
      <label class="sr-only" for="noteNewText">${NOTES.noteLabel}</label>
      <textarea id="noteNewText" maxlength="${NOTES.noteMax}" placeholder="${NOTES.notePlaceholder}"></textarea>
      <button id="noteAdd" type="button">${NOTES.addLabel}</button>
    </div>
    <p class="placement-tracker-status" role="status">${escapeHtml(status)}</p>
    ${list}`;
}
async function refreshNotes(status = "") {
  const { data, error } = await supabase.rpc(RPCS.myPlacementCompanyNotes);
  if (error || !data) return false;
  noteEntries = Array.isArray(data.entries) ? data.entries : [];
  renderNotes(status);
  return true;
}
notesEl?.addEventListener("click", async (event) => {
  const saveButton = event.target.closest("[data-note-save]");
  if (saveButton) {
    if (saveButton.disabled) return;
    const id = saveButton.dataset.noteSave;
    const note = notesEl.querySelector(
      `[data-note-text="${CSS.escape(id)}"]`)?.value.trim() ?? "";
    const statusEl = notesEl.querySelector(".placement-tracker-status");
    if (!note) { statusEl.textContent = NOTES.enterNote; return; }
    saveButton.disabled = true;
    saveButton.textContent = NOTES.savingLabel;
    const { error } = await supabase.rpc(
      RPCS.updatePlacementCompanyNote, { p_id: id, p_note: note });
    if (error) { saveButton.disabled = false; await refreshNotes(NOTES.failed); return; }
    await refreshNotes(NOTES.updated);
    return;
  }
  const deleteButton = event.target.closest("[data-note-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { error } = await supabase.rpc(
      RPCS.deletePlacementCompanyNote,
      { p_id: deleteButton.dataset.noteDelete });
    if (error) { deleteButton.disabled = false; await refreshNotes(NOTES.failed); return; }
    await refreshNotes(NOTES.removed);
    return;
  }
  if (!event.target.closest("#noteAdd")) return;
  const addButton = byId("noteAdd");
  const company = byId("noteCompany").value.trim();
  const note = byId("noteNewText").value.trim();
  const statusEl = notesEl.querySelector(".placement-tracker-status");
  if (!company) { statusEl.textContent = NOTES.enterCompany; return; }
  if (!note) { statusEl.textContent = NOTES.enterNote; return; }
  addButton.disabled = true;
  addButton.textContent = NOTES.addingLabel;
  const { error } = await supabase.rpc(RPCS.addPlacementCompanyNote,
    { p_company: company, p_note: note });
  if (error) {
    addButton.disabled = false;
    addButton.textContent = NOTES.addLabel;
    statusEl.textContent = error.code === "23505" ? NOTES.duplicate : NOTES.failed;
    return;
  }
  await refreshNotes(NOTES.added);
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsCompanyNotesEnabled).maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (!notesEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  notesEl.hidden = false;
  renderNotes();
  await refreshNotes();
}).catch(() => {});

// Application diary (PLACEMENTS.applicationDiary): own private
// timeline per company + weekly summary + next-step line.
// Signed-out visitors see nothing; off hides it. Pure
// builders (unit-tested by extraction).
const diaryEl = byId("placementDiary");
const DIARY = PLACEMENTS.applicationDiary;
let diaryEntries = [];
let diaryTotal = 0;
let diarySummary = null;
let diaryTracked = [];
let diaryLoaded = false;
let diaryFailed = false;
let diaryCounted = false;
let diaryEditingId = null;
let diaryStatus = "";
const DIARY_COPY = DIARY.copy ?? {};
let diaryCopyEnabled = true;
let diaryCopyFeedback = "";
let diaryDraft = { company: "", stage: "", date: "", note: "", nextStep: "" };
function diaryDateLabel(value) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(value ?? "")
    : new Intl.DateTimeFormat("en-IN",
        { day: "numeric", month: "short", year: "numeric" }).format(date);
}
function buildPlacementDiaryLines(summary) {
  if (!summary || !summary.total) return [];
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [fill(DIARY.weekLine, {
    week: summary.weekEntries ?? 0,
    weekPlural: summary.weekEntries === 1 ? "y" : "ies",
    total: summary.total ?? 0, companies: summary.companies ?? 0 })];
  lines.push(fill(DIARY.activeLine, {
    active: summary.activeCompanies ?? 0,
    offers: summary.offers ?? 0, rejected: summary.rejected ?? 0 }));
  if (summary.nextCompany && summary.nextStep) {
    lines.push(fill(DIARY.nextStepLine, {
      company: summary.nextCompany, step: summary.nextStep }));
  }
  return lines;
}
// Group loaded entries into a timeline per company: companies
// with the newest activity first, steps oldest-first inside.
function groupPlacementDiary(entries) {
  const groups = new Map();
  for (const entry of entries ?? []) {
    const key = String(entry.company ?? "").trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { company: entry.company, entries: [] });
    groups.get(key).entries.push(entry);
  }
  const list = [...groups.values()];
  for (const group of list) {
    group.entries.sort((a, b) =>
      String(a.date).localeCompare(String(b.date))
      || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
    const latest = group.entries[group.entries.length - 1];
    group.latestStage = latest?.stage ?? "";
    group.nextStep = (DIARY.terminalStages ?? []).includes(group.latestStage)
      ? "" : (latest?.nextStep ?? "");
    group.lastDate = latest?.date ?? "";
  }
  list.sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate))
    || String(a.company).localeCompare(String(b.company)));
  return list;
}
function renderDiary() {
  if (!diaryEl || diaryEl.hidden) return;
  const head = `
    <p class="placement-tracker-title">${DIARY.title}</p>
    <p class="placement-tracker-intro">${DIARY.intro}</p>`;
  if (!diaryLoaded && !diaryFailed) {
    diaryEl.innerHTML = `${head}<p class="placement-tracker-empty">${DIARY.loading}</p>`;
    return;
  }
  if (diaryFailed && !diaryLoaded) {
    diaryEl.innerHTML = `${head}<p class="placement-tracker-empty">${DIARY.unavailable}</p>`;
    return;
  }
  const summary = buildPlacementDiaryLines(diarySummary)
    .map((line) => `<p class="placement-tracker-intro">${escapeHtml(line)}</p>`).join("");
  const stageOptions = DIARY.stages.map((name) =>
    `<option value="${escapeHtml(name)}"${name === (diaryDraft.stage || DIARY.stages[0]) ? " selected" : ""}>${escapeHtml(name)}</option>`).join("");
  const today = new Date().toLocaleDateString("en-CA");
  const groups = groupPlacementDiary(diaryEntries);
  const list = groups.length
    ? groups.map((group) => `
      <div class="placement-diary-company">
        <p class="placement-diary-company-name">${escapeHtml(group.company)}${group.nextStep ? ` <span class="placement-prep-meta">${escapeHtml(DIARY.companyNextStepLine.replace("{step}", group.nextStep))}</span>` : ""}</p>
        <ul class="placement-tracker-list">${group.entries.map((entry) => `
          <li><span>${escapeHtml(DIARY.entryLine.replace("{date}", diaryDateLabel(entry.date)).replace("{stage}", entry.stage))}${entry.note ? ` — ${escapeHtml(entry.note)}` : ""}</span>
            <button type="button" data-diary-edit="${escapeHtml(entry.id)}">${DIARY.editLabel}</button>
            <button type="button" data-diary-delete="${escapeHtml(entry.id)}">${DIARY.removeLabel}</button></li>`).join("")}</ul>
      </div>`).join("")
    : `<p class="placement-tracker-empty">${DIARY.empty}</p>`;
  const more = diaryTotal > diaryEntries.length
    ? `<div class="placement-tracker-form"><button id="diaryMore" type="button">${DIARY.loadMore} · ${escapeHtml(DIARY.showing.replace("{shown}", diaryEntries.length).replace("{total}", diaryTotal))}</button></div>` : "";
  const copyButton = diaryCopyEnabled && diaryEntries.length
    ? `<div class="placement-tracker-form"><button id="diaryCopy" type="button">${escapeHtml(diaryCopyFeedback || DIARY_COPY.label || "")}</button></div>` : "";
  diaryEl.innerHTML = `${head}${summary}${copyButton}
    <div class="placement-tracker-form">
      <label class="sr-only" for="diaryCompany">${DIARY.companyLabel}</label>
      <input id="diaryCompany" type="text" maxlength="${DIARY.companyMax}" placeholder="${DIARY.companyPlaceholder}" autocomplete="off" list="diaryCompanies" value="${escapeHtml(diaryDraft.company)}">
      <datalist id="diaryCompanies">${diaryTracked.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("")}</datalist>
      <label class="sr-only" for="diaryStage">${DIARY.stageLabel}</label>
      <select id="diaryStage">${stageOptions}</select>
      <label class="sr-only" for="diaryDate">${DIARY.dateLabel}</label>
      <input id="diaryDate" type="date" value="${escapeHtml(diaryDraft.date || today)}">
      <label class="sr-only" for="diaryNote">${DIARY.noteLabel}</label>
      <input id="diaryNote" type="text" maxlength="${DIARY.noteMax}" placeholder="${DIARY.notePlaceholder}" autocomplete="off" value="${escapeHtml(diaryDraft.note)}">
      <label class="sr-only" for="diaryNextStep">${DIARY.nextStepLabel}</label>
      <input id="diaryNextStep" type="text" maxlength="${DIARY.nextStepMax}" placeholder="${DIARY.nextStepPlaceholder}" autocomplete="off" value="${escapeHtml(diaryDraft.nextStep)}">
      <button id="diaryAdd" type="button">${diaryEditingId ? DIARY.saveChanges : DIARY.addLabel}</button>
      ${diaryEditingId ? `<button id="diaryCancel" type="button">${DIARY.cancelEdit}</button>` : ""}
    </div>
    <p class="placement-tracker-status" role="status">${escapeHtml(diaryStatus)}</p>
    ${list}${more}`;
}
async function refreshDiary(append = false) {
  const countView = !diaryCounted && !append;
  const { data, error } = await supabase.rpc(
    RPCS.myPlacementApplicationDiary, {
      p_limit: DIARY.pageSize,
      p_offset: append ? diaryEntries.length : 0,
      p_count_view: countView });
  if (error || !data) { diaryFailed = true; renderDiary(); return false; }
  if (data.enabled === false) { diaryEl.hidden = true; return false; }
  if (countView) diaryCounted = true;
  const entries = Array.isArray(data.entries) ? data.entries : [];
  diaryEntries = append ? diaryEntries.concat(entries) : entries;
  diaryTotal = Number(data.total) || 0;
  diarySummary = data.summary ?? null;
  diaryTracked = Array.isArray(data.trackedCompanies)
    ? data.trackedCompanies : [];
  diaryLoaded = true; diaryFailed = false;
  renderDiary();
  return true;
}
diaryEl?.addEventListener("input", () => {
  diaryDraft = {
    company: byId("diaryCompany")?.value ?? "",
    stage: byId("diaryStage")?.value ?? "",
    date: byId("diaryDate")?.value ?? "",
    note: byId("diaryNote")?.value ?? "",
    nextStep: byId("diaryNextStep")?.value ?? "",
  };
});
// Copy application diary (PLACEMENTS.applicationDiary.copy):
// weekly summary + per-company timeline as plain text,
// clipboard only. Pure builder (unit-tested by extraction).
function buildPlacementDiaryCopyText(summary, entries, total) {
  const lines = [DIARY_COPY.heading ?? "",
    ...buildPlacementDiaryLines(summary), "",
    DIARY_COPY.timelineTitle ?? ""];
  for (const group of groupPlacementDiary(entries)) {
    lines.push(group.company);
    for (const entry of group.entries) {
      lines.push((DIARY_COPY.entryLine ?? "")
        .replace("{date}", diaryDateLabel(entry.date))
        .replace("{stage}", entry.stage));
      if (entry.note) lines.push((DIARY_COPY.noteLine ?? "")
        .replace("{note}", entry.note));
    }
    if (group.nextStep) lines.push(DIARY.companyNextStepLine
      .replace("{step}", group.nextStep));
  }
  if ((total ?? (entries ?? []).length) > (entries ?? []).length) {
    lines.push((DIARY_COPY.showing ?? "")
      .replace("{shown}", (entries ?? []).length)
      .replace("{total}", total));
  }
  return lines.join("\n");
}
diaryEl?.addEventListener("click", async (event) => {
  if (event.target.closest("#diaryCopy")) {
    const button = event.target.closest("#diaryCopy");
    if (!diaryCopyEnabled || !diaryEntries.length || button.disabled) return;
    button.disabled = true;
    try {
      await navigator.clipboard.writeText(buildPlacementDiaryCopyText(
        diarySummary, diaryEntries, diaryTotal));
      diaryCopyFeedback = DIARY_COPY.copiedLabel;
      void Promise.resolve(supabase.rpc(RPCS.recordPlacementDiaryCopy,
        { p_entries: diaryEntries.length })).catch(() => {});
    } catch {
      diaryCopyFeedback = DIARY_COPY.failedLabel;
    }
    renderDiary();
    setTimeout(() => { diaryCopyFeedback = ""; renderDiary(); },
      DIARY_COPY.feedbackMs);
    return;
  }
  const editButton = event.target.closest("[data-diary-edit]");
  if (editButton) {
    const row = diaryEntries.find((entry) =>
      String(entry.id) === editButton.dataset.diaryEdit);
    if (!row) return;
    diaryEditingId = row.id;
    diaryDraft = { company: row.company, stage: row.stage,
      date: row.date, note: row.note ?? "", nextStep: row.nextStep ?? "" };
    diaryStatus = "";
    renderDiary();
    return;
  }
  const deleteButton = event.target.closest("[data-diary-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { data, error } = await supabase.rpc(
      RPCS.deletePlacementApplicationDiaryEntry,
      { p_id: deleteButton.dataset.diaryDelete });
    if (error || data?.ok === false) {
      diaryStatus = DIARY.failed; renderDiary(); return;
    }
    if (String(diaryEditingId) === deleteButton.dataset.diaryDelete) {
      diaryEditingId = null;
      diaryDraft = { company: "", stage: "", date: "", note: "", nextStep: "" };
    }
    diaryStatus = DIARY.removed;
    await refreshDiary();
    return;
  }
  if (event.target.closest("#diaryCancel")) {
    diaryEditingId = null;
    diaryDraft = { company: "", stage: "", date: "", note: "", nextStep: "" };
    diaryStatus = "";
    renderDiary();
    return;
  }
  if (event.target.closest("#diaryMore")) { await refreshDiary(true); return; }
  if (!event.target.closest("#diaryAdd")) return;
  const addButton = byId("diaryAdd");
  if (addButton.disabled) return;
  if (!diaryDraft.company.trim() || !diaryDraft.date) {
    diaryStatus = DIARY.invalid; renderDiary(); return;
  }
  addButton.disabled = true;
  const { data, error } = await supabase.rpc(
    RPCS.savePlacementApplicationDiaryEntry, {
      p_id: diaryEditingId,
      p_company: diaryDraft.company.trim(),
      p_stage: byId("diaryStage").value,
      p_date: diaryDraft.date,
      p_note: diaryDraft.note.trim() || null,
      p_next_step: diaryDraft.nextStep.trim() || null });
  if (error || data?.ok === false) {
    diaryStatus = DIARY.failed; renderDiary(); return;
  }
  diaryEditingId = null;
  diaryDraft = { company: diaryDraft.company, stage: "", date: "", note: "", nextStep: "" };
  diaryStatus = DIARY.added;
  await refreshDiary();
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsApplicationDiaryEnabled)
    .maybeSingle(),
  supabase.auth.getSession(),
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsApplicationDiaryCopyEnabled)
    .maybeSingle(),
]).then(async ([setting, session, copySetting]) => {
  if (copySetting.data?.value === "false") diaryCopyEnabled = false;
  if (!diaryEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  diaryEl.hidden = false;
  renderDiary();
  await refreshDiary();
}).catch(() => {});

// Group prep circle (PLACEMENTS.prepCircle): prepare for a
// company/topic together — join by code, members
// @username, shared checklist/questions, notes.
// Member-only. Pure helpers (unit-tested by extraction).
function buildPrepCircleSections(circles) {
  const key = (circle) => circle.targetDate ?? "9999-12-31";
  const open = (circles ?? [])
    .filter((circle) => circle.status === "open")
    .sort((a, b) => key(a).localeCompare(key(b)));
  const past = (circles ?? [])
    .filter((circle) => circle.status !== "open")
    .sort((a, b) => key(b).localeCompare(key(a)));
  return { open, past };
}
function prepCircleFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
function prepCircleItemLine(item) {
  return prepCircleFill(CIRCLE.itemLine, {
    mark: item.done ? CIRCLE.itemDoneMark : CIRCLE.itemOpenMark,
    kind: item.kind ?? "",
    title: item.title ?? "",
    assignee: item.assigneeUsername
      ? `@${item.assigneeUsername}` : CIRCLE.unassigned });
}
function prepCircleProgressLine(circle) {
  const items = circle.items ?? [];
  if (!items.length) return "";
  return prepCircleFill(CIRCLE.itemProgress, {
    done: items.filter((item) => item.done).length,
    total: items.length });
}
// Copy circle (PLACEMENTS.prepCircle.copy): one circle as
// plain text, clipboard only. Pure builder (unit-tested by
// extraction).
function buildPrepCircleCopyText(circle) {
  const lines = [
    prepCircleFill(COPY_CIRCLE.heading,
      { company: circle.company ?? "", topic: circle.topic ?? "" })];
  if (circle.targetDate) lines.push(prepCircleFill(
    COPY_CIRCLE.whenLine, { date: diaryDateLabel(circle.targetDate) }));
  if (circle.status === "closed") lines.push(COPY_CIRCLE.closedLine);
  lines.push("", COPY_CIRCLE.membersTitle);
  (circle.members ?? []).forEach((member) => lines.push(
    prepCircleFill(COPY_CIRCLE.memberLine,
      { username: member.username ?? "" })));
  if ((circle.items ?? []).length) {
    lines.push("", COPY_CIRCLE.itemsTitle);
    circle.items.forEach((item) => lines.push(prepCircleFill(
      COPY_CIRCLE.itemLine, {
        mark: item.done ? CIRCLE.itemDoneMark : CIRCLE.itemOpenMark,
        kind: item.kind ?? "", title: item.title ?? "",
        assignee: item.assigneeUsername
          ? `@${item.assigneeUsername}` : CIRCLE.unassigned })));
  }
  if ((circle.notes ?? []).length) {
    lines.push("", COPY_CIRCLE.notesTitle);
    circle.notes.forEach((note) => lines.push(prepCircleFill(
      COPY_CIRCLE.noteLine, { username: note.username ?? "",
        body: note.body })));
  }
  return lines.join("\n");
}
const circleEl = byId("placementPrepCircle");
let myCircles = [];
let circleLoaded = false;
let circleFailed = false;
let circleCounted = false;
let circleStatus = "";
let circleDraft = { company: "", topic: "", date: "" };
let circleJoinCode = "";
async function circleAction(run, done) {
  const { data, error } = await run();
  if (error || data?.ok === false) {
    circleStatus = done(null); renderCircles(); return;
  }
  circleStatus = done(data);
  circleLoaded = false;
  await refreshCircles();
}
function renderCircles() {
  if (!circleEl || circleEl.hidden) return;
  const head = `
    <p class="placement-tracker-title">${CIRCLE.title}</p>
    <p class="placement-tracker-intro">${CIRCLE.intro}</p>
    <p class="placement-tracker-status" role="status">${escapeHtml(circleStatus)}</p>`;
  if (!circleLoaded && !circleFailed) {
    circleEl.innerHTML = `${head}<p class="placement-tracker-empty">${CIRCLE.loading}</p>`;
    return;
  }
  if (circleFailed && !circleLoaded) {
    circleEl.innerHTML = `${head}<p class="placement-tracker-empty">${CIRCLE.failed}</p>`;
    return;
  }
  const { open, past } = buildPrepCircleSections(myCircles);
  const renderOne = (circle) => {
    const isOpen = circle.status === "open";
    const members = (circle.members ?? []).map((member) => {
      const tags = [member.isMe ? CIRCLE.you : "",
        member.isCreator ? CIRCLE.creator : ""]
        .filter(Boolean).join(", ");
      return `<li><span>${escapeHtml(prepCircleFill(CIRCLE.memberLine,
        { username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}` }))}</span></li>`;
    }).join("");
    const progress = prepCircleProgressLine(circle);
    const items = (circle.items ?? []).length
      ? `<ul class="placement-tracker-list">${circle.items.map((item) => `
          <li><span>${escapeHtml(prepCircleItemLine(item))}</span>
          ${isOpen ? `<button type="button" data-circle-item-done="${escapeHtml(item.id)}" data-done="${item.done ? "1" : ""}">${item.done ? CIRCLE.itemUndoLabel : CIRCLE.itemDoneLabel}</button>` : ""}
          ${item.isMine || circle.isCreator ? `<button type="button" data-circle-item-delete="${escapeHtml(item.id)}">${CIRCLE.deleteItem}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="placement-tracker-empty">${CIRCLE.itemsEmpty}</p>`;
    const assigneeOptions = `<option value="">${CIRCLE.unassigned}</option>`
      + (circle.members ?? []).filter((member) => member.username)
        .map((member) => `<option value="${escapeHtml(member.username)}">@${escapeHtml(member.username)}</option>`).join("");
    const itemForm = isOpen ? `
      <div class="placement-tracker-form">
        <label class="sr-only" for="circleItem-${escapeHtml(circle.id)}">${CIRCLE.itemsTitle}</label>
        <input id="circleItem-${escapeHtml(circle.id)}" type="text" maxlength="${CIRCLE.itemMax}" placeholder="${CIRCLE.itemPlaceholder}" autocomplete="off" data-circle-item-input="${escapeHtml(circle.id)}">
        <label class="sr-only" for="circleKind-${escapeHtml(circle.id)}">${CIRCLE.kindLabel}</label>
        <select id="circleKind-${escapeHtml(circle.id)}" data-circle-kind="${escapeHtml(circle.id)}">${CIRCLE.kinds.map((kind) => `<option value="${escapeHtml(kind)}">${escapeHtml(kind)}</option>`).join("")}</select>
        <label class="sr-only" for="circleAssignee-${escapeHtml(circle.id)}">${CIRCLE.assigneeLabel}</label>
        <select id="circleAssignee-${escapeHtml(circle.id)}" data-circle-assignee="${escapeHtml(circle.id)}">${assigneeOptions}</select>
        <button type="button" data-circle-item-add="${escapeHtml(circle.id)}">${CIRCLE.addItem}</button>
      </div>` : "";
    const notes = (circle.notes ?? []).length
      ? `<ul class="placement-tracker-list">${circle.notes.map((note) => `
          <li><span>${escapeHtml(prepCircleFill(CIRCLE.noteLine,
            { username: note.username ?? "", body: note.body }))}</span>
          ${note.isMe ? `<button type="button" data-circle-note-delete="${escapeHtml(note.id)}">${CIRCLE.deleteNote}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="placement-tracker-empty">${CIRCLE.notesEmpty}</p>`;
    const noteForm = isOpen ? `
      <div class="placement-tracker-form">
        <label class="sr-only" for="circleNote-${escapeHtml(circle.id)}">${CIRCLE.notesTitle}</label>
        <input id="circleNote-${escapeHtml(circle.id)}" type="text" maxlength="${CIRCLE.noteMax}" placeholder="${CIRCLE.notePlaceholder}" autocomplete="off" data-circle-note-input="${escapeHtml(circle.id)}">
        <button type="button" data-circle-note-add="${escapeHtml(circle.id)}">${CIRCLE.addNote}</button>
      </div>` : "";
    return `
      <div class="placement-diary-company">
        <p class="placement-diary-company-name">${escapeHtml(prepCircleFill(CIRCLE.circleLine, { company: circle.company ?? "", topic: circle.topic ?? "" }))}${circle.status === "closed" ? ` · ${CIRCLE.closed}` : ""}</p>
        ${circle.targetDate ? `<p class="placement-tracker-intro">${escapeHtml(prepCircleFill(CIRCLE.whenLine, { date: diaryDateLabel(circle.targetDate) }))}</p>` : ""}
        <p class="placement-tracker-intro">${escapeHtml(prepCircleFill(CIRCLE.codeLine, { code: circle.code ?? "" }))}</p>
        <p class="placement-tracker-intro">${CIRCLE.membersTitle}</p>
        <ul class="placement-tracker-list">${members}</ul>
        <p class="placement-tracker-intro">${CIRCLE.itemsTitle}${progress ? ` · ${escapeHtml(progress)}` : ""}</p>
        ${items}${itemForm}
        <p class="placement-tracker-intro">${CIRCLE.notesTitle}</p>
        ${notes}${noteForm}
        <div class="placement-tracker-form">${circleCopyEnabled ? `<button type="button" data-circle-copy="${escapeHtml(circle.id)}">${COPY_CIRCLE.label}</button>` : ""}${circle.status !== "closed" ? `<button type="button" data-circle-leave="${escapeHtml(circle.id)}" data-creator="${circle.isCreator ? "1" : ""}">${circle.isCreator ? CIRCLE.close : CIRCLE.leave}</button>` : ""}</div>
      </div>`;
  };
  circleEl.innerHTML = `${head}
    <div class="placement-tracker-form">
      <label class="sr-only" for="circleCompany">${CIRCLE.companyLabel}</label>
      <input id="circleCompany" type="text" maxlength="${CIRCLE.companyMax}" placeholder="${CIRCLE.companyPlaceholder}" autocomplete="off" value="${escapeHtml(circleDraft.company)}">
      <label class="sr-only" for="circleTopic">${CIRCLE.topicLabel}</label>
      <input id="circleTopic" type="text" maxlength="${CIRCLE.topicMax}" placeholder="${CIRCLE.topicPlaceholder}" autocomplete="off" value="${escapeHtml(circleDraft.topic)}">
      <label class="sr-only" for="circleDate">${CIRCLE.dateLabel}</label>
      <input id="circleDate" type="date" value="${escapeHtml(circleDraft.date)}">
      <button id="circleCreate" type="button">${CIRCLE.create}</button>
    </div>
    <div class="placement-tracker-form">
      <label class="sr-only" for="circleJoinCode">${CIRCLE.joinPlaceholder}</label>
      <input id="circleJoinCode" type="text" maxlength="${CIRCLE.codeLength}" placeholder="${CIRCLE.joinPlaceholder}" autocomplete="off" value="${escapeHtml(circleJoinCode)}">
      <button id="circleJoin" type="button">${CIRCLE.join}</button>
    </div>
    ${!open.length && !past.length ? `<p class="placement-tracker-empty">${CIRCLE.empty}</p>` : ""}
    ${open.length ? `<p class="placement-tracker-intro">${CIRCLE.openTitle}</p>${open.map(renderOne).join("")}` : ""}
    ${past.length ? `<p class="placement-tracker-intro">${CIRCLE.pastTitle}</p>${past.map(renderOne).join("")}` : ""}`;
}
async function refreshCircles() {
  if (!prepCircleEnabled) return false;
  renderCircles();
  const countView = !circleCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myPlacementPrepCircles, { p_count_view: countView });
  if (error || !data) { circleFailed = true; renderCircles(); return false; }
  if (data.enabled === false) {
    prepCircleEnabled = false; circleEl.hidden = true;
    renderPrep(); return false;
  }
  if (countView) circleCounted = true;
  circleCopyEnabled = data.copyEnabled !== false;
  myCircles = Array.isArray(data.circles) ? data.circles : [];
  circleLoaded = true; circleFailed = false;
  renderCircles();
  return true;
}
circleEl?.addEventListener("input", (event) => {
  if (event.target.closest("#circleJoinCode")) {
    circleJoinCode = event.target.value; return;
  }
  circleDraft = {
    company: byId("circleCompany")?.value ?? circleDraft.company,
    topic: byId("circleTopic")?.value ?? circleDraft.topic,
    date: byId("circleDate")?.value ?? circleDraft.date,
  };
});
circleEl?.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const pick = (selector, id) => circleEl.querySelector(
    `[${selector}="${CSS.escape(id)}"]`);
  if (button.id === "circleCreate") {
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.createPlacementPrepCircle, {
        p_company: circleDraft.company.trim(),
        p_topic: circleDraft.topic.trim(),
        p_target_date: circleDraft.date || null }),
      (data) => (data?.ok ? CIRCLE.created : CIRCLE.createFailed));
    return;
  }
  if (button.id === "circleJoin") {
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.joinPlacementPrepCircle, { p_code: circleJoinCode }),
      (data) => (!data?.ok ? CIRCLE.joinFailed
        : data.already ? CIRCLE.joinAlready : CIRCLE.joined));
    return;
  }
  if (button.dataset.circleItemAdd) {
    const id = button.dataset.circleItemAdd;
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.addPlacementPrepCircleItem, {
        p_circle: id,
        p_title: pick("data-circle-item-input", id)?.value ?? "",
        p_kind: pick("data-circle-kind", id)?.value ?? CIRCLE.kinds[0],
        p_assignee: pick("data-circle-assignee", id)?.value || null }),
      (data) => (data?.ok ? "" : CIRCLE.itemFailed));
    return;
  }
  if (button.dataset.circleItemDone) {
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.setPlacementPrepCircleItemDone, {
        p_item: button.dataset.circleItemDone,
        p_done: !button.dataset.done }),
      (data) => (data?.ok ? "" : CIRCLE.itemFailed));
    return;
  }
  if (button.dataset.circleItemDelete) {
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.deletePlacementPrepCircleItem,
      { p_item: button.dataset.circleItemDelete }),
      (data) => (data?.ok ? "" : CIRCLE.itemFailed));
    return;
  }
  if (button.dataset.circleNoteAdd) {
    const id = button.dataset.circleNoteAdd;
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.addPlacementPrepCircleNote, {
        p_circle: id,
        p_body: pick("data-circle-note-input", id)?.value ?? "" }),
      (data) => (data?.ok ? "" : CIRCLE.noteFailed));
    return;
  }
  if (button.dataset.circleNoteDelete) {
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.deletePlacementPrepCircleNote,
      { p_note: button.dataset.circleNoteDelete }),
      (data) => (data?.ok ? "" : CIRCLE.noteFailed));
    return;
  }
  if (button.dataset.circleCopy) {
    const circle = myCircles.find((entry) =>
      String(entry.id) === button.dataset.circleCopy);
    if (!circle || !circleCopyEnabled) return;
    button.disabled = true;
    try {
      await navigator.clipboard.writeText(
        buildPrepCircleCopyText(circle));
      button.textContent = COPY_CIRCLE.copiedLabel;
      void Promise.resolve(supabase.rpc(
        RPCS.recordPlacementPrepCircleCopy,
        { p_circle: circle.id })).catch(() => {});
    } catch {
      button.textContent = COPY_CIRCLE.failedLabel;
    }
    setTimeout(() => {
      button.disabled = false;
      button.textContent = COPY_CIRCLE.label ?? "";
    }, COPY_CIRCLE.feedbackMs);
    return;
  }
  if (button.dataset.circleLeave) {
    if (!window.confirm(button.dataset.creator
        ? CIRCLE.closeConfirm : CIRCLE.leaveConfirm)) return;
    button.disabled = true;
    await circleAction(() => supabase.rpc(
      RPCS.leavePlacementPrepCircle,
      { p_circle: button.dataset.circleLeave }),
      (data) => (!data?.ok ? CIRCLE.leaveFailed
        : data.closed ? CIRCLE.closedDone : CIRCLE.left));
  }
});
void Promise.all([
  supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.placementsPrepCircleEnabled)
    .maybeSingle(),
  supabase.auth.getSession(),
]).then(async ([setting, session]) => {
  if (!circleEl || setting.data?.value === "false"
      || !session.data?.session?.user) return;
  prepCircleEnabled = true;
  circleEl.hidden = false;
  renderPrep();
  renderCircles();
  await refreshCircles();
}).catch(() => {});
