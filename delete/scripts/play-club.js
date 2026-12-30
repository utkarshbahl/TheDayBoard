// Games group play club: a persistent club joined by
// code, weekly plays goal, members by @username log
// plays, board notes/questions, and a Challenge button
// per member reusing the live challenge form above.
// Members only (RLS + RPCs); live updates arrive for
// members only. Copy central in GAMES.playClub.
// Signed-out / feature off shows nothing.
import { RPCS, GAMES, CHANNELS } from "./config.js";
import { supabase } from "./supabase.js";

const RC = GAMES.playClub ?? {};
const panel = document.querySelector("#gamesPlayClub");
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
  function playClubGoalLine(club) {
    const done = Number(club.weekPlays ?? 0);
    const goal = Number(club.goalPlays ?? 0);
    const pct = goal > 0
      ? Math.min(100, Math.round((done / goal) * 1000) / 10) : 0;
    return fill(goal > 0 && done >= goal
      ? RC.goalMetLine : RC.goalLine, {
        done, goal, pct: pct % 1 ? pct : Math.round(pct),
        left: Math.max(goal - done, 0) });
  }
  function buildPlayClubSections(clubs) {
    return {
      open: (clubs ?? []).filter((club) => club.status === "open"),
      past: (clubs ?? []).filter((club) => club.status !== "open"),
    };
  }

  panel.innerHTML = `
    <p class="play-club-title" data-rc-title></p>
    <p class="play-club-intro" data-rc-hint></p>
    <form class="play-club-form" data-rc-create>
      <label><span data-rc-name-label></span><input name="name" required data-rc-name></label>
      <label><span data-rc-focus-label></span><input name="focus" required data-rc-focus></label>
      <label><span data-rc-goal-label></span><input name="goal" required type="number" min="1" inputmode="numeric" data-rc-goal></label>
      <button type="submit" data-rc-create-btn></button>
    </form>
    <form class="play-club-form" data-rc-join>
      <label><span data-rc-join-label></span><input name="code" required data-rc-code autocomplete="off"></label>
      <button type="submit" data-rc-join-btn></button>
    </form>
    <p class="play-club-status" data-rc-message role="status"></p>
    <div data-rc-list></div>`;
  panel.querySelector("[data-rc-title]").textContent = RC.title ?? "";
  panel.querySelector("[data-rc-hint]").textContent = RC.hint ?? "";
  panel.querySelector("[data-rc-name-label]").textContent = RC.nameLabel ?? "";
  const nameInput = panel.querySelector("[data-rc-name]");
  nameInput.placeholder = RC.namePlaceholder ?? "";
  nameInput.maxLength = RC.nameMax ?? 60;
  panel.querySelector("[data-rc-focus-label]").textContent =
    RC.focusLabel ?? "";
  const focusInput = panel.querySelector("[data-rc-focus]");
  focusInput.placeholder = RC.focusPlaceholder ?? "";
  focusInput.maxLength = RC.focusMax ?? 80;
  panel.querySelector("[data-rc-goal-label]").textContent = RC.goalLabel ?? "";
  const goalInput = panel.querySelector("[data-rc-goal]");
  goalInput.placeholder = RC.goalPlaceholder ?? "";
  goalInput.max = RC.goalMax ?? 1000;
  panel.querySelector("[data-rc-create-btn]").textContent = RC.create ?? "";
  panel.querySelector("[data-rc-join-label]").textContent = RC.joinLabel ?? "";
  const codeInput = panel.querySelector("[data-rc-code]");
  codeInput.placeholder = RC.joinPlaceholder ?? "";
  codeInput.maxLength = (RC.codeLength ?? 6) + 4;
  panel.querySelector("[data-rc-join-btn]").textContent = RC.join ?? "";
  const message = panel.querySelector("[data-rc-message]");
  const list = panel.querySelector("[data-rc-list]");
  message.textContent = RC.loading ?? "";

  // Copy play club (GAMES.playClub.copy): one club as
  // plain text, clipboard only. Pure builder
  // (unit-tested by extraction); counts are recorded
  // server-side from the real club after a membership
  // check, never the text.
  const RC_COPY = RC.copy ?? {};
  function buildPlayClubCopyText(club) {
    const done = Number(club.weekPlays ?? 0);
    const goal = Number(club.goalPlays ?? 0);
    const pct = goal > 0
      ? Math.min(100, Math.round((done / goal) * 1000) / 10) : 0;
    const lines = [fill(RC_COPY.heading,
        { name: club.name ?? "", focus: club.focus ?? "" }),
      fill(goal > 0 && done >= goal
        ? RC_COPY.goalMetLine : RC_COPY.goalLine, {
          done, goal, pct: pct % 1 ? pct : Math.round(pct),
          left: Math.max(goal - done, 0) })];
    if (club.status !== "open") lines.push(RC_COPY.closedLine);
    lines.push("", RC_COPY.membersTitle);
    (club.members ?? []).forEach((member) => lines.push(
      fill(RC_COPY.memberLine, {
        username: member.username ?? "",
        plays: Number(member.weekPlays ?? 0) })));
    if ((club.plays ?? []).length) {
      lines.push("", RC_COPY.playsTitle);
      club.plays.forEach((entry) => lines.push(
        fill(RC_COPY.playsLine, {
          username: entry.username ?? "",
          plays: entry.plays, game: entry.game ?? "" })));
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

  function hideAll() { panel.hidden = true; }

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
    box.append(text("p", "play-club-title",
      fill(RC.clubLine, { name: club.name, focus: club.focus })
      + (isOpen ? "" : ` · ${RC.closed ?? ""}`)));
    box.append(text("p", "play-club-title",
      fill(RC.codeLine, { code: club.code })));
    if (copyEnabled) {
      const copyBtn = button(RC_COPY.label, "",
        async () => {
          try {
            await navigator.clipboard.writeText(
              buildPlayClubCopyText(club));
            copyBtn.textContent = RC_COPY.copiedLabel ?? "";
            void Promise.resolve(supabase.rpc(
              RPCS.recordGamesPlayClubCopy,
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
    box.append(text("p", "play-club-title", RC.membersTitle));
    const members = document.createElement("ul");
    (club.members ?? []).forEach((member) => {
      const tags = [member.isMe ? RC.you : "",
        member.isCreator ? RC.creator : ""].filter(Boolean).join(", ");
      const row = text("li", "", fill(RC.memberLine, {
        username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
        plays: Number(member.weekPlays ?? 0) }));
      if (isOpen && !member.isMe && member.username) {
        const challenge = text("button", "", RC.challengeLabel);
        challenge.type = "button";
        challenge.addEventListener("click", () => {
          const input = document.getElementById(
            RC.challengeUsernameId);
          const panelEl = document.getElementById(
            RC.challengePanelId);
          const btn = document.getElementById(
            RC.challengeButtonId);
          if (input) input.value = `@${member.username}`;
          message.textContent = fill(RC.challengeReady,
            { username: member.username });
          panelEl?.scrollIntoView({ behavior: "smooth" });
          (btn ?? input)?.focus();
        });
        row.append(challenge);
      }
      members.append(row);
    });
    box.append(members);
    box.append(text("p", "play-club-title",
      `${RC.goalTitle ?? ""} · ${playClubGoalLine(club)}`));
    if (isOpen && club.isCreator) {
      const form = document.createElement("form");
      form.className = "play-club-form";
      const goal = field(RC.goalLabel, `goal-${club.id}`, drafts,
        { type: "number", min: "1", max: String(RC.goalMax ?? 1000),
          inputMode: "numeric" });
      if (!goal.input.value) goal.input.value = club.goalPlays ?? "";
      const save = text("button", "", RC.goalSave);
      save.type = "submit";
      form.append(goal.wrap, save);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        await act(RPCS.setGamesPlayClubGoal,
          { p_club: club.id,
            p_goal_plays: Number(goal.input.value) || 0 },
          "", RC.goalFailed);
      });
      box.append(form);
    }
    box.append(text("p", "play-club-title", RC.playsTitle));
    if ((club.plays ?? []).length) {
      const plays = document.createElement("ul");
      club.plays.forEach((entry) => {
        const row = text("li", "", fill(RC.playsLine, {
          username: entry.username ?? "",
          plays: entry.plays, game: entry.game ?? "" }));
        if (entry.isMe) row.append(button(RC.deletePlays,
          "", () => act(
            RPCS.deleteGamesPlayClubPlays,
            { p_entry: entry.id }, "", RC.playsFailed)));
        plays.append(row);
      });
      box.append(plays);
    } else {
      box.append(text("p", "play-club-empty", RC.playsEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "play-club-form";
      const count = field(RC.playsCountLabel,
        `count-${club.id}`, drafts,
        { type: "number", min: "1", max: String(RC.playsMax ?? 100),
          inputMode: "numeric", required: true,
          placeholder: RC.playsCountPlaceholder ?? "" });
      const game = field(RC.playsGameLabel,
        `game-${club.id}`, drafts,
        { required: true, maxLength: RC.gameMax ?? 120,
          placeholder: RC.playsGamePlaceholder ?? "" });
      const add = text("button", "", RC.playsAdd);
      add.type = "submit";
      form.append(count.wrap, game.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.logGamesPlayClubPlays,
          { p_club: club.id,
            p_plays: Number(count.input.value) || 0,
            p_game: game.input.value.trim() },
          "", RC.playsFailed);
      });
      box.append(form);
    }
    box.append(text("p", "play-club-title", RC.boardTitle));
    if ((club.posts ?? []).length) {
      const posts = document.createElement("ul");
      club.posts.forEach((post) => {
        const row = text("li", "", fill(RC.boardLine, {
          kind: post.kind === "question" ? RC.questionKind : RC.noteKind,
          username: post.username ?? "", body: post.body ?? "" })
          + (post.answered ? ` · ${RC.answered ?? ""}` : ""));
        if (post.kind === "question" && (post.isMe || club.isCreator)) {
          row.append(button(post.answered ? RC.reopen : RC.markAnswered,
            "", () => act(
              RPCS.setGamesPlayClubPostAnswered,
              { p_post: post.id, p_answered: !post.answered },
              "", RC.postFailed)));
        }
        if (post.isMe) row.append(button(RC.deletePost,
          "", () => act(RPCS.deleteGamesPlayClubPost,
            { p_post: post.id }, "", RC.postFailed)));
        posts.append(row);
      });
      box.append(posts);
    } else {
      box.append(text("p", "play-club-empty", RC.boardEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "play-club-form";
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
      const add = text("button", "", RC.addPost);
      add.type = "submit";
      form.append(kindWrap, body.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.addGamesPlayClubPost,
          { p_club: club.id, p_kind: kind.value,
            p_body: body.input.value.trim() }, "", RC.postFailed);
      });
      box.append(form);
      box.append(button(club.isCreator ? RC.close : RC.leave,
        "", async () => {
          if (!confirm(club.isCreator
              ? RC.closeConfirm : RC.leaveConfirm)) return;
          await act(RPCS.leaveGamesPlayClub, { p_club: club.id },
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
    const { open, past } = buildPlayClubSections(clubs);
    if (!open.length && !past.length) {
      list.append(text("p", "play-club-empty", RC.empty));
      return;
    }
    if (open.length) {
      list.append(text("p", "play-club-title", RC.openTitle));
      open.forEach((club) => list.append(renderClub(club, drafts)));
    }
    if (past.length) {
      list.append(text("p", "play-club-title", RC.pastTitle));
      past.forEach((club) => list.append(renderClub(club, drafts)));
    }
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const countView = !counted;
      const { data: result, error } = await supabase.rpc(
        RPCS.myGamesPlayClubs, { p_count_view: countView });
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      copyEnabled = result?.copyEnabled !== false;
      panel.hidden = false;
      if (countView) counted = true;
      clubs = Array.isArray(result?.clubs) ? result.clubs : [];
      if (message.textContent === (RC.loading ?? ""))
        message.textContent = "";
      render();
    } catch (error) {
      console.warn("Play clubs could not load.", error);
      message.textContent = RC.failed ?? "";
    }
  }

  panel.querySelector("[data-rc-create]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.createGamesPlayClub, {
        p_name: nameInput.value.trim(),
        p_focus: focusInput.value.trim(),
        p_goal_plays: Number(goalInput.value) || 0,
      }, RC.created, RC.createFailed);
      if (result) {
        nameInput.value = ""; focusInput.value = "";
        goalInput.value = "";
      }
    });
  panel.querySelector("[data-rc-join]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.joinGamesPlayClub,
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
  supabase.channel(CHANNELS.playClubLive)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "games_play_clubs" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "games_play_club_members" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "games_play_club_plays" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "games_play_club_posts" },
      scheduleReload)
    .subscribe();

  void load();
}
