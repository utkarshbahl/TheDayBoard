// Coding pair programming sessions (v602 BIG): signed-in
// Coding panel labelled Pair sessions, distinct from code
// review and contest teams. Request a session from a
// specific @username; the partner accepts, declines or
// reschedules, either cancels or marks completed.
// Accepted/completed sessions share a checklist and
// shared plain-text notes (participant-only); each
// side's private takeaway comes back only to its author.
// Copy and limits central in CODING.pairSessions.
// Signed-out hides the panel (no sign-in prompt, no
// public counts); all text rendered with textContent.
import { RPCS, TABLES, CHANNELS, CODING } from "./config.js";
import { supabase } from "./supabase.js";

const PS = CODING.pairSessions ?? {};
const panel = document.querySelector("#codingPairSessions");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): list
  // membership, search matching, future-time and link
  // checks, and which actions a participant may take.
  function pairSessionInList(session, list) {
    if (!session) return false;
    if (list === "mine") {
      return Boolean(session.mine)
        && session.status !== "completed";
    }
    if (list === "tome") {
      return Boolean(session.partner)
        && session.status !== "completed";
    }
    if (list === "completed") {
      return session.status === "completed";
    }
    return false;
  }
  function pairMatchesSearch(session, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [session?.topic, session?.requesterUsername,
      session?.partnerUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  function pairTimeValid(value, nowMs, maxDaysAhead) {
    const time = new Date(value ?? "").getTime();
    if (!Number.isFinite(time)) return false;
    const max = nowMs + (Number(maxDaysAhead) || 90) * 86400000;
    return time > nowMs && time <= max;
  }
  function pairLinkValid(value) {
    const link = String(value ?? "").trim();
    return !link || /^https?:\/\/[^\s]+$/i.test(link);
  }
  function pairSessionActions(session, enabled) {
    const actions = [];
    if (!session) return actions;
    if (enabled && session.partner
        && session.status === "requested") actions.push("accept");
    if (enabled && session.mine
        && session.status === "rescheduled") {
      actions.push("acceptTime");
    }
    if (session.partner
        && ["requested", "rescheduled"].includes(session.status)) {
      actions.push("decline");
    }
    if (enabled && session.partner
        && ["requested", "accepted"].includes(session.status)) {
      actions.push("reschedule");
    }
    if (enabled && session.status === "accepted") {
      actions.push("complete");
    }
    if (["requested", "accepted", "rescheduled"]
        .includes(session.status)) actions.push("cancel");
    return actions;
  }
  // Status filter (v603 SMALL): Requested covers
  // waiting + new-time-proposed, Closed covers
  // declined + cancelled.
  function pairStatusFilterMatch(session, filter) {
    if (!filter || filter === "all") return true;
    if (filter === "requested") {
      return ["requested", "rescheduled"]
        .includes(session?.status);
    }
    if (filter === "closed") {
      return ["declined", "cancelled"]
        .includes(session?.status);
    }
    return session?.status === filter;
  }
  function pairChecklistOpen(items) {
    return (items ?? []).filter((item) => !item.done).length;
  }
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };
  const durationLabel = (minutes) => (PS.durations ?? [])
    .find(([value]) => Number(value) === Number(minutes))?.[1]
    ?? "";

  panel.innerHTML = `
    <p class="coding-problem-title" data-ps-title></p>
    <p class="coding-problem-intro" data-ps-hint></p>
    <p class="coding-problem-intro" data-ps-off hidden></p>
    <form class="coding-problem-form" data-ps-request>
      <label><span data-ps-partner-label></span><input data-ps-partner required autocomplete="off"></label>
      <label><span data-ps-topic-label></span><input data-ps-topic required></label>
      <label><span data-ps-link-label></span><input data-ps-link inputmode="url"></label>
      <label><span data-ps-when-label></span><input data-ps-when type="datetime-local" required></label>
      <label><span data-ps-duration-label></span><select data-ps-duration></select></label>
      <label class="coding-review-wide"><span data-ps-note-label></span><textarea data-ps-note rows="2"></textarea></label>
      <button type="submit" data-ps-request-btn></button>
    </form>
    <p class="coding-problem-status" data-ps-message role="status"></p>
    <div class="coding-review-tabs" data-ps-tabs role="tablist"></div>
    <div class="coding-review-tabs" data-ps-status-filter role="group"></div>
    <form class="coding-problem-form coding-problem-search" data-ps-search-form>
      <label><span data-ps-search-label></span><input data-ps-search type="search" autocomplete="off"></label>
    </form>
    <div data-ps-list></div>`;
  const el = (name) => panel.querySelector(`[data-ps-${name}]`);
  el("title").textContent = PS.title ?? "";
  el("hint").textContent = PS.hint ?? "";
  el("off").textContent = PS.featureOff ?? "";
  const fields = [
    ["partner", PS.partnerLabel, PS.partnerPlaceholder,
      (PS.usernameMax ?? 40) + 1],
    ["topic", PS.topicLabel, PS.topicPlaceholder, PS.topicMax],
    ["link", PS.linkLabel, PS.linkPlaceholder, PS.linkMax],
    ["note", PS.noteLabel, PS.notePlaceholder, PS.noteMax],
  ];
  for (const [name, label, placeholder, max] of fields) {
    el(`${name}-label`).textContent = label ?? "";
    el(name).placeholder = placeholder ?? "";
    el(name).maxLength = max ?? 200;
  }
  el("when-label").textContent = PS.whenLabel ?? "";
  el("duration-label").textContent = PS.durationLabel ?? "";
  const durationSelect = el("duration");
  for (const [value, label] of PS.durations ?? []) {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = label;
    durationSelect.append(option);
  }
  durationSelect.value = String(PS.defaultDuration ?? 60);
  el("request-btn").textContent = PS.requestLabel ?? "";
  el("search-label").textContent = PS.searchLabel ?? "";
  el("search").placeholder = PS.searchPlaceholder ?? "";
  el("search").maxLength = PS.searchMax ?? 120;
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  const statusFilterRow = el("status-filter");
  message.textContent = PS.loading ?? "";

  let sessions = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedIn = false;
  let activeList = (PS.lists ?? [])[0]?.[0] ?? "mine";
  let statusFilter = "all";
  let statusFilterEnabled = true;
  let signature = "";
  const busy = new Set();
  const drafts = new Map();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, key, onClick) {
    const button = text("button", "", label ?? "");
    button.type = "button";
    button.disabled = busy.has(key);
    button.addEventListener("click", () => void onClick());
    return button;
  }
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? PS.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    signature = "";
    await load(false, true);
    return true;
  }
  const respond = (session, action, scheduledAt, doneText) =>
    runAction(`${action}:${session.id}`,
      RPCS.respondCodingPairSession,
      { p_session_id: session.id, p_action: action,
        p_scheduled_at: scheduledAt ?? null },
      doneText, PS.actionFailed);

  function notesForm(session, kind) {
    const shared = kind === "shared";
    const draftKey = `${kind}:${session.id}`;
    const wrap = document.createElement("div");
    wrap.append(text("p", "coding-problem-title",
      shared ? (PS.sharedNotesTitle ?? "")
        : (PS.privateNoteTitle ?? "")));
    const form = document.createElement("form");
    form.className = "coding-problem-form";
    const label = document.createElement("label");
    label.className = "coding-review-wide";
    label.append(text("span", "", shared
      ? (PS.sharedNotesLabel ?? "")
      : (PS.privateNoteLabel ?? "")));
    const area = document.createElement("textarea");
    area.rows = shared ? 4 : 3;
    area.value = drafts.get(draftKey)
      ?? (shared ? session.sharedNotes : session.myPrivateNote)
      ?? "";
    area.placeholder = shared
      ? (PS.sharedNotesPlaceholder ?? "")
      : (PS.privateNotePlaceholder ?? "");
    area.maxLength = shared
      ? (PS.sharedNotesMax ?? 4000)
      : (PS.privateNoteMax ?? 2000);
    area.setAttribute("aria-label", label.textContent);
    area.addEventListener("input",
      () => drafts.set(draftKey, area.value));
    label.append(area);
    const save = text("button", "", shared
      ? (PS.saveSharedNotesLabel ?? "")
      : (PS.savePrivateNoteLabel ?? ""));
    save.type = "submit";
    save.disabled = busy.has(draftKey);
    form.append(label, save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const ok = await runAction(draftKey,
        shared ? RPCS.saveCodingPairSessionSharedNotes
          : RPCS.saveCodingPairSessionPrivateNote,
        shared
          ? { p_session_id: session.id, p_notes: area.value }
          : { p_session_id: session.id, p_note: area.value },
        shared ? PS.sharedNotesSaved : PS.privateNoteSaved,
        shared ? PS.sharedNotesFailed : PS.privateNoteFailed);
      if (ok) drafts.delete(draftKey);
    });
    wrap.append(form);
    return wrap;
  }

  function checklist(session) {
    const wrap = document.createElement("div");
    wrap.append(text("p", "coding-problem-title",
      PS.checklistTitle ?? ""));
    const items = session.checklist ?? [];
    if (items.length) {
      const ul = document.createElement("ul");
      ul.className = "coding-problem-list";
      for (const item of items) {
        const li = document.createElement("li");
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = Boolean(item.done);
        box.disabled = busy.has(`check:${item.id}`);
        box.setAttribute("aria-label", item.body ?? "");
        box.addEventListener("change", () => void runAction(
          `check:${item.id}`,
          RPCS.setCodingPairSessionChecklist,
          { p_item_id: item.id, p_done: box.checked },
          "", PS.checklistFailed));
        label.append(box,
          text("span", "", ` ${item.body ?? ""}`));
        li.append(label, text("span", "", " "),
          actionButton(PS.checklistRemoveLabel,
            `uncheck:${item.id}`,
            () => runAction(`uncheck:${item.id}`,
              RPCS.deleteCodingPairSessionChecklist,
              { p_item_id: item.id },
              PS.checklistRemoved, PS.checklistFailed)));
        ul.append(li);
      }
      wrap.append(ul);
    } else {
      wrap.append(text("p", "coding-problem-empty",
        PS.checklistEmpty ?? ""));
    }
    if (enabled) {
      const draftKey = `step:${session.id}`;
      const form = document.createElement("form");
      form.className = "coding-problem-form";
      const label = document.createElement("label");
      label.append(text("span", "", PS.checklistLabel ?? ""));
      const input = document.createElement("input");
      input.required = true;
      input.maxLength = PS.checklistMax ?? 200;
      input.placeholder = PS.checklistPlaceholder ?? "";
      input.value = drafts.get(draftKey) ?? "";
      input.addEventListener("input",
        () => drafts.set(draftKey, input.value));
      label.append(input);
      const add = text("button", "", PS.checklistAddLabel ?? "");
      add.type = "submit";
      add.disabled = busy.has(draftKey);
      form.append(label, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = input.value.trim();
        if (!body) return;
        const ok = await runAction(draftKey,
          RPCS.addCodingPairSessionChecklist,
          { p_session_id: session.id, p_body: body },
          PS.checklistAdded, PS.checklistFailed);
        if (ok) drafts.delete(draftKey);
      });
      wrap.append(form);
    }
    return wrap;
  }

  function renderSession(session) {
    const box = document.createElement("div");
    box.className = "coding-review-card";
    box.append(text("p", "coding-problem-title",
      fill(PS.sessionLine, {
        topic: session.topic ?? "",
        status: PS.statusLabels?.[session.status]
          ?? session.status ?? "",
      })));
    box.append(text("p", "coding-problem-intro",
      fill(PS.peopleLine, {
        requester: session.requesterUsername ?? "",
        partner: session.partnerUsername ?? "",
      })));
    const duration = durationLabel(session.durationMinutes);
    if (session.status === "rescheduled" && session.scheduledAt) {
      box.append(text("p", "coding-problem-intro",
        fill(PS.rescheduledLine,
          { when: when(session.scheduledAt), duration })));
    } else if (session.scheduledAt
        && ["accepted", "completed"].includes(session.status)) {
      box.append(text("p", "coding-problem-intro",
        fill(PS.whenLine,
          { when: when(session.scheduledAt), duration })));
    } else if (session.preferredAt) {
      box.append(text("p", "coding-problem-intro",
        fill(PS.preferredLine,
          { when: when(session.preferredAt), duration })));
    }
    if (session.link && pairLinkValid(session.link)) {
      const row = document.createElement("p");
      row.className = "coding-problem-intro";
      const anchor = document.createElement("a");
      anchor.href = session.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = session.link;
      row.append(anchor);
      box.append(row);
    }
    if (session.note) {
      box.append(text("p", "coding-problem-intro",
        fill(PS.noteLine, { note: session.note })));
    }
    const actions = document.createElement("p");
    actions.className = "coding-review-actions";
    for (const action of pairSessionActions(session, enabled)) {
      if (action === "reschedule") continue;
      const labels = {
        accept: [PS.acceptLabel, "accept", PS.accepted],
        acceptTime: [PS.acceptTimeLabel, "accept", PS.accepted],
        decline: [PS.declineLabel, "decline", PS.declined],
        complete: [PS.completeLabel, "complete",
          PS.completedDone],
        cancel: [PS.cancelLabel, "cancel", PS.cancelled],
      };
      const [label, rpcAction, done] = labels[action];
      actions.append(actionButton(label,
        `${rpcAction}:${session.id}`,
        () => respond(session, rpcAction, null, done)));
    }
    if (actions.childNodes.length) box.append(actions);
    if (pairSessionActions(session, enabled)
        .includes("reschedule")) {
      const draftKey = `reschedule:${session.id}`;
      const wrap = document.createElement("p");
      wrap.className = "coding-problem-intro";
      const label = document.createElement("label");
      label.append(text("span", "",
        `${PS.rescheduleTimeLabel ?? ""} `));
      const input = document.createElement("input");
      input.type = "datetime-local";
      input.value = drafts.get(draftKey) ?? "";
      input.setAttribute("aria-label",
        PS.rescheduleTimeLabel ?? "");
      input.addEventListener("input",
        () => drafts.set(draftKey, input.value));
      label.append(input);
      wrap.append(label, text("span", "", " "),
        actionButton(PS.rescheduleLabel, draftKey, () => {
          if (!pairTimeValid(input.value, Date.now(),
              PS.maxDaysAhead)) {
            message.textContent = PS.actionFailed ?? "";
            return Promise.resolve(false);
          }
          return respond(session, "reschedule",
            new Date(input.value).toISOString(),
            PS.rescheduled);
        }));
      box.append(wrap);
    }
    if (["accepted", "completed"].includes(session.status)) {
      box.append(checklist(session));
      box.append(notesForm(session, "shared"));
      box.append(notesForm(session, "private"));
    }
    return box;
  }

  function render() {
    el("request").hidden = !enabled;
    el("off").hidden = enabled;
    tabs.replaceChildren();
    for (const [id, label] of PS.lists ?? []) {
      const tab = text("button",
        id === activeList ? "is-active" : "", label);
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      tab.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(tab);
    }
    statusFilterRow.replaceChildren();
    statusFilterRow.hidden = !statusFilterEnabled;
    if (statusFilterEnabled) {
      for (const [id, label]
          of PS.statusFilter?.options ?? []) {
        const button = text("button",
          id === statusFilter ? "is-active" : "", label);
        button.type = "button";
        button.setAttribute("aria-pressed",
          id === statusFilter ? "true" : "false");
        button.addEventListener("click", () => {
          if (statusFilter === id) return;
          statusFilter = id;
          render();
          void supabase.rpc(
            RPCS.recordCodingPairSessionStatusFilter)
            .then(() => {}, () => {});
        });
        statusFilterRow.append(button);
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "coding-problem-empty",
        PS.loading ?? ""));
      return;
    }
    if (failed && !sessions.length) {
      list.append(text("p", "coding-problem-empty",
        PS.failed ?? ""));
      return;
    }
    const query = el("search").value;
    const rows = sessions.filter((session) =>
      pairSessionInList(session, activeList)
      && (!statusFilterEnabled
        || pairStatusFilterMatch(session, statusFilter))
      && pairMatchesSearch(session, query));
    if (!rows.length) {
      list.append(text("p", "coding-problem-empty",
        query.trim() ? (PS.emptySearch ?? "")
          : statusFilterEnabled && statusFilter !== "all"
            ? (PS.statusFilter?.empty ?? "")
            : (PS.empty?.[activeList] ?? "")));
      return;
    }
    for (const session of rows) list.append(renderSession(session));
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      signedIn = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingPairSessions,
        { p_count_view: countView });
      if (error) throw error;
      panel.hidden = false;
      enabled = result?.enabled !== false;
      statusFilterEnabled =
        result?.statusFilterEnabled !== false;
      if (!statusFilterEnabled) statusFilter = "all";
      const next = Array.isArray(result?.sessions)
        ? result.sessions : [];
      const nextSignature = JSON.stringify(
        [enabled, statusFilterEnabled, next]);
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        sessions = next;
        if (message.textContent === (PS.loading ?? "")) {
          message.textContent = "";
        }
        render();
      }
    } catch (error) {
      console.warn("Pair sessions could not load.", error);
      loaded = true;
      failed = true;
      if (signedIn) {
        panel.hidden = false;
        message.textContent = PS.failed ?? "";
        render();
      }
    }
  }

  el("search").addEventListener("input", () => render());
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("request").addEventListener("submit", async (event) => {
    event.preventDefault();
    const partner = el("partner").value.trim()
      .replace(/^@+/, "");
    const topic = el("topic").value.trim();
    const link = el("link").value.trim();
    const note = el("note").value.trim();
    const starts = el("when").value;
    const duration = Number(durationSelect.value);
    if (!partner || !topic || !pairLinkValid(link)
        || topic.length > (PS.topicMax ?? 120)
        || link.length > (PS.linkMax ?? 500)
        || note.length > (PS.noteMax ?? 500)
        || !(PS.durations ?? []).some(
          ([value]) => Number(value) === duration)
        || !pairTimeValid(starts, Date.now(), PS.maxDaysAhead)) {
      message.textContent = PS.requestFailed ?? "";
      return;
    }
    const button = el("request-btn");
    button.disabled = true;
    button.textContent = PS.requestingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.requestCodingPairSession, {
        p_partner_username: partner, p_topic: topic,
        p_link: link, p_note: note,
        p_preferred_at: new Date(starts).toISOString(),
        p_duration_minutes: duration,
      });
    button.disabled = false;
    button.textContent = PS.requestLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = PS.requestFailed ?? "";
      return;
    }
    el("request").reset();
    durationSelect.value = String(PS.defaultDuration ?? 60);
    message.textContent = fill(PS.requested,
      { username: partner });
    activeList = "mine";
    signature = "";
    await load(false, true);
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.codingPairSessionsLive
        || "coding-pair-sessions-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingPairSessions },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingPairSessionChecklist },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingPairSessionPrivateNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(PS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
