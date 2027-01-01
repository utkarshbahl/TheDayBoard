// Games Corner data + persistence, ported from legacy games.html,
// scripts/games.js, scripts/games-sentences.js and the GAMES /
// STORAGE_KEYS / TABLES / RPCS / SITE_SETTING_KEYS blocks in
// scripts/config.js. Local bests keep the exact legacy localStorage
// keys; finished games also insert into game_events and the hub reads
// the personal streak / personal-bests RPCs, exactly as legacy does.
// No tournaments, challenges, rematch, ratings or public counts.
import { z } from "zod";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "@/lib/data/central-keys";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const GAME_IDS = [
  "typing",
  "reaction",
  "stop",
  "word",
  "trivia",
  "memory",
  "merge",
  "snake",
  "mines",
] as const;
export type GameId = (typeof GAME_IDS)[number];

export interface GameMeta {
  name: string;
  icon: string;
  endIcon: string;
  hubText: string;
  hubTag: string;
  tagline: string;
  start: string;
  unit: string;
}

// GAMES.meta, verbatim.
export const GAME_META: Record<GameId, GameMeta> = {
  typing: {
    name: "Key Rush",
    icon: "⌨️",
    endIcon: "🏁",
    hubText: "Type the endless passage. How fast are your fingers?",
    hubTag: "Solo · 30–60s",
    tagline: "Type the endless passage. Green is right, red is wrong.",
    start: "Start typing",
    unit: "WPM",
  },
  reaction: {
    name: "Blink Reflex",
    icon: "⚡",
    endIcon: "⚡",
    hubText: "Wait for green, then tap before you can think.",
    hubTag: "Solo · reflex",
    tagline: "Wait for green, then tap as fast as you can. Early is a foul.",
    start: "Start",
    unit: "ms",
  },
  stop: {
    name: "Blind Stop",
    icon: "⏱️",
    endIcon: "🏆",
    hubText: "Stop the invisible timer dead on target. Pass the phone.",
    hubTag: "2–4 players · same phone",
    tagline: "Stop the invisible timer dead on target. Pass the phone each turn.",
    start: "Set up players",
    unit: "wins",
  },
  word: {
    name: "Word Duel",
    icon: "🔤",
    endIcon: "🎉",
    hubText: "Guess the secret 5-letter word in six tries — solo, or a friend sets it.",
    hubTag: "Solo / duel · word",
    tagline: "Guess the 5-letter word in six tries. Green right, blue near, grey out.",
    start: "New solo word",
    unit: "pts",
  },
  trivia: {
    name: "Brain Rush",
    icon: "🧠",
    endIcon: "🏆",
    hubText: "Ten questions, fifteen seconds each. Fast answers score more.",
    hubTag: "Solo · trivia",
    tagline: "Ten questions, fifteen seconds each. Fast answers score more.",
    start: "Start quiz",
    unit: "pts",
  },
  memory: {
    name: "Pair Up",
    icon: "🃏",
    endIcon: "✨",
    hubText: "Flip the cards and match all eight pairs in as few moves as you can.",
    hubTag: "Solo · memory",
    tagline: "Flip cards and match all eight pairs in as few moves as you can.",
    start: "Shuffle & play",
    unit: "pts",
  },
  merge: {
    name: "Merge 2048",
    icon: "🧱",
    endIcon: "🧱",
    hubText: "Slide the tiles, merge the numbers, chase the 2048 tile.",
    hubTag: "Solo · puzzle",
    tagline: "Slide tiles, merge same numbers, chase the 2048 tile.",
    start: "New game",
    unit: "pts",
  },
  snake: {
    name: "Sky Snake",
    icon: "🐍",
    endIcon: "💥",
    hubText: "Eat, grow, speed up — just do not bite yourself.",
    hubTag: "Solo · arcade",
    tagline: "Eat the red food, grow longer, do not bite yourself or the walls.",
    start: "Start",
    unit: "pts",
  },
  mines: {
    name: "Minefield",
    icon: "💣",
    endIcon: "🚩",
    hubText: "Clear the board without stepping on one of the ten mines.",
    hubTag: "Solo · logic",
    tagline: "Reveal every safe square. Numbers count neighbouring mines. Flag the rest.",
    start: "New board",
    unit: "pts",
  },
};

