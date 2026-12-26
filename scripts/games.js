import { CHANNELS, GAMES, RPCS, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES } from "./config.js";
import { TYPING_SENTENCES } from "./games-sentences.js";
import { ensureUsername } from "./username-gate.js?v=20261226-grouptripsearchgroupplanstatus725";
import { identityLabel } from "./profile-utils.js?v=20261226-grouptripsearchgroupplanstatus725";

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
    if (typeof fbOnGameRecorded === "function") fbOnGameRecorded(event.game);
    if (typeof streakOnGameRecorded === "function") streakOnGameRecorded();
    if (typeof bestsOnGameRecorded === "function") bestsOnGameRecorded();
    if (typeof personalStatsOnGameRecorded === "function") personalStatsOnGameRecorded();
    if (typeof trainingOnGameRecorded === "function") trainingOnGameRecorded();
    if (typeof milestonesOnGameRecorded === "function") milestonesOnGameRecorded();
    if (typeof tcOnGameRecorded === "function") tcOnGameRecorded(event);
    if (typeof coopOnGameRecorded === "function") coopOnGameRecorded(event);
    if (typeof bracketOnGameRecorded === "function") bracketOnGameRecorded(event);
    if (typeof ladderOnGameRecorded === "function") ladderOnGameRecorded(event);
    if (typeof dailyOnGameRecorded === "function") dailyOnGameRecorded(event);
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
/* Hub search (GAMES.hubSearch): plain-text filter over name,
   description and tag. No result count shown; counted once per
   visit only, query text never recorded. */
const HUB_SEARCH = GAMES.hubSearch ?? {};
let hubSearchEnabled = true;
let hubSearchCounted = false;
let hubSearchTimer = null;
function hubSearchSyncVisibility() {
  const box = $("gamesHubSearchBox");
  if (box) box.hidden = !hubSearchEnabled || currentGame !== "hub";
}
function applyHubSearch() {
  const input = $("gamesHubSearch");
  const query = hubSearchEnabled
    ? (input?.value ?? "").trim().toLowerCase() : "";
  let anyVisible = false;
  document.querySelectorAll("#gamesHub .hub-card").forEach((card) => {
    const meta = GAMES.meta[card.dataset.openGame] ?? {};
    const haystack = [meta.name, meta.hubText, meta.tagline, meta.hubTag]
      .filter(Boolean).join(" ").toLowerCase();
    card.hidden = Boolean(query) && !haystack.includes(query);
    if (!card.hidden) anyVisible = true;
  });
  const empty = $("gamesHubSearchEmpty");
  if (empty) {
    empty.hidden = anyVisible;
    empty.textContent = HUB_SEARCH.noMatch ?? "";
  }
}
{
  const box = $("gamesHubSearchBox");
  const input = $("gamesHubSearch");
  if (box && input) {
    const label = $("gamesHubSearchLabel");
    if (label) label.textContent = HUB_SEARCH.label ?? "";
    input.placeholder = HUB_SEARCH.placeholder ?? "";
    input.setAttribute("aria-label", HUB_SEARCH.label ?? "");
    box.hidden = false;
    input.addEventListener("input", () => {
      clearTimeout(hubSearchTimer);
      hubSearchTimer = setTimeout(() => {
        applyHubSearch();
        if (!hubSearchCounted
            && input.value.trim().length >= (HUB_SEARCH.minChars ?? 2)) {
          hubSearchCounted = true;
          void getSupabaseClient()
            .then((supabase) => supabase?.rpc(RPCS.recordGamesHubSearch))
            .catch(() => {});
        }
      }, HUB_SEARCH.debounceMs ?? 400);
    });
    void getSupabaseClient().then(async (supabase) => {
      if (!supabase) return;
      const { data } = await supabase.from(TABLES.siteSettings)
        .select("value")
        .eq("key", SITE_SETTING_KEYS.gamesHubSearchEnabled).maybeSingle();
      if (data?.value === "false") {
        hubSearchEnabled = false;
        input.value = "";
        applyHubSearch();
        hubSearchSyncVisibility();
      }
    }).catch(() => {});
  }
}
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
  hubSearchSyncVisibility();
  $("gamesBack").hidden = name === "hub";
  if (typeof mpSyncPanelVisibility === "function") mpSyncPanelVisibility();
  if (typeof tnSyncPanelVisibility === "function") tnSyncPanelVisibility();
  if (typeof fbSyncPanelVisibility === "function") fbSyncPanelVisibility();
  if (typeof tcSyncPanelVisibility === "function") tcSyncPanelVisibility();
  if (typeof coopSyncPanelVisibility === "function") coopSyncPanelVisibility();
  if (typeof bracketSyncPanelVisibility === "function") bracketSyncPanelVisibility();
  if (typeof ladderSyncPanelVisibility === "function") ladderSyncPanelVisibility();
  if (typeof streakSyncVisibility === "function") streakSyncVisibility();
  if (typeof bestsSyncVisibility === "function") bestsSyncVisibility();
  if (typeof personalStatsSyncVisibility === "function") personalStatsSyncVisibility();
  if (typeof trainingSyncVisibility === "function") trainingSyncVisibility();
  if (typeof milestonesSyncVisibility === "function") milestonesSyncVisibility();
  if (typeof dailySyncVisibility === "function") dailySyncVisibility();
  panels.forEach((panel) => { panel.hidden = panel.dataset.gamePanel !== name; });
  if (name !== "reaction") cancelReactionWait();
  if (name !== "stop") cancelStopTimer();
  if (name !== "hub" && !(typeof mpIsBusy === "function" && mpIsBusy(name))) showStartOverlay(name);
  if (name !== "snake" && typeof snakeStop === "function") snakeStop();
  if (name === "hub") window.scrollTo({ top: 0, behavior: "smooth" });
}

/* Copy result (GAMES.copyResult): plain clipboard text on the
   central end prompt; count-only recording, never the text. */
