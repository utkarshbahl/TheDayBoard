import { GAMES, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES } from "./config.js";
import { TYPING_SENTENCES } from "./games-sentences.js";
import { ensureUsername } from "./username-gate.js?v=20261221-mapillary313";
import { identityLabel } from "./profile-utils.js?v=20261221-mapillary313";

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

/* Hub: pick a game first, then play it. */
const panels = [...document.querySelectorAll("[data-game-panel]")];
let currentGame = "hub";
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
  $("gamesHub").hidden = name !== "hub";
  $("gamesBack").hidden = name === "hub";
  panels.forEach((panel) => { panel.hidden = panel.dataset.gamePanel !== name; });
  if (name !== "reaction") cancelReactionWait();
  if (name !== "stop") cancelStopTimer();
  if (name === "typing" && !typing.finished) focusTyping();
  if (name === "geo") { renderGeoMap(); if (!geo.actual && !geo.loading) void geoLoadRound(); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll("[data-open-game]").forEach((card) =>
  card.addEventListener("click", () => selectGame(card.dataset.openGame)));
$("gamesBackBtn").addEventListener("click", () => selectGame("hub"));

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
  const active = currentGame;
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

/* ---------- Doodle Duel (draw & guess, pass-and-play) ---------- */
const scribble = { round: 0, score: 0, streak: 0, word: "", phase: "idle", timer: null, left: 0, strokes: [], drawing: null, used: new Set() };
function scribbleStats() {
  $("scribbleRound").textContent = `${Math.min(scribble.round, GAMES.scribbleRounds)}/${GAMES.scribbleRounds}`;
  $("scribbleScore").textContent = String(scribble.score);
  $("scribbleStreak").textContent = String(scribble.streak);
  $("scribbleTime").textContent = scribble.phase === "idle" ? "—" : String(Math.max(0, scribble.left));
}
function scribbleTick(done) {
  clearInterval(scribble.timer);
  scribble.timer = setInterval(() => {
    scribble.left -= 1; scribbleStats();
    if (scribble.left <= 0) { clearInterval(scribble.timer); done(); }
  }, 1000);
}
function drawStrokes(canvas) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--brand-ink").trim() || "#111316";
  for (const stroke of scribble.strokes) {
    ctx.beginPath();
    stroke.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
}
function scribbleWord() {
  let word;
  do { word = GAMES.scribbleWords[Math.floor(Math.random() * GAMES.scribbleWords.length)]; }
  while (scribble.used.has(word) && scribble.used.size < GAMES.scribbleWords.length);
  scribble.used.add(word); return word;
}
function scribbleRoundStart() {
  scribble.round += 1; scribble.word = scribbleWord(); scribble.strokes = [];
  scribble.phase = "draw"; scribble.left = GAMES.scribbleDrawSeconds;
  $("scribbleStart").hidden = true; $("scribbleGuess").hidden = true; $("scribbleDraw").hidden = false;
  $("scribbleWord").textContent = scribble.word;
  drawStrokes($("scribbleCanvas")); scribbleStats();
  $("scribbleStatus").textContent = "Drawer: draw it, no letters or numbers!";
  scribbleTick(scribblePass);
}
function scribblePass() {
  if (scribble.phase !== "draw") return;
  scribble.phase = "guess"; scribble.left = GAMES.scribbleGuessSeconds;
  $("scribbleDraw").hidden = true; $("scribbleGuess").hidden = false;
  $("scribbleHint").textContent = `(${scribble.word.replace(/[a-z]/gi, "_ ")})`;
  $("scribbleInput").value = ""; drawStrokes($("scribbleCanvasView")); scribbleStats();
  $("scribbleStatus").textContent = "Guesser: what did they draw?";
  $("scribbleInput").focus({ preventScroll: true });
  scribbleTick(() => scribbleEnd(false, "Time up!"));
}
function scribbleEnd(correct, message) {
  clearInterval(scribble.timer); scribble.phase = "idle";
  if (correct) {
    const points = 100 + scribble.left * 10;
    scribble.score += points; scribble.streak += 1;
    $("scribbleStatus").textContent = `🎉 Correct — it was “${scribble.word}”! +${points} points.`;
  } else {
    scribble.streak = 0;
    $("scribbleStatus").textContent = `${message} It was “${scribble.word}”.`;
  }
  $("scribbleGuess").hidden = true; $("scribbleDraw").hidden = true; $("scribbleStart").hidden = false;
  scribbleStats();
  if (scribble.round >= GAMES.scribbleRounds) {
    void recordGameEvent({ game: "scribble", score: scribble.score, players: 2 });
    $("scribbleStatus").textContent += ` Game over — ${scribble.score} points!`;
    $("scribbleBegin").textContent = "Play again";
    scribble.round = 0; scribble.score = 0; scribble.used.clear();
  } else $("scribbleBegin").textContent = "Next round — drawer only!";
}
$("scribbleBegin").addEventListener("click", scribbleRoundStart);
$("scribbleDone").addEventListener("click", scribblePass);
$("scribbleSkip").addEventListener("click", () => { scribble.word = scribbleWord(); scribble.strokes = []; $("scribbleWord").textContent = scribble.word; drawStrokes($("scribbleCanvas")); });
$("scribbleClear").addEventListener("click", () => { scribble.strokes = []; drawStrokes($("scribbleCanvas")); });
$("scribbleUndo").addEventListener("click", () => { scribble.strokes.pop(); drawStrokes($("scribbleCanvas")); });
$("scribbleGiveUp").addEventListener("click", () => scribbleEnd(false, "Given up!"));
$("scribbleForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const guess = $("scribbleInput").value.trim().toLowerCase();
  if (!guess) return;
  if (guess === scribble.word.toLowerCase()) scribbleEnd(true);
  else { $("scribbleStatus").textContent = `Not “${guess}” — keep guessing!`; $("scribbleInput").select(); }
});
(() => {
  const canvas = $("scribbleCanvas");
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); scribble.drawing = [pos(e)]; scribble.strokes.push(scribble.drawing); drawStrokes(canvas); });
  canvas.addEventListener("pointermove", (e) => { if (!scribble.drawing) return; scribble.drawing.push(pos(e)); drawStrokes(canvas); });
  const end = () => { scribble.drawing = null; };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
})();
scribbleStats();

