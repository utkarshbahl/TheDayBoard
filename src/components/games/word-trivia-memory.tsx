"use client";

// Word Duel, Brain Rush and Pair Up (legacy scripts/games.js).
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UI_CONSTANTS } from "@/lib/config/site";
import {
  GAMES_CONFIG,
  MEMORY_SYMBOLS,
  readBest,
  setBest,
  shuffle,
  TRIVIA_QUESTIONS,
  WORD_BANK,
} from "@/lib/data/games";
import { cn } from "@/lib/utils";
import { GameHead, type GameProps, GameStats, GameStatus, stageClassName, useStartSignal } from "./shared";

/* ---------------- Word Duel ---------------- */

const WORD_ROW_IDS = ["row-1", "row-2", "row-3", "row-4", "row-5", "row-6"] as const;
const WORD_CELL_IDS = ["cell-1", "cell-2", "cell-3", "cell-4", "cell-5"] as const;

type CellState = "" | "right" | "near" | "out";

function wordCellStates(guess: string, secret: string): CellState[] {
  const states: CellState[] = Array(GAMES_CONFIG.wordLength).fill("");
  if (!guess) return states;
  const counts: Record<string, number> = {};
  for (const ch of secret) counts[ch] = (counts[ch] ?? 0) + 1;
  for (let i = 0; i < GAMES_CONFIG.wordLength; i++) {
    if (guess[i] === secret[i]) {
      states[i] = "right";
      counts[guess[i]]--;
    }
  }
  for (let i = 0; i < GAMES_CONFIG.wordLength; i++) {
    if (!states[i] && counts[guess[i]] > 0) {
      states[i] = "near";
      counts[guess[i]]--;
    }
  }
  for (let i = 0; i < GAMES_CONFIG.wordLength; i++) if (!states[i]) states[i] = "out";
  return states;
}