const COPY_RESULT = GAMES.copyResult ?? {};
let copyResultEnabled = true;
void getSupabaseClient().then(async (supabase) => {
  if (!supabase) return;
  const { data } = await supabase.from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.gamesCopyResultEnabled).maybeSingle();
  if (data?.value === "false") copyResultEnabled = false;
}).catch(() => {});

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
        <button type="button" class="game-btn game-overlay-copy" hidden></button>
        <button type="button" class="game-btn game-overlay-home"></button>
      </div>
    </div>`;
  panel.append(el);
  overlayEls.set(game, el);
  return el;
}
function hideGameOverlay(game) { gameOverlay(game).hidden = true; }
function showGameOverlay(game, { icon, title, name, score = "", detail = "",
    actionLabel, onAction, altLabel = "", onAlt = null, burst = false,
    copyText = "" }) {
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
  const copy = el.querySelector(".game-overlay-copy");
  copy.hidden = !copyText || !copyResultEnabled;
  copy.textContent = COPY_RESULT.label ?? "";
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      copy.textContent = COPY_RESULT.copied ?? "";
      void getSupabaseClient()
        .then((supabase) => supabase?.rpc(RPCS.recordGamesCopyResult))
        .catch(() => {});
    } catch { copy.textContent = COPY_RESULT.failed ?? ""; }
    setTimeout(() => { copy.textContent = COPY_RESULT.label ?? ""; },
      COPY_RESULT.feedbackMs ?? 1600);
  };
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
  const copyText = (score ? COPY_RESULT.text : COPY_RESULT.textNoScore)
    ?.replace("{game}", meta.name ?? game)
    .replace("{score}", score ?? "").replace("{title}", title) ?? "";
  showGameOverlay(game, { icon: meta.endIcon || meta.icon, title, name, score,
    detail, actionLabel: GAMES.overlay.againLabel,
    onAction: startActions[game], altLabel, onAlt, burst, copyText });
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
const RS = GAMES.rematchSeries ?? {};
const CS = GAMES.challengeStats ?? {};
const CL = GAMES.challengeLeague ?? {};
const CLCOPY = CL.copy ?? {};
const mpState = {
  enabled: false, rematchEnabled: true, seriesEnabled: true, seriesById: new Map(), recordEnabled: true, recordStats: null, recordCounted: false,
  leagueEnabled: true, league: null, leagueCounted: false, leagueLoaded: false,
  leagueCopyEnabled: true, leagueCopyStatus: "", signedIn: false, userId: null, supabase: null,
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
/* Rematch series (GAMES.rematchSeries): segment each challenge ->
   rematch chain into best-of-3 series. Pure (unit-tested by
   extraction): chains are ordered games with result win|lose|draw
   from your side; a series ends at targetWins or maxGames played,
   and the next game in the chain starts a fresh series. Returns a
   map from challenge id to that game's series standing. */
function mpSeriesMap(chains) {
  const target = Number(RS.targetWins) || 2;
  const maxGames = Number(RS.maxGames) || 3;
  const byId = new Map();
  for (const chain of chains || []) {
    let segment = [];
    let mine = 0, theirs = 0, draws = 0;
    const flush = (decided) => {
      const standing = { mine, theirs, draws, played: mine + theirs + draws,
        decided, next: mine + theirs + draws + 1 };
      for (const id of segment) byId.set(id, standing);
      segment = []; mine = 0; theirs = 0; draws = 0;
    };
    for (const game of chain.games || []) {
      segment.push(game.id);
      if (game.result === "win") mine += 1;
      else if (game.result === "lose") theirs += 1;
      else if (game.result === "draw") draws += 1;
      else continue; // pending/active: standing so far, not decided yet
      if (mine >= target || theirs >= target
          || mine + theirs + draws >= maxGames) flush(true);
    }
    if (segment.length) flush(false);
  }
  return byId;
}
function mpSeriesFor(c) {
  return mpState.seriesEnabled ? mpState.seriesById.get(c?.id) : null;
}
function mpSeriesLine(c) {
  const s = mpSeriesFor(c);
  if (!s || !s.played) return "";
  const fill = (text) => (text || "")
    .replaceAll("{mine}", s.mine).replaceAll("{theirs}", s.theirs)
    .replaceAll("{next}", s.next)
    .replaceAll("{opponent}", mpAt(mpOtherUsername(c)));
  if (!s.decided) return fill(RS.line);
  return fill(s.mine > s.theirs ? RS.decidedWin
    : s.mine < s.theirs ? RS.decidedLose : RS.decidedDraw);
}
function mpRematchLabel(c) {
  const s = mpSeriesFor(c);
  if (!s || !s.played) return RM.label;
  if (s.decided) return RS.newSeriesLabel || RM.label;
  return (RS.rematchGameLabel || RM.label).replaceAll("{next}", s.next);
}
async function mpRefreshSeries() {
  if (!mpState.seriesEnabled || !mpState.supabase) {
    mpState.seriesById = new Map(); return;
  }
  try {
    const { data, error } = await mpState.supabase
      .rpc(RPCS.myGameRematchSeries);
    if (!error && data?.enabled === false) {
      mpState.seriesEnabled = false; mpState.seriesById = new Map(); return;
    }
    mpState.seriesById = !error && data
      ? mpSeriesMap(data.chains) : new Map();
  } catch { mpState.seriesById = new Map(); }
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
      const seriesLine = mpSeriesLine(c);
      if (seriesLine) {
        const series = document.createElement("span");
        series.textContent = seriesLine;
        main.append(series);
      }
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
        addButton(mpRematchLabel(c), "rematch", "mp-rematch", true);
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
  if (c.status === "completed") status = mpStatusText(c)
    + (mpSeriesLine(c) ? ` · ${mpSeriesLine(c)}` : "")
    + (mpState.notice ? ` · ${mpState.notice}` : "");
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
  $("mpLiveRematch").textContent = mpRematchLabel(c);
  $("mpLiveRematch").disabled = mpState.busyIds.has(c.id);
  const result = mpResult(c);
  if (result) live.dataset.result = result; else delete live.dataset.result;
}
/* Challenge record (GAMES.challengeStats): own wins/losses/draws
   overall + per game, plain text, private. Fetched with the
   challenge list; counted once per visit when first shown. */
function mpRenderRecord() {
  const host = $("mpRecord");
  if (!host) return;
  const stats = mpState.recordStats;
  const show = mpState.enabled && mpState.signedIn && mpState.recordEnabled && stats;
  host.hidden = !show;
  if (!show) { host.replaceChildren(); return; }
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  const total = (stats.wins ?? 0) + (stats.losses ?? 0) + (stats.draws ?? 0);
  const lines = [];
  const heading = document.createElement("h3");
  heading.textContent = CS.title ?? "";
  lines.push(heading);
  const main = document.createElement("p");
  main.className = "mp-empty";
  main.textContent = total
    ? fill(stats.wins === 1 ? CS.lineOne : CS.line, stats)
    : (CS.empty ?? "");
  lines.push(main);
  for (const row of stats.perGame ?? []) {
    const line = document.createElement("p");
    line.className = "mp-empty";
    line.textContent = fill(CS.perGameLine,
      { ...row, game: mpGameName(row.game) });
    lines.push(line);
  }
  host.replaceChildren(...lines);
  if (!mpState.recordCounted) {
    mpState.recordCounted = true;
    void mpState.supabase?.rpc(RPCS.recordGameChallengeStatsView).catch(() => {});
  }
}

/* Friend challenge league (GAMES.challengeLeague): season table
   vs everyone you have challenged, from completed challenges
   only (participant-only RPC). Pure line builders (unit-tested
   by extraction): rows arrive with wins/losses/draws overall +
   per game and the current win streak vs that opponent. */
function mpLeagueLines(row, cfg) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const opponent = mpAt(row?.username);
  const lines = [fill(cfg.rowLine, { ...row, opponent })];
  lines.push(Number(row?.streak) > 0
    ? fill(cfg.streakLine, { opponent, streak: row.streak })
    : fill(cfg.noStreakLine, { opponent }));
  for (const gameRow of row?.perGame ?? []) {
    lines.push(fill(cfg.perGameLine,
      { ...gameRow, game: mpGameName(gameRow.game) }));
  }
  return lines;
}
// Pure copy text (unit-tested by extraction): heading, your own
// overall line, then each opponent row exactly as shown.
function mpLeagueCopyText(league, cfg) {
  const copy = cfg.copy ?? {};
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [copy.heading ?? "",
    fill(cfg.youLine, { username: mpAt(league?.me?.username),
      wins: league?.me?.wins ?? 0, losses: league?.me?.losses ?? 0,
      draws: league?.me?.draws ?? 0 })];
  for (const row of league?.opponents ?? []) {
    lines.push(mpAt(row.username), ...mpLeagueLines(row, cfg));
  }
  return lines.filter(Boolean).join("\n");
}
function mpLeagueHasOpen(row) {
  return mpState.challenges.some((c) => c.game === row?.lastGame
    && ["pending", "active"].includes(c.status)
    && mpExpiresAt(c) > Date.now()
    && mpAt(mpOtherUsername(c)).toLowerCase()
      === mpAt(row?.username).toLowerCase());
}
function mpRenderLeague() {
  const host = $("mpLeague");
  if (!host) return;
  const show = mpState.enabled && mpState.signedIn
    && mpState.leagueEnabled;
  host.hidden = !show;
  if (!show) { host.replaceChildren(); return; }
  const nodes = [];
  const heading = document.createElement("h3");
  heading.textContent = CL.title ?? "";
  nodes.push(heading);
  const intro = document.createElement("p");
  intro.className = "mp-empty";
  intro.textContent = CL.intro ?? "";
  nodes.push(intro);
  if (!mpState.leagueLoaded) {
    const loading = document.createElement("p");
    loading.className = "mp-empty";
    loading.textContent = CL.loading ?? "";
    nodes.push(loading);
    host.replaceChildren(...nodes);
    return;
  }
  const league = mpState.league;
  const opponents = league?.opponents ?? [];
  if (!opponents.length) {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = CL.empty ?? "";
    nodes.push(empty);
    host.replaceChildren(...nodes);
    return;
  }
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const you = document.createElement("p");
  you.className = "mp-empty";
  you.textContent = fill(CL.youLine, {
    username: mpAt(league.me?.username),
    wins: league.me?.wins ?? 0, losses: league.me?.losses ?? 0,
    draws: league.me?.draws ?? 0 });
  nodes.push(you);
  if (mpState.leagueCopyEnabled && CLCOPY.button) {
    const copyRow = document.createElement("p");
    copyRow.className = "mp-empty";
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.textContent = CLCOPY.button;
    copyButton.dataset.mpLeagueCopy = "true";
    copyRow.append(copyButton);
    if (mpState.leagueCopyStatus) {
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.textContent = ` ${mpState.leagueCopyStatus}`;
      copyRow.append(status);
    }
    nodes.push(copyRow);
  }
  for (const row of opponents) {
    const wrap = document.createElement("div");
    wrap.className = "mp-row";
    const main = document.createElement("div");
    main.className = "mp-row-main";
    const strong = document.createElement("strong");
    strong.textContent = mpAt(row.username);
    main.append(strong);
    for (const text of mpLeagueLines(row, CL)) {
      const span = document.createElement("span");
      span.textContent = text;
      main.append(span);
    }
    wrap.append(main);
    if (mpState.rematchEnabled && row.lastGame
        && row.lastChallengeId && !mpLeagueHasOpen(row)) {
      const actions = document.createElement("div");
      actions.className = "mp-row-actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mp-rematch";
      button.textContent = CL.rematchLabel ?? RM.label ?? "";
      button.dataset.mpLeagueRematch = row.lastChallengeId;
      button.disabled = mpState.busyIds.has(row.lastChallengeId);
      actions.append(button);
      wrap.append(actions);
    }
    nodes.push(wrap);
  }
  host.replaceChildren(...nodes);
  if (!mpState.leagueCounted) {
    mpState.leagueCounted = true;
    void mpState.supabase?.rpc(RPCS.recordGameChallengeLeagueView,
      { p_opponents: opponents.length }).catch(() => {});
  }
}
async function mpRefreshLeague() {
  if (!mpState.leagueEnabled || !mpState.supabase) {
    mpState.league = null; mpState.leagueLoaded = true; return;
  }
  try {
    const { data, error } = await mpState.supabase
      .rpc(RPCS.myGameChallengeLeague);
    if (data && data.enabled === false) {
      mpState.leagueEnabled = false; mpState.league = null;
    } else {
      mpState.league = !error && data ? data : mpState.league;
    }
  } catch { /* keep last good table */ }
  mpState.leagueLoaded = true;
}

async function mpRefreshRecord() {
  if (!mpState.recordEnabled || !mpState.supabase) {
    mpState.recordStats = null; return;
  }
  try {
    const { data, error } = await mpState.supabase.rpc(RPCS.myGameChallengeStats);
    mpState.recordStats = !error && data?.enabled ? data : null;
    if (data && data.enabled === false) mpState.recordEnabled = false;
  } catch { mpState.recordStats = null; }
}
function mpRenderAll() {
  mpSyncPanelVisibility();
  mpRenderRecord();
  mpRenderLeague();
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
  let seriesEnabled = true;
  let recordEnabled = true;
  let leagueEnabled = true;
  let leagueCopyEnabled = true;
  try {
    const keys = [SITE_SETTING_KEYS.gamesMultiplayerEnabled,
      SITE_SETTING_KEYS.gamesRematchEnabled,
      SITE_SETTING_KEYS.gamesChallengeStatsEnabled,
      SITE_SETTING_KEYS.gamesRematchSeriesEnabled,
      SITE_SETTING_KEYS.gamesChallengeLeagueEnabled,
      SITE_SETTING_KEYS.gamesChallengeLeagueCopyEnabled];
    const { data, error } = await mpState.supabase.from(TABLES.siteSettings)
      .select("key,value").in("key", keys);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const on = !(row.value === false || row.value === "false" || row.value === "0");
        if (row.key === keys[0]) enabled = on;
        if (row.key === keys[1]) rematchEnabled = on;
        if (row.key === keys[2]) recordEnabled = on;
        if (row.key === keys[3]) seriesEnabled = on;
        if (row.key === keys[4]) leagueEnabled = on;
        if (row.key === keys[5]) leagueCopyEnabled = on;
      }
    }
  } catch { /* keep fallback */ }
  mpState.enabled = enabled;
  mpState.rematchEnabled = rematchEnabled;
  mpState.seriesEnabled = seriesEnabled;
  mpState.recordEnabled = recordEnabled;
  mpState.leagueEnabled = leagueEnabled;
  mpState.leagueCopyEnabled = leagueCopyEnabled;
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
    await Promise.all([mpRefreshRecord(), mpRefreshSeries(),
      mpRefreshLeague()]);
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
async function mpRematch(challenge, fromLeague = false) {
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
        if (fromLeague) {
          await mpState.supabase.rpc(
            RPCS.recordGameChallengeLeagueRematch,
            { p_challenge_id: challenge.id });
        }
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
$("mpLeague")?.addEventListener("click", async (event) => {
  if (event.target.closest("[data-mp-league-copy]")) {
    try {
      await navigator.clipboard.writeText(
        mpLeagueCopyText(mpState.league, CL));
      mpState.leagueCopyStatus = CLCOPY.copied ?? "";
      void mpState.supabase?.rpc(RPCS.recordGameChallengeLeagueCopy,
        { p_rows: (mpState.league?.opponents ?? []).length })
        .catch(() => {});
    } catch { mpState.leagueCopyStatus = CLCOPY.failed ?? ""; }
    mpRenderLeague();
    return;
  }
  const button = event.target.closest("[data-mp-league-rematch]");
  if (!button) return;
  const row = (mpState.league?.opponents ?? []).find(
    (item) => item.lastChallengeId === button.dataset.mpLeagueRematch);
  if (!row) return;
  void mpRematch({ id: row.lastChallengeId, game: row.lastGame,
    status: "completed", challenger_id: mpState.userId,
    opponent_username: row.username }, true);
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
    tab.dataset.tnGame = game;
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
  if (tnState.signedIn && tnGames().includes(game)) {
    tnScheduleRefresh();
    void tpLoad(false);
  }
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
    void tpLoad(false);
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
    void tpLoad(false);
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
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesTournamentPrepEnabled)
        .maybeSingle();
      tpState.enabled = error || !data
        || !(data.value === false || data.value === "false" || data.value === "0");
      const copySetting = await supabase.from(TABLES.siteSettings)
        .select("value")
        .eq("key", SITE_SETTING_KEYS.gamesTournamentPrepCopyEnabled)
        .maybeSingle();
      tpState.copyEnabled = copySetting.error || !copySetting.data
        || !(copySetting.data.value === false
          || copySetting.data.value === "false"
          || copySetting.data.value === "0");
    } catch { tpState.enabled = true; }
    tnRender();
    await tnLoad(false);
    void tpLoad(true);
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
/* ---------- Tournament prep (own weekly plan, hub panel) ----------
   Plain-text plan under the tournament board from your own
   entries, scores this week and personal bests only
   (my_game_tournament_prep RPC). Copy/config central in
   GAMES.tournament.prep; only plan views are counted. */
const TP = TN.prep ?? {};
const tpState = { enabled: false, data: null, loading: false, copyEnabled: false };
function buildTournamentPrepLines(data, prep, nameOf, fmtScore, fmtDay) {
  const rows = Array.isArray(data?.games) ? data.games : [];
  if (!rows.length) return [];
  const fill = (template, values) => Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template ?? "");
  const dayMs = 86400000;
  const today = Date.parse(`${data.today}T00:00:00Z`);
  const weekEnd = Date.parse(`${data.weekEnd}T00:00:00Z`);
  const daysLeft = Number.isFinite(today) && Number.isFinite(weekEnd)
    ? Math.max(1, Math.min(7, Math.round((weekEnd - today) / dayMs) + 1)) : 1;
  const entered = rows.filter((row) => row.entered).length;
  const lines = [fill(prep.summary, { entered, games: rows.length, daysLeft })];
  if (!entered && !rows.some((row) => Number(row.plays) > 0)) {
    lines.push(prep.empty);
    return lines;
  }
  const category = (row) => {
    if (row.entered && row.weekBest == null) return 0;
    if (row.entered && row.best != null && (row.game === "reaction"
      ? Number(row.weekBest) > Number(row.best)
      : Number(row.weekBest) < Number(row.best))) return 1;
    if (row.entered) return 2;
    return Number(row.plays) > 0 ? 3 : 4;
  };
  const taskOf = (row) => {
    const kind = ["noScore", "chase", "defend", "enter", "tryNew"][category(row)];
    return fill(prep.tasks?.[kind], { game: nameOf(row.game),
      weekBest: fmtScore(row.game, row.weekBest),
      best: fmtScore(row.game, row.best) });
  };
  const focus = [...rows].sort((a, b) => category(a) - category(b)
    || (Number(a.weekPlays) || 0) - (Number(b.weekPlays) || 0)
    || String(a.lastPlayed || "").localeCompare(String(b.lastPlayed || "")));
  lines.push(prep.focusTitle);
  focus.slice(0, Math.max(1, Number(prep.maxFocus) || 4))
    .forEach((row) => lines.push(taskOf(row)));
  lines.push(prep.dayTitle);
  const perDay = Math.max(1, Number(prep.perDay) || 2);
  for (let day = 0; day < daysLeft; day += 1) {
    const picks = [];
    for (let slot = 0; slot < perDay; slot += 1) {
      picks.push(taskOf(focus[(day * perDay + slot) % focus.length]));
    }
    const label = day === 0 ? prep.today : fmtDay(data.today, day);
    lines.push(`${label}: ${[...new Set(picks)].join("; ")}`);
  }
  lines.push(prep.lastDay);
  return lines;
}
function tpRender() {
  let el = $("tnPrep");
  if (!el) {
    el = document.createElement("div");
    el.id = "tnPrep";
    $("tnPanel")?.append(el);
  }
  const show = tpState.enabled && tnState.enabled && tnState.signedIn
    && tpState.data;
  el.hidden = !show;
  if (!show) { el.replaceChildren(); return; }
  const fmtDay = (iso, add) => new Date(Date.parse(`${iso}T00:00:00Z`)
    + add * 86400000).toLocaleDateString("en-IN",
    { weekday: "long", timeZone: "UTC" });
  const lines = buildTournamentPrepLines(tpState.data, TP,
    (game) => mpGameName(game), (game, score) => mpFmtScore(game, score),
    fmtDay);
  const title = document.createElement("p");
  title.className = "mp-status";
  title.textContent = `${TP.title} \u00b7 ${TP.intro}`;
  const nodes = [title, ...lines.map((line) => {
    const node = document.createElement("p");
    node.className = "mp-status";
    node.textContent = line;
    return node;
  })];
  // Copy tournament prep (GAMES.tournament.prep.copy): the
  // same lines, clipboard only, count-only recording.
  const copyCfg = TP.copy ?? {};
  if (lines.length && tpState.copyEnabled) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "mp-rematch";
    copyButton.textContent = copyCfg.label ?? "";
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          [copyCfg.heading ?? TP.title ?? "", ...lines].join("\n"));
      } catch {
        copyButton.textContent = copyCfg.failedLabel ?? "";
        return;
      }
      copyButton.textContent = copyCfg.copiedLabel ?? "";
      setTimeout(() => {
        copyButton.textContent = copyCfg.label ?? "";
      }, Number(copyCfg.feedbackMs) || 2500);
      void tnState.supabase.rpc(RPCS.recordGamesTournamentPrepCopy)
        .then(() => {}, () => {});
    });
    nodes.push(copyButton);
  }
  el.replaceChildren(...nodes);
}
async function tpLoad(countView) {
  if (!tpState.enabled || !tnState.supabase || tpState.loading) return;
  tpState.loading = true;
  try {
    const { data, error } = await tnState.supabase.rpc(
      RPCS.myGameTournamentPrep, { p_count_view: Boolean(countView) });
    if (error || !data || data.enabled === false) {
      tpState.enabled = false; tpState.data = null;
    } else tpState.data = data;
  } catch { tpState.data = null; }
  finally { tpState.loading = false; tpRender(); }
}

void tnInit();


/* ---------- Friend leaderboard (hub panel) ----------
   A private board among people you choose by @username: only you see
   your list, ranked by best real score per game this Mon-Sun week
   (my_game_friend_board RPC). Copy/config central in
   GAMES.friendBoard; plain text reusing the tournament panel styles. */
const FB = GAMES.friendBoard;
const fbLabel = (key) => FB.labels[key] || key;
const fbState = {
  enabled: false, signedIn: false, supabase: null, game: MP.games[0],
  weekStart: null, weekEnd: null, members: [], entries: [],
  busy: false, loading: false, notice: "", noticeError: false,
};
function fbSyncPanelVisibility() {
  const panel = $("fbPanel");
  if (panel) panel.hidden = !(fbState.enabled && fbState.signedIn && currentGame === "hub");
  if (fbState.enabled && fbState.signedIn && currentGame === "hub") fbScheduleRefresh();
}
function fbSetStatus(message, isError = false) {
  fbState.notice = message || "";
  fbState.noticeError = Boolean(isError);
  const el = $("fbStatus");
  if (!el) return;
  el.textContent = fbState.notice;
  el.classList.toggle("is-error", fbState.noticeError);
}
function fbRender() {
  const tabs = $("fbTabs");
  if (tabs) tabs.replaceChildren(...tnGames().map((game) => {
    const tab = document.createElement("button");
    tab.type = "button"; tab.className = "tn-tab";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(game === fbState.game));
    tab.classList.toggle("is-active", game === fbState.game);
    tab.textContent = mpGameName(game);
    tab.addEventListener("click", () => {
      if (fbState.game === game || fbState.loading) return;
      fbState.game = game; fbState.entries = [];
      fbSetStatus(""); fbRender(); void fbLoad();
    });
    return tab;
  }));
  $("fbTitle").textContent = FB.title;
  $("fbIntro").textContent = FB.intro;
  $("fbWeek").textContent = fbState.weekStart
    ? `${fbLabel("weekOf")} ${tnFmtDate(fbState.weekStart)} ${fbLabel("to")} ${tnFmtDate(fbState.weekEnd)}`
    : "";
  $("fbUsernameLabel").textContent = fbLabel("username");
  $("fbUsername").placeholder = fbLabel("usernamePlaceholder");
  const addBtn = $("fbAddBtn");
  addBtn.textContent = fbState.busy ? fbLabel("adding") : fbLabel("add");
  addBtn.disabled = fbState.busy;
  const list = $("fbList");
  list.replaceChildren(...fbState.entries.map((entry) => {
    const row = document.createElement("div");
    row.className = "tn-row";
    if (entry.isYou) row.classList.add("is-you");
    const rank = document.createElement("span");
    rank.className = "tn-rank"; rank.textContent = `#${entry.rank}`;
    const name = document.createElement("strong");
    name.className = "tn-name";
    name.textContent = entry.isYou
      ? `${entry.username || "@player"} (${fbLabel("you")})`
      : (entry.username || "@player");
    const detail = document.createElement("span");
    detail.className = "tn-detail";
    detail.textContent = entry.bestScore == null
      ? fbLabel("noScore")
      : `${fbLabel("best")} ${mpFmtScore(fbState.game, entry.bestScore)}`;
    row.append(rank, name, detail);
    return row;
  }));
  $("fbPeopleLabel").textContent = fbState.members.length ? fbLabel("yourPeople") : "";
  const people = $("fbPeople");
  if (!fbState.members.length && !fbState.loading) {
    const empty = document.createElement("p");
    empty.className = "mp-empty"; empty.textContent = fbLabel("emptyPeople");
    people.replaceChildren(empty);
  } else {
    people.replaceChildren(...fbState.members.map((username) => {
      const row = document.createElement("div");
      row.className = "tn-row";
      const name = document.createElement("strong");
      name.className = "tn-name"; name.textContent = username;
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "tn-withdraw";
      remove.textContent = fbLabel("remove");
      remove.disabled = fbState.busy;
      remove.addEventListener("click", () => void fbRemove(username));
      row.append(name, remove);
      return row;
    }));
  }
  if (fbState.notice) fbSetStatus(fbState.notice, fbState.noticeError);
}
async function fbLoad() {
  if (!fbState.supabase || fbState.loading) return;
  fbState.loading = true;
  try {
    const { data, error } = await fbState.supabase.rpc(
      RPCS.myGameFriendBoard, { p_game: fbState.game });
    if (error) throw error;
    const board = typeof data === "string" ? JSON.parse(data) : data;
    if (board?.game !== fbState.game) return; // stale tab switch
    fbState.weekStart = board.weekStart;
    fbState.weekEnd = board.weekEnd;
    fbState.members = board.members || [];
    fbState.entries = board.entries || [];
  } catch {
    fbSetStatus(fbLabel("unavailable"), true);
  } finally {
    fbState.loading = false;
    fbRender();
    if (!fbState.noticeError) fbState.notice = "";
  }
}
let fbRefreshTimer = null;
function fbScheduleRefresh() {
  clearTimeout(fbRefreshTimer);
  fbRefreshTimer = setTimeout(() => void fbLoad(), 400);
}
function fbOnGameRecorded(game) {
  if (fbState.signedIn && tnGames().includes(game)) fbScheduleRefresh();
}
function fbErrorText(error) {
  const message = String(error?.message || "");
  // Our RPCs raise plain user-facing messages; anything else is generic.
  return message && message.length < 90 && !/fetch|network|jwt|token/i.test(message)
    ? message : fbLabel("failed");
}
$("fbForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!fbState.supabase || fbState.busy) return;
  const input = $("fbUsername");
  const username = input.value.trim();
  if (!username.replace(/^@/, "")) { fbSetStatus(fbLabel("enterUsername"), true); return; }
  fbState.busy = true; fbRender();
  try {
    const { data, error } = await fbState.supabase.rpc(
      RPCS.addGameFriendBoardMember, { p_username: username });
    if (error) throw error;
    input.value = "";
    fbSetStatus(fbLabel("added").replace("{username}", data?.username || username));
  } catch (error) {
    fbSetStatus(fbErrorText(error), true);
  } finally {
    fbState.busy = false;
    await fbLoad();
  }
});
async function fbRemove(username) {
  if (!fbState.supabase || fbState.busy) return;
  fbState.busy = true; fbRender();
  try {
    const { error } = await fbState.supabase.rpc(
      RPCS.removeGameFriendBoardMember, { p_username: username });
    if (error) throw error;
    fbSetStatus(fbLabel("removed").replace("{username}", username));
  } catch (error) {
    fbSetStatus(fbErrorText(error), true);
  } finally {
    fbState.busy = false;
    await fbLoad();
  }
}
async function fbInit() {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return; // signed out: panel stays hidden
    fbState.supabase = supabase;
    fbState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesFriendBoardEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false" || data.value === "0");
      }
    } catch { /* keep fallback */ }
    fbState.enabled = enabled;
    fbSyncPanelVisibility();
    if (!enabled) return;
    fbRender();
    await fbLoad();
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") void fbLoad();
    }, Math.max(5000, Number(FB.refreshMs) || 30000));
  } catch {
    // Friend leaderboard is additive: never break solo games over it.
  }
}
void fbInit();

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