// GAMES tuning constants, verbatim.
export const GAMES_CONFIG = {
  presenceHeartbeatMs: 30 * 1000,
  reactionMinDelayMs: 1200,
  reactionMaxDelayMs: 4500,
  stopTargetMinSeconds: 2,
  stopTargetMaxSeconds: 9.99,
  typingInitialSentences: 14,
  typingAppendSentences: 8,
  typingLookaheadChars: 700,
  typingTickMs: 250,
  playerNameMax: 24,
  wordGuesses: 6,
  wordLength: 5,
  triviaRounds: 10,
  triviaSeconds: 15,
  memoryPairs: 8,
  memoryFlipBackMs: 700,
  mergeSize: 4,
  mergeTarget: 2048,
  mergeAnimMs: 170,
  mergeSpawnFourChance: 0.1,
  snakeCells: 20,
  snakeStartMs: 170,
  snakeMinMs: 80,
  snakeSpeedUpMs: 4,
  minesRows: 9,
  minesCols: 9,
  minesCount: 10,
  minesMineIcon: "💣",
  minesFlagIcon: "🚩",
  overlayBurstPieces: 36,
} as const;

export const MEMORY_SYMBOLS = ["⭐", "❤️", "🔷", "🟢", "🔺", "🟪", "🌸", "☀️"] as const;

// Legacy STORAGE_KEYS for games — identical so bests survive migration.
export const GAME_BEST_KEYS = {
  typing: STORAGE_KEYS.gamesTypingBest,
  word: STORAGE_KEYS.gamesWordBest,
  trivia: STORAGE_KEYS.gamesTriviaBest,
  memory: STORAGE_KEYS.gamesMemoryBest,
  merge: STORAGE_KEYS.gamesMergeBest,
  snake: STORAGE_KEYS.gamesSnakeBest,
  mines: STORAGE_KEYS.gamesMinesBest,
} as const;
export type GameBestId = keyof typeof GAME_BEST_KEYS;

const GAME_TABLES = {
  gameEvents: "game_events",
  gamePresence: "game_presence",
  userProfiles: "user_profiles",
  siteSettings: "site_settings",
} as const;
const GAME_RPCS = {
  ensureMyUsername: "ensure_my_username",
  myGameStreak: "my_game_streak",
  myGamePersonalBests: "my_game_personal_bests",
} as const;
const GAME_SETTING_KEYS = {
  streaksEnabled: SITE_SETTING_KEYS.gamesStreaksEnabled,
  personalBestsEnabled: SITE_SETTING_KEYS.gamesPersonalBestsEnabled,
} as const;

