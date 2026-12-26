// Academics team assignment board (v574 BIG): a shared
// assignment with teammates by @username, subtasks and
// team comments. Only the team sees it (member-only RLS
// + RPCs); the owner edits/deletes and removes members,
// members can leave. Plain text only, rendered with
// textContent. Copy central in ACADEMICS.teamAssignments.
// Signed-out / feature off shows nothing (no sign-in
// prompt, no public counts, no reminders/notifications,
// no ratings). Distinct from the personal Assignments tab.
import { RPCS, ACADEMICS, LIVE } from "./config.js";
import { supabase } from "./supabase.js";

const TA = ACADEMICS.teamAssignments ?? {};
const panel = document.querySelector("#teamAssignmentsView");
const tab = document.querySelector("#teamAssignmentsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): usernames
  // trimmed/@ dropped; progress from subtasks; completed
  // means at least one subtask and all done; lists split
  // Mine/Joined/Completed; search matches subject, title
  // and member @usernames.
  function normaliseUsername(value) {
    return String(value ?? "").trim().replace(/^@+/, "").trim();
  }
  function teamProgress(row) {
    const subtasks = row?.subtasks ?? [];
    return {
      done: subtasks.filter((s) => s.status === "done").length,
      total: subtasks.length,
    };
  }
  function isTeamCompleted(row) {
    const progress = teamProgress(row);
    return progress.total > 0 && progress.done === progress.total;
  }
  function buildTeamLists(rows) {
    return {
      mine: (rows ?? []).filter((row) =>
        row.isOwner && !isTeamCompleted(row)),
      joined: (rows ?? []).filter((row) =>
        !row.isOwner && !isTeamCompleted(row)),
      completed: (rows ?? []).filter(isTeamCompleted),
    };
  }
  // Due filter (v575 SMALL) pure helpers (unit-tested
  // by extraction): the date that counts is the
  // assignment due date, or the earliest open subtask
  // due date when sooner; Overdue/Today/This week
  // compare that date with today (IST at runtime).
  function teamDueDate(row) {
    const dates = [row?.dueOn,
      ...(row?.subtasks ?? [])
        .filter((subtask) => subtask.status !== "done")
        .map((subtask) => subtask.dueOn)]
      .filter(Boolean).sort();
    return dates[0] ?? "";
  }
  function filterTeamDue(rows, filter, today, weekDays) {
    if (!filter || filter === "all") return [...(rows ?? [])];
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + (weekDays ?? 7));
    const endText = end.toISOString().slice(0, 10);
    return (rows ?? []).filter((row) => {
      const due = teamDueDate(row);
      if (!due) return false;
      if (filter === "overdue") return due < today;
      if (filter === "today") return due === today;
      if (filter === "week") return due >= today && due < endText;
      return true;
    });
  }
  function filterTeamAssignments(rows, query) {
    const needle = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!needle) return [...(rows ?? [])];
    return (rows ?? []).filter((row) => [
      row.subject, row.title, row.ownerUsername,
      ...(row.members ?? []).map((m) => m.username),
    ].some((value) => String(value ?? "").toLowerCase()
      .includes(needle)));
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-ta-kicker></p><h2 data-ta-title></h2></div><p data-ta-hint></p></div>
    <form class="timetable-form" data-ta-create>
      <label><span data-ta-subject-label></span><input data-ta-subject required autocomplete="off"></label>
      <label><span data-ta-title-label></span><input data-ta-title-input required autocomplete="off"></label>
      <label><span data-ta-due-label></span><input data-ta-due type="date" required></label>
      <label><span data-ta-note-label></span><textarea data-ta-note rows="2"></textarea></label>
      <button type="submit" class="timetable-add" data-ta-create-btn></button>
    </form>
    <p class="timetable-status" data-ta-message role="status"></p>
    <p class="timetable-class" data-ta-tabs role="tablist"></p>
    <p class="timetable-class" data-ta-due-tabs></p>
    <form class="timetable-form" data-ta-search-form>
      <label><span data-ta-search-label></span><input data-ta-search autocomplete="off"></label>
    </form>
    <div class="timetable-week" data-ta-list></div>`;
  const el = (name) => panel.querySelector(`[data-ta-${name}]`);
  const setField = (labelName, inputName, label, placeholder, max) => {
    el(labelName).textContent = label ?? "";
    if (placeholder) el(inputName).placeholder = placeholder;
    if (max) el(inputName).maxLength = max;
  };
  el("kicker").textContent = TA.kicker ?? "";
  el("title").textContent = TA.title ?? "";
  el("hint").textContent = TA.hint ?? "";
  if (tab && TA.tabLabel) tab.textContent = TA.tabLabel;
  setField("subject-label", "subject", TA.subjectLabel,
    TA.subjectPlaceholder, TA.subjectMax ?? 80);
  setField("title-label", "title-input", TA.titleLabel,
    TA.titlePlaceholder, TA.titleMax ?? 160);
  setField("due-label", "due", TA.dueLabel);
  setField("note-label", "note", TA.noteLabel,
    TA.notePlaceholder, TA.noteMax ?? 1000);
  el("create-btn").textContent = TA.create ?? "";
  setField("search-label", "search", TA.searchLabel,
    TA.searchPlaceholder, TA.searchMax ?? 120);
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  const dueTabs = el("due-tabs");
  let dueFilter = (TA.dueFilter?.options ?? [])[0]?.[0] ?? "all";
  let dueFilterEnabled = true;
  let dueFilterCounted = false;
  message.textContent = TA.loading ?? "";

  let rows = [];
  let activeList = (TA.lists ?? [])[0]?.[0] ?? "mine";
  let counted = false;
  let signedIn = false;
  let signature = "";

  const statusLabel = (status) => (TA.statuses ?? [])
    .find(([value]) => value === status)?.[1] ?? status ?? "";
  const dateLabel = (value) => {
    const date = new Date(`${value ?? ""}T00:00:00`);
    return Number.isNaN(date.getTime()) ? String(value ?? "")
      : date.toLocaleDateString(undefined, {
        day: "numeric", month: "short", year: "numeric" });
  };
  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  const actionButton = (label, onClick, className) => {
    const button = text("button", className ?? "timetable-add", label);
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
  const hideAll = () => {
    panel.hidden = true;
    if (tab) tab.hidden = true;
  };

  async function act(rpc, args, doneLabel, failedLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = failedLabel ?? TA.failed ?? "";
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
    box.className = "timetable-day";
    box.append(text("h3", "", fill(TA.assignmentLine, {
      subject: row.subject ?? "", title: row.title ?? "",
      date: dateLabel(row.dueOn) })));
    box.append(text("p", "timetable-class",
      fill(TA.ownerLine, { username: row.ownerUsername ?? "" })));
    if (row.note) {
      box.append(text("p", "timetable-class",
        fill(TA.noteLine, { note: row.note })));
    }
    const progress = teamProgress(row);
    box.append(text("p", "timetable-class", progress.total
      ? fill(TA.progressLine, progress)
      : (TA.progressEmpty ?? "")));

    // Team members; owner can remove, members can leave.
    box.append(text("h3", "", TA.membersTitle ?? ""));
    for (const member of row.members ?? []) {
      const line = text("p", "timetable-class", "");
      line.append(text("span", "", fill(
        member.isOwner ? TA.ownerMemberLine : TA.memberLine,
        { username: member.username ?? "" })
        + (member.isMe ? (TA.meSuffix ?? "") : "")));
      if (row.isOwner && !member.isOwner) {
        line.append(actionButton(TA.removeMember, () => act(
          RPCS.removeTeamAssignmentMember,
          { p_assignment: row.id, p_username: member.username },
          TA.memberRemoved, TA.memberRemoveFailed),
          "timetable-delete"));
      }
      box.append(line);
    }
    if (row.isOwner) {
      const form = document.createElement("form");
      form.className = "timetable-form";
      const input = document.createElement("input");
      input.required = true;
      input.autocomplete = "off";
      input.maxLength = (TA.usernameMax ?? 40) + 1;
      input.placeholder = TA.addMemberPlaceholder ?? "";
      input.value = drafts[`member:${row.id}`] ?? "";
      input.dataset.taDraft = `member:${row.id}`;
      const submit = text("button", "timetable-add", TA.addMember ?? "");
      submit.type = "submit";
      form.append(labelled(TA.addMemberLabel, input), submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const username = normaliseUsername(input.value);
        if (!username) return;
        submit.disabled = true;
        const result = await act(RPCS.addTeamAssignmentMember,
          { p_assignment: row.id, p_username: username },
          (res) => fill(TA.memberAdded,
            { username: res?.username ?? username }),
          TA.memberFailed);
        submit.disabled = false;
        if (result) input.value = "";
      });
      box.append(form);

      // Owner edit + delete.
      box.append(text("h3", "", TA.editTitle ?? ""));
      const editForm = document.createElement("form");
      editForm.className = "timetable-form";
      const subject = document.createElement("input");
      subject.required = true;
      subject.maxLength = TA.subjectMax ?? 80;
      subject.value = drafts[`edit-subject:${row.id}`]
        ?? row.subject ?? "";
      subject.dataset.taDraft = `edit-subject:${row.id}`;
      const title = document.createElement("input");
      title.required = true;
      title.maxLength = TA.titleMax ?? 160;
      title.value = drafts[`edit-title:${row.id}`]
        ?? row.title ?? "";
      title.dataset.taDraft = `edit-title:${row.id}`;
      const due = document.createElement("input");
      due.type = "date";
      due.required = true;
      due.value = drafts[`edit-due:${row.id}`] ?? row.dueOn ?? "";
      due.dataset.taDraft = `edit-due:${row.id}`;
      const note = document.createElement("textarea");
      note.rows = 2;
      note.maxLength = TA.noteMax ?? 1000;
      note.value = drafts[`edit-note:${row.id}`] ?? row.note ?? "";
      note.dataset.taDraft = `edit-note:${row.id}`;
      const save = text("button", "timetable-add", TA.saveEdit ?? "");
      save.type = "submit";
      editForm.append(labelled(TA.subjectLabel, subject),
        labelled(TA.titleLabel, title),
        labelled(TA.dueLabel, due),
        labelled(TA.noteLabel, note), save);
      editForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!subject.value.trim() || !title.value.trim()
            || !due.value) {
          message.textContent = TA.editFailed ?? "";
          return;
        }
        save.disabled = true;
        await act(RPCS.updateTeamAssignment, {
          p_assignment: row.id,
          p_subject: subject.value.trim(),
          p_title: title.value.trim(),
          p_due_on: due.value,
          p_note: note.value.trim(),
        }, TA.edited, TA.editFailed);
        save.disabled = false;
      });
      box.append(editForm);
      const deleteLine = text("p", "timetable-class", "");
      deleteLine.append(actionButton(TA.deleteAssignment,
        () => act(RPCS.deleteTeamAssignment,
          { p_assignment: row.id }, TA.deleted, TA.deleteFailed),
        "timetable-delete"));
      box.append(deleteLine);
    } else {
      const leaveLine = text("p", "timetable-class", "");
      leaveLine.append(actionButton(TA.leave, () => act(
        RPCS.leaveTeamAssignment, { p_assignment: row.id },
        TA.left, TA.leaveFailed), "timetable-delete"));
      box.append(leaveLine);
    }

    // Subtasks with status buttons for any member.
    box.append(text("h3", "", TA.subtasksTitle ?? ""));
    const subtasks = row.subtasks ?? [];
    if (!subtasks.length) {
      box.append(text("p", "timetable-empty",
        TA.subtasksEmpty ?? ""));
    }
    for (const subtask of subtasks) {
      const line = text("p", "timetable-class", "");
      const label = fill(subtask.assigneeUsername
        ? TA.subtaskAssigneeLine : TA.subtaskLine, {
        title: subtask.title ?? "",
        username: subtask.assigneeUsername ?? "",
        status: statusLabel(subtask.status) })
        + (subtask.dueOn ? fill(TA.subtaskDueSuffix,
          { date: dateLabel(subtask.dueOn) }) : "");
      line.append(text("span", "", label));
      for (const [value, name] of TA.statuses ?? []) {
        if (value === subtask.status) continue;
        line.append(actionButton(name, () => act(
          RPCS.setTeamAssignmentSubtaskStatus,
          { p_subtask: subtask.id, p_status: value },
          "", TA.statusFailed)));
      }
      if (row.isOwner || subtask.isCreator) {
        line.append(actionButton(TA.deleteSubtask, () => act(
          RPCS.deleteTeamAssignmentSubtask,
          { p_subtask: subtask.id },
          TA.subtaskDeleted, TA.subtaskDeleteFailed),
          "timetable-delete"));
      }
      box.append(line);
    }
    const subtaskForm = document.createElement("form");
    subtaskForm.className = "timetable-form";
    const subtaskTitle = document.createElement("input");
    subtaskTitle.required = true;
    subtaskTitle.maxLength = TA.subtaskMax ?? 200;
    subtaskTitle.placeholder = TA.subtaskPlaceholder ?? "";
    subtaskTitle.value = drafts[`subtask:${row.id}`] ?? "";
    subtaskTitle.dataset.taDraft = `subtask:${row.id}`;
    const assignee = document.createElement("select");
    const none = document.createElement("option");
    none.value = "";
    none.textContent = TA.assigneeNone ?? "";
    assignee.append(none);
    for (const member of row.members ?? []) {
      const option = document.createElement("option");
      option.value = member.username ?? "";
      option.textContent = `@${member.username ?? ""}`;
      assignee.append(option);
    }
    assignee.value = drafts[`assignee:${row.id}`] ?? "";
    assignee.dataset.taDraft = `assignee:${row.id}`;
    const subtaskDue = document.createElement("input");
    subtaskDue.type = "date";
    subtaskDue.value = drafts[`subtask-due:${row.id}`] ?? "";
    subtaskDue.dataset.taDraft = `subtask-due:${row.id}`;
    const addSubtask = text("button", "timetable-add",
      TA.addSubtask ?? "");
    addSubtask.type = "submit";
    subtaskForm.append(labelled(TA.subtaskLabel, subtaskTitle),
      labelled(TA.assigneeLabel, assignee),
      labelled(TA.subtaskDueLabel, subtaskDue), addSubtask);
    subtaskForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!subtaskTitle.value.trim()) return;
      addSubtask.disabled = true;
      const result = await act(RPCS.addTeamAssignmentSubtask, {
        p_assignment: row.id,
        p_title: subtaskTitle.value.trim(),
        p_assignee_username: assignee.value,
        p_due_on: subtaskDue.value || null,
      }, TA.subtaskAdded, TA.subtaskFailed);
      addSubtask.disabled = false;
      if (result) {
        subtaskTitle.value = "";
        subtaskDue.value = "";
      }
    });
    box.append(subtaskForm);

    // Team comments, plain text.
    box.append(text("h3", "", TA.commentsTitle ?? ""));
    const comments = row.comments ?? [];
    if (!comments.length) {
      box.append(text("p", "timetable-empty",
        TA.commentsEmpty ?? ""));
    }
    for (const comment of comments) {
      const line = text("p", "timetable-class", "");
      line.append(text("span", "", fill(TA.commentLine, {
        username: comment.username ?? "",
        body: comment.body ?? "" })));
      if (row.isOwner || comment.isMe) {
        line.append(actionButton(TA.deleteComment, () => act(
          RPCS.deleteTeamAssignmentComment,
          { p_comment: comment.id },
          TA.commentDeleted, TA.commentDeleteFailed),
          "timetable-delete"));
      }
      box.append(line);
    }
    const commentForm = document.createElement("form");
    commentForm.className = "timetable-form";
    const commentInput = document.createElement("textarea");
    commentInput.rows = 2;
    commentInput.required = true;
    commentInput.maxLength = TA.commentMax ?? 1000;
    commentInput.placeholder = TA.commentPlaceholder ?? "";
    commentInput.value = drafts[`comment:${row.id}`] ?? "";
    commentInput.dataset.taDraft = `comment:${row.id}`;
    const addComment = text("button", "timetable-add",
      TA.addComment ?? "");
    addComment.type = "submit";
    commentForm.append(labelled(TA.commentLabel, commentInput),
      addComment);
    commentForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!commentInput.value.trim()) return;
      addComment.disabled = true;
      const result = await act(RPCS.addTeamAssignmentComment, {
        p_assignment: row.id,
        p_body: commentInput.value.trim(),
      }, TA.commentAdded, TA.commentFailed);
      addComment.disabled = false;
      if (result) commentInput.value = "";
    });
    box.append(commentForm);
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-ta-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.taDraft] = input.value;
    });
    const lists = buildTeamLists(rows);
    tabs.replaceChildren();
    for (const [id, label] of TA.lists ?? []) {
      const button = text("button", "timetable-add",
        fill(TA.listCount, {
          label, count: (lists[id] ?? []).length })
        + (id === activeList ? (TA.activeSuffix ?? "") : ""));
      button.type = "button";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      button.setAttribute("aria-pressed",
        id === activeList ? "true" : "false");
      button.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(button);
    }
    dueTabs.replaceChildren();
    dueTabs.hidden = !dueFilterEnabled;
    if (dueFilterEnabled) {
      dueTabs.append(text("span", "",
        `${TA.dueFilter?.label ?? ""} `));
      for (const [id, label] of TA.dueFilter?.options ?? []) {
        const button = text("button", "timetable-add",
          label + (id === dueFilter
            ? (TA.activeSuffix ?? "") : ""));
        button.type = "button";
        button.setAttribute("aria-pressed",
          id === dueFilter ? "true" : "false");
        button.addEventListener("click", () => {
          dueFilter = id;
          if (id !== "all" && !dueFilterCounted) {
            dueFilterCounted = true;
            void supabase.rpc(
              RPCS.recordTeamAssignmentDueFilter)
              .then(() => {}, () => {});
          }
          render();
        });
        dueTabs.append(button);
      }
    }
    const query = el("search").value;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric",
      month: "2-digit", day: "2-digit",
    }).format(new Date());
    const visible = filterTeamAssignments(
      filterTeamDue(lists[activeList] ?? [],
        dueFilterEnabled ? dueFilter : "all", today,
        TA.dueFilter?.weekDays), query);
    list.replaceChildren();
    if (!visible.length) {
      const emptyByList = {
        mine: TA.emptyMine, joined: TA.emptyJoined,
        completed: TA.emptyCompleted,
      };
      list.append(text("p", "timetable-empty",
        query.trim() ? (TA.emptySearch ?? "")
          : dueFilterEnabled && dueFilter !== "all"
            ? (TA.dueFilter?.empty ?? "")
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
    const subject = el("subject").value.trim();
    const title = el("title-input").value.trim();
    const due = el("due").value;
    if (!subject || !title || !due) {
      message.textContent = TA.createFailed ?? "";
      return;
    }
    const createButton = el("create-btn");
    createButton.disabled = true;
    const result = await act(RPCS.createTeamAssignment, {
      p_subject: subject,
      p_title: title,
      p_due_on: due,
      p_note: el("note").value.trim(),
    }, TA.created, TA.createFailed);
    createButton.disabled = false;
    if (result) {
      for (const name of ["subject", "title-input", "due", "note"]) {
        el(name).value = "";
      }
      activeList = "mine";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        hideAll();
        return;
      }
      signedIn = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.myTeamAssignments, { p_count_view: !counted });
      if (error) throw error;
      if (result?.enabled === false) {
        hideAll();
        return;
      }
      counted = true;
      dueFilterEnabled = result?.dueFilterEnabled !== false;
      if (!dueFilterEnabled) dueFilter = "all";
      if (tab) tab.hidden = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      rows = Array.isArray(result?.assignments)
        ? result.assignments : [];
      if (message.textContent === (TA.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Team assignments could not load.", error);
      if (signedIn) {
        if (tab) tab.hidden = false;
        if (!counted) message.textContent = TA.failed ?? "";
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
