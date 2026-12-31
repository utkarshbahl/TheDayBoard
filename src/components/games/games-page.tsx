"use client";

// Games Corner hub + shell (legacy games.html + scripts/games.js):
// pick a game, start/end overlay over it, daily streak + personal
// bests as plain text on the hub and cards. Nine games, all local
// play; scores persist to localStorage bests + game_events.
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  GAME_IDS,
  GAME_META,
  GAMES_CONFIG,
  type GameEvent,
  type GameId,
  type GamePersonalBests,
  type GameStreak,
  type GamesIdentity,
  heartbeatGamePresence,
  loadGamePersonalBests,
  loadGameStreak,
  loadGamesIdentity,
  recordGameEvent,
} from "@/lib/data/games";
import { cn } from "@/lib/utils";
import { MergeGame, MinesGame, SnakeGame } from "./merge-snake-mines";
import { type GameEnd, GameOverlay, type GameProps, type OverlayState } from "./shared";
import { ReactionGame, StopGame, TypingGame } from "./typing-reaction-stop";
import { MemoryGame, TriviaGame, WordGame } from "./word-trivia-memory";

const GAME_COMPONENTS: Record<GameId, (props: GameProps) => React.JSX.Element> = {
  typing: TypingGame,
  reaction: ReactionGame,
  stop: StopGame,
  word: WordGame,
  trivia: TriviaGame,
  memory: MemoryGame,
  merge: MergeGame,
  snake: SnakeGame,
  mines: MinesGame,
};

function streakLine(data: GameStreak): string {
  const current = Number(data.current) || 0;
  const longest = Number(data.longest) || 0;
  const parts = ["Daily streak"];
  if (current > 0) parts.push(current === 1 ? "1-day streak" : `${current}-day streak`);
  if (longest > 0) parts.push(longest === 1 ? "Longest 1 day" : `Longest ${longest} days`);
  parts.push(
    data.playedToday
      ? "Played today ✓"
      : current > 0
        ? "Play today to keep it going"
        : "Play today to start a streak",
  );
  return parts.join(" · ");
}

function bestsLine(data: GamePersonalBests): string {
  const games = (data.games ?? []).filter((entry) => Number(entry.plays) > 0);
  const plays = Number(data.totalPlays) || 0;
  return games.length === 1
    ? `Your bests · ${plays} plays in 1 game`
    : `Your bests · ${plays} plays across ${games.length} games`;
}