export function shuffle<T>(list: readonly T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function readBest(game: GameBestId): number | null {
  try {
    const value = Number(localStorage.getItem(GAME_BEST_KEYS[game]));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Store only if it improves the record (legacy setBest). Returns the best. */
export function setBest(game: GameBestId, value: number, lower = false): number | null {
  const best = readBest(game);
  if (best == null || (lower ? value < best : value > best)) {
    try {
      localStorage.setItem(GAME_BEST_KEYS[game], String(value));
    } catch {
      // Best is best-effort, as in legacy.
    }
  }
  return readBest(game);
}

export interface GameEvent {
  game: GameId;
  score: number;
  won?: boolean;
  players?: number;
  accuracy?: number;
  duration_seconds?: number;
}

export interface GamesIdentity {
  signedIn: boolean;
  /** Legacy usernameReady gate: signed-out is ready, signed-in needs a profile. */
  ready: boolean;
  /** @username when known, else "Player" (single-label identity rule). */
  label: string;
}

const SIGNED_OUT: GamesIdentity = { signedIn: false, ready: true, label: "Player" };

/**
 * Resolve who is playing: ensure the auto-assigned @username (never
 * prompted), then read it for presence / overlay / Blind Stop default.
 */
export async function loadGamesIdentity(): Promise<GamesIdentity> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return SIGNED_OUT;
    try {
      await supabase.rpc(GAME_RPCS.ensureMyUsername);
    } catch {
      // DB trigger/backfill still covers assignment (legacy username-gate).
    }
    const { data: profile, error } = await supabase
      .from(GAME_TABLES.userProfiles)
      .select("username")
      .eq("id", session.user.id)
      .maybeSingle();
    // Legacy ensureUsername never blocks recording/presence: a
    // missing/unreadable profile row only costs the @label.
    if (error || !profile) return { signedIn: true, ready: true, label: "Player" };
    const username = typeof profile.username === "string" ? profile.username.trim().replace(/^@+/, "") : "";
    return { signedIn: true, ready: true, label: username ? `@${username}` : "Player" };
  } catch {
    return SIGNED_OUT;
  }
}

/** Insert a finished-game row (legacy recordGameEvent). Best-effort. */
export async function recordGameEvent(event: GameEvent, identity: GamesIdentity): Promise<boolean> {
  if (!identity.ready || !identity.signedIn) return false;
  try {
    const supabase = await getSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return false;
    const { error } = await supabase
      .from(GAME_TABLES.gameEvents)
      .insert({ user_id: session.user.id, ...event });
    return !error;
  } catch {
    return false;
  }
}

/** Presence heartbeat for Admin (legacy heartbeatPresence). Best-effort. */
export async function heartbeatGamePresence(game: GameId | "hub", identity: GamesIdentity): Promise<void> {
  if (!identity.ready || !identity.signedIn) return;
  try {
    const supabase = await getSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return;
    await supabase.from(GAME_TABLES.gamePresence).upsert(
      {
        user_id: session.user.id,
        display_name: identity.label,
        game,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  } catch {
    // Presence is best-effort.
  }
}

const streakSchema = z.looseObject({
  current: z.coerce.number().optional(),
  longest: z.coerce.number().optional(),
  playedToday: z.boolean().optional(),
  games: z.array(z.looseObject({ game: z.string(), current: z.coerce.number().optional() })).optional(),
});
export type GameStreak = z.infer<typeof streakSchema>;

const bestsSchema = z.looseObject({
  totalPlays: z.coerce.number().optional(),
  games: z
    .array(
      z.looseObject({
        game: z.string(),
        plays: z.coerce.number().optional(),
        best: z.coerce.number().nullable().optional(),
      }),
    )
    .optional(),
});
export type GamePersonalBests = z.infer<typeof bestsSchema>;

async function settingEnabled(key: string): Promise<boolean> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data, error } = await supabase
      .from(GAME_TABLES.siteSettings)
      .select("value")
      .eq("key", key)
      .maybeSingle();
    if (error || !data) return true;
    const value: unknown = data.value;
    return !(value === false || value === "false" || value === "0");
  } catch {
    return true;
  }
}

/** Daily streak (my_game_streak RPC), honouring the Admin toggle. */
export async function loadGameStreak(identity: GamesIdentity): Promise<GameStreak | null> {
  if (!identity.signedIn) return null;
  if (!(await settingEnabled(GAME_SETTING_KEYS.streaksEnabled))) return null;
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data, error } = await supabase.rpc(GAME_RPCS.myGameStreak);
    if (error || !data) return null;
    const parsed = streakSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Personal bests (my_game_personal_bests RPC), honouring the Admin toggle. */
export async function loadGamePersonalBests(identity: GamesIdentity): Promise<GamePersonalBests | null> {
  if (!identity.signedIn) return null;
  if (!(await settingEnabled(GAME_SETTING_KEYS.personalBestsEnabled))) return null;
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data, error } = await supabase.rpc(GAME_RPCS.myGamePersonalBests);
    if (error || !data) return null;
    const parsed = bestsSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Word bank (GAMES.wordBank), verbatim.
export const WORD_BANK: readonly string[] = [
  "apple",
  "brave",
  "cloud",
  "dance",
  "eagle",
  "flame",
  "grape",
  "house",
  "ivory",
  "jewel",
  "karma",
  "lemon",
  "mango",
  "night",
  "ocean",
  "piano",
  "queen",
  "river",
  "solar",
  "tiger",
  "umbra",
  "vivid",
  "water",
  "xenon",
  "yield",
  "zebra",
  "amber",
  "basil",
  "cabin",
  "delta",
  "ember",
  "frost",
  "globe",
  "harbor",
  "inlet",
  "jolly",
  "koala",
  "lunar",
  "maple",
  "noble",
  "olive",
  "pearl",
  "quilt",
  "ridge",
  "salsa",
  "tulip",
  "urban",
  "velvet",
  "willow",
  "yonder",
  "zephyr",
  "atlas",
  "birch",
  "cider",
  "drift",
  "elbow",
  "fern",
  "gecko",
  "hazel",
  "iris",
  "jade",
  "kiosk",
  "lotus",
  "misty",
  "north",
  "onyx",
  "plaza",
  "quest",
  "robin",
  "sable",
  "topaz",
  "ultra",
  "vapor",
  "waltz",
  "youth",
  "zinc",
  "arrow",
  "bloom",
  "comet",
  "dune",
  "echo",
  "flint",
  "grove",
  "haven",
];