/* ---------- Daily challenge (seeded, same for everyone) ----------
   One game per IST day from GAMES.dailyChallenge; the seed is the
   day + game through the multiplayer seeded RNG, so the setup
   (word, questions, layout, passage, mines) is identical for
   everyone. Plain text on the hub; first finished score counts
   and is shown only to you. */
const DC = GAMES.dailyChallenge;
const dailyState = { enabled: false, signedIn: false, data: null,
  activeGame: null, activeDay: null, unavailable: false };
function dailyIstDay() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DC.timeZone,
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function dailyGameForDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  const epochDays = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return DC.games[epochDays % DC.games.length];
}
function dailySyncVisibility() {
  const el = $("gamesDaily");
  if (el) el.hidden = !(dailyState.enabled && dailyState.signedIn
    && currentGame === "hub" && (dailyState.data || dailyState.unavailable));
  if (typeof dailyHistorySyncVisibility === "function") {
    dailyHistorySyncVisibility();
  }
}
function dailyRender() {
  const el = $("gamesDaily");
  if (!el) return;
  el.replaceChildren();
  if (dailyState.unavailable && !dailyState.data) {
    el.textContent = DC.labels.unavailable;
    dailySyncVisibility();
    return;
  }
  const data = dailyState.data;
  if (!data) { dailySyncVisibility(); return; }
  const game = data.game || dailyGameForDay(data.day || dailyIstDay());
  const meta = GAMES.meta[game] || {};
  const text = document.createElement("span");
  text.textContent = data.completed
    ? DC.labels.done.replace("{score}", String(data.score ?? 0))
        .replace("{unit}", meta.unit ?? "").replace("{game}", meta.name ?? game)
    : DC.labels.line.replace("{game}", meta.name ?? game);
  const play = document.createElement("button");
  play.type = "button";
  play.className = "mp-rematch";
  play.textContent = data.completed ? DC.labels.playAgain : DC.labels.play;
  play.addEventListener("click", () => void dailyPlay(game));
  el.append(text, document.createTextNode(" "), play);
  dailySyncVisibility();
}
async function dailyPlay(game) {
  const day = dailyState.data?.day || dailyIstDay();
  // Reseed on every Play tap so backing out and returning still
  // starts from today's identical setup.
  mpSeedFor({ id: `${DC.seedPrefix}:${day}:${game}`, game });
  dailyState.activeGame = game;
  dailyState.activeDay = day;
  selectGame(game);
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(
      RPCS.startDailyChallenge, { p_game: game });
    if (!error && data) { dailyState.data = data; dailyRender(); }
    if (typeof dailyHistoryLoad === "function") void dailyHistoryLoad();
  } catch { /* starting is recorded best-effort; play continues */ }
}
async function dailyOnGameRecorded(event) {
  if (!dailyState.activeGame || event.game !== dailyState.activeGame) return;
  const game = dailyState.activeGame;
  dailyState.activeGame = null;
  mpClearSeed(game);
  if (dailyState.data?.completed) return; // first score already counts
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(RPCS.submitDailyChallenge,
      { p_game: game, p_score: Number(event.score) || 0 });
    if (!error && data) {
      dailyState.data = data;
      dailyRender();
    }
    if (typeof dailyHistoryLoad === "function") void dailyHistoryLoad();
  } catch { /* score submit is best-effort; the game result stands */ }
}
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    dailyState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesDailyChallengeEnabled)
        .maybeSingle();
      if (!error && data) enabled = data.value !== "false";
    } catch { /* keep fallback */ }
    dailyState.enabled = enabled;
    if (!enabled) { dailySyncVisibility(); return; }
    const { data, error } = await supabase.rpc(RPCS.myDailyChallenge);
    if (error || !data) dailyState.unavailable = true;
    else {
      dailyState.data = data;
      dailyState.enabled = data.enabled !== false;
    }
    dailyRender();
  } catch { /* daily challenge is additive */ }
})();

/* ---------- Daily challenge history (your own past days) ----------
   Plain text under today's challenge: day, game, first score or
   started-not-finished. Own entries only (server RPC), Load more
   reaches every entry, no board and no other person's scores. */
const DCH = GAMES.dailyChallengeHistory;
const dailyHistoryState = { enabled: false, signedIn: false,
  entries: null, shown: 0 };
function dailyHistorySyncVisibility() {
  const el = $("gamesDailyHistory");
  if (el) el.hidden = !(dailyHistoryState.enabled
    && dailyHistoryState.signedIn && currentGame === "hub"
    && dailyHistoryState.entries);
}
function dailyHistoryRender() {
  const el = $("gamesDailyHistory");
  if (!el || !dailyHistoryState.entries) return;
  const entries = dailyHistoryState.entries;
  el.replaceChildren();
  const title = document.createElement("p");
  title.textContent = DCH.labels.title;
  el.append(title);
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.textContent = DCH.labels.empty;
    el.append(empty);
    dailyHistorySyncVisibility();
    return;
  }
  dailyHistoryState.shown = Math.min(entries.length,
    Math.max(DCH.pageSize, dailyHistoryState.shown));
  for (const entry of entries.slice(0, dailyHistoryState.shown)) {
    const meta = GAMES.meta[entry.game] || {};
    const row = document.createElement("p");
    row.textContent = (entry.completed
      ? DCH.labels.line.replace("{score}", String(entry.score ?? 0))
          .replace("{unit}", meta.unit ?? "")
      : DCH.labels.startedLine)
      .replace("{day}", entry.day)
      .replace("{game}", meta.name ?? entry.game);
    el.append(row);
  }
  if (entries.length > DCH.pageSize) {
    const showing = document.createElement("p");
    showing.textContent = DCH.labels.showing
      .replace("{shown}", String(dailyHistoryState.shown))
      .replace("{total}", String(entries.length));
    el.append(showing);
  }
  if (dailyHistoryState.shown < entries.length) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "mp-rematch";
    more.textContent = DCH.labels.loadMore;
    more.addEventListener("click", () => {
      dailyHistoryState.shown += DCH.pageSize;
      dailyHistoryRender();
    });
    el.append(more);
  }
  dailyHistorySyncVisibility();
}
async function dailyHistoryLoad() {
  if (!dailyHistoryState.signedIn || !dailyHistoryState.enabled) return;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(
      RPCS.myDailyChallengeHistory);
    if (error || !data) return;
    dailyHistoryState.enabled = data.enabled !== false;
    dailyHistoryState.entries = Array.isArray(data.entries)
      ? data.entries : [];
    dailyHistoryRender();
  } catch { /* history is additive */ }
}
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    dailyHistoryState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value")
        .eq("key", SITE_SETTING_KEYS.gamesDailyChallengeHistoryEnabled)
        .maybeSingle();
      if (!error && data) enabled = data.value !== "false";
    } catch { /* keep fallback */ }
    dailyHistoryState.enabled = enabled;
    if (enabled) await dailyHistoryLoad();
    else dailyHistorySyncVisibility();
  } catch { /* history is additive */ }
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

/* ---------- Personal stats dashboard (hub plain-text panel) ----------
   Own per-game best/plays/last played + challenge record and win
   streaks (my_game_personal_stats RPC); private, plain text only.
   Copy central in GAMES.personalStats. */
const PS = GAMES.personalStats;
const personalStatsState = { enabled: false, signedIn: false, data: null,
  loading: false, counted: false, copyEnabled: false, lines: [] };
function personalStatsSyncVisibility() {
  const el = $("gamesPersonalStats");
  if (el) el.hidden = !(personalStatsState.enabled
    && personalStatsState.signedIn && currentGame === "hub"
    && personalStatsState.data);
}
function psFill(template, values) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template);
}
function personalStatsRender() {
  const el = $("gamesPersonalStats");
  const data = personalStatsState.data;
  if (!el || !data) { personalStatsSyncVisibility(); return; }
  const rows = (data.games || []).filter((entry) => Number(entry.plays) > 0
    || Number(entry.wins) + Number(entry.losses) + Number(entry.draws) > 0);
  const lines = [`${PS.title} \u00b7 ${PS.intro}`];
  if (!rows.length) lines.push(PS.empty);
  else {
    lines.push(psFill(PS.summary, { plays: Number(data.totalPlays) || 0,
      games: rows.filter((e) => Number(e.plays) > 0).length,
      wins: Number(data.wins) || 0, losses: Number(data.losses) || 0,
      draws: Number(data.draws) || 0 }));
    lines.push(psFill(PS.streakLine,
      { current: Number(data.currentWinStreak) || 0,
        longest: Number(data.longestWinStreak) || 0 }));
    rows.forEach((entry) => {
      const meta = GAMES.meta[entry.game] || {};
      const name = meta.name || entry.game;
      const plays = Number(entry.plays) || 0;
      if (plays > 0) {
        const last = entry.lastPlayed
          ? new Date(entry.lastPlayed).toLocaleDateString("en-IN",
              { day: "numeric", month: "short" }) : "";
        if (entry.best == null) {
          lines.push(psFill(PS.lineNoBest, { game: name, plays, last }));
        } else {
          const best = Number(entry.best);
          lines.push(psFill(plays === 1 ? PS.lineOne : PS.line,
            { game: name, plays, last, unit: meta.unit || "",
              best: Number.isInteger(best) ? best
                : Math.round(best * 10) / 10 }));
        }
      }
      if (Number(entry.wins) + Number(entry.losses)
          + Number(entry.draws) > 0) {
        lines.push(psFill(PS.challengeLine, { game: name,
          wins: Number(entry.wins) || 0, losses: Number(entry.losses) || 0,
          draws: Number(entry.draws) || 0,
          current: Number(entry.currentWinStreak) || 0,
          longest: Number(entry.longestWinStreak) || 0 }));
      }
    });
  }
  personalStatsState.lines = lines;
  const nodes = lines.map((line) => {
    const p = document.createElement("p"); p.textContent = line; return p;
  });
  // Copy personal stats (GAMES.personalStats.copy): same lines,
  // clipboard only, count-only recording.
  if (personalStatsState.copyEnabled && PS.copy) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.id = "gamesPersonalStatsCopy";
    button.textContent = PS.copy.button;
    const status = document.createElement("p");
    status.id = "gamesPersonalStatsCopyStatus";
    status.setAttribute("role", "status");
    nodes.push(button, status);
  }
  el.replaceChildren(...nodes);
  personalStatsSyncVisibility();
}
async function personalStatsLoad() {
  if (!personalStatsState.signedIn || personalStatsState.loading) return;
  personalStatsState.loading = true;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(RPCS.myGamePersonalStats);
    if (error || !data || data.enabled === false) {
      personalStatsState.enabled = false;
      personalStatsState.data = null;
    } else {
      personalStatsState.enabled = true;
      personalStatsState.data = data;
      if (!personalStatsState.counted) {
        personalStatsState.counted = true;
        const rowsShown = (data.games || [])
          .filter((entry) => Number(entry.plays) > 0).length;
        void supabase.rpc(RPCS.recordGamePersonalStatsView,
          { p_rows: rowsShown }).then(() => {}, () => {});
      }
    }
    personalStatsRender();
  } catch { /* personal stats are additive */ }
  finally { personalStatsState.loading = false; }
}
document.addEventListener("click", async (event) => {
  if (event.target.id !== "gamesPersonalStatsCopy") return;
  if (!personalStatsState.copyEnabled
      || !personalStatsState.lines.length) return;
  const status = $("gamesPersonalStatsCopyStatus");
  try {
    await navigator.clipboard.writeText(
      personalStatsState.lines.join("\n"));
  } catch {
    if (status) status.textContent = PS.copy?.failed ?? "";
    return;
  }
  if (status) status.textContent = PS.copy?.copied ?? "";
  try {
    const supabase = await getSupabaseClient();
    if (supabase) {
      void supabase.rpc(RPCS.recordGamesPersonalStatsCopy)
        .then(() => {}, () => {});
    }
  } catch { /* count only */ }
});
function personalStatsOnGameRecorded() { void personalStatsLoad(); }
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    personalStatsState.signedIn = true;
    let enabled = true;
    try {
      const [{ data, error }, copySetting] = await Promise.all([
        supabase.from(TABLES.siteSettings)
          .select("value")
          .eq("key", SITE_SETTING_KEYS.gamesPersonalStatsEnabled)
          .maybeSingle(),
        supabase.from(TABLES.siteSettings)
          .select("value")
          .eq("key", SITE_SETTING_KEYS.gamesPersonalStatsCopyEnabled)
          .maybeSingle(),
      ]);
      if (!error && data) {
        enabled = !(data.value === false || data.value === "false"
          || data.value === "0");
      }
      personalStatsState.copyEnabled =
        copySetting.data?.value !== "false";
    } catch { /* keep fallback */ }
    personalStatsState.enabled = enabled;
    if (enabled) await personalStatsLoad();
    else personalStatsSyncVisibility();
  } catch { /* personal stats are additive */ }
})();

