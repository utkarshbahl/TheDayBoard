import { GAMES, STORAGE_KEYS, TABLES } from "./config.js";
import { TYPING_SENTENCES } from "./games-sentences.js";
import { ensureUsername } from "./username-gate.js?v=20261221-central310";
import { identityLabel } from "./profile-utils.js?v=20261221-central310";

const $ = (id) => document.getElementById(id);
let supabaseClientPromise = null;
function getSupabaseClient() {
  supabaseClientPromise ??= Promise.race([
    import("./supabase.js").then((module) => module.supabase),
    new Promise((_, reject) => setTimeout(
      () => reject(new Error("profile lookup timed out")), GAMES.profileLookupTimeoutMs)),
  ]).catch(() => { supabaseClientPromise = null; return null; });
  return supabaseClientPromise;
}
let usernameReady = false;
let presenceLabel = "Player"; // @username, set once the profile is ensured
async function recordGameEvent(event) {
  if (!usernameReady) return;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    await supabase.from(TABLES.gameEvents).insert({ user_id: session.user.id, ...event });
  } catch {
    // Stats are best-effort; never break a game over recording.
  }
}
const readBest = (key) => {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : null;
};

/* Tabs */
const tabs = [...document.querySelectorAll("[data-game-tab]")];
const panels = [...document.querySelectorAll("[data-game-panel]")];
let currentGame = "typing";
async function heartbeatPresence() {
  if (!usernameReady) return;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    await supabase.from(TABLES.gamePresence).upsert({
      user_id: session.user.id, display_name: presenceLabel, game: currentGame,
      last_seen_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
  } catch { /* presence is best-effort */ }
}
void (async () => {
  const supabase = await getSupabaseClient();
  const { data: { session } } = supabase
    ? await supabase.auth.getSession() : { data: { session: null } };
  if (!supabase || !session?.user) { usernameReady = true; return; }
  const ensuredProfile = await ensureUsername({ supabase, user: session.user });
  usernameReady = Boolean(ensuredProfile);
  presenceLabel = identityLabel(ensuredProfile, "Player");
  if (usernameReady) void heartbeatPresence();
})();
setInterval(() => { if (!document.hidden) void heartbeatPresence(); },
  GAMES.presenceHeartbeatMs);

function selectGame(name) {
  currentGame = name;
  void heartbeatPresence();
  tabs.forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.gameTab === name)));
  panels.forEach((panel) => { panel.hidden = panel.dataset.gamePanel !== name; });
  if (name !== "reaction") cancelReactionWait();
  if (name !== "stop") cancelStopTimer();
  if (name === "typing" && !typing.finished) focusTyping();
}
tabs.forEach((tab) => tab.addEventListener("click", () => selectGame(tab.dataset.gameTab)));

