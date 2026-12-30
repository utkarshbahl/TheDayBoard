// Academics notes vault: own notes per subject (subject, title,
// body), plain text and private. Copy central in ACADEMICS.notes.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const NT = ACADEMICS.notes ?? {};
const SEARCH = NT.search ?? {};
const EXPORT = NT.export ?? {};
const panel = document.querySelector("#notesView");
const tab = document.querySelector("#notesTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): group by subject,
  // search subject/title/body on device.
  function groupNotes(entries) {
    const groups = new Map();
    [...entries].sort((a, b) =>
      String(a.subject).localeCompare(String(b.subject))
      || String(a.title).localeCompare(String(b.title)))
      .forEach((entry) => {
        if (!groups.has(entry.subject)) groups.set(entry.subject, []);
        groups.get(entry.subject).push(entry);
      });
    return [...groups.entries()].map(([subject, notes]) => ({
      subject, notes,
    }));
  }
  function filterNotes(entries, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return [...entries];
    return entries.filter((entry) =>
      [entry.subject, entry.title, entry.body]
        .some((value) => String(value ?? "").toLowerCase().includes(key)));
  }
  // Pure helper (unit-tested by extraction): your own notes as
  // plain text for the export file, grouped by subject.
  function notesToText(entries) {
    const blocks = groupNotes(entries).flatMap((group) => [
      fill(EXPORT.subjectLine, { subject: group.subject }),
      ...group.notes.flatMap((entry) => [
        fill(EXPORT.titleLine, { title: entry.title }), entry.body, "",
      ]),
    ]);
    return [EXPORT.heading ?? "", "", ...blocks].join("\n").trimEnd() + "\n";
  }
  function noteTotals(entries) {
    return {
      subjects: new Set(entries.map((e) => e.subject)).size,
      count: entries.length,
    };
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-nt-kicker></p><h2></h2></div><p data-nt-hint></p></div>
    <form class="timetable-form" data-nt-form>
      <label><span data-nt-subject-label></span><input name="subject" required data-nt-subject></label>
      <label><span data-nt-title-label></span><input name="title" required data-nt-title></label>
      <label><span data-nt-body-label></span><textarea name="body" required data-nt-body></textarea></label>
      <button type="submit" class="timetable-add" data-nt-add></button>
      <button type="button" class="timetable-add" data-nt-cancel hidden></button>
    </form>
    <p class="timetable-status" data-nt-message role="status"></p>
    <p class="timetable-class" data-nt-summary hidden></p>
    <p><button type="button" class="timetable-add" data-nt-export hidden></button></p>
    <p class="timetable-class" data-nt-search-row hidden>
      <label><span data-nt-search-label></span>
      <input type="search" data-nt-search></label>
      <button type="button" class="timetable-delete" data-nt-search-clear></button>
    </p>
    <div class="timetable-week" data-nt-list></div>`;
  panel.querySelector("[data-nt-kicker]").textContent = NT.kicker ?? "";
  panel.querySelector("h2").textContent = NT.title ?? "";
  panel.querySelector("[data-nt-hint]").textContent = NT.hint ?? "";
  panel.querySelector("[data-nt-subject-label]").textContent =
    NT.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-nt-subject]");
  subjectInput.placeholder = NT.subjectPlaceholder ?? "";
  subjectInput.maxLength = NT.subjectMaxLength ?? 80;
  panel.querySelector("[data-nt-title-label]").textContent =
    NT.titleLabel ?? "";
  const titleInput = panel.querySelector("[data-nt-title]");
  titleInput.placeholder = NT.titlePlaceholder ?? "";
  titleInput.maxLength = NT.titleMaxLength ?? 120;
  panel.querySelector("[data-nt-body-label]").textContent =
    NT.bodyLabel ?? "";
  const bodyInput = panel.querySelector("[data-nt-body]");
  bodyInput.placeholder = NT.bodyPlaceholder ?? "";
  bodyInput.maxLength = NT.bodyMaxLength ?? 5000;
  bodyInput.rows = NT.bodyRows ?? 4;
  const addButton = panel.querySelector("[data-nt-add]");
  addButton.textContent = NT.addLabel ?? "";
  const cancelButton = panel.querySelector("[data-nt-cancel]");
  cancelButton.textContent = NT.cancelEditLabel ?? "";
  if (tab && NT.tabLabel) tab.textContent = NT.tabLabel;
  const message = panel.querySelector("[data-nt-message]");
  const summary = panel.querySelector("[data-nt-summary]");
  const list = panel.querySelector("[data-nt-list]");
  const searchRow = panel.querySelector("[data-nt-search-row]");
  const searchInput = panel.querySelector("[data-nt-search]");
  const searchClear = panel.querySelector("[data-nt-search-clear]");
  const exportButton = panel.querySelector("[data-nt-export]");
  exportButton.textContent = EXPORT.label ?? "";
  panel.querySelector("[data-nt-search-label]").textContent =
    SEARCH.label ?? "";
  searchInput.placeholder = SEARCH.placeholder ?? "";
  searchInput.setAttribute("aria-label", SEARCH.label ?? "");
  searchClear.textContent = SEARCH.clearLabel ?? "";
  let entries = [];
  let exportEnabled = true;
  let editingId = null;
  let searchQuery = "";
  let searchTimer = null, searchCountedKey = "";

  function hideAll() {
    panel.dataset.notesHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function stopEditing(form) {
    editingId = null;
    form.reset();
    addButton.textContent = NT.addLabel ?? "";
    cancelButton.hidden = true;
  }

  function render() {
    searchRow.hidden = entries.length < 2;
    exportButton.hidden = !exportEnabled
      || !filterNotes(entries, searchQuery).length;
    const visible = filterNotes(entries, searchQuery);
    summary.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(NT.overallLine, noteTotals(entries));
    }
    list.replaceChildren();
    if (!entries.length || !visible.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = !entries.length
        ? (NT.empty ?? "") : (SEARCH.noMatch ?? "");
      list.append(empty);
      return;
    }
    groupNotes(visible).forEach((group) => {
      const head = document.createElement("p");
      head.className = "timetable-class";
      head.textContent = fill(NT.subjectLine, {
        subject: group.subject, count: group.notes.length,
      });
      list.append(head);
      group.notes.forEach((entry) => {
        const line = document.createElement("p");
        line.className = "timetable-class";
        const text = document.createElement("span");
        text.textContent = entry.title;
        line.append(text);
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "timetable-add";
        edit.textContent = NT.editLabel ?? "";
        edit.addEventListener("click", () => {
          editingId = entry.id;
          subjectInput.value = entry.subject;
          titleInput.value = entry.title;
          bodyInput.value = entry.body;
          addButton.textContent = NT.saveLabel ?? "";
          cancelButton.hidden = false;
          subjectInput.focus();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "timetable-delete";
        remove.textContent = NT.deleteLabel ?? "";
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          const { error } = await supabase.rpc(
            RPCS.deleteNote, { p_id: entry.id });
          if (error) {
            message.textContent = NT.deleteFailedLabel ?? "";
            remove.disabled = false;
            return;
          }
          entries = entries.filter((item) => item.id !== entry.id);
          if (editingId === entry.id) {
            stopEditing(panel.querySelector("[data-nt-form]"));
          }
          message.textContent = NT.deletedLabel ?? "";
          render();
        });
        line.append(edit, remove);
        const body = document.createElement("p");
        body.className = "notes-body";
        body.textContent = entry.body;
        list.append(line, body);
      });
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } =
        await supabase.rpc(RPCS.myNotes);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      exportEnabled = result?.exportEnabled !== false;
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Notes could not load.", error);
      message.textContent = NT.failedLabel ?? "";
    }
  }

  exportButton.addEventListener("click", () => {
    try {
      const blob = new Blob(
        [notesToText(filterNotes(entries, searchQuery))],
        { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = EXPORT.fileName ?? "my-notes.txt";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message.textContent = EXPORT.doneLabel ?? "";
      void supabase.rpc(RPCS.recordNotesExport)
        .then(({ error }) => {
          if (error) console.warn("Export count failed.", error);
        });
    } catch (error) {
      console.warn("Notes export failed.", error);
      message.textContent = EXPORT.failedLabel ?? "";
    }
  });

  const form = panel.querySelector("[data-nt-form]");
  cancelButton.addEventListener("click", () => stopEditing(form));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subject = subjectInput.value.trim();
    const title = titleInput.value.trim();
    const body = bodyInput.value.trim();
    if (!subject || !title || !body
        || subject.length > (NT.subjectMaxLength ?? 80)
        || title.length > (NT.titleMaxLength ?? 120)
        || body.length > (NT.bodyMaxLength ?? 5000)) {
      message.textContent = NT.failedLabel ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = NT.addingLabel ?? "";
    const { data: result, error } = editingId
      ? await supabase.rpc(RPCS.updateNote, {
          p_id: editingId, p_subject: subject,
          p_title: title, p_body: body,
        })
      : await supabase.rpc(RPCS.addNote, {
          p_subject: subject, p_title: title, p_body: body,
        });
    addButton.disabled = false;
    if (error || !result?.entry) {
      addButton.textContent = editingId
        ? (NT.saveLabel ?? "") : (NT.addLabel ?? "");
      message.textContent = NT.failedLabel ?? "";
      return;
    }
    entries = editingId
      ? entries.map((item) =>
          item.id === result.entry.id ? result.entry : item)
      : [result.entry, ...entries];
    message.textContent = editingId
      ? (NT.savedLabel ?? "") : (NT.addedLabel ?? "");
    stopEditing(form);
    render();
  });

  // Count a settled search once, count-only (never the text).
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
    clearTimeout(searchTimer);
    if (!searchQuery.trim()) return;
    searchTimer = setTimeout(() => {
      const key = searchQuery.trim().toLowerCase();
      if (!key || key === searchCountedKey) return;
      searchCountedKey = key;
      void supabase.rpc(RPCS.recordNotesSearch)
        .then(({ error }) => {
          if (error) console.warn("Search count failed.", error);
        });
    }, SEARCH.debounceMs ?? 900);
  });
  searchClear.addEventListener("click", () => {
    searchQuery = "";
    searchCountedKey = "";
    searchInput.value = "";
    searchInput.focus();
    render();
  });

  void load();
}