/* ---------- Personal training plan (hub plain-text panel) ----------
   Your own weekly targets for all nine games from your bests,
   streaks and tournament entries, a suggested game for today,
   mark-played synced with real plays, and week progress
   (my_game_training_plan RPC). Copy/targets central in
   GAMES.trainingPlan; private, plain text only. */
const TR = GAMES.trainingPlan ?? { games: [], reasons: {} };
const trainingState = { enabled: false, signedIn: false, data: null,
  loading: false, counted: false, failed: false, busyGame: null,
  note: "", copyNote: "" };
const TRCOPY = TR.copy ?? {};
const trainingFill = (template, values) => Object.entries(values).reduce(
  (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
  template ?? "");
function trainingWeekText(data, plan, cfg, fmtDay) {
  return trainingFill(cfg.weekLine, {
    from: fmtDay(data.weekStart), to: fmtDay(data.weekEnd),
    done: plan.done, total: plan.total,
    gamesDone: plan.gamesDone, games: plan.rows.length });
}
function trainingStreakText(data, cfg) {
  const streak = Number(data.streakCurrent) || 0;
  return (streak === 0 ? cfg.streakStart
    : trainingFill(streak === 1 ? cfg.streakLineOne : cfg.streakLine,
      { count: streak, longest: Number(data.streakLongest) || 0 }))
    + (data.playedToday && streak > 0 ? ` \u00b7 ${cfg.playedToday}` : "");
}
function trainingRowText(row, cfg, name, unit, fmtScore) {
  const bestPart = row.best == null ? ""
    : trainingFill(cfg.rowBest, { unit: unit || "",
        best: Number.isInteger(Number(row.best))
          ? Number(row.best)
          : Math.round(Number(row.best) * 10) / 10 })
      + (row.weekBest == null ? "" : trainingFill(cfg.rowWeekBest,
        { weekBest: fmtScore(row.game, row.weekBest) }));
  return trainingFill(cfg.row, {
    game: name, weekPlays: row.weekPlays, target: row.target, bestPart,
    streakPart: (Number(row.streakCurrent) || 0) > 0
      ? trainingFill(cfg.rowStreak, { count: Number(row.streakCurrent) }) : "",
    enteredPart: row.entered ? cfg.rowEntered : "",
  }) + (row.met ? cfg.rowDone : "");
}
// Copy training plan (v546 SMALL): pure plain-text builder
// (unit-tested by extraction) -- heading, week progress,
// streak, today's suggestion, then one target/progress line
// per game, exactly as shown. Clipboard only.
function buildTrainingPlanCopyText(data, plan, cfg, nameOf, unitOf,
    fmtScore, fmtDay) {
  return [cfg.copy?.heading ?? "",
    trainingWeekText(data, plan, cfg, fmtDay),
    trainingStreakText(data, cfg),
    `${cfg.todayTitle}: ${plan.suggestion
      ? plan.suggestion.line : cfg.suggestionDone}`,
    ...plan.rows.map((row) => trainingRowText(row, cfg,
      nameOf(row.game), unitOf(row.game), fmtScore)),
  ].filter(Boolean).join("\n");
}
function trainingTarget(row, cfg) {
  const plays = Number(row?.plays) || 0;
  let target = plays === 0 ? cfg.targetNew
    : plays < cfg.learningPlays ? cfg.targetLearning
    : cfg.targetFamiliar;
  if (row?.entered) target += cfg.tournamentBonus;
  return Math.min(cfg.maxTarget, Math.max(1, target));
}
// Pure plan builder (unit-tested by extraction): rows with
// targets/progress plus today's suggested game and reason.
function buildTrainingPlan(data, cfg, nameOf, fmtScore) {
  const fill = (template, values) => Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template ?? "");
  const rows = (Array.isArray(data?.games) ? data.games : [])
    .filter((row) => cfg.games.includes(row.game))
    .map((row) => {
      const target = trainingTarget(row, cfg);
      const weekPlays = Number(row.weekPlays) || 0;
      return { ...row, target, weekPlays,
        donePlays: Math.min(weekPlays, target),
        met: weekPlays >= target, left: Math.max(0, target - weekPlays) };
    });
  const total = rows.reduce((sum, row) => sum + row.target, 0);
  const done = rows.reduce((sum, row) => sum + row.donePlays, 0);
  const gamesDone = rows.filter((row) => row.weekPlays > 0
    || row.marked).length;
  const reasonOf = (row) => {
    if (row.entered && row.weekBest == null) {
      return { rank: 0, text: cfg.reasons.tournamentNoScore };
    }
    if ((Number(row.streakCurrent) || 0) > 0 && !row.playedToday) {
      return { rank: 1, text: fill(cfg.reasons.streak,
        { count: Number(row.streakCurrent) }) };
    }
    if (row.weekBest != null && row.best != null
        && (row.game === "reaction"
          ? Number(row.weekBest) > Number(row.best)
          : Number(row.weekBest) < Number(row.best))) {
      return { rank: 2, text: fill(cfg.reasons.chaseBest, {
        weekBest: fmtScore(row.game, row.weekBest),
        best: fmtScore(row.game, row.best) }) };
    }
    if ((Number(row.plays) || 0) === 0) {
      return { rank: 3, text: cfg.reasons.tryNew };
    }
    if (row.weekPlays === 0) {
      return { rank: 4, text: cfg.reasons.notPlayed };
    }
    return { rank: 5, text: fill(cfg.reasons.targetGap,
      { left: row.left }) };
  };
  const open = rows.filter((row) => !row.met)
    .map((row) => ({ row, ...reasonOf(row) }))
    .sort((a, b) => a.rank - b.rank || b.row.left - a.row.left
      || String(a.row.lastPlayed || "")
        .localeCompare(String(b.row.lastPlayed || "")));
  const pick = open[0] ?? null;
  return { rows, total, done, gamesDone,
    suggestion: pick ? { game: pick.row.game,
      line: fill(cfg.suggestion,
        { game: nameOf(pick.row.game), reason: pick.text }) } : null };
}
function trainingSyncVisibility() {
  const el = $("gamesTrainingPlan");
  if (el) el.hidden = !(trainingState.enabled
    && trainingState.signedIn && currentGame === "hub");
}
function trainingRender() {
  const el = $("gamesTrainingPlan");
  if (!el) return;
  trainingSyncVisibility();
  if (el.hidden) return;
  const line = (text) => {
    const node = document.createElement("p");
    node.textContent = text; return node;
  };
  const title = line(`${TR.title} \u00b7 ${TR.intro}`);
  if (!trainingState.data) {
    el.replaceChildren(title,
      line(trainingState.failed ? TR.failed : TR.loading));
    return;
  }
  const data = trainingState.data;
  const plan = buildTrainingPlan(data, TR,
    (game) => GAMES.meta[game]?.name || game,
    (game, score) => mpFmtScore(game, score));
  const fmtDay = (iso) => iso ? new Date(`${iso}T00:00:00`)
    .toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
  const nodes = [title, line(trainingWeekText(data, plan, TR, fmtDay))];
  nodes.push(line(trainingStreakText(data, TR)));
  nodes.push(line(`${TR.todayTitle}: ${plan.suggestion
    ? plan.suggestion.line : TR.suggestionDone}`));
  if (plan.suggestion) {
    const playToday = document.createElement("button");
    playToday.type = "button";
    playToday.className = "game-btn";
    playToday.textContent = `${TR.play} ${GAMES.meta[plan.suggestion.game]?.name || ""}`;
    playToday.addEventListener("click",
      () => selectGame(plan.suggestion.game));
    nodes.push(playToday);
  }
  if (data.copyEnabled !== false && plan.rows.length) {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "game-btn";
    copyBtn.textContent = trainingState.copyNote || TRCOPY.button || "";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildTrainingPlanCopyText(
          data, plan, TR,
          (game) => GAMES.meta[game]?.name || game,
          (game) => GAMES.meta[game]?.unit || "",
          (game, score) => mpFmtScore(game, score), fmtDay));
        trainingState.copyNote = TRCOPY.copied ?? "";
        // Count only (no games/scores); clamped server-side.
        const supabase = await getSupabaseClient();
        if (supabase && RPCS.recordGamesTrainingPlanCopy) {
          void Promise.resolve(supabase.rpc(
            RPCS.recordGamesTrainingPlanCopy,
            { p_count: plan.rows.length })).catch(() => {});
        }
      } catch { trainingState.copyNote = TRCOPY.failed ?? ""; }
      trainingRender();
      setTimeout(() => {
        trainingState.copyNote = ""; trainingRender();
      }, TRCOPY.feedbackMs ?? 2500);
    });
    nodes.push(copyBtn);
  }
  for (const row of plan.rows) {
    const meta = GAMES.meta[row.game] || {};
    const rowEl = document.createElement("p");
    rowEl.textContent = trainingRowText(row, TR,
      meta.name || row.game, meta.unit || "",
      (game, score) => mpFmtScore(game, score));
    const play = document.createElement("button");
    play.type = "button";
    play.className = "mp-rematch";
    play.textContent = TR.play;
    play.setAttribute("aria-label", `${TR.play} ${meta.name || row.game}`);
    play.addEventListener("click", () => selectGame(row.game));
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "mp-rematch";
    const played = Boolean(row.marked) || row.weekPlays > 0;
    mark.textContent = played ? TR.marked : TR.mark;
    mark.disabled = trainingState.busyGame === row.game
      || (played && row.weekPlays > 0);
    mark.setAttribute("aria-label",
      `${played ? TR.unmark : TR.mark} ${meta.name || row.game}`);
    mark.addEventListener("click",
      () => void trainingSetMark(row.game, !played));
    rowEl.append(" ", play, " ", mark);
    nodes.push(rowEl);
  }
  if (trainingState.note) nodes.push(line(trainingState.note));
  el.replaceChildren(...nodes);
}
async function trainingLoad() {
  if (!trainingState.signedIn || trainingState.loading) return;
  trainingState.loading = true;
  trainingRender();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) { trainingState.failed = true; return; }
    const { data, error } = await supabase.rpc(
      RPCS.myGameTrainingPlan,
      { p_count_view: !trainingState.counted });
    if (error || !data) {
      trainingState.failed = true;
    } else if (data.enabled === false) {
      trainingState.enabled = false; trainingState.data = null;
    } else {
      trainingState.enabled = true;
      trainingState.data = data;
      trainingState.failed = false;
      trainingState.counted = true;
    }
  } catch { trainingState.failed = true; }
  finally { trainingState.loading = false; trainingRender(); }
}
async function trainingSetMark(game, marked) {
  if (trainingState.busyGame) return;
  trainingState.busyGame = game;
  trainingState.note = "";
  trainingRender();
  try {
    const supabase = await getSupabaseClient();
    const { data, error } = supabase
      ? await supabase.rpc(RPCS.setGameTrainingMark,
          { p_game: game, p_marked: marked })
      : { data: null, error: true };
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) trainingState.enabled = false;
      trainingState.note = TR.markFailed;
    } else if (trainingState.data) {
      trainingState.data = { ...trainingState.data,
        games: trainingState.data.games.map((row) =>
          row.game === game
            ? { ...row, marked: Boolean(data.marked) } : row) };
    }
  } catch { trainingState.note = TR.markFailed; }
  finally { trainingState.busyGame = null; trainingRender(); }
}
function trainingOnGameRecorded() { void trainingLoad(); }
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    trainingState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value")
        .eq("key", SITE_SETTING_KEYS.gamesTrainingPlanEnabled)
        .maybeSingle();
      if (!error && data) enabled = data.value !== "false";
    } catch { /* keep fallback */ }
    trainingState.enabled = enabled;
    if (enabled) await trainingLoad();
    else trainingSyncVisibility();
  } catch { /* training plan is additive */ }
})();

/* ---------- Achievement milestones (hub plain-text list) ----------
   Your own milestones from your own plays, games tried and days
   played (my_game_milestones RPC); private, plain text only, no
   board and no public counts. Copy/thresholds central in
   GAMES.milestones. */
const MS = GAMES.milestones ?? { items: [], labels: {} };
const milestonesState = { enabled: false, signedIn: false, data: null,
  loading: false, counted: false };
