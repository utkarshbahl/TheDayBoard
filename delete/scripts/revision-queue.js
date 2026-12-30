// Coding revision queue (v617 BIG): your own problems
// to revisit -- title, optional validated link,
// platform and topic from the central problem-log and
// DSA topic lists, due date, central confidence, due
// or done status, and a revisit log (date + central
// outcome). Plain overdue line; search plus topic and
// status filters. Own-only, no public counts, no
// ratings. Copy and limits central in
// CODING.revisionQueue. Signed-out hides the panel
// (no sign-in prompt); text renders with textContent.
import { RPCS, TABLES, CHANNELS, CODING } from "./config.js";
import { supabase } from "./supabase.js";

const RQ = CODING.revisionQueue ?? {};
const PLATFORMS = CODING.problemLog?.platforms ?? [];
const TOPICS = CODING.topics?.list ?? [];
const panel = document.querySelector("#codingRevisionQueue");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): overdue
  // and link checks, topics present, search/filter
  // matching and display order (due first, soonest due
  // date, shakiest confidence first).
  function revisionIsOverdue(item, today) {
    return Boolean(item?.dueDate)
      && item.status !== "done"
      && String(item.dueDate).slice(0, 10) < String(today);
  }
  function revisionLinkValid(value) {
    const link = String(value ?? "").trim();
    return !link || /^https?:\/\/[^\s]+$/i.test(link);
  }
  function revisionTopicsPresent(items) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.topic ?? "").trim())
      .filter(Boolean));
    return TOPICS.filter((topic) => present.has(topic));
  }
  function revisionMatches(item, query, topic, status,
      confidence = "all") {
    if (confidence && confidence !== "all"
        && item?.confidence !== confidence) return false;
    if (topic && topic !== "all"
        && String(item?.topic ?? "").trim() !== topic) {
      return false;
    }
    if (status && status !== "all"
        && item?.status !== status) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.title, item?.platform, item?.topic]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function revisionSortItems(items) {
    const rank = (item) => {
      const index = (RQ.confidences ?? [])
        .findIndex(([id]) => id === item?.confidence);
      return index === -1 ? (RQ.confidences ?? []).length : index;
    };
    return [...(items ?? [])].sort((a, b) =>
      Number(a.status === "done") - Number(b.status === "done")
      || String(a.dueDate ?? "9999-12-31")
        .localeCompare(String(b.dueDate ?? "9999-12-31"))
      || rank(a) - rank(b)
      || String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? "")));
  }
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toISOString().slice(0, 10);

  panel.innerHTML = `
    <p class="coding-problem-title" data-rq-title></p>
    <p class="coding-problem-intro" data-rq-hint></p>
    <form class="coding-problem-form" data-rq-form>
      <label><span data-rq-title-label></span><input name="title" required data-rq-item-title></label>
      <label><span data-rq-link-label></span><input name="link" inputmode="url" data-rq-link></label>
      <label><span data-rq-platform-label></span><select name="platform" data-rq-platform></select></label>
      <label><span data-rq-topic-label></span><select name="topic" data-rq-topic></select></label>
      <label><span data-rq-due-label></span><input name="dueDate" type="date" required data-rq-due></label>
      <label><span data-rq-confidence-label></span><select name="confidence" data-rq-confidence></select></label>
      <label><span data-rq-status-label></span><select name="status" data-rq-status></select></label>
      <button type="submit" data-rq-add></button>
      <button type="button" data-rq-cancel hidden></button>
    </form>
    <p class="coding-problem-status" data-rq-message role="status"></p>
    <form class="coding-problem-form coding-problem-search" data-rq-search-form>
      <label><span data-rq-search-label></span><input type="search" data-rq-search autocomplete="off"></label>
    </form>
    <div class="coding-review-tabs" data-rq-topic-filter role="group"></div>
    <div class="coding-review-tabs" data-rq-status-filter role="group"></div>
    <div class="coding-review-tabs" data-rq-confidence-filter role="group"></div>
    <div data-rq-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-rq-title]").textContent = RQ.title ?? "";
  q("[data-rq-hint]").textContent = RQ.hint ?? "";
  const form = q("[data-rq-form]");
  const selects = {};
  for (const [name, list] of [
      ["platform", PLATFORMS.map((value) => [value, value])],
      ["topic", TOPICS.map((value) => [value, value])],
      ["confidence", RQ.confidences],
      ["status", RQ.statuses]]) {
    const select = q(`[data-rq-${name}]`);
    selects[name] = select;
    for (const [id, label] of list ?? []) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      select.append(option);
    }
    q(`[data-rq-${name}-label]`).textContent =
      RQ[`${name}Label`] ?? "";
  }
  q("[data-rq-title-label]").textContent = RQ.titleLabel ?? "";
  const titleInput = q("[data-rq-item-title]");
  titleInput.placeholder = RQ.titlePlaceholder ?? "";
  titleInput.maxLength = RQ.titleMaxLength ?? 120;
  q("[data-rq-link-label]").textContent = RQ.linkLabel ?? "";
  const linkInput = q("[data-rq-link]");
  linkInput.placeholder = RQ.linkPlaceholder ?? "";
  linkInput.maxLength = RQ.linkMaxLength ?? 500;
  q("[data-rq-due-label]").textContent = RQ.dueLabel ?? "";
  const addButton = q("[data-rq-add]");
  const cancelButton = q("[data-rq-cancel]");
  cancelButton.textContent = RQ.cancelEditLabel ?? "";
  const message = q("[data-rq-message]");
  const searchInput = q("[data-rq-search]");
  q("[data-rq-search-label]").textContent = RQ.searchLabel ?? "";
  searchInput.placeholder = RQ.searchPlaceholder ?? "";
  searchInput.maxLength = RQ.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", RQ.searchLabel ?? "");
  q("[data-rq-search-form]").addEventListener("submit",
    (event) => event.preventDefault());
  const topicFilterRow = q("[data-rq-topic-filter]");
  const statusFilterRow = q("[data-rq-status-filter]");
  const confidenceFilterRow =
    q("[data-rq-confidence-filter]");
  const list = q("[data-rq-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let topicFilter = "all";
  let statusFilter = "all";
  let confidenceFilter = "all";
  let confidenceFilterEnabled = true;
  let editingId = null;
  let signature = "";
  const busy = new Set();
  const logDrafts = new Map();

  function note(parent, text) {
    const empty = document.createElement("p");
    empty.className = "coding-problem-intro";
    empty.textContent = text;
    parent.append(empty);
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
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
      message.textContent = failText ?? RQ.actionFailed ?? "";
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
    panel.hidden = false;
    form.hidden = !enabled;
    addButton.textContent = editingId
      ? (RQ.saveLabel ?? "") : (RQ.addLabel ?? "");
    cancelButton.hidden = !editingId;
    const presentTopics = revisionTopicsPresent(items);
    if (topicFilter !== "all"
        && !presentTopics.includes(topicFilter)) {
      topicFilter = "all";
    }
    chipRow(topicFilterRow, RQ.topicFilterLabel,
      presentTopics.length
        ? [["all", RQ.allLabel ?? "All"],
          ...presentTopics.map((topic) => [topic, topic])]
        : [],
      topicFilter,
      (value) => { topicFilter = value; render(); });
    chipRow(statusFilterRow, RQ.statusFilterLabel,
      items.length
        ? [["all", RQ.allLabel ?? "All"], ...(RQ.statuses ?? [])]
        : [],
      statusFilter,
      (value) => { statusFilter = value; render(); });
    if (!enabled || !confidenceFilterEnabled) {
      confidenceFilter = "all";
    }
    chipRow(confidenceFilterRow,
      RQ.confidenceFilter?.label,
      enabled && confidenceFilterEnabled && items.length
        ? [["all", RQ.allLabel ?? "All"],
          ...(RQ.confidences ?? [])]
        : [],
      confidenceFilter,
      (value) => {
        confidenceFilter = value;
        render();
        if (value !== "all") {
          void supabase.rpc(
            RPCS.recordCodingRevisionConfidenceFilter)
            .then(() => {}, () => {});
        }
      });
    list.replaceChildren();
    if (!loaded) { note(list, RQ.loading ?? ""); return; }
    if (failed && !items.length) {
      note(list, RQ.unavailable ?? "");
      return;
    }
    if (!enabled) note(list, RQ.featureOff ?? "");
    const visible = revisionSortItems(items.filter((item) =>
      revisionMatches(item, searchQuery, topicFilter,
        statusFilter, confidenceFilter)));
    if (!visible.length) {
      note(list, !items.length ? (RQ.empty ?? "")
        : confidenceFilter !== "all"
          ? (RQ.confidenceFilter?.empty
            ?? RQ.emptySearch ?? "")
          : (RQ.emptySearch ?? ""));
      return;
    }
    if (editingId) note(list, RQ.editingLine ?? "");
    const today = todayKey();
    for (const item of visible) {
      const card = document.createElement("div");
      card.className = "coding-review-card";
      const head = document.createElement("p");
      head.className = "coding-problem-intro";
      const title = document.createElement("strong");
      title.textContent = fill(RQ.itemLine,
        { title: item.title ?? "" });
      head.append(title);
      for (const text of [
          fill(RQ.metaLine, {
            platform: item.platform ?? "",
            topic: item.topic ?? "" }),
          fill(RQ.confidenceLine, {
            confidence: labelOf(RQ.confidences,
              item.confidence) }),
          fill(RQ.statusLine, {
            status: labelOf(RQ.statuses, item.status) })]) {
        const span = document.createElement("span");
        span.textContent = text;
        head.append(span);
      }
      card.append(head);
      const due = document.createElement("p");
      due.className = "coding-problem-intro";
      due.textContent = item.status === "done"
        ? fill(RQ.doneLine, {
            date: String(item.doneOn ?? "").slice(0, 10)
              || (RQ.notSetLine ?? "") })
        : revisionIsOverdue(item, today)
          ? fill(RQ.overdueLine, {
              date: String(item.dueDate).slice(0, 10) })
          : fill(RQ.dueLine, {
              date: String(item.dueDate ?? "").slice(0, 10)
                || (RQ.notSetLine ?? "") });
      card.append(due);
      if (item.link && revisionLinkValid(item.link)) {
        const linkRow = document.createElement("p");
        linkRow.className = "coding-problem-intro";
        const anchor = document.createElement("a");
        anchor.href = item.link;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.textContent = RQ.openProblemLabel ?? "";
        linkRow.append(anchor);
        card.append(linkRow);
      }
      const logHead = document.createElement("p");
      logHead.className = "coding-problem-intro";
      const logStrong = document.createElement("strong");
      logStrong.textContent = RQ.logTitle ?? "";
      logHead.append(logStrong);
      card.append(logHead);
      const logs = Array.isArray(item.logs) ? item.logs : [];
      if (!logs.length) note(card, RQ.logEmpty ?? "");
      for (const entry of logs) {
        const line = document.createElement("p");
        line.className = "coding-problem-intro";
        line.textContent = fill(RQ.logLine, {
          date: String(entry.revisitedOn ?? "").slice(0, 10),
          outcome: labelOf(RQ.outcomes, entry.outcome),
        });
        card.append(line);
      }
      if (enabled) {
        const draft = logDrafts.get(item.id)
          ?? { outcome: (RQ.outcomes ?? [])[0]?.[0] ?? "",
            date: today };
        const logForm = document.createElement("form");
        logForm.className = "coding-problem-form";
        const outcomeLabel = document.createElement("label");
        const outcomeSpan = document.createElement("span");
        outcomeSpan.textContent = RQ.outcomeLabel ?? "";
        const outcomeSelect = document.createElement("select");
        for (const [id, label] of RQ.outcomes ?? []) {
          const option = document.createElement("option");
          option.value = id;
          option.textContent = label;
          outcomeSelect.append(option);
        }
        outcomeSelect.value = draft.outcome;
        outcomeSelect.addEventListener("change", () => {
          logDrafts.set(item.id,
            { outcome: outcomeSelect.value,
              date: dateInput.value });
        });
        outcomeLabel.append(outcomeSpan, outcomeSelect);
        const dateLabel = document.createElement("label");
        const dateSpan = document.createElement("span");
        dateSpan.textContent = RQ.logDateLabel ?? "";
        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.required = true;
        dateInput.value = draft.date || today;
        dateInput.addEventListener("change", () => {
          logDrafts.set(item.id,
            { outcome: outcomeSelect.value,
              date: dateInput.value });
        });
        dateLabel.append(dateSpan, dateInput);
        const logButton = document.createElement("button");
        logButton.type = "submit";
        logButton.textContent = RQ.logLabel ?? "";
        logButton.disabled = busy.has(`log:${item.id}`);
        logForm.append(outcomeLabel, dateLabel, logButton);
        logForm.addEventListener("submit", (event) => {
          event.preventDefault();
          const date = dateInput.value || null;
          if (!date || date > todayKey()
              || !(RQ.outcomes ?? []).some(
                ([id]) => id === outcomeSelect.value)) {
            message.textContent = RQ.logFailed ?? "";
            return;
          }
          void runAction(`log:${item.id}`,
            RPCS.logCodingRevisionRevisit,
            { p_item_id: item.id,
              p_outcome: outcomeSelect.value,
              p_revisited_on: date },
            RQ.logged, RQ.logFailed)
            .then((ok) => { if (ok) logDrafts.delete(item.id); });
        });
        card.append(logForm);
      }
      const actions = document.createElement("p");
      actions.className = "coding-review-actions";
      if (enabled) {
        const nextStatus = item.status === "done" ? "due" : "done";
        actions.append(actionButton(
          item.status === "done" ? RQ.reopenLabel : RQ.doneLabel,
          () => void runAction(`status:${item.id}`,
            RPCS.setCodingRevisionQueueStatus,
            { p_item_id: item.id, p_status: nextStatus },
            RQ.statusChanged, RQ.actionFailed),
          busy.has(`status:${item.id}`)));
        actions.append(actionButton(RQ.editLabel, () => {
          editingId = item.id;
          form.title.value = item.title ?? "";
          form.link.value = item.link ?? "";
          selects.platform.value =
            item.platform ?? selects.platform.value;
          selects.topic.value = item.topic ?? selects.topic.value;
          form.dueDate.value = item.dueDate
            ? String(item.dueDate).slice(0, 10) : "";
          selects.confidence.value =
            item.confidence ?? selects.confidence.value;
          selects.status.value =
            item.status ?? selects.status.value;
          render();
          form.title.focus();
        }));
      }
      actions.append(actionButton(RQ.deleteLabel,
        () => void runAction(`delete:${item.id}`,
          RPCS.deleteCodingRevisionQueueItem,
          { p_item_id: item.id },
          RQ.deleted, RQ.deleteFailed),
        busy.has(`delete:${item.id}`)));
      card.append(actions);
      list.append(card);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingRevisionQueue,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.items)
        ? result.items : [];
      const nextEnabled = result?.enabled !== false;
      const nextConfidenceEnabled =
        result?.confidenceFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextConfidenceEnabled, next]);
      enabled = nextEnabled;
      confidenceFilterEnabled = nextConfidenceEnabled;
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Revision queue could not load.", error);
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
    const title = form.title.value.trim();
    const link = form.link.value.trim();
    const dueDate = form.dueDate.value || null;
    if (!title || title.length > (RQ.titleMaxLength ?? 120)
        || link.length > (RQ.linkMaxLength ?? 500)
        || !revisionLinkValid(link)
        || !PLATFORMS.includes(selects.platform.value)
        || !TOPICS.includes(selects.topic.value)
        || !(RQ.confidences ?? []).some(
          ([id]) => id === selects.confidence.value)
        || !(RQ.statuses ?? []).some(
          ([id]) => id === selects.status.value)
        || !dueDate) {
      message.textContent = RQ.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = RQ.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveCodingRevisionQueueItem, {
        p_item_id: editingId,
        p_title: title,
        p_link: link,
        p_platform: selects.platform.value,
        p_topic: selects.topic.value,
        p_due_date: dueDate,
        p_confidence: selects.confidence.value,
        p_status: selects.status.value,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = RQ.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (RQ.saved ?? "") : (RQ.added ?? "");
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
      const base = CHANNELS?.codingRevisionQueueLive
        || "coding-revision-queue-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [TABLES.codingRevisionQueueItems,
          TABLES.codingRevisionQueueLogs]) {
        channel.on("postgres_changes",
          { event: "*", schema: "public", table },
          () => void load());
      }
      channel.subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(RQ.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
