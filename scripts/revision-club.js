// Academics group revision club: a persistent club by subject
// joined by code, weekly revision goal in minutes, members by
// @username log sessions, board notes/questions. Members only
// (RLS + RPCs); live updates arrive for members only. Copy
// central in ACADEMICS.revisionClub. Signed-out / feature off
// shows nothing (no sign-in prompt, no public counts).
import { RPCS, ACADEMICS, CHANNELS } from "./config.js";
import { supabase } from "./supabase.js";

const RC = ACADEMICS.revisionClub ?? {};
const panel = document.querySelector("#revisionClubView");
const tab = document.querySelector("#revisionClubTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): join codes are
  // trimmed, upper-cased and stripped of spaces/hyphens; the
  // weekly goal line from this week's logged minutes.
  function normaliseCode(value) {
    return String(value ?? "").trim().toUpperCase().replace(/[\s-]/g, "");
  }
  function revisionClubGoalLine(club) {
    const done = Number(club.weekMinutes ?? 0);
    const goal = Number(club.goalMinutes ?? 0);
    const pct = goal > 0
      ? Math.min(100, Math.round((done / goal) * 1000) / 10) : 0;
    return fill(goal > 0 && done >= goal
      ? RC.goalMetLine : RC.goalLine, {
        done, goal, pct: pct % 1 ? pct : Math.round(pct),
        left: Math.max(goal - done, 0) });
  }
  function buildRevisionClubSections(clubs) {
    return {
      open: (clubs ?? []).filter((club) => club.status === "open"),
      past: (clubs ?? []).filter((club) => club.status !== "open"),
    };
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-rc-kicker></p><h2></h2></div><p data-rc-hint></p></div>
    <form class="timetable-form" data-rc-create>
      <label><span data-rc-name-label></span><input name="name" required data-rc-name></label>
      <label><span data-rc-subject-label></span><input name="subject" required data-rc-subject></label>
      <label><span data-rc-goal-label></span><input name="goal" required type="number" min="1" inputmode="numeric" data-rc-goal></label>
      <button type="submit" class="timetable-add" data-rc-create-btn></button>
    </form>
    <form class="timetable-form" data-rc-join>
      <label><span data-rc-join-label></span><input name="code" required data-rc-code autocomplete="off"></label>
      <button type="submit" class="timetable-add" data-rc-join-btn></button>
    </form>
    <p class="timetable-status" data-rc-message role="status"></p>
    <div class="timetable-week" data-rc-list></div>`;
  panel.querySelector("[data-rc-kicker]").textContent = RC.kicker ?? "";
  panel.querySelector("h2").textContent = RC.title ?? "";
  panel.querySelector("[data-rc-hint]").textContent = RC.hint ?? "";
  panel.querySelector("[data-rc-name-label]").textContent = RC.nameLabel ?? "";
  const nameInput = panel.querySelector("[data-rc-name]");
  nameInput.placeholder = RC.namePlaceholder ?? "";
  nameInput.maxLength = RC.nameMax ?? 60;
  panel.querySelector("[data-rc-subject-label]").textContent =
    RC.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-rc-subject]");
  subjectInput.placeholder = RC.subjectPlaceholder ?? "";
  subjectInput.maxLength = RC.subjectMax ?? 80;
  panel.querySelector("[data-rc-goal-label]").textContent = RC.goalLabel ?? "";
  const goalInput = panel.querySelector("[data-rc-goal]");
  goalInput.placeholder = RC.goalPlaceholder ?? "";
  goalInput.max = RC.goalMax ?? 10080;
  panel.querySelector("[data-rc-create-btn]").textContent = RC.create ?? "";
  panel.querySelector("[data-rc-join-label]").textContent = RC.joinLabel ?? "";
  const codeInput = panel.querySelector("[data-rc-code]");
  codeInput.placeholder = RC.joinPlaceholder ?? "";
  codeInput.maxLength = (RC.codeLength ?? 6) + 4;
  panel.querySelector("[data-rc-join-btn]").textContent = RC.join ?? "";
  if (tab && RC.tabLabel) tab.textContent = RC.tabLabel;
  const message = panel.querySelector("[data-rc-message]");
  const list = panel.querySelector("[data-rc-list]");
  message.textContent = RC.loading ?? "";

  // Copy revision club (ACADEMICS.revisionClub.copy): one
  // club as plain text, clipboard only. Pure builder
  // (unit-tested by extraction); counts are recorded
  // server-side from the real club after a membership
  // check, never the text.
  const RC_COPY = RC.copy ?? {};
  function buildRevisionClubCopyText(club) {
    const done = Number(club.weekMinutes ?? 0);
    const goal = Number(club.goalMinutes ?? 0);
    const pct = goal > 0
      ? Math.min(100, Math.round((done / goal) * 1000) / 10) : 0;
    const lines = [fill(RC_COPY.heading,
        { name: club.name ?? "", subject: club.subject ?? "" }),
      fill(goal > 0 && done >= goal
        ? RC_COPY.goalMetLine : RC_COPY.goalLine, {
          done, goal, pct: pct % 1 ? pct : Math.round(pct),
          left: Math.max(goal - done, 0) })];
    if (club.status !== "open") lines.push(RC_COPY.closedLine);
    lines.push("", RC_COPY.membersTitle);
    (club.members ?? []).forEach((member) => lines.push(
      fill(RC_COPY.memberLine, {
        username: member.username ?? "",
        minutes: Number(member.weekMinutes ?? 0) })));
    if ((club.sessions ?? []).length) {
      lines.push("", RC_COPY.sessionsTitle);
      club.sessions.forEach((session) => lines.push(
        fill(RC_COPY.sessionLine, {
          username: session.username ?? "",
          minutes: session.minutes, topic: session.topic ?? "" })));
    }
    if ((club.posts ?? []).length) {
      lines.push("", RC_COPY.boardTitle);
      club.posts.forEach((post) => lines.push(
        fill(RC_COPY.boardLine, {
          kind: post.kind === "question"
            ? RC.questionKind : RC.noteKind,
          username: post.username ?? "", body: post.body ?? "" })
        + (post.answered ? (RC_COPY.answeredSuffix ?? "") : "")));
    }
    return lines.join("\n");
  }
  let copyEnabled = false;
  let clubs = [];
  let counted = false;
  let reloadTimer = null;

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  async function act(rpc, args, doneLabel, failedLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = failedLabel ?? RC.failed ?? "";
      return null;
    }
    if (doneLabel) {
      message.textContent = typeof doneLabel === "function"
        ? doneLabel(result) : doneLabel;
    }
    await load();
    return result;
  }

  const text = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = value ?? "";
    return el;
  };
  const button = (label, className, onClick) => {
    const btn = text("button", className, label);
    btn.type = "button";
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      await onClick();
    });
    return btn;
  };
  const field = (label, draftKey, drafts, attrs = {}) => {
    const wrap = document.createElement("label");
    wrap.append(text("span", "", label));
    const input = document.createElement("input");
    Object.assign(input, attrs);
    input.dataset.rcDraft = draftKey;
    if (drafts[draftKey]) input.value = drafts[draftKey];
    wrap.append(input);
    return { wrap, input };
  };

  function renderClub(club, drafts) {
    const isOpen = club.status === "open";
    const box = document.createElement("div");
    box.append(text("p", "timetable-class",
      fill(RC.clubLine, { name: club.name, subject: club.subject })
      + (isOpen ? "" : ` · ${RC.closed ?? ""}`)));
    box.append(text("p", "timetable-class",
      fill(RC.codeLine, { code: club.code })));
    if (copyEnabled) {
      const copyBtn = button(RC_COPY.label, "timetable-delete",
        async () => {
          try {
            await navigator.clipboard.writeText(
              buildRevisionClubCopyText(club));
            copyBtn.textContent = RC_COPY.copiedLabel ?? "";
            void Promise.resolve(supabase.rpc(
              RPCS.recordRevisionClubCopy,
              { p_club: club.id })).catch(() => {});
          } catch {
            copyBtn.textContent = RC_COPY.failedLabel ?? "";
          }
          setTimeout(() => {
            copyBtn.disabled = false;
            copyBtn.textContent = RC_COPY.label ?? "";
          }, RC_COPY.feedbackMs ?? 2500);
        });
      box.append(copyBtn);
    }
    box.append(text("p", "timetable-class", RC.membersTitle));
    const members = document.createElement("ul");
    (club.members ?? []).forEach((member) => {
      const tags = [member.isMe ? RC.you : "",
        member.isCreator ? RC.creator : ""].filter(Boolean).join(", ");
      members.append(text("li", "", fill(RC.memberLine, {
        username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
        minutes: Number(member.weekMinutes ?? 0) })));
    });
    box.append(members);
    box.append(text("p", "timetable-class",
      `${RC.goalTitle ?? ""} · ${revisionClubGoalLine(club)}`));
    if (isOpen && club.isCreator) {
      const form = document.createElement("form");
      form.className = "timetable-form";
      const goal = field(RC.goalLabel, `goal-${club.id}`, drafts,
        { type: "number", min: "1", max: String(RC.goalMax ?? 10080),
          inputMode: "numeric" });
      if (!goal.input.value) goal.input.value = club.goalMinutes ?? "";
      const save = text("button", "timetable-add", RC.goalSave);
      save.type = "submit";
      form.append(goal.wrap, save);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        await act(RPCS.setRevisionClubGoal,
          { p_club: club.id,
            p_goal_minutes: Number(goal.input.value) || 0 },
          "", RC.goalFailed);
      });
      box.append(form);
    }
    box.append(text("p", "timetable-class", RC.sessionsTitle));
    if ((club.sessions ?? []).length) {
      const sessions = document.createElement("ul");
      club.sessions.forEach((session) => {
        const row = text("li", "", fill(RC.sessionLine, {
          username: session.username ?? "",
          minutes: session.minutes, topic: session.topic ?? "" }));
        if (session.isMe) row.append(button(RC.deleteSession,
          "timetable-delete", () => act(
            RPCS.deleteRevisionClubSession,
            { p_session: session.id }, "", RC.sessionFailed)));
        sessions.append(row);
      });
      box.append(sessions);
    } else {
      box.append(text("p", "timetable-empty", RC.sessionsEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "timetable-form";
      const minutes = field(RC.sessionMinutesLabel,
        `minutes-${club.id}`, drafts,
        { type: "number", min: "1", max: String(RC.sessionMax ?? 1440),
          inputMode: "numeric", required: true,
          placeholder: RC.sessionMinutesPlaceholder ?? "" });
      const topic = field(RC.sessionTopicLabel,
        `topic-${club.id}`, drafts,
        { required: true, maxLength: RC.topicMax ?? 120,
          placeholder: RC.sessionTopicPlaceholder ?? "" });
      const add = text("button", "timetable-add", RC.sessionAdd);
      add.type = "submit";
      form.append(minutes.wrap, topic.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.logRevisionClubSession,
          { p_club: club.id,
            p_minutes: Number(minutes.input.value) || 0,
            p_topic: topic.input.value.trim() },
          "", RC.sessionFailed);
      });
      box.append(form);
    }
    box.append(text("p", "timetable-class", RC.boardTitle));
    if ((club.posts ?? []).length) {
      const posts = document.createElement("ul");
      club.posts.forEach((post) => {
        const row = text("li", "", fill(RC.boardLine, {
          kind: post.kind === "question" ? RC.questionKind : RC.noteKind,
          username: post.username ?? "", body: post.body ?? "" })
          + (post.answered ? ` · ${RC.answered ?? ""}` : ""));
        if (post.kind === "question" && (post.isMe || club.isCreator)) {
          row.append(button(post.answered ? RC.reopen : RC.markAnswered,
            "timetable-delete", () => act(
              RPCS.setRevisionClubPostAnswered,
              { p_post: post.id, p_answered: !post.answered },
              "", RC.postFailed)));
        }
        if (post.isMe) row.append(button(RC.deletePost,
          "timetable-delete", () => act(RPCS.deleteRevisionClubPost,
            { p_post: post.id }, "", RC.postFailed)));
        posts.append(row);
      });
      box.append(posts);
    } else {
      box.append(text("p", "timetable-empty", RC.boardEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "timetable-form";
      const kindWrap = document.createElement("label");
      const kind = document.createElement("select");
      kind.dataset.rcDraft = `kind-${club.id}`;
      [["note", RC.noteKind], ["question", RC.questionKind]]
        .forEach(([value, label]) => {
          const option = text("option", "", label);
          option.value = value;
          kind.append(option);
        });
      if (drafts[`kind-${club.id}`]) kind.value = drafts[`kind-${club.id}`];
      kindWrap.append(kind);
      const body = field(RC.boardTitle, `post-${club.id}`, drafts,
        { required: true, maxLength: RC.noteMax ?? 500,
          placeholder: RC.boardPlaceholder ?? "" });
      const add = text("button", "timetable-add", RC.addPost);
      add.type = "submit";
      form.append(kindWrap, body.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.addRevisionClubPost,
          { p_club: club.id, p_kind: kind.value,
            p_body: body.input.value.trim() }, "", RC.postFailed);
      });
      box.append(form);
      box.append(button(club.isCreator ? RC.close : RC.leave,
        "timetable-delete", async () => {
          if (!confirm(club.isCreator
              ? RC.closeConfirm : RC.leaveConfirm)) return;
          await act(RPCS.leaveRevisionClub, { p_club: club.id },
            (result) => result?.closed ? RC.closedDone : RC.left,
            RC.leaveFailed);
        }));
    }
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-rc-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.rcDraft] = input.value;
    });
    list.replaceChildren();
    const { open, past } = buildRevisionClubSections(clubs);
    if (!open.length && !past.length) {
      list.append(text("p", "timetable-empty", RC.empty));
      return;
    }
    if (open.length) {
      list.append(text("p", "timetable-class", RC.openTitle));
      open.forEach((club) => list.append(renderClub(club, drafts)));
    }
    if (past.length) {
      list.append(text("p", "timetable-class", RC.pastTitle));
      past.forEach((club) => list.append(renderClub(club, drafts)));
    }
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const countView = !counted;
      const { data: result, error } = await supabase.rpc(
        RPCS.myRevisionClubs, { p_count_view: countView });
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      copyEnabled = result?.copyEnabled !== false;
      if (countView) counted = true;
      clubs = Array.isArray(result?.clubs) ? result.clubs : [];
      if (message.textContent === (RC.loading ?? ""))
        message.textContent = "";
      render();
    } catch (error) {
      console.warn("Revision clubs could not load.", error);
      message.textContent = RC.failed ?? "";
    }
  }

  panel.querySelector("[data-rc-create]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.createRevisionClub, {
        p_name: nameInput.value.trim(),
        p_subject: subjectInput.value.trim(),
        p_goal_minutes: Number(goalInput.value) || 0,
      }, RC.created, RC.createFailed);
      if (result) {
        nameInput.value = ""; subjectInput.value = "";
        goalInput.value = "";
      }
    });
  panel.querySelector("[data-rc-join]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.joinRevisionClub,
        { p_code: normaliseCode(codeInput.value) },
        (data) => data?.already ? RC.joinAlready : RC.joined,
        RC.joinFailed);
      if (result) codeInput.value = "";
    });

  // Live for members: RLS limits realtime rows to your clubs.
  const scheduleReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { void load(); }, 400);
  };
  supabase.channel(CHANNELS.revisionClubLive)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "revision_clubs" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "revision_club_members" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "revision_club_sessions" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "revision_club_posts" },
      scheduleReload)
    .subscribe();

  void load();
}