// Brain Rush questions (GAMES.triviaQuestions), verbatim:
// [question, options, correct index].
export const TRIVIA_QUESTIONS: readonly (readonly [string, readonly string[], number])[] = [
  ["Which planet is known as the Red Planet?", ["Venus", "Mars", "Jupiter", "Mercury"], 1],
  ["What is the chemical symbol for gold?", ["Ag", "Fe", "Au", "Pb"], 2],
  ["How many sides does a hexagon have?", ["5", "6", "7", "8"], 1],
  ["Which ocean is the largest?", ["Atlantic", "Indian", "Arctic", "Pacific"], 3],
  ["Who painted the Mona Lisa?", ["Van Gogh", "Picasso", "Da Vinci", "Rembrandt"], 2],
  ["What is 15% of 200?", ["20", "25", "30", "35"], 2],
  ["Which gas do plants absorb?", ["Oxygen", "Nitrogen", "Carbon dioxide", "Helium"], 2],
  ["In which year did humans first land on the Moon?", ["1965", "1969", "1972", "1959"], 1],
  ["What is the capital of Japan?", ["Seoul", "Beijing", "Bangkok", "Tokyo"], 3],
  ["Which organ pumps blood through the body?", ["Liver", "Heart", "Lung", "Kidney"], 1],
  ["How many minutes are in 2.5 hours?", ["120", "140", "150", "160"], 2],
  ["Which language has the most native speakers?", ["English", "Hindi", "Spanish", "Mandarin"], 3],
  ["What force keeps us on the ground?", ["Magnetism", "Friction", "Gravity", "Inertia"], 2],
  ["Which is the smallest prime number?", ["0", "1", "2", "3"], 2],
  ["The Great Wall is in which country?", ["Japan", "China", "Korea", "Mongolia"], 1],
  ["Which metal is liquid at room temperature?", ["Iron", "Mercury", "Copper", "Aluminium"], 1],
  ["How many continents are there?", ["5", "6", "7", "8"], 2],
  ["Which instrument measures temperature?", ["Barometer", "Thermometer", "Altimeter", "Hygrometer"], 1],
  ["What is the main ingredient in guacamole?", ["Tomato", "Avocado", "Onion", "Pepper"], 1],
  ["Which country invented paper?", ["Egypt", "Greece", "China", "India"], 2],
  ["Square root of 144?", ["11", "12", "13", "14"], 1],
  ["Which bird cannot fly but swims?", ["Eagle", "Penguin", "Owl", "Falcon"], 1],
  ["H2O is better known as?", ["Salt", "Oxygen", "Water", "Hydrogen"], 2],
  ["Which is the longest river in the world?", ["Amazon", "Nile", "Yangtze", "Mississippi"], 1],
];

