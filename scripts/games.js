import { CHANNELS, GAMES, RPCS, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES } from "./config.js";
import { TYPING_SENTENCES } from "./games-sentences.js";
import { ensureUsername } from "./username-gate.js?v=20261225-clubannouncementsjamhistory408";
import { identityLabel } from "./profile-utils.js?v=20261225-clubannouncementsjamhistory408";

const $ = (id) => document.getElementById(id);
/* ---------- Live multiplayer challenges: shared config + seeded fairness ----------
   Central values come from GAMES.multiplayer in config.js; the fallbacks
   below only keep the page working until/without that block landing. */
const MP = GAMES.multiplayer;
const mpLabel = (key, fallback = "") => MP[key] ?? MP.labels[key] ?? fallback;
function mpDurationMs(game) {
  const ms = Number(MP.durationsMs?.[game] ?? MP.gameDurationsMs?.[game] ?? MP.timeoutMs);
  if (Number.isFinite(ms) && ms > 0) return ms;
  const seconds = Number(MP.durations?.[game]); // plain "durations" reads as seconds
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  return MP.durationsMs[game];
}
/* One seeded RNG per challenge (seed = challenge id) so both players get
   the same typing passage order, trivia questions/options, secret word,
   memory layout, reaction delay, merge spawns, snake food and mine plant
   (mines also depend on the first tap, which keeps its safe-square rule). */
