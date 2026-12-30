// Placements mock interview pairing (v573 BIG): request
// a mock interview from a specific person by @username.
// Only the two participants see the request
// (participant-only RLS + RPCs); after completion each
// participant's feedback notes and next-steps checklist
// are visible only to themselves (own-only RLS). Plain
// text only, rendered with textContent. Copy central in
// PLACEMENTS.mockInterview. Signed-out / feature off
// shows nothing (no sign-in prompt, no public counts,
// no ratings, no notifications, no calls integration).
import { RPCS, PLACEMENTS, LIVE } from "./config.js";
import { supabase } from "./supabase.js";
import { icsEscape, icsFold } from "./helpers.js";

const MI = PLACEMENTS.mockInterview ?? {};
const CAL = MI.calendarExport ?? {};
const panel = document.querySelector("#placementMockInterview");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): usernames
  // trimmed/@ dropped; lists split by role and terminal
  // state; search matches usernames/company/topic;
  // allowed status actions follow role + status; feedback
  // is only ever your own (the RPC returns only yours).
  function normaliseUsername(value) {
    return String(value ?? "").trim().replace(/^@+/, "").trim();
  }
  function buildInterviewLists(rows) {
    const open = (row) => row.status === "requested"
      || row.status === "accepted";
    return {
      toMe: (rows ?? []).filter((row) => row.isInvitee && open(row)),
      mine: (rows ?? []).filter((row) => row.isRequester && open(row)),
      completed: (rows ?? []).filter((row) => !open(row)),
    };
  }
  function filterInterviews(rows, query) {
    const needle = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!needle) return [...(rows ?? [])];
    return (rows ?? []).filter((row) => [
      row.requesterUsername, row.inviteeUsername,
      row.company, row.topic, row.focus,
    ].some((value) => String(value ?? "").toLowerCase()
      .includes(needle)));
  }
  function interviewActions(row) {
    const actions = [];
    if (!row) return actions;
    if (row.isInvitee && row.status === "requested") {
      actions.push("accepted", "declined");
    }
    if (row.status === "accepted") actions.push("completed");
    if (row.status === "requested" || row.status === "accepted") {
      actions.push("cancelled");
    }
    return actions;
  }
  function canReschedule(row) {
    return Boolean(row) && (row.status === "requested"
      || row.status === "accepted");
  }
  function ownFeedback(row) {
    // Only the signed-in participant's own feedback is
    // ever returned/shown; never the other participant's.
    return row?.status === "completed"
      ? String(row.myFeedback ?? "") : "";
  }
  // Calendar export (v574 SMALL): only your own accepted,
  // upcoming mock interview with a date/time set can be
  // added to your calendar. Pure helpers (unit-tested by
  // extraction); the .ics uses the shared escaping/folding
  // helpers and carries no reminder alarms.
  function canExportInterview(row, now) {
    if (!row || row.status !== "accepted"
        || !row.preferredAt) return false;
    const when = new Date(row.preferredAt).getTime();
    return !Number.isNaN(when) && when > now;
  }
  function icsDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toISOString().replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  }
  function buildMockInterviewIcs(row, cfg) {
    const start = new Date(row.preferredAt);
    const end = new Date(start.getTime()
      + (cfg.durationMinutes ?? 60) * 60000);
    const companyTopic = [row.company, row.topic]
      .filter(Boolean).join(" \u00b7 ");
    const partner = row.isRequester
      ? row.inviteeUsername : row.requesterUsername;
    const lines = [
      "BEGIN:VCALENDAR",
      `PRODID:${cfg.prodId}`,
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(cfg.calendarName)}`,
      "BEGIN:VEVENT",
      `UID:mock-interview-${row.id}@${cfg.uidDomain}`,
      `DTSTAMP:${icsDateTime(new Date())}`,
      `DTSTART:${icsDateTime(start)}`,
      `DTEND:${icsDateTime(end)}`,
      `SUMMARY:${icsEscape(fill(cfg.eventTitle,
        { companyTopic }))}`,
      `DESCRIPTION:${icsEscape(fill(cfg.eventDescription, {
        partner: partner ?? "",
        focus: row.focus ?? "",
        window: row.windowText ?? "",
        note: row.note ?? "",
      }))}`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
      "END:VCALENDAR",
    ];
    return `${lines.map(icsFold).join("\r\n")}\r\n`;
  }

  panel.innerHTML = `
    <p class="placement-tracker-title" data-mi-title></p>
    <p class="placement-tracker-intro" data-mi-intro></p>
    <form class="placement-tracker-form" data-mi-create>
      <label><span data-mi-invitee-label></span><input data-mi-invitee required autocomplete="off"></label>
      <label><span data-mi-company-label></span><input data-mi-company autocomplete="off"></label>
      <label><span data-mi-topic-label></span><input data-mi-topic required autocomplete="off"></label>
      <label><span data-mi-when-label></span><input data-mi-when type="datetime-local"></label>
      <label><span data-mi-window-label></span><input data-mi-window autocomplete="off"></label>
      <label><span data-mi-focus-label></span><input data-mi-focus autocomplete="off"></label>
      <label><span data-mi-note-label></span><textarea data-mi-note rows="2"></textarea></label>
      <button type="submit" data-mi-create-btn></button>
    </form>
    <p class="placement-tracker-status" data-mi-message role="status"></p>
    <div class="placement-mock-tabs" data-mi-tabs role="tablist"></div>
    <form class="placement-tracker-form" data-mi-search-form>
      <label><span data-mi-search-label></span><input data-mi-search autocomplete="off"></label>
    </form>
    <div data-mi-list></div>`;
  const el = (name) => panel.querySelector(`[data-mi-${name}]`);
  const setField = (labelName, inputName, label, placeholder, max) => {
    el(labelName).textContent = label ?? "";
    if (placeholder) el(inputName).placeholder = placeholder;
    if (max) el(inputName).maxLength = max;
  };
  el("title").textContent = MI.title ?? "";
  el("intro").textContent = MI.intro ?? "";
  setField("invitee-label", "invitee", MI.inviteeLabel,
    MI.inviteePlaceholder, (MI.usernameMax ?? 40) + 1);
  setField("company-label", "company", MI.companyLabel,
    MI.companyPlaceholder, MI.companyMax ?? 80);
  setField("topic-label", "topic", MI.topicLabel,
    MI.topicPlaceholder, MI.topicMax ?? 120);
  setField("when-label", "when", MI.whenLabel);
  setField("window-label", "window", MI.windowLabel,
    MI.windowPlaceholder, MI.windowMax ?? 120);
  setField("focus-label", "focus", MI.focusLabel,
    MI.focusPlaceholder, MI.focusMax ?? 300);
  setField("note-label", "note", MI.noteLabel,
    MI.notePlaceholder, MI.noteMax ?? 1000);
  el("create-btn").textContent = MI.create ?? "";
  setField("search-label", "search", MI.searchLabel,
    MI.searchPlaceholder, MI.searchMax ?? 120);
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  message.textContent = MI.loading ?? "";

  let rows = [];
  let activeList = (MI.lists ?? [])[0]?.[0] ?? "toMe";
  let counted = false;
  let calendarExportEnabled = false;
  let signedIn = false;
  let signature = "";

  const statusLabel = (status) => (MI.statuses ?? [])
    .find(([value]) => value === status)?.[1] ?? status ?? "";
  const whenLabel = (value) => {
    const date = new Date(value ?? "");
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleString(undefined, {
        day: "numeric", month: "short", year: "numeric",
        hour: "numeric", minute: "2-digit" });
  };
  const localInputValue = (value) => {
    const date = new Date(value ?? "");
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-`
      + `${pad(date.getDate())}T${pad(date.getHours())}:`
      + pad(date.getMinutes());
  };
  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  const actionButton = (label, onClick) => {
    const button = text("button", "", label);
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      await onClick();
      button.disabled = false;
    });
    return button;
  };
  const labelled = (label, input) => {
    const wrap = document.createElement("label");
    wrap.append(text("span", "", label ?? ""), input);
    return wrap;
  };

  async function act(rpc, args, doneLabel, failedLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = failedLabel ?? MI.failed ?? "";
      return null;
    }
    if (doneLabel) {
      message.textContent = typeof doneLabel === "function"
        ? doneLabel(result) : doneLabel;
    }
    signature = "";
    await load();
    return result;
  }

  function renderRow(row, drafts) {
    const box = document.createElement("div");
    box.className = "placement-diary-company";
    const companyTopic = [row.company, row.topic]
      .filter(Boolean).join(" · ");
    box.append(text("p", "placement-diary-company-name",
      fill(MI.interviewLine, {
        companyTopic, status: statusLabel(row.status) })));
    box.append(text("p", "placement-tracker-intro",
      fill(MI.peopleLine, {
        requester: row.requesterUsername ?? "",
        invitee: row.inviteeUsername ?? "" })));
    box.append(text("p", "placement-tracker-intro",
      row.preferredAt
        ? fill(MI.whenLine, { when: whenLabel(row.preferredAt) })
        : (MI.noWhenLine ?? "")));
    if (row.windowText) {
      box.append(text("p", "placement-tracker-intro",
        fill(MI.windowLine, { window: row.windowText })));
    }
    if (row.focus) {
      box.append(text("p", "placement-tracker-intro",
        fill(MI.focusLine, { focus: row.focus })));
    }
    if (row.note) {
      box.append(text("p", "placement-tracker-intro",
        fill(MI.noteLine, { note: row.note })));
    }
    const actionLabels = {
      accepted: MI.accept, declined: MI.decline,
      completed: MI.complete, cancelled: MI.cancel,
    };
    const actions = document.createElement("p");
    actions.className = "placement-mock-actions";
    for (const next of interviewActions(row)) {
      actions.append(actionButton(actionLabels[next] ?? next,
        () => act(RPCS.setPlacementMockInterviewStatus,
          { p_interview: row.id, p_status: next },
          MI.statusDone, MI.statusFailed)));
    }
    if (actions.childNodes.length) box.append(actions);

    if (calendarExportEnabled
        && canExportInterview(row, Date.now())) {
      const exportLine = document.createElement("p");
      exportLine.className = "placement-mock-actions";
      exportLine.append(actionButton(CAL.label, async () => {
        try {
          const blob = new Blob(
            [buildMockInterviewIcs(row, CAL)],
            { type: "text/calendar;charset=utf-8" });
          // Counted server-side against your own accepted,
          // upcoming interview before the download starts,
          // so export off / no longer upcoming blocks it.
          const { data: result, error } = await supabase.rpc(
            RPCS.recordPlacementMockInterviewCalendarExport,
            { p_interview: row.id });
          if (error || result?.ok === false) {
            message.textContent = CAL.failedLabel ?? "";
            return;
          }
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = CAL.fileName
            ?? "mock-interview.ics";
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url),
            CAL.feedbackMs ?? 2500);
          message.textContent = CAL.doneLabel ?? "";
        } catch {
          message.textContent = CAL.failedLabel ?? "";
        }
      }));
      box.append(exportLine);
    }

    if (canReschedule(row)) {
      const form = document.createElement("form");
      form.className = "placement-tracker-form";
      const when = document.createElement("input");
      when.type = "datetime-local";
      when.value = drafts[`when:${row.id}`]
        ?? localInputValue(row.preferredAt);
      when.dataset.miDraft = `when:${row.id}`;
      const windowInput = document.createElement("input");
      windowInput.maxLength = MI.windowMax ?? 120;
      windowInput.placeholder = MI.windowPlaceholder ?? "";
      windowInput.value = drafts[`window:${row.id}`]
        ?? row.windowText ?? "";
      windowInput.dataset.miDraft = `window:${row.id}`;
      const submit = text("button", "", MI.reschedule ?? "");
      submit.type = "submit";
      form.append(text("span", "placement-tracker-intro",
        MI.rescheduleLabel ?? ""),
        labelled(MI.whenLabel, when),
        labelled(MI.windowLabel, windowInput), submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!when.value && !windowInput.value.trim()) {
          message.textContent = MI.rescheduleFailed ?? "";
          return;
        }
        submit.disabled = true;
        await act(RPCS.reschedulePlacementMockInterview, {
          p_interview: row.id,
          p_preferred_at: when.value
            ? new Date(when.value).toISOString() : null,
          p_window: windowInput.value.trim(),
        }, MI.rescheduled, MI.rescheduleFailed);
        submit.disabled = false;
      });
      box.append(form);
    }

    if (row.status === "completed") {
      box.append(text("p", "placement-diary-company-name",
        MI.feedbackTitle ?? ""));
      box.append(text("p", "placement-tracker-intro",
        MI.feedbackHint ?? ""));
      const feedbackForm = document.createElement("form");
      feedbackForm.className = "placement-tracker-form";
      const feedback = document.createElement("textarea");
      feedback.rows = 3;
      feedback.maxLength = MI.feedbackMax ?? 2000;
      feedback.placeholder = MI.feedbackPlaceholder ?? "";
      feedback.value = drafts[`feedback:${row.id}`]
        ?? ownFeedback(row);
      feedback.dataset.miDraft = `feedback:${row.id}`;
      const save = text("button", "", MI.feedbackSave ?? "");
      save.type = "submit";
      feedbackForm.append(
        labelled(MI.feedbackLabel, feedback), save);
      feedbackForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        await act(RPCS.savePlacementMockInterviewFeedback, {
          p_interview: row.id, p_body: feedback.value.trim(),
        }, MI.feedbackSaved, MI.feedbackFailed);
        save.disabled = false;
      });
      box.append(feedbackForm);

      box.append(text("p", "placement-diary-company-name",
        MI.nextStepsTitle ?? ""));
      const steps = row.myNextSteps ?? [];
      if (steps.length) {
        const stepList = document.createElement("ul");
        stepList.className = "placement-tracker-list";
        for (const step of steps) {
          const item = document.createElement("li");
          item.append(text("span", step.done ? "is-done" : "",
            step.title ?? ""));
          item.append(actionButton(
            step.done ? MI.nextStepUndo : MI.nextStepDone,
            () => act(
              RPCS.setPlacementMockInterviewNextStepDone,
              { p_step: step.id, p_done: !step.done },
              "", MI.nextStepFailed)));
          item.append(actionButton(MI.nextStepDelete ?? "",
            () => act(
              RPCS.deletePlacementMockInterviewNextStep,
              { p_step: step.id }, "", MI.nextStepFailed)));
          stepList.append(item);
        }
        box.append(stepList);
      } else {
        box.append(text("p", "placement-tracker-empty",
          MI.nextStepsEmpty ?? ""));
      }
      const stepForm = document.createElement("form");
      stepForm.className = "placement-tracker-form";
      const stepInput = document.createElement("input");
      stepInput.required = true;
      stepInput.maxLength = MI.nextStepMax ?? 200;
      stepInput.placeholder = MI.nextStepPlaceholder ?? "";
      stepInput.value = drafts[`step:${row.id}`] ?? "";
      stepInput.dataset.miDraft = `step:${row.id}`;
      const add = text("button", "", MI.nextStepAdd ?? "");
      add.type = "submit";
      stepForm.append(labelled(MI.nextStepLabel, stepInput), add);
      stepForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!stepInput.value.trim()) return;
        add.disabled = true;
        const result = await act(
          RPCS.addPlacementMockInterviewNextStep,
          { p_interview: row.id,
            p_title: stepInput.value.trim() },
          "", MI.nextStepFailed);
        if (result) stepInput.value = "";
        add.disabled = false;
      });
      box.append(stepForm);
    }
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-mi-draft]").forEach((input) => {
      // Keep an edited feedback draft even when emptied,
      // so a live refresh never resurrects cleared text.
      if (input.value
          || input.dataset.miDraft.startsWith("feedback:")) {
        drafts[input.dataset.miDraft] = input.value;
      }
    });
    const lists = buildInterviewLists(rows);
    tabs.replaceChildren();
    for (const [id, label] of MI.lists ?? []) {
      const tab = text("button",
        id === activeList ? "is-active" : "",
        fill(MI.listCount, {
          label, count: (lists[id] ?? []).length }));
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
    const query = el("search").value;
    const visible = filterInterviews(lists[activeList] ?? [], query);
    list.replaceChildren();
    if (!visible.length) {
      const emptyByList = {
        toMe: MI.emptyToMe, mine: MI.emptyMine,
        completed: MI.emptyCompleted,
      };
      list.append(text("p", "placement-tracker-empty",
        query.trim() ? (MI.emptySearch ?? "")
          : (emptyByList[activeList] ?? "")));
      return;
    }
    for (const row of visible) list.append(renderRow(row, drafts));
  }

  el("search").addEventListener("input", () => render());
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("create").addEventListener("submit", async (event) => {
    event.preventDefault();
    const invitee = normaliseUsername(el("invitee").value);
    const topic = el("topic").value.trim();
    const when = el("when").value;
    const windowText = el("window").value.trim();
    if (!invitee || !topic || (!when && !windowText)) {
      message.textContent = MI.createFailed ?? "";
      return;
    }
    const createButton = el("create-btn");
    createButton.disabled = true;
    const result = await act(RPCS.createPlacementMockInterview, {
      p_invitee_username: invitee,
      p_company: el("company").value.trim(),
      p_topic: topic,
      p_preferred_at: when ? new Date(when).toISOString() : null,
      p_window: windowText,
      p_focus: el("focus").value.trim(),
      p_note: el("note").value.trim(),
    }, () => fill(MI.created, { username: invitee }),
      MI.createFailed);
    createButton.disabled = false;
    if (result) {
      for (const name of ["invitee", "company", "topic", "when",
        "window", "focus", "note"]) el(name).value = "";
      activeList = "mine";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      signedIn = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.myPlacementMockInterviews,
        { p_count_view: !counted });
      if (error) throw error;
      if (result?.enabled === false) {
        panel.hidden = true;
        return;
      }
      counted = true;
      calendarExportEnabled =
        result?.calendarExportEnabled !== false;
      panel.hidden = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      rows = Array.isArray(result?.interviews)
        ? result.interviews : [];
      if (message.textContent === (MI.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Mock interviews could not load.", error);
      if (signedIn) {
        panel.hidden = false;
        if (!counted) message.textContent = MI.failed ?? "";
      }
    }
  }
  void load();
  window.setInterval(() => { void load(); },
    LIVE?.homeTickMs ?? 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void load();
  });
}