// Key Rush sentence bank (scripts/games-sentences.js), verbatim. Text is
// generated endlessly from this bank so a passage never runs out.
export const TYPING_SENTENCES: readonly string[] = [
  "The morning light spilled across the quiet street while people opened their windows and listened to birds calling from the trees.",
  "A good story can carry you across oceans and mountains without asking you to leave the comfort of your favourite chair.",
  "She checked the map twice before choosing the narrow road that wound through green fields toward the distant river.",
  "Learning a new skill feels difficult at first but patient practice turns small awkward movements into natural habits.",
  "The old library smelled of paper and rain and every shelf seemed to hold a secret waiting for a curious reader.",
  "When the train finally arrived the platform filled with families carrying bags and searching for familiar faces in the crowd.",
  "A clear plan saves time because everyone knows what to do next and nobody has to guess where the work should begin.",
  "The chef tasted the soup added a pinch of salt and smiled when the simple flavours came together perfectly.",
  "Clouds gathered above the hills in the afternoon and a cool breeze warned that rain would arrive before dinner.",
  "He wrote the idea in a notebook before it vanished then returned to it later with fresh energy and a better plan.",
  "The garden needed water every evening during the hot summer especially the young plants near the stone wall.",
  "A steady rhythm helps musicians stay together even when the melody becomes fast and the room is full of noise.",
  "They walked along the beach at sunset collecting smooth shells and watching waves erase their footprints behind them.",
  "Careful listening often solves problems faster than speaking because people reveal what they need when they feel heard.",
  "The city woke slowly on Sunday with empty roads quiet shops and sunlight resting on the roofs of old buildings.",
  "She practised the difficult paragraph again and again until her fingers found every letter without looking down.",
  "A strong bridge is built from many small parts each one carrying a share of the weight with quiet precision.",
  "The children built a tower from wooden blocks then cheered when it stood taller than the table beside them.",
  "Fresh bread cooled on the counter while butter melted in a pan and the kitchen filled with a warm inviting smell.",
  "He repaired the bicycle before the long ride checking the brakes pumping the tyres and tightening every loose bolt.",
  "The river moved gently under the bridge carrying leaves and reflections of the pale blue sky toward the sea.",
  "A kind word at the right moment can change the direction of an entire day for someone who feels forgotten.",
  "They studied the stars from the roof and named the bright patterns they could remember from their school lessons.",
  "The meeting ended early because the team had prepared well and every question received a direct honest answer.",
  "A narrow path led through the forest to a clearing where wild flowers grew around a circle of smooth stones.",
  "She kept a small plant beside her desk and watered it whenever she paused to think about a difficult problem.",
  "The market was alive with colour as vendors arranged fruit spices flowers and cloth in neat bright rows.",
  "Good design removes confusion by making the next step obvious and hiding details that do not help the user.",
  "He counted the coins twice placed them in a cloth bag and walked home beneath a sky full of early stars.",
  "The letter arrived after many weeks and its familiar handwriting brought back memories of a distant summer.",
  "A gentle rain tapped against the window while she read by lamplight and the house settled into silence.",
  "They learned to sail on calm water first practising turns and knots before facing stronger winds on the lake.",
  "The museum guide told stories about ancient tools and the people whose hands had shaped them long ago.",
  "A healthy routine includes movement rest good food and enough quiet time for the mind to recover each day.",
  "She solved the puzzle by looking at the edges first then slowly filling the middle with matching pieces.",
  "The farmer watched the sky at dawn hoping the clouds would bring enough rain for the young wheat fields.",
  "A reliable friend shows up during ordinary days as well as celebrations and listens without needing to be asked.",
  "The orchestra paused for a breath then returned with a melody so bright that the audience began to smile.",
  "He packed a warm jacket a notebook and a bottle of water before leaving for the hills early in the morning.",
  "The workshop hummed with machines while carpenters measured cut and polished pieces of pale fragrant wood.",
  "A simple question can open a door to ideas that nobody in the room had considered before that moment.",
  "They crossed the desert road at night guided by headlights and the distant glow of a small roadside town.",
  "The photographer waited beside the lake until a heron landed and turned its head toward the morning sun.",
  "She saved a little money every week and watched the small amount grow into something useful over time.",
  "The classroom became quiet when the teacher began the story and every student leaned forward to listen.",
  "A warm cup of tea and a comfortable chair can make even a difficult evening feel calm and manageable.",
  "He followed the recipe carefully but added his own herbs because cooking should leave room for personal taste.",
  "The snow covered the garden overnight turning familiar paths and fences into soft white shapes by morning.",
  "A brave decision is rarely free from fear but it moves forward while fear is still asking questions.",
  "They planted trees along the road so future travellers would find shade during the hottest part of summer.",
  "The engineer tested the machine under pressure and recorded every result before approving the final design.",
  "She remembered the melody from childhood and hummed it while arranging photographs in an old wooden box.",
  "A library card can unlock thousands of journeys through history science poetry adventure and human imagination.",
  "The harbour lights reflected on dark water as fishing boats returned with their catch before sunrise.",
  "He practised speaking slowly and clearly because confidence grows when words are chosen with care.",
  "The trail climbed above the valley and each turn revealed another layer of blue mountains in the distance.",
  "A thoughtful gift does not need to be expensive when it shows that someone truly knows your interests.",
  "They repaired the roof before the monsoon and checked every tile while the weather remained dry and calm.",
  "The dancer repeated the final movement until balance timing and expression finally came together as one.",
  "A good question at the end of a lesson can stay in the mind long after the classroom has emptied.",
  "She opened the window to let in fresh air and heard children laughing somewhere beyond the garden wall.",
  "The old clock chimed six times while dinner simmered on the stove and the family gathered around the table.",
  "A careful writer removes every unnecessary word so the remaining sentences carry more strength and meaning.",
  "They watched the moon rise over the rooftops and talked quietly about plans for the coming year.",
  "The bus stopped near the market and passengers stepped down carrying vegetables books and bright umbrellas.",
  "A small act of courage can inspire everyone nearby to attempt something they had been avoiding for months.",
  "She measured the room twice before ordering shelves and left enough space for a chair beside the window.",
  "The riverbank was covered with smooth pebbles and the water made a soft sound as it passed between them.",
  "A patient teacher explains the same idea in different ways until every learner finds a path to understanding.",
  "He returned the borrowed book with a note of thanks and a recommendation for another story to read.",
  "The festival filled the square with music lanterns food stalls and dancers wearing colours of every shade.",
  "A quiet mind notices details that hurry often hides including the beauty of ordinary moments at home.",
  "They built the model step by step checking each joint before adding the next delicate piece to the frame.",
  "The wind carried the smell of rain across the fields and farmers hurried to cover the harvested grain.",
  "She chose the simplest route home because the evening sky was beautiful and she wanted time to enjoy it.",
  "A strong team trusts each member to do their part and speaks honestly when something needs to change.",
];