export function WordGame({ startNonce, onRecord, onEnd }: GameProps) {
  const [secret, setSecret] = useState("");
  const [guesses, setGuesses] = useState<string[]>([]);
  const [over, setOver] = useState(true);
  const [mode, setMode] = useState<"Solo" | "Duel">("Solo");
  const [score, setScore] = useState(0);
  const [best, setBestState] = useState<number | null>(() => readBest("word"));
  const [status, setStatus] = useState("Start a solo word, or let a friend set one.");
  const [guessInput, setGuessInput] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const guessRef = useRef<HTMLInputElement>(null);

  const start = useCallback((word: string, nextMode: "Solo" | "Duel") => {
    setSecret(word.toUpperCase());
    setGuesses([]);
    setOver(false);
    setMode(nextMode);
    setScore(0);
    setGuessInput("");
    setSecretInput("");
    setStatus(nextMode === "Duel" ? "Secret set. Pass the phone — guesser, go!" : "New word. Six guesses.");
    window.setTimeout(() => guessRef.current?.focus({ preventScroll: true }), 0);
  }, []);

  const startSolo = useCallback(() => {
    const bank = WORD_BANK.filter((word) => word.length === GAMES_CONFIG.wordLength);
    start(bank[Math.floor(Math.random() * bank.length)], "Solo");
  }, [start]);
  useStartSignal(startNonce, startSolo);

  const submitSecret = (event: FormEvent) => {
    event.preventDefault();
    const word = secretInput.trim();
    if (!/^[a-zA-Z]{5}$/.test(word)) {
      setStatus("Secret must be exactly 5 letters.");
      return;
    }
    start(word, "Duel");
  };

  const submitGuess = (event: FormEvent) => {
    event.preventDefault();
    if (over) {
      setStatus("Start a new word first.");
      return;
    }
    const guess = guessInput.trim().toUpperCase();
    if (!/^[A-Z]{5}$/.test(guess)) {
      setStatus("Guesses are exactly 5 letters.");
      return;
    }
    const next = [...guesses, guess];
    setGuesses(next);
    setGuessInput("");
    if (guess === secret) {
      setOver(true);
      const points = (GAMES_CONFIG.wordGuesses - next.length + 1) * 100;
      setScore(points);
      setStatus(`🎉 Got it in ${next.length} — +${points} points!`);
      setBestState(setBest("word", points));
      onRecord({ game: "word", score: points, won: true, players: mode === "Duel" ? 2 : 1 });
      onEnd({
        title: "You got it! 🎉",
        score: `+${points}`,
        detail: `${secret} in ${next.length} ${next.length === 1 ? "guess" : "guesses"}.`,
      });
    } else if (next.length >= GAMES_CONFIG.wordGuesses) {
      setOver(true);
      setScore(0);
      setStatus(`Out of guesses — it was ${secret}.`);
      onRecord({ game: "word", score: 0, won: false, players: mode === "Duel" ? 2 : 1 });
      onEnd({
        title: "Out of guesses 🤔",
        score: secret,
        detail: "That was the word. Six fresh tries next round.",
      });
    } else {
      setStatus(`${GAMES_CONFIG.wordGuesses - next.length} guesses left.`);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="word"
        blurb="Guess the secret 5-letter word in six tries. Green is right, amber is in the word, grey is out."
      />
      <GameStats
        stats={[
          { value: `${guesses.length}/${GAMES_CONFIG.wordGuesses}`, label: "guesses" },
          { value: String(score), label: "score" },
          { value: best ? String(best) : "—", label: "best" },
          { value: mode, label: "mode" },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="wide" className="min-w-0 flex-1 text-base" onClick={startSolo}>
          New solo word
        </Button>
        <form onSubmit={submitSecret} className="flex min-w-0 flex-1 gap-2">
          <Input
            type="password"
            value={secretInput}
            maxLength={5}
            autoComplete="off"
            placeholder="Friend: secret word"
            aria-label="Secret 5-letter word"
            className="min-w-0 flex-1"
            onChange={(event) => setSecretInput(event.target.value)}
          />
          <Button type="submit" variant="secondary" size="wide" className="shrink-0">
            Start duel
          </Button>
        </form>
      </div>
      <fieldset
        className={cn(
          stageClassName,
          "mx-auto grid w-full max-w-[var(--dimension-modal-sm)] min-w-0 gap-2 p-4 compact:p-5",
        )}
        aria-label="Your guesses"
      >
        {WORD_ROW_IDS.map((rowId, row) => {
          const guess = guesses[row] ?? "";
          const states = wordCellStates(guess, secret);
          return (
            <div key={rowId} className="grid grid-cols-5 gap-2">
              {WORD_CELL_IDS.map((cellId, col) => (
                <span
                  key={cellId}
                  style={guess ? { animationDelay: `${col * 90}ms` } : undefined}
                  className={cn(
                    "grid aspect-square place-items-center rounded-[var(--radius)] border border-border bg-cobalt-inner text-2xl font-extrabold uppercase shadow-depth-inner compact:text-3xl",
                    guess && "animate-games-flip motion-reduce:animate-none",
                    states[col] === "right" &&
                      "border-cobalt-success/60 bg-cobalt-success/25 text-cobalt-success ",
                    states[col] === "near" && "border-cobalt-cta bg-cobalt-badge text-cobalt-badge-ink",
                    states[col] === "out" && "text-cobalt-muted opacity-60",
                  )}
                >
                  {guess[col] ?? ""}
                </span>
              ))}
            </div>
          );
        })}
      </fieldset>
      <form onSubmit={submitGuess} className="mx-auto flex w-full max-w-[var(--dimension-modal-sm)] gap-2">
        <Input
          ref={guessRef}
          type="text"
          value={guessInput}
          maxLength={5}
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="Your guess"
          aria-label="Your 5-letter guess"
          className="min-w-0 flex-1 text-center font-extrabold tracking-[length:var(--tracking-wide)] uppercase"
          onChange={(event) => setGuessInput(event.target.value.toUpperCase())}
        />
        <Button type="submit" size="wide" className="shrink-0 px-8 text-base">
          Guess
        </Button>
      </form>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Brain Rush ---------------- */

interface TriviaRound {
  question: string;
  options: { text: string; ok: boolean }[];
  answerText: string;
}

export function TriviaGame({ startNonce, onRecord, onEnd }: GameProps) {
  const [rounds, setRounds] = useState<TriviaRound[]>([]);
  const [round, setRound] = useState(0); // 1-based current question, 0 = idle
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [left, setLeft] = useState(0);
  const [locked, setLocked] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [best, setBestState] = useState<number | null>(() => readBest("trivia"));
  const [status, setStatus] = useState("No API, no waiting — just you and the clock.");
  const [questionText, setQuestionText] = useState("Press Start when you are ready.");
  const nextTimeout = useRef<number | null>(null);
  const stateRef = useRef({ rounds, round, score });
  stateRef.current = { rounds, round, score };

  useEffect(
    () => () => {
      if (nextTimeout.current != null) window.clearTimeout(nextTimeout.current);
    },
    [],
  );

  const finish = useCallback(
    (finalScore: number) => {
      setLocked(true);
      setQuestionText(`Done — ${finalScore} points!`);
      setStatus("Press Start to run it back.");
      const nextBest = setBest("trivia", finalScore);
      setBestState(nextBest);
      onRecord({ game: "trivia", score: finalScore });
      onEnd({
        title: "Quiz done! 🧠",
        score: `${finalScore} pts`,
        detail: `Best ${nextBest ?? finalScore} pts across ${GAMES_CONFIG.triviaRounds} questions.`,
      });
    },
    [onRecord, onEnd],
  );

  const showRound = useCallback((all: TriviaRound[], index: number) => {
    setRound(index + 1);
    setLocked(false);
    setPicked(null);
    setLeft(GAMES_CONFIG.triviaSeconds);
    setQuestionText(all[index].question);
  }, []);

  const start = useCallback(() => {
    if (nextTimeout.current != null) window.clearTimeout(nextTimeout.current);
    const pickedRounds = shuffle(TRIVIA_QUESTIONS)
      .slice(0, GAMES_CONFIG.triviaRounds)
      .map(([question, options, answer]) => ({
        question,
        options: shuffle(options.map((text, i) => ({ text, ok: i === answer }))),
        answerText: options[answer],
      }));
    setRounds(pickedRounds);
    setScore(0);
    setStreak(0);
    showRound(pickedRounds, 0);
  }, [showRound]);
  useStartSignal(startNonce, start);

  const answer = useCallback(
    (ok: boolean, text: string | null, timeout = false) => {
      if (locked || round === 0) return;
      setLocked(true);
      setPicked(text);
      const current = rounds[round - 1];
      let nextScore = score;
      if (ok) {
        const points = 100 + left * 10;
        nextScore = score + points;
        setScore(nextScore);
        setStreak(streak + 1);
        setStatus(`✅ Correct +${points} · streak ${streak + 1}`);
      } else {
        setStreak(0);
        setStatus(
          timeout ? `⏰ Time up — it was ${current.answerText}.` : `❌ It was ${current.answerText}.`,
        );
      }
      nextTimeout.current = window.setTimeout(() => {
        const { rounds: all, round: at } = stateRef.current;
        if (at >= GAMES_CONFIG.triviaRounds) finish(nextScore);
        else showRound(all, at);
      }, 1100);
    },
    [locked, round, rounds, score, left, streak, finish, showRound],
  );

  useEffect(() => {
    if (locked || round === 0) return;
    if (left <= 0) {
      answer(false, null, true);
      return;
    }
    const timer = window.setTimeout(() => setLeft((prev) => prev - 1), UI_CONSTANTS.secondTickMs);
    return () => window.clearTimeout(timer);
  }, [locked, round, left, answer]);

  const current = round > 0 ? rounds[round - 1] : undefined;

  return (
    <div className="flex flex-col gap-4">
      <GameHead game="trivia" blurb="Ten questions, fifteen seconds each. Faster correct answers score more.">
        <Button type="button" size="wide" className="text-base" onClick={start}>
          Start
        </Button>
      </GameHead>
      <GameStats
        stats={[
          {
            value: round ? `${Math.min(round, GAMES_CONFIG.triviaRounds)}/${GAMES_CONFIG.triviaRounds}` : "—",
            label: "question",
          },
          { value: String(score), label: "score" },
          { value: locked ? "—" : String(Math.max(0, left)), label: "seconds" },
          { value: best ? String(best) : "—", label: "best" },
        ]}
      />
      <div className={cn(stageClassName, "flex flex-col gap-4 p-5 compact:p-6")}>
        <p className="text-xl font-extrabold tracking-tight break-words compact:text-2xl">{questionText}</p>
        {current && questionText === current.question ? (
          <div className="grid gap-2 compact:grid-cols-2">
            {current.options.map((option) => {
              const revealed = locked && picked !== undefined && round > 0;
              const isAnswer = option.text === current.answerText;
              const isPicked = picked === option.text;
              return (
                <Button
                  key={option.text}
                  type="button"
                  variant="secondary"
                  disabled={locked}
                  className={cn(
                    "h-auto min-h-12 justify-start px-5 py-3 text-left text-[length:var(--type-body)] whitespace-normal disabled:opacity-100",
                    revealed &&
                      isAnswer &&
                      "border-cobalt-success/60 bg-cobalt-success/25 text-cobalt-success ",
                    revealed &&
                      isPicked &&
                      !isAnswer &&
                      "border-danger-border bg-danger-bg text-cobalt-error",
                  )}
                  onClick={() => answer(option.ok, option.text)}
                >
                  {option.text}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Pair Up ---------------- */

interface MemoryCard {
  id: string;
  symbol: string;
  open: boolean;
  matched: boolean;
}

function shuffledDeck(): MemoryCard[] {
  return shuffle(MEMORY_SYMBOLS.flatMap((symbol) => [symbol, symbol])).map((symbol, slot) => ({
    id: `card-${slot}`,
    symbol,
    open: false,
    matched: false,
  }));
}

export function MemoryGame({ startNonce, onRecord, onEnd }: GameProps) {
  const [cards, setCards] = useState<MemoryCard[]>(shuffledDeck);
  const [open, setOpen] = useState<number[]>([]);
  const [pairs, setPairs] = useState(0);
  const [moves, setMoves] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [lock, setLock] = useState(false);
  const [done, setDone] = useState(false);
  const [best, setBestState] = useState<number | null>(() => readBest("memory"));
  const [status, setStatus] = useState("Tap a card to start.");
  const flipTimeout = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (flipTimeout.current != null) window.clearTimeout(flipTimeout.current);
    },
    [],
  );

  useEffect(() => {
    if (startedAt == null || done) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      UI_CONSTANTS.elapsedTickMs,
    );
    return () => window.clearInterval(timer);
  }, [startedAt, done]);

  const start = useCallback(() => {
    if (flipTimeout.current != null) window.clearTimeout(flipTimeout.current);
    setCards(shuffledDeck());
    setOpen([]);
    setPairs(0);
    setMoves(0);
    setStartedAt(null);
    setElapsed(0);
    setLock(false);
    setDone(false);
    setStatus("Tap a card to start.");
  }, []);
  useStartSignal(startNonce, start);

  const flip = (index: number) => {
    if (lock || done || cards[index].open || cards[index].matched) return;
    const startTime = startedAt ?? Date.now();
    if (startedAt == null) setStartedAt(startTime);
    const nextCards = cards.map((card, i) => (i === index ? { ...card, open: true } : card));
    const nextOpen = [...open, index];
    if (nextOpen.length < 2) {
      setCards(nextCards);
      setOpen(nextOpen);
      return;
    }
    const nextMoves = moves + 1;
    setMoves(nextMoves);
    setOpen([]);
    const [a, b] = nextOpen;
    if (nextCards[a].symbol === nextCards[b].symbol) {
      const matched = nextCards.map((card, i) => (i === a || i === b ? { ...card, matched: true } : card));
      setCards(matched);
      const nextPairs = pairs + 1;
      setPairs(nextPairs);
      if (nextPairs === GAMES_CONFIG.memoryPairs) {
        setDone(true);
        const seconds = Math.max(1, Math.round((Date.now() - startTime) / 1000));
        setElapsed(seconds);
        const score = Math.max(100, 2000 - nextMoves * 40 - seconds * 5);
        setStatus(`🎉 All pairs in ${nextMoves} moves, ${seconds}s — ${score} points!`);
        setBestState(setBest("memory", nextMoves, true));
        onRecord({ game: "memory", score, duration_seconds: seconds, won: true });
        onEnd({
          title: "All pairs! ✨",
          score: `${score} pts`,
          detail: `${nextMoves} moves in ${seconds}s.`,
        });
      } else {
        setStatus(`Pair found — ${nextPairs}/${GAMES_CONFIG.memoryPairs}.`);
      }
    } else {
      setCards(nextCards);
      setLock(true);
      setStatus("Not a pair — remember those.");
      flipTimeout.current = window.setTimeout(() => {
        setCards((prev) => prev.map((card, i) => (i === a || i === b ? { ...card, open: false } : card)));
        setLock(false);
      }, GAMES_CONFIG.memoryFlipBackMs);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <GameHead game="memory" blurb="Match all eight pairs. Fewer moves and less time is better.">
        <Button type="button" size="wide" className="text-base" onClick={start}>
          Shuffle
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: `${pairs}/${GAMES_CONFIG.memoryPairs}`, label: "pairs" },
          { value: String(moves), label: "moves" },
          { value: `${elapsed}s`, label: "time" },
          { value: best ? String(best) : "—", label: "best moves" },
        ]}
      />
      <fieldset
        className="mx-auto grid w-full max-w-[var(--dimension-content-sm)] min-w-0 grid-cols-4 gap-2 border-0 p-0 compact:gap-3"
        aria-label="Memory cards"
      >
        {cards.map((card, index) => (
          <button
            key={card.id}
            type="button"
            aria-label={`Card ${index + 1}${card.matched ? ", matched" : card.open ? `, ${card.symbol}` : ""}`}
            aria-pressed={card.open || card.matched}
            onClick={() => flip(index)}
            className={cn(
              "grid aspect-square place-items-center rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] text-5xl leading-none shadow-depth-inner transition-transform duration-[var(--motion-base)] compact:text-6xl",
              !card.open && !card.matched && "font-extrabold text-cobalt-muted",
              card.open && !card.matched && "scale-[var(--scale-pop)] border-cobalt-cta",
              card.matched &&
                "animate-games-pop motion-reduce:animate-none border-cobalt-success/60 bg-cobalt-success/20 ",
            )}
          >
            {card.open || card.matched ? card.symbol : "?"}
          </button>
        ))}
      </fieldset>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}
