// Academics group study rooms: private rooms joined by code with
// a shared topic checklist. Members only (RLS + RPCs); member
// list as @username; live updates arrive for members only.
// Copy central in ACADEMICS.studyRooms. Signed-out / feature off
// shows nothing (no sign-in prompt, no public counts).
import { RPCS, ACADEMICS, CHANNELS } from "./config.js";
import { supabase } from "./supabase.js";

const SR = ACADEMICS.studyRooms ?? {};
const BOARD = SR.board ?? {};
const BOARD_COPY = BOARD.copy ?? {};
const panel = document.querySelector("#studyRoomsView");
const tab = document.querySelector("#studyRoomsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helper (unit-tested by extraction): join codes are
  // trimmed, upper-cased and stripped of spaces/hyphens.
  function normaliseCode(value) {
    return String(value ?? "").trim().toUpperCase().replace(/[\s-]/g, "");
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-sr-kicker></p><h2></h2></div><p data-sr-hint></p></div>
    <form class="timetable-form" data-sr-create>
      <label><span data-sr-create-label></span><input name="title" required data-sr-title></label>
      <button type="submit" class="timetable-add" data-sr-create-btn></button>
    </form>
    <form class="timetable-form" data-sr-join>
      <label><span data-sr-join-label></span><input name="code" required data-sr-code autocomplete="off"></label>
      <button type="submit" class="timetable-add" data-sr-join-btn></button>
    </form>
    <p class="timetable-status" data-sr-message role="status"></p>
    <div class="timetable-week" data-sr-list></div>`;
  panel.querySelector("[data-sr-kicker]").textContent = SR.kicker ?? "";
  panel.querySelector("h2").textContent = SR.title ?? "";
  panel.querySelector("[data-sr-hint]").textContent = SR.hint ?? "";
  panel.querySelector("[data-sr-create-label]").textContent =
    SR.createTitleLabel ?? "";
  const titleInput = panel.querySelector("[data-sr-title]");
  titleInput.placeholder = SR.createPlaceholder ?? "";
  titleInput.maxLength = SR.titleMaxLength ?? 80;
  panel.querySelector("[data-sr-create-btn]").textContent =
    SR.createLabel ?? "";
  panel.querySelector("[data-sr-join-label]").textContent =
    SR.joinCodeLabel ?? "";
  const codeInput = panel.querySelector("[data-sr-code]");
  codeInput.placeholder = SR.joinPlaceholder ?? "";
  codeInput.maxLength = (SR.codeLength ?? 6) + 4;
  panel.querySelector("[data-sr-join-btn]").textContent = SR.joinLabel ?? "";
  if (tab && SR.tabLabel) tab.textContent = SR.tabLabel;
  const message = panel.querySelector("[data-sr-message]");
  const list = panel.querySelector("[data-sr-list]");
  let rooms = [];
  let boardEnabled = true;
  let boardCopyEnabled = true;
  const boardFilters = new Map();
  let reloadTimer = null;

  // Pure helpers (unit-tested by extraction): subjects on a
  // board, sorted; posts for one subject (all when blank),
  // pinned first, then open before resolved, newest first.
  function boardSubjects(posts) {
    return [...new Set((posts ?? [])
      .map((post) => String(post.subject ?? "").trim())
      .filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }
  // Pure helper (unit-tested by extraction): pinned and
  // open questions with their answers as plain text,
  // pinned first, then open before resolved, newest first.
  function boardCopyText(posts, roomTitle, cfg) {
    const fillText = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
      text ?? "");
    const chosen = filterBoardPosts(posts, "")
      .filter((post) => post.pinned || !post.resolved);
    const lines = [fillText(cfg?.heading, { room: roomTitle ?? "" })];
    for (const post of chosen) {
      lines.push(fillText(cfg?.questionLine, {
        subject: post.subject ?? "", author: post.author ?? "",
        body: post.body ?? "" })
        + (post.pinned ? (cfg?.pinnedSuffix ?? "") : "")
        + (post.resolved ? (cfg?.resolvedSuffix ?? "") : ""));
      for (const answer of post.answers ?? []) {
        lines.push(fillText(cfg?.answerLine, {
          author: answer.author ?? "", body: answer.body ?? "" }));
      }
    }
    return { text: lines.join("\n"), questions: chosen.length,
      answers: chosen.reduce(
        (sum, post) => sum + (post.answers?.length ?? 0), 0) };
  }
  function filterBoardPosts(posts, subject) {
    return (posts ?? [])
      .filter((post) => !subject || post.subject === subject)
      .slice()
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
        || Number(Boolean(a.resolved)) - Number(Boolean(b.resolved))
        || String(b.createdAt ?? "").localeCompare(
          String(a.createdAt ?? "")));
  }

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  async function act(rpc, args, doneLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = SR.failedLabel ?? "";
      return false;
    }
    if (doneLabel) message.textContent = doneLabel;
    await load();
    return true;
  }

  function render() {
    list.replaceChildren();
    if (!rooms.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SR.empty ?? "";
      list.append(empty);
      return;
    }
    rooms.forEach((room) => {
      const box = document.createElement("div");
      const heading = document.createElement("p");
      heading.className = "timetable-class";
      heading.textContent = fill(SR.codeLine,
        { title: room.title, code: room.code });
      box.append(heading);
      const members = document.createElement("p");
      members.className = "timetable-class";
      members.textContent = fill(SR.membersLine, {
        members: (room.members ?? []).join(", "),
      });
      box.append(members);
      const topicsTitle = document.createElement("p");
      topicsTitle.className = "timetable-class";
      topicsTitle.textContent = SR.topicsTitle ?? "";
      box.append(topicsTitle);
      if (!(room.topics ?? []).length) {
        const empty = document.createElement("p");
        empty.className = "timetable-empty";
        empty.textContent = SR.topicsEmpty ?? "";
        box.append(empty);
      }
      (room.topics ?? []).forEach((topic) => {
        const line = document.createElement("p");
        line.className = "timetable-class";
        const text = document.createElement("span");
        text.textContent = fill(
          topic.done ? SR.topicDoneLine : SR.topicLine,
          { title: topic.title });
        line.append(text);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "timetable-delete";
        toggle.textContent = topic.done
          ? (SR.reopenLabel ?? "") : (SR.markDoneLabel ?? "");
        toggle.addEventListener("click", async () => {
          toggle.disabled = true;
          await act(RPCS.toggleStudyRoomTopic,
            { p_topic: topic.id, p_done: !topic.done }, "");
        });
        line.append(toggle);
        box.append(line);
      });
      const form = document.createElement("form");
      form.className = "timetable-form";
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.required = true;
      input.placeholder = SR.topicPlaceholder ?? "";
      input.maxLength = SR.topicMaxLength ?? 120;
      input.setAttribute("aria-label", SR.addTopicLabel ?? "");
      label.append(input);
      const add = document.createElement("button");
      add.type = "submit";
      add.className = "timetable-add";
      add.textContent = SR.addTopicLabel ?? "";
      form.append(label, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        add.disabled = true;
        await act(RPCS.addStudyRoomTopic,
          { p_room: room.id, p_title: title }, "");
      });
      box.append(form);
      if (boardEnabled) {
        const boardTitle = document.createElement("p");
        boardTitle.className = "timetable-class";
        boardTitle.textContent = BOARD.title ?? "";
        box.append(boardTitle);
        const boardHint = document.createElement("p");
        boardHint.className = "timetable-empty";
        boardHint.textContent = BOARD.hint ?? "";
        box.append(boardHint);
        const posts = room.board ?? [];
        if (boardCopyEnabled) {
          const copyBoard = document.createElement("button");
          copyBoard.type = "button";
          copyBoard.className = "timetable-delete";
          copyBoard.textContent = BOARD_COPY.label ?? "";
          copyBoard.addEventListener("click", async () => {
            const { text, questions, answers } =
              boardCopyText(posts, room.title, BOARD_COPY);
            if (!questions) {
              copyBoard.textContent = BOARD_COPY.emptyLabel ?? "";
              setTimeout(() => {
                copyBoard.textContent = BOARD_COPY.label ?? "";
              }, BOARD_COPY.feedbackMs ?? 2500);
              return;
            }
            try {
              await navigator.clipboard.writeText(text);
              copyBoard.textContent = BOARD_COPY.copiedLabel ?? "";
              // Member-checked counts only; text never leaves
              // this device.
              void supabase.rpc(RPCS.recordStudyRoomBoardCopy, {
                p_room: room.id, p_questions: questions,
                p_answers: answers }).catch(() => {});
            } catch {
              copyBoard.textContent = BOARD_COPY.failedLabel ?? "";
            }
            setTimeout(() => {
              copyBoard.textContent = BOARD_COPY.label ?? "";
            }, BOARD_COPY.feedbackMs ?? 2500);
          });
          box.append(copyBoard);
        }
        const subjects = boardSubjects(posts);
        let subject = boardFilters.get(room.id) ?? "";
        if (subject && !subjects.includes(subject)) subject = "";
        if (subjects.length) {
          const filterForm = document.createElement("form");
          filterForm.className = "timetable-form";
          const filterLabel = document.createElement("label");
          const filterText = document.createElement("span");
          filterText.textContent = BOARD.filterLabel ?? "";
          const select = document.createElement("select");
          const all = document.createElement("option");
          all.value = "";
          all.textContent = BOARD.allSubjectsLabel ?? "";
          select.append(all);
          subjects.forEach((name) => {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            select.append(option);
          });
          select.value = subject;
          select.addEventListener("change", () => {
            boardFilters.set(room.id, select.value);
            render();
          });
          filterLabel.append(filterText, select);
          filterForm.append(filterLabel);
          box.append(filterForm);
        }
        const shown = filterBoardPosts(posts, subject);
        if (!shown.length) {
          const empty = document.createElement("p");
          empty.className = "timetable-empty";
          empty.textContent = subject
            ? (BOARD.emptyFiltered ?? "") : (BOARD.empty ?? "");
          box.append(empty);
        }
        shown.forEach((post) => {
          const line = document.createElement("p");
          line.className = "timetable-class";
          const head = document.createElement("span");
          head.textContent = fill(BOARD.questionLine, {
            subject: post.subject, author: post.author })
            + (post.pinned ? ` \u00b7 ${BOARD.pinnedLabel ?? ""}` : "")
            + (post.resolved ? ` \u00b7 ${BOARD.resolvedLabel ?? ""}` : "");
          line.append(head);
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "timetable-delete";
          pin.textContent = post.pinned
            ? (BOARD.unpinLabel ?? "") : (BOARD.pinLabel ?? "");
          pin.addEventListener("click", async () => {
            pin.disabled = true;
            await act(RPCS.toggleStudyRoomBoardPin,
              { p_post: post.id, p_pinned: !post.pinned }, "");
          });
          const resolve = document.createElement("button");
          resolve.type = "button";
          resolve.className = "timetable-delete";
          resolve.textContent = post.resolved
            ? (BOARD.reopenLabel ?? "") : (BOARD.resolveLabel ?? "");
          resolve.addEventListener("click", async () => {
            resolve.disabled = true;
            await act(RPCS.toggleStudyRoomBoardResolved,
              { p_post: post.id, p_resolved: !post.resolved }, "");
          });
          line.append(pin, resolve);
          if (post.isMine || room.isHost) {
            const del = document.createElement("button");
            del.type = "button";
            del.className = "timetable-delete";
            del.textContent = BOARD.deleteLabel ?? "";
            del.addEventListener("click", async () => {
              del.disabled = true;
              await act(RPCS.deleteStudyRoomBoardPost,
                { p_post: post.id }, "");
            });
            line.append(del);
          }
          box.append(line);
          const question = document.createElement("p");
          question.className = "timetable-class";
          question.textContent = post.body ?? "";
          box.append(question);
          (post.answers ?? []).forEach((answer) => {
            const answerLine = document.createElement("p");
            answerLine.className = "timetable-class";
            const answerText = document.createElement("span");
            answerText.textContent = fill(BOARD.answerLine, {
              author: answer.author, body: answer.body });
            answerLine.append(answerText);
            if (answer.isMine || room.isHost) {
              const del = document.createElement("button");
              del.type = "button";
              del.className = "timetable-delete";
              del.textContent = BOARD.deleteLabel ?? "";
              del.addEventListener("click", async () => {
                del.disabled = true;
                await act(RPCS.deleteStudyRoomBoardAnswer,
                  { p_answer: answer.id }, "");
              });
              answerLine.append(del);
            }
            box.append(answerLine);
          });
          const answerForm = document.createElement("form");
          answerForm.className = "timetable-form";
          const answerLabel = document.createElement("label");
          const answerInput = document.createElement("input");
          answerInput.required = true;
          answerInput.placeholder = BOARD.answerPlaceholder ?? "";
          answerInput.maxLength = BOARD.answerMaxLength ?? 500;
          answerInput.setAttribute("aria-label", BOARD.answerLabel ?? "");
          answerLabel.append(answerInput);
          const answerBtn = document.createElement("button");
          answerBtn.type = "submit";
          answerBtn.className = "timetable-add";
          answerBtn.textContent = BOARD.answerLabel ?? "";
          answerForm.append(answerLabel, answerBtn);
          answerForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            const body = answerInput.value.trim();
            if (!body) return;
            answerBtn.disabled = true;
            await act(RPCS.answerStudyRoomBoard,
              { p_post: post.id, p_body: body }, BOARD.answeredLabel);
          });
          box.append(answerForm);
        });
        const postForm = document.createElement("form");
        postForm.className = "timetable-form";
        const subjectLabel = document.createElement("label");
        const subjectText = document.createElement("span");
        subjectText.textContent = BOARD.subjectLabel ?? "";
        const subjectInput = document.createElement("input");
        subjectInput.required = true;
        subjectInput.placeholder = BOARD.subjectPlaceholder ?? "";
        subjectInput.maxLength = BOARD.subjectMaxLength ?? 80;
        subjectLabel.append(subjectText, subjectInput);
        const questionLabel = document.createElement("label");
        const questionText = document.createElement("span");
        questionText.textContent = BOARD.questionLabel ?? "";
        const questionInput = document.createElement("input");
        questionInput.required = true;
        questionInput.placeholder = BOARD.questionPlaceholder ?? "";
        questionInput.maxLength = BOARD.questionMaxLength ?? 500;
        questionLabel.append(questionText, questionInput);
        const postBtn = document.createElement("button");
        postBtn.type = "submit";
        postBtn.className = "timetable-add";
        postBtn.textContent = BOARD.postLabel ?? "";
        postForm.append(subjectLabel, questionLabel, postBtn);
        postForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          const subjectValue = subjectInput.value.trim();
          const body = questionInput.value.trim();
          if (!subjectValue || !body) return;
          postBtn.disabled = true;
          await act(RPCS.postStudyRoomBoard, {
            p_room: room.id, p_subject: subjectValue, p_body: body },
            BOARD.postedLabel);
        });
        box.append(postForm);
      }
      const leave = document.createElement("button");
      leave.type = "button";
      leave.className = "timetable-delete";
      leave.textContent = room.isHost
        ? (SR.endLabel ?? "") : (SR.leaveLabel ?? "");
      leave.addEventListener("click", async () => {
        leave.disabled = true;
        await act(room.isHost ? RPCS.endStudyRoom : RPCS.leaveStudyRoom,
          { p_room: room.id },
          room.isHost ? SR.endedLabel : SR.leftLabel);
      });
      box.append(leave);
      list.append(box);
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(RPCS.myStudyRooms);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      boardEnabled = result?.boardEnabled !== false;
      boardCopyEnabled = result?.boardCopyEnabled !== false;
      rooms = Array.isArray(result?.rooms) ? result.rooms : [];
      render();
    } catch (error) {
      console.warn("Study rooms could not load.", error);
      message.textContent = SR.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-sr-create]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;
      if (await act(RPCS.createStudyRoom, { p_title: title },
        SR.createdLabel)) titleInput.value = "";
    });
  panel.querySelector("[data-sr-join]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const code = normaliseCode(codeInput.value);
      if (!code) return;
      if (await act(RPCS.joinStudyRoom, { p_code: code },
        SR.joinedLabel)) codeInput.value = "";
    });

  // Live for members: RLS limits realtime rows to rooms you are in.
  const scheduleReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { void load(); }, 400);
  };
  supabase.channel(CHANNELS.studyRoomsLive)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "study_room_topics" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "study_room_members" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "study_rooms" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public",
        table: "study_room_board_posts" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public",
        table: "study_room_board_answers" },
      scheduleReload)
    .subscribe();

  void load();
}