// --- Personal-best detection (confetti) -----------------------------
/** Games whose best is a lower-is-better number. */
export const LOWER_BEST_GAMES: ReadonlySet<GameBestId> = new Set(["mines", "memory"]);

export function isPersonalBest(game: GameId, before: number | null, after: number | null): boolean {
  if (!(game in GAME_BEST_KEYS) || after == null) return false;
  if (before == null) return after > 0;
  return LOWER_BEST_GAMES.has(game as GameBestId) ? after < before : after > before;
}

export function readLocalBest(game: GameId): number | null {
  return game in GAME_BEST_KEYS ? readBest(game as GameBestId) : null;
}

// --- Weekly leaderboard (opt-in, this device only) ------------------
// There is no cross-player weekly backend, so this never pretends to
// rank campus: opted-in finished games are recorded on this device
// and ranked per game for the current ISO week, labelled honestly.
export const WEEKLY_OPT_IN_KEY = "dayboard-games-weekly-opt-in-v1";
export const WEEKLY_ENTRIES_KEY = "dayboard-games-weekly-entries-v1";

export interface WeeklyEntry {
  game: GameId;
  score: number;
  label: string;
  at: string;
}

/** Monday-start week key (local date), e.g. "2027-01-04". */
export function weekKeyOf(date: Date): string {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (day.getDay() + 6) % 7; // Monday = 0
  day.setDate(day.getDate() - offset);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

export function parseWeeklyEntries(raw: string | null | undefined): WeeklyEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is WeeklyEntry =>
        Boolean(entry) &&
        typeof entry === "object" &&
        GAME_IDS.includes((entry as WeeklyEntry).game) &&
        Number.isFinite((entry as WeeklyEntry).score) &&
        typeof (entry as WeeklyEntry).label === "string" &&
        typeof (entry as WeeklyEntry).at === "string" &&
        !Number.isNaN(Date.parse((entry as WeeklyEntry).at)),
    );
  } catch {
    return [];
  }
}

/** Best score per game this week, best first within each game. */
export function weeklyLeaderboard(
  entries: readonly WeeklyEntry[],
  now: Date,
): { game: GameId; entries: WeeklyEntry[] }[] {
  const week = weekKeyOf(now);
  const byGame = new Map<GameId, WeeklyEntry[]>();
  for (const entry of entries) {
    if (weekKeyOf(new Date(entry.at)) !== week) continue;
    byGame.set(entry.game, [...(byGame.get(entry.game) ?? []), entry]);
  }
  return GAME_IDS.filter((game) => byGame.has(game)).map((game) => ({
    game,
    entries: [...(byGame.get(game) ?? [])].sort((a, b) =>
      game in GAME_BEST_KEYS && LOWER_BEST_GAMES.has(game as GameBestId)
        ? a.score - b.score
        : b.score - a.score,
    ),
  }));
}