/* ---------- Typing speed ---------- */
const typing = {
  passage: "", initialPassage: "", lastSentence: "", startedAt: null,
  timer: null, finished: false, best: readBest(STORAGE_KEYS.gamesTypingBest),
};
function nextTypingSentence() {
  const bank = TYPING_SENTENCES;
  let sentence = bank[Math.floor(Math.random() * bank.length)];
  while (bank.length > 1 && sentence === typing.lastSentence) {
    sentence = bank[Math.floor(Math.random() * bank.length)];
  }
  typing.lastSentence = sentence;
  return sentence;
}
function buildTypingPassage(sentenceCount) {
  return Array.from({ length: sentenceCount }, () => nextTypingSentence()).join(" ");
}
function ensureTypingLookahead(typedLength) {
  // Append well before the end is reached: the text is effectively
  // unlimited and can never finish before the timer, at any speed.
  while (typing.passage.length - typedLength < GAMES.typingLookaheadChars) {
    typing.passage += ` ${buildTypingPassage(GAMES.typingAppendSentences)}`;
  }
}
function scrollTypingWindow() {
  const passage = $("typingPassage");
  const ghost = $("typingGhost");
  const current = passage.querySelector(".is-current");
  if (!current) { passage.style.transform = ""; ghost.style.transform = ""; return; }
  const lineHeight = Number.parseFloat(getComputedStyle(passage).lineHeight) || current.offsetHeight;
  // Snap to whole lines only: a partial line is never shown. offsetTop can
  // sit a few px inside the line box, so round to the nearest line first,
  // then keep one completed line visible above the caret line.
  const caretLine = Math.round(current.offsetTop / lineHeight);
  const offset = Math.max(0, (caretLine - 1) * lineHeight);
  const transform = offset ? `translateY(${-offset}px)` : "";
  passage.style.transform = transform;
  ghost.style.transform = transform;
}
function renderPassage(typed = "") {
  $("typingGhost").textContent = typing.passage;
  $("typingPassage").replaceChildren(...[...typing.passage].map((char, index) => {
    const span = document.createElement("span");
    span.textContent = char;
    if (index < typed.length) {
      span.className = typed[index] === char ? "is-correct" : "is-wrong";
      if (char === " ") span.classList.add("is-space");
    } else if (index === typed.length) span.className = "is-current";
    return span;
  }));
  scrollTypingWindow();
}
function focusTyping() {
  const input = $("typingInput");
  input.focus({ preventScroll: true });
  const end = input.value.length;
  input.setSelectionRange(end, end);
}
function typingStats() {
  const typed = $("typingInput").value;
  const correct = [...typed].filter((char, index) => char === typing.passage[index]).length;
  const elapsedMinutes = typing.startedAt ? (performance.now() - typing.startedAt) / 60000 : 0;
  const wpm = elapsedMinutes > 0 ? Math.round((correct / 5) / elapsedMinutes) : 0;
  const accuracy = typed.length ? Math.round((correct / typed.length) * 100) : 100;
  return { correct, wpm, accuracy };
}
function updateTyping(render = true) {
  const { wpm, accuracy } = typingStats();
  $("typingWpm").textContent = String(wpm);
  $("typingAccuracy").textContent = `${accuracy}%`;
  $("typingBest").textContent = typing.best ? String(typing.best) : "—";
  if (render) renderPassage($("typingInput").value);
}
function finishTyping() {
  if (typing.finished) return;
  typing.finished = true;
  clearInterval(typing.timer);
  $("typingInput").disabled = true;
  $("typingStage").classList.add("is-finished");
  const { wpm, accuracy } = typingStats();
  if (wpm > (typing.best ?? 0)) {
    typing.best = wpm;
    localStorage.setItem(STORAGE_KEYS.gamesTypingBest, String(wpm));
  }
  updateTyping();
  void recordGameEvent({
    game: "typing", score: wpm, accuracy,
    duration_seconds: Number($("typingDuration").value),
  });
  $("typingStatus").textContent = `Done — ${wpm} WPM at ${accuracy}% accuracy. Restart to go again.`;
}
function resetTyping(newPassage = false) {
  clearInterval(typing.timer);
  if (newPassage || !typing.initialPassage) {
    typing.lastSentence = "";
    typing.initialPassage = buildTypingPassage(GAMES.typingInitialSentences);
  }
  typing.passage = typing.initialPassage;
  ensureTypingLookahead(0);
  typing.startedAt = null;
  typing.finished = false;
  $("typingInput").value = "";
  $("typingInput").disabled = false;
  $("typingStage").classList.remove("is-finished");
  $("typingTime").textContent = $("typingDuration").value;
  $("typingStatus").textContent = "Tap the passage and start typing. The text keeps coming until time runs out.";
  updateTyping();
}
$("typingInput").addEventListener("input", () => {
  if (typing.finished) return;
  const input = $("typingInput");
  ensureTypingLookahead(input.value.length);
  if (!typing.startedAt && input.value.length) {
    typing.startedAt = performance.now();
    $("typingStatus").textContent = "Keep going — green is right, red is wrong.";
    const duration = Number($("typingDuration").value);
    typing.timer = setInterval(() => {
      const left = Math.max(0, duration - Math.floor((performance.now() - typing.startedAt) / 1000));
      $("typingTime").textContent = String(left);
      updateTyping(false);
      if (left <= 0) finishTyping();
    }, GAMES.typingTickMs);
  }
  updateTyping();
});
/* The input is invisible and covers the passage, so tapping the text
   focuses it (mobile keyboard) while typing colours the passage itself. */