/* ---------- Pinpoint (street photo, guess on the map) ---------- */
const geo = { round: 0, score: 0, actual: null, guess: null, zoom: 2, center: [20, 10], loading: false, done: false, best: readBest(STORAGE_KEYS.gamesGeoBest) };
function geoStats() {
  $("geoRound").textContent = geo.round ? `${Math.min(geo.round, GAMES.geoRounds)}/${GAMES.geoRounds}` : "—";
  $("geoScore").textContent = String(geo.score);
  $("geoBest").textContent = geo.best ? String(geo.best) : "—";
}
function lonLatToWorld([lat, lon], zoom) {
  const scale = 256 * 2 ** zoom;
  const x = (lon + 180) / 360 * scale;
  const sin = Math.sin(lat * Math.PI / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return [x, y];
}
function worldToLonLat([x, y], zoom) {
  const scale = 256 * 2 ** zoom;
  const lon = x / scale * 360 - 180;
  const n = Math.PI - 2 * Math.PI * y / scale;
  const lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lat, lon];
}
let geoRenderQueued=false;
function renderGeoMap(){if(geoRenderQueued)return;geoRenderQueued=true;requestAnimationFrame(()=>{geoRenderQueued=false;renderGeoMapNow();});}
function renderGeoMapNow() {
  const map = $("geoMap"); if (!map || map.clientWidth === 0) return;
  const [cx, cy] = lonLatToWorld(geo.center, geo.zoom);
  const left = cx - map.clientWidth / 2, top = cy - map.clientHeight / 2;
  const tiles = [];
  const maxTile = 2 ** geo.zoom;
  for (let tx = Math.floor(left / 256); tx * 256 < left + map.clientWidth; tx += 1) {
    for (let ty = Math.floor(top / 256); ty * 256 < top + map.clientHeight; ty += 1) {
      if (ty < 0 || ty >= maxTile) continue;
      const wrapped = ((tx % maxTile) + maxTile) % maxTile;
      tiles.push(`<img alt="" draggable="false" decoding="async" src="${GAMES.osmTileUrl.replace("{z}", geo.zoom).replace("{x}", wrapped).replace("{y}", ty)}" style="left:${tx * 256 - left}px;top:${ty * 256 - top}px">`);
    }
  }
  $("geoTiles").innerHTML = tiles.join("");
  const place = (el, point) => {
    if (!point) { el.hidden = true; return; }
    const [x, y] = lonLatToWorld(point, geo.zoom);
    el.hidden = false; el.style.left = `${x - left}px`; el.style.top = `${y - top}px`;
  };
  place($("geoPin"), geo.guess);
  place($("geoPinActual"), geo.done ? geo.actual : null);
}
function haversineKm([lat1, lon1], [lat2, lon2]) {
  const rad = (d) => d * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
let geoViewer=null, geoViewerReady=null, geoToken=null;
async function loadMapillaryToken(){
  if(geoToken!==null)return geoToken;
  try{const s=await getSupabaseClient();const{data}=await s.from(TABLES.siteSettings).select("value").eq("key",SITE_SETTING_KEYS.mapillaryToken).maybeSingle();geoToken=(data?.value||"").trim();}catch{geoToken="";}
  return geoToken;
}
function loadMapillaryViewer(token){
  geoViewerReady??=new Promise((resolve,reject)=>{
    const css=document.createElement("link");css.rel="stylesheet";css.href=GAMES.mapillaryViewerCss;document.head.append(css);
    const js=document.createElement("script");js.src=GAMES.mapillaryViewerJs;
    js.onload=()=>{try{geoViewer=new window.mapillary.Viewer({accessToken:token,container:"geoViewer",component:{cover:false}});resolve(geoViewer);}catch(e){reject(e);}};
    js.onerror=reject;document.head.append(js);
  });
  return geoViewerReady;
}
async function geoLoadRound() {
  if (geo.loading) return;
  geo.loading = true; geo.guess = null; geo.done = false; geo.actual = null;
  $("geoLoading").hidden = false;
  $("geoLoading").textContent = "Finding a street somewhere on Earth…";
  $("geoGuess").disabled = true; $("geoGuess").textContent = "Drop a pin first";
  renderGeoMap();
  const token=await loadMapillaryToken();
  if(!token){geo.loading=false;$("geoLoading").textContent="Pinpoint needs a free Mapillary client token — Admin → Games Stats → paste it once, then it works for everyone.";$("geoStatus").textContent="Waiting for the Mapillary token in Admin.";return;}
  for (let attempt = 0; attempt < 8 && !geo.actual; attempt += 1) {
    try {
      const [lat, lon] = GAMES.geoPlaces[Math.floor(Math.random() * GAMES.geoPlaces.length)];
      const d = GAMES.geoSearchDeg;
      const url = `${GAMES.mapillaryApi}?bbox=${lon-d},${lat-d},${lon+d},${lat+d}&fields=id,geometry,is_pano&limit=${GAMES.geoSearchLimit}`;
      const response = await fetch(url,{headers:{Authorization:`OAuth ${token}`}});
      if (!response.ok) continue;
      const data = await response.json();
      const rows=(data.data||[]).filter(r=>r.id&&r.geometry?.coordinates);
      if (!rows.length) continue;
      const panos=rows.filter(r=>r.is_pano); const pool=panos.length?panos:rows;
      const row=pool[Math.floor(Math.random()*pool.length)];
      const viewer=await loadMapillaryViewer(token);
      await viewer.moveTo(row.id);
      const [flon,flat]=row.geometry.coordinates;
      geo.actual=[flat,flon]; $("geoLoading").hidden=true;
    } catch { /* try another city */ }
  }
  geo.loading = false;
  if (!geo.actual) { $("geoLoading").hidden=false; $("geoLoading").textContent = "Could not load street view — check connection/token and tap New game."; return; }
  geo.round += 1; geoStats();
  $("geoStatus").textContent = "Where is this? Move around in street view, then drag the map and drop your pin.";
}
$("geoGuess").addEventListener("click", () => {
  if (geo.done) {
    if (geo.round >= GAMES.geoRounds) { geo.round = 0; geo.score = 0; $("geoLast").textContent = "—"; }
    void geoLoadRound(); return;
  }
  if (!geo.guess || !geo.actual) return;
  geo.done = true;
  const km = haversineKm(geo.guess, geo.actual);
  const points = Math.round(GAMES.geoMaxScore * Math.exp(-km / GAMES.geoScoreScaleKm));
  geo.score += points;
  $("geoLast").textContent = String(points);
  geo.center = geo.actual; geo.zoom = Math.max(geo.zoom, 4);
  renderGeoMap(); geoStats();
  const dist = km < 1 ? `${Math.round(km * 1000)} m` : `${Math.round(km).toLocaleString()} km`;
  if (geo.round >= GAMES.geoRounds) {
    if (geo.score > (geo.best ?? 0)) { geo.best = geo.score; localStorage.setItem(STORAGE_KEYS.gamesGeoBest, String(geo.score)); }
    void recordGameEvent({ game: "geo", score: geo.score });
    $("geoStatus").textContent = `🎯 ${dist} away — +${points}. Game over: ${geo.score.toLocaleString()} / ${(GAMES.geoRounds * GAMES.geoMaxScore).toLocaleString()}!`;
    $("geoGuess").textContent = "Play again";
    geoStats();
  } else {
    $("geoStatus").textContent = `🎯 ${dist} away — +${points} points.`;
    $("geoGuess").textContent = "Next round";
  }
});
$("geoRestart").addEventListener("click", () => { geo.round = 0; geo.score = 0; $("geoLast").textContent = "—"; geoStats(); void geoLoadRound(); });
$("geoZoomIn").addEventListener("click", () => { geo.zoom = Math.min(16, geo.zoom + 1); renderGeoMap(); });
$("geoZoomOut").addEventListener("click", () => { geo.zoom = Math.max(2, geo.zoom - 1); renderGeoMap(); });
(() => {
  const map = $("geoMap");
  let drag = null;
  map.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; drag = { x: e.clientX, y: e.clientY, moved: false }; map.setPointerCapture(e.pointerId); });
  map.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const [cx, cy] = lonLatToWorld(geo.center, geo.zoom);
    geo.center = worldToLonLat([cx - dx, cy - dy], geo.zoom);
    geo.center[0] = Math.max(-80, Math.min(80, geo.center[0]));
    drag.x = e.clientX; drag.y = e.clientY;
    renderGeoMap();
  });
  map.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const wasDrag = drag.moved; drag = null;
    if (wasDrag || geo.done || !geo.actual || e.target.closest("button")) return;
    const rect = map.getBoundingClientRect();
    const [cx, cy] = lonLatToWorld(geo.center, geo.zoom);
    geo.guess = worldToLonLat([cx + (e.clientX - rect.left - rect.width / 2), cy + (e.clientY - rect.top - rect.height / 2)], geo.zoom);
    $("geoGuess").disabled = false; $("geoGuess").textContent = "Guess!";
    renderGeoMap();
  });
  window.addEventListener("resize", renderGeoMap);
})();
geoStats();
