"use client";

// Shared Games Corner pieces: big stats, panel head, D-pad, swipe,
// reduced-motion and the central start/end overlay with confetti burst
// (legacy gameOverlay). Emoji/confetti/animation live in Games only.
import confetti from "canvas-confetti";
import { motion, useReducedMotion as useMotionReduced } from "motion/react";
import { type ReactNode, type TouchEvent, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { CelebrationLottie } from "@/components/ui/lottie";
import { GAME_META, GAMES_CONFIG, type GameEvent, type GameId } from "@/lib/data/games";
import { cn } from "@/lib/utils";

export interface GameEnd {
  title: string;
  /** Set centrally when the local best improved: bigger burst + badge. */
  personalBest?: boolean;
  score?: string;
  detail: string;
  name?: string;
  altLabel?: string;
  onAlt?: () => void;
}

export interface GameProps {
  /** Increments when the overlay Play / Play again button is pressed. */
  startNonce: number;
  overlayOpen: boolean;
  /** @username label for defaults (Blind Stop player 1). */
  identityLabel: string;
  onRecord: (event: GameEvent) => void;
  onEnd: (end: GameEnd) => void;
}

/** Motion library reduced-motion, central for Games only. */
export function useReducedMotion(): boolean {
  return useMotionReduced() ?? false;
}

/** Run `start` when the overlay asks to play (not on first mount). */
export function useStartSignal(startNonce: number, start: () => void) {
  const startRef = useRef(start);
  startRef.current = start;
  const seen = useRef(0);
  useEffect(() => {
    if (startNonce > seen.current) {
      seen.current = startNonce;
      startRef.current();
    }
  }, [startNonce]);
}

export type Direction = "up" | "down" | "left" | "right";
export const KEY_DIRECTIONS: Record<string, Direction> = {
  arrowup: "up",
  w: "up",
  arrowdown: "down",
  s: "down",
  arrowleft: "left",
  a: "left",
  arrowright: "right",
  d: "right",
};

/** Arrow keys / WASD, ignored while typing in a field or overlay is up. */
export function useDirectionKeys(active: boolean, onDirection: (dir: Direction) => void) {
  const ref = useRef(onDirection);
  ref.current = onDirection;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const dir = KEY_DIRECTIONS[event.key.toLowerCase()];
      if (!dir) return;
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      event.preventDefault();
      ref.current(dir);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}

/** Touch swipe -> direction (legacy 24px threshold). */
export function useSwipe(onDirection: (dir: Direction) => void) {
  const start = useRef<[number, number] | null>(null);
  return {
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0];
      start.current = [touch.clientX, touch.clientY];
    },
    onTouchEnd: (event: TouchEvent) => {
      if (!start.current) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - start.current[0];
      const dy = touch.clientY - start.current[1];
      start.current = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
      onDirection(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
    },
  };
}

export function GameHead({ game, blurb, children }: { game: GameId; blurb: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-2xl">
        <h2 className="text-2xl font-extrabold tracking-tight compact:text-3xl">
          <span aria-hidden="true" className="mr-2">
            {GAME_META[game].icon}
          </span>
          {GAME_META[game].name}
        </h2>
        <p className="mt-1 text-[length:var(--type-body)] leading-relaxed font-medium text-cobalt-muted">
          {blurb}
        </p>
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/** Bigger stats: large tabular values, 2-up on phones, 4-up wider. */
export function GameStats({ stats }: { stats: { value: string; label: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-4" aria-live="polite">
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="min-w-0 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-4 text-center shadow-depth-inner"
        >
          <span className="block text-3xl font-extrabold tracking-tight break-words text-cobalt-cta tabular-nums compact:text-4xl">
            {stat.value}
          </span>
          <small className="mt-1 block text-xs font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
            {stat.label}
          </small>
        </div>
      ))}
    </div>
  );
}

export function GameStatus({ children }: { children: ReactNode }) {
  return (
    <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted" role="status">
      {children}
    </p>
  );
}

export const selectClassName =
  "h-11 rounded-full border border-border bg-cobalt-inner px-4 text-sm font-bold text-cobalt-text shadow-depth-inner outline-none focus-visible:border-cobalt-cta";