$("typingInput").addEventListener("paste", (event) => event.preventDefault());
$("typingInput").addEventListener("drop", (event) => event.preventDefault());
$("typingInput").addEventListener("click", focusTyping);
$("typingInput").addEventListener("keyup", () => {
  const input = $("typingInput");
  if (input.selectionStart !== input.value.length) focusTyping();
});
window.addEventListener("resize", scrollTypingWindow);
$("typingRestart").addEventListener("click", () => { resetTyping(false); focusTyping(); });
$("typingNew").addEventListener("click", () => { resetTyping(true); focusTyping(); });
$("typingDuration").addEventListener("change", () => { resetTyping(false); focusTyping(); });
resetTyping(true);
if (window.matchMedia("(pointer: fine)").matches) focusTyping();

/* ---------- Reaction time ---------- */
const reaction = { state: "idle", timeout: null, readyAt: 0, results: [] };
function renderReaction() {
  const results = reaction.results;
  $("reactionLast").textContent = results.length ? String(results[results.length - 1]) : "—";
  $("reactionBest").textContent = results.length ? String(Math.min(...results)) : "—";
  $("reactionAverage").textContent = results.length
    ? String(Math.round(results.reduce((sum, value) => sum + value, 0) / results.length)) : "—";
  $("reactionAttempts").textContent = String(results.length);
}
function setReactionPad(state, title, text, status) {
  reaction.state = state;
  $("reactionPad").dataset.state = state;
  $("reactionPadTitle").textContent = title;
  $("reactionPadText").textContent = text;
  if (status) $("reactionStatus").textContent = status;
}
function cancelReactionWait() {
  clearTimeout(reaction.timeout);
  if (reaction.state === "waiting") setReactionPad("idle", "Tap to start", "Then wait for green…");
}
$("reactionPad").addEventListener("click", () => {
  if (reaction.state === "waiting") {
    clearTimeout(reaction.timeout);
    setReactionPad("foul", "Too soon!", "Tap to try again.", "Foul — you tapped before green.");
    return;
  }
  if (reaction.state === "ready") {
    const ms = Math.round(performance.now() - reaction.readyAt);
    reaction.results.push(ms);
    void recordGameEvent({ game: "reaction", score: ms });
    renderReaction();
    setReactionPad("result", `${ms} ms`, "Tap to go again.", `Reaction time ${ms} ms.`);
    return;
  }
  setReactionPad("waiting", "Wait for green…", "Do not tap yet.", "Waiting…");
  const delay = GAMES.reactionMinDelayMs
    + Math.random() * (GAMES.reactionMaxDelayMs - GAMES.reactionMinDelayMs);
  reaction.timeout = setTimeout(() => {
    reaction.readyAt = performance.now();
    setReactionPad("ready", "Tap!", "Now!", "Green — tap!");
  }, delay);
});
$("reactionReset").addEventListener("click", () => {
  cancelReactionWait();
  reaction.results = [];
  renderReaction();
  setReactionPad("idle", "Tap to start", "Then wait for green…", "Scores reset.");
});
renderReaction();

