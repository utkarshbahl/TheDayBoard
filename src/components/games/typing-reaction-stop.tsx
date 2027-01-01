"use client";

// Key Rush, Blink Reflex and Blind Stop (legacy scripts/games.js).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GAMES_CONFIG, readBest, setBest, TYPING_SENTENCES } from "@/lib/data/games";
import { cn } from "@/lib/utils";
import {
  GameHead,
  type GameProps,
  GameStats,
  GameStatus,
  selectClassName,
  stageClassName,
  useStartSignal,
} from "./shared";

/* ---------------- Key Rush ---------------- */

export function TypingGame({ startNonce, overlayOpen, onRecord, onEnd }: GameProps) {
  const lastSentence = useRef("");
  const buildPassage = useCallback((count: number) => {
    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      let sentence = TYPING_SENTENCES[Math.floor(Math.random() * TYPING_SENTENCES.length)];
      while (TYPING_SENTENCES.length > 1 && sentence === lastSentence.current) {
        sentence = TYPING_SENTENCES[Math.floor(Math.random() * TYPING_SENTENCES.length)];
      }
      lastSentence.current = sentence;
      parts.push(sentence);
    }
    return parts.join(" ");
  }, []);

  const [initialPassage, setInitialPassage] = useState(() =>
    buildPassage(GAMES_CONFIG.typingInitialSentences),
  );
  const [passage, setPassage] = useState(initialPassage);
  const [typed, setTyped] = useState("");
  const [duration, setDuration] = useState(30);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [finished, setFinished] = useState(false);
  const [focused, setFocused] = useState(false);
  const [windowStart, setWindowStart] = useState(0);
  const [best, setBestState] = useState<number | null>(() => readBest("typing"));
  const [status, setStatus] = useState("Tap the passage and start typing.");
  const inputRef = useRef<HTMLInputElement>(null);
  const finishedRef = useRef(false);

  const focusInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, []);

  const reset = useCallback(
    (newPassage: boolean) => {
      let base = initialPassage;
      if (newPassage) {
        lastSentence.current = "";
        base = buildPassage(GAMES_CONFIG.typingInitialSentences);
        setInitialPassage(base);
      }
      let next = base;
      while (next.length < GAMES_CONFIG.typingLookaheadChars) {
        next += ` ${buildPassage(GAMES_CONFIG.typingAppendSentences)}`;
      }
      setPassage(next);
      setTyped("");
      setStartedAt(null);
      setElapsedMs(0);
      setFinished(false);
      finishedRef.current = false;
      setWindowStart(0);
      setStatus("Tap the passage and start typing. The text keeps coming until time runs out.");
    },
    [buildPassage, initialPassage],
  );

  useStartSignal(startNonce, () => {
    reset(false);
    window.setTimeout(focusInput, 0);
  });

  const stats = useMemo(() => {
    const correct = [...typed].filter((char, index) => char === passage[index]).length;
    const minutes = elapsedMs / 60000;
    const wpm = minutes > 0 ? Math.round(correct / 5 / minutes) : 0;
    const accuracy = typed.length ? Math.round((correct / typed.length) * 100) : 100;
    return { correct, wpm, accuracy };
  }, [typed, passage, elapsedMs]);
  const timeLeft = Math.max(0, duration - Math.floor(elapsedMs / 1000));

  useEffect(() => {
    if (startedAt == null || finished) return;
    const timer = window.setInterval(() => {
      setElapsedMs(performance.now() - startedAt);
    }, GAMES_CONFIG.typingTickMs);
    return () => window.clearInterval(timer);
  }, [startedAt, finished]);

  useEffect(() => {
    if (startedAt == null || finishedRef.current || elapsedMs < duration * 1000) return;
    finishedRef.current = true;
    setFinished(true);
    const { wpm, accuracy } = stats;
    const nextBest = wpm > (best ?? 0) ? setBest("typing", wpm) : best;
    setBestState(nextBest);
    onRecord({ game: "typing", score: wpm, accuracy, duration_seconds: duration });
    setStatus(`Done — ${wpm} WPM at ${accuracy}% accuracy. Restart to go again.`);
    onEnd({
      title: "Time up!",
      score: `${wpm} WPM`,
      detail: `${accuracy}% accuracy${nextBest === wpm && wpm > 0 ? " · new best!" : ""}`,
    });
  }, [elapsedMs, duration, startedAt, stats, best, onRecord, onEnd]);

  // Space focuses / restarts (legacy); while typing it types normally.
  useEffect(() => {
    if (overlayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /SELECT|TEXTAREA/.test(target.tagName)) return;
      if (finished) {
        if (target?.tagName === "BUTTON") return;
        event.preventDefault();
        reset(false);
        window.setTimeout(focusInput, 0);
      } else if (startedAt == null || document.activeElement !== inputRef.current) {
        if (target?.tagName === "BUTTON") return;
        event.preventDefault();
        focusInput();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [overlayOpen, finished, startedAt, reset, focusInput]);

  const onType = (value: string) => {
    if (finished) return;
    let nextPassage = passage;
    while (nextPassage.length - value.length < GAMES_CONFIG.typingLookaheadChars) {
      nextPassage += ` ${buildPassage(GAMES_CONFIG.typingAppendSentences)}`;
    }
    if (nextPassage !== passage) setPassage(nextPassage);
    if (startedAt == null && value.length) {
      setStartedAt(performance.now());
      setStatus("Keep going — green is right, red is wrong.");
    }
    // Keep the caret inside the 3-line stage: advance the window
    // well before the typed text runs past the visible lines.
    if (value.length - windowStart > 110) setWindowStart(Math.max(0, value.length - 45));
    if (value.length < windowStart + 20) setWindowStart(Math.max(0, value.length - 45));
    setTyped(value);
  };

  const slice = passage.slice(windowStart, windowStart + 440);

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="typing"
        blurb="Type over the endless passage. Press Space or tap it to start; timer starts on your first letter and the text never runs out."
      >
        <label className="flex items-center gap-2 text-sm font-bold text-cobalt-muted">
          Time
          <select
            aria-label="Typing test duration"
            className={selectClassName}
            value={duration}
            onChange={(event) => {
              setDuration(Number(event.target.value));
              reset(false);
              window.setTimeout(focusInput, 0);
            }}
          >
            <option value={30}>30s</option>
            <option value={60}>60s</option>
          </select>
        </label>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            reset(false);
            focusInput();
          }}
        >
          Restart
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            reset(true);
            focusInput();
          }}
        >
          New passage
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: String(timeLeft), label: "seconds left" },
          { value: String(stats.wpm), label: "WPM" },
          { value: `${stats.accuracy}%`, label: "accuracy" },
          { value: best ? String(best) : "—", label: "best WPM" },
        ]}
      />
      <div className={cn(stageClassName, "relative cursor-text overflow-hidden p-5 compact:p-6")}>
        <div className="relative h-24 overflow-hidden compact:h-[var(--dimension-tile-xl)]">
          <p
            aria-hidden="true"
            className="absolute inset-0 font-mono text-lg leading-8 break-words whitespace-pre-wrap text-cobalt-muted opacity-40 blur-[var(--dimension-hairline)] select-none compact:text-xl compact:leading-9"
          >
            {slice}
          </p>
          <p
            aria-hidden="true"
            className={cn(
              "relative font-mono text-lg leading-8 break-words whitespace-pre-wrap text-cobalt-muted select-none compact:text-xl compact:leading-9",
              !focused && !finished && "opacity-60",
            )}
          >
            {[...slice].map((char, offset) => {
              const index = windowStart + offset;
              const state =
                index < typed.length
                  ? typed[index] === char
                    ? "text-cobalt-success "
                    : char === " "
                      ? "bg-danger-bg"
                      : "text-cobalt-error underline"
                  : index === typed.length
                    ? "games-caret relative text-cobalt-text"
                    : "";
              return (
                <span key={index} className={state}>
                  {char}
                </span>
              );
            })}
          </p>
        </div>
        {!focused && !finished ? (
          <span className="pointer-events-none absolute top-1/2 left-1/2 z-[var(--z-raised-lg)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-[image:var(--glass-fill)] px-4 py-2 text-sm font-extrabold whitespace-nowrap shadow-depth-control">
            Tap here and start typing
          </span>
        ) : null}
        <input
          ref={inputRef}
          type="text"
          value={typed}
          disabled={finished}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          aria-label="Type the passage shown above"
          className="absolute inset-0 z-[var(--z-raised)] h-full w-full border-0 bg-transparent text-base text-transparent opacity-0 outline-none"
          onChange={(event) => onType(event.target.value)}
          onPaste={(event) => event.preventDefault()}
          onDrop={(event) => event.preventDefault()}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onClick={focusInput}
        />
      </div>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Blink Reflex ---------------- */