export function loadWeeklyOptIn(): boolean {
  try {
    return localStorage.getItem(WEEKLY_OPT_IN_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveWeeklyOptIn(optedIn: boolean): void {
  try {
    localStorage.setItem(WEEKLY_OPT_IN_KEY, String(optedIn));
  } catch {
    // Best-effort device preference.
  }
}

export function loadWeeklyEntries(): WeeklyEntry[] {
  try {
    return parseWeeklyEntries(localStorage.getItem(WEEKLY_ENTRIES_KEY));
  } catch {
    return [];
  }
}

/** Record only when opted in; old weeks are pruned on write. */
export function recordWeeklyEntry(entry: WeeklyEntry): WeeklyEntry[] {
  if (!loadWeeklyOptIn()) return loadWeeklyEntries();
  const week = weekKeyOf(new Date(entry.at));
  const next = [
    ...loadWeeklyEntries().filter((existing) => weekKeyOf(new Date(existing.at)) === week),
    entry,
  ];
  try {
    localStorage.setItem(WEEKLY_ENTRIES_KEY, JSON.stringify(next));
  } catch {
    // Best-effort.
  }
  return next;
}

export function clearWeeklyEntries(): void {
  try {
    localStorage.removeItem(WEEKLY_ENTRIES_KEY);
  } catch {
    // Best-effort.
  }
}

// --- Achievement badges (derived from real bests/streak/plays) ------
export interface Achievement {
  id: string;
  icon: string;
  label: string;
  detail: string;
  earned: boolean;
}

export function deriveAchievements(input: {
  streakCurrent: number;
  streakLongest: number;
  totalPlays: number;
  gamesPlayed: number;
  localBests: Partial<Record<GameBestId, number | null>>;
}): Achievement[] {
  const best = (game: GameBestId) => input.localBests[game] ?? null;
  const anyBest = Object.values(input.localBests).some((value) => value != null && value > 0);
  return [
    {
      id: "first-game",
      icon: "🎮",
      label: "First game",
      detail: "Finish any game",
      earned: input.totalPlays > 0 || anyBest,
    },
    {
      id: "explorer",
      icon: "🧭",
      label: "Explorer",
      detail: "Play 5 different games",
      earned: input.gamesPlayed >= 5,
    },
    {
      id: "regular",
      icon: "🔁",
      label: "Regular",
      detail: "25 finished games",
      earned: input.totalPlays >= 25,
    },
    {
      id: "streak-3",
      icon: "🔥",
      label: "On a roll",
      detail: "3-day streak",
      earned: Math.max(input.streakCurrent, input.streakLongest) >= 3,
    },
    {
      id: "streak-7",
      icon: "🌋",
      label: "Week of play",
      detail: "7-day streak",
      earned: Math.max(input.streakCurrent, input.streakLongest) >= 7,
    },
    {
      id: "fast-fingers",
      icon: "⌨️",
      label: "Fast fingers",
      detail: "40 WPM in Key Rush",
      earned: (best("typing") ?? 0) >= 40,
    },
    {
      id: "merge-master",
      icon: "🧱",
      label: "Merge master",
      detail: "2,000 pts in Merge 2048",
      earned: (best("merge") ?? 0) >= 2000,
    },
    {
      id: "snake-charmer",
      icon: "🐍",
      label: "Snake charmer",
      detail: "100 pts in Sky Snake",
      earned: (best("snake") ?? 0) >= 100,
    },
    {
      id: "mine-sweeper",
      icon: "🚩",
      label: "Mine sweeper",
      detail: "Clear Minefield in 120s or less",
      earned: best("mines") != null && (best("mines") as number) <= 120,
    },
    {
      id: "sharp-memory",
      icon: "🃏",
      label: "Sharp memory",
      detail: "Pair Up in 16 moves or fewer",
      earned: best("memory") != null && (best("memory") as number) <= 16,
    },
  ];
}