/* ---------- Perfect Stop (pass-and-play) ---------- */
const stop = {
  players: [], target: 10, rounds: 3, round: 1, turn: 0,
  phase: "setup", startedAt: 0, raf: null, roundResults: [],
  defaultPlayerName: "Player 1",
};
function renderStopNames() {
  const count = Number($("stopPlayerCount").value);
  const existing = [...$("stopNames").querySelectorAll("input")].map((input) => input.value);
  $("stopNames").replaceChildren(...Array.from({ length: count }, (_, index) => {
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = GAMES.playerNameMax;
    input.value = existing[index] || (index === 0 ? stop.defaultPlayerName : `Player ${index + 1}`);
    input.setAttribute("aria-label", `Player ${index + 1} name`);
    return input;
  }));
}
async function loadDefaultPlayerName() {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { data: profile } = await supabase
      .from(TABLES.userProfiles)
      .select("username")
      .eq("id", session.user.id)
      .maybeSingle();
    // Default player label is the @username, not the display name.
    let name = identityLabel(profile, "");
    name = String(name).trim().slice(0, GAMES.playerNameMax);
    if (!name) return;
    const first = $("stopNames").querySelector("input");
    // Only replace the untouched default; never overwrite a name they typed.
    if (first && (first.value === stop.defaultPlayerName || first.value === "Player 1")) {
      first.value = name;
    }
    stop.defaultPlayerName = name;
  } catch {
    // Signed out / offline: keep "Player 1".
  }
}
$("stopPlayerCount").addEventListener("change", renderStopNames);
renderStopNames();
void loadDefaultPlayerName();