type ReactionPhase = "idle" | "waiting" | "ready" | "foul" | "result";

export function ReactionGame({ startNonce, overlayOpen, onRecord, onEnd }: GameProps) {
  const [phase, setPhase] = useState<ReactionPhase>("idle");
  const [results, setResults] = useState<number[]>([]);
  const [status, setStatus] = useState("No attempts yet.");
  const timeoutRef = useRef<number | null>(null);
  const readyAt = useRef(0);

  const cancelWait = useCallback(() => {
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
  }, []);
  useEffect(() => cancelWait, [cancelWait]);

  const startWaiting = useCallback(() => {
    cancelWait();
    setPhase("waiting");
    setStatus("Waiting…");
    const delay =
      GAMES_CONFIG.reactionMinDelayMs +
      Math.random() * (GAMES_CONFIG.reactionMaxDelayMs - GAMES_CONFIG.reactionMinDelayMs);
    timeoutRef.current = window.setTimeout(() => {
      readyAt.current = performance.now();
      setPhase("ready");
      setStatus("Green — tap!");
    }, delay);
  }, [cancelWait]);

  useStartSignal(startNonce, startWaiting);

  const tap = useCallback(() => {
    if (phase === "waiting") {
      cancelWait();
      setPhase("foul");
      setStatus("Foul — you tapped before green.");
      onEnd({
        title: "Too soon! 🚨",
        score: "Foul",
        detail: "You tapped before green. Wait for the green pad, then tap.",
      });
      return;
    }
    if (phase === "ready") {
      const ms = Math.round(performance.now() - readyAt.current);
      const next = [...results, ms];
      setResults(next);
      onRecord({ game: "reaction", score: ms });
      setPhase("result");
      setStatus(`Reaction time ${ms} ms.`);
      onEnd({
        title: "Nice reflex! ⚡",
        score: `${ms} ms`,
        detail: `Best ${Math.min(...next)} ms · ${next.length} attempts`,
      });
      return;
    }
    startWaiting();
  }, [phase, results, cancelWait, startWaiting, onRecord, onEnd]);

  useEffect(() => {
    if (overlayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      tap();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [overlayOpen, tap]);

  const last = results.length ? results[results.length - 1] : null;
  const padTitle =
    phase === "waiting"
      ? "Wait for green…"
      : phase === "ready"
        ? "Tap!"
        : phase === "foul"
          ? "Too soon!"
          : phase === "result" && last != null
            ? `${last} ms`
            : "Tap to start";
  const padText =
    phase === "waiting"
      ? "Do not tap yet."
      : phase === "ready"
        ? "Now!"
        : phase === "foul"
          ? "Tap to try again."
          : phase === "result"
            ? "Tap to go again."
            : "Then wait for green…";

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="reaction"
        blurb="Press Space or tap to start, wait for green, then press Space again as fast as you can. Early is a foul."
      >
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            cancelWait();
            setResults([]);
            setPhase("idle");
            setStatus("Scores reset.");
          }}
        >
          Reset scores
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: last != null ? String(last) : "—", label: "last (ms)" },
          { value: results.length ? String(Math.min(...results)) : "—", label: "best (ms)" },
          {
            value: results.length
              ? String(Math.round(results.reduce((sum, v) => sum + v, 0) / results.length))
              : "—",
            label: "average (ms)",
          },
          { value: String(results.length), label: "attempts" },
        ]}
      />
      <button
        type="button"
        data-state={phase}
        onClick={tap}
        className={cn(
          "grid min-h-[var(--dimension-card-sm)] w-full place-items-center gap-2 rounded-[var(--radius)] border p-6 text-center shadow-depth-inner transition-colors duration-[var(--motion-fast)] compact:min-h-[var(--dimension-dock)]",
          phase === "waiting" && "border-cobalt-error/50 bg-cobalt-error/15 ",
          phase === "ready" && "border-cobalt-success/60 bg-cobalt-success/20 ",
          phase === "foul" && "border-danger-border bg-danger-bg",
          (phase === "idle" || phase === "result") && "border-border bg-[image:var(--glass-fill)]",
        )}
      >
        <span>
          <strong
            className={cn(
              "block text-4xl font-extrabold tracking-tight tabular-nums compact:text-5xl",
              phase === "foul" && "text-cobalt-error",
              phase === "ready" && "text-cobalt-success ",
              phase === "waiting" && "text-cobalt-error ",
            )}
          >
            {padTitle}
          </strong>
          <span className="mt-2 block text-base font-medium text-cobalt-muted">{padText}</span>
        </span>
      </button>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Blind Stop ---------------- */

