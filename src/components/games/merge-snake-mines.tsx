"use client";

// Merge 2048, Sky Snake and Minefield (legacy scripts/games.js).
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { UI_CONSTANTS } from "@/lib/config/site";
import { GAMES_CONFIG, readBest, setBest, shuffle } from "@/lib/data/games";
import { cn } from "@/lib/utils";
import {
  type Direction,
  DPad,
  GameHead,
  type GameProps,
  GameStats,
  GameStatus,
  stageClassName,
  useDirectionKeys,
  useReducedMotion,
  useStartSignal,
  useSwipe,
} from "./shared";

/* ---------------- Merge 2048 ---------------- */

interface MergeTile {
  id: number;
  value: number;
  row: number;
  col: number;
  isNew: boolean;
  isMerged: boolean;
}

const MERGE_CELL_IDS = Array.from({ length: 16 }, (_, i) => `merge-cell-${i}`);
const MERGE_SHADE: Record<number, number> = {
  2: 8,
  4: 18,
  8: 30,
  16: 42,
  32: 54,
  64: 66,
  128: 78,
  256: 86,
  512: 92,
  1024: 97,
  2048: 100,
};

export function MergeGame({ startNonce, overlayOpen, onRecord, onEnd }: GameProps) {
  const reduced = useReducedMotion();
  const nextId = useRef(1);
  const generation = useRef(0);
  const recorded = useRef(false);
  const animating = useRef(false);
  const [tiles, setTiles] = useState<MergeTile[]>([]);
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(0);
  const [over, setOver] = useState(false);
  const [best, setBestState] = useState<number | null>(() => readBest("merge"));
  const [status, setStatus] = useState("Reach 2048.");
  const stateRef = useRef({ tiles, score, moves, over });
  stateRef.current = { tiles, score, moves, over };

  const spawn = useCallback((current: MergeTile[]): MergeTile[] => {
    const n = GAMES_CONFIG.mergeSize;
    const taken = new Set(current.map((tile) => tile.row * n + tile.col));
    const cells: number[] = [];
    for (let i = 0; i < n * n; i++) if (!taken.has(i)) cells.push(i);
    if (!cells.length) return current;
    const cell = cells[Math.floor(Math.random() * cells.length)];
    return [
      ...current,
      {
        id: nextId.current++,
        value: Math.random() < GAMES_CONFIG.mergeSpawnFourChance ? 4 : 2,
        row: Math.floor(cell / n),
        col: cell % n,
        isNew: true,
        isMerged: false,
      },
    ];
  }, []);

  const start = useCallback(() => {
    generation.current++;
    recorded.current = false;
    animating.current = false;
    setTiles(spawn(spawn([])));
    setScore(0);
    setMoves(0);
    setOver(false);
    setStatus("Reach 2048.");
  }, [spawn]);
  useStartSignal(startNonce, start);
  // Initial board behind the start overlay, as legacy mergeStart().
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial board only
  useEffect(() => {
    start();
  }, []);

  const move = useCallback(
    (dir: Direction) => {
      const { tiles: current, score: currentScore, moves: currentMoves, over: isOver } = stateRef.current;
      if (isOver || animating.current || overlayOpen) return;
      const n = GAMES_CONFIG.mergeSize;
      const valuesOf = (list: MergeTile[]) => {
        const values = Array<number>(n * n).fill(0);
        list.forEach((tile) => {
          values[tile.row * n + tile.col] = tile.value;
        });
        return values;
      };
      const before = valuesOf(current).join(",");
      const horizontal = dir === "left" || dir === "right";
      const forward = dir === "right" || dir === "down";
      const moved = current.map((tile) => ({ ...tile, isNew: false, isMerged: false }));
      const pending: { sources: number[]; value: number; row: number; col: number }[] = [];
      let gained = 0;
      for (let line = 0; line < n; line++) {
        const lineTiles = moved
          .filter((tile) => (horizontal ? tile.row : tile.col) === line)
          .sort((a, b) => {
            const x = horizontal ? a.col : a.row;
            const y = horizontal ? b.col : b.row;
            return forward ? y - x : x - y;
          });
        let slot = forward ? n - 1 : 0;
        const step = forward ? -1 : 1;
        for (let i = 0; i < lineTiles.length; i++) {
          const tile = lineTiles[i];
          const next = lineTiles[i + 1];
          if (next && next.value === tile.value) {
            [tile, next].forEach((entry) => {
              if (horizontal) entry.col = slot;
              else entry.row = slot;
            });
            pending.push({
              sources: [tile.id, next.id],
              value: tile.value * 2,
              row: horizontal ? line : slot,
              col: horizontal ? slot : line,
            });
            gained += tile.value * 2;
            i++;
          } else if (horizontal) tile.col = slot;
          else tile.row = slot;
          slot += step;
        }
      }
      if (!pending.length && valuesOf(moved).join(",") === before) return;
      const nextScore = currentScore + gained;
      setTiles(moved);
      setScore(nextScore);
      setMoves(currentMoves + 1);
      animating.current = true;
      const gen = generation.current;
      window.setTimeout(
        () => {
          if (gen !== generation.current) return;
          let settled = moved.filter((tile) => !pending.some((merge) => merge.sources.includes(tile.id)));
          pending.forEach((merge) => {
            settled = [
              ...settled,
              {
                id: nextId.current++,
                value: merge.value,
                row: merge.row,
                col: merge.col,
                isNew: false,
                isMerged: true,
              },
            ];
          });
          settled = spawn(settled);
          animating.current = false;
          setTiles(settled);
          setBestState(setBest("merge", nextScore));
          const values = valuesOf(settled);
          const top = Math.max(...values);
          const occupied = new Set(settled.map((tile) => tile.row * n + tile.col));
          const stuck =
            settled.length === n * n &&
            occupied.size === n * n &&
            !values.includes(0) &&
            !values.some(
              (value, i) =>
                (i % n < n - 1 && values[i + 1] === value) || (i + n < n * n && values[i + n] === value),
            );
          if (top >= GAMES_CONFIG.mergeTarget && !recorded.current) {
            recorded.current = true;
            setStatus(`🧱 2048! Score ${nextScore} — keep going or start again.`);
            onRecord({ game: "merge", score: nextScore, won: true });
            onEnd({
              title: "2048! 🧱",
              score: String(nextScore),
              detail: "You made the 2048 tile.",
              altLabel: "Keep going",
              onAlt: () => {},
            });
          } else if (stuck) {
            setOver(true);
            setStatus(`No moves left — final score ${nextScore}.`);
            if (!recorded.current) onRecord({ game: "merge", score: nextScore, won: false });
            onEnd({
              title: "No moves left",
              score: String(nextScore),
              detail: `Top tile ${top}. The board is full and nothing merges.`,
            });
          } else {
            setStatus("Keep merging.");
          }
        },
        reduced ? 0 : GAMES_CONFIG.mergeAnimMs,
      );
    },
    [overlayOpen, reduced, spawn, onRecord, onEnd],
  );
  useDirectionKeys(!overlayOpen, move);
  const swipe = useSwipe(move);
  const top = tiles.length ? Math.max(...tiles.map((tile) => tile.value)) : 0;

  return (
    <div className="flex flex-col gap-4">
      <GameHead game="merge" blurb="Arrow keys, WASD, swipe or the buttons. Same numbers merge.">
        <Button type="button" size="wide" className="text-base" onClick={start}>
          New game
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: String(score), label: "score" },
          { value: best ? String(best) : "—", label: "best" },
          { value: top ? String(top) : "—", label: "top tile" },
          { value: String(moves), label: "moves" },
        ]}
      />
      <div
        role="img"
        aria-label="2048 board"
        className={cn(
          stageClassName,
          "relative mx-auto aspect-square w-full max-w-[var(--dimension-modal-lg)] touch-none overflow-hidden p-2 compact:p-3",
        )}
        {...swipe}
      >
        <div aria-hidden="true" className="grid h-full grid-cols-4 grid-rows-4 gap-2 compact:gap-3">
          {MERGE_CELL_IDS.map((cellId) => (
            <div key={cellId} className="rounded-[var(--radius)] bg-cobalt-inner shadow-depth-inner" />
          ))}
        </div>
        <div aria-hidden="true" className="absolute inset-2 compact:inset-3">
          {tiles.map((tile) => {
            const shade = MERGE_SHADE[Math.min(tile.value, 2048)] ?? 100;
            return (
              <div
                key={tile.id}
                className="absolute top-0 left-0 h-1/4 w-1/4 p-1 transition-transform duration-[var(--motion-game)] ease-out motion-reduce:transition-none compact:p-1.5"
                style={{ transform: `translate(${tile.col * 100}%, ${tile.row * 100}%)` }}
              >
                <div
                  className={cn(
                    "grid h-full place-items-center rounded-[var(--radius)] text-xl font-extrabold tabular-nums shadow-depth-control compact:text-3xl",
                    (tile.isNew || tile.isMerged) && "animate-games-pop motion-reduce:animate-none",
                    tile.value >= 2048 && "ring-2 ring-cobalt-badge",
                  )}
                  style={{
                    background: `color-mix(in srgb, var(--cobalt-cta) ${shade}%, var(--cobalt-card))`,
                    color: shade >= 66 ? "var(--cobalt-cta-ink)" : "var(--cobalt-text)",
                  }}
                >
                  {tile.value}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <DPad label="Move tiles" onDirection={move} />
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Sky Snake ---------------- */

type Point = [number, number];
const SNAKE_DIRS: Record<Direction, Point> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

function placeFood(body: Point[]): Point {
  const n = GAMES_CONFIG.snakeCells;
  const taken = new Set(body.map(([x, y]) => y * n + x));
  const free: number[] = [];
  for (let i = 0; i < n * n; i++) if (!taken.has(i)) free.push(i);
  if (!free.length) return [-1, -1];
  const pick = free[Math.floor(Math.random() * free.length)];
  return [pick % n, Math.floor(pick / n)];
}

function initialSnake(): { body: Point[]; food: Point } {
  const mid = Math.floor(GAMES_CONFIG.snakeCells / 2);
  const body: Point[] = [
    [mid, mid],
    [mid - 1, mid],
    [mid - 2, mid],
  ];
  return { body, food: placeFood(body) };
}

export function SnakeGame({ startNonce, overlayOpen, onRecord, onEnd }: GameProps) {
  const [body, setBody] = useState<Point[]>(() => initialSnake().body);
  const [food, setFood] = useState<Point>(() => placeFood(body));
  const [score, setScore] = useState(0);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [best, setBestState] = useState<number | null>(() => readBest("snake"));
  const [status, setStatus] = useState("Press Start.");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dirRef = useRef<Point>([1, 0]);
  const nextDirRef = useRef<Point>([1, 0]);
  const stateRef = useRef({ body, food, score });
  stateRef.current = { body, food, score };

  const speedMs = Math.max(
    GAMES_CONFIG.snakeMinMs,
    GAMES_CONFIG.snakeStartMs - score * GAMES_CONFIG.snakeSpeedUpMs,
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const n = GAMES_CONFIG.snakeCells;
    const cell = canvas.width / n;
    const styles = getComputedStyle(document.documentElement);
    const token = (name: string) =>
      styles.getPropertyValue(name).trim() || styles.getPropertyValue("--cobalt-text").trim();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = token("--hairline");
    ctx.lineWidth = 1;
    for (let i = 1; i < n; i++) {
      ctx.beginPath();
      ctx.moveTo(i * cell, 0);
      ctx.lineTo(i * cell, canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * cell);
      ctx.lineTo(canvas.width, i * cell);
      ctx.stroke();
    }
    const { body: currentBody, food: currentFood } = stateRef.current;
    if (currentFood[0] >= 0) {
      ctx.fillStyle = token("--cobalt-error");
      ctx.beginPath();
      ctx.arc((currentFood[0] + 0.5) * cell, (currentFood[1] + 0.5) * cell, cell * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }
    currentBody.forEach(([x, y], i) => {
      ctx.globalAlpha = i === 0 ? 1 : 0.62;
      ctx.fillStyle = token("--cobalt-cta");
      ctx.beginPath();
      ctx.roundRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4, cell * 0.3);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }, []);

  // Redraw whenever the snake or food moves (draw reads the latest state).
  // biome-ignore lint/correctness/useExhaustiveDependencies: body/food are the redraw trigger
  useEffect(draw, [draw, body, food]);
  useEffect(() => {
    const observer = new MutationObserver(draw);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [draw]);

  const start = useCallback(() => {
    const fresh = initialSnake();
    dirRef.current = [1, 0];
    nextDirRef.current = [1, 0];
    setBody(fresh.body);
    setFood(fresh.food);
    setScore(0);
    setPaused(false);
    setRunning(true);
    setStatus("Go!");
  }, []);
  useStartSignal(startNonce, start);

  const step = useCallback(() => {
    dirRef.current = nextDirRef.current;
    const { body: currentBody, food: currentFood, score: currentScore } = stateRef.current;
    const n = GAMES_CONFIG.snakeCells;
    const head: Point = [currentBody[0][0] + dirRef.current[0], currentBody[0][1] + dirRef.current[1]];
    const eating = head[0] === currentFood[0] && head[1] === currentFood[1];
    const toCheck = eating ? currentBody : currentBody.slice(0, -1);
    if (
      head[0] < 0 ||
      head[1] < 0 ||
      head[0] >= n ||
      head[1] >= n ||
      toCheck.some(([x, y]) => x === head[0] && y === head[1])
    ) {
      setRunning(false);
      setPaused(false);
      setStatus(`💥 Game over — score ${currentScore}. Press Start to retry.`);
      setBestState(setBest("snake", currentScore));
      onRecord({ game: "snake", score: currentScore });
      onEnd({
        title: "Crash! 💥",
        score: String(currentScore),
        detail: `Length ${currentBody.length}. Eat red food, avoid walls and yourself.`,
      });
      return;
    }
    const nextBody = [head, ...currentBody];
    if (eating) {
      const nextScore = currentScore + 1;
      setScore(nextScore);
      setFood(placeFood(nextBody));
      setStatus(`Yum — score ${nextScore}.`);
    } else {
      nextBody.pop();
    }
    setBody(nextBody);
  }, [onRecord, onEnd]);

  useEffect(() => {
    if (!running || paused) return;
    const timer = window.setInterval(step, speedMs);
    return () => window.clearInterval(timer);
  }, [running, paused, speedMs, step]);

  // Leaving the game unmounts it, which stops the loop (legacy snakeStop).
  const steer = useCallback((dir: Direction) => {
    const next = SNAKE_DIRS[dir];
    if (dirRef.current[0] === -next[0] && dirRef.current[1] === -next[1]) return;
    nextDirRef.current = next;
  }, []);
  useDirectionKeys(!overlayOpen, steer);
  const swipe = useSwipe(steer);

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="snake"
        blurb="Arrow keys, WASD, swipe or the buttons. Every bite makes you longer and faster."
      >
        <Button type="button" size="wide" className="text-base" onClick={start}>
          Start
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="wide"
          disabled={!running && !paused}
          onClick={() => setPaused((prev) => !prev)}
        >
          {paused ? "Resume" : "Pause"}
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: String(score), label: "score" },
          { value: best ? String(best) : "—", label: "best" },
          { value: String(body.length), label: "length" },
          { value: `${(GAMES_CONFIG.snakeStartMs / speedMs).toFixed(1)}×`, label: "speed" },
        ]}
      />
      <canvas
        ref={canvasRef}
        width={600}
        height={600}
        aria-label="Snake board"
        className={cn(
          stageClassName,
          "mx-auto aspect-square w-full max-w-[var(--dimension-modal-lg)] touch-none",
        )}
        {...swipe}
      />
      <DPad label="Steer snake" onDirection={steer} />
      <GameStatus>{status}</GameStatus>
    </div>
  );
}

/* ---------------- Minefield ---------------- */

interface MineCell {
  id: string;
  mine: boolean;
  open: boolean;
  flag: boolean;
  count: number;
}

function emptyField(): MineCell[] {
  return Array.from({ length: GAMES_CONFIG.minesRows * GAMES_CONFIG.minesCols }, (_, i) => ({
    id: `mine-${i}`,
    mine: false,
    open: false,
    flag: false,
    count: 0,
  }));
}

function neighbours(index: number): number[] {
  const rows = GAMES_CONFIG.minesRows;
  const cols = GAMES_CONFIG.minesCols;
  const row = Math.floor(index / cols);
  const col = index % cols;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nr = row + dr;
      const nc = col + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) out.push(nr * cols + nc);
    }
  }
  return out;
}