function renderStopBoard() {
  const wrap = $("stopBoardWrap");
  wrap.hidden = !stop.players.length;
  const ranked = [...stop.players].sort((a, b) => b.points - a.points || a.totalDiff - b.totalDiff);
  $("stopBoard").replaceChildren(...ranked.map((player, index) => {
    const row = document.createElement("div");
    row.className = "stop-row";
    const name = document.createElement("strong");
    name.textContent = `${index + 1}. ${player.name}`;
    const score = document.createElement("span");
    score.textContent = `${player.points} pts · total off by ${player.totalDiff.toFixed(2)}s`;
    row.append(name, score);
    return row;
  }));
}
function currentPlayer() { return stop.players[stop.turn]; }
function randomStopTarget() {
  const min = Math.round(GAMES.stopTargetMinSeconds * 100);
  const max = Math.round(GAMES.stopTargetMaxSeconds * 100);
  return (min + Math.floor(Math.random() * (max - min + 1))) / 100;
}
function setStopDisplayState(phase, hint, label) {
  const display = $("stopDisplay");
  display.dataset.phase = phase;
  display.setAttribute("aria-label", label);
  $("stopDisplayHint").textContent = hint;
}
function showStopTurn() {
  stop.phase = "ready";
  $("stopTurn").textContent = `Round ${stop.round} of ${stop.rounds} — ${currentPlayer().name}, your turn. Stop at ${stop.target.toFixed(2)}s.`;
  $("stopDisplayValue").textContent = "?.??";
  $("stopStatus").textContent = "Tap anywhere on the timer to start, count in your head, then tap anywhere again to stop. The timer is fully blind — you never see it running.";
  $("stopAction").textContent = "Start timer";
  setStopDisplayState("ready", "Tap anywhere to start", "Start timer");
  renderStopBoard();
}
function cancelStopTimer() {
  cancelAnimationFrame(stop.raf);
  if (stop.phase === "running") showStopTurn();
}
$("stopStartGame").addEventListener("click", () => {
  const names = [...$("stopNames").querySelectorAll("input")]
    .map((input, index) => input.value.trim() || `Player ${index + 1}`);
  stop.players = names.map((name) => ({ name, points: 0, totalDiff: 0 }));
  stop.target = randomStopTarget();
  stop.rounds = Number($("stopRounds").value);
  stop.round = 1;
  stop.turn = 0;
  stop.roundResults = [];
  $("stopSetup").hidden = true;
  $("stopPlay").hidden = false;
  showStopTurn();
});
$("stopQuit").addEventListener("click", () => {
  cancelAnimationFrame(stop.raf);
  stop.phase = "setup";
  stop.players = [];
  $("stopPlay").hidden = true;
  $("stopSetup").hidden = false;
  renderStopBoard();
});
function handleStopAction() {
  if (stop.phase === "again") {
    stop.players.forEach((player) => { player.points = 0; player.totalDiff = 0; });
    stop.round = 1; stop.turn = 0; stop.roundResults = []; stop.target = randomStopTarget();
    showStopTurn();
    return;
  }
  if (stop.phase === "result") {
    stop.turn += 1;
    if (stop.turn >= stop.players.length) {
      const best = Math.min(...stop.roundResults.map((result) => result.diff));
      stop.roundResults.filter((result) => result.diff === best)
        .forEach((result) => { result.player.points += 1; });
      stop.roundResults = []; stop.turn = 0; stop.round += 1; stop.target = randomStopTarget();
      if (stop.round > stop.rounds) {
        const ranked = [...stop.players].sort((a, b) => b.points - a.points || a.totalDiff - b.totalDiff);
        void recordGameEvent({
          game: "stop", score: stop.players[0].points,
          won: ranked[0] === stop.players[0], players: stop.players.length,
        });
        $("stopTurn").textContent = `Game over \u2014 ${ranked[0].name} wins!`;
        $("stopDisplayValue").textContent = "\u{1F3C6}";
        $("stopStatus").textContent = "Closest each round earned a point. Play again or quit to change players.";
        $("stopAction").textContent = "Play again";
        stop.phase = "again";
        setStopDisplayState("again", "Tap anywhere to play again", "Play again");
        renderStopBoard();
        return;
      }
    }
    showStopTurn();
    return;
  }
  if (stop.phase === "ready") {
    stop.phase = "running";
    stop.startedAt = performance.now();
    $("stopAction").textContent = "Stop!";
    $("stopStatus").textContent = "Timer running\u2026 tap anywhere to stop.";
    $("stopDisplayValue").textContent = "?.??";
    setStopDisplayState("running", "Tap anywhere to stop", "Stop timer");
    return;
  }
  if (stop.phase !== "running") return;
  cancelAnimationFrame(stop.raf);
  const elapsed = (performance.now() - stop.startedAt) / 1000;
  const diff = Math.abs(elapsed - stop.target);
  const player = currentPlayer();
  player.totalDiff += diff;
  stop.roundResults.push({ player, elapsed, diff });
  $("stopDisplayValue").textContent = elapsed.toFixed(2);
  stop.phase = "result";
  $("stopAction").textContent = "Next";
  setStopDisplayState("result", "Tap anywhere for next", "Next player");
  $("stopStatus").textContent = `${player.name} stopped at ${elapsed.toFixed(2)}s \u2014 ${diff.toFixed(2)}s ${elapsed < stop.target ? "early" : elapsed > stop.target ? "late" : "exactly on target"}. Pass the phone.`;
  renderStopBoard();
}
$("stopAction").addEventListener("click", handleStopAction);
$("stopDisplay").addEventListener("click", handleStopAction);
$("stopPlay").addEventListener("click", (event) => {
  // Tapping anywhere on the timer card starts/stops; real controls keep their own action.
  if (event.target.closest("button, input, select, a")) return;
  handleStopAction();
});

/* ---------- Press Space to start / play ---------- */
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  const active = tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.dataset.gameTab;
  const target = event.target;
  const inField = target.closest?.("select, textarea, input:not(#typingInput)");
  if (active === "typing") {
    // Space starts (focuses) or restarts; once typing, Space types normally.
    if (typing.finished) {
      event.preventDefault();
      resetTyping(false);
      focusTyping();
    } else if (!typing.startedAt || document.activeElement !== $("typingInput")) {
      event.preventDefault();
      focusTyping();
    }
    return;
  }
  if (inField) return; // let Space type in name fields / selects
  if (active === "reaction") {
    event.preventDefault();
    document.activeElement?.blur?.();
    $("reactionPad").click();
  } else if (active === "stop") {
    event.preventDefault();
    document.activeElement?.blur?.();
    if (stop.phase === "setup") $("stopStartGame").click();
    else $("stopAction").click();
  }
});
