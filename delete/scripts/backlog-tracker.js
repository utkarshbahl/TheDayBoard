// Academics backlog tracker (v616 BIG): your own
// backlog items -- subject, topic, central reason and
// priority, clear-by date, open / in-progress /
// cleared status with a cleared date, and notes.
// Per-subject open summary and a plain overdue line;
// search plus subject, status and priority filters.
// Own-only, no public counts, no ratings. Copy and
// limits central in ACADEMICS.backlogTracker.
// Signed-out hides the tab (no sign-in prompt); text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const BL = ACADEMICS.backlogTracker ?? {};
const panel = document.querySelector("#backlogTrackerView");
const tab = document.querySelector("#backlogTrackerTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): overdue
  // check, per-subject summary, subjects present,
  // search/filter matching and display order
  // (priority first, then clear-by soonest).
  function backlogIsOverdue(item, today) {
    return Boolean(item?.clearBy)
      && item.status !== "cleared"
      && String(item.clearBy).slice(0, 10) < String(today);
  }
  function backlogSubjectSummary(items) {
    const bySubject = new Map();
    for (const item of items ?? []) {
      const subject = String(item?.subject ?? "").trim();
      if (!subject) continue;
      const row = bySubject.get(subject) ?? {
        subject, open: 0, inProgress: 0, cleared: 0,
      };
      if (item.status === "in-progress") row.inProgress += 1;
      else if (item.status === "cleared") row.cleared += 1;
      else row.open += 1;
      bySubject.set(subject, row);
    }
    return [...bySubject.values()]
      .sort((a, b) => a.subject.localeCompare(b.subject));
  }
  function backlogSubjectsPresent(items) {
    return [...new Set((items ?? [])
      .map((item) => String(item?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }
  function backlogMatches(item, query, subject, status, priority,
      overdueOnly = false, today = "") {
    if (overdueOnly && !backlogIsOverdue(item, today)) {
      return false;
    }
    if (subject && subject !== "all"
        && String(item?.subject ?? "").trim() !== subject) {
      return false;
    }
    if (status && status !== "all"
        && item?.status !== status) return false;
    if (priority && priority !== "all"
        && item?.priority !== priority) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const reasonLabel = (BL.reasons ?? [])
      .find(([id]) => id === item?.reason)?.[1] ?? "";
    return [item?.subject, item?.topic, item?.notes,
      item?.reason, reasonLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function backlogSortItems(items) {
    const rank = (item) => {
      const index = (BL.priorities ?? [])
        .findIndex(([id]) => id === item?.priority);
      return index === -1 ? (BL.priorities ?? []).length : index;
    };
    return [...(items ?? [])].sort((a, b) =>
      Number(a.status === "cleared")
        - Number(b.status === "cleared")
      || rank(a) - rank(b)
      || String(a.clearBy ?? "9999-12-31")
        .localeCompare(String(b.clearBy ?? "9999-12-31"))
      || String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? "")));
  }
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toISOString().slice(0, 10);

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-bl-kicker></p><h2></h2></div><p data-bl-hint></p></div>
    <form class="timetable-form" data-bl-form>
      <label><span data-bl-subject-label></span><input name="subject" required data-bl-subject></label>
      <label><span data-bl-topic-label></span><input name="topic" required data-bl-topic></label>
      <label><span data-bl-reason-label></span><select name="reason" data-bl-reason></select></label>
      <label><span data-bl-priority-label></span><select name="priority" data-bl-priority></select></label>
      <label><span data-bl-clearby-label></span><input name="clearBy" type="date" data-bl-clearby></label>
      <label><span data-bl-status-label></span><select name="status" data-bl-status></select></label>
      <label><span data-bl-cleared-label></span><input name="clearedOn" type="date" data-bl-cleared></label>
      <label><span data-bl-notes-label></span><textarea name="notes" rows="2" data-bl-notes></textarea></label>
      <button type="submit" class="timetable-add" data-bl-add></button>
      <button type="button" class="timetable-delete" data-bl-cancel hidden></button>
    </form>
    <p class="timetable-status" data-bl-message role="status"></p>
    <p class="timetable-class" data-bl-search-row>
      <label><span data-bl-search-label></span>
      <input type="search" data-bl-search></label>
    </p>
    <p class="timetable-class" data-bl-subject-filter></p>
    <p class="timetable-class" data-bl-status-filter></p>
    <p class="timetable-class" data-bl-priority-filter></p>
    <p class="timetable-class" data-bl-overdue-filter></p>
    <div class="timetable-week" data-bl-summary></div>
    <div class="timetable-week" data-bl-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-bl-kicker]").textContent = BL.kicker ?? "";
  panel.querySelector("h2").textContent = BL.title ?? "";
  q("[data-bl-hint]").textContent = BL.hint ?? "";
  if (tab && BL.tabLabel) tab.textContent = BL.tabLabel;
  const form = q("[data-bl-form]");
  const selects = {};
  for (const [name, list] of [["reason", BL.reasons],
      ["priority", BL.priorities], ["status", BL.statuses]]) {
    const select = q(`[data-bl-${name}]`);
    selects[name] = select;
    for (const [id, label] of list ?? []) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      select.append(option);
    }
    q(`[data-bl-${name}-label]`).textContent =
      BL[`${name}Label`] ?? "";
  }
  for (const [name, label, placeholder, max] of [
      ["subject", BL.subjectLabel, BL.subjectPlaceholder,
        BL.subjectMaxLength],
      ["topic", BL.topicLabel, BL.topicPlaceholder,
        BL.topicMaxLength],
      ["notes", BL.notesLabel, BL.notesPlaceholder,
        BL.notesMaxLength]]) {
    q(`[data-bl-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-bl-${name}]`);
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
  }
  q("[data-bl-clearby-label]").textContent = BL.clearByLabel ?? "";
  q("[data-bl-cleared-label]").textContent = BL.clearedOnLabel ?? "";
  const addButton = q("[data-bl-add]");
  const cancelButton = q("[data-bl-cancel]");
  cancelButton.textContent = BL.cancelEditLabel ?? "";
  const message = q("[data-bl-message]");
  const searchInput = q("[data-bl-search]");
  q("[data-bl-search-label]").textContent = BL.searchLabel ?? "";
  searchInput.placeholder = BL.searchPlaceholder ?? "";
  searchInput.maxLength = BL.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", BL.searchLabel ?? "");
  const subjectFilterRow = q("[data-bl-subject-filter]");
  const statusFilterRow = q("[data-bl-status-filter]");
  const priorityFilterRow = q("[data-bl-priority-filter]");
  const overdueFilterRow = q("[data-bl-overdue-filter]");
  const summaryBox = q("[data-bl-summary]");
  const list = q("[data-bl-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let statusFilter = "all";
  let priorityFilter = "all";
  let overdueOnly = false;
  let overdueFilterEnabled = true;
  let editingId = null;
  let signature = "";
  const busy = new Set();

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function note(parent, text) {
    const empty = document.createElement("p");
    empty.className = "timetable-empty";
    empty.textContent = text;
    parent.append(empty);
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "timetable-delete";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? BL.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }
  function chipRow(row, label, values, active, onPick) {
    row.replaceChildren();
    if (!values.length) { row.hidden = true; return; }
    row.hidden = false;
    const text = document.createElement("span");
    text.textContent = label ?? "";
    row.append(text);
    for (const [value, chipLabel] of values) {
      const chip = actionButton(
        value === active ? `${chipLabel} \u2713` : chipLabel,
        () => { if (value !== active) onPick(value); });
      chip.setAttribute("aria-pressed", String(value === active));
      row.append(chip);
    }
  }

  function render() {
    form.hidden = !enabled;
    addButton.textContent = editingId
      ? (BL.saveLabel ?? "") : (BL.addLabel ?? "");
    cancelButton.hidden = !editingId;
    const presentSubjects = backlogSubjectsPresent(items);
    if (subjectFilter !== "all"
        && !presentSubjects.includes(subjectFilter)) {
      subjectFilter = "all";
    }
    chipRow(subjectFilterRow, BL.subjectFilterLabel,
      presentSubjects.length
        ? [["all", BL.allLabel ?? "All"],
          ...presentSubjects.map((subject) => [subject, subject])]
        : [],
      subjectFilter,
      (value) => { subjectFilter = value; render(); });
    chipRow(statusFilterRow, BL.statusFilterLabel,
      items.length
        ? [["all", BL.allLabel ?? "All"], ...(BL.statuses ?? [])]
        : [],
      statusFilter,
      (value) => { statusFilter = value; render(); });
    chipRow(priorityFilterRow, BL.priorityFilterLabel,
      items.length
        ? [["all", BL.allLabel ?? "All"], ...(BL.priorities ?? [])]
        : [],
      priorityFilter,
      (value) => { priorityFilter = value; render(); });
    if (!enabled || !overdueFilterEnabled) overdueOnly = false;
    overdueFilterRow.replaceChildren();
    overdueFilterRow.hidden = !(enabled && overdueFilterEnabled
      && items.length);
    if (!overdueFilterRow.hidden) {
      const toggle = actionButton(
        overdueOnly
          ? `${BL.overdueFilter?.label ?? ""} \u2713`
          : (BL.overdueFilter?.label ?? ""),
        () => {
          overdueOnly = !overdueOnly;
          render();
          if (overdueOnly) {
            void supabase.rpc(
              RPCS.recordAcademicsBacklogOverdueFilter)
              .then(() => {}, () => {});
          }
        });
      toggle.setAttribute("aria-pressed", String(overdueOnly));
      overdueFilterRow.append(toggle);
    }
    summaryBox.replaceChildren();
    if (loaded && !failed && items.length) {
      const head = document.createElement("p");
      head.className = "timetable-class";
      const strong = document.createElement("strong");
      strong.textContent = BL.summaryTitle ?? "";
      head.append(strong);
      summaryBox.append(head);
      for (const row of backlogSubjectSummary(items)) {
        const line = document.createElement("p");
        line.className = "timetable-class";
        line.textContent = fill(BL.summaryLine, row);
        summaryBox.append(line);
      }
    }
    list.replaceChildren();
    if (!loaded) { note(list, BL.loading ?? ""); return; }
    if (failed && !items.length) {
      note(list, BL.unavailable ?? "");
      return;
    }
    if (!enabled) note(list, BL.featureOff ?? "");
    const visible = backlogSortItems(items.filter((item) =>
      backlogMatches(item, searchQuery, subjectFilter,
        statusFilter, priorityFilter, overdueOnly,
        todayKey())));
    if (!visible.length) {
      note(list, !items.length ? (BL.empty ?? "")
        : overdueOnly ? (BL.overdueFilter?.empty ?? "")
        : (BL.emptySearch ?? ""));
      return;
    }
    if (editingId) note(list, BL.editingLine ?? "");
    const today = todayKey();
    for (const item of visible) {
      const head = document.createElement("p");
      head.className = "timetable-class";
      const title = document.createElement("strong");
      title.textContent = fill(BL.itemLine, {
        subject: item.subject ?? "", topic: item.topic ?? "",
      });
      head.append(title);
      for (const text of [
          fill(BL.priorityLine, {
            priority: labelOf(BL.priorities, item.priority) }),
          fill(BL.reasonLine, {
            reason: labelOf(BL.reasons, item.reason) }),
          fill(BL.statusLine, {
            status: labelOf(BL.statuses, item.status) })]) {
        const span = document.createElement("span");
        span.textContent = text;
        head.append(span);
      }
      list.append(head);
      const due = document.createElement("p");
      due.className = "timetable-class";
      due.textContent = item.status === "cleared"
        ? fill(BL.clearedLine, {
            date: String(item.clearedOn ?? "").slice(0, 10)
              || (BL.notSetLine ?? "") })
        : backlogIsOverdue(item, today)
          ? fill(BL.overdueLine, {
              date: String(item.clearBy).slice(0, 10) })
          : item.clearBy
            ? fill(BL.clearByLine, {
                date: String(item.clearBy).slice(0, 10) })
            : (BL.noClearByLine ?? "");
      list.append(due);
      if (item.notes) {
        const notes = document.createElement("p");
        notes.className = "timetable-class";
        notes.textContent = item.notes;
        list.append(notes);
      }
      const actions = document.createElement("p");
      actions.className = "timetable-class";
      if (enabled) {
        for (const [status, label] of [
            ["in-progress", BL.startLabel],
            ["cleared", BL.clearLabel],
            ["open", BL.reopenLabel]]) {
          if (item.status !== status) {
            actions.append(actionButton(label, () =>
              void runAction(`status:${item.id}`,
                RPCS.setAcademicsBacklogStatus,
                { p_item_id: item.id, p_status: status },
                BL.statusChanged, BL.actionFailed),
              busy.has(`status:${item.id}`)));
          }
        }
        actions.append(actionButton(BL.editLabel, () => {
          editingId = item.id;
          form.subject.value = item.subject ?? "";
          form.topic.value = item.topic ?? "";
          selects.reason.value = item.reason ?? selects.reason.value;
          selects.priority.value =
            item.priority ?? selects.priority.value;
          form.clearBy.value = item.clearBy
            ? String(item.clearBy).slice(0, 10) : "";
          selects.status.value = item.status ?? selects.status.value;
          form.clearedOn.value = item.clearedOn
            ? String(item.clearedOn).slice(0, 10) : "";
          form.notes.value = item.notes ?? "";
          render();
          form.subject.focus();
        }));
      }
      actions.append(actionButton(BL.deleteLabel,
        () => void runAction(`delete:${item.id}`,
          RPCS.deleteAcademicsBacklogItem,
          { p_item_id: item.id },
          BL.deleted, BL.deleteFailed),
        busy.has(`delete:${item.id}`)));
      list.append(actions);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        hideAll();
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsBacklogItems,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.items)
        ? result.items : [];
      const nextEnabled = result?.enabled !== false;
      const nextOverdueFilterEnabled =
        result?.overdueFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextOverdueFilterEnabled, next]);
      enabled = nextEnabled;
      overdueFilterEnabled = nextOverdueFilterEnabled;
      if (!enabled || !overdueFilterEnabled) overdueOnly = false;
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Backlog tracker could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subject = form.subject.value.trim();
    const topic = form.topic.value.trim();
    const notes = form.notes.value.trim();
    const clearBy = form.clearBy.value || null;
    const clearedOn = form.clearedOn.value || null;
    if (!subject || subject.length > (BL.subjectMaxLength ?? 80)
        || !topic || topic.length > (BL.topicMaxLength ?? 120)
        || notes.length > (BL.notesMaxLength ?? 500)
        || !(BL.reasons ?? []).some(
          ([id]) => id === selects.reason.value)
        || !(BL.priorities ?? []).some(
          ([id]) => id === selects.priority.value)
        || !(BL.statuses ?? []).some(
          ([id]) => id === selects.status.value)
        || (clearedOn && clearedOn > todayKey())) {
      message.textContent = BL.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = BL.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveAcademicsBacklogItem, {
        p_item_id: editingId,
        p_subject: subject,
        p_topic: topic,
        p_reason: selects.reason.value,
        p_priority: selects.priority.value,
        p_clear_by: clearBy,
        p_status: selects.status.value,
        p_cleared_on: clearedOn,
        p_notes: notes,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = BL.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (BL.saved ?? "") : (BL.added ?? "");
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.academicsBacklogLive
        || "academics-backlog-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsBacklogItems },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(BL.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