function milestonesSyncVisibility() {
  const el = $("gamesMilestones");
  if (el) el.hidden = !(milestonesState.enabled && milestonesState.signedIn
    && currentGame === "hub" && milestonesState.data);
}
function milestonesRender() {
  const el = $("gamesMilestones");
  const data = milestonesState.data;
  if (!el || !data) { milestonesSyncVisibility(); return; }
  const totals = { plays: Number(data.totalPlays) || 0,
    games: Number(data.distinctGames) || 0,
    days: Number(data.daysPlayed) || 0 };
  const items = MS.items ?? [];
  const reached = items.filter((item) =>
    (totals[item.metric] ?? 0) >= item.threshold);
  const next = items.find((item) =>
    (totals[item.metric] ?? 0) < item.threshold);
  el.replaceChildren();
  const title = document.createElement("p");
  title.textContent = `${MS.labels.title} \u00b7 ${MS.labels.summary
    .replace("{done}", String(reached.length))
    .replace("{total}", String(items.length))}`;
  el.append(title);
  for (const item of reached) {
    const row = document.createElement("p");
    row.textContent = MS.labels.reached.replace("{label}", item.label);
    el.append(row);
  }
  const foot = document.createElement("p");
  foot.textContent = next
    ? MS.labels.next.replace("{label}", next.label)
        .replace("{current}", String(totals[next.metric] ?? 0))
        .replace("{threshold}", String(next.threshold))
    : MS.labels.allReached;
  el.append(foot);
  milestonesSyncVisibility();
}
async function milestonesLoad() {
  if (!milestonesState.signedIn || milestonesState.loading) return;
  milestonesState.loading = true;
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc(RPCS.myGameMilestones,
      { p_count_view: !milestonesState.counted });
    if (error) {
      milestonesState.enabled = false;
      milestonesState.data = null;
    } else {
      milestonesState.enabled = true;
      milestonesState.data = data;
      milestonesState.counted = true;
    }
    milestonesRender();
  } catch { /* milestones are additive */ }
  finally { milestonesState.loading = false; }
}
function milestonesOnGameRecorded() { void milestonesLoad(); }
void (async () => {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    milestonesState.signedIn = true;
    let enabled = true;
    try {
      const { data, error } = await supabase.from(TABLES.siteSettings)
        .select("value").eq("key", SITE_SETTING_KEYS.gamesMilestonesEnabled)
        .maybeSingle();
      if (!error && data) enabled = data.value !== "false";
    } catch { /* keep fallback */ }
    milestonesState.enabled = enabled;
    if (enabled) await milestonesLoad();
    else milestonesSyncVisibility();
  } catch { /* milestones are additive */ }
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

/* ---------- Co-op pair challenges (hub panel) ----------
   Async pair challenge (GAMES.coopChallenges): invite one
   @username to reach a shared target in a scored game where
   higher is better. Both play seeded runs (seed = challenge
   id, same setup for both, like live/team challenges) inside
   the window; each player's best counts. Completion design:
   it completes as soon as the combined best reaches the
   target, or when both players have a score in, whichever
   comes first -- replaying before that only improves your
   best. Either player can cancel before completion; rematch
   is a fresh invite. Scores arrive through the games' own
   recordGameEvent path, like team challenges. Only the two
   players see a challenge; pair scores are functional, no
   public counts, no ratings, no reminders. */
const COOP = GAMES.coopChallenges ?? {};
const coopLabel = (key) => COOP.labels?.[key] || key;
const coopState = {
  enabled: false, signedIn: false, userId: null, supabase: null,
  challenges: [], busyIds: new Set(), playingId: null,
  playingGame: null, search: "", loaded: false, failed: false,
  statusFilter: "all", statusFilterEnabled: true,
  refreshing: false, refreshQueued: false, channel: null,
};
const coopIsCreator = (c) => c?.creator_id === coopState.userId;
const coopOtherUsername = (c) => coopIsCreator(c)
  ? c.partner_username : c.creator_username;
const coopMyBest = (c) => {
  const score = coopIsCreator(c) ? c.creator_score : c.partner_score;
  return score == null ? null : Number(score);
};
const coopTheirBest = (c) => {
  const score = coopIsCreator(c) ? c.partner_score : c.creator_score;
  return score == null ? null : Number(score);
};
// Pure combined/target helpers (unit-tested by extraction).
function coopCombined(c) {
  return (Number(c?.creator_score) || 0)
    + (Number(c?.partner_score) || 0);
}
function coopTargetReached(c) {
  return coopCombined(c) >= Number(c?.target_score || Infinity);
}
function coopListFor(c, me) {
  if (!c) return "completed";
  if (["completed", "declined", "expired", "cancelled"]
      .includes(c.status)) return "completed";
  if (c.status === "invited" && c.partner_id === me) return "invited";
  return "mine"; // invited by me, or active either way
}
// Status filter (v579 SMALL): central mapping, Closed
// covers declined, cancelled and expired.
function coopStatusFilterGroup(status) {
  const groups = COOP.statusFilter?.groups ?? {};
  for (const [group, statuses] of Object.entries(groups)) {
    if ((statuses ?? []).includes(status)) return group;
  }
  return status ?? "";
}
function coopMatchesStatusFilter(c, filter) {
  if (!filter || filter === "all") return true;
  return coopStatusFilterGroup(c?.status) === filter;
}
function coopMatchesSearch(c, query, gameName) {
  const q = String(query || "").trim().toLowerCase().replace(/^@+/, "");
  if (!q) return true;
  const names = [c?.creator_username, c?.partner_username]
    .map((name) => String(name || "").toLowerCase().replace(/^@+/, ""));
  return names.some((name) => name.includes(q))
    || String(gameName || c?.game || "").toLowerCase().includes(q)
    || String(c?.game || "").toLowerCase().includes(q);
}
function coopSyncPanelVisibility() {
  const panel = $("coopPanel");
  if (panel) panel.hidden = !(coopState.enabled
    && coopState.signedIn && currentGame === "hub");
  if (currentGame === "hub" && coopState.playingId) {
    // Back on the hub without finishing: the run is abandoned.
    coopState.playingId = null;
    coopState.playingGame = null;
    mpClearSeed();
  }
}
function coopSetStatus(message, isError = false) {
  const el = $("coopStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
const coopFill = (text, values) => Object.entries(values).reduce(
  (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
  text ?? "");
function coopStatusText(c) {
  const username = mpAt(coopOtherUsername(c));
  const target = mpFmtScore(c.game, c.target_score);
  const combined = mpFmtScore(c.game, coopCombined(c));
  const mine = coopMyBest(c) == null ? coopLabel("noScore")
    : mpFmtScore(c.game, coopMyBest(c));
  const theirs = coopTheirBest(c) == null ? coopLabel("noScore")
    : mpFmtScore(c.game, coopTheirBest(c));
  let line;
  if (c.status === "invited") {
    line = coopFill(coopLabel(coopIsCreator(c)
      ? "waitingLine" : "invitedLine"), { username, target });
  } else if (c.status === "active") {
    line = coopFill(coopLabel("activeLine"),
      { username, target, combined, mine, theirs });
  } else if (c.status === "completed") {
    line = coopFill(coopLabel("completedLine"), {
      username, target, combined, mine, theirs,
      result: coopTargetReached(c)
        ? coopLabel("reached") : coopLabel("missed") });
  } else {
    line = `${coopLabel(c.status)} · ${coopFill(
      coopLabel("activeLine"),
      { username, target, combined, mine, theirs })}`;
  }
  if (["invited", "active"].includes(c.status) && c.expires_at) {
    const left = Date.parse(c.expires_at) - Date.now();
    if (Number.isFinite(left) && left > 0) {
      line += ` · ${coopLabel("expiresIn")} ${mpTimeLeft(left)}`;
    }
  }
  return line;
}
function coopRenderLists() {
  const wrap = $("coopLists");
  if (!wrap) return;
  wrap.replaceChildren();
  const note = (text) => {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = text;
    wrap.append(empty);
  };
  if (!coopState.loaded) { note(coopLabel("loading")); return; }
  if (coopState.failed && !coopState.challenges.length) {
    note(coopLabel("loadFailed")); return;
  }
  const now = Date.now();
  const effective = coopState.challenges.map((c) => (
    ["invited", "active"].includes(c.status) && c.expires_at
      && Date.parse(c.expires_at) <= now
      ? { ...c, status: "expired" } : c));
  const visible = effective.filter((c) => coopMatchesSearch(
    c, coopState.search, mpGameName(c.game))
    && coopMatchesStatusFilter(c,
      coopState.statusFilterEnabled ? coopState.statusFilter : "all"));
  if (!visible.length) {
    note(coopState.statusFilterEnabled
        && coopState.statusFilter !== "all"
      ? (COOP.statusFilter?.empty ?? coopLabel("emptySearch"))
      : coopState.search.trim()
        ? coopLabel("emptySearch") : coopLabel("empty"));
    return;
  }
  const groups = [
    [coopLabel("invited"), visible.filter((c) =>
      coopListFor(c, coopState.userId) === "invited")],
    [coopLabel("mine"), visible.filter((c) =>
      coopListFor(c, coopState.userId) === "mine")],
    [coopLabel("completedList"), visible.filter((c) =>
      coopListFor(c, coopState.userId) === "completed")],
  ].filter(([, rows]) => rows.length);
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
      strong.textContent = `${mpGameName(c.game)} · ${coopFill(
        coopLabel("withPartner"),
        { username: mpAt(coopOtherUsername(c)) })}`;
      const span = document.createElement("span");
      span.textContent = coopStatusText(c);
      main.append(strong, span);
      row.append(main);
      const actions = document.createElement("div");
      actions.className = "mp-row-actions";
      const addButton = (label, action, className = "") => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `game-btn ${className}`.trim();
        button.textContent = label;
        button.dataset.coopAction = action;
        button.dataset.coopId = c.id;
        button.disabled = coopState.busyIds.has(c.id);
        actions.append(button);
      };
      if (c.status === "invited" && !coopIsCreator(c)) {
        addButton(coopLabel("accept"), "accept", "mp-accept");
        addButton(coopLabel("decline"), "decline", "mp-decline");
        addButton(coopLabel("cancel"), "cancel", "mp-cancel");
      } else if (c.status === "invited") {
        addButton(coopLabel("cancel"), "cancel", "mp-cancel");
      } else if (c.status === "active") {
        addButton(coopLabel(coopMyBest(c) == null
          ? "play" : "playAgain"), "play", "mp-accept");
        addButton(coopLabel("cancel"), "cancel", "mp-cancel");
      } else if (c.status === "completed") {
        addButton(coopLabel("rematch"), "rematch");
      }
      if (actions.children.length) row.append(actions);
      group.append(row);
    }
    wrap.append(group);
  }
}
function coopRenderAll() {
  coopSyncPanelVisibility();
  coopRenderLists();
}
async function coopRefresh() {
  if (!coopState.signedIn || !coopState.supabase) return;
  if (coopState.refreshing) { coopState.refreshQueued = true; return; }
  coopState.refreshing = true;
  try {
    let enabled = true;
    try {
      const { data, error } = await coopState.supabase
        .from(TABLES.siteSettings).select("value")
        .eq("key", SITE_SETTING_KEYS.gamesCoopChallengesEnabled)
        .maybeSingle();
      if (!error && data) {
        enabled = !(data.value === false
          || data.value === "false" || data.value === "0");
      }
    } catch { /* keep fallback */ }
    coopState.enabled = enabled;
    try {
      const { data, error } = await coopState.supabase
        .from(TABLES.siteSettings).select("value")
        .eq("key", SITE_SETTING_KEYS.gamesCoopStatusFilterEnabled)
        .maybeSingle();
      if (!error && data) {
        coopState.statusFilterEnabled = !(data.value === false
          || data.value === "false" || data.value === "0");
      }
    } catch { /* keep fallback */ }
    coopRenderStatusFilter();
    if (!enabled && !coopState.playingId) {
      coopState.loaded = true; coopRenderAll(); return;
    }
    const { data, error } = await coopState.supabase
      .rpc(RPCS.listCoopChallenges);
    if (error) throw error;
    const list = typeof data === "string" ? JSON.parse(data) : data;
    coopState.challenges = (Array.isArray(list) ? list : [])
      .sort((a, b) => Date.parse(b.created_at || 0)
        - Date.parse(a.created_at || 0));
    coopState.failed = false;
  } catch (error) {
    coopState.failed = true;
    if (currentGame === "hub") {
      coopSetStatus(`${coopLabel("unavailable")} ${
        error?.message || ""}`.trim(), true);
    }
  } finally {
    coopState.loaded = true;
    coopState.refreshing = false;
    coopRenderAll();
    if (coopState.refreshQueued) {
      coopState.refreshQueued = false;
      void coopRefresh();
    }
  }
}
async function coopRespond(challenge, action) {
  if (!challenge || coopState.busyIds.has(challenge.id)) return;
  coopState.busyIds.add(challenge.id);
  coopRenderLists();
  try {
    const { error } = await coopState.supabase
      .rpc(RPCS.respondCoopChallenge,
        { p_challenge_id: challenge.id, p_action: action });
    if (error) throw error;
    coopSetStatus(action === "accept" ? coopLabel("accepted") : "");
    await coopRefresh();
  } catch (error) {
    coopSetStatus(error?.message || coopLabel("unavailable"), true);
  } finally {
    coopState.busyIds.delete(challenge.id);
    coopRenderAll();
  }
}
function coopPlay(challenge) {
  if (!challenge || challenge.status !== "active") return;
  if (typeof mpIsBusy === "function" && mpIsBusy(challenge.game)) {
    coopSetStatus(coopLabel("unavailable"), true);
    return;
  }
  coopState.playingId = challenge.id;
  coopState.playingGame = challenge.game;
  mpSeedFor(challenge); // same seeded setup for both players
  coopSetStatus(coopLabel("playingNote"));
  selectGame(challenge.game);
}
async function coopOnGameRecorded(event) {
  if (!coopState.playingId || !event
      || event.game !== coopState.playingGame) return;
  if (typeof mpIsBusy === "function" && mpIsBusy(event.game)) return;
  const challengeId = coopState.playingId;
  const score = Math.max(0, Math.round(Number(event.score) || 0));
  coopState.playingId = null;
  coopState.playingGame = null;
  mpClearSeed(event.game);
  try {
    const { error } = await coopState.supabase
      .rpc(RPCS.submitCoopChallengeScore,
        { p_challenge_id: challengeId, p_score: score });
    if (error) throw error;
    coopSetStatus(coopLabel("submitted"));
  } catch {
    coopSetStatus(coopLabel("submitFailed"), true);
  }
  void coopRefresh();
}
async function coopCreate(partner, game, target, rematchOf = null) {
  const { error } = await coopState.supabase
    .rpc(RPCS.createCoopChallenge, {
      p_partner_username: partner, p_game: game,
      p_target_score: target, p_rematch_of: rematchOf });
  if (error) throw error;
}
function coopSyncTarget() {
  const game = $("coopGameSelect")?.value;
  const input = $("coopTarget");
  if (!game || !input) return;
  const [min, max] = COOP.targetBounds?.[game] ?? [];
  if (min != null) input.min = String(min);
  if (max != null) input.max = String(max);
  input.value = String(COOP.targets?.[game] ?? "");
}
function coopRenderPanelChrome() {
  if (!$("coopPanel")) return;
  $("coopTitle").textContent = COOP.title;
  $("coopIntro").textContent = COOP.intro;
  $("coopGameLabel").textContent = coopLabel("game");
  $("coopPartnerLabel").textContent = coopLabel("partner");
  $("coopTargetLabel").textContent = coopLabel("target");
  $("coopPartner").placeholder = coopLabel("usernamePlaceholder");
  $("coopCreateBtn").textContent = coopLabel("create");
  $("coopSearchLabel").textContent = coopLabel("search");
  $("coopSearch").placeholder = coopLabel("searchPlaceholder");
  $("coopGameSelect").replaceChildren(...(COOP.games ?? [])
    .filter((game) => GAMES.meta?.[game])
    .map((game) => {
      const option = document.createElement("option");
      option.value = game;
      option.textContent = mpGameName(game);
      return option;
    }));
  coopSyncTarget();
  coopRenderStatusFilter();
}
function coopRenderStatusFilter() {
  const row = $("coopStatusFilter");
  if (!row) return;
  const SF = COOP.statusFilter ?? {};
  row.hidden = !coopState.statusFilterEnabled;
  row.setAttribute("aria-label", SF.label ?? "");
  row.replaceChildren();
  if (!coopState.statusFilterEnabled) return;
  const label = document.createElement("span");
  label.textContent = SF.label ?? "";
  row.append(label);
  for (const [value, text] of [["all", SF.allLabel ?? "All"],
      ...(SF.options ?? [])]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.textContent = value === coopState.statusFilter
      ? `${text} \u2713` : text;
    button.setAttribute("aria-pressed",
      String(value === coopState.statusFilter));
    button.addEventListener("click", () => {
      if (coopState.statusFilter === value) return;
      coopState.statusFilter = value;
      coopRenderStatusFilter();
      coopRenderLists();
      // Count only; never which status was picked.
      if (coopState.supabase && RPCS.recordGamesCoopStatusFilter) {
        void coopState.supabase
          .rpc(RPCS.recordGamesCoopStatusFilter).catch(() => {});
      }
    });
    row.append(button);
  }
}
$("coopGameSelect")?.addEventListener("change", coopSyncTarget);
$("coopSearch")?.addEventListener("input", (event) => {
  coopState.search = event.target.value;
  coopRenderLists();
});
$("coopForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!coopState.enabled || !coopState.supabase) return;
  const partner = $("coopPartner").value.trim().replace(/^@+/, "");
  const game = $("coopGameSelect").value;
  const target = Math.round(Number($("coopTarget").value));
  if (!partner) { coopSetStatus(coopLabel("fillAll"), true); return; }
  if (presenceLabel.replace(/^@+/, "").toLowerCase()
      === partner.toLowerCase()) {
    coopSetStatus(coopLabel("self"), true); return;
  }
  const [min, max] = COOP.targetBounds?.[game] ?? [];
  if (!Number.isFinite(target)
      || (min != null && (target < min || target > max))) {
    coopSetStatus(coopFill(coopLabel("targetRange"),
      { min, max, game: mpGameName(game) }), true);
    return;
  }
  const button = $("coopCreateBtn");
  button.disabled = true;
  button.textContent = coopLabel("sending");
  coopSetStatus("");
  try {
    await coopCreate(partner, game, target);
    $("coopPartner").value = "";
    coopSetStatus(coopLabel("sent"));
    await coopRefresh();
  } catch (error) {
    coopSetStatus(`${coopLabel("failed")} ${
      error?.message || ""}`.trim(), true);
  } finally {
    button.disabled = false;
    button.textContent = coopLabel("create");
    coopRenderAll();
  }
});
$("coopLists")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-coop-action]");
  if (!button) return;
  const challenge = coopState.challenges.find(
    (c) => c.id === button.dataset.coopId);
  if (!challenge) return;
  const action = button.dataset.coopAction;
  if (["accept", "decline", "cancel"].includes(action)) {
    void coopRespond(challenge, action);
  } else if (action === "play") coopPlay(challenge);
  else if (action === "rematch") {
    if (coopState.busyIds.has(challenge.id)) return;
    coopState.busyIds.add(challenge.id);
    coopRenderLists();
    try {
      await coopCreate(
        String(coopOtherUsername(challenge) || "").replace(/^@+/, ""),
        challenge.game, Number(challenge.target_score), challenge.id);
      coopSetStatus(coopLabel("sent"));
      await coopRefresh();
    } catch (error) {
      coopSetStatus(`${coopLabel("failed")} ${
        error?.message || ""}`.trim(), true);
    } finally {
      coopState.busyIds.delete(challenge.id);
      coopRenderAll();
    }
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void coopRefresh();
});
async function coopInit() {
  coopRenderPanelChrome();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return; // signed out: panel stays hidden
    coopState.supabase = supabase;
    coopState.userId = session.user.id;
    coopState.signedIn = true;
    await coopRefresh();
    try {
      const base = CHANNELS?.gameCoopChallengesLive
        || "game-coop-challenges-live";
      coopState.channel = supabase.channel(`${base}:${coopState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameCoopChallenges },
          () => void coopRefresh())
        .subscribe();
    } catch { /* polling fallback below covers realtime failure */ }
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") {
        void coopRefresh();
      }
    }, Math.max(3000, Number(COOP.refreshMs) || 8000));
  } catch {
    // Co-op challenges are additive: never break solo games.
  }
}
void coopInit();

/* ---------- Bracket tournament manager (hub panel) ----------
   Single-elimination brackets (GAMES.bracketTournaments):
   organiser creates for a central scored game at a central
   size, invites by @username or join code, participants
   accept/decline, organiser seeds and starts when full or
   with byes (more than half accepted, top seeds bye).
   Match pairs play the existing seeded flow (seed = match
   id, like co-op); scores submit through recordGameEvent
   and the server advances the winner. Only organiser and
   participants see a bracket; no public counts/ratings. */
const BRACKET = GAMES.bracketTournaments ?? {};
const bracketLabel = (key) => BRACKET.labels?.[key] || key;
const bracketState = {
  enabled: false, signedIn: false, userId: null, supabase: null,
  brackets: [], busyIds: new Set(), playingMatchId: null,
  playingGame: null, search: "", list: "open",
  gameFilter: "all", gameFilterEnabled: true,
  loaded: false, failed: false,
  refreshing: false, refreshQueued: false, channel: null,
};
const bracketFill = (text, values) => Object.entries(values).reduce(
  (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
  text ?? "");
// Pure helpers (unit-tested by extraction): standard
// seeding order, list bucket and search matching.
function bracketSeedOrder(size) {
  let order = [1, 2];
  while (order.length < size) {
    const next = [];
    for (const seed of order) {
      next.push(seed, order.length * 2 + 1 - seed);
    }
    order = next;
  }
  return order;
}
function bracketCanStart(size, accepted) {
  return accepted > size / 2 && accepted <= size;
}
function bracketListFor(b, me) {
  if (!b) return "completed";
  if (["completed", "cancelled"].includes(b.status)) {
    return "completed";
  }
  if (b.organiserId === me) return "organising";
  if (b.myStatus === "invited") return "open";
  if (b.status === "open") return "open";
  return "mine";
}
function bracketMatchesSearch(b, query, gameName) {
  const q = String(query || "").trim().toLowerCase()
    .replace(/^@+/, "");
  if (!q) return true;
  const names = [b?.organiserUsername, b?.winnerUsername,
    ...(b?.participants ?? []).map((p) => p.username)]
    .map((name) => String(name || "").toLowerCase()
      .replace(/^@+/, ""));
  return String(b?.title || "").toLowerCase().includes(q)
    || String(gameName || b?.game || "").toLowerCase()
      .includes(q)
    || String(b?.game || "").toLowerCase().includes(q)
    || names.some((name) => name.includes(q));
}
// Game filter (BRACKET.gameFilter): plain All plus the
// central games present in own or invited brackets,
// composing with lists and search. Pure helpers.
function bracketGameFilterOptions(brackets, gameOrder) {
  const present = new Set((brackets ?? [])
    .map((b) => b?.game).filter(Boolean));
  return (gameOrder ?? []).filter((game) =>
    present.has(game));
}
function bracketMatchesGameFilter(b, gameFilter) {
  if (!gameFilter || gameFilter === "all") return true;
  return b?.game === gameFilter;
}
function bracketSyncPanelVisibility() {
  const panel = $("bracketPanel");
  if (panel) panel.hidden = !(bracketState.enabled
    && bracketState.signedIn && currentGame === "hub");
  if (currentGame === "hub" && bracketState.playingMatchId) {
    bracketState.playingMatchId = null;
    bracketState.playingGame = null;
    mpClearSeed();
  }
}
function bracketSetStatus(message, isError = false) {
  const el = $("bracketStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
function bracketStatusLine(b) {
  const key = { open: "statusOpen", running: "statusRunning",
    completed: "statusCompleted",
    cancelled: "statusCancelled" }[b.status];
  let line = bracketLabel(key);
  if (b.status === "completed" && b.winnerUsername) {
    line += ` · ${bracketFill(bracketLabel("winnerLine"),
      { username: mpAt(b.winnerUsername) })}`;
  }
  return line;
}
function bracketRenderListsRow() {
  const row = $("bracketListsRow");
  if (!row) return;
  row.replaceChildren();
  for (const [value, label] of BRACKET.lists ?? []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.textContent = value === bracketState.list
      ? `${label} ✓` : label;
    button.setAttribute("aria-pressed",
      String(value === bracketState.list));
    button.addEventListener("click", () => {
      bracketState.list = value;
      bracketRenderListsRow();
      bracketRenderLists();
    });
    row.append(button);
  }
}
function bracketButton(label, action, bracketId,
    extra = {}, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `game-btn ${className}`.trim();
  button.textContent = label;
  button.dataset.bracketAction = action;
  button.dataset.bracketId = bracketId;
  for (const [key, value] of Object.entries(extra)) {
    button.dataset[key] = value;
  }
  button.disabled = bracketState.busyIds.has(bracketId);
  return button;
}
function bracketRenderBracket(b, group) {
  const me = bracketState.userId;
  const isOrganiser = b.organiserId === me;
  const row = document.createElement("div");
  row.className = "mp-row";
  const main = document.createElement("div");
  main.className = "mp-row-main";
  const strong = document.createElement("strong");
  strong.textContent = `${b.title} · ${mpGameName(b.game)} · ${
    bracketFill(bracketLabel("sizeOption"),
      { size: b.size })}`;
  main.append(strong);
  const lines = [
    `${bracketStatusLine(b)} · ${bracketFill(
      bracketLabel("organiserLine"),
      { username: mpAt(b.organiserUsername) })}`,
  ];
  if (b.status === "open") {
    lines.push(bracketFill(bracketLabel("codeLine"),
      { code: b.joinCode }));
  }
  for (const text of lines) {
    const span = document.createElement("span");
    span.textContent = text;
    main.append(span);
  }
  row.append(main);
  const actions = document.createElement("div");
  actions.className = "mp-row-actions";
  if (b.myStatus === "invited" && b.status === "open") {
    actions.append(
      bracketButton(bracketLabel("accept"), "accept",
        b.id, {}, "mp-accept"),
      bracketButton(bracketLabel("decline"), "decline",
        b.id, {}, "mp-decline"));
  }
  if (b.myStatus === "accepted" && !isOrganiser
      && b.status === "open") {
    actions.append(bracketButton(
      bracketLabel("withdraw"), "withdraw", b.id,
      {}, "mp-cancel"));
  }
  if (isOrganiser && b.status === "open") {
    const accepted = (b.participants ?? [])
      .filter((p) => p.status === "accepted").length;
    const start = bracketButton(bracketLabel("start"),
      "start", b.id, {}, "mp-accept");
    start.disabled = start.disabled
      || !bracketCanStart(b.size, accepted);
    actions.append(start);
  }
  if (isOrganiser && ["open", "running"].includes(b.status)) {
    actions.append(bracketButton(bracketLabel("cancel"),
      "cancel", b.id, {}, "mp-cancel"));
  }
  if (actions.children.length) row.append(actions);
  group.append(row);

  const detail = document.createElement("div");
  detail.className = "mp-group";
  const addLine = (text) => {
    const p = document.createElement("p");
    p.className = "mp-empty";
    p.textContent = text;
    detail.append(p);
    return p;
  };
  if (isOrganiser && b.status === "open") {
    addLine(bracketLabel("startHint"));
    const form = document.createElement("form");
    form.className = "mp-form";
    form.dataset.bracketInviteForm = b.id;
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = bracketLabel("inviteLabel");
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.placeholder = bracketLabel("invitePlaceholder");
    input.setAttribute("aria-label",
      bracketLabel("inviteLabel"));
    label.append(span, input);
    const invite = document.createElement("button");
    invite.type = "submit";
    invite.className = "game-btn";
    invite.textContent = bracketLabel("invite");
    invite.disabled = bracketState.busyIds.has(b.id);
    form.append(label, invite);
    detail.append(form);
  }
  const heading = document.createElement("h3");
  heading.textContent = bracketLabel("participantsTitle");
  detail.append(heading);
  for (const p of b.participants ?? []) {
    const line = document.createElement("div");
    line.className = "mp-row";
    const who = document.createElement("div");
    who.className = "mp-row-main";
    const name = document.createElement("span");
    name.textContent = p.status === "accepted"
      ? bracketFill(bracketLabel("seedLine"),
        { seed: p.seed, username: mpAt(p.username) })
      : bracketFill(bracketLabel(
        p.status === "invited"
          ? "invitedLine" : "declinedLine"),
        { username: mpAt(p.username) });
    who.append(name);
    line.append(who);
    if (isOrganiser && b.status === "open"
        && p.status === "accepted") {
      const seedActions = document.createElement("div");
      seedActions.className = "mp-row-actions";
      seedActions.append(
        bracketButton(bracketLabel("moveUp"), "seed_up",
          b.id, { bracketUser: p.userId }),
        bracketButton(bracketLabel("moveDown"), "seed_down",
          b.id, { bracketUser: p.userId }));
      line.append(seedActions);
    }
    detail.append(line);
  }
  const rounds = [...new Set((b.matches ?? [])
    .map((m) => m.round))].sort((a, z) => a - z);
  const lastRound = rounds[rounds.length - 1];
  for (const round of rounds) {
    const roundHeading = document.createElement("h3");
    roundHeading.textContent = round === lastRound
      && b.status !== "open"
      ? bracketLabel("finalLine")
      : bracketFill(bracketLabel("roundLine"), { round });
    detail.append(roundHeading);
    for (const m of (b.matches ?? [])
        .filter((match) => match.round === round)) {
      const line = document.createElement("div");
      line.className = "mp-row";
      const who = document.createElement("div");
      who.className = "mp-row-main";
      const name = document.createElement("span");
      if (m.status === "bye") {
        name.textContent = bracketFill(
          bracketLabel("byeLine"),
          { username: mpAt(m.winnerUsername) });
      } else if (!m.playerOneId || !m.playerTwoId) {
        const known = m.playerOneUsername
          || m.playerTwoUsername;
        name.textContent = known
          ? `${mpAt(known)} · ${
            bracketLabel("waitingOpponent")}`
          : bracketLabel("waitingOpponent");
      } else if (m.scoreOne != null || m.scoreTwo != null) {
        name.textContent = bracketFill(
          bracketLabel("matchScoreLine"), {
            one: mpAt(m.playerOneUsername),
            two: mpAt(m.playerTwoUsername),
            scoreOne: m.scoreOne == null
              ? bracketLabel("waitingOpponent")
              : mpFmtScore(b.game, m.scoreOne),
            scoreTwo: m.scoreTwo == null
              ? bracketLabel("waitingOpponent")
              : mpFmtScore(b.game, m.scoreTwo),
          });
      } else {
        name.textContent = bracketFill(
          bracketLabel("matchLine"), {
            one: mpAt(m.playerOneUsername),
            two: mpAt(m.playerTwoUsername),
          });
      }
      who.append(name);
      line.append(who);
      const myScore = me === m.playerOneId ? m.scoreOne
        : me === m.playerTwoId ? m.scoreTwo : undefined;
      if (b.status === "running" && m.status === "ready"
          && myScore !== undefined) {
        const matchActions = document.createElement("div");
        matchActions.className = "mp-row-actions";
        if (myScore == null) {
          matchActions.append(bracketButton(
            bracketLabel("playMatch"), "play", b.id,
            { bracketMatch: m.id }, "mp-accept"));
        } else {
          const waiting = document.createElement("span");
          waiting.textContent =
            bracketLabel("waitingScore");
          matchActions.append(waiting);
        }
        line.append(matchActions);
      }
      detail.append(line);
    }
  }
  if ((b.matches ?? []).length) {
    addLine(bracketLabel("tieNote"));
  }
  group.append(detail);
}
function bracketRenderGameFilter() {
  const row = $("bracketGameFilter");
  if (!row) return;
  const GF = BRACKET.gameFilter ?? {};
  const options = bracketState.gameFilterEnabled
    ? bracketGameFilterOptions(bracketState.brackets,
        BRACKET.games ?? []) : [];
  if (!options.includes(bracketState.gameFilter)) {
    bracketState.gameFilter = "all";
  }
  row.hidden = !bracketState.gameFilterEnabled
    || !options.length;
  row.setAttribute("aria-label", GF.label ?? "");
  row.replaceChildren();
  if (row.hidden) return;
  const label = document.createElement("span");
  label.textContent = GF.label ?? "";
  row.append(label);
  for (const [value, text] of [["all", GF.allLabel ?? "All"],
      ...options.map((game) => [game, mpGameName(game)])]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.textContent = value === bracketState.gameFilter
      ? `${text} \u2713` : text;
    button.setAttribute("aria-pressed",
      String(value === bracketState.gameFilter));
    button.addEventListener("click", () => {
      if (bracketState.gameFilter === value) return;
      bracketState.gameFilter = value;
      bracketRenderGameFilter();
      bracketRenderLists();
      // Count only; never which game was picked.
      if (bracketState.supabase
          && RPCS.recordGamesBracketGameFilter) {
        void bracketState.supabase
          .rpc(RPCS.recordGamesBracketGameFilter)
          .then(() => {}, () => {});
      }
    });
    row.append(button);
  }
}
function bracketRenderLists() {
  const wrap = $("bracketLists");
  if (!wrap) return;
  wrap.replaceChildren();
  const note = (text) => {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = text;
    wrap.append(empty);
  };
  if (!bracketState.loaded) {
    note(bracketLabel("loading"));
    return;
  }
  if (bracketState.failed && !bracketState.brackets.length) {
    note(bracketLabel("loadFailed"));
    return;
  }
  const visible = bracketState.brackets.filter((b) =>
    bracketListFor(b, bracketState.userId)
      === bracketState.list
    && bracketMatchesGameFilter(b,
      bracketState.gameFilterEnabled
        ? bracketState.gameFilter : "all")
    && bracketMatchesSearch(b, bracketState.search,
      mpGameName(b.game)));
  if (!visible.length) {
    note(bracketState.gameFilterEnabled
        && bracketState.gameFilter !== "all"
      ? (BRACKET.gameFilter?.empty
          ?? bracketLabel("emptySearch"))
      : bracketState.search.trim()
        ? bracketLabel("emptySearch")
        : bracketLabel("empty"));
    return;
  }
  const group = document.createElement("div");
  group.className = "mp-group";
  for (const b of visible) bracketRenderBracket(b, group);
  wrap.append(group);
}
function bracketRenderAll() {
  bracketSyncPanelVisibility();
  bracketRenderGameFilter();
  bracketRenderListsRow();
  bracketRenderLists();
}
async function bracketRefresh() {
  if (!bracketState.signedIn || !bracketState.supabase) return;
  if (bracketState.refreshing) {
    bracketState.refreshQueued = true;
    return;
  }
  bracketState.refreshing = true;
  try {
    const { data, error } = await bracketState.supabase
      .rpc(RPCS.myGameBrackets);
    if (error) throw error;
    const payload = typeof data === "string"
      ? JSON.parse(data) : data;
    bracketState.enabled = payload?.enabled !== false;
    bracketState.brackets = Array.isArray(payload?.brackets)
      ? payload.brackets : [];
    bracketState.failed = false;
  } catch (error) {
    bracketState.failed = true;
    if (currentGame === "hub") {
      bracketSetStatus(`${bracketLabel("unavailable")} ${
        error?.message || ""}`.trim(), true);
    }
  } finally {
    bracketState.loaded = true;
    bracketState.refreshing = false;
    bracketRenderAll();
    if (bracketState.refreshQueued) {
      bracketState.refreshQueued = false;
      void bracketRefresh();
    }
  }
}
async function bracketAct(bracketId, rpc, args,
    doneText, failText) {
  if (bracketState.busyIds.has(bracketId)) return;
  bracketState.busyIds.add(bracketId);
  bracketRenderLists();
  try {
    const { data, error } = await bracketState.supabase
      .rpc(rpc, args);
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    bracketSetStatus(doneText || "");
    await bracketRefresh();
    bracketSetStatus(doneText || "");
  } catch {
    bracketSetStatus(failText || bracketLabel("actionFailed"),
      true);
  } finally {
    bracketState.busyIds.delete(bracketId);
    bracketRenderAll();
  }
}
function bracketPlay(bracket, match) {
  if (!bracket || !match || match.status !== "ready") return;
  if (typeof mpIsBusy === "function"
      && mpIsBusy(bracket.game)) {
    bracketSetStatus(bracketLabel("unavailable"), true);
    return;
  }
  bracketState.playingMatchId = match.id;
  bracketState.playingGame = bracket.game;
  mpSeedFor({ id: match.id, game: bracket.game });
  bracketSetStatus(bracketLabel("playingNote"));
  selectGame(bracket.game);
}
async function bracketOnGameRecorded(event) {
  if (!bracketState.playingMatchId || !event
      || event.game !== bracketState.playingGame) return;
  if (typeof mpIsBusy === "function"
      && mpIsBusy(event.game)) return;
  const matchId = bracketState.playingMatchId;
  const score = Math.max(0,
    Math.round(Number(event.score) || 0));
  bracketState.playingMatchId = null;
  bracketState.playingGame = null;
  mpClearSeed(event.game);
  try {
    const { data, error } = await bracketState.supabase
      .rpc(RPCS.submitGameBracketScore, {
        p_match_id: matchId, p_game: event.game,
        p_score: score });
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    bracketSetStatus(bracketLabel("submitted"));
  } catch {
    bracketSetStatus(bracketLabel("submitFailed"), true);
  }
  void bracketRefresh();
}
function bracketRenderPanelChrome() {
  if (!$("bracketPanel")) return;
  $("bracketTitle").textContent = BRACKET.title;
  $("bracketIntro").textContent = BRACKET.intro;
  $("bracketTitleLabel").textContent = bracketLabel("title");
  $("bracketName").placeholder =
    bracketLabel("titlePlaceholder");
  $("bracketName").maxLength = BRACKET.titleMaxLength ?? 80;
  $("bracketGameLabel").textContent = bracketLabel("game");
  $("bracketSizeLabel").textContent = bracketLabel("size");
  $("bracketCreateBtn").textContent = bracketLabel("create");
  $("bracketJoinLabel").textContent =
    bracketLabel("joinCode");
  $("bracketJoinCode").placeholder =
    bracketLabel("joinPlaceholder");
  $("bracketJoinCode").maxLength = BRACKET.codeLength ?? 6;
  $("bracketJoinBtn").textContent = bracketLabel("join");
  $("bracketSearchLabel").textContent =
    bracketLabel("search");
  $("bracketSearch").placeholder =
    bracketLabel("searchPlaceholder");
  $("bracketSearch").maxLength =
    BRACKET.searchMaxLength ?? 80;
  $("bracketGameSelect").replaceChildren(
    ...(BRACKET.games ?? [])
      .filter((game) => GAMES.meta?.[game])
      .map((game) => {
        const option = document.createElement("option");
        option.value = game;
        option.textContent = mpGameName(game);
        return option;
      }));
  $("bracketSizeSelect").replaceChildren(
    ...(BRACKET.sizes ?? []).map((size) => {
      const option = document.createElement("option");
      option.value = String(size);
      option.textContent = bracketFill(
        bracketLabel("sizeOption"), { size });
      return option;
    }));
}
$("bracketSearch")?.addEventListener("input", (event) => {
  bracketState.search = event.target.value;
  bracketRenderLists();
});
$("bracketForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!bracketState.enabled || !bracketState.supabase) return;
  const title = $("bracketName").value.trim();
  const button = $("bracketCreateBtn");
  button.disabled = true;
  button.textContent = bracketLabel("creating");
  try {
    const { data, error } = await bracketState.supabase
      .rpc(RPCS.createGameBracket, {
        p_title: title,
        p_game: $("bracketGameSelect").value,
        p_size: Number($("bracketSizeSelect").value) });
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    $("bracketName").value = "";
    bracketState.list = "organising";
    bracketSetStatus(bracketLabel("created"));
    await bracketRefresh();
    bracketSetStatus(bracketLabel("created"));
  } catch {
    bracketSetStatus(bracketLabel("createFailed"), true);
  } finally {
    button.disabled = false;
    button.textContent = bracketLabel("create");
    bracketRenderAll();
  }
});
$("bracketJoinForm")?.addEventListener("submit",
  async (event) => {
    event.preventDefault();
    if (!bracketState.enabled
        || !bracketState.supabase) return;
    const code = $("bracketJoinCode").value.trim();
    if (!code) return;
    try {
      const { data, error } = await bracketState.supabase
        .rpc(RPCS.joinGameBracket, { p_code: code });
      if (error || data?.ok === false) {
        throw error || new Error("not ok");
      }
      $("bracketJoinCode").value = "";
      bracketState.list = "open";
      bracketSetStatus(bracketLabel("joined"));
      await bracketRefresh();
      bracketSetStatus(bracketLabel("joined"));
    } catch {
      bracketSetStatus(bracketLabel("joinFailed"), true);
    }
  });
$("bracketLists")?.addEventListener("submit", (event) => {
  const form = event.target.closest(
    "[data-bracket-invite-form]");
  if (!form) return;
  event.preventDefault();
  const bracketId = form.dataset.bracketInviteForm;
  const username = form.querySelector("input")?.value
    .trim().replace(/^@+/, "");
  if (!username) return;
  void bracketAct(bracketId,
    RPCS.inviteGameBracketParticipant,
    { p_bracket_id: bracketId, p_username: username },
    bracketLabel("invited"), bracketLabel("inviteFailed"));
});
$("bracketLists")?.addEventListener("click", (event) => {
  const button = event.target.closest(
    "[data-bracket-action]");
  if (!button || button.disabled) return;
  const bracket = bracketState.brackets.find(
    (b) => b.id === button.dataset.bracketId);
  if (!bracket) return;
  const action = button.dataset.bracketAction;
  if (["accept", "decline", "withdraw"].includes(action)) {
    void bracketAct(bracket.id, RPCS.respondGameBracket,
      { p_bracket_id: bracket.id, p_action: action },
      bracketLabel(action === "accept" ? "accepted"
        : action === "decline" ? "declined" : "withdrawn"));
  } else if (["seed_up", "seed_down", "start", "cancel"]
      .includes(action)) {
    void bracketAct(bracket.id, RPCS.manageGameBracket,
      { p_bracket_id: bracket.id, p_action: action,
        p_user_id: button.dataset.bracketUser || null },
      action === "start" ? bracketLabel("started")
        : action === "cancel"
          ? bracketLabel("cancelled") : "",
      action === "start"
        ? bracketLabel("startFailed") : undefined);
  } else if (action === "play") {
    const match = (bracket.matches ?? []).find(
      (m) => m.id === button.dataset.bracketMatch);
    bracketPlay(bracket, match);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void bracketRefresh();
});
async function bracketInit() {
  bracketRenderPanelChrome();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } =
      await supabase.auth.getSession();
    if (!session?.user) return;
    bracketState.supabase = supabase;
    bracketState.userId = session.user.id;
    bracketState.signedIn = true;
    try {
      const { data, error } = await supabase
        .from(TABLES.siteSettings).select("value")
        .eq("key",
          SITE_SETTING_KEYS.gamesBracketGameFilterEnabled)
        .maybeSingle();
      if (!error && data) {
        bracketState.gameFilterEnabled = !(data.value === false
          || data.value === "false" || data.value === "0");
        if (!bracketState.gameFilterEnabled) {
          bracketState.gameFilter = "all";
        }
      }
    } catch { /* keep fallback */ }
    await bracketRefresh();
    try {
      const base = CHANNELS?.gameBracketsLive
        || "game-brackets-live";
      bracketState.channel = supabase
        .channel(`${base}:${bracketState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameBrackets },
          () => void bracketRefresh())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameBracketParticipants },
          () => void bracketRefresh())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameBracketMatches },
          () => void bracketRefresh())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") {
        void bracketRefresh();
      }
    }, Math.max(3000, Number(BRACKET.refreshMs) || 8000));
  } catch {
    // Brackets are additive: never break solo games.
  }
}
void bracketInit();