interface StopPlayer {
  id: string;
  name: string;
  points: number;
  totalDiff: number;
}
type StopPhase = "setup" | "ready" | "running" | "result" | "again";

const PLAYER_NAME_SLOTS = ["name-1", "name-2", "name-3", "name-4"] as const;

function randomTarget(): number {
  const min = Math.round(GAMES_CONFIG.stopTargetMinSeconds * 100);
  const max = Math.round(GAMES_CONFIG.stopTargetMaxSeconds * 100);
  return (min + Math.floor(Math.random() * (max - min + 1))) / 100;
}

export function StopGame({ startNonce, overlayOpen, identityLabel, onRecord, onEnd }: GameProps) {
  const [playerCount, setPlayerCount] = useState(2);
  const [roundsChoice, setRoundsChoice] = useState(3);
  const [names, setNames] = useState<string[]>(["Player 1", "Player 2"]);
  const [players, setPlayers] = useState<StopPlayer[]>([]);
  const [phase, setPhase] = useState<StopPhase>("setup");
  const [target, setTarget] = useState(10);
  const [rounds, setRounds] = useState(3);
  const [round, setRound] = useState(1);
  const [turn, setTurn] = useState(0);
  const [roundResults, setRoundResults] = useState<{ player: number; diff: number }[]>([]);
  const [display, setDisplay] = useState("?.??");
  const [status, setStatus] = useState("");
  const startedAt = useRef(0);

  // Default player 1 is the @username, unless a name was typed (legacy).
  useEffect(() => {
    if (identityLabel === "Player") return;
    setNames((prev) =>
      prev[0] === "Player 1" || prev[0] === "Player"
        ? [identityLabel.slice(0, GAMES_CONFIG.playerNameMax), ...prev.slice(1)]
        : prev,
    );
  }, [identityLabel]);

  const showTurn = useCallback(
    (nextRound: number, nextTurn: number, nextTarget: number, roster: StopPlayer[], total: number) => {
      setPhase("ready");
      setRound(nextRound);
      setTurn(nextTurn);
      setTarget(nextTarget);
      setDisplay("?.??");
      setStatus(
        "Tap anywhere on the timer to start, count in your head, then tap anywhere again to stop. The timer is fully blind — you never see it running.",
      );
      void roster;
      void total;
    },
    [],
  );

  const startGame = useCallback(() => {
    const roster = names.map((name, index) => ({
      id: `player-${index + 1}`,
      name: name.trim() || `Player ${index + 1}`,
      points: 0,
      totalDiff: 0,
    }));
    const firstTarget = randomTarget();
    setPlayers(roster);
    setRounds(roundsChoice);
    setRoundResults([]);
    showTurn(1, 0, firstTarget, roster, roundsChoice);
  }, [names, roundsChoice, showTurn]);

  const quit = useCallback(() => {
    setPhase("setup");
    setPlayers([]);
    setRoundResults([]);
  }, []);

  const action = useCallback(() => {
    if (phase === "again") {
      const roster = players.map((player) => ({ ...player, points: 0, totalDiff: 0 }));
      setPlayers(roster);
      setRoundResults([]);
      showTurn(1, 0, randomTarget(), roster, rounds);
      return;
    }
    if (phase === "setup") {
      startGame();
      return;
    }
    if (phase === "ready") {
      startedAt.current = performance.now();
      setPhase("running");
      setDisplay("?.??");
      setStatus("Timer running… tap anywhere to stop.");
      return;
    }
    if (phase === "running") {
      const elapsed = (performance.now() - startedAt.current) / 1000;
      const diff = Math.abs(elapsed - target);
      const player = players[turn];
      setPlayers((prev) => prev.map((p, i) => (i === turn ? { ...p, totalDiff: p.totalDiff + diff } : p)));
      setRoundResults((prev) => [...prev, { player: turn, diff }]);
      setDisplay(elapsed.toFixed(2));
      setPhase("result");
      setStatus(
        `${player.name} stopped at ${elapsed.toFixed(2)}s — ${diff.toFixed(2)}s ${
          elapsed < target ? "early" : elapsed > target ? "late" : "exactly on target"
        }. Pass the phone.`,
      );
      return;
    }
    // result -> next turn / next round / game over
    const nextTurn = turn + 1;
    if (nextTurn < players.length) {
      showTurn(round, nextTurn, target, players, rounds);
      return;
    }
    const bestDiff = Math.min(...roundResults.map((result) => result.diff));
    const winners = new Set(
      roundResults.filter((result) => result.diff === bestDiff).map((result) => result.player),
    );
    const scored = players.map((player, index) =>
      winners.has(index) ? { ...player, points: player.points + 1 } : player,
    );
    setPlayers(scored);
    setRoundResults([]);
    if (round >= rounds) {
      const ranked = [...scored].sort((a, b) => b.points - a.points || a.totalDiff - b.totalDiff);
      onRecord({
        game: "stop",
        score: scored[0].points,
        won: ranked[0] === scored[0],
        players: scored.length,
      });
      setPhase("again");
      setDisplay("🏆");
      setStatus("Closest each round earned a point. Play again or quit to change players.");
      onEnd({
        title: `${ranked[0].name} wins! 🏆`,
        name: ranked[0].name,
        score: `${ranked[0].points} pts`,
        detail: ranked.map((player) => `${player.name}: ${player.points} pts`).join(" · "),
        altLabel: "Change players",
        onAlt: quit,
      });
      return;
    }
    showTurn(round + 1, 0, randomTarget(), scored, rounds);
  }, [phase, players, turn, target, round, rounds, roundResults, showTurn, startGame, quit, onRecord, onEnd]);

  useStartSignal(startNonce, () => {
    if (phase === "again") action();
  });

  useEffect(() => {
    if (overlayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey) return;
      const targetEl = event.target as HTMLElement | null;
      if (targetEl && /INPUT|TEXTAREA|SELECT/.test(targetEl.tagName)) return;
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      action();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [overlayOpen, action]);

  const ranked = [...players].sort((a, b) => b.points - a.points || a.totalDiff - b.totalDiff);
  const actionLabel =
    phase === "ready"
      ? "Start timer"
      : phase === "running"
        ? "Stop!"
        : phase === "result"
          ? "Next"
          : "Play again";
  const hint =
    phase === "ready"
      ? "Tap anywhere to start"
      : phase === "running"
        ? "Tap anywhere to stop"
        : phase === "result"
          ? "Tap anywhere for next"
          : "Tap anywhere to play again";

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="stop"
        blurb="Each round gets a random target under 10 seconds. Press Space or tap anywhere on the timer to start and stop it as close to it as you can. Pass the phone after every turn."
      />
      {phase === "setup" ? (
        <div className={cn(stageClassName, "flex flex-col gap-4 p-5 compact:p-6")}>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm font-bold text-cobalt-muted">
              Players
              <select
                aria-label="Number of players"
                className={selectClassName}
                value={playerCount}
                onChange={(event) => {
                  const count = Number(event.target.value);
                  setPlayerCount(count);
                  setNames((prev) => Array.from({ length: count }, (_, i) => prev[i] ?? `Player ${i + 1}`));
                }}
              >
                <option value={2}>2</option>
                <option value={3}>3</option>
                <option value={4}>4</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm font-bold text-cobalt-muted">
              Rounds
              <select
                aria-label="Number of rounds"
                className={selectClassName}
                value={roundsChoice}
                onChange={(event) => setRoundsChoice(Number(event.target.value))}
              >
                <option value={3}>3</option>
                <option value={5}>5</option>
              </select>
            </label>
          </div>
          <div className="grid gap-2 compact:grid-cols-2">
            {names.map((name, index) => (
              <Input
                key={PLAYER_NAME_SLOTS[index]}
                type="text"
                value={name}
                maxLength={GAMES_CONFIG.playerNameMax}
                aria-label={`Player ${index + 1} name`}
                onChange={(event) =>
                  setNames((prev) => prev.map((n, i) => (i === index ? event.target.value : n)))
                }
              />
            ))}
          </div>
          <Button type="button" size="wide" className="w-full text-base" onClick={startGame}>
            Start game
          </Button>
        </div>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: tap-anywhere is a convenience; the timer button and Space do the same
        // biome-ignore lint/a11y/useKeyWithClickEvents: Space key handler covers keyboard play
        <div
          className={cn(stageClassName, "flex flex-col gap-4 p-5 compact:p-6")}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("button, input, select, a")) return;
            action();
          }}
        >
          <p className="text-lg font-extrabold tracking-tight break-words">
            {phase === "again"
              ? `Game over — ${ranked[0]?.name ?? ""} wins!`
              : `Round ${round} of ${rounds} — ${players[turn]?.name ?? ""}, your turn. Stop at ${target.toFixed(2)}s.`}
          </p>
          <button
            type="button"
            aria-label={actionLabel}
            onClick={action}
            className={cn(
              "grid min-h-[var(--dimension-panel-sm)] w-full place-items-center rounded-[var(--radius)] border border-border bg-cobalt-inner p-6 text-center shadow-depth-inner transition-colors duration-[var(--motion-fast)] compact:min-h-[var(--dimension-panel-lg)]",
              phase === "running" && "border-cobalt-error/50 bg-cobalt-error/15 ",
              phase === "result" && "border-cobalt-success/50 bg-cobalt-success/15 ",
            )}
          >
            <span>
              <span className="block text-6xl font-extrabold tracking-tight tabular-nums compact:text-7xl">
                {display}
              </span>
              <span className="mt-2 block font-medium text-cobalt-muted">{hint}</span>
            </span>
          </button>
          <GameStatus>{status}</GameStatus>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="wide" className="min-w-0 flex-1 text-base" onClick={action}>
              {actionLabel}
            </Button>
            <Button type="button" variant="secondary" size="wide" className="flex-1" onClick={quit}>
              Quit game
            </Button>
          </div>
        </div>
      )}
      {players.length ? (
        <div>
          <h3 className="text-lg font-extrabold tracking-tight">Scoreboard</h3>
          <div className="mt-2 flex flex-col gap-2">
            {ranked.map((player, index) => (
              <div
                key={player.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
              >
                <strong className="min-w-0 break-words">
                  {index + 1}. {player.name}
                </strong>
                <span className="font-medium text-cobalt-muted tabular-nums">
                  {player.points} pts · total off by {player.totalDiff.toFixed(2)}s
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