let mpSeedRng = null;
let mpSeedGame = null;
function mpRng(game) {
  return mpSeedRng && mpSeedGame === game ? mpSeedRng : Math.random;
}
function mpSeedFor(challenge) {
  let hash = 2166136261;
  for (const char of String(challenge?.id || "")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  mpSeedRng = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  mpSeedGame = challenge?.game || null;
}
function mpClearSeed(game) {
  if (!game || mpSeedGame === game) { mpSeedRng = null; mpSeedGame = null; }
}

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
    if (typeof tnOnGameRecorded === "function") tnOnGameRecorded(event.game);
    if (typeof streakOnGameRecorded === "function") streakOnGameRecorded();
    if (typeof bestsOnGameRecorded === "function") bestsOnGameRecorded();
    if (typeof tcOnGameRecorded === "function") tcOnGameRecorded(event);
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
const gamesHub = $("gamesHub");
if (gamesHub) gamesHub.replaceChildren(...Object.entries(GAMES.meta)
  .filter(([game]) => panels.some((panel) => panel.dataset.gamePanel === game))
  .map(([game, meta]) => {
    const card = document.createElement("button");
    card.type = "button"; card.className = "hub-card"; card.dataset.openGame = game;
    const icon = document.createElement("span"); icon.className = "hub-icon"; icon.textContent = meta.icon;
    const title = document.createElement("strong"); title.textContent = meta.name;
    const text = document.createElement("small"); text.textContent = meta.hubText ?? meta.tagline;
    const tag = document.createElement("span"); tag.className = "hub-tag"; tag.textContent = meta.hubTag ?? "";
    const streak = document.createElement("span"); streak.className = "hub-streak"; streak.hidden = true;
    const best = document.createElement("span"); best.className = "hub-best"; best.hidden = true;
    const play = document.createElement("span"); play.className = "hub-play"; play.textContent = "Play →";
    card.append(icon, title, text, tag, streak, best, play); return card;
  }));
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

/* The main play surface of the open game stays at the centre of the
   screen (desktop + mobile): on open, on start/end, and on resize. */
function centreGameStage(game) {
  const panel = document.querySelector(`[data-game-panel="${game}"]`);
  const stage = panel && [...panel.querySelectorAll(GAMES.stageSelector)]
    .find((el) => !el.closest("[hidden]"));
  if (!stage) return;
  stage.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  /* On a short screen the start/end prompt over the stage can clip under
     the top bar or dock; nudge just enough to keep it fully visible. */
  const card = panel.querySelector(".game-overlay:not([hidden]) .game-overlay-card");
  if (!card) return;
  const rootStyle = getComputedStyle(document.documentElement);
  const topLimit = parseFloat(rootStyle.scrollPaddingTop) || 0;
  const bottomLimit = window.innerHeight - (parseFloat(rootStyle.scrollPaddingBottom) || 0);
  const rect = card.getBoundingClientRect();
  const delta = rect.top < topLimit ? rect.top - topLimit
    : rect.bottom > bottomLimit ? rect.bottom - bottomLimit : 0;
  if (delta) window.scrollTo({ top: window.scrollY + delta, behavior: "instant" });
}
let stageRecenterTimer = null;
window.addEventListener("resize", () => {
  if (currentGame === "hub") return;
  const active = document.activeElement;
  if (active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;
  clearTimeout(stageRecenterTimer);
  stageRecenterTimer = setTimeout(
    () => centreGameStage(currentGame), GAMES.stageRecenterMs);
});

function selectGame(name) {
  if (typeof mpBlocksNavigation === "function" && mpBlocksNavigation(name)) return;
  currentGame = name;
  void heartbeatPresence();
  $("gamesHub").hidden = name !== "hub";
  $("gamesBack").hidden = name === "hub";
  if (typeof mpSyncPanelVisibility === "function") mpSyncPanelVisibility();
  if (typeof tnSyncPanelVisibility === "function") tnSyncPanelVisibility();
  if (typeof tcSyncPanelVisibility === "function") tcSyncPanelVisibility();
  if (typeof streakSyncVisibility === "function") streakSyncVisibility();
  if (typeof bestsSyncVisibility === "function") bestsSyncVisibility();
  panels.forEach((panel) => { panel.hidden = panel.dataset.gamePanel !== name; });
  if (name !== "reaction") cancelReactionWait();
  if (name !== "stop") cancelStopTimer();
  if (name !== "hub" && !(typeof mpIsBusy === "function" && mpIsBusy(name))) showStartOverlay(name);
  if (name !== "snake" && typeof snakeStop === "function") snakeStop();
  if (name === "hub") window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- Central start / end / blast overlay (every game) ---------- */
const overlayEls = new Map();
function gameOverlay(game) {
  if (overlayEls.has(game)) return overlayEls.get(game);
  const panel = document.querySelector(`[data-game-panel="${game}"]`);
  const el = document.createElement("div");
  el.className = "game-overlay"; el.hidden = true;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "false");
  el.innerHTML = `<div class="game-burst" aria-hidden="true"></div>
    <div class="game-overlay-card">
      <span class="game-overlay-icon" aria-hidden="true"></span>
      <h3></h3><p class="game-overlay-name"></p>
      <p class="game-overlay-score" hidden></p>
      <p class="game-overlay-detail"></p>
      <div class="game-overlay-actions">
        <button type="button" class="game-btn game-overlay-main"></button>
        <button type="button" class="game-btn game-overlay-alt" hidden></button>
        <button type="button" class="game-btn game-overlay-home"></button>
      </div>
    </div>`;
  panel.append(el);
  overlayEls.set(game, el);
  return el;
}
function hideGameOverlay(game) { gameOverlay(game).hidden = true; }
function showGameOverlay(game, { icon, title, name, score = "", detail = "",
    actionLabel, onAction, altLabel = "", onAlt = null, burst = false }) {
  const el = gameOverlay(game), meta = GAMES.meta[game] || {};
  el.querySelector(".game-overlay-icon").textContent = icon || meta.icon || "🎮";
  el.querySelector("h3").textContent = title;
  el.querySelector(".game-overlay-name").textContent = name || presenceLabel;
  const scoreEl = el.querySelector(".game-overlay-score");
  scoreEl.textContent = score; scoreEl.hidden = !score;
  el.querySelector(".game-overlay-detail").textContent = detail;
  const main = el.querySelector(".game-overlay-main");
  main.textContent = actionLabel;
  main.onclick = () => { hideGameOverlay(game); onAction?.(); centreGameStage(game); };
  const alt = el.querySelector(".game-overlay-alt");
  alt.hidden = !altLabel; alt.textContent = altLabel;
  alt.onclick = () => { hideGameOverlay(game); onAlt?.(); centreGameStage(game); };
  const home = el.querySelector(".game-overlay-home");
  home.textContent = GAMES.overlay.allGamesLabel;
  home.onclick = () => selectGame("hub");
  const burstEl = el.querySelector(".game-burst");
  burstEl.replaceChildren();
  if (burst && document.documentElement.dataset.motion !== "off") {
    const colors = ["--brand-sky","--brand-blue","--semantic-danger","--semantic-success","--brand-paper"];
    for (let i = 0; i < GAMES.overlay.burstPieces; i++) {
      const piece = document.createElement("i");
      const angle = (i / GAMES.overlay.burstPieces) * Math.PI * 2;
      const dist = 34 + (i % 5) * 9;
      piece.style.setProperty("--burst-x", `${Math.cos(angle) * dist}vmin`);
      piece.style.setProperty("--burst-y", `${Math.sin(angle) * dist}vmin`);
      piece.style.setProperty("--burst-r", `${i * 47}deg`);
      piece.style.setProperty("--burst-color", `var(${colors[i % colors.length]})`);
      burstEl.append(piece);
    }
  }
  el.hidden = false;
  /* Centre the main game on screen; the prompt sits over it, so the
     start/end screen is centred too even on a short phone screen. */
  centreGameStage(game);
  main.focus({ preventScroll: true });
}
const startActions = {
  typing: () => { resetTyping(false); focusTyping(); },
  reaction: () => $("reactionPad").click(),
  stop: () => { if (stop.phase === "again") handleStopAction(); },
  word: () => $("wordSolo").click(),
  trivia: () => $("triviaStart").click(),
  memory: () => memoryStart(),
  merge: () => mergeStart(),
  snake: () => $("snakeStart").click(),
  mines: () => minesStart(),
};
function showStartOverlay(game) {
  const meta = GAMES.meta[game];
  if (!meta) return;
  showGameOverlay(game, { icon: meta.icon,
    title: `${GAMES.overlay.readyLabel}, ${presenceLabel}?`,
    detail: meta.tagline, actionLabel: meta.start,
    onAction: startActions[game] });
}
function showEndOverlay(game, { title, score, detail, name, burst = true,
    altLabel = "", onAlt = null }) {
  if (typeof mpSuppressEndOverlay === "function" && mpSuppressEndOverlay(game)) return;
  const meta = GAMES.meta[game] || {};
  showGameOverlay(game, { icon: meta.endIcon || meta.icon, title, name, score,
    detail, actionLabel: GAMES.overlay.againLabel,
    onAction: startActions[game], altLabel, onAlt, burst });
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
  const rng = mpRng("typing");
  let sentence = bank[Math.floor(rng() * bank.length)];
  while (bank.length > 1 && sentence === typing.lastSentence) {
    sentence = bank[Math.floor(rng() * bank.length)];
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
  if (typeof mpFinish === "function") mpFinish("typing", wpm);
  showEndOverlay("typing", { title: "Time up!", score: `${wpm} WPM`,
    detail: `${accuracy}% accuracy${typing.best === wpm ? " · new best!" : ""}` });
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
    if (typeof mpFinish === "function") mpFinish("reaction", Number(MP.reactionFoulMs) || 9999);
    showEndOverlay("reaction", { title: "Too soon! 💥", score: "Foul",
      detail: "You tapped before green. Wait for the green pad, then tap." });
    return;
  }
  if (reaction.state === "ready") {
    const ms = Math.round(performance.now() - reaction.readyAt);
    reaction.results.push(ms);
    void recordGameEvent({ game: "reaction", score: ms });
    renderReaction();
    setReactionPad("result", `${ms} ms`, "Tap to go again.", `Reaction time ${ms} ms.`);
    if (typeof mpFinish === "function") mpFinish("reaction", ms);
    showEndOverlay("reaction", { title: "Nice reflex!", score: `${ms} ms`,
      detail: `Best ${Math.min(...reaction.results)} ms · ${reaction.results.length} attempts` });
    return;
  }
  setReactionPad("waiting", "Wait for green…", "Do not tap yet.", "Waiting…");
  const delay = GAMES.reactionMinDelayMs
    + mpRng("reaction")() * (GAMES.reactionMaxDelayMs - GAMES.reactionMinDelayMs);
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
  centreGameStage(currentGame);
});
$("stopQuit").addEventListener("click", () => {
  cancelAnimationFrame(stop.raf);
  stop.phase = "setup";
  stop.players = [];
  $("stopPlay").hidden = true;
  $("stopSetup").hidden = false;
  renderStopBoard();
  centreGameStage(currentGame);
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
        showEndOverlay("stop", { title: `${ranked[0].name} wins! 🏆`,
          name: ranked[0].name, score: `${ranked[0].points} pts`,
          detail: ranked.map((pl) => `${pl.name}: ${pl.points} pts`).join(" · "),
          altLabel: "Change players", onAlt: () => $("stopQuit").click() });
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
  if ((active === "typing" || active === "reaction")
      && typeof mpIsBusy === "function" && mpIsBusy(active)
      && mpState.phase === "countdown") {
    event.preventDefault(); return;
  }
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

/* ---------- Arcade: Word Duel, Brain Rush, Pair Up, Merge 2048, Sky Snake, Minefield ---------- */
const shuffle = (list, rng = Math.random) => { const a=[...list]; for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
const setBest = (key, value, lower=false) => {
  const best = readBest(key);
  if (best == null || (lower ? value < best : value > best)) localStorage.setItem(key, String(value));
  return readBest(key);
};
const showBest = (id, key) => { $(id).textContent = readBest(key) ?? "—"; };

/* Word Duel */
const word = { secret:"", guesses:[], over:true, mode:"Solo" };
function wordRender() {
  $("wordGuessCount").textContent = `${word.guesses.length}/${GAMES.wordGuesses}`;
  $("wordMode").textContent = word.mode;
  showBest("wordBest", STORAGE_KEYS.gamesWordBest);
  const rows = [];
  for (let r=0;r<GAMES.wordGuesses;r++) {
    const guess = word.guesses[r] || "";
    const cells = [];
    const counts = {};
    if (guess) for (const ch of word.secret) counts[ch]=(counts[ch]||0)+1;
    const states = Array(GAMES.wordLength).fill("");
    if (guess) {
      for (let i=0;i<GAMES.wordLength;i++) if (guess[i]===word.secret[i]) { states[i]="is-right"; counts[guess[i]]--; }
      for (let i=0;i<GAMES.wordLength;i++) if (!states[i] && counts[guess[i]]>0) { states[i]="is-near"; counts[guess[i]]--; }
      for (let i=0;i<GAMES.wordLength;i++) if (!states[i]) states[i]="is-out";
    }
    for (let i=0;i<GAMES.wordLength;i++) cells.push(`<span class="word-cell ${states[i]}">${guess[i]||""}</span>`);
    rows.push(`<div class="word-row">${cells.join("")}</div>`);
  }
  $("wordGrid").innerHTML = rows.join("");
}
function wordStart(secret, mode) {
  word.secret = secret.toUpperCase(); word.guesses=[]; word.over=false; word.mode=mode;
  $("wordScore").textContent="0"; $("wordInput").value=""; $("wordSecret").value="";
  $("wordStatus").textContent = mode==="Duel" ? "Secret set. Pass the phone — guesser, go!" : "New word. Six guesses.";
  wordRender(); $("wordInput").focus({preventScroll:true});
}
const wordBank = GAMES.wordBank.filter((w) => w.length === GAMES.wordLength);
$("wordSolo").addEventListener("click", () => wordStart(wordBank[Math.floor(mpRng("word")()*wordBank.length)], "Solo"));
$("wordDuelForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const secret = $("wordSecret").value.trim();
  if (!/^[a-zA-Z]{5}$/.test(secret)) { $("wordStatus").textContent="Secret must be exactly 5 letters."; return; }
  wordStart(secret, "Duel");
});
$("wordForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (word.over) { $("wordStatus").textContent="Start a new word first."; return; }
  const guess = $("wordInput").value.trim().toUpperCase();
  if (!/^[A-Z]{5}$/.test(guess)) { $("wordStatus").textContent="Guesses are exactly 5 letters."; return; }
  word.guesses.push(guess); $("wordInput").value=""; wordRender();
  if (guess === word.secret) {
    word.over=true;
    const score=(GAMES.wordGuesses-word.guesses.length+1)*100;
    $("wordScore").textContent=String(score);
    $("wordStatus").textContent=`🎉 Got it in ${word.guesses.length} — +${score} points!`;
    showBest("wordBest", STORAGE_KEYS.gamesWordBest); setBest(STORAGE_KEYS.gamesWordBest, score); showBest("wordBest", STORAGE_KEYS.gamesWordBest);
    void recordGameEvent({game:"word", score, won:true, players: word.mode==="Duel"?2:1});
    if (typeof mpFinish === "function") mpFinish("word", score);
    showEndOverlay("word", { title: "You got it! 🎉", score: `+${score}`,
      detail: `${word.secret} in ${word.guesses.length} ${word.guesses.length===1?"guess":"guesses"}.` });
  } else if (word.guesses.length >= GAMES.wordGuesses) {
    word.over=true; $("wordScore").textContent="0";
    $("wordStatus").textContent=`Out of guesses — it was ${word.secret}.`;
    void recordGameEvent({game:"word", score:0, won:false, players: word.mode==="Duel"?2:1});
    if (typeof mpFinish === "function") mpFinish("word", 0);
    showEndOverlay("word", { title: "Out of guesses 💀", score: word.secret,
      detail: "That was the word. Six fresh tries next round." });
  } else $("wordStatus").textContent=`${GAMES.wordGuesses-word.guesses.length} guesses left.`;
});
wordRender();

/* Brain Rush (trivia) */
const trivia = { round:0, score:0, streak:0, questions:[], timer:null, left:0, locked:true };
function triviaStats(){ $("triviaRound").textContent=trivia.round?`${Math.min(trivia.round,GAMES.triviaRounds)}/${GAMES.triviaRounds}`:"—"; $("triviaScore").textContent=String(trivia.score); $("triviaTime").textContent=trivia.locked?"—":String(Math.max(0,trivia.left)); showBest("triviaBest",STORAGE_KEYS.gamesTriviaBest); }
function triviaNext(){
  clearInterval(trivia.timer);
  if (typeof mpState !== "undefined" && mpState.holdTriviaNext) return;
  if (trivia.round >= GAMES.triviaRounds) {
    trivia.locked=true; triviaStats();
    $("triviaQuestion").textContent=`Done — ${trivia.score} points!`;
    $("triviaOptions").replaceChildren();
    $("triviaStatus").textContent="Press Start to run it back.";
    setBest(STORAGE_KEYS.gamesTriviaBest, trivia.score); triviaStats();
    void recordGameEvent({game:"trivia", score:trivia.score});
    if (typeof mpFinish === "function") mpFinish("trivia", trivia.score);
    showEndOverlay("trivia", { title: "Quiz done! 🧠", score: `${trivia.score} pts`,
      detail: `Best ${readBest(STORAGE_KEYS.gamesTriviaBest) ?? trivia.score} pts across ${GAMES.triviaRounds} questions.` });
    return;
  }
  trivia.round++; trivia.locked=false; trivia.left=GAMES.triviaSeconds;
  const [question, options, answer] = trivia.questions[trivia.round-1];
  $("triviaQuestion").textContent=question;
  $("triviaOptions").replaceChildren(...shuffle(options.map((text,i)=>({text,ok:i===answer})), mpRng("trivia")).map(({text,ok})=>{
    const b=document.createElement("button"); b.type="button"; b.className="game-btn trivia-option"; b.textContent=text;
    b.addEventListener("click",()=>triviaAnswer(ok,b)); return b;
  }));
  triviaStats();
  trivia.timer=setInterval(()=>{ trivia.left--; triviaStats(); if(trivia.left<=0) triviaAnswer(false,null,true); },1000);
}
function triviaAnswer(ok, button, timeout=false){
  if (trivia.locked) return;
  trivia.locked=true; clearInterval(trivia.timer);
  const [, options, answer] = trivia.questions[trivia.round-1];
  [...$("triviaOptions").children].forEach((b)=>{ b.disabled=true; if(b.textContent===options[answer]) b.classList.add("is-right"); });
  if (ok) { const points=100+trivia.left*10; trivia.score+=points; trivia.streak++; if(button)button.classList.add("is-right"); $("triviaStatus").textContent=`✅ Correct +${points} · streak ${trivia.streak}`; }
  else { trivia.streak=0; if(button)button.classList.add("is-wrong"); $("triviaStatus").textContent=timeout?`⏰ Time up — it was ${options[answer]}.`:`❌ It was ${options[answer]}.`; }
  triviaStats(); setTimeout(triviaNext, 1100);
}
$("triviaStart").addEventListener("click",()=>{ trivia.round=0; trivia.score=0; trivia.streak=0; trivia.questions=shuffle(GAMES.triviaQuestions, mpRng("trivia")).slice(0,GAMES.triviaRounds); triviaNext(); });
triviaStats();

/* Pair Up (memory) */
const memory = { cards:[], open:[], pairs:0, moves:0, startedAt:null, timer:null, lock:false, done:false };
function memoryStats(){ $("memoryPairs").textContent=`${memory.pairs}/${GAMES.memoryPairs}`; $("memoryMoves").textContent=String(memory.moves); $("memoryTime").textContent=memory.startedAt?`${Math.floor((Date.now()-memory.startedAt)/1000)}s`:"0s"; showBest("memoryBest",STORAGE_KEYS.gamesMemoryBest); }
function memoryStart(){
  clearInterval(memory.timer);
  Object.assign(memory,{open:[],pairs:0,moves:0,startedAt:null,lock:false,done:false});
  memory.cards=shuffle(GAMES.memorySymbols.flatMap((s)=>[s,s]), mpRng("memory"));
  $("memoryGrid").replaceChildren(...memory.cards.map((symbol,i)=>{
    const b=document.createElement("button"); b.type="button"; b.className="memory-card"; b.textContent="?"; b.dataset.symbol=symbol; b.dataset.symbolIndex=GAMES.memorySymbols.indexOf(symbol); b.setAttribute("aria-label",`Card ${i+1}`);
    b.addEventListener("click",()=>memoryFlip(b)); return b;
  }));
  $("memoryStatus").textContent="Tap a card to start."; memoryStats();
}
function memoryFlip(card){
  if (memory.lock||memory.done||card.classList.contains("is-open")||card.classList.contains("is-matched")) return;
  if (!memory.startedAt){ memory.startedAt=Date.now(); memory.timer=setInterval(memoryStats,500); }
  card.classList.add("is-open"); card.textContent=card.dataset.symbol; memory.open.push(card);
  if (memory.open.length<2) return;
  memory.moves++; const [a,b]=memory.open; memory.open=[];
  if (a.dataset.symbol===b.dataset.symbol){
    a.classList.add("is-matched"); b.classList.add("is-matched"); memory.pairs++;
    $("memoryStatus").textContent=`Pair found — ${memory.pairs}/${GAMES.memoryPairs}.`;
    if (memory.pairs===GAMES.memoryPairs){
      memory.done=true; clearInterval(memory.timer);
      const seconds=Math.max(1,Math.round((Date.now()-memory.startedAt)/1000));
      const score=Math.max(100, 2000-memory.moves*40-seconds*5);
      $("memoryStatus").textContent=`🎉 All pairs in ${memory.moves} moves, ${seconds}s — ${score} points!`;
      setBest(STORAGE_KEYS.gamesMemoryBest, memory.moves, true);
      void recordGameEvent({game:"memory", score, duration_seconds:seconds, won:true});
      if (typeof mpFinish === "function") mpFinish("memory", score);
      showEndOverlay("memory", { title: "All pairs! ✨", score: `${score} pts`,
        detail: `${memory.moves} moves in ${seconds}s.` });
    }
  } else {
    memory.lock=true; $("memoryStatus").textContent="Not a pair — remember those.";
    setTimeout(()=>{ a.classList.remove("is-open"); b.classList.remove("is-open"); a.textContent="?"; b.textContent="?"; memory.lock=false; }, GAMES.memoryFlipBackMs);
  }
  memoryStats();
}
$("memoryStart").addEventListener("click",memoryStart); memoryStart();

/* Merge 2048 — persistent tiles so slides/merges/spawns animate */
const merge = { tiles:[], nextId:1, score:0, moves:0, over:false, recorded:false, animating:false, generation:0 };
const mergeEls = new Map();
function mergeValues(){ const v=Array(GAMES.mergeSize*GAMES.mergeSize).fill(0); merge.tiles.forEach((t)=>{ v[t.row*GAMES.mergeSize+t.col]=t.value; }); return v; }
function mergeSpawn(isNew=true){
  const taken=new Set(merge.tiles.map((t)=>t.row*GAMES.mergeSize+t.col));
  const cells=[]; for(let i=0;i<GAMES.mergeSize*GAMES.mergeSize;i++) if(!taken.has(i)) cells.push(i);
  if(!cells.length) return null;
  const rng=mpRng("merge");
  const cell=cells[Math.floor(rng()*cells.length)];
  const tile={ id:merge.nextId++, value:rng()<GAMES.mergeSpawnFourChance?4:2,
    row:Math.floor(cell/GAMES.mergeSize), col:cell%GAMES.mergeSize, isNew, isMerged:false };
  merge.tiles.push(tile); return tile;
}
function mergeRender(){
  const board=$("mergeBoard");
  if(!board.querySelector(".merge-cells")){
    const cells=document.createElement("div"); cells.className="merge-cells"; cells.setAttribute("aria-hidden","true");
    for(let i=0;i<GAMES.mergeSize*GAMES.mergeSize;i++){ const c=document.createElement("div"); c.className="merge-cell"; cells.append(c); }
    const layer=document.createElement("div"); layer.className="merge-tiles";
    board.replaceChildren(cells,layer);
  }
  const layer=board.querySelector(".merge-tiles"), live=new Set();
  merge.tiles.forEach((t)=>{
    live.add(t.id);
    let el=mergeEls.get(t.id);
    if(!el){ el=document.createElement("div"); mergeEls.set(t.id,el); layer.append(el); }
    el.className=`merge-tile merge-v${Math.min(t.value,2048)}${t.isNew?" is-new":""}${t.isMerged?" is-merged":""}`;
    el.textContent=String(t.value);
    el.style.setProperty("--col",t.col); el.style.setProperty("--row",t.row);
    el.style.zIndex=t.isMerged?3:2;
  });
  mergeEls.forEach((el,id)=>{ if(!live.has(id)){ el.remove(); mergeEls.delete(id); } });
  $("mergeScore").textContent=String(merge.score); $("mergeMoves").textContent=String(merge.moves);
  $("mergeTop").textContent=String(Math.max(0,...merge.tiles.map((t)=>t.value))||"—");
  showBest("mergeBest",STORAGE_KEYS.gamesMergeBest);
}
function mergeStart(){
  /* Bumping the generation cancels any slide still animating from the
     previous game, so its timeout can never inject a tile (or a bogus
     "no moves" verdict) into the fresh board. */
  merge.generation++;
  merge.tiles=[]; merge.score=0; merge.moves=0; merge.over=false; merge.recorded=false; merge.animating=false;
  mergeSpawn(); mergeSpawn(); $("mergeStatus").textContent="Reach 2048."; mergeRender();
}
function mergeMove(dir){
  if(merge.over||merge.animating) return;
  if(overlayEls.get("merge") && !overlayEls.get("merge").hidden) return;
  const n=GAMES.mergeSize, before=mergeValues().join(",");
  const horizontal=dir==="left"||dir==="right", forward=dir==="right"||dir==="down";
  const pendingMerges=[]; let gained=0;
  for(let line=0;line<n;line++){
    const tiles=merge.tiles.filter((t)=>(horizontal?t.row:t.col)===line)
      .sort((a,b)=>{ const x=horizontal?a.col:a.row, y=horizontal?b.col:b.row; return forward?y-x:x-y; });
    let slot=forward?n-1:0; const step=forward?-1:1;
    for(let i=0;i<tiles.length;i++){
      const t=tiles[i], next=tiles[i+1];
      if(next&&next.value===t.value){
        [t,next].forEach((x)=>{ if(horizontal)x.col=slot; else x.row=slot; });
        pendingMerges.push({ sources:[t,next], value:t.value*2,
          row:horizontal?line:slot, col:horizontal?slot:line });
        gained+=t.value*2; i++;
      } else { if(horizontal)t.col=slot; else t.row=slot; }
      slot+=step;
    }
  }
  if(!pendingMerges.length && mergeValues().join(",")===before) return;
  merge.tiles.forEach((t)=>{ t.isNew=false; t.isMerged=false; });
  merge.score+=gained; merge.moves++; merge.animating=true; mergeRender();
  const reduced=document.documentElement.dataset.motion==="off"||matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait=reduced?0:GAMES.mergeAnimMs;
  const generation=merge.generation;
  setTimeout(()=>{
    if(generation!==merge.generation) return;
    pendingMerges.forEach((m)=>{
      merge.tiles=merge.tiles.filter((t)=>!m.sources.includes(t));
      merge.tiles.push({ id:merge.nextId++, value:m.value, row:m.row, col:m.col, isNew:false, isMerged:true });
    });
    mergeSpawn();
    merge.animating=false;
    setBest(STORAGE_KEYS.gamesMergeBest, merge.score);
    const values=mergeValues(), top=Math.max(...values);
    /* Lose only on a genuinely full board: every cell filled by its own
       tile (16 tiles, 16 distinct cells, no empty cell) and no two
       neighbours equal. An empty cell can never be a loss. */
    const occupied=new Set(merge.tiles.map((t)=>t.row*n+t.col));
    const stuck=merge.tiles.length===n*n&&occupied.size===n*n&&!values.includes(0)
      &&!values.some((v,i)=>(i%n<n-1&&values[i+1]===v)||(i+n<n*n&&values[i+n]===v));
    mergeRender();
    if(top>=GAMES.mergeTarget&&!merge.recorded){ merge.recorded=true; $("mergeStatus").textContent=`🏆 2048! Score ${merge.score} — keep going or start again.`; void recordGameEvent({game:"merge",score:merge.score,won:true});
      showEndOverlay("merge", { title: "2048! 🏆", score: String(merge.score),
        detail: "You made the 2048 tile.", altLabel: GAMES.overlay.keepGoingLabel, onAlt: () => {} }); }
    else if(stuck){ merge.over=true; $("mergeStatus").textContent=`No moves left — final score ${merge.score}.`; if(!merge.recorded) void recordGameEvent({game:"merge",score:merge.score,won:false});
      if (typeof mpFinish === "function") mpFinish("merge", merge.score);
      showEndOverlay("merge", { title: "No moves left 🧱", score: String(merge.score),
        detail: `Top tile ${top}. The board is full and nothing merges.` }); }
    else $("mergeStatus").textContent="Keep merging.";
  },wait);
}
document.querySelectorAll("[data-merge-dir]").forEach((b)=>b.addEventListener("click",()=>mergeMove(b.dataset.mergeDir)));
$("mergeStart").addEventListener("click",mergeStart); mergeStart();

/* Sky Snake */
const snake = { body:[], dir:[1,0], nextDir:[1,0], food:[0,0], score:0, timer:null, running:false, paused:false };
function snakePlaceFood(){ const n=GAMES.snakeCells; const taken=new Set(snake.body.map(([x,y])=>y*n+x)); const free=[]; for(let i=0;i<n*n;i++) if(!taken.has(i)) free.push(i); if(!free.length){ snake.food=[-1,-1]; return; } const pick=free[Math.floor(mpRng("snake")()*free.length)]; snake.food=[pick%n,Math.floor(pick/n)]; }
function snakeDraw(){
  const canvas=$("snakeCanvas"), ctx=canvas.getContext("2d"), n=GAMES.snakeCells, cell=canvas.width/n;
  const styles=getComputedStyle(document.documentElement);
  ctx.fillStyle=styles.getPropertyValue("--glass-fill").trim()||"transparent"; ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.strokeStyle=styles.getPropertyValue("--snake-grid").trim(); ctx.lineWidth=1;
  for(let i=1;i<n;i++){ ctx.beginPath(); ctx.moveTo(i*cell,0); ctx.lineTo(i*cell,canvas.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0,i*cell); ctx.lineTo(canvas.width,i*cell); ctx.stroke(); }
  ctx.fillStyle=styles.getPropertyValue("--snake-food").trim();
  ctx.beginPath(); ctx.arc((snake.food[0]+.5)*cell,(snake.food[1]+.5)*cell,cell*.36,0,Math.PI*2); ctx.fill();
  snake.body.forEach(([x,y],i)=>{ ctx.fillStyle=styles.getPropertyValue(i===0?"--snake-head":"--snake-body").trim(); ctx.beginPath(); ctx.roundRect(x*cell+2,y*cell+2,cell-4,cell-4,cell*.3); ctx.fill(); });
  $("snakeScore").textContent=String(snake.score); $("snakeLength").textContent=String(snake.body.length);
  const speed=Math.max(GAMES.snakeMinMs,GAMES.snakeStartMs-snake.score*GAMES.snakeSpeedUpMs);
  $("snakeSpeed").textContent=`${(GAMES.snakeStartMs/speed).toFixed(1)}×`; showBest("snakeBest",STORAGE_KEYS.gamesSnakeBest);
}
function snakeReset(){ const mid=Math.floor(GAMES.snakeCells/2); snake.body=[[mid,mid],[mid-1,mid],[mid-2,mid]]; snake.dir=[1,0]; snake.nextDir=[1,0]; snake.score=0; snakePlaceFood(); snakeDraw(); }
function snakeStop(){ clearInterval(snake.timer); snake.timer=null; snake.running=false; }
function snakeLoop(){
  snakeStop(); snake.running=true;
  const speed=Math.max(GAMES.snakeMinMs,GAMES.snakeStartMs-snake.score*GAMES.snakeSpeedUpMs);
  snake.timer=setInterval(snakeStep,speed);
}
function snakeStep(){
  snake.dir=snake.nextDir;
  const n=GAMES.snakeCells, head=[snake.body[0][0]+snake.dir[0],snake.body[0][1]+snake.dir[1]];
  const eating=head[0]===snake.food[0]&&head[1]===snake.food[1];
  const bodyToCheck=eating?snake.body:snake.body.slice(0,-1);
  if(head[0]<0||head[1]<0||head[0]>=n||head[1]>=n||bodyToCheck.some(([x,y])=>x===head[0]&&y===head[1])){
    snakeStop(); snake.paused=false; $("snakePause").textContent="Pause";
    $("snakeStatus").textContent=`💥 Game over — score ${snake.score}. Press Start to retry.`;
    setBest(STORAGE_KEYS.gamesSnakeBest,snake.score); snakeDraw();
    void recordGameEvent({game:"snake",score:snake.score});
    if (typeof mpFinish === "function") mpFinish("snake", snake.score);
    showEndOverlay("snake", { title: "Crash! 💥", score: String(snake.score),
      detail: `Length ${snake.body.length}. Eat red food, avoid walls and yourself.` });
    return;
  }
  snake.body.unshift(head);
  if(eating){ snake.score++; snakePlaceFood(); snakeLoop(); $("snakeStatus").textContent=`Yum — score ${snake.score}.`; }
  else snake.body.pop();
  snakeDraw();
}
function snakeSteer(dir){
  const dirs={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}, next=dirs[dir];
  if(!next||(snake.dir[0]===-next[0]&&snake.dir[1]===-next[1]))return;
  snake.nextDir=next;
}
document.querySelectorAll("[data-snake-dir]").forEach((b)=>b.addEventListener("click",()=>snakeSteer(b.dataset.snakeDir)));
$("snakeStart").addEventListener("click",()=>{ snakeReset(); snake.paused=false; $("snakePause").textContent="Pause"; $("snakeStatus").textContent="Go!"; snakeLoop(); });
$("snakePause").addEventListener("click",()=>{
  if(!snake.running&&!snake.paused)return;
  snake.paused=!snake.paused; $("snakePause").textContent=snake.paused?"Resume":"Pause";
  if(snake.paused)snakeStop(); else snakeLoop();
});
snakeReset();

/* Minefield */
const mines = { cells:[], revealed:0, flags:0, startedAt:null, timer:null, over:false, flagMode:false, planted:false };
function minesStats(){ $("minesLeft").textContent=String(GAMES.minesCount-mines.flags); $("minesRevealed").textContent=String(mines.revealed); $("minesTime").textContent=mines.startedAt?`${Math.floor((Date.now()-mines.startedAt)/1000)}s`:"0s"; showBest("minesBest",STORAGE_KEYS.gamesMinesBest); }
function minesNeighbours(i){ const r=Math.floor(i/GAMES.minesCols),c=i%GAMES.minesCols,out=[]; for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){ if(!dr&&!dc)continue; const nr=r+dr,nc=c+dc; if(nr>=0&&nr<GAMES.minesRows&&nc>=0&&nc<GAMES.minesCols)out.push(nr*GAMES.minesCols+nc); } return out; }
function minesStart(){
  clearInterval(mines.timer);
  Object.assign(mines,{revealed:0,flags:0,startedAt:null,over:false,planted:false});
  mines.cells=Array.from({length:GAMES.minesRows*GAMES.minesCols},()=>({mine:false,open:false,flag:false,count:0}));
  $("minesGrid").replaceChildren(...mines.cells.map((cell,i)=>{
    const b=document.createElement("button"); b.type="button"; b.className="mines-cell"; b.setAttribute("aria-label",`Square ${i+1}`);
    b.addEventListener("click",()=>minesTap(i)); b.addEventListener("contextmenu",(e)=>{e.preventDefault();minesFlag(i);});
    return b;
  }));
  $("minesStatus").textContent="Tap a square. Turn Flag on to mark suspected mines."; minesStats();
}
function minesPlant(safe){
  const banned=new Set([safe,...minesNeighbours(safe)]);
  const spots=shuffle(mines.cells.map((_,i)=>i).filter((i)=>!banned.has(i)), mpRng("mines")).slice(0,GAMES.minesCount);
  spots.forEach((i)=>{mines.cells[i].mine=true;});
  mines.cells.forEach((cell,i)=>{cell.count=minesNeighbours(i).filter((j)=>mines.cells[j].mine).length;});
  mines.planted=true;
}
function minesPaint(){
  [...$("minesGrid").children].forEach((b,i)=>{
    const cell=mines.cells[i];
    b.classList.toggle("is-open",cell.open); b.classList.toggle("is-flag",cell.flag&&!cell.open);
    b.classList.toggle("is-mine",cell.open&&cell.mine);
    b.textContent=cell.open?(cell.mine?"✹":cell.count||""):(cell.flag?"🚩":"");
    if(cell.open&&cell.count)b.dataset.count=cell.count; else delete b.dataset.count;
    b.setAttribute("aria-disabled",String(cell.open));
    b.setAttribute("aria-label",`Square ${i+1}${cell.open?(cell.mine?", mine":", revealed"):cell.flag?", flagged":""}`);
  });
  minesStats();
}
function minesFlag(i){
  if(mines.over||mines.cells[i].open)return;
  if(!mines.cells[i].flag&&mines.flags>=GAMES.minesCount)return;
  mines.cells[i].flag=!mines.cells[i].flag; mines.flags+=mines.cells[i].flag?1:-1; minesPaint();
}
function minesReveal(i){
  const stack=[i];
  while(stack.length){
    const at=stack.pop(), cell=mines.cells[at];
    if(cell.open||cell.flag)continue;
    cell.open=true; mines.revealed++;
    if(!cell.mine&&cell.count===0)stack.push(...minesNeighbours(at));
  }
}
function minesTap(i){
  if(mines.over)return;
  if(mines.flagMode){ minesFlag(i); return; }
  if(mines.cells[i].flag||mines.cells[i].open)return;
  if(!mines.planted){ minesPlant(i); mines.startedAt=Date.now(); mines.timer=setInterval(minesStats,500); }
  if(mines.cells[i].mine){
    mines.over=true; clearInterval(mines.timer);
    mines.cells.forEach((cell)=>{if(cell.mine)cell.open=true;});
    minesPaint(); $("minesStatus").textContent="💥 Boom. New board to try again.";
    void recordGameEvent({game:"mines",score:mines.revealed,won:false});
    if (typeof mpFinish === "function") mpFinish("mines", mines.revealed);
    showEndOverlay("mines", { title: "BOOM! 💥", score: `${mines.revealed} revealed`,
      detail: "That square was a mine. Numbers count neighbouring mines — flag the suspects." });
    return;
  }
  minesReveal(i); minesPaint();
  const safeTotal=GAMES.minesRows*GAMES.minesCols-GAMES.minesCount;
  if(mines.revealed>=safeTotal){
    mines.over=true; clearInterval(mines.timer);
    const seconds=Math.max(1,Math.round((Date.now()-mines.startedAt)/1000));
    const score=Math.max(100,2000-seconds*10);
    $("minesStatus").textContent=`🎉 Cleared in ${seconds}s — ${score} points!`;
    setBest(STORAGE_KEYS.gamesMinesBest,seconds,true); minesStats();
    void recordGameEvent({game:"mines",score,duration_seconds:seconds,won:true});
    if (typeof mpFinish === "function") mpFinish("mines", score);
    showEndOverlay("mines", { title: "Field cleared! 🎉", score: `${score} pts`,
      detail: `Every safe square revealed in ${seconds}s.` });
  } else $("minesStatus").textContent=`${safeTotal-mines.revealed} safe squares left.`;
}
$("minesStart").addEventListener("click",minesStart);
$("minesFlag").addEventListener("click",()=>{ mines.flagMode=!mines.flagMode; $("minesFlag").textContent=`🚩 Flag: ${mines.flagMode?"on":"off"}`; });
minesStart();

/* Keyboard + swipe for Merge / Sky Snake */
document.addEventListener("keydown",(event)=>{
  const key=event.key.toLowerCase();
  const dirs={arrowup:"up",w:"up",arrowdown:"down",s:"down",arrowleft:"left",a:"left",arrowright:"right",d:"right"};
  if(!dirs[key]||/input|textarea|select/i.test(document.activeElement?.tagName||""))return;
  if(currentGame==="merge"){ event.preventDefault(); mergeMove(dirs[key]); }
  if(currentGame==="snake"){ event.preventDefault(); snakeSteer(dirs[key]); }
});
for (const [id,fn] of [["mergeBoard",mergeMove],["snakeCanvas",snakeSteer]]) {
  let start=null;
  $(id).addEventListener("touchstart",(e)=>{start=[e.touches[0].clientX,e.touches[0].clientY];},{passive:true});
  $(id).addEventListener("touchend",(e)=>{
    if(!start)return;
    const dx=e.changedTouches[0].clientX-start[0], dy=e.changedTouches[0].clientY-start[1]; start=null;
    if(Math.max(Math.abs(dx),Math.abs(dy))<24)return;
    fn(Math.abs(dx)>Math.abs(dy)?(dx>0?"right":"left"):(dy>0?"down":"up"));
  },{passive:true});
}

/* ---------- Live multiplayer challenges (hub panel + synced play) ----------
   Server contract (parent-owned config/SQL): create/respond/submit/list
   RPCs + game_challenges realtime. Scores are the games' own scores
   (WPM, ms for reaction where lower wins, points elsewhere); partial
   scores on timeout are deliberately below any completed-game score
   for memory/mines/word so finishing always beats running out of time. */
const RM = GAMES.rematch;
const mpState = {
  enabled: false, rematchEnabled: true, signedIn: false, userId: null, supabase: null,
  challenges: [], current: null, phase: "idle", // countdown|playing|waiting|done
  startsAt: 0, deadlineAt: 0, starting: false, submitting: false,
  pendingScore: null, submitError: "", notice: "", suppressOverlayGame: null,
  submittedIds: new Set(), localScores: new Map(), busyIds: new Set(),
  dismissedId: null, invite: null, dismissedInviteId: null, submittedAt: 0,
  holdTriviaNext: false, lastCountdownSecond: null,
  channel: null, pollTimer: null, refreshTimer: null,
  refreshing: false, refreshQueued: false,
};
const mpRpcName = (key) => RPCS[key];
const mpTableName = () => TABLES.gameChallenges;
const mpAt = (username) => {
  const name = String(username || "").trim().replace(/^@+/, "");
  return name ? `@${name}` : "@player";
};
const mpGameName = (game) => GAMES.meta?.[game]?.name || game;
const mpIsChallenger = (c) => c?.challenger_id === mpState.userId;
const mpOtherUsername = (c) => mpIsChallenger(c) ? c.opponent_username : c.challenger_username;
const mpMyScore = (c) => {
  if (!c) return null;
  if (mpState.localScores.has(c.id)) return mpState.localScores.get(c.id);
  const score = mpIsChallenger(c) ? c.challenger_score : c.opponent_score;
  return score == null ? null : Number(score);
};
const mpOtherScore = (c) => {
  if (!c) return null;
  const score = mpIsChallenger(c) ? c.opponent_score : c.challenger_score;
  return score == null ? null : Number(score);
};
function mpFmtScore(game, score) {
  if (score == null || !Number.isFinite(Number(score))) return "—";
  if (game === "reaction" && Number(score) >= (Number(MP.reactionFoulMs) || 9999)) {
    return mpLabel("foul", "Foul");
  }
  const unit = GAMES.meta?.[game]?.unit || "";
  return unit ? `${score} ${unit}` : String(score);
}
function mpTimeLeft(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s` : `${seconds}s`;
}
function mpParseChallenge(data) {
  let value = data;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  if (Array.isArray(value)) value = value[0];
  if (value && typeof value === "object" && value.challenge) value = value.challenge;
  return value && typeof value === "object" && value.id ? value : null;
}
function mpParseList(data) {
  let value = data;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return []; } }
  if (value && !Array.isArray(value) && Array.isArray(value.challenges)) value = value.challenges;
  return Array.isArray(value) ? value.filter((c) => c && c.id) : [];
}
function mpMergeChallenge(challenge) {
  if (!challenge?.id) return;
  const index = mpState.challenges.findIndex((c) => c.id === challenge.id);
  if (index >= 0) mpState.challenges[index] = { ...mpState.challenges[index], ...challenge };
  else mpState.challenges.unshift(challenge);
  if (mpState.current?.id === challenge.id) {
    mpState.current = { ...mpState.current, ...challenge };
  }
}
function mpSetStatus(message, isError = false) {
  const el = $("mpStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
function mpSyncPanelVisibility() {
  const panel = $("mpPanel");
  if (panel) panel.hidden = !(mpState.enabled && mpState.signedIn && currentGame === "hub");
}
function mpIsPlaying(game) {
  return mpState.phase === "playing" && mpState.current?.game === game;
}
function mpIsBusy(game) {
  return Boolean(mpState.current && mpState.current.game === game
    && ["countdown", "playing", "waiting"].includes(mpState.phase)
    && mpState.current.status === "active");
}
function mpBlocksNavigation(name) {
  return ["countdown", "playing"].includes(mpState.phase)
    && mpState.current && name !== mpState.current.game;
}
function mpSuppressEndOverlay(game) {
  if (mpState.suppressOverlayGame === game) {
    mpState.suppressOverlayGame = null;
    return true;
  }
  return mpIsPlaying(game); // e.g. Merge 2048 tile: keep playing the challenge
}
function mpResult(c) {
  if (!c || c.status !== "completed") return null;
  if (c.winner_id) return c.winner_id === mpState.userId ? "win" : "lose";
  const mine = mpMyScore(c), other = mpOtherScore(c);
  if (mine == null || other == null || mine === other) return "draw";
  const lowerBetter = Boolean(GAMES.meta?.[c.game]?.lowerBetter);
  return (lowerBetter ? mine < other : mine > other) ? "win" : "lose";
}
function mpExpiresAt(c) {
  if (c?.expires_at) return Date.parse(c.expires_at);
  if (c?.created_at) return Date.parse(c.created_at) + (Number(MP.inviteExpiryMs) || 0);
  return NaN;
}
function mpStatusText(c) {
  const now = Date.now();
  if (c.status === "pending") {
    const left = mpExpiresAt(c) - now;
    const base = mpIsChallenger(c) ? MP.waitingLabel : mpLabel("incoming", "Incoming challenge");
    return Number.isFinite(left) && left > 0
      ? `${base} · ${mpLabel("expiresIn", "expires in")} ${mpTimeLeft(left)}` : base;
  }
  if (c.status === "active") {
    const mine = mpMyScore(c), other = mpOtherScore(c);
    const scores = `${(MP.yourScoreLabel || mpLabel("you", "You"))} ${mpFmtScore(c.game, mine)} · ${mpAt(mpOtherUsername(c))} ${mpFmtScore(c.game, other)}`;
    return mine == null ? `${mpLabel("activeStatus", "Live")} · ${scores}`
      : `${(MP.submittedText || mpLabel("waitingOpponent", "Waiting for your opponent…"))} · ${scores}`;
  }
  if (c.status === "completed") {
    const result = mpResult(c);
    const label = result === "win" ? MP.resultWinLabel
      : result === "lose" ? MP.resultLoseLabel : MP.resultDrawLabel;
    return `${label} · ${(MP.yourScoreLabel || mpLabel("you", "You"))} ${mpFmtScore(c.game, mpMyScore(c))} · ${mpAt(mpOtherUsername(c))} ${mpFmtScore(c.game, mpOtherScore(c))}`;
  }
  return mpLabel(c.status, c.status);
}
function mpHasOpenChallenge(c) {
  return mpState.challenges.some((o) => o.id !== c.id && o.game === c.game
    && ["pending", "active"].includes(o.status)
    && mpExpiresAt(o) > Date.now()
    && ((o.challenger_id === c.challenger_id && o.opponent_id === c.opponent_id)
      || (o.challenger_id === c.opponent_id && o.opponent_id === c.challenger_id)));
}
function mpCanRematch(c) {
  return Boolean(c && c.status === "completed" && mpState.enabled
    && mpState.rematchEnabled && !mpHasOpenChallenge(c));
}
function mpRenderLists() {
  const wrap = $("mpLists");
  if (!wrap) return;
  const now = Date.now();
  const effective = mpState.challenges.map((c) => (
    c.status === "pending" && mpExpiresAt(c) <= now
      ? { ...c, status: "expired" } : c));
  const groups = [
    [MP.incomingLabel, effective.filter((c) => c.status === "pending" && !mpIsChallenger(c))],
    [mpLabel("active", "Live now"), effective.filter((c) => c.status === "active")],
    [MP.outgoingLabel || mpLabel("outgoing", "Sent challenges"), effective.filter((c) => c.status === "pending" && mpIsChallenger(c))],
    [mpLabel("recent", "Recent results"),
      effective.filter((c) => ["completed", "declined", "expired", "cancelled"].includes(c.status))
],
  ].filter(([, rows]) => rows.length);
  wrap.replaceChildren();
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = mpLabel("empty", "No challenges yet — send one above.");
    wrap.append(empty);
    return;
  }
  for (const [title, rows] of groups) {
    const group = document.createElement("div");
    group.className = "mp-group";
    const heading = document.createElement("h3");
    heading.textContent = title;
    group.append(heading);
    for (const c of rows) {
      const row = document.createElement("div");
      row.className = "mp-row";
      const main = document.createElement("div");
      main.className = "mp-row-main";
      const strong = document.createElement("strong");
      strong.textContent = `${mpGameName(c.game)} ${mpLabel("vs", "vs")} ${mpAt(mpOtherUsername(c))}`;
      const span = document.createElement("span");
      span.textContent = mpStatusText(c);
      main.append(strong, span);
      row.append(main);
      const actions = document.createElement("div");
      actions.className = "mp-row-actions";
      const addButton = (label, action, className = "", plain = false) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = plain ? className : `game-btn ${className}`.trim();
        button.textContent = label;
        button.dataset.mpAction = action;
        button.dataset.mpId = c.id;
        button.disabled = mpState.busyIds.has(c.id);
        actions.append(button);
      };
      if (c.status === "pending" && !mpIsChallenger(c)) {
        addButton(MP.acceptLabel, "accept", "mp-accept");
        addButton(MP.declineLabel, "decline", "mp-decline");
      } else if (c.status === "pending" && mpIsChallenger(c)) {
        addButton(MP.cancelLabel || mpLabel("cancel", "Cancel"), "cancel", "mp-cancel");
      } else if (c.status === "active") {
        addButton(mpLabel("open", "Open"), "open");
      } else if (mpCanRematch(c)) {
        addButton(RM.label, "rematch", "mp-rematch", true);
      }
      if (actions.children.length) row.append(actions);
      group.append(row);
    }
    wrap.append(group);
  }
}
function mpRenderLive() {
  const live = $("mpLive");
  if (!live) return;
  const c = mpState.current;
  const invite = mpState.invite;
  if ((!c || mpState.phase === "idle" || mpState.dismissedId === c.id)
      && invite && currentGame !== "hub" && mpState.dismissedInviteId !== invite.id) {
    live.hidden = false;
    delete live.dataset.result;
    $("mpLiveTitle").textContent = `${MP.incomingLabel}: ${mpGameName(invite.game)} ${mpLabel("vs", "vs")} ${mpAt(mpOtherUsername(invite))}`;
    $("mpLiveStatus").textContent = mpStatusText(invite);
    $("mpLiveScores").replaceChildren();
    $("mpLiveFinish").hidden = true;
    $("mpRetrySubmit").hidden = true;
    $("mpLiveRematch").hidden = true;
    $("mpLiveAccept").hidden = false;
    $("mpLiveAccept").textContent = MP.acceptLabel;
    $("mpLiveDecline").hidden = false;
    $("mpLiveDecline").textContent = MP.declineLabel;
    $("mpLiveDismiss").hidden = false;
    $("mpLiveDismiss").textContent = mpLabel("dismiss", "Dismiss");
    return;
  }
  $("mpLiveAccept").hidden = true;
  $("mpLiveDecline").hidden = true;
  if (!c || mpState.phase === "idle" || mpState.dismissedId === c.id) {
    live.hidden = true;
    return;
  }
  live.hidden = false;
  const now = Date.now();
  $("mpLiveTitle").textContent = `${mpGameName(c.game)} ${mpLabel("vs", "vs")} ${mpAt(mpOtherUsername(c))}`;
  let status = mpState.notice || "";
  if (c.status === "completed") status = mpStatusText(c) + (mpState.notice ? ` · ${mpState.notice}` : "");
  else if (["declined", "expired", "cancelled"].includes(c.status)) status = mpLabel(c.status, c.status);
  else if (mpState.phase === "countdown") {
    status = `${MP.startingLabel} ${mpTimeLeft(mpState.startsAt - now)}`;
  } else if (mpState.phase === "playing") {
    status = `${MP.liveLabel || mpLabel("playing", "Live")} · ${mpLabel("endsIn", "ends in")} ${mpTimeLeft(mpState.deadlineAt - now)}`;
    if (mpOtherScore(c) != null) status += ` · ${mpAt(mpOtherUsername(c))} ${mpFmtScore(c.game, mpOtherScore(c))}`;
  } else if (mpState.phase === "waiting") {
    status = mpState.submitError
      ? `${(MP.unavailableText || mpLabel("unavailable", "Challenges are unavailable right now."))} ${mpState.submitError}`
      : (MP.submittedText || mpLabel("waitingOpponent", "Score in — waiting for your opponent…"));
    if (!mpState.submitError && mpState.submittedAt
        && now - mpState.submittedAt > (Number(MP.scoreWaitMs) || Infinity)) {
      status += ` ${mpLabel("scoreWait", "Still waiting — the result lands here as soon as they finish.")}`;
    }
  } else if (mpState.phase === "done") status = mpStatusText(c);
  $("mpLiveStatus").textContent = status;
  const scores = $("mpLiveScores");
  scores.replaceChildren(...[
    [(MP.yourScoreLabel || mpLabel("you", "You")), mpMyScore(c)],
    [mpAt(mpOtherUsername(c)), mpOtherScore(c)],
  ].map(([label, score]) => {
    const box = document.createElement("div");
    box.className = "mp-score";
    const small = document.createElement("small");
    small.textContent = label;
    const strong = document.createElement("strong");
    strong.textContent = mpFmtScore(c.game, score);
    box.append(small, strong);
    return box;
  }));
  $("mpLiveFinish").hidden = mpState.phase !== "playing";
  $("mpLiveFinish").textContent = MP.finishLabel || mpLabel("finish", "Finish and submit score");
  $("mpRetrySubmit").hidden = !(mpState.pendingScore && mpState.submitError);
  $("mpRetrySubmit").textContent = mpLabel("retryScore", "Retry score");
  $("mpLiveDismiss").hidden = ["countdown", "playing"].includes(mpState.phase);
  $("mpLiveDismiss").textContent = mpLabel("dismiss", "Dismiss");
  $("mpLiveRematch").hidden = !mpCanRematch(c);
  $("mpLiveRematch").textContent = RM.label;
  $("mpLiveRematch").disabled = mpState.busyIds.has(c.id);
  const result = mpResult(c);
  if (result) live.dataset.result = result; else delete live.dataset.result;
}
function mpRenderAll() {
  mpSyncPanelVisibility();
  mpRenderLists();
  mpRenderLive();
}
function mpSetBackEnabled() {
  const back = $("gamesBackBtn");
  if (back) back.disabled = ["countdown", "playing"].includes(mpState.phase);
}
function mpStopGame(game) {
  if (game === "typing") {
    clearInterval(typing.timer);
    typing.finished = true;
    $("typingInput").disabled = true;
    $("typingDuration").disabled = false;
  } else if (game === "reaction") cancelReactionWait();
  else if (game === "trivia") { trivia.locked = true; clearInterval(trivia.timer); mpState.holdTriviaNext = true; }
  else if (game === "memory") { memory.done = true; memory.lock = true; clearInterval(memory.timer); }
  else if (game === "merge") { merge.over = true; merge.animating = false; merge.generation++; }
  else if (game === "snake") { snakeStop(); snake.paused = false; $("snakePause").textContent = "Pause"; }
  else if (game === "mines") { mines.over = true; clearInterval(mines.timer); }
  else if (game === "word") word.over = true;
}
function mpCurrentScore(game) {
  if (game === "typing") return typing.startedAt ? typingStats().wpm : 0;
  if (game === "reaction") {
    return reaction.results.length ? reaction.results[reaction.results.length - 1]
      : Number(MP.reactionFoulMs) || 9999;
  }
  if (game === "trivia") return trivia.score;
  if (game === "memory") return memory.pairs * 10;
  if (game === "merge") return merge.score;
  if (game === "snake") return snake.score;
  if (game === "mines") return mines.revealed;
  if (game === "word") {
    const best = word.guesses.reduce((top, guess) => Math.max(top,
      [...guess].filter((char, i) => char === word.secret[i]).length), 0);
    return best * 10;
  }
  return 0;
}
function mpFinish(game, score) {
  if (!mpIsPlaying(game)) return false;
  const challenge = mpState.current;
  mpState.suppressOverlayGame = game;
  mpState.phase = "waiting";
  mpState.notice = "";
  const value = Math.max(0, Math.round(Number(score) || 0));
  mpState.pendingScore = { id: challenge.id, game, score: value };
  mpState.submittedAt = Date.now();
  mpState.localScores.set(challenge.id, value);
  mpClearSeed(game);
  if (game === "typing") $("typingDuration").disabled = false;
  mpSetBackEnabled();
  mpRenderAll();
  void mpSubmitPending();
  return true;
}
function mpTimeout() {
  mpFinishNow(mpLabel("timeUp", "Time up — submitting your current score."));
}
function mpFinishNow(notice = "") {
  if (mpState.phase !== "playing" || !mpState.current) return;
  const game = mpState.current.game;
  mpState.notice = notice;
  if (game === "typing" && typing.startedAt && !typing.finished) {
    finishTyping(); // captures WPM through the normal finish path
    return;
  }
  const score = mpCurrentScore(game);
  mpStopGame(game);
  mpFinish(game, score);
}
async function mpSubmitPending() {
  const pending = mpState.pendingScore;
  if (!pending || mpState.submitting || !mpState.supabase) return;
  mpState.submitting = true;
  mpState.submitError = "";
  try {
    const { data, error } = await mpState.supabase.rpc(
      mpRpcName("submitGameChallengeScore"),
      { p_challenge_id: pending.id, p_score: pending.score });
    if (error) throw error;
    mpState.submittedIds.add(pending.id);
    if (mpState.pendingScore?.id === pending.id) mpState.pendingScore = null;
    const returned = mpParseChallenge(data);
    if (returned) {
      mpMergeChallenge(returned);
      if (returned.status !== "active") mpHandleTerminal(returned);
    }
  } catch (error) {
    mpState.submitError = error?.message || String(error || "");
  } finally {
    mpState.submitting = false;
    mpRenderAll();
    void mpRefresh();
  }
}
function mpHandleTerminal(challenge) {
  if (!challenge || mpState.current?.id !== challenge.id) return;
  const wasBusy = ["countdown", "playing"].includes(mpState.phase);
  mpState.current = { ...mpState.current, ...challenge };
  mpState.phase = "done";
  mpState.notice = "";
  mpClearSeed(challenge.game);
  if (wasBusy) mpStopGame(challenge.game);
  if (challenge.game === "typing") $("typingDuration").disabled = false;
  mpSetBackEnabled();
  mpRenderAll();
}
function mpStartChallengeGame() {
  const challenge = mpState.current;
  if (!challenge || mpState.phase !== "countdown") return;
  const game = challenge.game;
  mpState.phase = "playing";
  mpState.notice = "";
  mpSeedFor(challenge);
  mpState.starting = true;
  try {
    hideGameOverlay(game);
    if (game === "typing") {
      const select = $("typingDuration");
      const wanted = String(Number(MP.typingDurationSeconds) || 30);
      if ([...select.options].some((option) => option.value === wanted)) select.value = wanted;
      select.disabled = true;
      resetTyping(true);
      centreGameStage(game);
      focusTyping();
    } else if (game === "reaction") {
      reaction.results = [];
      renderReaction();
      cancelReactionWait();
      setReactionPad("idle", "Tap to start", "Then wait for green…");
      $("reactionPad").click();
      centreGameStage(game);
    } else if (game === "word") {
      const secret = wordBank[Math.floor(mpRng("word")() * wordBank.length)];
      wordStart(secret, mpLabel("activeStatus", "Live"));
      centreGameStage(game);
    } else if (game === "trivia") { $("triviaStart").click(); centreGameStage(game); }
    else if (game === "memory") { memoryStart(); centreGameStage(game); }
    else if (game === "merge") { mergeStart(); centreGameStage(game); }
    else if (game === "snake") { $("snakeStart").click(); centreGameStage(game); }
    else if (game === "mines") {
      mines.flagMode = false;
      $("minesFlag").textContent = "🚩 Flag: off";
      minesStart();
      centreGameStage(game);
    }
  } finally {
    mpState.starting = false;
  }
  mpSetBackEnabled();
  mpRenderAll();
}
const MP_SUPPORTED_GAMES = new Set(MP.games);
function mpAdoptActive(challenge) {
  if (!challenge || challenge.status !== "active" || !MP_SUPPORTED_GAMES.has(challenge.game)) return;
  if (mpState.current?.id === challenge.id
      && ["countdown", "playing", "waiting"].includes(mpState.phase)) {
    mpState.current = { ...mpState.current, ...challenge };
    mpRenderAll();
    return;
  }
  if (["countdown", "playing"].includes(mpState.phase)) return; // one at a time
  mpState.current = challenge;
  if (mpState.dismissedId !== challenge.id) mpState.dismissedId = null;
  mpState.notice = "";
  mpState.submitError = "";
  mpState.startsAt = challenge.starts_at ? Date.parse(challenge.starts_at)
    : Date.now() + (Number(MP.startDelayMs) || 0);
  mpState.deadlineAt = mpState.startsAt + mpDurationMs(challenge.game);
  if (mpMyScore(challenge) != null || mpState.submittedIds.has(challenge.id)) {
    mpState.phase = "waiting";
    mpSetBackEnabled();
    mpRenderAll();
    return;
  }
  if (Date.now() > mpState.deadlineAt) {
    // Joined after the window closed (reload / late open): best-effort 0.
    mpState.phase = "waiting";
    const value = challenge.game === "reaction" ? Number(MP.reactionFoulMs) || 9999 : 0;
    mpState.pendingScore = { id: challenge.id, game: challenge.game, score: value };
    mpState.submittedAt = Date.now();
    mpState.localScores.set(challenge.id, value);
    mpSetBackEnabled();
    mpRenderAll();
    void mpSubmitPending();
    return;
  }
  mpState.phase = "countdown";
  selectGame(challenge.game);
  hideGameOverlay(challenge.game);
  mpSetBackEnabled();
  mpRenderAll();
  if (Date.now() >= mpState.startsAt) mpStartChallengeGame();
}
async function mpCheckSetting() {
  let enabled = true; // fallback: enabled when unset/unreadable
  let rematchEnabled = true;
  try {
    const keys = [SITE_SETTING_KEYS.gamesMultiplayerEnabled,
      SITE_SETTING_KEYS.gamesRematchEnabled];
    const { data, error } = await mpState.supabase.from(TABLES.siteSettings)
      .select("key,value").in("key", keys);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const on = !(row.value === false || row.value === "false" || row.value === "0");
        if (row.key === keys[0]) enabled = on;
        if (row.key === keys[1]) rematchEnabled = on;
      }
    }
  } catch { /* keep fallback */ }
  mpState.enabled = enabled;
  mpState.rematchEnabled = rematchEnabled;
  mpSyncPanelVisibility();
  return enabled;
}
async function mpRefresh() {
  if (!mpState.signedIn || !mpState.supabase) return;
  if (mpState.refreshing) { mpState.refreshQueued = true; return; }
  mpState.refreshing = true;
  try {
    const enabled = await mpCheckSetting();
    const hasCurrent = Boolean(mpState.current
      && ["countdown", "playing", "waiting"].includes(mpState.phase));
    if (!enabled && !hasCurrent) { mpRenderAll(); return; }
    const { data, error } = await mpState.supabase.rpc(
      mpRpcName("listGameChallenges"));
    if (error) throw error;
    mpState.challenges = mpParseList(data)
      .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
    if (mpState.current) {
      const fresh = mpState.challenges.find((c) => c.id === mpState.current.id);
      if (fresh) {
        mpState.current = { ...mpState.current, ...fresh };
        if (fresh.status !== "active"
            && ["countdown", "playing", "waiting"].includes(mpState.phase)) {
          mpHandleTerminal(fresh);
        }
      }
    }
    mpState.invite = mpState.challenges.find((c) => c.status === "pending"
      && !mpIsChallenger(c) && mpExpiresAt(c) > Date.now()) || null;
    if (!["countdown", "playing"].includes(mpState.phase)) {
      const actives = mpState.challenges.filter((c) => c.status === "active")
        .sort((a, b) => Date.parse(a.starts_at || 0) - Date.parse(b.starts_at || 0));
      const next = actives.find((c) => mpMyScore(c) == null && !mpState.submittedIds.has(c.id))
        || actives.find((c) => mpState.dismissedId !== c.id);
      if (next) mpAdoptActive(next);
    }
    mpRenderAll();
  } catch (error) {
    if (currentGame === "hub") {
      mpSetStatus(`${(MP.unavailableText || mpLabel("unavailable", "Challenges are unavailable right now."))} ${error?.message || ""}`.trim(), true);
    }
  } finally {
    mpState.refreshing = false;
    if (mpState.refreshQueued) {
      mpState.refreshQueued = false;
      void mpRefresh();
    }
  }
}
function mpScheduleRefresh() {
  clearTimeout(mpState.refreshTimer);
  mpState.refreshTimer = setTimeout(() => void mpRefresh(), 250);
}
async function mpRespond(challenge, accept) {
  if (!challenge || mpState.busyIds.has(challenge.id)) return;
  if (accept && !mpState.enabled) {
    mpSetStatus((MP.unavailableText || mpLabel("unavailable", "Challenges are unavailable right now.")), true);
    return;
  }
  mpState.busyIds.add(challenge.id);
  mpRenderLists();
  try {
    const { data, error } = await mpState.supabase.rpc(
      mpRpcName("respondGameChallenge"),
      { p_challenge_id: challenge.id, p_accept: accept });
    if (error) throw error;
    const returned = mpParseChallenge(data);
    if (returned) mpMergeChallenge(returned);
    mpSetStatus(accept ? mpLabel("accepted", "Accepted — get ready!") : "");
    await mpRefresh();
    const fresh = mpState.challenges.find((c) => c.id === challenge.id) || returned;
    if (accept && fresh?.status === "active") mpAdoptActive(fresh);
  } catch (error) {
    mpSetStatus(error?.message || (MP.unavailableText || mpLabel("unavailable", "Challenges are unavailable right now.")), true);
  } finally {
    mpState.busyIds.delete(challenge.id);
    mpRenderAll();
  }
}
async function mpRematch(challenge) {
  if (!challenge || mpState.busyIds.has(challenge.id)) return;
  if (!mpState.enabled || !mpState.rematchEnabled) {
    mpSetStatus(RM.unavailableText, true);
    return;
  }
  mpState.busyIds.add(challenge.id);
  mpRenderAll();
  try {
    const { data, error } = await mpState.supabase.rpc(
      mpRpcName("createGameChallenge"),
      { p_opponent_username: String(mpOtherUsername(challenge) || "").replace(/^@+/, ""),
        p_game: challenge.game });
    if (error) throw error;
    const returned = mpParseChallenge(data);
    if (returned) {
      mpMergeChallenge(returned);
      // Count the rematch; the challenge itself is already sent, so a
      // counting hiccup never turns a sent rematch into an error.
      try {
        await mpState.supabase.rpc(mpRpcName("recordGameRematch"),
          { p_source_challenge_id: challenge.id, p_new_challenge_id: returned.id });
      } catch { /* counter only */ }
    }
    mpState.notice = RM.sentText;
    mpSetStatus(RM.sentText);
    await mpRefresh();
  } catch (error) {
    mpState.notice = `${RM.failedText} ${error?.message || ""}`.trim();
    mpSetStatus(mpState.notice, true);
  } finally {
    mpState.busyIds.delete(challenge.id);
    mpRenderAll();
  }
}
function mpRenderPanelChrome() {
  $("mpTitle").textContent = MP.title;
  $("mpIntro").textContent = MP.intro;
  $("mpGameLabel").textContent = mpLabel("game", "Game");
  $("mpUsernameLabel").textContent = mpLabel("opponent", "Opponent");
  $("mpUsername").placeholder = MP.usernamePlaceholder;
  $("mpChallengeBtn").textContent = MP.challengeLabel;
  const select = $("mpGameSelect");
  const games = MP.games.filter((game) => GAMES.meta?.[game] && MP_SUPPORTED_GAMES.has(game));
  select.replaceChildren(...games.map((game) => {
    const option = document.createElement("option");
    option.value = game;
    option.textContent = mpGameName(game);
    return option;
  }));
}
$("mpForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!mpState.enabled || !mpState.supabase) return;
  const username = $("mpUsername").value.trim().replace(/^@+/, "");
  const game = $("mpGameSelect").value;
  if (!username) { mpSetStatus(mpLabel("enterUsername", "Enter your opponent's @username."), true); return; }
  if (presenceLabel.replace(/^@+/, "").toLowerCase() === username.toLowerCase()) {
    mpSetStatus(mpLabel("selfChallenge", "You cannot challenge yourself."), true);
    return;
  }
  const button = $("mpChallengeBtn");
  button.disabled = true;
  mpSetStatus("");
  try {
    const { data, error } = await mpState.supabase.rpc(
      mpRpcName("createGameChallenge"),
      { p_opponent_username: username, p_game: game });
    if (error) throw error;
    const returned = mpParseChallenge(data);
    if (returned) mpMergeChallenge(returned);
    $("mpUsername").value = "";
    mpSetStatus(`${MP.sentText || mpLabel("sent", "Challenge sent.")} ${MP.waitingLabel}`);
    await mpRefresh();
  } catch (error) {
    mpSetStatus(`${MP.failedText || ""} ${error?.message || ""}`.trim()
      || (MP.unavailableText || mpLabel("unavailable", "Challenges are unavailable right now.")), true);
  } finally {
    button.disabled = false;
    mpRenderAll();
  }
});
$("mpLists")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mp-action]");
  if (!button) return;
  const challenge = mpState.challenges.find((c) => c.id === button.dataset.mpId);
  if (!challenge) return;
  if (button.dataset.mpAction === "rematch") void mpRematch(challenge);
  else if (button.dataset.mpAction === "accept") void mpRespond(challenge, true);
  else if (button.dataset.mpAction === "decline" || button.dataset.mpAction === "cancel") {
    void mpRespond(challenge, false);
  } else if (button.dataset.mpAction === "open") {
    if (["countdown", "playing"].includes(mpState.phase)
        && mpState.current?.id !== challenge.id) {
      mpSetStatus(mpLabel("playing", "Finish your live challenge first."), true);
      return;
    }
    mpState.dismissedId = null;
    if (mpMyScore(challenge) != null) {
      mpState.current = challenge;
      mpState.phase = "waiting";
      selectGame(challenge.game);
      hideGameOverlay(challenge.game);
      mpRenderAll();
    } else mpAdoptActive(challenge);
  }
});
$("mpLiveFinish")?.addEventListener("click", () => mpFinishNow());
$("mpLiveAccept")?.addEventListener("click", () => {
  if (mpState.invite) void mpRespond(mpState.invite, true);
});
$("mpLiveDecline")?.addEventListener("click", () => {
  if (mpState.invite) void mpRespond(mpState.invite, false);
});
$("mpRetrySubmit")?.addEventListener("click", () => void mpSubmitPending());
$("mpLiveRematch")?.addEventListener("click", () => {
  if (mpState.current) void mpRematch(mpState.current);
});
$("mpLiveDismiss")?.addEventListener("click", () => {
  if ((!mpState.current || mpState.phase === "idle") && mpState.invite) {
    mpState.dismissedInviteId = mpState.invite.id;
    mpRenderLive();
    return;
  }
  if (!mpState.current) return;
  mpState.dismissedId = mpState.current.id;
  mpState.phase = "idle";
  mpState.current = null;
  mpState.notice = "";
  mpSetBackEnabled();
  mpRenderAll();
});
/* While a challenge owns a game, its restart/setup controls are locked so
   a run cannot be reset mid-challenge; play controls stay live. */
const MP_BLOCKED_CONTROLS = new Set(["typingRestart", "typingNew", "reactionReset",
  "wordSolo", "triviaStart", "memoryStart", "mergeStart", "snakeStart",
  "snakePause", "minesStart", "gamesBackBtn"]);
document.addEventListener("click", (event) => {
  if (event.target.closest("#triviaStart")) mpState.holdTriviaNext = false;
  if (mpState.starting || !["countdown", "playing"].includes(mpState.phase)) return;
  const blocked = event.target.closest("[data-open-game], .game-overlay-main, .game-overlay-alt, .game-overlay-home")
    || (event.target.closest("button") && MP_BLOCKED_CONTROLS.has(event.target.closest("button").id))
    || event.target.closest("#wordDuelForm button");
  if (!blocked) return;
  event.preventDefault();
  event.stopPropagation();
}, true);
document.addEventListener("change", (event) => {
  if (["countdown", "playing"].includes(mpState.phase) && event.target.id === "typingDuration") {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
document.addEventListener("submit", (event) => {
  if (["countdown", "playing"].includes(mpState.phase) && event.target.id === "wordDuelForm") {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void mpRefresh();
});
setInterval(() => {
  if (!mpState.current) return;
  if (mpState.phase === "countdown" && Date.now() >= mpState.startsAt) mpStartChallengeGame();
  else if (mpState.phase === "playing" && Date.now() >= mpState.deadlineAt) mpTimeout();
  else if (["countdown", "playing"].includes(mpState.phase)) {
    const remaining = mpState.phase === "countdown"
      ? mpState.startsAt - Date.now() : mpState.deadlineAt - Date.now();
    const second = Math.ceil(remaining / 1000);
    if (second !== mpState.lastCountdownSecond) {
      mpState.lastCountdownSecond = second;
      mpRenderLive();
    }
  }
}, 250);
async function mpInit() {
  mpRenderPanelChrome();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return; // signed out: panel stays hidden, solo untouched
    mpState.supabase = supabase;
    mpState.userId = session.user.id;
    mpState.signedIn = true;
    await mpRefresh();
    try {
      const base = CHANNELS?.gameChallengesLive || "game-challenges-live";
      mpState.channel = supabase.channel(`${base}:${mpState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public", table: mpTableName() },
          (payload) => {
            const row = payload?.new?.id ? payload.new : payload?.old;
            if (row && row.challenger_id && row.opponent_id
                && row.challenger_id !== mpState.userId
                && row.opponent_id !== mpState.userId) return;
            if (payload?.new?.id) mpMergeChallenge(payload.new);
            if (mpState.current && payload?.new?.id === mpState.current.id
                && payload.new.status !== "active"
                && ["countdown", "playing", "waiting"].includes(mpState.phase)) {
              mpHandleTerminal(payload.new);
            }
            mpRenderAll();
            mpScheduleRefresh();
          })
        .subscribe();
    } catch { /* polling fallback below covers realtime failure */ }
    const refreshMs = Math.max(1000, Number(MP.refreshMs) || 4000);
    mpState.pollTimer = setInterval(() => {
      if (!document.hidden || ["countdown", "playing", "waiting"].includes(mpState.phase)) {
        void mpRefresh();
      }
    }, refreshMs);
  } catch {
    // Challenges are additive: never break solo games over them.
  }
}
void mpInit();