const COUNT_COLORS = [
  "",
  "text-cobalt-cta",
  "text-cobalt-success ",
  "text-cobalt-error",
  "text-cobalt-text",
  "text-cobalt-alert",
  "text-cobalt-badge-ink dark:text-cobalt-badge",
  "text-cobalt-muted",
  "text-cobalt-muted",
] as const;

export function MinesGame({ startNonce, onRecord, onEnd }: GameProps) {
  const [cells, setCells] = useState<MineCell[]>(emptyField);
  const [revealed, setRevealed] = useState(0);
  const [flags, setFlags] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [over, setOver] = useState(false);
  const [flagMode, setFlagMode] = useState(false);
  const [planted, setPlanted] = useState(false);
  const [best, setBestState] = useState<number | null>(() => readBest("mines"));
  const [status, setStatus] = useState("Tap a square. Turn Flag on to mark suspected mines.");

  useEffect(() => {
    if (startedAt == null || over) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      UI_CONSTANTS.elapsedTickMs,
    );
    return () => window.clearInterval(timer);
  }, [startedAt, over]);

  const start = useCallback(() => {
    setCells(emptyField());
    setRevealed(0);
    setFlags(0);
    setStartedAt(null);
    setElapsed(0);
    setOver(false);
    setPlanted(false);
    setStatus("Tap a square. Turn Flag on to mark suspected mines.");
  }, []);
  useStartSignal(startNonce, start);

  const toggleFlag = useCallback(
    (index: number, current: MineCell[], currentFlags: number) => {
      if (over || current[index].open) return;
      if (!current[index].flag && currentFlags >= GAMES_CONFIG.minesCount) return;
      const next = current.map((cell, i) => (i === index ? { ...cell, flag: !cell.flag } : cell));
      setCells(next);
      setFlags(currentFlags + (next[index].flag ? 1 : -1));
    },
    [over],
  );

  const tap = (index: number) => {
    if (over) return;
    if (flagMode) {
      toggleFlag(index, cells, flags);
      return;
    }
    if (cells[index].flag || cells[index].open) return;
    let board = cells.map((cell) => ({ ...cell }));
    let startTime = startedAt;
    if (!planted) {
      // First tap is always safe: no mine on it or its neighbours.
      const banned = new Set([index, ...neighbours(index)]);
      const spots = shuffle(board.map((_, i) => i).filter((i) => !banned.has(i))).slice(
        0,
        GAMES_CONFIG.minesCount,
      );
      spots.forEach((i) => {
        board[i].mine = true;
      });
      board.forEach((cell, i) => {
        cell.count = neighbours(i).filter((j) => board[j].mine).length;
      });
      setPlanted(true);
      startTime = Date.now();
      setStartedAt(startTime);
    }
    if (board[index].mine) {
      board = board.map((cell) => (cell.mine ? { ...cell, open: true } : cell));
      setCells(board);
      setOver(true);
      setStatus("💥 Boom. New board to try again.");
      onRecord({ game: "mines", score: revealed, won: false });
      onEnd({
        title: "BOOM! 💥",
        score: `${revealed} revealed`,
        detail: "That square was a mine. Numbers count neighbouring mines — flag the suspects.",
      });
      return;
    }
    let nextRevealed = revealed;
    const stack = [index];
    while (stack.length) {
      const at = stack.pop() as number;
      const cell = board[at];
      if (cell.open || cell.flag) continue;
      cell.open = true;
      nextRevealed++;
      if (!cell.mine && cell.count === 0) stack.push(...neighbours(at));
    }
    setCells(board);
    setRevealed(nextRevealed);
    const safeTotal = GAMES_CONFIG.minesRows * GAMES_CONFIG.minesCols - GAMES_CONFIG.minesCount;
    if (nextRevealed >= safeTotal) {
      setOver(true);
      const seconds = Math.max(1, Math.round((Date.now() - (startTime ?? Date.now())) / 1000));
      setElapsed(seconds);
      const score = Math.max(100, 2000 - seconds * 10);
      setStatus(`🚩 Cleared in ${seconds}s — ${score} points!`);
      setBestState(setBest("mines", seconds, true));
      onRecord({ game: "mines", score, duration_seconds: seconds, won: true });
      onEnd({
        title: "Field cleared! 🚩",
        score: `${score} pts`,
        detail: `Every safe square revealed in ${seconds}s.`,
      });
    } else {
      setStatus(`${safeTotal - nextRevealed} safe squares left.`);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <GameHead
        game="mines"
        blurb="Reveal every safe square. Numbers count neighbouring mines. First tap is always safe."
      >
        <Button
          type="button"
          variant={flagMode ? "primary" : "secondary"}
          size="wide"
          aria-pressed={flagMode}
          onClick={() => setFlagMode((prev) => !prev)}
        >
          {GAMES_CONFIG.minesFlagIcon} Flag: {flagMode ? "on" : "off"}
        </Button>
        <Button type="button" size="wide" className="text-base" onClick={start}>
          New board
        </Button>
      </GameHead>
      <GameStats
        stats={[
          { value: String(GAMES_CONFIG.minesCount - flags), label: "mines left" },
          { value: String(revealed), label: "revealed" },
          { value: `${elapsed}s`, label: "time" },
          { value: best ? String(best) : "—", label: "best time" },
        ]}
      />
      <fieldset
        className="mx-auto grid w-full max-w-[var(--dimension-modal-lg)] min-w-0 grid-cols-9 gap-1 border-0 p-0 compact:gap-1.5"
        aria-label="Minefield board"
      >
        {cells.map((cell, index) => (
          <button
            key={cell.id}
            type="button"
            aria-label={`Square ${index + 1}${cell.open ? (cell.mine ? ", mine" : ", revealed") : cell.flag ? ", flagged" : ""}`}
            onClick={() => tap(index)}
            onContextMenu={(event) => {
              event.preventDefault();
              toggleFlag(index, cells, flags);
            }}
            className={cn(
              "grid aspect-square min-h-0 place-items-center rounded-[var(--radius)] border p-0 font-mono text-base font-extrabold tabular-nums transition-colors duration-[var(--motion-fast)] compact:text-lg",
              !cell.open && "border-border bg-cobalt-inner shadow-depth-inner hover:border-cobalt-cta",
              cell.open &&
                !cell.mine &&
                "animate-games-pop motion-reduce:animate-none cursor-default border-border/60 bg-cobalt-card",
              cell.open && cell.mine && "border-danger-border bg-danger-bg text-cobalt-error",
              cell.open && !cell.mine && COUNT_COLORS[cell.count],
            )}
          >
            {cell.open
              ? cell.mine
                ? GAMES_CONFIG.minesMineIcon
                : cell.count || ""
              : cell.flag
                ? GAMES_CONFIG.minesFlagIcon
                : ""}
          </button>
        ))}
      </fieldset>
      <GameStatus>{status}</GameStatus>
    </div>
  );
}
