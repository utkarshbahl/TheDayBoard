"use client";

// Games Corner hub + shell (legacy games.html + scripts/games.js):
// pick a game, start/end overlay over it, daily streak + personal
// bests as plain text on the hub and cards. Nine games, all local
// play; scores persist to localStorage bests + game_events.
import dynamic from "next/dynamic";
import { type ComponentType, useCallback, useEffect, useRef, useState } from "react";
import { Annotate } from "@/components/ui/annotate";
import { AnimatedList } from "@/components/ui/auto-animate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { UI_CONSTANTS } from "@/lib/config/site";
import {
  clearWeeklyEntries,
  deriveAchievements,
  GAME_BEST_KEYS,
  GAME_IDS,
  GAME_META,
  GAMES_CONFIG,
  type GameEvent,
  type GameId,
  type GamePersonalBests,
  type GameStreak,
  type GamesIdentity,
  heartbeatGamePresence,
  isPersonalBest,
  loadGamePersonalBests,
  loadGameStreak,
  loadGamesIdentity,
  loadWeeklyEntries,
  loadWeeklyOptIn,
  readBest,
  readLocalBest,
  recordGameEvent,
  recordWeeklyEntry,
  saveWeeklyOptIn,
  type WeeklyEntry,
  weeklyLeaderboard,
} from "@/lib/data/games";
import { lockScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";
import type { GameEnd, GameProps, OverlayState } from "./shared";

// Games load on selection, not with the hub (2027-01-02 first-load
// trim): the hub first paint needs none of the nine game bodies,
// the doodle stage shell or the sound toggle's Tone wiring.
const gameLoading = () => (
  <div aria-hidden className="glass min-h-[var(--dimension-panel-sm)] rounded-[var(--radius)]" />
);
const MergeGame = dynamic(() => import("./merge-snake-mines").then((m) => m.MergeGame), {
  ssr: false,
  loading: gameLoading,
});
const SnakeGame = dynamic(() => import("./merge-snake-mines").then((m) => m.SnakeGame), {
  ssr: false,
  loading: gameLoading,
});
const MinesGame = dynamic(() => import("./merge-snake-mines").then((m) => m.MinesGame), {
  ssr: false,
  loading: gameLoading,
});
const TypingGame = dynamic(() => import("./typing-reaction-stop").then((m) => m.TypingGame), {
  ssr: false,
  loading: gameLoading,
});
const ReactionGame = dynamic(() => import("./typing-reaction-stop").then((m) => m.ReactionGame), {
  ssr: false,
  loading: gameLoading,
});
const StopGame = dynamic(() => import("./typing-reaction-stop").then((m) => m.StopGame), {
  ssr: false,
  loading: gameLoading,
});
const WordGame = dynamic(() => import("./word-trivia-memory").then((m) => m.WordGame), {
  ssr: false,
  loading: gameLoading,
});
const TriviaGame = dynamic(() => import("./word-trivia-memory").then((m) => m.TriviaGame), {
  ssr: false,
  loading: gameLoading,
});
const MemoryGame = dynamic(() => import("./word-trivia-memory").then((m) => m.MemoryGame), {
  ssr: false,
  loading: gameLoading,
});
const KonvaDoodle = dynamic(() => import("./konva-doodle").then((m) => m.KonvaDoodle), {
  ssr: false,
});
const GameSoundToggle = dynamic(() => import("./game-sound").then((m) => m.GameSoundToggle), {
  ssr: false,
});
// Start/end overlay loads when a game opens, not with the hub.
const GameOverlay = dynamic(() => import("./shared").then((m) => m.GameOverlay), {
  ssr: false,
});

const GAME_COMPONENTS: Record<GameId, ComponentType<GameProps>> = {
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
  const [weeklyOptIn, setWeeklyOptIn] = useState(false);
  const [weeklyEntries, setWeeklyEntries] = useState<WeeklyEntry[]>([]);
  const bestBeforeRef = useRef<number | null>(null);

  useEffect(() => {
    setWeeklyOptIn(loadWeeklyOptIn());
    setWeeklyEntries(loadWeeklyEntries());
  }, []);
  const altRef = useRef<(() => void) | null>(null);
  const stageRef = useRef<HTMLElement>(null);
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

  // Legacy centreGameStage: the open game's stage stays centred on
  // open, on Play/Play again and on resize (never while typing).
  // biome-ignore lint/correctness/useExhaustiveDependencies: startNonce retriggers centring on Play/Play again
  useEffect(() => {
    if (current === "hub") return;
    const centre = () => {
      const active = document.activeElement;
      if (active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;
      stageRef.current?.scrollIntoView({
        block: "center",
        inline: "center",
        behavior: "instant" as ScrollBehavior,
      });
    };
    centre();
    let timer: number | undefined;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(centre, UI_CONSTANTS.gamesCentreMs);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [current, startNonce]);

  // Popup scroll lock while the start/end prompt is up.
  useEffect(() => {
    if (!overlay) return;
    // Lock on <html> (lockScroll): body overflow hidden un-sticks
    // the sticky nav bar.
    return lockScroll();
  }, [overlay]);

  const selectGame = useCallback((game: GameId | "hub") => {
    setCurrent(game);
    setStartNonce(0);
    altRef.current = null;
    if (game === "hub") {
      setOverlay(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const meta = GAME_META[game];
    bestBeforeRef.current = readLocalBest(game);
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
      // Weekly board is opt-in and device-local; recordWeeklyEntry
      // itself enforces the opt-in.
      setWeeklyEntries(
        recordWeeklyEntry({
          game: event.game,
          score: event.score,
          label: identityRef.current.label,
          at: new Date().toISOString(),
        }),
      );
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
        personalBest:
          end.personalBest ?? isPersonalBest(current, bestBeforeRef.current, readLocalBest(current)),
      });
    },
    [current],
  );

  const ActiveGame = current === "hub" ? null : GAME_COMPONENTS[current];

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <p className="text-xs font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
          Games Corner
        </p>
        <h1 className="mt-1 text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
          <Annotate>Games</Annotate>
        </h1>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-[length:var(--type-body)] font-medium text-cobalt-muted">
            Pick your game — nine ways to waste a perfectly good break.
          </p>
          <GameSoundToggle />
        </div>
      </header>

      {current === "hub" ? (
        <>
          {streak || (bests && Number(bests.totalPlays) > 0) ? (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {bests && Number(bests.totalPlays) > 0 ? (
                <p className="font-medium text-cobalt-muted" role="status">
                  {bestsLine(bests)}
                </p>
              ) : null}
              {streak ? (
                <p className="ml-auto text-right font-medium text-cobalt-muted" role="status">
                  {streakLine(streak)}
                </p>
              ) : null}
            </div>
          ) : null}
          <AnimatedList className="grid w-full grid-cols-2 gap-3 compact:gap-4 wide:grid-cols-3">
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
                  style={{ animationDelay: `${index * UI_CONSTANTS.gamesStaggerMs}ms` }}
                  className={cn(
                    "animate-games-rise motion-reduce:animate-none glass flex min-h-0 min-w-0 flex-col gap-2 p-4 compact:min-h-[var(--dimension-panel-sm)] compact:p-5 text-left transition-[transform,box-shadow,border-color] duration-[var(--motion-fast)] will-change-transform hover:border-cobalt-cta/60 hover:shadow-depth-hover focus-visible:border-cobalt-cta focus-visible:shadow-depth-hover active:scale-[var(--scale-press)] ",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="grid size-11 place-items-center compact:size-14 rounded-[var(--radius)] bg-cobalt-badge text-[length:var(--type-heading-sm)] leading-none "
                  >
                    {meta.icon}
                  </span>
                  <strong className="text-base font-extrabold break-words">{meta.name}</strong>
                  <small className="line-clamp-2 text-xs leading-[var(--leading-body)] font-medium break-words text-cobalt-muted">
                    {meta.hubText}
                  </small>
                  <span className="self-start text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-cta uppercase">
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
          </AnimatedList>
          <KonvaDoodle />
          <WeeklyAndAchievements
            optIn={weeklyOptIn}
            entries={weeklyEntries}
            streak={streak}
            bests={bests}
            onToggleOptIn={(next) => {
              saveWeeklyOptIn(next);
              setWeeklyOptIn(next);
            }}
            onClear={() => {
              clearWeeklyEntries();
              setWeeklyEntries([]);
            }}
          />
        </>
      ) : (
        <>
          <div>
            <Button type="button" variant="secondary" onClick={() => selectGame("hub")}>
              ← All games
            </Button>
          </div>
          <section
            ref={stageRef}
            data-keep-inner
            className="glass relative p-4 compact:p-6"
            aria-label={GAME_META[current].name}
          >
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

function WeeklyAndAchievements({
  optIn,
  entries,
  streak,
  bests,
  onToggleOptIn,
  onClear,
}: {
  optIn: boolean;
  entries: WeeklyEntry[];
  streak: GameStreak | null;
  bests: GamePersonalBests | null;
  onToggleOptIn: (next: boolean) => void;
  onClear: () => void;
}) {
  const board = weeklyLeaderboard(entries, new Date());
  const localBests = Object.fromEntries(
    (Object.keys(GAME_BEST_KEYS) as (keyof typeof GAME_BEST_KEYS)[]).map((game) => [game, readBest(game)]),
  );
  const achievements = deriveAchievements({
    streakCurrent: Number(streak?.current) || 0,
    streakLongest: Number(streak?.longest) || 0,
    totalPlays: Number(bests?.totalPlays) || 0,
    gamesPlayed: (bests?.games ?? []).filter((entry) => Number(entry.plays) > 0).length,
    localBests,
  });
  return (
    <div className="grid gap-3 compact:grid-cols-2">
      <Card className="glass">
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[length:var(--type-section)] font-extrabold tracking-tight">This week</h2>
            <Button
              type="button"
              variant={optIn ? "primary" : "secondary"}
              size="compact"
              aria-pressed={optIn}
              onClick={() => onToggleOptIn(!optIn)}
            >
              {optIn ? "Weekly board on" : "Join weekly board"}
            </Button>
          </div>
          <p className="text-sm font-medium text-cobalt-muted">
            Opt-in and stored on this device only — it ranks scores played here this week, not the whole
            campus.
          </p>
          {!optIn ? (
            <p className="text-sm font-medium text-cobalt-muted">
              Turn it on and finished games start counting from your next game.
            </p>
          ) : board.length === 0 ? (
            <p className="text-sm font-medium text-cobalt-muted">
              No finished games yet this week. Play one to get on the board.
            </p>
          ) : (
            <div className="grid gap-3">
              {board.map(({ game, entries: gameEntries }) => (
                <div key={game}>
                  <p className="font-extrabold">
                    {GAME_META[game].icon} {GAME_META[game].name}
                  </p>
                  <ol className="mt-1 grid gap-1">
                    {gameEntries.map((entry, index) => (
                      <li
                        key={`${entry.at}-${entry.label}-${entry.score}`}
                        className="flex items-baseline justify-between gap-3 text-sm font-medium text-cobalt-muted"
                      >
                        <span className="min-w-0 truncate">
                          {index + 1}. {entry.label}
                        </span>
                        <span className="font-extrabold text-cobalt-text tabular-nums">
                          {entry.score} {GAME_META[game].unit}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
              <Button type="button" variant="secondary" size="compact" onClick={onClear}>
                Clear this device&apos;s weekly scores
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      <Card className="glass">
        <CardContent className="flex flex-col gap-3">
          <h2 className="text-[length:var(--type-section)] font-extrabold tracking-tight">Achievements</h2>
          <ul className="flex flex-wrap gap-2">
            {achievements.map((achievement) => (
              <li key={achievement.id}>
                <Badge
                  variant={achievement.earned ? "default" : "outline"}
                  className={achievement.earned ? undefined : "opacity-60"}
                  title={achievement.detail}
                >
                  <span aria-hidden>{achievement.icon}</span> {achievement.label}
                  {achievement.earned ? " ✓" : ""}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="text-sm font-medium text-cobalt-muted">
            Badges come from your real streak, plays, and personal bests — hover or long-press a badge to see
            what earns it.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