/* ---------- Weekly tournaments (hub panel) ----------
   One tournament per scored game (the multiplayer game list), Monday to
   Sunday. Entering is one row; rank comes from the best real game score
   that week, computed server-side from game_events. Copy/config central
   in GAMES.tournament; visuals in styles/games.css. */
const TN = GAMES.tournament;
const tnLabel = (key) => TN.labels[key] || key;
const tnState = {
  enabled: false, signedIn: false, userId: null, supabase: null,
  game: MP.games[0], weekStart: null, weekEnd: null, total: 0,
  entries: [], myEntry: null, busy: false, loading: false,
  refreshTimer: null, channel: null,
};
const tnGames = () => MP.games.filter((game) => GAMES.meta?.[game]);
function tnSyncPanelVisibility() {
  const panel = $("tnPanel");
  if (panel) panel.hidden = !(tnState.enabled && tnState.signedIn && currentGame === "hub");
  if (tnState.enabled && tnState.signedIn && currentGame === "hub") tnScheduleRefresh();
}
function tnSetStatus(message, isError = false) {
  tnState.notice = message || "";
  tnState.noticeError = Boolean(isError);
  const el = $("tnStatus");
  if (!el) return;
  el.textContent = tnState.notice;
  el.classList.toggle("is-error", tnState.noticeError);
}
function tnFmtDate(iso) {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN",
    { day: "numeric", month: "short" });
}
function tnRenderTabs() {
  const wrap = $("tnTabs");
  if (!wrap) return;
  wrap.replaceChildren(...tnGames().map((game) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "tn-tab";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(game === tnState.game));
    tab.classList.toggle("is-active", game === tnState.game);
    tab.textContent = mpGameName(game);
    tab.addEventListener("click", () => {
      if (tnState.game === game || tnState.loading) return;
      tnState.game = game;
      tnState.entries = [];
      tnState.myEntry = null;
      tnSetStatus("");
      tnRender();
      void tnLoad(false);
    });
    return tab;
  }));
}
function tnRender() {
  tnRenderTabs();
  $("tnTitle").textContent = TN.title;
  $("tnIntro").textContent = TN.intro;
  const week = $("tnWeek");
  week.textContent = tnState.weekStart
    ? `${tnLabel("weekOf")} ${tnFmtDate(tnState.weekStart)} ${tnLabel("to")} ${tnFmtDate(tnState.weekEnd)}`
    : "";
  const entered = Boolean(tnState.myEntry);
  const enterBtn = $("tnEnter");
  enterBtn.textContent = entered ? tnLabel("entered") : tnLabel("enter");
  enterBtn.disabled = entered || tnState.busy;
  $("tnPlay").textContent = `${tnLabel("play")} ${mpGameName(tnState.game)}`;
  const withdraw = $("tnWithdraw");
  withdraw.hidden = !entered;
  withdraw.textContent = tnLabel("withdraw");
  withdraw.disabled = tnState.busy;
  const list = $("tnList");
  list.replaceChildren();
  if (!tnState.entries.length && !tnState.loading) {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = tnLabel("empty");
    list.append(empty);
  }
  for (const entry of tnState.entries) {
    const row = document.createElement("div");
    row.className = "tn-row";
    if (entry.isYou) row.classList.add("is-you");
    const rank = document.createElement("span");
    rank.className = "tn-rank";
    rank.textContent = `#${entry.rank}`;
    const name = document.createElement("strong");
    name.className = "tn-name";
    name.textContent = entry.username || "@player";
    const detail = document.createElement("span");
    detail.className = "tn-detail";
    detail.textContent = entry.bestScore == null
      ? tnLabel("noScore")
      : `${tnLabel("best")} ${mpFmtScore(tnState.game, entry.bestScore)}`;
    row.append(rank, name, detail);
    list.append(row);
  }
  $("tnShowing").textContent = ""; // PUBLIC_COUNTS: no public entrant total
  const more = $("tnLoadMore");
  more.hidden = tnState.entries.length >= tnState.total;
  more.textContent = tnLabel("loadMore");
  more.disabled = tnState.loading;
  if (tnState.notice) {
    const el = $("tnStatus");
    el.textContent = tnState.notice;
    el.classList.toggle("is-error", tnState.noticeError);
  } else if (entered && tnState.myEntry) {
    const mine = tnState.myEntry;
    const el = $("tnStatus");
    el.textContent = `${tnLabel("yourRank")} #${mine.rank} · ${mine.bestScore == null
      ? tnLabel("noScore")
      : `${tnLabel("best")} ${mpFmtScore(tnState.game, mine.bestScore)}`}`;
    el.classList.remove("is-error");
  }
}
async function tnLoad(append) {
  if (!tnState.supabase || tnState.loading) return;
  tnState.loading = true;
  try {
    const offset = append ? tnState.entries.length : 0;
    const { data, error } = await tnState.supabase.rpc(
      RPCS.gameTournamentLeaderboard,
      { p_game: tnState.game, p_limit: TN.pageSize, p_offset: offset });
    if (error) throw error;
    const board = typeof data === "string" ? JSON.parse(data) : data;
    if (board?.game !== tnState.game) return; // stale tab switch
    tnState.weekStart = board.weekStart;
    tnState.weekEnd = board.weekEnd;
    tnState.total = Number(board.total) || 0;
    tnState.myEntry = board.myEntry || null;
    tnState.entries = append
      ? [...tnState.entries, ...(board.entries || [])]
      : (board.entries || []);
  } catch {
    if (!append) tnSetStatus(tnLabel("unavailable"), true);
  } finally {
    tnState.loading = false;
    tnRender();
    if (!tnState.noticeError) tnState.notice = "";
  }
}
function tnScheduleRefresh() {
  clearTimeout(tnState.refreshTimer);
  tnState.refreshTimer = setTimeout(() => void tnLoad(false), 400);
}
function tnOnGameRecorded(game) {
  if (tnState.signedIn && tnGames().includes(game)) tnScheduleRefresh();
}
$("tnEnter")?.addEventListener("click", async () => {
  if (!tnState.supabase || tnState.busy || tnState.myEntry || !tnState.weekStart) return;
  tnState.busy = true;
  tnRender();
  try {
    const { error } = await tnState.supabase.from(TABLES.gameTournamentEntries)
      .insert({ week_start: tnState.weekStart, game: tnState.game, user_id: tnState.userId });
    if (error && error.code !== "23505") throw error; // already entered is fine
    tnSetStatus(tnLabel("enteredText"));
  } catch {
    tnSetStatus(tnLabel("enterFailed"), true);
  } finally {
    tnState.busy = false;
    await tnLoad(false);
  }
});
$("tnWithdraw")?.addEventListener("click", async () => {
  if (!tnState.supabase || tnState.busy || !tnState.weekStart) return;
  tnState.busy = true;
  tnRender();
  try {
    const { error } = await tnState.supabase.from(TABLES.gameTournamentEntries)
      .delete()
      .eq("week_start", tnState.weekStart)
      .eq("game", tnState.game)
      .eq("user_id", tnState.userId);
    if (error) throw error;
    tnSetStatus(tnLabel("withdrawnText"));
  } catch {
    tnSetStatus(tnLabel("withdrawFailed"), true);
  } finally {
    tnState.busy = false;
    await tnLoad(false);
  }
});
$("tnPlay")?.addEventListener("click", () => selectGame(tnState.game));
$("tnLoadMore")?.addEventListener("click", () => void tnLoad(true));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && tnState.signedIn && currentGame === "hub") tnScheduleRefresh();
});
async function tnInit() {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return; // signed out: panel stays hidden
    tnState.supabase = supabase;
    tnState.userId = session.user.id;
    tnState.signedIn = true;
    let enabled = true; // fallback: enabled when unset/unreadable
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesTournamentsEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false" || data.value === "0");
      }
    } catch { /* keep fallback */ }
    tnState.enabled = enabled;
    tnSyncPanelVisibility();
    if (!enabled) return;
    tnRender();
    await tnLoad(false);
    try {
      const base = CHANNELS?.gameTournamentsLive || "game-tournaments-live";
      tnState.channel = supabase.channel(`${base}:${tnState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public", table: TABLES.gameTournamentEntries },
          () => tnScheduleRefresh())
        .subscribe();
    } catch { /* refresh on hub return / visibility covers it */ }
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") void tnLoad(false);
    }, Math.max(5000, Number(TN.refreshMs) || 30000));
  } catch {
    // Tournaments are additive: never break solo games over them.
  }
}
void tnInit();

/* ---------- Daily streaks (hub line + per-game card text) ----------
   Consecutive IST days played, computed server-side from game_events
   (my_game_streak RPC); longest ever only grows. Copy central in
   GAMES.streaks; plain text only, no new bubbles. */
const ST = GAMES.streaks;
const streakState = { enabled: false, signedIn: false, data: null, loading: false };
function streakSyncVisibility() {
  const el = $("gamesStreak");
  if (el) el.hidden = !(streakState.enabled && streakState.signedIn
    && currentGame === "hub" && streakState.data);
  document.querySelectorAll(".hub-streak").forEach((node) => {
    node.hidden = !(streakState.enabled && streakState.signedIn
      && node.textContent);
  });
}
function streakRender() {
  const el = $("gamesStreak");
  const data = streakState.data;
  if (el && data) {
    const current = Number(data.current) || 0;
    const longest = Number(data.longest) || 0;
    const parts = [ST.labels.title];
    if (current > 0) {
      parts.push(current === 1 ? ST.labels.currentOne
        : ST.labels.current.replace("{count}", String(current)));
    }
    if (longest > 0) {
      parts.push(longest === 1 ? ST.labels.longestOne
        : ST.labels.longest.replace("{count}", String(longest)));
    }
    parts.push(data.playedToday ? ST.labels.playedToday
      : current > 0 ? ST.labels.playToday : ST.labels.startToday);
    el.textContent = parts.join(" · ");
  }
  const perGame = new Map((data?.games || [])
    .map((entry) => [entry.game, entry]));
  document.querySelectorAll("[data-open-game]").forEach((card) => {
    const node = card.querySelector(".hub-streak");
    if (!node) return;
    const entry = perGame.get(card.dataset.openGame);
    const current = Number(entry?.current) || 0;
    node.textContent = current > 0
      ? (current === 1 ? ST.labels.perGameOne
        : ST.labels.perGame.replace("{count}", String(current)))
      : "";
  });
  streakSyncVisibility();
}
async function streakLoad() {
  if (!streakState.signedIn || streakState.loading) return;
  streakState.loading = true;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(RPCS.myGameStreak);
    if (error) {
      // Turned off (or unavailable): hide quietly, games unaffected.
      streakState.enabled = false;
      streakState.data = null;
    } else {
      streakState.enabled = true;
      streakState.data = data;
    }
    streakRender();
  } catch { /* streaks are additive */ }
  finally { streakState.loading = false; }
}
function streakOnGameRecorded() { void streakLoad(); }
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    streakState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesStreaksEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false"
          || data.value === "0");
      }
    } catch { /* keep fallback */ }
    streakState.enabled = enabled;
    if (enabled) await streakLoad();
    else streakSyncVisibility();
  } catch { /* streaks are additive */ }
})();

/* ---------- Personal bests (hub line + per-game card text) ----------
   Best score + plays per game from game_events (my_game_personal_bests
   RPC); stored record only improves/grows. Copy central in
   GAMES.personalBests; plain text only, no new bubbles. */
const PB = GAMES.personalBests;
const bestsState = { enabled: false, signedIn: false, data: null, loading: false };
function bestsSyncVisibility() {
  const el = $("gamesBests");
  if (el) el.hidden = !(bestsState.enabled && bestsState.signedIn
    && currentGame === "hub" && bestsState.data
    && Number(bestsState.data.totalPlays) > 0);
  document.querySelectorAll(".hub-best").forEach((node) => {
    node.hidden = !(bestsState.enabled && bestsState.signedIn
      && node.textContent);
  });
}
function bestsRender() {
  const data = bestsState.data;
  const el = $("gamesBests");
  if (el && data) {
    const games = (data.games || []).filter((entry) => Number(entry.plays) > 0);
    const template = games.length === 1 ? PB.labels.hubOne : PB.labels.hub;
    el.textContent = `${PB.labels.title} · ${template
      .replace("{plays}", String(Number(data.totalPlays) || 0))
      .replace("{games}", String(games.length))}`;
  }
  const perGame = new Map((data?.games || [])
    .map((entry) => [entry.game, entry]));
  document.querySelectorAll("[data-open-game]").forEach((card) => {
    const node = card.querySelector(".hub-best");
    if (!node) return;
    const entry = perGame.get(card.dataset.openGame);
    const plays = Number(entry?.plays) || 0;
    if (!plays) { node.textContent = ""; return; }
    const meta = GAMES.meta[card.dataset.openGame] || {};
    if (entry.best == null) {
      node.textContent = PB.labels.cardNoBest
        .replace("{plays}", String(plays));
      return;
    }
    const best = Number(entry.best);
    const template = plays === 1 ? PB.labels.cardOne : PB.labels.card;
    node.textContent = template
      .replace("{best}", String(Number.isInteger(best) ? best : Math.round(best * 10) / 10))
      .replace("{unit}", meta.unit || "")
      .replace("{plays}", String(plays));
  });
  bestsSyncVisibility();
}
async function bestsLoad() {
  if (!bestsState.signedIn || bestsState.loading) return;
  bestsState.loading = true;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(RPCS.myGamePersonalBests);
    if (error) {
      bestsState.enabled = false;
      bestsState.data = null;
    } else {
      bestsState.enabled = true;
      bestsState.data = data;
    }
    bestsRender();
  } catch { /* personal bests are additive */ }
  finally { bestsState.loading = false; }
}
function bestsOnGameRecorded() { void bestsLoad(); }
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    bestsState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesPersonalBestsEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false"
          || data.value === "0");
      }
    } catch { /* keep fallback */ }
    bestsState.enabled = enabled;
    if (enabled) await bestsLoad();
    else bestsSyncVisibility();
  } catch { /* personal bests are additive */ }
})();

/* ---------- Team challenges 2v2 (hub panel) ----------
   Async 2v2 for the scored games: creator picks a teammate and two
   opponents by @username, everyone accepts, then each person plays
   once from the Play button (same seeded setup for all four, seeded
   by challenge id like live challenges) and the first finished score
   is submitted for their team. Combined team totals decide it
   (reaction: lower total wins). Copy central in GAMES.teamChallenges;
   panel reuses the multiplayer panel styles, plain text only. */
const TC = GAMES.teamChallenges;
const tcLabel = (key) => TC.labels[key] || key;
const tcState = {
  enabled: false, signedIn: false, userId: null, supabase: null,
  challenges: [], busyIds: new Set(), playingId: null, playingGame: null,
  refreshing: false, refreshQueued: false, channel: null, membersChannel: null,
};
const tcMembers = (c) => Array.isArray(c?.members) ? c.members : [];
const tcMe = (c) => tcMembers(c).find((m) => m.user_id === tcState.userId) || null;
const tcTeamMembers = (c, team) => tcMembers(c).filter((m) => Number(m.team) === team);
const tcMyTeam = (c) => Number(tcMe(c)?.team) || 1;
const tcTeamTotal = (c, team) => {
  const members = tcTeamMembers(c, team);
  return members.length && members.every((m) => m.score != null)
    ? members.reduce((sum, m) => sum + Number(m.score), 0) : null;
};
const tcNames = (members) => members.map((m) => mpAt(m.username)).join(" + ");
function tcSyncPanelVisibility() {
  const panel = $("tcPanel");
  if (panel) panel.hidden = !(tcState.enabled && tcState.signedIn && currentGame === "hub");
  if (currentGame === "hub" && tcState.playingId) {
    // Back on the hub without finishing: the attempt is abandoned.
    tcState.playingId = null;
    tcState.playingGame = null;
    mpClearSeed();
  }
}
function tcSetStatus(message, isError = false) {
  const el = $("tcStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
function tcStatusText(c) {
  const me = tcMe(c);
  const mine = tcTeamMembers(c, tcMyTeam(c));
  const theirs = tcTeamMembers(c, tcMyTeam(c) === 1 ? 2 : 1);
  const scoreLine = `${tcLabel("yourTeam")} ${tcNames(mine)}`
    + ` ${tcTeamTotal(c, tcMyTeam(c)) == null ? "" : mpFmtScore(c.game, tcTeamTotal(c, tcMyTeam(c)))}`
    + ` ${tcLabel("vs")} ${tcLabel("otherTeam")} ${tcNames(theirs)}`
    + ` ${tcTeamTotal(c, tcMyTeam(c) === 1 ? 2 : 1) == null ? "" : mpFmtScore(c.game, tcTeamTotal(c, tcMyTeam(c) === 1 ? 2 : 1))}`;
  const memberScores = tcMembers(c).map((m) => `${mpAt(m.username)} ${m.score == null ? tcLabel("noScore") : mpFmtScore(c.game, m.score)}`).join(" · ");
  if (c.status === "pending") {
    const waiting = tcMembers(c).filter((m) => !m.accepted);
    const base = me && !me.accepted
      ? tcLabel("incoming")
      : tcLabel("waitingAccept").replace("{names}", tcNames(waiting));
    const left = c.expires_at ? Date.parse(c.expires_at) - Date.now() : NaN;
    return `${base}${Number.isFinite(left) && left > 0 ? ` · ${tcLabel("expiresIn")} ${mpTimeLeft(left)}` : ""} · ${scoreLine}`;
  }
  if (c.status === "active") {
    const waiting = tcMembers(c).filter((m) => m.score == null);
    const base = me?.score != null
      ? tcLabel("scoreIn")
      : tcLabel("waitingScores").replace("{names}", tcNames(waiting));
    return `${base} · ${memberScores}`;
  }
  if (c.status === "completed") {
    const result = c.winning_team == null ? tcLabel("draw")
      : Number(c.winning_team) === tcMyTeam(c) ? tcLabel("win") : tcLabel("lose");
    return `${result} · ${scoreLine} · ${memberScores}`;
  }
  return `${tcLabel(c.status)} · ${scoreLine}`;
}
function tcRenderLists() {
  const wrap = $("tcLists");
  if (!wrap) return;
  const now = Date.now();
  const effective = tcState.challenges.map((c) => (
    ["pending", "active"].includes(c.status) && c.expires_at
      && Date.parse(c.expires_at) <= now ? { ...c, status: "expired" } : c));
  const groups = [
    [tcLabel("incoming"), effective.filter((c) => c.status === "pending" && tcMe(c) && !tcMe(c).accepted)],
    [tcLabel("open"), effective.filter((c) => c.status === "active"
      || (c.status === "pending" && tcMe(c)?.accepted))],
    [tcLabel("recent"), effective.filter((c) => ["completed", "declined", "expired", "cancelled"].includes(c.status))],
  ].filter(([, rows]) => rows.length);
  wrap.replaceChildren();
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = tcLabel("empty");
    wrap.append(empty);
    return;
  }
  for (const [title, rows] of groups) {
    const group = document.createElement("div");
    group.className = "mp-group";
    const heading = document.createElement("h3");
    heading.textContent = title;
    group.append(heading);
    for (const c of rows) {
      const row = document.createElement("div");
      row.className = "mp-row";
      const main = document.createElement("div");
      main.className = "mp-row-main";
      const strong = document.createElement("strong");
      const mine = tcTeamMembers(c, tcMyTeam(c));
      const theirs = tcTeamMembers(c, tcMyTeam(c) === 1 ? 2 : 1);
      strong.textContent = `${mpGameName(c.game)} · ${tcNames(mine)} ${tcLabel("vs")} ${tcNames(theirs)}`;
      const span = document.createElement("span");
      span.textContent = tcStatusText(c);
      main.append(strong, span);
      row.append(main);
      const actions = document.createElement("div");
      actions.className = "mp-row-actions";
      const addButton = (label, action, className = "") => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `game-btn ${className}`.trim();
        button.textContent = label;
        button.dataset.tcAction = action;
        button.dataset.tcId = c.id;
        button.disabled = tcState.busyIds.has(c.id);
        actions.append(button);
      };
      const me = tcMe(c);
      if (c.status === "pending" && me && !me.accepted) {
        addButton(tcLabel("accept"), "accept", "mp-accept");
        addButton(tcLabel("decline"), "decline", "mp-decline");
      } else if (c.status === "pending" && c.creator_id === tcState.userId) {
        addButton(tcLabel("cancel"), "cancel", "mp-cancel");
      } else if (c.status === "active" && me && me.score == null) {
        addButton(tcLabel("play"), "play", "mp-accept");
      }
      if (actions.children.length) row.append(actions);
      group.append(row);
    }
    wrap.append(group);
  }
}
function tcRenderAll() {
  tcSyncPanelVisibility();
  tcRenderLists();
}
async function tcRefresh() {
  if (!tcState.signedIn || !tcState.supabase) return;
  if (tcState.refreshing) { tcState.refreshQueued = true; return; }
  tcState.refreshing = true;
  try {
    let enabled = true;
    try {
      const { data, error } = await tcState.supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesTeamChallengesEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false" || data.value === "0");
      }
    } catch { /* keep fallback */ }
    tcState.enabled = enabled;
    if (!enabled && !tcState.playingId) { tcRenderAll(); return; }
    const { data, error } = await tcState.supabase.rpc(RPCS.listTeamChallenges);
    if (error) throw error;
    const list = typeof data === "string" ? JSON.parse(data) : data;
    tcState.challenges = (Array.isArray(list) ? list : [])
      .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
    tcRenderAll();
  } catch (error) {
    if (currentGame === "hub") {
      tcSetStatus(`${tcLabel("unavailable")} ${error?.message || ""}`.trim(), true);
    }
  } finally {
    tcState.refreshing = false;
    if (tcState.refreshQueued) {
      tcState.refreshQueued = false;
      void tcRefresh();
    }
  }
}
async function tcRespond(challenge, accept) {
  if (!challenge || tcState.busyIds.has(challenge.id)) return;
  tcState.busyIds.add(challenge.id);
  tcRenderLists();
  try {
    const { error } = await tcState.supabase.rpc(RPCS.respondTeamChallenge,
      { p_challenge_id: challenge.id, p_accept: accept });
    if (error) throw error;
    tcSetStatus(accept ? tcLabel("acceptedYou") : "");
    await tcRefresh();
    const fresh = tcState.challenges.find((c) => c.id === challenge.id);
    if (fresh?.status === "active") tcSetStatus(tcLabel("allIn"));
  } catch (error) {
    tcSetStatus(error?.message || tcLabel("unavailable"), true);
  } finally {
    tcState.busyIds.delete(challenge.id);
    tcRenderAll();
  }
}
function tcPlay(challenge) {
  if (!challenge || challenge.status !== "active") return;
  if (typeof mpIsBusy === "function" && mpIsBusy(challenge.game)) {
    tcSetStatus(tcLabel("unavailable"), true);
    return;
  }
  tcState.playingId = challenge.id;
  tcState.playingGame = challenge.game;
  mpSeedFor(challenge); // same setup for all four players
  tcSetStatus(tcLabel("playingNote"));
  selectGame(challenge.game);
}
async function tcOnGameRecorded(event) {
  if (!tcState.playingId || !event || event.game !== tcState.playingGame) return;
  if (typeof mpIsBusy === "function" && mpIsBusy(event.game)) return;
  const challengeId = tcState.playingId;
  const score = Math.max(0, Math.round(Number(event.score) || 0));
  tcState.playingId = null;
  tcState.playingGame = null;
  mpClearSeed(event.game);
  try {
    const { error } = await tcState.supabase.rpc(RPCS.submitTeamChallengeScore,
      { p_challenge_id: challengeId, p_score: score });
    if (error) throw error;
    tcSetStatus(tcLabel("submitted"));
  } catch {
    tcSetStatus(tcLabel("submitFailed"), true);
  }
  void tcRefresh();
}
function tcRenderPanelChrome() {
  $("tcTitle").textContent = TC.title;
  $("tcIntro").textContent = TC.intro;
  $("tcGameLabel").textContent = tcLabel("game");
  $("tcTeammateLabel").textContent = tcLabel("teammate");
  $("tcOpponentOneLabel").textContent = tcLabel("opponentOne");
  $("tcOpponentTwoLabel").textContent = tcLabel("opponentTwo");
  for (const id of ["tcTeammate", "tcOpponentOne", "tcOpponentTwo"]) {
    $(id).placeholder = tcLabel("usernamePlaceholder");
  }
  $("tcCreateBtn").textContent = tcLabel("create");
  const select = $("tcGameSelect");
  select.replaceChildren(...MP.games.filter((game) => GAMES.meta?.[game]).map((game) => {
    const option = document.createElement("option");
    option.value = game;
    option.textContent = mpGameName(game);
    return option;
  }));
}
$("tcForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!tcState.enabled || !tcState.supabase) return;
  const names = ["tcTeammate", "tcOpponentOne", "tcOpponentTwo"]
    .map((id) => $(id).value.trim().replace(/^@+/, ""));
  if (names.some((name) => !name)) { tcSetStatus(tcLabel("fillAll"), true); return; }
  const lowered = names.map((name) => name.toLowerCase());
  const me = presenceLabel.replace(/^@+/, "").toLowerCase();
  if (new Set(lowered).size !== names.length || lowered.includes(me)) {
    tcSetStatus(tcLabel("distinct"), true);
    return;
  }
  const button = $("tcCreateBtn");
  button.disabled = true;
  button.textContent = tcLabel("sending");
  tcSetStatus("");
  try {
    const { error } = await tcState.supabase.rpc(RPCS.createTeamChallenge, {
      p_game: $("tcGameSelect").value,
      p_teammate_username: names[0],
      p_opponent_one_username: names[1],
      p_opponent_two_username: names[2],
    });
    if (error) throw error;
    for (const id of ["tcTeammate", "tcOpponentOne", "tcOpponentTwo"]) $(id).value = "";
    tcSetStatus(tcLabel("sent"));
    await tcRefresh();
  } catch (error) {
    tcSetStatus(`${tcLabel("failed")} ${error?.message || ""}`.trim(), true);
  } finally {
    button.disabled = false;
    button.textContent = tcLabel("create");
    tcRenderAll();
  }
});
$("tcLists")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tc-action]");
  if (!button) return;
  const challenge = tcState.challenges.find((c) => c.id === button.dataset.tcId);
  if (!challenge) return;
  if (button.dataset.tcAction === "accept") void tcRespond(challenge, true);
  else if (button.dataset.tcAction === "decline" || button.dataset.tcAction === "cancel") {
    void tcRespond(challenge, false);
  } else if (button.dataset.tcAction === "play") tcPlay(challenge);
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void tcRefresh();
});
async function tcInit() {
  tcRenderPanelChrome();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return; // signed out: panel stays hidden
    tcState.supabase = supabase;
    tcState.userId = session.user.id;
    tcState.signedIn = true;
    await tcRefresh();
    try {
      const base = CHANNELS?.gameTeamChallengesLive || "game-team-challenges-live";
      const onChange = () => void tcRefresh();
      tcState.channel = supabase.channel(`${base}:${tcState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public", table: TABLES.gameTeamChallenges },
          onChange)
        .subscribe();
      tcState.membersChannel = supabase.channel(`${base}-members:${tcState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public", table: TABLES.gameTeamChallengeMembers },
          onChange)
        .subscribe();
    } catch { /* polling fallback below covers realtime failure */ }
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") void tcRefresh();
    }, Math.max(3000, Number(TC.refreshMs) || 8000));
  } catch {
    // Team challenges are additive: never break solo games over them.
  }
}
void tcInit();