/* ---------- Friends ladder (hub panel) ----------
   Private weekly ladder (GAMES.friendsLadder): the
   organiser creates a ladder for a central scored
   game, invites friends by @username or shares a join
   code, invitees accept or decline. Every week
   (Monday-Sunday IST) each accepted member's best
   score from seeded runs (seed = ladder + week, same
   setup for everyone that week, like co-op/brackets)
   counts; scores submit through recordGameEvent and
   the server keeps only the best. Standings and
   past-week history are member-only; invited people
   never see scores. The organiser closes or removes
   members, members leave, blocked people are excluded
   server-side. No public counts, ratings, reminders. */
const LADDER = GAMES.friendsLadder ?? {};
const ladderLabel = (key) => LADDER.labels?.[key] || key;
const ladderState = {
  enabled: false, signedIn: false, userId: null,
  supabase: null, ladders: [], busyIds: new Set(),
  playingId: null, playingGame: null, search: "",
  list: "mine", gameFilter: "all", gameFilterEnabled: true,
  weekStart: null, weekEnd: null,
  loaded: false, failed: false,
  refreshing: false, refreshQueued: false, channel: null,
};
const ladderFill = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) =>
    out.replaceAll(`{${key}}`, String(value)), text ?? "");
// Pure helpers (unit-tested by extraction): list
// bucket, search matching, week grouping, standings
// with shared ranks for ties and not-played members.
function ladderListFor(l, me) {
  if (!l) return "completed";
  if (l.status === "closed") return "completed";
  if (l.myStatus === "invited") return "invited";
  return "mine"; // organiser or accepted member
}
function ladderMatchesSearch(l, query, gameName) {
  const q = String(query || "").trim().toLowerCase()
    .replace(/^@+/, "");
  if (!q) return true;
  const names = [l?.organiserUsername,
    ...(l?.members ?? []).map((m) => m.username)]
    .map((name) => String(name || "").toLowerCase()
      .replace(/^@+/, ""));
  return String(l?.title || "").toLowerCase().includes(q)
    || String(gameName || l?.game || "")
      .toLowerCase().includes(q)
    || String(l?.game || "").toLowerCase().includes(q)
    || names.some((name) => name.includes(q));
}
// Game filter (LADDER.gameFilter): plain All plus the
// central games present in own or invited ladders,
// composing with lists and search. Pure helpers.
function ladderGameFilterOptions(ladders, gameOrder) {
  const present = new Set((ladders ?? [])
    .map((l) => l?.game).filter(Boolean));
  return (gameOrder ?? []).filter((game) =>
    present.has(game));
}
function ladderMatchesGameFilter(l, gameFilter) {
  if (!gameFilter || gameFilter === "all") return true;
  return l?.game === gameFilter;
}
function ladderWeeks(scores) {
  const weeks = [...new Set((scores ?? [])
    .map((s) => s?.weekStart).filter(Boolean))];
  return weeks.sort().reverse();
}
function ladderStandings(members, scores, weekStart) {
  const best = new Map((scores ?? [])
    .filter((s) => s?.weekStart === weekStart)
    .map((s) => [s.userId, Number(s.bestScore)]));
  const rows = (members ?? [])
    .filter((m) => m?.status === "accepted")
    .map((m) => ({
      userId: m.userId, username: m.username,
      bestScore: best.has(m.userId)
        ? best.get(m.userId) : null,
    }))
    .sort((a, z) => (z.bestScore ?? -1) - (a.bestScore ?? -1)
      || String(a.username).localeCompare(String(z.username)));
  let rank = 0;
  let previous = null;
  rows.forEach((row, index) => {
    if (row.bestScore == null) { row.rank = null; return; }
    if (previous === null || row.bestScore !== previous) {
      rank = index + 1;
      previous = row.bestScore;
    }
    row.rank = rank;
  });
  return rows;
}
function ladderSyncPanelVisibility() {
  const panel = $("ladderPanel");
  if (panel) panel.hidden = !(ladderState.enabled
    && ladderState.signedIn && currentGame === "hub");
  if (currentGame === "hub" && ladderState.playingId) {
    ladderState.playingId = null;
    ladderState.playingGame = null;
    mpClearSeed();
  }
}
function ladderSetStatus(message, isError = false) {
  const el = $("ladderStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
function ladderButton(label, action, ladderId,
    extra = {}, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `game-btn ${className}`.trim();
  button.textContent = label;
  button.dataset.ladderAction = action;
  button.dataset.ladderId = ladderId;
  for (const [key, value] of Object.entries(extra)) {
    button.dataset[key] = value;
  }
  button.disabled = ladderState.busyIds.has(ladderId);
  return button;
}
function ladderRenderStandings(l, detail, weekStart,
    headingText) {
  const rows = ladderStandings(l.members, l.scores,
    weekStart);
  if (!rows.length) return;
  const heading = document.createElement("h3");
  heading.textContent = headingText;
  detail.append(heading);
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = "mp-row";
    const who = document.createElement("div");
    who.className = "mp-row-main";
    const name = document.createElement("span");
    name.textContent = row.bestScore == null
      ? ladderFill(ladderLabel("noScoreLine"),
        { username: mpAt(row.username) })
      : ladderFill(ladderLabel("standingLine"), {
        rank: row.rank,
        username: mpAt(row.username),
        score: mpFmtScore(l.game, row.bestScore),
      });
    who.append(name);
    line.append(who);
    detail.append(line);
  }
}
function ladderRenderLadder(l, group) {
  const me = ladderState.userId;
  const isOrganiser = l.organiserId === me;
  const isMember = isOrganiser || l.myStatus === "accepted";
  const row = document.createElement("div");
  row.className = "mp-row";
  const main = document.createElement("div");
  main.className = "mp-row-main";
  const strong = document.createElement("strong");
  strong.textContent = `${l.title} · ${mpGameName(l.game)}`;
  main.append(strong);
  const lines = [
    `${ladderLabel(l.status === "closed"
      ? "statusClosed" : "statusOpen")} · ${ladderFill(
      ladderLabel("organiserLine"),
      { username: mpAt(l.organiserUsername) })}`,
  ];
  if (l.status === "open" && l.joinCode) {
    lines.push(ladderFill(ladderLabel("codeLine"),
      { code: l.joinCode }));
  }
  if (l.status === "open" && ladderState.weekStart) {
    lines.push(ladderFill(ladderLabel("weekLine"), {
      start: ladderState.weekStart,
      end: ladderState.weekEnd,
    }));
  }
  for (const text of lines) {
    const span = document.createElement("span");
    span.textContent = text;
    main.append(span);
  }
  row.append(main);
  const actions = document.createElement("div");
  actions.className = "mp-row-actions";
  if (l.myStatus === "invited" && l.status === "open") {
    actions.append(
      ladderButton(ladderLabel("accept"), "accept",
        l.id, {}, "mp-accept"),
      ladderButton(ladderLabel("decline"), "decline",
        l.id, {}, "mp-decline"));
  }
  if (isMember && l.status === "open") {
    const mine = (l.scores ?? []).some((s) =>
      s.userId === me
      && s.weekStart === ladderState.weekStart);
    actions.append(ladderButton(
      ladderLabel(mine ? "playAgain" : "play"),
      "play", l.id, {}, "mp-accept"));
  }
  if (l.myStatus === "accepted" && !isOrganiser
      && l.status === "open") {
    actions.append(ladderButton(ladderLabel("leave"),
      "leave", l.id, {}, "mp-cancel"));
  }
  if (isOrganiser && l.status === "open") {
    actions.append(ladderButton(ladderLabel("close"),
      "close", l.id, {}, "mp-cancel"));
  }
  if (actions.children.length) row.append(actions);
  group.append(row);

  const detail = document.createElement("div");
  detail.className = "mp-group";
  if (isOrganiser && l.status === "open") {
    const form = document.createElement("form");
    form.className = "mp-form";
    form.dataset.ladderInviteForm = l.id;
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = ladderLabel("inviteLabel");
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.placeholder = ladderLabel("invitePlaceholder");
    input.setAttribute("aria-label",
      ladderLabel("inviteLabel"));
    label.append(span, input);
    const invite = document.createElement("button");
    invite.type = "submit";
    invite.className = "game-btn";
    invite.textContent = ladderLabel("invite");
    invite.disabled = ladderState.busyIds.has(l.id);
    form.append(label, invite);
    detail.append(form);
  }
  if (isMember) {
    ladderRenderStandings(l, detail,
      ladderState.weekStart,
      ladderLabel("standingsTitle"));
    const past = ladderWeeks(l.scores)
      .filter((week) => week !== ladderState.weekStart);
    if (past.length) {
      const heading = document.createElement("h3");
      heading.textContent = ladderLabel("historyTitle");
      detail.append(heading);
      for (const week of past) {
        ladderRenderStandings(l, detail, week,
          ladderFill(ladderLabel("weekOfLine"),
            { start: week }));
      }
    }
    const heading = document.createElement("h3");
    heading.textContent = ladderLabel("membersTitle");
    detail.append(heading);
    for (const m of l.members ?? []) {
      const line = document.createElement("div");
      line.className = "mp-row";
      const who = document.createElement("div");
      who.className = "mp-row-main";
      const name = document.createElement("span");
      name.textContent = m.status === "invited"
        ? ladderFill(ladderLabel("invitedLine"),
          { username: mpAt(m.username) })
        : mpAt(m.username);
      who.append(name);
      line.append(who);
      if (isOrganiser && l.status === "open"
          && m.userId !== me) {
        const memberActions = document.createElement("div");
        memberActions.className = "mp-row-actions";
        memberActions.append(ladderButton(
          ladderLabel("remove"), "remove", l.id,
          { ladderUser: m.userId }, "mp-cancel"));
        line.append(memberActions);
      }
      detail.append(line);
    }
  }
  if (detail.children.length) group.append(detail);
}
function ladderRenderListsRow() {
  const rowEl = $("ladderListsRow");
  if (!rowEl) return;
  rowEl.replaceChildren();
  for (const [value, label] of LADDER.lists ?? []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.textContent = value === ladderState.list
      ? `${label} ✓` : label;
    button.setAttribute("aria-pressed",
      String(value === ladderState.list));
    button.addEventListener("click", () => {
      ladderState.list = value;
      ladderRenderListsRow();
      ladderRenderLists();
    });
    rowEl.append(button);
  }
}
function ladderRenderGameFilter() {
  const row = $("ladderGameFilter");
  if (!row) return;
  const GF = LADDER.gameFilter ?? {};
  const options = ladderState.gameFilterEnabled
    ? ladderGameFilterOptions(ladderState.ladders,
        LADDER.games ?? []) : [];
  if (!options.includes(ladderState.gameFilter)) {
    ladderState.gameFilter = "all";
  }
  row.hidden = !ladderState.gameFilterEnabled
    || !options.length;
  row.setAttribute("aria-label", GF.label ?? "");
  row.replaceChildren();
  if (row.hidden) return;
  const label = document.createElement("span");
  label.textContent = GF.label ?? "";
  row.append(label);
  for (const [value, text] of [["all", GF.allLabel ?? "All"],
      ...options.map((game) => [game, mpGameName(game)])]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-btn";
    button.textContent = value === ladderState.gameFilter
      ? `${text} \u2713` : text;
    button.setAttribute("aria-pressed",
      String(value === ladderState.gameFilter));
    button.addEventListener("click", () => {
      if (ladderState.gameFilter === value) return;
      ladderState.gameFilter = value;
      ladderRenderGameFilter();
      ladderRenderLists();
      // Count only; never which game was picked.
      if (ladderState.supabase
          && RPCS.recordGamesFriendsLadderGameFilter) {
        void ladderState.supabase
          .rpc(RPCS.recordGamesFriendsLadderGameFilter)
          .then(() => {}, () => {});
      }
    });
    row.append(button);
  }
}
function ladderRenderLists() {
  const wrap = $("ladderLists");
  if (!wrap) return;
  wrap.replaceChildren();
  const note = (text) => {
    const empty = document.createElement("p");
    empty.className = "mp-empty";
    empty.textContent = text;
    wrap.append(empty);
  };
  if (!ladderState.loaded) {
    note(ladderLabel("loading"));
    return;
  }
  if (ladderState.failed && !ladderState.ladders.length) {
    note(ladderLabel("loadFailed"));
    return;
  }
  const visible = ladderState.ladders.filter((l) =>
    ladderListFor(l, ladderState.userId)
      === ladderState.list
    && ladderMatchesGameFilter(l,
      ladderState.gameFilterEnabled
        ? ladderState.gameFilter : "all")
    && ladderMatchesSearch(l, ladderState.search,
      mpGameName(l.game)));
  if (!visible.length) {
    note(ladderState.gameFilterEnabled
        && ladderState.gameFilter !== "all"
      ? (LADDER.gameFilter?.empty
          ?? ladderLabel("emptySearch"))
      : ladderState.search.trim()
        ? ladderLabel("emptySearch")
        : ladderLabel("empty"));
    return;
  }
  const group = document.createElement("div");
  group.className = "mp-group";
  for (const l of visible) ladderRenderLadder(l, group);
  wrap.append(group);
}
function ladderRenderAll() {
  ladderSyncPanelVisibility();
  ladderRenderGameFilter();
  ladderRenderListsRow();
  ladderRenderLists();
}
async function ladderRefresh() {
  if (!ladderState.signedIn || !ladderState.supabase) return;
  if (ladderState.refreshing) {
    ladderState.refreshQueued = true;
    return;
  }
  ladderState.refreshing = true;
  try {
    const { data, error } = await ladderState.supabase
      .rpc(RPCS.myGameFriendsLadders);
    if (error) throw error;
    const payload = typeof data === "string"
      ? JSON.parse(data) : data;
    ladderState.enabled = payload?.enabled !== false;
    ladderState.weekStart = payload?.weekStart ?? null;
    ladderState.weekEnd = payload?.weekEnd ?? null;
    ladderState.ladders = Array.isArray(payload?.ladders)
      ? payload.ladders : [];
    ladderState.failed = false;
  } catch (error) {
    ladderState.failed = true;
    if (currentGame === "hub") {
      ladderSetStatus(`${ladderLabel("unavailable")} ${
        error?.message || ""}`.trim(), true);
    }
  } finally {
    ladderState.loaded = true;
    ladderState.refreshing = false;
    ladderRenderAll();
    if (ladderState.refreshQueued) {
      ladderState.refreshQueued = false;
      void ladderRefresh();
    }
  }
}
async function ladderAct(ladderId, rpc, args,
    doneText, failText) {
  if (ladderState.busyIds.has(ladderId)) return;
  ladderState.busyIds.add(ladderId);
  ladderRenderLists();
  try {
    const { data, error } = await ladderState.supabase
      .rpc(rpc, args);
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    ladderSetStatus(doneText || "");
    await ladderRefresh();
    ladderSetStatus(doneText || "");
  } catch {
    ladderSetStatus(failText || ladderLabel("actionFailed"),
      true);
  } finally {
    ladderState.busyIds.delete(ladderId);
    ladderRenderAll();
  }
}
function ladderPlay(ladder) {
  if (!ladder || ladder.status !== "open") return;
  if (typeof mpIsBusy === "function"
      && mpIsBusy(ladder.game)) {
    ladderSetStatus(ladderLabel("unavailable"), true);
    return;
  }
  ladderState.playingId = ladder.id;
  ladderState.playingGame = ladder.game;
  // Same seeded setup for every member this week.
  mpSeedFor({
    id: `${ladder.id}:${ladderState.weekStart || ""}`,
    game: ladder.game,
  });
  ladderSetStatus(ladderLabel("playingNote"));
  selectGame(ladder.game);
}
async function ladderOnGameRecorded(event) {
  if (!ladderState.playingId || !event
      || event.game !== ladderState.playingGame) return;
  if (typeof mpIsBusy === "function"
      && mpIsBusy(event.game)) return;
  const ladderId = ladderState.playingId;
  const score = Math.max(0,
    Math.round(Number(event.score) || 0));
  ladderState.playingId = null;
  ladderState.playingGame = null;
  mpClearSeed(event.game);
  try {
    const { data, error } = await ladderState.supabase
      .rpc(RPCS.submitGameFriendsLadderScore, {
        p_ladder_id: ladderId, p_game: event.game,
        p_week_start: ladderState.weekStart,
        p_score: score });
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    ladderSetStatus(ladderLabel("submitted"));
  } catch {
    ladderSetStatus(ladderLabel("submitFailed"), true);
  }
  void ladderRefresh();
}
function ladderRenderPanelChrome() {
  if (!$("ladderPanel")) return;
  $("ladderTitle").textContent = LADDER.title;
  $("ladderIntro").textContent = LADDER.intro;
  $("ladderTitleLabel").textContent = ladderLabel("title");
  $("ladderName").placeholder =
    ladderLabel("titlePlaceholder");
  $("ladderName").maxLength = LADDER.titleMaxLength ?? 80;
  $("ladderGameLabel").textContent = ladderLabel("game");
  $("ladderCreateBtn").textContent = ladderLabel("create");
  $("ladderJoinLabel").textContent =
    ladderLabel("joinCode");
  $("ladderJoinCode").placeholder =
    ladderLabel("joinPlaceholder");
  $("ladderJoinCode").maxLength = LADDER.codeLength ?? 6;
  $("ladderJoinBtn").textContent = ladderLabel("join");
  $("ladderSearchLabel").textContent =
    ladderLabel("search");
  $("ladderSearch").placeholder =
    ladderLabel("searchPlaceholder");
  $("ladderSearch").maxLength =
    LADDER.searchMaxLength ?? 80;
  $("ladderGameSelect").replaceChildren(
    ...(LADDER.games ?? [])
      .filter((game) => GAMES.meta?.[game])
      .map((game) => {
        const option = document.createElement("option");
        option.value = game;
        option.textContent = mpGameName(game);
        return option;
      }));
}
$("ladderSearch")?.addEventListener("input", (event) => {
  ladderState.search = event.target.value;
  ladderRenderLists();
});
$("ladderForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!ladderState.enabled || !ladderState.supabase) return;
  const title = $("ladderName").value.trim();
  const button = $("ladderCreateBtn");
  button.disabled = true;
  button.textContent = ladderLabel("creating");
  try {
    const { data, error } = await ladderState.supabase
      .rpc(RPCS.createGameFriendsLadder, {
        p_title: title,
        p_game: $("ladderGameSelect").value });
    if (error || data?.ok === false) {
      throw error || new Error("not ok");
    }
    $("ladderName").value = "";
    ladderState.list = "mine";
    ladderSetStatus(ladderLabel("created"));
    await ladderRefresh();
    ladderSetStatus(ladderLabel("created"));
  } catch {
    ladderSetStatus(ladderLabel("createFailed"), true);
  } finally {
    button.disabled = false;
    button.textContent = ladderLabel("create");
    ladderRenderAll();
  }
});
$("ladderJoinForm")?.addEventListener("submit",
  async (event) => {
    event.preventDefault();
    if (!ladderState.enabled
        || !ladderState.supabase) return;
    const code = $("ladderJoinCode").value.trim();
    if (!code) return;
    try {
      const { data, error } = await ladderState.supabase
        .rpc(RPCS.joinGameFriendsLadder, { p_code: code });
      if (error || data?.ok === false) {
        throw error || new Error("not ok");
      }
      $("ladderJoinCode").value = "";
      ladderState.list = "mine";
      ladderSetStatus(ladderLabel("joined"));
      await ladderRefresh();
      ladderSetStatus(ladderLabel("joined"));
    } catch {
      ladderSetStatus(ladderLabel("joinFailed"), true);
    }
  });