export function DPad({ label, onDirection }: { label: string; onDirection: (dir: Direction) => void }) {
  const btn = (dir: Direction, glyph: string) => (
    <Button
      type="button"
      variant="secondary"
      className="h-12 w-full text-lg"
      aria-label={`${label} ${dir}`}
      onClick={() => onDirection(dir)}
    >
      {glyph}
    </Button>
  );
  return (
    <fieldset
      className="mx-auto grid w-full max-w-[var(--dimension-panel-md)] min-w-0 grid-cols-3 gap-2 border-0 p-0"
      aria-label={label}
    >
      <span />
      {btn("up", "↑")}
      <span />
      {btn("left", "←")}
      {btn("down", "↓")}
      {btn("right", "→")}
    </fieldset>
  );
}

export interface OverlayState {
  kind: "start" | "end";
  icon: string;
  title: string;
  name: string;
  score: string;
  detail: string;
  actionLabel: string;
  altLabel?: string;
  burst: boolean;
  personalBest?: boolean;
}

const BURST_COLORS = [
  "var(--cobalt-cta)",
  "var(--cobalt-badge)",
  "var(--cobalt-success)",
  "var(--cobalt-error)",
  "var(--cobalt-alert)",
] as const;

/** Central start/end prompt over the open game, with confetti burst. */
export function GameOverlay({
  overlay,
  onAction,
  onAlt,
  onHome,
}: {
  overlay: OverlayState;
  onAction: () => void;
  onAlt: () => void;
  onHome: () => void;
}) {
  const reduced = useReducedMotion();
  const mainRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mainRef.current?.focus({ preventScroll: true });
  }, []);

  // Confetti: canvas-confetti library (no hand-rolled burst pieces),
  // Cobalt token colours read from the central theme, Games only.
  useEffect(() => {
    if (!overlay.burst || reduced) return;
    const styles = getComputedStyle(document.documentElement);
    const colors = BURST_COLORS.map((token) => styles.getPropertyValue(token.slice(4, -1)).trim()).filter(
      Boolean,
    );
    const burst = (particleCount: number, angle: number, originX: number) =>
      void confetti({
        particleCount,
        angle,
        spread: 75,
        startVelocity: 38,
        origin: { x: originX, y: 0.6 },
        colors: colors.length ? colors : undefined,
        disableForReducedMotion: true,
        zIndex: 90,
      });
    if (overlay.personalBest) {
      // Personal best: triple burst, unmistakably bigger than a finish.
      burst(GAMES_CONFIG.overlayBurstPieces * 2, 90, 0.5);
      burst(GAMES_CONFIG.overlayBurstPieces, 60, 0.1);
      burst(GAMES_CONFIG.overlayBurstPieces, 120, 0.9);
    } else {
      burst(GAMES_CONFIG.overlayBurstPieces, 90, 0.5);
    }
  }, [overlay.burst, overlay.personalBest, reduced]);

  return (
    <dialog
      open
      aria-label={overlay.title}
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.preventDefault();
      }}
      className="bg-[var(--scrim)] fixed inset-0 z-[var(--z-nav)] m-0 grid h-full max-h-none w-full max-w-none place-items-center overflow-hidden border-0 p-4 text-cobalt-text"
    >
      <motion.div
        initial={reduced ? false : { opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: reduced ? 0 : 0.28 }}
        className="animate-games-pop motion-reduce:animate-none relative max-h-full w-full max-w-md overflow-y-auto rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] p-6 text-center shadow-depth-overlay compact:p-8"
      >
        <span aria-hidden="true" className="relative block text-6xl leading-none">
          {overlay.personalBest ? (
            <CelebrationLottie className="pointer-events-none absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-1/2" />
          ) : null}
          {overlay.icon}
        </span>
        <h3 className="mt-3 text-2xl font-extrabold tracking-tight break-words compact:text-3xl">
          {overlay.title}
        </h3>
        <p className="mt-1 font-bold break-words text-cobalt-muted">{overlay.name}</p>
        {overlay.score ? (
          <p className="mt-3 text-4xl font-extrabold tracking-tight break-words text-cobalt-cta tabular-nums compact:text-5xl">
            {overlay.score}
          </p>
        ) : null}
        <p className="mt-3 text-[length:var(--type-body)] leading-relaxed font-medium text-cobalt-muted">
          {overlay.detail}
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <Button ref={mainRef} type="button" size="wide" className="w-full text-base" onClick={onAction}>
            {overlay.actionLabel}
          </Button>
          {overlay.altLabel ? (
            <Button type="button" variant="secondary" size="wide" className="w-full" onClick={onAlt}>
              {overlay.altLabel}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="wide" className="w-full" onClick={onHome}>
            All games
          </Button>
        </div>
      </motion.div>
    </dialog>
  );
}

export const stageClassName =
  "rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] shadow-depth-inner";

export { cn };