export function GamesPage() {
  const [current, setCurrent] = useState<GameId | "hub">("hub");
  const [overlay, setOverlay] = useState<OverlayState | null>(null);
  const [startNonce, setStartNonce] = useState(0);
  const [identity, setIdentity] = useState<GamesIdentity>({
    signedIn: false,
    ready: false,
    label: "Player",
  });
  const [streak, setStreak] = useState<GameStreak | null>(null);
  const [bests, setBests] = useState<GamePersonalBests | null>(null);
  const altRef = useRef<(() => void) | null>(null);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  const refreshStats = useCallback(async (who: GamesIdentity) => {
    const [nextStreak, nextBests] = await Promise.all([loadGameStreak(who), loadGamePersonalBests(who)]);
    setStreak(nextStreak);
    setBests(nextBests);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadGamesIdentity().then((who) => {
      if (cancelled) return;
      setIdentity(who);
      void refreshStats(who);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshStats]);

  // Presence heartbeat (Admin), legacy 30s cadence, paused when hidden.
  useEffect(() => {
    if (!identity.signedIn || !identity.ready) return;
    void heartbeatGamePresence(current, identity);
    const timer = window.setInterval(() => {
      if (!document.hidden) void heartbeatGamePresence(current, identityRef.current);
    }, GAMES_CONFIG.presenceHeartbeatMs);
    return () => window.clearInterval(timer);
  }, [current, identity]);

  // Popup scroll lock while the start/end prompt is up.
  useEffect(() => {
    if (!overlay) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [overlay]);

  const selectGame = useCallback((game: GameId | "hub") => {
    setCurrent(game);
    setStartNonce(0);
    altRef.current = null;
    if (game === "hub") {
      setOverlay(null);
      window.scrollTo({ top: 0 });
      return;
    }
    const meta = GAME_META[game];
    setOverlay({
      kind: "start",
      icon: meta.icon,
      title: `Ready, ${identityRef.current.label}?`,
      name: meta.name,
      score: "",
      detail: meta.tagline,
      actionLabel: meta.start,
      burst: false,
    });
  }, []);

  const onRecord = useCallback(
    (event: GameEvent) => {
      void recordGameEvent(event, identityRef.current).then((recorded) => {
        if (recorded) void refreshStats(identityRef.current);
      });
    },
    [refreshStats],
  );

  const onEnd = useCallback(
    (end: GameEnd) => {
      if (current === "hub") return;
      const meta = GAME_META[current];
      altRef.current = end.onAlt ?? null;
      setOverlay({
        kind: "end",
        icon: meta.endIcon,
        title: end.title,
        name: end.name ?? identityRef.current.label,
        score: end.score ?? "",
        detail: end.detail,
        actionLabel: "Play again",
        altLabel: end.altLabel,
        burst: true,
      });
    },
    [current],
  );

  const tilt = (event: PointerEvent<HTMLButtonElement>) => {
    const card = event.currentTarget;
    if (
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const rect = card.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    card.style.transform = `perspective(900px) rotateX(${(-y * 7).toFixed(2)}deg) rotateY(${(x * 7).toFixed(2)}deg) translateY(-3px)`;
  };
  const untilt = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.style.transform = "";
  };

  const ActiveGame = current === "hub" ? null : GAME_COMPONENTS[current];

  return (
    <section className="wrap flex flex-col gap-5 page-shell">
      <style>{`
        @keyframes games-rise { from { opacity: 0; transform: translateY(14px); } }
        @keyframes games-pop { 0% { transform: scale(0.82); } 60% { transform: scale(1.06); } 100% { transform: scale(1); } }
        @keyframes games-flip { from { transform: rotateX(88deg); } }
        @keyframes games-burst {
          0% { opacity: 1; transform: translate(-50%, -50%) rotate(0deg) scale(1); }
          100% { opacity: 0; transform: translate(calc(-50% + var(--burst-x)), calc(-50% + var(--burst-y))) rotate(var(--burst-r)) scale(0.6); }
        }
        @keyframes games-caret { 50% { opacity: 0; } }
        .games-hub-card { animation: games-rise 420ms cubic-bezier(0.22, 1, 0.36, 1) backwards; }
        .games-pop { animation: games-pop 320ms cubic-bezier(0.22, 1, 0.36, 1); }
        .games-flip { animation: games-flip 380ms cubic-bezier(0.22, 1, 0.36, 1) backwards; }
        .games-burst-piece {
          position: absolute; left: 50%; top: 50%; width: 9px; height: 14px;
          border-radius: 3px; animation: games-burst 950ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .games-caret::before {
          content: ""; position: absolute; top: 10%; bottom: 10%; left: -1px; width: 2px;
          border-radius: 999px; background: var(--cobalt-cta);
          animation: games-caret 1100ms steps(1) infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .games-hub-card, .games-pop, .games-flip, .games-burst-piece { animation: none; }
          .games-caret::before { animation: none; }
        }
      `}</style>

      <header>
        <p className="text-xs font-extrabold tracking-[0.14em] text-cobalt-muted uppercase">Games Corner</p>
        <h1 className="mt-1 text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">Games</h1>
        <p className="mt-1 max-w-2xl text-[0.9375rem] font-medium text-cobalt-muted">
          Pick your game — nine ways to waste a perfectly good break.
        </p>
      </header>

      {current === "hub" ? (
        <>
          {streak ? (
            <p className="font-medium text-cobalt-muted" role="status">
              {streakLine(streak)}
            </p>
          ) : null}
          {bests && Number(bests.totalPlays) > 0 ? (
            <p className="font-medium text-cobalt-muted" role="status">
              {bestsLine(bests)}
            </p>
          ) : null}
          <div className="grid w-full grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            {GAME_IDS.map((game, index) => {
              const meta = GAME_META[game];
              const streakEntry = streak?.games?.find((entry) => entry.game === game);
              const streakCount = Number(streakEntry?.current) || 0;
              const bestEntry = bests?.games?.find((entry) => entry.game === game);
              const plays = Number(bestEntry?.plays) || 0;
              const bestText =
                plays > 0
                  ? bestEntry?.best == null
                    ? `${plays} plays`
                    : `Best ${
                        Number.isInteger(Number(bestEntry.best))
                          ? Number(bestEntry.best)
                          : Math.round(Number(bestEntry.best) * 10) / 10
                      } ${meta.unit} · ${plays} ${plays === 1 ? "play" : "plays"}`
                  : "";
              return (
                <button
                  key={game}
                  type="button"
                  onClick={() => selectGame(game)}
                  onPointerMove={tilt}
                  onPointerLeave={untilt}
                  style={{ animationDelay: `${index * 55}ms` }}
                  className={cn(
                    "games-hub-card glass flex min-h-[220px] min-w-0 flex-col gap-2 p-4 text-left transition-[transform,box-shadow,border-color] duration-150 will-change-transform hover:border-cobalt-cta/60 hover:shadow-depth-hover focus-visible:border-cobalt-cta focus-visible:shadow-depth-hover active:scale-[0.98] sm:min-h-[220px] sm:p-5",
                  )}
                >
                  <span aria-hidden="true" className="grid size-11 place-items-center rounded-[18px] bg-cobalt-badge text-[1.175rem] leading-none sm:size-14">
                    {meta.icon}
                  </span>
                  <strong className="text-lg font-extrabold tracking-tight break-words sm:text-xl">
                    {meta.name}
                  </strong>
                  <small className="line-clamp-3 text-sm leading-relaxed font-medium break-words text-cobalt-muted sm:text-[0.9375rem]">
                    {meta.hubText}
                  </small>
                  <span className="self-start text-[0.675rem] font-extrabold tracking-[0.08em] text-cobalt-cta uppercase">
                    {meta.hubTag}
                  </span>
                  {streakCount > 0 ? (
                    <span className="text-sm font-bold text-cobalt-muted">
                      {streakCount === 1 ? "1-day streak" : `${streakCount}-day streak`}
                    </span>
                  ) : null}
                  {bestText ? (
                    <span className="text-sm font-bold break-words text-cobalt-muted">{bestText}</span>
                  ) : null}
                  <span className="mt-auto pt-1 font-extrabold text-cobalt-cta">Play →</span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div>
            <Button type="button" variant="secondary" onClick={() => selectGame("hub")}>
              ← All games
            </Button>
          </div>
          <section className="glass relative p-4 sm:p-6" aria-label={GAME_META[current].name}>
            {ActiveGame ? (
              <ActiveGame
                key={current}
                startNonce={startNonce}
                overlayOpen={overlay != null}
                identityLabel={identity.label}
                onRecord={onRecord}
                onEnd={onEnd}
              />
            ) : null}
          </section>
        </>
      )}

      {overlay && current !== "hub" ? (
        <GameOverlay
          overlay={overlay}
          onAction={() => {
            setOverlay(null);
            setStartNonce((prev) => prev + 1);
          }}
          onAlt={() => {
            setOverlay(null);
            altRef.current?.();
            altRef.current = null;
          }}
          onHome={() => selectGame("hub")}
        />
      ) : null}
    </section>
  );
}