$("ladderLists")?.addEventListener("submit", (event) => {
  const form = event.target.closest(
    "[data-ladder-invite-form]");
  if (!form) return;
  event.preventDefault();
  const ladderId = form.dataset.ladderInviteForm;
  const username = form.querySelector("input")?.value
    .trim().replace(/^@+/, "");
  if (!username) return;
  void ladderAct(ladderId,
    RPCS.inviteGameFriendsLadderMember,
    { p_ladder_id: ladderId, p_username: username },
    ladderLabel("invited"), ladderLabel("inviteFailed"));
});
$("ladderLists")?.addEventListener("click", (event) => {
  const button = event.target.closest(
    "[data-ladder-action]");
  if (!button || button.disabled) return;
  const ladder = ladderState.ladders.find(
    (l) => l.id === button.dataset.ladderId);
  if (!ladder) return;
  const action = button.dataset.ladderAction;
  if (["accept", "decline", "leave"].includes(action)) {
    void ladderAct(ladder.id,
      RPCS.respondGameFriendsLadder,
      { p_ladder_id: ladder.id, p_action: action },
      ladderLabel(action === "accept" ? "accepted"
        : action === "decline" ? "declined" : "left"));
  } else if (["close", "remove"].includes(action)) {
    void ladderAct(ladder.id,
      RPCS.manageGameFriendsLadder,
      { p_ladder_id: ladder.id, p_action: action,
        p_user_id: button.dataset.ladderUser || null },
      ladderLabel(action === "close"
        ? "closed" : "removed"));
  } else if (action === "play") {
    ladderPlay(ladder);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void ladderRefresh();
});
async function ladderInit() {
  ladderRenderPanelChrome();
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    const { data: { session } } =
      await supabase.auth.getSession();
    if (!session?.user) return;
    ladderState.supabase = supabase;
    ladderState.userId = session.user.id;
    ladderState.signedIn = true;
    try {
      const { data, error } = await supabase
        .from(TABLES.siteSettings).select("value")
        .eq("key",
          SITE_SETTING_KEYS.gamesFriendsLadderGameFilterEnabled)
        .maybeSingle();
      if (!error && data) {
        ladderState.gameFilterEnabled = !(data.value === false
          || data.value === "false" || data.value === "0");
        if (!ladderState.gameFilterEnabled) {
          ladderState.gameFilter = "all";
        }
      }
    } catch { /* keep fallback */ }
    await ladderRefresh();
    try {
      const base = CHANNELS?.gameFriendsLaddersLive
        || "game-friends-ladders-live";
      ladderState.channel = supabase
        .channel(`${base}:${ladderState.userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameFriendsLadders },
          () => void ladderRefresh())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameFriendsLadderMembers },
          () => void ladderRefresh())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.gameFriendsLadderScores },
          () => void ladderRefresh())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    setInterval(() => {
      if (!document.hidden && currentGame === "hub") {
        void ladderRefresh();
      }
    }, Math.max(3000, Number(LADDER.refreshMs) || 8000));
  } catch {
    // Ladders are additive: never break solo games.
  }
}
void ladderInit();
